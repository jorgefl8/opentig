import { lookup } from 'node:dns/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { CliError, cliCommand, errorCode } from './cli-errors';
import { loadStartupNetwork, type NetworkConfig } from './network-settings';
import { DEFAULT_SERVER_HOST } from '../../../src/shared/server-config';
import type { OpenTigCliConfig } from './cli-config';

export async function cliNetwork(config: Pick<OpenTigCliConfig, 'home' | 'host' | 'port'>): Promise<NetworkConfig & { savedListener: boolean }> {
  try {
    const { network, savedListener } = await loadStartupNetwork({ settingsPath: path.join(config.home, 'settings.json'), serverDataPath: path.join(config.home, 'server'),
      mode: 'web-access', host: config.host, port: config.port });
    return { ...network, savedListener };
  } catch (cause) {
    throw new CliError('ACCESS_SETTINGS_INVALID', 'Could not load the saved web access settings.', [
      `Check ${path.join(config.home, 'server/web-access.json')} and its permissions.`,
      `To restore startup address and browser access, run ${cliCommand(config.home, 'reset-access')} and restart this instance.`,
      'Resetting access preserves paired browsers but removes the saved listener and access switches.',
    ], { cause });
  }
}

export function listenerError(error: unknown, config: Pick<OpenTigCliConfig, 'home' | 'host' | 'port'>, network: NetworkConfig & { savedListener?: boolean }, command: string, freePort?: number): unknown {
  const code = errorCode(error);
  const address = `${network.listenerHost.includes(':') ? `[${network.listenerHost}]` : network.listenerHost}:${network.listenerPort}`;
  const saved = network.savedListener || network.listenerHost !== config.host || network.listenerPort !== config.port;
  const reset = ['This address was saved in Settings → Web access, which wins over --host and --port. Change it there, or go back to the default one.',
    `To go back: ${cliCommand(config.home, 'reset-access')}`,
    'That removes the saved address and access switches, and keeps paired browsers.'];
  if (code === 'EADDRINUSE') return new CliError('PORT_IN_USE', `Port ${network.listenerPort} is already in use (${address}).`, [
    'Close the application using it, which may be OpenTig Desktop, or use another port.', ...saved ? reset
      : freePort !== undefined ? [`Use a free one: ${cliCommand(config.home, ...command.split(' '), ...config.host === DEFAULT_SERVER_HOST ? [] : ['--host', config.host], '--port', String(freePort))}`] : [],
  ], { cause: error });
  const context = saved ? reset : [];
  if (code === 'EADDRNOTAVAIL' || code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new CliError('HOST_UNAVAILABLE', `Cannot listen on ${address}: this host is not available on this machine.`, [
    'Use a local listening address, such as 127.0.0.1 for access from this computer.', ...context,
  ], { cause: error });
  if (code === 'EACCES' || code === 'EPERM') return new CliError('LISTENER_PERMISSION_DENIED', `Permission denied when listening on ${address}.`, [
    'Check OS port restrictions and choose an allowed port. Do not run the server as administrator.', ...context,
  ], { cause: error });
  return error;
}

/** The next port that can be listened on now, or undefined when none of the ones after it can. */
export async function nextFreePort(network: NetworkConfig): Promise<number | undefined> {
  for (let port = network.listenerPort + 1; port <= Math.min(network.listenerPort + 20, 65_535); port++) {
    if (await listenOnce(network.listenerHost, port).then(() => true, () => false)) return port;
  }
  return undefined;
}

/** Whether what listens there is OpenTig, such as its desktop app. */
async function isOpenTig(network: NetworkConfig): Promise<boolean> {
  const host = ['0.0.0.0', '::'].includes(network.listenerHost) ? '127.0.0.1' : network.listenerHost;
  try {
    const response = await fetch(`http://${host.includes(':') ? `[${host}]` : host}:${network.listenerPort}/readyz`, { signal: AbortSignal.timeout(2_000) });
    const identity = await response.json() as { status?: unknown; appVersion?: unknown; protocolVersion?: unknown } | null;
    return identity?.status === 'ready' && typeof identity.appVersion === 'string' && typeof identity.protocolVersion === 'number';
  } catch { return false; }
}

/** Who has the port, as far as it can be told. */
export async function portUser(network: NetworkConfig): Promise<string> {
  return await isOpenTig(network) ? 'OpenTig, probably its desktop app' : 'another application';
}

export async function listenOnce(host: string, port: number): Promise<void> {
  const socket = createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.listen(port, host, resolve);
    });
  } finally { if (socket.listening) await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve())); }
}

/** Same bind semantics as OpenTigServer; advisory only, the real bind still handles races. */
export async function assertListenerAvailable(config: Pick<OpenTigCliConfig, 'home' | 'host' | 'port'>, network: NetworkConfig & { savedListener?: boolean }, command: string): Promise<void> {
  try { await listenOnce(network.listenerHost, network.listenerPort); }
  catch (error) {
    const freePort = errorCode(error) === 'EADDRINUSE' && !network.savedListener ? await nextFreePort(network) : undefined;
    throw listenerError(error, config, network, command, freePort);
  }
}

export async function sameListener(network: NetworkConfig, runtime: { host: string; port: number }): Promise<boolean> {
  if (network.listenerPort !== runtime.port) return false;
  if (network.listenerHost === runtime.host) return true;
  try { return (await lookup(network.listenerHost)).address === runtime.host; }
  catch { return false; }
}
