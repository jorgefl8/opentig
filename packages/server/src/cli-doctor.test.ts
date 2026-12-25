import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseCliArguments } from './cli-config';
import { runDoctor } from './cli-doctor';
import { saveInstallation } from './service-installation';
import type { ServiceManager } from './service-manager';

const mocks = vi.hoisted(() => ({ gh: true, signedIn: true, latest: '1.2.0' as string | null, usable: ['claude', 'codex'] }));
vi.mock('./service-updater', () => ({ latestCliRelease: async () => mocks.latest && { version: mocks.latest } }));
// What is installed on the computer running the tests must not matter.
vi.mock('../../../src/main/ai/CliResolver', () => ({ CliResolver: class {
  discover = async (name: string) => (name === 'gh' ? mocks.gh : mocks.usable.includes(name)) ? [{ executable: name, env: {} }] : [];
} }));
vi.mock('../../../src/main/ai/CliProcessRunner', () => ({ CliProcessRunner: class {
  run = async (_command: string, [name]: string[]) => name === '--version' ? { exitCode: 0, stdout: 'gh version 2.90.0 (2026-01-01)\n' }
    : name === 'auth' ? { exitCode: mocks.signedIn ? 0 : 1, stdout: mocks.signedIn ? 'gho_fixturecredential' : '' }
      : { exitCode: 0, stdout: 'octocat\n' };
} }));

let home: string;
const output: string[] = [];
const service = (definition: string | null, enabled = true) => ({ kind: 'launchd', read: async () => definition, owns: () => true, status: async () => ({ running: false, enabled }) }) as unknown as ServiceManager;
const doctor = async (manager: ServiceManager, port = '1') => {
  output.length = 0;
  const code = await runDoctor(parseCliArguments(['doctor', '--home', home], { OPENTIG_PORT: port }), { out: line => { output.push(line); } }, manager);
  return { code, text: output.join('\n') };
};
async function freePort(keep = false) {
  // Ends what connects, or closing it would wait for the check that asks who has the port.
  const socket = createServer(connection => connection.destroy());
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
  const { port } = socket.address() as { port: number };
  const close = () => new Promise<void>(resolve => socket.close(() => resolve()));
  if (!keep) await close();
  return { port, close };
}
beforeEach(async () => {
  Object.assign(mocks, { gh: true, signedIn: true, latest: '1.2.0', usable: ['claude', 'codex'] });
  home = await mkdtemp(path.join(os.tmpdir(), 'opentig-doctor-'));
  await mkdir(path.join(home, 'service'));
});
afterEach(() => rm(home, { recursive: true, force: true }));
const install = (port: number, node = process.execPath) => saveInstallation(home, { schema: 1, manager: 'launchd', version: '1.2.0', layout: 'flat', host: '127.0.0.1', port, node });

it('takes what is optional as such, and never prints the GitHub credential', async () => {
  const { port } = await freePort();
  // The version under test can be older than the published one here.
  mocks.latest = '0.0.1';
  const signedIn = await doctor(service(null), String(port));
  expect(signedIn).toMatchObject({ code: 0, text: expect.stringContaining('Everything works.') });
  expect(signedIn.text).toContain('✓ GitHub     signed in as octocat');
  expect(signedIn.text).toContain('✓ AI         Claude Code, Codex');
  expect(signedIn.text).not.toContain('gho_');
  Object.assign(mocks, { gh: false, usable: [] });
  const bare = await doctor(service(null), String(port));
  expect(bare).toMatchObject({ code: 0, text: expect.stringContaining('Everything works.') });
  expect(bare.text).toContain('– AI         no assistant found (optional)');
});

it('says what keeps an installed service from running, and the command for each thing', async () => {
  const taken = await freePort(true);
  await install(taken.port, path.join(home, 'gone/node'));
  await writeFile(path.join(home, 'service/startup.json'), JSON.stringify({ attempt: 'a', requestedAt: new Date().toISOString(), phase: 'failed', message: 'Git is required.\nInstall it.' }));
  mocks.signedIn = false;
  try {
    const { code, text } = await doctor(service('definition'));
    expect(code).toBe(1);
    expect(text).toMatch(/✗ Node\.js .+uses one that is gone/);
    expect(text).toMatch(new RegExp(`✗ Port +${taken.port} is in use by another application\\n +Fix it: .*service install --port \\d+`));
    expect(text).toMatch(/✗ Service +stopped: Git is required\.\n +Fix it: .*service start/);
    expect(text).toMatch(/! GitHub +gh is installed, but not signed in\n +Fix it: gh auth login/);
    expect(text).toContain('3 problems and 1 warning.');
  } finally { await taken.close(); }
});

it('only warns about a service stopped on purpose and a newer version', async () => {
  await install((await freePort()).port);
  mocks.latest = '1.3.0';
  const { code, text } = await doctor(service('definition', false));
  expect(code).toBe(0);
  expect(text).toContain('! Service    stopped, and stays so until you start it');
  expect(text).toMatch(/! Updates +1\.3\.0 is available, and you have 1\.2\.0\n +Update: .+ update/);
  expect(text).toContain('OpenTig works, with 2 warnings.');
});
