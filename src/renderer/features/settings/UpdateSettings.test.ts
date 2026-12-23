// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopUpdateStatus } from '@shared/desktop-updates';
import { DesktopUpdateIndicator, UpdateSettings } from './UpdateSettings';

const identity = vi.hoisted(() => ({ isDevProfile: false, appDisplayName: 'OpenTig' }));
const { getStatus, check, download } = vi.hoisted(() => ({ getStatus: vi.fn(), check: vi.fn(), download: vi.fn() }));
vi.mock('@/lib/app-identity', () => identity);
vi.mock('./update-api', () => ({ updatesApi: () => ({ getStatus, check, download }) }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete window.opentigDesktop; });

const status: DesktopUpdateStatus = {
  phase: 'unavailable', currentVersion: '0.2.0', availableVersion: null, progress: null,
  checkedAt: null, message: 'Dev builds are updated by downloading a new Dev ZIP.', releaseUrl: null, releaseNotes: null,
};

async function mount(dev: boolean, desktop: boolean) {
  identity.isDevProfile = dev;
  identity.appDisplayName = dev ? 'OpenTig Dev' : 'OpenTig';
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  if (desktop) Object.defineProperty(window, 'opentigDesktop', { configurable: true, value: {} });
  getStatus.mockResolvedValue({ ...status, message: dev ? status.message : 'Automatic updates are unavailable for this installation.' });
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(UpdateSettings)));
  return { container, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
}

describe('Update settings build identity', () => {
  it('labels desktop Dev with its base version and explains source and ZIP updates without a stable release link', async () => {
    const view = await mount(true, true);
    try {
      expect(view.container.querySelector('strong')?.textContent).toBe('OpenTig Dev · Base version 0.2.0');
      expect(view.container.textContent).toContain('Automatic updates to stable releases are disabled');
      expect(view.container.textContent).toContain('rebuild and relaunch OpenTig Dev');
      expect(view.container.textContent).toContain('new Dev ZIP');
      expect(view.container.querySelector('a')).toBeNull();
    } finally { await view.unmount(); }
  });

  it('explains server rebuilds for browser Dev instead of downloading a desktop ZIP', async () => {
    const view = await mount(true, false);
    try {
      expect(view.container.textContent).toContain('Rebuild and restart the Dev server');
      expect(view.container.textContent).not.toContain('ZIP');
      expect(view.container.querySelector('a')).toBeNull();
    } finally { await view.unmount(); }
  });

  it('retains the installed stable version and release notes for production with the same package version', async () => {
    const view = await mount(false, true);
    try {
      expect(view.container.querySelector('strong')?.textContent).toBe('OpenTig 0.2.0');
      const link = view.container.querySelector('a');
      expect(link?.href).toBe('https://github.com/jorgefl8/opentig/releases/tag/v0.2.0');
      expect(link?.textContent).toBe('Release notes · 0.2.0 (installed)');
      expect(view.container.textContent).toContain('Automatic updates are unavailable for this installation.');
    } finally { await view.unmount(); }
  });
});

describe('failed updates', () => {
  async function render(component: typeof UpdateSettings | typeof DesktopUpdateIndicator, initial: DesktopUpdateStatus) {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    identity.isDevProfile = false; identity.appDisplayName = 'OpenTig';
    getStatus.mockResolvedValue(initial);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(createElement(component)));
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const click = (label: string) => act(async () => {
      [...container.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').startsWith(label))!.click();
    });
    return { container, wait, click, unmount: async () => { await act(async () => root.unmount()); container.remove(); } };
  }
  const idle: DesktopUpdateStatus = { ...status, phase: 'idle', message: null };

  it('keeps the reason of a check started here on screen until a later check works', async () => {
    const view = await render(UpdateSettings, idle);
    try {
      check.mockRejectedValueOnce(new Error('Could not check for updates. Try again later.'));
      await view.click('Check for updates');
      await view.wait(5_000);
      expect(view.container.querySelector('[role="status"]')?.textContent).toBe('Could not check for updates. Try again later.');
      getStatus.mockResolvedValue({ ...idle, checkedAt: '2026-01-02T03:04:05.000Z' });
      await view.wait(1_000);
      expect(view.container.querySelector('[role="status"]')?.textContent).toBe('You are using the latest stable version.');
    } finally { await view.unmount(); }
  });

  it('names the version that could not be downloaded in the toolbar and downloads it again on click', async () => {
    const failed: DesktopUpdateStatus = { ...idle, phase: 'error', failedStep: 'download', availableVersion: '0.3.0', message: 'There is not enough free disk space.' };
    const view = await render(DesktopUpdateIndicator, failed);
    try {
      download.mockResolvedValueOnce({ ...failed, phase: 'downloading', failedStep: undefined, progress: 0, message: null });
      await view.click('Could not download OpenTig 0.3.0. Click to retry.');
      expect(download).toHaveBeenCalledOnce();
      expect(view.container.querySelector('button')?.getAttribute('aria-label')).toBe('Downloading… 0%');
    } finally { await view.unmount(); }
  });
});
