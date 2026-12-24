import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiAccountHarnessId, CliSignIn, Preferences } from '../../shared/contracts';
import { AiAccounts } from './AiAccounts';
import { CliEnvironment } from './CliEnvironment';
import { CliProcessRunner } from './CliProcessRunner';
import { CliResolver } from './CliResolver';
import { ClaudeProvider } from './providers/ClaudeProvider';

const closing: Array<() => Promise<unknown>> = [];
beforeEach(() => { for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GROK_HOME', 'CLAUDE_CODE_OAUTH_TOKEN']) vi.stubEnv(key, undefined); });
afterEach(async () => { for (const close of closing.splice(0).reverse()) await close(); vi.unstubAllEnvs(); });

/** Behaves as the real one where it matters: the account is in the folder its variable names. */
const CLAUDE = `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const home = process.env.CLAUDE_CONFIG_DIR ?? path.join(process.env.TEST_HOME, '.claude');
const auth = path.join(home, '.credentials.json');
const args = process.argv.slice(2).join(' ');
if (args === '--version') console.log('2.0.0 (Claude Code)');
else if (args === 'auth status --json') {
  const account = existsSync(auth) ? JSON.parse(readFileSync(auth, 'utf8')) : null;
  console.log(JSON.stringify({ loggedIn: account !== null, ...account, token: process.env.CLAUDE_CODE_OAUTH_TOKEN }));
  process.exit(account ? 0 : 1);
} else if (args === 'auth login') {
  process.stdout.write('Opening browser to sign in…\\nIf the browser didn\\'t open, visit:\\nhttps://claude.ai/oauth/auth');
  setTimeout(() => process.stdout.write('orize?state=abc\\nPaste code here if prompted > '), 50);
  process.stdin.once('data', (code) => {
    if (String(code).trim() !== 'good') { console.error('That code wasn\\'t accepted.'); process.exit(1); }
    writeFileSync(auth, '{"email":"alice@example.com","subscriptionType":"max"}'); process.exit(0);
  });
}`;
const CODEX = `
const args = process.argv.slice(2).join(' ');
if (args === '--version') console.log('codex-cli 1.0.0');
else if (args === 'login --device-auth') { console.error('Error: device code login is not enabled'); process.exit(1); }
else { console.error('Not logged in'); process.exit(1); }`;

async function setup() {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opentig-ai-accounts-')));
  closing.push(() => rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const bin = path.join(home, 'bin');
  await mkdir(bin);
  for (const [name, source] of [['claude', CLAUDE], ['codex', CODEX]] as const) {
    await writeFile(path.join(bin, `${name}.mjs`), source);
    if (process.platform === 'win32') await writeFile(path.join(bin, `${name}.cmd`), `@echo off\r\n"${process.execPath}" "%~dp0${name}.mjs" %*\r\n`);
    else await writeFile(path.join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${path.join(bin, `${name}.mjs`)}' "$@"\n`, { mode: 0o755 });
  }
  const preferences: Pick<Preferences, 'aiAccountHomes' | 'aiExecutablePaths'> = { aiAccountHomes: {}, aiExecutablePaths: {} };
  const environment = new CliEnvironment({ platform: process.platform, home, env: { PATH: bin, TEST_HOME: home, ...(process.env.PATHEXT ? { PATHEXT: process.env.PATHEXT } : {}) } }, async () => ({}));
  const resolver = new CliResolver(environment, () => preferences);
  const runner = new CliProcessRunner();
  closing.push(() => runner.close());
  const signedIn = vi.fn();
  const accounts = new AiAccounts(resolver, runner, () => preferences, signedIn, home);
  const account = async (folder: string, email?: string) => {
    await mkdir(path.join(home, folder), { recursive: true });
    await writeFile(path.join(home, folder, email ? '.credentials.json' : '.claude.json'), JSON.stringify(email ? { email, subscriptionType: 'pro' } : {}));
    return path.join(home, folder);
  };
  const until = async (id: string, state: CliSignIn['state']) => {
    await vi.waitFor(() => expect(accounts.signIn('a', id).state).toBe(state), { timeout: 10_000 });
    return accounts.signIn('a', id);
  };
  const list = async (harness: AiAccountHarnessId = 'claude') => (await accounts.list(harness)).map(({ folder: name, state, email, selected }) => [name.replaceAll('\\', '/'), state, email, selected]);
  return { home, preferences, resolver, runner, signedIn, accounts, account, until, list };
}

describe('accounts', () => {
  it('lists the default first and those in used folders beside it, each with its own session', async () => {
    const { home, account, list } = await setup();
    await account('.claude', 'alice@example.com');
    await account('.claude-work', 'bob@example.com');
    await account('.claude-old');
    // Another program's folder, with nothing of Claude Code's in it.
    await mkdir(path.join(home, '.claude-notes'));

    expect(await list()).toEqual([
      ['~/.claude', 'signed-in', 'alice@example.com', true],
      ['~/.claude-old', 'signed-out', undefined, false],
      ['~/.claude-work', 'signed-in', 'bob@example.com', false],
    ]);
  });

  it('shows the default before its first sign-in, without creating its folder', async () => {
    const { home, list } = await setup();
    expect(await list('codex')).toEqual([['~/.codex', 'signed-out', undefined, true]]);
    expect(existsSync(path.join(home, '.codex'))).toBe(false);
  });

  it('takes the folder the environment names as the default, and can still choose the CLI\'s own', async () => {
    const { home, preferences, resolver, runner, account, list } = await setup();
    await account('.claude', 'alice@example.com');
    vi.stubEnv('CLAUDE_CONFIG_DIR', await account('.claude-work', 'bob@example.com'));
    vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'from-the-environment');

    preferences.aiAccountHomes = { claude: path.join(home, '.claude') };
    expect(await list()).toEqual([['~/.claude-work', 'signed-in', 'bob@example.com', false], ['~/.claude', 'signed-in', 'alice@example.com', true]]);
    // What generates runs with the chosen account, and nothing in the environment wins over it.
    const [candidate] = await resolver.discover('claude');
    const result = await runner.run(candidate!.executable, ['auth', 'status', '--json'], { env: candidate!.env, removeEnv: candidate!.unset ?? [] });
    expect(JSON.parse(result.stdout)).toEqual({ loggedIn: true, email: 'alice@example.com', subscriptionType: 'pro' });
  });

  it('says that the chosen folder is gone instead of using another account', async () => {
    const { home, preferences, resolver, runner, account, list } = await setup();
    await account('.claude', 'alice@example.com');
    preferences.aiAccountHomes = { claude: path.join(home, '.claude-gone') };

    expect(await list()).toContainEqual(['~/.claude-gone', 'missing', undefined, true]);
    const status = await new ClaudeProvider(resolver, runner).status();
    expect(status).toMatchObject({ availability: 'error', authStatus: 'unauthenticated' });
    expect(status.message).toContain('no longer exists');
    expect(existsSync(path.join(home, '.claude-gone'))).toBe(false);
  });

  it('lists every copy of a CLI, also while one is configured', async () => {
    const { home, preferences, accounts } = await setup();
    preferences.aiExecutablePaths = { claude: path.join(home, 'elsewhere') };
    const copies = await accounts.executables('claude');
    expect(copies[0]).toMatchObject({ version: '2.0.0 (Claude Code)', source: 'process-path' });
    expect(copies.map((copy) => copy.path)).not.toContain(path.join(home, 'elsewhere'));
  });
});

describe('signing in', () => {
  it('hands over the whole link, takes the code and reports the new session', async () => {
    const { accounts, account, until, list, signedIn } = await setup();
    const work = await account('.claude-work');
    const { id } = await accounts.startSignIn('a', 'claude', work);
    expect(await until(id, 'waiting')).toMatchObject({ url: 'https://claude.ai/oauth/authorize?state=abc', needsCode: true });

    accounts.submitCode('a', id, 'good');
    const done = await until(id, 'succeeded');
    expect(done).not.toHaveProperty('url');
    expect(signedIn).toHaveBeenCalledOnce();
    expect(await list()).toContainEqual(['~/.claude-work', 'signed-in', 'alice@example.com', false]);
  });

  it('explains a refused code and a CLI that can\'t start, without repeating what it printed', async () => {
    const { home, accounts, account, until } = await setup();
    const { id } = await accounts.startSignIn('a', 'claude', await account('.claude'));
    await until(id, 'waiting');
    accounts.submitCode('a', id, 'bad');
    expect((await until(id, 'failed')).message).toContain('wasn\'t accepted');

    const codex = await accounts.startSignIn('a', 'codex', path.join(home, '.codex'));
    const failed = await until(codex.id, 'failed');
    expect(failed.message).toContain('codex login');
    expect(failed.message).not.toContain('not enabled');
  });

  it('belongs to who began it, and a new one takes the place of the last', async () => {
    const { home, accounts, account, until } = await setup();
    const folder = await account('.claude');
    const first = await accounts.startSignIn('a', 'claude', folder);
    await until(first.id, 'waiting');
    expect(() => accounts.signIn('b', first.id)).toThrow('no longer in progress');
    accounts.cancel('b', first.id);
    expect(accounts.signIn('a', first.id).state).toBe('waiting');

    const second = await accounts.startSignIn('a', 'claude', folder);
    await until(first.id, 'cancelled');
    await until(second.id, 'waiting');
    accounts.cancel('a', second.id);
    await until(second.id, 'cancelled');
    await expect(accounts.startSignIn('a', 'claude', path.join(home, 'anywhere'))).rejects.toThrow('no longer on this computer');
  });
});
