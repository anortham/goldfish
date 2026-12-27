/**
 * Checkpoint tool handler
 */

import { readFile, realpath } from 'fs/promises';
import { isAbsolute, join, relative, sep } from 'path';
import { formatActorLine, saveCheckpointWithMeta } from '../checkpoints.js';
import { getFishEmoji } from '../emoji.js';
import type { CheckpointArgs, CheckpointInput, ObservedActor } from '../types.js';
import { assertProjectWorkspace, resolveWorkspace } from '../workspace.js';

/**
 * Nudge threshold: days without a brief text update before the checkpoint
 * response asks whether the active brief is still the direction. Half of
 * recall's BRIEF_REFRESH_DAYS so drift is caught at the engaged moment
 * (saving work) before recall ever has to warn about it.
 */
const BRIEF_UPDATE_NUDGE_DAYS = 7;

const OPEN_NEXT_MAX_LENGTH = 120;

/**
 * Coerce a value that may be a JSON string into an array.
 * MCP tool args can arrive as JSON strings instead of parsed arrays.
 */
function coerceArray(value: unknown): string[] | undefined {
  if (value == null) return undefined;
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* not JSON, ignore */ }
  }
  return undefined;
}

/**
 * Read a checkpoint description from a file so large writeups skip
 * tool-call JSON entirely (hosts reject unescaped `\` and control
 * characters before the server ever sees the call).
 */
async function readDescriptionFile(path: string, workspace: string): Promise<string> {
  const resolved = isAbsolute(path)
    ? path
    : join(workspace, path.split('\\').join('/'));

  let workspaceRealPath: string;
  let descriptionRealPath: string;
  try {
    [workspaceRealPath, descriptionRealPath] = await Promise.all([
      realpath(workspace),
      realpath(resolved)
    ]);
  } catch {
    throw new Error(`Could not read description_file: ${resolved}`);
  }

  const pathFromWorkspace = relative(workspaceRealPath, descriptionRealPath);
  if (
    pathFromWorkspace === '..' ||
    pathFromWorkspace.startsWith(`..${sep}`) ||
    isAbsolute(pathFromWorkspace)
  ) {
    throw new Error('description_file must resolve inside workspace');
  }

  let content: string;
  try {
    content = await readFile(descriptionRealPath, 'utf-8');
  } catch {
    throw new Error(`Could not read description_file: ${resolved}`);
  }

  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error(`description_file is empty: ${resolved}`);
  }
  return trimmed;
}

function shortenLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > OPEN_NEXT_MAX_LENGTH ? `${line.slice(0, OPEN_NEXT_MAX_LENGTH - 1)}…` : line;
}

/**
 * Handle checkpoint tool calls
 */
export async function handleCheckpoint(args: CheckpointArgs, observed?: ObservedActor) {
  const {
    description,
    workspace,
    type,
    context,
    decision,
    impact,
    next,
    confidence
  } = args;

  // Coerce array params that may arrive as JSON strings from MCP
  const tags = coerceArray(args.tags);
  const alternatives = coerceArray(args.alternatives);
  const evidence = coerceArray(args.evidence);
  const symbols = coerceArray(args.symbols);
  const unknowns = coerceArray(args.unknowns);
  const supersedes = coerceArray(args.supersedes);
  if (args.supersedes !== undefined && !supersedes) {
    throw new Error('supersedes must be an array of checkpoint IDs');
  }

  const descriptionFile = args.description_file;
  if (description && descriptionFile) {
    throw new Error('Provide description or description_file, not both');
  }
  if (!description && !descriptionFile) {
    throw new Error('Description is required: pass description or description_file');
  }

  assertProjectWorkspace(workspace, 'checkpoint writes');
  const ws = await resolveWorkspace(workspace);

  const resolvedDescription = descriptionFile
    ? await readDescriptionFile(descriptionFile, ws)
    : description!;

  if (confidence !== undefined) {
    const parsed = Number(confidence);
    if (!Number.isFinite(parsed) || Math.round(parsed) < 1 || Math.round(parsed) > 5) {
      throw new Error('confidence must be a number between 1 and 5');
    }
  }

  const checkpointInput: CheckpointInput = {
    description: resolvedDescription,
    ...(tags ? { tags } : {}),
    ...(type ? { type } : {}),
    ...(context ? { context } : {}),
    ...(decision ? { decision } : {}),
    ...(alternatives ? { alternatives } : {}),
    ...(impact ? { impact } : {}),
    ...(evidence ? { evidence } : {}),
    ...(symbols ? { symbols } : {}),
    ...(supersedes ? { supersedes } : {}),
    ...(next ? { next } : {}),
    ...(confidence !== undefined ? { confidence: Number(confidence) } : {}),
    ...(unknowns ? { unknowns } : {}),
    workspace: ws
  };

  const { checkpoint, activeBrief, openNext } = await saveCheckpointWithMeta(checkpointInput, observed);

  // Build readable markdown response
  const MAX_FILES = 10;
  const git = checkpoint.git;
  const lines: string[] = [];

  lines.push(`${getFishEmoji()} Checkpoint saved: ${checkpoint.id}`);
  if (checkpoint.filePath) {
    lines.push(`Saved: ${checkpoint.filePath} — include this file in your git commit.`);
  }
  lines.push(`Time: ${checkpoint.timestamp}`);
  if (checkpoint.supersedes) {
    lines.push(`Supersedes: ${checkpoint.supersedes.join(', ')}`);
  }

  if (git?.branch || git?.commit) {
    const branch = git.branch || '?';
    const commit = git.commit || '?';
    lines.push(`Branch: ${branch} @ ${commit}`);
  }

  if (checkpoint.actor) {
    const actorLine = formatActorLine(checkpoint.actor);
    if (actorLine) {
      lines.push(actorLine);
    }
  }

  if (tags && tags.length > 0) {
    lines.push(`Tags: ${tags.join(', ')}`);
  }

  const briefId = checkpoint.briefId ?? checkpoint.planId;
  if (briefId) {
    lines.push(`Brief: ${briefId}`);
  }

  if (openNext) {
    lines.push(
      `Open next step from ${openNext.id}: "${shortenLine(openNext.next)}". If this work finished it, pass supersedes: ["${openNext.id}"] in your next save.`
    );
  }

  // Quality nudges based on checkpoint type
  const nudges: string[] = [];

  if (activeBrief) {
    const updatedAt = activeBrief.updated ?? activeBrief.created;
    const daysSinceUpdated = Math.floor((Date.now() - new Date(updatedAt).getTime()) / 86_400_000);
    if (daysSinceUpdated >= BRIEF_UPDATE_NUDGE_DAYS) {
      nudges.push(
        `💡 Active brief "${activeBrief.title}" not updated in ${daysSinceUpdated}d — still the direction? Update or complete it.`
      );
    }
  }
  if (type === 'decision') {
    const missing: string[] = [];
    if (!decision) missing.push('decision');
    if (!alternatives || alternatives.length === 0) missing.push('alternatives');
    if (missing.length > 0) {
      nudges.push(`💡 Decision checkpoint — consider adding: ${missing.join(', ')}`);
    }
  } else if (type === 'incident') {
    const missing: string[] = [];
    if (!context) missing.push('context');
    if (!evidence || evidence.length === 0) missing.push('evidence');
    if (missing.length > 0) {
      nudges.push(`💡 Incident checkpoint — consider adding: ${missing.join(', ')}`);
    }
  } else if (type === 'learning') {
    if (!impact) {
      nudges.push(`💡 Learning checkpoint — consider adding: impact`);
    }
  }

  if (nudges.length > 0) {
    lines.push('');
    lines.push(...nudges);
  }

  if (git?.files && git.files.length > 0) {
    const displayFiles = git.files.slice(0, MAX_FILES);
    const overflow = git.files.length > MAX_FILES
      ? ` (+${git.files.length - MAX_FILES} more)`
      : '';
    lines.push(`Files: ${displayFiles.join(', ')}${overflow}`);
  }

  return {
    content: [
      {
        type: 'text' as const,
        text: lines.join('\n')
      }
    ]
  };
}
