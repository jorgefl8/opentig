import { useRef, useState } from 'react';
import type { FileTreeEntry } from '@shared/git-types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { parentDirectory } from './file-tree';

export interface NameDialogState {
  mode: 'rename' | 'new-file' | 'new-folder';
  entry: FileTreeEntry;
}

type EntryKind = 'file' | 'directory';

interface NameDialogProps {
  onClose(): void;
  /** Both answer null when done, or what went wrong. */
  onRename(entry: FileTreeEntry, newName: string): Promise<string | null>;
  onCreate(targetDirectory: string, name: string, kind: EntryKind): Promise<string | null>;
}

/** Each opening starts afresh. */
export function NameDialog({ state, ...props }: NameDialogProps & { state: NameDialogState | null }) {
  return state && <OpenNameDialog key={`${state.mode}:${state.entry.path}`} state={state} {...props} />;
}

function OpenNameDialog({ state, onClose, onRename, onCreate }: NameDialogProps & { state: NameDialogState }) {
  const [name, setName] = useState(state.mode === 'rename' ? state.entry.name : '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const stemSelected = useRef(false);

  const isRename = state.mode === 'rename';
  const kind: EntryKind = state.mode === 'new-folder' ? 'directory' : 'file';
  const destination = state.entry.type === 'directory' ? state.entry.path : parentDirectory(state.entry.path);
  const title = isRename ? 'Rename' : kind === 'directory' ? 'New folder' : 'New file';
  const trimmed = name.trim();
  const canSubmit = trimmed.length > 0 && !/[\\/]/.test(trimmed) && !(isRename && trimmed === state.entry.name);

  const submit = async () => {
    if (!canSubmit || saving) return;
    setSaving(true);
    const problem = await (isRename ? onRename(state.entry, trimmed) : onCreate(destination, trimmed, kind));
    setSaving(false);
    if (problem) setError(problem);
    else onClose();
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !saving) onClose(); }}>
      <DialogPopup size="small" locked={saving}>
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {isRename
              ? <>Enter a new name for <code>{state.entry.name}</code>.</>
              : <>Create a new {kind === 'directory' ? 'folder' : 'file'} in <code>{destination || 'the repository root'}</code>.</>}
          </DialogDescription>
          </DialogHeader>
          <DialogBody>
          <input
            autoFocus
            className="field-input"
            value={name}
            maxLength={255}
            placeholder={isRename ? 'New name' : kind === 'directory' ? 'Folder name' : 'File name'}
            aria-invalid={error !== null || undefined}
            readOnly={saving}
            onChange={(event) => { setName(event.target.value); setError(null); }}
            onFocus={(event) => {
              // Only as it opens: focus that comes back later would select over what is being typed.
              if (!isRename || stemSelected.current) return;
              stemSelected.current = true;
              const dot = state.entry.name.lastIndexOf('.');
              event.target.setSelectionRange(0, dot > 0 ? dot : state.entry.name.length);
            }}
          />
          <DialogError>{error}</DialogError>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!canSubmit || saving}>{saving && <Spinner />}{isRename ? 'Rename' : 'Create'}</Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
