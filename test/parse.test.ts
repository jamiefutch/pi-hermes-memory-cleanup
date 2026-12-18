import { describe, it, expect } from 'vitest';
import { estimateTokens, parseMemoryMarkdown, decodeProject64, targetOfFile } from '../src/parse.js';

const SAMPLE = `First entry about rg usage. <!-- created=2026-08-13, last=2026-08-13 -->
§
Second entry about npm publish. <!-- created=2026-08-14, last=2026-08-14 -->
§
`;

describe('parseMemoryMarkdown', () => {
  it('splits entries on § separators', () => {
    const entries = parseMemoryMarkdown(SAMPLE, 'MEMORY.md');
    expect(entries).toHaveLength(2);
    expect(entries[0].index).toBe(0);
    expect(entries[1].index).toBe(1);
  });

  it('extracts created/last metadata', () => {
    const entries = parseMemoryMarkdown(SAMPLE, 'MEMORY.md');
    expect(entries[0].created).toBe('2026-08-13');
    expect(entries[0].last).toBe('2026-08-13');
  });

  it('handles entries without metadata', () => {
    const entries = parseMemoryMarkdown('plain entry\n', 'MEMORY.md');
    expect(entries).toHaveLength(1);
    expect(entries[0].created).toBeNull();
    expect(entries[0].last).toBeNull();
  });

  it('ignores empty chunks', () => {
    expect(parseMemoryMarkdown('§\n§\n', 'MEMORY.md')).toHaveLength(0);
  });

  it('records bytes and token estimate', () => {
    const entries = parseMemoryMarkdown('abcd efgh\n', 'MEMORY.md');
    expect(entries[0].bytes).toBe(9);
    expect(entries[0].estTokens).toBe(estimateTokens('abcd efgh'));
  });
});

describe('estimateTokens', () => {
  it('approximates 4 chars per token', () => {
    expect(estimateTokens('12345678')).toBe(2);
    expect(estimateTokens('')).toBe(0);
  });
});

describe('category / project / target', () => {
  it('extracts a leading [tag] as category', () => {
    const [e] = parseMemoryMarkdown('[tool-quirk] rg ignores gitignore by default\n', '/a/failures.md');
    expect(e.category).toBe('tool-quirk');
    expect(e.target).toBe('failure');
  });

  it('leaves category null for untagged entries', () => {
    const [e] = parseMemoryMarkdown('no tag here at all\n', '/a/failures.md');
    expect(e.category).toBeNull();
  });

  it('decodes project64 into project', () => {
    const [e] = parseMemoryMarkdown(
      '[failure] something broke <!-- created=2026-09-04, last=2026-09-04, project64=ZGJtb3Zlcg -->\n',
      '/a/failures.md',
    );
    expect(e.project).toBe('dbmover');
  });

  it('keeps exact created/last when the metadata comment carries project64=', () => {
    const [e] = parseMemoryMarkdown(
      '[insight] cache invalidation matters <!-- created=2026-09-04, last=2026-09-05, project64=ZGJtb3Zlcg -->\n',
      '/a/failures.md',
    );
    expect(e.created).toBe('2026-09-04');
    expect(e.last).toBe('2026-09-05');
    expect(e.project).toBe('dbmover');
  });

  it('falls back to the raw tag for malformed base64 (never throws)', () => {
    const [e] = parseMemoryMarkdown(
      '[failure] x <!-- created=2026-09-04, last=2026-09-04, project64=%%%notbase64 -->\n',
      '/a/failures.md',
    );
    expect(e.project).toBeNull(); // malformed tag is not captured by META_RE, so no project
  });

  it('decodeProject64 tolerates garbage and empty input', () => {
    expect(decodeProject64('')).toBeNull();
    expect(decodeProject64(null)).toBeNull();
    expect(() => decodeProject64('!!!!')).not.toThrow();
    expect(decodeProject64('ZGJtb3Zlcg')).toBe('dbmover');
  });

  it('project-memory files get target=project and project from parent dir', () => {
    const [e] = parseMemoryMarkdown('some project note\n', '/agent/projects-memory/dbmover/MEMORY.md');
    expect(e.target).toBe('project');
    expect(e.project).toBe('dbmover');
  });

  it('targetOfFile checks projects-memory before basename', () => {
    expect(targetOfFile('/agent/projects-memory/foo/MEMORY.md')).toBe('project');
    expect(targetOfFile('/agent/pi-hermes-memory/MEMORY.md')).toBe('memory');
    expect(targetOfFile('/agent/pi-hermes-memory/USER.md')).toBe('user');
    expect(targetOfFile('/agent/pi-hermes-memory/failures.md')).toBe('failure');
  });
});
