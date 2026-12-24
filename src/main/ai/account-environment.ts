import os from 'node:os';
import path from 'node:path';
import type { AiAccountHarnessId } from '../../shared/contracts';
import type { CliCandidate } from './CliResolver';

/**
 * Codex, Claude Code and Grok Build keep one account per data folder, and a variable names the
 * folder to use. People with several accounts keep one folder for each, such as `~/.claude-work`.
 */
export const ACCOUNT_FOLDERS: Record<AiAccountHarnessId, { folder: string; variable: string; marks: readonly string[] }> = {
  codex: { folder: '.codex', variable: 'CODEX_HOME', marks: ['auth.json', 'config.toml'] },
  claude: { folder: '.claude', variable: 'CLAUDE_CONFIG_DIR', marks: ['.credentials.json', '.claude.json', 'projects'] },
  grok: { folder: '.grok', variable: 'GROK_HOME', marks: ['auth.json', 'config.toml'] },
};

/** The folder the CLI uses by itself: the one its variable names, or its own in the user's home. */
export function defaultAccountHome(harness: AiAccountHarnessId, env: NodeJS.ProcessEnv, home = os.homedir()): string {
  const { folder, variable } = ACCOUNT_FOLDERS[harness];
  const configured = env[variable];
  return configured && path.isAbsolute(configured) ? path.resolve(configured) : path.join(home, folder);
}

/** The candidate, run with that account. The CLI's own default needs nothing. */
export function withAccount(candidate: CliCandidate, harness: AiAccountHarnessId, accountHome: string | undefined, home = os.homedir()): CliCandidate {
  if (!accountHome || accountHome === defaultAccountHome(harness, { ...process.env, ...candidate.env }, home)) return candidate;
  const { folder, variable } = ACCOUNT_FOLDERS[harness];
  // Claude Code reads its own folder differently when the variable names it, so there the variable has to go.
  const own = harness === 'claude' && accountHome === path.join(home, folder);
  // A token in the environment would win over the account that was chosen.
  const tokens = harness === 'claude' ? ['CLAUDE_CODE_OAUTH_TOKEN'] : [];
  return {
    ...candidate,
    env: { ...candidate.env, [variable]: own ? '' : accountHome, ...Object.fromEntries(tokens.map((key) => [key, ''])) },
    unset: [...(own ? [variable] : []), ...tokens],
  };
}
