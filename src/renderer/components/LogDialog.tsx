import { useState, type ReactNode } from 'react';
import { useTable, type SortingState, type TableOptions } from '@tanstack/react-table';
import { IconArrowsSort, IconRefresh, IconSortAscending, IconSortDescending, IconTrash } from '@tabler/icons-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { Spinner } from '@/components/ui/spinner';
import { logTableFeatures } from '@/components/log-table';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface SortableColumn {
  getIsSorted(): false | 'asc' | 'desc';
  toggleSorting(desc?: boolean): void;
}

export function SortableHeader<TColumn extends SortableColumn>({ column, label }: { column: TColumn; label: string }) {
  const sorted = column.getIsSorted();
  return (
    <button type="button" className="ai-log-sort-button" onClick={() => column.toggleSorting(sorted === 'asc')}>
      {label}
      {sorted === 'asc' && <IconSortAscending size={13} />}
      {sorted === 'desc' && <IconSortDescending size={13} />}
      {!sorted && <IconArrowsSort size={13} className="ai-log-sort-idle" />}
    </button>
  );
}

interface LogDialogProps<TRow extends object> {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description: string;
  closeLabel: string;
  loadingText: string;
  emptyText: string;
  log: { loading: boolean; load(): Promise<void>; clear(): Promise<void> };
  rows: TRow[];
  columns: TableOptions<typeof logTableFeatures, TRow>['columns'];
  /** The figures above the table. */
  totals: ReactNode;
}

/** A local log as a table to sort, refresh and clear. */
export function LogDialog<TRow extends object>({ open, onOpenChange, title, description, closeLabel, loadingText, emptyText, log, rows, columns, totals }: LogDialogProps<TRow>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useTable({
    features: logTableFeatures,
    data: rows,
    columns,
    onSortingChange: setSorting,
    state: { sorting },
  });
  const empty = rows.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup size="table">
        <DialogHeader close={closeLabel} actions={<>
            <Button variant="ghost" size="sm" disabled={log.loading} onClick={() => void log.load()}>
              {log.loading ? <Spinner /> : <IconRefresh />} Refresh
            </Button>
            <Button variant="ghost" size="sm" disabled={empty} onClick={() => void log.clear()}><IconTrash /> Clear</Button>
        </>}>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {!empty && <div className="ai-log-totals">{totals}</div>}

        <DialogBody className="ai-log-body">
          {log.loading && empty && <div className="view-loading" role="status"><Spinner className="view-spinner" /> <ShimmeringText text={loadingText} /></div>}
          {!log.loading && empty && <p className="ai-log-empty">{emptyText}</p>}
          {!empty && (
            <div className="ai-log-table-wrap">
              <Table>
                <TableHeader>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <TableRow key={headerGroup.id}>
                      {headerGroup.headers.map((header) => (
                        <TableHead key={header.id}>
                          {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                        </TableHead>
                      ))}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody>
                  {table.getRowModel().rows.map((row) => (
                    <TableRow key={row.id}>
                      {row.getAllCells().map((cell) => (
                        <TableCell key={cell.id}><table.FlexRender cell={cell} /></TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogBody>
      </DialogPopup>
    </Dialog>
  );
}
