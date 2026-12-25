import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { errorCode } from './cli-errors';

const logFile = (home: string) => path.join(home, 'logs/server.log');

async function contents(file: string): Promise<string> {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (errorCode(error) === 'ENOENT') return ''; throw error; }
}

/** The server's log, which the service writes to whatever supervises it. Its previous file completes a recent rotation. */
export async function showLogs(home: string, options: { lines: number; follow: boolean }, io: { out(value: string): void }, signal?: AbortSignal): Promise<number> {
  const file = logFile(home);
  const current = await contents(file);
  let lines = current.split('\n').slice(0, -1);
  if (lines.length < options.lines) lines = [...(await contents(`${file}.1`)).split('\n').slice(0, -1), ...lines];
  if (lines.length === 0) io.out(`Nothing has been logged yet in ${file}`);
  else for (const line of lines.slice(-options.lines)) io.out(line);
  if (options.follow) await followLog(file, Buffer.byteLength(current), io, signal);
  return 0;
}

async function followLog(file: string, from: number, io: { out(value: string): void }, signal?: AbortSignal): Promise<void> {
  let position = from;
  while (!signal?.aborted) {
    await delay(500, undefined, { signal }).catch(() => undefined);
    const size = await stat(file).then((entry) => entry.size, () => 0);
    // A smaller file is a new one: the log was rotated.
    if (size < position) position = 0;
    if (size === position) continue;
    const handle = await open(file, 'r');
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(size - position), 0, size - position, position);
      // Only whole lines, so a character written in two parts is never cut.
      const end = buffer.subarray(0, bytesRead).lastIndexOf(0x0a) + 1;
      if (end === 0) continue;
      position += end;
      io.out(buffer.toString('utf8', 0, end - 1));
    } finally { await handle.close(); }
  }
}

/** The last error in the current log, of those after `since` when given, by its first line. */
export async function lastLoggedError(home: string, since?: string): Promise<{ at: string; message: string } | null> {
  const lines = (await contents(logFile(home))).split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const [, at, message] = /^(\d{4}-\S+Z) \[error\] (.+)$/.exec(lines[index]!) ?? [];
    if (!at || !message || message.startsWith('Cause: ')) continue;
    return since && Date.parse(at) < Date.parse(since) ? null : { at, message };
  }
  return null;
}
