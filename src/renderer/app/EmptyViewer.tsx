import { memo } from 'react';
import { useShortcuts } from './useShortcuts';
import type { SidebarView } from './navigation/location';
import { Button } from '@/components/ui/button';
import { Kbd, KbdGroup } from '@/components/ui/kbd';

interface EmptyViewerProps {
  view: SidebarView;
  /** Null while the repository's status is unknown. */
  changes: { count: number; conflicts: number; staged: number; notStaged: number; insertions: number; deletions: number } | null;
  /** The history has a commit to open. */
  hasCommits: boolean;
  onReviewChanges(): void;
  onOpenLatestCommit(): void;
  onFindFile(): void;
}

const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;

/** What to do next in the open section, while nothing is open beside it. */
export const EmptyViewer = memo(function EmptyViewer({ view, changes, hasCommits, onReviewChanges, onOpenLatestCommit, onFindFile }: EmptyViewerProps) {
  const shortcuts = useShortcuts();
  if (view === 'changes' && changes) {
    const { count, conflicts, staged, notStaged, insertions, deletions } = changes;
    if (conflicts > 0) return <Empty title={`${files(conflicts)} with conflicts`} action="Resolve conflicts" onAction={onReviewChanges}>Resolve and stage them to go on.</Empty>;
    if (count > 0) {
      const lines = insertions + deletions > 0;
      return (
        <Empty title={`${files(count)} changed`} action="Review changes" onAction={onReviewChanges}>
          {lines && <><span className="add">+{insertions}</span> <span className="del">−{deletions}</span></>}
          {lines && staged > 0 && ' · '}
          {staged > 0 && (notStaged > 0 ? `${staged} staged, ${notStaged} not staged` : 'All staged')}
        </Empty>
      );
    }
    return <Empty title="Nothing to review" action={hasCommits ? 'Open the latest commit' : undefined} onAction={onOpenLatestCommit}>Files you edit show up here to review and commit.</Empty>;
  }
  if (view === 'files') {
    return <Empty title="No file open" action="Find a file" keys={shortcuts.quickOpen} onAction={onFindFile}>Pick one in the list, or find it by name.</Empty>;
  }
  if (view === 'history') {
    return <Empty title="No commit open" action={hasCommits ? 'Open the latest commit' : undefined} onAction={onOpenLatestCommit}>Pick one to see what it changed.</Empty>;
  }
  if (view === 'prs') return <Empty title="Nothing open">Pick one in the list to see it here.</Empty>;
  if (view === 'search') return <Empty title="No result open">Search in the sidebar and pick a result.</Empty>;
  return null;
});

function Empty({ title, action, keys, onAction, children }: { title: string; action?: string | undefined; keys?: string; onAction?(): void; children?: React.ReactNode }) {
  return (
    <div className="viewer-empty">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action && <Button type="button" size="sm" onClick={onAction}>{action}</Button>}
      {keys && <KbdGroup aria-hidden="true">{keys.split('+').map((key) => <Kbd key={key}>{key}</Kbd>)}</KbdGroup>}
    </div>
  );
}
