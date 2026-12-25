import type { OpenTigCliConfig } from './cli-config';
import { CliError, cliCommand, serviceError } from './cli-errors';
import { publicOrigin } from './cli-runtime';
import { replaceService, withServiceLock, type ServiceIo } from './cli-service';
import { newerVersion, readInstallation, type ServiceInstallation } from './service-installation';
import { assertManager, createServiceManager, type ServiceManager } from './service-manager';
import { latestCliRelease, stageCliRelease, type CliRelease } from './service-updater';

/** Updates the background service from a terminal, with the same downloads and checks as from a browser. */
export async function updateCliService(config: OpenTigCliConfig, io: ServiceIo, managerOverride?: ServiceManager, latest: () => Promise<CliRelease | null> = latestCliRelease): Promise<number> {
  const { home } = config;
  const manager = managerOverride ?? await createServiceManager(home).catch((error: unknown) => { throw serviceError(error, home, 'update'); });
  const installed = await readInstallation(home);
  const definition = await manager.read();
  if (!installed || !definition || !manager.owns(definition)) throw new CliError('SERVICE_MISSING', 'There is no background service to update for this home.', [
    'A server started in a terminal runs the version you start it with: npx --yes @opentig/cli@latest',
    'A global installation is updated with: npm install --global @opentig/cli@latest',
    `To install the service: ${cliCommand(home, 'service', 'install')}`,
  ]);
  assertManager(installed, manager.kind);

  io.out('Checking for updates...');
  const release = await latest().catch((cause: unknown) => { throw new CliError('UPDATE_CHECK_FAILED', 'Could not check for updates.', [
    'Check the connection to api.github.com and registry.npmjs.org, then retry.', 'The service has not been changed.',
  ], { cause }); });
  if (!release || !newerVersion(release.version, installed.version)) {
    io.out(`OpenTig ${installed.version} is up to date.`);
    return 0;
  }
  io.out(`OpenTig ${release.version} is available; the service runs ${installed.version}.`);
  io.out(`What's new: ${release.url}`);
  if (!config.yes && io.confirm && !await io.confirm('Update and restart the service now? Connected browsers reconnect by themselves. [Y/n] ')) {
    io.out(`The service has not been changed. Update later with ${cliCommand(home, 'update')}`);
    return 0;
  }
  return withServiceLock(home, async () => {
    // Read again under the lock: a browser may have updated it since.
    const current = await readInstallation(home);
    if (JSON.stringify(current) !== JSON.stringify(installed) || await manager.read() !== definition) {
      throw new CliError('SERVICE_CHANGED', 'The service changed while the update was being prepared.', [`Check ${cliCommand(home, 'service', 'status')} and retry.`]);
    }
    io.out(`Downloading and verifying OpenTig ${release.version}...`);
    await stageCliRelease(home, release, () => undefined).catch((cause: unknown) => {
      if (cause instanceof CliError) throw cause;
      throw new CliError('UPDATE_DOWNLOAD_FAILED', `Could not prepare OpenTig ${release.version}.`, [
        cause instanceof Error ? cause.message : 'An unexpected error occurred.', 'The service has not been changed.',
      ], { cause });
    });
    const next: ServiceInstallation = { ...installed, manager: manager.kind, version: release.version, layout: 'npm', environmentPath: installed.environmentPath ?? process.env.PATH };
    const runtime = await replaceService(home, manager, installed, definition, next, io, 'update');
    io.out(`OpenTig updated from ${installed.version} to ${release.version}. Connection URL: ${publicOrigin(runtime.host, runtime.port)}`);
    return 0;
  });
}
