import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { packagedPaths } from './packaged-paths.mjs';

/**
 * Starts the packaged application as a user would, several times, and reports
 * how long each start takes to show its interface. The first one has nothing
 * cached. It fails when the interface never shows, or shows an error page.
 */
const STARTS = 4;
const START_TIMEOUT_MS = 60_000;
/** Running as root, or without user namespaces, as in a container. */
const extraArguments = process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : [];

const { executable, productName } = packagedPaths();
if (process.platform === 'win32' && process.env.GITHUB_ACTIONS !== 'true') {
  throw new Error('On Windows the application always opens the user\'s own data: this check runs only on a disposable GitHub runner.');
}
const home = await mkdtemp(path.join(tmpdir(), 'opentig-startup-'));
const userData = process.platform === 'win32' ? path.join(process.env.APPDATA, productName) : path.join(home, 'config', productName);
if (process.platform === 'win32' && await exists(userData)) throw new Error('Refusing to start over existing OpenTig data.');

try {
  for (let start = 1; start <= STARTS; start++) await measureStart(start);
  process.stdout.write('PACKAGED_STARTUP_OK\n');
} finally {
  await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}

async function measureStart(start) {
  const portFile = path.join(userData, 'DevToolsActivePort');
  await rm(portFile, { force: true });
  const startedAt = Date.now();
  const child = spawn(executable, ['--remote-debugging-port=0', ...extraArguments], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache'), XDG_DATA_HOME: path.join(home, 'data') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4_000); });
  const exited = once(child, 'exit');
  let client;
  try {
    const deadline = startedAt + START_TIMEOUT_MS;
    const port = Number((await until(deadline, 'its debugging port', () => readFile(portFile, 'utf8').catch(() => null))).split('\n')[0]);
    const target = await until(deadline, 'its window', async () => {
      const targets = await fetch(`http://127.0.0.1:${port}/json`).then((response) => response.json()).catch(() => []);
      const page = targets.find((candidate) => candidate.type === 'page');
      if (page?.url.startsWith('data:')) throw new Error('The application opened its error page.');
      return page?.url.startsWith('http') ? page : null;
    });
    client = await connect(target.webSocketDebuggerUrl);
    const times = await until(deadline, 'its interface', () => client.evaluate(`(() => {
      const text = document.body?.innerText ?? '';
      if (document.querySelector('#boot-shell, .splash') || !document.querySelector('#root button')) return null;
      const paint = performance.getEntriesByType('paint').find((entry) => entry.name === 'first-contentful-paint');
      return { page: performance.timeOrigin, paint: paint ? performance.timeOrigin + paint.startTime : null, app: Date.now(), empty: text.trim() === '' };
    })()`));
    if (times.empty) throw new Error('The application showed an empty interface.');
    const since = (time) => time === null ? '?' : `${Math.round(time - startedAt)} ms`;
    process.stdout.write(`Start ${start}: page requested ${since(times.page)}, first paint ${since(times.paint)}, interface ${since(times.app)}\n`);
    client.send('Browser.close').catch(() => undefined);
    if (await Promise.race([exited, delay(15_000, 'timeout', { ref: false })]) === 'timeout') throw new Error('The application did not close.');
  } catch (error) {
    process.stderr.write(stderr);
    throw error;
  } finally {
    client?.close();
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await exited; }
  }
}

async function until(deadline, what, read) {
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`The application did not show ${what} in time.`);
    await delay(20);
  }
}

async function connect(url) {
  const socket = new WebSocket(url);
  await once(socket, 'open');
  const pending = new Map();
  let id = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    id += 1;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  return {
    send,
    evaluate: async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value ?? null,
    close: () => socket.close(),
  };
}

function exists(file) {
  return access(file).then(() => true, () => false);
}
