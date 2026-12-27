/**
 * Git context capture utilities
 *
 * Captures current git state (branch, commit, changed files) for checkpoints
 */

import { spawnSync } from 'bun';
import type { GitContext } from './types';

/** Maximum number of files to include in git context */
export const MAX_GIT_FILES = 30;

/** Paths to exclude from git file lists */
const EXCLUDED_PREFIXES = ['.memories/'];

/** Run one git command asynchronously; null on any failure. */
async function runGit(args: string[], cwd?: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const proc = Bun.spawn(['git', ...args], {
      ...(cwd ? { cwd } : {}),
      ...(signal ? { signal } : {}),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'ignore'
    });
    const [output, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited
    ]);
    return exitCode === 0 ? output : null;
  } catch {
    return null;
  }
}

function extractNthFieldTail(entry: string, spaceCount: number): string | undefined {
  let index = -1;
  for (let i = 0; i < spaceCount; i++) {
    index = entry.indexOf(' ', index + 1);
    if (index === -1) return undefined;
  }
  return entry.slice(index + 1);
}

function isExcludedPath(filePath: string): boolean {
  return EXCLUDED_PREFIXES.some(
    prefix => filePath.startsWith(prefix) || filePath.includes(`/${prefix}`)
  );
}

/**
 * Parse NUL-delimited `git status --porcelain=v2 --branch -z --untracked-files=all`
 * output into GitContext (branch, short commit, and up to MAX_GIT_FILES changed paths).
 */
export function parseGitStatusPorcelainV2(raw: string): GitContext {
  let branch: string | undefined;
  let commit: string | undefined;
  const filesSet = new Set<string>();

  const tokens = raw.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;

    if (entry.startsWith('# branch.oid ')) {
      const oid = entry.slice('# branch.oid '.length).trim();
      if (oid && oid !== '(initial)') {
        commit = oid.slice(0, 7);
      }
      continue;
    }

    if (entry.startsWith('# branch.head ')) {
      const head = entry.slice('# branch.head '.length).trim();
      if (head) {
        branch = head === '(detached)' ? 'HEAD' : head;
      }
      continue;
    }

    let filePath: string | undefined;
    if (entry.startsWith('1 ')) {
      filePath = extractNthFieldTail(entry, 8);
    } else if (entry.startsWith('2 ')) {
      filePath = extractNthFieldTail(entry, 9);
      // Renamed/copied records emit a second NUL-delimited token for origPath; skip it.
      i += 1;
    } else if (entry.startsWith('u ')) {
      filePath = extractNthFieldTail(entry, 10);
    } else if (entry.startsWith('? ')) {
      filePath = entry.slice(2);
    }

    if (filePath && !isExcludedPath(filePath)) {
      filesSet.add(filePath);
    }
  }

  const sorted = Array.from(filesSet).sort();
  const files = sorted.length > 0 ? sorted.slice(0, MAX_GIT_FILES) : undefined;

  const context: GitContext = {};
  if (branch) context.branch = branch;
  if (commit) context.commit = commit;
  if (files) context.files = files;
  return context;
}

/**
 * Parse NUL-delimited `git config --get-regexp -z '^user\.(name|email)$'` output.
 * Later entries override earlier ones (matching `git config` scope precedence).
 */
export function parseGitIdentityOutput(raw: string): { name?: string; email?: string } {
  const identity: { name?: string; email?: string } = {};
  for (const entry of raw.split('\0')) {
    if (!entry) continue;
    const newlineIndex = entry.indexOf('\n');
    if (newlineIndex === -1) continue;
    const key = entry.slice(0, newlineIndex).trim().toLowerCase();
    const value = entry.slice(newlineIndex + 1).trim();
    if (!value) continue;
    if (key === 'user.name') identity.name = value;
    else if (key === 'user.email') identity.email = value;
  }
  return identity;
}

/**
 * Get current git context (branch, commit, changed files)
 * Returns undefined values if not in a git repository
 *
 * Uses a single `git status --porcelain=v2 --branch -z --untracked-files=all`
 * invocation so checkpoint saves pay only one subprocess spawn instead of five.
 *
 * @param cwd - Optional working directory for git commands (defaults to process.cwd())
 */
export async function getGitContext(cwd?: string): Promise<GitContext> {
  // --no-optional-locks prevents `git status` from taking .git/index.lock while
  // concurrent git commands run; --no-ahead-behind skips upstream commit walking.
  const statusOut = await runGit(
    ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '--no-ahead-behind', '-z', '--untracked-files=all'],
    cwd
  );
  if (statusOut === null) {
    return {};
  }
  return parseGitStatusPorcelainV2(statusOut);
}

/**
 * Read the configured git identity (user.name / user.email) at the given
 * directory. Missing config or any git failure yields an empty result.
 *
 * @param cwd - Working directory for git commands (defaults to process.cwd())
 */
export async function getGitIdentity(cwd?: string): Promise<{ name?: string; email?: string }> {
  const configOut = await runGit(['config', '--get-regexp', '-z', '^user\\.(name|email)$'], cwd);
  if (configOut === null) {
    return {};
  }
  return parseGitIdentityOutput(configOut);
}

/** List the paths of all usable worktrees of the repository at `cwd`; empty on any git failure. */
export async function listWorktreePaths(cwd: string, signal?: AbortSignal): Promise<string[]> {
  const output = await runGit(['worktree', 'list', '--porcelain'], cwd, signal);
  if (output === null) return [];
  return output
    .split(/\r?\n\r?\n/)
    .map(entry => entry.split(/\r?\n/))
    .filter(lines => !lines.some(line => line === 'bare' || /^prunable\b/.test(line)))
    .flatMap(lines => lines[0]?.startsWith('worktree ') ? [lines[0].slice('worktree '.length)] : []);
}

/**
 * Check if current directory is in a git repository
 */
export function isGitRepository(): boolean {
  try {
    const result = spawnSync(['git', 'rev-parse', '--git-dir'], {
      stdio: ['ignore', 'pipe', 'ignore']
    });
    return result.success;
  } catch {
    return false;
  }
}
