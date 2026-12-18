import { describe, it, expect } from 'vitest';
import {
  formatItemReview,
  formatSelectionReview,
  selectionHeaderLines,
} from '../src/review.js';
import type { SelectableItem } from '../src/selection.js';

function item(ref: string, overrides: Partial<SelectableItem> = {}): SelectableItem {
  return {
    ref,
    file: `/agent/${ref.split('#')[0]}`,
    index: Number(ref.split('#')[1]),
    label: `~ tok ${ref}`,
    text: `text for ${ref}`,
    tokens: 100,
    bytes: 400,
    category: null,
    project: null,
    created: null,
    last: null,
    ...overrides,
  };
}

describe('formatItemReview', () => {
  it('renders header, metadata and full text', () => {
    const lines = formatItemReview(
      item('pi-hermes-memory/MEMORY.md#3', {
        tokens: 412,
        bytes: 1648,
        created: '2026-09-04',
        last: '2026-09-05',
        project: 'dbmover',
        category: 'tool-quirk',
        text: 'line one\nline two',
      }),
    );
    expect(lines[0]).toBe('[pi-hermes-memory/MEMORY.md#3] ~412 tok · 1648 B');
    expect(lines[1]).toContain('created=2026-09-04');
    expect(lines[1]).toContain('last=2026-09-05');
    expect(lines[1]).toContain('project=dbmover');
    expect(lines[1]).toContain('category=tool-quirk');
    expect(lines.slice(2)).toEqual(['line one', 'line two']);
  });

  it('falls back to unknown/(global)/(untagged) when metadata is absent', () => {
    const lines = formatItemReview(item('pi-hermes-memory/USER.md#0'));
    expect(lines[1]).toContain('created=unknown');
    expect(lines[1]).toContain('last=unknown');
    expect(lines[1]).toContain('project=(global)');
    expect(lines[1]).toContain('category=(untagged)');
  });

  it('uses onPreview for the displayed text when supplied', () => {
    const lines = formatItemReview(item('pi-hermes-memory/MEMORY.md#0'), {
      onPreview: (i) => `PREVIEW:${i.text}`,
    });
    expect(lines[2]).toBe('PREVIEW:text for pi-hermes-memory/MEMORY.md#0');
  });
});

describe('formatSelectionReview', () => {
  it('concatenates blocks in order separated by a blank line', () => {
    const items = [
      item('pi-hermes-memory/MEMORY.md#0', { text: 'alpha' }),
      item('pi-hermes-memory/USER.md#0', { text: 'beta' }),
    ];
    const lines = formatSelectionReview(items);
    const blockA = formatItemReview(items[0]);
    const blockB = formatItemReview(items[1]);
    expect(lines).toEqual([...blockA, '', ...blockB]);
  });

  it('returns an empty array for no items', () => {
    expect(formatSelectionReview([])).toEqual([]);
  });

  it('passes onPreview through to every block', () => {
    const items = [item('pi-hermes-memory/MEMORY.md#0'), item('pi-hermes-memory/MEMORY.md#1')];
    const lines = formatSelectionReview(items, { onPreview: (i) => `P:${i.ref}` });
    expect(lines.filter((l) => l.startsWith('P:'))).toHaveLength(2);
  });
});

describe('selectionHeaderLines', () => {
  it('returns the line index of each block header', () => {
    const items = [
      item('pi-hermes-memory/MEMORY.md#0', { text: 'alpha' }),
      item('pi-hermes-memory/MEMORY.md#1', { text: 'beta\nbeta2' }),
      item('pi-hermes-memory/USER.md#0', { text: 'gamma' }),
    ];
    const lines = formatSelectionReview(items);
    const headers = selectionHeaderLines(items);
    expect(headers).toHaveLength(3);
    for (let i = 0; i < items.length; i++) {
      expect(lines[headers[i]]).toContain(`[${items[i].ref}]`);
    }
  });

  it('returns an empty array for no items', () => {
    expect(selectionHeaderLines([])).toEqual([]);
  });
});
