// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CommitAuthorship } from '@shared/commit-authorship';
import type { RepositoryInfo } from '@shared/contracts';
import type { GitHubAccountsStatus, GitHubRepositoryAccount } from '@shared/github-accounts';
import { GitHubSettings } from './GitHubSettings';

const calls = vi.hoisted(() => ({ accountsStatus: vi.fn(), repositoryAccount: vi.fn(), setRepositoryAccount: vi.fn(), setDefaultAccount: vi.fn(), setOrganizationAccount: vi.fn(), authorship: vi.fn(), setAuthorship: vi.fn(), error: vi.fn(), copy: vi.fn() }));
vi.mock('@/lib/opentig-api', () => ({ opentig: { github: calls, commits: calls, events: { onRepositoryChanged: () => () => undefined } } }));
vi.mock('sileo', () => ({ sileo: { error: calls.error, success: vi.fn() } }));
vi.mock('@/lib/browser-capabilities', () => ({ writeClipboardText: calls.copy }));
vi.mock('motion/react', async (original) => ({ ...await original<typeof import('motion/react')>(), useReducedMotion: () => true }));
const repository: RepositoryInfo = { id: 'repo', name: 'demo', repositoryName: 'demo', path: '/fixture/demo', commonDir: '/fixture/demo/.git' };
const saved: GitHubAccountsStatus = { installationStatus: 'available', version: 'gh version 2.88.0', checkedAt: '2026-10-06T10:00:00.000Z', activeLogin: 'alice',
  environment: { present: false, login: null, state: 'unknown' }, accounts: [
    { host: 'github.com', login: 'alice', active: true, state: 'authenticated', storage: 'keyring' },
    { host: 'github.com', login: 'bob', active: false, state: 'authenticated', storage: 'file' },
  ] };
const context: GitHubRepositoryAccount = { selection: { mode: 'git' }, nameWithOwner: 'organisation/demo', login: 'bob', source: 'ssh', state: 'ready', checkedAt: saved.checkedAt, revision: 1 };
const identity: CommitAuthorship = { author: { name: 'Alice Sample', email: 'alice@example.com' }, committer: { name: 'Alice Sample', email: 'alice@example.com' }, source: 'global', editable: true, blockers: [], revision: 'a'.repeat(64) };
beforeEach(() => { calls.authorship.mockResolvedValue(identity); });
// Let chained server mocks, query notifications, and React work run without sleeping for real time.
const settle = async () => { for (let hop = 0; hop < 5; hop++) await new Promise((resolve) => setTimeout(resolve, 0)); };
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

async function mount(repo: RepositoryInfo | null = repository) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement('div'); document.body.append(container);
  let root = createRoot(container);
  const render = () => root.render(createElement(QueryClientProvider, { client }, createElement(GitHubSettings, { repository: repo })));
  await act(async () => { render(); await settle(); }); await act(settle);
  return { container, client,
    switchRepository: async (next: RepositoryInfo) => { repo = next; await act(async () => { render(); await settle(); }); await act(settle); },
    reopen: async () => { await act(async () => root.unmount()); root = createRoot(container); await act(async () => { render(); await settle(); }); await act(settle); },
    close: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); },
  };
}
async function click(text: string) {
  const button = [...document.querySelectorAll('button')].find((item) => item.textContent?.includes(text));
  expect(button).toBeDefined();
  await act(async () => { button!.click(); await settle(); }); await act(settle);
}

async function scopeTab(name: 'This repository' | 'Accounts') {
  const tab = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(item => item.textContent === name);
  expect(tab).toBeDefined();
  await act(async () => { tab!.click(); await settle(); });
}

it('opens and reopens saved accounts without authentication checks and distinguishes both identities', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    expect(view.container.querySelector('.github-access-card')?.textContent).toContain('@bob');
    await scopeTab('Accounts');
    expect(view.container.querySelector('.github-cli-section')?.textContent).toContain('GitHub CLI2.88.0Available');
    expect(view.container.querySelector('.github-cli-section')?.closest('details')).toBeNull();
    expect(view.container.textContent).toContain('06/10/2026');
    await view.reopen();
    expect(calls.accountsStatus).toHaveBeenCalledExactlyOnceWith(false);
    expect(calls.repositoryAccount).toHaveBeenCalledExactlyOnceWith('repo', false);
  } finally { await view.close(); }
});

it('refreshes explicitly, retaining saved state during the check and updating the repository identity', async () => {
  let release!: (value: GitHubAccountsStatus) => void;
  calls.accountsStatus.mockResolvedValueOnce(saved).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  calls.repositoryAccount.mockResolvedValueOnce(context).mockResolvedValueOnce({ ...context, login: 'alice', source: 'global' });
  const view = await mount();
  try {
    await click('Check access');
    expect(view.container.textContent).toContain('Checking…');
    await scopeTab('Accounts');
    expect(view.container.querySelector('.github-cli-version')?.textContent).toContain('2.88.0');
    await act(async () => { release({ ...saved, checkedAt: '2026-10-07T10:00:00.000Z' }); await settle(); }); await act(settle);
    expect(calls.accountsStatus).toHaveBeenLastCalledWith(true);
    expect(calls.repositoryAccount).toHaveBeenLastCalledWith('repo', true);
    expect(view.container.textContent).toContain('07/10/2026');
    await scopeTab('This repository');
    expect(view.container.querySelector('.github-access-card')?.textContent).toContain('@alice');
  } finally { await view.close(); }
});

it('guides external login without running it and offers a voluntary global restore command', async () => {
  calls.accountsStatus.mockResolvedValueOnce(saved).mockResolvedValueOnce({ ...saved, activeLogin: 'carol', accounts: [...saved.accounts,
    { host: 'github.com', login: 'carol', active: true, state: 'authenticated', storage: 'keyring' }] });
  calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    await scopeTab('Accounts'); await click('Add account');
    expect(document.body.textContent).toContain('GitHub CLI activates the account you connect');
    await click('View instructions');
    const command = document.querySelector<HTMLButtonElement>('[aria-label="Copy GitHub login command"]');
    await act(async () => command!.click());
    expect(calls.copy).toHaveBeenCalledWith('gh auth login --hostname github.com --web --skip-ssh-key');
    expect(calls.accountsStatus).toHaveBeenCalledExactlyOnceWith(false);
    await click('I have finished');
    expect(document.body.textContent).toContain('Connected accounts: @carol');
    expect(document.body.textContent).toContain('gh auth switch --hostname github.com --user alice');
    expect(calls.setRepositoryAccount).not.toHaveBeenCalled();
  } finally { await view.close(); }
});

it('keeps the previous inventory when a manual request fails', async () => {
  calls.accountsStatus.mockResolvedValueOnce(saved).mockRejectedValueOnce(new Error('Disconnected'));
  calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    await click('Check access');
    await scopeTab('Accounts');
    expect(view.container.querySelector('.github-cli-version')?.textContent).toContain('2.88.0');
    expect(calls.error).toHaveBeenCalledWith(expect.objectContaining({ description: 'Disconnected' }));
  } finally { await view.close(); }
});

async function input(id: string, value: string) {
  const node = document.getElementById(id) as HTMLInputElement;
  expect(node).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('places repository and Git identities first and requires review before applying local authorship', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  calls.setAuthorship.mockResolvedValue({ ...identity, source: 'local', author: { name: 'Bob Contributor', email: 'bob@example.com' } });
  const view = await mount();
  try {
    expect(view.container.querySelector('.github-repository-heading')?.textContent).toContain('demo');
    expect(view.container.querySelector('.github-authorship-card')?.textContent).toContain('Alice Sample');
    expect(view.container.querySelector('.github-repository-heading')).toBe(view.container.querySelector('[role=tabpanel]')?.firstElementChild);
    await click('Edit authorship');
    expect(document.getElementById('commit-author-name')).toHaveProperty('value', 'Alice Sample');
    expect(calls.setAuthorship).not.toHaveBeenCalled();
    await input('commit-author-name', 'Bob Contributor'); await input('commit-author-email', 'bob@example.com');
    await click('Review changes');
    expect(document.body.textContent).toContain('New author and committer');
    expect(document.body.textContent).toContain('including commits from other Git tools');
    expect(calls.setAuthorship).not.toHaveBeenCalled();
    await click('Apply to repository');
    expect(calls.setAuthorship).toHaveBeenCalledExactlyOnceWith('repo', { name: 'Bob Contributor', email: 'bob@example.com', expectedRevision: identity.revision });
    expect(view.container.querySelector('.github-authorship-card')?.textContent).toContain('Bob Contributor');
    expect(calls.setRepositoryAccount).not.toHaveBeenCalled();
  } finally { await view.close(); }
});

it('keeps edits local to the dialog until applied and cancels without writing', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    await click('Edit authorship');
    await input('commit-author-name', 'Unsaved Name');
    await click('Cancel');
    expect(calls.setAuthorship).not.toHaveBeenCalled();
    expect(view.container.querySelector('.github-authorship-card')?.textContent).toContain('Alice Sample');
  } finally { await view.close(); }
});

it('explains overrides, shows a distinct committer and disables ineffective changes', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  calls.authorship.mockResolvedValue({ ...identity, committer: { name: 'Other Committer', email: 'other@example.com' }, source: 'environment', editable: false, blockers: ['Backend environment variables override Git identity.'] });
  const view = await mount();
  try {
    expect(view.container.textContent).toContain('Committer: Other Committer');
    await click('Edit authorship');
    expect(document.getElementById('commit-author-name')).toHaveProperty('disabled', true);
    const review = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Review changes');
    expect(review).toHaveProperty('disabled', true);
    expect(document.body.textContent).toContain('Backend environment variables override Git identity.');
    expect(calls.setAuthorship).not.toHaveBeenCalled();
  } finally { await view.close(); }
});

it('retains the reviewed draft after a stale identity rejection and never reports it as saved', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  calls.setAuthorship.mockRejectedValue(new Error('Git settings changed. Reopen the editor.'));
  const view = await mount();
  try {
    await click('Edit authorship'); await input('commit-author-name', 'Bob Contributor');
    await click('Review changes'); await click('Apply to repository');
    expect(document.body.textContent).toContain('Git settings changed. Reopen the editor.');
    expect(document.body.textContent).toContain('Bob Contributor');
    expect(view.container.querySelector('.github-authorship-card')?.textContent).toContain('Alice Sample');
  } finally { await view.close(); }
});

it('keeps unavailable explicit accounts visible instead of displaying another identity', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  calls.repositoryAccount.mockResolvedValue({ ...context, selection: { mode: 'account', login: 'missing', host: 'github.com' }, state: 'error', login: 'missing', message: 'The selected account is not saved in gh.' });
  const view = await mount();
  try {
    expect(view.container.querySelector('.github-access-card')?.textContent).toContain('@missing');
    expect(view.container.textContent).toContain('The selected account is not saved in gh.');
    await scopeTab('Accounts');
    expect(view.container.querySelector('.github-accounts-list')?.textContent).toContain('@alice');
  } finally { await view.close(); }
});

it('requires an open repository for identity editing and keeps global accounts available', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  const view = await mount(null);
  try {
    expect(view.container.querySelector('[role=tab][data-disabled]')?.textContent).toBe('This repository');
    expect(view.container.querySelector('.github-repository-heading')).toBeNull();
    expect(view.container.textContent).not.toContain('Edit authorship');
    expect(calls.authorship).not.toHaveBeenCalled();
    expect(calls.repositoryAccount).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain('@alice');
  } finally { await view.close(); }
});


it('keeps the login instructions open when adding an account fails', async () => {
  calls.accountsStatus.mockResolvedValueOnce(saved).mockRejectedValueOnce(new Error('offline'));
  calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    await scopeTab('Accounts'); await click('Add account'); await click('View instructions'); await click('I have finished');
    expect(document.body.textContent).toContain('I have finished');
    expect(document.body.textContent).not.toContain('Newly detected accounts');
    expect(calls.setRepositoryAccount).not.toHaveBeenCalled();
    expect(calls.error).toHaveBeenCalled();
  } finally { await view.close(); }
});

it('never puts a late check from repository A into repository B', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  let resolve!: (value: GitHubRepositoryAccount) => void;
  calls.repositoryAccount.mockImplementation((id: string, force: boolean) => force
    ? new Promise(done => { resolve = done; }) : Promise.resolve({ ...context, login: id === 'repo' ? 'alice' : 'bob' }));
  const view = await mount();
  try {
    await click('Check access');
    await view.switchRepository({ ...repository, id: 'second', name: 'second' });
    await act(async () => { resolve({ ...context, login: 'alice' }); await settle(); }); await act(settle);
    expect(view.container.querySelector('.github-access-card')?.textContent).toContain('@bob');
  } finally { await view.close(); }
});

it('switches between the default, a repository account and Git’s own credentials with one control', async () => {
  calls.accountsStatus.mockResolvedValue({ ...saved, defaultLogin: 'alice' });
  let selected: GitHubRepositoryAccount = { ...context, selection: { mode: 'default' }, login: 'alice', source: 'default' };
  calls.repositoryAccount.mockImplementation(() => Promise.resolve(selected));
  calls.setRepositoryAccount.mockImplementation((_id, choice) => { selected = { ...selected, selection: choice }; return Promise.resolve(selected); });
  const view = await mount();
  try {
    expect(view.container.querySelector('button[aria-label="GitHub account for this repository"]')?.textContent).toContain('Default · @alice');
    expect(view.container.textContent).toContain('Follows the default account.');
    expect(view.container.querySelector('[aria-label="Git authentication"]')).toBeNull();
    await choosePicker('GitHub account for this repository', '@bob');
    expect(calls.setRepositoryAccount).toHaveBeenLastCalledWith('repo', { mode: 'account', host: 'github.com', login: 'bob' }, 1);
    expect(view.container.textContent).toContain('Kept for this repository when the default account changes.');
    await choosePicker('GitHub account for this repository', 'Git’s own credentials');
    expect(calls.setRepositoryAccount).toHaveBeenLastCalledWith('repo', { mode: 'git' }, 1);
    await choosePicker('GitHub account for this repository', 'Default · @alice');
    expect(calls.setRepositoryAccount).toHaveBeenLastCalledWith('repo', { mode: 'default' }, 1);
    expect(calls.setDefaultAccount).not.toHaveBeenCalled();
    expect(calls.setAuthorship).not.toHaveBeenCalled();
  } finally { await view.close(); }
});

it('explains an account chosen automatically because the default has no access', async () => {
  calls.accountsStatus.mockResolvedValue({ ...saved, defaultLogin: 'alice' });
  calls.repositoryAccount.mockResolvedValue({ ...context, selection: { mode: 'account', host: 'github.com', login: 'bob', detected: true }, source: 'detected' });
  const view = await mount();
  try {
    expect(view.container.querySelector('button[aria-label="GitHub account for this repository"]')?.textContent).toContain('@bob · chosen automatically');
    expect(view.container.textContent).toContain('the default account @alice has no access to this repository');
  } finally { await view.close(); }
});

it('preserves the authorship draft when account inventory and authorship queries refresh', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    await click('Edit authorship'); await input('commit-author-name', 'Unsaved local draft');
    await act(async () => {
      view.client.setQueryData(['repository', 'repo', 'commit-authorship'], { ...identity, author: { name: 'Refreshed name', email: 'refresh@example.com' } });
      await view.client.invalidateQueries({ queryKey: ['github', 'accounts'] });
    });
    expect(document.querySelector<HTMLInputElement>('#commit-author-name')?.value).toBe('Unsaved local draft');
    expect(calls.setAuthorship).not.toHaveBeenCalled();
    await click('Cancel');
  } finally { await view.close(); }
});

it('keeps technical details collapsed while showing the destination and external Git identity', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  const publication = { id: 'review', repositoryId: 'repo', branch: 'feature/demo', oid: 'a'.repeat(40), targetRef: 'refs/heads/feature/demo', remote: 'fork', urls: ['https://github.com/alice/demo.git'], remotes: ['fork', 'upstream'], mode: 'external', login: null };
  calls.repositoryAccount.mockResolvedValue({ ...context, access: {
    publication, identity: { state: 'ok' }, api: { state: 'ok' }, read: { state: 'external' }, write: { state: 'unchecked' }, checkedAt: saved.checkedAt,
    lastOperation: { operation: 'fetch', url: publication.urls[0], login: null, at: saved.checkedAt, ok: true },
  } });
  const view = await mount();
  try {
    expect(view.container.querySelector('.github-repository-destination')?.textContent).toContain('alice/demo · HTTPS');
    expect(view.container.querySelector('.github-repository-destination')?.textContent).not.toContain('Git account');
    expect(view.container.querySelector('.github-repository-destination')?.textContent).not.toContain('@bob');
    expect(view.container.querySelector('.github-access-grid')).toBeNull();
    expect(view.container.querySelector('.github-authentication-details')).toHaveProperty('open', false);
    expect(view.container.querySelector('.github-authentication-details summary')?.textContent).toBe('Advanced · Git');
    expect(view.client.getQueryData(['repository', 'repo', 'push-context'])).toBeUndefined();
    await act(async () => { view.container.querySelector<HTMLElement>('.github-authentication-details summary')!.click(); });
    expect(view.container.querySelector('.github-authentication-details')).toHaveProperty('open', true);
    expect(view.container.textContent).not.toContain(publication.urls[0]);
    await click('Copy diagnostics');
    expect(calls.copy).toHaveBeenCalledWith(expect.stringContaining('https://github.com/alice/demo.git'));
    await scopeTab('Accounts');
    expect(view.container.querySelector('.github-saved-accounts')).toBeNull();
  } finally { await view.close(); }
});

it('exposes actionable failures without requiring users to open diagnostics', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  calls.repositoryAccount.mockResolvedValue({ ...context, access: {
    publication: { id: 'review', repositoryId: 'repo', branch: 'main', oid: 'a'.repeat(40), targetRef: 'refs/heads/main', remote: 'origin', urls: ['https://github.com/org/demo.git'], remotes: ['origin'], mode: 'managed', login: 'bob' },
    identity: { state: 'expired', message: 'Reconnect @bob or choose another account.' }, api: { state: 'unchecked' }, read: { state: 'unchecked' }, write: { state: 'unchecked' }, checkedAt: saved.checkedAt,
    lastOperation: { operation: 'fetch', url: 'https://github.com/org/demo.git', login: 'bob', at: saved.checkedAt, ok: false, message: 'Authentication failed for that destination.' },
  } });
  const view = await mount();
  try {
    await click('Reconnect account');
    expect(document.body.textContent).toContain('Reconnect @bob');
    await click('View instructions');
    await click('I have finished');
    expect(document.body.textContent).toContain('Check the updated accounts');
    expect(calls.error).not.toHaveBeenCalled();
    await click('Done');
    expect(view.container.querySelector('.github-access-summary')?.textContent).toContain('Reconnect');
    expect([...view.container.querySelectorAll('[role=status]')].some(node => !node.closest('details') && node.textContent?.includes('Reconnect @bob'))).toBe(true);
    expect([...view.container.querySelectorAll('[role=status]')].some(node => !node.closest('details') && node.textContent?.includes('Last fetch failed'))).toBe(true);
    expect([...view.container.querySelectorAll('[role=status]')].some(node => !node.closest('details') && node.textContent?.includes('Authentication failed'))).toBe(true);
    expect(view.container.querySelector('.github-authentication-details')).toHaveProperty('open', false);
    expect(view.container.querySelector('.github-diagnostics-action')?.closest('details')).toBe(view.container.querySelector('.github-authentication-details'));
    expect([...view.container.querySelectorAll('button')].find(node => node.textContent === 'Check access')).toHaveProperty('disabled', false);
  } finally { await view.close(); }
});

async function choosePicker(label: string, option: string) {
  await act(async () => { document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click(); await settle(); });
  const node = [...document.querySelectorAll<HTMLElement>('[role=option]')].find(item => item.textContent?.includes(option));
  expect(node).toBeDefined();
  await act(async () => { node!.click(); await settle(); }); await act(settle);
}
it('sets the default account from Accounts without changing repository accounts', async () => {
  calls.accountsStatus.mockResolvedValue({ ...saved, defaultLogin: 'alice', repositoryAccounts: [{ repositoryId: 'repo', name: 'demo', login: 'alice', source: 'default' }] });
  calls.repositoryAccount.mockResolvedValue(context);
  calls.setDefaultAccount.mockResolvedValue({ ...saved, defaultLogin: 'bob' });
  const view = await mount();
  try {
    await scopeTab('Accounts');
    const rows = [...view.container.querySelectorAll('.github-account-row')];
    expect(rows[0]?.textContent).toContain('Default');
    expect(rows[0]?.textContent).toContain('Used by 1 repository');
    expect(view.container.textContent).not.toContain('Suggested');
    await click('Make default');
    expect(calls.setDefaultAccount).toHaveBeenCalledWith('bob');
    expect(calls.setRepositoryAccount).not.toHaveBeenCalled();
    expect(view.container.querySelector('button[aria-label="Default account"]')?.textContent).toContain('@bob');
  } finally { await view.close(); }
});

const organizations = (login: string | null) => [{ owner: 'organisation', login, repositories: 2 }];
it('offers the account just chosen to the whole organization, which the repository then follows', async () => {
  const chosen: GitHubRepositoryAccount = { ...context, selection: { mode: 'account', host: 'github.com', login: 'bob' }, login: 'bob', source: 'repository', inherited: { login: 'alice', source: 'default' } };
  const followed: GitHubRepositoryAccount = { ...chosen, selection: { mode: 'default' }, source: 'organization', inherited: { login: 'bob', source: 'organization' }, revision: 2 };
  calls.accountsStatus.mockResolvedValue({ ...saved, defaultLogin: 'alice', organizations: organizations(null) });
  calls.repositoryAccount.mockResolvedValueOnce(chosen).mockResolvedValue(followed);
  calls.setOrganizationAccount.mockResolvedValue({ ...saved, defaultLogin: 'alice', organizations: organizations('bob') });
  calls.setRepositoryAccount.mockResolvedValue(followed);
  const view = await mount();
  try {
    await click('Use @bob for all of organisation');
    expect(calls.setOrganizationAccount).toHaveBeenCalledWith('organisation', 'bob');
    expect(calls.setRepositoryAccount).toHaveBeenCalledWith('repo', { mode: 'default' }, 1);
    expect(view.container.querySelector('button[aria-label="GitHub account for this repository"]')?.textContent).toContain('Organization · @bob');
    expect(view.container.textContent).not.toContain('for all of organisation');
  } finally { await view.close(); }
});
it('sets and removes the account of an organization from Accounts', async () => {
  calls.accountsStatus.mockResolvedValue({ ...saved, defaultLogin: 'alice', organizations: organizations(null) });
  calls.setOrganizationAccount.mockImplementation(async (_owner: string, login: string | null) => ({ ...saved, defaultLogin: 'alice', organizations: organizations(login) }));
  const view = await mount(null);
  try {
    await choosePicker('Account for organisation', '@bob');
    expect(calls.setOrganizationAccount).toHaveBeenLastCalledWith('organisation', 'bob');
    expect(view.container.querySelector('button[aria-label="Account for organisation"]')?.textContent).toContain('@bob');
    await choosePicker('Account for organisation', 'Not set');
    expect(calls.setOrganizationAccount).toHaveBeenLastCalledWith('organisation', null);
  } finally { await view.close(); }
});
it('leaves organizations out with a single account and none chosen', async () => {
  calls.accountsStatus.mockResolvedValue({ ...saved, accounts: saved.accounts.slice(0, 1), defaultLogin: 'alice', organizations: organizations(null) });
  const view = await mount(null);
  try { expect(view.container.textContent).not.toContain('Accounts by organization'); }
  finally { await view.close(); }
});

const externalAccess = {
  publication: { id: 'review', repositoryId: 'repo', branch: 'main', oid: 'a'.repeat(40), targetRef: 'refs/heads/main', remote: 'origin', urls: ['https://github.com/org/demo.git'], remotes: ['origin'], mode: 'external' as const, login: null },
  identity: { state: 'ok' as const }, api: { state: 'ok' as const }, read: { state: 'external' as const }, write: { state: 'ok' as const }, checkedAt: saved.checkedAt,
};

it('uses a newly selected account for HTTPS Git and PRs without changing the default or authorship', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  let selected: GitHubRepositoryAccount = { ...context, access: externalAccess };
  calls.repositoryAccount.mockImplementation(() => Promise.resolve(selected));
  calls.setRepositoryAccount.mockImplementation((_id, selection) => {
    selected = { ...selected, selection, login: selection.login, access: { ...externalAccess,
      publication: { ...externalAccess.publication, mode: 'managed', login: selection.login } } };
    return Promise.resolve(selected);
  });
  const view = await mount();
  try {
    expect(calls.setRepositoryAccount).not.toHaveBeenCalled();
    await choosePicker('GitHub account for this repository', '@alice');
    expect(calls.setRepositoryAccount).toHaveBeenCalledWith('repo', { mode: 'account', host: 'github.com', login: 'alice' }, 1);
    expect(view.container.querySelector('.github-repository-destination')?.textContent).toContain('Fetch and push@alice');
    expect(calls.setDefaultAccount).not.toHaveBeenCalled();
    expect(calls.setAuthorship).not.toHaveBeenCalled();
  } finally { await view.close(); }
});

it('names the account whose write permission was checked in diagnostics', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  let selected: GitHubRepositoryAccount = { ...context, selection: { mode: 'account', host: 'github.com', login: 'alice' }, login: 'alice', source: 'repository', access: externalAccess };
  calls.repositoryAccount.mockImplementation(() => Promise.resolve(selected));
  calls.setRepositoryAccount.mockImplementation((_id, selection) => { selected = { ...selected, selection, login: selection.login }; return Promise.resolve(selected); });
  const view = await mount();
  try {
    await click('Copy diagnostics');
    expect(calls.copy).toHaveBeenLastCalledWith(expect.stringContaining('Write permission (@alice)'));
    await choosePicker('GitHub account for this repository', '@bob');
    await click('Copy diagnostics');
    expect(calls.copy).toHaveBeenLastCalledWith(expect.stringContaining('Write permission (@bob)'));
  } finally { await view.close(); }
});

it('keeps SSH authentication external when choosing a GitHub account', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  const ssh = { ...externalAccess, publication: { ...externalAccess.publication, urls: ['git@github.com:org/demo.git'] } };
  let selected: GitHubRepositoryAccount = { ...context, access: ssh };
  calls.repositoryAccount.mockImplementation(() => Promise.resolve(selected));
  calls.setRepositoryAccount.mockImplementation((_id, selection) => { selected = { ...selected, selection, login: selection.login }; return Promise.resolve(selected); });
  const view = await mount();
  try {
    await choosePicker('GitHub account for this repository', '@alice');
    expect(calls.setRepositoryAccount).toHaveBeenCalledWith('repo', { mode: 'account', host: 'github.com', login: 'alice' }, 1);
    expect(view.container.querySelector('.github-repository-destination')?.textContent).toContain('isn’t GitHub HTTPS, so Git uses its own credentials or SSH key');
  } finally { await view.close(); }
});

it('separates repository controls from instance-wide controls and labels their scope', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    expect(view.container.querySelector('[role=tab][data-active]')?.textContent).toBe('This repository');
    expect(view.container.textContent).toContain('Saved on the server for this repository, its worktrees and all connected clients.');
    expect(view.container.querySelector('button[aria-label="Global default account"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Add account');
    await click('Manage accounts');
    expect(view.container.querySelector('[role=tab][data-active]')?.textContent).toBe('Accounts');
    expect(view.container.textContent).toContain('Shared by all clients connected to this instance.');
    expect(view.container.querySelector('button[aria-label="GitHub account for this repository"]')).toBeNull();
    expect(view.container.textContent).not.toContain('Edit authorship');
    expect(view.container.textContent).toContain('Add account');
    expect(calls.setRepositoryAccount).not.toHaveBeenCalled();
  } finally { await view.close(); }
});
it('refreshes global accounts without checking the active repository or its author', async () => {
  calls.accountsStatus.mockResolvedValue(saved); calls.repositoryAccount.mockResolvedValue(context);
  const view = await mount();
  try {
    await scopeTab('Accounts'); await click('Refresh accounts');
    expect(calls.accountsStatus).toHaveBeenLastCalledWith(true);
    expect(calls.repositoryAccount).toHaveBeenCalledExactlyOnceWith(repository.id, false);
    expect(calls.authorship).toHaveBeenCalledOnce();
    expect(calls.setRepositoryAccount).not.toHaveBeenCalled();
    expect(calls.setAuthorship).not.toHaveBeenCalled();
  } finally { await view.close(); }
});
it('opens instance-wide settings directly without a repository', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  const view = await mount(null);
  try {
    expect(view.container.querySelector('[role=tab][data-active]')?.textContent).toBe('Accounts');
    expect(view.container.querySelector('[role=tab][data-disabled]')?.textContent).toBe('This repository');
    await click('Refresh accounts');
    expect(calls.repositoryAccount).not.toHaveBeenCalled();
    expect(calls.authorship).not.toHaveBeenCalled();
    expect(view.container.textContent).not.toContain('Open a repository to choose');
  } finally { await view.close(); }
});

it('shows loading instead of inventing a missing account or destination while reading the server', async () => {
  calls.accountsStatus.mockResolvedValue(saved);
  let resolve!: (value: GitHubRepositoryAccount) => void;
  calls.repositoryAccount.mockImplementation(() => new Promise<GitHubRepositoryAccount>(done => { resolve = done; }));
  const view = await mount();
  try {
    expect(view.container.textContent).toContain('Reading repository configuration…');
    expect(view.container.textContent).not.toContain('No account verified');
    expect(view.container.textContent).not.toContain('No branch');
    await act(async () => { resolve(context); await settle(); });
    expect(view.container.textContent).toContain('@bob');
    expect(view.container.textContent).not.toContain('Reading repository configuration…');
  } finally { await view.close(); }
});

it.each([
  ['managed', 'ok', 'ok', 'Access verified'],
  ['external', 'external', 'ok', 'GitHub access verified'],
  ['managed', 'unchecked', 'ok', 'Access not fully checked'],
  ['managed', 'stale', 'ok', 'Access check out of date · check again'],
  ['managed', 'ok', 'inaccessible', 'Access needs attention'],
  ['managed', 'offline', 'ok', 'Could not reach GitHub · try again'],
] as const)('shows an accurate access summary for %s credentials with read=%s and write=%s', async (mode, read, write, summary) => {
  calls.accountsStatus.mockResolvedValue(saved);
  calls.repositoryAccount.mockResolvedValue({ ...context, access: { ...externalAccess,
    publication: { ...externalAccess.publication, mode }, identity: { state: 'ok' }, api: { state: 'ok' }, read: { state: read }, write: { state: write },
  } });
  const view = await mount();
  try {
    expect(view.container.querySelector('.github-access-summary')?.textContent).toBe(summary);
    expect(view.container.querySelector('.github-access-checks details')).toBeNull();
    expect(view.container.querySelector('.github-diagnostics-action')?.closest('details')).toHaveProperty('open', false);
    if (write === 'inaccessible') expect(view.container.querySelector('.github-access-checks')?.textContent).toContain('Check the selected account and its repository permissions.');
  } finally { await view.close(); }
});


