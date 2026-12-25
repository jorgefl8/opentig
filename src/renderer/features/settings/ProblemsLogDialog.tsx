import { useMemo } from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import { formatDateTime } from '@shared/date-format';
import { groupProblemLogEntries, type ProblemLogEntry, type ProblemLogGroup } from '@shared/problems-log';
import { LogDialog, SortableHeader } from '@/components/LogDialog';
import { logTableFeatures, useLog, type LogSource } from '@/components/log-table';
import { StatusWord } from '@/components/StatusWord';
import { opentig } from '@/lib/opentig-api';

interface ProblemsLogDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
}

const columnHelper = createColumnHelper<typeof logTableFeatures, ProblemLogGroup>();

const columns = columnHelper.columns([
  columnHelper.accessor('level', {
    header: ({ column }) => <SortableHeader column={column} label="Level" />,
    cell: ({ getValue }) => {
      const level = getValue();
      return <StatusWord tone={level === 'warn' ? 'attention' : 'danger'}>{level}</StatusWord>;
    },
  }),
  columnHelper.accessor('operation', {
    header: ({ column }) => <SortableHeader column={column} label="Operation" />,
    cell: ({ getValue }) => <strong>{getValue()}</strong>,
  }),
  columnHelper.accessor('code', {
    header: ({ column }) => <SortableHeader column={column} label="Code" />,
    cell: ({ getValue }) => getValue() ?? '—',
  }),
  columnHelper.accessor('count', {
    header: ({ column }) => <SortableHeader column={column} label="Times" />,
    cell: ({ getValue }) => getValue(),
  }),
  columnHelper.accessor((group) => new Date(group.lastAt).getTime(), {
    id: 'at',
    header: ({ column }) => <SortableHeader column={column} label="Last seen" />,
    cell: ({ row }) => (
      <>
        <time dateTime={row.original.lastAt}>{formatDateTime(row.original.lastAt, { seconds: true })}</time>
        {row.original.count > 1 && <small className="ai-log-first-seen">First: <time dateTime={row.original.firstAt}>{formatDateTime(row.original.firstAt, { seconds: true })}</time></small>}
      </>
    ),
  }),
  columnHelper.accessor('message', {
    header: ({ column }) => <SortableHeader column={column} label="Message" />,
    cell: ({ getValue }) => <span className="ai-log-model">{getValue()}</span>,
  }),
]);

const localProblems: LogSource<ProblemLogEntry> = {
  name: 'local problems',
  confirmClear: 'Delete the local problem history? This cannot be undone.',
  read: () => opentig.diagnostics.list(),
  clear: () => opentig.diagnostics.clear(),
};

export function ProblemsLogDialog({ open, onOpenChange }: ProblemsLogDialogProps) {
  const log = useLog(open, localProblems);
  const { entries } = log;

  const groups = useMemo(() => groupProblemLogEntries(entries), [entries]);
  const errors = useMemo(() => entries.filter((entry) => entry.level === 'error').length, [entries]);

  return (
    <LogDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Problem history"
      description="Recent local failures on this machine. Prompts and file contents are never recorded."
      closeLabel="Close problem history"
      loadingText="Reading problems…"
      emptyText="No local problems recorded yet. Failed Git, file, and network operations will show up here."
      log={log}
      rows={groups}
      columns={columns}
      totals={<>
        <span><strong>{groups.length}</strong> different problems</span>
        <span><strong>{entries.length}</strong> recorded</span>
        <span><strong>{errors}</strong> errors</span>
      </>}
    />
  );
}
