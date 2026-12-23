import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Rows drawn beyond each edge of the scroll area, and how many it has to move before they are chosen again. */
const OVERSCAN = 12;
const STEP = 8;

/**
 * Which rows of a list of equal rows are in or near the part of `scrollRef` on
 * screen, for a list inside a row of another virtual list. It only reads the
 * scroll area: a second virtualizer on it would also write its position when the
 * row it is in comes back, which stops a scroll under way.
 */
export function useNearbyRows(scrollRef: RefObject<HTMLElement | null>, count: number, rowHeight: number) {
  const listRef = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState({ start: 0, end: 0 });
  const update = useCallback(() => {
    const scroll = scrollRef.current;
    const list = listRef.current;
    if (!scroll || !list) return;
    const above = scroll.getBoundingClientRect().top - list.getBoundingClientRect().top;
    const clamp = (row: number) => Math.max(0, Math.min(count, row));
    const start = clamp((Math.floor(above / rowHeight / STEP) * STEP) - OVERSCAN);
    const end = clamp((Math.ceil((above + scroll.clientHeight) / rowHeight / STEP) * STEP) + OVERSCAN);
    setRows((current) => current.start === start && current.end === end ? current : { start, end });
  }, [count, rowHeight, scrollRef]);
  // After every render: rows above may have opened or closed, which moves the list without a scroll.
  useLayoutEffect(update);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const observer = new ResizeObserver(update);
    observer.observe(scroll);
    scroll.addEventListener('scroll', update, { passive: true });
    return () => { observer.disconnect(); scroll.removeEventListener('scroll', update); };
  }, [scrollRef, update]);
  return { listRef, ...rows };
}
