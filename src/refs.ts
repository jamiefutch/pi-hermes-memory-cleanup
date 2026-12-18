import os from 'node:os';
import path from 'node:path';

/**
 * Resolve the pi agent directory. Mirrors pi's `getAgentDir()` without importing
 * it (keeps `src/` dependency-free): `PI_CODING_AGENT_DIR` (with `~` expansion)
 * or `~/.pi/agent`.
 */
export function resolveAgentDir(): string {
  const env = process.env.PI_CODING_AGENT_DIR;
  if (env && env.trim().length > 0) {
    const raw = env.trim();
    if (raw === '~') return os.homedir();
    if (raw.startsWith('~/') || raw.startsWith('~\\')) {
      return path.join(os.homedir(), raw.slice(2));
    }
    return path.resolve(raw);
  }
  return path.join(os.homedir(), '.pi', 'agent');
}

/** Normalize a path to forward slashes for stable ref matching across platforms. */
export function normalizeRefPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * Turn an absolute path into an agent-dir-relative path (forward slashes).
 * Paths outside `baseDir` keep their `..` segments (callers that must stay
 * inside a directory, such as backups, sanitize separately).
 */
export function toRelPath(file: string, baseDir: string): string {
  return normalizeRefPath(path.relative(baseDir, file));
}

/**
 * Turn an absolute file path into an agent-dir-relative ref. With `index`,
 * appends `#<index>`.
 */
export function toRef(file: string, baseDir: string, index?: number): string {
  const rel = toRelPath(file, baseDir);
  return index === undefined ? rel : `${rel}#${index}`;
}

/** True when `child` is inside `baseDir` (or equal to it). */
export function isInsideDir(baseDir: string, child: string): boolean {
  const rel = path.relative(baseDir, child);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}
