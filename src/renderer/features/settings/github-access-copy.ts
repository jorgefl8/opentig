import type { AccessCheck, PublicationContext, RepositoryAccess } from '@shared/repository-access';
import type { GitHubRepositoryAccount } from '@shared/github-accounts';
import { formatDateTime } from '@shared/date-format';
import { publicationDestination } from '@/features/refs/publication-context';

export const accessStateLabels: Record<AccessCheck['state'], string> = {
  unchecked: 'Not checked', ok: 'Verified', expired: 'Reconnect account', inaccessible: 'No access',
  offline: 'Offline', external: 'Not checked', stale: 'Check again',
};

export function gitHttpsAccountLabel(login: string | null): string {
  return login ? `@${login}` : 'this account';
}

export function gitHttpsModeLabel(mode: 'managed' | 'external', login: string | null): string {
  return mode === 'managed' && login ? `@${login}` : 'Git credentials · account unverified';
}

export function accountSourceLabel(source: GitHubRepositoryAccount['source']): string {
  switch (source) {
    case 'repository': return 'Chosen for this repository';
    case 'organization': return 'Chosen for its organization';
    case 'address': return 'Named by the repository’s address';
    case 'detected': return 'Chosen automatically for this repository';
    case 'default': return 'Default account';
    case 'ssh': return 'Git’s own credentials · identity verified through SSH';
    case 'environment': return 'Credentials from the backend environment';
    default: return 'Active GitHub CLI credentials';
  }
}

/** Why fetch and push don't use the repository's account although it has one. */
export function externalDestinationReason(publication: Pick<PublicationContext, 'urls' | 'embeddedCredentials'>): string {
  if (publication.embeddedCredentials) return 'This address carries a password or token, so Git uses it.';
  if (publication.urls[0]?.startsWith('https://github.com/')) return `This address names a user who isn’t connected in OpenTig, so Git uses its own credentials on ${gitCredentialsLocation()}.`;
  return `This destination isn’t GitHub HTTPS, so Git uses its own credentials or SSH key on ${gitCredentialsLocation()}.`;
}

export function gitCredentialsLocation(): string {
  return window.opentigDesktop ? 'this computer' : 'the server';
}

export function lastGitOperationLabel(operation: { operation: string; ok: boolean; login: string | null; at: string; url: string; message?: string }): string {
  const who = operation.login ? `@${operation.login}` : 'Git credentials · account unverified';
  return `${operation.operation} · ${operation.ok ? 'Succeeded' : 'Failed'} · ${who} · ${formatDateTime(operation.at, { seconds: true })}`;
}

export function repositoryAccessDebugText(access: RepositoryAccess, accountLogin?: string | null): string {
  const checks = [['Account', access.identity], ['GitHub / PRs', access.api], ['Git read', access.read], ['Write permission', access.write]] as const;
  const lines = [
    access.checkedAt ? `Last checked: ${formatDateTime(access.checkedAt, { seconds: true })}` : 'Access has not been checked.',
    `Push destination: ${publicationDestination(access.publication)}`,
    `Push URL: ${access.publication.urls.join(', ') || 'None'}`,
    `GitHub / PRs account: ${accountLogin ? `@${accountLogin}` : 'Not verified'}`,
    ...checks.map(([label, check]) => `${label}${label === 'Write permission' && accountLogin ? ` (@${accountLogin})` : ''}: ${check.state === 'ok' && label === 'Write permission' ? 'Declared by GitHub' : accessStateLabels[check.state]}${check.message ? ` — ${check.message}` : ''}`),
    `Git HTTPS: ${gitHttpsModeLabel(access.publication.mode, access.publication.login)}`,
  ];
  if (access.lastOperation) {
    lines.push(`Last Git: ${lastGitOperationLabel(access.lastOperation)}`);
    lines.push(access.lastOperation.url);
    if (access.lastOperation.message) lines.push(access.lastOperation.message);
  }
  lines.push('Write permission is declared by GitHub. Branch policies can still reject a push.');
  return lines.join('\n');
}
