import type { GitProcess } from '../git/GitProcess';

/**
 * The remote whose GitHub repository holds the pull requests: the one chosen
 * with `gh repo set-default` (saved by GitHub CLI as
 * `remote.<name>.gh-resolved = base`), otherwise `origin`. In a fork whose
 * `origin` is the fork, that lets PRs come from the upstream repository.
 */
export async function readGitHubRemote(git: Pick<GitProcess, 'run'>, cwd: string): Promise<{ name: string; url: string }> {
  const read = { operation: 'github-remote-url', readOnly: true, maxOutputBytes: 64 * 1024 };
  const url = async (name: string) => {
    try { return (await git.run(cwd, ['remote', 'get-url', '--', name], read)).stdout.toString('utf8').trim(); }
    catch { return ''; }
  };
  let resolved: string | undefined;
  try {
    const output = (await git.run(cwd, ['config', '--get-regexp', '^remote\\..+\\.gh-resolved$'], read)).stdout.toString('utf8');
    resolved = output.split(/\r?\n/).map(line => /^remote\.(.+)\.gh-resolved\s+base$/.exec(line.trim())?.[1]).find(Boolean);
  } catch { /* No default chosen with GitHub CLI. */ }
  const chosen = resolved ? await url(resolved) : '';
  return chosen ? { name: resolved!, url: chosen } : { name: 'origin', url: await url('origin') };
}
