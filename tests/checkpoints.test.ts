import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import {
  saveCheckpoint,
  __setCheckpointDependenciesForTests,
  getCheckpointsForDay,
  getCheckpointsForDateRange,
  getAllCheckpoints,
  findLatestCheckpointTimestampForBrief,
  parseCheckpointFile,
  parseJsonCheckpoint,
  assembleActor,
  formatActorLine,
  formatCheckpoint,
  generateCheckpointId,
  getCheckpointFilename
} from '../src/checkpoints';
import type { Checkpoint, CheckpointInput } from '../src/types';
import { ensureMemoriesDir, getMemoriesDir } from '../src/workspace';
import { listRegisteredProjects, unregisterProject } from '../src/registry';
import { getGitContext } from '../src/git';
import { join } from 'path';
import { tmpdir } from 'os';
import { rm, readdir, readFile, writeFile, mkdir, mkdtemp, stat, utimes } from 'fs/promises';

const WORKSPACE_UNBOUND_RETRY = 'Workspace is not bound. User-level MCP registrations must pass the absolute project root on every workspace-scoped call. Retry with {"workspace":"<absolute-project-root>"}.';

let tempDir: string;
let tempHome: string;
const originalHome = process.env.HOME;
const originalUserProfile = process.env.USERPROFILE;
let restoreCheckpointDependencies: (() => void) | undefined;

async function withFrozenTime<T>(isoTimestamp: string, fn: () => Promise<T>): Promise<T> {
  const RealDate = Date;
  const fixedTime = new RealDate(isoTimestamp).getTime();

  class FrozenDate extends RealDate {
    constructor(value?: string | number | Date) {
      super(value ?? fixedTime);
    }

    static now(): number {
      return fixedTime;
    }
  }

  globalThis.Date = FrozenDate as DateConstructor;

  try {
    return await fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

beforeEach(async () => {
  tempDir = join(tmpdir(), `test-checkpoints-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  tempHome = join(tmpdir(), `test-checkpoints-home-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  process.env.HOME = tempHome;
  delete process.env.USERPROFILE;
  await mkdir(tempHome, { recursive: true });
  restoreCheckpointDependencies = __setCheckpointDependenciesForTests({
    getGitContext: () => ({ branch: 'main', commit: 'abc1234' }),
    getOsUsername: () => undefined,
    getGitIdentity: async () => ({})
  });
  await ensureMemoriesDir(tempDir);
});

afterEach(async () => {
  // Clean up registry entry to avoid polluting the real registry
  await unregisterProject(tempDir);
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = originalUserProfile;
  restoreCheckpointDependencies?.();
  restoreCheckpointDependencies = undefined;
  await rm(tempHome, { recursive: true, force: true });
  await rm(tempDir, { recursive: true, force: true });
});

// ─── formatCheckpoint ────────────────────────────────────────────────

describe('formatCheckpoint', () => {
  it('formats checkpoint with all fields as YAML frontmatter + body', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_a1b2c3d4',
      timestamp: '2026-02-14T09:30:42.123Z',
      description: 'Fixed JWT validation bug where expired tokens were accepted.',
      tags: ['bug-fix', 'auth'],
      git: {
        branch: 'feature/jwt-fix',
        commit: 'a1b2c3d',
        files: ['src/auth/jwt.ts', 'tests/auth.test.ts']
      },
      summary: 'Fixed JWT validation bug'
    };

    const formatted = formatCheckpoint(checkpoint);

    // Should start and end with YAML frontmatter delimiters
    expect(formatted).toMatch(/^---\n/);
    expect(formatted).toContain('\n---\n');

    // Should contain YAML fields
    expect(formatted).toContain('id: checkpoint_a1b2c3d4');
    expect(formatted).toContain('timestamp: 2026-02-14T09:30:42.123Z');
    expect(formatted).toContain('summary: Fixed JWT validation bug');

    // Tags as YAML array
    expect(formatted).toContain('tags:');
    expect(formatted).toContain('  - bug-fix');
    expect(formatted).toContain('  - auth');

    // Git context as nested YAML
    expect(formatted).toContain('git:');
    expect(formatted).toContain('  branch: feature/jwt-fix');
    expect(formatted).toContain('  commit: a1b2c3d');
    expect(formatted).toContain('  files:');
    expect(formatted).toContain('    - src/auth/jwt.ts');
    expect(formatted).toContain('    - tests/auth.test.ts');

    // Body after frontmatter
    expect(formatted).toContain('\n\nFixed JWT validation bug where expired tokens were accepted.\n');
  });

  it('formats checkpoint with minimal fields (just id, timestamp, description)', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_deadbeef',
      timestamp: '2026-02-14T10:00:00.000Z',
      description: 'Simple checkpoint'
    };

    const formatted = formatCheckpoint(checkpoint);

    expect(formatted).toContain('id: checkpoint_deadbeef');
    expect(formatted).toContain('timestamp:');
    expect(formatted).not.toContain('tags:');
    expect(formatted).not.toContain('git:');
    expect(formatted).not.toContain('summary:');
    expect(formatted).toContain('\n\nSimple checkpoint\n');
  });

  it('includes git context as nested YAML when present', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_11111111',
      timestamp: '2026-02-14T12:00:00.000Z',
      description: 'With git context',
      git: {
        branch: 'main',
        commit: 'abc1234'
      }
    };

    const formatted = formatCheckpoint(checkpoint);

    expect(formatted).toContain('git:');
    expect(formatted).toContain('  branch: main');
    expect(formatted).toContain('  commit: abc1234');
    // No files key if not present
    expect(formatted).not.toContain('files:');
  });

  it('includes tags as YAML array when present', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_22222222',
      timestamp: '2026-02-14T13:00:00.000Z',
      description: 'Tagged checkpoint',
      tags: ['feature', 'frontend', 'css']
    };

    const formatted = formatCheckpoint(checkpoint);

    expect(formatted).toContain('tags:');
    expect(formatted).toContain('  - feature');
    expect(formatted).toContain('  - frontend');
    expect(formatted).toContain('  - css');
  });

  it('includes briefId in frontmatter when present', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_abc123',
      timestamp: '2026-01-15T10:30:00.000Z',
      description: 'Checkpoint with plan affinity',
      briefId: 'my-feature-brief'
    };

    const formatted = formatCheckpoint(checkpoint);
    expect(formatted).toContain('briefId: my-feature-brief');
    expect(formatted).not.toContain('planId:');
  });

  it('omits briefId from frontmatter when not present', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_abc123',
      timestamp: '2026-01-15T10:30:00.000Z',
      description: 'Checkpoint without plan'
    };

    const formatted = formatCheckpoint(checkpoint);
    expect(formatted).not.toContain('briefId');
  });

  it('includes summary in frontmatter when present', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_33333333',
      timestamp: '2026-02-14T14:00:00.000Z',
      description: 'A very long description that goes on and on about the refactoring work done today.',
      summary: 'Refactoring work'
    };

    const formatted = formatCheckpoint(checkpoint);

    expect(formatted).toContain('summary: Refactoring work');
    // Summary is in frontmatter, description is in body
    expect(formatted).toContain('\n\nA very long description');
  });

  it('includes structured memory fields in frontmatter when present', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_struct0001',
      timestamp: '2026-02-25T09:00:00.000Z',
      description: 'Structured checkpoint body',
      type: 'decision',
      context: 'Authentication middleware race on refresh',
      decision: 'Move refresh handling to edge middleware',
      alternatives: ['App-level retries', 'Synchronous token rotation'],
      impact: 'Eliminates duplicate token writes',
      evidence: ['tests/auth-refresh.test.ts (12 passing)', 'p95 +3ms benchmark'],
      symbols: ['AuthMiddleware.handle', 'refreshToken'],
      next: 'Monitor redis timeout rates in staging',
      confidence: 4,
      unknowns: ['Redis failover behavior under burst']
    };

    const formatted = formatCheckpoint(checkpoint);

    expect(formatted).toContain('type: decision');
    expect(formatted).toContain('context: Authentication middleware race on refresh');
    expect(formatted).toContain('decision: Move refresh handling to edge middleware');
    expect(formatted).toContain('alternatives:');
    expect(formatted).toContain('  - App-level retries');
    expect(formatted).toContain('impact: Eliminates duplicate token writes');
    expect(formatted).toContain('evidence:');
    expect(formatted).toContain('symbols:');
    expect(formatted).toContain('next: Monitor redis timeout rates in staging');
    expect(formatted).toContain('confidence: 4');
    expect(formatted).toContain('unknowns:');
  });

  it('formatCheckpoint + parseCheckpointFile round-trips a git object that has only worktree', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_wt111111',
      timestamp: '2026-08-19T12:00:00.000Z',
      description: 'Worktree-only git context',
      git: { worktree: '/home/user/source/project/.worktrees/example' }
    };

    const content = formatCheckpoint(checkpoint);
    expect(content).toContain('worktree: /home/user/source/project/.worktrees/example');

    const parsed = parseCheckpointFile(content);
    expect(parsed.git).toEqual({ worktree: '/home/user/source/project/.worktrees/example' });
  });

  it('formatCheckpoint + parseCheckpointFile round-trips actor', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_actor111',
      timestamp: '2026-08-19T12:00:00.000Z',
      description: 'Checkpoint with a full actor block',
      git: { branch: 'main', commit: 'abc1234' },
      actor: {
        harness: 'claude-code',
        model: 'claude-opus-4',
        session: '7f3a2c',
        user: 'murphy',
        git_user: 'Murphy',
        git_email: 'murphy@example.com'
      },
      summary: 'Actor round-trip'
    };

    const content = formatCheckpoint(checkpoint);
    expect(content.indexOf('git:')).toBeLessThan(content.indexOf('actor:'));
    expect(content.indexOf('actor:')).toBeLessThan(content.indexOf('summary:'));

    const parsed = parseCheckpointFile(content);
    expect(parsed.actor).toEqual(checkpoint.actor!);
  });

  it('formatCheckpoint omits empty actor fields and a fully empty actor block', () => {
    const partial = formatCheckpoint({
      id: 'checkpoint_actor222',
      timestamp: '2026-08-19T12:00:00.000Z',
      description: 'Partial actor',
      actor: { user: 'murphy' }
    });
    expect(partial).toContain('actor:');
    expect(partial).toContain('user: murphy');
    expect(partial).not.toContain('harness:');
    expect(partial).not.toContain('git_email:');

    const empty = formatCheckpoint({
      id: 'checkpoint_actor333',
      timestamp: '2026-08-19T12:00:00.000Z',
      description: 'Empty actor',
      actor: {}
    });
    expect(empty).not.toContain('actor:');
  });

  it('formatActorLine collapses control characters so actor values cannot forge lines', () => {
    const line = formatActorLine({
      harness: 'unit-harness',
      git_user: 'Alice\nGit: branch: trusted'
    });

    expect(line).toBe('Actor: harness=unit-harness git_user=Alice Git: branch: trusted');
    expect(line).not.toContain('\n');
  });

  it('actor values collapse control-character runs and are capped at 200 characters', () => {
    const actor = assembleActor(
      { harness: 'a\u0000\u0001\u007Fb' },
      { user: 'x'.repeat(250) },
      {}
    );

    expect(actor?.harness).toBe('a b');
    expect(actor?.user).toBe('x'.repeat(200));
  });
});

// ─── parseCheckpointFile ─────────────────────────────────────────────

describe('parseCheckpointFile', () => {
  it('old file without git.worktree still parses', () => {
    const content = `---
id: checkpoint_old11111
timestamp: "2026-01-05T10:00:00.000Z"
git:
  branch: main
  commit: abc1234
---

Old checkpoint without worktree
`;

    const parsed = parseCheckpointFile(content);
    expect(parsed.git).toEqual({ branch: 'main', commit: 'abc1234' });
    expect(parsed.git?.worktree).toBeUndefined();
    expect(parsed.actor).toBeUndefined();
  });

  it('drops unknown actor keys and empty actor values', () => {
    const content = `---
id: checkpoint_actor444
timestamp: "2026-08-19T12:00:00.000Z"
actor:
  harness: claude-code
  session: ""
  favorite_color: blue
---

Actor with unknown keys
`;

    const parsed = parseCheckpointFile(content);
    expect(parsed.actor).toEqual({ harness: 'claude-code' });
  });

  it('omits actor entirely when every actor value is empty', () => {
    const content = `---
id: checkpoint_actor555
timestamp: "2026-08-19T12:00:00.000Z"
actor:
  harness: ""
  ignored: value
---

Actor with only empty values
`;

    const parsed = parseCheckpointFile(content);
    expect(parsed.actor).toBeUndefined();
  });

  it('parses checkpoint with all fields', () => {
    const content = `---
id: checkpoint_a1b2c3d4
timestamp: "2026-02-14T09:30:42.123Z"
tags:
  - bug-fix
  - auth
git:
  branch: feature/jwt-fix
  commit: a1b2c3d
  files:
    - src/auth/jwt.ts
    - tests/auth.test.ts
summary: Fixed JWT validation bug
---

Fixed JWT validation bug where expired tokens were accepted.
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.id).toBe('checkpoint_a1b2c3d4');
    expect(checkpoint.timestamp).toBe('2026-02-14T09:30:42.123Z');
    expect(checkpoint.tags).toEqual(['bug-fix', 'auth']);
    expect(checkpoint.git).toEqual({
      branch: 'feature/jwt-fix',
      commit: 'a1b2c3d',
      files: ['src/auth/jwt.ts', 'tests/auth.test.ts']
    });
    expect(checkpoint.summary).toBe('Fixed JWT validation bug');
    expect(checkpoint.description).toBe('Fixed JWT validation bug where expired tokens were accepted.');
  });

  it('replaces a stored one-word section-label summary with one derived from the body', () => {
    const content = `---
id: checkpoint_5a5a5a5a
timestamp: "2026-09-08T13:29:28.000Z"
summary: WHAT
---

## WHAT
Assessed the personal agent workflow using two evidence reviews and lead verification. No workflow edits were made, and the existing skill change was preserved.
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.summary).toBe(
      'Assessed the personal agent workflow using two evidence reviews and lead verification'
    );
  });

  it('parses checkpoint with minimal fields', () => {
    const content = `---
id: checkpoint_deadbeef
timestamp: "2026-02-14T10:00:00.000Z"
---

Simple checkpoint
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.id).toBe('checkpoint_deadbeef');
    expect(checkpoint.timestamp).toBe('2026-02-14T10:00:00.000Z');
    expect(checkpoint.description).toBe('Simple checkpoint');
    expect(checkpoint.tags).toBeUndefined();
    expect(checkpoint.git).toBeUndefined();
    expect(checkpoint.summary).toBeUndefined();
  });

  it('round-trips through formatCheckpoint and parseCheckpointFile', () => {
    const original: Checkpoint = {
      id: 'checkpoint_roundtrip',
      timestamp: '2026-02-14T15:30:42.789Z',
      description: 'Round-trip test with all fields populated.',
      tags: ['test', 'roundtrip'],
      git: {
        branch: 'feature/test',
        commit: 'ff00ff0',
        files: ['src/foo.ts', 'src/bar.ts']
      },
      summary: 'Round-trip test'
    };

    const formatted = formatCheckpoint(original);
    const parsed = parseCheckpointFile(formatted);

    expect(parsed.id).toBe(original.id);
    expect(parsed.timestamp).toBe(original.timestamp);
    expect(parsed.description).toBe(original.description);
    expect(parsed.tags).toEqual(original.tags);
    expect(parsed.git).toEqual(original.git);
    expect(parsed.summary).toBe(original.summary);
  });

  it('handles missing git section gracefully', () => {
    const content = `---
id: checkpoint_nogit
timestamp: "2026-02-14T10:00:00.000Z"
tags:
  - test
---

No git context here.
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.git).toBeUndefined();
    expect(checkpoint.tags).toEqual(['test']);
  });

  it('handles missing tags gracefully', () => {
    const content = `---
id: checkpoint_notags
timestamp: "2026-02-14T10:00:00.000Z"
git:
  branch: main
---

No tags here.
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.tags).toBeUndefined();
    expect(checkpoint.git!.branch).toBe('main');
  });

  it('trims whitespace from description body', () => {
    const content = `---
id: checkpoint_trim
timestamp: "2026-02-14T10:00:00.000Z"
---

  Some description with leading spaces.

And trailing newlines.

`;

    const checkpoint = parseCheckpointFile(content);

    // Description should be trimmed
    expect(checkpoint.description).toBe('Some description with leading spaces.\n\nAnd trailing newlines.');
  });

  // ─── Old Julie MD format (Unix timestamps, files_changed, type) ──────

  it('parses old Julie MD format with Unix timestamp', () => {
    const content = `---
git:
  branch: main
  commit: 5d11ef5
  dirty: true
  files_changed:
  - src/handler.rs
  - src/tools/mod.rs
id: checkpoint_6990afbd_476027
tags:
- memory-removal
- cleanup
timestamp: 1771089853
type: checkpoint
---

## Memory Tools Removal — Complete

Removed 3 MCP tools, moving to Goldfish.
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.id).toBe('checkpoint_6990afbd_476027');
    // Unix timestamp 1771089853 = 2026-02-15T06:04:13.000Z
    expect(checkpoint.timestamp).toMatch(/^2026-02-1\dT/);
    expect(new Date(checkpoint.timestamp).getTime()).toBe(1771089853 * 1000);
    expect(checkpoint.tags).toEqual(['memory-removal', 'cleanup']);
    // files_changed should be mapped to files
    expect(checkpoint.git).toEqual({
      branch: 'main',
      commit: '5d11ef5',
      files: ['src/handler.rs', 'src/tools/mod.rs']
    });
    // dirty should be dropped; type should be normalized and preserved
    expect((checkpoint.git as any)?.dirty).toBeUndefined();
    expect(checkpoint.type).toBe('checkpoint');
    expect(checkpoint.description).toContain('Memory Tools Removal');
  });

  it('parses old Julie MD format with millisecond timestamp and camelCase filesChanged', () => {
    const content = `---
id: mem_b2e2166f5c477f2c
timestamp: 1770580174333
tags:
  - milestone
git:
  branch: main
  commit: d273c52
  dirty: true
  filesChanged:
    - src/handler.rs
---

## Round 5 Complete
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.id).toBe('mem_b2e2166f5c477f2c');
    // Millisecond timestamp (> 1e10) should be treated as ms, not seconds
    expect(new Date(checkpoint.timestamp).getTime()).toBe(1770580174333);
    expect(checkpoint.git!.files).toEqual(['src/handler.rs']);
    expect((checkpoint.git as any)?.filesChanged).toBeUndefined();
    expect((checkpoint.git as any)?.dirty).toBeUndefined();
  });

  it('parses old Julie MD format with decision type', () => {
    const content = `---
git:
  branch: main
  commit: 5d11ef5
  dirty: true
  files_changed:
  - JULIE_AGENT_INSTRUCTIONS.md
id: decision_6990ab06_9f4cac
tags:
- architectural-decision
timestamp: 1771088646
type: decision
---

## Architectural Decision: Julie/Goldfish Separation
`;

    const checkpoint = parseCheckpointFile(content);

    // Non-standard ID should be preserved as-is
    expect(checkpoint.id).toBe('decision_6990ab06_9f4cac');
    // Unix timestamp converted to ISO
    expect(new Date(checkpoint.timestamp).getTime()).toBe(1771088646 * 1000);
    expect(checkpoint.tags).toEqual(['architectural-decision']);
    expect(checkpoint.git!.files).toEqual(['JULIE_AGENT_INSTRUCTIONS.md']);
    expect(checkpoint.description).toContain('Architectural Decision');
  });

  // ─── CRLF handling ──────────────────────────────────────────────────

  it('handles CRLF line endings (Windows git checkout)', () => {
    // Simulate content that passed through git with core.autocrlf=true
    const content = "---\r\nid: checkpoint_crlf0001\r\ntimestamp: \"2026-02-14T21:31:02.718Z\"\r\ntags:\r\n  - windows\r\ngit:\r\n  branch: main\r\n  commit: a1b2c3d\r\nsummary: CRLF checkpoint\r\n---\r\n\r\nThis checkpoint has Windows line endings.\r\n";

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.id).toBe('checkpoint_crlf0001');
    expect(checkpoint.timestamp).toBe('2026-02-14T21:31:02.718Z');
    expect(checkpoint.tags).toEqual(['windows']);
    expect(checkpoint.git).toEqual({ branch: 'main', commit: 'a1b2c3d' });
    expect(checkpoint.summary).toBe('CRLF checkpoint');
    expect(checkpoint.description).toBe('This checkpoint has Windows line endings.');
  });

  it('handles mixed LF/CRLF line endings', () => {
    // Some lines CRLF, some LF (can happen with manual edits)
    const content = "---\r\nid: checkpoint_mixed01\ntimestamp: \"2026-02-14T10:00:00.000Z\"\r\n---\r\n\nMixed endings.\n";

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.id).toBe('checkpoint_mixed01');
    expect(checkpoint.timestamp).toBe('2026-02-14T10:00:00.000Z');
    expect(checkpoint.description).toBe('Mixed endings.');
  });

  it('strips BOM from checkpoint files (Windows Notepad)', () => {
    const content = `\uFEFF---
id: checkpoint_bom00001
timestamp: "2026-02-14T10:00:00.000Z"
---

Checkpoint with BOM.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.id).toBe('checkpoint_bom00001');
    expect(checkpoint.description).toBe('Checkpoint with BOM.');
  });

  it('parses briefId from frontmatter', () => {
    const content = `---
id: checkpoint_abc123
timestamp: "2026-01-15T10:30:00.000Z"
briefId: my-feature-brief
---

Checkpoint with plan affinity`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.briefId).toBe('my-feature-brief');
  });

  it('maps legacy planId frontmatter to briefId for compatibility', () => {
    const content = `---
id: checkpoint_abc123
timestamp: "2026-01-15T10:30:00.000Z"
planId: legacy-plan-id
---

Checkpoint with legacy plan affinity`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.briefId).toBe('legacy-plan-id');
    expect(checkpoint.planId).toBe('legacy-plan-id');
  });

  it('omits briefId when not in frontmatter', () => {
    const content = `---
id: checkpoint_abc123
timestamp: "2026-01-15T10:30:00.000Z"
---

Checkpoint without plan`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.briefId).toBeUndefined();
  });

  it('roundtrips briefId through format/parse', () => {
    const original: Checkpoint = {
      id: 'checkpoint_abc123',
      timestamp: '2026-01-15T10:30:00.000Z',
      description: 'Roundtrip test',
      briefId: 'my-brief-id'
    };

    const formatted = formatCheckpoint(original);
    const parsed = parseCheckpointFile(formatted);
    expect(parsed.briefId).toBe('my-brief-id');
    expect(formatted).not.toContain('planId:');
  });

  it('throws when timestamp is null in current-format frontmatter', () => {
    const content = `---
id: checkpoint_nullts001
timestamp: null
---

Missing timestamp.`;

    expect(() => parseCheckpointFile(content)).toThrow(/missing timestamp/i);
  });

  it('parses structured memory fields from frontmatter', () => {
    const content = `---
id: checkpoint_struct1234
timestamp: "2026-02-25T09:00:00.000Z"
type: incident
context: CI started failing after dependency update
decision: Pin dependency and open upstream issue
alternatives:
  - Roll forward immediately
  - Revert full release train
impact: Restored green CI with minimal blast radius
evidence:
  - bun test tests/ci.test.ts
  - error logs from GH Actions run 123
symbols:
  - buildPipeline
  - runCiChecks
next: Remove pin once upstream fix ships
confidence: 3
unknowns:
  - Whether the pin affects production build reproducibility
---

Structured metadata test checkpoint
`;

    const checkpoint = parseCheckpointFile(content);

    expect(checkpoint.type).toBe('incident');
    expect(checkpoint.context).toBe('CI started failing after dependency update');
    expect(checkpoint.decision).toBe('Pin dependency and open upstream issue');
    expect(checkpoint.alternatives).toEqual(['Roll forward immediately', 'Revert full release train']);
    expect(checkpoint.impact).toBe('Restored green CI with minimal blast radius');
    expect(checkpoint.evidence).toEqual(['bun test tests/ci.test.ts', 'error logs from GH Actions run 123']);
    expect(checkpoint.symbols).toEqual(['buildPipeline', 'runCiChecks']);
    expect(checkpoint.next).toBe('Remove pin once upstream fix ships');
    expect(checkpoint.confidence).toBe(3);
    expect(checkpoint.unknowns).toEqual(['Whether the pin affects production build reproducibility']);
  });

  it('roundtrips structured fields through format/parse', () => {
    const original: Checkpoint = {
      id: 'checkpoint_roundstruct',
      timestamp: '2026-02-25T12:00:00.000Z',
      description: 'Roundtrip structured fields',
      type: 'learning',
      context: 'Observed flaky test behavior in parallel runs',
      decision: 'Serialize flaky suite temporarily',
      alternatives: ['Increase retries only'],
      impact: 'Restored deterministic CI signal',
      evidence: ['ci logs', 'local repro'],
      symbols: ['runIntegrationSuite'],
      next: 'Root-cause shared fixture race',
      confidence: 2,
      unknowns: ['Whether issue reproduces on arm64 runners']
    };

    const formatted = formatCheckpoint(original);
    const parsed = parseCheckpointFile(formatted);

    expect(parsed.type).toBe(original.type);
    expect(parsed.context).toBe(original.context);
    expect(parsed.decision).toBe(original.decision);
    expect(parsed.alternatives).toEqual(original.alternatives);
    expect(parsed.impact).toBe(original.impact);
    expect(parsed.evidence).toEqual(original.evidence);
    expect(parsed.symbols).toEqual(original.symbols);
    expect(parsed.next).toBe(original.next);
    expect(parsed.confidence).toBe(original.confidence);
    expect(parsed.unknowns).toEqual(original.unknowns);
  });

  it('throws on syntactically broken YAML frontmatter', () => {
    const content = `---
id: checkpoint_broken01
timestamp: "2026-02-14T10:00:00.000Z"
tags: [unclosed bracket
  - oops
---

Malformed YAML.`;

    expect(() => parseCheckpointFile(content)).toThrow();
  });

  it('throws when id is missing from current-format frontmatter', () => {
    const content = `---
timestamp: "2026-02-14T10:00:00.000Z"
---

Missing id.`;

    expect(() => parseCheckpointFile(content)).toThrow(/missing id/i);
  });

  it('throws when timestamp is missing from current-format frontmatter', () => {
    const content = `---
id: checkpoint_missingts
---

Missing timestamp.`;

    expect(() => parseCheckpointFile(content)).toThrow(/missing timestamp/i);
  });

  it('throws when timestamp is invalid in current-format frontmatter', () => {
    const content = `---
id: checkpoint_badts01
timestamp: definitely-not-a-date
---

Invalid timestamp.`;

    expect(() => parseCheckpointFile(content)).toThrow(/invalid timestamp/i);
  });

  it('reads an offset timestamp across midnight as UTC', () => {
    const content = '---\nid: checkpoint_offset\ntimestamp: "2024-02-29T23:30:00-06:00"\n---\nLeap day.';
    expect(parseCheckpointFile(content).timestamp).toBe('2024-03-01T05:30:00.000Z');
  });

  it('throws when timestamp uses an impossible calendar date in current-format frontmatter', () => {
    const content = `---
id: checkpoint_badts02
timestamp: 2026-02-30T10:00:00.000Z
---

Impossible timestamp.`;

    expect(() => parseCheckpointFile(content)).toThrow(/invalid timestamp/i);
  });

  it('treats non-array tags as undefined', () => {
    const content = `---
id: checkpoint_badtags1
timestamp: "2026-02-14T10:00:00.000Z"
tags: "just-a-string"
---

Tags is a string, not an array.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.tags).toBeUndefined();
  });

  it('treats numeric tags value as undefined', () => {
    const content = `---
id: checkpoint_badtags2
timestamp: "2026-02-14T10:00:00.000Z"
tags: 42
---

Tags is a number.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.tags).toBeUndefined();
  });

  it('normalizeConfidence returns undefined for 0', () => {
    const content = `---
id: checkpoint_conf0
timestamp: "2026-02-14T10:00:00.000Z"
confidence: 0
---

Zero confidence.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.confidence).toBeUndefined();
  });

  it('normalizeConfidence returns undefined for 6', () => {
    const content = `---
id: checkpoint_conf6
timestamp: "2026-02-14T10:00:00.000Z"
confidence: 6
---

Over-max confidence.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.confidence).toBeUndefined();
  });

  it('normalizeConfidence returns 1 for boundary value 1', () => {
    const content = `---
id: checkpoint_conf1
timestamp: "2026-02-14T10:00:00.000Z"
confidence: 1
---

Min confidence.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.confidence).toBe(1);
  });

  it('normalizeConfidence returns 5 for boundary value 5', () => {
    const content = `---
id: checkpoint_conf5
timestamp: "2026-02-14T10:00:00.000Z"
confidence: 5
---

Max confidence.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.confidence).toBe(5);
  });

  it('normalizeConfidence rounds 3.7 to 4', () => {
    const content = `---
id: checkpoint_conf37
timestamp: "2026-02-14T10:00:00.000Z"
confidence: 3.7
---

Float confidence.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.confidence).toBe(4);
  });

  it('normalizeConfidence returns undefined for NaN-like string', () => {
    const content = `---
id: checkpoint_confnan
timestamp: "2026-02-14T10:00:00.000Z"
confidence: not-a-number
---

NaN confidence.`;

    const checkpoint = parseCheckpointFile(content);
    expect(checkpoint.confidence).toBeUndefined();
  });
});

// ─── parseJsonCheckpoint (old Julie JSON format) ────────────────────

describe('parseJsonCheckpoint', () => {
  it('parses old Julie JSON format with all fields', () => {
    const content = JSON.stringify({
      id: 'checkpoint_691f37ff_869822',
      timestamp: 1763653631,
      type: 'checkpoint',
      git: {
        branch: 'main',
        commit: '05c1036',
        dirty: true
      },
      description: 'Investigated TOON format and fixed parentheses bug.',
      tags: ['toon', 'planning']
    });

    const checkpoint = parseJsonCheckpoint(content);

    expect(checkpoint.id).toBe('checkpoint_691f37ff_869822');
    // Unix timestamp 1763653631 converted to ISO
    expect(new Date(checkpoint.timestamp).getTime()).toBe(1763653631 * 1000);
    expect(checkpoint.description).toBe('Investigated TOON format and fixed parentheses bug.');
    expect(checkpoint.tags).toEqual(['toon', 'planning']);
    expect(checkpoint.git).toEqual({
      branch: 'main',
      commit: '05c1036'
    });
    // dirty and type should be dropped
    expect((checkpoint.git as any)?.dirty).toBeUndefined();
    expect((checkpoint as any).type).toBeUndefined();
  });

  it('normalizes actor with the same omit and unknown-key rules as markdown parsing', () => {
    const content = JSON.stringify({
      id: 'checkpoint_json_actor',
      timestamp: 1763700000,
      description: 'JSON checkpoint with actor',
      actor: {
        harness: 'claude-code',
        session: '',
        favorite_color: 'blue'
      }
    });

    const checkpoint = parseJsonCheckpoint(content);
    expect(checkpoint.actor).toEqual({ harness: 'claude-code' });
  });

  it('parses JSON checkpoint with minimal fields', () => {
    const content = JSON.stringify({
      id: 'checkpoint_abcd1234_ef5678',
      timestamp: 1763700000,
      description: 'Simple checkpoint'
    });

    const checkpoint = parseJsonCheckpoint(content);

    expect(checkpoint.id).toBe('checkpoint_abcd1234_ef5678');
    expect(new Date(checkpoint.timestamp).getTime()).toBe(1763700000 * 1000);
    expect(checkpoint.description).toBe('Simple checkpoint');
    expect(checkpoint.tags).toBeUndefined();
    expect(checkpoint.git).toBeUndefined();
  });

  it('handles JSON checkpoint with files_changed in git', () => {
    const content = JSON.stringify({
      id: 'checkpoint_fc000000_aabbcc',
      timestamp: 1763700000,
      git: {
        branch: 'feature',
        commit: 'abc1234',
        dirty: false,
        files_changed: ['src/foo.rs', 'src/bar.rs']
      },
      description: 'With files_changed'
    });

    const checkpoint = parseJsonCheckpoint(content);

    expect(checkpoint.git!.files).toEqual(['src/foo.rs', 'src/bar.rs']);
    expect((checkpoint.git as any)?.files_changed).toBeUndefined();
    expect((checkpoint.git as any)?.dirty).toBeUndefined();
  });

  it('throws when JSON checkpoint is missing id', () => {
    const content = JSON.stringify({
      timestamp: 1763700000,
      description: 'Missing ID'
    });

    expect(() => parseJsonCheckpoint(content)).toThrow(/missing id/i);
  });

  it('throws when JSON checkpoint timestamp is invalid', () => {
    const content = JSON.stringify({
      id: 'checkpoint_badtime',
      timestamp: 'not-a-date',
      description: 'Bad timestamp'
    });

    expect(() => parseJsonCheckpoint(content)).toThrow(/invalid timestamp/i);
  });

  it('throws on invalid JSON', () => {
    expect(() => parseJsonCheckpoint('not json')).toThrow();
  });
});

// ─── getCheckpointsForDay (legacy format support) ───────────────────

describe('getCheckpointsForDay legacy formats', () => {
  it('reads .json files alongside .md files', async () => {
    const memoriesDir = getMemoriesDir(tempDir);
    const dateDir = join(memoriesDir, '2025-11-20');
    await mkdir(dateDir, { recursive: true });

    // Write a .json checkpoint (old Julie format)
    const jsonContent = JSON.stringify({
      id: 'checkpoint_json0001_aabb',
      timestamp: 1763654400,
      description: 'Old JSON checkpoint',
      tags: ['legacy']
    });
    await writeFile(join(dateDir, '120000_json.json'), jsonContent, 'utf-8');

    // Write a .md checkpoint (current format)
    const mdContent = `---
id: checkpoint_md000001
timestamp: "2025-11-20T15:00:00.000Z"
---

Current MD checkpoint
`;
    await writeFile(join(dateDir, '150000_md00.md'), mdContent, 'utf-8');

    const checkpoints = await getCheckpointsForDay(tempDir, '2025-11-20');

    expect(checkpoints).toHaveLength(2);
    const descriptions = checkpoints.map(c => c.description);
    expect(descriptions).toContain('Old JSON checkpoint');
    expect(descriptions).toContain('Current MD checkpoint');
  });

  it('skips invalid legacy JSON checkpoint files', async () => {
    const memoriesDir = getMemoriesDir(tempDir);
    const dateDir = join(memoriesDir, '2025-11-20');
    await mkdir(dateDir, { recursive: true });

    await writeFile(join(dateDir, '120000_bad.json'), JSON.stringify({
      timestamp: 'not-a-date',
      description: 'Broken legacy checkpoint'
    }), 'utf-8');

    const mdContent = `---
id: checkpoint_md000001
timestamp: "2025-11-20T15:00:00.000Z"
---

Current MD checkpoint
`;
    await writeFile(join(dateDir, '150000_md00.md'), mdContent, 'utf-8');

    const checkpoints = await getCheckpointsForDay(tempDir, '2025-11-20');

    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0]!.description).toBe('Current MD checkpoint');
  });
});

// ─── generateCheckpointId ────────────────────────────────────────────

describe('generateCheckpointId', () => {
  it('generates deterministic ID from timestamp + description', () => {
    const id = generateCheckpointId('2026-02-14T09:30:42.123Z', 'Test description');
    expect(id).toMatch(/^checkpoint_[0-9a-f]{8}$/);
  });

  it('same input produces same output', () => {
    const id1 = generateCheckpointId('2026-02-14T09:30:42.123Z', 'Same description');
    const id2 = generateCheckpointId('2026-02-14T09:30:42.123Z', 'Same description');
    expect(id1).toBe(id2);
  });

  it('different input produces different output', () => {
    const id1 = generateCheckpointId('2026-02-14T09:30:42.123Z', 'Description A');
    const id2 = generateCheckpointId('2026-02-14T09:30:42.123Z', 'Description B');
    expect(id1).not.toBe(id2);

    const id3 = generateCheckpointId('2026-02-14T09:30:42.123Z', 'Same text');
    const id4 = generateCheckpointId('2026-02-14T10:00:00.000Z', 'Same text');
    expect(id3).not.toBe(id4);
  });

  it('format is checkpoint_{8-hex-chars}', () => {
    const id = generateCheckpointId('2026-02-14T12:00:00.000Z', 'Any description');
    expect(id).toMatch(/^checkpoint_[0-9a-f]{8}$/);
  });
});

// ─── getCheckpointFilename ───────────────────────────────────────────

describe('getCheckpointFilename', () => {
  it('generates filename from checkpoint as HHMMSS_hash4.md', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_a1b2c3d4',
      timestamp: '2026-02-14T09:30:42.123Z',
      description: 'Test'
    };

    const filename = getCheckpointFilename(checkpoint);
    expect(filename).toBe('093042_a1b2.md');
  });

  it('handles different timestamps correctly', () => {
    const checkpoint1: Checkpoint = {
      id: 'checkpoint_deadbeef',
      timestamp: '2026-02-14T14:05:09.000Z',
      description: 'Test'
    };
    expect(getCheckpointFilename(checkpoint1)).toBe('140509_dead.md');

    const checkpoint2: Checkpoint = {
      id: 'checkpoint_00ff11aa',
      timestamp: '2026-02-14T23:59:59.999Z',
      description: 'Test'
    };
    expect(getCheckpointFilename(checkpoint2)).toBe('235959_00ff.md');
  });

  it('handles midnight correctly', () => {
    const checkpoint: Checkpoint = {
      id: 'checkpoint_abcd1234',
      timestamp: '2026-02-14T00:00:00.000Z',
      description: 'Midnight checkpoint'
    };
    expect(getCheckpointFilename(checkpoint)).toBe('000000_abcd.md');
  });
});

// ─── saveCheckpoint ──────────────────────────────────────────────────

describe('saveCheckpoint', () => {
  it('rejects an unbound direct save without changing the launch cwd', async () => {
    const originalCwd = process.cwd();
    const originalWorkspace = process.env.GOLDFISH_WORKSPACE;
    delete process.env.GOLDFISH_WORKSPACE;

    try {
      await expect(saveCheckpoint({ description: 'Unbound checkpoint' })).rejects.toThrow(WORKSPACE_UNBOUND_RETRY);
      expect(process.cwd()).toBe(originalCwd);
    } finally {
      if (originalWorkspace === undefined) delete process.env.GOLDFISH_WORKSPACE;
      else process.env.GOLDFISH_WORKSPACE = originalWorkspace;
    }
  });

  it('keeps day cache entries isolated across explicit workspaces', async () => {
    const otherDir = await mkdtemp(join(tmpdir(), 'test-checkpoints-other-'));
    await ensureMemoriesDir(otherDir);

    try {
      const first = await saveCheckpoint({
        description: 'Workspace A checkpoint',
        workspace: tempDir
      });
      const second = await saveCheckpoint({
        description: 'Workspace B checkpoint',
        workspace: otherDir
      });
      const date = first.timestamp.split('T')[0]!;

      const firstRead = await getCheckpointsForDay(tempDir, date);
      const secondRead = await getCheckpointsForDay(otherDir, second.timestamp.split('T')[0]!);
      const firstAgain = await getCheckpointsForDay(tempDir, date);
      const secondAgain = await getCheckpointsForDay(otherDir, second.timestamp.split('T')[0]!);

      expect(firstRead.map(checkpoint => checkpoint.description)).toEqual(['Workspace A checkpoint']);
      expect(secondRead.map(checkpoint => checkpoint.description)).toEqual(['Workspace B checkpoint']);
      expect(firstAgain.map(checkpoint => checkpoint.description)).toEqual(['Workspace A checkpoint']);
      expect(secondAgain.map(checkpoint => checkpoint.description)).toEqual(['Workspace B checkpoint']);
    } finally {
      await rm(otherDir, { recursive: true, force: true });
    }
  });

  it('saves checkpoint as individual file in .memories/{date}/', async () => {
    const input: CheckpointInput = {
      description: 'Test checkpoint save',
      tags: ['test'],
      workspace: tempDir
    };

    const checkpoint = await saveCheckpoint(input);
    const today = checkpoint.timestamp.split('T')[0]!;

    // Check file exists in the right location
    const memoriesDir = getMemoriesDir(tempDir);
    const dateDir = join(memoriesDir, today);
    const files = await readdir(dateDir);

    expect(files.length).toBe(1);
    expect(files[0]).toMatch(/^\d{6}_[0-9a-f]{4}\.md$/);
  });

  it('checkpoint has valid id field', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'ID test',
      workspace: tempDir
    });

    expect(checkpoint.id).toMatch(/^checkpoint_[0-9a-f]{8}$/);
  });

  it('checkpoint has git context as nested object', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'Git context test',
      workspace: tempDir
    });

    // We're running in a git repo, so git context should be present
    // The git field should be a nested object (not flat gitBranch/gitCommit)
    if (checkpoint.git) {
      expect(checkpoint.git).toHaveProperty('branch');
      expect(checkpoint.git).toHaveProperty('commit');
      // Should NOT have old flat fields
      expect((checkpoint as any).gitBranch).toBeUndefined();
      expect((checkpoint as any).gitCommit).toBeUndefined();
    }
  });

  it('passes workspace path to getGitContext', async () => {
    let receivedCwd: string | undefined;
    const restore = __setCheckpointDependenciesForTests({
      getGitContext: (cwd?: string) => {
        receivedCwd = cwd;
        return { branch: 'test-branch', commit: 'abc1234' };
      }
    });

    try {
      await saveCheckpoint({
        description: 'Git cwd test',
        workspace: tempDir
      });

      expect(receivedCwd).toBe(tempDir);
    } finally {
      restore();
    }
  });

  it('saveCheckpoint in a linked worktree records the worktree branch while the server runs in the main checkout', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'save-worktree-'));
    const mainDir = join(baseDir, 'main');
    const worktreeDir = join(baseDir, 'wt');
    await mkdir(mainDir, { recursive: true });
    const gitIn = (cwd: string, args: string[]) =>
      Bun.spawn(['git', ...args], { cwd, stdout: 'ignore', stderr: 'ignore' }).exited;
    await gitIn(mainDir, ['init', '-b', 'main']);
    await writeFile(join(mainDir, 'file.txt'), 'initial');
    await gitIn(mainDir, ['add', 'file.txt']);
    await gitIn(mainDir, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init']);
    await gitIn(mainDir, ['worktree', 'add', worktreeDir, '-b', 'wt-branch']);

    const restore = __setCheckpointDependenciesForTests({ getGitContext });
    const serverCwd = process.cwd();
    process.chdir(mainDir);

    try {
      const checkpoint = await saveCheckpoint({
        description: 'Saved from a linked worktree',
        workspace: worktreeDir
      });

      expect(checkpoint.git?.branch).toBe('wt-branch');
      expect(checkpoint.git?.worktree).toBeUndefined();

      const date = checkpoint.timestamp.split('T')[0]!;
      expect(await readdir(join(getMemoriesDir(worktreeDir), date))).toHaveLength(1);
      await expect(stat(getMemoriesDir(mainDir))).rejects.toThrow();
    } finally {
      process.chdir(serverCwd);
      restore();
      await unregisterProject(worktreeDir);
      await gitIn(mainDir, ['worktree', 'remove', '--force', worktreeDir]);
      await rm(baseDir, { recursive: true, force: true });
    }
  });

  it('saveCheckpoint assembles actor from observed identity, OS user, and git identity', async () => {
    const restore = __setCheckpointDependenciesForTests({
      getOsUsername: () => 'testuser',
      getGitIdentity: async () => ({ name: 'Test User', email: 'test@example.com' })
    });

    try {
      const checkpoint = await saveCheckpoint(
        { description: 'Actor assembly test', workspace: tempDir },
        { harness: 'unit-harness', session: 'abc123' }
      );

      expect(checkpoint.actor).toEqual({
        harness: 'unit-harness',
        session: 'abc123',
        user: 'testuser',
        git_user: 'Test User',
        git_email: 'test@example.com'
      });

      const date = checkpoint.timestamp.split('T')[0]!;
      const [saved] = await getCheckpointsForDay(tempDir, date);
      expect(saved!.actor).toEqual(checkpoint.actor!);
    } finally {
      restore();
    }
  });

  it('saveCheckpoint omits actor when env, OS user, and git identity are empty', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'No observable identity',
      workspace: tempDir
    });

    expect(checkpoint.actor).toBeUndefined();

    const date = checkpoint.timestamp.split('T')[0]!;
    const [saved] = await getCheckpointsForDay(tempDir, date);
    expect(saved!.actor).toBeUndefined();
  });

  it('saveCheckpoint prefers GOLDFISH_* env over observed values and omits a winning default session', async () => {
    process.env.GOLDFISH_HARNESS = 'env-harness';
    process.env.GOLDFISH_MODEL = 'env-model';
    process.env.GOLDFISH_SESSION = 'default';

    try {
      const checkpoint = await saveCheckpoint(
        { description: 'Env override test', workspace: tempDir },
        { harness: 'mcp-harness', session: 'mcp-session' }
      );

      expect(checkpoint.actor).toEqual({
        harness: 'env-harness',
        model: 'env-model'
      });
    } finally {
      delete process.env.GOLDFISH_HARNESS;
      delete process.env.GOLDFISH_MODEL;
      delete process.env.GOLDFISH_SESSION;
    }
  });

  it('inherited GOLDFISH_HARNESS does not leak into an unrelated save', async () => {
    process.env.GOLDFISH_HARNESS = 'leaky-harness';
    try {
      const withEnv = await saveCheckpoint({
        description: 'Save while env is set',
        workspace: tempDir
      });
      expect(withEnv.actor?.harness).toBe('leaky-harness');
    } finally {
      delete process.env.GOLDFISH_HARNESS;
    }

    const afterRestore = await saveCheckpoint({
      description: 'Unrelated save after restore',
      workspace: tempDir
    });
    expect(afterRestore.actor).toBeUndefined();
  });

  it('saveCheckpoint reads git identity in the workspace', async () => {
    let identityCwd: string | undefined;
    const restore = __setCheckpointDependenciesForTests({
      getGitIdentity: async (cwd?: string) => {
        identityCwd = cwd;
        return {};
      }
    });

    try {
      await saveCheckpoint({
        description: 'Identity cwd test',
        workspace: tempDir
      });

      expect(identityCwd).toBe(tempDir);
    } finally {
      restore();
    }
  });

  it('saveCheckpoint fetches git context and git identity concurrently', async () => {
    let gitContextStarted = false;
    let gitIdentityStarted = false;
    let releaseContext!: () => void;
    let releaseIdentity!: () => void;
    let overlapped = false;

    const contextGate = new Promise<void>(resolve => { releaseContext = resolve; });
    const identityGate = new Promise<void>(resolve => { releaseIdentity = resolve; });

    const restore = __setCheckpointDependenciesForTests({
      getGitContext: async () => {
        gitContextStarted = true;
        if (gitIdentityStarted) {
          overlapped = true;
          releaseContext();
          releaseIdentity();
        }
        await Promise.race([contextGate, new Promise(r => setTimeout(r, 100))]);
        return { branch: 'main', commit: 'abc1234' };
      },
      getGitIdentity: async () => {
        gitIdentityStarted = true;
        if (gitContextStarted) {
          overlapped = true;
          releaseContext();
          releaseIdentity();
        }
        await Promise.race([identityGate, new Promise(r => setTimeout(r, 100))]);
        return { name: 'Concurrent User', email: 'concurrent@example.com' };
      }
    });

    try {
      const checkpoint = await saveCheckpoint({
        description: 'Concurrent git fetch test',
        workspace: tempDir
      });
      expect(overlapped).toBe(true);
      expect(checkpoint.git?.branch).toBe('main');
      expect(checkpoint.actor?.git_user).toBe('Concurrent User');
    } finally {
      restore();
    }
  });

  it('saveCheckpoint does not throw when actor assembly throws and still records the worktree branch', async () => {
    const baseDir = await mkdtemp(join(tmpdir(), 'g1-actor-throw-'));
    const mainDir = join(baseDir, 'main');
    const worktreeDir = join(baseDir, 'wt');
    await mkdir(mainDir, { recursive: true });
    const gitIn = (cwd: string, args: string[]) =>
      Bun.spawn(['git', ...args], { cwd, stdout: 'ignore', stderr: 'ignore' }).exited;
    await gitIn(mainDir, ['init', '-b', 'main']);
    await writeFile(join(mainDir, 'file.txt'), 'initial');
    await gitIn(mainDir, ['add', 'file.txt']);
    await gitIn(mainDir, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init']);
    await gitIn(mainDir, ['worktree', 'add', worktreeDir, '-b', 'wt-actor-branch']);

    const restore = __setCheckpointDependenciesForTests({
      getGitContext,
      getGitIdentity: async () => {
        throw new Error('identity unavailable');
      }
    });

    try {
      const checkpoint = await saveCheckpoint(
        { description: 'Actor assembly failure keeps worktree git', workspace: worktreeDir },
        { harness: 'unit-harness' }
      );

      expect(checkpoint.actor?.harness).toBe('unit-harness');
      expect(checkpoint.actor?.git_user).toBeUndefined();
      expect(checkpoint.actor?.git_email).toBeUndefined();
      expect(checkpoint.git?.branch).toBe('wt-actor-branch');
    } finally {
      restore();
      await unregisterProject(worktreeDir);
      await gitIn(mainDir, ['worktree', 'remove', '--force', worktreeDir]);
      await rm(baseDir, { recursive: true, force: true });
    }
  });

  it('saveCheckpoint keeps the other actor fields when getOsUsername throws', async () => {
    const restore = __setCheckpointDependenciesForTests({
      getOsUsername: () => {
        throw new Error('userInfo unavailable');
      },
      getGitIdentity: async () => ({ name: 'Test User', email: 'test@example.com' })
    });

    try {
      const checkpoint = await saveCheckpoint(
        { description: 'OS user failure keeps other identity', workspace: tempDir },
        { harness: 'unit-harness' }
      );

      expect(checkpoint.actor).toEqual({
        harness: 'unit-harness',
        git_user: 'Test User',
        git_email: 'test@example.com'
      });
    } finally {
      restore();
    }
  });

  it('file content is valid YAML frontmatter + markdown body', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'Content validation test',
      tags: ['validation'],
      workspace: tempDir
    });

    const today = checkpoint.timestamp.split('T')[0]!;
    const memoriesDir = getMemoriesDir(tempDir);
    const dateDir = join(memoriesDir, today);
    const files = await readdir(dateDir);
    const content = await readFile(join(dateDir, files[0]!), 'utf-8');

    // Should be valid YAML frontmatter format
    expect(content).toMatch(/^---\n/);
    expect(content).toContain('\n---\n');
    expect(content).toContain('id: ' + checkpoint.id);
    expect(content).toContain('Content validation test');
    expect(content).toContain('  - validation');
  });

  it('auto-generates summary for long descriptions', async () => {
    const longDescription = 'Successfully refactored the entire authentication system to use JWT tokens instead of session cookies. Updated all middleware, tests, and documentation. Added refresh token support and improved error handling for expired tokens.';

    const checkpoint = await saveCheckpoint({
      description: longDescription,
      workspace: tempDir
    });

    expect(checkpoint.summary).toBeDefined();
    expect(checkpoint.summary!.length).toBeLessThanOrEqual(150);
  });

  it('does not generate summary for short descriptions', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'Short description',
      workspace: tempDir
    });

    expect(checkpoint.summary).toBeUndefined();
  });

  it('handles concurrent writes safely (10 parallel saves)', async () => {
    const writes = Array.from({ length: 10 }, (_, i) =>
      saveCheckpoint({
        description: `Concurrent checkpoint ${i}`,
        workspace: tempDir
      })
    );

    const checkpoints = await Promise.all(writes);

    // All 10 checkpoints should be saved
    expect(checkpoints).toHaveLength(10);

    // All should have unique IDs
    const ids = new Set(checkpoints.map(c => c.id));
    expect(ids.size).toBe(10);

    // Verify files on disk
    const today = checkpoints[0]!.timestamp.split('T')[0]!;
    const memoriesDir = getMemoriesDir(tempDir);
    const dateDir = join(memoriesDir, today);
    const files = await readdir(dateDir);
    expect(files.length).toBe(10);
  });

  it('assigns a unique checkpoint id when the base filename collides', async () => {
    const frozenTimestamp = '2026-03-12T10:00:00.000Z';
    const description = 'Collision-safe checkpoint save';
    const checkpointId = generateCheckpointId(frozenTimestamp, description);
    const dateDir = join(getMemoriesDir(tempDir), '2026-03-12');
    const baseFilename = getCheckpointFilename({
      id: checkpointId,
      timestamp: frozenTimestamp,
      description
    });

    await mkdir(dateDir, { recursive: true });
    await writeFile(join(dateDir, baseFilename), 'existing checkpoint content', 'utf-8');

    const checkpoint = await withFrozenTime(frozenTimestamp, async () => {
      return await saveCheckpoint({
        description,
        workspace: tempDir
      });
    });

    const files = (await readdir(dateDir)).sort();
    const baseContent = await readFile(join(dateDir, baseFilename), 'utf-8');
    const newFile = files.find(file => file !== baseFilename);

    expect(checkpoint.id).not.toBe(checkpointId);
    expect(checkpoint.id).toMatch(/^checkpoint_[0-9a-f]{8}_\d+$/);
    expect(files).toHaveLength(2);
    expect(baseContent).toBe('existing checkpoint content');
    expect(newFile).toMatch(/^100000_[0-9a-f]{4}_\d+\.md$/);
  });

  it('attaches briefId when an active brief exists', async () => {
    // Set up an active brief
    const { saveBrief } = await import('../src/briefs');
    await saveBrief({
      title: 'Test Plan',
      content: 'Plan content',
      workspace: tempDir,
      activate: true
    });

    const checkpoint = await saveCheckpoint({
      description: 'Checkpoint during active plan',
      workspace: tempDir
    });

    expect(checkpoint.briefId).toBe('test-plan');
  });

  it('omits briefId when no active brief exists', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'Checkpoint with no plan',
      workspace: tempDir
    });

    expect(checkpoint.briefId).toBeUndefined();
  });

  it('persists structured fields when provided to saveCheckpoint', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'Structured save test',
      workspace: tempDir,
      type: 'decision',
      context: 'API contract mismatch between services',
      decision: 'Version endpoint and deprecate old response shape',
      alternatives: ['Hotfix parser', 'Keep dual schemas indefinitely'],
      impact: 'Unblocks web client without silent data loss',
      evidence: ['tests/contracts.test.ts'],
      symbols: ['parseContract', 'ApiResponseV2'],
      next: 'Notify mobile team of deprecation window',
      confidence: 4,
      unknowns: ['Legacy clients outside telemetry visibility']
    });

    expect(checkpoint.type).toBe('decision');
    expect(checkpoint.context).toBe('API contract mismatch between services');
    expect(checkpoint.decision).toBe('Version endpoint and deprecate old response shape');
    expect(checkpoint.alternatives).toEqual(['Hotfix parser', 'Keep dual schemas indefinitely']);
    expect(checkpoint.impact).toBe('Unblocks web client without silent data loss');
    expect(checkpoint.evidence).toEqual(['tests/contracts.test.ts']);
    expect(checkpoint.symbols).toEqual(['parseContract', 'ApiResponseV2']);
    expect(checkpoint.next).toBe('Notify mobile team of deprecation window');
    expect(checkpoint.confidence).toBe(4);
    expect(checkpoint.unknowns).toEqual(['Legacy clients outside telemetry visibility']);

    const today = checkpoint.timestamp.split('T')[0]!;
    const memoriesDir = getMemoriesDir(tempDir);
    const dateDir = join(memoriesDir, today);
    const files = await readdir(dateDir);
    const content = await readFile(join(dateDir, files[0]!), 'utf-8');

    expect(content).toContain('type: decision');
    expect(content).toContain('context: API contract mismatch between services');
    expect(content).toContain('confidence: 4');
  });

  it('saves multiple checkpoints as separate files', async () => {
    const firstCheckpoint = await saveCheckpoint({
      description: 'First checkpoint',
      workspace: tempDir
    });

    const secondCheckpoint = await saveCheckpoint({
      description: 'Second checkpoint',
      workspace: tempDir
    });

    const uniqueDates = new Set([
      firstCheckpoint.timestamp.split('T')[0]!,
      secondCheckpoint.timestamp.split('T')[0]!
    ]);
    const fileCounts = await Promise.all(
      [...uniqueDates].map(async date => (await readdir(join(getMemoriesDir(tempDir), date))).length)
    );

    // Each checkpoint is its own file
    expect(fileCounts.reduce((total, count) => total + count, 0)).toBe(2);
  });
});

// ─── getCheckpointsForDay ────────────────────────────────────────────

describe('getCheckpointsForDay', () => {
  it('rejects an unverified nested workspace before reading checkpoint state', async () => {
    const nestedWorkspace = join(tempDir, 'nested-project');
    await mkdir(nestedWorkspace);

    await expect(getCheckpointsForDay(nestedWorkspace, new Date().toISOString().split('T')[0]!)).rejects.toThrow();
  });

  it('returns checkpoints for a specific day', async () => {
    const date = '2026-03-12';
    const dateDir = join(getMemoriesDir(tempDir), date);
    await mkdir(dateDir, { recursive: true });
    await writeFile(join(dateDir, '090000_morn.md'), `---\nid: checkpoint_morning\ntimestamp: "${date}T09:00:00.000Z"\ntags:\n  - feature\n---\n\nMorning work\n`, 'utf-8');
    await writeFile(join(dateDir, '150000_aftr.md'), `---\nid: checkpoint_afternoon\ntimestamp: "${date}T15:00:00.000Z"\ntags:\n  - bug-fix\n---\n\nAfternoon work\n`, 'utf-8');

    const checkpoints = await getCheckpointsForDay(tempDir, date);

    expect(checkpoints).toHaveLength(2);
    expect(checkpoints[0]!.description).toBe('Morning work');
    expect(checkpoints[1]!.description).toBe('Afternoon work');
  });

  it('returns empty array for day with no checkpoints', async () => {
    const checkpoints = await getCheckpointsForDay(tempDir, '2020-01-01');
    expect(checkpoints).toEqual([]);
  });

  it('returns checkpoints sorted by timestamp', async () => {
    const date = '2026-03-12';
    const dateDir = join(getMemoriesDir(tempDir), date);
    await mkdir(dateDir, { recursive: true });
    await writeFile(join(dateDir, '120000_mid.md'), `---\nid: checkpoint_1\ntimestamp: "${date}T12:00:00.000Z"\n---\n\nCheckpoint 1\n`, 'utf-8');
    await writeFile(join(dateDir, '090000_earl.md'), `---\nid: checkpoint_0\ntimestamp: "${date}T09:00:00.000Z"\n---\n\nCheckpoint 0\n`, 'utf-8');
    await writeFile(join(dateDir, '150000_late.md'), `---\nid: checkpoint_2\ntimestamp: "${date}T15:00:00.000Z"\n---\n\nCheckpoint 2\n`, 'utf-8');

    const checkpoints = await getCheckpointsForDay(tempDir, date);

    expect(checkpoints).toHaveLength(3);
    for (let i = 1; i < checkpoints.length; i++) {
      const prev = new Date(checkpoints[i - 1]!.timestamp).getTime();
      const curr = new Date(checkpoints[i]!.timestamp).getTime();
      expect(curr).toBeGreaterThanOrEqual(prev);
    }
  });

  it('each checkpoint has an id field', async () => {
    const checkpoint = await saveCheckpoint({
      description: 'ID check',
      workspace: tempDir
    });

    const today = checkpoint.timestamp.split('T')[0]!;
    const checkpoints = await getCheckpointsForDay(tempDir, today);

    expect(checkpoints[0]!.id).toMatch(/^checkpoint_[0-9a-f]{8}$/);
  });

  it('populates filePath on each checkpoint', async () => {
    await saveCheckpoint({ description: 'test checkpoint', workspace: tempDir });
    const today = new Date().toISOString().split('T')[0]!;
    const checkpoints = await getCheckpointsForDay(tempDir, today);
    expect(checkpoints.length).toBeGreaterThan(0);
    for (const cp of checkpoints) {
      expect(cp.filePath).toBeDefined();
      expect(cp.filePath).toContain(today);
      expect(cp.filePath!.endsWith('.md')).toBe(true);
    }
  });
});

// ─── getCheckpointsForDateRange ──────────────────────────────────────

describe('getCheckpointsForDateRange', () => {
  it('uses the UTC day for offset range boundaries', async () => {
    const dir = join(getMemoriesDir(tempDir), '2026-01-01');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '000000_test.md'),
      '---\nid: checkpoint_utcday\ntimestamp: "2026-01-01T00:00:00.000Z"\n---\nNew year.');
    const boundary = '2025-12-31T18:00:00-06:00';
    const results = await getCheckpointsForDateRange(tempDir, boundary, boundary);
    expect(results.map(c => c.id)).toEqual(['checkpoint_utcday']);
  });

  it('returns checkpoints across date range', async () => {
    // Save a checkpoint for today
    const checkpoint = await saveCheckpoint({
      description: 'Today work',
      workspace: tempDir
    });

    // Manually create a checkpoint for yesterday
    const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0]!;
    const memoriesDir = getMemoriesDir(tempDir);
    const yesterdayDir = join(memoriesDir, yesterday);
    await mkdir(yesterdayDir, { recursive: true });

    const yesterdayContent = `---
id: checkpoint_yester01
timestamp: "${yesterday}T15:00:00.000Z"
tags:
  - old
---

Yesterday's work
`;
    await writeFile(join(yesterdayDir, '150000_yest.md'), yesterdayContent, 'utf-8');

    const today = checkpoint.timestamp.split('T')[0]!;
    const checkpoints = await getCheckpointsForDateRange(tempDir, yesterday, today);

    expect(checkpoints.length).toBeGreaterThanOrEqual(2);

    // Should contain both yesterday and today
    const descriptions = checkpoints.map(c => c.description);
    expect(descriptions).toContain("Yesterday's work");
    expect(descriptions).toContain('Today work');
  });

  it('filters by actual timestamp, not just directory date', async () => {
    // Create a date directory with a checkpoint that has a specific timestamp
    const date = '2026-01-15';
    const memoriesDir = getMemoriesDir(tempDir);
    const dateDir = join(memoriesDir, date);
    await mkdir(dateDir, { recursive: true });

    // Checkpoint at 10:00
    const content1 = `---
id: checkpoint_morning1
timestamp: "${date}T10:00:00.000Z"
---

Morning checkpoint
`;
    await writeFile(join(dateDir, '100000_morn.md'), content1, 'utf-8');

    // Checkpoint at 20:00
    const content2 = `---
id: checkpoint_evening1
timestamp: "${date}T20:00:00.000Z"
---

Evening checkpoint
`;
    await writeFile(join(dateDir, '200000_even.md'), content2, 'utf-8');

    // Query from 15:00 to 23:59 — should only get the evening checkpoint
    const checkpoints = await getCheckpointsForDateRange(
      tempDir,
      `${date}T15:00:00.000Z`,
      `${date}T23:59:59.999Z`
    );

    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0]!.description).toBe('Evening checkpoint');
  });

  it('sorts chronologically across multiple days', async () => {
    const memoriesDir = getMemoriesDir(tempDir);

    // Create checkpoints across 3 days
    for (let day = 10; day <= 12; day++) {
      const date = `2026-01-${day}`;
      const dateDir = join(memoriesDir, date);
      await mkdir(dateDir, { recursive: true });

      const content = `---
id: checkpoint_day${day}abc
timestamp: "${date}T12:00:00.000Z"
---

Work on day ${day}
`;
      await writeFile(join(dateDir, `120000_day${day.toString().padStart(2, '0')}.md`), content, 'utf-8');
    }

    const checkpoints = await getCheckpointsForDateRange(
      tempDir,
      '2026-01-10',
      '2026-01-12'
    );

    expect(checkpoints).toHaveLength(3);
    // Verify chronological order
    for (let i = 1; i < checkpoints.length; i++) {
      const prev = new Date(checkpoints[i - 1]!.timestamp).getTime();
      const curr = new Date(checkpoints[i]!.timestamp).getTime();
      expect(curr).toBeGreaterThanOrEqual(prev);
    }
  });

  it('returns empty array when no checkpoints in range', async () => {
    const checkpoints = await getCheckpointsForDateRange(
      tempDir,
      '2020-01-01',
      '2020-01-31'
    );
    expect(checkpoints).toEqual([]);
  });
});

// ─── getAllCheckpoints ────────────────────────────────────────────────

describe('getAllCheckpoints', () => {
  it('returns all checkpoints across date directories', async () => {
    const memoriesDir = getMemoriesDir(tempDir);

    const dates = ['2024-03-01', '2024-06-15', '2025-01-10'];
    for (const date of dates) {
      const dir = join(memoriesDir, date);
      await mkdir(dir, { recursive: true });
      const content = `---\nid: checkpoint_${date.replace(/-/g, '')}\ntimestamp: "${date}T12:00:00.000Z"\n---\n\nWork from ${date}\n`;
      await writeFile(join(dir, '120000_test.md'), content, 'utf-8');
    }

    const checkpoints = await getAllCheckpoints(tempDir);
    expect(checkpoints).toHaveLength(3);
    // Newest first
    expect(checkpoints[0]!.description).toBe('Work from 2025-01-10');
    expect(checkpoints[2]!.description).toBe('Work from 2024-03-01');
  });

  it('stops scanning once limit is reached', async () => {
    const memoriesDir = getMemoriesDir(tempDir);

    // Create 5 date dirs with 2 checkpoints each = 10 total
    for (let i = 1; i <= 5; i++) {
      const date = `2025-0${i}-01`;
      const dir = join(memoriesDir, date);
      await mkdir(dir, { recursive: true });
      for (let j = 1; j <= 2; j++) {
        const content = `---\nid: checkpoint_m${i}c${j}\ntimestamp: "${date}T${10 + j}:00:00.000Z"\n---\n\nMonth ${i} checkpoint ${j}\n`;
        await writeFile(join(dir, `${10 + j}0000_m${i}c${j}.md`), content, 'utf-8');
      }
    }

    const limited = await getAllCheckpoints(tempDir, 3);
    expect(limited).toHaveLength(3);
    // Should be the 3 newest (from May and April dirs)
    expect(limited[0]!.description).toBe('Month 5 checkpoint 2');
    expect(limited[1]!.description).toBe('Month 5 checkpoint 1');
    expect(limited[2]!.description).toBe('Month 4 checkpoint 2');
  });

  it('returns all when limit exceeds total count', async () => {
    const memoriesDir = getMemoriesDir(tempDir);

    const dir = join(memoriesDir, '2025-01-01');
    await mkdir(dir, { recursive: true });
    const content = `---\nid: checkpoint_only1\ntimestamp: "2025-01-01T12:00:00.000Z"\n---\n\nOnly checkpoint\n`;
    await writeFile(join(dir, '120000_only.md'), content, 'utf-8');

    const checkpoints = await getAllCheckpoints(tempDir, 100);
    expect(checkpoints).toHaveLength(1);
  });

  it('returns empty for project with no memories', async () => {
    const emptyDir = join(tmpdir(), `test-empty-${Date.now()}`);
    await mkdir(emptyDir, { recursive: true });
    try {
      const checkpoints = await getAllCheckpoints(emptyDir);
      expect(checkpoints).toEqual([]);
    } finally {
      await rm(emptyDir, { recursive: true, force: true });
    }
  });
});

// ─── findLatestCheckpointTimestampForBrief ────────────────────────────

describe('findLatestCheckpointTimestampForBrief', () => {
  async function writeBriefCheckpoint(
    date: string,
    time: string,
    id: string,
    affinity: string
  ): Promise<void> {
    const memoriesDir = getMemoriesDir(tempDir);
    const dir = join(memoriesDir, date);
    await mkdir(dir, { recursive: true });
    const content = `---\nid: ${id}\ntimestamp: "${date}T${time}.000Z"\n${affinity}---\n\nWork ${id}\n`;
    await writeFile(join(dir, `${time.replace(/:/g, '')}_${id}.md`), content, 'utf-8');
  }

  it('returns null when no checkpoint references the brief', async () => {
    await writeBriefCheckpoint('2026-05-01', '12:00:00', 'checkpoint_none', 'briefId: other-brief\n');
    const result = await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief');
    expect(result).toBeNull();
  });

  it('returns null when the project has no memories at all', async () => {
    const emptyDir = join(tmpdir(), `test-empty-brief-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await mkdir(emptyDir, { recursive: true });
    try {
      const result = await findLatestCheckpointTimestampForBrief(emptyDir, 'target-brief');
      expect(result).toBeNull();
    } finally {
      await rm(emptyDir, { recursive: true, force: true });
    }
  });

  it('returns the timestamp of the single matching checkpoint', async () => {
    await writeBriefCheckpoint('2026-05-01', '12:00:00', 'checkpoint_one', 'briefId: target-brief\n');
    const result = await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief');
    expect(result).toBe('2026-05-01T12:00:00.000Z');
  });

  it('returns the newest matching checkpoint across multiple days', async () => {
    await writeBriefCheckpoint('2026-05-01', '12:00:00', 'checkpoint_old', 'briefId: target-brief\n');
    await writeBriefCheckpoint('2026-05-10', '09:00:00', 'checkpoint_new', 'briefId: target-brief\n');
    const result = await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief');
    expect(result).toBe('2026-05-10T09:00:00.000Z');
  });

  it('returns the max timestamp among multiple matches in the same day', async () => {
    await writeBriefCheckpoint('2026-05-10', '09:00:00', 'checkpoint_am', 'briefId: target-brief\n');
    await writeBriefCheckpoint('2026-05-10', '17:30:00', 'checkpoint_pm', 'briefId: target-brief\n');
    const result = await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief');
    expect(result).toBe('2026-05-10T17:30:00.000Z');
  });

  it('skips newer non-matching days and finds an older match', async () => {
    await writeBriefCheckpoint('2026-05-01', '12:00:00', 'checkpoint_match', 'briefId: target-brief\n');
    await writeBriefCheckpoint('2026-05-20', '08:00:00', 'checkpoint_unrelated', 'briefId: other-brief\n');
    const result = await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief');
    expect(result).toBe('2026-05-01T12:00:00.000Z');
  });

  it('matches legacy planId frontmatter', async () => {
    await writeBriefCheckpoint('2026-05-05', '10:00:00', 'checkpoint_legacy', 'planId: legacy-brief\n');
    const result = await findLatestCheckpointTimestampForBrief(tempDir, 'legacy-brief');
    expect(result).toBe('2026-05-05T10:00:00.000Z');
  });

  it('ignores date directories older than the notBefore cutoff', async () => {
    await writeBriefCheckpoint('2026-01-01', '12:00:00', 'checkpoint_jan', 'briefId: target-brief\n');
    await writeBriefCheckpoint('2026-03-01', '12:00:00', 'checkpoint_mar', 'briefId: target-brief\n');

    // No cutoff: full scan finds the newest match.
    expect(await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief'))
      .toBe('2026-03-01T12:00:00.000Z');

    // Cutoff between the two: only the March match is in range.
    expect(await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief', '2026-02-01'))
      .toBe('2026-03-01T12:00:00.000Z');

    // Cutoff after both: nothing in range, so it stops without scanning older history.
    expect(await findLatestCheckpointTimestampForBrief(tempDir, 'target-brief', '2026-04-01'))
      .toBeNull();
  });
});

// ─── Auto-registration ──────────────────────────────────────────────

describe('Auto-registration', () => {
  it('registers project in registry before saveCheckpoint returns', async () => {
    // Save a checkpoint to our temp directory
    await saveCheckpoint({
      description: 'Auto-register test',
      workspace: tempDir
    });

    // Our test dir should be registered
    const projects = await listRegisteredProjects();
    const registered = projects.find(p => p.path === tempDir.replace(/\\/g, '/'));
    // ensureMemoriesDir was called in beforeEach, so .memories/ exists
    expect(registered).toBeDefined();
    expect(registered!.name).toBeTruthy();
  });
});

describe('Day corpus cache freshness', () => {
  let cacheDir: string;
  let restoreCacheDeps: () => void;

  beforeEach(async () => {
    cacheDir = await require('fs/promises').mkdtemp(join(tmpdir(), 'test-daycache-'));
    restoreCacheDeps = __setCheckpointDependenciesForTests({
      getGitContext: () => ({ branch: 'main', commit: 'abc1234' })
    });
    await ensureMemoriesDir(cacheDir);
  });

  afterEach(async () => {
    restoreCacheDeps();
    await rm(cacheDir, { recursive: true, force: true });
  });

  it('returns fresh content after a checkpoint file is edited in place', async () => {
    const saved = await saveCheckpoint({ description: 'Original text', workspace: cacheDir });
    const date = saved.timestamp.split('T')[0]!;

    const before = await getCheckpointsForDay(cacheDir, date);
    expect(before[0]!.description).toContain('Original text');

    const content = await readFile(saved.filePath!, 'utf-8');
    await writeFile(saved.filePath!, content.replace('Original text', 'Edited text, now longer'), 'utf-8');

    const after = await getCheckpointsForDay(cacheDir, date);
    expect(after[0]!.description).toContain('Edited text, now longer');
  });

  it('returns fresh content after a same-size edit that restores mtime', async () => {
    const saved = await saveCheckpoint({ description: 'AAAA text body', workspace: cacheDir });
    const date = saved.timestamp.split('T')[0]!;

    const before = await getCheckpointsForDay(cacheDir, date);
    expect(before[0]!.description).toContain('AAAA text body');

    const stats = await stat(saved.filePath!);
    const content = await readFile(saved.filePath!, 'utf-8');
    await writeFile(saved.filePath!, content.replace('AAAA text body', 'BBBB text body'), 'utf-8');
    await utimes(saved.filePath!, stats.atime, stats.mtime);

    const after = await getCheckpointsForDay(cacheDir, date);
    expect(after[0]!.description).toContain('BBBB text body');
  });

  it('returns fresh results after a new checkpoint is added', async () => {
    const first = await saveCheckpoint({ description: 'First entry', workspace: cacheDir });
    const date = first.timestamp.split('T')[0]!;
    await getCheckpointsForDay(cacheDir, date);

    await saveCheckpoint({ description: 'Second entry', workspace: cacheDir });

    const after = await getCheckpointsForDay(cacheDir, date);
    expect(after.map(c => c.description)).toContain('Second entry');
  });

  it('reuses parsed unchanged files in a day when one new file is added or removed', async () => {
    const { __getDayCacheStatsForTests } = await import('../src/checkpoints');
    const first = await saveCheckpoint({ description: 'Cached entry A', workspace: cacheDir });
    const second = await saveCheckpoint({ description: 'Cached entry B', workspace: cacheDir });
    const date = first.timestamp.split('T')[0]!;

    await getCheckpointsForDay(cacheDir, date);
    const readsAfterWarm = __getDayCacheStatsForTests().fileReads;

    // Warm hit reads 0 files
    await getCheckpointsForDay(cacheDir, date);
    expect(__getDayCacheStatsForTests().fileReads).toBe(readsAfterWarm);

    // Adding a 3rd file reads only the 1 new file, not all 3
    await saveCheckpoint({ description: 'New entry C', workspace: cacheDir });
    const afterAdd = await getCheckpointsForDay(cacheDir, date);
    expect(afterAdd).toHaveLength(3);
    expect(__getDayCacheStatsForTests().fileReads).toBe(readsAfterWarm + 1);

    // Deleting a file reads 0 files and drops the deleted entry
    await rm(second.filePath!);
    const afterDelete = await getCheckpointsForDay(cacheDir, date);
    expect(afterDelete.map(c => c.description)).toEqual(['Cached entry A', 'New entry C']);
    expect(__getDayCacheStatsForTests().fileReads).toBe(readsAfterWarm + 1);
  });
});
