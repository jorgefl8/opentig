import { createServer, type AddressInfo, type Socket } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isAffirmative, offerPairing, publicOrigin, refuseActiveRuntime, runCli, runsAs, startOnConfiguredPort } from './cli';
import { parseCliArguments, type OpenTigCliConfig } from './cli-config';
import { loadOrCreateAdminToken, newInstanceId, prepareCliHome, readRuntimeState, resolveCliPaths, writeRuntimeState } from './cli-home';

const directories: string[] = [];
afterEach(async () => Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))));

/** The record a server leaves in its home, with this test's own process as the server's. */
async function runtimeRecord(directory: string, port: number) {
  const paths = resolveCliPaths(directory);
  await prepareCliHome(paths);
  await loadOrCreateAdminToken(paths.adminToken);
  await writeRuntimeState(paths.runtimeState, {
    pid: process.pid, host: '127.0.0.1', port, protocolVersion: 1, appVersion: 'test', instanceId: newInstanceId(), startedAt: new Date().toISOString(),
  });
  return paths;
}

describe('OpenTig CLI runtime helpers', () => {
  it('resets only saved access configuration in the selected home and leaves pairing and preferences intact', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'opentig-cli-reset-'));
    directories.push(directory);
    await mkdir(path.join(directory, 'server'));
    await writeFile(path.join(directory, 'server/web-access.json'), '{invalid settings');
    await writeFile(path.join(directory, 'server/sessions.json'), 'paired sessions sentinel');
    await writeFile(path.join(directory, 'settings.json'), 'preferences sentinel');
    const output: string[] = [];
    expect(await runCli(['reset-access', '--home', directory], {}, { out: value => output.push(value), error: value => output.push(value) })).toBe(0);
    await expect(readFile(path.join(directory, 'server/web-access.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(path.join(directory, 'server/sessions.json'), 'utf8')).toBe('paired sessions sentinel');
    expect(await readFile(path.join(directory, 'settings.json'), 'utf8')).toBe('preferences sentinel');
    expect(output.join(' ')).toContain('It applies once OpenTig restarts');
  });
  it('only says it stops with a terminal when there is one', () => {
    expect(runsAs(true, 'linux', false)).toBe('service-at-boot');
    expect(runsAs(true, 'win32', false)).toBe('service-at-login');
    expect(runsAs(false, 'linux', true)).toBe('terminal');
    expect(runsAs(false, 'linux', false)).toBe('other');
  });
  it('prints usable loopback URLs for wildcard listeners', () => {
    expect(publicOrigin('0.0.0.0', 6767)).toBe('http://127.0.0.1:6767');
    expect(publicOrigin('::', 6767)).toBe('http://[::1]:6767');
    expect(publicOrigin('192.168.1.5', 7000)).toBe('http://192.168.1.5:7000');
  });

  it('fails clearly instead of changing the configured port after a conflict', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const address = blocker.address();
    if (!address || typeof address === 'string') throw new Error('Test listener did not expose a port.');
    const directory = await mkdtemp(path.join(tmpdir(), 'opentig-cli-port-'));
    directories.push(directory);
    const clientRoot = path.join(directory, 'client');
    await mkdir(clientRoot);
    await writeFile(path.join(clientRoot, 'index.html'), '<!doctype html>');
    const base = {
      appVersion: 'test', auth: { consumeDesktopSecret: () => false },
      settingsPath: path.join(directory, 'settings.json'), aiLogPath: path.join(directory, 'ai-log.jsonl'),
      serverDataPath: path.join(directory, 'server'), clientRoot, platform: 'win32' as const,
      host: '127.0.0.1', trash: { available: true, trashItem: async () => undefined },
    };
    await expect(startOnConfiguredPort(base, address.port)).rejects.toThrow(`Port ${address.port}`);
    await writeFile(path.join(directory, 'desktop-server.json'), JSON.stringify({
      version: 4, webAccessEnabled: false, lanAccessEnabled: false, publicOrigin: null,
      listenerHost: '127.0.0.1', listenerPort: address.port,
    }));
    // Saved configuration overrides startup flags, including the error's port.
    await expect(startOnConfiguredPort(base, 0)).rejects.toThrow(`Port ${address.port}`);
    await new Promise<void>((resolve, reject) => blocker.close((error) => error ? reject(error) : resolve()));
  });

  it('starts over the record of a server that ended, though another program now has its process id', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'opentig-cli-ended-'));
    directories.push(directory);
    const listener = createServer();
    await new Promise<void>((resolve) => { listener.listen(0, '127.0.0.1', resolve); });
    const { port } = listener.address() as AddressInfo;
    await new Promise((resolve) => { listener.close(resolve); });
    const paths = await runtimeRecord(directory, port);
    // The id is this test's own process, which listens on nothing.
    await refuseActiveRuntime(parseCliArguments(['serve', '--home', directory]), 'production', 300);
    await expect(readRuntimeState(paths.runtimeState)).rejects.toMatchObject({ code: 'RUNTIME_MISSING' });
  });

  it('does not start beside a server that listens but does not answer', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'opentig-cli-hung-'));
    directories.push(directory);
    const connections: Socket[] = [];
    const hung = createServer((connection) => { connections.push(connection); });
    await new Promise<void>((resolve) => { hung.listen(0, '127.0.0.1', resolve); });
    try {
      const paths = await runtimeRecord(directory, (hung.address() as AddressInfo).port);
      await expect(refuseActiveRuntime(parseCliArguments(['serve', '--home', directory]), 'production', 300)).rejects.toThrow();
      await expect(readRuntimeState(paths.runtimeState)).resolves.toMatchObject({ pid: process.pid });
    } finally {
      for (const connection of connections) connection.destroy();
      await new Promise((resolve) => { hung.close(resolve); });
    }
  });

  it('refuses pair when no runtime state exists', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'opentig-cli-pair-'));
    directories.push(directory);
    const errors: string[] = [];
    await expect(runCli(['pair', '--home', directory], {}, { out: () => undefined, error: (value) => errors.push(value) })).resolves.toBe(1);
    expect(errors.join('\n')).toContain('No running OpenTig server');
  });

  it('accepts an empty, y, or yes answer and declines anything else', () => {
    for (const answer of ['', 'y', 'Y', 'yes', 'YES', ' y ']) expect(isAffirmative(answer)).toBe(true);
    for (const answer of ['n', 'N', 'no', 'yep', 'x']) expect(isAffirmative(answer)).toBe(false);
  });

  it('asks before pairing after an interactive service install and pairs without asking otherwise', async () => {
    const config = { home: '/opentig-home' } as OpenTigCliConfig;
    const run = async (answer?: boolean) => {
      const output: string[] = [];
      const questions: string[] = [];
      let paired = false;
      await offerPairing(config, {
        out: value => output.push(value), error: value => output.push(value),
        ...(answer === undefined ? {} : { confirm: async (question: string) => { questions.push(question); return answer; } }),
      }, 'production', async () => { paired = true; return 0; });
      return { output: output.join('\n'), questions, paired };
    };
    expect(await run(true)).toMatchObject({ paired: true, questions: ['Pair a device now? [Y/n] '] });
    const declined = await run(false);
    expect(declined.paired).toBe(false);
    expect(await run()).toMatchObject({ paired: true, questions: [] });
  });
});
