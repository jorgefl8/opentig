import { useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject, Ref } from 'react';
import { File, Virtualizer, useVirtualizer } from '@pierre/diffs/react';
import type { EditorOptions } from '@pierre/diffs/edit';
import type { FileResult, ThemePreference, WriteFileResult } from '@shared/contracts';
import { useCodeMetrics } from './code-metrics';
import { OPENTIG_CODE_THEMES } from './diffThemes';
import { VIEWER_SCROLLBAR_CSS } from './patch-utils';
import { EditReadyContext } from './edit-ready-context';
import { FileLineTargetContext, revealSourceLine } from './file-line-target';
import { useEditorFileKey } from './editor-file-key';
import { PierreWorkerPool } from './PierreWorkerPool';
import { resolvePierreLanguage } from './pierreLanguages';
import { syncScrollFraction } from './scroll-sync';
import { buildFileEditorKeymap } from './source-editor-keymap';
import { shouldVirtualizeSourceEditor } from './source-editor-virtualization';
import { useEditableFileDraft } from './useEditableFileDraft';
import { SYNTAX_MARKER_CSS, SyntaxDiagnosticsLayer } from './SyntaxDiagnosticsLayer';
import { useSyntaxDiagnostics, useSyntaxMarkers } from './useSyntaxDiagnostics';
import { useShortcuts } from '@/app/useShortcuts';
import { Button } from '@/components/ui/button';
import { MobileMainAction } from '@/components/MobileChrome';
import { useMobileChrome } from '@/components/mobile-chrome-context';
import { mobileMainAction } from '@/lib/mobile-main-action';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { FileViewerToolbar } from './FileViewerToolbar';
import { LineBlameLayer, LineBlameToggle } from './LineBlame';
import { ColorHoverPreview } from './ColorHoverPreview';
import { ColorSwatchLayer } from './ColorSwatchLayer';
import { createColorSwatchRegistry } from './color-swatch-registry';
import './source-editor.css';

interface FileSaveControlsProps {
  dirty: boolean;
  saving: boolean;
  readOnly: boolean;
  onSave(): void;
}

export function FileSaveControls({ dirty, saving, readOnly, onSave }: FileSaveControlsProps) {
  const shortcuts = useShortcuts();
  const phone = useMobileChrome() !== null;
  if (mobileMainAction({ screen: 'file', dirty, saving }) !== 'save') return null;

  const label = readOnly ? 'Read only' : saving ? 'Saving…' : 'Save';
  if (phone) {
    return <MobileMainAction><Button className="mobile-main-action file-save-button" data-state={readOnly ? 'readonly' : saving ? 'saving' : 'dirty'} disabled={saving || readOnly} onClick={onSave}>{label}</Button></MobileMainAction>;
  }
  const ariaLabel = readOnly ? 'Read only' : saving ? 'Saving' : `Save file (${shortcuts.saveFile})`;
  return (
    <Tooltip>
      <TooltipTrigger render={
        <Button
          type="button"
          size="xs"
          className="file-save-button"
          data-state={readOnly ? 'readonly' : saving ? 'saving' : 'dirty'}
          disabled={saving || readOnly}
          onClick={onSave}
          aria-label={ariaLabel}
        />
      }>{label}</TooltipTrigger>
      <TooltipContent>{`Save file (${shortcuts.saveFile})`}</TooltipContent>
    </Tooltip>
  );
}

interface SourceCodeEditorProps {
  path: string;
  cacheKey: string;
  value: string;
  themeType: ThemePreference;
  wrapLines: boolean;
  readOnly: boolean;
  onChange(value: string): void;
  /** The saved text of a working-tree file; shows line blame against it when set. */
  lineBlameBaseline?: string | undefined;
  ref?: Ref<SourceCodeEditorHandle>;
}

/** Imperative scroll access for syncing position with the Markdown preview tab. */
export interface SourceCodeEditorHandle {
  /** Current scroll position as a 0-1 fraction of the scrollable range. */
  getScrollFraction(): number;
  /** Scroll to a 0-1 fraction of the scrollable range, via the editor's own virtualizer. */
  scrollToFraction(fraction: number): void;
}

type VirtualizerHandle = ReturnType<typeof useVirtualizer>;

/**
 * Renders inside <Virtualizer> to capture its instance for imperative scrollTo calls.
 * A layout effect (not a plain effect) so the ref is populated before ancestor
 * layout effects run in the same commit, e.g. MarkdownFileViewer's scroll restore.
 */
function VirtualizerScrollBridge({ handleRef }: { handleRef: MutableRefObject<VirtualizerHandle> }) {
  const virtualizer = useVirtualizer();
  useLayoutEffect(() => {
    handleRef.current = virtualizer;
  }, [virtualizer, handleRef]);
  return null;
}

export function SourceCodeEditor({ path, cacheKey, value, themeType, wrapLines, readOnly, onChange, lineBlameBaseline, ref }: SourceCodeEditorProps) {
  const editReady = useContext(EditReadyContext);
  const shortcuts = useShortcuts();
  // Keep the surface type stable for this mount. Crossing the threshold while
  // typing must not replace the editor DOM, caret, history, or scroll position.
  const [virtualized] = useState(() => shouldVirtualizeSourceEditor(value));
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  const virtualizerRef = useRef<VirtualizerHandle>(undefined);
  const plainScrollRef = useRef<HTMLDivElement>(null);

  const { diagnostics } = useSyntaxDiagnostics(path, value);
  const syntaxMarkers = useSyntaxMarkers(diagnostics);

  const editing = editReady && !readOnly;
  const { key: fileKey, noteEditorText } = useEditorFileKey(cacheKey, value, editing);
  const file = useMemo(() => ({ name: path, lang: resolvePierreLanguage(path), contents: value, cacheKey: fileKey }), [fileKey, path, value]);
  const options = useMemo(() => ({
    disableFileHeader: true,
    themeType,
    theme: OPENTIG_CODE_THEMES,
    overflow: wrapLines ? 'wrap' as const : 'scroll' as const,
    unsafeCSS: VIEWER_SCROLLBAR_CSS + SYNTAX_MARKER_CSS,
  }), [themeType, wrapLines]);
  // This object must stay stable: EditProvider uses its identity to retain the
  // editor instance and its undo/redo history while the surface rerenders. It is
  // only rebuilt when the find-and-replace binding itself is rebound in Settings.
  const editorOptions = useMemo<EditorOptions<'file', undefined, undefined>>(() => ({
    historyMaxEntries: 500,
    keymap: buildFileEditorKeymap(shortcuts.editorSearch),
    onAttach: syntaxMarkers.onAttach,
    onChange(event) {
      noteEditorText(event.file.contents);
      onChangeRef.current(event.file.contents);
    },
  }), [noteEditorText, shortcuts.editorSearch, syntaxMarkers.onAttach]);

  const cancelScrollSync = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelScrollSync.current?.(), []);

  const lineTarget = useContext(FileLineTargetContext);
  const revealing = lineTarget?.path === path && !lineTarget.reached ? lineTarget : null;
  useEffect(() => {
    if (!revealing) return;
    return revealSourceLine(() => {
      const root = virtualizerRef.current?.getRoot() ?? plainScrollRef.current;
      return root instanceof HTMLElement ? root : null;
    }, revealing, value.split('\n').length);
    // Only a new target moves the view: typing changes the value and must not scroll back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealing]);

  useImperativeHandle(ref, () => ({
    getScrollFraction() {
      const root = virtualizerRef.current?.getRoot() ?? plainScrollRef.current;
      if (!(root instanceof HTMLElement)) return 0;
      const max = root.scrollHeight - root.clientHeight;
      return max > 0 ? root.scrollTop / max : 0;
    },
    scrollToFraction(fraction) {
      cancelScrollSync.current?.();
      // The virtualizer mounts near-empty and grows as rows are measured and
      // syntax highlighting streams in, so a single scroll would land far short
      // of the target line. Reapply until its height settles.
      cancelScrollSync.current = syncScrollFraction({
        getScrollRange() {
          const root = virtualizerRef.current?.getRoot() ?? plainScrollRef.current;
          return root instanceof HTMLElement ? Math.max(0, root.scrollHeight - root.clientHeight) : 0;
        },
        getScrollTop() {
          const root = virtualizerRef.current?.getRoot() ?? plainScrollRef.current;
          return root instanceof HTMLElement ? root.scrollTop : 0;
        },
        getContentHeight() {
          const root = virtualizerRef.current?.getRoot() ?? plainScrollRef.current;
          return root instanceof HTMLElement ? root.scrollHeight : 0;
        },
        scrollTo(top) {
          const virtualizer = virtualizerRef.current;
          if (virtualizer && virtualizer.getRoot() instanceof HTMLElement) virtualizer.scrollTo({ top });
          else plainScrollRef.current?.scrollTo({ top });
        },
      }, fraction);
    },
  }), []);

  const metrics = useCodeMetrics();
  const [colorSwatches] = useState(createColorSwatchRegistry);
  const getEditorRoot = useCallback(() => {
    const root = virtualizerRef.current?.getRoot() ?? plainScrollRef.current;
    return root instanceof HTMLElement ? root : null;
  }, []);

  const fileSurface = (
    <>
      <ColorSwatchLayer registry={colorSwatches} language={file.lang} />
      <File
        file={file}
        options={options}
        metrics={metrics}
        editorOptions={editorOptions}
        edit={editing}
        // A short file is colored where it is drawn, so it never shows plain. A long one would hold the page: the
        // workers color it, and it can be edited once they are done.
        disableWorkerPool={editing && !virtualized}
      />
    </>
  );
  const lineBlame = lineBlameBaseline === undefined ? null
    : <LineBlameLayer path={path} text={value} savedText={lineBlameBaseline} layoutKey={`${wrapLines}:${themeType}`} editing={editing} />;

  const problems = <SyntaxDiagnosticsLayer diagnostics={diagnostics} onActivateLine={syntaxMarkers.focusLineEnd} />;

  return (
    <PierreWorkerPool>
      {virtualized ? (
      <Virtualizer className="source-code-editor" contentClassName="source-code-editor-content">
        <VirtualizerScrollBridge handleRef={virtualizerRef} />
        {fileSurface}
        {lineBlame}
        {problems}
      </Virtualizer>
      ) : (
        <div ref={plainScrollRef} className="source-code-editor">
          <div className="source-code-editor-content">
            {fileSurface}
            {lineBlame}
            {problems}
          </div>
        </div>
      )}
      <ColorHoverPreview getRoot={getEditorRoot} language={file.lang} swatches={colorSwatches} />
    </PierreWorkerPool>
  );
}

interface EditableFileViewerProps {
  file: FileResult;
  /** The draft App is holding for this path, or the file's own content. */
  initialContent: string;
  themeType: ThemePreference;
  wrapLines: boolean;
  readOnly: boolean;
  onDirtyChange(dirty: boolean): void;
  onDraftChange(content: string): void;
  onSave(path: string, content: string, expectedContent: string): Promise<WriteFileResult>;
}

const FILE_SAVE_MESSAGES = {
  conflictTitle: 'File was changed outside OpenTig',
  successTitle: 'File saved',
  errorTitle: 'Could not save file',
};

export function EditableFileViewer({ file, initialContent, themeType, wrapLines, readOnly, onDirtyChange, onDraftChange, onSave }: EditableFileViewerProps) {
  const { draft, updateDraft, dirty, saving, save } = useEditableFileDraft({
    file, initialContent, readOnly, messages: FILE_SAVE_MESSAGES, onDirtyChange, onDraftChange, onSave,
  });
  const phone = useMobileChrome() !== null;
  const saveControls = <FileSaveControls dirty={dirty} saving={saving} readOnly={readOnly} onSave={() => void save()} />;

  return (
    <div className="source-file-viewer">
      {/* On a phone Save floats, so a plain file needs no toolbar row of its own. */}
      {phone ? saveControls : <FileViewerToolbar controls={<LineBlameToggle />} end={saveControls} />}
      <div className="source-editor-scroll">
        <SourceCodeEditor
          path={file.path}
          cacheKey={file.path}
          value={draft}
          themeType={themeType}
          wrapLines={wrapLines}
          readOnly={readOnly}
          onChange={updateDraft}
          lineBlameBaseline={file.content}
        />
      </div>
    </div>
  );
}
