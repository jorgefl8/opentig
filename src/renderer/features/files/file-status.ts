import type { ChangeKind, FileChange } from '../../../shared/git-types';

/** What a change means for a file in the tree, from the least to the most pressing. */
export type FileTone = 'new' | 'modified' | 'conflict';

const TONES = {
  added: 'new', copied: 'new', renamed: 'new', untracked: 'new',
  modified: 'modified', 'type-changed': 'modified', deleted: 'modified',
  conflicted: 'conflict',
} as const satisfies Record<ChangeKind, FileTone>;
const RANK = { new: 0, modified: 1, conflict: 2 } as const satisfies Record<FileTone, number>;

export const fileTone = (kind: ChangeKind): FileTone => TONES[kind];

export interface FileStatuses {
  files: ReadonlyMap<string, ChangeKind>;
  /** The most pressing change anywhere below each folder that has one. */
  folders: ReadonlyMap<string, FileTone>;
}

export function fileStatuses(changes: readonly FileChange[]): FileStatuses {
  const files = new Map<string, ChangeKind>();
  const folders = new Map<string, FileTone>();
  for (const change of changes) {
    // Git ends an untracked repository inside this one with a slash.
    const path = change.path.replace(/\/$/, '');
    // A deleted file has no row of its own. One created again in its place is a separate change, with its own status.
    if (change.kind !== 'deleted') files.set(path, change.kind);
    const tone = TONES[change.kind];
    for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
      const folder = path.slice(0, end);
      const known = folders.get(folder);
      // The folders above it already count something at least as pressing.
      if (known && RANK[known] >= RANK[tone]) break;
      folders.set(folder, tone);
    }
  }
  return { files, folders };
}
