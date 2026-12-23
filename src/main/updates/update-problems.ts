import { recordProblemSafely, type ProblemLogRecorder } from '../persistence/ProblemsLogStore';

export type UpdateStep = 'check' | 'download' | 'install';

const NETWORK = /net::ERR_|\b(?:ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|EPIPE)\b|fetch failed|timed? ?out|aborted|socket hang up/i;

/** Keeps the cause of a failed update in Problem history, and says in plain words what the person can do about it. */
export class UpdateProblems {
  /** Causes already recorded since the last check that worked: a computer left offline must not fill the history. */
  private readonly failedChecks = new Set<string>();

  constructor(private readonly log?: ProblemLogRecorder) {}

  checked(): void { this.failedChecks.clear(); }

  /** Records the cause and returns the reason to show. */
  failed(step: UpdateStep, error: unknown): string {
    const { code, cause } = describe(error);
    if (step !== 'check' || !this.failedChecks.has(cause)) {
      if (step === 'check') this.failedChecks.add(cause);
      recordProblemSafely(this.log, { level: step === 'check' ? 'warn' : 'error', source: 'server', operation: `update-${step}`, code, message: cause });
    }
    return reasonFor(step, code, cause);
  }
}

function reasonFor(step: UpdateStep, code: string | null, cause: string): string {
  const text = `${code ?? ''} ${cause}`;
  if (/\bENOSPC\b|out of disk space/.test(text)) return 'There is not enough free disk space.';
  if (step !== 'install') {
    if (/checksum|integrity|signature|not signed/i.test(text)) return 'The downloaded file did not pass its safety check and was discarded.';
    const status = Number(/\bHTTP(?:Error:)? (\d{3})\b|^\s*(\d{3}) /i.exec(cause)?.slice(1).find(Boolean));
    if (status === 403 || status === 429) return 'The update server is limiting requests from this network. Try again later.';
    if (status >= 500) return 'The update server is having problems. Try again in a few minutes.';
    if (NETWORK.test(text)) return 'OpenTig could not reach the update server. Check your connection and try again.';
  }
  return 'The cause is in Settings → Diagnostics → Problem history.';
}

/** electron-updater puts response headers and stack traces in the message, and fetch hides the cause one level down. */
function describe(error: unknown): { code: string | null; cause: string } {
  const chain = [error, error instanceof Error ? error.cause : undefined].filter((item) => item instanceof Error);
  const cause = chain.map((item) => item.message.split(/\n\s*(?:Headers:|at )/)[0]!.trim()).filter(Boolean).join(' ← ');
  const code = chain.map((item) => (item as NodeJS.ErrnoException).code).find((item) => typeof item === 'string');
  return { code: code ?? null, cause: cause || 'Unknown error' };
}
