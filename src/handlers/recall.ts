/**
 * Recall tool handler
 */

import { stat } from 'fs/promises';
import { isAbsolute, relative, sep } from 'path';
import { formatActorLine } from '../checkpoints.js';
import { recall as recallFunc, STALE_AFTER_DAYS } from '../recall.js';
import { getMemoriesDir, resolveWorkspace } from '../workspace.js';
import { getFishEmoji } from '../emoji.js';
import type { Brief, BriefRefreshNotice, Checkpoint, RecallArgs, RecallResult, StaleBriefNotice, WorktreeHint } from '../types.js';

/**
 * Char cap for the checkpoints section in full mode (~5k tokens). Full-mode
 * descriptions are uncapped per checkpoint, so a high limit could otherwise
 * put tens of thousands of tokens into one tool response.
 */
const FULL_MODE_CHAR_BUDGET = 20_000;

const MAX_UNREADABLE_PATHS = 3;

/**
 * Safely convert a value to an array for display.
 * Stored data may have arrays serialized as JSON strings.
 */
function safeArray(value: unknown): string[] | undefined {
  if (value == null) return undefined;
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* not JSON */ }
    return [value]; // single string tag
  }
  return undefined;
}

/**
 * Resolve the effective workspace path, handling the 'all' special case
 */
async function resolveWorkspacePath(workspace?: string): Promise<string> {
  if (workspace === 'all') return '(cross-project)';
  return await resolveWorkspace(workspace);
}

function formatCheckpointFilePath(filePath: string, workspacePath?: string): string {
  if (workspacePath && workspacePath !== '(cross-project)') {
    const rel = relative(workspacePath, filePath);
    if (rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
      return rel.replace(/\\/g, '/');
    }
  }
  return filePath.replace(/\\/g, '/');
}

function nextStepLabel(step: { timestamp: string; newerSinceNext?: number; outsideBrief?: boolean }): string {
  const newer = step.newerSinceNext ?? 0;
  if (newer > 0) {
    return `Earlier next step (${newer} newer checkpoint${newer === 1 ? '' : 's'} since this next step, verify first)`;
  }
  const stale = Date.now() - Date.parse(step.timestamp) > STALE_AFTER_DAYS * 86_400_000;
  if (stale) return 'Stale next step (verify first)';
  return step.outsideBrief ? 'Next (outside the active brief)' : 'Next';
}

/**
 * Format a single checkpoint as a markdown section
 */
function formatCheckpoint(
  checkpoint: Checkpoint & { workspace?: string },
  fullMode = false,
  workspacePath?: string
): string {
  const lines: string[] = [];

  // H3 header: ### 2026-02-16 15:30 checkpoint_abc12345
  const ts = checkpoint.timestamp;
  const dateTime = ts.replace('T', ' ').replace(/:\d{2}(\.\d+)?Z$/, '');
  lines.push(`### ${dateTime} ${checkpoint.id}`);
  if (fullMode && checkpoint.filePath) {
    lines.push(`File: ${formatCheckpointFilePath(checkpoint.filePath, workspacePath)}`);
  }
  if (checkpoint.supersededBy?.length) lines.push(`Superseded by: ${checkpoint.supersededBy.join(', ')}`);
  if (checkpoint.supersedes?.length) lines.push(`Supersedes: ${checkpoint.supersedes.join(', ')}`);
  if (checkpoint.match) lines.push(`Match (${checkpoint.match.field}): ${checkpoint.match.passage}`);
  if (checkpoint.next) {
    const label = checkpoint.supersededBy?.length ? 'Historical next' : nextStepLabel(checkpoint);
    lines.push(`${label}: ${checkpoint.next}`);
  }

  const tags = safeArray(checkpoint.tags);
  if (tags && tags.length > 0) {
    lines.push(`Tags: ${tags.join(', ')}`);
  }

  const briefId = checkpoint.briefId ?? checkpoint.planId;
  if (briefId) {
    lines.push(`Brief: ${briefId}`);
  }

  if (checkpoint.type) {
    lines.push(`Type: ${checkpoint.type}`);
  }

  if (checkpoint.context) {
    lines.push(`Context: ${checkpoint.context}`);
  }

  if (checkpoint.decision) {
    lines.push(`Decision: ${checkpoint.decision}`);
  }

  const alternatives = safeArray(checkpoint.alternatives);
  if (alternatives && alternatives.length > 0) {
    lines.push(`Alternatives: ${alternatives.join(', ')}`);
  }

  const evidence = safeArray(checkpoint.evidence);
  if (evidence && evidence.length > 0) {
    lines.push(`Evidence: ${evidence.join(', ')}`);
  }

  if (checkpoint.impact) {
    lines.push(`Impact: ${checkpoint.impact}`);
  }

  const symbols = safeArray(checkpoint.symbols);
  if (symbols && symbols.length > 0) {
    lines.push(`Symbols: ${symbols.join(', ')}`);
  }

  const unknowns = safeArray(checkpoint.unknowns);
  if (unknowns && unknowns.length > 0) {
    lines.push(`Unknowns: ${unknowns.join(', ')}`);
  }

  if (typeof checkpoint.confidence === 'number') {
    lines.push(`Confidence: ${checkpoint.confidence}/5`);
  }

  if (checkpoint.workspace) {
    lines.push(`Workspace: ${checkpoint.workspace}`);
  }

  if (checkpoint.git) {
    const gitParts: string[] = [];
    if (checkpoint.git.branch) gitParts.push(`branch: ${checkpoint.git.branch}`);
    if (checkpoint.git.commit) gitParts.push(`commit: ${checkpoint.git.commit}`);
    if (checkpoint.git.worktree) gitParts.push(`worktree: ${checkpoint.git.worktree}`);
    if (gitParts.length > 0) lines.push(`Git: ${gitParts.join(', ')}`);
    const files = safeArray(checkpoint.git.files);
    if (files && files.length > 0) {
      lines.push(`Files: ${files.join(', ')}`);
    }
  }

  if (checkpoint.actor) {
    const actorLine = formatActorLine(checkpoint.actor);
    if (actorLine) {
      lines.push(actorLine);
    }
  }

  lines.push(checkpoint.description);

  return lines.join('\n');
}

/**
 * Format active brief as a markdown section
 */
function formatActiveBrief(brief: Brief): string {
  const lines: string[] = [];
  lines.push(`## Active Brief: ${brief.title} (${brief.status})`);
  lines.push(`ID: ${brief.id}`);
  lines.push(`Updated: ${brief.updated}`);
  const briefTags = safeArray(brief.tags);
  if (briefTags && briefTags.length > 0) {
    lines.push(`Tags: ${briefTags.join(', ')}`);
  }
  lines.push('');
  lines.push(brief.content);
  return lines.join('\n');
}

function formatBriefRefreshNotice(notice: BriefRefreshNotice): string {
  return `⚠️ Active brief not updated in ${notice.daysSinceUpdated}d — still the direction? Update it to reaffirm, or complete/archive it.`;
}

/**
 * Format the one-line, action-oriented nudge shown in place of a stale brief.
 */
function formatStaleBriefNotice(notice: StaleBriefNotice): string {
  const gist = notice.snippet ? ` Gist: ${notice.snippet}` : '';
  // Beyond the scan window the exact checkpoint-activity age is unverified —
  // claim only the lower bound the scan actually proved.
  const age = notice.daysSinceActivity > notice.scanWindowDays
    ? `${notice.scanWindowDays}d+`
    : `${notice.daysSinceActivity}d`;
  return `⚠️ Active brief "${notice.title}" untouched ${age} (ID: ${notice.id}) — complete or archive it, or update it if it's still the direction.${gist}`;
}

function formatUnreadableNotice(paths: string[], workspacePath: string): string {
  const shown = paths.slice(0, MAX_UNREADABLE_PATHS).map(path => formatCheckpointFilePath(path, workspacePath));
  const hidden = paths.length - shown.length;
  const files = paths.length === 1 ? 'file' : 'files';
  return `⚠️ ${paths.length} checkpoint ${files} could not be read: ${shown.join(', ')}${hidden > 0 ? ` and ${hidden} more` : ''}. Fix the front matter, or move files that are not checkpoints.`;
}

function formatWorktreeHint({ path, count, otherWorktrees }: WorktreeHint): string {
  const missing = `${count} checkpoint${count === 1 ? '' : 's'} in worktree ${path} ${count === 1 ? 'is' : 'are'} not in this checkout`;
  const others = otherWorktrees === 0
    ? ''
    : otherWorktrees === 1 ? '; 1 other worktree also has some' : `; ${otherWorktrees} other worktrees also have some`;
  return `${missing}${others}. To read them, pass that path as workspace.`;
}

type RecallDependency = (args: RecallArgs) => Promise<RecallResult>;

/**
 * Handle recall tool calls
 */
export async function handleRecall(
  args: RecallArgs,
  recallDependency: RecallDependency = recallFunc
) {
  const resolvedPath = await resolveWorkspacePath(args.workspace);
  const result = await recallDependency(
    args.workspace === 'all' ? args : { ...args, workspace: resolvedPath }
  );

  // Capture diagnostic info (skip extra stat when recall already proved .memories/ exists)
  const memoriesDir = resolvedPath !== '(cross-project)' ? getMemoriesDir(resolvedPath) : null;
  let memoriesExists = Boolean(
    result.checkpoints.length > 0 || result.activeBrief || result.staleBrief
  );
  if (memoriesDir && !memoriesExists) {
    try {
      const stats = await stat(memoriesDir);
      memoriesExists = stats.isDirectory();
    } catch {
      // doesn't exist
    }
  }

  // Build readable markdown response
  const count = result.checkpoints.length;
  const activeBrief = result.activeBrief;
  const staleBrief = result.staleBrief;
  const briefText = activeBrief
    ? ' + active brief'
    : staleBrief
      ? ' + stale brief notice'
      : '';
  const fish = getFishEmoji();

  const lines: string[] = [];

  // Header line
  if (result.briefOnly) {
    const noBriefText = args.workspace === 'all' ? ', cross-project recall has no brief' : ', no active brief';
    lines.push(`${fish} Checkpoints not read (limit 0)${briefText || noBriefText}`);
  } else if (count === 0) {
    lines.push(`${fish} No checkpoints found${briefText}`);
  } else {
    lines.push(`${fish} Recalled ${count} checkpoint${count === 1 ? '' : 's'}${briefText}`);
  }

  // Diagnostics
  lines.push(`Workspace: ${resolvedPath}`);
  if (args.resume) {
    lines.push('## Resume');
    lines.push('Verify recorded next steps, open questions and approvals against current evidence before acting.');
  }
  if (memoriesDir) {
    lines.push(`Memories: ${memoriesDir} (${memoriesExists ? 'found' : 'not found'})`);
  }

  if (result.unreadable?.length) {
    lines.push(formatUnreadableNotice(result.unreadable, resolvedPath));
  }

  if (result.worktreeHint) {
    lines.push(formatWorktreeHint(result.worktreeHint));
  }

  // Active brief section (or stale-brief nudge in its place)
  if (activeBrief) {
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push(formatActiveBrief(activeBrief));
    if (result.briefRefresh) {
      lines.push('');
      lines.push(formatBriefRefreshNotice(result.briefRefresh));
    }
  } else if (staleBrief) {
    lines.push('');
    lines.push(formatStaleBriefNotice(staleBrief));
  }

  // Workspace summaries for cross-project recall
  if (result.workspaces && result.workspaces.length > 0) {
    lines.push('');
    lines.push('## Workspaces');
    for (const ws of result.workspaces) {
      const line = `- **${ws.name}** (${ws.path}): ${ws.checkpointCount} checkpoints${ws.lastActivity ? `, last: ${ws.lastActivity}` : ''}`;
      lines.push(line);
    }
  }

  // Checkpoints section. Full mode is uncapped per checkpoint, so the section
  // gets a char budget — a single tool response must not flood the caller's
  // context window. At least one checkpoint always renders.
  let shown = 0;
  if (count > 0) {
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push('## Checkpoints');
    lines.push('');

    const fullMode = Boolean(args.full);
    let used = 0;
    for (const checkpoint of result.checkpoints) {
      let block = formatCheckpoint(checkpoint, fullMode, resolvedPath);
      if (fullMode && shown === 0 && block.length > FULL_MODE_CHAR_BUDGET) {
        // A restriction at the end of the action must survive the description budget.
        const action = checkpoint.next ? block.indexOf(checkpoint.next) + checkpoint.next.length : 0;
        block = `${block.slice(0, Math.max(action, FULL_MODE_CHAR_BUDGET))}\n… (checkpoint truncated to fit the full-mode budget — read the checkpoint file for the full text)`;
      }
      if (fullMode && shown > 0 && used + block.length > FULL_MODE_CHAR_BUDGET) {
        break;
      }
      lines.push(block);
      lines.push('');
      used += block.length;
      shown += 1;
    }
  }
  const { openNext } = result;
  if (openNext && !result.checkpoints.slice(0, shown).some(c => c.id === openNext.id)) {
    const { id, timestamp, next, newerCount } = openNext;
    lines.push(`${nextStepLabel({ timestamp, newerSinceNext: newerCount })}, from ${id}: ${next}`);
  }
  const offset = args.offset ?? 0;
  const total = result.total ?? count;
  if (!result.briefOnly && (shown < total || offset > 0)) {
    const more = offset + shown < total ? `. Continue with offset: ${offset + shown}` : '';
    lines.push(`(${shown < count ? 'output truncated: ' : ''}showing ${shown} of ${total} checkpoints${more})`);
  }

  return {
    content: [
      {
        type: 'text' as const,
        text: lines.join('\n').trimEnd()
      }
    ]
  };
}
