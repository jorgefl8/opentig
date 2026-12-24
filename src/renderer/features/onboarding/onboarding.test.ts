// @vitest-environment jsdom
import { act, createElement, type FunctionComponent, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerDirectoryListing } from '@shared/contracts';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Welcome } from '@/features/repositories/Welcome';
import { CloneRepositoryDialog } from './CloneRepositoryDialog';
import { findRepositories } from './find-repositories';
import { assistantStep, joinFolder, needsIdentity } from './onboarding-model';

const api = vi.hoisted(() => ({
  app: { gitStatus: vi.fn() },
  ai: { statuses: vi.fn() },
  repository: { clone: vi.fn(), cloneStatus: vi.fn(), cancelClone: vi.fn(), browseDirectories: vi.fn(), favicon: vi.fn() },
}));
vi.mock('@/lib/opentig-api', () => ({ opentig: api }));
vi.mock('@/features/repositories/useRepositoryFavicons', () => ({ useRepositoryFavicons: () => new Map() }));

let root: Root, container: HTMLDivElement;
const text = () => document.body.textContent ?? '';
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim().startsWith(name))!;
const click = async (name: string) => { await act(async () => button(name).click()); };
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
async function input(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const render = <Props extends object>(element: (props: Props) => ReactNode, props: Props) => act(async () => root.render(createElement(TooltipProvider, null, createElement(element as FunctionComponent<Props>, props))));
const preferences = { commitMessageHarness: 'claude' } as never;
const listing = (path: string, directories: ServerDirectoryListing['directories'] = []): ServerDirectoryListing => ({ path, parentPath: null, repository: null, locations: [], directories });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  api.app.gitStatus.mockResolvedValue({ state: 'ready', platform: 'linux', version: '2.47.0' });
  api.ai.statuses.mockResolvedValue([{ id: 'claude', installed: true, authStatus: 'authenticated', availability: 'ready' }, { id: 'codex', installed: false, authStatus: 'unknown', availability: 'error' }]);
  sessionStorage.clear(); localStorage.clear();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

describe('start screen', () => {
  const props = { recent: [], preferences, onPreference: vi.fn(), onOpen: vi.fn(), onClone: vi.fn(), onFind: vi.fn(), onRecent: vi.fn(), onSettings: vi.fn() };

  const tile = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.assistant-tiles button')].find((node) => node.textContent?.startsWith(name))!;

  it('says what each assistant needs and uses the one chosen', async () => {
    api.ai.statuses.mockResolvedValue([
      { id: 'claude', installed: true, authStatus: 'authenticated', availability: 'ready' },
      { id: 'codex', installed: true, authStatus: 'authenticated', availability: 'ready' },
      { id: 'opencode', installed: true, authStatus: 'unauthenticated', availability: 'error' },
    ]);
    await render(Welcome, props); await settle();
    expect(['Claude Code', 'Codex', 'OpenCode', 'Grok Build'].map((name) => tile(name).textContent)).toEqual(['Claude CodeReady', 'CodexUse', 'OpenCodeSet up', 'Grok BuildInstall']);
    await click('Codex');
    expect(props.onPreference).toHaveBeenCalledWith({ commitMessageHarness: 'codex' });
    await click('OpenCode');
    expect(props.onSettings).toHaveBeenCalledWith('ai');
  });

  it('starts with the assistant that is ready when the one set is not on this computer', async () => {
    await render(Welcome, { ...props, preferences: { commitMessageHarness: 'codex' } as never }); await settle();
    expect(props.onPreference).toHaveBeenCalledWith({ commitMessageHarness: 'claude' });
  });

  it('keeps the assistant set when it is only failing', async () => {
    api.ai.statuses.mockResolvedValue([{ id: 'claude', installed: true, authStatus: 'authenticated', availability: 'ready' }, { id: 'codex', installed: true, authStatus: 'unknown', availability: 'error' }]);
    await render(Welcome, { ...props, preferences: { commitMessageHarness: 'codex' } as never }); await settle();
    expect(props.onPreference).not.toHaveBeenCalled();
  });

  it('leaves the assistants out for someone returning to their repositories', async () => {
    const recent = [{ id: 'r', name: 'payments', repositoryName: 'payments', path: '/p', commonDir: '/p/.git', lastOpenedAt: '2026-01-01' }] as never;
    await render(Welcome, { ...props, recent }); await settle();
    expect(document.querySelector('.assistant-tiles')).toBeNull();
    await render(Welcome, { ...props, recent, onBack: vi.fn() }); await settle();
    expect(document.querySelector('.assistant-tiles')).not.toBeNull();
  });

  it('replaces the actions with install help when Git is missing and recovers on recheck', async () => {
    api.app.gitStatus.mockResolvedValueOnce({ state: 'missing', platform: 'linux' });
    await render(Welcome, props); await settle();
    expect(text()).toContain('Git isn’t installed yet');
    expect(text()).toContain('sudo apt install git');
    expect(button('Open a folder')).toBeUndefined();
    await click('Fedora');
    expect(text()).toContain('sudo dnf install git');
    await click('Check again'); await settle();
    expect(button('Open a folder').disabled).toBe(false);
  });
});

describe('clone dialog', () => {
  const repository = { id: 'r', name: 'payments', repositoryName: 'payments', path: '/home/me/code/payments', commonDir: '/home/me/code/payments/.git' };
  const job = (patch: object) => ({ id: 'job', name: 'payments', destination: '/home/me/code/payments', state: 'running', phase: 'Receiving objects', percent: 40, received: '3.00 MiB', repository: null, error: null, ...patch });
  const mount = async (onCloned = vi.fn().mockResolvedValue(undefined), onOpenChange = vi.fn()) => {
    await render(CloneRepositoryDialog, { open: true, onOpenChange, defaultParent: '/home/me/code', onBrowse: vi.fn(), onCloned });
    return { onCloned, onOpenChange };
  };
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  const submit = () => act(async () => { field('clone-url').form!.requestSubmit(); });

  it('derives the folder, shows the host, clones as a job and opens the result', async () => {
    api.repository.clone.mockResolvedValue(job({}));
    api.repository.cloneStatus.mockResolvedValueOnce(job({})).mockResolvedValueOnce(job({ state: 'completed', percent: 100, repository }));
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      const { onCloned, onOpenChange } = await mount();
      await input(field('clone-url'), 'git@github.com:acme/payments.git');
      expect(text()).toContain('GitHub · SSH');
      expect(text()).toContain('/home/me/code/payments');
      await submit();
      expect(api.repository.clone).toHaveBeenCalledWith({ url: 'git@github.com:acme/payments.git', parentPath: '/home/me/code', folderName: 'payments' });
      expect(text()).toContain('Cloning payments');
      expect(text()).toContain('3.00 MiB');
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(onCloned).toHaveBeenCalledWith(repository);
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(localStorage.getItem('opentig.cloneParent')).toBe('/home/me/code');
    } finally { vi.useRealTimers(); }
  });

  it('keeps the form and explains a failure', async () => {
    api.repository.clone.mockResolvedValue(job({}));
    api.repository.cloneStatus.mockResolvedValue(job({ state: 'failed', error: 'Repository not found. Check the URL.' }));
    const { onCloned } = await mount();
    await input(field('clone-url'), 'https://github.com/acme/missing.git');
    await submit(); await settle();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Repository not found. Check the URL.');
    expect(field('clone-url').value).toBe('https://github.com/acme/missing.git');
    expect(onCloned).not.toHaveBeenCalled();
  });

  it('rejects credentials in the URL before contacting the server', async () => {
    await mount();
    await input(field('clone-url'), 'https://user:token@github.com/acme/payments.git');
    await submit();
    expect(api.repository.clone).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('without embedded credentials');
  });
});

describe('onboarding helpers', () => {
  it('finds repositories in common folders and skips known ones', async () => {
    const tree: Record<string, ServerDirectoryListing> = {
      home: listing('/home/me', [{ name: 'dotfiles', path: '/home/me/dotfiles', repository: { branch: 'main' } }, { name: 'code', path: '/home/me/code', repository: null }, { name: 'Music', path: '/home/me/Music', repository: null }]),
      '/home/me/code': listing('/home/me/code', [{ name: 'api', path: '/home/me/code/api', repository: { branch: 'main' } }, { name: 'client', path: '/home/me/code/client', repository: null }, { name: 'known', path: '/home/me/code/known', repository: { branch: 'dev' } }]),
      '/home/me/code/client': listing('/home/me/code/client', [{ name: 'web', path: '/home/me/code/client/web', repository: { branch: null } }]),
    };
    const browse = vi.fn(async (path?: string) => tree[path ?? 'home']!);
    const found = await findRepositories(browse, ['/home/me/code/known']);
    expect(found.map(item => item.path).sort()).toEqual(['/home/me/code/api', '/home/me/code/client/web', '/home/me/dotfiles']);
    expect(browse).not.toHaveBeenCalledWith('/home/me/Music');
  });

  it('also looks next to repositories already added inside the home folder', async () => {
    const tree: Record<string, ServerDirectoryListing> = {
      home: listing('/home/me', [{ name: 'clients', path: '/home/me/clients', repository: null }]),
      '/home/me/clients': listing('/home/me/clients', [{ name: 'payments', path: '/home/me/clients/payments', repository: { branch: 'main' } }, { name: 'billing', path: '/home/me/clients/billing', repository: { branch: 'main' } }]),
    };
    const browse = vi.fn(async (path?: string) => tree[path ?? 'home'] ?? listing(path!));
    const found = await findRepositories(browse, ['/home/me/clients/payments', '/tmp/scratch/demo', '/home/me/.cache/checkouts/payments/feature']);
    expect(found.map(item => item.path)).toEqual(['/home/me/clients/billing']);
    expect(browse).not.toHaveBeenCalledWith('/tmp/scratch');
    expect(browse).not.toHaveBeenCalledWith('/home/me/.cache/checkouts/payments');
  });

  it('leaves to Settings an assistant that is there but can\'t run', () => {
    const status = { id: 'claude', installed: false, authStatus: 'unknown', availability: 'error', installationStatus: 'not-executable' } as never;
    expect(assistantStep(status, true)).toBe('set-up');
  });

  it('treats a guessed identity as missing and joins server paths', () => {
    expect(needsIdentity({ author: { name: 'me', email: 'me@host.(none)' }, committer: { name: 'me', email: 'me@host.(none)' }, source: 'inferred', editable: true, blockers: [], revision: '' })).toBe(true);
    expect(joinFolder('C:\\Users\\me\\code\\', 'app')).toBe('C:\\Users\\me\\code\\app');
    expect(joinFolder('/home/me/code/', 'app')).toBe('/home/me/code/app');
  });
});
