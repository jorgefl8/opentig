import type { ChangeKind } from '@shared/git-types';
import { ChangeStatusBadge } from '@/features/changes/ChangeStatusBadge';
import type { FileTone } from './file-status';

const FOLDER_LABELS = { new: 'Contains new files', modified: 'Contains changes', conflict: 'Contains conflicts' } as const satisfies Record<FileTone, string>;

/** At the end of a row in Files: a changed file's letter, or a dot on a folder with changes inside. */
export function FileStatusMark({ kind, inside }: { kind: ChangeKind | undefined; inside: FileTone | undefined }) {
  if (kind) return <ChangeStatusBadge kind={kind} />;
  if (inside) return <span className="folder-status" role="img" aria-label={FOLDER_LABELS[inside]} />;
  return null;
}
