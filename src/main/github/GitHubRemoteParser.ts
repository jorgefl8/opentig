import { GITHUB_LOGIN_PATTERN } from '../../shared/github-accounts';

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Extracts `owner/repo` from a Git remote URL when it points at github.com.
 * Detection is purely local: no network and no gh invocation are involved.
 */
export function parseGitHubRemote(url: string): { nameWithOwner: string } | null {
  const trimmed = url.trim();
  if (!trimmed) return null;

  let rest: string | null = null;
  const https = /^https?:\/\/(?:[^@/\s]+@)?github\.com\/(.+)$/i.exec(trimmed);
  const ssh = /^ssh:\/\/(?:[^@/\s]+@)?github\.com(?::\d+)?\/(.+)$/i.exec(trimmed);
  const scp = /^(?:[^@\s]+)@github\.com:(.+)$/i.exec(trimmed);
  const git = /^git:\/\/github\.com\/(.+)$/i.exec(trimmed);
  if (https) rest = https[1] ?? null;
  else if (ssh) rest = ssh[1] ?? null;
  else if (scp) rest = scp[1] ?? null;
  else if (git) rest = git[1] ?? null;
  if (!rest) return null;

  const segments = rest.replace(/\/+$/, '').split('/');
  if (segments.length !== 2) return null;
  const owner = segments[0] ?? '';
  const repo = (segments[1] ?? '').replace(/\.git$/i, '');
  if (!OWNER_PATTERN.test(owner) || !repo || repo === '.' || repo === '..' || !REPO_PATTERN.test(repo)) return null;
  return { nameWithOwner: `${owner}/${repo}` };
}

/** Parses SSH destinations for a local `ssh -G` lookup, without trusting the alias as a GitHub host. */
export function parseSshRemote(url: string): { destination: string; port: string | null; nameWithOwner: string } | null {
  const trimmed = url.trim();
  const ssh = /^ssh:\/\/(?:(\w[\w.-]*)@)?([A-Za-z0-9][A-Za-z0-9._-]*)(?::(\d+))?\/(.+)$/i.exec(trimmed);
  const scp = /^(?:(\w[\w.-]*)@)?([A-Za-z0-9][A-Za-z0-9._-]*):(.+)$/.exec(trimmed);
  const match = ssh ?? scp;
  if (!match) return null;
  const parsed = parseGitHubRemote(`https://github.com/${ssh ? match[4] : match[3]}`);
  if (!parsed) return null;
  return { destination: `${match[1] ? `${match[1]}@` : ''}${match[2]}`, port: ssh ? match[3] ?? null : null, ...parsed };
}

/**
 * The user a github.com HTTPS address names, as in `https://alice@github.com/…`.
 * A password, or a token in the user's place, is a credential and names nobody.
 */
export function addressUser(value: string): string | null {
  const url = gitHubHttpsUrl(value);
  return url && !url.password && GITHUB_LOGIN_PATTERN.test(url.username) ? url.username : null;
}

/** Whether a github.com HTTPS address carries a password or a token. */
export function hasEmbeddedCredentials(value: string): boolean {
  const url = gitHubHttpsUrl(value);
  return url !== null && Boolean(url.username || url.password) && addressUser(value) === null;
}

/** The address without the user it names, which is how accounts and people compare destinations. */
export function withoutAddressUser(value: string): string {
  return addressUser(value) ? value.replace(/^(https:\/\/)[^@/]+@/i, '$1') : value;
}

function gitHubHttpsUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'github.com' ? url : null;
  } catch { return null; }
}
