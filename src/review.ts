import type { SelectableItem } from './selection.js';

export interface ReviewOptions {
  readonly onPreview?: (item: SelectableItem) => string;
}

/**
 * Header + metadata + full text lines for one entry. Pure.
 * Shared by the picker viewer and the browse review screen so both render
 * entries identically.
 */
export function formatItemReview(item: SelectableItem, options: ReviewOptions = {}): string[] {
  const text = options.onPreview ? options.onPreview(item) : item.text;
  return [
    `[${item.ref}] ~${item.tokens} tok · ${item.bytes} B`,
    `  created=${item.created ?? 'unknown'} last=${item.last ?? 'unknown'} project=${item.project ?? '(global)'} category=${item.category ?? '(untagged)'}`,
    ...text.split(/\r?\n/),
  ];
}

/** Concatenated review blocks for a set of entries, separated by a blank line. Pure. */
export function formatSelectionReview(
  items: readonly SelectableItem[],
  options: ReviewOptions = {},
): string[] {
  const lines: string[] = [];
  items.forEach((item, i) => {
    if (i > 0) lines.push('');
    lines.push(...formatItemReview(item, options));
  });
  return lines;
}

/**
 * Line index of each item's header inside `formatSelectionReview` output. Pure.
 * Used by the picker's selected view for `[` / `]` jump navigation.
 */
export function selectionHeaderLines(
  items: readonly SelectableItem[],
  options: ReviewOptions = {},
): number[] {
  const offsets: number[] = [];
  let line = 0;
  items.forEach((item, i) => {
    if (i > 0) line += 1; // blank separator
    offsets.push(line);
    line += formatItemReview(item, options).length;
  });
  return offsets;
}
