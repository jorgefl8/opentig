import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CliProcessRunner } from '../ai/CliProcessRunner';
import { GitHubSignIn } from './GitHubSignIn';

const closing: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); vi.unstubAllEnvs(); });

// What GitHub CLI prints without a terminal; with a token in its environment, it refuses to sign in.
const GH = `
if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) process.exit(1);
if (process.argv.slice(2).join(' ') !== 'auth login --hostname github.com --web --skip-ssh-key') process.exit(2);
console.error('\\n! First copy your one-time code: AB12-CD34\\nOpen this URL to continue in your web browser: https://github.com/login/device');
setTimeout(() => process.exit(0), 300);`;

it('hands over GitHub CLI\'s link and code, and ends once the new account is known', async () => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opentig-gh-sign-in-')));
  closing.push(() => rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  await writeFile(path.join(home, 'gh.mjs'), GH);
  const executable = path.join(home, process.platform === 'win32' ? 'gh.cmd' : 'gh');
  await writeFile(executable, process.platform === 'win32' ? `@echo off\r\n"${process.execPath}" "%~dp0gh.mjs" %*\r\n` : `#!/bin/sh\nexec '${process.execPath}' '${path.join(home, 'gh.mjs')}' "$@"\n`, { mode: 0o755 });
  vi.stubEnv('GH_TOKEN', 'from-the-environment');
  const runner = new CliProcessRunner();
  closing.push(() => runner.close());
  let known!: () => void;
  const status = vi.fn(() => new Promise<never>((resolve) => { known = resolve as () => void; }));
  const signIn = new GitHubSignIn({ detect: async () => ({ state: 'available', candidate: { executable, env: {} } }) as never, status }, runner);

  const { id } = await signIn.start('a');
  await vi.waitFor(() => expect(signIn.status('a', id)).toMatchObject({ state: 'waiting', url: 'https://github.com/login/device', code: 'AB12-CD34' }), { timeout: 10_000 });
  expect(() => signIn.status('b', id)).toThrow('no longer in progress');
  await vi.waitFor(() => expect(status).toHaveBeenCalledWith(true), { timeout: 10_000 });
  expect(signIn.status('a', id).state).toBe('waiting');
  known();
  await vi.waitFor(() => expect(signIn.status('a', id).state).toBe('succeeded'));
});
