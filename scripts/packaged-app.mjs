import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** What the checks of a packaged application use to drive it as its user would. */
const START_TIMEOUT_MS = 60_000;

/** `launch` starts it with `--remote-debugging-port=0`, whose port it leaves in `portFile`. */
export async function startApplication(portFile, launch) {
  await rm(portFile, { force: true });
  const child = launch();
  child.stderr?.resume();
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
}

/** As its X does on Windows. A page that closes itself never asks the application. */
export function closeWindow(pid) {
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `for ($i = 0; $i -lt 50; $i++) { $process = Get-Process -Id ${pid}; if ($process.CloseMainWindow()) { exit 0 }; Start-Sleep -Milliseconds 200 }; exit 1`,
  ], (error) => error ? reject(new Error('Windows found no window to close.')) : resolve()));
}

/** Uses a pairing link and returns the session's cookie. */
export async function pairBrowser(origin, link) {
  const token = new URLSearchParams(new URL(link).hash.slice(1)).get('token');
  const paired = await fetch(`${origin}/api/auth/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ token, clientName: 'Check' }) });
  if (!paired.ok) throw new Error(`Could not pair a browser: ${paired.status}.`);
  return paired.headers.get('set-cookie').split(';')[0];
}

export function connectBrowser(origin, cookie) {
  return new WebSocket(`${origin.replace('http', 'ws')}/ws`, { headers: { Cookie: cookie, Origin: origin } });
}

export async function until(deadline, what, read) {
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`The application did not show ${what} in time.`);
    await delay(20);
  }
}

export async function connect(url) {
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
