/**
 * Find the next step that a new checkpoint may have finished.
 */

import type { Checkpoint } from './types';
import { annotateSuperseded } from './supersedes';
import { compareIsoTimestamps } from './timestamps';

export interface WorkLine {
  branch?: string | undefined;
  briefId?: string | undefined;
}

const DETACHED_HEAD = 'HEAD';

/**
 * Return the newest checkpoint of the same branch, or else of the same brief,
 * when it carries a next step. Superseded checkpoints do not count.
 */
export function findOpenNextCheckpoint(recent: Checkpoint[], line: WorkLine): Checkpoint | undefined {
  const newestFirst = annotateSuperseded(recent)
    .filter(c => !c.supersededBy?.length)
    .sort((a, b) => compareIsoTimestamps(b.timestamp, a.timestamp));

  const branch = line.branch === DETACHED_HEAD ? undefined : line.branch;
  const previous = (branch && newestFirst.find(c => c.git?.branch === branch))
    || (line.briefId && newestFirst.find(c => (c.briefId ?? c.planId) === line.briefId))
    || undefined;
  return previous?.next ? previous : undefined;
}
