import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SERVER_HOST, DEFAULT_SERVER_PORT } from '../../../src/shared/server-config';

export type OpenTigCliCommand = 'start' | 'serve' | 'pair' | 'reset-access' | 'service' | 'update' | 'doctor' | 'help' | 'version';
export type OpenTigServiceAction = 'install' | 'status' | 'start' | 'stop' | 'restart' | 'logs' | 'uninstall';
export const DEFAULT_LOG_LINES = 50;

export interface OpenTigCliConfig {
  command: OpenTigCliCommand;
  serviceAction: OpenTigServiceAction | null;
  host: string;
  port: number;
  home: string;
  openBrowser: boolean;
  /** service install may add its managed command directory to the shell profile. */
  modifyPath: boolean;
  /** service install: which parts of the address were asked for, by option or environment, rather than defaults. */
  chosen?: { host: boolean; port: boolean };
  /** service logs: how many lines, and whether to keep printing new ones. */
  logs?: { lines: number; follow: boolean };
  /** update: don't ask before restarting the service. */
  yes?: boolean;
}

export class CliUsageError extends Error {
  readonly exitCode = 2;

  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

export function parseCliArguments(
  args: readonly string[],
  environment: NodeJS.ProcessEnv = process.env,
  currentDirectory = process.cwd(),
  homeDirectory = os.homedir(),
): OpenTigCliConfig {
  let command: OpenTigCliCommand = 'start';
  let commandSelected = false;
  let serviceAction: OpenTigServiceAction | null = null;
  let hostValue: string | undefined;
  let portValue: string | undefined;
  let homeValue: string | undefined;
  let noBrowser = false;
  let noModifyPath = false;
  let linesValue: string | undefined;
  let follow = false;
  let yes = false;
  let optionsEnded = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (!optionsEnded && argument === '--') {
      optionsEnded = true;
      continue;
    }
    if (!optionsEnded && (argument === '--help' || argument === '-h')) return terminalConfig('help', homeDirectory);
    if (!optionsEnded && (argument === '--version' || argument === '-v')) return terminalConfig('version', homeDirectory);
    if (!optionsEnded && argument === '--no-browser') {
      noBrowser = true;
      continue;
    }
    if (!optionsEnded && argument === '--no-modify-path') {
      noModifyPath = true;
      continue;
    }
    if (!optionsEnded && (argument === '--follow' || argument === '-f')) {
      follow = true;
      continue;
    }
    if (!optionsEnded && (argument === '--yes' || argument === '-y')) {
      yes = true;
      continue;
    }
    if (!optionsEnded && argument.startsWith('--')) {
      const [name, inline] = splitOption(argument);
      if (!['--host', '--port', '--home', '--lines'].includes(name)) throw new CliUsageError(`Unknown option: ${name}. Use --host, --port, or --home.`);
      const value = inline ?? args[++index];
      if (value === undefined || value === '' || value.startsWith('-')) throw new CliUsageError(`Missing value for ${name}.`);
      if (name === '--host') hostValue = value;
      else if (name === '--port') portValue = value;
      else if (name === '--home') homeValue = value;
      else if (name === '--lines') linesValue = value;
      else throw new CliUsageError(`Unknown option: ${name}.`);
      continue;
    }
    if (!commandSelected && isCommand(argument)) {
      if (argument === 'help' || argument === 'version') {
        return terminalConfig(argument, homeDirectory);
      }
      command = argument;
      commandSelected = true;
      continue;
    }
    if (command === 'service' && serviceAction === null && isServiceAction(argument)) {
      serviceAction = argument;
      continue;
    }
    if (command === 'service' && serviceAction === null) throw new CliUsageError(`Unknown service action: ${argument}. Use install, status, start, stop, restart, logs, or uninstall.`);
    throw new CliUsageError(`Unexpected argument: ${argument}.\nRepositories are opened from the web UI, not from here.`);
  }

  if (noModifyPath && !(command === 'service' && serviceAction === 'install')) throw new CliUsageError('--no-modify-path is only supported by service install.');
  if ((linesValue !== undefined || follow) && serviceAction !== 'logs') throw new CliUsageError('--lines and --follow are only supported by service logs.');
  if (yes && command !== 'update') throw new CliUsageError('--yes is only supported by update.');
  if (noBrowser && command !== 'start') throw new CliUsageError('--no-browser is only supported by start; serve and services already run without opening a browser.');
  if ((command === 'pair' || command === 'reset-access' || command === 'update' || command === 'doctor') && (hostValue !== undefined || portValue !== undefined || noBrowser)) {
    throw new CliUsageError(`The ${command} command only accepts --home${command === 'update' ? ' and --yes' : ''}.`);
  }
  if (command === 'service' && serviceAction === null) throw new CliUsageError('The service command requires install, status, start, stop, restart, logs, or uninstall.');
  if (command === 'service' && serviceAction !== 'install' && (hostValue !== undefined || portValue !== undefined || noBrowser)) {
    throw new CliUsageError(`The service ${serviceAction} command only accepts --home.`);
  }

  if (command === 'pair' || command === 'reset-access' || command === 'update' || command === 'service' && serviceAction !== 'install') {
    return {
      command,
      serviceAction,
      host: DEFAULT_SERVER_HOST,
      port: DEFAULT_SERVER_PORT,
      home: resolvePath(homeValue ?? environment.OPENTIG_HOME ?? path.join(homeDirectory, '.opentig'), currentDirectory, 'home'),
      openBrowser: false,
      modifyPath: false,
      ...(serviceAction === 'logs' ? { logs: { lines: validateLines(linesValue), follow } } : {}),
      ...(command === 'update' ? { yes } : {}),
    };
  }

  const host = validateHost(hostValue ?? environment.OPENTIG_HOST ?? DEFAULT_SERVER_HOST);
  const environmentPort = environment.OPENTIG_PORT;
  const port = validatePort(portValue ?? environmentPort ?? String(DEFAULT_SERVER_PORT));
  const home = resolvePath(homeValue ?? environment.OPENTIG_HOME ?? path.join(homeDirectory, '.opentig'), currentDirectory, 'home');

  return {
    command,
    serviceAction,
    host,
    port,
    home,
    openBrowser: command === 'start' && !noBrowser,
    modifyPath: command === 'service' && !noModifyPath,
    ...(command === 'service' ? { chosen: { host: (hostValue ?? environment.OPENTIG_HOST) !== undefined, port: (portValue ?? environmentPort) !== undefined } } : {}),
  };
}

export function cliHelp(version: string): string {
  return `OpenTig ${version}

Usage:
  opentig [options]
  opentig start [options]
  opentig serve [options]
  opentig pair [--home <path>]
  opentig reset-access [--home <path>]
  opentig service <install|status|start|stop|restart|logs|uninstall> [options]
  opentig update [--yes] [--home <path>]
  opentig doctor [--home <path>]
  opentig help
  opentig version

Commands:
  start       Start OpenTig and open the one-use pairing link (default)
  serve       Start OpenTig without opening a browser; ideal for servers
  pair        Print a fresh five-minute code/link for a running server
  reset-access Restore browser access and startup listener settings on next restart
  service     Manage a background server (Linux, macOS, Windows)
  update      Update the background server to the latest release and restart it
  doctor      Check what OpenTig needs and say how to fix it; changes nothing
  help        Show this help
  version     Show the OpenTig version

Options:
  --host <host>       Listener host (default: ${DEFAULT_SERVER_HOST}; env: OPENTIG_HOST)
  --port <port>       Listener port (default: ${DEFAULT_SERVER_PORT}; env: OPENTIG_PORT)
  --home <path>       Data directory (default: ~/.opentig; env: OPENTIG_HOME)
  --no-browser        Do not open a browser in start mode
  --no-modify-path    service install: do not add <home>/bin to PATH
  --lines <count>     service logs: how many lines to print (default: ${DEFAULT_LOG_LINES})
  -f, --follow        service logs: keep printing new lines until Ctrl+C
  -y, --yes           update: do not ask before restarting the service
  -h, --help          Show help
  -v, --version       Show version

Examples:
  opentig start
  opentig serve
  opentig serve --host 127.0.0.1 --port 6767
  opentig pair --home ~/.opentig
  opentig service install --host 127.0.0.1 --port 6767
  opentig service status
  opentig service logs --follow
  opentig update

Repositories:
  Add, open, and switch server-side Git repositories from the web UI. The CLI
  starts one OpenTig instance and is never scoped to a project directory.

Pairing and remote access:
  Every browser needs the printed five-minute, one-use code. Open the printed
  link, or open https://your-domain.example/pair and paste the code there.
  A same-machine HTTPS tunnel can point directly to http://127.0.0.1:6767;
  no public URL needs to be registered in OpenTig. Use --host 0.0.0.0 only for
  a trusted LAN/VPN; pairing is still required.

Runtime behavior:
  serve runs in this terminal and stops when it closes. service install starts
  a background server and installs startup persistence; do not run both for
  the same home. Desktop runs its own server and needs a different port.
  The configured port is never changed silently. If it is occupied, OpenTig
  exits and names a free one for --port. Saved
  Settings → Web access take precedence over startup host/port options.
  Service installation checks the effective address before registering a service,
  and in a terminal offers a free port when the default one is taken. SIGINT and
  SIGTERM shut the server down cleanly. npx and bunx never install a service;
  service installation is explicit. Linux uses systemd with lingering; macOS
  and Windows start at login and stop at logout.
  service install also creates an opentig command for the managed runtime in
  <home>/bin and adds it to PATH (zsh, bash, or fish profile; Windows user
  Path), so npx installations need no global npm package. Uninstall removes both.

Requirements: Node.js 24 or later and Git. Plain bunx launches the Node shebang;
running OpenTig with the Bun runtime itself is not supported.`;
}

function terminalConfig(command: 'help' | 'version', home: string): OpenTigCliConfig {
  return {
    command,
    serviceAction: null,
    host: DEFAULT_SERVER_HOST,
    port: DEFAULT_SERVER_PORT,
    home: path.resolve(home, '.opentig'),
    openBrowser: false,
    modifyPath: false,
  };
}

function splitOption(argument: string): [string, string | undefined] {
  const separator = argument.indexOf('=');
  return separator < 0
    ? [argument, undefined]
    : [argument.slice(0, separator), argument.slice(separator + 1)];
}

function isCommand(value: string): value is OpenTigCliCommand {
  return value === 'start' || value === 'serve' || value === 'pair' || value === 'reset-access' || value === 'service' || value === 'update' || value === 'doctor' || value === 'help' || value === 'version';
}

function isServiceAction(value: string): value is OpenTigServiceAction {
  return ['install', 'status', 'start', 'stop', 'restart', 'logs', 'uninstall'].includes(value);
}

function validateLines(value: string | undefined): number {
  if (value === undefined) return DEFAULT_LOG_LINES;
  const lines = Number(value);
  if (!/^\d+$/.test(value) || lines < 1 || lines > 10_000) throw new CliUsageError('Lines must be an integer between 1 and 10000.');
  return lines;
}

function validateHost(value: string): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > 255 || /[\s/?#@\\]/.test(normalized)) throw new CliUsageError('Invalid host.');
  return normalized;
}

function validatePort(value: string): number {
  if (!/^\d+$/.test(value)) throw new CliUsageError('Port must be an integer between 1 and 65535.');
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new CliUsageError('Port must be an integer between 1 and 65535.');
  return port;
}

function resolvePath(value: string, currentDirectory: string, label: string): string {
  if (!value || /[\0\r\n]/.test(value)) throw new CliUsageError(`Invalid ${label}.`);
  return path.resolve(currentDirectory, value);
}
