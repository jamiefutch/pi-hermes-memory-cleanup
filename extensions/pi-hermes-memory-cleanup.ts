import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	printStats,
	runPrune,
	runDedupe,
	runTrim,
	runLimits,
	runBrowse,
	parseArgs,
	type CliArgs,
} from "../src/cli.js";
import { listHermesFiles, listAllMemoryFiles } from "../src/analyze.js";
import { parseHermesFiles, type MemoryEntry } from "../src/parse.js";
import { buildSelectableItems } from "../src/trim.js";
import { findDuplicates } from "../src/dupes.js";
import { resolveAgentDir, toRef } from "../src/refs.js";
import {
	groupByCategory,
	groupByProject,
	groupByTarget,
	bucketEntries,
	type CategoryBucket,
} from "../src/categories.js";
import type { SelectableItem } from "../src/selection.js";
import { formatItemReview } from "../src/review.js";

/**
 * /memory-cleanup — Hermes memory storage report and safe cleanup.
 * Part of the pi-hermes-memory command family (memory-*).
 *
 * No args (TUI): interactive menu — Report / Limits / Browse / Trim / Dedupe / Prune.
 * With args:     direct passthrough — report | limits | browse | trim | prune | dedupe
 *
 * Mutating operations are dry-run unless confirmed.
 */
export default function piHermesMemoryCleanup(pi: ExtensionAPI) {
	pi.registerCommand("memory-cleanup", {
		description:
			"Audit and safely clean Hermes memory storage (report, browse, trim, dedupe, prune)",
		handler: async (args, ctx) => {
			const trimmed = args.trim();
			if (!trimmed && ctx.mode === "tui") {
				await showMenu(ctx);
				return;
			}
			runDirect(trimmed, ctx);
		},
	});
}

function runDirect(args: string, ctx: any): void {
	const parsed = parseArgs(args.split(/\s+/).filter(Boolean));
	try {
		const output =
			parsed.command === "prune"
				? runPrune(parsed)
				: parsed.command === "dedupe"
					? runDedupe(parsed)
					: parsed.command === "limits"
						? runLimits()
						: parsed.command === "browse"
							? runBrowse(parsed)
							: parsed.command === "trim"
								? runTrim(parsed)
								: printStats({ byCategory: parsed.byCategory });
		if (ctx.mode === "tui") ctx.ui.editor(`Hermes Cleanup — ${parsed.command}`, output);
		else ctx.ui.notify(output, "info");
	} catch (err) {
		ctx.ui.notify(`memory-cleanup failed: ${err}`, "error");
	}
}

export async function showMenu(ctx: any): Promise<void> {
	while (true) {
		const choice = await ctx.ui.select(
			"Hermes Memory Cleanup — ⚡ affects injected context · 💽 disk only · untagged = read-only",
			[
				"📊 Report — storage, entries, tokens, duplicates",
				"📏 Limits — configured injection caps vs usage",
				"🗂  Browse by type / category — review & clear per category",
				"✂️  Trim entries ⚡ — pick entries to stop injecting",
				"🔁 Dedupe entries ⚡ — remove exact dupes + superseded",
				"🧹 Prune recovery files 💽 — keep newest 10 per file",
				"❓ Help",
				"← Exit",
			],
		);

		if (!choice || choice.startsWith("←")) return;

		try {
			if (choice.startsWith("📊")) {
				await ctx.ui.editor("Hermes Memory Report", printStats());
			} else if (choice.startsWith("📏")) {
				await ctx.ui.editor("Hermes Injection Limits", runLimits());
			} else if (choice.startsWith("🗂")) {
				await browseFlow(ctx);
			} else if (choice.startsWith("✂️")) {
				await trimFlow(ctx);
			} else if (choice.startsWith("🧹")) {
				await pruneFlow(ctx);
			} else if (choice.startsWith("🔁")) {
				await dedupeFlow(ctx);
			} else if (choice.startsWith("❓")) {
				await ctx.ui.editor("Hermes Cleanup Help", HELP);
			}
		} catch (err) {
			ctx.ui.notify(`memory-cleanup failed: ${err}`, "error");
		}
	}
}

function baseArgs(command: string): CliArgs {
	return { command, confirm: false, keep: 10, remove: [] };
}

/** Parse every memory file from the current on-disk state. */
function loadMemoryEntries(): MemoryEntry[] {
	const files = listHermesFiles();
	const { entries } = parseHermesFiles(listAllMemoryFiles(files));
	return [...entries];
}

export async function pruneFlow(ctx: any): Promise<void> {
	const dryArgs = baseArgs("prune");
	const preview = runPrune(dryArgs);
	const confirmed = await ctx.ui.confirm("Prune recovery files (dry-run below)", `${preview}\n\nDelete these files?`);
	if (!confirmed) return;
	const result = runPrune({ ...dryArgs, confirm: true });
	await ctx.ui.editor("Prune result", result);
}

/**
 * Open the checkbox picker and return the confirmed refs (or [] when cancelled).
 * Lazy-imports the pi-tui component so non-TUI modes never load it.
 */
export async function pickRefs(
	ctx: any,
	title: string,
	items: readonly SelectableItem[],
	prePicked: readonly string[] = [],
): Promise<readonly string[]> {
	if (ctx.mode !== "tui" || typeof ctx.ui?.custom !== "function") {
		ctx.ui.notify(
			"The checkbox picker needs a TUI. Use the CLI flags instead, e.g. /memory-cleanup trim --category tool-quirk --confirm",
			"error",
		);
		return [];
	}
	if (items.length === 0) return [];
	const { multiSelect } = await import("./ui/multi-select.js");
	const result = await multiSelect(ctx, {
		title,
		items,
		initiallyPicked: prePicked,
		onPreview: (item) => item.text,
	});
	return result.kind === "confirmed" ? result.refs : [];
}

/** Shared helper: multi-select → dry-run preview → confirm → execute trim. */
export async function pickAndTrim(
	ctx: any,
	items: readonly SelectableItem[],
	prePicked: readonly string[] = [],
): Promise<void> {
	const refs = await pickRefs(ctx, "Hermes Cleanup — Trim entries", items, prePicked);
	if (refs.length === 0) return;
	const dryArgs: CliArgs = { ...baseArgs("trim"), remove: [...refs] };
	const previewText = runTrim(dryArgs);
	const confirmed = await ctx.ui.confirm("Trim entries (dry-run below)", `${previewText}\n\nBack up and remove?`);
	if (!confirmed) return;
	const result = runTrim({ ...dryArgs, confirm: true });
	await ctx.ui.editor("Trim result", result);
}

export async function trimFlow(ctx: any): Promise<void> {
	const baseDir = resolveAgentDir();
	const entries = loadMemoryEntries();
	const items = buildSelectableItems(entries, baseDir);
	if (items.length === 0) {
		await ctx.ui.editor("Trim entries", "Nothing to trim — no memory entries found.");
		return;
	}
	await pickAndTrim(ctx, items);
}

export async function dedupeFlow(ctx: any): Promise<void> {
	const baseDir = resolveAgentDir();
	let entries = loadMemoryEntries();

	const dryArgs = baseArgs("dedupe");
	const autoPreview = runDedupe(dryArgs);
	const hasAutoPlan = !autoPreview.includes("Nothing to remove");

	if (hasAutoPlan) {
		const confirmed = await ctx.ui.confirm(
			"Dedupe entries (dry-run below)",
			`${autoPreview}\n\nBack up and apply?`,
		);
		if (confirmed) {
			const result = runDedupe({ ...dryArgs, confirm: true });
			await ctx.ui.editor("Dedupe result", result);
			// Removal shifts entry indices — re-parse before offering near-duplicates.
			entries = loadMemoryEntries();
		}
	}

	// Near-duplicates are never auto-planned — always offer them for manual picking.
	const nearMembers = new Map<string, MemoryEntry>();
	for (const pair of findDuplicates(entries).near) {
		nearMembers.set(`${pair.a.file}#${pair.a.index}`, pair.a);
		nearMembers.set(`${pair.b.file}#${pair.b.index}`, pair.b);
	}

	if (nearMembers.size === 0) {
		if (!hasAutoPlan) {
			await ctx.ui.editor(
				"Dedupe",
				`${autoPreview}\n\nNo exact duplicates, superseded entries, or near-duplicates found.`,
			);
		}
		return;
	}

	const items = buildSelectableItems([...nearMembers.values()], baseDir);
	const refs = await pickRefs(
		ctx,
		"Hermes Cleanup — Near-duplicates to remove",
		items,
		[],
	);
	if (refs.length === 0) return;

	const args: CliArgs = { ...dryArgs, remove: [...refs] };
	const previewText = runDedupe(args);
	const confirmed = await ctx.ui.confirm(
		"Dedupe near-duplicates (dry-run below)",
		`${previewText}\n\nBack up and remove?`,
	);
	if (!confirmed) return;
	const result = runDedupe({ ...args, confirm: true });
	await ctx.ui.editor("Dedupe result", result);
}

const AXIS_OPTIONS = {
	target: "By memory type (MEMORY.md / USER.md / failures.md / project)",
	category: "By failure category (tool-quirk, failure, insight, correction, convention, preference, untagged)",
	project: "By project (project64 scope + project-memory dir)",
} as const;

type Axis = keyof typeof AXIS_OPTIONS;

function bucketsForAxis(axis: Axis, entries: readonly MemoryEntry[], baseDir: string): CategoryBucket[] {
	if (axis === "target") return groupByTarget(entries, baseDir);
	if (axis === "project") return groupByProject(entries, baseDir);
	return groupByCategory(entries, baseDir);
}

/** Read-only review of a bucket: ref, tokens, dates, project, full text. */
export function formatBucketReview(
	bucket: CategoryBucket,
	members: readonly MemoryEntry[],
	baseDir: string,
): string {
	const lines: string[] = [];
	lines.push(`${bucket.label} — ${members.length} entries`);
	lines.push("");
	for (const e of members) {
		const item: SelectableItem = {
			ref: toRef(e.file, baseDir, e.index),
			file: e.file,
			index: e.index,
			label: e.text,
			text: e.text,
			tokens: e.estTokens,
			bytes: e.bytes,
			category: e.category,
			project: e.project,
			created: e.created,
			last: e.last,
		};
		lines.push(...formatItemReview(item));
		lines.push("");
	}
	return lines.join("\n");
}

const REVIEW_PAGE_SIZE = 100;

export async function browseFlow(ctx: any): Promise<void> {
	const baseDir = resolveAgentDir();

	if (loadMemoryEntries().length === 0) {
		await ctx.ui.editor("Browse memory", "No memory entries found.");
		return;
	}

	while (true) {
		// Re-read each cycle: a previous clear may have shifted indices.
		const entries = loadMemoryEntries();
		if (entries.length === 0) {
			await ctx.ui.editor("Browse memory", "No memory entries found.");
			return;
		}

		const axisChoice = await ctx.ui.select("Browse memory — choose an axis", [
			AXIS_OPTIONS.target,
			AXIS_OPTIONS.category,
			AXIS_OPTIONS.project,
			"← Back",
		]);
		if (!axisChoice || axisChoice.startsWith("←")) return;

		const axis: Axis = axisChoice.startsWith("By memory type")
			? "target"
			: axisChoice.startsWith("By failure category")
				? "category"
				: "project";

		const buckets = bucketsForAxis(axis, entries, baseDir);
		if (buckets.length === 0) {
			await ctx.ui.editor("Browse memory", "No buckets on this axis.");
			continue;
		}

		const bucketOptions = [
			...buckets.map(
				(b) => `${b.label}  ·  ${b.count} entries · ~${b.estTokens.toLocaleString()} tok · ${b.bytes} B`,
			),
			"ℹ️  Show summary",
			"← Back",
		];
		const bucketChoice = await ctx.ui.select("Browse memory — pick a bucket", bucketOptions);
		if (!bucketChoice || bucketChoice.startsWith("←")) continue;

		if (bucketChoice.startsWith("ℹ️")) {
			await ctx.ui.editor(
				"Browse summary",
				buckets
					.map((b) => `${b.key} — ${b.label}: ${b.count} entries · ~${b.estTokens.toLocaleString()} tok · ${b.bytes} B`)
					.join("\n"),
			);
			continue;
		}

		const index = bucketOptions.indexOf(bucketChoice);
		const bucket = buckets[index];
		if (!bucket) continue;

		const members = bucketEntries(entries, bucket, baseDir);
		await reviewBucket(ctx, bucket, members, baseDir);

		const action = await ctx.ui.select(`Bucket: ${bucket.label}`, [
			"✅ Clear entries from this bucket…",
			"⚡ Clear ALL in this bucket",
			"↩️  Back",
		]);
		if (!action || action.startsWith("↩️")) continue;

		if (action.startsWith("✅")) {
			const items = buildSelectableItems(members, baseDir);
			await pickAndTrim(ctx, items);
			continue;
		}

		if (action.startsWith("⚡")) {
			const dryArgs: CliArgs = { ...baseArgs("trim"), remove: [...bucket.refs] };
			const previewText = runTrim(dryArgs);
			const confirmed = await ctx.ui.confirm(
				`Clear ALL in ${bucket.label} (dry-run below)`,
				`${previewText}\n\nBack up and remove?`,
			);
			if (!confirmed) continue;
			const result = runTrim({ ...dryArgs, confirm: true });
			await ctx.ui.editor("Trim result", result);
		}
	}
}

async function reviewBucket(
	ctx: any,
	bucket: CategoryBucket,
	members: readonly MemoryEntry[],
	baseDir: string,
): Promise<void> {
	const pages = Math.max(1, Math.ceil(members.length / REVIEW_PAGE_SIZE));
	let page = 0;
	while (page < pages) {
		const slice = members.slice(page * REVIEW_PAGE_SIZE, (page + 1) * REVIEW_PAGE_SIZE);
		const header = `Review: ${bucket.label} (page ${page + 1}/${pages})`;
		const text = formatBucketReview(bucket, slice, baseDir);
		if (pages === 1) {
			await ctx.ui.editor(header, text);
			return;
		}
		// Show the page first, then ask where to go next.
		await ctx.ui.editor(header, text);
		const nav = await ctx.ui.select(header, [
			...(page < pages - 1 ? ["Next page →"] : []),
			...(page > 0 ? ["← Prev page"] : []),
			"Done",
		]);
		if (!nav || nav === "Done") return;
		if (nav.startsWith("Next")) page += 1;
		else if (nav.startsWith("← Prev")) page = Math.max(0, page - 1);
		else return;
	}
}

const HELP = `Hermes Memory Cleanup

Menu tags:  ⚡ affects injected context · 💽 disk only · untagged = read-only

Report  — storage sizes, entry counts, estimated injected tokens,
          largest entries, stalest entries, duplicates, superseded.

Limits  — configured Hermes injection caps (memoryCharLimit,
          userCharLimit) vs actual usage, plus failures.md injection
          filters. Edit ~/.pi/agent/hermes-memory-config.json to tune.

Browse  — pick an axis (memory type / failure category / project), see
          every bucket with counts and token cost, review the entries
          in a bucket (ref, tokens, dates, project, full text), then
          clear some (checkbox picker) or all of them.

Trim    — multi-select checkbox picker over every memory entry, sorted
          by token cost. Backup taken before removal.

Dedupe  — removes extra copies of exact-duplicate entries (keeps the
          newest) and entries superseded by a newer, larger entry, then
          offers near-duplicates for manual picking.
          Backs up affected files to .cleanup-backups/ first.

Prune   — deletes old .recovery-* snapshots, keeping the newest 10
          per file (MEMORY.md, USER.md, failures.md).

Multi-select keyboard model:
  ↑/↓ or k/j   move cursor (in focus view: move the focused entry)
  space        toggle current item (in focus view: toggle the focused entry)
  enter        confirm (needs ≥1 picked; list mode only)
  a            select all visible
  n            clear all visible
  c            clear all (including hidden picks)
  /            filter mode (type to narrow; enter/esc exits, keeps filter)
  x            clear the filter
  s            cycle sort: cost → date → file
  t            select visible items with tokens >= N (inline number)
  p            focus view — full text + metadata of the focused entry
  v            selected view — full text of every picked entry (read-only)
  tab          switch focus ↔ selected view (p/v also switch views)
  pgup/pgdn    scroll the viewer; home/end jump to start/end
  [ / ]        in selected view: jump to previous/next picked entry
  esc          exit mode / close view / cancel
  ctrl+c       cancel

Every mutating operation shows a dry-run preview and asks for
confirmation before changing anything.

CLI equivalents (also usable as args):
  /memory-cleanup report [--by-category]
  /memory-cleanup limits
  /memory-cleanup browse [--json]
  /memory-cleanup trim --confirm --remove MEMORY.md#3
  /memory-cleanup trim --confirm --category tool-quirk --older-than 30
  /memory-cleanup dedupe --confirm
  /memory-cleanup prune --keep 5 --confirm

Refs are agent-dir-relative: pi-hermes-memory/MEMORY.md#3,
projects-memory/<project>/MEMORY.md#3; MEMORY.md#3 is the global file.`;
