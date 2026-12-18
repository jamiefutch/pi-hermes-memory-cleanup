import { describe, it, expect } from 'vitest';
import { formatBytes, parseArgs } from '../src/cli.js';
import { totalSizeBytes } from '../src/analyze.js';

describe('formatBytes', () => {
  it('formats zero bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
  });

  it('formats kilobytes', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
  });

  it('formats megabytes', () => {
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
  });
});

describe('totalSizeBytes', () => {
  it('returns zero for empty paths', () => {
    expect(totalSizeBytes([])).toBe(0);
  });
});

describe('parseArgs', () => {
  it('parses the filter flags', () => {
    const args = parseArgs([
      'trim',
      '--category',
      'tool-quirk',
      '--project',
      'dbmover',
      '--file',
      'failures.md',
      '--older-than',
      '30d',
      '--min-tokens',
      '300',
      '--json',
      '--confirm',
    ]);
    expect(args).toMatchObject({
      command: 'trim',
      category: 'tool-quirk',
      project: 'dbmover',
      file: 'failures.md',
      olderThan: 30,
      minTokens: 300,
      json: true,
      confirm: true,
    });
  });

  it('accepts a bare integer for --older-than', () => {
    expect(parseArgs(['trim', '--older-than', '7']).olderThan).toBe(7);
  });

  it('parses --by-category for report', () => {
    expect(parseArgs(['report', '--by-category']).byCategory).toBe(true);
  });

  it('defaults to report with no filters', () => {
    const args = parseArgs([]);
    expect(args.command).toBe('report');
    expect(args.category ?? null).toBeNull();
    expect(args.olderThan ?? null).toBeNull();
  });

  it('parses browse', () => {
    expect(parseArgs(['browse', '--json']).command).toBe('browse');
  });
});
