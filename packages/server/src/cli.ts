import { formatDateTime } from '../../../src/shared/date-format';
import process from 'node:process';
import { rm } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import path from 'node:path';
import { renderUnicodeCompact } from 'uqr';
import { normalizeRuntimePlatform } from '../../../src/main/runtime/create-runtime';
import { CliError, cliCommand, cliInvocation, diagnostic, operationError } from './cli-errors';
import { installCliCommand, removeCliCommand } from './cli-command';
import { assertListenerAvailable, cliNetwork, listenerError } from './cli-network';
import { loadStartupNetwork } from './network-settings';
import { assertGitAvailable, isProcessRunning, probeRuntime, publicOrigin, runtimeIsGone } from './cli-runtime';
import { recordCliFailure, startupReporter } from './cli-startup';
import { updateCliService } from './cli-update';
import { runDoctor } from './cli-doctor';
import { failure as describeFailure, liveLine, message, outputStyle, row, type Output, type OutputStyle } from './cli-output';
export { publicOrigin } from './cli-runtime';
import { openSystemBrowser } from './browser';
import { CliUsageError, cliHelp, parseCliArguments, type OpenTigCliConfig } from './cli-config';
import { manageCliService, refreshServiceDefinition } from './cli-service';
import { createServiceUpdater } from './service-updater';
import {
  clearRuntimeState,
  loadOrCreateAdminToken,
  newInstanceId,
  prepareCliHome,
  readAdminToken,
  readRuntimeState,
  resolveCliPaths,
  writeRuntimeState,
  type OpenTigRuntimeState,
} from './cli-home';
import { CliServerLog } from './cli-log';
import { runOpenTigServer, type OpenTigServerConfig, type RunningOpenTigServer } from './server';
import { OPEN_TIG_APP_VERSION } from './version';
import type { ServerRunsAs } from '../../../src/shared/server-protocol';
import { applicationName, type ApplicationProfile } from '../../../src/shared/application-profile';

const SHUTDOWN_TIMEOUT_MS = 8_000;

export interface CliIo extends Output {
  error(value: string): void;
  errorStyle?: OutputStyle;
  /** Present only for an interactive terminal; non-interactive runs keep their defaults. */
  confirm?(question: string): Promise<boolean>;
}

const consoleStyle = outputStyle(process.stdout);
const live = liveLine(process.stdout, consoleStyle);
export const consoleIo: CliIo = {
  out: (value) => { live.clear(); process.stdout.write(`${value}\n`); },
  error: (value) => { live.clear(); process.stderr.write(`${value}\n`); },
  style: consoleStyle,
  errorStyle: outputStyle(process.stderr),
  ...(process.stdout.isTTY ? { live: live.show } : {}),
  ...(process.stdin.isTTY && process.stdout.isTTY ? { confirm: (question) => { live.clear(); return confirmInTerminal(question); } } : {}),
};

/** An empty answer accepts the default; only explicit yes answers count otherwise. */
export function isAffirmative(answer: string): boolean {
  return /^(|y|yes)$/i.test(answer.trim());
}

async function confirmInTerminal(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C or end of input declines instead of leaving the prompt pending.
  const declined = new Promise<boolean>(resolve => {
    terminal.once('SIGINT', () => { process.stdout.write('\n'); resolve(false); });
    terminal.once('close', () => resolve(false));
  });
  try { return await Promise.race([terminal.question(question).then(isAffirmative), declined]); }
  finally { terminal.close(); }
}

export async function runCli(args: readonly string[], environment: NodeJS.ProcessEnv = process.env, io: CliIo = consoleIo, profile: ApplicationProfile = 'production'): Promise<number> {
  let config: OpenTigCliConfig | undefined;
  let reporter: Awaited<ReturnType<typeof startupReporter>> = null;
  try {
    config = parseCliArguments(args, environment);
    if (config.command === 'help') {
      io.out(cliHelp(OPEN_TIG_APP_VERSION));
      return 0;
    }
    if (config.command === 'version') {
      io.out(OPEN_TIG_APP_VERSION);
      return 0;
    }
    if (config.command === 'serve' || config.command === 'start') reporter = await startupReporter(config.home);
    // It says so itself, along with everything else.
    if (config.command === 'doctor') return await runDoctor(config, io);
    assertNodeVersion();
    if (config.command === 'service') return await runServiceCommand(config, environment, io, profile);
    if (config.command === 'update') return await updateCliService(config, io);
    if (config.command === 'reset-access') {
      await rm(path.join(resolveCliPaths(config.home).serverData, 'web-access.json'), { force: true });
      row(io, 'ok', 'Access', 'back to its default address, with browser access on; paired browsers were kept', 'It applies once OpenTig restarts.',
        `Restart the service: ${cliCommand(config.home, 'service', 'restart')}`, `Or, if it runs in a terminal, stop it there and run: ${cliCommand(config.home, 'serve')}`);
      return 0;
    }
    if (config.command === 'pair') return await pairRunningServer(config, io, profile);
    return await startCliServer(config, io, profile, reporter);
  } catch (error) {
    const failure = error instanceof CliUsageError || !config ? error
      : operationError(error, config.home, config.command === 'service' ? `run service ${config.serviceAction}` : `run ${config.command}`);
    if (config && !(error instanceof CliUsageError)) {
      await reporter?.failed(failure).catch(() => undefined);
      // Written once, or the log would soon hold nothing else.
      if (!reporter?.repeats(failure)) await recordCliFailure(config.home, failure, reporter || config.command === 'serve' || config.command === 'start' ? 'error' : 'warn').catch(() => undefined);
    }
    io.error(describeFailure(io.errorStyle, failure));
    if (error instanceof CliUsageError) io.error(`  See how to use it: ${cliInvocation()} --help`);
    return error instanceof CliUsageError ? error.exitCode : 1;
  }
}

async function runServiceCommand(config: OpenTigCliConfig, environment: NodeJS.ProcessEnv, io: CliIo, profile: ApplicationProfile): Promise<number> {
  // The service is already in its final state; command and pairing problems are reported without failing it.
  const command = async () => {
    try {
      const [first, ...rest] = config.serviceAction === 'install'
        ? await installCliCommand({ home: config.home, node: process.execPath, environment, modifyPath: config.modifyPath })
        : await removeCliCommand(config.home, environment);
      if (first) row(io, 'ok', 'Command', first, ...rest);
    } catch (error) { io.error(describeFailure(io.errorStyle, error, 'warn')); }
  };
  const result = await manageCliService(config, io, undefined, command);
  if (result === 0 && config.serviceAction === 'uninstall') await command();
  if (result !== 0) return result;
  if (config.serviceAction === 'install') await offerPairing(config, io, profile);
  return result;
}

/** Interactive installs ask first, since each new code invalidates any unused one. */
export async function offerPairing(config: OpenTigCliConfig, io: CliIo, profile: ApplicationProfile, pair = pairRunningServer): Promise<void> {
  if (io.confirm && !await io.confirm('Pair a device now? [Y/n] ')) {
    return;
  }
  await pair(config, io, profile).catch((error: unknown) => io.error(message(io.errorStyle, 'warn', `No pairing link was created. ${diagnostic(error)}`)));
}

/** Without a terminal, whatever started it decides when it stops: a script, a container or someone's own service. */
export function runsAs(managed: boolean, platform: NodeJS.Platform, terminal: boolean): ServerRunsAs {
  if (managed) return platform === 'linux' ? 'service-at-boot' : 'service-at-login';
  return terminal ? 'terminal' : 'other';
}

async function startCliServer(config: OpenTigCliConfig, io: CliIo, profile: ApplicationProfile, reporter: Awaited<ReturnType<typeof startupReporter>>): Promise<number> {
  await assertGitAvailable();
  const paths = resolveCliPaths(config.home);
  await prepareCliHome(paths);
  await refuseActiveRuntime(config, profile);
  const network = await cliNetwork(config);
  // A managed service gets its address when it is installed.
  await assertListenerAvailable(config, network, reporter ? 'service install' : config.command);
  const adminToken = await loadOrCreateAdminToken(paths.adminToken);
  const instanceId = newInstanceId();
  const log = new CliServerLog(paths.serverLog);
  const updates = await createServiceUpdater(config.home, OPEN_TIG_APP_VERSION, profile, config);
  let server: RunningOpenTigServer | null = null;
  try {
    server = await startOnConfiguredPort({
      appVersion: OPEN_TIG_APP_VERSION,
      updates,
      profile,
      auth: { consumeDesktopSecret: () => false },
      settingsPath: paths.settings,
      aiLogPath: paths.aiLog,
      serverDataPath: paths.serverData,
      platform: normalizeRuntimePlatform(process.platform),
      host: config.host,
      mode: 'web-access',
      runsAs: runsAs(reporter !== null, process.platform, process.stdin.isTTY || process.stdout.isTTY),
      logger: log.logger,
      admin: { token: adminToken, instanceId },
      recoveryCommand: profile === 'dev' ? 'node packages/server/dist/dev.mjs reset-access' : 'opentig reset-access',
      onNetworkChanged: async (network) => {
        const state = await readRuntimeState(paths.runtimeState);
        await writeRuntimeState(paths.runtimeState, { ...state, host: network.listenerHost, port: network.listenerPort });
      },
    }, config.port, config);

    await writeRuntimeState(paths.runtimeState, {
      pid: process.pid,
      host: server.host,
      port: server.port,
      protocolVersion: server.protocolVersion,
      appVersion: server.appVersion,
      instanceId,
      startedAt: new Date().toISOString(),
    });
    await reporter?.ready(instanceId);
    log.logger('info', `OpenTig CLI ready on ${publicOrigin(server.host, server.port)}.`);
    const origin = publicOrigin(server.host, server.port);
    const accessEnabled = server.getStatus().browserAccessEnabled;
    // Nobody reads a managed service's output as it starts, and its supervisor may keep it: links come from `pair`.
    const managed = reporter !== null;
    const pairing = accessEnabled && !managed ? rewritePairingOrigin(server.createPairingLink(), origin) : null;
    row(io, 'ok', 'Server', `${applicationName(profile)} ${server.appVersion} is running`);
    if (profile === 'dev') row(io, '', 'Data', paths.home);
    row(io, '', 'Address', origin);
    if (pairing) printPairing(pairing, io, config.command === 'serve');
    else if (accessEnabled) row(io, '', 'Browsers', `Pair one: ${cliCommand(config.home, 'pair')}`);
    else row(io, 'warn', 'Access', 'paused for browsers', `Turn it on and restart: ${cliCommand(config.home, 'reset-access')}`);
    if (!isLoopbackHost(server.host)) {
      io.error(message(io.errorStyle, 'warn', 'Other devices can reach this address, and a paired one can do anything your user can.\nUse it only on a network you trust, a VPN or an HTTPS or SSH tunnel; never open it to the Internet.'));
      if (server.host === '0.0.0.0' || server.host === '::') {
        io.error('  From another device, use the address of this computer instead of the one in the link.');
      }
    }
    if (config.openBrowser && pairing) {
      await openSystemBrowser(pairing.url).catch(() => {
        io.error(message(io.errorStyle, 'warn', 'Could not open the browser. Open the link above yourself.'));
      });
    }

    if (managed && process.platform === 'win32') {
      void refreshServiceDefinition(config.home).catch((error: unknown) => log.logger('warn', `Could not update the service registration: ${diagnostic(error)}`));
    }
    updates.recordProblemsIn(server.runtime.services.problems);
    updates.start();
    return await waitForShutdown(server, async () => {
      await updates.stop();
      await clearRuntimeState(paths.runtimeState, instanceId);
      await log.close();
    }, io);
  } catch (error) {
    await updates.stop().catch(() => undefined);
    if (server) await server.close().catch(() => undefined);
    await clearRuntimeState(paths.runtimeState, instanceId).catch(() => undefined);
    await log.close();
    throw error;
  }
}

async function pairRunningServer(config: OpenTigCliConfig, io: CliIo, profile: ApplicationProfile): Promise<number> {
  const paths = resolveCliPaths(config.home);
  const state = await readRuntimeState(paths.runtimeState);
  if (!isProcessRunning(state.pid)) throw new CliError('RUNTIME_STALE', 'OpenTig runtime state is stale; its process is not running.', [`Start it here: ${cliCommand(config.home, 'serve')}`, `Or start its service: ${cliCommand(config.home, 'service', 'start')}`]);
  const origin = publicOrigin(state.host, state.port);
  const adminOrigin = publicOrigin(state.host, state.port);
  const ready = await fetch(`${adminOrigin}/readyz`, { signal: AbortSignal.timeout(3_000) });
  if (!ready.ok) throw new CliError('SERVER_NOT_READY', 'The running OpenTig server is not ready.', [`Check ${cliCommand(config.home, 'service', 'status')} and retry when startup completes.`]);
  const identity = await ready.json() as Partial<OpenTigRuntimeState> & { status?: unknown; profile?: unknown };
  if (identity.status !== 'ready'
    || identity.protocolVersion !== state.protocolVersion
    || identity.appVersion !== state.appVersion
    || (profile === 'dev' && identity.profile !== 'dev')) {
    throw new CliError('RUNTIME_MISMATCH', 'OpenTig runtime state does not match the running server.', [`Inspect ${cliCommand(config.home, 'service', 'status')} before restarting this instance.`]);
  }
  const adminToken = await readAdminToken(paths.adminToken).catch(() => {
    throw new CliError('ADMIN_CREDENTIAL_INVALID', 'OpenTig local admin credential is missing or unreadable.', [`Check the private credential and permissions in ${paths.serverData}. Do not copy credentials from another instance.`]);
  });
  const response = await fetch(`${adminOrigin}/api/admin/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenTig-Admin': adminToken },
    body: JSON.stringify({ instanceId: state.instanceId, publicOrigin: origin }),
    signal: AbortSignal.timeout(3_000),
  });
  if (response.status === 403) throw new CliError('WEB_ACCESS_DISABLED', 'Web access is paused; no pairing link was created.', [`Enable browser access in Settings → Web access, or run ${cliCommand(config.home, 'reset-access')} and restart this instance.`, 'Resetting access restores startup listener settings and preserves paired browsers.']);
  if (!response.ok) throw new CliError('PAIRING_REFUSED', 'The running server refused the local pairing request.', [`Check ${cliCommand(config.home, 'service', 'status')} and the selected home before retrying.`]);
  let pairing: { url: string; expiresAt: string };
  try { pairing = validatePairing(await response.json(), origin); }
  catch (cause) { throw new CliError('PAIRING_INVALID', 'The server returned an invalid pairing link.', [`No link was printed. Inspect ${cliCommand(config.home, 'service', 'status')} and the server log before retrying.`], { cause }); }
  printPairing(pairing, io, true);
  return 0;
}

export async function startOnConfiguredPort(
  baseConfig: Omit<OpenTigServerConfig, 'port'>,
  port: number,
  cliConfig?: OpenTigCliConfig,
): Promise<RunningOpenTigServer> {
  try {
    return await runOpenTigServer({ ...baseConfig, port });
  } catch (error) {
    const config = cliConfig ?? { home: path.dirname(baseConfig.settingsPath), host: baseConfig.host ?? '127.0.0.1', port };
    const { network, savedListener } = await loadStartupNetwork({ ...baseConfig, port });
    throw listenerError(error, config, { ...network, savedListener }, cliConfig?.command ?? 'serve');
  }
}

export async function refuseActiveRuntime(config: OpenTigCliConfig, profile: ApplicationProfile, closingMs?: number): Promise<void> {
  const paths = resolveCliPaths(config.home);
  try {
    const state = await readRuntimeState(paths.runtimeState);
    if (isProcessRunning(state.pid)) {
      const active = await probeRuntime(config.home, state).then(() => true, async (error: unknown) => {
        // Forced to stop, a server leaves its record behind, and its process id may already be another program's.
        if (error instanceof CliError || !await runtimeIsGone(state, closingMs)) throw error;
        return false;
      });
      if (active) throw new CliError('HOME_ACTIVE', 'OpenTig is already running for this home.', [
        `Pair a browser: ${profile === 'dev' ? 'pnpm run pair:web:dev' : cliCommand(config.home, 'pair')}`,
        'To switch a foreground instance to a service, stop it in its terminal first.',
      ]);
    }
    await clearRuntimeState(paths.runtimeState, state.instanceId);
  } catch (error) {
    if (error instanceof CliError && error.code === 'RUNTIME_MISSING') return;
    throw error;
  }
}

function waitForShutdown(server: RunningOpenTigServer, afterClose: () => Promise<void>, io: CliIo): Promise<number> {
  return new Promise((resolve) => {
    let stopping = false;
    const handle = (signal: 'SIGINT' | 'SIGTERM') => {
      const exitCode = signal === 'SIGINT' ? 130 : 143;
      if (stopping) process.exit(exitCode);
      stopping = true;
      io.error(`Received ${signal}; shutting down OpenTig...`);
      const timeout = setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS);
      void server.close().then(afterClose).then(() => {
        clearTimeout(timeout);
        process.off('SIGINT', onInterrupt);
        process.off('SIGTERM', onTerminate);
        resolve(exitCode);
      }, () => {
        clearTimeout(timeout);
        resolve(1);
      });
    };
    const onInterrupt = () => handle('SIGINT');
    const onTerminate = () => handle('SIGTERM');
    process.on('SIGINT', onInterrupt);
    process.on('SIGTERM', onTerminate);
  });
}

function printPairing(pairing: { url: string; expiresAt: string }, io: CliIo, includeQr: boolean): void {
  const token = new URLSearchParams(new URL(pairing.url).hash.slice(1)).get('token');
  io.out(`\nOne-time pairing link (expires ${formatDateTime(pairing.expiresAt, { seconds: true })}):`);
  io.out(pairing.url);
  if (token) {
    io.out('Pairing code (paste at /pair on this OpenTig server):');
    io.out(token);
  }
  if (includeQr) io.out(renderUnicodeCompact(pairing.url, { border: 2 }));
}

function rewritePairingOrigin(pairing: { url: string; expiresAt: string }, origin: string): { url: string; expiresAt: string } {
  const source = new URL(pairing.url);
  const url = new URL('/pair', origin);
  url.hash = source.hash;
  return validatePairing({ url: url.href, expiresAt: pairing.expiresAt }, origin);
}

function validatePairing(value: unknown, origin: string): { url: string; expiresAt: string } {
  const pairing = value as { url?: unknown; expiresAt?: unknown } | null;
  if (!pairing || typeof pairing.url !== 'string' || typeof pairing.expiresAt !== 'string') throw new CliError('PAIRING_INVALID', 'The server returned an invalid pairing link.', ['No link was printed. Check the selected instance and server logs before retrying.']);
  const url = new URL(pairing.url);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  const expiresAt = Date.parse(pairing.expiresAt);
  if (url.origin !== origin || url.username || url.password || url.pathname !== '/pair' || url.search || !token || !/^[A-Za-z0-9_-]{43}$/.test(token)
    || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 15 * 60 * 1_000) {
    throw new CliError('PAIRING_INVALID', 'The server returned an invalid pairing link.', ['No link was printed. Check the selected instance and server logs before retrying.']);
  }
  return { url: url.href, expiresAt: pairing.expiresAt };
}

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host.toLowerCase() === 'localhost';
}

function assertNodeVersion(): void {
  const major = Number(process.versions.node.split('.', 1)[0]);
  if (!Number.isSafeInteger(major) || major < 24) throw new CliError('NODE_UNSUPPORTED', 'Node.js 24 or later is required.', ['Install a supported Node.js version, then retry from that terminal.']);
}
