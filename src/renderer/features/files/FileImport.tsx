import type { ImportConflict, ImportConflictAnswer } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';

export interface ImportQuestion {
  folder: string;
  conflicts: ImportConflict[];
  /** Whether other items would still be added if these were skipped. */
  others: boolean;
  answer(choice: ImportConflictAnswer['choice'] | null): void;
}

export interface FileImportProgress {
  label: string;
  /** Null while there is nothing to measure. */
  percent: number | null;
  /** Null once it is too late to stop. */
  cancel: (() => void) | null;
}

/** What to do with items the folder already has. The question outlives the dialog, so its words stay while it closes. */
export function ImportConflictDialog({ open, question }: { open: boolean; question: ImportQuestion | null }) {
  if (!question) return null;
  const { conflicts, folder, others } = question;
  const only = conflicts.length === 1 ? conflicts[0]! : null;
  const folders = conflicts.some((conflict) => conflict.directory);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) question.answer(null); }}>
      <DialogPopup size="small">
        <DialogHeader>
          <DialogTitle>{only ? `${only.name} already exists in ${folder}` : `${conflicts.length} items already exist in ${folder}`}</DialogTitle>
          <DialogDescription>
            Keep both adds the new {only ? 'one' : 'ones'} under another name. Replace moves the existing {only ? (only.directory ? 'folder' : 'file') : 'ones'} to the Trash{folders ? ', with everything inside' : ''}.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!only && <div className="dialog-subject dialog-paths">{conflicts.map((conflict) => conflict.directory ? `${conflict.name}/` : conflict.name).join('\n')}</div>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => question.answer(null)}>Cancel</Button>
          {others && <Button variant="ghost" onClick={() => question.answer('skip')}>Skip {only ? 'it' : 'them'}</Button>}
          <Button variant="outline" onClick={() => question.answer('replace')}>Replace</Button>
          <Button onClick={() => question.answer('keep-both')}>Keep both</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function FileImportBar({ progress }: { progress: FileImportProgress | null }) {
  if (!progress) return null;
  return (
    <div className="file-import-bar">
      <span role="status">{progress.label}{progress.percent === null ? '…' : ` · ${progress.percent}%`}</span>
      {progress.cancel && <Button variant="ghost" size="xs" onClick={progress.cancel}>Cancel</Button>}
      <progress aria-label="Files being added" max={100} {...(progress.percent === null ? {} : { value: progress.percent })} />
    </div>
  );
}
