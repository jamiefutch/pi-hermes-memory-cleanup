# pi-hermes-memory-cleanup

A utility project for cleaning up and optimizing [Hermes](https://github.com/earendil-works/pi-coding-agent) persistent memory storage used by the Pi coding agent.

## Why

Hermes stores persistent memory as markdown files plus SQLite databases. Over time this accumulates:

- Duplicate memory entries
- Outdated recovery/retired backup files
- Bloated `failures.md` and `MEMORY.md` files
- Sessions database growth

This project provides scripts, tests, and guidance to safely audit and clean Hermes memory.

## Reference Source

The canonical Hermes source is cloned at:

```
/projects/cloned/pi-hermes-memory
```

Use this as the source of truth for how Hermes stores, consolidates, and loads memory.

## Project Structure

| Path | Purpose |
|------|---------|
| `.pi/agents.md` | Development guidelines for this agent |
| `.pi/locations.md` | Where files, source, and docs live |
| `src/` | Implementation (`analyze.ts` storage stats, `parse.ts` entry parser, `dupes.ts` duplicate detection, `superseded.ts` supersession detection, `prune.ts` recovery pruning, `dedupe.ts` entry removal, `limits.ts` injection caps, `trim.ts` entry picker planning + filters, `categories.ts` bucket grouping, `refs.ts` agent-dir-relative refs, `selection.ts` pure multi-select model, `backup.ts` backup + manifest, `cli.ts` report) |
| `extensions/` | `/memory-cleanup` pi command + `ui/multi-select.ts` checkbox picker |
| `test/` | Vitest tests |
| `planning/` | Notes and task lists |

## Development

```bash
# Read-only report against ~/.pi/agent/pi-hermes-memory
npm start

# Configured injection caps vs actual usage
npx tsx src/cli.ts limits

# Pick specific entries to stop injecting (dry-run default)
npx tsx src/cli.ts trim --confirm --remove MEMORY.md#3 --remove USER.md#1

# Remove everything in one category / project / file (AND semantics)
npx tsx src/cli.ts trim --confirm --category tool-quirk --older-than 30 --min-tokens 300
npx tsx src/cli.ts trim --confirm --project dbmover --file failures.md

# List every category / type / project bucket (add --json for scripting)
npx tsx src/cli.ts browse

# Report including the category breakdown
npx tsx src/cli.ts report --by-category

# Preview recovery-file pruning (keeps newest 10 per file)
npm run prune

# Actually prune (dry-run is the default; --confirm mutates)
npx tsx src/cli.ts prune --confirm --keep 5

# Preview duplicate/superseded entry removal
npm run dedupe

# Apply removal (backs up affected files first)
npx tsx src/cli.ts dedupe --confirm

# Run tests
npm test

# Type check
npm run typecheck
```

## Safety

All mutating commands are **dry-run by default** and require `--confirm`. `dedupe --confirm` and `trim --confirm` copy affected markdown files to `~/.pi/agent/pi-hermes-memory/.cleanup-backups/<timestamp>/` before rewriting, preserving the agent-dir-relative path (so a project `MEMORY.md` never overwrites the global one) and writing a `manifest.json` mapping backup copies → originals. They never empty a file entirely. `prune` only touches `.recovery-*` files and always keeps the newest N per base file. Every command prints a before/after summary with bytes freed.

Entry refs are **agent-dir-relative** (`pi-hermes-memory/MEMORY.md#3`, `projects-memory/<project>/MEMORY.md#3`); the short form `MEMORY.md#3` is an alias for the global `pi-hermes-memory/MEMORY.md` and never resolves to a project file.

## Report Output

`npm start` (read-only) prints:

- **Storage stats** — sizes of `MEMORY.md`, `USER.md`, `failures.md`, recovery/retired backup files, and the SQLite databases
- **Per-request injection** — what the model actually receives every request, computed from your Hermes mode: `policy-only` injects just the policy prompt + standing instructions (markdown files are tool-searchable, zero per-request cost); `legacy-inject` injects full file contents
- **Memory files on disk** — per-file entry counts, bytes, and estimated tokens, labeled injected vs. tool-searchable per your mode
- **Stalest entries** — the five entries with the oldest `last=` activity dates
- **Largest entries** — the five entries with the highest estimated token cost
- **Duplicates** — exact duplicates (identical normalized text) and near-duplicates (Jaccard/overlap similarity ≥ 0.6 with ≥ 5 shared tokens)
- **Superseded entries** — older entries whose content is largely contained (overlap ≥ 0.7) in a strictly newer, larger entry; candidates for retirement

`limits` shows Hermes injection configuration (`~/.pi/agent/hermes-memory-config.json`): `memoryMode`, `memoryPolicyStyle`, per-file char caps vs actual usage with near-cap warnings, and the failures.md injection filters (max age / max entries).

Entries are parsed from the standard Hermes markdown format: text blocks separated by `§` lines, with optional `<!-- created=YYYY-MM-DD, last=YYYY-MM-DD -->` metadata trailers. Metadata comments may also carry a `project64=<base64url>` project scope; project memory lives at `~/.pi/agent/projects-memory/<project>/MEMORY.md` (a sibling of the Hermes root) and is included in report, browse, trim and dedupe. Failure entries may carry a leading `[category]` tag (`tool-quirk`, `failure`, `insight`, `correction`, `convention`, `preference`).

## Pi Extension

Install the package (or keep the local path in `settings.json`) and use inside pi:

The menu tags each operation by blast radius: **⚡ affects injected context** (trim, dedupe), **💽 disk only** (prune), untagged entries are read-only views.

```
/memory-cleanup                        interactive menu (report / limits / browse / trim / dedupe / prune)
/memory-cleanup report [--by-category] show the full report in the TUI
/memory-cleanup limits                 injection caps vs usage
/memory-cleanup browse [--json]        list every category / type / project bucket
/memory-cleanup trim --confirm --remove MEMORY.md#3
                                       remove specific entries (backs up first)
/memory-cleanup trim --confirm --category tool-quirk --older-than 30 --min-tokens 300
                                       remove every entry matching the filters
/memory-cleanup dedupe --confirm       back up + remove duplicate/superseded entries
/memory-cleanup prune --confirm        delete old recovery files
```

### Browse by type / category

The menu's **🗂 Browse by type / category** entry walks: axis (memory type · failure
category · project) → bucket list (counts, estimated tokens, bytes) → review
screen (ref, tokens, created/last, project, full text; paged at 100 entries) →
action (clear some via the checkbox picker, or clear ALL in the bucket).

### Multi-select keyboard model

Trim, dedupe near-duplicates and bucket-clear all use the same checkbox picker:

| Key | Action |
|-----|--------|
| `↑`/`↓` (`k`/`j`) | Move cursor (in focus view: move the focused entry) |
| `space` | Toggle current item (in focus view: toggle the focused entry) |
| `enter` | Confirm (needs ≥1 picked; list mode only) |
| `a` | Select all **visible** |
| `n` | Clear all **visible** |
| `c` | Clear all (including hidden picks) |
| `/` | Filter mode (type to narrow; `enter`/`esc` exits and keeps the filter) |
| `x` | Clear the filter |
| `s` | Cycle sort: cost → date → file |
| `t` | Select visible items with tokens ≥ N (inline number) |
| `p` | Focus view — full text + metadata of the focused entry |
| `v` | Selected view — full text of every picked entry (read-only) |
| `tab` | Switch focus ↔ selected view (`p`/`v` also switch views) |
| `pgup`/`pgdn` | Scroll the viewer; `home`/`end` jump to start/end |
| `[` / `]` | In selected view: jump to previous/next picked entry |
| `esc` | Exit mode / close view / cancel |
| `ctrl+c` | Cancel |

Both viewer surfaces are full-pane and replace the list while open; `esc` (or
`p`/`v`) returns to the list. The selected view includes picks hidden by the
active filter and shows `item i/n` as you scroll or jump between entries.

Filtering never drops picks — hidden-but-picked entries stay picked and the
header shows `(N hidden)`. Picking every entry in a file warns inline, and
`planTrim` still keeps one entry per file.

### CLI flags

| Flag | Applies to | Meaning |
|------|-----------|---------|
| `--remove FILE#IDX` | trim, dedupe | Repeatable explicit entry ref |
| `--category TAG` | trim, dedupe | Only entries with that `[category]` tag (use `(untagged)`) |
| `--project NAME` | trim, dedupe | Only entries scoped to that project (project64 or project-memory dir) |
| `--file FILE` | trim, dedupe | Basename (`failures.md`) or agent-dir-relative path |
| `--older-than DAYS` | trim, dedupe | Entries whose `last` is older than N days (bare integer or `30d`); undated entries are excluded and reported separately |
| `--min-tokens N` | trim, dedupe | Entries with estimated tokens ≥ N |
| `--json` | trim, dedupe, browse | Machine-readable plan/bucket output |
| `--by-category` | report | Adds the category/type/project breakdown |

## License

MIT
