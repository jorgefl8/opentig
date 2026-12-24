import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepositoryInfo } from '../../shared/contracts';
import { githubRepositoryKey } from '../../shared/github-accounts';
import { SettingsStore } from '../persistence/SettingsStore';
import { GitHubStatusStore } from '../persistence/GitHubStatusStore';
import type { CliProcessRunner, CliRunOptions } from '../ai/CliProcessRunner';
import type { CliResolver } from '../ai/CliResolver';
import type { GitProcess } from '../git/GitProcess';
import type { RepositoryService } from '../git/RepositoryService';
import { GitHubAccountsService, TOKEN_REUSE_MS } from './GitHubAccountsService';
import { setPerformanceSink, type PerformanceRecord } from '../performance/PerformanceLog';
import { GitHubService } from './GitHubService';

const directories: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  setPerformanceSink(null);
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});
const token = (login: string) => `gho_fixture_${login}_000000000000000000000`;
const response = (stdout = '', exitCode = 0, stderr = '') => ({ stdout, exitCode, stderr });
const remote = 'git@organisation-alias:organisation/demo.git';
const repo: RepositoryInfo = { id: 'repo', name: 'demo', repositoryName: 'demo', path: '/fixture/demo', commonDir: '/fixture/demo/.git' };

async function fixture(options: { identityFailure?: string; https?: boolean; env?: Record<string, string>; invalid?: boolean; noSsh?: boolean; customSsh?: boolean; missing?: boolean; denied?: boolean; noCli?: boolean; unknownJson?: boolean; accessFor?: string[] } = {}) {
  vi.stubEnv('GH_TOKEN', ''); vi.stubEnv('GITHUB_TOKEN', ''); vi.stubEnv('GIT_SSH', ''); vi.stubEnv('GIT_SSH_COMMAND', '');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'opentig-account-test-'));
  directories.push(directory);
  const file = path.join(directory, 'settings.json');
  const statusFile = path.join(directory, 'github-status.json');
  const settings = new SettingsStore(file); await settings.load();
  const changed = vi.fn();
  let active = 'alice';
  const run = vi.fn(async (executable: string, args: string[], optionsRun: CliRunOptions = {}) => {
    if (executable === 'ssh') return args[0] === '-G' ? response('hostname github.com\n')
      : options.noSsh ? response('', 255, 'Permission denied') : response('', 1, "Hi bob! You've successfully authenticated, but GitHub does not provide shell access.\n");
    if (args[0] === '--version') return response('gh version 2.88.0');
    if (args[0] === 'auth' && args[1] === 'status') {
      if (options.unknownJson) return response('', 1, 'unknown flag: --json');
      return response(JSON.stringify({ hosts: { 'github.com': [
        { login: 'alice', active: true, state: 'error', tokenSource: 'keyring', token: 'SECRET_MUST_NOT_PERSIST', error: 'PRIVATE_ERROR' },
        { login: 'bob', active: false, state: 'success', tokenSource: '/fixture/config/hosts.yml', scopes: 'repo, read:org' },
      ] } }));
    }
    if (args[0] === 'auth' && args[1] === 'token') {
      const user = args.includes('--user') ? args.at(-1)! : options.env?.GITHUB_TOKEN ? 'envuser' : active;
      return options.missing && user === 'bob' ? response('CREDENTIAL_MUST_NOT_LEAK', 1, 'PRIVATE_ERROR') : response(token(user));
    }
    if (args[0] === 'api' && args[1] === 'user') {
      if (options.invalid) return response(token('bob'), 1, 'HTTP 401: Bad credentials');
      if (options.identityFailure) return response('', 1, options.identityFailure);
      return response(['alice', 'bob', 'envuser'].find((user) => optionsRun.env?.GH_TOKEN === token(user)) ?? 'unexpected');
    }
    if (options.denied) return response('', 1, 'HTTP 403: Resource not accessible by personal access token');
    if (options.accessFor) {
      const user = ['alice', 'bob', 'envuser'].find((login) => optionsRun.env?.GH_TOKEN === token(login));
      if (!user || !options.accessFor.includes(user)) return response('', 1, "GraphQL: Could not resolve to a Repository with the name 'organisation/demo'. (repository)");
      if (args[0] === 'api' && /^repos\/[^/]+\/[^/]+$/.test(args[1] ?? '')) return response(JSON.stringify({ permissions: { push: true } }));
    }
    if (args[0] === 'pr' && args[1] === 'create') return response('https://github.com/organisation/demo/pull/12\n');
    if (args[0] === 'pr' && args[1] === 'view') return response(JSON.stringify({ number: 12, state: 'OPEN', title: 'Fixture' }));
    if (args[0] === 'pr' && args[1] === 'diff') return response('diff --git a/file b/file\n');
    if (args[0] === 'api' && args[1]?.includes('/commits/')) return response('diff --git a/file b/file\n');
    return response(args[0] === 'pr' || args[1]?.includes('/stacks?') ? '[]' : '{}');
  });
  const resolver = { accountHome: () => undefined, discover: async () => options.noCli ? [] : [{ executable: 'gh', alias: 'gh', source: 'process-path', env: { PATH: '/fixture/bin', ...options.env } }], warning: async () => undefined } as unknown as CliResolver;
  const runner = { run } as unknown as CliProcessRunner;
  const git = { onInvalidate: () => undefined, readScope: (cwd: string) => cwd, run: async (_cwd: string, args: string[]) => ({ stdout: Buffer.from(args.includes('core.sshCommand') ? options.customSsh ? 'custom ssh' : '' : options.https ? 'https://github.com/organisation/demo.git' : remote) }) } as unknown as GitProcess;
  const repositories = { get: (id: string) => ({ ...repo, id }), status: async () => ({ branch: 'feature', upstream: 'origin/feature', ahead: 0 }) } as unknown as RepositoryService;
  const accounts = new GitHubAccountsService(resolver, runner, git, settings, new GitHubStatusStore(statusFile), changed);
  const service = new GitHubService(resolver, runner, git, repositories, accounts);
  return { accounts, service, settings, run, changed, file, statusFile, setActive: (user: string) => { active = user; } };
}

describe('GitHub account inventory and repository policy', () => {
  it('opens cached status without invoking a CLI and stores only allowlisted metadata', async () => {
    const f = await fixture();
    expect(await f.accounts.status()).toMatchObject({ checkedAt: null, installationStatus: 'unchecked' });
    expect(f.run).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([f.accounts.status(true), f.accounts.status(true)]);
    expect(first).toEqual(second);
    expect(first.accounts).toMatchObject([{ login: 'alice', active: true, state: 'invalid' }, { login: 'bob', state: 'authenticated', storage: 'file' }]);
    expect(f.run.mock.calls.filter(([, args]) => args[1] === 'status')).toHaveLength(1);
    expect(await readFile(f.statusFile, 'utf8')).not.toMatch(/SECRET|PRIVATE_ERROR|oauth_token|token"/);
    const calls = f.run.mock.calls.length;
    await f.accounts.status();
    expect(f.run.mock.calls).toHaveLength(calls);
    const saved = await new GitHubStatusStore(f.statusFile).load();
    // The first check adopts the only authenticated account as the default.
    expect({ ...saved, defaultLogin: 'bob', repositoryAccounts: [], organizations: [] }).toEqual(first);
  });

  it('keeps saved global and environment authentication distinct', async () => {
    const f = await fixture({ https: true, env: { GITHUB_TOKEN: 'environment_token_000000000000000' } });
    const status = await f.accounts.status(true);
    expect(status).toMatchObject({ activeLogin: 'alice', environment: { present: true, login: 'envuser', state: 'authenticated' } });
    expect(f.run.mock.calls.find(([, args]) => args[1] === 'status')?.[2]?.removeEnv).toEqual(expect.arrayContaining(['GH_TOKEN', 'GITHUB_TOKEN']));
    await f.accounts.setSelection(repo, { mode: 'git' });
    expect(await f.service.repositoryAccount('repo', true)).toMatchObject({ login: 'envuser', source: 'environment' });
    await f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'bob' });
    expect(await f.service.repositoryAccount('repo', true)).toMatchObject({ login: 'bob', source: 'repository' });
  });

  it('identifies Git’s own SSH credentials by the SSH user, independent of alias, owner and invalid active account', async () => {
    const f = await fixture(); await f.accounts.status(true);
    await f.accounts.setSelection(repo, { mode: 'git' });
    expect(await f.service.repositoryAccount('repo', true)).toMatchObject({ login: 'bob', source: 'ssh', state: 'ready' });
    expect(f.run.mock.calls.some(([, args]) => args.includes('switch') || args.includes('login'))).toBe(false);
    expect(await f.service.listPullRequests('repo', ['OPEN'])).toEqual([]);
  });

  it('bypasses SSH and token-identity caches on an explicit repository check', async () => {
    const f = await fixture();
    await f.service.repositoryAccount('repo', true);
    await f.service.listPullRequests('repo', ['OPEN']);
    await f.service.repositoryAccount('repo', true);
    expect(f.run.mock.calls.filter(([executable, args]) => executable === 'ssh' && args[0] === '-T')).toHaveLength(2);
    expect(f.run.mock.calls.filter(([, args]) => args[1] === 'user')).toHaveLength(2);
  });

  it.each([{ noSsh: true }, { customSsh: true }])('requires explicit selection for unverifiable or overridden SSH (%j)', async (options) => {
    const f = await fixture(options);
    await expect(f.service.listPullRequests('repo', ['OPEN'])).rejects.toMatchObject({ detail: { code: 'GH_ACCOUNT_UNRESOLVED' } });
    await f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'alice' });
    expect(await f.service.listPullRequests('repo', ['OPEN'])).toEqual([]);
  });

  it.each([{ missing: true, code: 'GH_ACCOUNT_MISSING' }, { invalid: true, code: 'GH_AUTH_REQUIRED' }])('does not fall back when selected credentials fail (%j)', async (options) => {
    const f = await fixture(options);
    await expect(f.service.listPullRequests('repo', ['OPEN'])).rejects.toMatchObject({ detail: { code: options.code } });
    expect(f.run.mock.calls.some(([, args]) => args[0] === 'pr')).toBe(false);
    expect(JSON.stringify(await f.service.repositoryAccount('repo'))).not.toMatch(/CREDENTIAL_MUST|PRIVATE_ERROR|gho_fixture/);
  });

  it('reports repository access errors without treating valid authentication as logout', async () => {
    const f = await fixture({ denied: true });
    await f.accounts.status(true);
    await expect(f.service.listPullRequests('repo', ['OPEN'])).rejects.toMatchObject({ detail: { code: 'GH_ACCESS_DENIED' } });
    expect(await f.service.repositoryAccount('repo')).toMatchObject({ state: 'ready', login: 'bob' });
  });

  it('reports missing and incompatible CLI independently from authentication', async () => {
    expect(await (await fixture({ noCli: true })).accounts.status(true)).toMatchObject({ installationStatus: 'not-found' });
    expect(await (await fixture({ unknownJson: true })).accounts.status(true)).toMatchObject({ installationStatus: 'incompatible' });
  });
});

describe('coherent GitHub operations and persistence', () => {
  it('applies the same account to every PR and API operation including stacks', async () => {
    const f = await fixture();
    await f.service.listPullRequests('repo', ['OPEN', 'CLOSED']);
    await f.service.findPullRequestForBranch('repo', 'feature');
    await f.service.getPullRequest('repo', 12);
    await f.service.getPullRequestStack('repo', 12);
    await f.service.getPullRequestDiff('repo', 12);
    await f.service.getPullRequestCommitDiff('repo', 'a'.repeat(40));
    await f.service.createPullRequest({ repositoryId: 'repo', title: 'Fixture', body: 'Body', base: 'main', draft: false });
    const calls = f.run.mock.calls.filter(([, args]) => args[0] === 'pr' || (args[0] === 'api' && args[1] !== 'user'));
    expect(calls.length).toBeGreaterThan(8);
    for (const [, args, options] of calls) {
      expect(options?.env?.GH_TOKEN).toBe(token('bob'));
      expect(JSON.stringify(args)).not.toContain(token('bob'));
      expect(options?.removeEnv).toContain('GH_DEBUG');
    }
    expect(f.run.mock.calls.filter(([executable, args]) => executable === 'ssh' && args[0] === '-T')).toHaveLength(1);
    expect(f.run.mock.calls.filter(([, args]) => args[1] === 'user')).toHaveLength(1);
  });

  it('persists per common directory across worktrees and separates concurrent repositories', async () => {
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'bob' });
    expect(f.accounts.selection({ ...repo, id: 'other-worktree', path: '/fixture/worktree' })).toMatchObject({ login: 'bob' });
    const restarted = new SettingsStore(f.file); await restarted.load();
    expect(restarted.githubAccount(repo.commonDir)).toMatchObject({ login: 'bob' });
    const other = { ...repo, id: 'other', commonDir: '/fixture/other/.git' };
    await f.accounts.setSelection(other, { mode: 'account', host: 'github.com', login: 'alice' });
    const [first, second] = await Promise.all([f.accounts.authenticate(repo, 'https://github.com/org/a.git', 'org/a', 'read'), f.accounts.authenticate(other, 'https://github.com/org/b.git', 'org/b', 'read')]);
    expect([first.auth.env?.GH_TOKEN, second.auth.env?.GH_TOKEN]).toEqual([token('bob'), token('alice')]);
    await f.accounts.setSelection(repo, { mode: 'default' });
    expect(f.accounts.selection(repo)).toEqual({ mode: 'default' });
    expect(githubRepositoryKey('/Fixture/.git', 'linux')).not.toBe(githubRepositoryKey('/fixture/.git', 'linux'));
    expect(githubRepositoryKey('C:\\Fixture\\.git', 'win32')).toBe(githubRepositoryKey('c:/fixture/.git', 'win32'));
  });

  it('blocks creation when the reviewed account or selection revision changed', async () => {
    const f = await fixture({ https: true });
    const reviewed = await f.service.repositoryAccount('repo', true);
    f.setActive('bob');
    await expect(f.service.createPullRequest({ repositoryId: 'repo', title: 'Fixture', body: 'Body', base: 'main', draft: false,
      expectedAccount: { login: reviewed.login!, revision: reviewed.revision } })).rejects.toMatchObject({ detail: { code: 'GH_ACCOUNT_UNRESOLVED' } });
    expect(f.run.mock.calls.some(([, args]) => args[1] === 'create')).toBe(false);
  });

  it('publishes an external identity change discovered by a read and keeps the updated context', async () => {
    const f = await fixture({ https: true });
    const first = await f.service.repositoryAccount('repo', true);
    f.setActive('bob');
    await f.service.findPullRequestForBranch('repo', 'feature');
    expect(f.changed).toHaveBeenCalledOnce();
    expect(await f.service.repositoryAccount('repo')).toMatchObject({ state: 'ready', login: 'bob', revision: first.revision + 1 });
    await f.service.listPullRequests('repo', ['OPEN']);
    expect(f.changed).toHaveBeenCalledOnce();
  });
});

describe('GitHub token held in memory', () => {
  const bob = { mode: 'account', host: 'github.com', login: 'bob' } as const;
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const tokenReads = (f: Fixture) => f.run.mock.calls.filter(([, args]) => args[0] === 'auth' && args[1] === 'token').length;
  const read = (f: Fixture, fresh = false) => f.accounts.authenticate(repo, 'https://github.com/organisation/demo.git', 'organisation/demo', 'read', fresh);
  /** Answers some commands differently from the fixture. */
  const answering = (f: Fixture, answer: (args: string[]) => ReturnType<typeof response> | Promise<ReturnType<typeof response>> | undefined) => {
    const original = f.run.getMockImplementation()!;
    f.run.mockImplementation(async (executable, args, options) => (await answer(args)) ?? original(executable, args, options));
  };

  it('asks GitHub CLI for an account\'s token once for a run of reads, and again five minutes later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, bob);
    expect((await read(f)).auth.env?.GH_TOKEN).toBe(token('bob'));
    await read(f);
    await f.service.getPullRequest('repo', 12);
    expect(tokenReads(f)).toBe(1);
    vi.setSystemTime(Date.now() + TOKEN_REUSE_MS - 1);
    await read(f);
    expect(tokenReads(f)).toBe(1);
    vi.setSystemTime(Date.now() + 1);
    await read(f);
    expect(tokenReads(f)).toBe(2);
  });

  it('reads the token again for every change made on GitHub', async () => {
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, bob);
    const reviewed = await f.service.repositoryAccount('repo', true);
    await read(f);
    const before = tokenReads(f);
    await f.service.createPullRequest({ repositoryId: 'repo', title: 'Fixture', body: 'Body', base: 'main', draft: false, expectedAccount: { login: 'bob', revision: reviewed.revision } });
    expect(tokenReads(f)).toBe(before + 1);
  });

  it.each([
    ['the repository changes account', (f: Fixture) => f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'alice' })],
    ['the default account changes', (f: Fixture) => f.accounts.setDefaultAccount('alice')],
    ['the saved accounts are checked again', (f: Fixture) => f.accounts.status(true)],
  ])('drops the token when %s', async (_name, change) => {
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, bob);
    await read(f);
    await change(f);
    await f.accounts.setSelection(repo, bob);
    const before = tokenReads(f);
    await read(f);
    expect(tokenReads(f)).toBe(before + 1);
  });

  it('drops a token GitHub rejected instead of using it again', async () => {
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, bob);
    await read(f);
    answering(f, (args) => args[0] === 'pr' ? response('', 1, 'HTTP 401: Bad credentials') : undefined);
    await expect(f.service.listPullRequests('repo', ['OPEN'])).rejects.toMatchObject({ detail: { code: 'GH_AUTH_REQUIRED' } });
    const before = tokenReads(f);
    await read(f);
    expect(tokenReads(f)).toBe(before + 1);
  });

  it('asks every time for GitHub CLI\'s own account, which can change outside OpenTig', async () => {
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, { mode: 'git' });
    expect((await read(f)).auth.env?.GH_TOKEN).toBe(token('alice'));
    f.setActive('bob');
    expect((await read(f)).auth.env?.GH_TOKEN).toBe(token('bob'));
  });

  it('keeps the token out of saved files, of what clients receive, of errors and of the performance log', async () => {
    const records: PerformanceRecord[] = [];
    setPerformanceSink((record) => records.push(record));
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, bob);
    await f.accounts.status(true);
    await f.accounts.setSelection(repo, bob);
    await read(f);
    await f.service.getPullRequest('repo', 12);
    // GitHub CLI echoing the token back is the worst case for an error message.
    answering(f, (args) => args[0] === 'pr' && args[1] === 'list' ? response(token('bob'), 1, `could not use ${token('bob')}`) : undefined);
    const failure = await f.service.listPullRequests('repo', ['OPEN']).catch((error: unknown) => error as { message: string; detail: unknown });
    const sent = JSON.stringify([await f.service.repositoryAccount('repo'), await f.accounts.status(), failure, (failure as { message: string }).message]);
    const saved = (await Promise.all((await readdir(path.dirname(f.file))).map((name) => readFile(path.join(path.dirname(f.file), name), 'utf8')))).join('\n');
    expect(records.some((record) => record.kind === 'cache' && record.cache === 'github-token')).toBe(true);
    for (const text of [sent, saved, JSON.stringify(records)]) expect(text).not.toContain('gho_fixture');
  });
});

describe('account checks behind a read', () => {
  const bob = { mode: 'account', host: 'github.com', login: 'bob' } as const;
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const read = (f: Fixture, fresh = false) => f.accounts.authenticate(repo, 'https://github.com/organisation/demo.git', 'organisation/demo', 'read', fresh);
  const checks = (f: Fixture) => f.run.mock.calls.filter(([, args]) => args[1] === 'user' || args[0] === '--version').length;
  const settled = (work: Promise<unknown>) => Promise.race([work.then(() => 'answered', () => 'failed'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 50))]);

  it('does not make a read after a pause wait for the CLI and the account to be checked again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, bob);
    await read(f);
    const before = checks(f);
    vi.setSystemTime(Date.now() + 61_000);
    // GitHub taking forever over the checks must not hold the read.
    const original = f.run.getMockImplementation()!;
    f.run.mockImplementation((executable, args, options) => args[1] === 'user' || args[0] === '--version' ? new Promise(() => {}) : original(executable, args, options));
    expect(await settled(read(f))).toBe('answered');
    // Both checks did start, behind the read.
    expect(checks(f)).toBe(before + 2);
    // A change made on GitHub still waits for them.
    expect(await settled(read(f, true))).toBe('waiting');
  });

  it('drops everything read with credentials the check behind a read finds rejected', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const f = await fixture({ https: true });
    await f.accounts.setSelection(repo, bob);
    await read(f);
    f.changed.mockClear();
    vi.setSystemTime(Date.now() + 61_000);
    const original = f.run.getMockImplementation()!;
    f.run.mockImplementation(async (executable, args, options) => args[1] === 'user' ? response('', 1, 'HTTP 401: Bad credentials') : original(executable, args, options));
    await read(f);
    await vi.waitFor(() => expect(f.changed).toHaveBeenCalled());
    // The next read checks in the open and reports it.
    await expect(read(f)).rejects.toMatchObject({ detail: { code: 'GH_AUTH_REQUIRED' } });
  });
});

describe('OpenTig default account', () => {
  it('uses the default for repositories without their own account, independently of fixed accounts and active gh', async () => {
    const f = await fixture({ https: true });
    const fixed = { ...repo, id: 'clone', commonDir: '/fixture/clone/.git' };
    expect((await f.accounts.status()).defaultLogin).toBeNull();
    await f.accounts.setDefaultAccount('bob');
    await f.accounts.setSelection(fixed, { mode: 'account', host: 'github.com', login: 'bob' });
    const reviewed = f.accounts.revisionFor(repo); const fixedRevision = f.accounts.revisionFor(fixed);
    const authenticated = await f.accounts.authenticate(repo, 'https://github.com/org/demo.git', 'org/demo', 'read');
    expect(authenticated.context).toMatchObject({ login: 'bob', source: 'default' });
    await f.accounts.setDefaultAccount('alice');
    expect(authenticated.auth.env?.GH_TOKEN).toBe(token('bob'));
    expect(f.accounts.selection({ ...repo, id: 'worktree', path: '/fixture/worktree' })).toEqual({ mode: 'default' });
    expect(f.accounts.resolve(repo, remote)).toEqual({ login: 'alice', source: 'default' });
    expect(f.accounts.resolve(fixed, remote)).toEqual({ login: 'bob', source: 'repository' });
    expect(f.accounts.revisionFor(repo)).toBeGreaterThan(reviewed);
    expect(f.accounts.revisionFor(fixed)).toBe(fixedRevision);
    f.setActive('bob');
    expect((await f.accounts.authenticate(repo, 'https://github.com/org/demo.git', 'org/demo', 'read')).auth.env?.GH_TOKEN).toBe(token('alice'));
    expect(f.run.mock.calls.some(([, args]) => args[0] === 'auth' && args[1] === 'switch')).toBe(false);
    const restarted = new SettingsStore(f.file); await restarted.load();
    expect(restarted.githubDefaultLogin).toBe('alice');
    expect(restarted.githubAccount('/fixture/new/.git')).toEqual({ mode: 'default' });
  });
  it('keeps Git’s own credentials when chosen, even with a default account', async () => {
    const f = await fixture({ https: true });
    await f.accounts.setDefaultAccount('bob');
    await f.accounts.setSelection(repo, { mode: 'git' });
    expect(f.accounts.resolve(repo, remote)).toEqual({ login: null, source: 'git' });
    const authenticated = await f.accounts.authenticate(repo, 'https://github.com/org/demo.git', 'org/demo', 'read');
    expect(authenticated.context).toMatchObject({ login: 'alice', source: 'global' });
  });
  it('adopts the first authenticated account as the default once and keeps it when the active gh account changes', async () => {
    const f = await fixture({ https: true });
    expect(f.accounts.resolve(repo, remote)).toEqual({ login: null, source: 'git' });
    expect((await f.accounts.status(true)).defaultLogin).toBe('bob');
    expect(f.accounts.resolve(repo, remote)).toEqual({ login: 'bob', source: 'default' });
    f.setActive('alice');
    await f.accounts.status(true);
    expect(f.settings.githubDefaultLogin).toBe('bob');
  });
  it('follows its own account, its organization’s, the one its address names, the one found for it, then the default', async () => {
    const f = await fixture({ https: true });
    const address = 'https://bob@github.com/organisation/demo.git';
    const uses = (url = address) => { const { login, source } = f.accounts.resolve(repo, url); return `${login} ${source}`; };
    await f.accounts.status(true);
    await f.accounts.setDefaultAccount('carol');
    await f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'dave', detected: true });
    expect(uses('https://github.com/organisation/demo.git')).toBe('dave detected');
    expect(uses()).toBe('bob address');
    // alice needs to connect again, so an address naming her doesn't choose her.
    expect(uses('https://alice@github.com/organisation/demo.git')).toBe('dave detected');
    const reviewed = f.accounts.revisionFor(repo);
    const status = await f.accounts.setOrganizationAccount('Organisation', 'erin');
    expect(status.organizations).toEqual([{ owner: 'Organisation', login: 'erin', repositories: 0 }]);
    expect(uses()).toBe('erin organization');
    // An SSH remote belongs to its organization too, once its configuration says it is on GitHub.
    expect(f.accounts.resolve(repo, remote, 'organisation/demo').login).toBe('erin');
    expect(f.accounts.revisionFor(repo)).toBeGreaterThan(reviewed);
    await f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'frank' });
    expect(uses()).toBe('frank repository');
    const own = f.accounts.revisionFor(repo);
    await f.accounts.setOrganizationAccount('organisation', null);
    expect(f.accounts.revisionFor(repo)).toBe(own);
    expect(f.accounts.context(repo, address, 'organisation/demo').inherited).toEqual({ login: 'bob', source: 'address' });
  });
  it('never replaces an organization’s account with another that has access', async () => {
    const f = await fixture({ https: true, accessFor: ['bob'] });
    await f.accounts.setDefaultAccount('bob');
    await f.accounts.setOrganizationAccount('organisation', 'alice');
    expect(await f.accounts.adoptAccountWithAccess(repo, 'https://github.com/organisation/demo.git', 'organisation/demo', 'test')).toBeNull();
    expect(f.accounts.resolve(repo, 'https://github.com/organisation/demo.git')).toEqual({ login: 'alice', source: 'organization' });
  });
  it('rejects a repository choice changed since it was reviewed', async () => {
    const f = await fixture({ https: true });
    const reviewed = await f.service.repositoryAccount('repo');
    await f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'bob' });
    await expect(f.service.setRepositoryAccount('repo', { mode: 'account', host: 'github.com', login: 'alice' }, reviewed.revision)).rejects.toThrow('another session');
    expect(f.accounts.selection(repo)).toMatchObject({ login: 'bob' });
  });
  it('does not fall back when the default account has disappeared', async () => {
    const f = await fixture({ https: true, missing: true });
    await f.accounts.setDefaultAccount('bob');
    await expect(f.accounts.authenticate(repo, 'https://github.com/org/demo.git', 'org/demo', 'read')).rejects.toThrow();
    expect(f.accounts.resolve(repo, remote)).toMatchObject({ login: 'bob' });
    const tokenCalls = f.run.mock.calls.filter(([, args]) => args[0] === 'auth' && args[1] === 'token');
    expect(tokenCalls.every(([, args]) => args.at(-1) === 'bob')).toBe(true);
  });
});

it('reserves the repository revision before awaiting persistence so concurrent setup saves cannot overwrite it', async () => {
  const f = await fixture({ https: true });
  const original = f.settings.setGitHubAccount.bind(f.settings);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(f.settings, 'setGitHubAccount').mockImplementation(async (...args) => { await original(...args); await gate; });
  const first = f.service.setRepositoryAccount('repo', { mode: 'account', host: 'github.com', login: 'bob' }, 0);
  try {
    await expect(f.service.setRepositoryAccount('repo', { mode: 'account', host: 'github.com', login: 'alice' }, 0)).rejects.toThrow('another session');
    expect(f.accounts.selection(repo)).toMatchObject({ login: 'bob' });
  } finally { release(); await first; }
});

it('does not mistake verification of a freshly saved choice for an external account change', async () => {
  const f = await fixture({ https: true });
  const old = await f.service.repositoryAccount('repo', true);
  const saved = await f.service.setRepositoryAccount('repo', { mode: 'account', host: 'github.com', login: 'bob' }, old.revision);
  const checked = await f.service.repositoryAccount('repo', true);
  expect(checked).toMatchObject({ login: 'bob', state: 'ready', revision: saved.revision });
});

describe('why an account check failed', () => {
  it.each([
    ['HTTP 403: API rate limit exceeded for user ID 1.', 'GH_RATE_LIMITED', 'rate limit'],
    ['HTTP 502: Bad Gateway (https://api.github.com/user)', 'GH_PROCESS_FAILED', 'HTTP 502: Bad Gateway'],
    ['Get "https://api.github.com/user": dial tcp: lookup api.github.com: no such host', 'GH_PROCESS_FAILED', 'Could not connect to GitHub'],
  ])('reports %s as what it is, and as worth retrying', async (stderr, code, message) => {
    const { service, settings } = await fixture({ identityFailure: stderr });
    await settings.setGitHubDefaultLogin('alice');
    await expect(service.findPullRequestForBranch('repo', 'feature')).rejects.toMatchObject({ detail: { code, retryable: true, message: expect.stringContaining(message) } });
  });

  it('still asks to authenticate again when GitHub rejects the credentials', async () => {
    const { service, settings } = await fixture({ invalid: true });
    await settings.setGitHubDefaultLogin('alice');
    const failure = await service.findPullRequestForBranch('repo', 'feature').catch((error: { detail: unknown }) => error.detail);
    expect(failure).toMatchObject({ code: 'GH_AUTH_REQUIRED', message: expect.stringContaining('GitHub rejected these credentials') });
    expect(failure).not.toHaveProperty('retryable');
  });

  it('does not mistake a port number for rejected credentials', async () => {
    const { service, settings } = await fixture({ identityFailure: 'read tcp 192.168.1.5:54401->140.82.121.6:443: connection reset by peer' });
    await settings.setGitHubDefaultLogin('alice');
    await expect(service.findPullRequestForBranch('repo', 'feature')).rejects.toMatchObject({ detail: { code: 'GH_PROCESS_FAILED', retryable: true, message: expect.stringContaining('Could not connect') } });
  });

  it('names the account a repository denied', async () => {
    const { service, settings } = await fixture({ denied: true });
    await settings.setGitHubDefaultLogin('alice');
    await expect(service.listPullRequests('repo', ['OPEN'])).rejects.toMatchObject({ detail: { code: 'GH_ACCESS_DENIED', message: expect.stringContaining('Account used: @alice.') } });
    // Reading a PR's code nests several reads, and the account should appear once.
    const nested = await service.getPullRequestDiff('repo', 12).catch((error: Error) => error.message);
    expect(String(nested).match(/Account used:/g)).toHaveLength(1);
  });
});

describe('finding an account with access', () => {
  it('pins a connected account that can access the repository when the default cannot, and reports it once', async () => {
    const f = await fixture({ https: true, accessFor: ['bob'] });
    await f.accounts.setDefaultAccount('alice');
    f.changed.mockClear();
    expect(await f.service.listPullRequests('repo', ['OPEN'])).toEqual([]);
    expect(f.accounts.selection(repo)).toEqual({ mode: 'account', host: 'github.com', login: 'bob', detected: true });
    expect(f.accounts.resolve(repo, remote)).toEqual({ login: 'bob', source: 'detected' });
    expect(f.changed).toHaveBeenCalledWith(repo, false, { login: 'bob', previousLogin: 'alice' });
    const prCalls = f.run.mock.calls.filter(([, args]) => args[0] === 'pr' && args[1] === 'list');
    expect(prCalls.at(-1)?.[2]?.env?.GH_TOKEN).toBe(token('bob'));
  });

  it('keeps a repository’s own account even when another account has access', async () => {
    const f = await fixture({ https: true, accessFor: ['bob'] });
    await f.accounts.setSelection(repo, { mode: 'account', host: 'github.com', login: 'alice' });
    await expect(f.service.listPullRequests('repo', ['OPEN'])).rejects.toMatchObject({ detail: { code: 'GH_ACCESS_DENIED' } });
    expect(f.accounts.selection(repo)).toMatchObject({ login: 'alice' });
    expect(f.run.mock.calls.some(([, args]) => args[0] === 'auth' && args[1] === 'status')).toBe(false);
  });

  it('changes nothing when no connected account has access, or when the default already has it', async () => {
    const none = await fixture({ https: true, accessFor: [] });
    await none.accounts.setDefaultAccount('alice');
    await expect(none.service.listPullRequests('repo', ['OPEN'])).rejects.toMatchObject({ detail: { code: 'GH_ACCESS_DENIED', message: expect.stringContaining('not found or is not accessible') } });
    expect(none.accounts.selection(repo)).toEqual({ mode: 'default' });
    const owned = await fixture({ https: true, accessFor: ['bob'] });
    await owned.accounts.setDefaultAccount('bob');
    expect(await owned.accounts.adoptAccountWithAccess(repo, remote, 'organisation/demo', 'test')).toBeNull();
    expect(owned.accounts.selection(repo)).toEqual({ mode: 'default' });
  });
});
