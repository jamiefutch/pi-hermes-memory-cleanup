import path from 'node:path';
import type { MemoryEntry } from './parse.js';
import type { EntryRef } from './dedupe.js';
import { resolveAgentDir, toRef } from './refs.js';
import type { SelectableItem } from './selection.js';

/**
 * Build a removal plan from explicit entry picks (no auto-detection).
 * Guards: refs must exist; a file is never emptied entirely (keeps the
 * highest-index remaining entry). Pure.
 */
export function planTrim(
  entries: readonly MemoryEntry[],
  refs: readonly EntryRef[],
): Map<string, Set<number>> {
  const plan = new Map<string, Set<number>>();
  const valid = new Set(entries.map((e) => `${e.file}#${e.index}`));

  for (const ref of refs) {
    if (!valid.has(`${ref.file}#${ref.index}`)) continue;
    const set = plan.get(ref.file) ?? new Set<number>();
    set.add(ref.index);
    plan.set(ref.file, set);
  }

  for (const [file, set] of plan) {
    const total = entries.filter((e) => e.file === file).length;
    if (set.size >= total) {
      const sorted = [...set].sort((a, b) => a - b);
      set.delete(sorted[sorted.length - 1]);
    }
  }

  return plan;
}

/** Format entries for a picker/report: sorted by token cost, descending. */
export function entriesByCost(entries: readonly MemoryEntry[]): MemoryEntry[] {
  return [...entries].sort((a, b) => b.estTokens - a.estTokens);
}

export interface EntryFilters {
  /** Failure category tag, e.g. `tool-quirk`. Matches the entry's `category`. */
  readonly category?: string | null;
  /** Project scope (decoded project64 or project-memory dir name). */
  readonly project?: string | null;
  /** File basename (`MEMORY.md`) or agent-dir-relative path (`projects-memory/dbmover/MEMORY.md`). */
  readonly file?: string | null;
  /** Keep entries whose `last` is at least N days old. Undated entries are excluded. */
  readonly olderThanDays?: number | null;
  /** Keep entries with `estTokens >= minTokens`. */
  readonly minTokens?: number | null;
  /** Base dir for resolving relative `file` filters (defaults to the agent dir). */
  readonly baseDir?: string;
  /** Reference "now" in epoch ms (for deterministic tests). */
  readonly now?: number;
}

function matchesFileFilter(entry: MemoryEntry, fileFilter: string, baseDir: string): boolean {
  const wanted = fileFilter.replace(/\\/g, '/');
  if (wanted.includes('/')) {
    const ref = toRef(entry.file, baseDir, entry.index);
    return ref === wanted || ref.startsWith(`${wanted}#`);
  }
  return path.basename(entry.file) === wanted;
}

/** True when the entry is undated (`last === null`). */
export function isUndated(entry: MemoryEntry): boolean {
  return entry.last === null;
}

/** Entries excluded from an `--older-than` filter purely because they have no `last` date. */
export function undatedEntries(entries: readonly MemoryEntry[]): MemoryEntry[] {
  return entries.filter(isUndated);
}

/**
 * Filter entries with AND semantics across every supplied filter. Undated
 * entries never match `olderThanDays` — callers surface them separately via
 * `undatedEntries` so they are never silently dropped from a listing.
 */
export function filterEntries(
  entries: readonly MemoryEntry[],
  filters: EntryFilters,
): MemoryEntry[] {
  const baseDir = filters.baseDir ?? resolveAgentDir();
  const now = filters.now ?? Date.now();
  const cutoffMs =
    filters.olderThanDays === null || filters.olderThanDays === undefined
      ? null
      : now - filters.olderThanDays * 86_400_000;

  return entries.filter((entry) => {
    if (filters.category !== null && filters.category !== undefined) {
      if ((entry.category ?? '(untagged)') !== filters.category) return false;
    }
    if (filters.project !== null && filters.project !== undefined) {
      if ((entry.project ?? '(global)') !== filters.project) return false;
    }
    if (filters.file !== null && filters.file !== undefined && filters.file.length > 0) {
      if (!matchesFileFilter(entry, filters.file, baseDir)) return false;
    }
    if (filters.minTokens !== null && filters.minTokens !== undefined) {
      if (entry.estTokens < filters.minTokens) return false;
    }
    if (cutoffMs !== null) {
      if (entry.last === null) return false;
      const lastMs = Date.parse(entry.last);
      if (Number.isNaN(lastMs) || lastMs > cutoffMs) return false;
    }
    return true;
  });
}

function previewOf(text: string, max = 60): string {
  const oneLine = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 1)}…`;
}

/** Build selectable items (agent-dir-relative refs) for the multi-select picker. */
export function buildSelectableItems(
  entries: readonly MemoryEntry[],
  baseDir: string = resolveAgentDir(),
): SelectableItem[] {
  return entries.map((e) => ({
    ref: toRef(e.file, baseDir, e.index),
    file: e.file,
    index: e.index,
    label: `~ ${String(e.estTokens).padStart(4)} tok  ${toRef(e.file, baseDir, e.index)} — ${previewOf(e.text)}`,
    text: e.text,
    tokens: e.estTokens,
    bytes: e.bytes,
    category: e.category,
    project: e.project,
    created: e.created,
    last: e.last,
  }));
}
