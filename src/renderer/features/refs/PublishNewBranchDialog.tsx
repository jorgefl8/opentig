import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { NewBranchChoice } from './useBranchPush';

/**
 * Confirms publishing a branch under its own name when it tracks a branch with
 * another name, such as one created from `origin/dev`. There is deliberately no
 * way to push to that upstream from here.
 */
export function PublishNewBranchDialog({ choice, onConfirm }: { choice: NewBranchChoice; onConfirm(confirmed: boolean): void }) {
  const upstream = `${choice.upstream.remote}/${choice.upstream.branch}`;
  const destination = `${choice.remote}/${choice.branch}`;
  const { ahead } = choice.upstream;
  const commits = ahead === null ? null : `${ahead} ${ahead === 1 ? 'commit' : 'commits'}`;
  return <ConfirmDialog
    title="Publish as a new branch?"
    description={<>
      This branch tracks <code>{upstream}</code>. Pushing there would add {ahead === 1 || ahead === null ? 'your commit' : 'your commits'} directly
      to <code>{choice.upstream.branch}</code>, so OpenTig publishes it under its own name instead.
    </>}
    confirmLabel="Publish branch"
    busy={choice.publishing === true}
    busyLabel="Publishing…"
    onConfirm={() => onConfirm(true)}
    onCancel={() => onConfirm(false)}
  >
    <dl className="publish-new-branch-summary">
      <dt>Commit</dt><dd>{commits && <>{commits} · </>}<code>{choice.oid.slice(0, 7)}</code></dd>
      <dt>Destination</dt><dd><code>{destination}</code></dd>
      <dt>Upstream</dt><dd><code><s>{upstream}</s></code> → <code>{destination}</code></dd>
    </dl>
    <details className="settings-disclosure publish-new-branch-command">
      <summary>Equivalent Git command</summary>
      <code>git push -u {choice.remote} HEAD:refs/heads/{choice.branch}</code>
    </details>
  </ConfirmDialog>;
}
