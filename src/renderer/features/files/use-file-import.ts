import { useEffect, useRef, useState } from 'react';
import { sileo } from 'sileo';
import type { ImportConflict, ImportConflictAnswer, ImportSource } from '@shared/contracts';
import { opentig } from '@/lib/opentig-api';
import { guardFileDrops, localPaths, readDroppedTree, type DroppedItem } from './dropped-files';
import type { FileImportProgress, ImportQuestion } from './FileImport';
import { cancelUpload, uploadFiles } from './upload-files';

export interface FileImportOptions {
  repository: { id: string; name: string } | null;
  /** Open files with unsaved edits at or under these paths. */
  unsavedUnder(paths: string[]): string[];
  /** Files were added to this repository, whether or not it is still the one open. */
  onImported(repositoryId: string): Promise<void>;
  onUndo(): void;
}

const items = (count: number) => `${count} ${count === 1 ? 'item' : 'items'}`;

/** Adds what is dropped into Files from outside the app: copied on this computer, or uploaded from a browser. */
export function useFileImport({ repository, unsavedUnder, onImported, onUndo }: FileImportOptions) {
  const [question, setQuestion] = useState<ImportQuestion | null>(null);
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState<FileImportProgress | null>(null);
  /** The drop being added, if any: one at a time. */
  const running = useRef<AbortController | null>(null);

  useEffect(() => guardFileDrops(window), []);

  const importFiles = async (dropped: DroppedItem[], targetDirectory: string): Promise<void> => {
    if (!repository || dropped.length === 0) return;
    if (running.current) {
      sileo.info({ title: 'Wait for the files being added', description: 'Then drop these again.' });
      return;
    }
    const repositoryId = repository.id;
    const folder = targetDirectory || repository.name;
    const abort = new AbortController();
    running.current = abort;
    const finish = () => {
      if (running.current !== abort) return;
      running.current = null;
      setProgress(null);
    };
    const ask = (conflicts: ImportConflict[], total: number) => new Promise<ImportConflictAnswer | null>((resolve) => {
      setQuestion({
        folder, conflicts, others: total > conflicts.length,
        answer: (choice) => { setAsking(false); resolve(choice && { choice, names: conflicts.map((conflict) => conflict.name) }); },
      });
      setAsking(true);
    });
    /** Null when the user leaves the drop, or must save a file first. */
    const settle = async (conflicts: ImportConflict[], total: number): Promise<ImportConflictAnswer | null> => {
      const answer = await ask(conflicts, total);
      if (answer?.choice !== 'replace') return answer;
      const unsaved = unsavedUnder(answer.names.map((name) => targetDirectory ? `${targetDirectory}/${name}` : name));
      if (unsaved.length === 0) return answer;
      sileo.info({ title: 'Save open files before replacing them', description: unsaved.join(', ') });
      return null;
    };
    let uploadId: string | null = null;
    try {
      const paths = localPaths(dropped);
      let answer: ImportConflictAnswer | null = null;
      // Asked before anything is sent, so a long upload isn't for nothing.
      const conflicts = await opentig.repository.importConflicts(repositoryId, targetDirectory, dropped.map((item) => item.name));
      if (conflicts.length > 0) {
        answer = await settle(conflicts, dropped.length);
        if (!answer) return;
      }
      const skipped = new Set(answer?.choice === 'skip' ? answer.names : []);
      const wanted = dropped.map((item, index) => ({ item, index })).filter(({ item }) => !skipped.has(item.name));
      let source: ImportSource;
      if (paths) source = { paths: wanted.map(({ index }) => paths[index]!) };
      else {
        const show = (percent: number | null) => setProgress({ label: `Adding ${items(wanted.length)} to ${folder}`, percent, cancel: () => abort.abort() });
        show(null);
        const tree = await readDroppedTree(wanted.map(({ item }) => item));
        abort.signal.throwIfAborted();
        uploadId = await uploadFiles(repositoryId, tree, {
          signal: abort.signal,
          onProgress: (sent) => show(tree.bytes === 0 ? null : Math.min(100, Math.round(sent / tree.bytes * 100))),
        });
        source = { uploadId };
      }
      setProgress({ label: `Adding ${items(wanted.length)} to ${folder}`, percent: null, cancel: null });
      let result = await opentig.repository.importEntries(repositoryId, targetDirectory, source, answer);
      // Something took one of the names meanwhile.
      while (result.status === 'conflict') {
        setProgress(null);
        answer = await settle(result.conflicts, wanted.length);
        if (!answer) return;
        result = await opentig.repository.importEntries(repositoryId, targetDirectory, source, answer);
      }
      uploadId = null;
      // The next drop needn't wait for the lists to be read again.
      finish();
      await onImported(repositoryId);
      if (result.created.length === 0) return;
      sileo.success({
        title: `${items(result.created.length)} added`,
        description: result.onlyInTrash ? `${folder}. What was replaced is in the Trash.` : folder,
        button: { title: 'Undo', onClick: onUndo },
      });
    } catch (reason) {
      if (abort.signal.aborted) return;
      // Part of a drop may have reached its place.
      void onImported(repositoryId).catch(() => undefined);
      sileo.error({ title: 'Could not add the files', description: reason instanceof Error ? reason.message : 'Try again.', duration: 10_000 });
    } finally {
      if (uploadId) cancelUpload(uploadId);
      finish();
    }
  };

  return { importFiles, progress, question, asking };
}
