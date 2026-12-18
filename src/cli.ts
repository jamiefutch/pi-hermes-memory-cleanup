import path from 'node:path';
import {
  analyzeHermesStorage,
  getHermesRoot,
  listHermesFiles,
  listAllMemoryFiles,
  type HermesPathInfo,
} from './analyze.js';
import { parseHermesFiles, type MemoryEntry } from './parse.js';
import { findDuplicates } from './dupes.js';
import { findSuperseded } from './superseded.js';
import { planRecoveryPrune, executePrune } from './prune.js';
import { planDedupe, executeDedupe, parseEntryRef, enforceNeverEmpty, type EntryRef } from './dedupe.js';
import { loadHermesLimits, computeUsage, hermesConfigPath } from './limits.js';
import {
  planTrim,
  entriesByCost,
  filterEntries,
  undatedEntries,
  type EntryFilters,
} from './trim.js';
import { measureInjection } from './inject.js';
import { resolveAgentDir, toRef, toRelPath } from './refs.js';
import {
  groupByCategory,
  groupByProject,
  groupByTarget,
  type CategoryBucket,
} from './categories.js';

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(1)} ${units[i]}`;
}

/** Agent-dir-relative display name — disambiguates global vs project MEMORY.md. */
function shortName(file: string, baseDir: string = resolveAgentDir()): string {
  return toRelPath(file, baseDir);
}

function preview(text: string, max = 70): string {
  const oneLine = text.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 1)}…`;
}

function formatDate(iso: string | null): string {
  return iso ?? 'unknown';
}

function printStorageSection(lines: string[]): void {
  const root = getHermesRoot();
  const stats = analyzeHermesStorage(root);
  lines.push(`Hermes storage: ${root}`);
  lines.push('');
  lines.push('Active markdown files:');
  lines.push(`  MEMORY.md  : ${formatBytes(stats.activeFiles.memoryMd)}`);
  lines.push(`  USER.md    : ${formatBytes(stats.activeFiles.userMd)}`);
  lines.push(`  failures.md: ${formatBytes(stats.activeFiles.failuresMd)}`);
  lines.push('');
  lines.push('Backup files:');
  lines.push(`  Recovery files: ${stats.recoveryFiles.count} (${formatBytes(stats.recoveryFiles.bytes)})`);
  lines.push(`  Retired files : ${stats.retiredFiles.count} (${formatBytes(stats.retiredFiles.bytes)})`);
  lines.push('');
  lines.push('Databases:');
  lines.push(`  memory.db  : ${formatBytes(stats.databases.memoryDb)}`);
  lines.push(`  sessions.db: ${formatBytes(stats.databases.sessionsDb)}`);
}

function printEntriesSection(lines: string[], root: string): MemoryEntry[] {
  const files = listHermesFiles(root);
  const markdownFiles = listAllMemoryFiles(files);
  const { entries, perFile } = parseHermesFiles(markdownFiles);
  const baseDir = path.dirname(root);

  lines.push('');
  lines.push('Per-request injection (what the model actually receives):');
  const limits = loadHermesLimits();
  const stats = analyzeHermesStorage(root);
  const inj = measureInjection(root, limits, {
    memoryMd: stats.activeFiles.memoryMd,
    userMd: stats.activeFiles.userMd,
    failuresMd: stats.activeFiles.failuresMd,
  });
  lines.push(`  mode: ${inj.mode} · policy style: ${inj.policyStyle}`);
  if (inj.policyPromptTokens > 0) lines.push(`  policy prompt: ~${inj.policyPromptTokens} tokens`);
  if (inj.standingTokens > 0) lines.push(`  standing instructions: ~${inj.standingTokens} tokens`);
  if (inj.fileTokens > 0) lines.push(`  file contents: ~${inj.fileTokens} tokens`);
  lines.push(`  TOTAL per request: ~${inj.totalTokens.toLocaleString()} tokens`);
  lines.push(`  (${inj.filesNote})`);
  lines.push('');
  lines.push('Memory files on disk:');
  if (entries.length === 0) {
    lines.push('  (none found)');
    return [];
  }

  let totalTokens = 0;
  for (const [file, info] of Object.entries(perFile)) {
    lines.push(
      `  ${shortName(file, baseDir)}: ${info.count} entries, ${formatBytes(info.bytes)}, ~${info.estTokens.toLocaleString()} tokens`,
    );
    totalTokens += info.estTokens;
  }
  lines.push(`  File contents total: ~${totalTokens.toLocaleString()} tokens (${inj.fileTokens > 0 ? 'injected every request' : 'tool-searchable, not injected'})`);
  lines.push('');

  const stale = [...entries]
    .filter((e) => e.last !== null)
    .sort((a, b) => (a.last! < b.last! ? -1 : 1))
    .slice(0, 5);
  if (stale.length > 0) {
    lines.push('Stalest entries (by last activity):');
    for (const e of stale) {
      lines.push(`  [${shortName(e.file, baseDir)}#${e.index}] last=${formatDate(e.last)} — ${preview(e.text)}`);
    }
  }

  lines.push('');
  lines.push('Largest entries (by est. tokens):');
  for (const e of entriesByCost(entries).slice(0, 5)) {
    lines.push(`  ~${String(e.estTokens).padStart(4)} tok  ${shortName(e.file, baseDir)}#${e.index} — ${preview(e.text, 60)}`);
  }
  return [...entries];
}

function printCategoriesSection(lines: string[], entries: readonly MemoryEntry[], baseDir: string): void {
  lines.push('');
  lines.push('Categories:');
  const axes: Array<[string, CategoryBucket[]]> = [
    ['By failure category', groupByCategory(entries, baseDir)],
    ['By memory type', groupByTarget(entries, baseDir)],
    ['By project', groupByProject(entries, baseDir)],
  ];
  let any = false;
  for (const [title, buckets] of axes) {
    if (buckets.length === 0) continue;
    any = true;
    lines.push(`  ${title}:`);
    for (const b of buckets) {
      lines.push(
        `    ${b.label}  ·  ${b.count} entries · ~${b.estTokens.toLocaleString()} tok · ${formatBytes(b.bytes)}`,
      );
    }
  }
  if (!any) lines.push('  (no entries)');
}

function printDuplicatesSection(lines: string[], entries: readonly MemoryEntry[], baseDir: string): void {
  const dupes = findDuplicates(entries);
  lines.push('');
  lines.push('Duplicates:');
  if (dupes.exact.length === 0 && dupes.near.length === 0) {
    lines.push('  (none found)');
    return;
  }

  for (const group of dupes.exact) {
    const refs = group.map((e) => `${shortName(e.file, baseDir)}#${e.index}`).join(' = ');
    lines.push(`  EXACT  ${refs}`);
    lines.push(`         ${preview(group[0].text)}`);
  }
  for (const pair of dupes.near) {
    const pct = Math.round(pair.similarity * 100);
    lines.push(
      `  ~${pct}%   ${shortName(pair.a.file, baseDir)}#${pair.a.index} ≈ ${shortName(pair.b.file, baseDir)}#${pair.b.index}`,
    );
    lines.push(`         A: ${preview(pair.a.text)}`);
    lines.push(`         B: ${preview(pair.b.text)}`);
  }
}

function printSupersededSection(lines: string[], entries: readonly MemoryEntry[], baseDir: string): void {
  const superseded = findSuperseded(entries);
  lines.push('');
  lines.push('Superseded entries (newer entry contains this content):');
  if (superseded.length === 0) {
    lines.push('  (none found)');
    return;
  }
  for (const s of superseded) {
    const pct = Math.round(s.overlap * 100);
    lines.push(
      `  ~${pct}%   ${shortName(s.entry.file, baseDir)}#${s.entry.index} → superseded by ${shortName(s.supersededBy.file, baseDir)}#${s.supersededBy.index}`,
    );
    lines.push(`         old (created=${formatDate(s.entry.created)}): ${preview(s.entry.text)}`);
    lines.push(`         new (created=${formatDate(s.supersededBy.created)}): ${preview(s.supersededBy.text)}`);
  }
}

export interface ReportOptions {
  readonly byCategory?: boolean;
}

export function printStats(options: ReportOptions = {}): string {
  const lines: string[] = [];
  const root = getHermesRoot();
  const baseDir = path.dirname(root);
  printStorageSection(lines);
  const entries = printEntriesSection(lines, root);
  if (options.byCategory) printCategoriesSection(lines, entries, baseDir);
  printDuplicatesSection(lines, entries, baseDir);
  printSupersededSection(lines, entries, baseDir);
  return lines.join('\n');
}

export interface CliArgs {
  readonly command: string;
  readonly confirm: boolean;
  readonly keep: number;
  readonly remove: readonly string[];
  readonly category?: string | null;
  readonly project?: string | null;
  readonly file?: string | null;
  readonly olderThan?: number | null;
  readonly minTokens?: number | null;
  readonly json?: boolean;
  readonly byCategory?: boolean;
}

function parseDays(value: string | undefined): number | null {
  if (value === undefined) return null;
  const m = value.match(/^(\d+)d?$/);
  return m ? Number(m[1]) : null;
}

export function parseArgs(argv: readonly string[]): CliArgs {
  const args = [...argv];
  const command = args[0] && !args[0].startsWith('-') ? (args.shift() as string) : 'report';
  let keep = 10;
  const remove: string[] = [];
  let confirm = false;
  let category: string | null = null;
  let project: string | null = null;
  let file: string | null = null;
  let olderThan: number | null = null;
  let minTokens: number | null = null;
  let json = false;
  let byCategory = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--confirm') confirm = true;
    else if (a === '--keep') keep = Number(args[++i] ?? keep);
    else if (a === '--remove') remove.push(args[++i] ?? '');
    else if (a === '--category') category = args[++i] ?? null;
    else if (a === '--project') project = args[++i] ?? null;
    else if (a === '--file') file = args[++i] ?? null;
    else if (a === '--older-than') olderThan = parseDays(args[++i]);
    else if (a === '--min-tokens') minTokens = Number(args[++i] ?? minTokens);
    else if (a === '--json') json = true;
    else if (a === '--by-category') byCategory = true;
  }
  return {
    command,
    confirm,
    keep: Number.isFinite(keep) && keep >= 0 ? keep : 10,
    remove,
    category,
    project,
    file,
    olderThan,
    minTokens: minTokens !== null && Number.isFinite(minTokens) ? minTokens : null,
    json,
    byCategory,
  };
}

function hasFilters(args: CliArgs): boolean {
  return (
    (args.category ?? null) !== null ||
    (args.project ?? null) !== null ||
    (args.file ?? null) !== null ||
    (args.olderThan ?? null) !== null ||
    (args.minTokens ?? null) !== null
  );
}

function filtersFrom(args: CliArgs, baseDir: string): EntryFilters {
  return {
    category: args.category ?? null,
    project: args.project ?? null,
    file: args.file ?? null,
    olderThanDays: args.olderThan ?? null,
    minTokens: args.minTokens ?? null,
    baseDir,
  };
}

export function runPrune(args: CliArgs): string {
  const root = getHermesRoot();
  const plan = planRecoveryPrune(root, args.keep);
  const lines: string[] = [];
  lines.push(`Recovery prune: ${plan.totalCandidates} recovery files, keeping newest ${plan.keep} per file`);
  lines.push(`Would delete: ${plan.toDelete.length} files (${formatBytes(plan.bytesFreed)})`);

  if (!args.confirm) {
    lines.push('');
    lines.push('DRY RUN — re-run with --confirm to delete.');
    for (const c of plan.toDelete.slice(0, 10)) lines.push(`  ${path.basename(c.file)}`);
    if (plan.toDelete.length > 10) lines.push(`  …and ${plan.toDelete.length - 10} more`);
    return lines.join('\n');
  }

  const result = executePrune(plan, false);
  lines.push(`DELETED ${result.deleted} files, freed ${formatBytes(result.bytesFreed)}`);
  return lines.join('\n');
}

interface PlanFileSummary {
  readonly file: string;
  readonly indices: number[];
  readonly count: number;
  readonly bytes: number;
  readonly tokens: number;
}

function summarizePlan(
  plan: Map<string, Set<number>>,
  entries: readonly MemoryEntry[],
  baseDir: string,
): PlanFileSummary[] {
  const out: PlanFileSummary[] = [];
  for (const [file, indices] of plan) {
    if (indices.size === 0) continue;
    const list = [...indices].sort((a, b) => a - b);
    const picked = entries.filter((e) => e.file === file && indices.has(e.index));
    out.push({
      file: shortName(file, baseDir),
      indices: list,
      count: list.length,
      bytes: picked.reduce((s, e) => s + e.bytes, 0),
      tokens: picked.reduce((s, e) => s + e.estTokens, 0),
    });
  }
  return out;
}

export function runDedupe(args: CliArgs): string {
  const root = getHermesRoot();
  const baseDir = path.dirname(root);
  const files = listHermesFiles(root);
  const markdownFiles = listAllMemoryFiles(files);
  const { entries: allEntries } = parseHermesFiles(markdownFiles);

  // `--category` / `--project` / `--file` restrict which entries the auto-plan sees.
  const entries = hasFilters(args)
    ? filterEntries(allEntries, filtersFrom(args, baseDir))
    : allEntries;

  const extraRefs: EntryRef[] = [];
  for (const ref of args.remove) {
    const parsed = parseEntryRef(ref, markdownFiles, baseDir);
    if (!parsed) return `Invalid --remove ref: ${ref} (expected e.g. MEMORY.md#3)`;
    // Drop refs whose index no longer exists (e.g. stale ref after a mutation).
    if (!allEntries.some((e) => e.file === parsed.file && e.index === parsed.index)) {
      return `Invalid --remove ref: ${ref} (no such entry)`;
    }
    extraRefs.push(parsed);
  }

  // Filtered auto-plan only saw a subset of entries; re-apply the never-empty
  // guard against every entry so a filtered dedupe can never blank a file.
  const plan = enforceNeverEmpty(planDedupe(entries, extraRefs), allEntries);
  const summaries = summarizePlan(plan, allEntries, baseDir);
  const total = summaries.reduce((s, f) => s + f.count, 0);

  const shouldExecute = args.confirm && total > 0;
  const result = shouldExecute ? executeDedupe(plan, root, false, baseDir) : null;

  if (args.json) {
    return JSON.stringify(
      {
        command: 'dedupe',
        dryRun: !args.confirm,
        files: summaries,
        total,
        bytes: summaries.reduce((s, f) => s + f.bytes, 0),
        tokens: summaries.reduce((s, f) => s + f.tokens, 0),
        ...(result
          ? {
              backupDir: result.backupDir,
              removed: result.entriesRemoved,
              bytesSaved: result.bytesSaved,
            }
          : {}),
      },
      null,
      2,
    );
  }

  const lines: string[] = [];
  for (const f of summaries) {
    lines.push(`${f.file}: remove entries ${f.indices.map((i) => `#${i}`).join(', ')}`);
  }
  if (total === 0) lines.push('Nothing to remove.');

  if (!args.confirm) {
    lines.push('');
    lines.push('DRY RUN — re-run with --confirm to apply (a backup is taken first).');
    return lines.join('\n');
  }

  if (!result) return lines.join('\n');
  lines.push(`Backup: ${result.backupDir ?? '(none)'}`);
  lines.push(`REMOVED ${result.entriesRemoved} entries from ${result.filesChanged.length} files, saved ${formatBytes(result.bytesSaved)}`);
  return lines.join('\n');
}

export function runLimits(): string {
  const root = getHermesRoot();
  const stats = analyzeHermesStorage(root);
  const limits = loadHermesLimits();
  const usage = computeUsage(limits, {
    memoryMd: stats.activeFiles.memoryMd,
    userMd: stats.activeFiles.userMd,
  });

  const lines: string[] = [];
  lines.push(`Hermes config: ${hermesConfigPath()}`);
  lines.push(`  memoryMode:            ${limits.memoryMode}`);
  lines.push(`  memoryPolicyStyle:     ${limits.memoryPolicyStyle}`);
  lines.push('');
  lines.push('Injection caps vs actual usage:');
  for (const u of usage) {
    const warn = u.pct >= 90 ? '  ⚠️ near cap' : '';
    lines.push(`  ${u.label.padEnd(10)} ${formatBytes(u.usedChars)} / ${formatBytes(u.capChars)} (${u.pct}%)${warn}`);
  }
  lines.push('');
  lines.push('failures.md injection filter:');
  lines.push(`  max age:     ${limits.failureInjectionMaxAgeDays} days`);
  lines.push(`  max entries: ${limits.failureInjectionMaxEntries}`);
  lines.push('');
  const inj = measureInjection(root, limits, {
    memoryMd: stats.activeFiles.memoryMd,
    userMd: stats.activeFiles.userMd,
    failuresMd: stats.activeFiles.failuresMd,
  });
  lines.push(`Per-request injection: ~${inj.totalTokens.toLocaleString()} tokens (${inj.filesNote})`);
  lines.push('');
  lines.push('Edit the config file to tune; defaults are 5000 chars per file.');
  return lines.join('\n');
}

/** Non-interactive bucket listing for scripts. */
export function runBrowse(args: CliArgs): string {
  const root = getHermesRoot();
  const baseDir = path.dirname(root);
  const files: HermesPathInfo = listHermesFiles(root);
  const { entries } = parseHermesFiles(listAllMemoryFiles(files));
  const buckets: CategoryBucket[] = [
    ...groupByTarget(entries, baseDir),
    ...groupByCategory(entries, baseDir),
    ...groupByProject(entries, baseDir),
  ];

  if (args.json) {
    return JSON.stringify(
      {
        command: 'browse',
        axes: {
          target: groupByTarget(entries, baseDir),
          category: groupByCategory(entries, baseDir),
          project: groupByProject(entries, baseDir),
        },
        buckets,
      },
      null,
      2,
    );
  }

  const lines: string[] = [];
  const sections: Array<[string, CategoryBucket[]]> = [
    ['By memory type', groupByTarget(entries, baseDir)],
    ['By failure category', groupByCategory(entries, baseDir)],
    ['By project', groupByProject(entries, baseDir)],
  ];
  for (const [title, list] of sections) {
    lines.push(`${title}:`);
    if (list.length === 0) {
      lines.push('  (none)');
      continue;
    }
    for (const b of list) {
      lines.push(
        `  ${b.key.padEnd(34)} ${b.label}  ·  ${b.count} entries · ~${b.estTokens.toLocaleString()} tok · ${formatBytes(b.bytes)}`,
      );
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

export function runTrim(args: CliArgs): string {
  const root = getHermesRoot();
  const baseDir = path.dirname(root);
  const files = listHermesFiles(root);
  const markdownFiles = listAllMemoryFiles(files);
  const { entries: allEntries } = parseHermesFiles(markdownFiles);

  const refs: EntryRef[] = [];
  for (const ref of args.remove) {
    const parsed = parseEntryRef(ref, markdownFiles, baseDir);
    if (!parsed) return `Invalid --remove ref: ${ref} (expected e.g. MEMORY.md#3)`;
    refs.push(parsed);
  }

  let scopeEntries = allEntries;
  let undated: MemoryEntry[] = [];
  if (hasFilters(args)) {
    const filters = filtersFrom(args, baseDir);
    scopeEntries = filterEntries(allEntries, filters);
    if ((args.olderThan ?? null) !== null) {
      // Scope the "undated" report to the other filters so it names exactly the
      // entries the age filter could not see.
      const withoutAge = filterEntries(allEntries, { ...filters, olderThanDays: null });
      undated = undatedEntries(withoutAge);
    }
    if (refs.length === 0) {
      for (const e of scopeEntries) refs.push({ file: e.file, index: e.index });
    }
  }

  if (refs.length === 0) {
    if (args.json) {
      return JSON.stringify(
        {
          command: 'trim',
          dryRun: !args.confirm,
          files: [],
          total: 0,
          bytes: 0,
          tokens: 0,
          undated: undated.length,
        },
        null,
        2,
      );
    }
    const lines = ['Trim: pick entries to remove by ref or filter. Largest entries:', ''];
    for (const e of entriesByCost(scopeEntries).slice(0, 10)) {
      lines.push(`  ~${String(e.estTokens).padStart(4)} tok  ${shortName(e.file, baseDir)}#${e.index} — ${preview(e.text, 60)}`);
    }
    lines.push('');
    lines.push('Usage: trim --confirm --remove MEMORY.md#3 [--remove USER.md#1 ...]');
    lines.push('       trim --confirm --category tool-quirk [--project NAME] [--file FILE] [--older-than DAYS] [--min-tokens N]');
    return lines.join('\n');
  }

  // planTrim must see every entry in each file so its never-empty guard counts
  // the real per-file total, not just the filtered subset.
  const plan = planTrim(allEntries, refs);
  const summaries = summarizePlan(plan, allEntries, baseDir);
  const total = summaries.reduce((s, f) => s + f.count, 0);

  const shouldExecute = args.confirm && total > 0;
  const result = shouldExecute ? executeDedupe(plan, root, false, baseDir) : null;

  if (args.json) {
    return JSON.stringify(
      {
        command: 'trim',
        dryRun: !args.confirm,
        files: summaries,
        total,
        bytes: summaries.reduce((s, f) => s + f.bytes, 0),
        tokens: summaries.reduce((s, f) => s + f.tokens, 0),
        undated: undated.length,
        ...(result
          ? {
              backupDir: result.backupDir,
              removed: result.entriesRemoved,
              bytesSaved: result.bytesSaved,
            }
          : {}),
      },
      null,
      2,
    );
  }

  const lines: string[] = [];
  for (const f of summaries) {
    lines.push(`${f.file}: remove entries ${f.indices.map((i) => `#${i}`).join(', ')}`);
  }
  if (total === 0) lines.push('Nothing to remove (refs invalid or would empty a file).');
  if (undated.length > 0) {
    lines.push(`Undated entries excluded from --older-than: ${undated.length}`);
  }

  if (!args.confirm) {
    lines.push('');
    lines.push('DRY RUN — re-run with --confirm to apply (a backup is taken first).');
    return lines.join('\n');
  }

  if (!result) return lines.join('\n');
  lines.push(`Backup: ${result.backupDir ?? '(none)'}`);
  lines.push(`REMOVED ${result.entriesRemoved} entries from ${result.filesChanged.length} files, saved ${formatBytes(result.bytesSaved)}`);
  return lines.join('\n');
}

const USAGE = `Usage:
  report [--by-category]      Storage + entry + duplicate report (default)
  limits                      Configured injection caps vs actual usage
  browse [--json]             List every category / type / project bucket
  trim --confirm --remove FILE#IDX ...
                              Remove specific entries (largest-first picker list)
  trim --confirm --category TAG [--project NAME] [--file FILE]
       [--older-than DAYS] [--min-tokens N] [--json]
                              Remove every entry matching the filters
  prune [--keep N] [--confirm]   Delete old recovery files (keeps newest N=10 per file)
  dedupe [--confirm] [--remove FILE#IDX ...] [--category TAG] [--project NAME]
         [--file FILE] [--older-than DAYS] [--min-tokens N] [--json]
                              Remove exact-dupe extras + superseded entries

Refs are agent-dir-relative (pi-hermes-memory/MEMORY.md#3,
projects-memory/<project>/MEMORY.md#3); the short form MEMORY.md#3 means the
global Hermes MEMORY.md.

All mutating commands are DRY RUN unless --confirm is passed.`;

export function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === 'report') console.log(printStats({ byCategory: args.byCategory }));
  else if (args.command === 'limits') console.log(runLimits());
  else if (args.command === 'browse') console.log(runBrowse(args));
  else if (args.command === 'trim') console.log(runTrim(args));
  else if (args.command === 'prune') console.log(runPrune(args));
  else if (args.command === 'dedupe') console.log(runDedupe(args));
  else console.log(USAGE);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
