import { useEffect, useMemo, useState } from 'react';
import { File, UnresolvedFile, Virtualizer } from '@pierre/diffs/react';
import type { MergeConflictRegion, MergeConflictResolution } from '@pierre/diffs/react';
import type { DiffResult, DiffViewPreference, FileResult, FileVersionsResult, ThemePreference } from '@shared/contracts';
import { useCodeMetrics } from './code-metrics';
import type { FileVersionsReader } from './whole-file-diff';
import { Button } from '@/components/ui/button';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { CommitFilesWorkspace, DiffWorkspace, type DiffCommitLayout } from './DiffWorkspace';
import type { CommitFile } from '@shared/git-types';
import { OPENTIG_CODE_THEMES } from './diffThemes';
import { fileHighlightKey } from './highlight-cache-key';
import { VIEWER_SCROLLBAR_CSS } from './patch-utils';
import { PierreWorkerPool } from './PierreWorkerPool';
import { resolvePierreLanguage } from './pierreLanguages';
import {
  applyConflictDraft, createConflictDraft, markConflictDraftPersisted, reconcileConflictDraft,
} from './conflict-draft';
import { ContentFade } from '@/components/Reveal';

type PierreDiffViewerProps =
  | {
      kind: 'diff';
      contentKey: string;
      value: DiffResult;
      diffView: DiffViewPreference;
      themeType: ThemePreference;
      wrapLines: boolean;
      initiallyCollapsed?: boolean;
      compact?: boolean;
      scopeControl?: React.ReactNode;
      commitLayout?: DiffCommitLayout;
      onDiffViewChange?(value: DiffViewPreference): void;
      onWrapLinesChange?(value: boolean): void;
      onClose?(): void;
      onOpenFile?(path: string): void;
      /** Both versions of the diff's file, read whole to highlight it in context. */
      readFileVersions?: FileVersionsReader | undefined;
    }
  | {
      kind: 'commit-files';
      contentKey: string;
      files: readonly CommitFile[];
      viewedKey: string;
      diffView: DiffViewPreference;
      themeType: ThemePreference;
      wrapLines: boolean;
      commitLayout: DiffCommitLayout;
      readFile(file: CommitFile, signal: AbortSignal): Promise<DiffResult>;
      readAll(signal: AbortSignal): Promise<DiffResult>;
      keepFileDiff(file: CommitFile, diff: DiffResult): void;
      readFileVersions?: ((file: CommitFile, signal: AbortSignal, maxBytes: number) => Promise<FileVersionsResult>) | undefined;
      onDiffViewChange?(value: DiffViewPreference): void;
      onWrapLinesChange?(value: boolean): void;
      onOpenFile?(path: string): void;
    }
  | {
      kind: 'conflict';
      contentKey: string;
      file: FileResult;
      themeType: ThemePreference;
      overflow: 'scroll' | 'wrap';
      onUpdate(path: string, content: string): Promise<boolean>;
      onResolve(path: string, content: string): Promise<boolean>;
    };

export default function PierreDiffViewer(props: PierreDiffViewerProps) {
  return (
    <PierreWorkerPool>
      <ContentFade key={props.contentKey} className="viewer-transition" animate={false}>
        {props.kind === 'diff'
          ? <DiffContent {...props} />
          : props.kind === 'commit-files'
          ? <CommitFilesWorkspace {...props} />
          : (
            <ConflictViewer
              key={props.file.path}
              file={props.file}
              themeType={props.themeType}
              overflow={props.overflow}
              onUpdate={props.onUpdate}
              onResolve={props.onResolve}
            />
          )}
      </ContentFade>
    </PierreWorkerPool>
  );
}

function DiffContent({ contentKey, value, diffView, themeType, wrapLines, initiallyCollapsed, compact, scopeControl, commitLayout, onDiffViewChange, onWrapLinesChange, onClose, onOpenFile, readFileVersions }: Extract<PierreDiffViewerProps, { kind: 'diff' }>) {
  return (
    <DiffWorkspace
      key={contentKey}
      contentKey={contentKey}
      diff={value}
      diffView={diffView}
      themeType={themeType}
      wrapLines={wrapLines}
      initiallyCollapsed={initiallyCollapsed}
      compact={compact}
      scopeControl={scopeControl}
      commitLayout={commitLayout}
      onDiffViewChange={onDiffViewChange}
      onWrapLinesChange={onWrapLinesChange}
      onClose={onClose}
      onOpenFile={onOpenFile}
      readFileVersions={readFileVersions}
    />
  );
}

function ConflictViewer({ file, themeType, overflow, onUpdate, onResolve }: {
  file: FileResult;
  themeType: ThemePreference;
  overflow: 'scroll' | 'wrap';
  onUpdate(path: string, content: string): Promise<boolean>;
  onResolve(path: string, content: string): Promise<boolean>;
}) {
  const [draftState, setDraftState] = useState(() => createConflictDraft(file.content));
  const metrics = useCodeMetrics();
  const [applying, setApplying] = useState(false);
  const [saving, setSaving] = useState(false);
  const draft = draftState.draft;
  const draftRevision = draftState.revision;
  const unresolved = countConflictBlocks(draft);
  // The highlight cache outlives this viewer, so a key has to name the text it was made from.
  const cacheKey = useMemo(() => fileHighlightKey(`${file.path}\u0000${unresolved > 0 ? 'conflict' : 'resolved'}`, draft), [draft, file.path, unresolved]);

  useEffect(() => {
    setDraftState((current) => reconcileConflictDraft(current, file.content));
  }, [file.content]);

  const applyResolution = async (conflict: MergeConflictRegion, resolution: MergeConflictResolution) => {
    if (applying) return;
    setApplying(true);
    const previous = draftState;
    const next = resolveConflictContent(draft, conflict, resolution);
    setDraftState((current) => applyConflictDraft(current, next));
    try {
      if (!await onUpdate(file.path, next)) {
        setDraftState((current) => current.draft === next ? previous : current);
      } else {
        setDraftState((current) => markConflictDraftPersisted(current, next));
      }
    } finally {
      setApplying(false);
    }
  };

  const save = async () => {
    if (unresolved > 0 || saving) return;
    setSaving(true);
    try { await onResolve(file.path, draft); }
    finally { setSaving(false); }
  };

  return (
    <div className="conflict-viewer">
      <div className="conflict-viewer-toolbar">
        <div><strong>Conflict resolution</strong><span>{unresolved > 0 ? `${unresolved} ${unresolved === 1 ? 'pending block' : 'pending blocks'}` : 'All blocks are resolved'}</span></div>
        <Button size="sm" disabled={unresolved > 0 || saving} onClick={() => void save()}>{saving ? <ShimmeringText text="Saving…" /> : 'Mark as resolved'}</Button>
      </div>
      <Virtualizer className="viewer-scroll" contentClassName="viewer-content">
        {unresolved > 0 ? (
          <UnresolvedFile
            key={`${file.path}:${draftRevision}`}
            file={{ name: file.path, lang: resolvePierreLanguage(file.path), contents: draft, cacheKey }}
            disableWorkerPool={draft.length > 500_000}
            options={{ themeType, theme: OPENTIG_CODE_THEMES, diffIndicators: 'classic', overflow, mergeConflictActionsType: 'none', unsafeCSS: VIEWER_SCROLLBAR_CSS }}
            renderMergeConflictUtility={(action) => (
              <div className="conflict-actions">
                <Button size="xs" variant="outline" disabled={applying} onClick={() => void applyResolution(action.conflict, 'current')}>Accept current</Button>
                <Button size="xs" variant="outline" disabled={applying} onClick={() => void applyResolution(action.conflict, 'incoming')}>Accept incoming</Button>
                <Button size="xs" variant="outline" disabled={applying} onClick={() => void applyResolution(action.conflict, 'both')}>Accept both</Button>
              </div>
            )}
          />
        ) : (
          <File
            file={{ name: file.path, lang: resolvePierreLanguage(file.path), contents: draft, cacheKey }}
            options={{ themeType, theme: OPENTIG_CODE_THEMES, overflow, unsafeCSS: VIEWER_SCROLLBAR_CSS }}
            metrics={metrics}
          />
        )}
      </Virtualizer>
    </div>
  );
}

function countConflictBlocks(content: string): number {
  return content.split(/\r?\n/).filter((line) => /^<{7}(?: |$)/.test(line)).length;
}

function resolveConflictContent(content: string, conflict: MergeConflictRegion, resolution: MergeConflictResolution): string {
  const lines = content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const current = lines.slice(conflict.startLineIndex + 1, conflict.baseMarkerLineIndex ?? conflict.separatorLineIndex);
  const incoming = lines.slice(conflict.separatorLineIndex + 1, conflict.endLineIndex);
  const replacement = resolution === 'current' ? current : resolution === 'incoming' ? incoming : [...current, ...incoming];
  return [...lines.slice(0, conflict.startLineIndex), ...replacement, ...lines.slice(conflict.endLineIndex + 1)].join('');
}
