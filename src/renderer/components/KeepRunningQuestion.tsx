import { useEffect, useState } from 'react';
import { ASK_BEFORE_CLOSING_EVENT, type OpenTigBackgroundApi } from '@shared/desktop-api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from '@/components/ui/dialog';

/** Asked once, when closing the window would disconnect a paired browser. Dismissing it keeps the window open. */
export function KeepRunningQuestion({ background }: { background: OpenTigBackgroundApi }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ask = (event: Event) => { event.preventDefault(); setError(null); setOpen(true); };
    window.addEventListener(ASK_BEFORE_CLOSING_EVENT, ask);
    return () => window.removeEventListener(ASK_BEFORE_CLOSING_EVENT, ask);
  }, []);

  const answer = async (keepRunning: boolean) => {
    setSaving(true);
    try { await background.answerClose(keepRunning); setOpen(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setSaving(false); }
  };
  return <Dialog open={open} onOpenChange={(next) => { if (!saving) setOpen(next); }}>
    <DialogPopup size="small" locked={saving}>
      <DialogHeader>
        <DialogTitle>Keep OpenTig running?</DialogTitle>
        <DialogDescription>A browser is connected through this app. If OpenTig quits, it loses the connection until you open it again. You can change this later in Settings.</DialogDescription>
      </DialogHeader>
      {error && <DialogBody><DialogError>{error}</DialogError></DialogBody>}
      <DialogFooter>
        <Button variant="ghost" disabled={saving} onClick={() => void answer(false)}>Quit</Button>
        <Button autoFocus disabled={saving} onClick={() => void answer(true)}>Keep running</Button>
      </DialogFooter>
    </DialogPopup>
  </Dialog>;
}
