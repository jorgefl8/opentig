import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';
import { bundledNpm } from './bundled-npm.mjs';
import { closeWindow, connectBrowser, pairBrowser, startApplication, until } from './packaged-app.mjs';

/**
 * What someone with the published version goes through on a clean Windows: they
 * install it, update it to this build from inside the app, let it stay in the
 * background, add the service beside it, and remove both. This build needs a
 * higher version than the published one, and it is served from this computer.
 */
if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') {
  throw new Error('This check installs and removes OpenTig for the current user: it runs only on a disposable GitHub Windows runner.');
}
const execute = promisify(execFile);
const built = path.resolve('out/make/production/win32-x64');
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
const tarball = path.resolve('dist/headless', JSON.parse(await readFile('dist/headless/opentig-headless.json', 'utf8')).filename);
const userData = path.join(process.env.APPDATA, 'OpenTig');
const home = path.join(os.homedir(), '.opentig');
const installerName = (value) => `OpenTig-${value}-win32-x64-Setup.exe`;
const APP = 'http://127.0.0.1:6767', SERVICE = 'http://127.0.0.1:6768';
const temporary = await mkdtemp(path.join(os.tmpdir(), 'opentig-journey-'));

for (const data of [userData, home]) if (await exists(data)) throw new Error('Refusing to test over existing OpenTig data.');

const update = createServer(async (request, response) => {
  // Only what a release has, under the names its metadata gives.
  const name = path.basename(new URL(request.url, 'http://localhost').pathname);
  const file = ['latest.yml', installerName(version)].includes(name) ? await readFile(path.join(built, name)) : null;
  response.writeHead(file ? 200 : 404).end(file ?? undefined);
});
await new Promise((resolve) => update.listen(0, '127.0.0.1', resolve));

let app;
try {
  const { tag_name: tag } = await (await fetch('https://api.github.com/repos/jorgefl8/opentig/releases/latest', { headers: process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {} })).json();
  const published = tag.slice(1);
  expect(published !== version, `This build has the published version, ${version}: raise it first.`);
  const installer = path.join(temporary, installerName(published));
  await writeFile(installer, Buffer.from(await (await fetch(`https://github.com/jorgefl8/opentig/releases/download/${tag}/${installerName(published)}`)).arrayBuffer()));

  await run(installer, ['/S']);
  const directory = await registryValue('HKCU\\Software\\OpenTig', 'InstallLocation');
  const executable = path.join(directory, 'OpenTig.exe');
  expect(await exists(executable), 'The installer left no application.');
  step(`installed ${published}`);

  // The same updater and files as from GitHub, from another address.
  const feed = path.join(directory, 'resources/app-update.yml');
  const cache = /^updaterCacheDirName: .+$/m.exec(await readFile(feed, 'utf8'))?.[0] ?? '';
  await writeFile(feed, `provider: generic\nurl: http://127.0.0.1:${update.address().port}\n${cache}\n`);
  const start = () => startApplication(path.join(userData, 'DevToolsActivePort'), () => spawn(executable, ['--remote-debugging-port=0'], { stdio: 'ignore' }));
  app = await start();
  let page = await app.page();
  await page.evaluate('opentigDesktop.webAccess.setEnabled(true)');
  const cookie = await pairBrowser(APP, (await page.evaluate(`opentigDesktop.webAccess.createPairingLink('${APP}')`)).url);
  const offered = await page.evaluate('opentigDesktop.updates.check()');
  expect(offered?.phase === 'available' && offered.availableVersion === version, `The update was not offered: ${JSON.stringify(offered)}`);
  const downloaded = await page.evaluate('opentigDesktop.updates.download()');
  expect(downloaded?.phase === 'ready', `The update was not downloaded: ${JSON.stringify(downloaded)}`);
  page.evaluate('opentigDesktop.updates.install()').catch(() => undefined);
  await app.exited;
  await until(Date.now() + 180_000, 'its new version by itself', async () => (await ready(APP))?.appVersion === version);
  step(`updated to ${version} from the app, which opened again`);

  const browser = connectBrowser(APP, cookie);
  await once(browser, 'open');
  browser.close();
  step('the paired browser is still paired');

  await powershell("Get-Process OpenTig | Stop-Process -Force");
  await until(Date.now() + 20_000, 'that it had stopped', async () => !await ready(APP));
  app = await start();
  page = await app.page();
  const background = await page.evaluate('opentigDesktop.background.setKeepRunning(true).then(() => opentigDesktop.background.setOpenAtLogin(true))');
  expect(background?.keepRunning && background.openAtLogin, 'It was not set to keep running and open at sign-in.');
  await closeWindow(app.child.pid);
  await app.closed();
  expect((await ready(APP))?.appVersion === version, 'It stopped when its window closed.');
  app.child.kill();
  await app.exited;
  // Exactly what Windows runs at sign-in.
  const atSignIn = await registryValue('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'OpenTig');
  expect(atSignIn.toLowerCase().includes(executable.toLowerCase()), `Windows opens something else at sign-in: ${atSignIn}`);
  spawn(atSignIn, { shell: true, stdio: 'ignore' });
  await until(Date.now() + 60_000, 'its server after its sign-in command', () => ready(APP));
  step('stays without its window, and its sign-in command starts it');

  const taken = await cli(tarball, 'service', 'install');
  expect(taken.code === 1 && taken.output.includes('--port 6768'), 'Installing the service beside the app did not offer another port.');
  expect((await cli(`@opentig/cli@${published}`, 'service', 'install', '--port', '6768')).code === 0, `The service did not install with ${published}.`);
  expect((await ready(SERVICE))?.appVersion === published, 'The published service does not answer.');
  expect((await cli(tarball, 'service', 'install')).code === 0, 'The service did not update.');
  expect((await ready(SERVICE))?.appVersion === version, 'The service does not run the new version on the port it had.');
  step(`service ${published} beside the app, updated to ${version} on its port`);

  expect((await opentig('doctor')).code === 0, 'opentig doctor finds a problem.');
  expect((await opentig('service', 'stop')).code === 0 && !await ready(SERVICE), 'The service did not stop.');
  expect((await opentig('service', 'start')).code === 0 && await ready(SERVICE), 'The service did not start.');
  const { pid } = JSON.parse(await readFile(path.join(home, 'runtime.json'), 'utf8'));
  process.kill(pid);
  await until(Date.now() + 20_000, 'that its service had ended', async () => !await ready(SERVICE));
  await until(Date.now() + 150_000, 'its service again after a crash', () => ready(SERVICE));
  expect((await opentig('service', 'status')).code === 0, 'The service has a problem after a crash.');
  step('the service stops, starts, and comes back after a crash');

  // While it runs without a window, as someone who no longer wants it would.
  await run(path.join(directory, 'Uninstall OpenTig.exe'), ['/S']);
  await until(Date.now() + 60_000, 'that it had been removed', async () => !await exists(executable));
  expect(await registryValue('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'OpenTig') === null, 'Uninstalling left it opening at sign-in.');
  expect(await registryValue('HKCU\\Software\\OpenTig', 'InstallLocation') === null, 'Uninstalling left its registration.');
  expect(!await ready(APP) && await ready(SERVICE), 'Uninstalling the app left it running or stopped the service.');
  expect(await exists(path.join(userData, 'settings.json')), 'Uninstalling removed the settings.');
  step('the app was removed while running, and its settings and the service stayed');

  expect((await opentig('service', 'uninstall')).code === 0 && !await ready(SERVICE), 'The service was not removed.');
  expect(await powershell("@(Get-ScheduledTask | Where-Object TaskName -like 'OpenTig*').Count") === '0', 'Its scheduled task is still there.');
  expect(!(await powershell("[Environment]::GetEnvironmentVariable('Path', 'User')")).includes('.opentig'), 'Its command is still on the Path.');
  expect(await exists(path.join(home, 'settings.json')), 'Uninstalling the service removed the settings.');
  step('the service was removed, and its settings stayed');
  process.stdout.write('WINDOWS_JOURNEY_OK\n');
} finally {
  update.close();
  update.closeAllConnections();
  if (app && app.child.exitCode === null) app.child.kill();
  await rm(temporary, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}

function expect(condition, message) { if (!condition) throw new Error(message); }
function step(text) { process.stdout.write(`Journey: ${text}\n`); }
function exists(file) { return access(file).then(() => true, () => false); }

function ready(origin) {
  return fetch(`${origin}/readyz`, { signal: AbortSignal.timeout(2_000) }).then((response) => response.ok ? response.json() : null, () => null);
}

async function run(file, args) { await execute(file, args, { timeout: 300_000, windowsHide: true }); }

async function powershell(script) {
  return (await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 60_000, windowsHide: true })).stdout.trim();
}

async function registryValue(key, name) {
  const output = await execute('reg.exe', ['query', key, '/v', name]).then(({ stdout }) => stdout, () => '');
  return /\sREG_SZ\s+(.+?)\s*$/m.exec(output)?.[1] ?? null;
}

/** A command as npx runs it from a package; nothing answers its questions. */
function cli(source, ...args) {
  return show(process.execPath, [path.join(path.dirname(bundledNpm().cli), 'npx-cli.js'), '--yes', `--package=${source}`, 'opentig', ...args]);
}

/** The command the service installs. */
function opentig(...args) {
  return show(`"${path.join(home, 'bin/opentig.cmd')}" ${args.join(' ')}`, [], { shell: true });
}

async function show(file, args, options = {}) {
  const child = spawn(file, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
  const [code] = await once(child, 'close');
  // Pairing links are of no use here, and never belong in a log.
  process.stdout.write(`> ${path.basename(file)} ${args.slice(-4).join(' ')}\n${output.replaceAll(/#token=\S+|^[\w-]{43}$/gm, '[redacted]').replaceAll(/^.*[█▀▄].*\r?\n/gm, '')}`);
  return { code, output };
}
