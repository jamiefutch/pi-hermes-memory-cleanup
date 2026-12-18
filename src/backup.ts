import fs from 'node:fs';
import path from 'node:path';
import { isInsideDir, normalizeRefPath } from './refs.js';

export interface BackupManifestEntry {
  /** Path of the copy inside the backup directory (relative, forward slashes). */
  readonly backup: string;
  /** Original absolute path the copy came from. */
  readonly original: string;
}

export interface BackupManifest {
  readonly createdAt: string;
  readonly files: readonly BackupManifestEntry[];
}

/**
 * Backup-relative destination for a source path. Keeps the agent-dir-relative
 * layout (e.g. `projects-memory/dbmover/MEMORY.md`) so two `MEMORY.md` files
 * never overwrite each other. Paths outside `baseDir` are sanitized so they
 * can never escape the backup directory.
 */
export function backupRelativePath(file: string, baseDir: string): string {
  if (isInsideDir(baseDir, file)) {
    return normalizeRefPath(path.relative(baseDir, file));
  }
  const base = path.basename(file);
  const sanitized = normalizeRefPath(path.relative(baseDir, file))
    .split('/')
    .map((seg) => (seg === '..' ? '_up_' : seg.replace(/^[A-Za-z]:$/, '_drive_')))
    .join('/');
  return `_external/${sanitized || base}`;
}

/**
 * Copy files into `<backupRoot>/<ISO timestamp>/` before mutation, preserving
 * the agent-dir-relative path of each file and writing a `manifest.json`
 * mapping backup copy → original path. Returns the backup directory path, or
 * null if nothing was copied.
 */
export function backupFiles(
  paths: readonly string[],
  backupRoot: string,
  baseDir?: string,
): string | null {
  const existing = paths.filter((p) => fs.existsSync(p));
  if (existing.length === 0) return null;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(backupRoot, stamp);
  fs.mkdirSync(dir, { recursive: true });

  const base = baseDir ?? path.dirname(existing[0]);
  const manifestFiles: BackupManifestEntry[] = [];
  const used = new Set<string>();

  for (const p of existing) {
    let rel = backupRelativePath(p, base);
    // Last-resort disambiguation if two distinct sources map to the same rel.
    if (used.has(rel)) {
      const ext = path.extname(rel);
      const stem = rel.slice(0, rel.length - ext.length);
      let n = 1;
      while (used.has(`${stem}__${n}${ext}`)) n++;
      rel = `${stem}__${n}${ext}`;
    }
    used.add(rel);
    const dest = path.join(dir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(p, dest);
    manifestFiles.push({ backup: rel, original: p });
  }

  const manifest: BackupManifest = { createdAt: new Date().toISOString(), files: manifestFiles };
  fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return dir;
}

/** Default backup location: alongside the Hermes files, clearly namespaced. */
export function defaultBackupRoot(hermesRoot: string): string {
  return path.join(hermesRoot, '.cleanup-backups');
}
