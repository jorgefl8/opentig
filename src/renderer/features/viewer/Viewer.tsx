import { formatDateTime } from '@shared/date-format';
import { Suspense, memo, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { lazyWithPreload, lazyWithRetry, preloadWhenIdle } from '@/lib/lazy-with-retry';
import { LazyPullRequestDiff } from '@/features/pulls/pull-request-viewer-chunks';
import { isLowEndDevice } from '@/lib/low-end-device';
import { whenIdle } from '@/lib/when-idle';
import { LazyPullRequestViewer as PullRequestViewer } from '@/features/pulls/pull-request-viewer-chunks';
import { IconDots } from '@tabler/icons-react';
import type { DiffResult, DiffViewPreference, FileResult, FileVersionsRequest, ImageFileResult, ThemePreference, WriteFileResult } from '../../../shared/contracts';
import type { CommitFile, CommitInfo } from '../../../shared/git-types';
import { isKnownImagePath, isSvgPath } from '../../../shared/image-types';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { LinkedText } from '@/components/LinkedText';
import { MobileViewerTitle } from '@/components/MobileChrome';
import { EmptyViewerContext } from './empty-viewer-context';
import { useMobileChrome } from '@/components/mobile-chrome-context';
import { isHtmlPath, isMarkdownPath } from '@/features/files/file-tree';
import { copyCommitHash } from '@/features/history/copy-commit-hash';
import { canUndoCommit, commitGitHubUrl } from '@/features/history/history-presentation';
import { openExternalUrl } from '@/lib/browser-capabilities';
import { opentig } from '@/lib/opentig-api';
import { MobileCommitBar, MobileDiffBar } from './MobileViewerBars';
import { loadPierreEditor } from './pierre-editor';
import { commitDiffKey, commitFileDiffKey, commitFiles, immutableDiff, keepImmutableDiff, takeFileAhead } from './viewer-prefetch';
import { changeGeneration, keepDiff, keepFile, keptDiff, keptFile, type FileStamp } from './content-cache';
import { withSignal } from '@/lib/websocket-transport';
import { useServerFeatures } from '@/lib/server-features';
import type { FileVersionsReader } from './whole-file-diff';
import { ContentFade } from '@/components/Reveal';
import { StatOnlyChange } from './StatOnlyChange';
import { Spinner } from '@/components/ui/spinner';
// The code viewers start downloading with the document they will show, so it mounts once, on a viewer that is already there.
const PierreDiffViewer = lazyWithPreload(() => import('./PierreDiffViewer'));
const PierreEditBoundary = lazyWithPreload(() => import('./PierreEditBoundary').then((module) => ({ default: module.PierreEditBoundary })));
const MarkdownFileViewer = lazyWithPreload(() => import('@/features/markdown/MarkdownFileViewer').then((module) => ({ default: module.MarkdownFileViewer })));
const EditableFileViewer = lazyWithPreload(() => import('./EditableFileViewer').then((module) => ({ default: module.EditableFileViewer })));
const HtmlFileViewer = lazyWithPreload(() => import('./HtmlFileViewer').then((module) => ({ default: module.HtmlFileViewer })));
const ReleaseViewer = lazyWithPreload(() => import('@/features/pulls/ReleaseViewer').then((module) => ({ default: module.ReleaseViewer })));
const WorkflowRunViewer = lazyWithPreload(() => import('@/features/actions/WorkflowRunViewer').then((module) => ({ default: module.WorkflowRunViewer })));
// Half a megabyte that most sessions never open: downloaded when a PDF is.
const PdfFileViewer = lazyWithRetry(() => import('./PdfFileViewer').then((module) => ({ default: module.PdfFileViewer })));
const ImageFileViewer = lazyWithPreload(() => import('./ImageFileViewer').then((module) => ({ default: module.ImageFileViewer })));
const SvgFileViewer = lazyWithPreload(() => import('./ImageFileViewer').then((module) => ({ default: module.SvgFileViewer })));
/** The editing bundle a file needs to become editable, fetched apart from the viewer that shows it. */
const FileEditing = { preload: () => { void loadPierreEditor().catch(() => undefined); } };
/** What a first click on a change, a file or a commit shows, in the order they are most often opened. */
const IDLE_VIEWERS = [PierreDiffViewer, PierreEditBoundary, EditableFileViewer, FileEditing, MarkdownFileViewer, ImageFileViewer, HtmlFileViewer];
/** The same for a repository on GitHub. */
const IDLE_GITHUB_VIEWERS = [PullRequestViewer, LazyPullRequestDiff, WorkflowRunViewer, ReleaseViewer];

export type ViewerSelection =
  | { type: 'diff'; path: string; kind: 'staged' | 'unstaged' }
  | { type: 'conflict'; path: string }
  | { type: 'file'; path: string }
  | { type: 'commit'; oid: string; subject: string }
  | { type: 'commit-file'; oid: string; path: string; oldPath?: string | undefined }
  | { type: 'pull-request'; number: number }
  | { type: 'release'; tag: string }
  | { type: 'workflow-run'; runId: number; jobId?: number | undefined }
  | null;

/**
 * An unsaved edit held by App. `expectedContent` is the text the file had when
 * the draft started, so a save still detects a file that changed on disk while
 * the tab was inactive.
 */
export interface RuntimeFileDraft {
  content: string;
  expectedContent: string;
  /** `mtimeMs` of that same original read, used to keep the editor mounted. */
  expectedMtimeMs: number;
}

interface ViewerProps {
  repositoryId: string;
  selection: ViewerSelection;
  diffView: DiffViewPreference;
  wrapLines: boolean;
  theme: ThemePreference;
  revision: number;
  readOnly: boolean;
  commits: CommitInfo[];
  /** `owner/name` when this repository is on GitHub. */
  githubRepository?: string | null | undefined;
  /** The repository is busy with something an undo can't run alongside. */
  undoBlocked?: boolean | undefined;
  onUndoCommit?: ((commit: CommitInfo) => void) | undefined;
  /** Each of these names the repository the viewer showed when the edit or the save began, which may no longer be open when it ends. */
  draftFor(path: string, repositoryId: string): RuntimeFileDraft | null;
  /**
   * The size and modification time the file tree gives a file, when the tree was
   * read after the last change; null otherwise. Lets a file read before an
   * unrelated change open again without reading it.
   */
  fileStamp?: ((path: string) => FileStamp | null) | undefined;
  onSelect(selection: ViewerSelection): void;
  /** Every `type: 'file'` selection goes through App so it registers a tab. */
  onOpenFile(path: string): void;
  onDiffViewChange(value: DiffViewPreference): void;
  onWrapLinesChange(value: boolean): void;
  onDraftChange(path: string, content: string, expectedContent: string, expectedMtimeMs: number, repositoryId: string): void;
  onDraftSaved(path: string, repositoryId: string): void;
  onUpdateConflict(path: string, content: string): Promise<boolean>;
  onResolveConflict(path: string, content: string): Promise<boolean>;
  /** A phone's diff bar discards the change it shows. */
  onDiscardDiff?: ((path: string) => void) | undefined;
  /** Clears an unstaged change whose content is the staged version (a diff's `stat-only`), then refreshes Changes. */
  onClearStatOnly?: ((path: string) => Promise<void>) | undefined;
}

/** A document on screen, and the repository it was read from: while another loads, it may not be the open one. */
type ViewerData =
  | { docKey: string; repositoryId: string; type: 'diff'; value: DiffResult; versions: FileVersionsRequest }
  | { docKey: string; repositoryId: string; type: 'commit-files'; value: CommitFile[] }
  | { docKey: string; repositoryId: string; type: 'file' | 'conflict'; value: FileResult }
  | { docKey: string; repositoryId: string; type: 'image'; value: ImageFileResult }
  | null;

/** A file shown as source by `EditableFileViewer`, not through a preview of its own. */
function isSourcePath(path: string): boolean {
  return !isKnownImagePath(path) && !isMarkdownPath(path) && !isSvgPath(path) && !isHtmlPath(path);
}

/**
 * Gets a document's colors ready before it replaces the one on screen, within
 * a short budget. Whatever goes wrong, the document is shown and highlighted
 * as it would have been.
 */
async function prepareHighlight(work: (prime: typeof import('./highlight-prime')) => Promise<void>): Promise<void> {
  try { await work(await import('./highlight-prime')); }
  catch { /* Shown without waiting. */ }
}

const NO_FILE_STAMP = () => null;

function Viewer({ repositoryId, selection, diffView, wrapLines, theme, revision, readOnly, commits, githubRepository, undoBlocked, onUndoCommit, draftFor, fileStamp = NO_FILE_STAMP, onSelect, onOpenFile, onDiffViewChange, onWrapLinesChange, onDraftChange, onDraftSaved, onUpdateConflict, onResolveConflict, onDiscardDiff, onClearStatOnly }: ViewerProps) {
  const [data, setData] = useState<ViewerData>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowLarge, setAllowLarge] = useState(false);
  const requestToken = useRef(0);
  const readsFileVersions = useServerFeatures().fileVersions;
  const fileDirty = useRef(false);
  const docKey = documentKey(repositoryId, selection);
  // A link to a section of another HTML or Markdown file opens the file and then scrolls to that section.
  const [htmlAnchor, setHtmlAnchor] = useState<{ repositoryId: string; path: string; hash: string; id: string } | null>(null);
  const navigateHtml = useCallback((path: string, hash: string) => {
    setHtmlAnchor({ repositoryId, path, hash, id: crypto.randomUUID() });
    onOpenFile(path);
  }, [onOpenFile, repositoryId]);
  const openMarkdownLink = useCallback((path: string, hash?: string) => {
    if (hash && hash !== '#') navigateHtml(path, hash);
    else onOpenFile(path);
  }, [navigateHtml, onOpenFile]);
  useEffect(() => {
    if (htmlAnchor && (htmlAnchor.repositoryId !== repositoryId || selection?.type !== 'file' || htmlAnchor.path !== selection.path)) setHtmlAnchor(null);
  }, [htmlAnchor, repositoryId, selection]);

  useEffect(() => {
    setAllowLarge(false);
    fileDirty.current = false;
  }, [selection]);

  // What the load below reads when its data arrives, without loading again when these change.
  const shown = useRef({ docKey: null as string | null, draftFor, readOnly, fileStamp });
  useEffect(() => { shown.current = { docKey: data?.docKey ?? null, draftFor, readOnly, fileStamp }; });

  // The viewers themselves are downloaded while the app is idle, so the first
  // click on a file, a change or a pull request shows it rather than a loading message.
  useEffect(() => preloadWhenIdle(IDLE_VIEWERS), []);
  const onGitHub = Boolean(githubRepository);
  useEffect(() => onGitHub ? preloadWhenIdle(IDLE_GITHUB_VIEWERS) : undefined, [onGitHub]);

  // The highlighting workers, the themes and the usual grammars load while the
  // app is idle, so the first diff of the session does not wait for them.
  useEffect(() => {
    if (typeof Worker === 'undefined' || isLowEndDevice(navigator)) return;
    return whenIdle(() => { void import('./pierre-pool').then((pool) => pool.warmHighlighting(whenIdle)).catch(() => undefined); });
  }, []);

  useEffect(() => {
    const token = ++requestToken.current;
    // Whatever this load asks for is called off, on the server too, once another document replaces it.
    const controller = new AbortController();
    const { signal } = controller;
    setError(null);
    // Pull request selections fetch their own data inside PullRequestViewer.
    if (!selection || selection.type === 'pull-request' || selection.type === 'release' || selection.type === 'workflow-run' || (selection.type === 'file' && /\.pdf$/i.test(selection.path))) { setData(null); setLoading(false); return; }
    // Opening another document may use what was read before; a refresh of the one on screen always reads again.
    const reopening = shown.current.docKey !== docKey;
    setLoading(true);
    if (selection.type === 'file') {
      if (!isKnownImagePath(selection.path)) PierreEditBoundary.preload();
      if (isSourcePath(selection.path)) EditableFileViewer.preload();
    } else {
      PierreDiffViewer.preload();
    }
    const run = async () => {
      try {
        if (selection.type === 'file' || selection.type === 'conflict') {
          if (selection.type === 'file' && isKnownImagePath(selection.path)) {
            const value = await withSignal(signal, () => opentig.repository.readImage(repositoryId, selection.path));
            if (token !== requestToken.current) return;
            setData({ docKey, repositoryId, type: 'image', value });
            return;
          }
          const large = selection.type === 'conflict' ? true : allowLarge;
          const kept = selection.type === 'file' && !large && reopening ? keptFile(repositoryId, selection.path, shown.current.fileStamp(selection.path)) : null;
          // A file the pointer rested on is already being read.
          const ahead = !kept && selection.type === 'file' && !large && reopening ? takeFileAhead(repositoryId, selection.path) : null;
          const generation = ahead?.generation ?? changeGeneration();
          const value = kept ?? await ahead?.read.catch(() => null) ?? await withSignal(signal, () => opentig.repository.readFile(repositoryId, selection.path, large));
          if (!kept && selection.type === 'file' && !large) keepFile(repositoryId, value, generation);
          if (token !== requestToken.current) return;
          if (selection.type === 'conflict') {
            setData({ docKey, repositoryId, type: 'conflict', value });
            return;
          }
          // Another file keeps the previous document on screen a moment longer to open
          // with its colors. A refresh of the open file is highlighted where it is.
          if (reopening && isSourcePath(value.path) && !value.binary && !value.tooLarge) {
            const { draftFor: draft, readOnly: locked } = shown.current;
            await prepareHighlight((prime) => prime.prepareFileHighlight(value.path, draft(value.path, repositoryId)?.content ?? value.content, !locked));
            if (token !== requestToken.current) return;
          }
          setData((current) => current && current.docKey === docKey && current.type === 'file'
            && fileDirty.current
            ? current
            : current && current.docKey === docKey && current.type === 'file'
            && current.value.content === value.content && current.value.size === value.size
            && current.value.binary === value.binary && current.value.tooLarge === value.tooLarge
            ? current
            : { docKey, repositoryId, type: 'file', value });
        } else if (selection.type === 'commit') {
          // A commit opens as the list of its files; each file's diff is read when it unfolds.
          const files = await commitFiles(repositoryId, selection.oid, signal);
          if (token !== requestToken.current) return;
          setData((current) => current && current.docKey === docKey && current.type === 'commit-files' ? current : { docKey, repositoryId, type: 'commit-files', value: files });
        } else {
          let value: DiffResult;
          if (selection.type === 'commit-file') {
            // A commit never changes, so its files are read once, here or when unfolded in the commit.
            value = await immutableDiff(commitFileDiffKey(repositoryId, selection.oid, selection.path, selection.oldPath), () => opentig.diff.getCommitFile(repositoryId, selection.oid, selection.path, selection.oldPath), signal);
          } else {
            const kept = reopening ? keptDiff(repositoryId, selection.kind, selection.path) : null;
            const generation = changeGeneration();
            value = kept ?? await withSignal(signal, () => opentig.diff.get({ repositoryId, path: selection.path, kind: selection.kind }));
            if (!kept) keepDiff(repositoryId, selection.kind, selection.path, value, generation);
          }
          if (token !== requestToken.current) return;
          const next = value;
          if (reopening && next.patch && !next.binary) {
            await prepareHighlight((prime) => prime.prepareDiffHighlight(next.patch));
            if (token !== requestToken.current) return;
          }
          // The two versions of the file this diff compares, should they be read whole.
          const versions: FileVersionsRequest = selection.type === 'commit-file'
            ? { kind: 'commit', repositoryId, oid: selection.oid, path: selection.path, ...(selection.oldPath ? { oldPath: selection.oldPath } : {}) }
            : { kind: selection.kind, repositoryId, path: selection.path };
          setData((current) => current && current.docKey === docKey && current.type === 'diff'
            && current.value.patch === next.patch && current.value.binary === next.binary
            ? current
            : { docKey, repositoryId, type: 'diff', value: next, versions });
        }
      } catch (reason) {
        if (token === requestToken.current && !signal.aborted) setError(reason instanceof Error ? reason.message : 'Could not load the viewer.');
      } finally {
        if (token === requestToken.current) setLoading(false);
      }
    };
    void run();
    return () => controller.abort();
  }, [allowLarge, docKey, repositoryId, revision, selection]);

  const themeType = theme === 'system' ? 'system' : theme;
  const overflow = wrapLines ? 'wrap' : 'scroll';
  // The versions of the file the diff on screen compares, named with that diff rather than with what is selected now.
  const versionsRequest = readsFileVersions && data?.type === 'diff' ? data.versions : null;
  const readDiffVersions = useCallback<FileVersionsReader>(
    (signal, maxBytes) => withSignal(signal, () => opentig.diff.getFileVersions(versionsRequest!, maxBytes)),
    [versionsRequest],
  );
  // Kept internally so an in-place refresh never clobbers an unsaved editor;
  // App tracks dirtiness through the draft store instead.
  const handleFileDirtyChange = useCallback((dirty: boolean) => {
    fileDirty.current = dirty;
  }, []);
  // An editor belongs to the document on screen, which stays there while another repository's loads:
  // its drafts and saves go to that document's repository, not to the one now open.
  const documentRepositoryId = data?.repositoryId ?? repositoryId;
  const shownDocKey = data?.docKey ?? null;
  const saveFile = useCallback(async (path: string, content: string, expectedContent: string): Promise<WriteFileResult> => {
    // A draft that survived a tab switch keeps the text the file had when the
    // edit began; saving against a freshly read disk copy would overwrite an
    // external change instead of reporting the conflict.
    const draft = draftFor(path, documentRepositoryId);
    const result = await opentig.repository.writeFile(documentRepositoryId, path, content, draft?.expectedContent ?? expectedContent);
    if (result.status === 'saved') {
      // Only the document that was saved, if it is still the one on screen, takes the saved content.
      if (shown.current.docKey === shownDocKey) fileDirty.current = false;
      onDraftSaved(path, documentRepositoryId);
      setData((current) => current?.type === 'file' && current.docKey === shownDocKey && current.value.path === path
        ? {
          ...current,
          value: {
            ...current.value,
            content,
            binary: false,
            tooLarge: false,
            size: result.size,
            mtimeMs: result.mtimeMs,
          },
        }
        : current);
    }
    return result;
  }, [documentRepositoryId, draftFor, onDraftSaved, shownDocKey]);

  // Keyed on the path alone. This used to key on the draft's `mtimeMs`, but
  // that value bumps on every successful save, which remounted the editor -
  // and reset its scroll position - on every Ctrl+S. A stable path-only key
  // never remounts while the tab stays open; `useEditableFileDraft` handles
  // resyncing the draft in place when the file genuinely changes on disk.
  const fileMountKey = useCallback((file: FileResult): string => file.path, []);
  const draftContent = useCallback((file: FileResult): string => draftFor(file.path, documentRepositoryId)?.content ?? file.content, [documentRepositoryId, draftFor]);
  const reportDraft = useCallback((file: FileResult) => (content: string) => onDraftChange(file.path, content, file.content, file.mtimeMs, documentRepositoryId), [documentRepositoryId, onDraftChange]);
  // While a new document loads, the previous one stays on screen; the swap
  // animates when the fresh data arrives instead of blanking to a spinner.
  const reloading = loading && data !== null && !error;

  let content: React.ReactNode;
  let pierreContent: React.ReactNode = null;
  // Source code is shown at once instead of faded in.
  let sourceCode = false;
  if (!selection) {
    content = <EmptyViewer />;
  } else if (selection.type === 'pull-request') {
    content = (
      <Suspense fallback={<><MobileViewerTitle title={`#${selection.number}`} /><ViewerLoading /></>}>
        <PullRequestViewer
          key={`${repositoryId}:${selection.number}`}
          repositoryId={repositoryId}
          prNumber={selection.number}
          onSelectPullRequest={(number) => onSelect({ type: 'pull-request', number })}
          diffView={diffView}
          themeType={themeType}
          wrapLines={wrapLines}
          onDiffViewChange={onDiffViewChange}
          onWrapLinesChange={onWrapLinesChange}
          onClose={() => onSelect(null)}
          onOpenFile={onOpenFile}
        />
      </Suspense>
    );
  } else if (selection.type === 'release') {
    content = (
      <Suspense fallback={<><MobileViewerTitle title={selection.tag} /><ViewerLoading /></>}>
        <ReleaseViewer key={`${repositoryId}:${selection.tag}`} repositoryId={repositoryId} tagName={selection.tag} onClose={() => onSelect(null)} />
      </Suspense>
    );
  } else if (selection.type === 'workflow-run') {
    content = (
      <Suspense fallback={<><MobileViewerTitle title={`Run ${selection.runId}`} /><ViewerLoading /></>}>
        <WorkflowRunViewer key={`${repositoryId}:${selection.runId}`} repositoryId={repositoryId} runId={selection.runId} jobId={selection.jobId ?? null} />
      </Suspense>
    );
  } else if (selection.type === 'file' && /\.pdf$/i.test(selection.path)) {
    content = <Suspense fallback={<ViewerLoading />}>
      <PdfFileViewer key={`${repositoryId}:${selection.path}`} repositoryId={repositoryId} path={selection.path} revision={revision} />
    </Suspense>;
  } else if (error) {
    content = <div className="viewer-message text-destructive">{error}</div>;
  } else if (!data) {
    content = <div className="viewer-message"><Spinner className="view-spinner" /> <ShimmeringText text="Loading…" /></div>;
  } else if (data.type === 'image') {
    content = (
      <Suspense fallback={<ViewerLoading />}>
        <ImageFileViewer key={`${data.value.path}:${data.value.mtimeMs}`} image={data.value} />
      </Suspense>
    );
  } else if (data.type === 'commit-files') {
    const commitSelection = selection.type === 'commit' ? selection : null;
    content = null;
    pierreContent = commitSelection && (
      <CommitDiffViewer
        key={commitSelection.oid}
        contentKey={data.docKey}
        repositoryId={repositoryId}
        selection={commitSelection}
        commit={commits.find((item) => item.oid === commitSelection.oid)}
        value={{ files: data.value }}
        readsFileVersions={readsFileVersions}
        diffView={diffView}
        themeType={themeType}
        wrapLines={wrapLines}
        canUndo={!readOnly && !undoBlocked}
        githubRepository={githubRepository}
        onUndo={onUndoCommit}
        onSelect={onSelect}
        onOpenFile={onOpenFile}
        onDiffViewChange={onDiffViewChange}
        onWrapLinesChange={onWrapLinesChange}
      />
    );
  } else if (data.type !== 'diff' && data.value.binary) {
    content = <div className="viewer-message">Binary file · {formatBytes(data.value.size)}</div>;
  } else if (data.type === 'file' && data.value.tooLarge && !allowLarge) {
    content = (
      <div className="viewer-message flex-col gap-3">
        <p>The file is {formatBytes(data.value.size)}. Preview is limited to protect performance.</p>
        <Button variant="outline" onClick={() => setAllowLarge(true)}>Load preview</Button>
      </div>
    );
  } else if (data.type === 'file' && data.value.tooLarge) {
    content = <div className="viewer-message text-destructive">The file exceeds the built-in editor&apos;s 8 MB safety limit.</div>;
  } else if (data.type === 'conflict' && data.value.tooLarge) {
    content = <div className="viewer-message text-destructive">The conflicted file exceeds the viewer&apos;s safe limit. Open it in an external editor to resolve it.</div>;
  } else if (data.type === 'conflict') {
    content = null;
    pierreContent = (
      <Suspense fallback={<ViewerLoading />}>
        <PierreDiffViewer
          kind="conflict"
          contentKey={data.docKey}
          file={data.value}
          themeType={themeType}
          overflow={overflow}
          onUpdate={onUpdateConflict}
          onResolve={onResolveConflict}
        />
      </Suspense>
    );
  } else if (data.type === 'file' && isMarkdownPath(data.value.path)) {
    const file = data.value;
    content = (
      <Suspense fallback={<ViewerLoading />}>
        <MarkdownFileViewer
          repositoryId={repositoryId}
          key={fileMountKey(file)}
          file={file}
          initialContent={draftContent(file)}
          revision={revision}
          themeType={themeType}
          wrapLines={wrapLines}
          readOnly={readOnly || file.tooLarge}
          onOpenFile={openMarkdownLink}
          anchor={htmlAnchor?.repositoryId === repositoryId && htmlAnchor.path === file.path ? htmlAnchor : null}
          onDirtyChange={handleFileDirtyChange}
          onDraftChange={reportDraft(file)}
          onSave={saveFile}
        />
      </Suspense>
    );
  } else if (data.type === 'file' && isSvgPath(data.value.path)) {
    const file = data.value;
    content = (
      <Suspense fallback={<ViewerLoading />}>
        <SvgFileViewer
          key={fileMountKey(file)}
          file={file}
          initialContent={draftContent(file)}
          themeType={themeType}
          wrapLines={wrapLines}
          readOnly={readOnly || file.tooLarge}
          onDirtyChange={handleFileDirtyChange}
          onDraftChange={reportDraft(file)}
          onSave={saveFile}
        />
      </Suspense>
    );
  } else if (data.type === 'file' && isHtmlPath(data.value.path)) {
    const file = data.value;
    content = (
      <Suspense fallback={<ViewerLoading />}>
        <HtmlFileViewer
          repositoryId={repositoryId}
          anchor={htmlAnchor?.repositoryId === repositoryId && htmlAnchor.path === file.path ? htmlAnchor : null}
          onNavigate={navigateHtml}
          key={fileMountKey(file)}
          file={file}
          initialContent={draftContent(file)}
          themeType={themeType}
          wrapLines={wrapLines}
          readOnly={readOnly || file.tooLarge}
          onDirtyChange={handleFileDirtyChange}
          onDraftChange={reportDraft(file)}
          onSave={saveFile}
        />
      </Suspense>
    );
  } else if (data.type === 'file') {
    const file = data.value;
    sourceCode = true;
    content = (
      <Suspense fallback={<ViewerLoading />}>
        <EditableFileViewer
          key={fileMountKey(file)}
          file={file}
          initialContent={draftContent(file)}
          themeType={themeType}
          wrapLines={wrapLines}
          readOnly={readOnly}
          onDirtyChange={handleFileDirtyChange}
          onDraftChange={reportDraft(file)}
          onSave={saveFile}
        />
      </Suspense>
    );
  } else if (data.type === 'diff') {
    const commitSelection = selection.type === 'commit-file' ? selection : null;
    content = null;
    pierreContent = commitSelection ? (
      <CommitDiffViewer
        key={commitSelection.oid}
        contentKey={data.docKey}
        repositoryId={repositoryId}
        selection={commitSelection}
        commit={commits.find((item) => item.oid === commitSelection.oid)}
        value={{ diff: data.value }}
        readDiffVersions={versionsRequest ? readDiffVersions : undefined}
        readsFileVersions={readsFileVersions}
        diffView={diffView}
        themeType={themeType}
        wrapLines={wrapLines}
        canUndo={!readOnly && !undoBlocked}
        githubRepository={githubRepository}
        onUndo={onUndoCommit}
        onSelect={onSelect}
        onOpenFile={onOpenFile}
        onDiffViewChange={onDiffViewChange}
        onWrapLinesChange={onWrapLinesChange}
      />
    ) : (
      <div className="standalone-diff-viewer">
        {data.value.patch ? <Suspense fallback={<ViewerLoading />}>
          <PierreDiffViewer
            kind="diff"
            contentKey={data.docKey}
            value={data.value}
            diffView={diffView}
            themeType={themeType}
            wrapLines={wrapLines}
            compact
            onDiffViewChange={onDiffViewChange}
            onWrapLinesChange={onWrapLinesChange}
            onClose={() => onSelect(null)}
            readFileVersions={versionsRequest ? readDiffVersions : undefined}
          />
        </Suspense> : data.value.emptyReason === 'stat-only' && selection.type === 'diff' && selection.kind === 'unstaged' && onClearStatOnly
          ? <StatOnlyChange path={selection.path} readOnly={readOnly} onClear={onClearStatOnly} />
          : <div className="viewer-message">No differences to show.</div>}
      </div>
    );
  } else {
    content = <div className="viewer-message">This file cannot be edited.</div>;
  }

  // What a phone's top bar shows while this document loads, and once it has. A file's comes from App, which has its tabs and actions.
  const bar = selection?.type === 'diff' ? (
    <MobileDiffBar
      path={selection.path}
      kind={selection.kind}
      diff={data?.docKey === docKey && data.type === 'diff' ? data.value : null}
      wrapLines={wrapLines}
      readOnly={readOnly}
      onOpenFile={onOpenFile}
      onWrapLinesChange={onWrapLinesChange}
      onDiscard={onDiscardDiff}
    />
  ) : selection?.type === 'commit' || selection?.type === 'commit-file' ? (
    <MobileCommitBar
      oid={selection.oid}
      path={selection.type === 'commit-file' ? selection.path : undefined}
      commit={commits.find((item) => item.oid === selection.oid)}
      canUndo={!readOnly && !undoBlocked}
      githubRepository={githubRepository}
      onUndo={onUndoCommit}
      onOpenPullRequest={(number) => onSelect({ type: 'pull-request', number })}
    />
  ) : selection?.type === 'conflict' ? <MobileViewerTitle title={selection.path.split('/').pop()} subtitle="Conflict" /> : null;
  const body = (
    <>
      {bar}
      {pierreContent ?? <ContentFade key={data ? data.docKey : docKey} className="viewer-transition" animate={!sourceCode}>{content}</ContentFade>}
      {reloading && <span className="viewer-reloading" aria-hidden="true"><Spinner className="view-spinner" /></span>}
    </>
  );
  if (data?.type !== 'file') return body;
  return (
    <Suspense fallback={<ViewerLoading />}>
      <PierreEditBoundary enabled>{body}</PierreEditBoundary>
    </Suspense>
  );
}

type CommitSelection = Extract<NonNullable<ViewerSelection>, { type: 'commit' | 'commit-file' }>;

function CommitDiffViewer({ contentKey, repositoryId, selection, commit, value, readDiffVersions, readsFileVersions, diffView, themeType, wrapLines, canUndo, githubRepository, onUndo, onSelect, onOpenFile, onDiffViewChange, onWrapLinesChange }: {
  contentKey: string; repositoryId: string; selection: CommitSelection; commit: CommitInfo | undefined;
  /** A whole commit's files, or the diff of the one file picked from it. */
  value: { files: CommitFile[] } | { diff: DiffResult };
  /** Both versions of the one file picked, read whole. */
  readDiffVersions?: FileVersionsReader | undefined;
  /** The server reads files whole, so the commit's diffs are highlighted in context. */
  readsFileVersions: boolean;
  diffView: DiffViewPreference; themeType: ThemePreference; wrapLines: boolean; canUndo: boolean; githubRepository: string | null | undefined;
  onUndo: ((commit: CommitInfo) => void) | undefined; onSelect(selection: ViewerSelection): void; onOpenFile(path: string): void;
  onDiffViewChange(value: DiffViewPreference): void; onWrapLinesChange(value: boolean): void;
}) {
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const phone = useMobileChrome() !== null;
  const header = (
    <CommitDiffHeader
      oid={selection.oid}
      commit={commit}
      fallbackSubject={'subject' in selection ? selection.subject : ''}
      canUndo={canUndo}
      githubRepository={githubRepository}
      toolsRef={setTools}
      phone={phone}
      onUndo={onUndo}
      onClose={() => onSelect(null)}
    />
  );
  const description = <CommitMessage body={commit?.body ?? ''} />;
  // A phone's top bar already names the commit, so everything else scrolls away with the diffs.
  const message = phone ? <>{header}{description}</> : description;
  const { oid } = selection;
  // Each file's diff is read when it unfolds, under the key that opening the file on its own uses too.
  const readFile = useCallback((file: CommitFile, signal: AbortSignal) => immutableDiff(
    commitFileDiffKey(repositoryId, oid, file.path, file.oldPath),
    () => opentig.diff.getCommitFile(repositoryId, oid, file.path, file.oldPath ?? undefined),
    signal,
  ), [oid, repositoryId]);
  const readAll = useCallback((signal: AbortSignal) => immutableDiff(commitDiffKey(repositoryId, oid), () => opentig.diff.getCommit(repositoryId, oid), signal), [oid, repositoryId]);
  const keepFileDiff = useCallback((file: CommitFile, diff: DiffResult) => keepImmutableDiff(commitFileDiffKey(repositoryId, oid, file.path, file.oldPath), diff), [oid, repositoryId]);
  const readFileVersions = useCallback((file: CommitFile, signal: AbortSignal, maxBytes: number) => withSignal(signal, () => opentig.diff.getFileVersions(
    { kind: 'commit', repositoryId, oid, path: file.path, ...(file.oldPath ? { oldPath: file.oldPath } : {}) },
    maxBytes,
  )), [oid, repositoryId]);
  const hasChanges = 'files' in value ? value.files.length > 0 : Boolean(value.diff.patch);
  return (
    <div className="commit-diff-viewer">
      {!phone && header}
      {hasChanges ? <Suspense fallback={<ViewerLoading />}>
        {'files' in value ? (
          <PierreDiffViewer
            kind="commit-files"
            contentKey={contentKey}
            files={value.files}
            viewedKey={`commit:${selection.oid}`}
            diffView={diffView}
            themeType={themeType}
            wrapLines={wrapLines}
            commitLayout={{ tools, lead: message, listFiles: true }}
            readFile={readFile}
            readAll={readAll}
            keepFileDiff={keepFileDiff}
            readFileVersions={readsFileVersions ? readFileVersions : undefined}
            onDiffViewChange={onDiffViewChange}
            onWrapLinesChange={onWrapLinesChange}
            onOpenFile={onOpenFile}
          />
        ) : (
          <PierreDiffViewer
            kind="diff"
            contentKey={contentKey}
            value={value.diff}
            diffView={diffView}
            themeType={themeType}
            wrapLines={wrapLines}
            commitLayout={{ tools, lead: message, listFiles: false }}
            readFileVersions={readDiffVersions}
            scopeControl={<Button type="button" variant="ghost" size="xs" onClick={() => onSelect({ type: 'commit', oid: selection.oid, subject: commit?.subject ?? selection.oid.slice(0, 8) })}>All files</Button>}
            onDiffViewChange={onDiffViewChange}
            onWrapLinesChange={onWrapLinesChange}
            onOpenFile={onOpenFile}
          />
        )}
      </Suspense> : <div className="commit-diff-empty">
        {message}
        <div className="viewer-message">{selection.type === 'commit' && commit?.parentCount && commit.parentCount > 1 ? 'This merge commit has no changes of its own.' : 'No differences to show.'}</div>
      </div>}
    </div>
  );
}

function CommitDiffHeader({ oid, commit, fallbackSubject, canUndo, githubRepository, toolsRef, phone, onUndo, onClose }: {
  oid: string; commit: CommitInfo | undefined; fallbackSubject: string; canUndo: boolean; githubRepository: string | null | undefined;
  toolsRef(element: HTMLElement | null): void; phone: boolean; onUndo: ((commit: CommitInfo) => void) | undefined; onClose(): void;
}) {
  const date = commit?.date;
  const githubUrl = commitGitHubUrl(githubRepository, oid, commit);
  return (
    <header className="commit-diff-header">
      <div className="commit-diff-heading">
        <h2><LinkedText text={commit?.subject || fallbackSubject || '(no subject)'} /></h2>
        <div className="commit-diff-meta">
          {!phone && <code>{commit?.shortOid ?? oid.slice(0, 7)}</code>}
          {commit?.author && <>
            {!phone && <span aria-hidden="true">·</span>}
            <Tooltip disabled={!commit.email}>
              <TooltipTrigger render={<span />}>{commit.author}</TooltipTrigger>
              <TooltipContent>{commit.email}</TooltipContent>
            </Tooltip>
          </>}
          {date && Number.isFinite(new Date(date).getTime()) && <>
            <span aria-hidden="true">·</span>
            <Tooltip>
              <TooltipTrigger render={<time dateTime={date} />}>{formatDateTime(date)}</TooltipTrigger>
              <TooltipContent>{formatDateTime(date, { seconds: true })}</TooltipContent>
            </Tooltip>
          </>}
          {commit?.parentCount && commit.parentCount > 1 ? <><span aria-hidden="true">·</span><span>Merge commit, own files compared with first parent</span></> : null}
          {commit?.upstreamState === 'local-only' && <><span aria-hidden="true">·</span><span className="commit-local-label">Not published</span></>}
        </div>
      </div>
      <div ref={toolsRef} className="commit-diff-tools" />
      {!phone && <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" className="commit-diff-more" aria-label="More commit actions" />}><IconDots /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={() => void copyCommitHash(oid)}>Copy full hash</DropdownMenuItem>
          {githubUrl && <DropdownMenuItem onClick={() => openExternalUrl(githubUrl)}>Open on GitHub</DropdownMenuItem>}
          {commit && onUndo && canUndo && canUndoCommit(commit) && <DropdownMenuItem onClick={() => onUndo(commit)}>Undo commit…</DropdownMenuItem>}
          <DropdownMenuItem onClick={onClose}>Close</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </header>
  );
}

/** A long message starts folded to three lines, so the diffs come first. */
function CommitMessage({ body }: { body: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!body) return null;
  const long = body.length > 240 || body.split('\n').length > 3;
  return (
    <div className="commit-diff-description-wrap">
      <p className={`commit-diff-description ${long && !expanded ? 'collapsed' : ''}`}><LinkedText text={body} /></p>
      {long && (
        <button type="button" className="commit-description-toggle" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
          {expanded ? 'Show less' : 'Show full description'}
        </button>
      )}
    </div>
  );
}

function documentKey(repositoryId: string, selection: ViewerSelection): string {
  if (!selection) return `${repositoryId}:empty`;
  if (selection.type === 'pull-request') return `${repositoryId}:pull:${selection.number}`;
  if (selection.type === 'release') return `${repositoryId}:release:${selection.tag}`;
  if (selection.type === 'workflow-run') return `${repositoryId}:workflow-run:${selection.runId}`;
  if (selection.type === 'commit') return `${repositoryId}:commit:${selection.oid}`;
  if (selection.type === 'commit-file') return `${repositoryId}:commit-file:${selection.oid}:${selection.oldPath ?? ''}:${selection.path}`;
  if (selection.type === 'diff') return `${repositoryId}:diff:${selection.kind}:${selection.path}`;
  return `${repositoryId}:${selection.type}:${selection.path}`;
}

function ViewerLoading() {
  return <div className="viewer-message"><Spinner className="view-spinner" /> <ShimmeringText text="Loading viewer…" /></div>;
}

function EmptyViewer() {
  return useContext(EmptyViewerContext);
}

function formatBytes(bytes: number): string {
  if (!bytes) return 'unknown size';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Memoized: it redraws when what it shows changes, not on every change of the app around it. */
export default memo(Viewer);
