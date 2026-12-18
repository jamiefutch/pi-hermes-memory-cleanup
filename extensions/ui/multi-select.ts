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
	if (data === " ") return "space";
	if (data === "\x7f" || data === "\b") return "backspace";
	if (data === "\x03") return "ctrl+c";
	if (data === "\x1b[A" || data === "\x1bOA") return "up";
	if (data === "\x1b[B" || data === "\x1bOB") return "down";
	if (data === "\x1b[5~") return "pageUp";
	if (data === "\x1b[6~") return "pageDown";
	if (matchesKey(data, Key.escape)) return "esc";
	if (matchesKey(data, Key.enter)) return "enter";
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
 */
export class MultiSelectComponent {
	private state: SelectionState;
	private mode: Mode = "normal";
	private inputBuffer = "";
	private previewOpen = false;
	private previewScroll = 0;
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

	private finish(result: MultiSelectResult): void {
		this.finished = result;
		this.done?.(result);
	}

	private selectedItem(): SelectableItem | undefined {
		return visibleItems(this.state)[this.state.cursor];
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

		if (this.previewOpen) {
			// In preview: up/down scroll, esc/p closes, everything else falls through.
			if (key === "up") {
				this.previewScroll = Math.max(0, this.previewScroll - 1);
				return;
			}
			if (key === "down") {
				this.previewScroll += 1;
				return;
			}
			if (key === "esc" || key === "p") {
				this.previewOpen = false;
				this.previewScroll = 0;
				return;
			}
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
				if (this.selectedItem()) {
					this.previewOpen = true;
					this.previewScroll = 0;
				}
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
		const visible = visibleItems(this.state);
		const summary = summarize(this.state);
		const hidden = hiddenPickedCount(this.state);
		const lines: string[] = [];

		const border = (left: string, right: string): string => {
			const fill = Math.max(0, inner - this.title.length - 3);
			return `${left} ${truncateToWidth(this.title, Math.max(1, inner - 3))} ${"─".repeat(fill)}${right}`;
		};
		const bottomBorder = (): string => `└${"─".repeat(inner + 2)}┘`;
		const row = (content: string): string => `│ ${truncateToWidth(content, inner, "", true)} │`;
		const blank = (): string => row("");

		lines.push(border("┌", "┐"));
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
		const emptyWarn = this.wouldEmptyFiles();
		for (const file of emptyWarn) {
			lines.push(row(`⚠ picking all of ${file} would empty it; planTrim will keep 1`));
		}
		lines.push(
			row(
				`Picked: ${summary.count} entries · ~${summary.tokens.toLocaleString()} tokens · ${formatBytesShort(summary.bytes)}`,
			),
		);

		if (this.previewOpen) {
			const item = this.selectedItem();
			if (item) {
				const text = this.onPreview ? this.onPreview(item) : item.text;
				const previewLines = text.split(/\r?\n/);
				const maxScroll = Math.max(0, previewLines.length - 1);
				const scroll = Math.min(this.previewScroll, maxScroll);
				const slice = previewLines.slice(scroll, scroll + this.pageSize);
				lines.push(row(`── preview ${item.ref} ──`));
				for (const pl of slice) lines.push(row(pl));
			}
		}

		if (this.hint) lines.push(row(this.hint));
		lines.push(row("↑↓/jk move · space toggle · a all · n none · c clear-all · / filter"));
		lines.push(row("s sort · p preview · t tokens · enter confirm · esc cancel · x clear filter"));
		lines.push(bottomBorder());
		return lines;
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
