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
  tab: '\t',
  pageUp: '\x1b[5~',
  pageDown: '\x1b[6~',
  home: '\x1b[H',
  end: '\x1b[F',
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
    expect(classifyKey(KEYS.tab)).toBe('tab');
    expect(classifyKey(KEYS.pageUp)).toBe('pageUp');
    expect(classifyKey(KEYS.pageDown)).toBe('pageDown');
    expect(classifyKey(KEYS.home)).toBe('home');
    expect(classifyKey(KEYS.end)).toBe('end');
    expect(classifyKey('[')).toBe('[');
    expect(classifyKey(']')).toBe(']');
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

describe('focus view (p)', () => {
  it('opens the full text + metadata of the focused entry and hides the list', () => {
    const comp = new MultiSelectComponent({
      title: 'Trim entries',
      items: ITEMS,
      onPreview: (i) => `PREVIEW:${i.text}`,
    });
    press(comp, 'p');
    const text = renderText(comp);
    expect(text).toContain('Focus 1/4');
    expect(text).toContain('[pi-hermes-memory/MEMORY.md#0]');
    expect(text).toContain('created=unknown');
    expect(text).toContain('PREVIEW:alpha memory entry');
    // list rows are not rendered while a view is open
    expect(text).not.toContain('[ ]');
    expect(text).not.toContain('more rows');
  });

  it('up/down and k/j move the cursor and the view follows', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, 'p');
    expect(renderText(comp)).toContain('alpha memory entry');
    press(comp, KEYS.down);
    expect(renderText(comp)).toContain('beta memory entry');
    expect(renderText(comp)).toContain('Focus 2/4');
    press(comp, 'j');
    expect(renderText(comp)).toContain('delta project note');
    press(comp, KEYS.up);
    expect(renderText(comp)).toContain('beta memory entry');
  });

  it('space toggles the focused entry and the summary updates', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, 'p');
    expect(renderText(comp)).toContain('Picked: 0 entries');
    press(comp, KEYS.space);
    expect(renderText(comp)).toContain('Picked: 1 entries');
    press(comp, KEYS.space);
    expect(renderText(comp)).toContain('Picked: 0 entries');
  });

  it('pgup/pgdn and home/end scroll the entry text', () => {
    const longText = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
    const comp = new MultiSelectComponent({
      title: 'Trim entries',
      items: [item('pi-hermes-memory/MEMORY.md#0', 400, longText)],
      pageSize: 5,
    });
    press(comp, 'p');
    expect(renderText(comp)).toContain('line 0');
    press(comp, KEYS.pageDown);
    expect(renderText(comp)).not.toContain('line 0');
    press(comp, KEYS.home);
    expect(renderText(comp)).toContain('line 0');
    press(comp, KEYS.end);
    expect(renderText(comp)).toContain('line 39');
    press(comp, KEYS.pageUp);
    expect(renderText(comp)).not.toContain('line 39');
  });

  it('esc and p return to the list; esc again cancels', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, 'p');
    expect(comp.currentView).toBe('focus');
    press(comp, KEYS.esc);
    expect(comp.currentView).toBe('list');
    expect(comp.result).toBeNull();
    press(comp, 'p');
    press(comp, 'p');
    expect(comp.currentView).toBe('list');
    press(comp, KEYS.esc);
    expect(comp.result).toEqual({ kind: 'cancelled' });
  });

  it('p is a no-op with a hint when there are no visible items', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, '/', 'z', 'z', 'z', 'z', KEYS.enter);
    press(comp, 'p');
    expect(comp.currentView).toBe('list');
    expect(renderText(comp)).toContain('nothing to focus');
  });

  it('ignores enter while reading', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space, 'p', KEYS.enter);
    expect(comp.result).toBeNull();
    expect(comp.currentView).toBe('focus');
  });
});

describe('selected view (v)', () => {
  function pickedComp() {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    // cost order: MEMORY.md#0 (400), MEMORY.md#1 (300), dbmover (200), USER.md#0 (100)
    press(comp, KEYS.space, KEYS.down, KEYS.space); // pick MEMORY.md#0 + MEMORY.md#1
    return comp;
  }

  it('renders every picked entry in state.items order with totals', () => {
    const comp = pickedComp();
    press(comp, 'v');
    const text = renderText(comp);
    expect(comp.currentView).toBe('selected');
    expect(text).toContain('Selected 2 of 4');
    expect(text).toContain('[pi-hermes-memory/MEMORY.md#0]');
    expect(text).toContain('[pi-hermes-memory/MEMORY.md#1]');
    expect(text).toContain('alpha memory entry');
    expect(text).toContain('beta memory entry');
    expect(text).toContain('item 1/2');
    expect(text).not.toContain('[ ]');
  });

  it('includes picks hidden by the filter and shows the hidden count', () => {
    const comp = pickedComp();
    press(comp, '/', 'u', 's', 'e', 'r', KEYS.enter); // only USER.md visible
    press(comp, 'v');
    const text = renderText(comp);
    expect(text).toContain('Selected 2 of 4');
    expect(text).toContain('alpha memory entry');
    expect(text).toContain('beta memory entry');
    expect(text).toContain('(2 hidden by filter)');
  });

  it('v with nothing picked shows the hint and stays in the list', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, 'v');
    expect(comp.currentView).toBe('list');
    expect(renderText(comp)).toContain('nothing picked');
  });

  it('scrolls with arrows, page keys and home/end', () => {
    const long = (n: number) =>
      Array.from({ length: 30 }, (_, i) => `e${n} line ${String(i).padStart(2, '0')}`).join('\n');
    const items = [
      item('pi-hermes-memory/MEMORY.md#0', 400, long(0)),
      item('pi-hermes-memory/MEMORY.md#1', 300, long(1)),
    ];
    const comp = new MultiSelectComponent({ title: 'Trim entries', items, pageSize: 6 });
    press(comp, 'a', 'v');
    expect(renderText(comp)).toContain('e0 line 00');
    press(comp, KEYS.down);
    expect(renderText(comp)).toContain('e0 line 01');
    press(comp, KEYS.pageDown);
    expect(renderText(comp)).not.toContain('e0 line 01');
    press(comp, KEYS.home);
    expect(renderText(comp)).toContain('e0 line 00');
    press(comp, KEYS.end);
    expect(renderText(comp)).toContain('e1 line 29');
    press(comp, KEYS.pageUp);
    expect(renderText(comp)).not.toContain('e1 line 29');
  });

  it('] and [ jump between picked entries and update item i/n', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS, pageSize: 4 });
    press(comp, 'a', 'v'); // pick all 4
    expect(renderText(comp)).toContain('item 1/4');
    press(comp, ']');
    expect(renderText(comp)).toContain('item 2/4');
    expect(renderText(comp)).toContain('[pi-hermes-memory/MEMORY.md#1]');
    press(comp, ']');
    expect(renderText(comp)).toContain('item 3/4');
    press(comp, '[');
    expect(renderText(comp)).toContain('item 2/4');
  });

  it('] reaches the last entry even when its header sits below maxScroll', () => {
    // Each block is 3 lines (header + meta + text); with pageSize 4 the last
    // header (12) is past maxScroll (11).
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS, pageSize: 4 });
    press(comp, 'a', 'v');
    press(comp, ']', ']', ']');
    expect(renderText(comp)).toContain('item 4/4');
    expect(renderText(comp)).toContain('[projects-memory/dbmover/MEMORY.md#0]');
  });

  it('space and enter are no-ops in the selected view', () => {
    const comp = pickedComp();
    press(comp, 'v', KEYS.space, KEYS.enter);
    expect(comp.result).toBeNull();
    expect(comp.currentView).toBe('selected');
    expect(renderText(comp)).toContain('Selected 2 of 4');
  });

  it('v and esc return to the list', () => {
    const comp = pickedComp();
    press(comp, 'v');
    press(comp, KEYS.esc);
    expect(comp.currentView).toBe('list');
    press(comp, 'v');
    press(comp, 'v');
    expect(comp.currentView).toBe('list');
  });
});

describe('view switching', () => {
  it('tab toggles focus ↔ selected; tab in list mode is a no-op', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space);
    press(comp, KEYS.tab);
    expect(comp.currentView).toBe('list'); // list mode: no-op
    press(comp, 'p');
    expect(comp.currentView).toBe('focus');
    press(comp, KEYS.tab);
    expect(comp.currentView).toBe('selected');
    press(comp, KEYS.tab);
    expect(comp.currentView).toBe('focus');
  });

  it('v inside focus view switches to selected; p inside selected switches to focus', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space);
    press(comp, 'p');
    press(comp, 'v');
    expect(comp.currentView).toBe('selected');
    press(comp, 'p');
    expect(comp.currentView).toBe('focus');
  });

  it('re-entering selected view after toggling a pick shows the updated set', () => {
    const comp = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(comp, KEYS.space); // pick MEMORY.md#0
    press(comp, 'p', KEYS.space); // toggle MEMORY.md#0 off while in focus view
    press(comp, KEYS.tab); // to selected view — nothing picked
    expect(comp.currentView).toBe('focus');
    expect(renderText(comp)).toContain('nothing picked');
    press(comp, KEYS.space); // pick it again from focus view
    press(comp, KEYS.tab);
    expect(comp.currentView).toBe('selected');
    expect(renderText(comp)).toContain('Selected 1 of 4');
    expect(renderText(comp)).toContain('alpha memory entry');
  });

  it('ctrl+c cancels from either view', () => {
    const a = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(a, 'p', KEYS.ctrlC);
    expect(a.result).toEqual({ kind: 'cancelled' });
    const b = new MultiSelectComponent({ title: 'Trim entries', items: ITEMS });
    press(b, KEYS.space, 'v', KEYS.ctrlC);
    expect(b.result).toEqual({ kind: 'cancelled' });
  });
});
