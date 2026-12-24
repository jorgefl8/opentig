// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReleaseSummary } from '@shared/contracts';
import type { GitHubRepositoryAccount } from '@shared/github-accounts';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ReleasesTools, ReleasesView } from './ReleasesView';

const api = vi.hoisted(() => ({ listReleases: vi.fn(), createRelease: vi.fn(), checkReleaseTag: vi.fn(), repositoryAccount: vi.fn() }));
const browser = vi.hoisted(() => ({ openExternalUrl: vi.fn() }));
vi.mock('@/lib/browser-capabilities', async (original) => ({ ...await original<object>(), openExternalUrl: browser.openExternalUrl }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/opentig-api', () => ({ opentig: { github: api } }));
vi.mock('sileo', () => ({ sileo: toast }));
vi.mock('@/components/ui/dialog', async (importOriginal) => ({
  ...await importOriginal<object>(),
  Dialog: ({ children }: { children: ReactNode }) => children,
  DialogPopup: ({ children }: { children: ReactNode }) => createElement('div', { role: 'dialog' }, children),
  DialogTitle: ({ children }: { children: ReactNode }) => createElement('h2', null, children),
  DialogDescription: ({ children }: { children: ReactNode }) => createElement('p', null, children),
}));

const release = (overrides: Partial<ReleaseSummary>): ReleaseSummary => ({ tagName: 'v1', name: 'One', isDraft: false, isPrerelease: false, isLatest: false, isImmutable: false, createdAt: '2026-01-01T00:00:00Z', publishedAt: '2026-01-01T00:00:00Z', ...overrides });
const onSelect = vi.fn();
const onOpenGitHubSettings = vi.fn();
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  api.repositoryAccount.mockResolvedValue({ state: 'ready', login: 'sample', revision: 3 });
  client = new QueryClient({ defaultOptions: { queries: { networkMode: 'always', retry: false, gcTime: 0 }, mutations: { networkMode: 'always', retry: false } } });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); client.clear(); vi.unstubAllGlobals(); vi.resetAllMocks();
});
async function settle() {
  for (let tick = 0; tick < 6; tick++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}
async function render() {
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(TooltipProvider, null,
    createElement(ReleasesTools, { repositoryId: 'repo', nameWithOwner: 'sample/demo', account: { state: 'ready', login: 'sample' } as GitHubRepositoryAccount, onOpenGitHubSettings, onSelect }),
    createElement(ReleasesView, { repositoryId: 'repo', activeTag: 'v2', onSelect })))));
  await settle();
}
async function type(selector: string, value: string) {
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
// The dialog looks the tag up once typing pauses.
async function waitForTagCheck() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
  await settle();
}
const status = () => container.querySelector('.release-tag-status')?.textContent;
const button = (label: string) => [...container.querySelectorAll('button')].find(item => item.textContent?.trim() === label);

it('labels each state, marks the active one and selects on click', async () => {
  api.listReleases.mockResolvedValue([release({ tagName: 'v3', name: 'Three', isDraft: true, publishedAt: null }), release({ tagName: 'v2', name: 'Two', isLatest: true }), release({ tagName: 'v2-rc', name: 'RC', isPrerelease: true }), release({ tagName: 'v1', name: 'One' })]);
  await render();
  const items = [...container.querySelectorAll('.pull-item')];
  // A release has no author, so its row has its own narrow first column rather than the pull request's avatar, and one line.
  expect(items.every(item => item.querySelectorAll('.pull-main.release-row > .pull-line').length === 1)).toBe(true);
  expect(items.map(item => item.querySelector('.pull-title')?.textContent)).toEqual(['Three', 'Two', 'RC', 'One']);
  expect(items.map(item => item.querySelector('.pull-age')?.textContent)).toEqual(['Draft · 01/01/2026', 'Latest · 01/01/2026', 'Pre-release · 01/01/2026', '01/01/2026']);
  expect(items.map(item => [...item.querySelector('.status-dot')!.classList].find(name => name.startsWith('tone-')))).toEqual(['tone-attention', 'tone-ready', 'tone-neutral', 'tone-neutral']);
  expect(items[1]?.classList.contains('active')).toBe(true);
  await act(async () => items[2]!.querySelector('button')!.click());
  expect(onSelect).toHaveBeenCalledWith('v2-rc');
});

it('keeps refreshing, GitHub and the account in its menu', async () => {
  api.listReleases.mockResolvedValue([]);
  await render();
  expect(api.listReleases).toHaveBeenCalledOnce();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="More release options"]')!.click());
  await settle();
  const action = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.pulls-menu-action')].find(item => item.textContent?.includes(label))!;
  await act(async () => action('Refresh releases').click());
  await settle();
  expect(api.listReleases).toHaveBeenCalledTimes(2);
  await act(async () => action('Open on GitHub').click());
  expect(browser.openExternalUrl).toHaveBeenCalledWith('https://github.com/sample/demo/releases');
  await settle();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="More release options"]')!.click());
  await settle();
  await act(async () => action('@sample').click());
  expect(onOpenGitHubSettings).toHaveBeenCalledOnce();
});

it('says when there are none', async () => {
  api.listReleases.mockResolvedValue([]);
  await render();
  expect(container.textContent).toContain('No releases yet.');
});

it('offers a retry when it cannot load', async () => {
  api.listReleases.mockRejectedValue(new Error('Rate limited'));
  await render();
  expect(container.textContent).toContain('Rate limited');
  expect(button('Retry')).toBeDefined();
});

it('creates a draft for a tag and opens it', async () => {
  api.listReleases.mockResolvedValue([]);
  api.createRelease.mockResolvedValue(undefined);
  api.checkReleaseTag.mockResolvedValue({ exists: true, hasRelease: false, defaultBranch: 'main' });
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Create a draft release"]')!.click());
  await settle();
  expect(button('Create draft')?.disabled).toBe(true);
  await type('#release-tag', ' v2.0.0 ');
  await type('#release-title', ' Two ');
  expect(status()).toContain('Checking v2.0.0');
  expect(button('Create draft')?.disabled).toBe(true);
  await waitForTagCheck();
  expect(api.checkReleaseTag).toHaveBeenCalledTimes(1);
  expect(api.checkReleaseTag).toHaveBeenCalledWith('repo', 'v2.0.0');
  expect(status()).toContain('v2.0.0 exists on GitHub');
  expect(container.querySelector('#release-target')).toBeNull();
  await act(async () => button('Create draft')!.click());
  await settle();
  expect(api.createRelease).toHaveBeenCalledWith({ repositoryId: 'repo', tagName: 'v2.0.0', title: 'Two', notes: '', generateNotes: false, prerelease: false, expectedTagExists: true, target: null, expectedAccount: { login: 'sample', revision: 3 } });
  expect(onSelect).toHaveBeenCalledWith('v2.0.0');
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});

it('leaves a new tag to GitHub, from the default branch unless another target is given', async () => {
  api.listReleases.mockResolvedValue([]);
  api.createRelease.mockResolvedValue(undefined);
  api.checkReleaseTag.mockResolvedValue({ exists: false, hasRelease: false, defaultBranch: 'main' });
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Create a draft release"]')!.click());
  await settle();
  await type('#release-tag', 'v3.0.0');
  await type('#release-title', 'Three');
  await waitForTagCheck();
  expect(status()).toContain('v3.0.0 is a new tag. GitHub creates it');
  expect(container.querySelector<HTMLInputElement>('#release-target')?.value).toBe('main');
  await type('#release-target', ' ');
  expect(button('Create draft')?.disabled).toBe(true);
  await type('#release-target', 'release/3.0');
  await act(async () => button('Create draft')!.click());
  await settle();
  expect(api.createRelease).toHaveBeenCalledWith(expect.objectContaining({ tagName: 'v3.0.0', expectedTagExists: false, target: 'release/3.0' }));
});

it('says before creating when the tag already has a release', async () => {
  api.listReleases.mockResolvedValue([]);
  api.checkReleaseTag.mockResolvedValue({ exists: true, hasRelease: true, defaultBranch: 'main' });
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Create a draft release"]')!.click());
  await settle();
  await type('#release-tag', 'v1');
  await type('#release-title', 'One');
  await waitForTagCheck();
  expect(status()).toContain('v1 already has a release');
  expect(button('Create draft')?.disabled).toBe(true);
});

it('keeps the dialog and its text when GitHub refuses', async () => {
  api.checkReleaseTag.mockResolvedValue({ exists: true, hasRelease: false, defaultBranch: 'main' });
  api.listReleases.mockResolvedValue([]);
  api.createRelease.mockRejectedValue(Object.assign(new Error('no'), { detail: { code: 'GH_PR_ACTION_NOT_ALLOWED', operation: 'gh-release-create', message: "The tag v2.0.0 doesn't exist on GitHub." } }));
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Create a draft release"]')!.click());
  await settle();
  await type('#release-tag', 'v2.0.0');
  await type('#release-title', 'Two');
  await waitForTagCheck();
  await act(async () => button('Create draft')!.click());
  await settle();
  expect(toast.error).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("doesn't exist") }));
  expect(container.querySelector<HTMLInputElement>('#release-tag')?.value).toBe('v2.0.0');
  expect(onSelect).not.toHaveBeenCalled();
});
