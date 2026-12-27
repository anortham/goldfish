/**
 * Recall and search functionality
 *
 * Aggregates checkpoints across date ranges and workspaces, with BM25
 * search delegated to ranking.ts.
 */

import { basename, dirname } from 'path';
import type { Brief, BriefRefreshNotice, Checkpoint, OpenNext, RecallInput, RecallOptions, RecallResult, RegisteredProject, StaleBriefNotice, WorkspaceSummary } from './types';
import {
  filterByDateRange,
  loadDateRangeResolved,
  getAllCheckpointsWithFingerprintResolved,
  findLatestCheckpointTimestampForBriefResolved,
  hasValidCalendarDate
} from './checkpoints';
import { compareIsoTimestamps } from './timestamps';
import { annotateSuperseded } from './supersedes';
import { buildCompactSearchDescription } from './digests';
import { getActiveBriefResolved } from './briefs';
import { listRegisteredProjects } from './registry';
import { searchCheckpoints, explainMatch } from './ranking';
import { includeNewestCheckpoint, prioritizeResume } from './resume';
import { resolveWorkspace } from './workspace';
import { findSiblingWorktreeCheckpoints } from './worktrees';

/**
 * A brief is considered stale once its newest activity is older than this many
 * days. Activity is the newest checkpoint referencing the brief, falling back
 * to the brief's creation time when no checkpoint references it yet. A recent
 * brief.updated also counts as activity.
 */
export const STALE_AFTER_DAYS = 7;
const BRIEF_REFRESH_DAYS = 14;

/**
 * How far back the brief-activity scan looks. Activity older than this cannot
 * change the stale verdict (anything past STALE_AFTER_DAYS is stale), so
 * scanning deeper only burns file reads on every recall — including the
 * limit:0 session-start path. When nothing is found in the window, the
 * displayed age falls back to the brief's own updated timestamp.
 */
const STALE_SCAN_MAX_DAYS = 28;

/**
 * How long an unused cross-project search index stays in memory. Long enough
 * for the several searches of one standup or investigation; short enough that
 * a server which searched once does not hold the index for the whole session.
 */
const CROSS_PROJECT_INDEX_IDLE_RELEASE_MS = 5 * 60_000;

/**
 * First non-heading content line of a brief, truncated for the stale notice —
 * enough context to decide complete-vs-update without another tool call.
 */
function buildBriefSnippet(content: string, maxLength = 120): string | null {
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    // Headings are section labels ("## Goal"), not content — skip them
    if (/^#{1,6}\s/.test(line) || /^#{1,6}$/.test(line)) continue;
    return line.length > maxLength ? `${line.slice(0, maxLength - 1)}…` : line;
  }
  return null;
}

function getBriefScanFloor(brief: Brief): string {
  const createdDate = typeof brief.created === 'string' ? brief.created.split('T')[0] : undefined;
  const scanFloor = new Date(Date.now() - STALE_SCAN_MAX_DAYS * 86_400_000).toISOString().split('T')[0]!;
  return createdDate && createdDate > scanFloor ? createdDate : scanFloor;
}

function findLatestInLoadedCheckpoints(
  checkpoints: Checkpoint[],
  briefId: string,
  notBeforeDate: string
): string | null {
  let latest: string | null = null;
  for (const checkpoint of checkpoints) {
    const affinity = checkpoint.briefId ?? checkpoint.planId;
    if (affinity !== briefId) continue;
    const dateDir = checkpoint.filePath
      ? basename(dirname(checkpoint.filePath))
      : checkpoint.timestamp.slice(0, 10);
    if (dateDir < notBeforeDate) continue;
    if (latest === null || compareIsoTimestamps(checkpoint.timestamp, latest) > 0) {
      latest = checkpoint.timestamp;
    }
  }
  return latest;
}

function evaluateActiveBrief(
  brief: Brief | null,
  latestActivity: string | null
): {
  activeBrief: Brief | null;
  staleBrief: StaleBriefNotice | null;
  briefRefresh: BriefRefreshNotice | null;
} {
  if (!brief) {
    return { activeBrief: null, staleBrief: null, briefRefresh: null };
  }

  const updatedAt = brief.updated ?? brief.created;
  let lastActivity = brief.created;
  if (new Date(updatedAt).getTime() > new Date(lastActivity).getTime()) {
    lastActivity = updatedAt;
  }
  if (latestActivity && new Date(latestActivity).getTime() > new Date(lastActivity).getTime()) {
    lastActivity = latestActivity;
  }
  const ageMs = Date.now() - new Date(lastActivity).getTime();
  const daysSinceActivity = Math.floor(ageMs / 86_400_000);

  if (daysSinceActivity > STALE_AFTER_DAYS) {
    const snippet = buildBriefSnippet(brief.content);
    return {
      activeBrief: null,
      staleBrief: {
        id: brief.id,
        title: brief.title,
        lastActivity,
        daysSinceActivity,
        scanWindowDays: STALE_SCAN_MAX_DAYS,
        ...(snippet ? { snippet } : {})
      },
      briefRefresh: null
    };
  }

  const updatedAgeMs = Date.now() - new Date(updatedAt).getTime();
  const daysSinceUpdated = Math.floor(updatedAgeMs / 86_400_000);
  const briefRefresh = daysSinceUpdated >= BRIEF_REFRESH_DAYS
    ? {
        id: brief.id,
        title: brief.title,
        updated: updatedAt,
        daysSinceUpdated
      }
    : null;

  return { activeBrief: brief, staleBrief: null, briefRefresh };
}

/**
 * Resolve the active brief for a workspace, applying staleness suppression.
 *
 * Non-destructive: when the active brief's newest activity is older than
 * STALE_AFTER_DAYS, the brief body is withheld (activeBrief: null) and a
 * staleBrief notice is returned instead. The brief's status on disk is never
 * mutated.
 */
async function resolveActiveBrief(
  workspace: string
): Promise<{
  activeBrief: Brief | null;
  staleBrief: StaleBriefNotice | null;
  briefRefresh: BriefRefreshNotice | null;
}> {
  const brief = await getActiveBriefResolved(workspace);
  if (!brief) {
    return { activeBrief: null, staleBrief: null, briefRefresh: null };
  }

  // Bound the scan two ways: no checkpoint can reference a brief that did not
  // yet exist (creation date), and activity older than STALE_SCAN_MAX_DAYS
  // cannot change the stale verdict — so neither a fresh brief nor an ancient
  // one triggers a deep-history scan on every recall.
  const notBeforeDate = getBriefScanFloor(brief);
  const latestActivity = await findLatestCheckpointTimestampForBriefResolved(workspace, brief.id, notBeforeDate);
  return evaluateActiveBrief(brief, latestActivity);
}

function normalizeOptionalString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Coerce a tags filter input into a lowercased, de-duplicated list. Accepts a
 * real array or a comma-separated string (e.g. from a slash-command surface).
 * Lowercasing here makes the later tag match case-insensitive; checkpoint tags
 * keep their original case for display. Returns undefined when nothing usable
 * remains, so the filter is skipped rather than excluding everything.
 */
function normalizeTagsFilter(value: string[] | string | undefined): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = Array.isArray(value) ? value : value.split(',');
  const cleaned = raw
    .map(tag => (typeof tag === 'string' ? tag.trim().toLowerCase() : ''))
    .filter(tag => tag.length > 0);
  const unique = Array.from(new Set(cleaned));
  return unique.length > 0 ? unique : undefined;
}

/** A checkpoint with no explicit type is conceptually the default 'checkpoint'. */
function getCheckpointType(checkpoint: Checkpoint): string {
  return (checkpoint.type ?? 'checkpoint').toLowerCase();
}

function getCheckpointTagsLower(checkpoint: Checkpoint): string[] {
  if (!Array.isArray(checkpoint.tags)) return [];
  return checkpoint.tags
    .filter((tag): tag is string => typeof tag === 'string')
    .map(tag => tag.toLowerCase());
}

function getCheckpointSymbols(checkpoint: Checkpoint): string[] {
  const raw = checkpoint.symbols;
  if (raw == null) return [];
  if (Array.isArray(raw)) {
    return raw.filter((symbol): symbol is string => typeof symbol === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((symbol): symbol is string => typeof symbol === 'string');
      }
    } catch { /* not JSON */ }
    return [raw];
  }
  return [];
}

function normalizeFilePathForMatch(path: string): string {
  return path
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function checkpointMatchesFile(checkpoint: Checkpoint, query: string): boolean {
  const files = checkpoint.git?.files;
  if (!files || !Array.isArray(files) || files.length === 0) return false;
  const normalizedQuery = normalizeFilePathForMatch(query);
  return files.some(file => {
    if (typeof file !== 'string') return false;
    const stored = normalizeFilePathForMatch(file);
    return stored === normalizedQuery
      || stored.endsWith(`/${normalizedQuery}`)
      || normalizedQuery.endsWith(`/${stored}`)
      || normalizedQuery === stored;
  });
}

function checkpointMatchesSymbol(checkpoint: Checkpoint, query: string): boolean {
  const want = query.toLowerCase();
  return getCheckpointSymbols(checkpoint).some(symbol => symbol.toLowerCase() === want);
}

/**
 * Apply structured (non-textual) filters shared by single- and cross-workspace
 * recall: brief affinity, checkpoint type, and tags (AND semantics — every
 * requested tag must be present). Type and tags are matched case-insensitively.
 */
/**
 * Whether any structured (non-textual) filter is active. When one is, recall
 * must scan the full corpus before slicing to `limit` — otherwise it would
 * filter only the most recent N checkpoints and miss older matches.
 */
function hasStructuredFilter(options: RecallOptions): boolean {
  return Boolean(options.briefId)
    || Boolean(options.type)
    || Boolean(options.tags && options.tags.length > 0)
    || Boolean(options.file)
    || Boolean(options.symbol);
}

function applyStructuredFilters(checkpoints: Checkpoint[], options: RecallOptions): Checkpoint[] {
  let filtered = checkpoints;

  if (options.briefId) {
    filtered = filtered.filter(cp => getCheckpointBriefId(cp) === options.briefId);
  }

  if (options.type) {
    const wantType = options.type.toLowerCase();
    filtered = filtered.filter(cp => getCheckpointType(cp) === wantType);
  }

  if (options.tags && options.tags.length > 0) {
    const wantTags = options.tags;
    filtered = filtered.filter(cp => {
      const cpTags = getCheckpointTagsLower(cp);
      return wantTags.every(tag => cpTags.includes(tag));
    });
  }

  if (options.file) {
    filtered = filtered.filter(cp => checkpointMatchesFile(cp, options.file!));
  }

  if (options.symbol) {
    filtered = filtered.filter(cp => checkpointMatchesSymbol(cp, options.symbol!));
  }

  return filtered;
}

// Read-side legacy: existing checkpoint markdown may still carry a `planId`
// frontmatter field. The Checkpoint type retains that field and the parser
// populates it for older files, so the briefId filter has to consult both
// during recall. New writes only emit `briefId` (see src/checkpoints.ts).
function getCheckpointBriefId(checkpoint: Checkpoint): string | undefined {
  return checkpoint.briefId ?? checkpoint.planId;
}

function normalizeRecallOptions(options: RecallInput): RecallOptions {
  const days = typeof options.days === 'number' && Number.isFinite(options.days) && options.days > 0
    ? options.days
    : undefined;
  const workspace = normalizeOptionalString(options.workspace);
  const since = normalizeOptionalString(options.since);
  const from = normalizeOptionalString(options.from);
  const to = normalizeOptionalString(options.to);
  const search = normalizeOptionalString(options.search);
  const briefId = normalizeOptionalString(options.briefId);
  const type = normalizeOptionalString(options.type);
  const file = normalizeOptionalString(options.file);
  const symbol = normalizeOptionalString(options.symbol);
  const tags = normalizeTagsFilter(options.tags);

  // Explicit `tags` overrides the spread's wider (string | string[]) type so
  // `normalized` is a clean RecallOptions; the placeholder is corrected below.
  const normalized: RecallOptions = {
    ...options,
    tags: tags ?? []
  };

  if (workspace !== undefined) normalized.workspace = workspace;
  else delete normalized.workspace;

  if (since !== undefined) normalized.since = since;
  else delete normalized.since;

  if (days !== undefined) normalized.days = days;
  else delete normalized.days;

  if (from !== undefined) normalized.from = from;
  else delete normalized.from;

  if (to !== undefined) normalized.to = to;
  else delete normalized.to;

  if (search !== undefined) normalized.search = search;
  else delete normalized.search;

  if (briefId !== undefined) normalized.briefId = briefId;
  else delete normalized.briefId;

  if (type !== undefined) normalized.type = type;
  else delete normalized.type;

  if (file !== undefined) normalized.file = file;
  else delete normalized.file;

  if (symbol !== undefined) normalized.symbol = symbol;
  else delete normalized.symbol;

  if (tags !== undefined) normalized.tags = tags;
  else delete normalized.tags;

  return normalized;
}

/**
 * Parse human-friendly time spans or ISO timestamps
 *
 * Formats:
 * - "2h" → 2 hours ago
 * - "30m" → 30 minutes ago
 * - "3d" → 3 days ago
 * - "1w" → 1 week ago
 * - "2025-10-14T15:30:00Z" → ISO timestamp (passthrough)
 * - "2025-10-14" → Date string (passthrough)
 */
export function parseSince(since: string): Date {
  // ISO timestamp or date string (contains 'T' or '-')
  if (since.includes('T') || since.includes('-')) {
    const date = new Date(since);
    if (isNaN(date.getTime()) || !hasValidCalendarDate(since)) {
      throw new Error(`Invalid since format: ${since}`);
    }
    return date;
  }

  // Human-friendly: "2h", "30m", "3d", "1w"
  const match = since.match(/^(\d+)([mhdw])$/);
  if (!match) {
    throw new Error(`Invalid since format: ${since} (expected: "2h", "30m", "3d", "1w", or ISO timestamp)`);
  }

  const [, amount, unit] = match;
  const now = new Date();
  const milliseconds = {
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000
  };

  const unitValue = unit as 'm' | 'h' | 'd' | 'w';
  return new Date(now.getTime() - parseInt(amount!) * milliseconds[unitValue]);
}

function assertValidDateInput(value: string, label: 'from' | 'to'): void {
  const candidate = value.includes('T') ? value : `${value}T00:00:00.000Z`;
  const parsed = new Date(candidate);

  if (Number.isNaN(parsed.getTime()) || !hasValidCalendarDate(value)) {
    throw new Error(`Invalid ${label} format: ${value}`);
  }
}


/**
 * Calculate date range from recall options
 *
 * Priority:
 * 1. from + to (explicit range)
 * 2. since (human-friendly or ISO)
 * 3. from alone (from that point to now)
 * 4. to alone (7 days before to that point)
 * 5. days (last N days, only when explicitly set)
 */
function getDateRange(options: RecallOptions): { from: string; to: string } {
  const now = new Date();

  // 1. Explicit from/to range
  if (options.from && options.to) {
    assertValidDateInput(options.from, 'from');
    assertValidDateInput(options.to, 'to');
    return { from: options.from, to: options.to };
  }

  // 2. 'since' parameter (takes priority over 'days')
  if (options.since) {
    const fromDate = parseSince(options.since);
    return {
      from: fromDate.toISOString(),
      to: now.toISOString()
    };
  }

  // 3. Only 'from' provided (from that point to now)
  if (options.from) {
    assertValidDateInput(options.from, 'from');
    return { from: options.from, to: now.toISOString() };
  }

  // 4. Only 'to' provided (7 days before to that point)
  if (options.to) {
    assertValidDateInput(options.to, 'to');
    const toDate = new Date(options.to);
    const weekBefore = new Date(toDate.getTime() - 7 * 86400000);
    return { from: weekBefore.toISOString(), to: options.to };
  }

  // 5. Explicit 'days' parameter (only reached when hasDateParams guards the call)
  const days = options.days!;
  const fromDate = new Date(now.getTime() - days * 86400000);

  return {
    from: fromDate.toISOString(),
    to: now.toISOString()
  };
}

/**
 * Check if any date-related parameters were explicitly provided.
 * When none are set, recall uses "last N checkpoints" mode instead of a date window.
 */
function hasDateParams(options: RecallOptions): boolean {
  return (
    options.since !== undefined ||
    options.days !== undefined ||
    options.from !== undefined ||
    options.to !== undefined
  );
}

async function loadRawWorkspaceCheckpoints(workspace: string, options: RecallOptions) {
  let checkpoints: Checkpoint[];
  let history: Checkpoint[];
  let unreadable: string[];
  let fingerprint = '';
  if (hasDateParams(options)) {
    const { from, to } = getDateRange(options);
    // Later checkpoints can replace an in-range decision even after the requested end date.
    const corpus = await loadDateRangeResolved(workspace, from, '9999-12-31');
    history = annotateSuperseded(corpus.checkpoints);
    checkpoints = filterByDateRange(history, from, to);
    const lastDay = new Date(to).toISOString().slice(0, 10);
    unreadable = corpus.unreadable.filter(path => basename(dirname(path)) <= lastDay);
  } else {
    const corpus = await getAllCheckpointsWithFingerprintResolved(workspace);
    history = annotateSuperseded(corpus.checkpoints);
    checkpoints = history;
    fingerprint = corpus.fingerprint;
    unreadable = corpus.unreadable;
  }
  return { checkpoints, history, fingerprint, unreadable };
}

async function loadWorkspaceCheckpoints(workspace: string, options: RecallOptions) {
  const { checkpoints: raw, ...corpus } = await loadRawWorkspaceCheckpoints(workspace, options);
  const filtered = options.resume ? raw.filter(c => !c.supersededBy?.length) : raw;
  return { checkpoints: applyStructuredFilters(filtered, options), ...corpus };
}

function presentCheckpoint(checkpoint: Checkpoint, options: RecallOptions): Checkpoint {
  const description = options.search && !options.full
    ? buildCompactSearchDescription(checkpoint)
    : (!options.full && checkpoint.summary)
      ? checkpoint.summary
      : checkpoint.description;

  const { summary, ...cleanCheckpoint } = checkpoint;
  const match = options.search ? explainMatch(checkpoint, options.search) : undefined;
  const withDescription = {
    ...cleanCheckpoint,
    ...(match ? { match } : {}),
    description
  };

  if (!options.full) {
    const {
      git,
      actor,
      symbols,
      context, decision, alternatives, evidence,
      impact, unknowns, confidence,
      ...minimal
    } = withDescription;
    return {
      ...minimal,
      ...(options.resume && decision ? { decision } : {}),
      ...(options.resume && unknowns ? { unknowns } : {}),
      ...(options.file && git ? {
        git: {
          ...(git.branch ? { branch: git.branch } : {}),
          ...(git.commit ? { commit: git.commit } : {}),
          ...(git.files ? { files: git.files } : {})
        }
      } : {}),
      ...(options.symbol && symbols ? { symbols } : {})
    };
  }

  return withDescription;
}

/**
 * Recall checkpoints from a single workspace
 */
async function recallFromWorkspace(
  workspace: string,
  options: RecallOptions
): Promise<RecallResult> {
  // Short-circuit: limit=0 means brief only, skip checkpoint I/O
  const limit = Math.max(0, options.limit !== undefined ? options.limit : 5);
  if (limit === 0) {
    const { activeBrief, staleBrief, briefRefresh } = await resolveActiveBrief(workspace);
    return {
      briefOnly: true,
      checkpoints: [],
      activeBrief,
      staleBrief,
      briefRefresh
    };
  }

  const offset = options.offset ?? 0;
  const worktreeSearch = offset === 0 ? findSiblingWorktreeCheckpoints(workspace) : undefined;

  let briefState: {
    activeBrief: Brief | null;
    staleBrief: StaleBriefNotice | null;
    briefRefresh: BriefRefreshNotice | null;
  };
  let rawLoaded: Awaited<ReturnType<typeof loadRawWorkspaceCheckpoints>>;

  if (!hasDateParams(options)) {
    // Full corpus is being loaded anyway: read active brief and corpus in parallel,
    // then compute brief staleness from the in-memory checkpoints without a second scan.
    const [rawBrief, loaded] = await Promise.all([
      getActiveBriefResolved(workspace),
      loadRawWorkspaceCheckpoints(workspace, options)
    ]);
    rawLoaded = loaded;
    const latestActivity = rawBrief
      ? findLatestInLoadedCheckpoints(loaded.checkpoints, rawBrief.id, getBriefScanFloor(rawBrief))
      : null;
    briefState = evaluateActiveBrief(rawBrief, latestActivity);
  } else {
    [briefState, rawLoaded] = await Promise.all([
      resolveActiveBrief(workspace),
      loadRawWorkspaceCheckpoints(workspace, options)
    ]);
  }

  const { activeBrief, staleBrief, briefRefresh } = briefState;
  const resumeBriefId = options.resume && !options.briefId ? activeBrief?.id : undefined;
  const projectCheckpoints = applyStructuredFilters(
    options.resume ? rawLoaded.checkpoints.filter(c => !c.supersededBy?.length) : rawLoaded.checkpoints,
    options
  );
  let scopedCheckpoints = resumeBriefId
    ? applyStructuredFilters(projectCheckpoints, { briefId: resumeBriefId })
    : projectCheckpoints;
  if (resumeBriefId && !options.search) {
    scopedCheckpoints = includeNewestCheckpoint(scopedCheckpoints, projectCheckpoints);
  }
  const cacheKey = !hasDateParams(options) && !hasStructuredFilter(options) && !options.resume
    ? { scope: workspace, fingerprint: rawLoaded.fingerprint }
    : undefined;
  let matches = options.search
    ? await searchCheckpoints(options.search, scopedCheckpoints, cacheKey)
    : [...scopedCheckpoints].sort((a, b) => compareIsoTimestamps(b.timestamp, a.timestamp));
  let openNext: OpenNext | undefined;
  if (options.resume) {
    const currentHistory = rawLoaded.history.filter(c => !c.supersededBy?.length);
    ({ checkpoints: matches, openNext } = prioritizeResume(matches, currentHistory));
  }
  const checkpoints = matches.slice(offset, offset + limit).map(c => presentCheckpoint(c, options));
  const worktreeHint = await worktreeSearch;

  return {
    checkpoints,
    total: matches.length,
    activeBrief: options.resume && activeBrief
      ? { ...activeBrief, content: buildBriefSnippet(activeBrief.content, 300) ?? activeBrief.title }
      : activeBrief,
    staleBrief,
    briefRefresh,
    ...(openNext && offset === 0 ? { openNext } : {}),
    ...(worktreeHint ? { worktreeHint } : {}),
    ...unreadableResult(rawLoaded.unreadable)
  };
}

function unreadableResult(unreadable: string[]): Pick<RecallResult, 'unreadable'> {
  return unreadable.length > 0 ? { unreadable: [...unreadable].sort() } : {};
}

interface ProjectCheckpoints {
  project: RegisteredProject;
  checkpoints: Checkpoint[];
}

function compareRegistrationOrder(a: RegisteredProject, b: RegisteredProject): number {
  const registeredA = a.registered || '9999';
  const registeredB = b.registered || '9999';
  if (registeredA !== registeredB) return registeredA < registeredB ? -1 : 1;
  return a.path.localeCompare(b.path);
}

/**
 * Keep one copy of each checkpoint that several registered projects share.
 *
 * Worktrees and clones carry the same committed checkpoint files, so the same
 * checkpoint would otherwise fill several result slots and be indexed several
 * times. The project that registered first keeps the checkpoint. The match
 * uses id plus timestamp: the 8-hex id alone can collide between unrelated
 * checkpoints, and a false match would hide one of them.
 */
function dropSharedCheckpoints(projectResults: ProjectCheckpoints[]): ProjectCheckpoints[] {
  const seen = new Set<string>();
  const keptByPath = new Map<string, Checkpoint[]>();
  const firstRegisteredFirst = [...projectResults]
    .sort((a, b) => compareRegistrationOrder(a.project, b.project));

  for (const { project, checkpoints } of firstRegisteredFirst) {
    keptByPath.set(project.path, checkpoints.filter(checkpoint => {
      const key = `${checkpoint.id}\n${checkpoint.timestamp}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }));
  }

  return projectResults.map(({ project }) => ({
    project,
    checkpoints: keptByPath.get(project.path) ?? []
  }));
}

/**
 * Recall checkpoints (main entry point)
 *
 * Retrieves checkpoints from specified workspace(s) with optional search
 */
export async function recall(options: RecallInput = {}): Promise<RecallResult> {
  const normalizedOptions = normalizeRecallOptions(options);
  const workspace = normalizedOptions.workspace || 'current';

  const offset = normalizedOptions.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('offset must be a non-negative integer');
  if (workspace === 'all' && normalizedOptions.resume) throw new Error('resume requires a single workspace');

  // Single workspace recall
  if (workspace !== 'all') {
    const projectPath = await resolveWorkspace(workspace === 'current' ? undefined : workspace);

    return recallFromWorkspace(projectPath, normalizedOptions);
  }

  // Cross-workspace recall via registry
  const projects = await listRegisteredProjects(normalizedOptions._registryDir);

  // Apply global limit (default: 5, clamp negative to 0)
  const globalLimit = Math.max(0, normalizedOptions.limit !== undefined ? normalizedOptions.limit : 5);

  // Short-circuit: limit=0 means brief-only, skip all project I/O
  if (globalLimit === 0) {
    return { briefOnly: true, checkpoints: [], workspaces: [] };
  }

  const loadedProjects = await Promise.all(projects.map(async project => {
    const resolvedProjectPath = await resolveWorkspace(project.path);
    return {
      project,
      ...await loadWorkspaceCheckpoints(resolvedProjectPath, normalizedOptions)
    };
  }));

  const unreadable = unreadableResult(loadedProjects.flatMap(loaded => loaded.unreadable));

  if (normalizedOptions.search) {
    // The index is reusable only when it covers every checkpoint of every
    // project; a date window or structured filter makes the corpus a subset.
    const wholeCorpus = !hasDateParams(normalizedOptions) && !hasStructuredFilter(normalizedOptions);
    const projectResults = dropSharedCheckpoints(loadedProjects);
    const searchCacheKey = wholeCorpus
      ? {
          scope: `all::${normalizedOptions._registryDir ?? ''}`,
          fingerprint: Bun.hash(
            loadedProjects
              .map(({ project, fingerprint }) => `${project.path}#${project.registered}#${fingerprint}`)
              .join('\n')
          ).toString(36),
          idleReleaseMs: CROSS_PROJECT_INDEX_IDLE_RELEASE_MS
        }
      : undefined;

    const syntheticToCheckpoint = new Map<string, {
      checkpoint: Checkpoint;
      workspace: string;
      path: string;
    }>();
    const rankedCandidates: Checkpoint[] = [];

    for (const { project, checkpoints } of projectResults) {
      if (checkpoints.length === 0) {
        continue;
      }

      for (const checkpoint of checkpoints) {
        const syntheticId = `${project.path}::${checkpoint.id}`;
        syntheticToCheckpoint.set(syntheticId, {
          checkpoint,
          workspace: project.name,
          path: project.path
        });
        rankedCandidates.push({
          ...checkpoint,
          id: syntheticId
        });
      }
    }

    const ranked = await searchCheckpoints(normalizedOptions.search, rankedCandidates, searchCacheKey);
    const workspaceSummaryMap = new Map<string, WorkspaceSummary>();

    for (const checkpoint of ranked) {
      const original = syntheticToCheckpoint.get(checkpoint.id);
      if (!original) {
        continue;
      }

      const existing = workspaceSummaryMap.get(original.path);
      if (existing) {
        existing.checkpointCount += 1;
        if (!existing.lastActivity || original.checkpoint.timestamp > existing.lastActivity) {
          existing.lastActivity = original.checkpoint.timestamp;
        }
        continue;
      }

      workspaceSummaryMap.set(original.path, {
        name: original.workspace,
        path: original.path,
        checkpointCount: 1,
        lastActivity: original.checkpoint.timestamp
      });
    }

    const workspaceSummaries = Array.from(workspaceSummaryMap.values())
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      total: ranked.length,
      checkpoints: ranked
        .slice(offset, offset + globalLimit)
        .map(checkpoint => {
          const original = syntheticToCheckpoint.get(checkpoint.id);
          if (!original) {
            return checkpoint;
          }

          return presentCheckpoint({
            ...original.checkpoint,
            workspace: original.workspace
          }, normalizedOptions);
        }),
      workspaces: workspaceSummaries,
      ...unreadable
    };
  }

  const allCheckpoints: Checkpoint[] = [];
  const workspaces: WorkspaceSummary[] = [];
  for (const { project, checkpoints } of dropSharedCheckpoints(loadedProjects)) {
    if (!checkpoints.length) continue;
    checkpoints.sort((a, b) => compareIsoTimestamps(b.timestamp, a.timestamp));
    workspaces.push({
      name: project.name, path: project.path, checkpointCount: checkpoints.length,
      lastActivity: checkpoints[0]!.timestamp
    });
    for (const checkpoint of checkpoints.slice(0, offset + globalLimit)) {
      allCheckpoints.push({ ...checkpoint, workspace: project.name });
    }
  }
  allCheckpoints.sort((a, b) => compareIsoTimestamps(b.timestamp, a.timestamp));
  return {
    total: workspaces.reduce((sum, ws) => sum + ws.checkpointCount, 0),
    checkpoints: allCheckpoints.slice(offset, offset + globalLimit).map(c => presentCheckpoint(c, normalizedOptions)),
    workspaces,
    ...unreadable
  };
}
