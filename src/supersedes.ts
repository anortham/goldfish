import type { Checkpoint } from './types';

function indexTargets(checkpoints: Checkpoint[]) {
  const targets = new Map<string, Checkpoint | null>();
  for (const cp of checkpoints) targets.set(cp.id, targets.has(cp.id) ? null : cp);
  return targets;
}

export function validateTargets(ids: string[], checkpoints: Checkpoint[], timestamp: string): void {
  const targets = indexTargets(checkpoints);
  for (const id of ids) {
    const target = targets.get(id);
    if (target === null) throw new Error(`supersedes references an ambiguous checkpoint ID: ${id}`);
    if (!target) throw new Error(`supersedes references an unknown checkpoint in this workspace: ${id}`);
    if (Date.parse(target.timestamp) > Date.parse(timestamp)) {
      throw new Error(`supersedes references a future checkpoint: ${id}`);
    }
  }
}

/** Compute reverse links within one workspace, leaving cached records untouched. */
export function annotateSuperseded(checkpoints: Checkpoint[]): Checkpoint[] {
  if (!checkpoints.some(cp => cp.supersedes?.length)) return checkpoints;
  const targets = indexTargets(checkpoints);
  const replacements = new Map<string, Set<string>>();
  for (const checkpoint of checkpoints) {
    for (const target of checkpoint.supersedes ?? []) {
      const prior = targets.get(target);
      if (!prior || target === checkpoint.id || Date.parse(prior.timestamp) > Date.parse(checkpoint.timestamp)) continue;
      const ids = replacements.get(target) ?? new Set<string>();
      ids.add(checkpoint.id);
      replacements.set(target, ids);
    }
  }
  if (!replacements.size) return checkpoints;
  return checkpoints.map(checkpoint => {
    const ids = replacements.get(checkpoint.id);
    return ids ? { ...checkpoint, supersededBy: [...ids] } : checkpoint;
  });
}
