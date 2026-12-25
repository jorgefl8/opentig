// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenTigBackgroundStatus } from '@shared/desktop-api';
import { NO_SERVER_FEATURES, ServerFeaturesContext, type ServerFeatures } from '@/lib/server-features';
import { RunningSettings } from './RunningSettings';

let root: Root, container: HTMLElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); delete window.opentigDesktop; vi.unstubAllGlobals(); });
const show = (runsAs: unknown) => act(async () => root.render(createElement(ServerFeaturesContext, { value: { ...NO_SERVER_FEATURES, runsAs: runsAs as ServerFeatures['runsAs'] } }, createElement(RunningSettings))));
const click = (name: string) => act(async () => [...container.querySelectorAll('button')].find((button) => (button.getAttribute('aria-label') ?? button.textContent) === name)!.click());

it('offers the service only to a server that stops with its terminal', async () => {
  await show('terminal');
  expect(container.textContent).toContain('Stops when you close the terminal');
  await click('Show command');
  expect(container.querySelector('code')?.textContent).toContain('service install');
  await show('service-at-boot');
  expect(container.textContent).toContain('Keeps running');
  expect(container.querySelector('button')).toBeNull();
});

it('shows nothing for a server that does not say, or says something newer than this client', async () => {
  await show(null);
  expect(container.textContent).toBe('');
  await show('cluster');
  expect(container.textContent).toBe('');
});

it('says when the app stops as its own switch changes', async () => {
  let status: OpenTigBackgroundStatus = { keepRunning: false, openAtLogin: false };
  const background = { getStatus: async () => status, setKeepRunning: async (keepRunning: boolean) => status = { ...status, keepRunning }, setOpenAtLogin: async () => status };
  Object.defineProperty(window, 'opentigDesktop', { configurable: true, value: { background } });
  await show('app');
  expect(container.textContent).toContain('Stops when you close its window.');
  await click('Keep running when the window is closed');
  expect(container.textContent).toContain('Keeps running next to the clock');
});
