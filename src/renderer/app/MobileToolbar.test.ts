// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RepositoryStatus } from '@shared/git-types';
import type { PullRequestSummary } from '@shared/contracts';
import type { ToolbarProps } from './Toolbar';
import { MobileToolbar, type MobileContext } from './MobileToolbar';

vi.mock('@/components/MobileSheet', () => ({ MobileSheet: ({ open, leading, children }: { open: boolean; leading?: ReactNode; children: ReactNode }) => open ? createElement('section', null, leading, children) : null }));
vi.mock('@/features/settings/UpdateSettings', () => ({ DesktopUpdateIndicator: () => null }));
const initialStatus: RepositoryStatus = {
  branch: 'main', oid: 'abc', upstream: 'origin/main', ahead: 0, behind: 0, insertions: 0, deletions: 0,
  detached: false, unborn: false, operation: null, readOnly: false, changes: [], stagedCount: 0, unstagedCount: 0,
};
let root: Root;
let container: HTMLDivElement;
const pull = vi.fn(); const push = vi.fn(); const settings = vi.fn(); const back = vi.fn();
let context: MobileContext = 'branch';
const refs = vi.fn();
async function render(status: RepositoryStatus | null, syncBusy = false, branchPullRequest: PullRequestSummary | null = null, pendingRepositoryName: string | null = null, overrides: Partial<ToolbarProps> = {}) {
  const props = { repository: { repositoryName: 'sample' }, status, branchPullRequest, worktrees: [], branches: [], onPull: pull, onPush: push, onSettingsOpen: settings, repositoryLoadPhase: pendingRepositoryName ? 'opening' : null, ...overrides } as unknown as ToolbarProps;
  await act(async () => root.render(createElement(MobileToolbar, { props, repositoryControl: null, repositoryIcon: null, branchControl: createElement('i', { className: 'branch-control' }), worktreeControl: createElement('i', { className: 'worktree-control' }), pendingRepositoryName, loadIndicator: null, context, onContext: () => {}, onManageProjects: () => {}, onManageRefs: refs, syncBusy })));
}
const action = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('.mobile-switch-actions button')].find((button) => (button.getAttribute('aria-label') ?? button.textContent) === label);
const branchButton = () => container.querySelector('.mobile-context-branch')!;
const pill = () => container.querySelector<HTMLButtonElement>('.mobile-sync-pill');
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  context = 'branch';
  refs.mockClear(); pull.mockClear(); push.mockClear(); settings.mockClear(); back.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it('keeps pushing at hand only while the bar offers to pull', async () => {
  await render({ ...initialStatus, ahead: 2 });
  expect(action('Push 2 commits')).toBeUndefined();
  await render({ ...initialStatus, behind: 3, ahead: 2 });
  await act(async () => action('Push 2 commits')!.click());
  expect(push).toHaveBeenCalledOnce();
  await render({ ...initialStatus, behind: 3, ahead: 2 }, true);
  expect([action('Push 2 commits')!.disabled, pill()!.disabled]).toEqual([true, true]);
});

it('offers no sync where it would be refused', async () => {
  for (const blocked of [{ readOnly: true }, { detached: true }, { unborn: true }]) {
    await render({ ...initialStatus, behind: 3, ahead: 2, ...blocked });
    expect(pill()).toBeNull();
    expect(action('Push 2 commits')).toBeUndefined();
  }
  await render(null);
  expect(pill()).toBeNull();
});

it('shows one sync pill in the bar, pulling before pushing', async () => {
  await render(initialStatus);
  expect(pill()).toBeNull();
  await render({ ...initialStatus, upstream: null });
  expect(pill()!.getAttribute('aria-label')).toBe('Publish branch');
  // Its colour says which way: amber for what isn't on the remote yet, blue for what's coming in.
  expect(pill()!.dataset.sync).toBe('publish');
  await act(async () => pill()!.click());
  expect(push).toHaveBeenCalledOnce();
  await render({ ...initialStatus, ahead: 2 });
  expect(pill()!.textContent).toBe('2');
  expect(pill()!.getAttribute('aria-label')).toBe('Push 2 commits');
  expect(pill()!.dataset.sync).toBe('push');
  await render({ ...initialStatus, behind: 3, ahead: 2 });
  expect(pill()!.textContent).toBe('3');
  expect(pill()!.getAttribute('aria-label')).toBe('Pull 3 commits');
  expect(pill()!.dataset.sync).toBe('pull');
  await act(async () => pill()!.click());
  expect(pull).toHaveBeenCalledOnce();
  expect(push).toHaveBeenCalledOnce();
});

it('goes from the branches to the worktrees and back, or straight to managing them when there is one', async () => {
  await render(initialStatus);
  await act(async () => action('Worktrees')!.click());
  expect(refs).toHaveBeenCalledExactlyOnceWith('worktrees');
  await render(initialStatus, false, null, null, { worktrees: [{ path: 'a' }, { path: 'b' }] } as unknown as Partial<ToolbarProps>);
  await act(async () => action('Worktrees')!.click());
  expect(refs).toHaveBeenCalledOnce();
  expect(container.querySelector('.worktree-control')).not.toBeNull();
  expect(container.querySelector('.branch-control')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Back to branches"]')!.click());
  expect(container.querySelector('.branch-control')).not.toBeNull();
});

it('becomes a back arrow with slots for the viewer, and moves focus to the arrow', async () => {
  const setTitleHost = vi.fn(); const setActionsHost = vi.fn();
  await render(initialStatus, false, null, null, { mobileViewer: { onBack: back, setTitleHost, setActionsHost } });
  const arrow = container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!;
  expect(document.activeElement).toBe(arrow);
  expect(setTitleHost).toHaveBeenCalledWith(expect.any(HTMLElement));
  expect(setActionsHost).toHaveBeenCalledWith(expect.any(HTMLElement));
  expect(container.querySelector('.mobile-context')).toBeNull();
  expect(container.querySelector('.mobile-sync-pill')).toBeNull();
  await act(async () => arrow.click());
  expect(back).toHaveBeenCalledOnce();
});

it('labels merged PRs in the branch sheet with the merge icon', async () => {
  await render(initialStatus, false, { number: 12, state: 'MERGED' } as PullRequestSummary);
  const row = container.querySelector<HTMLButtonElement>('.mobile-branch-pr')!;
  expect(row.textContent).toBe('View merged pull request #12');
  expect(row.querySelector('.tabler-icon-git-merge')).not.toBeNull();
  await render(initialStatus, false, { number: 13, state: 'OPEN' } as PullRequestSummary);
  expect(container.querySelector('.mobile-branch-pr')?.textContent).toBe('Open pull request #13');
  expect(branchButton().querySelector('small')?.textContent).toBe('#13');
  expect(branchButton().getAttribute('aria-label')).toBe('Branch: main, pull request #13');
});

it('says under the branch name that the branch PR is merged and has moved on, and offers the next one', async () => {
  const create = vi.fn();
  const merged = { number: 12, state: 'MERGED' } as PullRequestSummary;
  await render(initialStatus, false, merged, null, { branchPullRequestNewCommits: 0, onCreatePullRequest: create });
  expect(branchButton().querySelector('small')?.textContent).toBe('#12 Merged');
  expect(branchButton().getAttribute('aria-label')).toBe('Branch: main, pull request #12 Merged');
  expect(action('Create pull request')).toBeUndefined();
  await render(initialStatus, false, merged, null, { branchPullRequestNewCommits: 2, onCreatePullRequest: create });
  expect(branchButton().querySelector('small')?.textContent).toBe('#12 Merged +2 new');
  expect(branchButton().getAttribute('aria-label')).toBe('Branch: main, pull request #12 Merged, 2 new');
  await act(async () => action('Create pull request')!.click());
  expect(create).toHaveBeenCalledOnce();
});

it('names the repository being opened and does not report a detached HEAD before its status loads', async () => {
  await render(null, false, null, 'todor');
  const repository = container.querySelector('.mobile-context-repository')!;
  expect(repository.textContent).toBe('Opening todor…');
  expect(branchButton().textContent).toBe('Loading…');
  await render(initialStatus);
  expect(repository.textContent).toBe('sample');
  expect(branchButton().textContent).toBe('main');
});
