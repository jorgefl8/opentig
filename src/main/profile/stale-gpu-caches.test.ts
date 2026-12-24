import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearStaleGpuCaches } from './stale-gpu-caches';

describe('clearStaleGpuCaches', () => {
  let userData: string;
  beforeEach(() => { userData = mkdtempSync(path.join(tmpdir(), 'opentig-gpu-')); });
  afterEach(() => { rmSync(userData, { recursive: true, force: true }); });
  const cache = (name: string) => { mkdirSync(path.join(userData, name)); writeFileSync(path.join(userData, name, 'data_0'), 'shaders'); };
  const folders = () => readdirSync(userData, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

  it('drops only the graphics caches, once for each Electron version', () => {
    // As left by a version of OpenTig that did not write down its Electron.
    for (const name of ['GPUCache', 'DawnGraphiteCache', 'Local Storage', 'server']) cache(name);
    clearStaleGpuCaches(userData, '45.4.1');
    expect(folders()).toEqual(['Local Storage', 'server']);

    cache('GPUCache');
    clearStaleGpuCaches(userData, '45.4.1');
    expect(folders()).toContain('GPUCache');

    clearStaleGpuCaches(userData, '45.8.2');
    expect(folders()).toEqual(['Local Storage', 'server']);
  });
});
