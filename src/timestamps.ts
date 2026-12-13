/**
 * Canonical UTC ISO-8601 timestamp comparison.
 *
 * All persisted checkpoints normalize timestamps via `Date.prototype.toISOString()`,
 * producing fixed-width 24-character UTC strings where lexicographical order equals
 * chronological order without allocating Date objects in sort comparators.
 */

const CANONICAL_ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function compareIsoTimestamps(a: string, b: string): number {
  if (a === b) return 0;
  if (CANONICAL_ISO_UTC.test(a) && CANONICAL_ISO_UTC.test(b)) {
    return a < b ? -1 : 1;
  }
  return Date.parse(a) - Date.parse(b);
}
