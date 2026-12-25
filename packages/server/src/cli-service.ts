import { access, cp, mkdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { DEFAULT_LOG_LINES, type OpenTigCliConfig } from './cli-config';
import { lastLoggedError, showLogs } from './cli-service-logs';
import { formatDateTime } from '../../../src/shared/date-format';
import { OPEN_TIG_APP_VERSION } from './version';
import { closing, row, type Output } from './cli-output';
import { newerVersion, packageDirectory, readInstallation, saveInstallation, type ServiceInstallation } from './service-installation';
import { assertManager, createServiceManager, type ServiceManager } from './service-manager';
import { resolveServiceNpm, runServiceNpm } from './service-npm';
import { CliError, cliCommand, diagnostic, errorCode, serviceError } from './cli-errors';
import { assertListenerAvailable, cliNetwork, nextFreePort, portUser, sameListener } from './cli-network';
import { assertGitAvailable, isProcessRunning, probeRuntime, publicOrigin } from './cli-runtime';
import { readRuntimeState, resolveCliPaths, type OpenTigRuntimeState } from './cli-home';
import { readStartup, requestStartup, startupTimeout } from './cli-startup';
export { renderSystemdUnit } from './service-definitions';

export interface ServiceIo extends Output { confirm?(question: string): Promise<boolean> }

export async function manageCliService(config: OpenTigCliConfig, io: ServiceIo, managerOverride?: ServiceManager, onInstalled?: () => Promise<void>): Promise<number> {
  try { return await manage(config, io, managerOverride ?? await createServiceManager(config.home), onInstalled); }
  catch (error) { throw serviceError(error, config.home, config.serviceAction ?? 'manage'); }
}

/**
 * An update started from a browser is applied by the version being replaced, which registers the service
 * as that version did. The new one brings the registration up to date once it runs.
 */
export async function refreshServiceDefinition(home: string, managerOverride?: ServiceManager): Promise<void> {
  const manager = managerOverride ?? await createServiceManager(home);
  if (!manager.refresh || !await manager.ownsProcess()) return;
  const definition = await manager.read();
  if (definition && manager.owns(definition)) await manager.refresh(definition);
}

/** Starts at boot on Linux, whose services don't need anyone signed in. */
const startsWhen = (manager: ServiceManager) => manager.kind === 'systemd' ? 'starts with this computer' : 'starts when you sign in';

async function manage(config: OpenTigCliConfig, io: ServiceIo, manager: ServiceManager, onInstalled?: () => Promise<void>): Promise<number> {
  const action = config.serviceAction;
  if (!action) throw new CliError('SERVICE_ACTION_REQUIRED', 'A service action is required.', ['Use install, status, start, stop, restart, logs, or uninstall.']);
  if (action === 'logs') return showLogs(config.home, config.logs ?? { lines: DEFAULT_LOG_LINES, follow: false }, io);
  const installed = await readInstallation(config.home);
  if (action !== 'status' && installed && newerVersion(installed.version, OPEN_TIG_APP_VERSION)) throw new CliError('SERVICE_VERSION_NEWER', 'A newer managed service is installed; downgrades are not automatic.', [
    'Update the global CLI to that version or later before administering this service.', `Check versions: ${cliCommand(config.home, '--version')}`,
  ]);
  const definition = await manager.read();
  if (definition && !manager.owns(definition)) throw new CliError('SERVICE_HOME_MISMATCH', 'Another OpenTig home owns this service.', [
    'Use the original installation\'s --home for status, restart, or uninstall. No service was changed.',
    `Service definition: ${manager.location}`,
  ]);
  if (installed) assertManager(installed, manager.kind);
  if (action === 'status') {
    if (!definition) { row(io, 'none', 'Service', 'not installed', `Install it: ${cliCommand(config.home, 'service', 'install')}`); return 1; }
    const state = await manager.status();
    const runtime = state.running ? await verifiedServiceRuntime(config.home, manager).catch(() => null) : null;
    const start = `Start it: ${cliCommand(config.home, 'service', 'start')}`;
    const log = `See its log: ${cliCommand(config.home, 'service', 'logs')}`;
    if (runtime) row(io, state.enabled ? 'ok' : 'warn', 'Service', state.enabled ? `running, ${startsWhen(manager)}` : 'running, but it does not start by itself', ...state.enabled ? [] : [`Fix it: ${cliCommand(config.home, 'service', 'start')}`]);
    else if (state.starting) row(io, 'warn', 'Service', 'starting', log);
    else if (state.running) row(io, 'bad', 'Service', 'running, but OpenTig does not answer or could not be verified', log);
    else if (state.enabled) row(io, 'bad', 'Service', 'stopped', start);
    else row(io, 'none', 'Service', 'stopped, and stays so until you start it', start);
    const version = runtime?.appVersion ?? installed?.version;
    if (version) row(io, '', 'Version', version);
    if (runtime) {
      row(io, '', 'Address', publicOrigin(runtime.host, runtime.port));
      row(io, '', 'Since', formatDateTime(runtime.startedAt));
    }
    // While it runs, only what went wrong since it started; otherwise, what may have stopped it.
    const startup = runtime ? null : await readStartup(config.home);
    const problem = startup?.phase === 'failed' && startup.message ? { at: startup.requestedAt, message: startup.message }
      : await lastLoggedError(config.home, runtime?.startedAt);
    if (problem) {
      const [first, ...rest] = problem.message.split('\n');
      row(io, 'warn', 'Last error', `${formatDateTime(problem.at)}, ${first}`, ...rest);
    }
    return runtime && state.enabled ? 0 : 1;
  }
  if (action === 'uninstall' && !definition && !installed) { row(io, 'none', 'Service', 'not installed'); return 0; }
  return withServiceLock(config.home, async () => {
    if (action === 'restart' || action === 'start' || action === 'stop') {
      if (!definition || !installed) throw new CliError('SERVICE_MISSING', 'OpenTig service is not installed.', [`Install it: ${cliCommand(config.home, 'service', 'install')}`]);
      if (action === 'stop') {
        io.live?.('Stopping the service');
        await manager.stop();
        await manager.disable?.();
        row(io, 'ok', 'Service', 'stopped, and stays so after restarting this computer', `Start it again: ${cliCommand(config.home, 'service', 'start')}`);
        return 0;
      }
      if (action === 'start') {
        const { running, enabled } = await manager.status();
        const runtime = running && enabled ? await verifiedServiceRuntime(config.home, manager).catch(() => null) : null;
        if (runtime) {
          row(io, 'ok', 'Service', 'already running');
          row(io, '', 'Address', publicOrigin(runtime.host, runtime.port));
          return 0;
        }
      }
      io.live?.(`${action === 'start' ? 'Starting' : 'Restarting'} the service`);
      const attempt = await restartService(config.home, manager);
      const runtime = await waitServiceReady(config.home, installed, manager, attempt);
      row(io, 'ok', 'Service', `${action}ed, ${startsWhen(manager)}`);
      row(io, '', 'Address', publicOrigin(runtime.host, runtime.port));
      return 0;
    }
    if (action === 'uninstall') {
      io.live?.('Removing the service');
      if (definition) { await manager.stop(); await manager.remove(); }
      await rm(path.join(config.home, 'service'), { recursive: true, force: true });
      row(io, 'ok', 'Service', 'removed; your settings and paired browsers were kept');
      return 0;
    }
    io.live?.('Checking the address');
    if (installed && definition) {
      // Installing again keeps the address people already use, unless another one is asked for.
      config = { ...config, host: config.chosen?.host ? config.host : installed.host, port: config.chosen?.port ? config.port : installed.port };
    }
    const network = await cliNetwork(config);
    let ownRuntime: OpenTigRuntimeState | null = null;
    try {
      const runtime = await readRuntimeState(resolveCliPaths(config.home).runtimeState);
      if (isProcessRunning(runtime.pid)) {
        if (definition && installed) ownRuntime = await verifiedServiceRuntime(config.home, manager);
        else throw new CliError('HOME_ACTIVE', 'OpenTig is already running for this home.', [
          `Pair a browser: ${cliCommand(config.home, 'pair')}`,
          'To install a service for this home, stop the foreground instance in its terminal and retry.',
          'No service was installed and the existing process was left running.',
        ]);
      }
    } catch (error) { if (!(error instanceof CliError && error.code === 'RUNTIME_MISSING')) throw error; }
    // Reinstalling our own verified service may reuse its occupied listener.
    if (!ownRuntime || !await sameListener(network, ownRuntime)) {
      try { await assertListenerAvailable(config, network, 'service install'); }
      catch (error) {
        const freePort = error instanceof CliError && error.code === 'PORT_IN_USE' && !network.savedListener && io.confirm && !config.chosen?.port ? await nextFreePort(network) : undefined;
        if (freePort !== undefined && io.confirm) {
          row(io, 'warn', 'Address', `port ${network.listenerPort} is in use by ${await portUser(network)}`);
          if (!await io.confirm(`Use port ${freePort} instead? [Y/n] `)) {
            row(io, 'none', 'Service', 'nothing was installed or replaced', `Choose the port yourself: ${cliCommand(config.home, 'service', 'install')} --port <port>`);
            return 1;
          }
          config = { ...config, port: freePort };
        } else if (error instanceof CliError) throw new CliError(error.code, error.message, [...error.actions, 'Nothing was installed or replaced.'], { cause: error });
        else throw error;
      }
    }
    const { listenerHost, listenerPort } = await cliNetwork(config);
    row(io, 'ok', 'Address', `${listenerHost.includes(':') ? `[${listenerHost}]` : listenerHost}:${listenerPort}`);
    io.live?.('Checking Git, npm and the service manager');
    await assertGitAvailable();
    await resolveServiceNpm();
    await manager.preflight();
    return await installService(config, manager, installed, definition, io, onInstalled);
  });
}

/** Installing, updating, starting and stopping exclude each other, whichever process asks. */
export async function withServiceLock(home: string, run: () => Promise<number>): Promise<number> {
  await mkdir(path.join(home, 'service'), { recursive: true, mode: 0o700 });
  const lock = path.join(home, 'service/update-lock');
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (cause) {
    if (errorCode(cause) === 'EEXIST') throw new CliError('SERVICE_BUSY', 'A service installation or update is already in progress.', [
      `Check ${cliCommand(home, 'service', 'status')} and wait for the operation to finish.`,
      'Do not delete its lock until you have verified that no installation or update is active.',
    ], { cause });
    throw cause;
  }
  let result = 1;
  let failed = false;
  let failure: unknown;
  try { result = await run(); }
  catch (error) { failed = true; failure = error; }
  try { await rm(lock, { recursive: true, force: true }); }
  catch (cleanup) {
    throw new CliError('SERVICE_LOCK_CLEANUP_FAILED', failed ? diagnostic(serviceError(failure, home, 'complete the operation')) : 'The service operation completed, but its lock could not be removed.', [
      `Lock cleanup also failed: check permissions on ${lock}.`,
      `Inspect ${cliCommand(home, 'service', 'status')} and verify no operation is active before repairing the lock.`,
    ], { cause: failed ? new AggregateError([failure, cleanup], 'Service operation and lock cleanup failed.') : cleanup });
  }
  if (failed) throw failure;
  return result;
}

async function installService(config: OpenTigCliConfig, manager: ServiceManager, installed: ServiceInstallation | null, previousDefinition: string | null, io: ServiceIo, onInstalled?: () => Promise<void>): Promise<number> {
  const packageRoot = await findPackageRoot(fileURLToPath(import.meta.url));
  await assertPackageBuild(packageRoot);
  const serviceRoot = path.join(config.home, 'service');
  const reuse = installed?.version === OPEN_TIG_APP_VERSION;
  const target = reuse ? packageDirectory(config.home, installed) : path.join(serviceRoot, `app-${OPEN_TIG_APP_VERSION}`);
  const temporary = path.join(serviceRoot, `.install-${process.pid}-${Date.now()}`);
  io.live?.('Preparing the files and their dependencies');
  try {
    if (!reuse) {
      await mkdir(temporary, { recursive: true, mode: 0o700 });
      await cp(path.join(packageRoot, 'dist'), path.join(temporary, 'dist'), { recursive: true });
      for (const name of ['package.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) await cp(path.join(packageRoot, name), path.join(temporary, name));
      await runServiceNpm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], temporary);
      await rm(target, { recursive: true, force: true });
      await rename(temporary, target);
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
  await assertPackageBuild(target);
  row(io, 'ok', 'Files', `OpenTig ${OPEN_TIG_APP_VERSION} and its dependencies`);
  const next: ServiceInstallation = { schema: 1, manager: manager.kind, version: OPEN_TIG_APP_VERSION, layout: reuse ? installed.layout : 'flat', host: config.host, port: config.port, node: process.execPath, environmentPath: process.env.PATH };
  const runtime = await replaceService(config.home, manager, installed, previousDefinition, next, io);
  // The service is already in its final state, whatever comes after it.
  await onInstalled?.();
  closing(io, `OpenTig is running. Open it at ${publicOrigin(runtime.host, runtime.port)}`,
    ...manager.kind === 'systemd' ? [] : ['It stops when you sign out. Keep this computer awake to reach it from another device.'],
    `Pair a browser: ${cliCommand(config.home, 'pair')}`);
  return 0;
}

/** Its supervisor keeps starting one that fails, and that process would take the new attempt for its own: it has to end first. */
async function restartService(home: string, manager: ServiceManager): Promise<string> {
  await manager.stop();
  const attempt = await requestStartup(home);
  await manager.restart();
  return attempt;
}

/** Registers and starts `next`, whose files are in place. If it doesn't come up, what was there before comes back. */
export async function replaceService(home: string, manager: ServiceManager, installed: ServiceInstallation | null, previousDefinition: string | null, next: ServiceInstallation, io: ServiceIo, action = 'install'): Promise<OpenTigRuntimeState> {
  const serviceRoot = path.join(home, 'service');
  const definition = manager.render({ nodeExecutable: next.node, cliEntrypoint: path.join(packageDirectory(home, next), 'dist/bin.mjs'), home, host: next.host, port: next.port, environmentPath: next.environmentPath });
  try {
    io.live?.('Registering the service');
    await manager.write(definition);
    await saveInstallation(home, next);
    row(io, 'ok', 'Service', `registered, ${startsWhen(manager)}`);
    io.live?.('Starting the service');
    const attempt = await restartService(home, manager);
    const runtime = await waitServiceReady(home, next, manager, attempt);
    row(io, 'ok', 'Server', 'running');
    return runtime;
  } catch (error) {
    const original = serviceError(error, home, action);
    io.live?.(previousDefinition ? 'Bringing back the previous service' : 'Removing the service');
    try {
      if (previousDefinition) {
        await manager.write(previousDefinition);
        if (installed) await saveInstallation(home, installed);
        else await rm(path.join(serviceRoot, 'installation.json'), { force: true });
        const attempt = await restartService(home, manager);
        if (!installed) throw new CliError('RECOVERY_UNVERIFIED', 'The previous service definition has no installation metadata.');
        await waitServiceReady(home, installed, manager, attempt);
      } else {
        await manager.stop();
        await manager.remove();
        await rm(path.join(serviceRoot, 'installation.json'), { force: true });
      }
    } catch (recovery) {
      throw new CliError('SERVICE_RECOVERY_FAILED', diagnostic(original), [
        `Recovery also failed: ${diagnostic(serviceError(recovery, home, 'restore or remove'))}`,
        `The final service state is not verified. Inspect ${cliCommand(home, 'service', 'status')} before retrying.`,
      ], { cause: new AggregateError([original, recovery], 'Installation and recovery both failed.') });
    }
    throw new CliError(original.code, diagnostic(original), [previousDefinition
      ? 'The previous service is running again.' : 'The new service was removed, so nothing was left behind.'], { cause: original });
  }
}

export async function verifiedServiceRuntime(home: string, manager: ServiceManager): Promise<OpenTigRuntimeState & { legacy?: boolean }> {
  const runtime = await readRuntimeState(resolveCliPaths(home).runtimeState);
  const state = await manager.status();
  const owned = state.pid ? state.pid === runtime.pid : await manager.ownsRuntime?.(runtime.pid);
  if (!state.running || !owned) throw new CliError('SERVICE_PROCESS_MISMATCH', 'The running OpenTig instance is not verified as this managed service.', [
    `Check ${cliCommand(home, 'service', 'status')}. If a foreground instance uses this home, stop it in its terminal before installing the service.`,
    'No unknown process was stopped.',
  ]);
  return probeRuntime(home, runtime, true);
}

export async function waitServiceReady(home: string, installation: ServiceInstallation, manager: ServiceManager, attempt?: string): Promise<OpenTigRuntimeState> {
  for (let i = 0; i < 30; i++) {
    const startup = await readStartup(home);
    if (attempt && startup?.attempt === attempt && startup.phase === 'failed') {
      throw new CliError(startup.code ?? 'STARTUP_FAILED', startup.message ?? 'The service failed during startup.');
    }
    try {
      const runtime = await verifiedServiceRuntime(home, manager);
      if (runtime.appVersion === installation.version && (!attempt || startup?.attempt === attempt && startup.phase === 'ready'
        && startup.pid === runtime.pid && startup.instanceId === runtime.instanceId
        || runtime.legacy && startup?.attempt === attempt && startup.phase === 'pending' && Date.parse(runtime.startedAt) >= Date.parse(startup.requestedAt))) return runtime;
    } catch { /* Starting, or an unrelated listener; never accept public readiness alone. */ }
    await delay(1_000);
  }
  throw startupTimeout(home);
}

async function assertPackageBuild(packageRoot: string): Promise<void> {
  await Promise.all([
    access(path.join(packageRoot, 'dist/bin.mjs')),
    access(path.join(packageRoot, 'dist/client/index.html')),
    readFile(path.join(packageRoot, 'package.json'), 'utf8'),
  ]).catch(cause => { throw new CliError('PACKAGE_INCOMPLETE', 'The OpenTig package is incomplete and cannot be installed as a service.', ['Reinstall the same CLI version from npm, then retry.'], { cause }); });
}

async function findPackageRoot(moduleUrl: string): Promise<string> {
  let directory = path.dirname(moduleUrl);
  for (let depth = 0; depth < 4; depth++) {
    try { await Promise.all([access(path.join(directory, 'package.json')), access(path.join(directory, 'dist/bin.mjs'))]); return directory; }
    catch { /* keep walking out of src/dist/chunks */ }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new CliError('PACKAGE_INCOMPLETE', 'Could not locate the installed OpenTig package.', ['Reinstall the CLI from npm, then retry.']);
}
