import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { RepositoryInfo } from '../../shared/contracts';
import type { GitHubAccountSelection } from '../../shared/github-accounts';
import type { PublicationContext, PublicationBlockReason, RepositoryAccess, AccessCheck, RemoteAccessProblem } from '../../shared/repository-access';
import { addressUser, hasEmbeddedCredentials, parseSshRemote, withoutAddressUser } from '../github/GitHubRemoteParser';
import { GitOperationError } from '../../shared/errors';
import { redactSensitiveText } from '../../shared/redaction';
import type { AccountRules, GitHubAccountsService } from '../github/GitHubAccountsService';
import { GH_ENV, redactCommandToken } from '../github/GitHubAccountAuth';
import type { CliProcessRunner } from '../ai/CliProcessRunner';
import type { RepositoryService } from './RepositoryService';
import type { GitProcess, GitOutput, RunOptions } from './GitProcess';
import { createCredentialBroker, managedGitHubPath } from './GitCredentialBroker';

const read = { operation: 'repository-access', readOnly: true, maxOutputBytes: 1024 * 1024 };
/** Runs one clone attempt with extra global arguments and options; `login` names the account authenticating it. */
export type CloneTask<T> = (args: string[], options: Pick<RunOptions, 'managed' | 'managedSecrets'>, login: string | null) => Promise<T>;
const unchecked = (): AccessCheck => ({ state: 'unchecked' });
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
interface Session { repository: RepositoryInfo; selection: GitHubAccountSelection; revision: number;
  rules: AccountRules;
  /** By login: one operation can fetch from remotes that use different accounts. */
  auth: Map<string, Awaited<ReturnType<GitHubAccountsService['authenticate']>>> }

export class RepositoryGitAccess {
  private readonly sessions = new AsyncLocalStorage<Session>();
  private readonly checks = new Map<string, RepositoryAccess>();
  private readonly latest = new Map<string, NonNullable<RepositoryAccess['lastOperation']>>();
  constructor(private readonly git: GitProcess, private readonly repositories: RepositoryService,
    private readonly accounts: GitHubAccountsService, private readonly runner: CliProcessRunner) {}

  install() {
    this.git.network = (cwd, args, options, execute) => this.scope(cwd, () => this.execute(args, options, execute));
    this.git.authenticationKey = cwd => {
      const repository = this.repositories.recents().find(item => item.path === cwd);
      return repository ? digest([this.accounts.selection(repository), this.accounts.defaultLogin(), this.accounts.revisionFor(repository)]) : '';
    };
    this.git.networkScope = (cwd, task) => this.scope(cwd, task);
  }
  private async scope<T>(cwd: string, task: () => Promise<T>): Promise<T> {
    if (this.sessions.getStore()?.repository.path === cwd) return task();
    const repository = this.repositories.recents().find(item => item.path === cwd);
    if (!repository) throw new Error('The repository must be open before remote operations.');
    await this.accounts.ready();
    return this.sessions.run(this.session(repository), task);
  }
  private session(repository: RepositoryInfo): Session {
    return { repository, selection: this.accounts.selection(repository), revision: this.accounts.revisionFor(repository), rules: this.accounts.accountRules(), auth: new Map() };
  }
  private async config(repository: RepositoryInfo, key: string, all = false) {
    try { return (await this.git.run(repository.path, ['config', all ? '--get-all' : '--get', key], read)).stdout.toString('utf8').trim(); }
    catch (error) { if (error instanceof GitOperationError && error.detail.exitCode === 1) return ''; throw error; }
  }
  private async resolve(repository: RepositoryInfo, push: boolean, selected?: string) {
    const branch = (await this.git.run(repository.path, ['branch', '--show-current'], read)).stdout.toString('utf8').trim() || null;
    const remotes = (await this.git.run(repository.path, ['remote'], read)).stdout.toString('utf8').trim().split(/\r?\n/).filter(Boolean);
    let remote = selected;
    if (!remote) for (const key of [...(push ? [`branch.${branch}.pushRemote`, 'remote.pushDefault'] : []), `branch.${branch}.remote`]) {
      remote = await this.config(repository, key); if (remote) break;
    }
    if (!remote && !push && remotes.includes('origin')) remote = 'origin';
    remote ||= remotes.length === 1 ? remotes[0] : undefined;
    // Multiple destinations must be reviewed explicitly, never guessed from origin.
    let urls: string[] = [];
    if (remote === '.') urls = ['.'];
    else if (remote && remotes.includes(remote)) urls = (await this.git.run(repository.path, ['remote', 'get-url', ...(push ? ['--push', '--all'] : []), '--', remote], read)).stdout.toString('utf8').trim().split(/\r?\n/).filter(Boolean);
    else if (selected && !remotes.includes(selected)) {
      // --get-url applies insteadOf without contacting the network.
      urls = [(await this.git.run(repository.path, ['ls-remote', '--get-url', '--', selected], { ...read, operation: 'resolve-git-url' })).stdout.toString('utf8').trim()];
    }
    return { branch, remotes, remote: remote ?? null, urls };
  }
  /**
   * What a push of the current branch would do. With `asNewBranch`, a branch
   * whose upstream has another name on its push remote publishes to its own
   * name instead; every other check still applies.
   */
  async publication(repositoryId: string, selected?: string, options: { asNewBranch?: boolean } = {}): Promise<PublicationContext> {
    const repository = this.repositories.get(repositoryId);
    const selection = this.accounts.selection(repository);
    const revision = this.accounts.revisionFor(repository);
    const target = await this.resolve(repository, true, selected);
    let oid: string | null = null;
    try { oid = (await this.git.run(repository.path, ['rev-parse', '--verify', 'HEAD'], read)).stdout.toString('utf8').trim(); } catch { /* unborn */ }
    // The repository's account authenticates github.com HTTPS; anything else
    // (SSH, other hosts, URLs with credentials) keeps Git's own credentials.
    await this.accounts.ready();
    const login = target.urls.length === 1 ? this.accounts.gitAccount(repository, target.urls[0]!).login : null;
    const configuration = (await this.git.run(repository.path, ['config', '--null', '--list'], read)).stdout.toString('utf8');
    const upstreamRemote = await this.config(repository, `branch.${target.branch}.remote`);
    const merge = await this.config(repository, `branch.${target.branch}.merge`, true);
    const pushDefault = await this.config(repository, 'push.default') || 'simple';
    const ownRef = target.branch ? `refs/heads/${target.branch}` : null;
    // Git's simple push refuses an upstream with another name on the push remote.
    // Publishing under the branch's own name is offered instead, except for a
    // local upstream ('.'), where that would only add a branch to this repository.
    const nameDiffers = Boolean(merge && !merge.includes('\n') && pushDefault === 'simple' && target.remote === upstreamRemote && merge !== ownRef);
    const mismatch = nameDiffers && upstreamRemote !== '.';
    const asNewBranch = mismatch && options.asNewBranch === true;
    const targetRef = target.branch ? (!asNewBranch && target.remote === upstreamRemote && merge && ['simple', 'upstream'].includes(pushDefault) ? merge : ownRef) : null;
    const reason = merge ? await this.unsafeConfiguration(repository, { branch: target.branch, remote: target.remote, upstreamRemote, merge, pushDefault, nameDiffers: nameDiffers && !asNewBranch }) : undefined;
    const blocked: { reason: PublicationBlockReason; message: string } | undefined =
      selected && selected !== '.' && !target.remotes.includes(selected) ? { reason: 'unknown-remote', message: 'The selected push remote is not configured. Review the repository remotes.' }
      : reason ?? (target.urls.length > 1 ? { reason: 'multiple-urls', message: 'This remote has multiple push URLs. Choose a single destination in Git configuration before publishing.' }
      : target.remote && !target.urls.length ? { reason: 'remote-unavailable', message: 'The configured push remote is unavailable.' } : undefined);
    const upstreamBranch = merge.replace(/^refs\/heads\//, '');
    return { ...target, urls: target.urls.map(url => redactSensitiveText(withoutAddressUser(url))), repositoryId, oid, targetRef,
      hasUpstream: Boolean(upstreamRemote && merge),
      id: digest([repository.commonDir, selection, login, revision, target, oid, configuration]),
      mode: login ? 'managed' : 'external', login,
      ...(target.urls.some(hasEmbeddedCredentials) ? { embeddedCredentials: true } : {}),
      ...(mismatch ? { upstreamMismatch: { remote: upstreamRemote, branch: upstreamBranch, ahead: await this.aheadOfUpstream(repository) } } : {}),
      ...(blocked ? { blocked: blocked.message, blockedReason: blocked.reason } : {}) };
  }
  /** The first Git setting that makes a push of this branch go somewhere OpenTig can't show up front. */
  private async unsafeConfiguration(repository: RepositoryInfo, { branch, remote, upstreamRemote, merge, pushDefault, nameDiffers }: {
    branch: string | null; remote: string | null; upstreamRemote: string; merge: string; pushDefault: string; nameDiffers: boolean;
  }): Promise<{ reason: PublicationBlockReason; message: string } | undefined> {
    if (merge.includes('\n')) return { reason: 'multiple-merge', message: `Git lists more than one upstream branch for ${branch} in branch.${branch}.merge. Keep a single one before publishing.` };
    if (!['simple', 'upstream', 'current'].includes(pushDefault)) return { reason: 'push-default', message: `push.default is set to "${pushDefault}". OpenTig publishes only with simple, upstream or current.` };
    if (await this.config(repository, `remote.${remote}.push`)) return { reason: 'push-refspec', message: `remote.${remote}.push sets its own push refspec. Review it in Git before publishing.` };
    if (await this.config(repository, `remote.${remote}.mirror`) === 'true') return { reason: 'mirror', message: `remote.${remote}.mirror is on, so a push would mirror every ref. Turn it off before publishing.` };
    const upstreamBranch = merge.replace(/^refs\/heads\//, '');
    if (nameDiffers && upstreamRemote === '.') return { reason: 'upstream-name', message: `This branch tracks the local branch ${upstreamBranch}, so a push would update ${upstreamBranch} in this repository. Track a remote branch before publishing.` };
    if (nameDiffers) return { reason: 'upstream-name', message: `This branch tracks ${upstreamRemote}/${upstreamBranch}. Publish it as a new branch so your commits don't go straight to ${upstreamBranch}.` };
    if (pushDefault === 'upstream' && remote !== upstreamRemote) return { reason: 'upstream-remote', message: `push.default is upstream, but this branch tracks ${upstreamRemote}/${upstreamBranch} and pushes to ${remote ?? 'no remote'}. Use the same remote for both before publishing.` };
    return undefined;
  }
  private async aheadOfUpstream(repository: RepositoryInfo) {
    try { return Number((await this.git.run(repository.path, ['rev-list', '--count', '@{upstream}..HEAD'], read)).stdout.toString('utf8').trim()); }
    catch { return null; }
  }
  async assertPublication(repositoryId: string, expected?: string, remote?: string, options: { asNewBranch?: boolean } = {}) {
    const current = await this.publication(repositoryId, remote, options);
    if (expected && expected !== current.id) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'push', message: 'The account, branch or destination changed. Review the publication context and try again.' });
    if (current.blocked) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'push', message: current.blocked });
    if (options.asNewBranch && !current.upstreamMismatch) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: 'push', message: 'This branch no longer tracks a branch with another name. Review and try again.' });
    return current;
  }
  async status(repositoryId: string, force = false, apiContext?: { remote: string; nameWithOwner: string | null }): Promise<RepositoryAccess> {
    const publication = await this.publication(repositoryId);
    const repository = this.repositories.get(repositoryId);
    const previous = this.checks.get(repositoryId);
    const value: RepositoryAccess = previous?.publication.id === publication.id ? structuredClone(previous) : {
      publication, identity: unchecked(), api: unchecked(), read: publication.mode === 'external' ? { state: 'external' } : unchecked(), write: unchecked(), checkedAt: null,
    };
    const last = this.latest.get(repositoryId);
    if (last) value.lastOperation = last;
    if (!force) {
      if (value.checkedAt && Date.now() - Date.parse(value.checkedAt) > 60_000) for (const key of ['identity', 'api', 'read', 'write'] as const) {
        if (value[key].state === 'ok') value[key] = { state: 'stale', message: value[key].message ?? 'Check access again for a current result.' };
      }
      return value;
    }
    value.identity = unchecked(); value.api = unchecked(); value.write = unchecked();
    value.read = publication.mode === 'external' ? { state: 'external' } : unchecked();
    const origin = (await this.resolve(repository, false, 'origin')).urls[0] ?? '';
    const apiRemote = apiContext?.remote || origin;
    if (!this.accounts.resolve(repository, apiRemote, apiContext?.nameWithOwner).login) {
      value.identity = { state: 'unchecked', message: 'This repository uses Git’s own credentials. Choose an account to check GitHub access.' };
    } else {
      try {
        this.accounts.refreshAuthentication();
        const { auth, executable } = await this.accounts.authenticate(repository, apiRemote, apiContext?.nameWithOwner ?? '', 'repository-access');
        value.identity = { state: 'ok' };
        const apiPath = apiContext?.nameWithOwner ?? managedGitHubPath(origin) ?? /^git@github\.com:([\w.-]+\/[\w.-]+)$/.exec(origin)?.[1];
        const checkApi = async (name: string): Promise<{ check: AccessCheck; write: AccessCheck }> => {
          try {
            const result = await this.runner.run(executable.executable, ['api', `repos/${name.replace(/\.git$/, '')}`], {
              cwd: repository.path, env: { ...executable.env, ...GH_ENV, ...auth.env }, ...(auth.removeEnv ? { removeEnv: auth.removeEnv } : {}),
              timeoutMs: 15_000, maxOutputBytes: 128 * 1024,
            });
            if (result.exitCode !== 0) { const check = accessError(redactCommandToken(result.stderr, auth)); return { check, write: check }; }
            const data = JSON.parse(result.stdout) as { permissions?: { push?: boolean } };
            return { check: { state: 'ok' }, write: typeof data.permissions?.push === 'boolean'
              ? { state: data.permissions.push ? 'ok' : 'inaccessible', message: data.permissions.push ? 'Write permission declared by GitHub; branch policies still apply.' : 'GitHub does not declare write permission.' } : unchecked() };
          } catch (error) { const check = accessError(redactCommandToken(messageOf(error), auth)); return { check, write: check }; }
        };
        if (apiPath) value.api = (await checkApi(apiPath)).check;
        if (apiPath && value.api.state === 'inaccessible' && this.accounts.selection(repository).mode === 'default'
          && await this.accounts.adoptAccountWithAccess(repository, apiRemote, apiPath.replace(/\.git$/, ''), 'repository-access').catch(() => null)) {
          // The repository now uses an account that can access it; check that account instead.
          return this.status(repositoryId, true, apiContext);
        }
        const destination = publication.urls[0];
        const pushPath = destination && managedGitHubPath(destination);
        if (pushPath) value.write = (await checkApi(pushPath)).write;
        if (publication.mode === 'managed' && destination && !publication.blocked) {
          try {
            await this.git.withNetworkContext(repository.path, () => this.git.run(repository.path, ['ls-remote', '--', destination, 'HEAD'], { ...read, timeoutMs: 30_000 }));
            value.read = { state: 'ok', message: 'Read verified at the push destination. This does not guarantee a push.' };
          } catch (error) { value.read = accessError(messageOf(error)); }
        }
      } catch (error) {
        if (value.identity.state === 'ok') value.api = accessError(messageOf(error));
        else value.identity = accessError(messageOf(error));
      }
    }
    // A late response is never presented as a success for a new account/target.
    if ((await this.publication(repositoryId)).id !== publication.id) return this.status(repositoryId, false, apiContext);
    value.checkedAt = new Date().toISOString();
    this.checks.set(repositoryId, value);
    return value;
  }
  /** Replaces every configured credential source with the broker for one Git command. */
  private async managedArgs(cwd: string, helper: string): Promise<string[]> {
    const config = (await this.git.run(cwd, ['config', '--name-only', '--list'], read)).stdout.toString('utf8').trim().split(/\r?\n/);
    const overrides = [...new Set(config)].flatMap(key => {
      if (/^credential\..*helper$/i.test(key)) return ['-c', `${key}=`];
      if (/^http\..*extraheader$/i.test(key)) return ['-c', `${key}=`];
      if (/^http\..*followredirects$/i.test(key)) return ['-c', `${key}=false`];
      if (/^http\..*sslverify$/i.test(key)) return ['-c', `${key}=true`];
      if (/^credential\..*usehttppath$/i.test(key)) return ['-c', `${key}=true`];
      return [];
    });
    return [...overrides, '-c', 'credential.helper=', '-c', `credential.helper=${helper}`, '-c', 'credential.useHttpPath=true',
      '-c', 'core.askPass=', '-c', 'http.extraHeader=', '-c', 'http.followRedirects=false', '-c', 'http.sslVerify=true',
      '-c', 'fetch.recurseSubmodules=false', '-c', 'push.recurseSubmodules=no'];
  }

  /**
   * A new clone has no repository account yet. A github.com HTTPS URL
   * authenticates with the account the repository will use after it is added:
   * its organization's, the one the URL names, or the default. If the default
   * cannot read it, another connected account that can is used and reported so
   * the repository can keep it. Other URLs, and
   * setups without a usable account, keep Git's own credentials.
   */
  async withCloneCredentials<T>(cwd: string, url: string, task: CloneTask<T>): Promise<{ value: T; adopted: string | null }> {
    const repositoryPath = managedGitHubPath(url)?.replace(/\.git$/, '');
    await this.accounts.ready();
    const { login, source } = this.accounts.gitAccount(null, url);
    if (!repositoryPath || !login) return { value: await task([], {}, null), adopted: null };
    let token: string;
    try { token = await this.accounts.accountToken(login, 'clone-repository'); }
    catch { return { value: await task([], {}, null), adopted: null }; }
    try { return { value: await this.withBroker(cwd, url, login, token, task), adopted: null }; }
    catch (error) {
      if (source !== 'default' || accessError(messageOf(error)).state !== 'inaccessible') throw error;
      const candidate = (await this.accounts.accountsWithAccess(repositoryPath, 'clone-repository').catch(() => []))
        .find(item => item.login.toLowerCase() !== login.toLowerCase());
      if (!candidate) throw error;
      const other = await this.accounts.accountToken(candidate.login, 'clone-repository');
      return { value: await this.withBroker(cwd, url, candidate.login, other, task), adopted: candidate.login };
    }
  }

  private async withBroker<T>(cwd: string, url: string, login: string, token: string, task: CloneTask<T>): Promise<T> {
    const broker = await createCredentialBroker(url, login, token);
    try {
      return await task(await this.managedArgs(cwd, broker.helper), { managed: true, managedSecrets: [token] }, login);
    } catch (error) {
      if (error instanceof Error) error.message = redactSensitiveText(error.message.split(token).join('[redacted]'));
      throw error;
    } finally { await broker.dispose(); }
  }

  /** Describes a GitHub access failure so clients can name the account and offer one that has access. */
  private async accessProblem(url: string, message: string, login: string | null, switchedTo: string | null, operation: string): Promise<RemoteAccessProblem | null> {
    const sso = /\bsaml\b|single sign-on|\bsso\b/i.test(message);
    if (!sso && accessError(message).state !== 'inaccessible') return null;
    const https = managedGitHubPath(url);
    const ssh = https ? null : parseSshRemote(url);
    const repository = (https ?? ssh?.nameWithOwner)?.replace(/\.git$/, '');
    if (!repository || (ssh && !/(^|@)github\.com$/i.test(ssh.destination))) return null;
    // Another account helps only over HTTPS; SSH keeps authenticating with its key.
    const candidates = https && !switchedTo
      ? (await this.accounts.accountsWithAccess(repository, operation).catch(() => [])).map(candidate => candidate.login).filter(candidate => candidate.toLowerCase() !== login?.toLowerCase())
      : [];
    return { repository, transport: https ? 'https' : 'ssh', login, candidates, sso, ...(switchedTo ? { switchedTo } : {}) };
  }

  /** Only GitHub HTTPS access failures of repositories following the default account trigger detection. */
  private async adoptAccountWithAccess(repository: RepositoryInfo, selection: GitHubAccountSelection, url: string, message: string, operation: string): Promise<string | null> {
    const path = managedGitHubPath(url);
    if (selection.mode !== 'default' || !path || addressUser(url) || accessError(message).state !== 'inaccessible') return null;
    try { return await this.accounts.adoptAccountWithAccess(repository, url, path.replace(/\.git$/, ''), operation); }
    catch { return null; }
  }
  private async execute(args: string[], options: RunOptions, execute: (args: string[], options: RunOptions) => Promise<GitOutput>, recovered = false): Promise<GitOutput> {
    const session = this.sessions.getStore()!;
    const { repository, selection } = session;
    const requested = args;
    let index = 0; while (args[index] === '-c') index += 2;
    const command = args[index]!;
    if (command === 'ls-remote' && args.includes('--get-url')) return execute(args, options);
    const selected = args.slice(index + 1).find(arg => !arg.startsWith('-'));
    const target = await this.resolve(repository, command === 'push', selected);
    if (target.urls.length !== 1) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: options.operation, message: 'The remote destination is ambiguous. Configure or choose a single remote URL.' });
    const url = target.urls[0]!;
    if (selected?.includes('://') && withoutAddressUser(selected) !== withoutAddressUser(url)) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: options.operation, message: 'URL rewriting changes the reviewed destination again. Resolve the chained rewrite before checking or publishing.' });
    const { login } = this.accounts.gitAccountFor(selection, url, session.rules);
    let broker: Awaited<ReturnType<typeof createCredentialBroker>> | undefined;
    let token = '';
    try {
      if (login) {
        let authenticated = session.auth.get(login);
        if (!authenticated) {
          if (session.revision !== this.accounts.revisionFor(repository)) throw new Error('The repository account changed before the operation started. Review and retry.');
          authenticated = await this.accounts.authenticate(repository, url, managedGitHubPath(url)!, options.operation);
          if (session.revision !== this.accounts.revisionFor(repository) || digest(authenticated.context.selection) !== digest(selection)) throw new Error('The repository account changed before authentication completed. Review and retry.');
          session.auth.set(login, authenticated);
        }
        if (command === 'fetch' && !selected && target.remote) args = [...args, '--', target.remote];
        token = authenticated.auth.env?.GH_TOKEN ?? '';
        broker = await createCredentialBroker(url, login, token);
        args = [...await this.managedArgs(repository.path, broker.helper), ...args];
      }
      if (options.publication) await this.assertPublication(options.publication.repositoryId, options.publication.id, options.publication.remote, { asNewBranch: options.publication.asNewBranch === true });
      const result = await execute(args, { ...options, ...(login ? { managed: true, managedSecrets: [token] } : {}) });
      this.latest.set(repository.id, { operation: options.operation, url: redactSensitiveText(url), login, at: new Date().toISOString(), ok: true });
      return result;
    } catch (error) {
      const message = redactSensitiveText(token ? messageOf(error).split(token).join('[redacted]') : messageOf(error));
      this.latest.set(repository.id, { operation: options.operation, url: redactSensitiveText(url), login, at: new Date().toISOString(), ok: false, message });
      const adopted = recovered ? null : await this.adoptAccountWithAccess(repository, selection, url, message, options.operation);
      if (adopted && command !== 'push') {
        // The account that can access the repository is now saved; repeat the read once with it.
        return this.sessions.run(this.session(repository),
          () => this.execute(requested, options, execute, true));
      }
      const access = await this.accessProblem(url, message, login, adopted, options.operation);
      if (adopted) throw new GitOperationError({ code: 'INVALID_ARGUMENT', operation: options.operation, message: `This repository now uses @${adopted}, which can access it. Push again to publish with @${adopted}.`, ...(access ? { access } : {}) });
      if (error instanceof GitOperationError) throw access ? new GitOperationError({ ...error.detail, access }) : error;
      if (access) throw new GitOperationError({ code: 'UNKNOWN', operation: options.operation, message, access });
      throw new GitOperationError({ code: 'UNKNOWN', operation: options.operation, message });
    } finally { await broker?.dispose(); }
  }
}
function messageOf(error: unknown) { return error instanceof Error ? error.message : 'Could not check remote access.'; }
export function accessError(message: string): AccessCheck {
  return { state: /401|bad credentials|expired|revoked|no usable saved credentials/i.test(message) ? 'expired'
    : /404|403|not found|denied|not accessible/i.test(message) ? 'inaccessible' : 'offline', message: redactSensitiveText(message).slice(0, 1500) };
}

