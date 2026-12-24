import { sileo } from 'sileo';
import { CliSignInDialog, type CliSignInApi } from '@/components/CliSignInDialog';
import { opentig } from '@/lib/opentig-api';

const API: CliSignInApi = {
  start: () => opentig.github.startSignIn(),
  status: (id) => opentig.github.signInStatus(id),
  cancel: (id) => opentig.github.cancelSignIn(id),
};

/** Connects the first GitHub account. Others are added in Settings, where which one each repository uses is chosen. */
export function GitHubSignInDialog({ onClose, onSignedIn }: { onClose(): void; onSignedIn(): void }) {
  return <CliSignInDialog
    api={API}
    title="Connect GitHub"
    description="GitHub CLI signs in by itself and keeps the session on the computer where OpenTig runs. OpenTig never sees your password."
    onClose={onClose}
    onSignedIn={() => { sileo.success({ title: 'GitHub connected' }); onSignedIn(); }}
  />;
}
