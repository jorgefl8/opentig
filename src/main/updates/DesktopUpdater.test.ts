import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppUpdater } from 'electron-updater';
import type { ProblemLogRecordInput } from '../../shared/problems-log';
import { DesktopUpdater } from './DesktopUpdater';
import { UpdateProblems } from './update-problems';
import { installedUpdateRepository, type UpdateInstallation } from './update-eligibility';

type TestUpdateInfo = { version: string; releaseNotes?: string | { version: string; note: string }[] };

function fixture() {
  const engine = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: true, updateInfo: { version: '0.2.0' } as TestUpdateInfo })),
    downloadUpdate: vi.fn(async () => { engine.emit('update-downloaded', { version: '0.2.0' }); return []; }),
    quitAndInstall: vi.fn(), autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: true, allowDowngrade: true,
  });
  const close = vi.fn();
  const recorded: ProblemLogRecordInput[] = [];
  const problems = new UpdateProblems({ record: (entry) => { recorded.push(entry); } });
  const service = new DesktopUpdater(engine as unknown as AppUpdater, '0.1.0', 'jorgefl8/opentig', close, undefined, problems);
  /** electron-updater announces a failure as an event and also rejects the call. */
  const failWith = (message: string) => async () => { const error = new Error(message); engine.emit('error', error); throw error; };
  return { engine, service, close, recorded, failWith };
}
afterEach(() => vi.useRealTimers());

describe('desktop update lifecycle', () => {
  it('requires explicit download and install, drains the app separately, and never installs on ordinary quit', async () => {
    const { engine, service, close } = fixture();
    expect(engine.autoDownload).toBe(false);
    expect(engine.autoInstallOnAppQuit).toBe(false);
    expect(engine.allowPrerelease).toBe(false);
    expect(engine.allowDowngrade).toBe(false);
    await service.install();
    expect(close).not.toHaveBeenCalled();
    await service.check();
    expect(service.getStatus().phase).toBe('available');
    expect(engine.downloadUpdate).not.toHaveBeenCalled();
    await service.download();
    expect(service.getStatus().phase).toBe('ready');
    await service.install();
    expect(close).toHaveBeenCalledOnce();
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    service.cancelInstall();
    expect(service.getStatus().phase).toBe('ready');
    expect(service.installRequested).toBe(false);
    await service.install();
    service.stop();
    service.finishInstall();
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(false, true);
    service.finishInstall();
    expect(engine.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('coalesces overlapping checks and keeps a downloaded update ready', async () => {
    const { engine, service } = fixture();
    await Promise.all([service.check(), service.check(), service.check()]);
    expect(engine.checkForUpdates).toHaveBeenCalledOnce();
    await service.download();
    await service.check();
    expect(service.getStatus().phase).toBe('ready');
    expect(engine.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('keeps a failed automatic check off the screen, records its cause once, and recovers by itself', async () => {
    vi.useFakeTimers();
    const { engine, service, recorded, failWith } = fixture();
    engine.checkForUpdates.mockImplementation(failWith('net::ERR_INTERNET_DISCONNECTED\n    at SimpleURLLoaderWrapper.<anonymous> (C:\\app.js:2:1)'));
    const before = service.getStatus();
    service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.checkForUpdates).toHaveBeenCalledOnce();
    expect(service.getStatus()).toEqual(before);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1_000);
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(service.getStatus()).toEqual(before);
    expect(recorded).toEqual([expect.objectContaining({ level: 'warn', operation: 'update-check', message: 'net::ERR_INTERNET_DISCONNECTED' })]);
    engine.checkForUpdates.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: '0.2.0' } });
    await vi.advanceTimersByTimeAsync(10 * 60 * 1_000);
    expect(service.getStatus()).toMatchObject({ phase: 'available', availableVersion: '0.2.0' });
    service.stop();
  });

  it('tells whoever asked for a check why it failed, even when it joined an automatic one', async () => {
    vi.useFakeTimers();
    const { engine, service } = fixture();
    let fail!: (error: Error) => void;
    engine.checkForUpdates.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    const asked = expect(service.check()).rejects.toThrow('Could not check for updates. OpenTig could not reach the update server.');
    fail(new Error('net::ERR_NAME_NOT_RESOLVED'));
    await asked;
    expect(engine.checkForUpdates).toHaveBeenCalledOnce();
    expect(service.getStatus().phase).toBe('idle');
    service.stop();
  });

  it('reports a failed download with its reason, never installs it, and retries the same version', async () => {
    const { engine, service, recorded, failWith } = fixture();
    await service.check();
    engine.downloadUpdate.mockImplementationOnce(failWith('sha512 checksum mismatch'));
    const failed = await service.download();
    expect(failed).toMatchObject({ phase: 'error', failedStep: 'download', availableVersion: '0.2.0' });
    expect(failed.message).toContain('did not pass its safety check');
    expect(recorded).toEqual([expect.objectContaining({ level: 'error', operation: 'update-download', message: 'sha512 checksum mismatch' })]);
    await service.install();
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    // A check that cannot finish leaves the failed download as it was.
    engine.checkForUpdates.mockImplementationOnce(failWith('net::ERR_FAILED'));
    await expect(service.check()).rejects.toThrow('Could not check');
    expect(service.getStatus()).toEqual(failed);
    expect(await service.download()).toMatchObject({ phase: 'ready', failedStep: undefined });
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('reports an installer that could not start', async () => {
    const { engine, service, recorded } = fixture();
    await service.check(); await service.download(); await service.install();
    engine.quitAndInstall.mockImplementationOnce(() => { engine.emit('error', new Error('No update filepath provided')); });
    expect(service.finishInstall()).toBe(false);
    expect(service.getStatus()).toMatchObject({ phase: 'error', failedStep: 'install' });
    expect(recorded).toEqual([expect.objectContaining({ operation: 'update-install' })]);
  });

  it('keeps the offered release notes through download and clears them on a new check', async () => {
    const { engine, service } = fixture();
    engine.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: true, updateInfo: {
      version: '0.2.0', releaseNotes: '<ul><li>Improve repository management by @author in #42</li></ul>',
    } as TestUpdateInfo });
    const available = await service.check();
    expect(available.releaseNotes).toContain('by @author in #42');
    engine.downloadUpdate.mockRejectedValueOnce(new Error('retry'));
    expect((await service.download()).releaseNotes).toBe(available.releaseNotes);
    engine.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: false, updateInfo: { version: '0.2.0' } as TestUpdateInfo });
    expect((await service.check()).releaseNotes).toBeNull();
  });

  it('selects notes for the offered version and bounds their size', async () => {
    const { engine, service } = fixture();
    engine.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: true, updateInfo: {
      version: '0.2.0', releaseNotes: [{ version: '0.1.0', note: 'Old release' }, { version: '0.2.0', note: 'x'.repeat(70_000) }],
    } as TestUpdateInfo });
    expect((await service.check()).releaseNotes).toBe('x'.repeat(64_000));
  });

  it('checks on focus after 10 minutes, throttles repeated focus, and reschedules polling', async () => {
    vi.useFakeTimers();
    const { engine, service } = fixture();
    engine.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '0.1.0' } });
    service.start();
    service.checkIfDue();
    expect(engine.checkForUpdates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    service.checkIfDue();
    expect(engine.checkForUpdates).toHaveBeenCalledOnce();
    // Simulate a suspended machine: wall time advances before overdue timers run.
    vi.setSystemTime(Date.now() + 11 * 60 * 1_000);
    service.checkIfDue();
    service.checkIfDue();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(9 * 60 * 1_000);
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60 * 1_000);
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(3);
    service.stop();
    vi.setSystemTime(Date.now() + 11 * 60 * 1_000);
    service.checkIfDue();
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(3);
  });

  it('starts once and checks periodically; stopping and unavailable builds never check', async () => {
    vi.useFakeTimers();
    const { engine, service } = fixture();
    engine.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '0.1.0' } });
    service.start(); service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.checkForUpdates).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1_000);
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
    service.stop();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1_000);
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
    const disabled = new DesktopUpdater(null, '0.1.0', null, vi.fn());
    disabled.start();
    expect((await disabled.check()).phase).toBe('unavailable');
    expect((await disabled.download()).phase).toBe('unavailable');
    expect((await disabled.install()).phase).toBe('unavailable');
    expect(vi.getTimerCount()).toBe(0);
  });
});

const installed: UpdateInstallation = {
  profile: 'production', packaged: true, platform: 'win32', version: '0.1.0',
  executable: 'C:\\Users\\test\\AppData\\Local\\Programs\\OpenTig\\OpenTig.exe',
  registeredDirectory: 'C:\\Users\\test\\AppData\\Local\\Programs\\OpenTig',
  manifest: { version: '0.1.0', profile: 'production', platform: 'win32', arch: 'x64', distribution: 'installer', release: true, signedRelease: false, updateRepository: 'jorgefl8/opentig' },
};
describe('update installation eligibility', () => {
  it('allows only the actual installed Windows release, whether unsigned or signed', () => {
    expect(installedUpdateRepository(installed)).toBe('jorgefl8/opentig');
    expect(installedUpdateRepository({ ...installed, manifest: { ...(installed.manifest as object), signedRelease: true } })).toBe('jorgefl8/opentig');
    expect(installedUpdateRepository({ ...installed, registeredDirectory: installed.registeredDirectory!.toUpperCase() + '\\' })).toBe('jorgefl8/opentig');
    for (const override of [
      { profile: 'dev' }, { packaged: false }, { platform: 'linux' }, { registeredDirectory: null },
      { executable: 'D:\\copied-app\\OpenTig.exe' }, { version: '0.2.0' }, { manifest: null },
    ]) expect(installedUpdateRepository({ ...installed, ...override })).toBeNull();
    for (const override of [{ distribution: 'zip' }, { release: false }, { release: undefined }, { signedRelease: undefined }, { updateRepository: 'https://example.com' }, { profile: 'dev' }, { arch: 'arm64' }]) {
      expect(installedUpdateRepository({ ...installed, manifest: { ...(installed.manifest as object), ...override } })).toBeNull();
    }
  });
});
