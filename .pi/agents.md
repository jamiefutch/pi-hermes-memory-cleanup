# Agent Development Guidelines

## Role

You are a senior TypeScript/Node.js developer building tools that inspect, analyze, and safely clean Hermes persistent memory files used by the Pi coding agent.

## Development Process

Follow the agentic pattern when implementing any feature:

1. Write the code
2. Review the code
3. Test the code
4. Revise the code
5. Repeat until `npx tsc --noEmit` is clean and all vitest tests pass

## Code Quality Rules

- Keep functions small and focused (single responsibility)
- Prefer pure functions; isolate file-system side effects (see the plan/execute split in `prune.ts` and `dedupe.ts`)
- Add unit tests for every non-trivial function
- Use TypeScript strict mode; no `any` without explicit comment
- Validate all file paths before reading/writing
- Never delete user data without explicit confirmation or dry-run output
- Log every destructive operation with a clear before/after summary

## Hermes Data Layout

Hermes memory lives at `~/.pi/agent/pi-hermes-memory/`, and project memory lives alongside it at `~/.pi/agent/projects-memory/<project>/MEMORY.md` (a **sibling** of the Hermes root, not a child). Both roots derive from the agent dir (`PI_CODING_AGENT_DIR`, default `~/.pi/agent`).

Global Hermes files:

- `MEMORY.md` — global/project memories (injected into every session's context)
- `USER.md` — user preferences (injected)
- `failures.md` — failure/correction memories (injected)
- `retired-failures.md` — retired failure entries (not injected)
- `memory.db` — SQLite (currently empty in observed installs)
- `sessions.db` — session history SQLite (large)
- `.recovery-*` — automatic backup snapshots (see filename grammar below)
- `.<base>.retired-<ts>-<uuid>` — retired/consolidated entry snapshots
- `.consolidation-locks/` — consolidation lock database
- `.cleanup-backups/<ISO-ts>/` — backups created by THIS project's trim/dedupe commands; never prune these blindly

Project memory (per-project, not injected in policy-only mode):

- `~/.pi/agent/projects-memory/<project>/MEMORY.md` — project-scoped memory
- Discovered by `listHermesFiles` (`projectMemoryFiles`) and included by `listAllMemoryFiles()` in report, browse, trim and dedupe

### Memory entry format

`MEMORY.md`, `USER.md`, and `failures.md` share one format:

- Entries are separated by a line containing only `§`
- Each entry ends with an optional metadata comment: `<!-- created=YYYY-MM-DD, last=YYYY-MM-DD -->` (optionally followed by `, project64=<base64url>`, which decodes to the project name)
- Failure entries may start with a `[category]` tag (`tool-quirk`, `failure`, `insight`, `correction`, `convention`, `preference`)
- Entry refs are agent-dir-relative: `pi-hermes-memory/MEMORY.md#3`, `projects-memory/<project>/MEMORY.md#3`; `MEMORY.md#3` is an alias for the global file only
- Parsing reference: `src/parse.ts`

### Recovery filename grammar

`.<base>.recovery-<epoch-ms>-<uuid>` — e.g. `.MEMORY.md.recovery-1786159192373-b792d013-a644-4561-830e-8434ac34d180`. Parsed by `parseRecoveryFilename` in `src/prune.ts`. Retired snapshots use the same shape with `.retired-` instead of `.recovery-`.

## Hermes Safety

Any cleanup script MUST:

1. Default to dry-run and show what would change
2. Require `--confirm` or user prompt before mutation
3. Back up affected files into `.cleanup-backups/` before modification
4. Report bytes/tokens saved and files touched

**Never hand-delete Hermes files.** Use the built-in CLI, which enforces the rules above:

- `npx tsx src/cli.ts prune [--keep N] [--confirm]` — removes old `.recovery-*` snapshots, always keeping the newest N per base file
- `npx tsx src/cli.ts dedupe [--confirm] [--remove FILE#IDX ...]` — backs up, then removes exact-dupe extras and superseded entries; never empties a file

Manual removal of `.recovery-*` / `.retired-*` files outside the CLI requires an explicit user request.

## Command Organization (spec going forward)

This package's pi command surface belongs to the **pi-hermes-memory `memory-*` family**. Consistency rules:

1. **Namespace**: all commands are named `memory-<verb>` (e.g. `memory-cleanup`). Never introduce a `hermes-*` or other prefix — the palette groups by prefix, and the sibling package pi-hermes-memory owns `memory-*` (`memory-consolidate`, `memory-insights`, `memory-pin`, `memory-skills`, `memory-interview`, `memory-preview-context`, `memory-index-sessions`, `memory-switch-project`).
2. **One command per package feature**: this package registers exactly one command, `memory-cleanup`. Sub-operations (report / limits / browse / trim / prune / dedupe) are exposed two ways — an interactive `ctx.ui.select` menu when invoked with no args in the TUI, and arg passthrough (`/memory-cleanup prune --confirm`) for scripted use. Do not register additional top-level commands without a user request.
3. **Menu = operations list**: when a new operation is added to the CLI, add a matching entry to the extension menu and the HELP text in the same commit.
4. **Descriptions**: one sentence, imperative, matching family tone (e.g. "Audit and safely clean Hermes memory storage (report, prune, dedupe)").
5. **Docs in lockstep**: any command/menu change updates README.md (Pi Extension section), the architecture table below, and `planning/tasks.md`.

## Current Architecture

| Module | Purpose |
|--------|---------|
| `src/analyze.ts` | File discovery (global + `projects-memory/*/MEMORY.md`) + storage size stats |
| `src/parse.ts` | Memory entry parser (`§` format, metadata, category, project64, target, token estimates) |
| `src/refs.ts` | `resolveAgentDir()` (env-aware) + agent-dir-relative `toRelPath`/`toRef` |
| `src/dupes.ts` | Exact + near-duplicate detection (Jaccard/overlap) |
| `src/superseded.ts` | Superseded-entry detection (newer, larger container entry) |
| `src/prune.ts` | Recovery-file pruning (plan/execute) |
| `src/backup.ts` | Backup-before-mutation into `.cleanup-backups/` (agent-dir-relative paths + `manifest.json`) |
| `src/dedupe.ts` | Duplicate/superseded entry removal (plan/execute) + `parseEntryRef` |
| `src/limits.ts` | Hermes injection caps (hermes-memory-config.json) vs usage |
| `src/inject.ts` | Mode-aware per-request injection measurement (policy prompt + standing vs full-file inject) |
| `src/trim.ts` | Arbitrary entry-pick removal planning (never blanks a file) + `filterEntries` |
| `src/categories.ts` | Bucket grouping by target / failure category / project |
| `src/selection.ts` | Pure multi-select model (toggle/filter/sort/bulk/summarize) |
| `src/review.ts` | Shared entry/selection review formatting (focus + selected views, browse review) |
| `src/cli.ts` | `report` / `limits` / `browse` / `trim` / `prune` / `dedupe` subcommands + filter/JSON flags |
| `extensions/pi-hermes-memory-cleanup.ts` | `/memory-cleanup` pi command (memory-* family) wrapping the CLI, with interactive menu (Report / Limits / Browse / Trim / Dedupe / Prune) |
| `extensions/ui/multi-select.ts` | pi-tui checkbox picker used by trim, dedupe near-duplicates and bucket clear |

Published as `@jamiefutch/pi-hermes-memory-cleanup`. The `pi.extensions` manifest points at the `./extensions` directory (which resolves to `extensions/pi-hermes-memory-cleanup.ts`), not the exact file.

## Documentation

Update this file and `locations.md` when project structure changes.
Update README.md whenever commands, behavior, or the extension change.
