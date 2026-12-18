import { describe, it, expect } from 'vitest';
import { MultiSelectComponent, classifyKey } from '../extensions/ui/multi-select.js';
import type { SelectableItem } from '../src/selection.js';

function item(ref: string, tokens: number, text: string): SelectableItem {
  return {
    ref,
    file: `/agent/${ref.split('#')[0]}`,
    index: Number(ref.split('#')[1]),
    label: `~ ${tokens} tok  ${ref} — ${text}`,
    text,
    tokens,
    bytes: tokens * 4,
    category: null,
    project: null,
    created: null,
    last: null,
  };
}

const ITEMS: SelectableItem[] = [
  item('pi-hermes-memory/MEMORY.md#0', 400, 'alpha memory entry'),
  item('pi-hermes-memory/MEMORY.md#1', 300, 'beta memory entry'),
  item('pi-hermes-memory/USER.md#0', 100, 'gamma user preference'),
  item('projects-memory/dbmover/MEMORY.md#0', 200, 'delta project note'),
];

const KEYS = {
  up: '\x1b[A',
  down: '\x1b[B',
  enter: '\r',
  esc: '\x1b',
  space: ' ',
  backspace: '\x7f',
  ctrlC: '\x03',
};

function press(comp: MultiSelectComponent, ...keys: string[]): void {
  for (const k of keys) comp.handleInput(k);
}

function renderText(comp: MultiSelectComponent, width = 100): string {
  return comp.render(width).join('\n');
}

describe('classifyKey', () => {
  it('maps raw terminal sequences to canonical names', () => {
    expect(classifyKey(KEYS.up)).toBe('up');
    expect(classifyKey(KEYS.down)).toBe('down');
    expect(classifyKey(KEYS.enter)).toBe('enter');
    expect(classifyKey(KEYS.esc)).toBe('esc');
    expect(classifyKey(KEYS.space)).toBe('space');
    expect(classifyKey(KEYS.backspace)).toBe('backspace');
    expect(classifyKey(KEYS.ctrlC)).toBe('ctrl+c');
    expect(classifyKey('/')).toBe('/');
    expect(classifyKey('s')).toBe('s');
  });
});

describe('MultiSelectComponent', () => {
  it('renders checkbox rows, footer summary and hint line', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    const text = renderText(comp);
    expect(text).toContain('Trim entries');
    expect(text).toContain('[ ]');
    expect(text).toContain('Picked: 0 entries');
    expect(text).toContain('space toggle');
    expect(text).toContain('enter confirm');
  });

  it('space toggles the current item and the summary updates', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space);
    const text = renderText(comp);
    expect(text).toContain('[x]');
    expect(text).toContain('Picked: 1 entries');
    expect(text).toContain('~400 tokens');
    // toggle off again
    press(comp, KEYS.space);
    expect(renderText(comp)).toContain('Picked: 0 entries');
  });

  it('enter returns the picked refs and sets result', () => {
    let doneResult: unknown;
    const comp = new MultiSelectComponent(
      { title: 'Trim entries', items: ITEMS },
      (r) => (doneResult = r),
    );
    press(comp, KEYS.space, KEYS.down, KEYS.space, KEYS.enter);
    expect(doneResult).toEqual({
      kind: 'confirmed',
      refs: ['pi-hermes-memory/MEMORY.md#0', 'pi-hermes-memory/MEMORY.md#1'],
    });
    expect(comp.result).toEqual(doneResult);
  });

  it('enter with nothing picked shows a hint and does not finish', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.enter);
    expect(comp.result).toBeNull();
    expect(renderText(comp)).toContain('nothing picked');
  });

  it('esc cancels', () => {
    let doneResult: unknown;
    const comp = new MultiSelectComponent(
      { title: 'Trim entries', items: ITEMS },
      (r) => (doneResult = r),
    );
    press(comp, KEYS.esc);
    expect(doneResult).toEqual({ kind: 'cancelled' });
  });

  it('ctrl+c cancels', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.ctrlC);
    expect(comp.result).toEqual({ kind: 'cancelled' });
  });

  it('ctrl+c cancels even while in filter or token mode', () => {
    const inFilter = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(inFilter, '/', 'u', 's', KEYS.ctrlC);
    expect(inFilter.result).toEqual({ kind: 'cancelled' });

    const inToken = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(inToken, 't', '1', '0', KEYS.ctrlC);
    expect(inToken.result).toEqual({ kind: 'cancelled' });
  });

  it('/ filter mode consumes text; enter exits filter mode and keeps the filter', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, '/', 'u', 's', 'e', 'r');
    let text = renderText(comp);
    expect(text).toContain('Filter: user');
    expect(text).toContain('Filter mode: user');
    press(comp, KEYS.enter);
    text = renderText(comp);
    expect(text).toContain('Filter: user');
    expect(text).not.toContain('Filter mode:');
    // only the USER.md entry is visible
    expect(text).toContain('pi-hermes-memory/USER.md#0');
    expect(text).not.toContain('alpha memory entry');
  });

  it('esc in filter mode exits filter mode first (keeps filter), not cancel', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, '/', 'u', 's', 'e', 'r', KEYS.esc);
    expect(comp.result).toBeNull();
    expect(renderText(comp)).toContain('Filter: user');
  });

  it('x clears the kept filter but preserves picks', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space);
    press(comp, '/', 'u', 's', 'e', 'r', KEYS.enter);
    press(comp, 'x');
    const text = renderText(comp);
    expect(text).toContain('Filter: (none)');
    expect(text).toContain('Picked: 1 entries');
  });

  it('a selects all visible, n clears visible, c clears everything', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, '/', 'm', 'e', 'm', 'o', 'r', 'y', '.', 'm', 'd', KEYS.enter);
    press(comp, 'a');
    expect(renderText(comp)).toContain('Picked: 3 entries');
    press(comp, 'n');
    expect(renderText(comp)).toContain('Picked: 0 entries');
    press(comp, 'x', 'a');
    expect(renderText(comp)).toContain('Picked: 4 entries');
    press(comp, 'c');
    expect(renderText(comp)).toContain('Picked: 0 entries');
  });

  it('t token-threshold mode selects exactly the visible items with tokens >= N', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, 't', '3', '0', '0', KEYS.enter);
    expect(renderText(comp)).toContain('Picked: 2 entries');
    press(comp, KEYS.enter);
    expect(comp.result).toEqual({
      kind: 'confirmed',
      refs: ['pi-hermes-memory/MEMORY.md#0', 'pi-hermes-memory/MEMORY.md#1'],
    });
  });

  it('t token-threshold adds to existing picks without clearing them', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space); // picks MEMORY.md#0 (400)
    press(comp, 't', '2', '0', '0', KEYS.enter); // adds 300 and 200 (and 400 already)
    expect(renderText(comp)).toContain('Picked: 3 entries');
  });

  it('s cycles sort cost → date → file', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    expect(renderText(comp)).toContain('Sort: cost');
    press(comp, 's');
    expect(renderText(comp)).toContain('Sort: date');
    press(comp, 's');
    expect(renderText(comp)).toContain('Sort: file');
  });

  it('p toggles the preview pane and esc closes it before cancelling', () => {
    const comp = new MultiSelectComponent({
      title: 'Trim entries',
      items: ITEMS,
      onPreview: (i) => `PREVIEW:${i.text}`,
    });
    press(comp, 'p');
    expect(renderText(comp)).toContain('PREVIEW:alpha memory entry');
    press(comp, KEYS.esc);
    expect(comp.result).toBeNull();
    expect(renderText(comp)).not.toContain('PREVIEW:');
    press(comp, KEYS.esc);
    expect(comp.result).toEqual({ kind: 'cancelled' });
  });

  it('warns when every entry in a file is picked', () => {
    const comp = new MultiSelectComponent({
      title: 'Trim entries',
      items: [item('pi-hermes-memory/USER.md#0', 100, 'only user entry')],
    });
    press(comp, KEYS.space);
    expect(renderText(comp)).toContain('would empty it');
  });

  it('renders a nothing-to-pick message for an empty list and exits on enter/esc', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: [] });
    expect(renderText(comp)).toContain('Nothing to pick');
    press(comp, KEYS.enter);
    expect(comp.result).toEqual({ kind: 'cancelled' });
  });

  it('renders a no-matches message when the filter matches nothing', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, '/', 'z', 'z', 'z', 'z', KEYS.enter);
    expect(renderText(comp)).toContain("No matches for 'zzzz'");
  });

  it('shows hidden picked count in the header', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space); // pick MEMORY.md#0 (cost-sorted first)
    press(comp, '/', 'u', 's', 'e', 'r', KEYS.enter);
    expect(renderText(comp)).toContain('(1 hidden)');
  });

  it('respects pageSize (renders only a window of rows)', () => {
    const many = Array.from({ length: 40 }, (_, i) => item(`pi-hermes-memory/MEMORY.md#${i}`, 40 - i, `entry ${i}`));
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: many, pageSize: 5 });
    const lines = comp.render(100);
    const rowLines = lines.filter((l) => l.includes('[ ]'));
    expect(rowLines.length).toBeLessThanOrEqual(5);
    expect(lines.join('\n')).toContain('more rows');
  });

  it('initiallyPicked pre-selects refs', () => {
    const comp = new MultiSelectComponent({
      title: 'Trim entries',
      items: ITEMS,
      initiallyPicked: ['pi-hermes-memory/USER.md#0'],
    });
    expect(renderText(comp)).toContain('Picked: 1 entries');
  });
});
