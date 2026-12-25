import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import os from 'node:os';
import process from 'node:process';
import { CliProcessRunner } from '../../../src/main/ai/CliProcessRunner';
import { CliResolver } from '../../../src/main/ai/CliResolver';
import { label as harnessLabel } from '../../../src/main/ai/providers/provider-utils';
import { GH_ENV } from '../../../src/main/github/GitHubAccountAuth';
import { formatDateTime } from '../../../src/shared/date-format';
import type { OpenTigCliConfig } from './cli-config';
import { cliCommand, cliInvocation, diagnostic } from './cli-errors';
import { cliNetwork, listenOnce, nextFreePort, portUser } from './cli-network';
import { closing, row, type Mark, type Output } from './cli-output';
import { probeRuntime } from './cli-runtime';
import { verifiedServiceRuntime } from './cli-service';
import { readStartup } from './cli-startup';
import { execute, newerVersion, readInstallation, type ServiceInstallation } from './service-installation';
import { createServiceManager, type ServiceManager } from './service-manager';
import { latestCliRelease } from './service-updater';
import { OPEN_TIG_APP_VERSION } from './version';

type Finding = [mark: Mark, detail: string, ...notes: string[]];
interface Doctor {
  config: OpenTigCliConfig;
  installed: ServiceInstallation | null;
  /** Null when this system has none, or it didn't answer. */
  manager: ServiceManager | null;
  runtime: { host: string; port: number; startedAt: string } | null;
}

const checks: [label: string, check: (doctor: Doctor) => Promise<Finding>][] = [
  ['Node.js', checkNode], ['Git', checkGit], ['Port', checkPort], ['Service', checkService], ['GitHub', checkGitHub], ['AI', checkAssistants], ['Updates', checkUpdates],
];

/** Looks at everything OpenTig needs and says how to fix what is wrong. It changes nothing. */
export async function runDoctor(config: OpenTigCliConfig, io: Output, managerOverride?: ServiceManager): Promise<number> {
  io.live?.('Checking');
  const [installed, manager, runtime] = await Promise.all([
    readInstallation(config.home).catch(() => null),
    managerOverride ?? createServiceManager(config.home).catch(() => null),
    probeRuntime(config.home, undefined, true).catch(() => null),
  ]);
  const doctor = { config, installed, manager, runtime };
  const findings = checks.map(([, check]) => check(doctor)
    .catch((error: unknown): Finding => ['warn', `could not be checked: ${diagnostic(error).split('\n')[0]}`]));
  const count = { bad: 0, warn: 0 };
  for (const [index, [label]] of checks.entries()) {
    io.live?.(`Checking ${label}`);
    const [mark, detail, ...notes] = await findings[index]!;
    if (mark === 'bad' || mark === 'warn') count[mark]++;
    row(io, mark, label, detail, ...notes);
  }
  const problems = `${count.bad} problem${count.bad === 1 ? '' : 's'}`, warnings = `${count.warn} warning${count.warn === 1 ? '' : 's'}`;
  if (count.bad) closing(io, `${problems}${count.warn ? ` and ${warnings}` : ''}. Run it again after fixing ${count.bad + count.warn === 1 ? 'it' : 'them'}.`);
  else closing(io, count.warn ? `OpenTig works, with ${warnings}.` : 'Everything works.');
  return count.bad ? 1 : 0;
}

async function checkNode({ config, installed }: Doctor): Promise<Finding> {
  const version = process.versions.node;
  if (Number(version.split('.')[0]) < 24) return ['bad', `${version}, and OpenTig needs 24 or later`, 'Get it from https://nodejs.org/en/download'];
  if (installed && !await access(installed.node).then(() => true, () => false)) {
    return ['bad', `${version}, but the service uses one that is gone: ${installed.node}`, `Fix it: ${cliCommand(config.home, 'service', 'install')}`];
  }
  return ['ok', version];
}

async function checkGit(): Promise<Finding> {
  const help = 'Get it from https://git-scm.com/downloads';
  const output = await new Promise<string>(resolve => { execFile('git', ['--version'], { timeout: 10_000, windowsHide: true }, (error, stdout) => resolve(error ? '' : stdout)); });
  const version = /^git version (\S+)/.exec(output)?.[1];
  if (!version) return ['bad', 'not found, and OpenTig needs 2.31 or later', help];
  return olderThan(version, 2, 31) ? ['bad', `${version}, and OpenTig needs 2.31 or later`, help] : ['ok', version];
}

async function checkPort({ config, installed, runtime }: Doctor): Promise<Finding> {
  if (runtime) return ['ok', `${runtime.port}, used by this OpenTig`];
  const { home } = config;
  const network = await cliNetwork(installed ? { home, host: installed.host, port: installed.port } : config);
  try { await listenOnce(network.listenerHost, network.listenerPort); return ['ok', `${network.listenerPort} is free`]; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') return ['bad', `cannot listen on ${network.listenerHost}, port ${network.listenerPort}`, `Go back to the default address: ${cliCommand(home, 'reset-access')}`];
  }
  const detail = `${network.listenerPort} is in use by ${await portUser(network)}`;
  // Someone who hasn't installed the service may only use the desktop app, which has the port.
  const mark = installed ? 'bad' : 'warn';
  if (network.savedListener) return [mark, detail, `Close it, or go back to the default address: ${cliCommand(home, 'reset-access')}`];
  const free = await nextFreePort(network);
  if (free === undefined) return [mark, detail];
  return [mark, detail, installed ? `Fix it: ${cliCommand(home, 'service', 'install', '--port', String(free))}` : `Use another: ${cliCommand(home, 'serve', '--port', String(free))}`];
}

async function checkService({ config, installed, manager, runtime }: Doctor): Promise<Finding> {
  const { home } = config;
  if (!manager) return ['warn', 'the service manager of this system does not answer'];
  const definition = await manager.read();
  if (!definition) {
    if (installed) return ['bad', 'its files are here, but it is not registered', `Fix it: ${cliCommand(home, 'service', 'install')}`];
    return ['none', runtime ? 'not installed; OpenTig runs in a terminal' : 'not installed (optional)', `Install it: ${cliCommand(home, 'service', 'install')}`];
  }
  if (!manager.owns(definition)) return ['warn', 'belongs to another data folder; use its --home'];
  const state = await manager.status();
  const start = `Fix it: ${cliCommand(home, 'service', 'start')}`;
  const running = state.running ? await verifiedServiceRuntime(home, manager).catch(() => null) : null;
  if (running) {
    if (!state.enabled) return ['warn', 'running, but it does not start by itself', start];
    if (manager.kind === 'systemd' && await lingers() === false) return ['warn', 'running, but it stops when you sign out', `Fix it: sudo loginctl enable-linger ${os.userInfo().username}`];
    return ['ok', `running since ${formatDateTime(running.startedAt)}`];
  }
  if (state.starting) return ['warn', 'starting'];
  if (state.running) return ['bad', 'running, but OpenTig does not answer', `See its log: ${cliCommand(home, 'service', 'logs')}`];
  if (!state.enabled) return ['warn', 'stopped, and stays so until you start it', `Start it: ${cliCommand(home, 'service', 'start')}`];
  const last = await readStartup(home);
  return ['bad', last?.phase === 'failed' && last.message ? `stopped: ${last.message.split('\n')[0]}` : 'stopped', start];
}

/** Undefined where it can't be asked. */
async function lingers(): Promise<boolean | undefined> {
  try { return (await execute('loginctl', ['show-user', os.userInfo().username, '--property=Linger', '--value'], { timeout: 10_000 })).stdout.trim() !== 'no'; }
  catch { return undefined; }
}

const resolver = new CliResolver();
async function checkGitHub(): Promise<Finding> {
  const found = (await resolver.discover('gh')).find(candidate => !candidate.problem);
  if (!found) return ['none', 'gh is not installed (optional)', 'Pull requests, Actions and releases need it: https://cli.github.com'];
  const runner = new CliProcessRunner();
  const run = (...args: string[]) => runner.run(found.executable, args, { cwd: os.homedir(), env: { ...found.env, ...GH_ENV }, timeoutMs: 10_000, maxOutputBytes: 64 * 1024 });
  const version = /^gh version (\S+)/.exec((await run('--version')).stdout)?.[1];
  if (!version || olderThan(version, 2, 81)) return ['warn', `gh ${version ?? 'did not say its version'}, and OpenTig needs 2.81 or later`, 'Update it from https://cli.github.com'];
  // Its output is the credential itself, so only whether there is one is looked at.
  if ((await run('auth', 'token', '--hostname', 'github.com')).exitCode !== 0) return ['warn', 'gh is installed, but not signed in', 'Fix it: gh auth login'];
  const user = (await run('config', 'get', '-h', 'github.com', 'user').catch(() => null))?.stdout.trim();
  return ['ok', user && /^[\w-]+$/.test(user) ? `signed in as ${user}` : 'signed in'];
}

async function checkAssistants(): Promise<Finding> {
  const found = await Promise.all((['claude', 'codex', 'opencode', 'grok'] as const).map(async id => (await resolver.discover(id)).some(candidate => !candidate.problem) ? harnessLabel(id) : null));
  const names = found.filter(name => name !== null);
  return names.length ? ['ok', names.join(', ')] : ['none', 'no assistant found (optional)'];
}

async function checkUpdates({ config, installed }: Doctor): Promise<Finding> {
  const current = installed?.version ?? OPEN_TIG_APP_VERSION;
  const release = await latestCliRelease().catch(() => null);
  if (!release) return ['warn', `${current}; could not check whether there is a newer one`];
  if (!newerVersion(release.version, current)) return ['ok', `${current} is the latest version`];
  return ['warn', `${release.version} is available, and you have ${current}`, `Update: ${installed ? cliCommand(config.home, 'update')
    : cliInvocation().startsWith('npx') ? 'npx --yes @opentig/cli@latest' : 'npm install --global @opentig/cli@latest'}`];
}

function olderThan(version: string, major: number, minor: number): boolean {
  const [a = 0, b = 0] = version.split('.').map(part => Number.parseInt(part, 10));
  return a < major || a === major && b < minor;
}
