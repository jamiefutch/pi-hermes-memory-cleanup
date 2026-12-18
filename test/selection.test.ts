import { describe, it, expect } from 'vitest';
import {
  createSelection,
  toggle,
  setFilter,
  moveCursor,
  selectAllVisible,
  clearVisible,
  clearAll,
  visibleItems,
  summarize,
  refsFor,
  hiddenPickedCount,
  selectByTokenThreshold,
  cycleSort,
  toggleCursor,
  toRef,
  type SelectableItem,
} from '../src/selection.js';

function item(overrides: Partial<SelectableItem> & { ref: string }): SelectableItem {
  return {
    file: `/agent/${overrides.ref.split('#')[0]}`,
    index: Number(overrides.ref.split('#')[1]),
    label: `${overrides.ref} — entry`,
    text: `text for ${overrides.ref}`,
    tokens: 100,
    bytes: 400,
    category: null,
    project: null,
    created: null,
    last: null,
    ...overrides,
  };
}

const ITEMS: SelectableItem[] = [
  item({ ref: 'pi-hermes-memory/MEMORY.md#0', tokens: 300, bytes: 1200, category: 'tool-quirk', text: 'alpha tool quirk' }),
  item({ ref: 'pi-hermes-memory/MEMORY.md#1', tokens: 200, bytes: 800, category: 'failure', text: 'beta failure' }),
  item({ ref: 'pi-hermes-memory/USER.md#0', tokens: 50, bytes: 200, category: null, text: 'gamma preference' }),
  item({ ref: 'projects-memory/dbmover/MEMORY.md#0', tokens: 400, bytes: 1600, category: null, text: 'delta project note', last: '2026-05-01' }),
];

describe('selection model', () => {
  it('toggles on/off idempotently', () => {
    let s = createSelection(ITEMS);
    s = toggle(s, ITEMS[0].ref);
    expect(s.picked.has(ITEMS[0].ref)).toBe(true);
    s = toggle(s, ITEMS[0].ref);
    expect(s.picked.has(ITEMS[0].ref)).toBe(false);
  });

  it('toggling an unknown ref is a no-op', () => {
    const s = createSelection(ITEMS);
    expect(toggle(s, 'nope.md#9')).toBe(s);
  });

  it('toggling a filtered-out ref still works', () => {
    let s = setFilter(createSelection(ITEMS), 'alpha');
    expect(visibleItems(s).map((i) => i.ref)).toEqual(['pi-hermes-memory/MEMORY.md#0']);
    s = toggle(s, 'pi-hermes-memory/USER.md#0');
    expect(s.picked.has('pi-hermes-memory/USER.md#0')).toBe(true);
    expect(hiddenPickedCount(s)).toBe(1);
  });

  it('setFilter keeps picks and resets cursor', () => {
    let s = toggle(createSelection(ITEMS), ITEMS[3].ref);
    s = moveCursor(s, 2);
    s = setFilter(s, 'tool');
    expect(s.picked.has(ITEMS[3].ref)).toBe(true);
    expect(s.cursor).toBe(0);
    expect(visibleItems(s).map((i) => i.ref)).toEqual(['pi-hermes-memory/MEMORY.md#0']);
  });

  it('visibleItems sorts by cost descending by default', () => {
    const s = createSelection(ITEMS);
    expect(visibleItems(s).map((i) => i.tokens)).toEqual([400, 300, 200, 50]);
  });

  it('cycles sort cost → date → file', () => {
    let s = createSelection(ITEMS);
    expect(s.sort).toBe('cost');
    s = cycleSort(s);
    expect(s.sort).toBe('date');
    s = cycleSort(s);
    expect(s.sort).toBe('file');
    s = cycleSort(s);
    expect(s.sort).toBe('cost');
    const fileSorted = visibleItems(cycleSort(cycleSort(createSelection(ITEMS))));
    expect(fileSorted.map((i) => i.ref)).toEqual([...fileSorted.map((i) => i.ref)].sort());
  });

  it('selectAllVisible only selects visible items', () => {
    let s = setFilter(createSelection(ITEMS), 'MEMORY.md');
    s = selectAllVisible(s);
    // 3 refs contain MEMORY.md (global MEMORY.md x2 + project MEMORY.md x1)
    expect(s.picked.size).toBe(3);
    expect(s.picked.has('pi-hermes-memory/USER.md#0')).toBe(false);
  });

  it('selectAllVisible with a narrower filter selects fewer', () => {
    let s = setFilter(createSelection(ITEMS), 'tool quirk');
    s = selectAllVisible(s);
    expect([...s.picked]).toEqual(['pi-hermes-memory/MEMORY.md#0']);
  });

  it('clearVisible only clears visible items', () => {
    let s = createSelection(ITEMS);
    s = selectAllVisible(s);
    s = setFilter(s, 'USER.md');
    s = clearVisible(s);
    expect(s.picked.has('pi-hermes-memory/USER.md#0')).toBe(false);
    expect(s.picked.size).toBe(3);
  });

  it('clearAll clears hidden picks too', () => {
    let s = setFilter(createSelection(ITEMS), 'alpha');
    s = selectAllVisible(s);
    s = clearAll(s);
    expect(s.picked.size).toBe(0);
  });

  it('summarize totals match the picked refs', () => {
    let s = createSelection(ITEMS);
    s = toggle(s, 'pi-hermes-memory/MEMORY.md#0');
    s = toggle(s, 'pi-hermes-memory/MEMORY.md#1');
    s = toggle(s, 'projects-memory/dbmover/MEMORY.md#0');
    const sum = summarize(s);
    expect(sum.count).toBe(3);
    expect(sum.tokens).toBe(300 + 200 + 400);
    expect(sum.bytes).toBe(1200 + 800 + 1600);
    expect(sum.byFile).toEqual({
      'pi-hermes-memory/MEMORY.md': 2,
      'projects-memory/dbmover/MEMORY.md': 1,
    });
  });

  it('refsFor returns picked refs in item order', () => {
    let s = createSelection(ITEMS);
    s = toggle(s, 'projects-memory/dbmover/MEMORY.md#0');
    s = toggle(s, 'pi-hermes-memory/MEMORY.md#0');
    expect(refsFor(s)).toEqual([
      'pi-hermes-memory/MEMORY.md#0',
      'projects-memory/dbmover/MEMORY.md#0',
    ]);
  });

  it('cursor clamps at bounds', () => {
    let s = createSelection(ITEMS);
    s = moveCursor(s, -5);
    expect(s.cursor).toBe(0);
    s = moveCursor(s, 99);
    expect(s.cursor).toBe(3);
  });

  it('page moves respect pageSize', () => {
    const items = Array.from({ length: 30 }, (_, i) => item({ ref: `MEMORY.md#${i}`, tokens: 30 - i }));
    let s = createSelection(items);
    s = moveCursor(s, 1, 10);
    expect(s.cursor).toBe(10);
    s = moveCursor(s, -1, 10);
    expect(s.cursor).toBe(0);
  });

  it('toggleCursor toggles the item under the cursor', () => {
    let s = createSelection(ITEMS);
    s = toggleCursor(s);
    expect(s.picked.has('projects-memory/dbmover/MEMORY.md#0')).toBe(true); // highest cost
  });

  it('selectByTokenThreshold adds every visible item above N', () => {
    let s = createSelection(ITEMS);
    s = toggle(s, 'pi-hermes-memory/USER.md#0');
    s = selectByTokenThreshold(s, 250);
    expect([...s.picked].sort()).toEqual(
      [
        'pi-hermes-memory/MEMORY.md#0',
        'pi-hermes-memory/USER.md#0',
        'projects-memory/dbmover/MEMORY.md#0',
      ].sort(),
    );
  });

  it('toRef is re-exported from refs', () => {
    expect(toRef('/agent/pi-hermes-memory/MEMORY.md', '/agent', 3)).toBe(
      'pi-hermes-memory/MEMORY.md#3',
    );
  });
});
