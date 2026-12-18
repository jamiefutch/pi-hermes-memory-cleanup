import fs from 'node:fs';
import path from 'node:path';
import { findDuplicates } from './dupes.js';
import { findSuperseded } from './superseded.js';
import { backupFiles, defaultBackupRoot } from './backup.js';
import { normalizeRefPath, toRelPath } from './refs.js';
import type { MemoryEntry } from './parse.js';

export interface EntryRef {
  readonly file: string;
  readonly index: number;
}

/** Rebuild markdown content without the given entry indices. Pure. */
export function rewriteWithoutEntries(content: string, removeIndices: ReadonlySet<number>): string {
  const chunks = content
    .split(/^\s*§\s*$/m)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  const kept = chunks.filter((_, i) => !removeIndices.has(i));
  return kept.length === 0 ? '' : `${kept.join('\n§\n')}\n`;
}

/**
 * Auto plan: remove all but the newest member of each exact-duplicate group,
 * plus every superseded entry. Near-duplicates are NOT auto-planned — they
 * require an explicit manual choice via extraRefs. Pure.
 */
export function planDedupe(
  entries: readonly MemoryEntry[],
  extraRefs: readonly EntryRef[] = [],
): Map<string, Set<number>> {
  const plan = new Map<string, Set<number>>();
  const add = (file: string, index: number) => {
    const set = plan.get(file) ?? new Set<number>();
    set.add(index);
    plan.set(file, set);
  };

  const dupes = findDuplicates(entries);
  for (const group of dupes.exact) {
    // Keep the newest by created date (fall back to highest index)
    const sorted = [...group].sort((a, b) => {
      const dc = (b.created ?? '').localeCompare(a.created ?? '');
      return dc !== 0 ? dc : b.index - a.index;
    });
    for (const e of sorted.slice(1)) add(e.file, e.index);
  }

  for (const s of findSuperseded(entries)) {
    add(s.entry.file, s.entry.index);
  }

  for (const ref of extraRefs) add(ref.file, ref.index);

  return enforceNeverEmpty(plan, entries);
}

/**
 * Never let a plan empty a file: if every entry of a file is planned for
 * removal, keep the highest-index one. Returns the same map (mutated).
 */
export function enforceNeverEmpty(
  plan: Map<string, Set<number>>,
  entries: readonly MemoryEntry[],
): Map<string, Set<number>> {
  for (const [file, set] of plan) {
    const total = entries.filter((e) => e.file === file).length;
    if (total > 0 && set.size >= total) {
      // Keep the highest-index entry so the file is not blanked
      const sorted = [...set].sort((a, b) => a - b);
      set.delete(sorted[sorted.length - 1]);
    }
  }
  return plan;
}

export interface DedupeResult {
  readonly dryRun: boolean;
  readonly backupDir: string | null;
  readonly filesChanged: readonly string[];
  readonly entriesRemoved: number;
  readonly bytesSaved: number;
}

/** Execute a dedupe plan. Dry-run only reports; otherwise backs up then rewrites. */
export function executeDedupe(
  plan: Map<string, Set<number>>,
  hermesRoot: string,
  dryRun: boolean,
  baseDir: string = path.dirname(hermesRoot),
): DedupeResult {
  const filesChanged = [...plan.keys()].filter((f) => (plan.get(f)?.size ?? 0) > 0);
  const entriesRemoved = [...plan.values()].reduce((s, set) => s + set.size, 0);

  if (dryRun || filesChanged.length === 0) {
    return { dryRun: true, backupDir: null, filesChanged, entriesRemoved, bytesSaved: 0 };
  }

  const backupDir = backupFiles(filesChanged, defaultBackupRoot(hermesRoot), baseDir);
  let bytesSaved = 0;

  for (const file of filesChanged) {
    const before = fs.readFileSync(file, 'utf8');
    const after = rewriteWithoutEntries(before, plan.get(file)!);
    fs.writeFileSync(file, after);
    bytesSaved += Buffer.byteLength(before, 'utf8') - Buffer.byteLength(after, 'utf8');
  }

  return { dryRun: false, backupDir, filesChanged, entriesRemoved, bytesSaved };
}

/**
 * Parse a "file#index" CLI ref. With `baseDir`, refs are agent-dir-relative
 * (`pi-hermes-memory/MEMORY.md#3`, `projects-memory/dbmover/MEMORY.md#3`);
 * the short form `MEMORY.md#3` is accepted as an alias for the global file
 * `pi-hermes-memory/MEMORY.md` — never for a project `MEMORY.md`. Without
 * `baseDir`, falls back to the legacy basename-suffix match.
 * Returns null when malformed or no known file matches.
 */
export function parseEntryRef(
  ref: string,
  knownFiles: readonly string[],
  baseDir?: string,
): EntryRef | null {
  const m = ref.match(/^(.+)#(\d+)$/);
  if (!m) return null;
  const rawPath = normalizeRefPath(m[1]);
  const index = Number(m[2]);

  if (baseDir) {
    const exact = knownFiles.find((f) => f === m[1]);
    if (exact) return { file: exact, index };
    const wanted = rawPath.includes('/')
      ? normalizeRefPath(path.relative(baseDir, path.resolve(baseDir, rawPath)))
      : `pi-hermes-memory/${rawPath}`;
    const match = knownFiles.find((f) => toRelPath(f, baseDir) === wanted);
    return match ? { file: match, index } : null;
  }

  const match = knownFiles.find((f) => f === m[1] || f.endsWith(`/${m[1]}`));
  return match ? { file: match, index } : null;
}
