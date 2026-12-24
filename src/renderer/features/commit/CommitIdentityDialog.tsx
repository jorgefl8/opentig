import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RepositoryInfo } from '@shared/contracts';
import type { CommitAuthorship } from '@shared/commit-authorship';
import { gitIdentityInputSchema } from '@shared/onboarding';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { opentig } from '@/lib/opentig-api';
import { queryKeys } from '@/lib/query-client';

/** Asked by the first commit that Git has no name and email for; saving them makes that commit. */
export function CommitIdentityDialog({ repository, authorship, onClose, onSaved }: {
  repository: RepositoryInfo;
  authorship: CommitAuthorship;
  onClose(): void;
  onSaved(): void;
}) {
  const client = useQueryClient();
  // Git's guess carries the computer's name as the email, which no host knows the author by.
  const [name, setName] = useState(authorship.author?.name ?? '');
  const [email, setEmail] = useState(authorship.source === 'inferred' ? '' : authorship.author?.email ?? '');
  const [everywhere, setEverywhere] = useState(authorship.source === 'unset' || authorship.source === 'inferred' || !authorship.editable);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const identity = gitIdentityInputSchema.safeParse({ name, email });

  const save = async () => {
    if (!identity.success || saving) return;
    setSaving(true); setError(null);
    try {
      if (everywhere) await opentig.app.setGlobalGitIdentity(identity.data);
      else await opentig.commits.setAuthorship(repository.id, { ...identity.data, expectedRevision: authorship.revision });
      await client.invalidateQueries({ queryKey: queryKeys.commitAuthorship(repository.id) });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your name and email.');
      setSaving(false);
    }
  };
  return <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
    <DialogPopup size="form" locked={saving}>
      <DialogHeader>
        <DialogTitle>Who signs your commits?</DialogTitle>
        <DialogDescription>Git adds this name and email to every commit.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form id="commit-identity-form" className="commit-identity" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label htmlFor="commit-identity-name">Name</label>
          <input id="commit-identity-name" className="field-input" value={name} maxLength={120} autoComplete="name" required onChange={(event) => setName(event.target.value)} />
          <label htmlFor="commit-identity-email">Email</label>
          <input id="commit-identity-email" className="field-input" type="email" placeholder="you@example.com" value={email} maxLength={254} autoComplete="email" required onChange={(event) => setEmail(event.target.value)} />
          <fieldset className="commit-identity-scope">
            <legend className="sr-only">Use it in</legend>
            <label><input type="radio" name="commit-identity-scope" checked={everywhere} onChange={() => setEverywhere(true)} /><span>All repositories</span></label>
            <label><input type="radio" name="commit-identity-scope" checked={!everywhere} disabled={!authorship.editable} onChange={() => setEverywhere(false)} /><span>Only {repository.repositoryName}</span></label>
          </fieldset>
          {authorship.blockers.map((blocker) => <p key={blocker} className="settings-note">{blocker}</p>)}
        </form>
        <DialogError>{error}</DialogError>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button type="submit" form="commit-identity-form" disabled={saving || !identity.success}>{saving && <Spinner />}Save and commit</Button>
      </DialogFooter>
    </DialogPopup>
  </Dialog>;
}
