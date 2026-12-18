# Development Tasks

## Phase 1: Project Foundation

- [x] Create project directory and base structure
- [x] Add `.gitignore`
- [x] Add `package.json` with TypeScript and Vitest
- [x] Add `tsconfig.json`
- [x] Add `vitest.config.ts`
- [x] Add `README.md`
- [x] Add `.pi/agents.md`
- [x] Add `.pi/locations.md` with cloned source path
- [x] Add basic source analysis module
- [x] Add CLI report module
- [x] Add initial tests
- [x] Install dependencies and run tests

## Phase 2: Hermes Analysis Tools

- [x] Read and parse `MEMORY.md`, `USER.md`, `failures.md` sections
- [x] Detect duplicate and near-duplicate memory entries
- [x] Detect outdated or superseded entries
- [x] Estimate token cost of each loaded entry
- [x] Report findings with entry IDs/previews

## Phase 3: Safe Cleanup Tools

- [x] Implement dry-run analysis mode
- [x] Implement backup before mutation
- [x] Implement duplicate removal with confirmation
- [x] Implement old recovery file archival (prune keeps newest N, `--confirm` required)
- [x] Report bytes and tokens saved

## Phase 4: Integration

- [x] Add npm scripts for report and cleanup
- [x] Document commands in README
- [x] Add tests for all public functions
- [x] Ensure all destructive operations require explicit confirmation

## Phase 5: Pi Extension

- [x] `/memory-cleanup` command (menu + report / limits / trim / prune / dedupe passthrough; memory-* family)
- [x] Limits view (Hermes injection caps vs usage)
- [x] Trim operation (interactive entry picker, backup + confirm)
- [x] Manifest + settings wiring verified (extension loads at pi startup)
- [x] Publish to npm

## Phase 6: Enhancements 1 — multi-select clearing, category navigation, roadmap

Tracked from `planning/enhancements1.md`. Phases 6.A–6.E are done; 6.F (tier-1
extras) is intentionally not started.

### Phase 6.A — foundation

- [x] `src/parse.ts`: `category`, `project`, `target`; `project64` decode; fix `META_RE` so `created`/`last` survive `project64=`
- [x] `src/refs.ts`: `resolveAgentDir()` (env-aware), `toRelPath`, `toRef` — agent-dir-relative refs
- [x] `src/analyze.ts`: discover `projects-memory/*/MEMORY.md`; respect `PI_CODING_AGENT_DIR`; `listAllMemoryFiles()`; wire all 4 `markdownFiles` sites
- [x] `src/limits.ts`: `hermesConfigPath()` derives from `resolveAgentDir()`
- [x] `src/backup.ts`: disambiguated backup paths (agent-dir-relative) + `manifest.json`
- [x] `src/dedupe.ts`: `parseEntryRef(ref, knownFiles, baseDir)`; `executeDedupe(..., baseDir)`
- [x] `src/categories.ts`: `groupByCategory` / `groupByTarget` / `groupByProject` / `bucketEntries` / `findBucket`
- [x] Tests: parse metadata/category/project64, categories, ref disambiguation, backup collision

### Phase 6.B — selection model

- [x] `src/selection.ts`: pure selection model (toggle/filter/sort/cursor/bulk/summarize)
- [x] `src/trim.ts`: `filterEntries` (AND semantics, undated policy), `undatedEntries`, `buildSelectableItems`
- [x] Tests: selection model, filter combinations

### Phase 6.C — multi-select UI

- [x] `@earendil-works/pi-tui` added to peerDependencies + devDependencies (`"*"`)
- [x] `extensions/ui/multi-select.ts`: checkbox component (windowed rows, no `ScrollView`), lazy-loaded via `await import`
- [x] `trimFlow` / `dedupeFlow` wired to the picker; `dedupeFlow` offers near-duplicates even when the auto-plan is empty
- [x] `pickRefs` / `pickAndTrim` shared helpers exported for tests and browse
- [x] Tests: headless component tests, pickAndTrim integration

### Phase 6.D — browse flow

- [x] Menu entry `🗂 Browse by type / category`
- [x] `browseFlow`: axis → bucket → review (paged at 100) → action (clear some / clear all / back)
- [x] Reuses `pickAndTrim`; project files labeled as not injected in policy-only mode
- [x] Tests: scripted-`ctx` browse flow (review + clear all + clear some + never-empty guard)

### Phase 6.E — CLI parity + docs

- [x] Flags: `--category`, `--project`, `--file`, `--older-than`, `--min-tokens`, `--json`, `--by-category`
- [x] `browse` subcommand + `main()` branch; relative-path plan summaries
- [x] `HELP`, `registerCommand` description, README keyboard table + flags
- [x] `.pi/agents.md` architecture table + data layout + `pi.extensions` drift fix; `.pi/locations.md` `projects-memory/`
- [x] `npx tsc --noEmit` clean, `npx vitest run` green

### Phase 6.F — tier-1 extras (not started)

- [ ] Undo / restore from backup (`restore --from <ts>`)
- [ ] Config file for defaults (`hermes-cleanup-config.json`)
- [ ] Search across all memory feeding the multi-select
- [ ] Backup retention / prune (`prune --backups`)
- [ ] Stale-by-age views + "stalest 25" review screen

### Phase 6.G — memory viewer in the multi-select picker

- [x] `src/review.ts`: shared `formatItemReview` / `formatSelectionReview` / `selectionHeaderLines`; `formatBucketReview` delegates to it
- [x] `extensions/ui/multi-select.ts`: full-pane `focus` view (`p`) and read-only `selected` view (`v`), `tab` switch, `p`/`v` cross-switch, `pgup/pgdn`, `home/end`, `[`/`]` jump, `item i/n` status
- [x] `classifyKey` gains `tab`; list-mode footer advertises `p focus · v selected`
- [x] Tests: `test/review.test.ts` + extended `test/multiselect-component.test.ts` (focus/selected views, jump/clamp, tab round-trip, ctrl+c)
- [x] Docs: `HELP`, README keyboard table, `.pi/agents.md` architecture table
