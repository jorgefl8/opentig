import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Folders where Chromium keeps compiled shaders. It rebuilds whatever is missing. */
const GPU_CACHES = ['GPUCache', 'GrShaderCache', 'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUPersistentCache'];
const VERSION_FILE = 'gpu-cache-electron-version';

/**
 * Removes the shaders another Electron version compiled: with them the window
 * can be drawn wrong, or not at all, after an update. Chromium opens these
 * folders right after the main script has run, so this has to come before.
 * A folder that cannot be removed is tried again on the next start.
 */
export function clearStaleGpuCaches(userData: string, electronVersion: string): void {
  try {
    const versionFile = path.join(userData, VERSION_FILE);
    if (readVersion(versionFile) === electronVersion) return;
    for (const name of GPU_CACHES) rmSync(path.join(userData, name), { recursive: true, force: true });
    mkdirSync(userData, { recursive: true });
    writeFileSync(versionFile, electronVersion);
  } catch (error) {
    console.error('Could not clear the graphics caches of another Electron version.', error);
  }
}

function readVersion(file: string): string | null {
  try { return readFileSync(file, 'utf8').trim(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
