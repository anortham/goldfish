/**
 * Hint about checkpoints that exist only in a sibling git worktree.
 *
 * Each worktree keeps its own memory store. This module compares file names
 * and never opens a checkpoint of another store: the caller must pass that
 * worktree as `workspace` to read it.
 */

import { readdir, realpath, stat } from 'fs/promises';
import { join, normalize } from 'path';
import { listWorktreePaths } from './git';
import type { WorktreeHint } from './types';
import { getMemoriesDir, resolveWorkspace } from './workspace';

const MAX_WORKTREES = 30;
const MAX_DATE_DIRS = 30;
const TIME_LIMIT_MS = 500;

const DATE_DIR = /^\d{4}-\d{2}-\d{2}$/;

interface MissingCheckpoints {
  path: string;
  count: number;
  newest: string;
}

async function listNames(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

async function findMissing(
  sibling: string,
  currentFiles: (date: string) => Promise<Set<string>>
): Promise<MissingCheckpoints | undefined> {
  const dates = (await listNames(getMemoriesDir(sibling)))
    .filter(name => DATE_DIR.test(name))
    .sort()
    .slice(-MAX_DATE_DIRS);

  const missing = (await Promise.all(dates.map(async date => {
    const [files, known] = await Promise.all([
      listNames(join(getMemoriesDir(sibling), date)),
      currentFiles(date)
    ]);
    return files.filter(file => file.endsWith('.md') && !known.has(file)).map(file => `${date}/${file}`);
  }))).flat().sort();

  const newest = missing.at(-1);
  return newest ? { path: sibling, count: missing.length, newest } : undefined;
}

async function resolveSibling(path: string, currentRealPath: string): Promise<string[]> {
  try {
    const sibling = normalize(await resolveWorkspace(path));
    return await realpath(sibling) === currentRealPath ? [] : [sibling];
  } catch {
    return [];
  }
}

async function searchSiblings(workspace: string, signal: AbortSignal): Promise<WorktreeHint | undefined> {
  await stat(join(workspace, '.git'));
  const currentRealPath = await realpath(workspace);
  const paths = (await listWorktreePaths(workspace, signal)).slice(0, MAX_WORKTREES);
  if (paths.length < 2) return undefined;

  const knownFiles = new Map<string, Promise<Set<string>>>();
  const currentFiles = (date: string) => {
    let files = knownFiles.get(date);
    if (!files) {
      files = listNames(join(getMemoriesDir(workspace), date)).then(names => new Set(names));
      knownFiles.set(date, files);
    }
    return files;
  };

  const siblings = (await Promise.all(paths.map(path => resolveSibling(path, currentRealPath)))).flat();
  const found = (await Promise.all(siblings.map(sibling => findMissing(sibling, currentFiles))))
    .filter((missing): missing is MissingCheckpoints => missing !== undefined)
    .sort((a, b) => (a.newest < b.newest ? 1 : -1));

  const [newest] = found;
  return newest ? { path: newest.path, count: newest.count, otherWorktrees: found.length - 1 } : undefined;
}

/**
 * Find the sibling worktree with the newest checkpoint that this checkout does
 * not have. Any failure, or passing the time limit, means no hint.
 */
export async function findSiblingWorktreeCheckpoints(
  workspace: string,
  timeLimitMs = TIME_LIMIT_MS
): Promise<WorktreeHint | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeLimit = new Promise<undefined>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(undefined);
    }, timeLimitMs);
  });
  try {
    return await Promise.race([
      searchSiblings(workspace, controller.signal).catch(() => undefined),
      timeLimit
    ]);
  } finally {
    clearTimeout(timer);
  }
}
