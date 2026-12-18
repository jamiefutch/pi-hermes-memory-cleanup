import path from 'node:path';
import { decodeProject64, type MemoryEntry, type MemoryTarget } from './parse.js';
import { resolveAgentDir, toRef } from './refs.js';

export { decodeProject64 };

export type CategoryAxis = 'target' | 'category' | 'project';

export interface CategoryBucket {
  /** e.g. `failures.md:tool-quirk`, `target:memory`, `project:dbmover`. */
  readonly key: string;
  readonly axis: CategoryAxis;
  /** Human label, e.g. `failures.md → tool-quirk`. */
  readonly label: string;
  readonly count: number;
  readonly bytes: number;
  readonly estTokens: number;
  /** Agent-dir-relative refs (`<rel-path>#<index>`), one per entry. */
  readonly refs: readonly string[];
}

export const UNTAGGED_LABEL = '(untagged)';
export const GLOBAL_LABEL = '(global)';

interface BucketDraft {
  key: string;
  axis: CategoryAxis;
  label: string;
  entries: MemoryEntry[];
}

function buildBuckets(drafts: Map<string, BucketDraft>, baseDir: string): CategoryBucket[] {
  const buckets: CategoryBucket[] = [];
  for (const draft of drafts.values()) {
    buckets.push({
      key: draft.key,
      axis: draft.axis,
      label: draft.label,
      count: draft.entries.length,
      bytes: draft.entries.reduce((s, e) => s + e.bytes, 0),
      estTokens: draft.entries.reduce((s, e) => s + e.estTokens, 0),
      refs: draft.entries.map((e) => toRef(e.file, baseDir, e.index)),
    });
  }
  buckets.sort((a, b) => b.estTokens - a.estTokens || a.key.localeCompare(b.key));
  return buckets;
}

function addTo(
  drafts: Map<string, BucketDraft>,
  key: string,
  axis: CategoryAxis,
  label: string,
  entry: MemoryEntry,
): void {
  const existing = drafts.get(key);
  if (existing) existing.entries.push(entry);
  else drafts.set(key, { key, axis, label, entries: [entry] });
}

const TARGET_LABEL: Record<MemoryTarget, string> = {
  memory: 'MEMORY.md (memory)',
  user: 'USER.md (user)',
  failure: 'failures.md (failure)',
  project: 'project MEMORY.md (not injected in policy-only mode)',
};

/** Group entries by leading `[tag]` category (plus an `(untagged)` bucket). */
export function groupByCategory(entries: readonly MemoryEntry[], baseDir: string): CategoryBucket[] {
  const drafts = new Map<string, BucketDraft>();
  for (const entry of entries) {
    const base = path.basename(entry.file);
    const category = entry.category ?? UNTAGGED_LABEL;
    const key = `${base}:${category}`;
    addTo(drafts, key, 'category', `${base} → ${category}`, entry);
  }
  return buildBuckets(drafts, baseDir);
}

/** Group entries by memory kind (`target`), not by basename — project files are all MEMORY.md. */
export function groupByTarget(entries: readonly MemoryEntry[], baseDir: string): CategoryBucket[] {
  const drafts = new Map<string, BucketDraft>();
  for (const entry of entries) {
    const key = `target:${entry.target}`;
    addTo(drafts, key, 'target', TARGET_LABEL[entry.target], entry);
  }
  return buildBuckets(drafts, baseDir);
}

/** Group entries by project scope (project64 or project-memory dir), `(global)` when unscoped. */
export function groupByProject(entries: readonly MemoryEntry[], baseDir: string): CategoryBucket[] {
  const drafts = new Map<string, BucketDraft>();
  for (const entry of entries) {
    const project = entry.project ?? GLOBAL_LABEL;
    const key = `project:${project}`;
    const label = entry.project ? `project · ${entry.project}` : GLOBAL_LABEL;
    addTo(drafts, key, 'project', label, entry);
  }
  return buildBuckets(drafts, baseDir);
}

/** Entries belonging to a bucket (matched by agent-dir-relative ref). */
export function bucketEntries(
  entries: readonly MemoryEntry[],
  bucket: CategoryBucket,
  baseDir: string = resolveAgentDir(),
): MemoryEntry[] {
  const wanted = new Set(bucket.refs);
  return entries.filter((e) => wanted.has(toRef(e.file, baseDir, e.index)));
}

/** Find a bucket by key across all axes. */
export function findBucket(
  entries: readonly MemoryEntry[],
  key: string,
  baseDir: string = resolveAgentDir(),
): CategoryBucket | undefined {
  const axis = key.startsWith('target:')
    ? 'target'
    : key.startsWith('project:')
      ? 'project'
      : 'category';
  const buckets =
    axis === 'target'
      ? groupByTarget(entries, baseDir)
      : axis === 'project'
        ? groupByProject(entries, baseDir)
        : groupByCategory(entries, baseDir);
  return buckets.find((b) => b.key === key);
}
