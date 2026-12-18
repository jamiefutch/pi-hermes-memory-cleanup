import { describe, it, expect } from 'vitest';
import { parseMemoryMarkdown, type MemoryEntry } from '../src/parse.js';
import {
  groupByCategory,
  groupByTarget,
  groupByProject,
  bucketEntries,
  findBucket,
} from '../src/categories.js';
import { toRef } from '../src/refs.js';

const BASE = '/agent';

function entry(file: string, text: string): MemoryEntry[] {
  return parseMemoryMarkdown(text, file);
}

const FIXTURE: MemoryEntry[] = [
  ...entry(
    `${BASE}/pi-hermes-memory/MEMORY.md`,
    'global note one <!-- created=2026-01-01, last=2026-01-02 -->\n§\nglobal note two <!-- created=2026-01-01, last=2026-01-03 -->\n',
  ),
  ...entry(
    `${BASE}/pi-hermes-memory/USER.md`,
    'user preference one <!-- created=2026-01-01, last=2026-01-04 -->\n',
  ),
  ...entry(
    `${BASE}/pi-hermes-memory/failures.md`,
    [
      '[tool-quirk] tool behaves oddly <!-- created=2026-02-01, last=2026-02-02, project64=ZGJtb3Zlcg -->',
      '[tool-quirk] another quirk <!-- created=2026-02-01, last=2026-02-03 -->',
      '[failure] something broke <!-- created=2026-02-01, last=2026-02-04, project64=ZGJtb3Zlcg -->',
      'untagged failure text <!-- created=2026-02-01, last=2026-02-05 -->',
    ].join('\n§\n'),
  ),
  ...entry(
    `${BASE}/projects-memory/dbmover/MEMORY.md`,
    'project memory note <!-- created=2026-03-01, last=2026-03-02 -->\n',
  ),
];

describe('groupByCategory', () => {
  it('groups failures by leading tag with an (untagged) bucket', () => {
    const buckets = groupByCategory(FIXTURE, BASE);
    const keys = buckets.map((b) => b.key);
    expect(keys).toContain('failures.md:tool-quirk');
    expect(keys).toContain('failures.md:failure');
    expect(keys).toContain('failures.md:(untagged)');
    const quirk = buckets.find((b) => b.key === 'failures.md:tool-quirk')!;
    expect(quirk.count).toBe(2);
    expect(quirk.axis).toBe('category');
  });

  it('counts, bytes and tokens sum to the input totals', () => {
    const buckets = groupByCategory(FIXTURE, BASE);
    expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(FIXTURE.length);
    expect(buckets.reduce((s, b) => s + b.bytes, 0)).toBe(FIXTURE.reduce((s, e) => s + e.bytes, 0));
    expect(buckets.reduce((s, b) => s + b.estTokens, 0)).toBe(
      FIXTURE.reduce((s, e) => s + e.estTokens, 0),
    );
  });

  it('sorts descending by estTokens', () => {
    const buckets = groupByCategory(FIXTURE, BASE);
    for (let i = 1; i < buckets.length; i++) {
      expect(buckets[i - 1].estTokens).toBeGreaterThanOrEqual(buckets[i].estTokens);
    }
  });
});

describe('groupByTarget', () => {
  it('produces 4 distinct buckets on a fixture with a project file', () => {
    const buckets = groupByTarget(FIXTURE, BASE);
    const keys = buckets.map((b) => b.key).sort();
    expect(keys).toEqual(['target:failure', 'target:memory', 'target:project', 'target:user']);
  });

  it('does not merge project MEMORY.md with the global MEMORY.md', () => {
    const buckets = groupByTarget(FIXTURE, BASE);
    const memory = buckets.find((b) => b.key === 'target:memory')!;
    const project = buckets.find((b) => b.key === 'target:project')!;
    expect(memory.count).toBe(2); // only the global MEMORY.md entries
    expect(project.count).toBe(1); // the project MEMORY.md entry
    expect(memory.refs.every((r) => r.startsWith('pi-hermes-memory/MEMORY.md'))).toBe(true);
    expect(project.refs.every((r) => r.startsWith('projects-memory/'))).toBe(true);
  });
});

describe('groupByProject', () => {
  it('groups project64 failures and project-memory files together', () => {
    const buckets = groupByProject(FIXTURE, BASE);
    const dbmover = buckets.find((b) => b.key === 'project:dbmover')!;
    // 2 failures with project64=dbmover + 1 projects-memory/dbmover/MEMORY.md
    expect(dbmover.count).toBe(3);
  });

  it('(global) holds only genuinely unscoped entries', () => {
    const buckets = groupByProject(FIXTURE, BASE);
    const global = buckets.find((b) => b.key === 'project:(global)')!;
    // global MEMORY.md (2) + USER.md (1) + 2 untagged failures without project64
    expect(global.count).toBe(5);
  });
});

describe('bucketEntries / findBucket', () => {
  it('returns exactly the bucket members', () => {
    const buckets = groupByCategory(FIXTURE, BASE);
    const quirk = buckets.find((b) => b.key === 'failures.md:tool-quirk')!;
    const members = bucketEntries(FIXTURE, quirk, BASE);
    expect(members).toHaveLength(2);
    expect(members.every((m) => m.category === 'tool-quirk')).toBe(true);
  });

  it('findBucket locates a bucket by key across axes', () => {
    expect(findBucket(FIXTURE, 'target:project', BASE)?.count).toBe(1);
    expect(findBucket(FIXTURE, 'project:dbmover', BASE)?.count).toBe(3);
    expect(findBucket(FIXTURE, 'failures.md:failure', BASE)?.count).toBe(1);
  });
});

describe('refs', () => {
  it('are agent-dir-relative and unique per entry', () => {
    const buckets = groupByTarget(FIXTURE, BASE);
    const refs = buckets.flatMap((b) => [...b.refs]);
    expect(new Set(refs).size).toBe(refs.length);
    expect(refs).toContain('projects-memory/dbmover/MEMORY.md#0');
    expect(refs).toContain('pi-hermes-memory/MEMORY.md#0');
    expect(toRef(`${BASE}/pi-hermes-memory/MEMORY.md`, BASE, 0)).toBe(
      'pi-hermes-memory/MEMORY.md#0',
    );
  });
});
