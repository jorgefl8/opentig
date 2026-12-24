import { memo, useContext, useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type Ref } from 'react';
import { useIntentPrefetch } from '@/lib/use-intent-prefetch';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, pointerWithin,
  useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from '@dnd-kit/core';
import {
  IconDots, IconArrowBackUp, IconArrowForwardUp, IconChevronRight, IconClipboard, IconColumns2, IconCopy, IconCut, IconEdit,
  IconExternalLink, IconFileArrowRight, IconFilePlus, IconFiles, IconFileText, IconFolderPlus, IconHistory, IconTrash,
} from '@tabler/icons-react';
import { FileHistoryContext } from '@/features/history/file-history-context';
import type { FileHistoryState } from '@shared/contracts';
import type { ChangeKind, FileChange, FileTreeEntry } from '@shared/git-types';
import { FolderIcon } from '@/components/FolderIcon';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getVsCodeFileIconUrl } from '@/lib/vscode-icons';
import { bringsFiles, droppedItems, type DroppedItem } from './dropped-files';
import { useMobileLayout } from '@/lib/use-mobile-layout';
import { MouseDragSensor } from '@/lib/mouse-drag-sensor';
import { useShortcuts } from '@/app/useShortcuts';
import {
  canMovePathsToDirectory, canOpenPinnedDrop, fileHistoryShortcut, filterIgnoredEntries, findEntry, isEditableTarget, mergeLoadedDirectories,
  OPEN_FILES_DROP_HOST_ID, parentDirectory, pathContains, persistableExpandedPaths, reconcileExpandedPaths, replaceLoadedDirectoryLevels,
} from './file-tree';

import { fileStatuses, fileTone, type FileTone } from './file-status';
import { FileStatusMark } from './FileStatusMark';
import { NameDialog, type NameDialogState } from './NameDialog';
import { MobileFilesView } from './MobileFilesView';
import type { FileSession } from './open-files-model';
import { Spinner } from '@/components/ui/spinner';

export const FilesView = memo(function FilesView(props: FilesViewProps) {
  const mobile = useMobileLayout();
  return mobile ? <MobileFilesView {...props} /> : <DesktopFilesView {...props} />;
});

// Match this height to .file-tree-row in index.css.
const FILE_ROW_HEIGHT = 28;
const TREE_PADDING_START = 6;
const ROOT_DROP_ID = 'files-tree-root-drop';
const HOVER_EXPAND_DELAY_MS = 550;
const FILE_DROP_MOTION = { duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)' } as const;
// How many ancestor folders may stack at the top before the shallowest drop off.
const STICKY_MAX_DEPTH = 6;

type EntryKind = 'file' | 'directory';

export interface FilesViewProps {
  active: boolean;
  initialExpandedPaths: readonly string[];
  files: FileTreeEntry[] | null;
  /** What Git reports as changed, which the rows show. */
  changes: readonly FileChange[];
  /** Changes for every fresh root snapshot, including identical compact roots. */
  filesSnapshotRevision: number;
  showDotEnvFiles: boolean;
  activePath: string | null;
  readOnly: boolean;
  fileClipboardAvailable: boolean;
  revealAvailable: boolean;
  historyState: FileHistoryState;
  /** A phone reaches the open files from the list too, as there are no tabs to tap. */
  openFiles: FileSession;
  onActivateFile(path: string): void;
  onCloseFile(path: string): void;
  onQuickOpen(): void;
  onUndo(): Promise<void>;
  onRedo(): Promise<void>;
  /** A single click previews a file; a double click or Ctrl+click pins its tab. */
  onOpenFile(path: string, mode?: 'preview' | 'pinned'): void;
  /** The pointer has rested on a file, which a click would open. */
  onFileIntent?: ((path: string) => void) | undefined;
  onLoadDirectory(path: string): Promise<FileTreeEntry[]>;
  onPersistExpandedPaths(paths: string[]): void;
  onCopyPath(entries: FileTreeEntry[]): Promise<void>;
  onCopyEntries(entries: FileTreeEntry[]): Promise<void>;
  onCutEntries(entries: FileTreeEntry[]): Promise<void>;
  onCopyContents(entry: FileTreeEntry): Promise<void>;
  onPaste(targetDirectory: string): Promise<void>;
  onMoveEntries(entries: FileTreeEntry[], targetDirectory: string): Promise<void>;
  /** Files dropped from outside the app. Missing where the server can't take them. */
  onDropFiles?: ((items: DroppedItem[], targetDirectory: string) => void) | undefined;
  onDeleteEntries(entries: FileTreeEntry[]): Promise<void>;
  onReveal(entry: FileTreeEntry): Promise<void>;
  onRename(entry: FileTreeEntry, newName: string): Promise<string | null>;
  onCreate(targetDirectory: string, name: string, kind: EntryKind): Promise<string | null>;
}

interface VisibleFileRow {
  entry: FileTreeEntry;
  depth: number;
}



interface FileDragData {
  sourcePaths: string[];
  entry: FileTreeEntry;
}

interface FileDragPreview {
  entry: FileTreeEntry;
  sourcePaths: string[];
  count: number;
}

const fileTreeCollisionDetection: CollisionDetection = (args) => {
  const collisions = pointerWithin(args);
  const candidates = collisions.length > 0 ? collisions : closestCenter(args);
  const row = candidates.find((collision) => collision.id !== ROOT_DROP_ID);
  return row ? [row] : candidates.slice(0, 1);
};

function flattenVisibleFiles(entries: FileTreeEntry[], expandedPaths: ReadonlySet<string>, depth = 0): VisibleFileRow[] {
  const rows: VisibleFileRow[] = [];
  for (const entry of entries) {
    rows.push({ entry, depth });
    if (entry.type === 'directory' && expandedPaths.has(entry.path)) {
      rows.push(...flattenVisibleFiles(entry.children, expandedPaths, depth + 1));
    }
  }
  return rows;
}

// The inclusive range of visible paths between two rows, used for Shift+click.
function pathRange(rows: VisibleFileRow[], from: string, to: string): string[] {
  const start = rows.findIndex((row) => row.entry.path === from);
  const end = rows.findIndex((row) => row.entry.path === to);
  if (start === -1 || end === -1) return [to];
  const [lo, hi] = start <= end ? [start, end] : [end, start];
  return rows.slice(lo, hi + 1).map((row) => row.entry.path);
}

// Any entry resolves to the folder that would receive a drop, paste, or new item:
// folders target themselves, files target their parent (top-level files → root).
function targetDirectoryFor(entry: FileTreeEntry): string {
  return entry.type === 'directory' ? entry.path : parentDirectory(entry.path);
}

const MOUSE_DRAG_OPTIONS = { activationConstraint: { distance: 5 } };
/** Space lifts a row for a keyboard move; Enter opens it, as in every other list. */
const KEYBOARD_DRAG_OPTIONS = { keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] } };

function DesktopFilesView({
  active,
  initialExpandedPaths,
  files,
  changes,
  filesSnapshotRevision,
  showDotEnvFiles,
  activePath,
  readOnly,
  fileClipboardAvailable,
  revealAvailable,
  historyState,
  onUndo,
  onRedo,
  onOpenFile,
  onFileIntent,
  onLoadDirectory,
  onPersistExpandedPaths,
  onCopyPath,
  onCopyEntries,
  onCutEntries,
  onCopyContents,
  onPaste,
  onMoveEntries,
  onDropFiles,
  onDeleteEntries,
  onReveal,
  onRename,
  onCreate,
}: FilesViewProps) {
  const shortcuts = useShortcuts();
  const rowHeight = FILE_ROW_HEIGHT;
  const scrollRef = useRef<HTMLDivElement>(null);
  // A file the pointer rests on is read then, so clicking it shows it.
  const readAhead = useIntentPrefetch((path: string) => onFileIntent?.(path));
  // Rows are memoized and redraw only when what they show changes, not on every scroll event.
  // They get one stable set of actions that calls the handlers of the latest render.
  const latestRowHandlers = useRef<RowHandlers | null>(null);
  const [rowActions] = useState<FileRowActions>(() => ({
    click: (entry, mods) => latestRowHandlers.current?.click(entry, mods),
    doubleClick: (entry) => latestRowHandlers.current?.doubleClick(entry),
    focus: (path) => latestRowHandlers.current?.focus(path),
    dragPaths: (path) => latestRowHandlers.current?.dragPaths(path) ?? [path],
  }));
  const revealedPathRef = useRef<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [anchorPath, setAnchorPath] = useState<string | null>(activePath);
  const [leadPath, setLeadPath] = useState<string | null>(activePath);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set(initialExpandedPaths));
  const [draggedPaths, setDraggedPaths] = useState<string[]>([]);
  /** Files from outside the app are over the tree. */
  const [filesOver, setFilesOver] = useState(false);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<FileDragPreview | null>(null);
  const [openFilesDropHost, setOpenFilesDropHost] = useState<HTMLElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [dialogState, setDialogState] = useState<NameDialogState | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  // One context menu serves every row: the row it opened on, kept while the menu closes.
  const [menu, setMenu] = useState<{ entry: FileTreeEntry; open: boolean } | null>(null);
  const menuTargetRef = useRef<FileTreeEntry | null>(null);
  const menuRowRef = useRef<HTMLElement | null>(null);
  const [loadedDirectories, setLoadedDirectories] = useState<Map<string, FileTreeEntry[]>>(new Map());
  // Options kept the same object: new ones would give every row a new drag context on every render.
  const sensors = useSensors(
    useSensor(MouseDragSensor, MOUSE_DRAG_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_DRAG_OPTIONS),
  );
  const loadedDirectoriesRef = useRef(loadedDirectories);
  const loadingDirectoriesRef = useRef<Set<string>>(new Set());
  const directoryRefreshTokenRef = useRef(0);
  const hoverExpansionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverExpansionPathRef = useRef<string | null>(null);
  const lastPersistedPathsRef = useRef(initialExpandedPaths.join('\0'));
  const loadedDirectoryKeys = useMemo(() => new Set(loadedDirectories.keys()), [loadedDirectories]);
  const mergedFiles = useMemo(
    () => files === null ? null : mergeLoadedDirectories(files, loadedDirectories),
    [files, loadedDirectories],
  );
  const visibleFiles = useMemo(
    () => mergedFiles === null ? null : showDotEnvFiles ? mergedFiles : filterIgnoredEntries(mergedFiles),
    [mergedFiles, showDotEnvFiles],
  );

  useEffect(() => { loadedDirectoriesRef.current = loadedDirectories; }, [loadedDirectories]);

  // The tab strip lives outside this DndContext. A portal keeps the drop target in
  // this React context while placing its measured DOM rectangle over the strip.
  useEffect(() => {
    setOpenFilesDropHost(document.getElementById(OPEN_FILES_DROP_HOST_ID));
  }, [activePath]);

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useEffect(() => () => {
    if (hoverExpansionTimerRef.current) clearTimeout(hoverExpansionTimerRef.current);
  }, []);

  // The compact root snapshot cannot describe changes below an expanded ignored
  // folder. Re-read every materialized level, but keep the previous children on
  // screen until all replacements are ready. This catches deletes without making
  // open ignored files disappear briefly on the five-second reconciliation.
  useEffect(() => {
    const token = ++directoryRefreshTokenRef.current;
    const paths = [...loadedDirectoriesRef.current.keys()];
    if (paths.length === 0) return;
    void Promise.all(paths.map(async (path) => ({ path, children: await onLoadDirectory(path) })))
      .then((levels) => {
        if (token !== directoryRefreshTokenRef.current) return;
        const refreshed = new Map(levels.map(({ path, children }) => [path, children]));
        setLoadedDirectories((current) => replaceLoadedDirectoryLevels(current, refreshed));
      });
  }, [filesSnapshotRevision, onLoadDirectory]);

  // A null tree means the initial snapshot is pending, not that restored paths
  // disappeared. Once materialized, keep lazy descendants deferred until their
  // nearest ignored level has actually been read.
  useEffect(() => {
    if (!mergedFiles) {
      loadingDirectoriesRef.current.clear();
      setLoadedDirectories((current) => current.size === 0 ? current : new Map());
      return;
    }
    setExpandedPaths((current) => {
      const next = new Set(reconcileExpandedPaths(mergedFiles, current, loadedDirectoryKeys).retained);
      return setsEqual(current, next) ? current : next;
    });
  }, [loadedDirectoryKeys, mergedFiles]);

  useEffect(() => {
    if (!mergedFiles) return;
    const paths = persistableExpandedPaths(mergedFiles, expandedPaths, loadedDirectoryKeys);
    const serialized = paths.join('\0');
    if (serialized === lastPersistedPathsRef.current) return;
    lastPersistedPathsRef.current = serialized;
    onPersistExpandedPaths(paths);
  }, [expandedPaths, loadedDirectoryKeys, mergedFiles, onPersistExpandedPaths]);

  // Git-ignored folders (node_modules/, dist/…) arrive collapsed and empty so the
  // initial tree stays cheap. The first time one is expanded its level is read on
  // demand; collapsing it drops the cache so the next open sees fresh contents.
  useEffect(() => {
    if (!active || !visibleFiles) return;
    let available = Math.max(0, 2 - loadingDirectoriesRef.current.size);
    for (const path of expandedPaths) {
      if (available === 0) break;
      const entry = findEntry(visibleFiles, path);
      if (!entry || entry.type !== 'directory' || entry.ignored !== true) continue;
      if (entry.children.length > 0 || loadedDirectories.has(path) || loadingDirectoriesRef.current.has(path)) continue;
      loadingDirectoriesRef.current.add(path);
      available -= 1;
      void onLoadDirectory(path)
        // A failed read caches an empty level instead of retrying on every render;
        // the error itself is reported by the caller.
        .catch((): FileTreeEntry[] => [])
        .then((children) => { setLoadedDirectories((current) => new Map(current).set(path, children)); })
        .finally(() => { loadingDirectoriesRef.current.delete(path); });
    }
  }, [active, expandedPaths, loadedDirectories, onLoadDirectory, visibleFiles]);

  useEffect(() => {
    if (active) return;
    setDialogState(null);
    setDraggedPaths([]);
    setDropTargetPath(null);
    setDragPreview(null);
    if (hoverExpansionTimerRef.current) clearTimeout(hoverExpansionTimerRef.current);
    hoverExpansionTimerRef.current = null;
    hoverExpansionPathRef.current = null;
  }, [active]);

  // Prune the selection, anchor, and lead when files disappear (deletes, moves, refresh).
  useEffect(() => {
    if (!visibleFiles) return;
    setSelectedPaths((current) => {
      if (current.size === 0) return current;
      const next = new Set([...current].filter((path) => findEntry(visibleFiles, path)));
      return next.size === current.size ? current : next;
    });
    setAnchorPath((current) => (current && findEntry(visibleFiles, current)) ? current : null);
    setLeadPath((current) => {
      if (current && findEntry(visibleFiles, current)) return current;
      return activePath && findEntry(visibleFiles, activePath) ? activePath : null;
    });
  }, [activePath, visibleFiles]);

  const rows = useMemo(
    () => visibleFiles ? flattenVisibleFiles(visibleFiles, expandedPaths) : [],
    [expandedPaths, visibleFiles],
  );
  // TanStack Virtual intentionally returns an imperative, non-memoizable instance.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    enabled: active,
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    getItemKey: (index) => rows[index]?.entry.path ?? index,
    overscan: 12,
    paddingStart: TREE_PADDING_START,
    paddingEnd: 12,
  });
  useEffect(() => { virtualizer.measure(); }, [virtualizer, rowHeight]);

  // Reveal the active file: expand its ancestor folders so a freshly opened or
  // just-created file is never left hidden behind a collapsed directory.
  useEffect(() => {
    if (!active || !activePath || !visibleFiles || !findEntry(visibleFiles, activePath)) return;
    setExpandedPaths((current) => {
      const next = new Set(current);
      let changed = false;
      const parts = activePath.split('/');
      let accumulated = '';
      for (let index = 0; index < parts.length - 1; index += 1) {
        accumulated = accumulated ? `${accumulated}/${parts[index]}` : parts[index]!;
        if (!next.has(accumulated)) { next.add(accumulated); changed = true; }
      }
      return changed ? next : current;
    });
  }, [active, activePath, visibleFiles]);

  // Scroll the active row into view once (per path) after its ancestors expand,
  // without yanking the viewport back on unrelated background refreshes.
  useEffect(() => {
    if (!active) return;
    if (!activePath) { revealedPathRef.current = null; return; }
    if (revealedPathRef.current === activePath) return;
    const index = rows.findIndex((row) => row.entry.path === activePath);
    if (index >= 0) {
      virtualizer.scrollToIndex(index, { align: 'auto' });
      revealedPathRef.current = activePath;
    }
    // virtualizer is a fresh instance each render and must stay out of the deps.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [active, activePath, rows]);

  const statuses = useMemo(() => fileStatuses(changes), [changes]);
  const rowByPath = useMemo(() => {
    const map = new Map<string, VisibleFileRow>();
    for (const row of rows) map.set(row.entry.path, row);
    return map;
  }, [rows]);

  // Sticky scroll: pin the ancestor folders of the top visible row, but only the
  // ones that also lie on the open file's path — scrolling past unrelated folders
  // (e.g. docs) must not pin them.
  const stickyScroll = useMemo(() => {
    const empty = { headers: [] as VisibleFileRow[], push: 0 };
    if (rows.length === 0 || !activePath) return empty;
    const activeAncestors = new Set<string>();
    const activeParts = activePath.split('/');
    let activeAccumulated = '';
    for (let i = 0; i < activeParts.length - 1; i += 1) {
      activeAccumulated = activeAccumulated ? `${activeAccumulated}/${activeParts[i]}` : activeParts[i]!;
      activeAncestors.add(activeAccumulated);
    }
    if (activeAncestors.size === 0) return empty;
    const firstIndex = Math.min(rows.length - 1, Math.max(0, Math.floor((scrollTop - TREE_PADDING_START) / rowHeight)));
    const topRow = rows[firstIndex];
    if (!topRow) return empty;
    const parts = topRow.entry.path.split('/');
    const headers: VisibleFileRow[] = [];
    let accumulated = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      accumulated = accumulated ? `${accumulated}/${parts[i]}` : parts[i]!;
      if (!activeAncestors.has(accumulated)) continue;
      const row = rowByPath.get(accumulated);
      if (row && row.entry.type === 'directory') headers.push(row);
    }
    if (headers.length > STICKY_MAX_DEPTH) headers.splice(0, headers.length - STICKY_MAX_DEPTH);
    if (headers.length === 0) return empty;
    const deepest = headers[headers.length - 1]!;
    const stackHeight = headers.length * rowHeight;
    // The deepest folder's subtree ends at the first later row at its depth or shallower.
    let boundaryTop = Infinity;
    const maxScan = Math.ceil((scrollTop + stackHeight - TREE_PADDING_START) / rowHeight) + 2;
    for (let i = firstIndex; i < rows.length && i <= maxScan; i += 1) {
      if (rows[i]!.depth <= deepest.depth) { boundaryTop = TREE_PADDING_START + i * rowHeight; break; }
    }
    const push = Math.max(0, Math.min(rowHeight, stackHeight - (boundaryTop - scrollTop)));
    return { headers, push };
  }, [rows, rowByPath, scrollTop, activePath, rowHeight]);

  if (visibleFiles === null) {
    return <div className="view-loading" role="status" hidden={!active}><Spinner className="view-spinner" /><ShimmeringText text="Loading files…" /></div>;
  }

  // When nothing is explicitly selected, mirror the open file so it stays highlighted.
  const highlightedPaths = selectedPaths.size > 0
    ? selectedPaths
    : (activePath ? new Set([activePath]) : new Set<string>());
  const selectionPaths = selectedPaths.size > 0 ? [...selectedPaths] : (activePath ? [activePath] : []);
  const resolveEntries = (paths: Iterable<string>): FileTreeEntry[] => {
    const resolved: FileTreeEntry[] = [];
    for (const path of paths) {
      const entry = findEntry(visibleFiles, path);
      if (entry) resolved.push(entry);
    }
    return resolved;
  };

  const selectOnly = (path: string) => {
    setSelectedPaths(new Set([path]));
    setAnchorPath(path);
    setLeadPath(path);
  };

  // Clicking a sticky ancestor only scrolls that folder into view. Selecting or
  // collapsing it belongs on the real tree row, not this overlay.
  const handleStickyClick = (entry: FileTreeEntry) => {
    const index = rows.findIndex((row) => row.entry.path === entry.path);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'start' });
  };

  const handleRowClick = (entry: FileTreeEntry, mods: { ctrl: boolean; shift: boolean }) => {
    if (mods.shift && (anchorPath || leadPath)) {
      const range = pathRange(rows, anchorPath ?? leadPath!, entry.path);
      setSelectedPaths(new Set(range));
      setLeadPath(entry.path);
      return;
    }
    if (mods.ctrl) {
      setSelectedPaths((current) => {
        const next = new Set(current.size === 0 && activePath ? [activePath] : current);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        return next;
      });
      setAnchorPath(entry.path);
      setLeadPath(entry.path);
      // Ctrl+click keeps its multi-selection role and additionally opens the
      // file in a pinned tab, so it lands beside the current preview instead of
      // replacing it.
      if (entry.type === 'file') onOpenFile(entry.path, 'pinned');
      return;
    }
    selectOnly(entry.path);
    if (entry.type === 'file') onOpenFile(entry.path);
    else toggleExpanded(entry.path);
  };

  // The preceding single click already previewed the file, so the double click
  // only has to pin it; selection and multi-selection are left untouched.
  const handleRowDoubleClick = (entry: FileTreeEntry) => {
    if (entry.type === 'file') onOpenFile(entry.path, 'pinned');
  };

  // Right-clicking outside the current selection collapses it to that single row,
  // matching VS Code; if the row is already selected the whole selection is kept.
  const handleRowContextMenu = (entry: FileTreeEntry) => {
    if (!selectedPaths.has(entry.path)) selectOnly(entry.path);
  };

  // Context-menu targets: the live selection if the clicked row belongs to it,
  // otherwise just that row (resilient to the async selection state update).
  const contextTargets = (entry: FileTreeEntry): FileTreeEntry[] => (
    selectedPaths.has(entry.path) && selectedPaths.size > 0 ? resolveEntries(selectedPaths) : [entry]
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isEditableTarget(event.target)) return;
    const historyShortcut = fileHistoryShortcut(event.nativeEvent, shortcuts);
    if (historyShortcut === 'undo' && historyState.canUndo && !readOnly) {
      event.preventDefault();
      if (!event.repeat) void onUndo();
      return;
    }
    if (historyShortcut === 'redo' && historyState.canRedo && !readOnly) {
      event.preventDefault();
      if (!event.repeat) void onRedo();
      return;
    }
    const command = (event.ctrlKey || event.metaKey) && !event.altKey;
    const key = event.key.toLowerCase();
    if (command && key === 'a') {
      event.preventDefault();
      setSelectedPaths(new Set(rows.map((row) => row.entry.path)));
      return;
    }
    const entries = resolveEntries(selectionPaths);
    const lead = leadPath ? findEntry(visibleFiles, leadPath) : null;
    if (command && key === 'c' && entries.length) {
      event.preventDefault();
      void onCopyEntries(entries);
      return;
    }
    if (command && key === 'x' && entries.length && !readOnly) {
      event.preventDefault();
      void onCutEntries(entries);
      return;
    }
    if (command && key === 'v' && !readOnly && fileClipboardAvailable) {
      event.preventDefault();
      const target = lead ? targetDirectoryFor(lead) : parentDirectory(entries[0]?.path ?? '');
      void onPaste(target);
      return;
    }
    if (event.key === 'F2' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !readOnly) {
      if (selectedPaths.size === 1) {
        const entry = findEntry(visibleFiles, [...selectedPaths][0]!);
        if (entry) {
          event.preventDefault();
          setDialogState({ mode: 'rename', entry });
        }
      }
      return;
    }
    if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !readOnly && entries.length) {
      event.preventDefault();
      void onDeleteEntries(entries);
    }
  };

  const movePaths = async (sourcePaths: string[], targetDirectory: string) => {
    const entries = resolveEntries(sourcePaths);
    if (entries.length) await onMoveEntries(entries, targetDirectory);
  };
  const toggleExpanded = (path: string, forceOpen = false) => {
    const collapsing = !forceOpen && expandedPaths.has(path);
    const collapsingLazy = collapsing && findEntry(visibleFiles ?? [], path)?.ignored === true;
    setExpandedPaths((current) => {
      const next = new Set(current);
      if (forceOpen || !next.has(path)) {
        if (next.has(path)) return current;
        next.add(path);
      } else if (collapsingLazy) {
        for (const expanded of next) if (pathContains(path, expanded)) next.delete(expanded);
      } else next.delete(path);
      return setsEqual(current, next) ? current : next;
    });
    // Closing a lazily read folder forgets it (and its subtree) so reopening it
    // reads the folder again instead of showing what was there minutes ago.
    if (!collapsing) return;
    setLoadedDirectories((current) => {
      const stale = [...current.keys()].filter((loaded) => pathContains(path, loaded));
      if (stale.length === 0) return current;
      const next = new Map(current);
      for (const entry of stale) next.delete(entry);
      return next;
    });
  };

  const clearHoverExpansion = () => {
    if (hoverExpansionTimerRef.current) clearTimeout(hoverExpansionTimerRef.current);
    hoverExpansionTimerRef.current = null;
    hoverExpansionPathRef.current = null;
  };
  const endDrag = () => {
    clearHoverExpansion();
    setDraggedPaths([]);
    setDropTargetPath(null);
    setDragPreview(null);
  };
  const dragData = (event: DragStartEvent | DragOverEvent | DragEndEvent): FileDragData | null => {
    const data = event.active.data.current as Partial<FileDragData> | undefined;
    return data?.entry && Array.isArray(data.sourcePaths) ? { entry: data.entry, sourcePaths: data.sourcePaths } : null;
  };
  const handleDragStart = (event: DragStartEvent) => {
    const data = dragData(event);
    if (!data) return;
    if (!selectedPaths.has(data.entry.path)) selectOnly(data.entry.path);
    setDraggedPaths(data.sourcePaths);
    setDragPreview({ entry: data.entry, sourcePaths: data.sourcePaths, count: data.sourcePaths.length });
  };
  const handleDragOver = (event: DragOverEvent) => {
    const data = dragData(event);
    if (event.over?.data.current?.openPinned === true) {
      setDropTargetPath(null);
      clearHoverExpansion();
      return;
    }
    const targetDirectory = event.over?.data.current?.targetDirectory;
    if (!data || typeof targetDirectory !== 'string' || !canMovePathsToDirectory(data.sourcePaths, targetDirectory)) {
      setDropTargetPath(null);
      clearHoverExpansion();
      return;
    }
    aimAt(targetDirectory, event.over?.data.current?.expandPath);
  };
  /** Marks the folder a drop would go to, and opens a closed one after a moment over it. */
  const aimAt = (targetDirectory: string, expandPath: unknown) => {
    setDropTargetPath(targetDirectory);
    if (typeof expandPath !== 'string' || expandedPaths.has(expandPath)) {
      clearHoverExpansion();
      return;
    }
    if (hoverExpansionPathRef.current === expandPath) return;
    clearHoverExpansion();
    hoverExpansionPathRef.current = expandPath;
    hoverExpansionTimerRef.current = setTimeout(() => {
      toggleExpanded(expandPath, true);
      hoverExpansionTimerRef.current = null;
      hoverExpansionPathRef.current = null;
    }, HOVER_EXPAND_DELAY_MS);
  };
  const handleDragEnd = (event: DragEndEvent) => {
    const data = dragData(event);
    const openPinned = event.over?.data.current?.openPinned === true;
    const targetDirectory = event.over?.data.current?.targetDirectory;
    endDrag();
    if (data && openPinned && canOpenPinnedDrop(data.entry, data.sourcePaths)) {
      onOpenFile(data.entry.path, 'pinned');
      return;
    }
    if (data && typeof targetDirectory === 'string' && canMovePathsToDirectory(data.sourcePaths, targetDirectory)) {
      void movePaths(data.sourcePaths, targetDirectory);
    }
  };
  const leaveWithFiles = () => {
    setFilesOver(false);
    setDropTargetPath(null);
    clearHoverExpansion();
  };
  const takesFiles = onDropFiles !== undefined && !readOnly;
  const handleFilesOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!bringsFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = takesFiles ? 'copy' : 'none';
    if (!takesFiles) { if (filesOver) leaveWithFiles(); return; }
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-path], [data-sticky-path]');
    const entry = rowByPath.get(row?.dataset.path ?? row?.dataset.stickyPath ?? '')?.entry;
    setFilesOver(true);
    aimAt(entry ? targetDirectoryFor(entry) : '', entry?.type === 'directory' ? entry.path : null);
  };
  const handleFilesLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (filesOver && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) leaveWithFiles();
  };
  const handleFilesDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!bringsFiles(event.dataTransfer)) return;
    event.preventDefault();
    const targetDirectory = dropTargetPath;
    leaveWithFiles();
    if (takesFiles && targetDirectory !== null) onDropFiles(droppedItems(event.dataTransfer), targetDirectory);
  };
  // Right-clicking a row, pressing the context-menu key on it or using its ⋯ button opens the
  // tree's one menu for that row. Elsewhere in the tree the browser's own menu shows, as before.
  const handleTreeContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const rowElement = (event.target as HTMLElement).closest<HTMLElement>('.file-tree-row[data-path]');
    const entry = rowElement ? rowByPath.get(rowElement.dataset.path!)?.entry : undefined;
    if (!rowElement || !entry) { menuTargetRef.current = null; event.stopPropagation(); return; }
    menuTargetRef.current = entry;
    menuRowRef.current = rowElement;
    handleRowContextMenu(entry);
  };
  latestRowHandlers.current = {
    click: handleRowClick,
    doubleClick: handleRowDoubleClick,
    focus: setLeadPath,
    dragPaths: (path) => selectedPaths.has(path) && selectedPaths.size > 0 ? [...selectedPaths] : [path],
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={fileTreeCollisionDetection}
      autoScroll={{ enabled: true, threshold: { x: 0.1, y: 0.16 }, acceleration: 12 }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragCancel={endDrag}
      onDragEnd={handleDragEnd}
    >
      <div
        ref={scrollRef}
        className="files-view virtual-scroll"
        hidden={!active}
        data-takes-files=""
        onDragEnter={handleFilesOver}
        onDragOver={handleFilesOver}
        onDragLeave={handleFilesLeave}
        onDrop={handleFilesDrop}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        {stickyScroll.headers.length > 0 && (
        <div className="files-sticky">
          {stickyScroll.headers.map((row, index) => {
            const isDeepest = index === stickyScroll.headers.length - 1;
            const inside = statuses.folders.get(row.entry.path);
            return (
              <button
                key={row.entry.path}
                type="button"
                className="file-tree-row folder-row files-sticky-row"
                aria-label={`Scroll to ${row.entry.path}`}
                data-sticky-path={row.entry.path}
                data-tone={inside}
                style={{
                  top: index * rowHeight - (isDeepest ? stickyScroll.push : 0),
                  paddingLeft: 12 + row.depth * 14,
                  zIndex: stickyScroll.headers.length - index,
                }}
                onClick={() => handleStickyClick(row.entry)}
              >
                <IconChevronRight className="folder-chevron open" />
                <FolderIcon path={row.entry.path} expanded />
                <span className="file-tree-name">{row.entry.name}</span>
                <FileStatusMark kind={undefined} inside={inside} />
              </button>
            );
          })}
        </div>
        )}
        {visibleFiles.length ? (
        <ContextMenu
          open={menu?.open === true}
          onOpenChange={(open, details) => {
            if (!open) { setMenu((current) => current && { ...current, open: false }); return; }
            // The row comes from the event that opened the menu: a right-click, the context-menu key, a long press, or the row's ⋯ button.
            const target = details.event?.target;
            const rowElement = target instanceof Element ? target.closest<HTMLElement>('.file-tree-row[data-path]') : null;
            const entry = rowElement ? rowByPath.get(rowElement.dataset.path!)?.entry : menuTargetRef.current;
            if (!entry) return;
            if (rowElement) menuRowRef.current = rowElement;
            setMenu({ entry, open: true });
          }}
        >
        <ContextMenuTrigger render={<FileTreeDropSurface
          role="tree"
          aria-label="Files"
          data-list-root=""
          className={`files-tree ${dropTargetPath === '' && (filesOver || draggedPaths.length > 0) ? 'root-drop-target' : ''}`}
          data-dragging={filesOver || draggedPaths.length > 0 || undefined}
          style={{ height: virtualizer.getTotalSize() }}
          tabIndex={0}
          onKeyDown={handleKeyDown}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest('.file-tree-row, .file-row-actions')) return;
            setSelectedPaths(new Set());
            setAnchorPath(null);
            setLeadPath(null);
            event.currentTarget.focus();
          }}
          onContextMenuCapture={handleTreeContextMenu}
        />}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const { entry, depth } = rows[virtualRow.index]!;
            const expanded = entry.type === 'directory' && expandedPaths.has(entry.path);
            const dragging = filesOver || draggedPaths.length > 0;
            return (
              <div
                key={virtualRow.key}
                className="virtual-row"
                style={{
                  height: virtualRow.size,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                onPointerEnter={entry.type === 'file' ? (event) => readAhead.rest(entry.path, event) : undefined}
                onPointerLeave={readAhead.leave}
              >
                <FileRow
                  entry={entry}
                  depth={depth}
                  expanded={expanded}
                  kind={statuses.files.get(entry.path)}
                  inside={entry.type === 'directory' ? statuses.folders.get(entry.path) : undefined}
                  pendingChildren={entry.type === 'directory' && entry.ignored === true && entry.children.length === 0 && !loadedDirectories.has(entry.path)}
                  selected={highlightedPaths.has(entry.path)}
                  active={activePath === entry.path}
                  readOnly={readOnly}
                  dragging={dragging && draggedPaths.includes(entry.path)}
                  dropTarget={dragging && entry.type === 'directory' && dropTargetPath === entry.path}
                  inDropRegion={dragging && dropTargetPath !== null && dropTargetPath !== '' && dropTargetPath !== entry.path && pathContains(dropTargetPath, entry.path)}
                  actions={rowActions}
                />
              </div>
            );
          })}
        </ContextMenuTrigger>
        <FileContextMenuContent
          entry={menu?.entry ?? null}
          multiSelected={menu !== null && selectedPaths.has(menu.entry.path) && selectedPaths.size > 1}
          readOnly={readOnly}
          fileClipboardAvailable={fileClipboardAvailable}
          revealAvailable={revealAvailable}
          historyState={historyState}
          finalFocus={menuRowRef}
          onUndo={onUndo}
          onRedo={onRedo}
          onOpen={(target) => onOpenFile(target.path)}
          onOpenPinned={(target) => onOpenFile(target.path, 'pinned')}
          onCopy={(target) => void onCopyEntries(contextTargets(target))}
          onCut={(target) => void onCutEntries(contextTargets(target))}
          onPasteInto={(target) => void onPaste(targetDirectoryFor(target))}
          onCopyPath={(target) => void onCopyPath(contextTargets(target))}
          onCopyContents={onCopyContents}
          onRename={(target) => setDialogState({ mode: 'rename', entry: target })}
          onNewFile={(target) => setDialogState({ mode: 'new-file', entry: target })}
          onNewFolder={(target) => setDialogState({ mode: 'new-folder', entry: target })}
          onReveal={onReveal}
          onDelete={(target) => void onDeleteEntries(contextTargets(target))}
        />
        </ContextMenu>
        ) : <p className="empty-list">No files.</p>}
        <NameDialog state={dialogState} onClose={() => setDialogState(null)} onRename={onRename} onCreate={onCreate} />
      </div>
      <DragOverlay dropAnimation={reducedMotion ? null : FILE_DROP_MOTION}>
        {dragPreview && <FileDragOverlay preview={dragPreview} />}
      </DragOverlay>
      {openFilesDropHost && createPortal(
        <OpenFilesDropTarget visible={Boolean(dragPreview && canOpenPinnedDrop(dragPreview.entry, dragPreview.sourcePaths))} />,
        openFilesDropHost,
      )}
    </DndContext>
  );
}

function FileTreeDropSurface({ ref, ...props }: ComponentPropsWithoutRef<'div'> & { ref?: Ref<HTMLDivElement> }) {
  const { setNodeRef } = useDroppable({ id: ROOT_DROP_ID, data: { targetDirectory: '', expandPath: null } });
  // The context menu trigger needs the element too.
  return <div ref={(element) => { setNodeRef(element); assignRef(ref, element); }} {...props} />;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

function OpenFilesDropTarget({ visible }: { visible: boolean }) {
  const { isOver, setNodeRef } = useDroppable({ id: 'files-open-pinned-drop', data: { openPinned: true } });
  return (
    <div
      ref={setNodeRef}
      className={`open-files-drop-target ${visible ? 'visible' : ''} ${visible && isOver ? 'over' : ''}`}
      aria-hidden="true"
    >
      <IconColumns2 />
      <span>Drop to open beside</span>
    </div>
  );
}

function FileDragOverlay({ preview }: { preview: FileDragPreview }) {
  return (
    <div className="file-drag-overlay">
      <TreeIcon path={preview.entry.path} type={preview.entry.type} />
      <span>{preview.entry.name}</span>
      {preview.count > 1 && <strong>{preview.count}</strong>}
    </div>
  );
}

function setsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const value of left) if (!right.has(value)) return false;
  return true;
}

type RowHandlers = {
  click(entry: FileTreeEntry, mods: { ctrl: boolean; shift: boolean }): void;
  doubleClick(entry: FileTreeEntry): void;
  focus(path: string): void;
  /** What dragging the row moves: the selection when the row is in it, otherwise the row. */
  dragPaths(path: string): string[];
};
type FileRowActions = RowHandlers;

interface FileRowProps {
  entry: FileTreeEntry;
  depth: number;
  expanded: boolean;
  /** How Git reports this path as changed. */
  kind: ChangeKind | undefined;
  /** The most pressing change inside this folder. */
  inside: FileTone | undefined;
  /** An ignored folder whose contents have not been read yet, so "empty" is unknown. */
  pendingChildren: boolean;
  selected: boolean;
  active: boolean;
  readOnly: boolean;
  /** Part of what is being dragged. */
  dragging: boolean;
  /** The folder a drag would drop into. */
  dropTarget: boolean;
  /** Inside the folder a drag would drop into. */
  inDropRegion: boolean;
  actions: FileRowActions;
}

/** A row of the tree. Its context menu is the tree's (see `FileContextMenuContent`), opened from the row. */
const FileRow = memo(function FileRow({ entry, depth, expanded, kind, inside, pendingChildren, selected, active, readOnly, dragging, dropTarget, inDropRegion, actions }: FileRowProps) {
  const rowElement = useRef<HTMLButtonElement | null>(null);
  const targetDirectory = targetDirectoryFor(entry);
  const { attributes, listeners, setNodeRef: setDraggableRef, isDragging } = useDraggable({
    id: `file-drag:${entry.path}`,
    // Read when a drag starts, so it carries the selection of that moment.
    data: { get sourcePaths() { return actions.dragPaths(entry.path); }, entry } satisfies FileDragData,
    disabled: readOnly,
  });
  const { setNodeRef: setDroppableRef } = useDroppable({
    id: `file-drop:${entry.path}`,
    data: { targetDirectory, expandPath: entry.type === 'directory' ? entry.path : null },
  });
  // A row that cannot be dragged, as in a merge, still opens and selects: it is not disabled, nor draggable.
  const { 'aria-disabled': _dragDisabled, ...dragAttributes } = attributes;
  const setRowRef = (element: HTMLButtonElement | null) => {
    rowElement.current = element;
    setDraggableRef(element);
    setDroppableRef(element);
  };
  return (
    <>
      <button
        type="button"
        ref={setRowRef}
        {...(readOnly ? {} : dragAttributes)}
        role="treeitem"
        data-path={entry.path}
        data-list-item=""
        data-list-primary=""
        data-list-current={active ? '' : undefined}
        data-list-folder={entry.type === 'directory' ? '' : undefined}
        data-list-depth={depth}
        aria-selected={selected}
        aria-current={active ? 'true' : undefined}
        aria-expanded={entry.type === 'directory' ? expanded : undefined}
        data-tone={kind ? fileTone(kind) : inside}
        className={[
          'file-tree-row',
          entry.type === 'directory' ? 'folder-row' : '',
          entry.ignored ? 'ignored-file' : '',
          dragging || isDragging ? 'dragging' : '',
          dropTarget ? 'drop-target' : '',
          inDropRegion ? 'drop-target-region' : '',
        ].filter(Boolean).join(' ')}
        style={{ paddingLeft: 12 + depth * 14 }}
        {...listeners}
        onClick={(event) => actions.click(entry, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey })}
        onDoubleClick={() => actions.doubleClick(entry)}
        onFocus={() => actions.focus(entry.path)}
      >
        {entry.type === 'directory'
          ? <IconChevronRight className={`folder-chevron ${expanded ? 'open' : ''} ${entry.children.length === 0 && !pendingChildren ? 'empty' : ''}`} />
          : <span className="tree-spacer" />}
        <TreeIcon path={entry.path} type={entry.type} expanded={expanded} />
        <span className="file-tree-name">{entry.name}</span>
        <FileStatusMark kind={kind} inside={inside} />
      </button>
      <Tooltip>
        <TooltipTrigger render={
          <button type="button" className="file-row-actions" aria-label={`Actions for ${entry.name}`} aria-haspopup="menu" onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            // Opens the tree's menu for this row, with its selection handling and focus restoration.
            rowElement.current?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.bottom }));
          }} />
        }><IconDots /></TooltipTrigger>
        <TooltipContent>More actions</TooltipContent>
      </Tooltip>
    </>
  );
});

function FileContextMenuContent({
  entry, multiSelected, readOnly, fileClipboardAvailable, revealAvailable, historyState, finalFocus,
  onUndo, onRedo, onOpen, onOpenPinned, onCopy, onCut, onPasteInto, onCopyPath, onCopyContents, onRename, onNewFile, onNewFolder, onReveal, onDelete,
}: {
  entry: FileTreeEntry | null;
  multiSelected: boolean;
  readOnly: boolean;
  fileClipboardAvailable: boolean;
  revealAvailable: boolean;
  historyState: FileHistoryState;
  /** The row the menu opened on, which gets the focus back when it closes. */
  finalFocus: React.RefObject<HTMLElement | null>;
  onUndo(): Promise<void>;
  onRedo(): Promise<void>;
  onOpen(entry: FileTreeEntry): void;
  onOpenPinned(entry: FileTreeEntry): void;
  onCopy(entry: FileTreeEntry): void;
  onCut(entry: FileTreeEntry): void;
  onPasteInto(entry: FileTreeEntry): void;
  onCopyPath(entry: FileTreeEntry): void;
  onCopyContents(entry: FileTreeEntry): Promise<void>;
  onRename(entry: FileTreeEntry): void;
  onNewFile(entry: FileTreeEntry): void;
  onNewFolder(entry: FileTreeEntry): void;
  onReveal(entry: FileTreeEntry): Promise<void>;
  onDelete(entry: FileTreeEntry): void;
}) {
  const shortcuts = useShortcuts();
  const openHistory = useContext(FileHistoryContext);
  return (
    <ContextMenuContent finalFocus={finalFocus}>
      {entry && <>
        {entry.type === 'file' && (
          <>
            <ContextMenuItem onClick={() => onOpen(entry)}>
              <IconFileArrowRight aria-hidden="true" /> Open
            </ContextMenuItem>
            <ContextMenuItem onClick={() => onOpenPinned(entry)}>
              <IconColumns2 aria-hidden="true" /> Open to the Side <span className="ml-auto text-(length:--text-meta) text-muted-foreground">Ctrl+Click</span>
            </ContextMenuItem>
            {openHistory && <ContextMenuItem disabled={multiSelected} onClick={() => openHistory(entry.path)}>
              <IconHistory aria-hidden="true" /> Show History
            </ContextMenuItem>}
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem disabled={readOnly || !historyState.canUndo} onClick={() => void onUndo()}>
          <IconArrowBackUp aria-hidden="true" /> {historyState.undoLabel ? `Undo ${historyState.undoLabel}` : 'Undo'} <span className="ml-auto text-(length:--text-meta) text-muted-foreground">{shortcuts.undoFileChange}</span>
        </ContextMenuItem>
        <ContextMenuItem disabled={readOnly || !historyState.canRedo} onClick={() => void onRedo()}>
          <IconArrowForwardUp aria-hidden="true" /> {historyState.redoLabel ? `Redo ${historyState.redoLabel}` : 'Redo'} <span className="ml-auto text-(length:--text-meta) text-muted-foreground">{shortcuts.redoFileChange}</span>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onCopy(entry)}>
          <IconFiles aria-hidden="true" /> Copy <span className="ml-auto text-(length:--text-meta) text-muted-foreground">Ctrl+C</span>
        </ContextMenuItem>
        <ContextMenuItem disabled={readOnly} onClick={() => onCut(entry)}>
          <IconCut aria-hidden="true" /> Cut <span className="ml-auto text-(length:--text-meta) text-muted-foreground">Ctrl+X</span>
        </ContextMenuItem>
        {fileClipboardAvailable && (
          <ContextMenuItem disabled={readOnly} onClick={() => onPasteInto(entry)}>
            <IconClipboard aria-hidden="true" /> Paste <span className="ml-auto text-(length:--text-meta) text-muted-foreground">Ctrl+V</span>
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem disabled={readOnly || multiSelected} onClick={() => onRename(entry)}>
          <IconEdit aria-hidden="true" /> Rename <span className="ml-auto text-(length:--text-meta) text-muted-foreground">F2</span>
        </ContextMenuItem>
        <ContextMenuItem disabled={readOnly || multiSelected} onClick={() => onNewFile(entry)}>
          <IconFilePlus aria-hidden="true" /> New File…
        </ContextMenuItem>
        <ContextMenuItem disabled={readOnly || multiSelected} onClick={() => onNewFolder(entry)}>
          <IconFolderPlus aria-hidden="true" /> New Folder…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onCopyPath(entry)}>
          <IconFileText aria-hidden="true" /> Copy path
        </ContextMenuItem>
        <ContextMenuItem disabled={entry.type !== 'file' || multiSelected} onClick={() => void onCopyContents(entry)}>
          <IconCopy aria-hidden="true" /> Copy contents
        </ContextMenuItem>
        {revealAvailable && (
          <ContextMenuItem disabled={multiSelected} onClick={() => void onReveal(entry)}>
            <IconExternalLink aria-hidden="true" /> Reveal in File Explorer
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem className="text-destructive data-highlighted:text-destructive" disabled={readOnly} onClick={() => onDelete(entry)}>
          <IconTrash aria-hidden="true" /> Delete <span className="ml-auto text-(length:--text-meta) text-muted-foreground">Del</span>
        </ContextMenuItem>
      </>}
    </ContextMenuContent>
  );
}

function TreeIcon({ path, type, expanded = false }: { path: string; type: 'file' | 'directory'; expanded?: boolean }) {
  if (type === 'directory') return <FolderIcon path={path} expanded={expanded} />;
  return <img className="vscode-tree-icon" src={getVsCodeFileIconUrl(path)} alt="" aria-hidden="true" />;
}
