import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AiAccount, AiAccountHarnessId, AiExecutable, AiHarnessId, AiSignIn, Preferences } from '../../shared/contracts';
import { AiOperationError } from '../../shared/errors';
import { agentHomes } from '../process/AgentSessions';
import { ACCOUNT_FOLDERS, defaultAccountHome } from './account-environment';
import { requireCandidate, runCandidate, selectCli } from './cli-selection';
import type { CliProcessRunner, RunningCli } from './CliProcessRunner';
import type { CliResolver } from './CliResolver';
import { parseGrokModels } from './grok-cli';
import { stripAnsi } from './providers/provider-utils';

/** How long the providers' own codes last. */
export const SIGN_IN_TIMEOUT_MS = 15 * 60_000;
/** An ended sign-in is remembered this long, for a page that was away to learn how it went. */
const ENDED_KEPT_MS = 5 * 60_000;
const MAX_OUTPUT = 64 * 1024;

/** The CLI's own command. The one that prints a link works from any device, so the server may be another computer. */
const SIGN_IN: Record<AiAccountHarnessId, { label: string; args: string[]; hosts: string[]; pastesCode: boolean; hint: string }> = {
  claude: { label: 'Claude Code', args: ['auth', 'login'], hosts: ['claude.ai', 'claude.com', 'anthropic.com'], pastesCode: true, hint: 'claude auth login' },
  codex: { label: 'Codex', args: ['login', '--device-auth'], hosts: ['openai.com', 'chatgpt.com'], pastesCode: false, hint: 'codex login' },
  grok: { label: 'Grok Build', args: ['login', '--device-auth'], hosts: ['x.ai'], pastesCode: false, hint: 'grok login' },
};

interface SignInRecord { owner: string; value: AiSignIn; process: RunningCli | null; end?: AiSignIn['state']; output: string; expiry?: NodeJS.Timeout }

/** The accounts each CLI has on this computer, and signing in to them. OpenTig never reads or keeps their credentials. */
export class AiAccounts {
  private readonly signIns = new Map<string, SignInRecord>();

  constructor(
    private readonly resolver: CliResolver,
    private readonly runner: CliProcessRunner,
    private readonly preferences: () => Pick<Preferences, 'aiAccountHomes'>,
    private readonly signedIn: () => void,
    private readonly home = os.homedir(),
  ) {}

  /** The CLI's default account first, then those in folders beside it. */
  async list(harness: AiAccountHarnessId): Promise<AiAccount[]> {
    const homes = await this.homes(harness);
    const chosen = this.preferences().aiAccountHomes[harness];
    // A chosen folder that is gone still shows, so it is clear why nothing works.
    const all = chosen && !homes.includes(chosen) ? [...homes, chosen] : homes;
    return Promise.all(all.map(async (home, index): Promise<AiAccount> => {
      const account = { home, folder: home.startsWith(`${this.home}${path.sep}`) ? `~${home.slice(this.home.length)}` : home, isDefault: index === 0, selected: chosen ? home === chosen : index === 0 };
      if (!homes.includes(home)) return { ...account, state: 'missing' };
      try { return { ...account, ...await this.check(harness, home) }; }
      catch { return { ...account, state: 'unknown' }; }
    }));
  }

  /** Every copy of a CLI that detection finds, in the order Automatic tries them. */
  async executables(harness: AiHarnessId): Promise<AiExecutable[]> {
    const found = (await this.resolver.installations(harness)).slice(0, 20);
    return Promise.all(found.map(async (candidate) => {
      const base = { path: candidate.executable, source: candidate.source };
      if (candidate.problem) return base;
      const result = await runCandidate(this.runner, candidate, ['--version']).catch(() => null);
      const version = result?.exitCode === 0 ? (result.stdout.trim() || result.stderr.trim()).split(/\r?\n/)[0]?.slice(0, 200) : undefined;
      return version ? { ...base, version } : base;
    }));
  }

  /** Starts the CLI's own sign-in for one of the accounts found; one at a time for each. */
  async startSignIn(owner: string, harness: AiAccountHarnessId, home: string): Promise<AiSignIn> {
    if (!(await this.homes(harness)).includes(home)) throw failure(harness, 'This account is no longer on this computer. Check again.');
    const candidate = requireCandidate(await selectCli(this.resolver, this.runner, harness, { account: home }), harness);
    for (const [id, record] of this.signIns) if (record.value.harness === harness && record.value.home === home && record.process) this.stop(id, 'cancelled');
    const { args, pastesCode } = SIGN_IN[harness];
    const id = randomUUID();
    const record: SignInRecord = { owner, process: null, output: '', value: { id, harness, home, state: 'starting', needsCode: pastesCode } };
    this.signIns.set(id, record);
    record.process = this.runner.start(candidate.executable, args, {
      cwd: this.home,
      // The page shows the link: a browser opened by the CLI would open on the computer it runs on.
      env: { ...candidate.env, NO_COLOR: '1', ...(process.platform === 'win32' ? {} : { BROWSER: 'true' }) },
      removeEnv: candidate.unset ?? [],
      onOutput: (text) => this.read(record, text),
    });
    record.expiry = setTimeout(() => this.stop(id, 'expired'), SIGN_IN_TIMEOUT_MS).unref();
    void record.process.finished.then((exitCode) => this.ended(record, exitCode));
    return record.value;
  }

  signIn(owner: string, id: string): AiSignIn {
    return this.record(owner, id).value;
  }

  submitCode(owner: string, id: string, code: string): AiSignIn {
    const record = this.record(owner, id);
    if (record.value.state === 'waiting' && record.value.needsCode && record.process) {
      record.value = { ...record.value, state: 'checking' };
      record.process.write(`${code}\n`);
    }
    return record.value;
  }

  cancel(owner: string, id: string): void {
    if (this.signIns.get(id)?.owner === owner) this.stop(id, 'cancelled');
  }

  close(): void {
    for (const [id, record] of this.signIns) if (record.process) this.stop(id, 'cancelled');
  }

  private async homes(harness: AiAccountHarnessId): Promise<string[]> {
    const { folder, marks } = ACCOUNT_FOLDERS[harness];
    const standard = defaultAccountHome(harness, process.env, this.home);
    const beside = await Promise.all((await agentHomes(folder, undefined, this.home)).sort().map(async (home) => {
      const used = await Promise.all(marks.map((mark) => stat(path.join(home, mark)).then(() => true, () => false)));
      return used.includes(true) ? [home] : [];
    }));
    // The default shows even before its first sign-in, which creates it.
    return [...new Set([standard, ...beside.flat()])];
  }

  private async check(harness: AiAccountHarnessId, home: string): Promise<Pick<AiAccount, 'state' | 'email' | 'plan'>> {
    const candidate = requireCandidate(await selectCli(this.resolver, this.runner, harness, { account: home }), harness);
    const run = (args: string[]) => runCandidate(this.runner, candidate, args, { cwd: this.home });
    if (harness === 'claude') {
      const result = await run(['auth', 'status', '--json']);
      const status = JSON.parse(result.stdout) as { loggedIn?: unknown; email?: unknown; subscriptionType?: unknown };
      if (status.loggedIn !== true) return { state: 'signed-out' };
      return {
        state: 'signed-in',
        ...(typeof status.email === 'string' && status.email ? { email: status.email.slice(0, 320) } : {}),
        ...(typeof status.subscriptionType === 'string' && status.subscriptionType ? { plan: capitalized(status.subscriptionType.slice(0, 40)) } : {}),
      };
    }
    if (harness === 'codex') {
      const result = await run(['login', 'status']);
      const text = stripAnsi(`${result.stdout}\n${result.stderr}`);
      if (result.exitCode !== 0) return { state: /not logged in/i.test(text) ? 'signed-out' : 'unknown' };
      const method = /logged in using (ChatGPT|an API key)/i.exec(text)?.[1];
      return { state: 'signed-in', ...(method ? { plan: /api/i.test(method) ? 'API key' : 'ChatGPT' } : {}) };
    }
    const { authStatus } = parseGrokModels((await run(['models'])).stdout);
    return { state: authStatus === 'authenticated' ? 'signed-in' : authStatus === 'unauthenticated' ? 'signed-out' : 'unknown' };
  }

  private read(record: SignInRecord, text: string): void {
    if (record.value.state !== 'starting') return;
    record.output = (record.output + text).slice(-MAX_OUTPUT);
    const { hosts, pastesCode } = SIGN_IN[record.value.harness];
    const output = stripAnsi(record.output);
    // Whatever follows the link shows it arrived whole.
    const url = [...output.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)].map(([link]) => link).find((link) => {
      const host = URL.canParse(link) ? new URL(link).hostname : '';
      return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    });
    const code = pastesCode ? undefined : /^\s*([A-Z0-9]{4}-[A-Z0-9]{4,6})\s*$/m.exec(output)?.[1];
    if (!url || (!pastesCode && !code)) return;
    record.output = '';
    record.value = { ...record.value, state: 'waiting', url, ...(code ? { code } : {}) };
  }

  private ended(record: SignInRecord, exitCode: number | null): void {
    clearTimeout(record.expiry);
    record.process = null;
    record.output = '';
    const { id, harness, home, needsCode, state: before } = record.value;
    const state = record.end ?? (exitCode === 0 ? 'succeeded' : 'failed');
    const { label, hint } = SIGN_IN[harness];
    // The link and the code go with the sign-in they belong to.
    record.value = {
      id, harness, home, needsCode, state,
      ...(state !== 'failed' ? {} : {
        message: before === 'checking' ? 'The code wasn\'t accepted. It may be incomplete, expired, or from an earlier attempt. Start again to get a new one.'
          : before === 'starting' ? `${label} couldn't start the sign-in.${harness === 'codex' ? ' Signing in with a code may be turned off in ChatGPT\'s security settings.' : ''} You can run ${hint} in a terminal instead.`
            : `${label} ended the sign-in. Start again, or run ${hint} in a terminal.`,
      }),
    };
    if (state === 'succeeded') this.signedIn();
    setTimeout(() => this.signIns.delete(id), ENDED_KEPT_MS).unref();
  }

  private stop(id: string, state: 'cancelled' | 'expired'): void {
    const record = this.signIns.get(id);
    if (!record?.process) return;
    record.end ??= state;
    record.process.stop();
  }

  private record(owner: string, id: string): SignInRecord {
    const record = this.signIns.get(id);
    if (!record || record.owner !== owner) throw new AiOperationError({ code: 'AI_PROCESS_FAILED', operation: 'ai-sign-in', message: 'This sign-in is no longer in progress.' });
    return record;
  }
}

const capitalized = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

function failure(harness: AiHarnessId, message: string): AiOperationError {
  return new AiOperationError({ code: 'AI_PROCESS_FAILED', operation: 'ai-sign-in', harness, message });
}
