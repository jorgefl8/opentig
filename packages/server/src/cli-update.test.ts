import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseCliArguments } from './cli-config';
import { updateCliService } from './cli-update';
import { readInstallation, saveInstallation } from './service-installation';
import type { ServiceManager } from './service-manager';

let home: string;
const output: string[] = [];
const release = (version: string) => async () => ({ version, url: `https://github.com/jorgefl8/opentig/releases/tag/v${version}`, notes: null, tarball: '', integrity: '' });
const service = (definition: string | null) => ({ kind: 'systemd', read: async () => definition, owns: () => true, write: vi.fn(), restart: vi.fn() }) as unknown as ServiceManager;
const update = (manager: ServiceManager, version: string, confirm?: (question: string) => Promise<boolean>) => updateCliService(
  parseCliArguments(['update', '--home', home], {}), { out: (line) => { output.push(line); }, ...(confirm ? { confirm } : {}) }, manager, release(version));
beforeEach(async () => {
  output.length = 0;
  home = await mkdtemp(path.join(os.tmpdir(), 'opentig-update-'));
  await mkdir(path.join(home, 'service'));
  await saveInstallation(home, { schema: 1, manager: 'systemd', version: '1.2.0', layout: 'flat', host: '127.0.0.1', port: 6767, node: process.execPath });
});
afterEach(() => rm(home, { recursive: true, force: true }));

it.each(['1.2.0', '1.1.9'])('leaves a service that is not behind %s alone', async (version) => {
  const manager = service('definition');
  expect(await update(manager, version, async () => { throw new Error('asked'); })).toBe(0);
  expect(output.at(-1)).toContain('1.2.0 is the latest version');
  expect(manager.write).not.toHaveBeenCalled();
});

it('changes nothing when declined', async () => {
  const manager = service('definition');
  expect(await update(manager, '1.3.0', async () => false)).toBe(0);
  expect(manager.write).not.toHaveBeenCalled();
  expect((await readInstallation(home))?.version).toBe('1.2.0');
});

it('explains how to update what is not a service', async () => {
  await expect(update(service(null), '1.3.0')).rejects.toMatchObject({ code: 'SERVICE_MISSING', actions: expect.arrayContaining([expect.stringContaining('npm install --global')]) });
});
