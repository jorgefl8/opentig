import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ProblemLogRecorder } from '../../../src/main/persistence/ProblemsLogStore';
import { UpdateProblems } from '../../../src/main/updates/update-problems';
import { DESKTOP_UPDATE_CHECK_INTERVAL_MS, type DesktopUpdateStatus, type DesktopUpdatesApi } from '../../../src/shared/desktop-updates';
import { atomicWrite, execute, newerVersion, packageDirectory, readInstallation, stableVersion, type ServiceInstallation } from './service-installation';

import { assertManager, createServiceManager, type ServiceManager } from './service-manager';
import { runServiceNpm } from './service-npm';

const REPOSITORY = 'jorgefl8/opentig';
const REGISTRY = 'https://registry.npmjs.org';
const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
export interface CliRelease { version: string; url: string; notes: string | null; tarball: string; integrity: string }
export interface ServiceUpdateBackend {
  release(): Promise<CliRelease | null>;
  stage(release: CliRelease, progress: (value: number) => void): Promise<void>;
  install(release: CliRelease): Promise<void>;
}
export class ServiceUpdater implements DesktopUpdatesApi {
  private status: DesktopUpdateStatus;
  private offered: CliRelease | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private work: Promise<void> | null = null;
  private checking: Promise<void> | null = null;
  private problems = new UpdateProblems();
  constructor(version: string, private readonly backend: ServiceUpdateBackend | null, failedUpdate = false) {
    this.status = { phase: backend ? (failedUpdate ? 'error' : 'idle') : 'unavailable', ...(failedUpdate ? { failedStep: 'install' as const } : {}), currentVersion: version, availableVersion: null,
      progress: null, checkedAt: null, releaseUrl: null, releaseNotes: null,
      message: backend ? (failedUpdate ? 'The new server could not start. The previous version was restored. Check for updates to retry.' : null) : 'Browser updates require a managed OpenTig CLI service. Install with opentig service install; temporary CLI and Dev instances are updated from the terminal.' };
  }
  getStatus = async () => ({ ...this.status });
  /** The server creates its log after this updater, and before starting it. */
  recordProblemsIn(log: ProblemLogRecorder) { this.problems = new UpdateProblems(log); }
  start() { if (this.backend && this.status.phase !== 'error') this.schedule(10_000); }
  async stop() { this.stopped = true; clearTimeout(this.timer); await this.work; }
  private schedule(delay = DESKTOP_UPDATE_CHECK_INTERVAL_MS) {
    clearTimeout(this.timer);
    if (!this.stopped) { this.timer = setTimeout(() => this.checkQuietly(), delay); this.timer.unref(); }
  }
  /** A check someone asked for: they are told when it fails. */
  check = async (): Promise<DesktopUpdateStatus> => {
    if (this.backend && !this.stopped && ['idle', 'checking', 'error'].includes(this.status.phase)) await this.runCheck(this.backend);
    return this.getStatus();
  };
  /** Nobody asked for this one and another follows by itself, so a failure changes nothing on screen. */
  private checkQuietly() {
    if (this.backend && !this.stopped && this.status.phase === 'idle') void this.runCheck(this.backend).catch(() => undefined);
  }
  private runCheck(backend: ServiceUpdateBackend): Promise<void> {
    this.checking ??= this.readLatestRelease(backend).finally(() => { this.checking = null; });
    return this.checking;
  }
  private async readLatestRelease(backend: ServiceUpdateBackend): Promise<void> {
    const previous = this.status;
    this.status = { ...previous, phase: 'checking', failedStep: undefined, message: null, progress: null };
    try {
      const release = await backend.release();
      this.problems.checked();
      this.offered = release && newerVersion(release.version, this.status.currentVersion) ? release : null;
      this.status = { ...this.status, phase: this.offered ? 'available' : 'idle', availableVersion: this.offered?.version ?? null,
        releaseUrl: this.offered?.url ?? null, releaseNotes: this.offered?.notes ?? null, checkedAt: new Date().toISOString() };
    } catch (error) {
      this.status = previous;
      throw new Error(`Could not check for updates. ${this.problems.failed('check', error)}`, { cause: error });
    } finally { this.schedule(); }
  }
  /** A failed update keeps its version on offer, so this also retries it. */
  download = async (): Promise<DesktopUpdateStatus> => {
    if (!this.backend || !this.offered || this.stopped || !['available', 'error'].includes(this.status.phase)) return this.getStatus();
    this.status = { ...this.status, phase: 'downloading', failedStep: undefined, progress: 0, message: null };
    this.work = this.backend.stage(this.offered, (progress) => { this.status.progress = progress; })
      .then(() => { this.status = { ...this.status, phase: 'ready', progress: 100 }; })
      .catch((error) => this.fail('download', error));
    // Downloads include dependency preparation; do not hold an HTTP request open.
    return this.getStatus();
  };
  install = async (): Promise<DesktopUpdateStatus> => {
    if (!this.backend || !this.offered || this.stopped || this.status.phase !== 'ready') return this.getStatus();
    this.status = { ...this.status, phase: 'installing', message: 'Restarting the server. This browser will reconnect shortly.' };
    // The external worker restarts this process. Never keep its shutdown waiting
    // for the worker to finish starting the replacement server.
    void this.backend.install(this.offered).catch((error) => this.fail('install', error));
    return this.getStatus();
  };
  private fail(step: 'download' | 'install', error: unknown) {
    this.status = { ...this.status, phase: 'error', failedStep: step, progress: null,
      message: `${this.problems.failed(step, error)} The running server has not been replaced.` };
  }
}

async function json(url: string): Promise<Record<string, unknown> | null> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Release metadata request failed: HTTP ${response.status}.`);
  const text = await response.text();
  if (text.length > 1_000_000) throw new Error('Release metadata is too large.');
  return JSON.parse(text);
}
export async function latestCliRelease(): Promise<CliRelease | null> {
  const release = await json(`https://api.github.com/repos/${REPOSITORY}/releases/latest`);
  if (!release || release.draft || release.prerelease || typeof release.tag_name !== 'string') return null;
  const version = release.tag_name.replace(/^v/, '');
  if (!stableVersion(version) || release.tag_name !== `v${version}`) return null;
  const pkg = await json(`${REGISTRY}/@opentig%2fcli/${version}`);
  // npm's publication scan can finish after GitHub publication; offer only installable versions.
  if (!pkg) return null;
  const dist = pkg.dist as { tarball?: unknown; integrity?: unknown } | undefined;
  const tarball = `${REGISTRY}/@opentig/cli/-/cli-${version}.tgz`;
  if (pkg.name !== '@opentig/cli' || pkg.version !== version || dist?.tarball !== tarball
    || typeof dist.integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(dist.integrity)) throw new Error('Invalid CLI release metadata.');
  return { version, tarball, integrity: dist.integrity, url: `https://github.com/${REPOSITORY}/releases/tag/v${version}`,
    notes: typeof release.body === 'string' ? release.body.slice(0, 64_000) : null };
}
export function verifyTarball(bytes: Uint8Array, integrity: string): void {
  if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== integrity) throw new Error('CLI download integrity mismatch.');
}
export async function stageCliRelease(home: string, release: CliRelease, progress: (value: number) => void): Promise<void> {
  if (!stableVersion(release.version)) throw new Error('Invalid update version.');
  const existing = path.join(home, 'service', `app-${release.version}`);
  try {
    const marker = JSON.parse(await readFile(path.join(existing, 'update-integrity.json'), 'utf8'));
    if (marker.version !== release.version || marker.integrity !== release.integrity) throw new Error('Existing candidate does not match the release.');
    progress(100); return;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const temporary = await mkdtemp(path.join(home, 'service/.download-'));
  try {
    const response = await fetch(release.tarball, { signal: AbortSignal.timeout(120_000), redirect: 'error' });
    if (!response.ok || !response.body) throw new Error(`CLI download failed: HTTP ${response.status}.`);
    const total = Number(response.headers.get('content-length'));
    if (total > MAX_PACKAGE_BYTES) throw new Error('CLI package too large.');
    let size = 0;
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_PACKAGE_BYTES) throw new Error('CLI package too large.');
      chunks.push(chunk);
      progress(Number.isFinite(total) && total > 0 ? Math.min(85, size / total * 85) : 0);
    }
    const bytes = Buffer.concat(chunks);
    verifyTarball(bytes, release.integrity);
    const tarball = path.join(temporary, 'cli.tgz');
    await writeFile(tarball, bytes, { mode: 0o600 });
    const target = path.join(temporary, 'app');
    await mkdir(target);
    await runServiceNpm(['install', '--prefix', target, '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--registry', REGISTRY, tarball]);
    const pkgRoot = path.join(target, 'node_modules/@opentig/cli');
    const pkg = JSON.parse(await readFile(path.join(pkgRoot, 'package.json'), 'utf8'));
    if (pkg.name !== '@opentig/cli' || pkg.version !== release.version) throw new Error('Installed CLI identity mismatch.');
    const result = await execute(process.execPath, [path.join(pkgRoot, 'dist/bin.mjs'), '--version'], {
      timeout: 15_000, env: { ...process.env, OPENTIG_DELEGATED: '1' },
    });
    if (result.stdout.trim() !== release.version) throw new Error('New CLI cannot run.');
    await readFile(path.join(pkgRoot, 'dist/client/index.html'));
    await readFile(path.join(pkgRoot, 'dist/service-update.mjs'));
    progress(95);
    // The current version is never a download target. Existing candidates are immutable.
    const destination = path.join(home, 'service', `app-${release.version}`);
    await atomicWrite(path.join(target, 'update-integrity.json'), JSON.stringify({ version: release.version, integrity: release.integrity }));
    await rename(target, destination);
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
export async function createServiceUpdater(home: string, version: string, profile: string, address: { host: string; port: number }): Promise<ServiceUpdater> {
  let installation: ServiceInstallation | null = null;
  let manager: ServiceManager | null = null;
  try {
    if (profile === 'production') {
      manager = await createServiceManager(home);
      installation = await readInstallation(home);
      if (installation) assertManager(installation, manager.kind);
      const definition = await manager.read();
      if (!installation || !definition || !manager.owns(definition) || installation.version !== version || installation.host !== address.host || installation.port !== address.port
        || await realpath(process.argv[1]!) !== await realpath(path.join(packageDirectory(home, installation), 'dist/bin.mjs'))
        || !await manager.ownsProcess()) installation = null;
    }
  } catch { installation = null; }
  if (!installation || !manager) return new ServiceUpdater(version, null);
  const supervisor = manager;
  const current = installation;
  let failedUpdate = false;
  try {
    const result = JSON.parse(await readFile(path.join(home, 'service/update-result.json'), 'utf8'));
    failedUpdate = result.success === false && result.version === version;
  } catch { /* No earlier update result. */ }
  const updater = new ServiceUpdater(version, {
    release: latestCliRelease,
    stage: (release, progress) => stageCliRelease(home, release, progress),
    install: async (release) => {
      const lock = path.join(home, 'service/update-lock');
      await mkdir(lock, { mode: 0o700 });
      let worker;
      try {
        const next: ServiceInstallation = { ...current, manager: supervisor.kind, version: release.version, layout: 'npm', environmentPath: process.env.PATH ?? current.environmentPath };
        const previousUnit = await supervisor.read();
        if (!previousUnit || !supervisor.owns(previousUnit)) throw new Error('Managed service definition changed.');
        await atomicWrite(path.join(lock, 'plan.json'), JSON.stringify({ home, current, next, previousUnit, integrity: release.integrity }));
        worker = await supervisor.launchWorker(process.execPath, path.join(packageDirectory(home, current), 'dist/service-update.mjs'));
      } catch (error) { await rm(lock, { recursive: true, force: true }); throw error; }
      // A successful restart terminates this old server (and this observer).
      // A worker that exits before restarting must not leave the UI locked.
      for (let attempt = 0; attempt < 120; attempt++) {
        await delay(1000);
        if (!await worker.running()) {
          await worker.cleanup();
          await rm(lock, { recursive: true, force: true });
          throw new Error('Update worker exited without replacing the server.');
        }
      }
      throw new Error('Update worker did not restart the service.');
    },
  }, failedUpdate);
  return updater;
}
