import { useCallback, useEffect, useState } from 'react';
import { createSortedRowModel, rowSortingFeature, tableFeatures } from '@tanstack/react-table';
import { sileo } from 'sileo';

export const logTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

/** Where a log is read and cleared. Keep it outside the component: a new one reads the log again. */
export interface LogSource<TEntry> {
  /** What messages call it, such as "the AI history". */
  name: string;
  confirmClear: string;
  read(): Promise<TEntry[]>;
  clear(): Promise<void>;
}

/** A local log, read each time its dialog opens. */
export function useLog<TEntry>(open: boolean, source: LogSource<TEntry>) {
  const [entries, setEntries] = useState<TEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setEntries(await source.read()); }
    catch (reason) { sileo.error({ title: `Could not read ${source.name}`, description: messageOf(reason) }); }
    finally { setLoading(false); }
  }, [source]);

  useEffect(() => { if (open) void load(); }, [load, open]);

  const clear = async () => {
    if (!window.confirm(source.confirmClear)) return;
    try {
      await source.clear();
      setEntries([]);
    } catch (reason) {
      sileo.error({ title: `Could not clear ${source.name}`, description: messageOf(reason) });
    }
  };

  return { entries, loading, load, clear };
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'An unexpected error occurred.';
}
