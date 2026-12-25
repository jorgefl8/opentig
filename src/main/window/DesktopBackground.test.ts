import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { DesktopBackground } from './DesktopBackground';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), 'opentig-background-')); });
afterEach(() => rm(directory, { recursive: true, force: true }));

async function open(loginItem = signInList()) {
  const background = new DesktopBackground(path.join(directory, 'desktop-background.json'), loginItem);
  await background.load();
  return background;
}

function signInList(listed = false) {
  return { get: () => listed, set: (enabled: boolean) => { listed = enabled; } };
}

it('asks only while nobody has chosen and a browser is connected', async () => {
  const background = await open();
  expect(await background.shouldAsk(async () => 2)).toBe(2);
  expect(await background.shouldAsk(async () => 0)).toBe(0);
  // A server that doesn't answer must not keep the window from closing.
  expect(await background.shouldAsk(async () => { throw new Error('offline'); })).toBe(0);

  await background.setKeepRunning(false);
  const later = await open();
  expect(later.enabled).toBe(false);
  expect(await later.shouldAsk(async () => 2)).toBe(0);
});

it('stops opening at sign-in once it no longer keeps running', async () => {
  const list = signInList();
  const background = await open(list);
  expect(() => background.setOpenAtLogin(true)).toThrow('only when it keeps running');
  await background.setKeepRunning(true);
  expect(background.setOpenAtLogin(true)).toEqual({ keepRunning: true, openAtLogin: true });
  expect(await background.setKeepRunning(false)).toEqual({ keepRunning: false, openAtLogin: false });
  expect(list.get()).toBe(false);
});
