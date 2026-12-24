import path from 'node:path';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { execa } from 'execa';
import { managementRepository, repositoryWithUpstream, git, addWorktree } from './test-support/repository-fixtures';
import { GitProcess, type RunOptions, type GitOutput } from './GitProcess';
import { GitRepositoryOperations } from './GitRepositoryOperations';
import { pushFailure } from './PushRejection';
import { GitHubAccountsService } from '../github/GitHubAccountsService';
import type { CliResolver } from '../ai/CliResolver';
import type { CliProcessRunner } from '../ai/CliProcessRunner';
import { RepositoryGitAccess } from './RepositoryGitAccess';
import { FileService } from '../files/FileService';
import { createCredentialBroker, gitShellQuote, managedGitHubPath } from './GitCredentialBroker';
import { GitOperationError } from '../../shared/errors';

// Lets a test start a long-running child directly through GitProcess (keeping
// its real execa cancellation) without a git -> sh -> node chain, whose process
// tree teardown is slow and racy on Windows.
const NODE_COMMAND = 'opentig-test-node';
vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  const execa = ((file: string, args: readonly string[], options: object) => {
    const index = args.indexOf(NODE_COMMAND);
    return index < 0 ? actual.execa(file, args, options) : actual.execa(process.execPath, ['-e', ...args.slice(index + 1)], options);
  }) as unknown as typeof actual.execa;
  return { ...actual, execa };
});

const token = (login: string) => `gho_${login}_fixture_012345678901234567890`;
async function fixture(external = false) {
  const f = external ? await repositoryWithUpstream() : await managementRepository();
  if (!external) await git(f.work, ['remote', 'add', 'origin', 'https://github.com/team/demo.git']);
  const process = new GitProcess();
  const run = vi.fn(async (_file: string, args: string[], options?: { env?: Record<string, string> }) => {
    const result = (stdout: string) => ({ stdout, stderr: '', exitCode: 0 });
    if (args[0] === '--version') return result('gh version 2.88.0');
    if (args[0] === 'auth') return result(token(args.at(-1)!));
    if (args[1] === 'user') return result(['alice', 'bob'].find(login => options?.env?.GH_TOKEN === token(login)) ?? 'global');
    return result(JSON.stringify({ permissions: { push: true } }));
  });
  const runner = { run } as unknown as CliProcessRunner;
  const resolver = { accountHome: () => undefined, discover: async () => [{ executable: 'gh', alias: 'gh', source: 'process-path', env: {} }], warning: async () => undefined } as unknown as CliResolver;
  const accounts = new GitHubAccountsService(resolver, runner, process, f.settings);
  const service = new RepositoryGitAccess(process, f.repositories, accounts, runner); service.install();
  const operations = new GitRepositoryOperations(process, f.repositories, new FileService(process, f.repositories)); operations.access = service;
  const repository = f.repositories.get(f.repositoryId);
  const select = (login = 'alice', mode: 'account' | 'git' = 'account') => accounts.setSelection(repository, mode === 'git' ? { mode: 'git' } : { mode: 'account', host: 'github.com', login });
  return { ...f, process, accounts, service, operations, repository, select, run };
}

function fakeNetwork(f: Awaited<ReturnType<typeof fixture>>, action?: (args: string[], options: RunOptions) => Promise<GitOutput>) {
  const original = f.process.network!;
  const network = vi.fn<(args: string[], options: RunOptions) => Promise<GitOutput>>(async () => ({ stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 }));
  f.process.network = (cwd, args, options, execute) => args.includes('--get-url') ? original(cwd, args, options, execute)
    : original(cwd, args, options, action ?? network);
  return network;
}

describe('repository Git access and publication', () => {
  it.each(['success', 'failure'] as const)('does not replay a routed %s with obsolete credentials after invalidation', async outcome => {
    const f = await fixture(); await f.select();
    // Git can expand a temporary directory alias (including Windows 8.3 names).
    // Use the registered path, just as repository operations do.
    const cwd = f.repository.path;
    const identities: string[] = [];
    const process = f.process as unknown as {
      spawnGit(cwd: string, args: string[], options: RunOptions): Promise<GitOutput>;
    };
    const original = process.spawnGit.bind(process);
    const spawn = vi.spyOn(process, 'spawnGit');
    spawn.mockImplementation(async (cwd, args, options) => {
      if (!args.includes('ls-remote') || args.includes('--get-url')) return original(cwd, args, options);
      const command = args.indexOf('ls-remote');
      const result = await execa('git', [...args.slice(0, command).filter(arg => arg !== '--no-optional-locks'), 'credential', 'fill'], {
        cwd, input: 'protocol=https\nhost=github.com\npath=team/demo.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' },
      });
      identities.push(result.stdout.split('\n').find(line => line.startsWith('username='))!);
      if (identities.length === 1) {
        await f.select('bob');
        f.process.invalidate(cwd);
        if (outcome === 'failure') throw new GitOperationError({ code: 'UNKNOWN', operation: options.operation, message: 'Obsolete account failed.' });
      }
      return { stdout: Buffer.from('advertised'), stderr: Buffer.alloc(0), exitCode: 0 };
    });
    try {
      const read = () => f.process.run(cwd, ['ls-remote', '--', 'origin', 'HEAD'], { operation: 'advertised', readOnly: true });
      if (outcome === 'failure') await expect(read()).rejects.toThrow('Obsolete account failed.');
      else expect((await read()).stdout.toString()).toBe('advertised');
      expect(identities).toEqual(['username=alice']);
      await read();
      expect(identities).toEqual(['username=alice', 'username=bob']);
    } finally { spawn.mockRestore(); await f.process.close(); }
  });

  it('shares accounts across worktrees, keeps clones separate and leaves authorship unchanged', async () => {
    const f = await fixture();
    // Without a default or repository account, Git keeps its own credentials.
    expect((await f.service.publication(f.repositoryId)).mode).toBe('external');
    const author = await f.operations.getCommitAuthorship(f.repositoryId);
    await f.select();
    expect(await f.service.publication(f.repositoryId)).toMatchObject({ mode: 'managed', login: 'alice' });
    const tree = await f.repositories.openPath(await addWorktree(f, 'other', 'other'));
    expect(f.accounts.selection(tree)).toEqual(f.accounts.selection(f.repository));
    const clonePath = path.join(f.root, 'clone'); await git(f.root, ['clone', f.work, clonePath]);
    const clone = await f.repositories.openPath(clonePath);
    expect(f.accounts.selection(clone)).toEqual({ mode: 'default' });
    await f.accounts.setSelection(clone, { mode: 'account', host: 'github.com', login: 'bob' });
    expect(f.accounts.selection(tree)).toMatchObject({ login: 'alice' });
    const revision = f.accounts.revisionFor(clone);
    await f.select('alice', 'git');
    expect(f.accounts.revisionFor(clone)).toBe(revision);
    expect((await f.service.publication(f.repositoryId)).mode).toBe('external');
    expect(await f.operations.getCommitAuthorship(f.repositoryId)).toEqual(author);
  });

  it.each(['branch.main.pushRemote', 'remote.pushDefault'])('resolves forks, %s, pushurl and URL rewrites', async key => {
    const f = await fixture(); await f.select();
    await git(f.work, ['remote', 'add', 'fork', 'https://github.com/alice/read.git']);
    await git(f.work, ['config', key, 'fork']);
    await git(f.work, ['config', 'remote.fork.pushurl', 'publish:alice/write.git']);
    await git(f.work, ['config', 'url.https://github.com/.insteadOf', 'publish:']);
    const context = await f.service.publication(f.repositoryId);
    expect(context).toMatchObject({ remote: 'fork', urls: ['https://github.com/alice/write.git'], mode: 'managed', login: 'alice' });
    await git(f.work, ['config', '--add', 'remote.fork.pushurl', 'https://github.com/other/demo.git']);
    expect((await f.service.publication(f.repositoryId)).blocked).toContain('multiple');
  });

  it('rejects an account or destination changed in another session before sending credentials', async () => {
    const f = await fixture(); await f.select(); const network = fakeNetwork(f);
    const context = await f.service.publication(f.repositoryId);
    await f.select('bob');
    expect(await f.operations.push(f.repositoryId, undefined, context.id)).toMatchObject({ status: 'rejected', reason: 'configuration' });
    const next = await f.service.publication(f.repositoryId);
    await git(f.work, ['remote', 'set-url', '--push', 'origin', 'https://github.com/bob/other.git']);
    expect(await f.operations.push(f.repositoryId, undefined, next.id)).toMatchObject({ status: 'rejected', reason: 'configuration' });
    expect(network).not.toHaveBeenCalled();
  });

  it('publishes and fetches through the real external transport without changing its identity', async () => {
    const f = await fixture(true); await f.select('alice', 'git');
    await git(f.work, ['commit', '--allow-empty', '-m', 'Local']);
    const context = await f.service.publication(f.repositoryId);
    expect(context.hasUpstream).toBe(true);
    expect(await f.operations.push(f.repositoryId, undefined, context.id)).toMatchObject({ status: 'success' });
    expect(await f.operations.fetch(f.repositoryId)).toMatchObject({ status: 'success' });
    expect(f.run).not.toHaveBeenCalled();
  });

  it('distinguishes a new branch from an existing upstream for publication review', async () => {
    const f = await fixture(true);
    expect((await f.service.publication(f.repositoryId)).hasUpstream).toBe(true);
    await git(f.work, ['switch', '-c', 'feature/new']);
    expect((await f.service.publication(f.repositoryId)).hasUpstream).toBe(false);
  });

  it('routes all read and write commands through the selected credential and cleans each broker', async () => {
    const f = await fixture(); await f.select();
    const seen: string[] = [];
    const network = fakeNetwork(f, async (args, options) => {
      let index = 0; while (args[index] === '-c') index += 2;
      seen.push(args[index]!);
      expect(JSON.stringify(args)).not.toContain(token('alice'));
      expect(options.managed).toBe(true);
      // Exercise the real helper protocol, without contacting GitHub or pushing.
      const result = await execa('git', [...args.slice(0, index), 'credential', 'fill'], { cwd: f.work,
        input: 'protocol=https\nhost=github.com\npath=team/demo.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' } });
      expect(result.stdout).toContain(`password=${token('alice')}`);
      expect(result.stdout).toContain('username=alice');
      return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 };
    });
    const before = await readdir(os.tmpdir());
    expect(await f.operations.fetch(f.repositoryId)).toMatchObject({ status: 'success' });
    expect(await f.operations.fetchBranches(f.repositoryId)).toMatchObject({ status: 'success' });
    const context = await f.service.publication(f.repositoryId);
    expect(await f.operations.push(f.repositoryId, undefined, context.id)).toMatchObject({ status: 'published' });
    const status = await f.service.status(f.repositoryId, true);
    expect(status).toMatchObject({ identity: { state: 'ok' }, api: { state: 'ok' }, read: { state: 'ok' }, write: { state: 'ok' } });
    expect(seen).toEqual(['fetch', 'fetch', 'push', 'ls-remote']);
    expect((await readdir(os.tmpdir())).filter(name => name.startsWith('opentig-git-auth-') && !before.includes(name))).toEqual([]);
    expect(network).not.toHaveBeenCalled();
  });

  it('does not reuse successes after the account changes during a check', async () => {
    const f = await fixture(); await f.select();
    let release!: () => void; let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    fakeNetwork(f, async () => { started(); await new Promise<void>(resolve => { release = resolve; }); return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 }; });
    const checking = f.service.status(f.repositoryId, true); await ready;
    await f.select('bob'); release();
    expect(await checking).toMatchObject({ publication: { login: 'bob' }, identity: { state: 'unchecked' }, read: { state: 'unchecked' } });
  });

  it.each(['git@github.com:team/demo.git', 'https://gitlab.com/team/demo.git'])('leaves unsupported transport external: %s', async url => {
    const f = await fixture(); await f.select(); await git(f.work, ['remote', 'set-url', 'origin', url]);
    expect(await f.service.publication(f.repositoryId)).toMatchObject({ mode: 'external', login: null });
    const network = fakeNetwork(f); await f.operations.fetch(f.repositoryId);
    expect(network.mock.calls[0]?.[1].managed).toBeUndefined(); expect(f.run).not.toHaveBeenCalled();
  });
});

describe('credential broker', () => {
  it('isolates concurrent accounts from a different global helper and rejects other hosts and paths', async () => {
    const brokers = await Promise.all(['alice', 'bob'].map(login => createCredentialBroker('https://github.com/team/demo.git', login, token(login))));
    try {
      const results = await Promise.all(brokers.map(broker => execa('git', ['-c', 'credential.helper=!echo username=global', '-c', 'credential.helper=', '-c', `credential.helper=${broker.helper}`, '-c', 'credential.useHttpPath=true', 'credential', 'fill'], {
        input: 'protocol=https\nhost=github.com\npath=team/demo.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' },
      })));
      expect(results[0]!.stdout).toContain(token('alice')); expect(results[1]!.stdout).toContain(token('bob'));
      for (const host of ['other.example', 'github.com:443']) {
        const result = await execa('git', ['-c', 'credential.helper=', '-c', `credential.helper=${brokers[0]!.helper}`, '-c', 'credential.useHttpPath=true', 'credential', 'fill'], {
          input: `protocol=https\nhost=${host}\npath=team/demo.git\n\n`, env: { GIT_TERMINAL_PROMPT: '0' }, reject: false,
        });
        expect(result.exitCode).not.toBe(0); expect(result.stdout).not.toContain(token('alice'));
      }
      expect(await readFile(path.join(brokers[0]!.directory, 'helper.sh'), 'utf8')).not.toContain(token('alice'));
    } finally { await Promise.all(brokers.map(broker => broker.dispose())); }
    for (const broker of brokers) await expect(access(broker.directory)).rejects.toThrow();
  });
  it('quotes Windows paths with spaces and apostrophes for Git’s shell and rejects unsafe URLs', () => {
    expect(gitShellQuote("C:\\Users\\Test User's\\helper.sh")).toBe("'C:/Users/Test User'\\''s/helper.sh'");
    for (const url of ['http://github.com/a/b', 'https://user:password@github.com/a/b', 'https://github.com/a/b?token=secret', 'https://github.com.evil/a/b', 'https://github.com/a/b/c']) expect(managedGitHubPath(url)).toBeNull();
  });
});

describe('a push the remote will not take', () => {
  // A local bare remote, with Git's own credentials.
  async function tracked(branch = 'main') {
    const f = await fixture(true); await f.select('alice', 'git');
    const remote = path.join(f.root, 'remote.git');
    if (branch !== 'main') { await git(f.work, ['switch', '-c', branch]); await git(f.work, ['push', '-u', 'origin', branch]); }
    const remoteTip = () => git(remote, ['rev-parse', `refs/heads/${branch}`]);
    const moveRemote = async () => {
      const other = path.join(f.root, 'other');
      await git(f.root, ['clone', '--branch', branch, remote, other]);
      await git(other, ['-c', 'user.name=Other', '-c', 'user.email=other@example.com', 'commit', '--allow-empty', '-m', 'Remote work']);
      await git(other, ['push', 'origin', branch]);
      return remoteTip();
    };
    await git(f.work, ['commit', '--allow-empty', '-m', 'Local work']);
    return { ...f, remote, moveRemote, remoteTip };
  }

  it('is not attempted when the branch is already known to be behind, and says by how much', async () => {
    const f = await tracked();
    const theirs = await f.moveRemote();
    await git(f.work, ['fetch', 'origin']);
    const result = await f.operations.push(f.repositoryId);
    expect(result).toEqual({ status: 'diverged', ahead: 1, behind: 1, upstream: 'origin/main', incoming: [expect.stringMatching(/^[0-9a-f]{7,} Remote work$/)] });
    expect(await f.remoteTip()).toBe(theirs);
  });

  it('fetches after a rejection it could not foresee, so the counts are real', async () => {
    const f = await tracked();
    const theirs = await f.moveRemote();
    expect(await f.repositories.status(f.repositoryId, false)).toMatchObject({ ahead: 1, behind: 0 });
    const result = await f.operations.push(f.repositoryId);
    expect(result).toMatchObject({ status: 'diverged', ahead: 1, behind: 1, upstream: 'origin/main', incoming: [expect.stringContaining('Remote work')] });
    expect(result.status === 'diverged' && result.details).toContain(' ! [rejected] main -> main (fetch first)');
    expect(await f.remoteTip()).toBe(theirs);
    expect(await git(f.work, ['rev-parse', 'origin/main'])).toBe(theirs);
  });

  it('is never read as an access problem because of a word in the branch name', async () => {
    const f = await tracked('fix/expired-x');
    await f.moveRemote();
    // Without --porcelain Git names the branch on stderr, next to its explanation.
    const plain = await execa('git', ['push', 'origin', 'fix/expired-x'], { cwd: f.work, env: { LC_ALL: 'C' }, reject: false });
    expect(plain.stderr).toContain('fix/expired-x -> fix/expired-x');
    expect(pushFailure(new GitOperationError({ code: 'UNKNOWN', operation: 'push', message: plain.stderr, stderr: plain.stderr, exitCode: 1 })).reason).toBe('remote-changed');
    const result = await f.operations.push(f.repositoryId);
    expect(result).toMatchObject({ status: 'diverged', ahead: 1, behind: 1, upstream: 'origin/fix/expired-x' });
    expect(result.status === 'diverged' && result.details).toContain('fix/expired-x -> fix/expired-x (fetch first)');
  });

  it('reports a hook that declined it as the remote\'s decision, with its words kept apart', async () => {
    const f = await tracked();
    const theirs = await f.remoteTip();
    const hook = path.join(f.remote, 'hooks', 'pre-receive');
    await mkdir(path.dirname(hook), { recursive: true });
    await writeFile(hook, '#!/bin/sh\necho "Access denied: this ticket has expired" >&2\nexit 1\n', { mode: 0o755 });
    const result = await f.operations.push(f.repositoryId);
    expect(result).toMatchObject({ status: 'rejected', reason: 'hook', message: '' });
    const details = result.status === 'rejected' ? result.details : '';
    expect(details).toContain(' ! [remote rejected] main -> main (pre-receive hook declined)');
    expect(details).toContain('Access denied: this ticket has expired');
    expect(await f.remoteTip()).toBe(theirs);
  });
});

// Failures only a hosting service produces, as Git prints them.
it.each([
  ['remote: Repository not found.\nfatal: repository \'https://github.com/team/demo.git/\' not found', 'inaccessible'],
  ['remote: Invalid username or token.\nfatal: Authentication failed for \'https://github.com/team/demo.git/\'', 'authentication'],
  ['remote: Write access to repository not granted.\nfatal: unable to access \'https://github.com/team/demo.git/\': The requested URL returned error: 403', 'permission'],
  ['remote: error: GH013: Repository rule violations found for refs/heads/main.\nerror: failed to push some refs to \'https://github.com/team/demo.git\'', 'hook'],
  ['fatal: unable to access \'https://github.com/team/revoked-keys.git/\': Could not resolve host: github.com', 'network'],
  ['error: failed to push some refs to \'https://github.com/team/expired-sessions.git\'', 'unknown'],
])('classifies a push Git could not send, keeping its output for the details: %s', (stderr, reason) => {
  expect(pushFailure(new GitOperationError({ code: 'UNKNOWN', operation: 'push', message: stderr, stderr, exitCode: 128 }))).toEqual({ status: 'rejected', reason, message: '', details: stderr });
});

it('keeps a sentence OpenTig wrote as the message of a refused push', () => {
  expect(pushFailure(new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'push', message: 'The branch changed. Review and try again.' })))
    .toEqual({ status: 'rejected', reason: 'configuration', message: 'The branch changed. Review and try again.' });
});

it.each(['missing', 'revoked', 'denied'])('shows the selected account failure without fallback: %s', async failure => {
  const f = await fixture(); await f.select(); const network = fakeNetwork(f);
  const original = f.run.getMockImplementation()!;
  f.run.mockImplementation(async (file, args, options) => {
    if (failure === 'missing' && args[0] === 'auth') return { stdout: '', stderr: 'missing', exitCode: 1 };
    if (failure === 'revoked' && args[1] === 'user') return { stdout: '', stderr: 'HTTP 401: Bad credentials', exitCode: 1 };
    if (failure === 'denied' && args[1]?.startsWith('repos/')) return { stdout: '', stderr: 'HTTP 404: Not Found', exitCode: 1 };
    return original(file, args, options);
  });
  const result = await f.service.status(f.repositoryId, true);
  expect(result.publication.login).toBe('alice');
  if (failure === 'denied') expect(result.api.state).toBe('inaccessible');
  else { expect(result.identity.state).toBe('expired'); expect(network).not.toHaveBeenCalled(); }
  expect(f.run.mock.calls.filter(([, args]) => args[0] === 'auth').every(([, args]) => args.includes('--user') && args.at(-1) === 'alice')).toBe(true);
});

it.each(['error', 'cancel'])('cleans the operation broker after %s and never exposes its token', async outcome => {
  const f = await fixture(); await f.select();
  const before = await readdir(os.tmpdir());
  const readyPath = path.join(f.root, 'cancel-ready.pid');
  let cancellationError: unknown;
  fakeNetwork(f, async (_args, options) => {
    if (outcome === 'error') throw new Error(`failure ${token('alice')}`);
    // Cancel only once the owned process is running, not while it is spawning.
    const script = 'require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 15_000)';
    return f.process.run(f.work, [NODE_COMMAND, script, readyPath], { ...options, timeoutMs: 10_000 }).catch(error => {
      cancellationError = error;
      throw error;
    });
  });
  const pending = f.operations.fetch(f.repositoryId);
  try {
    if (outcome === 'cancel') {
      await vi.waitFor(async () => expect(Number(await readFile(readyPath, 'utf8'))).toBeGreaterThan(0), { timeout: 5_000, interval: 25 });
      expect(f.process.hasActiveProcess()).toBe(true);
      await f.process.close();
    }
    const result = await pending;
    expect(result).toMatchObject({ status: 'failed' });
    if (outcome === 'cancel') {
      expect(cancellationError).toBeInstanceOf(GitOperationError);
      if (cancellationError instanceof GitOperationError) expect(cancellationError.detail.code).not.toBe('TIMEOUT');
    }
    expect(f.process.hasActiveProcess()).toBe(false);
    expect(JSON.stringify(result)).not.toContain(token('alice'));
    expect((await readdir(os.tmpdir())).filter(name => name.startsWith('opentig-git-auth-') && !before.includes(name))).toEqual([]);
  } finally {
    await f.process.close();
    await pending;
  }
});

it('redacts selected credentials from Git output and removes credential/trace environment from hooks', async () => {
  const f = await fixture();
  vi.stubEnv('GH_TOKEN', 'global-secret'); vi.stubEnv('GITHUB_TOKEN', 'other-secret'); vi.stubEnv('GIT_TRACE', '1');
  try {
    const result = await f.process.run(f.work, ['-c', `alias.inspect=!printf 'credential=${token('alice')} gh=%s github=%s trace=%s' "$GH_TOKEN" "$GITHUB_TOKEN" "$GIT_TRACE"`, 'inspect'], { operation: 'inspect', managed: true, managedSecrets: [token('alice')] });
    expect(result.stdout.toString()).toBe('credential=[redacted] gh= github= trace=');
    expect(result.stderr.toString()).not.toContain(token('alice'));
  } finally { vi.unstubAllEnvs(); }
});

it('uses the same managed transport for pull and rejects credentials for another repository path', async () => {
  const f = await fixture(); await f.select();
  await git(f.work, ['config', 'branch.main.remote', 'origin']);
  await git(f.work, ['config', 'branch.main.merge', 'refs/heads/main']);
  await git(f.work, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  let fetched = false;
  fakeNetwork(f, async (args, options) => {
    let index = 0; while (args[index] === '-c') index += 2;
    expect(args[index]).toBe('fetch'); fetched = true;
    expect(args).toContain('http.followRedirects=false'); expect(options.managed).toBe(true);
    const result = await execa('git', [...args.slice(0, index), 'credential', 'fill'], { cwd: f.work,
      input: 'protocol=https\nhost=github.com\npath=another/private.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' }, reject: false });
    expect(result.exitCode).not.toBe(0); expect(result.stdout).not.toContain(token('alice'));
    return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 };
  });
  expect(await f.operations.pull(f.repositoryId)).toEqual({ status: 'up-to-date' }); expect(fetched).toBe(true);
});

it('isolates complete concurrent Git operations in two repositories', async () => {
  const f = await fixture(); await f.select();
  const clonePath = path.join(f.root, 'independent'); await git(f.root, ['clone', f.work, clonePath]);
  await git(clonePath, ['remote', 'set-url', 'origin', 'https://github.com/team/demo.git']);
  const clone = await f.repositories.openPath(clonePath);
  await f.accounts.setSelection(clone, { mode: 'account', host: 'github.com', login: 'bob' });
  const identities: string[] = [];
  fakeNetwork(f, async args => {
    let index = 0; while (args[index] === '-c') index += 2;
    const result = await execa('git', [...args.slice(0, index), 'credential', 'fill'], { cwd: f.work,
      input: 'protocol=https\nhost=github.com\npath=team/demo.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' } });
    identities.push(result.stdout.split('\n').find(line => line.startsWith('username='))!);
    return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 };
  });
  const results = await Promise.all([f.operations.fetch(f.repositoryId), f.operations.fetch(clone.id)]);
  expect(results.every(result => result.status === 'success')).toBe(true);
  expect(identities.sort()).toEqual(['username=alice', 'username=bob']);
});

it('keeps the original account for a multi-remote operation already in progress', async () => {
  const f = await fixture(); await f.select();
  await git(f.work, ['remote', 'add', 'upstream', 'https://github.com/team/demo.git']);
  const identities: string[] = [];
  fakeNetwork(f, async args => {
    let index = 0; while (args[index] === '-c') index += 2;
    const result = await execa('git', [...args.slice(0, index), 'credential', 'fill'], { cwd: f.work,
      input: 'protocol=https\nhost=github.com\npath=team/demo.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' } });
    identities.push(result.stdout.split('\n').find(line => line.startsWith('username='))!);
    if (identities.length === 1) await f.select('bob');
    return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 };
  });
  expect(await f.operations.fetchBranches(f.repositoryId)).toMatchObject({ status: 'success' });
  expect(identities).toEqual(['username=alice', 'username=alice']);
  expect(f.accounts.selection(f.repository)).toMatchObject({ login: 'bob' });
});

it('applies pushInsteadOf only to publication, leaving the API/read remote independent', async () => {
  const f = await fixture(); await f.select();
  await git(f.work, ['config', 'url.https://github.com/alice/.pushInsteadOf', 'https://github.com/team/']);
  expect((await f.service.publication(f.repositoryId)).urls).toEqual(['https://github.com/alice/demo.git']);
  expect(await git(f.work, ['remote', 'get-url', 'origin'])).toBe('https://github.com/team/demo.git');
});

it('keeps a verified identity separate from API transport failures and redacts thrown credential details', async () => {
  const f = await fixture(); await f.select(); fakeNetwork(f);
  const original = f.run.getMockImplementation()!;
  f.run.mockImplementation(async (file, args, options) => {
    if (args[1]?.startsWith('repos/')) throw new Error(`Connection reset with ${token('alice')}`);
    return original(file, args, options);
  });
  const result = await f.service.status(f.repositoryId, true);
  expect(result).toMatchObject({ identity: { state: 'ok' }, api: { state: 'offline' }, write: { state: 'offline' } });
  expect(JSON.stringify(result)).not.toContain(token('alice'));
});

it('rejects unconfigured publication URLs and multiple upstream branches before authentication', async () => {
  const f = await fixture(); await f.select(); const network = fakeNetwork(f);
  expect((await f.service.publication(f.repositoryId, 'https://github.com/other/private.git')).blocked).toContain('not configured');
  await git(f.work, ['config', 'branch.main.remote', 'origin']);
  await git(f.work, ['config', '--add', 'branch.main.merge', 'refs/heads/main']);
  await git(f.work, ['config', '--add', 'branch.main.merge', 'refs/heads/other']);
  expect(await f.operations.push(f.repositoryId)).toMatchObject({ status: 'rejected', reason: 'configuration' });
  expect(network).not.toHaveBeenCalled(); expect(f.run).not.toHaveBeenCalled();
});

it('uses Git’s origin fetch default with multiple remotes and pins the managed fetch destination', async () => {
  const f = await fixture(); await f.select();
  await git(f.work, ['remote', 'add', 'upstream', 'https://github.com/upstream/demo.git']);
  await git(f.work, ['config', 'fetch.all', 'true']);
  const network = fakeNetwork(f);
  expect(await f.operations.fetch(f.repositoryId)).toMatchObject({ status: 'success' });
  expect(network.mock.calls[0]?.[0].slice(-3)).toEqual(['fetch', '--', 'origin']);
  expect((await f.service.publication(f.repositoryId)).remote).toBeNull();
});

it('uses the default account for Git HTTPS of repositories without their own and rejects publications prepared before a default change', async () => {
  const f = await fixture();
  await f.accounts.setDefaultAccount('alice');
  expect(await f.service.publication(f.repositoryId)).toMatchObject({ mode: 'managed', login: 'alice' });
  const before = await f.service.publication(f.repositoryId);
  await f.accounts.setDefaultAccount('bob');
  const usernames: string[] = [];
  fakeNetwork(f, async (args) => {
    let index = 0; while (args[index] === '-c') index += 2;
    const result = await execa('git', [...args.slice(0, index), 'credential', 'fill'], { cwd: f.work,
      input: 'protocol=https\nhost=github.com\npath=team/demo.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' } });
    expect(result.stdout).toContain(`password=${token('bob')}`);
    usernames.push(result.stdout.split('\n').find(line => line.startsWith('username='))!);
    return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 };
  });
  expect(await f.operations.push(f.repositoryId, undefined, before.id)).toMatchObject({ status: 'rejected', reason: 'configuration' });
  expect(usernames).toEqual([]);
  await f.operations.fetch(f.repositoryId);
  expect(usernames).toEqual(['username=bob']);
  expect((await f.service.publication(f.repositoryId)).login).toBe('bob');
});

describe('finding an account with access for Git HTTPS', () => {
  async function denyingDefault(f: Awaited<ReturnType<typeof fixture>>) {
    await f.accounts.setDefaultAccount('alice');
    vi.spyOn(f.accounts, 'accountsWithAccess').mockResolvedValue([{ login: 'bob', push: true }]);
    const usernames: string[] = [];
    fakeNetwork(f, async (args, options) => {
      let index = 0; while (args[index] === '-c') index += 2;
      const result = await execa('git', [...args.slice(0, index), 'credential', 'fill'], { cwd: f.work,
        input: 'protocol=https\nhost=github.com\npath=team/demo.git\n\n', env: { GIT_TERMINAL_PROMPT: '0' } });
      const username = result.stdout.split('\n').find(line => line.startsWith('username='))!;
      usernames.push(username);
      if (username === 'username=alice') throw new GitOperationError({ code: 'UNKNOWN', operation: options.operation, message: "remote: Repository not found.\nfatal: repository 'https://github.com/team/demo.git/' not found" });
      return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 };
    });
    return usernames;
  }

  it('switches a repository following the default to an account with access and repeats the fetch', async () => {
    const f = await fixture();
    const usernames = await denyingDefault(f);
    expect(await f.operations.fetch(f.repositoryId)).toMatchObject({ status: 'success' });
    expect(usernames).toEqual(['username=alice', 'username=bob']);
    expect(f.accounts.selection(f.repository)).toEqual({ mode: 'account', host: 'github.com', login: 'bob', detected: true });
  });

  it('switches the account for a rejected push but asks to push again instead of retrying it', async () => {
    const f = await fixture();
    const usernames = await denyingDefault(f);
    await git(f.work, ['commit', '--allow-empty', '-m', 'Local']);
    const context = await f.service.publication(f.repositoryId);
    const result = await f.operations.push(f.repositoryId, undefined, context.id);
    expect(result).toMatchObject({ status: 'rejected', access: { repository: 'team/demo', transport: 'https', login: 'alice', switchedTo: 'bob' } });
    expect(JSON.stringify(result)).toContain('now uses @bob');
    expect(usernames).toEqual(['username=alice']);
    expect(f.accounts.resolve(f.repository, 'https://github.com/team/demo.git')).toEqual({ login: 'bob', source: 'detected' });
  });

  it('never replaces a repository’s own account after an access failure', async () => {
    const f = await fixture();
    const usernames = await denyingDefault(f);
    await f.select('alice');
    // The repository keeps its account; the failure names it and the account that could access it.
    expect(await f.operations.fetch(f.repositoryId)).toMatchObject({ status: 'failed',
      access: { repository: 'team/demo', transport: 'https', login: 'alice', candidates: ['bob'], sso: false } });
    expect(usernames).toEqual(['username=alice']);
    expect(f.accounts.selection(f.repository)).toMatchObject({ login: 'alice' });
    expect(f.accounts.selection(f.repository)).not.toHaveProperty('detected');
  });
});

/** Makes alice and bob the accounts GitHub CLI has connected. */
async function connect(f: Awaited<ReturnType<typeof fixture>>) {
  const original = f.run.getMockImplementation()!;
  f.run.mockImplementation(async (file, args, options) => args[0] === 'auth' && args[1] === 'status'
    ? { stdout: JSON.stringify({ hosts: { 'github.com': ['alice', 'bob'].map(login => ({ login, active: login === 'alice', state: 'success', tokenSource: 'keyring' })) } }), stderr: '', exitCode: 0 }
    : original(file, args, options));
  await f.accounts.status(true);
}

describe('addresses that name a user, and organizations with an account', () => {
  // The rule many people have in their global Git configuration to pick an account by organization.
  async function addressed(user = 'bob') {
    const f = await fixture(); await connect(f);
    await git(f.work, ['config', `url.https://${user}@github.com/team/.insteadOf`, 'https://github.com/team/']);
    const used: string[] = [];
    fakeNetwork(f, async (args, options) => {
      if (!options.managed) { used.push('git'); return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 }; }
      let index = 0; while (args[index] === '-c') index += 2;
      // What Git asks for such an address, with the user in it.
      const result = await execa('git', [...args.slice(0, index), 'credential', 'fill'], { cwd: f.work,
        input: `protocol=https\nhost=github.com\nusername=${user}\npath=team/demo.git\n\n`, env: { GIT_TERMINAL_PROMPT: '0' } });
      used.push(/^username=(.*)$/m.exec(result.stdout)![1]!);
      expect(result.stdout).toContain(`password=${token(used.at(-1)!)}`);
      return { stdout: Buffer.from(''), stderr: Buffer.from(''), exitCode: 0 };
    });
    return { ...f, used };
  }

  it('uses the connected account the address names, and says so', async () => {
    const f = await addressed();
    expect(f.accounts.defaultLogin()).toBe('alice');
    expect(await f.operations.fetch(f.repositoryId)).toMatchObject({ status: 'success' });
    expect(f.used).toEqual(['bob']);
    // The address is shown and compared without the user, so the check of the destination runs too.
    expect(await f.service.publication(f.repositoryId)).toMatchObject({ mode: 'managed', login: 'bob', urls: ['https://github.com/team/demo.git'] });
    expect(await f.service.status(f.repositoryId, true)).toMatchObject({ read: { state: 'ok' }, write: { state: 'ok' } });
    const status = await f.accounts.status(true);
    expect(status.repositoryAccounts).toMatchObject([{ login: 'bob', source: 'address' }]);
    expect(status.organizations).toEqual([{ owner: 'team', login: null, repositories: 1 }]);
  });

  it('keeps the account chosen for the repository over the one the address names', async () => {
    const f = await addressed(); await f.select('alice');
    await f.operations.fetch(f.repositoryId);
    expect(f.used).toEqual(['alice']);
  });

  it('leaves Git its credentials for a user who isn’t connected, unless an account was chosen', async () => {
    const f = await addressed('carol');
    await f.operations.fetch(f.repositoryId);
    expect(await f.service.publication(f.repositoryId)).toMatchObject({ mode: 'external', login: null });
    await f.accounts.setOrganizationAccount('team', 'bob');
    await f.operations.fetch(f.repositoryId);
    expect(f.used).toEqual(['git', 'bob']);
  });

  it('leaves an address with a password alone, and tells it apart without showing it', async () => {
    const f = await fixture(); await connect(f); await f.select();
    await git(f.work, ['remote', 'set-url', 'origin', 'https://bob:hunter2@github.com/team/demo.git']);
    const publication = await f.service.publication(f.repositoryId);
    expect(publication).toMatchObject({ mode: 'external', login: null, embeddedCredentials: true });
    expect(JSON.stringify(publication)).not.toContain('hunter2');
  });

  it('chooses the account by where it pushes, so a fork of an organization’s repository keeps its owner’s', async () => {
    const f = await fixture(); await connect(f);
    await f.accounts.setOrganizationAccount('team', 'bob');
    expect(await f.service.publication(f.repositoryId)).toMatchObject({ login: 'bob' });
    await git(f.work, ['remote', 'set-url', '--push', 'origin', 'https://github.com/alice/demo.git']);
    expect(await f.service.publication(f.repositoryId)).toMatchObject({ login: 'alice' });
  });
});

describe('clone credentials', () => {
  type Attempt = { args: string[]; options: Pick<RunOptions, 'managed' | 'managedSecrets'>; login: string | null };
  const recorder = (fail?: (login: string | null) => boolean) => {
    const attempts: Attempt[] = [];
    const task = async (args: string[], options: Attempt['options'], login: string | null) => {
      attempts.push({ args, options, login });
      if (fail?.(login)) throw new GitOperationError({ code: 'UNKNOWN', operation: 'clone-repository', message: "remote: Repository not found.\nfatal: repository 'https://github.com/team/private.git/' not found" });
      return 'cloned';
    };
    return { attempts, task };
  };

  it('authenticates github.com HTTPS clones with the default account through the broker', async () => {
    const f = await fixture();
    await f.settings.setGitHubDefaultLogin('alice');
    const { attempts, task } = recorder();
    expect(await f.service.withCloneCredentials(f.root, 'https://github.com/team/private.git', task)).toEqual({ value: 'cloned', adopted: null });
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ login: 'alice', options: { managed: true, managedSecrets: [token('alice')] } });
    expect(attempts[0]!.args).toEqual(expect.arrayContaining(['credential.helper=', 'credential.useHttpPath=true', 'http.followRedirects=false']));
    expect(attempts[0]!.args.join(' ')).not.toContain(token('alice'));
  });

  it.each([
    ['its organization’s account', 'https://github.com/Team/private.git', 'bob'],
    ['the account the address names', 'https://BOB@github.com/other/private.git', 'bob'],
    ['the default account', 'https://github.com/other/private.git', 'alice'],
  ])('clones with %s, as the repository will use it afterwards', async (_name, url, login) => {
    const f = await fixture(); await connect(f);
    await f.settings.setGitHubDefaultLogin('alice');
    await f.accounts.setOrganizationAccount('team', 'bob');
    const { attempts, task } = recorder();
    await f.service.withCloneCredentials(f.root, url, task);
    expect(attempts.map(attempt => attempt.login)).toEqual([login]);
  });

  it('doesn’t try other accounts when the organization has one', async () => {
    const f = await fixture(); await connect(f);
    await f.settings.setGitHubDefaultLogin('alice');
    await f.accounts.setOrganizationAccount('team', 'alice');
    vi.spyOn(f.accounts, 'accountsWithAccess').mockResolvedValue([{ login: 'bob', push: true }]);
    const { attempts, task } = recorder(() => true);
    await expect(f.service.withCloneCredentials(f.root, 'https://github.com/team/private.git', task)).rejects.toThrow('not found');
    expect(attempts.map(attempt => attempt.login)).toEqual(['alice']);
  });

  it.each(['git@github.com:team/private.git', 'https://gitlab.com/team/private.git', 'https://user@github.com/team/private.git', 'https://user:secret@github.com/team/private.git'])('keeps Git’s own credentials for %s', async url => {
    const f = await fixture();
    await f.settings.setGitHubDefaultLogin('alice');
    const { attempts, task } = recorder();
    await f.service.withCloneCredentials(f.root, url, task);
    expect(attempts).toEqual([{ args: [], options: {}, login: null }]);
  });

  it('keeps Git’s own credentials when there is no default account', async () => {
    const f = await fixture();
    const { attempts, task } = recorder();
    await f.service.withCloneCredentials(f.root, 'https://github.com/team/private.git', task);
    expect(attempts).toEqual([{ args: [], options: {}, login: null }]);
  });

  it('retries once with a connected account that can read the repository and reports it', async () => {
    const f = await fixture();
    await f.settings.setGitHubDefaultLogin('alice');
    vi.spyOn(f.accounts, 'accountsWithAccess').mockResolvedValue([{ login: 'bob', push: false }]);
    const { attempts, task } = recorder(login => login === 'alice');
    expect(await f.service.withCloneCredentials(f.root, 'https://github.com/team/private.git', task)).toEqual({ value: 'cloned', adopted: 'bob' });
    expect(attempts.map(attempt => attempt.login)).toEqual(['alice', 'bob']);
    expect(attempts[1]!.options.managedSecrets).toEqual([token('bob')]);
  });

  it('reports the refusal when no other account can read the repository', async () => {
    const f = await fixture();
    await f.settings.setGitHubDefaultLogin('alice');
    vi.spyOn(f.accounts, 'accountsWithAccess').mockResolvedValue([{ login: 'alice', push: true }]);
    const { attempts, task } = recorder(() => true);
    await expect(f.service.withCloneCredentials(f.root, 'https://github.com/team/private.git', task)).rejects.toThrow('Repository not found');
    expect(attempts).toHaveLength(1);
  });
});

describe('a branch that tracks an upstream with another name', () => {
  // `git checkout -b fix/login origin/dev` sets origin/dev as the upstream.
  async function branchFromDev(commit = true) {
    const f = await fixture(true); await f.select('alice', 'git');
    await git(f.work, ['push', 'origin', 'main:refs/heads/dev']);
    await git(f.work, ['fetch', 'origin']);
    await git(f.work, ['checkout', '-b', 'fix/login', 'origin/dev']);
    if (commit) await git(f.work, ['commit', '--allow-empty', '-m', 'Fix login']);
    const remote = path.join(f.root, 'remote.git');
    const remoteRef = (ref: string) => git(remote, ['rev-parse', '--verify', '--quiet', ref]).catch(() => null);
    return { ...f, remote, remoteRef, dev: (await remoteRef('refs/heads/dev'))! };
  }

  it('is recognized and refused as a plain push, so the commit never reaches dev', async () => {
    const f = await branchFromDev();
    const context = await f.service.publication(f.repositoryId);
    expect(context).toMatchObject({ blockedReason: 'upstream-name', upstreamMismatch: { remote: 'origin', branch: 'dev', ahead: 1 }, targetRef: 'refs/heads/dev' });
    expect(context.blocked).toContain('origin/dev');
    expect(await f.operations.push(f.repositoryId, undefined, context.id)).toMatchObject({ status: 'rejected', reason: 'configuration' });
    expect(await f.remoteRef('refs/heads/dev')).toBe(f.dev);
  });

  it('publishes under its own name, tracks it and leaves dev alone', async () => {
    const f = await branchFromDev();
    const context = await f.service.publication(f.repositoryId);
    const head = await git(f.work, ['rev-parse', 'HEAD']);
    expect(await f.operations.push(f.repositoryId, { remote: 'origin', expectedBranch: 'fix/login', expectedOid: head, asNewBranch: true }, context.id))
      .toEqual({ status: 'published', branch: 'fix/login', remote: 'origin', previousUpstream: 'origin/dev' });
    expect(await f.remoteRef('refs/heads/fix/login')).toBe(head);
    expect(await f.remoteRef('refs/heads/dev')).toBe(f.dev);
    expect(await git(f.work, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toBe('origin/fix/login');
    const after = await f.service.publication(f.repositoryId);
    expect(after).toMatchObject({ hasUpstream: true, targetRef: 'refs/heads/fix/login' });
    expect(after.blocked).toBeUndefined(); expect(after.upstreamMismatch).toBeUndefined();
  });

  it('stops without forcing when a branch with that name already has other commits', async () => {
    const f = await branchFromDev();
    const other = path.join(f.root, 'other');
    await git(f.root, ['clone', f.remote, other]);
    await git(other, ['-c', 'user.name=Other', '-c', 'user.email=other@example.com', 'commit', '--allow-empty', '-m', 'Someone else']);
    await git(other, ['push', 'origin', 'HEAD:refs/heads/fix/login']);
    const theirs = await f.remoteRef('refs/heads/fix/login');
    const context = await f.service.publication(f.repositoryId);
    const result = await f.operations.push(f.repositoryId, { remote: 'origin', expectedBranch: 'fix/login', expectedOid: context.oid!, asNewBranch: true }, context.id);
    expect(result).toMatchObject({ status: 'rejected', reason: 'destination-exists' });
    expect(result.status === 'rejected' && result.message).toMatch(/^origin\/fix\/login already exists .* still tracks origin\/dev/);
    expect(await f.remoteRef('refs/heads/fix/login')).toBe(theirs);
    expect(await git(f.work, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toBe('origin/dev');
  });

  it('is still recognized with nothing to push yet', async () => {
    const f = await branchFromDev(false);
    expect((await f.service.publication(f.repositoryId)).upstreamMismatch).toEqual({ remote: 'origin', branch: 'dev', ahead: 0 });
  });

  it('refuses a publication as a new branch for any other configuration', async () => {
    const f = await fixture(true); await f.select('alice', 'git');
    await git(f.work, ['commit', '--allow-empty', '-m', 'Local']);
    const context = await f.service.publication(f.repositoryId);
    expect(await f.operations.push(f.repositoryId, { remote: 'origin', expectedBranch: 'main', expectedOid: context.oid!, asNewBranch: true }, context.id))
      .toMatchObject({ status: 'rejected', reason: 'configuration', message: expect.stringContaining('no longer tracks') });
  });

  it.each([
    ['upstream', 'refs/heads/dev'],
    ['current', 'refs/heads/fix/login'],
  ])('keeps push.default=%s as Git defines it', async (pushDefault, targetRef) => {
    const f = await branchFromDev();
    await git(f.work, ['config', 'push.default', pushDefault]);
    const context = await f.service.publication(f.repositoryId);
    expect(context).toMatchObject({ targetRef });
    expect(context.blocked).toBeUndefined(); expect(context.upstreamMismatch).toBeUndefined();
  });

  it('pushes to a separately configured push remote under the branch name without guessing', async () => {
    const f = await branchFromDev();
    await git(f.root, ['init', '--bare', path.join(f.root, 'fork.git')]);
    await git(f.work, ['remote', 'add', 'fork', path.join(f.root, 'fork.git')]);
    await git(f.work, ['config', 'remote.pushDefault', 'fork']);
    const context = await f.service.publication(f.repositoryId);
    expect(context).toMatchObject({ remote: 'fork', targetRef: 'refs/heads/fix/login' });
    expect(context.blocked).toBeUndefined(); expect(context.upstreamMismatch).toBeUndefined();
  });

  it.each([
    ['push.default', 'matching', 'push-default', 'push.default is set to "matching"'],
    ['remote.origin.push', 'refs/heads/*:refs/heads/review/*', 'push-refspec', 'remote.origin.push'],
    ['remote.origin.mirror', 'true', 'mirror', 'remote.origin.mirror'],
  ])('names %s as the cause instead of offering a new branch', async (key, value, reason, message) => {
    const f = await branchFromDev();
    await git(f.work, ['config', key, value]);
    const context = await f.service.publication(f.repositoryId);
    expect(context).toMatchObject({ blockedReason: reason, blocked: expect.stringContaining(message) });
    await expect(f.service.assertPublication(f.repositoryId, context.id, undefined, { asNewBranch: true })).rejects.toThrow(message);
  });
});
