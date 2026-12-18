import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  browseFlow,
  pickAndTrim,
  formatBucketReview,
  trimFlow,
  dedupeFlow,
} from '../extensions/pi-hermes-memory-cleanup.js';
import { buildSelectableItems } from '../src/trim.js';
import { parseMemoryMarkdown } from '../src/parse.js';
import { runTrim, runDedupe, parseArgs } from '../src/cli.js';
import { groupByCategory } from '../src/categories.js';

interface FakeCtxOptions {
  readonly select?: (title: string, options: string[]) => string | undefined;
  readonly confirm?: (title: string, message: string) => boolean;
  readonly keys?: string[];
}

/** Select script that walks one bucket cycle, then backs out on the next axis screen. */
function oneCycle(
  axisPrefix: string,
  bucketPrefix: string,
  actionPrefix: string,
): (title: string, options: string[]) => string | undefined {
  let cycles = 0;
  return (title, options) => {
    if (title.includes('choose an axis')) {
      cycles++;
      if (cycles > 1) return options.find((o) => o.startsWith('←'));
      return options.find((o) => o.startsWith(axisPrefix));
    }
    if (title.includes('pick a bucket')) {
      return options.find((o) => o.startsWith(bucketPrefix));
    }
    if (title.startsWith('Bucket:')) {
      return options.find((o) => o.startsWith(actionPrefix));
    }
    return options.find((o) => o.startsWith('←'));
  };
}

function fakeCtx(opts: FakeCtxOptions = {}) {
  const editors: Array<{ title: string; text: string }> = [];
  const confirms: Array<{ title: string; message: string }> = [];
  const ctx = {
    mode: 'tui',
    editors,
    confirms,
    ui: {
      select: async (title: string, options: string[]) =>
        opts.select ? opts.select(title, options) : undefined,
      confirm: async (title: string, message: string) => {
        confirms.push({ title, message });
        return opts.confirm ? opts.confirm(title, message) : false;
      },
      editor: async (title: string, text: string) => {
        editors.push({ title, text });
      },
      notify: async (_msg: string, _type: string) => {},
      custom: (factory: any) =>
        new Promise((resolve) => {
          const handle = factory({ requestRender() {} }, {}, {}, (result: unknown) =>
            resolve(result),
          );
          for (const k of opts.keys ?? []) handle.handleInput(k);
        }),
    },
  };
  return ctx;
}

let tmp: string;
let agentDir: string;
let hermesRoot: string;
let previousEnv: string | undefined;

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

beforeEach(() => {
  previousEnv = process.env.PI_CODING_AGENT_DIR;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-flows-'));
  agentDir = path.join(tmp, 'agent');
  hermesRoot = path.join(agentDir, 'pi-hermes-memory');
  process.env.PI_CODING_AGENT_DIR = agentDir;

  write(
    path.join(hermesRoot, 'MEMORY.md'),
    'global note one <!-- created=2026-01-01, last=2026-01-02 -->\n§\nglobal note two <!-- created=2026-01-01, last=2026-01-03 -->\n',
  );
  write(path.join(hermesRoot, 'USER.md'), 'user preference <!-- created=2026-01-01, last=2026-01-04 -->\n');
  write(
    path.join(hermesRoot, 'failures.md'),
    [
      '[tool-quirk] quirk one <!-- created=2026-02-01, last=2026-02-02, project64=ZGJtb3Zlcg -->',
      '[tool-quirk] quirk two <!-- created=2026-02-01, last=2026-02-03 -->',
      '[failure] failure one <!-- created=2026-02-01, last=2026-02-04 -->',
    ].join('\n§\n') + '\n',
  );
  write(
    path.join(agentDir, 'projects-memory', 'dbmover', 'MEMORY.md'),
    'project note one <!-- created=2026-03-01, last=2026-03-02 -->\n§\nproject note two <!-- created=2026-03-01, last=2026-03-03 -->\n',
  );
});

afterEach(() => {
  if (previousEnv === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('browseFlow', () => {
  it('reviews a bucket and clears it (never emptying a file, backup taken)', async () => {
    const ctx = fakeCtx({
      select: oneCycle('By failure category', 'failures.md → tool-quirk', '⚡'),
      confirm: () => true,
    });

    await browseFlow(ctx);

    // Review screen shows ref, tokens, dates, project and full text
    const review = ctx.editors.find((e) => e.title.startsWith('Review:'));
    expect(review).toBeDefined();
    expect(review!.text).toContain('pi-hermes-memory/failures.md#0');
    expect(review!.text).toContain('created=2026-02-01');
    expect(review!.text).toContain('project=dbmover');
    expect(review!.text).toContain('[tool-quirk] quirk one');

    // Both tool-quirk entries removed, [failure] kept
    const remaining = fs.readFileSync(path.join(hermesRoot, 'failures.md'), 'utf8');
    expect(remaining).toContain('failure one');
    expect(remaining).not.toContain('quirk one');
    expect(remaining).not.toContain('quirk two');

    // Backup dir with a manifest was written
    const backupRoot = path.join(hermesRoot, '.cleanup-backups');
    const stamps = fs.readdirSync(backupRoot);
    expect(stamps).toHaveLength(1);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(backupRoot, stamps[0], 'manifest.json'), 'utf8'),
    );
    expect(manifest.files[0].original).toBe(path.join(hermesRoot, 'failures.md'));
  });

  it('never empties a file when clearing ALL of a single-entry bucket', async () => {
    const ctx = fakeCtx({
      select: oneCycle('By memory type', 'USER.md', '⚡'),
      confirm: () => true,
    });

    await browseFlow(ctx);
    const userContent = fs.readFileSync(path.join(hermesRoot, 'USER.md'), 'utf8');
    expect(userContent).toContain('user preference');
  });

  it('clears picked entries from a bucket through the multi-select', async () => {
    const ctx = fakeCtx({
      select: oneCycle('By failure category', 'failures.md → tool-quirk', '✅'),
      confirm: () => true,
      keys: [' ', '\r'], // toggle first item, confirm
    });

    await browseFlow(ctx);

    // dry-run preview (in the confirm prompt) listed the ref and totals
    expect(ctx.confirms.length).toBeGreaterThan(0);
    expect(ctx.confirms[0].message).toContain('failures.md');
    const result = ctx.editors.find((e) => e.title === 'Trim result');
    expect(result!.text).toContain('REMOVED 1 entries');
  });

  it('returns immediately when the user backs out of the axis screen', async () => {
    const ctx = fakeCtx({ select: (_t, options) => options.find((o) => o.startsWith('←')) });
    await browseFlow(ctx);
    expect(ctx.editors).toHaveLength(0);
  });
});

describe('pickAndTrim', () => {
  it('dry-runs the picked refs and applies after confirm', async () => {
    const entries = parseMemoryMarkdown(
      '[tool-quirk] quirk one <!-- created=2026-02-01, last=2026-02-02 -->\n§\n[failure] failure one <!-- created=2026-02-01, last=2026-02-04 -->\n',
      path.join(hermesRoot, 'failures.md'),
    );
    const items = buildSelectableItems(entries, agentDir);
    const ctx = fakeCtx({ confirm: () => true, keys: [' ', '\r'] });

    await pickAndTrim(ctx, items);

    expect(ctx.confirms[0].message).toContain('pi-hermes-memory/failures.md: remove entries #0');
    const content = fs.readFileSync(path.join(hermesRoot, 'failures.md'), 'utf8');
    expect(content).not.toContain('quirk one');
    expect(content).toContain('failure one');
  });

  it('does nothing when the picker is cancelled', async () => {
    const entries = parseMemoryMarkdown(
      '[tool-quirk] quirk one <!-- created=2026-02-01, last=2026-02-02 -->\n',
      path.join(hermesRoot, 'failures.md'),
    );
    const items = buildSelectableItems(entries, agentDir);
    const ctx = fakeCtx({ confirm: () => true, keys: ['\x1b'] }); // esc cancels
    await pickAndTrim(ctx, items);
    expect(ctx.editors).toHaveLength(0);
    expect(ctx.confirms).toHaveLength(0);
  });

  it('refuses without a TUI and explains the CLI alternative', async () => {
    const notes: string[] = [];
    const ctx = {
      mode: 'print',
      ui: {
        notify: async (msg: string) => notes.push(msg),
        custom: undefined,
      },
    };
    const entries = parseMemoryMarkdown('x\n', path.join(hermesRoot, 'failures.md'));
    const items = buildSelectableItems(entries, agentDir);
    await pickAndTrim(ctx as any, items);
    expect(notes.some((n) => n.includes('TUI'))).toBe(true);
  });
});

describe('trimFlow', () => {
  it('builds items from every memory file including project memory', async () => {
    let seen = 0;
    const ctx = fakeCtx({
      select: (_t, options) => options.find((o) => o.startsWith('←')),
      confirm: () => false,
      keys: ['\x1b'],
    });
    const originalCustom = ctx.ui.custom;
    ctx.ui.custom = (factory: any) =>
      new Promise((resolve) => {
        const handle = factory({ requestRender() {} }, {}, {}, (r: unknown) => resolve(r));
        seen = handle.render(100).join('\n').includes('projects-memory/dbmover/MEMORY.md') ? 1 : 0;
        handle.handleInput('\x1b');
        void originalCustom;
      });
    await trimFlow(ctx);
    expect(seen).toBe(1);
  });
});

describe('dedupeFlow', () => {
  it('offers near-duplicate picks even when the auto-plan is empty', async () => {
    // Replace failures.md with two near-duplicate entries (no exact dupes and
    // same created date so supersession cannot trigger — auto-plan is empty).
    write(
      path.join(hermesRoot, 'failures.md'),
      [
        '[tool-quirk] rg ignores gitignore patterns by default unless you pass no-ignore flag <!-- created=2026-02-01, last=2026-02-02 -->',
        '[tool-quirk] rg ignores gitignore patterns by default unless you pass the no-ignore flag explicitly <!-- created=2026-02-01, last=2026-02-04 -->',
      ].join('\n§\n') + '\n',
    );

    let pickerOpened = false;
    const ctx = fakeCtx({ confirm: () => false });
    ctx.ui.custom = (factory: any) =>
      new Promise((resolve) => {
        pickerOpened = true;
        const handle = factory({ requestRender() {} }, {}, {}, (r: unknown) => resolve(r));
        handle.handleInput('\x1b');
      });

    await dedupeFlow(ctx);
    expect(pickerOpened).toBe(true);
    // auto-plan was empty, so no confirm for auto-apply
    expect(ctx.confirms).toHaveLength(0);
  });

  it('re-parses entries after the auto-plan removal so near-duplicate refs stay correct', async () => {
    write(
      path.join(hermesRoot, 'failures.md'),
      [
        'identical duplicate content for dedupe test <!-- created=2026-01-01, last=2026-01-01 -->',
        'identical duplicate content for dedupe test <!-- created=2026-01-02, last=2026-01-02 -->',
        'rg ignores gitignore patterns by default unless you pass the no-ignore flag <!-- created=2026-02-01, last=2026-02-01 -->',
        'rg ignores gitignore patterns by default unless you pass the no-ignore flag explicitly <!-- created=2026-02-01, last=2026-02-01 -->',
      ].join('\n§\n') + '\n',
    );

    let pickerText = '';
    const ctx = fakeCtx({ confirm: () => true });
    ctx.ui.custom = (factory: any) =>
      new Promise((resolve) => {
        const handle = factory({ requestRender() {} }, {}, {}, (r: unknown) => resolve(r));
        pickerText = handle.render(120).join('\n');
        handle.handleInput('a'); // select all visible near-duplicates
        handle.handleInput('\r');
      });

    await dedupeFlow(ctx);

    // After the exact-dupe removal the near-duplicates are at indices 1 and 2
    // (they were 2 and 3 before) — the picker must show the fresh refs.
    expect(pickerText).toContain('failures.md#1');
    expect(pickerText).toContain('failures.md#2');
    expect(pickerText).not.toContain('failures.md#3');

    const remaining = fs.readFileSync(path.join(hermesRoot, 'failures.md'), 'utf8');
    expect(remaining).toContain('identical duplicate content');
    expect(remaining).not.toContain('gitignore');
  });
});

describe('formatBucketReview', () => {
  it('lists ref, tokens, dates, project and full text', () => {
    const entries = parseMemoryMarkdown(
      '[tool-quirk] full text here <!-- created=2026-02-01, last=2026-02-02, project64=ZGJtb3Zlcg -->\n',
      path.join(agentDir, 'pi-hermes-memory', 'failures.md'),
    );
    const bucket = groupByCategory(entries, agentDir)[0];
    const text = formatBucketReview(bucket, entries, agentDir);
    expect(text).toContain('pi-hermes-memory/failures.md#0');
    expect(text).toContain('created=2026-02-01');
    expect(text).toContain('last=2026-02-02');
    expect(text).toContain('project=dbmover');
    expect(text).toContain('full text here');
  });
});

describe('CLI filter parity', () => {
  it('trim --category removes only that category (dry-run then confirm)', () => {
    const args = parseArgs(['trim', '--category', 'tool-quirk', '--json']);
    const json = JSON.parse(runTrim(args));
    expect(json.dryRun).toBe(true);
    expect(json.total).toBe(2);
    expect(json.files[0].file).toBe('pi-hermes-memory/failures.md');

    const confirmArgs = parseArgs(['trim', '--category', 'tool-quirk', '--confirm']);
    const out = runTrim(confirmArgs);
    expect(out).toContain('REMOVED 2 entries');
    const content = fs.readFileSync(path.join(hermesRoot, 'failures.md'), 'utf8');
    expect(content).not.toContain('quirk one');
    expect(content).toContain('failure one');
  });

  it('trim --project selects project64 failures and project-memory files', () => {
    const args = parseArgs(['trim', '--project', 'dbmover', '--json']);
    const json = JSON.parse(runTrim(args));
    const files = json.files.map((f: any) => f.file).sort();
    expect(files).toContain('pi-hermes-memory/failures.md');
    expect(files).toContain('projects-memory/dbmover/MEMORY.md');
  });

  it('trim --older-than reports undated entries separately', () => {
    const args = parseArgs(['trim', '--older-than', '30', '--json']);
    const json = JSON.parse(runTrim(args));
    expect(json.undated).toBeGreaterThanOrEqual(0);
  });

  it('trim --json --confirm applies the plan and reports the result', () => {
    const args = parseArgs(['trim', '--category', 'tool-quirk', '--json', '--confirm']);
    const json = JSON.parse(runTrim(args));
    expect(json.dryRun).toBe(false);
    expect(json.removed).toBe(2);
    expect(json.backupDir).toBeTruthy();
    const content = fs.readFileSync(path.join(hermesRoot, 'failures.md'), 'utf8');
    expect(content).not.toContain('quirk one');
    expect(content).toContain('failure one');
  });

  it('dedupe --json --confirm applies the plan and reports the result', () => {
    write(
      path.join(hermesRoot, 'failures.md'),
      [
        'identical duplicate content for dedupe test <!-- created=2026-01-01, last=2026-01-01 -->',
        'identical duplicate content for dedupe test <!-- created=2026-01-02, last=2026-01-02 -->',
      ].join('\n§\n') + '\n',
    );
    const args = parseArgs(['dedupe', '--json', '--confirm']);
    const json = JSON.parse(runDedupe(args));
    expect(json.dryRun).toBe(false);
    expect(json.removed).toBe(1);
    expect(json.backupDir).toBeTruthy();
    const content = fs.readFileSync(path.join(hermesRoot, 'failures.md'), 'utf8');
    expect(content.split('§')).toHaveLength(1);
  });

  it('rejects an out-of-range --remove ref instead of silently planning it', () => {
    const out = runDedupe(parseArgs(['dedupe', '--remove', 'MEMORY.md#99']));
    expect(out).toContain('no such entry');
  });

  it('trim --min-tokens filters by token cost', () => {
    const args = parseArgs(['trim', '--min-tokens', '100000', '--json']);
    const json = JSON.parse(runTrim(args));
    expect(json.total).toBe(0);
  });
});
