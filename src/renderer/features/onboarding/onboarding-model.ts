import type { CommitAuthorship } from '@shared/commit-authorship';
import type { AiHarnessStatus } from '@shared/contracts';

/** Git falls back to an identity guessed from the host name, which remotes reject. */
export function needsIdentity(authorship: CommitAuthorship): boolean {
  return !authorship.author || !authorship.committer || authorship.source === 'unset' || authorship.source === 'inferred';
}

/** Joins a folder name using the separator the server path already uses. */
export function joinFolder(parent: string, name: string): string {
  const separator = parent.includes('\\') && !parent.includes('/') ? '\\' : '/';
  return parent.replace(/[\\/]+$/, '') + separator + name;
}

/** What an assistant needs before it can draft; `set-up` is what only Settings can solve. */
export type AssistantStep = 'ready' | 'sign-in' | 'install' | 'set-up';

export function assistantStep(status: AiHarnessStatus | undefined, canSignIn: boolean): AssistantStep {
  if (!status) return 'install';
  if (status.installationStatus === 'not-executable' || status.installationStatus === 'incompatible' || status.installationStatus === 'inspection-failed') return 'set-up';
  if (!status.installed) return 'install';
  if (status.authStatus === 'unauthenticated') return canSignIn ? 'sign-in' : 'set-up';
  return status.availability === 'error' ? 'set-up' : 'ready';
}
