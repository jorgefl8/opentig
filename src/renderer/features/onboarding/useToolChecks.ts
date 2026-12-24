import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiHarnessStatus } from '@shared/contracts';
import type { GitToolStatus } from '@shared/onboarding';
import { opentig } from '@/lib/opentig-api';

export interface ToolChecks {
  git: GitToolStatus | null;
  /** Every assistant OpenTig knows, as detected on this computer or server. */
  ai: AiHarnessStatus[] | null;
  checking: boolean;
  recheck(): void;
}

/** Git gates the app; AI assistants are optional and checked in parallel. */
export function useToolChecks(): ToolChecks {
  const [git, setGit] = useState<GitToolStatus | null>(null);
  const [ai, setAi] = useState<AiHarnessStatus[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(2);
  const forced = useRef(false);

  // A recheck keeps the previous results on screen until the new ones arrive.
  useEffect(() => {
    let active = true;
    const force = forced.current;
    const settle = () => { if (active) setPending(value => value - 1); };
    setPending(2);
    void opentig.app.gitStatus().then(
      value => { if (active) setGit(value); },
      reason => { if (active) setGit({ state: 'error', platform: 'other', message: reason instanceof Error ? reason.message : 'Could not check Git.' }); },
    ).finally(settle);
    void opentig.ai.statuses(force).then(
      values => { if (active) setAi(values); },
      () => { if (active) setAi([]); },
    ).finally(settle);
    return () => { active = false; };
  }, [attempt]);

  const recheck = useCallback(() => { forced.current = true; setAttempt(value => value + 1); }, []);
  return { git, ai, checking: pending > 0, recheck };
}
