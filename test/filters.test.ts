import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseMemoryMarkdown, type MemoryEntry } from '../src/parse.js';
import { filterEntries, undatedEntries } from '../src/trim.js';
import { listHermesFiles, listAllMemoryFiles } from '../src/analyze.js';

const BASE = '/agent';

const ENTRIES: MemoryEntry[] = [
  ...parseMemoryMarkdown(
    [
      '[tool-quirk] quirk one <!-- created=2026-01-01, last=2026-01-10, project64=ZGJtb3Zlcg -->',
      '[failure] broke something <!-- created=2026-01-01, last=2026-09-01 -->',
      'untagged no date at all',
    ].join('\n§\n'),
    `${BASE}/pi-hermes-memory/failures.md`,
  ),
  ...parseMemoryMarkdown(
    'global memory <!-- created=2026-01-01, last=2026-06-01 -->\n',
    `${BASE}/pi-hermes-memory/MEMORY.md`,
  ),
  ...parseMemoryMarkdown(
    'project memory <!-- created=2026-01-01, last=2026-06-01 -->\n',
    `${BASE}/projects-memory/dbmover/MEMORY.md`,
  ),
];

const NOW = Date.parse('2026-09-15T00:00:00Z');

describe('filterEntries', () => {
  it('filters by category', () => {
    const out = filterEntries(ENTRIES, { category: 'tool-quirk', baseDir: BASE });
    expect(out).toHaveLength(1);
    expect(out[0].category).toBe('tool-quirk');
  });

  it('filters by project (project64 and project-memory dir)', () => {
    const out = filterEntries(ENTRIES, { project: 'dbmover', baseDir: BASE });
    expect(out).toHaveLength(2);
    expect(out.map((e) => e.file).sort()).toEqual(
      [
        `${BASE}/pi-hermes-memory/failures.md`,
        `${BASE}/projects-memory/dbmover/MEMORY.md`,
      ].sort(),
    );
  });

  it('filters by file basename', () => {
    const out = filterEntries(ENTRIES, { file: 'MEMORY.md', baseDir: BASE });
    expect(out).toHaveLength(2); // global + project MEMORY.md
  });

  it('filters by agent-dir-relative file path', () => {
    const out = filterEntries(ENTRIES, {
      file: 'projects-memory/dbmover/MEMORY.md',
      baseDir: BASE,
    });
    expect(out).toHaveLength(1);
    expect(out[0].text).toContain('project memory');
  });

  it('filters by minTokens', () => {
    const out = filterEntries(ENTRIES, { minTokens: 8, baseDir: BASE });
    expect(out.every((e) => e.estTokens >= 8)).toBe(true);
  });

  it('filters by olderThanDays and excludes undated entries', () => {
    const out = filterEntries(ENTRIES, { olderThanDays: 30, now: NOW, baseDir: BASE });
    // cutoff = 2026-08-16: last=2026-01-10 and last=2026-06-01 x2 are older;
    // last=2026-09-01 is newer, and the undated entry is excluded.
    expect(out.every((e) => e.last !== null)).toBe(true);
    expect(out.some((e) => e.last === '2026-09-01')).toBe(false);
    expect(out).toHaveLength(3);
  });

  it('reports undated entries separately (never silently dropped from listings)', () => {
    const undated = undatedEntries(ENTRIES);
    expect(undated).toHaveLength(1);
    expect(undated[0].text).toContain('untagged no date');
    // category listing still includes untagged entries (failures + untagged memory)
    const untagged = filterEntries(ENTRIES, { category: '(untagged)', baseDir: BASE });
    expect(untagged.some((e) => e.text.includes('untagged no date'))).toBe(true);
    expect(untagged).toHaveLength(3);
  });

  it('combines filters with AND semantics', () => {
    const out = filterEntries(ENTRIES, {
      category: 'tool-quirk',
      project: 'dbmover',
      file: 'failures.md',
      minTokens: 1,
      olderThanDays: 30,
      now: NOW,
      baseDir: BASE,
    });
    expect(out).toHaveLength(1);
    const none = filterEntries(ENTRIES, {
      category: 'failure',
      project: 'dbmover',
      baseDir: BASE,
    });
    expect(none).toHaveLength(0);
  });
});

describe('listHermesFiles project-memory discovery', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-projects-'));
  });
  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  function makeAgent(): { agentDir: string; root: string } {
    const agentDir = path.join(tmp, 'agent');
    const root = path.join(agentDir, 'pi-hermes-memory');
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(path.join(agentDir, 'projects-memory', 'dbmover'), { recursive: true });
    fs.mkdirSync(path.join(agentDir, 'projects-memory', 'empty-project'), { recursive: true });
    fs.writeFileSync(path.join(agentDir, 'projects-memory', 'dbmover', 'MEMORY.md'), 'note\n');
    return { agentDir, root };
  }

  it('discovers projects-memory/*/MEMORY.md', () => {
    const { agentDir, root } = makeAgent();
    const files = listHermesFiles(root, agentDir);
    expect(files.projectMemoryFiles).toEqual([
      path.join(agentDir, 'projects-memory', 'dbmover', 'MEMORY.md'),
    ]);
    expect(listAllMemoryFiles(files)).toHaveLength(4);
  });

  it('is safe when projects-memory is missing', () => {
    const agentDir = path.join(tmp, 'agent2');
    fs.mkdirSync(path.join(agentDir, 'pi-hermes-memory'), { recursive: true });
    expect(listHermesFiles(path.join(agentDir, 'pi-hermes-memory'), agentDir).projectMemoryFiles).toEqual([]);
  });

  it('returns projectMemoryFiles even when pi-hermes-memory does not exist (early return)', () => {
    const agentDir = path.join(tmp, 'agent3');
    fs.mkdirSync(path.join(agentDir, 'projects-memory', 'dbmover'), { recursive: true });
    fs.writeFileSync(path.join(agentDir, 'projects-memory', 'dbmover', 'MEMORY.md'), 'note\n');
    const files = listHermesFiles(path.join(agentDir, 'pi-hermes-memory'), agentDir);
    expect(files.projectMemoryFiles).toEqual([
      path.join(agentDir, 'projects-memory', 'dbmover', 'MEMORY.md'),
    ]);
  });
});
