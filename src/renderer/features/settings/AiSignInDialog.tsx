import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { IconExternalLink } from '@tabler/icons-react';
import { sileo } from 'sileo';
import type { AiAccount, AiAccountHarnessId, AiSignIn } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Dialog, DialogBody, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { Spinner } from '@/components/ui/spinner';
import { harnessLabel } from '@/features/ai/harness-copy';
import { opentig } from '@/lib/opentig-api';

const CHECK_EVERY_MS = 1_500;
const isActive = (state: AiSignIn['state'] | undefined) => state === 'starting' || state === 'waiting' || state === 'checking';

/** Signs in with the CLI's own command, run by the server: the provider's page can be opened on any device. */
export function AiSignInDialog({ harness, account, onClose, onSignedIn }: {
  harness: AiAccountHarnessId;
  account: AiAccount;
  onClose(): void;
  onSignedIn(): void;
}) {
  const label = harnessLabel(harness);
  const [code, setCode] = useState('');
  const running = useRef<string | null>(null);
  const closed = useRef(false);
  const start = useMutation({
    mutationFn: () => opentig.ai.startSignIn(harness, account.home),
    onSuccess: (signIn) => {
      running.current = signIn.id;
      // Closed while it was starting.
      if (closed.current) void opentig.ai.cancelSignIn(signIn.id).catch(() => undefined);
    },
  });
  const id = start.data?.id;
  const followed = useQuery({
    queryKey: ['ai', 'sign-in', id],
    queryFn: () => opentig.ai.signInStatus(id!),
    enabled: id !== undefined,
    refetchInterval: (query) => isActive(query.state.data?.state ?? 'starting') && !query.state.error ? CHECK_EVERY_MS : false,
    refetchIntervalInBackground: true,
    gcTime: 0,
  });
  const submit = useMutation({ mutationFn: () => opentig.ai.submitSignInCode(id!, code.trim()), onSuccess: () => { setCode(''); void followed.refetch(); } });
  const signIn = followed.data ?? start.data;
  const failure = start.error ?? followed.error ?? submit.error;

  const { mutate: begin } = start;
  useEffect(() => {
    closed.current = false;
    begin();
    return () => {
      closed.current = true;
      if (running.current) void opentig.ai.cancelSignIn(running.current).catch(() => undefined);
    };
  }, [begin]);
  const succeeded = signIn?.state === 'succeeded';
  const finish = useRef(() => undefined as void);
  useEffect(() => {
    finish.current = () => {
      sileo.success({ title: `Signed in to ${label}`, description: account.folder });
      onSignedIn();
      onClose();
    };
  });
  useEffect(() => { if (succeeded) finish.current(); }, [succeeded]);

  const ended = failure || signIn && !isActive(signIn.state) && !succeeded;
  const message = failure ? failure instanceof Error ? failure.message : 'Could not sign in.'
    : signIn?.state === 'expired' ? 'The sign-in expired. Start again to get a new link.'
      : signIn?.message ?? 'The sign-in was cancelled.';
  const again = () => { setCode(''); submit.reset(); running.current = null; begin(); };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPopup size="form">
        <DialogHeader>
          <DialogTitle>Sign in to {label}</DialogTitle>
          <DialogDescription>
            {label} signs in by itself and keeps the session in {account.folder} on the computer where OpenTig runs. OpenTig never sees your password.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {ended ? <DialogError>{message}</DialogError>
            : !signIn?.url ? <p className="ai-sign-in-wait" role="status"><Spinner /><ShimmeringText text={signIn?.state === 'checking' ? 'Checking the code…' : 'Getting the sign-in link…'} /></p>
              : <>
                <ol className="ai-sign-in-steps">
                  <li>
                    <span>Open the page on any device and sign in with the account you want here.</span>
                    <span className="ai-sign-in-action">
                      <Button size="sm" nativeButton={false} render={<a href={signIn.url} target="_blank" rel="noopener noreferrer" />}><IconExternalLink /> Open sign-in page</Button>
                      <CopyButton value={signIn.url} label="Copy link" />
                    </span>
                  </li>
                  {signIn.code && <li>
                    <span>Enter or confirm this code there.</span>
                    <span className="ai-sign-in-action"><code className="ai-sign-in-code">{signIn.code}</code><CopyButton value={signIn.code} label="Copy code" /></span>
                  </li>}
                  {signIn.needsCode && <li>
                    <label htmlFor="ai-sign-in-code">If the page gives you a code, paste it here.</label>
                    <form className="ai-sign-in-action" onSubmit={(event) => { event.preventDefault(); if (code.trim() && !submit.isPending) submit.mutate(); }}>
                      <input id="ai-sign-in-code" className="field-input" value={code} onChange={(event) => setCode(event.target.value)} maxLength={4096} autoComplete="off" spellCheck={false} disabled={signIn.state === 'checking'} />
                      <Button type="submit" size="sm" disabled={!code.trim() || submit.isPending || signIn.state === 'checking'}>Continue</Button>
                    </form>
                  </li>}
                </ol>
                <p className="ai-sign-in-wait" role="status"><Spinner /><ShimmeringText text={signIn.state === 'checking' ? 'Checking the code…' : 'Waiting for you to finish there…'} /></p>
              </>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{ended ? 'Close' : 'Cancel'}</Button>
          {ended && <Button onClick={again}>Start again</Button>}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
