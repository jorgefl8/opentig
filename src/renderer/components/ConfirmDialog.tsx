import { useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { Spinner } from '@/components/ui/spinner';

/**
 * A question to answer before something happens. The title says what will happen and the button names
 * the action; red is only for what can't be taken back. It can't be left while the answer is being sent.
 */
export function ConfirmDialog({ open = true, title, description, children, confirmLabel, busyLabel, icon, destructive = false, busy = false, disabled = false, error, extra, onConfirm, onCancel }: {
  open?: boolean;
  title: ReactNode;
  description: ReactNode;
  /** What it applies to, or anything to choose before answering. */
  children?: ReactNode;
  confirmLabel: ReactNode;
  /** The button while it works. */
  busyLabel?: string;
  icon?: ReactNode;
  destructive?: boolean;
  busy?: boolean;
  disabled?: boolean;
  error?: ReactNode;
  /** Another answer, between Cancel and the main one. */
  extra?: ReactNode;
  onConfirm(): void;
  onCancel(): void;
}) {
  // Enter, pressed without reading, leaves things as they are.
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel(); }}>
      <DialogPopup size="small" locked={busy} initialFocus={cancel}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {(children || error) && <DialogBody>{children}<DialogError>{error}</DialogError></DialogBody>}
        <DialogFooter>
          <Button ref={cancel} variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
          {extra}
          <Button variant={destructive ? 'destructive' : 'default'} disabled={busy || disabled} onClick={onConfirm}>
            {busy ? <Spinner /> : icon}{busy && busyLabel ? <ShimmeringText text={busyLabel} /> : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
