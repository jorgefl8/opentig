import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLongPress } from '@/lib/use-long-press';
import { useMobileLayout } from '@/lib/use-mobile-layout';
import { useVirtualizer } from '@tanstack/react-virtual';
import { IconAlertTriangle, IconChevronRight, IconFileArrowRight, IconGitCompare, IconMinus, IconPlus, IconRestore } from '@tabler/icons-react';
import type { ChangesLayoutPreference } from '../../../shared/contracts';
import type { FileChange } from '../../../shared/git-types';
import type { UpstreamNameMismatch } from '../../../shared/repository-access';
import { FolderIcon } from '@/components/FolderIcon';
import { MobileRowSheetButton } from '@/components/MobileChrome';
import { MobileSheet } from '@/components/MobileSheet';
import { Button } from '@/components/ui/button';
import { FILE_PATH_TOOLTIP_DELAY_MS, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { shouldOpenChangePreview } from './change-preview';
import { ChangeStatusBadge } from './ChangeStatusBadge';
import { buildChangeTree, collectChangePaths, flattenChangeTree, type ChangeTreeEntry, type ChangeVirtualRow } from './change-tree';
import { shouldActivateChangeRow } from './row-activation';
import { getVsCodeFileIconUrl } from '@/lib/vscode-icons';

// Keep in sync with the .change-row and .tree-folder heights in styles/index.css and styles/mobile.css.
const ROW_HEIGHT = 28;
const MOBILE_ROW_HEIGHT = 52;

/** What the viewer is showing. A diff names its side, so a file staged and also edited marks only that row. */
export interface ChangeSelection { path: string; kind: 'staged' | 'unstaged' | null }

interface ChangesViewProps {
  conflicts: FileChange[]; staged: FileChange[]; changed: FileChange[]; readOnly: boolean;
  /** Another repository operation is running, and discarding waits for it. */
  discardDisabled: boolean;
  displayMode: ChangesLayoutPreference;
  /** Files, not rows: a file both staged and edited sits in two groups and counts once. */
  changeCount: number; insertions: number; deletions: number;
  selection: ChangeSelection | null;
  unpublishedCommits: number; branchNeedsPublication: boolean; publishDisabled: boolean; onPublish(): void;
  /** The branch tracks a branch with another name, so its commits are published as a new branch instead of pushed. */
  upstreamMismatch?: UpstreamNameMismatch | null | undefined;
  onSelect(path: string, kind: 'staged' | 'unstaged'): void; onOpenFile(path: string): void; onDiscard(paths: string[]): void;
  onConflict(path: string): void;
  onStage(paths: string[]): void; onUnstage(paths: string[]): void; onStageAll(): void; onUnstageAll(): void;
}

/** A phone row's sheet: what it isn't worth risking a slip on sits behind a long press. */
interface ChangeRowMenu { change: FileChange; kind: 'conflict' | 'staged' | 'unstaged' }

export const ChangesView = memo(function ChangesView(props: ChangesViewProps) {
  const mobile = useMobileLayout();
  // A phone has no room for a tree; the saved choice stays for the desktop layout.
  const displayMode = mobile ? 'list' : props.displayMode;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<ChangeRowMenu | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { if (!mobile) setMenuOpen(false); }, [mobile]);
  const showMenu = useCallback((next: ChangeRowMenu) => { setMenu(next); setMenuOpen(true); }, []);
  const openMenu = mobile ? showMenu : undefined;
  const bothGroups = props.staged.length > 0 && props.changed.length > 0;
  // With no other group above it the list needs no label. Conflicts count as a
  // group here too, or these files would read as more conflicts.
  const notStagedLabel = props.staged.length > 0 || props.conflicts.length > 0 ? 'Not staged' : null;
  return (
    <div className="changes-view">
      {props.changeCount === 0
        ? <NoChanges unpublishedCommits={props.unpublishedCommits} branchNeedsPublication={props.branchNeedsPublication} upstreamMismatch={props.upstreamMismatch ?? null} publishDisabled={props.publishDisabled} onPublish={props.onPublish} />
        : <ChangesStrip count={props.changeCount} insertions={props.insertions} deletions={props.deletions} staged={props.staged.length} changed={props.changed.length} disabled={props.readOnly} onStageAll={props.onStageAll} onUnstageAll={props.onUnstageAll} />}
      <div ref={scrollRef} className="changes-scroll" data-list-root="">
        <ConflictSection scrollRef={scrollRef} changes={props.conflicts} selection={props.selection} onSelect={props.onConflict} onOpenFile={props.onOpenFile} onMenu={openMenu} />
        <ChangeSection scrollRef={scrollRef} displayMode={displayMode} label="Staged" showCount changes={props.staged} selection={props.selection} onSelect={props.onSelect} onOpenFile={props.onOpenFile} action="unstage" disabled={props.readOnly} onAction={props.onUnstage} onDiscard={props.onDiscard} discardDisabled={props.discardDisabled} onUnstageGroup={bothGroups ? props.onUnstageAll : undefined} onMenu={openMenu} />
        <ChangeSection scrollRef={scrollRef} displayMode={displayMode} label={notStagedLabel} changes={props.changed} selection={props.selection} onSelect={props.onSelect} onOpenFile={props.onOpenFile} action="stage" disabled={props.readOnly} onAction={props.onStage} onDiscard={props.onDiscard} discardDisabled={props.discardDisabled} onMenu={openMenu} />
      </div>
      {mobile && <ChangeRowSheet menu={menu} open={menuOpen} readOnly={props.readOnly} discardDisabled={props.discardDisabled} onOpenChange={setMenuOpen} onSelect={props.onSelect} onOpenFile={props.onOpenFile} onDiscard={props.onDiscard} />}
    </div>
  );
});

function ChangesStrip({ count, insertions, deletions, staged, changed, disabled, onStageAll, onUnstageAll }: {
  count: number; insertions: number; deletions: number; staged: number; changed: number; disabled: boolean;
  onStageAll(): void; onUnstageAll(): void;
}) {
  return (
    <div className="changes-strip">
      <span>{count} {count === 1 ? 'change' : 'changes'}</span>
      {(insertions > 0 || deletions > 0) && (
        <Tooltip>
          <TooltipTrigger render={<span className="changes-line-stats" />}>
            <span className="add">+{insertions}</span><span className="del">−{deletions}</span>
          </TooltipTrigger>
          <TooltipContent>Lines added and removed in the worktree</TooltipContent>
        </Tooltip>
      )}
      {changed > 0
        ? <button type="button" className="quiet-action" disabled={disabled} onClick={onStageAll}>Stage all</button>
        : staged > 0 && <button type="button" className="quiet-action" disabled={disabled} onClick={onUnstageAll}>Unstage all</button>}
    </div>
  );
}

function NoChanges({ unpublishedCommits, branchNeedsPublication, upstreamMismatch, publishDisabled, onPublish }: {
  unpublishedCommits: number; branchNeedsPublication: boolean; upstreamMismatch: UpstreamNameMismatch | null; publishDisabled: boolean; onPublish(): void;
}) {
  const publish = (label: string) => <button type="button" className="inline-action" disabled={publishDisabled} onClick={onPublish}>{label}</button>;
  const waiting = unpublishedCommits === 1 ? '1 commit isn\'t' : `${unpublishedCommits} commits aren't`;
  if (upstreamMismatch && unpublishedCommits > 0 && !branchNeedsPublication) {
    const upstream = `${upstreamMismatch.remote}/${upstreamMismatch.branch}`;
    return (
      <div className="changes-empty">
        <div className="changes-strip">No changes</div>
        <p>{waiting} published yet.</p>
        <div className="upstream-mismatch-notice" role="note">
          <IconAlertTriangle aria-hidden="true" />
          <div>
            <strong>This branch tracks <code>{upstream}</code></strong>
            <p>Pushing would send {unpublishedCommits === 1 ? 'your commit' : 'your commits'} straight to <code>{upstreamMismatch.branch}</code>. Publish {unpublishedCommits === 1 ? 'it' : 'the branch'} under its own name to open a pull request later.</p>
            <button type="button" className="upstream-mismatch-action" disabled={publishDisabled} onClick={onPublish}>Publish as new branch</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="changes-empty">
      <div className="changes-strip">No changes</div>
      <p>
        {branchNeedsPublication
          ? <>This branch isn&apos;t published yet. {publish('Publish it')} when you&apos;re ready.</>
          : unpublishedCommits > 0
            ? <>{waiting} pushed yet. {publish(unpublishedCommits === 1 ? 'Push it' : 'Push them')} when you&apos;re ready.</>
            : 'Nothing to review or commit.'}
      </p>
    </div>
  );
}

/** The sheet a long press on a phone row opens. Discarding is here, away from the row's stage button. */
function ChangeRowSheet({ menu, open, readOnly, discardDisabled, onOpenChange, onSelect, onOpenFile, onDiscard }: {
  menu: ChangeRowMenu | null; open: boolean; readOnly: boolean; discardDisabled: boolean; onOpenChange(open: boolean): void;
  onSelect(path: string, kind: 'staged' | 'unstaged'): void; onOpenFile(path: string): void; onDiscard(paths: string[]): void;
}) {
  const { change, kind } = menu ?? { change: null, kind: null };
  const path = change?.path ?? '';
  const { name, directory, directorySummary } = changePathParts(path);
  const run = (action: () => void) => { onOpenChange(false); action(); };
  return (
    <MobileSheet open={open} onOpenChange={onOpenChange} title={name} description={directory || undefined}>
      {change && kind !== 'conflict' && shouldOpenChangePreview(path, change.kind) && <button type="button" className="mobile-sheet-action" onClick={() => run(() => onSelect(path, kind!))}><IconGitCompare /><span>View changes</span></button>}
      {change && !directorySummary && <button type="button" className="mobile-sheet-action" onClick={() => run(() => onOpenFile(path))}><IconFileArrowRight /><span>Open file</span></button>}
      {kind === 'unstaged' && <button type="button" className="mobile-sheet-action destructive" disabled={readOnly || discardDisabled} onClick={() => run(() => onDiscard([path]))}><IconRestore /><span>Discard changes</span></button>}
    </MobileSheet>
  );
}

function changePathParts(path: string) {
  const normalized = path.replace(/[\\/]+$/, '');
  const slash = normalized.lastIndexOf('/');
  return {
    normalized,
    name: slash < 0 ? normalized : normalized.slice(slash + 1),
    directory: slash < 0 ? '' : normalized.slice(0, slash),
    directorySummary: path.endsWith('/') || path.endsWith('\\'),
  };
}

function ConflictSection({ scrollRef, changes, selection, onSelect, onOpenFile, onMenu }: { scrollRef: React.RefObject<HTMLDivElement | null>; changes: FileChange[]; selection: ChangeSelection | null; onSelect(path: string): void; onOpenFile(path: string): void; onMenu?: ((menu: ChangeRowMenu) => void) | undefined }) {
  const mobile = useMobileLayout();
  const sortedChanges = useMemo(() => [...changes].sort((a, b) => a.path.localeCompare(b.path)), [changes]);
  const { listRef, scrollMargin } = useVirtualScrollMargin(scrollRef);
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual is intentionally imperative.
  const virtualizer = useVirtualizer({
    count: sortedChanges.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => mobile ? MOBILE_ROW_HEIGHT : ROW_HEIGHT,
    getItemKey: (index) => sortedChanges[index]?.path ?? index,
    scrollMargin,
    overscan: 8,
  });
  useEffect(() => { virtualizer.measure(); }, [virtualizer, mobile]);
  if (changes.length === 0) return null;
  return (
    <section className="change-section conflict-section">
      <div className="change-group-label"><span>Conflicts</span><span className="plain-count">{changes.length}</span></div>
      <div ref={listRef} role="list" aria-label="Conflicts" className="virtual-list" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const change = sortedChanges[virtualRow.index]!;
          return (
            <div key={virtualRow.key} className="virtual-row" style={{ height: virtualRow.size, transform: `translateY(${virtualRow.start - scrollMargin}px)` }}>
              <ConflictRow change={change} current={selection?.path === change.path} onSelect={onSelect} onOpenFile={onOpenFile} onMenu={onMenu} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

const ConflictRow = memo(function ConflictRow({ change, current, onSelect, onOpenFile, onMenu }: { change: FileChange; current: boolean; onSelect(path: string): void; onOpenFile(path: string): void; onMenu?: ((menu: ChangeRowMenu) => void) | undefined }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const { normalized, name, directory } = changePathParts(change.path);
  const longPress = useLongPress(() => onMenu?.({ change, kind: 'conflict' }), { disabled: !onMenu });
  return (
    <div ref={rowRef} role="listitem" className="change-row" aria-current={current ? 'true' : undefined} data-list-item="" data-list-current={current ? '' : undefined} {...longPress} onClick={(event) => {
      if (shouldActivateChangeRow(event.target)) onSelect(change.path);
    }}>
      <Tooltip whenCutOff={textRef}>
        <TooltipTrigger delay={FILE_PATH_TOOLTIP_DELAY_MS} render={<button className="file-label" data-list-primary="" data-long-press-target="" onClick={() => onSelect(change.path)} aria-label={`Resolve conflict in ${change.path}`} />}>
          <img className="vscode-tree-icon" src={getVsCodeFileIconUrl(normalized)} alt="" aria-hidden="true" draggable={false} />
          <span ref={textRef} className="change-file-text"><span>{name}</span>{directory && <small>{directory}</small>}</span>
        </TooltipTrigger>
        <TooltipContent anchor={rowRef} side="right" sideOffset={10}>{change.path}</TooltipContent>
      </Tooltip>
      <ChangeStatusBadge kind="conflicted" />
      {onMenu
        ? <MobileRowSheetButton name={name} onPress={() => onMenu({ change, kind: 'conflict' })} />
        : <span className="change-row-actions">
            <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="change-action-button" onClick={() => onOpenFile(change.path)} aria-label="Open file" />}><IconFileArrowRight /></TooltipTrigger><TooltipContent>Open file</TooltipContent></Tooltip>
          </span>}
    </div>
  );
});

interface ChangeSectionProps {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  displayMode: 'list' | 'tree'; label: string | null; showCount?: boolean | undefined; changes: FileChange[]; selection: ChangeSelection | null; disabled: boolean; discardDisabled: boolean; action: 'stage' | 'unstage';
  onSelect(path: string, kind: 'staged' | 'unstaged'): void; onOpenFile(path: string): void; onAction(paths: string[]): void; onDiscard(paths: string[]): void; onUnstageGroup?: (() => void) | undefined;
  /** Set on a phone: the row shows one action and a long press offers the rest. */
  onMenu?: ((menu: ChangeRowMenu) => void) | undefined;
}

function ChangeSection({ scrollRef, displayMode, label, showCount = false, changes, selection, disabled, discardDisabled, action, onSelect, onOpenFile, onAction, onDiscard, onUnstageGroup, onMenu }: ChangeSectionProps) {
  const tree = useMemo(() => buildChangeTree(changes), [changes]);
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(new Set());
  const sortedChanges = useMemo(() => [...changes].sort((a, b) => a.path.localeCompare(b.path)), [changes]);
  const treeRows = useMemo(() => flattenChangeTree(tree, collapsedPaths), [collapsedPaths, tree]);
  const rows: ChangeVirtualRow[] = displayMode === 'list'
    ? sortedChanges.map((change) => ({ kind: 'file', change, depth: 0 }))
    : treeRows;
  const toggleFolder = useCallback((path: string) => setCollapsedPaths((current) => {
    const next = new Set(current);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return next;
  }), []);
  const mobile = useMobileLayout();
  const { listRef, scrollMargin } = useVirtualScrollMargin(scrollRef);
  const rowHeight = mobile ? MOBILE_ROW_HEIGHT : ROW_HEIGHT;
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual is intentionally imperative.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    getItemKey: (index) => {
      const row = rows[index];
      return row?.kind === 'directory' ? `directory:${row.node.path}` : `${action}:${row?.change.path ?? index}`;
    },
    scrollMargin,
    overscan: 10,
  });
  useEffect(() => { virtualizer.measure(); }, [virtualizer, rowHeight]);
  if (changes.length === 0) return null;
  const sectionKind = action === 'stage' ? 'unstaged' : 'staged';
  return (
    <section className="change-section">
      {label && (
        <div className="change-group-label">
          <span>{label}</span>{showCount && <span className="plain-count">{changes.length}</span>}
          {onUnstageGroup && <button type="button" className="quiet-action" disabled={disabled} onClick={onUnstageGroup}>Unstage all</button>}
        </div>
      )}
      <div
        ref={listRef}
        role={displayMode === 'list' ? 'list' : 'tree'}
        aria-label={label ?? 'Changes'}
        className="virtual-list"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const row = rows[virtualRow.index]!;
          return (
            <div key={virtualRow.key} className="virtual-row" style={{ height: virtualRow.size, transform: `translateY(${virtualRow.start - scrollMargin}px)` }}>
              {row.kind === 'directory' ? (
                <ChangeTreeFolderRow
                  node={row.node}
                  depth={row.depth}
                  expanded={!collapsedPaths.has(row.node.path)}
                  disabled={disabled}
                  discardDisabled={discardDisabled}
                  action={action}
                  onToggle={toggleFolder}
                  onDiscard={onDiscard}
                  onAction={onAction}
                />
              ) : (
                <ChangeFileRow change={row.change} current={selection?.path === row.change.path && (selection.kind ?? sectionKind) === sectionKind} disabled={disabled} discardDisabled={discardDisabled} action={action} depth={row.depth} showDirectory={displayMode === 'list'} onSelect={onSelect} onOpenFile={onOpenFile} onDiscard={onDiscard} onAction={onAction} onMenu={onMenu} />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function useVirtualScrollMargin(scrollRef: React.RefObject<HTMLDivElement | null>) {
  // A callback ref restarts measurement when an initially empty section gains
  // its list, or when that list is removed and replaced after a refresh.
  const [list, listRef] = useState<HTMLDivElement | null>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!list || !scroll) return;
    const measure = () => {
      const next = list.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
      setMargin((current) => current === next ? current : next);
    };
    const observer = new ResizeObserver(measure);
    const observeSections = () => {
      observer.disconnect();
      observer.observe(scroll);
      observer.observe(list);
      for (const section of scroll.children) observer.observe(section);
      measure();
    };
    // Inserting/removing a conflict section moves the lists without resizing
    // them. Observe the new section too, so subsequent conflict changes count.
    const sectionsObserver = new MutationObserver(observeSections);
    sectionsObserver.observe(scroll, { childList: true });
    observeSections();
    return () => {
      observer.disconnect();
      sectionsObserver.disconnect();
    };
  }, [list, scrollRef]);
  return { listRef, scrollMargin: margin };
}

const ChangeTreeFolderRow = memo(function ChangeTreeFolderRow({ node, depth, expanded, disabled, discardDisabled, action, onToggle, onDiscard, onAction }: {
  node: ChangeTreeEntry; depth: number; expanded: boolean; disabled: boolean; discardDisabled: boolean; action: 'stage' | 'unstage';
  onToggle(path: string): void; onDiscard(paths: string[]): void; onAction(paths: string[]): void;
}) {
  const paths = collectChangePaths(node);
  const toggle = () => onToggle(node.path);
  const rowRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLButtonElement>(null);
  return (
    <div ref={rowRef} role="treeitem" aria-expanded={expanded} className="tree-folder" data-list-item="" data-list-folder="" data-list-depth={depth} style={{ paddingLeft: 12 + depth * 14 }} onClick={(event) => {
      if (shouldActivateChangeRow(event.target)) toggle();
    }}>
      <button className="folder-toggle" onClick={toggle} aria-label={expanded ? 'Collapse folder' : 'Expand folder'}><IconChevronRight className={`folder-chevron ${expanded ? 'open' : ''}`} /></button>
      <FolderIcon path={node.path} expanded={expanded} />
      <Tooltip whenCutOff={nameRef}>
        <TooltipTrigger delay={FILE_PATH_TOOLTIP_DELAY_MS} render={<button ref={nameRef} className="folder-name" data-list-primary="" onClick={toggle} />}><span>{node.name}</span></TooltipTrigger>
        <TooltipContent anchor={rowRef} side="right" sideOffset={10}>{node.path}</TooltipContent>
      </Tooltip>
      <span className="change-row-actions">
        <ChangeActions paths={paths} action={action} disabled={disabled} discardDisabled={discardDisabled} onDiscard={onDiscard} onAction={onAction} />
      </span>
    </div>
  );
});

const ChangeFileRow = memo(function ChangeFileRow({ change, current, disabled, discardDisabled, action, depth = 0, showDirectory = false, onSelect, onOpenFile, onDiscard, onAction, onMenu }: {
  change: FileChange; current: boolean; disabled: boolean; discardDisabled: boolean; action: 'stage' | 'unstage'; depth?: number; showDirectory?: boolean;
  onSelect(path: string, kind: 'staged' | 'unstaged'): void; onOpenFile(path: string): void; onDiscard(paths: string[]): void; onAction(paths: string[]): void; onMenu?: ((menu: ChangeRowMenu) => void) | undefined;
}) {
  const kind = action === 'stage' ? 'unstaged' : 'staged';
  const rowRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const { normalized: normalizedPath, name, directory, directorySummary } = changePathParts(change.path);
  const previewable = shouldOpenChangePreview(change.path, change.kind);
  const longPress = useLongPress(() => onMenu?.({ change, kind }), { disabled: !onMenu });
  return (
    <div ref={rowRef} role={showDirectory ? 'listitem' : 'treeitem'} className="change-row" aria-current={current ? 'true' : undefined} data-list-item="" data-list-current={current ? '' : undefined} data-list-depth={depth} style={onMenu ? undefined : { paddingLeft: 12 + depth * 14 }} {...longPress} onClick={(event) => {
      if (!shouldActivateChangeRow(event.target)) return;
      if (previewable) onOpenFile(change.path);
      else onSelect(change.path, kind);
    }}>
      {!showDirectory && <span className="tree-spacer" />}
      <Tooltip whenCutOff={textRef}>
        <TooltipTrigger delay={FILE_PATH_TOOLTIP_DELAY_MS} render={<button className="file-label" data-list-primary="" data-long-press-target="" onClick={() => previewable ? onOpenFile(change.path) : onSelect(change.path, kind)} aria-label={`${previewable ? 'Preview' : 'View changes for'} ${change.path}`} />}>
          {directorySummary ? <FolderIcon path={normalizedPath} /> : <img className="vscode-tree-icon" src={getVsCodeFileIconUrl(normalizedPath)} alt="" aria-hidden="true" draggable={false} />}
          <span ref={textRef} className="change-file-text"><span>{name}</span>{showDirectory && directory && <small>{directory}</small>}</span>
        </TooltipTrigger>
        <TooltipContent anchor={rowRef} side="right" sideOffset={10}>{change.path}</TooltipContent>
      </Tooltip>
      <ChangeStatusBadge kind={change.kind} />
      {onMenu && <MobileRowSheetButton name={name} onPress={() => onMenu({ change, kind })} />}
      <span className="change-row-actions">
        {!onMenu && !directorySummary && previewable && <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="change-action-button" onClick={() => onSelect(change.path, kind)} aria-label="View changes" />}><IconGitCompare /></TooltipTrigger><TooltipContent>View changes</TooltipContent></Tooltip>}
        {!onMenu && !directorySummary && !previewable && <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="change-action-button" disabled={disabled} onClick={() => onOpenFile(change.path)} aria-label="Open file" />}><IconFileArrowRight /></TooltipTrigger><TooltipContent>Open file</TooltipContent></Tooltip>}
        <ChangeActions paths={[change.path]} action={action} disabled={disabled} discardDisabled={discardDisabled} onDiscard={onMenu ? undefined : onDiscard} onAction={onAction} />
      </span>
    </div>
  );
});

function ChangeActions({ paths, action, disabled, discardDisabled, onDiscard, onAction }: {
  paths: string[]; action: 'stage' | 'unstage'; disabled: boolean; discardDisabled: boolean;
  /** Left out on a phone, where discarding isn't beside staging. */
  onDiscard?: ((paths: string[]) => void) | undefined; onAction(paths: string[]): void;
}) {
  return (
    <>
      {action === 'stage' && onDiscard && <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="change-action-button change-action-discard" disabled={disabled || discardDisabled} onClick={() => onDiscard(paths)} aria-label="Discard changes" />}><IconRestore /></TooltipTrigger><TooltipContent>Discard changes</TooltipContent></Tooltip>}
      <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="change-action-button" disabled={disabled} onClick={() => onAction(paths)} aria-label={action === 'stage' ? 'Stage changes' : 'Unstage changes'} />}>{action === 'stage' ? <IconPlus /> : <IconMinus />}</TooltipTrigger><TooltipContent>{action === 'stage' ? 'Stage changes' : 'Unstage changes'}</TooltipContent></Tooltip>
    </>
  );
}
