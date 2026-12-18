# Project File Locations

## This Project

- Root: `/Users/jamiefutch/projects/personal/pi-hermes-memory-cleanup`
- Source: `/Users/jamiefutch/projects/personal/pi-hermes-memory-cleanup/src`
- Extension: `/Users/jamiefutch/projects/personal/pi-hermes-memory-cleanup/extensions`
- Tests: `/Users/jamiefutch/projects/personal/pi-hermes-memory-cleanup/test`
- Planning docs: `/Users/jamiefutch/projects/personal/pi-hermes-memory-cleanup/planning` (gitignored except tracked files)
- Agent guidelines: `/Users/jamiefutch/projects/personal/pi-hermes-memory-cleanup/.pi/agents.md`
- This file: `/Users/jamiefutch/projects/personal/pi-hermes-memory-cleanup/.pi/locations.md`
- npm: `@jamiefutch/pi-hermes-memory-cleanup`
- Repo: `git@github.com:jamiefutch/pi-hermes-memory-cleanup.git`

## Hermes Reference Source

The canonical Hermes source is cloned at:

```
/projects/cloned/pi-hermes-memory
```

Key files to reference when building cleanup tools:

- `/projects/cloned/pi-hermes-memory/AGENTS.md` — Hermes agent guidelines
- `/projects/cloned/pi-hermes-memory/README.md` — project overview
- `/projects/cloned/pi-hermes-memory/PLAN.md` — architecture plan
- `/projects/cloned/pi-hermes-memory/src/` — source implementation
- `/projects/cloned/pi-hermes-memory/tests/` — tests

## Hermes Runtime Data (Target of Cleanup)

Hermes stores runtime persistent memory at:

```
~/.pi/agent/pi-hermes-memory/
```

Project memory lives alongside it (a sibling, not a child):

```
~/.pi/agent/projects-memory/<project>/MEMORY.md
```

Both roots derive from the agent dir (`PI_CODING_AGENT_DIR`, default `~/.pi/agent`).

Files of interest:

- `MEMORY.md` — global/project memories (loaded into context)
- `USER.md` — user preferences (loaded into context)
- `failures.md` — failure/correction memories (loaded into context)
- `retired-failures.md` — retired failure entries (not loaded)
- `memory.db` — SQLite database (currently empty in observed installs)
- `sessions.db` — session history SQLite database (large)
- `.recovery-*` — automatic backup snapshots of the markdown files
- `.<base>.retired-*` — retired/consolidated memory entries
- `.consolidation-locks/` — consolidation lock SQLite database
- `.cleanup-backups/` — backups created by this project's trim/dedupe commands (agent-dir-relative paths + `manifest.json`)
- `../projects-memory/<project>/MEMORY.md` — per-project memory (not injected in policy-only mode)

Entry format and recovery filename grammar are documented in `.pi/agents.md` (Hermes Data Layout).

## Related Projects

- `/Users/jamiefutch/projects/personal/pi-chunk` — use as a structural guide for Pi-aware TypeScript projects
- `/Users/jamiefutch/projects/personal/opengrip` — related agentic .NET project
