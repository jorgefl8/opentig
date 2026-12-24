import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AiAccount, AiAccountHarnessId, AiExecutable, AiHarnessId, CliSignIn, Preferences } from '../../shared/contracts';
import { AiOperationError } from '../../shared/errors';
import { agentHomes } from '../process/AgentSessions';
import { ACCOUNT_FOLDERS, defaultAccountHome } from './account-environment';
import { requireCandidate, runCandidate, selectCli } from './cli-selection';
import type { CliProcessRunner } from './CliProcessRunner';
import type { CliResolver } from './CliResolver';
import { CliSignIns, type SignInCommand } from './CliSignIns';
import { parseGrokModels } from './grok-cli';
import { stripAnsi } from './providers/provider-utils';

const DEVICE_CODE = /^\s*([A-Z0-9]{4}-[A-Z0-9]{4,6})\s*$/m;

const SIGN_IN: Record<AiAccountHarnessId, SignInCommand> = {
  claude: { label: 'Claude Code', args: ['auth', 'login'], hosts: ['claude.ai', 'claude.com', 'anthropic.com'], code: null, hint: 'claude auth login' },
  codex: { label: 'Codex', args: ['login', '--device-auth'], hosts: ['openai.com', 'chatgpt.com'], code: DEVICE_CODE, hint: 'codex login', startProblem: 'Signing in with a code may be turned off in ChatGPT\'s security settings.' },
  grok: { label: 'Grok Build', args: ['login', '--device-auth'], hosts: ['x.ai'], code: DEVICE_CODE, hint: 'grok login' },
};

/** The accounts each CLI has on this computer, and signing in to them. OpenTig never reads or keeps their credentials. */
export class AiAccounts {
  private readonly signIns: CliSignIns;

  constructor(
    private readonly resolver: CliResolver,
    private readonly runner: CliProcessRunner,
    private readonly preferences: () => Pick<Preferences, 'aiAccountHomes'>,
    private readonly signedIn: () => void,
    private readonly home = os.homedir(),
  ) {
    this.signIns = new CliSignIns(runner, () => new AiOperationError({ code: 'AI_PROCESS_FAILED', operation: 'ai-sign-in', message: 'This sign-in is no longer in progress.' }));
  }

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
  async startSignIn(owner: string, harness: AiAccountHarnessId, home: string): Promise<CliSignIn> {
    if (!(await this.homes(harness)).includes(home)) throw failure(harness, 'This account is no longer on this computer. Check again.');
    const candidate = requireCandidate(await selectCli(this.resolver, this.runner, harness, { account: home }), harness);
    return this.signIns.start(owner, `${harness}\0${home}`, SIGN_IN[harness], candidate.executable, {
      cwd: this.home, env: candidate.env, removeEnv: candidate.unset ?? [], signedIn: this.signedIn,
    });
  }

  signIn(owner: string, id: string): CliSignIn { return this.signIns.status(owner, id); }
  submitCode(owner: string, id: string, code: string): CliSignIn { return this.signIns.submitCode(owner, id, code); }
  cancel(owner: string, id: string): void { this.signIns.cancel(owner, id); }
  close(): void { this.signIns.close(); }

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
}

const capitalized = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

function failure(harness: AiHarnessId, message: string): AiOperationError {
  return new AiOperationError({ code: 'AI_PROCESS_FAILED', operation: 'ai-sign-in', harness, message });
}
