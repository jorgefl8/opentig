import { Spinner } from '@/components/ui/spinner';
import type { BackgroundSyncProgress } from './background-sync-pool';

/** Beside the list's search while its repositories are fetched: which one it is on, of how many. */
export function RepositoryCheckProgress({ progress, compact }: {
  progress: BackgroundSyncProgress;
  /** Pull all is beside it, so only the numbers fit. */
  compact: boolean;
}) {
  return (
    <span className="pull-all-progress repository-check" role="status">
      <Spinner />
      {/* Read aloud once, not again for each repository that ends. */}
      <span className="sr-only">Checking repositories for changes</span>
      <span aria-hidden="true">{compact ? '' : 'Checking '}{Math.min(progress.done + 1, progress.total)} of {progress.total}</span>
    </span>
  );
}
