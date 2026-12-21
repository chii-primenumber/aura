import React, { useCallback, useEffect, useRef, useState } from 'react';

export function useModalPresence(open: boolean, maxExitMs = 450) {
  const [exiting, setExiting] = useState(false);
  const prev = useRef(open);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<number>(0);

  // Synchronously stay active on the exact render commit where open transitions true -> false
  // so setModalActive(false) never fires prematurely before exit animation runs.
  const justClosed = prev.current && !open;

  const clearPending = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
  }, []);

  React.useLayoutEffect(() => {
    if (prev.current && !open) {
      setExiting(true);
      clearPending();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = 0;
        setExiting(false);
      }, maxExitMs);
    }
    if (open) {
      clearPending();
      setExiting(false);
    }
    prev.current = open;
  }, [open, maxExitMs, clearPending]);

  useEffect(() => clearPending, [clearPending]);

  const onExitComplete = useCallback(() => {
    clearPending();
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        setExiting(false);
      });
    });
  }, [clearPending]);

  return { active: open || exiting || justClosed, onExitComplete };
}
