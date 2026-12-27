/**
 * Checkpoint order for `resume: true`: the newest checkpoint, then the newest
 * next step, then recent open questions and decisions, then everything else.
 */

import type { Checkpoint, OpenNext } from './types';
import { compareIsoTimestamps } from './timestamps';

/** A decision or question older than this gets no priority over newer work. */
const PRIORITY_MAX_AGE_MS = 14 * 86_400_000;

function isNewer(a: Checkpoint, b: Checkpoint): boolean {
  return compareIsoTimestamps(a.timestamp, b.timestamp) > 0;
}

function findNewest(
  checkpoints: Checkpoint[],
  matches: (checkpoint: Checkpoint) => boolean = () => true
): Checkpoint | undefined {
  let newest: Checkpoint | undefined;
  for (const checkpoint of checkpoints) {
    if (matches(checkpoint) && (!newest || isNewer(checkpoint, newest))) newest = checkpoint;
  }
  return newest;
}

function hasQuestion(checkpoint: Checkpoint): boolean {
  return Boolean(checkpoint.unknowns?.length);
}

function hasDecision(checkpoint: Checkpoint): boolean {
  return Boolean(checkpoint.decision) || checkpoint.type === 'decision';
}

/**
 * Order the matches of a resume recall and keep only the newest next step.
 *
 * `matches` holds the checkpoints in scope. `project` holds every current
 * checkpoint of the project, so the count of newer work ignores the recall filters.
 */
export function prioritizeResume(matches: Checkpoint[], project: Checkpoint[]): {
  checkpoints: Checkpoint[];
  openNext?: OpenNext;
} {
  const oldestPriority = Date.now() - PRIORITY_MAX_AGE_MS;
  const recent = matches.filter(c => Date.parse(c.timestamp) >= oldestPriority);
  const nextHolder = findNewest(matches, c => Boolean(c.next) && !c.outsideBrief);
  const countNewer = (checkpoint: Checkpoint) => project.filter(c => isNewer(c, checkpoint)).length;

  const priority = [
    findNewest(matches),
    nextHolder,
    findNewest(recent, hasQuestion),
    findNewest(recent, hasDecision),
    ...recent.filter(c => hasQuestion(c) || hasDecision(c))
  ].filter((c): c is Checkpoint => c !== undefined);

  const checkpoints = [...new Set([...priority, ...matches])].map(checkpoint => {
    if (!checkpoint.next) return checkpoint;
    if (checkpoint === nextHolder || checkpoint.outsideBrief) {
      return { ...checkpoint, newerSinceNext: countNewer(checkpoint) };
    }
    const { next: _historical, ...rest } = checkpoint;
    return rest;
  });

  return {
    checkpoints,
    ...(nextHolder
      ? { openNext: { id: nextHolder.id, timestamp: nextHolder.timestamp, next: nextHolder.next!, newerCount: countNewer(nextHolder) } }
      : {})
  };
}

/** Add the newest project checkpoint when the active brief filter left it out. */
export function includeNewestCheckpoint(scoped: Checkpoint[], project: Checkpoint[]): Checkpoint[] {
  const newest = findNewest(project);
  const newestInScope = findNewest(scoped);
  if (!newest || (newestInScope && !isNewer(newest, newestInScope))) return scoped;
  return [{ ...newest, outsideBrief: true }, ...scoped];
}
