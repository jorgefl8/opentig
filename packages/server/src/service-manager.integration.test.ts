import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { spawn } from 'node:child_process';
import { expect, it } from 'vitest';
import { createServiceManager, type ServiceWorker } from './service-manager';

async function cleanup(run: () => Promise<void>, failure: unknown) {
  try { await run(); }
  catch (error) {
    if (!failure) throw error;
    // Do not replace the lifecycle failure with an EBUSY from orphaned processes.
    console.error('Native service cleanup also failed:', error);
  }
}

// Opt-in: uses a unique native supervisor identity and temporary home, never the user's OpenTig service.
it.skipIf(process.env.OPENTIG_SERVICE_INTEGRATION !== '1')('installs, restarts, runs an independent update worker, and removes an isolated native service', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'OpenTig service & spaces-'));
  const manager = await createServiceManager(home, `opentig-test-${randomUUID()}`);
  const entry = path.join(home, 'fixture.mjs');
  const workerEntry = path.join(home, 'worker.mjs');
  const read = (name: string) => readFile(path.join(home, name), 'utf8');
  const wait = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 100; i++) { if (await check().catch(() => false)) return; await delay(300); }
    throw new Error('Native service did not reach the expected state.');
  };
  const alive = (pid: string) => { try { process.kill(Number(pid), 0); return true; } catch { return false; } };
  let worker: ServiceWorker | undefined;
  let failure: unknown;
  try {
    await writeFile(entry, `import fs from 'node:fs'; import { spawn } from 'node:child_process'; const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); fs.writeFileSync(${JSON.stringify(path.join(home, 'child-pid'))}, String(child.pid)); fs.writeFileSync(${JSON.stringify(path.join(home, 'pid'))}, String(process.pid)); setInterval(() => {}, 1000);`);
    await writeFile(workerEntry, `import fs from 'node:fs'; import { setTimeout } from 'node:timers/promises'; fs.writeFileSync(${JSON.stringify(path.join(home, 'worker-started'))}, 'yes'); for (let i = 0; i < 600; i++) { if (fs.existsSync(${JSON.stringify(path.join(home, 'worker-continue'))})) { fs.writeFileSync(${JSON.stringify(path.join(home, 'worker-survived'))}, 'yes'); process.exit(0); } await setTimeout(100); } process.exit(1);`);
    const definition = manager.render({ nodeExecutable: process.execPath, cliEntrypoint: entry, home, host: '127.0.0.1', port: 6767, environmentPath: process.env.PATH });
    expect(manager.owns(definition)).toBe(true);
    await manager.write(definition);
    expect(await manager.read()).not.toBeNull();
    await manager.restart();
    await wait(async () => (await manager.status()).running && Number(await read('pid')) > 0);
    const firstPid = await read('pid');
    const firstChildPid = await read('child-pid');
    worker = await manager.launchWorker(process.execPath, workerEntry);
    await wait(async () => await read('worker-started') === 'yes');
    await manager.restart();
    await wait(async () => (await manager.status()).running && await read('pid') !== firstPid && !alive(firstPid) && !alive(firstChildPid));
    await writeFile(path.join(home, 'worker-continue'), 'yes');
    await wait(async () => await read('worker-survived') === 'yes');
    const finalPid = await read('pid');
    const finalChildPid = await read('child-pid');
    await manager.stop();
    await wait(async () => !alive(finalPid) && !alive(finalChildPid));
    await manager.remove();
    expect(await manager.read()).toBeNull();
  } catch (error) { failure = error; throw error; } finally { await cleanup(async () => {
    await worker?.cleanup();
    if (await manager.read() !== null) { await manager.stop(); await manager.remove(); }
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, failure); }
}, 120_000);

it.skipIf(process.env.OPENTIG_SERVICE_INTEGRATION !== '1')('starts again by itself after its process dies, and stays stopped once stopped', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'OpenTig recovery-'));
  const manager = await createServiceManager(home, `opentig-test-${randomUUID()}`);
  const entry = path.join(home, 'fixture.mjs');
  const pid = async () => Number(await readFile(path.join(home, 'pid'), 'utf8').catch(() => '0'));
  const started = async (previous: number, seconds: number) => {
    for (let i = 0; i < seconds; i++) { const current = await pid(); if (current > 0 && current !== previous) return current; await delay(1_000); }
    throw new Error(`The service was not running again after ${seconds} seconds.`);
  };
  let failure: unknown;
  try {
    await writeFile(entry, `import fs from 'node:fs'; if (fs.existsSync(${JSON.stringify(path.join(home, 'blocked'))})) process.exit(1); fs.writeFileSync(${JSON.stringify(path.join(home, 'pid'))}, String(process.pid)); setInterval(() => {}, 1000);`);
    const definition = manager.render({ nodeExecutable: process.execPath, cliEntrypoint: entry, home, host: '127.0.0.1', port: 6767, environmentPath: process.env.PATH });
    // On Windows, begin with a task as earlier versions registered it, which stayed down.
    const registered = manager.refresh ? definition.replace(/<TimeTrigger>.*<\/TimeTrigger>/, '').replace(/<Command>.*?<\/Command><Arguments>--headless &quot;(.*?)&quot; /, '<Command>$1</Command><Arguments>') : definition;
    await manager.write(registered);
    await manager.restart();
    const first = await started(0, 30);
    if (manager.refresh) {
      expect(await manager.read()).not.toContain('<TimeTrigger>');
      await manager.refresh((await manager.read())!);
      expect(await manager.read()).toContain('<TimeTrigger>');
      expect(await manager.status()).toMatchObject({ running: true, enabled: true });
      expect(await manager.ownsRuntime!(first)).toBe(true);
      expect(await pid()).toBe(first);
    }
    process.kill(first, 'SIGKILL');
    // Task Scheduler starts it again within a minute or so; the other supervisors, within seconds.
    let second = await started(first, 150);
    if (process.platform !== 'win32') {
      // Asked to end by something else, and then unable to start for a while, as with its port taken.
      await writeFile(path.join(home, 'blocked'), '');
      process.kill(second, 'SIGTERM');
      await delay(12_000);
      expect(await pid()).toBe(second);
      await rm(path.join(home, 'blocked'));
      second = await started(second, 30);
    }
    await manager.stop();
    await delay(process.platform === 'win32' ? 75_000 : 8_000);
    expect(await pid()).toBe(second);
    expect((await manager.status()).running).toBe(false);
  } catch (error) { failure = error; throw error; } finally { await cleanup(async () => {
    if (await manager.read() !== null) { await manager.stop(); await manager.remove(); }
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, failure); }
}, 330_000);

it.skipIf(process.env.OPENTIG_SERVICE_INTEGRATION !== '1')('keeps pairing links out of what a managed service prints, which its supervisor stores', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'OpenTig output-'));
  await mkdir(path.join(home, 'service'));
  const entry = path.resolve(import.meta.dirname, '../dist/bin.mjs');
  const { createServer } = await import('node:net');
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = String((socket.address() as { port: number }).port);
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const child = spawn(process.execPath, [entry, 'serve', '--port', port, '--home', home], { env: { ...process.env, OPENTIG_SERVICE_HOME: home } });
  let output = '';
  child.stdout.on('data', chunk => { output += String(chunk); });
  child.stderr.on('data', chunk => { output += String(chunk); });
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    for (let i = 0; i < 60 && !output.includes('Pair a browser with:'); i++) await delay(500);
    expect(output).toContain('Pair a browser with:');
    expect(output).not.toMatch(/\/pair#|token|Pairing code/);
  } finally {
    child.kill();
    await exited;
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}, 60_000);

it.skipIf(process.env.OPENTIG_SERVICE_INTEGRATION !== '1')('installs the built CLI outside its source package and retains data after uninstall', async () => {
  const { createServer } = await import('node:net');
  const { manageCliService } = await import('./cli-service');
  const { parseCliArguments } = await import('./cli-config');
  const { readInstallation } = await import('./service-installation');
  const home = await mkdtemp(path.join(os.tmpdir(), 'OpenTig managed CLI &-'));
  const supervisor = await createServiceManager(home, `opentig-test-${randomUUID()}`);
  // Linux preflight would enable lingering for the real user. It is not needed
  // for this isolated test; CI explicitly prepares its disposable user manager.
  const manager = process.platform === 'linux' ? { ...supervisor, preflight: async () => undefined } : supervisor;
  const socket = createServer();
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  const config = (action: string) => parseCliArguments(['service', action, '--home', home, ...(action === 'install' ? ['--port', String(port)] : [])]);
  const io = { out: (message: string) => console.info(message) };
  let failure: unknown;
  try {
    await writeFile(path.join(home, 'retained.txt'), 'private data');
    // Another application's listener is detected before touching the supervisor.
    const blocker = createServer();
    await new Promise<void>(resolve => blocker.listen(port, '127.0.0.1', resolve));
    try {
      await expect(manageCliService(config('install'), io, manager)).rejects.toMatchObject({ code: 'PORT_IN_USE' });
      expect(await manager.read()).toBeNull();
      expect(blocker.listening).toBe(true);
    } finally { await new Promise<void>(resolve => blocker.close(() => resolve())); }
    expect(await manageCliService(config('install'), io, manager)).toBe(0);
    // Reinstalling our own live listener must not conflict with itself.
    expect(await manageCliService(config('install'), io, manager)).toBe(0);
    expect((await readInstallation(home))?.manager).toBe(manager.kind);
    {
      // The npx-installed command runs the real managed runtime without a global package.
      const { installCliCommand } = await import('./cli-command');
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const { OPEN_TIG_APP_VERSION } = await import('./version');
      await installCliCommand({ home, node: process.execPath, environment: process.env, modifyPath: false });
      const env = { ...process.env, OPENTIG_HOME: '' };
      const { stdout } = process.platform === 'win32'
        ? await promisify(execFile)(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `""${path.join(home, 'bin/opentig.cmd')}" --version"`], { env, windowsVerbatimArguments: true })
        : await promisify(execFile)(path.join(home, 'bin/opentig'), ['--version'], { env });
      expect(stdout.trim()).toBe(OPEN_TIG_APP_VERSION);
    }
    expect(await manageCliService(config('status'), io, manager)).toBe(0);
    expect(await manageCliService(config('restart'), io, manager)).toBe(0);
    // Native startup failures must survive hidden wrappers and precede the timeout.
    const current = (await readInstallation(home))!;
    const entry = path.join(home, 'service', `app-${current.version}`, 'dist/bin.mjs');
    await manager.write(manager.render({ nodeExecutable: process.execPath, cliEntrypoint: entry, home,
      host: '127.0.0.1', port, environmentPath: home }));
    await expect(manageCliService(config('restart'), io, manager)).rejects.toMatchObject({ code: 'GIT_UNAVAILABLE' });
    expect(await manageCliService(config('uninstall'), io, manager)).toBe(0);
    expect(await readFile(path.join(home, 'retained.txt'), 'utf8')).toBe('private data');
    expect(await readInstallation(home)).toBeNull();
  } catch (error) { failure = error; throw error; } finally { await cleanup(async () => {
    if (await manager.read() !== null) { await manager.stop(); await manager.remove(); }
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, failure); }
}, 180_000);
