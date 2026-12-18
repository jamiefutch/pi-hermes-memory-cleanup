import fs from 'node:fs';
import path from 'node:path';
import { resolveAgentDir } from './refs.js';

export interface HermesPathInfo {
  readonly root: string;
  readonly memoryMd: string;
  readonly userMd: string;
  readonly failuresMd: string;
  readonly memoryDb: string;
  readonly sessionsDb: string;
  readonly recoveryFiles: readonly string[];
  readonly retiredFiles: readonly string[];
  /** `projects-memory/<project>/MEMORY.md` files (siblings of the Hermes root). */
  readonly projectMemoryFiles: readonly string[];
}

export function getHermesRoot(agentDir = resolveAgentDir()): string {
  return path.join(agentDir, 'pi-hermes-memory');
}

/** Discover `projects-memory/<project>/MEMORY.md` under the agent dir. */
export function listProjectMemoryFiles(agentDir: string): string[] {
  const projectsRoot = path.join(agentDir, 'projects-memory');
  let projectDirs: string[];
  try {
    projectDirs = fs.readdirSync(projectsRoot);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const name of projectDirs.sort()) {
    const candidate = path.join(projectsRoot, name, 'MEMORY.md');
    try {
      if (fs.statSync(candidate).isFile()) files.push(candidate);
    } catch {
      // no MEMORY.md for this project — skip
    }
  }
  return files;
}

export function listHermesFiles(root = getHermesRoot(), agentDir = path.dirname(root)): HermesPathInfo {
  // Discovered before the early return so a machine with projects-memory/ but
  // no pi-hermes-memory/ still yields project files.
  const projectMemoryFiles = listProjectMemoryFiles(agentDir);

  if (!fs.existsSync(root)) {
    return {
      root,
      memoryMd: path.join(root, 'MEMORY.md'),
      userMd: path.join(root, 'USER.md'),
      failuresMd: path.join(root, 'failures.md'),
      memoryDb: path.join(root, 'memory.db'),
      sessionsDb: path.join(root, 'sessions.db'),
      recoveryFiles: [],
      retiredFiles: [],
      projectMemoryFiles,
    };
  }

  const entries = fs.readdirSync(root);

  return {
    root,
    memoryMd: path.join(root, 'MEMORY.md'),
    userMd: path.join(root, 'USER.md'),
    failuresMd: path.join(root, 'failures.md'),
    memoryDb: path.join(root, 'memory.db'),
    sessionsDb: path.join(root, 'sessions.db'),
    recoveryFiles: entries
      .filter((f) => f.includes('recovery'))
      .map((f) => path.join(root, f)),
    retiredFiles: entries
      .filter((f) => f.includes('retired'))
      .map((f) => path.join(root, f)),
    projectMemoryFiles,
  };
}

/** Union of the global Hermes markdown files and every project memory file. */
export function listAllMemoryFiles(files: HermesPathInfo): string[] {
  return [files.memoryMd, files.userMd, files.failuresMd, ...files.projectMemoryFiles];
}

export function fileSizeBytes(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

export function totalSizeBytes(paths: readonly string[]): number {
  return paths.reduce((sum, p) => sum + fileSizeBytes(p), 0);
}

export interface MemoryStats {
  readonly activeFiles: {
    memoryMd: number;
    userMd: number;
    failuresMd: number;
  };
  readonly recoveryFiles: {
    count: number;
    bytes: number;
  };
  readonly retiredFiles: {
    count: number;
    bytes: number;
  };
  readonly databases: {
    memoryDb: number;
    sessionsDb: number;
  };
}

export function analyzeHermesStorage(root = getHermesRoot()): MemoryStats {
  const files = listHermesFiles(root);

  return {
    activeFiles: {
      memoryMd: fileSizeBytes(files.memoryMd),
      userMd: fileSizeBytes(files.userMd),
      failuresMd: fileSizeBytes(files.failuresMd),
    },
    recoveryFiles: {
      count: files.recoveryFiles.length,
      bytes: totalSizeBytes(files.recoveryFiles),
    },
    retiredFiles: {
      count: files.retiredFiles.length,
      bytes: totalSizeBytes(files.retiredFiles),
    },
    databases: {
      memoryDb: fileSizeBytes(files.memoryDb),
      sessionsDb: fileSizeBytes(files.sessionsDb),
    },
  };
}
