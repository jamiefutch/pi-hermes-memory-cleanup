import fs from 'node:fs';
import path from 'node:path';

export type MemoryTarget = 'memory' | 'user' | 'failure' | 'project';

export interface MemoryEntry {
  readonly file: string;
  readonly index: number;
  readonly text: string;
  readonly created: string | null;
  readonly last: string | null;
  readonly bytes: number;
  readonly estTokens: number;
  /** Leading `[tag] ` on the entry text, e.g. `tool-quirk`; null when untagged. */
  readonly category: string | null;
  /** Decoded `project64=` scope, or the parent dir for project-memory files. */
  readonly project: string | null;
  /** Which Hermes memory kind the file is. */
  readonly target: MemoryTarget;
}

const SEPARATOR = '§';
/**
 * Metadata comment. Explicitly allows the optional trailing `project64=`
 * field — the previous regex silently failed to match any comment carrying it,
 * which nulled `created`/`last` for every project-scoped entry.
 */
const META_RE =
  /<!--\s*created=([^\s,]+)(?:,\s*last=([^\s,]+?))?(?:,\s*project64=([A-Za-z0-9_-]+))?\s*-->/;
const CATEGORY_RE = /^\[([a-z-]+)\]\s/;

/** Rough token estimate: ~4 chars per token for English prose. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Decode a `project64=<base64url>` scope. Defensive: malformed/undecodable
 * input falls back to the raw tag (never throws); empty input yields null.
 */
export function decodeProject64(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const value = raw.trim();
  if (value.length === 0) return null;
  try {
    const decoded = Buffer.from(value, 'base64url').toString('utf8');
    if (decoded.length === 0) return value;
    // Reject binary garbage: project names are printable text.
    if (!/^[\x20-\x7E]+$/.test(decoded)) return value;
    return decoded;
  } catch {
    return value;
  }
}

function parseMeta(text: string): {
  created: string | null;
  last: string | null;
  project: string | null;
} {
  const m = text.match(META_RE);
  return {
    created: m?.[1] ?? null,
    last: m?.[2] ?? null,
    project: decodeProject64(m?.[3] ?? null),
  };
}

function parseCategory(text: string): string | null {
  const m = text.match(CATEGORY_RE);
  return m ? m[1] : null;
}

/**
 * Derive the memory target from the file path. Project-memory files share the
 * basename `MEMORY.md`, so a `projects-memory/` path segment must be checked
 * before the basename.
 */
export function targetOfFile(file: string): MemoryTarget {
  const normalized = file.replace(/\\/g, '/');
  if (/(^|\/)projects-memory\//.test(normalized)) return 'project';
  const base = path.basename(normalized);
  if (base === 'failures.md') return 'failure';
  if (base === 'USER.md') return 'user';
  return 'memory';
}

/** Parse a Hermes markdown memory file into entries split on `§` lines. */
export function parseMemoryMarkdown(content: string, file: string): MemoryEntry[] {
  const target = targetOfFile(file);
  return content
    .split(/^\s*§\s*$/m)
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.length > 0)
    .map((text, index) => {
      const meta = parseMeta(text);
      const project =
        meta.project ?? (target === 'project' ? path.basename(path.dirname(file)) : null);
      return {
        file,
        index,
        text,
        created: meta.created,
        last: meta.last,
        bytes: Buffer.byteLength(text, 'utf8'),
        estTokens: estimateTokens(text),
        category: parseCategory(text),
        project,
        target,
      };
    });
}

export function parseMemoryFile(filePath: string): MemoryEntry[] {
  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }
  return parseMemoryMarkdown(content, filePath);
}

export interface ParsedMemoryFiles {
  readonly entries: readonly MemoryEntry[];
  readonly perFile: Readonly<Record<string, { count: number; bytes: number; estTokens: number }>>;
}

/** Parse the standard Hermes markdown files discovered by listHermesFiles. */
export function parseHermesFiles(files: readonly string[]): ParsedMemoryFiles {
  const entries: MemoryEntry[] = [];
  const perFile: Record<string, { count: number; bytes: number; estTokens: number }> = {};

  for (const file of files) {
    const parsed = parseMemoryFile(file);
    entries.push(...parsed);
    if (parsed.length > 0) {
      perFile[file] = {
        count: parsed.length,
        bytes: parsed.reduce((s, e) => s + e.bytes, 0),
        estTokens: parsed.reduce((s, e) => s + e.estTokens, 0),
      };
    }
  }

  return { entries, perFile };
}
