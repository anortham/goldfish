/**
 * Checkpoint storage and retrieval
 *
 * Checkpoints are stored as individual markdown files with YAML frontmatter:
 * {project}/.memories/{date}/{HHMMSS}_{hash}.md
 */

import { join } from 'path';
import { userInfo } from 'os';
import { readFile, writeFile, readdir, rename, unlink, mkdir, stat } from 'fs/promises';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { Actor, Brief, Checkpoint, CheckpointInput, ObservedActor } from './types';
import { getMemoriesDir, ensureMemoriesDir, resolveWorkspace } from './workspace';
import { validateTargets } from './supersedes';
import { getGitContext, getGitIdentity } from './git';
import { withLock } from './lock';
import { generateSummary, isSectionLabel } from './summary';
import { registerProject } from './registry';
import { getActiveBriefResolved } from './briefs';
import { getLogger } from './logger';
import { compareIsoTimestamps } from './timestamps';
import { findOpenNextCheckpoint, type WorkLine } from './open-next';

interface CheckpointDependencies {
  getGitContext: (cwd?: string) => import('./types').GitContext | Promise<import('./types').GitContext>;
  getOsUsername?: () => string | undefined;
  getGitIdentity?: (cwd?: string) => Promise<{ name?: string; email?: string }> | { name?: string; email?: string };
}

const defaultCheckpointDependencies: CheckpointDependencies = {
  getGitContext,
  getOsUsername: () => userInfo().username,
  getGitIdentity
};

let checkpointDependencies: CheckpointDependencies = defaultCheckpointDependencies;

export function __setCheckpointDependenciesForTests(
  overrides: Partial<CheckpointDependencies> = {}
): () => void {
  const previousDependencies = checkpointDependencies;
  checkpointDependencies = {
    ...checkpointDependencies,
    ...overrides
  };

  return () => {
    checkpointDependencies = previousDependencies;
  };
}

const ACTOR_KEYS = ['harness', 'model', 'session', 'user', 'git_user', 'git_email'] as const;

const MAX_ACTOR_VALUE_LENGTH = 200;

/**
 * Identity values reach single-line response output verbatim, and git config
 * is repo-controlled — collapse control characters so a hostile value cannot
 * forge response lines, and cap length so it cannot flood them.
 */
function cleanActorValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const collapsed = value
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .trim()
    .slice(0, MAX_ACTOR_VALUE_LENGTH);
  return collapsed ? collapsed : undefined;
}

/**
 * Assemble the server-observed actor for a checkpoint save.
 * Env vars beat MCP-observed values; every empty field is omitted;
 * returns undefined when no field survives.
 */
export function assembleActor(
  observed: ObservedActor | undefined,
  identity: { user?: string | undefined; gitUser?: string | undefined; gitEmail?: string | undefined },
  env: Record<string, string | undefined> = process.env
): Actor | undefined {
  const harness = cleanActorValue(env.GOLDFISH_HARNESS) ?? cleanActorValue(observed?.harness);
  const model = cleanActorValue(env.GOLDFISH_MODEL);
  const sessionCandidate = cleanActorValue(env.GOLDFISH_SESSION) ?? cleanActorValue(observed?.session);
  const session = sessionCandidate === 'default' ? undefined : sessionCandidate;
  const user = cleanActorValue(identity.user);
  const gitUser = cleanActorValue(identity.gitUser);
  const gitEmail = cleanActorValue(identity.gitEmail);

  const actor: Actor = {};
  if (harness) actor.harness = harness;
  if (model) actor.model = model;
  if (session) actor.session = session;
  if (user) actor.user = user;
  if (gitUser) actor.git_user = gitUser;
  if (gitEmail) actor.git_email = gitEmail;
  return Object.keys(actor).length > 0 ? actor : undefined;
}

/**
 * Format an actor as one labeled line of `key=value` pairs in field order.
 * Empty fields are skipped; returns undefined when no pair remains.
 */
export function formatActorLine(actor: Actor): string | undefined {
  const pairs: string[] = [];
  for (const key of ACTOR_KEYS) {
    const value = cleanActorValue(actor[key]);
    if (value) pairs.push(`${key}=${value}`);
  }
  return pairs.length > 0 ? `Actor: ${pairs.join(' ')}` : undefined;
}

/**
 * Generate a deterministic checkpoint ID from timestamp and description.
 * Format: checkpoint_{first 8 hex chars of SHA-256 hash}
 */
export function generateCheckpointId(timestamp: string, description: string): string {
  const input = `${timestamp}:${description}`;
  const hash = new Bun.CryptoHasher('sha256')
    .update(input)
    .digest('hex')
    .slice(0, 8);
  return `checkpoint_${hash}`;
}

/**
 * Get the filename for a checkpoint file.
 * Format: HHMMSS_first4ofhash.md
 */
export function getCheckpointFilename(checkpoint: Checkpoint): string {
  // Extract HH:MM:SS from ISO timestamp
  const timePart = checkpoint.timestamp.substring(11, 19); // "HH:MM:SS"
  const hhmmss = timePart.replace(/:/g, '');

  // Extract first 4 chars of the hash portion of the ID
  const hash4 = checkpoint.id.replace('checkpoint_', '').slice(0, 4);

  return `${hhmmss}_${hash4}.md`;
}

async function getAvailableCheckpointPath(
  dateDir: string,
  checkpoint: Checkpoint
): Promise<{ filePath: string; suffix: number }> {
  const baseFilename = getCheckpointFilename(checkpoint);
  const existingFiles = new Set(await readdir(dateDir));

  if (!existingFiles.has(baseFilename)) {
    return { filePath: join(dateDir, baseFilename), suffix: 0 };
  }

  let suffix = 1;
  let candidateFilename = baseFilename.replace(/\.md$/, `_${suffix}.md`);

  while (existingFiles.has(candidateFilename)) {
    suffix += 1;
    candidateFilename = baseFilename.replace(/\.md$/, `_${suffix}.md`);
  }

  return {
    filePath: join(dateDir, candidateFilename),
    suffix
  };
}

/**
 * Format a checkpoint as YAML frontmatter + markdown body
 */
export function formatCheckpoint(checkpoint: Checkpoint): string {
  // Build frontmatter object with only present fields
  const frontmatter: Record<string, unknown> = {
    id: checkpoint.id,
    timestamp: checkpoint.timestamp
  };

  if (checkpoint.tags && checkpoint.tags.length > 0) {
    frontmatter.tags = checkpoint.tags;
  }

  if (checkpoint.git) {
    // Only include git fields that are present
    const git: Record<string, unknown> = {};
    if (checkpoint.git.branch) git.branch = checkpoint.git.branch;
    if (checkpoint.git.commit) git.commit = checkpoint.git.commit;
    if (checkpoint.git.worktree) git.worktree = checkpoint.git.worktree;
    if (checkpoint.git.files && checkpoint.git.files.length > 0) {
      git.files = checkpoint.git.files;
    }
    if (Object.keys(git).length > 0) {
      frontmatter.git = git;
    }
  }

  if (checkpoint.actor) {
    const actor: Record<string, string> = {};
    for (const key of ACTOR_KEYS) {
      const value = checkpoint.actor[key];
      if (value) actor[key] = value;
    }
    if (Object.keys(actor).length > 0) {
      frontmatter.actor = actor;
    }
  }

  if (checkpoint.summary) {
    frontmatter.summary = checkpoint.summary;
  }

  const briefId = checkpoint.briefId ?? checkpoint.planId;
  if (briefId) {
    frontmatter.briefId = briefId;
  }

  if (checkpoint.type) {
    frontmatter.type = checkpoint.type;
  }

  if (checkpoint.context) {
    frontmatter.context = checkpoint.context;
  }

  if (checkpoint.decision) {
    frontmatter.decision = checkpoint.decision;
  }

  if (checkpoint.alternatives && checkpoint.alternatives.length > 0) {
    frontmatter.alternatives = checkpoint.alternatives;
  }

  if (checkpoint.impact) {
    frontmatter.impact = checkpoint.impact;
  }

  if (checkpoint.evidence && checkpoint.evidence.length > 0) {
    frontmatter.evidence = checkpoint.evidence;
  }

  if (checkpoint.symbols && checkpoint.symbols.length > 0) {
    frontmatter.symbols = checkpoint.symbols;
  }
  if (checkpoint.supersedes?.length) frontmatter.supersedes = checkpoint.supersedes;

  if (checkpoint.next) {
    frontmatter.next = checkpoint.next;
  }

  if (typeof checkpoint.confidence === 'number') {
    frontmatter.confidence = checkpoint.confidence;
  }

  if (checkpoint.unknowns && checkpoint.unknowns.length > 0) {
    frontmatter.unknowns = checkpoint.unknowns;
  }

  const yaml = stringifyYaml(frontmatter).trim();
  return `---\n${yaml}\n---\n\n${checkpoint.description}\n`;
}

/**
 * Convert a legacy timestamp (Unix seconds or milliseconds) to ISO 8601.
 * Heuristic: values > 1e10 are milliseconds, otherwise seconds.
 * (Unix seconds won't exceed 1e10 until year 2286.)
 */
function normalizeTimestamp(raw: unknown): string {
  if (typeof raw === 'number') {
    const ms = raw > 1e10 ? raw : raw * 1000;
    return new Date(ms).toISOString();
  }
  if (typeof raw === 'string' && raw.length > 0) {
    return raw;
  }
  // Fallback for null, undefined, or empty string — use current time
  return new Date().toISOString();
}

export function hasValidCalendarDate(value: string): boolean {
  // An offset can move the instant to another UTC day. Validate the written day separately.
  const day = value.match(/^(\d{4}-\d{2}-\d{2})(?:T|$)/)?.[1];
  if (!day) return true;
  const parsed = new Date(day);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

function parseRequiredCheckpointTimestamp(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') {
    throw new Error('Invalid checkpoint file: missing timestamp');
  }

  const timestamp = normalizeTimestamp(raw);
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime()) || !hasValidCalendarDate(timestamp)) {
    throw new Error('Invalid checkpoint file: invalid timestamp');
  }

  return parsed.toISOString();
}

/**
 * Normalize a legacy git context object to the current GitContext shape.
 * Handles: files_changed (snake_case), filesChanged (camelCase), dirty field.
 */
function normalizeGit(rawGit: Record<string, unknown>): Checkpoint['git'] | undefined {
  const git: NonNullable<Checkpoint['git']> = {};
  if (rawGit.branch) git.branch = String(rawGit.branch);
  if (rawGit.commit) git.commit = String(rawGit.commit);
  if (rawGit.worktree) git.worktree = String(rawGit.worktree);
  const files = rawGit.files ?? rawGit.files_changed ?? rawGit.filesChanged;
  if (Array.isArray(files) && files.length > 0) {
    git.files = files.map(String);
  }
  return Object.keys(git).length > 0 ? git : undefined;
}

/**
 * Normalize a raw actor object from frontmatter or JSON. Unknown keys are
 * dropped, empty values are omitted, and a fully empty block becomes undefined.
 */
function normalizeActor(rawActor: unknown): Actor | undefined {
  if (!rawActor || typeof rawActor !== 'object' || Array.isArray(rawActor)) {
    return undefined;
  }

  const raw = rawActor as Record<string, unknown>;
  const actor: Actor = {};
  for (const key of ACTOR_KEYS) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    const normalized = cleanActorValue(String(value));
    if (normalized) actor[key] = normalized;
  }
  return Object.keys(actor).length > 0 ? actor : undefined;
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const normalized = value
    .map(item => String(item).trim())
    .filter(item => item.length > 0);

  return normalized.length > 0 ? normalized : undefined;
}

function normalizeConfidence(raw: unknown): number | undefined {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    return undefined;
  }

  const parsed = typeof raw === 'number' ? raw : parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }

  const rounded = Math.round(parsed);
  if (rounded < 1 || rounded > 5) {
    return undefined;
  }

  return rounded;
}

function isCheckpointType(value: unknown): value is NonNullable<Checkpoint['type']> {
  return value === 'checkpoint' || value === 'decision' || value === 'incident' || value === 'learning';
}

/**
 * Parse a single checkpoint from a YAML frontmatter markdown file
 */
export function parseCheckpointFile(content: string): Checkpoint {
  // Strip BOM and normalize CRLF → LF (Windows git checkout / Notepad)
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  // Split on frontmatter delimiters
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    throw new Error('Invalid checkpoint file: no YAML frontmatter found');
  }

  const yamlContent = match[1]!;
  const body = match[2]!.trim();

  const frontmatter = parseYaml(yamlContent) as Record<string, unknown>;

  if (frontmatter.id === undefined || frontmatter.id === null || String(frontmatter.id).trim() === '') {
    throw new Error('Invalid checkpoint file: missing id');
  }

  const timestamp = parseRequiredCheckpointTimestamp(frontmatter.timestamp);
  const rawGit = frontmatter.git as Record<string, unknown> | undefined;
  const git = rawGit ? normalizeGit(rawGit) : undefined;

  const checkpoint: Checkpoint = {
    id: String(frontmatter.id),
    timestamp,
    description: body
  };

  const tags = Array.isArray(frontmatter.tags)
    ? normalizeStringArray(frontmatter.tags)
    : undefined;
  if (tags) checkpoint.tags = tags;
  if (git) checkpoint.git = git;
  const actor = normalizeActor(frontmatter.actor);
  if (actor) checkpoint.actor = actor;
  if (frontmatter.summary) {
    const stored = String(frontmatter.summary);
    const summary = isSectionLabel(stored) ? generateSummary(body) : stored;
    if (summary) checkpoint.summary = summary;
  }
  const affinityId = typeof frontmatter.briefId === 'string'
    ? frontmatter.briefId
    : typeof frontmatter.planId === 'string'
      ? frontmatter.planId
      : undefined;
  if (affinityId) {
    checkpoint.briefId = String(affinityId);
    checkpoint.planId = String(affinityId);
  }
  if (isCheckpointType(frontmatter.type)) checkpoint.type = frontmatter.type;
  if (frontmatter.context) checkpoint.context = String(frontmatter.context);
  if (frontmatter.decision) checkpoint.decision = String(frontmatter.decision);
  const alternatives = normalizeStringArray(frontmatter.alternatives);
  if (alternatives) checkpoint.alternatives = alternatives;
  if (frontmatter.impact) checkpoint.impact = String(frontmatter.impact);
  const evidence = normalizeStringArray(frontmatter.evidence);
  if (evidence) checkpoint.evidence = evidence;
  const symbols = normalizeStringArray(frontmatter.symbols);
  if (symbols) checkpoint.symbols = symbols;
  const supersedes = normalizeStringArray(frontmatter.supersedes);
  if (supersedes) checkpoint.supersedes = supersedes;
  if (frontmatter.next) checkpoint.next = String(frontmatter.next);
  const confidence = normalizeConfidence(frontmatter.confidence);
  if (confidence !== undefined) checkpoint.confidence = confidence;
  const unknowns = normalizeStringArray(frontmatter.unknowns);
  if (unknowns) checkpoint.unknowns = unknowns;

  return checkpoint;
}

/**
 * Read a markdown file without front matter as a checkpoint. The date comes
 * from the directory and the time from an HHMMSS filename prefix, else midnight.
 * The ID comes from the path, so it stays the same when the text changes.
 */
function parsePlainTextCheckpoint(content: string, date: string, file: string): Checkpoint {
  const description = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!description || description.includes('\0')) {
    throw new Error('Invalid checkpoint file: no readable text');
  }
  const time = file.match(/^([01]\d|2[0-3])([0-5]\d)([0-5]\d)(?!\d)/);
  const timestamp = parseRequiredCheckpointTimestamp(
    `${date}T${time ? time.slice(1).join(':') : '00:00:00'}.000Z`
  );
  const summary = generateSummary(description);
  return {
    id: generateCheckpointId(date, file),
    timestamp,
    description,
    ...(summary ? { summary } : {})
  };
}

function parseMarkdownCheckpoint(content: string, date: string, file: string): Checkpoint {
  const startsFrontmatter = /^\uFEFF?\s*---/.test(content);
  return startsFrontmatter ? parseCheckpointFile(content) : parsePlainTextCheckpoint(content, date, file);
}

/**
 * Parse a checkpoint from an old Julie JSON format file.
 * Handles: Unix timestamps (seconds), dirty field, type field, files_changed.
 */
export function parseJsonCheckpoint(content: string): Checkpoint {
  const raw = JSON.parse(content) as Record<string, unknown>;

  if (raw.id === undefined || raw.id === null || String(raw.id).trim() === '') {
    throw new Error('Invalid checkpoint file: missing id');
  }

  const timestamp = parseRequiredCheckpointTimestamp(raw.timestamp);

  const checkpoint: Checkpoint = {
    id: String(raw.id),
    timestamp,
    description: String(raw.description ?? '')
  };

  const affinityId = typeof raw.briefId === 'string'
    ? raw.briefId
    : typeof raw.planId === 'string'
      ? raw.planId
      : undefined;
  if (affinityId) {
    checkpoint.briefId = affinityId;
    checkpoint.planId = affinityId;
  }

  const tags = normalizeStringArray(raw.tags);
  if (tags) checkpoint.tags = tags;

  const rawGit = raw.git as Record<string, unknown> | undefined;
  const git = rawGit ? normalizeGit(rawGit) : undefined;
  if (git) checkpoint.git = git;

  const actor = normalizeActor(raw.actor);
  if (actor) checkpoint.actor = actor;

  return checkpoint;
}

export interface SaveCheckpointResult {
  checkpoint: Checkpoint;
  activeBrief: Brief | null;
  openNext?: { id: string; next: string };
}

/** Days of history that a save reads to find an open next step. */
const OPEN_NEXT_DATE_DIRS = 30;

async function findOpenNext(
  projectPath: string,
  line: WorkLine,
  supersedes: string[]
): Promise<SaveCheckpointResult['openNext']> {
  try {
    const { checkpoints } = await getAllCheckpointsInternal(projectPath, { dateDirs: OPEN_NEXT_DATE_DIRS });
    const open = findOpenNextCheckpoint(checkpoints, line);
    return open?.next && !supersedes.includes(open.id) ? { id: open.id, next: open.next } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Save a checkpoint as an individual file and return the active brief observed
 * during the save (avoids a second brief read in tool handlers).
 */
export async function saveCheckpointWithMeta(
  input: CheckpointInput,
  observed?: ObservedActor
): Promise<SaveCheckpointResult> {
  const projectPath = await resolveWorkspace(input.workspace);
  const timestamp = new Date().toISOString();
  if (input.supersedes !== undefined) {
    const ids = input.supersedes;
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !id.trim()) ||
        new Set(ids).size !== ids.length) {
      throw new Error('supersedes must contain one or more distinct checkpoint IDs');
    }
    validateTargets(ids, (await getAllCheckpointsInternal(projectPath)).checkpoints, timestamp);
  }

  // Run independent pre-write work concurrently: directory setup, git status,
  // git identity, and active brief lookup.
  const [, gitContext, gitIdentity, activeBrief] = await Promise.all([
    ensureMemoriesDir(projectPath),
    Promise.resolve(checkpointDependencies.getGitContext(projectPath)),
    (async (): Promise<{ name?: string; email?: string }> => {
      try {
        return (await checkpointDependencies.getGitIdentity?.(projectPath)) ?? {};
      } catch {
        return {};
      }
    })(),
    (async (): Promise<Brief | null> => {
      try {
        return await getActiveBriefResolved(projectPath);
      } catch {
        // Silently ignore — brief affinity is best-effort
        return null;
      }
    })()
  ]);

  const openNext = await findOpenNext(
    projectPath,
    { branch: gitContext.branch, briefId: activeBrief?.id },
    input.supersedes ?? []
  );

  // Generate deterministic ID
  const id = generateCheckpointId(timestamp, input.description);

  const checkpoint: Checkpoint = {
    id,
    timestamp,
    description: input.description
  };

  if (input.type) checkpoint.type = input.type;
  if (input.context) checkpoint.context = input.context;
  if (input.decision) checkpoint.decision = input.decision;
  if (input.alternatives && input.alternatives.length > 0) checkpoint.alternatives = input.alternatives;
  if (input.impact) checkpoint.impact = input.impact;
  if (input.evidence && input.evidence.length > 0) checkpoint.evidence = input.evidence;
  if (input.symbols && input.symbols.length > 0) checkpoint.symbols = input.symbols;
  if (input.supersedes) checkpoint.supersedes = input.supersedes;
  if (input.next) checkpoint.next = input.next;
  const confidence = normalizeConfidence(input.confidence);
  if (confidence !== undefined) checkpoint.confidence = confidence;
  if (input.unknowns && input.unknowns.length > 0) checkpoint.unknowns = input.unknowns;

  if (input.tags) checkpoint.tags = input.tags;

  // Set git context as nested object
  if (gitContext.branch || gitContext.commit || gitContext.files || gitContext.worktree) {
    checkpoint.git = gitContext;
  }

  try {
    let user: string | undefined;
    try {
      user = checkpointDependencies.getOsUsername?.();
    } catch {
      user = undefined;
    }

    const actor = assembleActor(
      observed,
      { user, gitUser: gitIdentity.name, gitEmail: gitIdentity.email },
      process.env
    );
    if (actor) checkpoint.actor = actor;
  } catch {
    // Backstop: identity failure never fails the save; the git context captured above stays as-is
  }

  // Auto-generate summary for long descriptions
  const summary = generateSummary(input.description);
  if (summary) {
    checkpoint.summary = summary;
  }

  // Attach active brief ID if one exists. Only briefId is set on new
  // checkpoints — the legacy `planId` field on the Checkpoint type is
  // populated by parseCheckpointFile when it reads older frontmatter, so
  // readers can still match by planId, but new writes do not emit it.
  if (activeBrief) {
    checkpoint.briefId = activeBrief.id;
  }

  // Determine file path
  const date = timestamp.split('T')[0]!;
  const memoriesDir = getMemoriesDir(projectPath);
  const dateDir = join(memoriesDir, date);

  // Ensure date directory exists
  await mkdir(dateDir, { recursive: true });

  // Use file lock on the date directory to prevent name collisions
  let savedFilePath: string | undefined;
  await withLock(dateDir, async () => {
    const { filePath, suffix } = await getAvailableCheckpointPath(dateDir, checkpoint);
    if (suffix > 0) {
      checkpoint.id = `${checkpoint.id}_${suffix}`;
    }

    // Atomic write (write to temp file, then rename)
    const tempPath = `${filePath}.tmp.${Date.now()}`;
    const content = formatCheckpoint(checkpoint);
    await writeFile(tempPath, content, 'utf-8');
    try {
      await rename(tempPath, filePath);
    } catch (error: any) {
      if (error.code === 'ENOENT' && process.platform === 'win32') {
        await writeFile(filePath, content, 'utf-8');
        try { await unlink(tempPath); } catch {}
      } else {
        throw error;
      }
    }
    savedFilePath = filePath;
  });

  if (savedFilePath) {
    checkpoint.filePath = savedFilePath;
  }

  // Auto-register project in cross-project registry before returning so
  // immediate cross-workspace recall can see the saved checkpoint.
  try {
    await registerProject(projectPath);
  } catch {
    // Silently ignore registration failures — this is best-effort
  }

  return { checkpoint, activeBrief, ...(openNext ? { openNext } : {}) };
}

/**
 * Save a checkpoint as an individual file
 * Uses atomic write-then-rename to prevent corruption
 */
export async function saveCheckpoint(
  input: CheckpointInput,
  observed?: ObservedActor
): Promise<Checkpoint> {
  return (await saveCheckpointWithMeta(input, observed)).checkpoint;
}

/**
 * In-memory per-day corpus cache with per-file incremental reuse.
 * Markdown on disk stays the source of truth: every read re-fingerprints the
 * directory (name + size + mtime + ctime + ino of each file) and only reads
 * and parses files whose stat fingerprint changed, so adding one checkpoint
 * to today's directory does not re-parse every earlier file in that day.
 */
interface CachedFileEntry {
  fingerprint: string;
  checkpoint: Checkpoint | null;
}

interface DayCacheEntry {
  fingerprint: string;
  files: Map<string, CachedFileEntry>;
  checkpoints: Checkpoint[];
  unreadable: string[];
}

const dayCache = new Map<string, DayCacheEntry>();
const DAY_CACHE_MAX_ENTRIES = 4096;
const DAY_LOAD_CONCURRENCY = 16;

let dayCacheFileReads = 0;

/** Test hook: drop all cached day entries. */
export function __clearDayCacheForTests(): void {
  dayCache.clear();
  dayCacheFileReads = 0;
}

/** Test hook: observe file reads performed by the day cache. */
export function __getDayCacheStatsForTests(): { fileReads: number } {
  return { fileReads: dayCacheFileReads };
}

interface FileFingerprint {
  file: string;
  fingerprint: string;
}

async function fingerprintDayFiles(dateDir: string, files: string[]): Promise<{
  dirFingerprint: string;
  fileFingerprints: FileFingerprint[];
}> {
  const fileFingerprints = await Promise.all(files.map(async (file): Promise<FileFingerprint> => {
    try {
      const stats = await stat(join(dateDir, file));
      // ctime + inode catch edits that preserve size and restore mtime:
      // ctime can't be set by touch/utimes, and atomic rewrites change the inode
      return {
        file,
        fingerprint: `${file}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}:${stats.ino}`
      };
    } catch {
      return { file, fingerprint: `${file}:gone` };
    }
  }));
  return {
    dirFingerprint: fileFingerprints.map(entry => entry.fingerprint).join('|'),
    fileFingerprints
  };
}

/** Checkpoints read from disk, with the paths of the files that could not be read. */
export interface CheckpointCorpus {
  checkpoints: Checkpoint[];
  unreadable: string[];
}

interface FingerprintedCorpus extends CheckpointCorpus {
  fingerprint: string;
}

async function loadDay(projectPath: string, date: string): Promise<FingerprintedCorpus> {
  const dateDir = join(getMemoriesDir(projectPath), date);

  let files: string[];
  try {
    files = await readdir(dateDir);
  } catch (error: any) {
    if (error.code === 'ENOENT') {
      dayCache.delete(dateDir);
      return { fingerprint: '', checkpoints: [], unreadable: [] };
    }
    throw error;
  }

  const mdFiles = files.filter(f => f.endsWith('.md')).sort();
  const jsonFiles = files.filter(f => f.endsWith('.json')).sort();
  const allFiles = [...mdFiles, ...jsonFiles];

  const { dirFingerprint: fingerprint, fileFingerprints } = await fingerprintDayFiles(dateDir, allFiles);
  const cached = dayCache.get(dateDir);
  if (cached && cached.fingerprint === fingerprint) {
    return { fingerprint, checkpoints: copyCheckpoints(cached.checkpoints), unreadable: [...cached.unreadable] };
  }

  const previousFiles = cached?.files;
  const nextFiles = new Map<string, CachedFileEntry>();
  const failedReads: string[] = [];

  const parsedEntries = await Promise.all(fileFingerprints.map(async ({ file, fingerprint: fileFp }): Promise<Checkpoint | null> => {
    const reused = previousFiles?.get(file);
    if (reused && reused.fingerprint === fileFp) {
      nextFiles.set(file, reused);
      return reused.checkpoint;
    }

    const filePath = join(dateDir, file);
    dayCacheFileReads += 1;
    let content: string;
    try {
      content = await readFile(filePath, 'utf-8');
    } catch (error: any) {
      failedReads.push(file);
      if (error.code !== 'ENOENT') nextFiles.set(file, { fingerprint: '', checkpoint: null });
      return null;
    }

    let checkpoint: Checkpoint | null = null;
    try {
      checkpoint = file.endsWith('.md')
        ? parseMarkdownCheckpoint(content, date, file)
        : parseJsonCheckpoint(content);
      checkpoint.filePath = filePath;
    } catch (error: any) {
      getLogger().warn(`skipping unreadable checkpoint: ${filePath} (${error?.message ?? 'unknown error'})`);
    }

    nextFiles.set(file, { fingerprint: fileFp, checkpoint });
    return checkpoint;
  }));

  const checkpoints = parsedEntries
    .filter((c): c is Checkpoint => c !== null)
    .sort((a, b) => compareIsoTimestamps(a.timestamp, b.timestamp));

  const unreadable = allFiles
    .filter(file => nextFiles.get(file)?.checkpoint === null)
    .map(file => join(dateDir, file));

  // A failed read can succeed on the next try without any change to the file.
  // The fingerprint names the failed files so that an incomplete search index is not reused.
  if (failedReads.length > 0) {
    dayCache.delete(dateDir);
    return { fingerprint: `${fingerprint}|unread:${failedReads.sort().join('|')}`, checkpoints, unreadable };
  }

  if (!dayCache.has(dateDir) && dayCache.size >= DAY_CACHE_MAX_ENTRIES) {
    const oldestKey = dayCache.keys().next().value;
    if (oldestKey !== undefined) dayCache.delete(oldestKey);
  }
  dayCache.set(dateDir, { fingerprint, files: nextFiles, checkpoints, unreadable });

  return { fingerprint, checkpoints: copyCheckpoints(checkpoints), unreadable: [...unreadable] };
}

/**
 * Shallow-copy each checkpoint so callers can't mutate cached entries through
 * top-level fields. Nested arrays (tags, git.files) stay shared — treat them
 * as read-only.
 */
function copyCheckpoints(checkpoints: Checkpoint[]): Checkpoint[] {
  return checkpoints.map(checkpoint => ({ ...checkpoint }));
}

/**
 * Get all checkpoints for a specific day
 */
export async function getCheckpointsForDay(
  projectPath: string,
  date: string
): Promise<Checkpoint[]> {
  const resolvedProjectPath = await resolveWorkspace(projectPath);
  const { checkpoints } = await loadDay(resolvedProjectPath, date);
  return checkpoints;
}

/**
 * Get all checkpoints across all date directories (no time filter).
 * Used for default recall when no date parameters are specified.
 * Scans directories newest-first and stops early when limit is reached.
 *
 * @param projectPath - Path to the project directory
 * @param limit - Optional max checkpoints to collect (stops scanning after enough)
 */
export async function getAllCheckpoints(
  projectPath: string,
  limit?: number
): Promise<Checkpoint[]> {
  const resolvedProjectPath = await resolveWorkspace(projectPath);
  const { checkpoints } = await getAllCheckpointsInternal(resolvedProjectPath, limit ? { limit } : {});
  return checkpoints;
}

/**
 * Like getAllCheckpoints (unlimited), but also returns a corpus fingerprint
 * derived from every date directory's file stats. Callers use it to key
 * derived in-memory state (the search index) that must invalidate whenever
 * any checkpoint file changes.
 */
export async function getAllCheckpointsWithFingerprint(
  projectPath: string
): Promise<FingerprintedCorpus> {
  const resolvedProjectPath = await resolveWorkspace(projectPath);
  return getAllCheckpointsInternal(resolvedProjectPath);
}

/** Internal variant when caller has already resolved and validated projectPath. */
export async function getAllCheckpointsWithFingerprintResolved(
  resolvedProjectPath: string
): Promise<FingerprintedCorpus> {
  return getAllCheckpointsInternal(resolvedProjectPath);
}

async function getAllCheckpointsInternal(
  projectPath: string,
  { limit, dateDirs: maxDateDirs }: { limit?: number; dateDirs?: number } = {}
): Promise<FingerprintedCorpus> {
  const memoriesDir = getMemoriesDir(projectPath);

  let entries: string[];
  try {
    entries = await readdir(memoriesDir);
  } catch (error: any) {
    if (error.code === 'ENOENT') {
      return { checkpoints: [], fingerprint: '', unreadable: [] };
    }
    throw error;
  }

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const dateDirs = entries.filter(e => datePattern.test(e)).sort().reverse().slice(0, maxDateDirs);

  const allCheckpoints: Checkpoint[] = [];
  const dayFingerprints: string[] = [];
  const unreadable: string[] = [];

  if (limit) {
    for (const dir of dateDirs) {
      const { checkpoints, fingerprint, unreadable: dayUnreadable } = await loadDay(projectPath, dir);
      allCheckpoints.push(...checkpoints);
      unreadable.push(...dayUnreadable);
      dayFingerprints.push(`${dir}#${fingerprint}`);
      // Early termination: stop scanning older directories once we have enough
      if (allCheckpoints.length >= limit) break;
    }
  } else {
    for (let i = 0; i < dateDirs.length; i += DAY_LOAD_CONCURRENCY) {
      const batch = dateDirs.slice(i, i + DAY_LOAD_CONCURRENCY);
      const loaded = await Promise.all(batch.map(async dir => ({
        dir,
        ...await loadDay(projectPath, dir)
      })));
      for (const { dir, checkpoints, fingerprint, unreadable: dayUnreadable } of loaded) {
        allCheckpoints.push(...checkpoints);
        unreadable.push(...dayUnreadable);
        dayFingerprints.push(`${dir}#${fingerprint}`);
      }
    }
  }

  // Sort newest first, then slice to limit
  const sorted = allCheckpoints.sort((a, b) => compareIsoTimestamps(b.timestamp, a.timestamp));
  const fingerprint = Bun.hash(dayFingerprints.join('\n')).toString(36);
  return {
    checkpoints: limit ? sorted.slice(0, limit) : sorted,
    fingerprint,
    unreadable
  };
}

/** Internal variant when caller has already resolved and validated projectPath. */
export async function findLatestCheckpointTimestampForBriefResolved(
  resolvedProjectPath: string,
  briefId: string,
  notBeforeDate?: string
): Promise<string | null> {
  const memoriesDir = getMemoriesDir(resolvedProjectPath);

  let entries: string[];
  try {
    entries = await readdir(memoriesDir);
  } catch (error: any) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  let dateDirs = entries.filter(e => datePattern.test(e)).sort().reverse();
  if (notBeforeDate) {
    // Date-dir names are zero-padded YYYY-MM-DD, so lexical compare == chronological.
    dateDirs = dateDirs.filter(dir => dir >= notBeforeDate);
  }

  for (const dir of dateDirs) {
    const { checkpoints } = await loadDay(resolvedProjectPath, dir);
    let latest: string | null = null;
    for (const checkpoint of checkpoints) {
      const affinity = checkpoint.briefId ?? checkpoint.planId;
      if (affinity !== briefId) continue;
      if (latest === null || compareIsoTimestamps(checkpoint.timestamp, latest) > 0) {
        latest = checkpoint.timestamp;
      }
    }
    if (latest !== null) {
      return latest;
    }
  }

  return null;
}

/**
 * Find the timestamp of the newest checkpoint that references a brief.
 *
 * Scans date directories newest-first; the first (newest) directory containing
 * a matching checkpoint holds the newest match, so we early-exit there. Matches
 * both `briefId` and the legacy `planId` affinity field. Returns null when no
 * checkpoint references the brief (or the project has no memories).
 *
 * `notBeforeDate` (YYYY-MM-DD) bounds the scan: date directories older than it
 * are skipped. A checkpoint can only reference a brief that already existed, so
 * passing the brief's creation date as the cutoff loses no matches while
 * keeping the common session-start case (a fresh brief over a large history)
 * from scanning and parsing the entire `.memories/` tree on every recall.
 */
export async function findLatestCheckpointTimestampForBrief(
  projectPath: string,
  briefId: string,
  notBeforeDate?: string
): Promise<string | null> {
  const resolvedProjectPath = await resolveWorkspace(projectPath);
  return findLatestCheckpointTimestampForBriefResolved(resolvedProjectPath, briefId, notBeforeDate);
}

/** Internal variant when caller has already resolved and validated projectPath. */
export async function loadDateRangeResolved(
  resolvedProjectPath: string,
  fromDate: string,
  toDate: string
): Promise<CheckpointCorpus> {
  const memoriesDir = getMemoriesDir(resolvedProjectPath);

  let entries: string[];
  try {
    entries = await readdir(memoriesDir);
  } catch (error: any) {
    if (error.code === 'ENOENT') {
      return { checkpoints: [], unreadable: [] };
    }
    throw error;
  }

  const from = new Date(fromDate).toISOString().slice(0, 10);
  const to = new Date(toDate).toISOString().slice(0, 10);
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const relevantDirs = entries
    .filter(e => datePattern.test(e) && e >= from && e <= to)
    .sort();

  const perDay: CheckpointCorpus[] = [];
  for (let i = 0; i < relevantDirs.length; i += DAY_LOAD_CONCURRENCY) {
    const batch = relevantDirs.slice(i, i + DAY_LOAD_CONCURRENCY);
    const loaded = await Promise.all(batch.map(dir => loadDay(resolvedProjectPath, dir)));
    perDay.push(...loaded);
  }
  const filtered = filterByDateRange(perDay.flatMap(day => day.checkpoints), fromDate, toDate);
  return {
    checkpoints: filtered.sort((a, b) => compareIsoTimestamps(a.timestamp, b.timestamp)),
    unreadable: perDay.flatMap(day => day.unreadable)
  };
}

/**
 * Get all checkpoints across a date range (inclusive)
 *
 * @param projectPath - Path to the project directory
 * @param fromDate - ISO 8601 timestamp or YYYY-MM-DD date
 * @param toDate - ISO 8601 timestamp or YYYY-MM-DD date
 */
export async function getCheckpointsForDateRange(
  projectPath: string,
  fromDate: string,
  toDate: string
): Promise<Checkpoint[]> {
  const resolvedProjectPath = await resolveWorkspace(projectPath);
  return (await loadDateRangeResolved(resolvedProjectPath, fromDate, toDate)).checkpoints;
}

export function filterByDateRange(checkpoints: Checkpoint[], fromDate: string, toDate: string): Checkpoint[] {
  const fromTimestamp = Date.parse(fromDate);
  const toTimestamp = Date.parse(toDate.includes('T') ? toDate : toDate + 'T23:59:59.999Z');
  return checkpoints.filter(checkpoint => {
    const checkpointTime = new Date(checkpoint.timestamp).getTime();
    return checkpointTime >= fromTimestamp && checkpointTime <= toTimestamp;
  });
}
