import { toRef } from './refs.js';

export { toRef };

export interface SelectableItem {
  /** Agent-dir-relative ref: `pi-hermes-memory/MEMORY.md#3`, `projects-memory/dbmover/MEMORY.md#3`. */
  readonly ref: string;
  /** Absolute path to the file. */
  readonly file: string;
  readonly index: number;
  readonly label: string;
  readonly text: string;
  readonly tokens: number;
  readonly bytes: number;
  readonly category?: string | null;
  readonly project?: string | null;
  readonly created?: string | null;
  readonly last?: string | null;
}

export type SortMode = 'cost' | 'date' | 'file';

export interface SelectionState {
  readonly items: readonly SelectableItem[];
  readonly picked: ReadonlySet<string>;
  readonly cursor: number;
  readonly filter: string;
  readonly sort: SortMode;
}

export interface SelectionSummary {
  readonly count: number;
  readonly tokens: number;
  readonly bytes: number;
  /** Keys are the item ref with the `#<index>` suffix stripped. */
  readonly byFile: Readonly<Record<string, number>>;
}

export function createSelection(
  items: readonly SelectableItem[],
  picked: readonly string[] = [],
  sort: SortMode = 'cost',
): SelectionState {
  const known = new Set(items.map((i) => i.ref));
  return {
    items,
    picked: new Set(picked.filter((r) => known.has(r))),
    cursor: 0,
    filter: '',
    sort,
  };
}

/**
 * Case-insensitive substring match, with fuzzy subsequence matching for plain
 * word queries (queries containing punctuation like `.`/`/`/`#` only match by
 * substring, so `MEMORY.md` never fuzzy-matches `USER.md`).
 */
export function matchesQuery(query: string, haystack: string): boolean {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return true;
  const hay = haystack.toLowerCase();
  if (hay.includes(q)) return true;
  if (!/^[a-z0-9]+$/.test(q)) return false;
  let qi = 0;
  for (let hi = 0; hi < hay.length && qi < q.length; hi++) {
    if (hay[hi] === q[qi]) qi++;
  }
  return qi === q.length;
}

function itemFields(item: SelectableItem): string[] {
  return [item.ref, item.label, item.category ?? '', item.project ?? '', item.text];
}

/** Match the query against each field independently (no cross-field fuzzy noise). */
export function matchesItem(query: string, item: SelectableItem): boolean {
  if (query.trim().length === 0) return true;
  return itemFields(item).some((field) => matchesQuery(query, field));
}

/** Items after applying the filter and sort. Pure. */
export function visibleItems(state: SelectionState): readonly SelectableItem[] {
  const filtered =
    state.filter.trim().length === 0
      ? [...state.items]
      : state.items.filter((i) => matchesItem(state.filter, i));

  switch (state.sort) {
    case 'date':
      filtered.sort((a, b) => (b.last ?? '').localeCompare(a.last ?? '') || a.ref.localeCompare(b.ref));
      break;
    case 'file':
      filtered.sort((a, b) => a.ref.localeCompare(b.ref));
      break;
    default:
      filtered.sort((a, b) => b.tokens - a.tokens || a.ref.localeCompare(b.ref));
      break;
  }
  return filtered;
}

function clampCursor(cursor: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(cursor, length - 1));
}

export function toggle(state: SelectionState, ref: string): SelectionState {
  if (!state.items.some((i) => i.ref === ref)) return state;
  const picked = new Set(state.picked);
  if (picked.has(ref)) picked.delete(ref);
  else picked.add(ref);
  return { ...state, picked };
}

export function toggleCursor(state: SelectionState): SelectionState {
  const visible = visibleItems(state);
  const item = visible[state.cursor];
  return item ? toggle(state, item.ref) : state;
}

/** Change the filter text; resets the cursor but keeps picks. */
export function setFilter(state: SelectionState, text: string): SelectionState {
  return { ...state, filter: text, cursor: 0 };
}

export function setSort(state: SelectionState, sort: SortMode): SelectionState {
  return { ...state, sort, cursor: 0 };
}

export function cycleSort(state: SelectionState): SelectionState {
  const order: SortMode[] = ['cost', 'date', 'file'];
  const next = order[(order.indexOf(state.sort) + 1) % order.length];
  return setSort(state, next);
}

export function moveCursor(state: SelectionState, delta: number, pageSize = 1): SelectionState {
  const visible = visibleItems(state);
  const step = delta * Math.max(1, pageSize);
  return { ...state, cursor: clampCursor(state.cursor + step, visible.length) };
}

export function setCursor(state: SelectionState, cursor: number): SelectionState {
  return { ...state, cursor: clampCursor(cursor, visibleItems(state).length) };
}

/** Select every item currently visible under the filter. */
export function selectAllVisible(state: SelectionState): SelectionState {
  const picked = new Set(state.picked);
  for (const item of visibleItems(state)) picked.add(item.ref);
  return { ...state, picked };
}

/** Clear every currently visible pick (hidden picks survive). */
export function clearVisible(state: SelectionState): SelectionState {
  const picked = new Set(state.picked);
  for (const item of visibleItems(state)) picked.delete(item.ref);
  return { ...state, picked };
}

/** Clear all picks, including hidden ones. */
export function clearAll(state: SelectionState): SelectionState {
  return { ...state, picked: new Set() };
}

/** Select every visible item with `tokens >= threshold`, in addition to current picks. */
export function selectByTokenThreshold(state: SelectionState, threshold: number): SelectionState {
  if (!Number.isFinite(threshold)) return state;
  const picked = new Set(state.picked);
  for (const item of visibleItems(state)) {
    if (item.tokens >= threshold) picked.add(item.ref);
  }
  return { ...state, picked };
}

/** Totals for the picked set (what the footer and confirm screen show). */
export function summarize(state: SelectionState): SelectionSummary {
  let count = 0;
  let tokens = 0;
  let bytes = 0;
  const byFile: Record<string, number> = {};
  for (const item of state.items) {
    if (!state.picked.has(item.ref)) continue;
    count++;
    tokens += item.tokens;
    bytes += item.bytes;
    const hash = item.ref.lastIndexOf('#');
    const fileKey = hash >= 0 ? item.ref.slice(0, hash) : item.ref;
    byFile[fileKey] = (byFile[fileKey] ?? 0) + 1;
  }
  return { count, tokens, bytes, byFile };
}

/** Picked refs in item order. */
export function refsFor(state: SelectionState): string[] {
  return state.items.filter((i) => state.picked.has(i.ref)).map((i) => i.ref);
}

/** Picked refs that are currently hidden by the filter. */
export function hiddenPickedCount(state: SelectionState): number {
  const visible = new Set(visibleItems(state).map((i) => i.ref));
  let n = 0;
  for (const ref of state.picked) if (!visible.has(ref)) n++;
  return n;
}
