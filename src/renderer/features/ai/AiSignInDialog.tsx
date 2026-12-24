import { useMemo } from 'react';
import { sileo } from 'sileo';
import type { AiAccount, AiAccountHarnessId } from '@shared/contracts';
import { CliSignInDialog, type CliSignInApi } from '@/components/CliSignInDialog';
import { opentig } from '@/lib/opentig-api';
import { harnessLabel } from './harness-copy';

export function AiSignInDialog({ harness, account, onClose, onSignedIn }: {
  harness: AiAccountHarnessId;
  account: AiAccount;
  onClose(): void;
  onSignedIn(): void;
}) {
  const label = harnessLabel(harness);
  const { home } = account;
  const api = useMemo<CliSignInApi>(() => ({
    start: () => opentig.ai.startSignIn(harness, home),
    status: (id) => opentig.ai.signInStatus(id),
    cancel: (id) => opentig.ai.cancelSignIn(id),
    submitCode: (id, code) => opentig.ai.submitSignInCode(id, code),
  }), [harness, home]);
  return <CliSignInDialog
    api={api}
    title={`Sign in to ${label}`}
    description={`${label} signs in by itself and keeps the session in ${account.folder} on the computer where OpenTig runs. OpenTig never sees your password.`}
    onClose={onClose}
    onSignedIn={() => { sileo.success({ title: `Signed in to ${label}`, description: account.folder }); onSignedIn(); }}
  />;
}
