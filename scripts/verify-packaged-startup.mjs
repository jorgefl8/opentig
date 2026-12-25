import { execFile, spawn } from 'node:child_process';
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
 * On Windows it then keeps the application running without its window.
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
  if (process.platform === 'win32') await checkBackground();
  process.stdout.write('PACKAGED_STARTUP_OK\n');
} finally {
  await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}

function launch(...args) {
  return spawn(executable, [...args, ...extraArguments], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache'), XDG_DATA_HOME: path.join(home, 'data') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

/**
 * A paired browser stays connected through closing the window, which asks first; the application then
 * opens again from a second launch, starts at sign-in without a window, and quits once told to.
 */
async function checkBackground() {
  const portFile = path.join(userData, 'DevToolsActivePort');
  const start = async (...args) => {
    await rm(portFile, { force: true });
    const child = launch('--remote-debugging-port=0', ...args);
    child.stderr.resume();
    const exited = once(child, 'exit');
    const port = Number((await until(Date.now() + START_TIMEOUT_MS, 'its debugging port', () => readFile(portFile, 'utf8').catch(() => null))).split('\n')[0]);
    const pages = async () => (await fetch(`http://127.0.0.1:${port}/json`).then((response) => response.json())).filter((target) => target.type === 'page');
    const page = async () => {
      const target = await until(Date.now() + START_TIMEOUT_MS, 'its window', async () => (await pages()).find((candidate) => candidate.url.startsWith('http')));
      const client = await connect(target.webSocketDebuggerUrl);
      await until(Date.now() + START_TIMEOUT_MS, 'its interface', () => client.evaluate("Boolean(document.querySelector('#root button') && !document.querySelector('#boot-shell, .splash'))"));
      return client;
    };
    return { child, exited, page, pages, closed: () => until(Date.now() + 20_000, 'a closed window', async () => (await pages()).length === 0) };
  };
  const signInEntry = () => new Promise((resolve) => execFile('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', productName], (error, stdout) => resolve(error ? '' : stdout)));
  // As its X does. A page that closes itself never asks the application.
  const closeWindow = (child) => new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `for ($i = 0; $i -lt 50; $i++) { $process = Get-Process -Id ${child.pid}; if ($process.CloseMainWindow()) { exit 0 }; Start-Sleep -Milliseconds 200 }; exit 1`,
  ], (error) => error ? reject(new Error('Windows found no window to close.')) : resolve()));
  const expect = (condition, message) => { if (!condition) throw new Error(message); };
  const running = [];
  try {
    let app = await start();
    running.push(app.child);
    let page = await app.page();
    const status = await page.evaluate('opentigDesktop.webAccess.setEnabled(true)');
    const { origin } = new URL(status.localEndpoint);
    const link = await page.evaluate(`opentigDesktop.webAccess.createPairingLink(${JSON.stringify(origin)})`);
    const token = new URLSearchParams(new URL(link.url).hash.slice(1)).get('token');
    const paired = await fetch(`${origin}/api/auth/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ token, clientName: 'Check' }) });
    expect(paired.ok, `Could not pair a browser: ${paired.status}.`);
    const browser = new WebSocket(`${origin.replace('http', 'ws')}/ws`, { headers: { Cookie: paired.headers.get('set-cookie').split(';')[0], Origin: origin } });
    await once(browser, 'open');
    let disconnected = false;
    browser.addEventListener('close', () => { disconnected = true; });

    await closeWindow(app.child);
    await until(Date.now() + 10_000, 'its question before closing', () => page.evaluate("document.body.innerText.includes('Keep OpenTig running?')"));
    // The window may be gone before this is answered.
    page.evaluate("[...document.querySelectorAll('button')].find((button) => button.textContent === 'Keep running').click()").catch(() => undefined);
    await app.closed();
    await delay(3_000);
    expect(app.child.exitCode === null && !disconnected, 'Closing the window ended the application or disconnected the browser.');
    process.stdout.write('Background: the browser stayed connected without a window\n');

    // The first process shows its window again and the second one leaves.
    const second = launch();
    second.stderr.resume();
    page = await app.page();
    expect(app.child.exitCode === null, 'Opening the application again replaced the one running.');
    expect((await page.evaluate('opentigDesktop.background.setOpenAtLogin(true)')).openAtLogin === true, 'It was not set to open at sign-in.');
    expect((await signInEntry()).includes('--background'), 'Windows does not have it among what opens at sign-in.');
    browser.close();
    app.child.kill();
    await app.exited;

    app = await start('--background');
    running.push(app.child);
    await until(Date.now() + START_TIMEOUT_MS, 'its server', () => fetch(`${origin}/readyz`).then((response) => response.ok, () => false));
    await delay(3_000);
    expect((await app.pages()).length === 0, 'Starting at sign-in opened a window.');
    process.stdout.write('Background: started at sign-in without a window\n');
    launch().stderr.resume();
    page = await app.page();
    const off = await page.evaluate('opentigDesktop.background.setKeepRunning(false)');
    expect(off.keepRunning === false && off.openAtLogin === false && await signInEntry() === '', 'Turning it off left it opening at sign-in.');
    await closeWindow(app.child);
    if (await Promise.race([app.exited, delay(20_000, 'timeout', { ref: false })]) === 'timeout') throw new Error('The application kept running after its window closed.');
    process.stdout.write('Background: quits with its window when turned off\n');
  } finally {
    for (const child of running) if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}

async function measureStart(start) {
  const portFile = path.join(userData, 'DevToolsActivePort');
  await rm(portFile, { force: true });
  const startedAt = Date.now();
  const child = launch('--remote-debugging-port=0');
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
  socket.addEventListener('close', () => {
    for (const { reject } of pending.values()) reject(new Error('The window closed while it was being read.'));
    pending.clear();
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.resolve(message);
    pending.delete(message.id);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  return {
    send,
    evaluate: async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value ?? null,
    close: () => socket.close(),
  };
}

function exists(file) {
  return access(file).then(() => true, () => false);
}
