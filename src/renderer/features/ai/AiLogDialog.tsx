import { useMemo, useState } from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import type { AiLogEntry } from '@shared/ai-log';
import { formatDateTime } from '@shared/date-format';
import { LogDialog, SortableHeader } from '@/components/LogDialog';
import { logTableFeatures, useLog, type LogSource } from '@/components/log-table';
import { StatusWord } from '@/components/StatusWord';
import { Dialog, DialogBody, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { opentig } from '@/lib/opentig-api';

interface AiLogDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

const OPERATION_LABEL: Record<AiLogEntry['operation'], string> = {
  'commit-message': 'commit message',
  'pull-request-draft': 'pull request draft',
};

const columnHelper = createColumnHelper<typeof logTableFeatures, AiLogEntry>();

const columns = columnHelper.columns([
  columnHelper.accessor('status', {
    header: ({ column }) => <SortableHeader column={column} label="Status" />,
    cell: ({ getValue }) => {
      const status = getValue();
      return <StatusWord tone={status === 'success' ? 'ready' : status === 'cancelled' ? 'neutral' : 'danger'}>{status}</StatusWord>;
    },
  }),
  columnHelper.accessor('harness', {
    header: ({ column }) => <SortableHeader column={column} label="Harness" />,
    cell: ({ getValue }) => <strong>{getValue()}</strong>,
  }),
  columnHelper.accessor('model', {
    header: ({ column }) => <SortableHeader column={column} label="Model" />,
    cell: ({ getValue }) => <span className="ai-log-model">{getValue()}</span>,
  }),
  columnHelper.accessor('operation', {
    header: ({ column }) => <SortableHeader column={column} label="Task" />,
    cell: ({ getValue }) => OPERATION_LABEL[getValue()],
  }),
  columnHelper.accessor((entry) => new Date(entry.at).getTime(), {
    id: 'at',
    header: ({ column }) => <SortableHeader column={column} label="Date" />,
    cell: ({ row }) => <time dateTime={row.original.at}>{formatDateTime(row.original.at, { seconds: true })}</time>,
  }),
  columnHelper.accessor('durationMs', {
    header: ({ column }) => <SortableHeader column={column} label="Duration" />,
    cell: ({ getValue }) => `${(getValue() / 1000).toFixed(1)}s`,
  }),
  columnHelper.accessor((entry) => (entry.usage.inputTokens ?? 0) + (entry.usage.outputTokens ?? 0), {
    id: 'usage',
    header: ({ column }) => <SortableHeader column={column} label="Usage" />,
    cell: ({ row }) => describeUsage(row.original),
  }),
  columnHelper.accessor('stagedFileCount', {
    header: ({ column }) => <SortableHeader column={column} label="Staged" />,
    cell: ({ getValue }) => getValue() ?? '—',
  }),
  columnHelper.display({
    id: 'notes',
    header: 'Notes',
    cell: ({ row }) => {
      const entry = row.original;
      const notes: { key: string; text: string; tone?: 'error' | 'warn'; detail?: string }[] = [];
      if (entry.errorCode) notes.push({ key: 'error', text: entry.errorCode, tone: 'error' });
      if (entry.errorMessage) notes.push({ key: 'error-message', text: entry.errorMessage, tone: 'error', detail: entry.errorMessage });
      if (entry.splitOffered === true) notes.push({ key: 'split', text: `split: ${entry.splitGroups} commits` });
      if (entry.splitRejectedReason) notes.push({ key: 'rejected', text: `split refused: ${entry.splitRejectedReason}`, tone: 'warn', detail: entry.splitRejectedReason });
      if (entry.splitBlockedReason) notes.push({ key: 'blocked', text: `no split: ${entry.splitBlockedReason}`, detail: entry.splitBlockedReason });
      if (entry.contextTruncated === true) notes.push({ key: 'truncated', text: 'context trimmed' });
      if (notes.length === 0) return null;
      return (
        <div className="ai-log-row-notes">
          {notes.map((note) => <LogNote key={note.key} text={note.text} tone={note.tone} detail={note.detail} />)}
        </div>
      );
    },
  }),
]);

const aiHistory: LogSource<AiLogEntry> = {
  name: 'the AI history',
  confirmClear: 'Delete the whole AI history? This cannot be undone.',
  read: () => opentig.ai.log(),
  clear: () => opentig.ai.clearLog(),
};

/**
 * Local history of AI runs. Reads the diagnostic log written by the main
 * process; it holds metadata only, never a prompt or any file content.
 */
export function AiLogDialog({ open, onOpenChange }: AiLogDialogProps) {
  const log = useLog(open, aiHistory);
  const { entries } = log;

  const totals = useMemo(() => {
    const failed = entries.filter((entry) => entry.status === 'failed').length;
    return {
      runs: entries.length,
      failed,
      // Only runs whose harness actually reported a figure are summed, so a
      // harness that reports nothing cannot look free.
      tokens: entries.reduce((total, entry) => total + (entry.usage.inputTokens ?? 0) + (entry.usage.outputTokens ?? 0), 0),
      cost: entries.reduce((total, entry) => total + (entry.usage.costUsd ?? 0), 0),
      costed: entries.filter((entry) => entry.usage.costUsd !== null).length,
    };
  }, [entries]);

  return (
    <LogDialog
      open={open}
      onOpenChange={onOpenChange}
      title="AI history"
      description="Recent generations on this machine. Prompts and file contents are never recorded."
      closeLabel="Close AI history"
      loadingText="Reading history…"
      emptyText="No generations recorded yet. Generate a commit message and it will show up here."
      log={log}
      rows={entries}
      columns={columns}
      totals={<>
        <span><strong>{totals.runs}</strong> runs</span>
        <span><strong>{totals.failed}</strong> failed</span>
        <span><strong>{formatCount(totals.tokens)}</strong> tokens</span>
        {totals.costed > 0 && <span><strong>${totals.cost.toFixed(4)}</strong> reported by {totals.costed} of {totals.runs}</span>}
      </>}
    />
  );
}

const NOTE_PREVIEW = 140;

function LogNote({ text, tone, detail }: { text: string; tone?: 'error' | 'warn' | undefined; detail?: string | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const preview = text.length > NOTE_PREVIEW ? `${text.slice(0, NOTE_PREVIEW - 1)}…` : text;
  const className = `ai-log-note ${tone ?? ''}`;
  if (!detail) return <span className={className}>{preview}</span>;
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<button type="button" className={className} onClick={() => setExpanded(true)} aria-label="Read generation details" />}>
          {preview}
        </TooltipTrigger>
        <TooltipContent className="max-w-md">{detail}</TooltipContent>
      </Tooltip>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogPopup size="form">
          <DialogHeader close="Close details"><DialogTitle>Generation details</DialogTitle></DialogHeader>
          <DialogBody><DialogDescription className="whitespace-pre-wrap break-words">{detail}</DialogDescription></DialogBody>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function describeUsage(entry: AiLogEntry): string {
  const { inputTokens, outputTokens, costUsd } = entry.usage;
  if (inputTokens === null && outputTokens === null) return 'no usage reported';
  const tokens = `${formatCount(inputTokens ?? 0)} in · ${formatCount(outputTokens ?? 0)} out`;
  return costUsd === null ? tokens : `${tokens} · $${costUsd.toFixed(4)}`;
}

function formatCount(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
}
