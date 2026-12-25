import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lastLoggedError, showLogs } from './cli-service-logs';

let home: string;
let file: string;
let output: string[];
const io = { out: (value: string) => { output.push(...value.split('\n')); } };
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'opentig-logs-'));
  file = path.join(home, 'logs/server.log');
  output = [];
  await mkdir(path.dirname(file));
});
afterEach(() => rm(home, { recursive: true, force: true }));

it('prints the last lines, continuing into the file rotated just before', async () => {
  await showLogs(home, { lines: 3, follow: false }, io);
  expect(output[0]).toContain('Nothing has been logged yet');
  output = [];
  await writeFile(`${file}.1`, 'one\ntwo\nthree\n');
  await writeFile(file, 'four\n');
  await showLogs(home, { lines: 3, follow: false }, io);
  expect(output).toEqual(['two', 'three', 'four']);
});

it('follows new lines, whole, through a rotation', async () => {
  await writeFile(file, 'an earlier line that is longer than the next file\n');
  const stop = new AbortController();
  const following = showLogs(home, { lines: 1, follow: true }, io, stop.signal);
  await appendFile(file, 'half a ');
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(output).toHaveLength(1);
  await appendFile(file, 'línea\n');
  await vi.waitFor(() => expect(output.at(-1)).toBe('half a línea'), { timeout: 5_000 });
  await rename(file, `${file}.1`);
  await writeFile(file, 'new file\n');
  await vi.waitFor(() => expect(output.at(-1)).toBe('new file'), { timeout: 5_000 });
  stop.abort();
  await following;
  expect(output).toHaveLength(3);
});

it('finds the last error by its first line, and only since the server started', async () => {
  await writeFile(file, [
    '2026-01-01T10:00:00.000Z [error] Cannot run serve.', 'The cause could not be determined.',
    '2026-01-01T10:00:00.001Z [error] Cause: EACCES', '2026-01-01T11:00:00.000Z [warn] WebSocket closed', '',
  ].join('\n'));
  expect(await lastLoggedError(home)).toEqual({ at: '2026-01-01T10:00:00.000Z', message: 'Cannot run serve.' });
  expect(await lastLoggedError(home, '2026-01-01T10:30:00.000Z')).toBeNull();
});
