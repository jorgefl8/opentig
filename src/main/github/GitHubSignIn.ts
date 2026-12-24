import os from 'node:os';
import type { CliSignIn } from '../../shared/contracts';
import { GhOperationError } from '../../shared/errors';
import type { CliProcessRunner } from '../ai/CliProcessRunner';
import { CliSignIns, type SignInCommand } from '../ai/CliSignIns';
import { GH_ENV, GH_PRIVATE_ENV } from './GitHubAccountAuth';
import type { GitHubAccountsService } from './GitHubAccountsService';

// Without a terminal it asks nothing else: Git's credentials and protocol stay as they are.
const COMMAND: SignInCommand = {
  label: 'GitHub CLI', args: ['auth', 'login', '--hostname', 'github.com', '--web', '--skip-ssh-key'],
  hosts: ['github.com'], code: /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})\b/i, hint: 'gh auth login',
};

/** Connects a first GitHub account with GitHub CLI's own sign-in, which keeps the session. */
export class GitHubSignIn {
  private readonly signIns: CliSignIns;

  constructor(private readonly accounts: Pick<GitHubAccountsService, 'detect' | 'status'>, runner: CliProcessRunner) {
    this.signIns = new CliSignIns(runner, () => new GhOperationError({ code: 'GH_PROCESS_FAILED', operation: 'gh-sign-in', message: 'This sign-in is no longer in progress.' }));
  }

  async start(owner: string): Promise<CliSignIn> {
    const { state, candidate } = await this.accounts.detect(true);
    if (state !== 'available' || !candidate) throw new GhOperationError({ code: 'GH_CLI_NOT_FOUND', operation: 'gh-sign-in', message: 'GitHub CLI is not installed, or can\'t run, on the computer where OpenTig runs.' });
    return this.signIns.start(owner, 'github.com', COMMAND, candidate.executable, {
      cwd: os.homedir(), env: { ...candidate.env, ...GH_ENV }, removeEnv: ['GH_TOKEN', ...GH_PRIVATE_ENV],
      // Finds the new account, which becomes the default when there was none, and tells every client.
      signedIn: async () => { await this.accounts.status(true); },
    });
  }

  status(owner: string, id: string): CliSignIn { return this.signIns.status(owner, id); }
  cancel(owner: string, id: string): void { this.signIns.cancel(owner, id); }
  close(): void { this.signIns.close(); }
}
