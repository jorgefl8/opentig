import { cleanEnvironment } from './CliEnvironment';
import { execa } from 'execa';
import { AiOperationError } from '../../shared/errors';
import { resolveProcessCommand } from '../process/resolveProcessCommand';
import { describeCliProcess, performanceLabel, timedProcess } from '../performance/PerformanceLog';

export interface CliRunOptions {
  cwd?: string;
  stdin?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  /** Past `maxOutputBytes`, return what was read, marked `truncated`, instead of failing. */
  allowTruncatedOutput?: boolean;
  signal?: AbortSignal;
  removeEnv?: string[];
  env?: Record<string, string>;
  /** Names the work in the performance log. */
  operation?: string;
}

export interface CliRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** Output stopped at `maxOutputBytes` (see `allowTruncatedOutput`): the process was stopped there. */
  truncated?: true;
}

/** A command that talks while it runs, such as a sign-in. */
export interface RunningCli {
  write(text: string): void;
  stop(): void;
  /** Its exit code; null when it was stopped or never started. */
  finished: Promise<number | null>;
}

export class CliProcessRunner {
  private readonly active = new Set<AbortController>();
  private readonly idleWaiters = new Set<() => void>();
  private closePromise: Promise<void> | null = null;

  async run(command: string, args: string[], options: CliRunOptions = {}): Promise<CliRunResult> {
    const timeoutMs = options.timeoutMs ?? 15_000;
    const maxOutputBytes = options.maxOutputBytes ?? 2 * 1024 * 1024;
    const environment = cleanEnvironment(Object.fromEntries(
      Object.entries({ ...process.env, ...options.env }).filter((entry): entry is [string, string] => entry[1] !== undefined),
    ));
    for (const key of options.removeEnv ?? []) delete environment[key];

    if (this.closePromise || options.signal?.aborted) throw cancelled();
    const lifecycle = new AbortController();
    this.active.add(lifecycle);
    const signal = options.signal
      ? AbortSignal.any([options.signal, lifecycle.signal])
      : lifecycle.signal;
    let resolvedCommand;
    let result;
    try {
      resolvedCommand = resolveProcessCommand(command, options.cwd ?? process.cwd(), environment);
      const file = resolvedCommand.file;
      result = await timedProcess(() => ({
        ...describeCliProcess(command, args),
        ...(options.operation ? { operation: performanceLabel(options.operation, 'unknown') } : {}),
      }), () => execa(file, args, {
        ...(options.cwd ? { cwd: options.cwd } : {}),
        cancelSignal: signal,
        env: environment,
        extendEnv: false,
        shell: false,
        windowsHide: true,
        cleanup: true,
        killDescendants: true,
        timeout: timeoutMs,
        maxBuffer: maxOutputBytes,
        // Text is counted in characters, which can be three bytes each: output kept up to a limit is counted in bytes.
        ...(options.allowTruncatedOutput ? { encoding: 'buffer' as const } : {}),
        input: options.stdin ?? '',
        stripFinalNewline: false,
        reject: false,
      }), (finished) => finished.exitCode === 0).catch((error: unknown) => {
        if (signal.aborted) throw cancelled();
        throw processFailed(error);
      });
    } finally {
      this.active.delete(lifecycle);
      if (this.active.size === 0) {
        for (const resolve of this.idleWaiters) resolve();
        this.idleWaiters.clear();
      }
    }

    if (result.isCanceled) throw cancelled();
    if (result.timedOut) {
      throw new AiOperationError({ code: 'AI_TIMEOUT', operation: 'ai-process', message: 'Generation took too long.', retryable: true });
    }
    if (result.isMaxBuffer && options.allowTruncatedOutput && resolvedCommand.found) {
      return { exitCode: 0, stdout: textOf(result.stdout), stderr: textOf(result.stderr), truncated: true };
    }
    if (result.isMaxBuffer) {
      throw new AiOperationError({ code: 'AI_CONTEXT_TOO_LARGE', operation: 'ai-process', message: 'The AI tool produced too much output.' });
    }
    if (result.exitCode === undefined || !resolvedCommand.found) {
      throw processFailed(result);
    }
    return { exitCode: result.exitCode, stdout: textOf(result.stdout), stderr: textOf(result.stderr) };
  }

  /** Starts a command and hands over its output as it comes, none of which is kept or logged. */
  start(command: string, args: string[], options: Pick<CliRunOptions, 'cwd' | 'env' | 'removeEnv'> & { onOutput(text: string): void }): RunningCli {
    if (this.closePromise) throw cancelled();
    const environment = cleanEnvironment({ ...process.env, ...options.env });
    for (const key of options.removeEnv ?? []) delete environment[key];
    const lifecycle = new AbortController();
    this.active.add(lifecycle);
    const { file } = resolveProcessCommand(command, options.cwd ?? process.cwd(), environment);
    const child = execa(file, args, {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      cancelSignal: lifecycle.signal, env: environment, extendEnv: false, shell: false, windowsHide: true,
      cleanup: true, killDescendants: true, stdin: 'pipe', buffer: false, reject: false,
    });
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', options.onOutput);
    // Ending before an answer is written is not a failure of its own.
    child.stdin.on('error', () => undefined);
    const finished = child.then((result) => result.exitCode ?? null, () => null).finally(() => {
      this.active.delete(lifecycle);
      if (this.active.size === 0) for (const resolve of [...this.idleWaiters]) resolve();
    });
    return { write: (text) => { child.stdin.write(text); }, stop: () => lifecycle.abort(), finished };
  }

  close(timeoutMs = 2_000): Promise<void> {
    this.closePromise ??= this.closeOwnedProcesses(timeoutMs);
    return this.closePromise;
  }

  private async closeOwnedProcesses(timeoutMs: number): Promise<void> {
    for (const controller of this.active) controller.abort();
    if (this.active.size === 0) return;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timeout);
        this.idleWaiters.delete(finish);
        resolve();
      };
      const timeout = setTimeout(finish, timeoutMs);
      this.idleWaiters.add(finish);
    });
  }
}

/** Output read as bytes, as text; a character cut at the limit becomes U+FFFD. */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value : value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('utf8') : '';
}

function cancelled(): AiOperationError {
  return new AiOperationError({ code: 'AI_CANCELLED', operation: 'ai-process', message: 'Generation canceled.' });
}

export class CliLaunchError extends AiOperationError {
  constructor(readonly reason: 'missing' | 'permission' | 'format' | 'unknown') {
    super({ code: 'AI_PROCESS_FAILED', operation: 'ai-process', message: 'Could not start the AI tool.' });
  }
}

function processFailed(error?: unknown): CliLaunchError {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  return new CliLaunchError(code === 'ENOENT' ? 'missing' : code === 'EACCES' || code === 'EPERM' ? 'permission' : code === 'ENOEXEC' ? 'format' : 'unknown');
}
