import { randomUUID } from 'node:crypto';
import type { CliSignIn } from '../../shared/contracts';
import type { CliProcessRunner, RunningCli } from './CliProcessRunner';
import { stripAnsi } from './providers/provider-utils';

/** How long the providers' own codes last. */
export const SIGN_IN_TIMEOUT_MS = 15 * 60_000;
/** An ended sign-in is remembered this long, for a page that was away to learn how it went. */
const ENDED_KEPT_MS = 5 * 60_000;
const MAX_OUTPUT = 64 * 1024;

/** A CLI's own sign-in command: one that prints a link, which works from any device. */
export interface SignInCommand {
  label: string;
  args: string[];
  /** Whose links to hand over. */
  hosts: string[];
  /** Where the code to type on the page is in the output; without it, the page gives one to paste back. */
  code: RegExp | null;
  /** What to run in a terminal instead. */
  hint: string;
  /** Why it may not start. */
  startProblem?: string;
}

interface SignInRecord {
  owner: string;
  account: string;
  command: SignInCommand;
  value: CliSignIn;
  process: RunningCli | null;
  end?: CliSignIn['state'];
  output: string;
  expiry?: NodeJS.Timeout;
  signedIn(): Promise<void> | void;
}

/** Runs the CLIs' own sign-ins and hands over their link and code. Their credentials are never read or kept. */
export class CliSignIns {
  private readonly records = new Map<string, SignInRecord>();

  constructor(private readonly runner: CliProcessRunner, private readonly gone: () => Error) {}

  /** One at a time for each `account`: a new one takes the place of the last. */
  start(owner: string, account: string, command: SignInCommand, executable: string, options: {
    cwd: string; env: Record<string, string>; removeEnv: string[]; signedIn(): Promise<void> | void;
  }): CliSignIn {
    for (const [id, record] of this.records) if (record.account === account && record.process) this.stop(id, 'cancelled');
    const id = randomUUID();
    const record: SignInRecord = { owner, account, command, process: null, output: '', signedIn: options.signedIn, value: { id, state: 'starting', needsCode: command.code === null } };
    this.records.set(id, record);
    record.process = this.runner.start(executable, command.args, {
      cwd: options.cwd,
      // The page shows the link: a browser opened by the CLI would open on the computer it runs on.
      env: { ...options.env, NO_COLOR: '1', ...(process.platform === 'win32' ? {} : { BROWSER: 'true' }) },
      removeEnv: options.removeEnv,
      onOutput: (text) => this.read(record, text),
    });
    record.expiry = setTimeout(() => this.stop(id, 'expired'), SIGN_IN_TIMEOUT_MS).unref();
    void record.process.finished.then((exitCode) => this.ended(record, exitCode));
    return record.value;
  }

  status(owner: string, id: string): CliSignIn {
    return this.record(owner, id).value;
  }

  submitCode(owner: string, id: string, code: string): CliSignIn {
    const record = this.record(owner, id);
    if (record.value.state === 'waiting' && record.value.needsCode && record.process) {
      record.value = { ...record.value, state: 'checking' };
      record.process.write(`${code}\n`);
    }
    return record.value;
  }

  cancel(owner: string, id: string): void {
    if (this.records.get(id)?.owner === owner) this.stop(id, 'cancelled');
  }

  close(): void {
    for (const [id, record] of this.records) if (record.process) this.stop(id, 'cancelled');
  }

  private read(record: SignInRecord, text: string): void {
    if (record.value.state !== 'starting') return;
    record.output = (record.output + text).slice(-MAX_OUTPUT);
    const { hosts, code: codePattern } = record.command;
    const output = stripAnsi(record.output);
    // Whatever follows the link shows it arrived whole.
    const url = [...output.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)].map(([link]) => link).find((link) => {
      const host = URL.canParse(link) ? new URL(link).hostname : '';
      return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    });
    const code = codePattern?.exec(output)?.[1];
    if (!url || (codePattern && !code)) return;
    record.output = '';
    record.value = { ...record.value, state: 'waiting', url, ...(code ? { code } : {}) };
  }

  private async ended(record: SignInRecord, exitCode: number | null): Promise<void> {
    clearTimeout(record.expiry);
    record.process = null;
    record.output = '';
    const { id, needsCode, state: before } = record.value;
    const state = record.end ?? (exitCode === 0 ? 'succeeded' : 'failed');
    const { label, hint, startProblem } = record.command;
    // Told as done only once what was signed in to can be used.
    if (state === 'succeeded') await Promise.resolve(record.signedIn()).catch(() => undefined);
    // The link and the code go with the sign-in they belong to.
    record.value = {
      id, needsCode, state,
      ...(state !== 'failed' ? {} : {
        message: before === 'checking' ? 'The code wasn\'t accepted. It may be incomplete, expired, or from an earlier attempt. Start again to get a new one.'
          : before === 'starting' ? `${label} couldn't start the sign-in.${startProblem ? ` ${startProblem}` : ''} You can run ${hint} in a terminal instead.`
            : `${label} ended the sign-in. Start again, or run ${hint} in a terminal.`,
      }),
    };
    setTimeout(() => this.records.delete(id), ENDED_KEPT_MS).unref();
  }

  private stop(id: string, state: 'cancelled' | 'expired'): void {
    const record = this.records.get(id);
    if (!record?.process) return;
    record.end ??= state;
    record.process.stop();
  }

  private record(owner: string, id: string): SignInRecord {
    const record = this.records.get(id);
    if (!record || record.owner !== owner) throw this.gone();
    return record;
  }
}
