import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { IconSettings } from '@tabler/icons-react';
import { Combobox, ComboboxContent, ComboboxGroup, ComboboxGroupLabel, ComboboxInput, ComboboxItem, ComboboxList, ComboboxTrigger } from '@/components/ui/combobox';
import { Kbd } from '@/components/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMobileLayout } from '@/lib/use-mobile-layout';
import { cn } from '@/lib/utils';
import { pickerItemMatches } from './searchable-picker-filter';

export interface SearchablePickerItem {
  value: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  trailing?: ReactNode;
  tooltip?: string;
  search?: string;
  disabled?: boolean;
  pinned?: boolean;
  /** Shown in place of the description, in a tone, while the search keeps matching the description. */
  note?: { text: string; tone: 'success' | 'warning' | 'error' } | null | undefined;
}

export interface SearchablePickerGroup {
  id: string;
  label: string;
  items: SearchablePickerItem[];
}

export interface SearchablePickerAction {
  label: string;
  /** Defaults to the settings icon, which suits "Manage…" rows. */
  icon?: ReactNode;
  /** The command's key combination, shown at the end of the row. */
  shortcut?: string;
  onClick(): void;
}

interface SearchablePickerProps {
  groups: SearchablePickerGroup[];
  value: string;
  onValueChange(value: string): void;
  label: string;
  triggerLabel: string;
  icon?: ReactNode;
  triggerId?: string;
  size?: 'sm' | 'default';
  /** Tooltip for the trigger, also used when its label fits. */
  triggerHint?: string;
  /** Replaces the trigger's default up and down chevrons. */
  triggerIndicator?: ReactElement | undefined;
  triggerClassName?: string;
  contentClassName?: string;
  shortcut?: string;
  placeholder: string;
  management?: SearchablePickerAction[] | undefined;
  /** Says something about the current state above the list, without being one of its choices. */
  notice?: ReactNode;
  /** A control at the end of the search box, for something done to the rows the list shows. */
  searchAction?: ReactNode;
  disabled?: boolean | undefined;
  align?: 'start' | 'end';
  open?: boolean;
  onOpenChange?(open: boolean): void;
  focusSearch?: boolean;
  /** Shows the search and the list in place, for a sheet that already is the popup: no trigger, and `onOpenChange` asks the sheet to close. */
  inline?: boolean;
  /** The search as typed; it empties when the picker closes, without a call. */
  onSearchChange?(query: string): void;
}

/** Compact selection for toolbars and forms; optional management actions stay outside the listbox. */
export function SearchablePicker({ groups, value, onValueChange, label, triggerLabel, icon, triggerHint, triggerIndicator,
  triggerId, size = 'sm', triggerClassName, contentClassName, shortcut, placeholder, management, notice, searchAction, disabled, align = 'end',
  open: controlledOpen, onOpenChange, focusSearch = true, inline = false, onSearchChange,
}: SearchablePickerProps) {
  const comboboxId = useId();
  // A sheet is as tall as its list: keeping the height it had when the search began stops it shrinking as rows leave.
  const body = useRef<HTMLDivElement>(null);
  const [inlineHeight, setInlineHeight] = useState<number>();
  // Focusing the search on a phone opens the keyboard, which leaves the list almost no room to scroll.
  const mobile = useMobileLayout();
  const [internalOpen, setInternalOpen] = useState(false);
  const [query, setQuery] = useState('');
  const open = inline || (controlledOpen ?? internalOpen);
  const [scrolling, setScrolling] = useState(false);
  const [highlight, setHighlight] = useState({ index: -1, scroll: false });
  const triggerCopy = useRef<HTMLSpanElement>(null);
  const [triggerTruncated, setTriggerTruncated] = useState(false);
  useLayoutEffect(() => {
    const element = triggerCopy.current;
    if (!element) return;
    const measure = () => setTriggerTruncated(element.scrollWidth > element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [triggerLabel]);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (scrollTimer.current !== null) clearTimeout(scrollTimer.current); }, []);
  const dismissScrollingTooltips = () => {
    setScrolling(true);
    if (scrollTimer.current !== null) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => { scrollTimer.current = null; setScrolling(false); }, 150);
  };
  const items = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const selected = items.find((item) => item.value === value) ?? null;
  const needle = query.trim().toLocaleLowerCase();
  const filtered = useMemo(() => groups.map((group) => ({ ...group, items: group.items.filter((item) => pickerItemMatches(group.label, item, needle)) }))
    .filter((group) => group.items.length > 0), [groups, needle]);
  const filteredItems = useMemo(() => filtered.flatMap(group => group.items), [filtered]);
  // Small menus keep their ordinary layout; large menus mount only a viewport and overscan.
  const virtualized = filteredItems.length >= 100;
  const changeOpen = (next: boolean) => {
    setInternalOpen(next);
    if (!next) {
      setQuery('');
      setHighlight({ index: -1, scroll: false });
      setScrolling(false);
      if (scrollTimer.current !== null) clearTimeout(scrollTimer.current);
      scrollTimer.current = null;
    }
    onOpenChange?.(next);
  };

  const content = <>
    <ComboboxInput placeholder={placeholder} aria-label={placeholder} trailing={searchAction} />
    {notice}
    {virtualized ? <VirtualPickerList query={needle} groups={filtered} selectedIndex={selected ? filteredItems.indexOf(selected) : -1} highlight={highlight} scrolling={scrolling} label={label} comboboxId={comboboxId} onScroll={dismissScrollingTooltips} /> : <ComboboxList className="searchable-picker-list" aria-label={label} onScroll={dismissScrollingTooltips} onWheelCapture={dismissScrollingTooltips}>
      {filtered.length === 0 && <div className="searchable-picker-empty" role="status">No matches</div>}
      {filtered.map((group) => (
        <ComboboxGroup key={group.id}>
          {group.label && <ComboboxGroupLabel className="searchable-picker-group">{group.label}</ComboboxGroupLabel>}
          {group.items.map(item => {
            const index = filteredItems.indexOf(item);
            return <PickerOption key={item.value} item={item} scrolling={scrolling} index={index} id={`${comboboxId}-${index}`} />;
          })}
        </ComboboxGroup>
      ))}
    </ComboboxList>}
    {management && <div className="searchable-picker-footer">
      {management.map((action) => (
        <button key={action.label} type="button" aria-keyshortcuts={action.shortcut?.replace('Ctrl', 'Control')} onClick={() => { changeOpen(false); action.onClick(); }}>
          {action.icon ?? <IconSettings />} {action.label}
          {action.shortcut && <Kbd className="ml-auto">{action.shortcut}</Kbd>}
        </button>
      ))}
    </div>}
  </>;

  return (
    <Combobox
      id={comboboxId}
      inline={inline}
      items={items}
      filteredItems={filteredItems}
      virtualized={virtualized}
      onItemHighlighted={(_item, details) => setHighlight({ index: details.index, scroll: details.reason !== 'pointer' })}
      value={selected}
      open={open}
      onOpenChange={changeOpen}
      inputValue={query}
      onInputValueChange={(next) => {
        if (inline && query === '' && next !== '') setInlineHeight(body.current?.offsetHeight);
        setQuery(next);
        onSearchChange?.(next);
      }}
      filter={null}
      disabled={disabled}
      itemToStringLabel={(item: SearchablePickerItem | null) => item?.label ?? ''}
      itemToStringValue={(item: SearchablePickerItem | null) => item?.value ?? ''}
      isItemEqualToValue={(a: SearchablePickerItem | null, b: SearchablePickerItem | null) => a?.value === b?.value}
      onValueChange={(item: SearchablePickerItem | null) => {
        if (!item || item.disabled) return;
        changeOpen(false);
        if (item.value !== value) onValueChange(item.value);
      }}
    >
      {inline ? <div ref={body} className={cn('searchable-picker searchable-picker-inline', contentClassName)} style={{ flexBasis: inlineHeight }}>{content}</div> : <>
      <Tooltip disabled={(!triggerTruncated && !triggerHint) || open || disabled}>
        <TooltipTrigger id={triggerId} render={<ComboboxTrigger size={size} className={triggerClassName} indicator={triggerIndicator} aria-label={label} aria-keyshortcuts={shortcut} />}>
          {icon}
          <span ref={triggerCopy} className="min-w-0 flex-1 truncate text-left">{triggerLabel}</span>
        </TooltipTrigger>
        <TooltipContent className="break-all">{triggerTruncated ? [triggerLabel, triggerHint].filter(Boolean).join(' · ') : triggerHint}</TooltipContent>
      </Tooltip>
      <ComboboxContent align={align} className={cn('searchable-picker', contentClassName)} initialFocus={focusSearch && !mobile}>
        {content}
      </ComboboxContent>
      </>}
    </Combobox>
  );
}

function VirtualPickerList({ query, groups, selectedIndex, highlight, scrolling, label, comboboxId, onScroll }: {
  query: string;
  groups: SearchablePickerGroup[];
  selectedIndex: number;
  highlight: { index: number; scroll: boolean };
  scrolling: boolean;
  label: string;
  comboboxId: string;
  onScroll(): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => groups.flatMap(group => group.items.map((item, index) => ({ group, item, first: index === 0 }))), [groups]);
  const activeIndex = highlight.index >= 0 && highlight.index < rows.length ? highlight.index : selectedIndex;
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual is intentionally imperative.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    getItemKey: index => rows[index]!.item.value,
    // Measurements replace these estimates, including larger phone targets and custom fonts.
    estimateSize: index => (rows[index]!.item.description ? 42 : 32) + (rows[index]!.first ? (rows[index]!.group.label ? 23 : 0) : 2),
    overscan: 4,
    // The spacer starts after the list's 4px padding. Match that origin so
    // scrolling to a row does not clip its bottom edge on phone targets.
    scrollMargin: 4,
    scrollPaddingStart: 4,
    scrollPaddingEnd: 4,
    initialRect: { width: 340, height: 292 },
    rangeExtractor: range => {
      const indexes = defaultRangeExtractor(range);
      // Keep the active descendant mounted even when the user scrolls away from it.
      if (activeIndex >= 0 && activeIndex < rows.length && !indexes.includes(activeIndex)) indexes.push(activeIndex);
      return indexes.sort((a, b) => a - b);
    },
  });
  // Search changes reset the viewport; live group refreshes preserve the user's scroll.
  useLayoutEffect(() => { virtualizer.scrollToOffset(0); }, [query, virtualizer]);
  // The selection is revealed once, on opening. Doing it whenever the pointer leaves a row would
  // pull the list back while it's being scrolled, because rows move out from under the pointer.
  const openingSelection = useRef(selectedIndex);
  useLayoutEffect(() => {
    if (openingSelection.current >= 0) virtualizer.scrollToIndex(openingSelection.current, { align: 'auto' });
  }, [virtualizer]);
  useLayoutEffect(() => {
    if (highlight.scroll && activeIndex >= 0) virtualizer.scrollToIndex(activeIndex, { align: 'auto' });
  }, [activeIndex, highlight, virtualizer]);
  const visibleGroups = new Map<string, ReturnType<typeof virtualizer.getVirtualItems>>();
  for (const row of virtualizer.getVirtualItems()) {
    const id = rows[row.index]!.group.id;
    const groupRows = visibleGroups.get(id) ?? [];
    groupRows.push(row);
    visibleGroups.set(id, groupRows);
  }
  return <ComboboxList ref={list} className="searchable-picker-list" aria-label={label} onScroll={onScroll} onWheelCapture={onScroll}>
    <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
      {[...visibleGroups].map(([id, groupRows]) => {
        const first = groupRows[0]!;
        const group = rows[first.index]!.group;
        return <ComboboxGroup key={id} style={{ position: 'absolute', top: first.start - virtualizer.options.scrollMargin, width: '100%', height: groupRows.at(-1)!.end - first.start }}>
          {group.label && !rows[first.index]!.first && <ComboboxGroupLabel className="sr-only">{group.label}</ComboboxGroupLabel>}
          {groupRows.map(row => {
            const entry = rows[row.index]!;
            return <div key={row.key} data-index={row.index} ref={virtualizer.measureElement} style={{ position: 'absolute', top: row.start - first.start, width: '100%', paddingTop: entry.first ? 0 : 2 }}>
              {entry.first && group.label && <ComboboxGroupLabel className="searchable-picker-group">{group.label}</ComboboxGroupLabel>}
              <PickerOption item={entry.item} scrolling={scrolling} index={row.index} id={`${comboboxId}-${row.index}`} setSize={rows.length} />
            </div>;
          })}
        </ComboboxGroup>;
      })}
    </div>
  </ComboboxList>;
}

function PickerOption({ item, scrolling, index, id, setSize }: { item: SearchablePickerItem; scrolling: boolean; index: number; id: string; setSize?: number }) {
  const copy = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  useLayoutEffect(() => {
    const element = copy.current;
    if (!element) return;
    const measure = () => setTruncated([...element.children].some(child => child.scrollWidth > child.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [item.label, item.description, item.note?.text]);
  const visibleText = [item.label, item.note?.text ?? item.description].filter(Boolean).join(' · ');
  // Only a row cut short has a tooltip, and then it says the most it can, such as a full path.
  // On every row it got in the way of reading the menu, for detail rarely needed.
  // TooltipTrigger also supplies an ID; it must agree with the combobox's active descendant.
  return <Tooltip disabled={scrolling || !truncated}>
    <TooltipTrigger id={id} render={<ComboboxItem value={item} index={index} aria-posinset={setSize === undefined ? undefined : index + 1} aria-setsize={setSize} disabled={item.disabled} className={cn('searchable-picker-item', item.description && 'searchable-picker-item-detailed')} />}>
      {item.icon && <span className="searchable-picker-icon">{item.icon}</span>}
      <span ref={copy} className="searchable-picker-copy"><strong>{item.label}</strong>{item.note ? <small data-tone={item.note.tone}>{item.note.text}</small> : item.description && <small>{item.description}</small>}</span>
      {item.trailing && <span className="searchable-picker-trailing">{item.trailing}</span>}
    </TooltipTrigger>
    <TooltipContent>{item.tooltip || visibleText}</TooltipContent>
  </Tooltip>;
}
