import { matchesKey, Key, truncateToWidth } from "@earendil-works/pi-tui";
import {
	clearAll,
	clearVisible,
	createSelection,
	cycleSort,
	hiddenPickedCount,
	moveCursor,
	refsFor,
	selectAllVisible,
	selectByTokenThreshold,
	setCursor,
	setFilter,
	summarize,
	toggleCursor,
	visibleItems,
	type SelectableItem,
	type SelectionState,
} from "../../src/selection.js";
import { formatItemReview, formatSelectionReview, selectionHeaderLines } from "../../src/review.js";

export interface MultiSelectOptions {
	readonly title: string;
	readonly items: readonly SelectableItem[];
	readonly initiallyPicked?: readonly string[];
	readonly pageSize?: number;
	readonly allowBulk?: boolean;
	readonly onPreview?: (item: SelectableItem) => string;
}

export type MultiSelectResult =
	| { readonly kind: "confirmed"; readonly refs: readonly string[] }
	| { readonly kind: "cancelled" };

type Mode = "normal" | "filter" | "token";
type View = "list" | "focus" | "selected";

const DEFAULT_PAGE_SIZE = 15;

function formatBytesShort(bytes: number): string {
	if (bytes === 0) return "0 B";
	const units = ["B", "KB", "MB", "GB"];
	const i = Math.floor(Math.log(bytes) / Math.log(1024));
	const value = bytes / Math.pow(1024, i);
	return `${value.toFixed(1)} ${units[i]}`;
}

/** Canonical key name for raw terminal input. Uses pi-tui matchesKey where needed. */
export function classifyKey(data: string): string | null {
	if (data === "\x1b") return "esc";
	if (data === "\r" || data === "\n") return "enter";
	if (data === "\t") return "tab";
	if (data === " ") return "space";
	if (data === "\x7f" || data === "\b") return "backspace";
	if (data === "\x03") return "ctrl+c";
	if (data === "\x1b[A" || data === "\x1bOA") return "up";
	if (data === "\x1b[B" || data === "\x1bOB") return "down";
	if (data === "\x1b[5~") return "pageUp";
	if (data === "\x1b[6~") return "pageDown";
	if (matchesKey(data, Key.escape)) return "esc";
	if (matchesKey(data, Key.enter)) return "enter";
	if (matchesKey(data, Key.tab)) return "tab";
	if (matchesKey(data, Key.space)) return "space";
	if (matchesKey(data, Key.backspace)) return "backspace";
	if (matchesKey(data, Key.up)) return "up";
	if (matchesKey(data, Key.down)) return "down";
	if (matchesKey(data, Key.pageUp)) return "pageUp";
	if (matchesKey(data, Key.pageDown)) return "pageDown";
	if (matchesKey(data, Key.home)) return "home";
	if (matchesKey(data, Key.end)) return "end";
	if (matchesKey(data, Key.ctrl("c"))) return "ctrl+c";
	if (data.length === 1 && data >= " " && data !== "\x7f") return data;
	return null;
}

/**
 * Checkbox multi-select over a pure `SelectionState`.
 * Headless-testable: drive `handleInput` with raw key strings, assert `render`.
 *
 * `p` opens the full-pane focus view (the cursor entry's full text + metadata);
 * `v` opens the read-only selected view (every picked entry's full text, in
 * `state.items` order, including picks hidden by the filter).
 */
export class MultiSelectComponent {
	private state: SelectionState;
	private mode: Mode = "normal";
	private view: View = "list";
	private viewScroll = 0;
	private selectedIndex = 0;
	private inputBuffer = "";
	private hint = "";
	private readonly title: string;
	private readonly pageSize: number;
	private readonly allowBulk: boolean;
	private readonly onPreview?: (item: SelectableItem) => string;
	private readonly done?: (result: MultiSelectResult) => void;
	private finished: MultiSelectResult | null = null;

	constructor(options: MultiSelectOptions, done?: (result: MultiSelectResult) => void) {
		this.title = options.title;
		this.pageSize = Math.max(1, options.pageSize ?? DEFAULT_PAGE_SIZE);
		this.allowBulk = options.allowBulk ?? true;
		this.onPreview = options.onPreview;
		this.done = done;
		this.state = createSelection(options.items, options.initiallyPicked ?? [], "cost");
	}

	/** Result once finished (confirmed/cancelled), else null. */
	get result(): MultiSelectResult | null {
		return this.finished;
	}

	get selection(): SelectionState {
		return this.state;
	}

	/** Current viewer surface: `list`, `focus` or `selected`. */
	get currentView(): View {
		return this.view;
	}

	private finish(result: MultiSelectResult): void {
		this.finished = result;
		this.done?.(result);
	}

	private selectedItem(): SelectableItem | undefined {
		return visibleItems(this.state)[this.state.cursor];
	}

	private pickedItems(): SelectableItem[] {
		return this.state.items.filter((i) => this.state.picked.has(i.ref));
	}

	private reviewOptions(): { onPreview?: (item: SelectableItem) => string } {
		return this.onPreview ? { onPreview: this.onPreview } : {};
	}

	private focusLines(): string[] {
		const item = this.selectedItem();
		return item ? formatItemReview(item, this.reviewOptions()) : [];
	}

	private selectedLines(): { lines: string[]; headers: number[]; items: SelectableItem[] } {
		const items = this.pickedItems();
		const options = this.reviewOptions();
		return {
			items,
			lines: formatSelectionReview(items, options),
			headers: selectionHeaderLines(items, options),
		};
	}

	private maxScroll(lines: readonly string[]): number {
		return Math.max(0, lines.length - this.pageSize);
	}

	private clampScroll(lines: readonly string[]): void {
		this.viewScroll = Math.max(0, Math.min(this.viewScroll, this.maxScroll(lines)));
	}

	private openFocusView(): void {
		if (!this.selectedItem()) {
			this.hint = "nothing to focus — no visible entries";
			return;
		}
		this.view = "focus";
		this.viewScroll = 0;
		this.hint = "";
	}

	private openSelectedView(): void {
		if (this.pickedItems().length === 0) {
			this.hint = "nothing picked — press space to pick an entry";
			return;
		}
		this.view = "selected";
		this.viewScroll = 0;
		this.selectedIndex = 0;
		this.hint = "";
	}

	private backToList(): void {
		this.view = "list";
		this.viewScroll = 0;
		this.hint = "";
	}

	private totalByFile(): Record<string, number> {
		const totals: Record<string, number> = {};
		for (const item of this.state.items) {
			const hash = item.ref.lastIndexOf("#");
			const fileKey = hash >= 0 ? item.ref.slice(0, hash) : item.ref;
			totals[fileKey] = (totals[fileKey] ?? 0) + 1;
		}
		return totals;
	}

	/** Files where every entry is picked (planTrim will still keep 1). */
	private wouldEmptyFiles(): string[] {
		const summary = summarize(this.state);
		const totals = this.totalByFile();
		const result: string[] = [];
		for (const [file, picked] of Object.entries(summary.byFile)) {
			if (picked >= (totals[file] ?? 0)) result.push(file);
		}
		return result;
	}

	handleInput(data: string): void {
		if (this.finished) return;
		const key = classifyKey(data);

		if (this.mode === "filter") {
			this.handleFilterInput(key, data);
			return;
		}
		if (this.mode === "token") {
			this.handleTokenInput(key, data);
			return;
		}

		if (this.view === "focus") {
			this.handleFocusView(key);
			return;
		}
		if (this.view === "selected") {
			this.handleSelectedView(key);
			return;
		}

		this.hint = "";
		if (this.state.items.length === 0) {
			if (key === "enter" || key === "esc" || key === "ctrl+c") {
				this.finish({ kind: "cancelled" });
			}
			return;
		}

		switch (key) {
			case "up":
			case "k":
				this.state = moveCursor(this.state, -1, 1);
				return;
			case "down":
			case "j":
				this.state = moveCursor(this.state, 1, 1);
				return;
			case "pageUp":
				this.state = moveCursor(this.state, -1, this.pageSize);
				return;
			case "pageDown":
				this.state = moveCursor(this.state, 1, this.pageSize);
				return;
			case "home":
				this.state = setCursor(this.state, 0);
				return;
			case "end":
				this.state = setCursor(this.state, visibleItems(this.state).length - 1);
				return;
			case "space":
				this.state = toggleCursor(this.state);
				return;
			case "a":
				if (this.allowBulk) this.state = selectAllVisible(this.state);
				return;
			case "n":
				if (this.allowBulk) this.state = clearVisible(this.state);
				return;
			case "c":
				this.state = clearAll(this.state);
				return;
			case "/":
				this.mode = "filter";
				this.inputBuffer = this.state.filter;
				return;
			case "s":
				this.state = cycleSort(this.state);
				return;
			case "t":
				this.mode = "token";
				this.inputBuffer = "";
				return;
			case "p":
				this.openFocusView();
				return;
			case "v":
				this.openSelectedView();
				return;
			case "x":
				this.state = setFilter(this.state, "");
				return;
			case "enter": {
				if (this.state.picked.size === 0) {
					this.hint = "nothing picked — press space to pick an entry";
					return;
				}
				this.finish({ kind: "confirmed", refs: refsFor(this.state) });
				return;
			}
			case "esc":
			case "ctrl+c":
				this.finish({ kind: "cancelled" });
				return;
			default:
				return;
		}
	}

	private handleFocusView(key: string | null): void {
		if (key === "ctrl+c") {
			this.finish({ kind: "cancelled" });
			return;
		}
		if (key === "esc" || key === "p") {
			this.backToList();
			return;
		}
		if (key === "v" || key === "tab") {
			this.openSelectedView();
			return;
		}
		if (key === "up" || key === "k") {
			this.state = moveCursor(this.state, -1, 1);
			this.viewScroll = 0;
			this.hint = "";
			return;
		}
		if (key === "down" || key === "j") {
			this.state = moveCursor(this.state, 1, 1);
			this.viewScroll = 0;
			this.hint = "";
			return;
		}
		if (key === "space") {
			this.state = toggleCursor(this.state);
			this.hint = "";
			return;
		}
		const lines = this.focusLines();
		if (key === "pageUp") {
			this.viewScroll -= this.pageSize;
			this.clampScroll(lines);
			return;
		}
		if (key === "pageDown") {
			this.viewScroll += this.pageSize;
			this.clampScroll(lines);
			return;
		}
		if (key === "home") {
			this.viewScroll = 0;
			return;
		}
		if (key === "end") {
			this.viewScroll = this.maxScroll(lines);
			return;
		}
		// enter and anything else is ignored while reading
	}

	private handleSelectedView(key: string | null): void {
		if (key === "ctrl+c") {
			this.finish({ kind: "cancelled" });
			return;
		}
		if (key === "esc" || key === "v") {
			this.backToList();
			return;
		}
		if (key === "p" || key === "tab") {
			this.openFocusView();
			return;
		}
		const { lines, headers, items } = this.selectedLines();
		const max = this.maxScroll(lines);
		const syncIndex = () => {
			let idx = 0;
			for (let i = 0; i < headers.length; i++) {
				if (headers[i] <= this.viewScroll) idx = i;
			}
			this.selectedIndex = idx;
		};
		const scrollBy = (delta: number) => {
			this.viewScroll = Math.max(0, Math.min(this.viewScroll + delta, max));
			syncIndex();
		};

		if (key === "up" || key === "k") return scrollBy(-1);
		if (key === "down" || key === "j") return scrollBy(1);
		if (key === "pageUp") return scrollBy(-this.pageSize);
		if (key === "pageDown") return scrollBy(this.pageSize);
		if (key === "home") {
			this.viewScroll = 0;
			syncIndex();
			return;
		}
		if (key === "end") {
			this.viewScroll = max;
			syncIndex();
			return;
		}
		if (key === "]") {
			this.selectedIndex = Math.min(this.selectedIndex + 1, items.length - 1);
			this.viewScroll = headers[this.selectedIndex] ?? 0;
			this.clampScroll(lines);
			return;
		}
		if (key === "[") {
			this.selectedIndex = Math.max(this.selectedIndex - 1, 0);
			this.viewScroll = headers[this.selectedIndex] ?? 0;
			this.clampScroll(lines);
			return;
		}
		// space and enter are no-ops in the read-only selected view
	}

	private handleFilterInput(key: string | null, data: string): void {
		if (key === "ctrl+c") {
			// ctrl+c always cancels, in every mode
			this.finish({ kind: "cancelled" });
			return;
		}
		if (key === "enter" || key === "esc") {
			this.mode = "normal";
			return;
		}
		if (key === "backspace") {
			this.inputBuffer = this.inputBuffer.slice(0, -1);
			this.state = setFilter(this.state, this.inputBuffer);
			return;
		}
		if (data.length === 1 && data >= " ") {
			this.inputBuffer += data;
			this.state = setFilter(this.state, this.inputBuffer);
		}
	}

	private handleTokenInput(key: string | null, data: string): void {
		if (key === "ctrl+c") {
			this.finish({ kind: "cancelled" });
			return;
		}
		if (key === "enter") {
			const n = Number.parseInt(this.inputBuffer, 10);
			if (Number.isFinite(n)) this.state = selectByTokenThreshold(this.state, n);
			this.mode = "normal";
			this.inputBuffer = "";
			return;
		}
		if (key === "esc") {
			this.mode = "normal";
			this.inputBuffer = "";
			return;
		}
		if (key === "backspace") {
			this.inputBuffer = this.inputBuffer.slice(0, -1);
			return;
		}
		if (data.length === 1 && data >= "0" && data <= "9") {
			this.inputBuffer += data;
		}
	}

	invalidate(): void {
		// Rendered from state on every call — nothing cached.
	}

	render(width: number): string[] {
		const inner = Math.max(20, width - 4);
		const lines: string[] = [];

		const border = (left: string, right: string): string => {
			const fill = Math.max(0, inner - this.title.length - 3);
			return `${left} ${truncateToWidth(this.title, Math.max(1, inner - 3))} ${"─".repeat(fill)}${right}`;
		};
		const bottomBorder = (): string => `└${"─".repeat(inner + 2)}┘`;
		const row = (content: string): string => `│ ${truncateToWidth(content, inner, "", true)} │`;
		const blank = (): string => row("");

		lines.push(border("┌", "┐"));
		if (this.view === "focus") {
			this.renderFocusView(lines, row, blank);
		} else if (this.view === "selected") {
			this.renderSelectedView(lines, row, blank);
		} else {
			this.renderListView(lines, row, blank);
		}
		lines.push(bottomBorder());
		return lines;
	}

	private renderListView(
		lines: string[],
		row: (content: string) => string,
		blank: () => string,
	): void {
		const visible = visibleItems(this.state);
		const summary = summarize(this.state);
		const hidden = hiddenPickedCount(this.state);

		lines.push(
			row(
				`Filter: ${this.state.filter || "(none)"}   Sort: ${this.state.sort}   Picked: ${summary.count}` +
					(hidden > 0 ? ` (${hidden} hidden)` : ""),
			),
		);
		if (this.mode === "filter") {
			lines.push(row(`Filter mode: ${this.inputBuffer}▏ (enter/esc exits, keeps filter)`));
		}
		if (this.mode === "token") {
			lines.push(row(`Select visible with tokens >= ${this.inputBuffer}▏ (enter apply, esc cancel)`));
		}
		lines.push(blank());

		if (this.state.items.length === 0) {
			lines.push(row("Nothing to pick — no entries in scope. enter/esc exits."));
		} else if (visible.length === 0) {
			lines.push(row(`No matches for '${this.state.filter}' — press x to clear the filter.`));
		} else {
			const start = Math.max(
				0,
				Math.min(this.state.cursor - Math.floor(this.pageSize / 2), visible.length - this.pageSize),
			);
			const windowItems = visible.slice(start, start + this.pageSize);
			windowItems.forEach((item, offset) => {
				const idx = start + offset;
				const pointer = idx === this.state.cursor ? "▸" : " ";
				const box = this.state.picked.has(item.ref) ? "[x]" : "[ ]";
				lines.push(row(`${pointer} ${box} ${item.label}`));
			});
			const remaining = visible.length - (start + windowItems.length);
			if (remaining > 0) lines.push(row(`  … ${remaining} more rows …`));
		}

		lines.push(blank());
		for (const file of this.wouldEmptyFiles()) {
			lines.push(row(`⚠ picking all of ${file} would empty it; planTrim will keep 1`));
		}
		lines.push(
			row(
				`Picked: ${summary.count} entries · ~${summary.tokens.toLocaleString()} tokens · ${formatBytesShort(summary.bytes)}`,
			),
		);

		if (this.hint) lines.push(row(this.hint));
		lines.push(row("↑↓/jk move · space toggle · a all · n none · c clear-all · / filter"));
		lines.push(row("s sort · t tokens · p focus · v selected · enter confirm · esc cancel · x clear filter"));
	}

	private renderFocusView(
		lines: string[],
		row: (content: string) => string,
		blank: () => string,
	): void {
		const item = this.selectedItem();
		const summary = summarize(this.state);
		const visible = visibleItems(this.state);
		if (!item) {
			lines.push(row("Nothing to focus — no visible entries."));
			lines.push(row("p/esc back to list"));
			return;
		}
		const review = this.focusLines();
		const max = this.maxScroll(review);
		const scroll = Math.min(this.viewScroll, max);
		const slice = review.slice(scroll, scroll + this.pageSize);

		lines.push(
			row(
				`Focus ${this.state.cursor + 1}/${visible.length} · Filter: ${this.state.filter || "(none)"} · Picked: ${summary.count}`,
			),
		);
		lines.push(blank());
		for (const l of slice) lines.push(row(l));
		const remaining = review.length - (scroll + slice.length);
		if (remaining > 0) lines.push(row(`  … ${remaining} more lines …`));
		lines.push(blank());
		lines.push(
			row(
				`Picked: ${summary.count} entries · ~${summary.tokens.toLocaleString()} tokens · ${formatBytesShort(summary.bytes)}`,
			),
		);
		if (this.hint) lines.push(row(this.hint));
		lines.push(row("↑↓/jk move · pgup/pgdn scroll · home/end · space toggle · tab/v selected"));
		lines.push(row("p/esc back to list · ctrl+c cancel"));
	}

	private renderSelectedView(
		lines: string[],
		row: (content: string) => string,
		blank: () => string,
	): void {
		const summary = summarize(this.state);
		const hidden = hiddenPickedCount(this.state);
		const { lines: review, items } = this.selectedLines();
		if (items.length === 0) {
			lines.push(row("Nothing picked — press space to pick an entry."));
			lines.push(row("v/esc back to list"));
			return;
		}
		const max = this.maxScroll(review);
		const scroll = Math.min(this.viewScroll, max);
		const slice = review.slice(scroll, scroll + this.pageSize);
		const idx = Math.min(this.selectedIndex, items.length - 1);
		const hiddenNote = hidden > 0 ? ` (${hidden} hidden by filter)` : "";

		lines.push(
			row(
				`Selected ${summary.count} of ${this.state.items.length} · ~${summary.tokens.toLocaleString()} tok · ${formatBytesShort(summary.bytes)} · item ${idx + 1}/${items.length}${hiddenNote}`,
			),
		);
		lines.push(blank());
		for (const l of slice) lines.push(row(l));
		const remaining = review.length - (scroll + slice.length);
		if (remaining > 0) lines.push(row(`  … ${remaining} more lines …`));
		lines.push(blank());
		lines.push(
			row(
				`Picked: ${summary.count} entries · ~${summary.tokens.toLocaleString()} tokens · ${formatBytesShort(summary.bytes)}`,
			),
		);
		if (this.hint) lines.push(row(this.hint));
		lines.push(row("↑↓/jk scroll · pgup/pgdn page · home/end · [ / ] jump entry"));
		lines.push(row("tab/p focus · v/esc back to list · ctrl+c cancel"));
	}
}

/**
 * Open the checkbox picker via `ctx.ui.custom`. Returns the confirmed refs or
 * cancelled. Only call from a TUI context (the extension lazy-imports this
 * module inside the `ctx.mode === "tui"` branch).
 */
export async function multiSelect(ctx: any, options: MultiSelectOptions): Promise<MultiSelectResult> {
	const result = await ctx.ui.custom((tui: any, _theme: any, _kb: any, done: (value: MultiSelectResult) => void) => {
		const component = new MultiSelectComponent(options, (r) => done(r));
		return {
			render: (width: number) => component.render(width),
			invalidate: () => component.invalidate(),
			handleInput: (data: string) => {
				component.handleInput(data);
				tui.requestRender?.();
			},
		};
	});
	return result ?? { kind: "cancelled" };
}
