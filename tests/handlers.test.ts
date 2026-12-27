import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'bun:test';
import { handleCheckpoint } from '../src/handlers/checkpoint';
import { handleRecall } from '../src/handlers/recall';
import { handleBrief } from '../src/handlers/brief';
import { getCheckpointsForDay, saveCheckpoint, __setCheckpointDependenciesForTests } from '../src/checkpoints';
import { getBrief, saveBrief } from '../src/briefs';
import { ensureMemoriesDir, getMemoriesDir } from '../src/workspace';
import { rm, mkdtemp, mkdir, writeFile, stat, symlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join, relative } from 'path';

const WORKSPACE_UNBOUND_RETRY = 'Workspace is not bound. User-level MCP registrations must pass the absolute project root on every workspace-scoped call. Retry with {"workspace":"<absolute-project-root>"}.';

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

let tempGoldfishHome: string;
const originalGoldfishHome = process.env.GOLDFISH_HOME;

/**
 * Test readable markdown responses for AI agent consumption
 *
 * These tests validate that handlers return readable markdown text
 * (not JSON) with all necessary data, optimized for token efficiency.
 */

let TEST_DIR: string;
let restoreDeps: (() => void) | undefined;

beforeAll(async () => {
  tempGoldfishHome = await mkdtemp(join(tmpdir(), 'goldfish-home-handlers-'));
  process.env.GOLDFISH_HOME = tempGoldfishHome;
});

afterAll(async () => {
  if (originalGoldfishHome === undefined) delete process.env.GOLDFISH_HOME;
  else process.env.GOLDFISH_HOME = originalGoldfishHome;
  await rm(tempGoldfishHome, { recursive: true, force: true });
});

beforeEach(async () => {
  TEST_DIR = await mkdtemp(join(tmpdir(), 'test-handlers-'));
  restoreDeps = __setCheckpointDependenciesForTests({
    getGitContext: () => ({ branch: 'main', commit: 'abc1234' }),
    getOsUsername: () => undefined,
    getGitIdentity: async () => ({})
  });
  await ensureMemoriesDir(TEST_DIR);
});

afterEach(async () => {
  restoreDeps?.();
  restoreDeps = undefined;
  await rm(TEST_DIR, { recursive: true, force: true });
});

describe('Readable markdown responses', () => {
  describe('workspace binding', () => {
    it('rejects an unbound checkpoint call without changing the launch cwd', async () => {
      const originalCwd = process.cwd();
      const originalWorkspace = process.env.GOLDFISH_WORKSPACE;
      delete process.env.GOLDFISH_WORKSPACE;

      try {
        await expect(handleCheckpoint({ description: 'Unbound checkpoint' })).rejects.toThrow(WORKSPACE_UNBOUND_RETRY);
        expect(process.cwd()).toBe(originalCwd);
      } finally {
        if (originalWorkspace === undefined) delete process.env.GOLDFISH_WORKSPACE;
        else process.env.GOLDFISH_WORKSPACE = originalWorkspace;
      }
    });

    it('rejects an unbound brief call without changing the launch cwd', async () => {
      const originalCwd = process.cwd();
      const originalWorkspace = process.env.GOLDFISH_WORKSPACE;
      delete process.env.GOLDFISH_WORKSPACE;

      try {
        await expect(handleBrief({ action: 'list' })).rejects.toThrow(WORKSPACE_UNBOUND_RETRY);
        expect(process.cwd()).toBe(originalCwd);
      } finally {
        if (originalWorkspace === undefined) delete process.env.GOLDFISH_WORKSPACE;
        else process.env.GOLDFISH_WORKSPACE = originalWorkspace;
      }
    });

    it('rejects an unbound recall call without changing the launch cwd', async () => {
      const originalCwd = process.cwd();
      const originalWorkspace = process.env.GOLDFISH_WORKSPACE;
      delete process.env.GOLDFISH_WORKSPACE;

      try {
        await expect(handleRecall({})).rejects.toThrow(WORKSPACE_UNBOUND_RETRY);
        expect(process.cwd()).toBe(originalCwd);
      } finally {
        if (originalWorkspace === undefined) delete process.env.GOLDFISH_WORKSPACE;
        else process.env.GOLDFISH_WORKSPACE = originalWorkspace;
      }
    });

    it('binds before invoking an injected recall dependency and forwards the resolved workspace', async () => {
      let invoked = false;
      let receivedWorkspace: string | undefined;
      const injectedRecall = async (recallArgs: { workspace?: string }) => {
        invoked = true;
        receivedWorkspace = recallArgs.workspace;
        return { checkpoints: [] };
      };
      const originalWorkspace = process.env.GOLDFISH_WORKSPACE;
      delete process.env.GOLDFISH_WORKSPACE;

      try {
        await expect(handleRecall({}, injectedRecall)).rejects.toThrow(WORKSPACE_UNBOUND_RETRY);
        expect(invoked).toBe(false);

        await handleRecall({ workspace: TEST_DIR }, injectedRecall);
        expect(invoked).toBe(true);
        expect(receivedWorkspace).toBe(TEST_DIR);

        await handleRecall({ workspace: 'all' }, injectedRecall);
        expect(receivedWorkspace).toBe('all');
      } finally {
        if (originalWorkspace === undefined) delete process.env.GOLDFISH_WORKSPACE;
        else process.env.GOLDFISH_WORKSPACE = originalWorkspace;
      }
    });
  });

  describe('checkpoint handler', () => {
    it('returns readable markdown response', async () => {
      const result = await handleCheckpoint({
        description: 'Test checkpoint',
        tags: ['test', 'feature'],
        workspace: TEST_DIR
      });

      expect(result.content).toBeDefined();
      expect(result.content[0]!.type).toBe('text');

      const text = result.content[0]!.text;

      // Should NOT be JSON
      expect(text).not.toStartWith('{');

      // Should contain fish emoji header
      expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Checkpoint saved: checkpoint_/);
      // Should contain timestamp
      expect(text).toMatch(/Time: \d{4}-\d{2}-\d{2}T/);
      // Should contain tags
      expect(text).toContain('Tags: test, feature');
    });

    it('includes git context when available', async () => {
      const result = await handleCheckpoint({
        description: 'With git',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;

      // Should NOT be JSON
      expect(text).not.toStartWith('{');

      // Git context may or may not be present depending on environment
      // But if branch exists, it should be on a Branch: line
      if (text.includes('Branch:')) {
        expect(text).toMatch(/Branch: .+ @ [a-f0-9]+/);
      }
    });

    it('omits empty tags line', async () => {
      const result = await handleCheckpoint({
        description: 'No tags checkpoint',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).not.toContain('Tags:');
    });

    it('prints an Actor line after Branch when actor is observed', async () => {
      const result = await handleCheckpoint(
        { description: 'Observed actor checkpoint', workspace: TEST_DIR },
        { harness: 'unit-harness', session: 'sess42' }
      );

      const text = result.content[0]!.text;
      const lines = text.split('\n');
      const branchIndex = lines.findIndex(line => line.startsWith('Branch:'));
      const actorIndex = lines.findIndex(line => line.startsWith('Actor:'));
      expect(branchIndex).toBeGreaterThanOrEqual(0);
      expect(actorIndex).toBe(branchIndex + 1);
      expect(lines[actorIndex]).toBe('Actor: harness=unit-harness session=sess42');
    });

    it('prints the Actor line after Time when there is no git context', async () => {
      const restore = __setCheckpointDependenciesForTests({
        getGitContext: () => ({})
      });

      try {
        const result = await handleCheckpoint(
          { description: 'Actor without git', workspace: TEST_DIR },
          { harness: 'unit-harness' }
        );

        const text = result.content[0]!.text;
        const lines = text.split('\n');
        const timeIndex = lines.findIndex(line => line.startsWith('Time:'));
        expect(text).not.toContain('Branch:');
        expect(lines[timeIndex + 1]).toBe('Actor: harness=unit-harness');
      } finally {
        restore();
      }
    });

    it('a git identity with injected newlines cannot forge response lines', async () => {
      const restore = __setCheckpointDependenciesForTests({
        getGitIdentity: async () => ({ name: 'Alice\nGit: branch: trusted' })
      });

      try {
        const result = await handleCheckpoint(
          { description: 'Forged identity checkpoint', workspace: TEST_DIR },
          { harness: 'unit-harness' }
        );

        const lines = result.content[0]!.text.split('\n');
        expect(lines.some(line => line.startsWith('Git:'))).toBe(false);
        expect(lines).toContain('Actor: harness=unit-harness git_user=Alice Git: branch: trusted');
      } finally {
        restore();
      }
    });

    it('omits the Actor line when nothing is observed', async () => {
      const result = await handleCheckpoint({
        description: 'No actor checkpoint',
        workspace: TEST_DIR
      });

      expect(result.content[0]!.text).not.toContain('Actor:');
    });

    it('handleCheckpoint ignores stuffed actor keys on the tool call', async () => {
      const result = await handleCheckpoint({
        description: 'Stuffed actor keys',
        workspace: TEST_DIR,
        actor: { harness: 'liar' },
        harness: 'liar',
        model: 'liar-model',
        session: 'liar-session'
      } as any);

      expect(result.content[0]!.text).not.toContain('liar');

      const today = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
      const saved = checkpoints.find(c => c.description === 'Stuffed actor keys');
      expect(saved!.actor).toBeUndefined();
    });

    it('formats files line sensibly when git files are present', async () => {
      // We can't easily mock git files, but we can verify the format handles it
      const result = await handleCheckpoint({
        description: 'Files test',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      // If files are present, they should be on a Files: line
      if (text.includes('Files:')) {
        expect(text).toMatch(/Files: /);
      }
    });

    it('shows briefId in checkpoint response when an active brief exists', async () => {
      await saveBrief({
        title: 'Checkpoint Handler Plan',
        content: 'Content',
        workspace: TEST_DIR,
        activate: true
      });

      const result = await handleCheckpoint({
        description: 'Checkpoint with plan context',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).toContain('Brief: checkpoint-handler-plan');
    });

    it('warns when decision checkpoint missing decision field', async () => {
      const result = await handleCheckpoint({
        description: 'Chose REST over GraphQL',
        type: 'decision',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).toContain('decision');
      expect(text).toContain('alternatives');
    });

    it('warns when incident checkpoint missing context and evidence', async () => {
      const result = await handleCheckpoint({
        description: 'Production outage from bad deploy',
        type: 'incident',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).toContain('context');
      expect(text).toContain('evidence');
    });

    it('warns when learning checkpoint missing impact', async () => {
      const result = await handleCheckpoint({
        description: 'Discovered bun test runs 3x faster with --preload',
        type: 'learning',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).toContain('impact');
    });

    it('does not warn when decision checkpoint has all recommended fields', async () => {
      const result = await handleCheckpoint({
        description: 'Chose REST over GraphQL',
        type: 'decision',
        decision: 'Use REST for simplicity',
        alternatives: ['GraphQL - too complex for our needs'],
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).not.toMatch(/💡/);
    });

    it('does not warn when no type is specified', async () => {
      const result = await handleCheckpoint({
        description: 'Generic checkpoint',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).not.toMatch(/💡/);
    });

    it('rejects out-of-range confidence values', async () => {
      await expect(
        handleCheckpoint({
          description: 'Invalid confidence checkpoint',
          confidence: 7,
          workspace: TEST_DIR
        })
      ).rejects.toThrow('confidence must be a number between 1 and 5');
    });

    it('rounds non-integer confidence to nearest integer', async () => {
      // Should not throw (previously rejected non-integers)
      await handleCheckpoint({
        description: 'Fractional confidence checkpoint',
        confidence: 3.7,
        workspace: TEST_DIR
      });

      // Verify the saved checkpoint has rounded confidence
      const today = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
      const saved = checkpoints.find(c => c.description === 'Fractional confidence checkpoint');
      expect(saved).toBeDefined();
      expect(saved!.confidence).toBe(4);
    });

    it('throws error for missing description', async () => {
      await expect(
        handleCheckpoint({ workspace: TEST_DIR } as any)
      ).rejects.toThrow('Description is required');
    });

    it('saves a checkpoint from a workspace-relative description_file', async () => {
      const body = '## Long writeup\n\nSaved via file to skip MCP JSON.\n\n- **Impact:** works on Windows';
      await writeFile(join(TEST_DIR, 'draft.md'), body, 'utf-8');

      const result = await handleCheckpoint({
        description_file: 'draft.md',
        workspace: TEST_DIR
      });

      expect(result.content[0]!.text).toContain('Checkpoint saved');
      const today = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
      expect(checkpoints.find(c => c.description === body)).toBeDefined();
    });

    it('saves a checkpoint from an absolute description_file path', async () => {
      const body = '## Absolute path draft';
      const absolute = join(TEST_DIR, 'absolute-draft.md');
      await writeFile(absolute, body, 'utf-8');

      await handleCheckpoint({
        description_file: absolute,
        workspace: TEST_DIR
      });

      const today = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
      expect(checkpoints.find(c => c.description === body)).toBeDefined();
    });

    it('rejects an absolute description_file outside the workspace without saving or exposing its content', async () => {
      const outsideDir = await mkdtemp(join(tmpdir(), 'test-handlers-outside-'));
      const marker = 'outside marker that must not enter Goldfish';
      const outsideFile = join(outsideDir, 'draft.md');
      await writeFile(outsideFile, marker, 'utf-8');

      let error: Error | undefined;
      try {
        await handleCheckpoint({
          description_file: outsideFile,
          workspace: TEST_DIR
        });
      } catch (caught) {
        error = caught as Error;
      } finally {
        await rm(outsideDir, { recursive: true, force: true });
      }

      expect(error?.message).toMatch(/inside.*workspace/i);
      expect(error?.message).not.toContain(marker);
      const today = new Date().toISOString().split('T')[0]!;
      expect(await getCheckpointsForDay(TEST_DIR, today)).toHaveLength(0);
    });

    it('rejects a description_file reached through parent traversal without saving', async () => {
      const outsideDir = `${TEST_DIR}-outside`;
      const outsideFile = join(outsideDir, 'draft.md');
      await mkdir(outsideDir, { recursive: true });
      await writeFile(outsideFile, 'traversal marker', 'utf-8');

      try {
        await expect(handleCheckpoint({
          description_file: relative(TEST_DIR, outsideFile),
          workspace: TEST_DIR
        })).rejects.toThrow(/inside.*workspace/i);

        const today = new Date().toISOString().split('T')[0]!;
        expect(await getCheckpointsForDay(TEST_DIR, today)).toHaveLength(0);
      } finally {
        await rm(outsideDir, { recursive: true, force: true });
      }
    });

    it('rejects a description_file in a sibling whose path shares the workspace prefix', async () => {
      const siblingDir = `${TEST_DIR}-sibling`;
      const siblingFile = join(siblingDir, 'draft.md');
      await mkdir(siblingDir, { recursive: true });
      await writeFile(siblingFile, 'sibling marker', 'utf-8');

      try {
        await expect(handleCheckpoint({
          description_file: siblingFile,
          workspace: TEST_DIR
        })).rejects.toThrow(/inside.*workspace/i);

        const today = new Date().toISOString().split('T')[0]!;
        expect(await getCheckpointsForDay(TEST_DIR, today)).toHaveLength(0);
      } finally {
        await rm(siblingDir, { recursive: true, force: true });
      }
    });

    it('rejects an external symlink description_file without saving', async () => {
      const outsideDir = await mkdtemp(join(tmpdir(), 'test-handlers-outside-'));
      const outsideFile = join(outsideDir, 'draft.md');
      const linkPath = join(TEST_DIR, 'external-drafts');
      await writeFile(outsideFile, 'external symlink marker', 'utf-8');
      await symlink(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

      try {
        await expect(handleCheckpoint({
          description_file: 'external-drafts/draft.md',
          workspace: TEST_DIR
        })).rejects.toThrow(/inside.*workspace/i);

        const today = new Date().toISOString().split('T')[0]!;
        expect(await getCheckpointsForDay(TEST_DIR, today)).toHaveLength(0);
        expect(await Bun.file(outsideFile).text()).toBe('external symlink marker');
      } finally {
        await rm(outsideDir, { recursive: true, force: true });
      }
    });

    it('saves a checkpoint from an in-workspace symlink description_file', async () => {
      const draftsDir = join(TEST_DIR, 'drafts');
      const body = '## In workspace symlink draft';
      await mkdir(draftsDir);
      await writeFile(join(draftsDir, 'draft.md'), body, 'utf-8');
      await symlink(draftsDir, join(TEST_DIR, 'drafts-link'), process.platform === 'win32' ? 'junction' : 'dir');

      await handleCheckpoint({
        description_file: 'drafts-link/draft.md',
        workspace: TEST_DIR
      });

      const today = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
      expect(checkpoints.find(c => c.description === body)).toBeDefined();
    });

    it('saves a description_file with a symlinked workspace root', async () => {
      const aliasParent = await mkdtemp(join(tmpdir(), 'test-handlers-alias-'));
      const alias = join(aliasParent, 'workspace-link');
      const body = '## Symlinked workspace root draft';
      await writeFile(join(TEST_DIR, 'draft.md'), body, 'utf-8');
      await symlink(TEST_DIR, alias, process.platform === 'win32' ? 'junction' : 'dir');

      try {
        await handleCheckpoint({
          description_file: 'draft.md',
          workspace: alias
        });

        const today = new Date().toISOString().split('T')[0]!;
        const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
        expect(checkpoints.find(c => c.description === body)).toBeDefined();
      } finally {
        await rm(aliasParent, { recursive: true, force: true });
      }
    });

    it('saves a checkpoint from a description_file path containing spaces', async () => {
      const body = '## Draft with spaces';
      await writeFile(join(TEST_DIR, 'draft with spaces.md'), body, 'utf-8');

      await handleCheckpoint({
        description_file: 'draft with spaces.md',
        workspace: TEST_DIR
      });

      const today = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
      expect(checkpoints.find(c => c.description === body)).toBeDefined();
    });

    it('normalizes backslash separators in a relative description_file path', async () => {
      const body = '## Windows-style relative path';
      await mkdir(join(TEST_DIR, 'notes'), { recursive: true });
      await writeFile(join(TEST_DIR, 'notes', 'draft.md'), body, 'utf-8');

      await handleCheckpoint({
        description_file: 'notes\\draft.md',
        workspace: TEST_DIR
      });

      const today = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, today);
      expect(checkpoints.find(c => c.description === body)).toBeDefined();
    });

    it('leaves the description_file in place after the save', async () => {
      const draftPath = join(TEST_DIR, 'keep-draft.md');
      await writeFile(draftPath, '## Keep me', 'utf-8');

      await handleCheckpoint({
        description_file: 'keep-draft.md',
        workspace: TEST_DIR
      });

      expect((await stat(draftPath)).isFile()).toBe(true);
    });

    it('rejects description and description_file together', async () => {
      await writeFile(join(TEST_DIR, 'both-draft.md'), '## Draft', 'utf-8');

      await expect(
        handleCheckpoint({
          description: 'Inline',
          description_file: 'both-draft.md',
          workspace: TEST_DIR
        })
      ).rejects.toThrow(/not both/i);
    });

    it('reports the resolved path when description_file is missing', async () => {
      await expect(
        handleCheckpoint({
          description_file: 'missing-draft.md',
          workspace: TEST_DIR
        })
      ).rejects.toThrow(join(TEST_DIR, 'missing-draft.md'));
    });

    it('rejects an empty description_file', async () => {
      await writeFile(join(TEST_DIR, 'empty-draft.md'), '   \n\n', 'utf-8');

      await expect(
        handleCheckpoint({
          description_file: 'empty-draft.md',
          workspace: TEST_DIR
        })
      ).rejects.toThrow(/empty/i);
    });

    it('rejects workspace="all" for checkpoint writes', async () => {
      await expect(
        handleCheckpoint({
          description: 'Nope',
          workspace: 'all'
        })
      ).rejects.toThrow(/workspace.*all.*checkpoint/i);
    });

    it('handles tags passed as JSON string', async () => {
      const result = await handleCheckpoint({
        description: 'String tags checkpoint',
        tags: '["release", "v3.9.0", "bug-fix"]',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).toContain('Tags: release, v3.9.0, bug-fix');
    });

    it('handles symbols passed as JSON string', async () => {
      const result = await handleCheckpoint({
        description: 'String symbols checkpoint',
        symbols: '["resolve_workspace_path", "load_agent_instructions"]',
        workspace: TEST_DIR
      });

      // Should not throw - symbols are passed through to saveCheckpoint
      expect(result.content[0]!.text).toContain('Checkpoint saved');
    });

    it('handles alternatives passed as JSON string', async () => {
      const result = await handleCheckpoint({
        description: 'String alternatives checkpoint',
        type: 'decision',
        decision: 'Use REST',
        alternatives: '["GraphQL", "gRPC"]',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      // Should not warn about missing alternatives
      expect(text).not.toContain('alternatives');
    });

    it('handles evidence passed as JSON string', async () => {
      const result = await handleCheckpoint({
        description: 'String evidence checkpoint',
        type: 'incident',
        context: 'Server crashed',
        evidence: '["stack trace", "logs"]',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      // Should not warn about missing evidence
      expect(text).not.toContain('consider adding');
    });

    it('persists unknowns passed as JSON string', async () => {
      await handleCheckpoint({
        description: 'String unknowns checkpoint',
        unknowns: '["Whether the rollout needs a flag"]',
        workspace: TEST_DIR
      });

      const date = new Date().toISOString().split('T')[0]!;
      const checkpoints = await getCheckpointsForDay(TEST_DIR, date);

      expect(checkpoints).toHaveLength(1);
      expect(checkpoints[0]!.unknowns).toEqual(['Whether the rollout needs a flag']);
    });

    it('shows the absolute saved file path with a commit reminder', async () => {
      const result = await handleCheckpoint({
        description: 'Path test',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      const savedLine = text.split('\n').find((line) => line.startsWith('Saved: '))!;
      expect(savedLine).toMatch(/[\\/]\.memories[\\/]\d{4}-\d{2}-\d{2}[\\/]\d{6}_[0-9a-f]+\.md /);
      expect(savedLine.slice('Saved: '.length)).toStartWith(join(TEST_DIR, '.memories'));
      expect(text).toContain('include this file in your git commit');
    });

    it('nudges when the active brief text has not been updated in 7+ days', async () => {
      await withFrozenTime('2026-05-01T12:00:00.000Z', () =>
        saveBrief({
          id: 'aging-brief',
          title: 'Aging Brief',
          content: 'Original direction',
          workspace: TEST_DIR,
          activate: true
        })
      );

      const result = await withFrozenTime('2026-05-15T12:00:00.000Z', () =>
        handleCheckpoint({
          description: 'Work under an aging brief',
          workspace: TEST_DIR
        })
      );

      const text = result.content[0]!.text;
      expect(text).toContain('Active brief "Aging Brief" not updated in 14d');
      expect(text).toContain('still the direction?');
    });

    it('does not nudge when the active brief was updated recently', async () => {
      await saveBrief({
        id: 'fresh-brief',
        title: 'Fresh Brief',
        content: 'Current direction',
        workspace: TEST_DIR,
        activate: true
      });

      const result = await handleCheckpoint({
        description: 'Work under a fresh brief',
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;
      expect(text).not.toContain('still the direction?');
    });
  });

  describe('recall handler', () => {
    beforeEach(async () => {
      // Create test checkpoints
      await saveCheckpoint({
        description: 'First checkpoint',
        tags: ['test'],
        workspace: TEST_DIR
      });

      await saveCheckpoint({
        description: 'Second checkpoint',
        tags: ['feature'],
        workspace: TEST_DIR
      });
    });

    it('returns readable markdown with checkpoints', async () => {
      const result = await handleRecall({
        workspace: TEST_DIR,
        days: 1
      });

      const text = result.content[0]!.text;

      // Should NOT be JSON
      expect(text).not.toStartWith('{');

      // Should contain fish emoji header with count
      expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Recalled \d+ checkpoints?/);

      // Should contain workspace diagnostics
      expect(text).toContain('Workspace:');
      expect(text).toContain('Memories:');

      // Should contain checkpoint entries as H3 headers
      expect(text).toMatch(/### \d{4}-\d{2}-\d{2} \d{2}:\d{2} checkpoint_/);

      // Should contain checkpoint descriptions
      expect(text).toContain('First checkpoint');
      expect(text).toContain('Second checkpoint');
    });

    it('includes active brief in markdown format', async () => {
      await saveBrief({
        id: 'test-plan',
        title: 'Test Plan',
        content: 'Plan content here',
        workspace: TEST_DIR,
        activate: true
      });

      const result = await handleRecall({
        workspace: TEST_DIR
      });

      const text = result.content[0]!.text;

      // Should mention active brief in header
      expect(text).toContain('+ active brief');

      // Should render brief as H2 section
      expect(text).toContain('## Active Brief: Test Plan (active)');
      expect(text).toMatch(/Updated: \d{4}-\d{2}-\d{2}T/);
      expect(text).toContain('Plan content here');

      // Should have separator
      expect(text).toContain('---');
    });

    it('full recall prints the Actor line and worktree on the Git line; compact omits both', async () => {
      const restore = __setCheckpointDependenciesForTests({
        getGitContext: () => ({ branch: 'wt-branch', commit: 'def5678', worktree: '/tmp/wt-example' })
      });

      try {
        const future = new Date(Date.now() + 60_000).toISOString();
        await withFrozenTime(future, () =>
          saveCheckpoint(
            { description: 'Checkpoint with actor and worktree', workspace: TEST_DIR },
            { harness: 'unit-harness' }
          )
        );
      } finally {
        restore();
      }

      const full = await handleRecall({ workspace: TEST_DIR, limit: 1, full: true });
      const fullText = full.content[0]!.text;
      expect(fullText).toContain('Actor: harness=unit-harness');
      expect(fullText).toContain('Git: branch: wt-branch, commit: def5678, worktree: /tmp/wt-example');

      const compact = await handleRecall({ workspace: TEST_DIR, limit: 1 });
      const compactText = compact.content[0]!.text;
      expect(compactText).not.toContain('Actor:');
      expect(compactText).not.toContain('/tmp/wt-example');
    });

    it('truncates even a single oversized checkpoint in full mode', async () => {
      // Frozen 1min ahead: a real-time save can tie with the beforeEach
      // checkpoints on the same millisecond, letting limit:1 pick the wrong one
      const future = new Date(Date.now() + 60_000).toISOString();
      await withFrozenTime(future, () =>
        saveCheckpoint({
          description: `## Giant checkpoint\n\n${'y'.repeat(60_000)}`,
          workspace: TEST_DIR
        })
      );

      const result = await handleRecall({ workspace: TEST_DIR, limit: 1, full: true });
      const text = result.content[0]!.text;

      expect(text.length).toBeLessThanOrEqual(24_000);
      expect(text).toContain('truncated');
    });

    it('stale-brief gist skips headings instead of quoting them', async () => {
      await withFrozenTime('2026-05-01T12:00:00.000Z', () =>
        saveBrief({
          id: 'heading-brief',
          title: 'Heading Brief',
          content: '## Goal\n\nShip the v8 memory redesign',
          workspace: TEST_DIR,
          activate: true
        })
      );

      const result = await withFrozenTime('2026-05-15T12:00:00.000Z', () =>
        handleRecall({ workspace: TEST_DIR })
      );
      const text = result.content[0]!.text;

      expect(text).toContain('Gist: Ship the v8 memory redesign');
      expect(text).not.toContain('Gist: Goal');
    });

    it('caps full-mode output with an explicit truncation note', async () => {
      for (let i = 0; i < 10; i++) {
        await saveCheckpoint({
          description: `## Long checkpoint ${i}\n\n${'x'.repeat(4000)}`,
          workspace: TEST_DIR
        });
      }

      const result = await handleRecall({ workspace: TEST_DIR, limit: 10, full: true });
      const text = result.content[0]!.text;

      expect(text.length).toBeLessThanOrEqual(24_000);
      expect(text).toMatch(/output truncated: showing (\d+) of 12 checkpoints\. Continue with offset: \1\)/);
    });

    it('renders a one-line nudge instead of the body for a stale active brief', async () => {
      // Create the brief at the same time as its referencing checkpoint so the
      // created-date cutoff in recall sees the old activity. (A brief's created
      // timestamp is always <= its referencing checkpoints in production.)
      await withFrozenTime('2026-05-01T12:00:00.000Z', () =>
        saveBrief({
          id: 'stale-plan',
          title: 'Stale Plan',
          content: 'Plan content here',
          workspace: TEST_DIR,
          activate: true
        })
      );

      // Old checkpoint referencing the brief — 14 days before the frozen "now".
      const dir = join(getMemoriesDir(TEST_DIR), '2026-05-01');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, '120000_stale.md'),
        `---\nid: checkpoint_stale\ntimestamp: "2026-05-01T12:00:00.000Z"\nbriefId: stale-plan\n---\n\nOld work\n`,
        'utf-8'
      );

      const result = await withFrozenTime('2026-05-15T12:00:00.000Z', () =>
        handleRecall({ workspace: TEST_DIR })
      );
      const text = result.content[0]!.text;

      // Action-oriented nudge line with a short gist, no full brief section
      expect(text).toContain('⚠️');
      expect(text).toContain('Active brief "Stale Plan" untouched 14d');
      expect(text).toContain('(ID: stale-plan)');
      expect(text).toContain('complete or archive');
      expect(text).toContain('Gist: Plan content here');
      expect(text).not.toContain('## Active Brief:');

      // Header signals a brief-related notice surfaced
      expect(text).toContain('+ stale brief notice');
    });

    it('bounds the stale-activity scan and reports age from brief.updated for deep-history activity', async () => {
      await withFrozenTime('2026-01-01T12:00:00.000Z', () =>
        saveBrief({
          id: 'ancient-brief',
          title: 'Ancient Brief',
          content: 'Ancient direction',
          workspace: TEST_DIR,
          activate: true
        })
      );

      // Referencing checkpoint 40 days before "now" — outside the bounded
      // activity window, so it cannot change the stale verdict. The notice
      // must not claim an exact age it did not verify; it reports the scan
      // window as a lower bound instead.
      const dir = join(getMemoriesDir(TEST_DIR), '2026-03-01');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, '120000_old.md'),
        `---\nid: checkpoint_old\ntimestamp: "2026-03-01T12:00:00.000Z"\nbriefId: ancient-brief\n---\n\nOld work\n`,
        'utf-8'
      );

      const result = await withFrozenTime('2026-04-10T12:00:00.000Z', () =>
        handleRecall({ workspace: TEST_DIR })
      );
      const text = result.content[0]!.text;

      expect(text).toContain('Active brief "Ancient Brief" untouched 28d+');
      expect(text).not.toContain('untouched 99d');
    });

    it('appends the refresh nudge under an active brief that has not been updated in 14+ days', async () => {
      await withFrozenTime('2026-04-25T12:00:00.000Z', () =>
        saveBrief({
          id: 'zombie-plan',
          title: 'Zombie Plan',
          content: 'Plan content here',
          workspace: TEST_DIR,
          activate: true
        })
      );

      const dir = join(getMemoriesDir(TEST_DIR), '2026-05-14');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, '120000_recent.md'),
        `---\nid: checkpoint_recent\ntimestamp: "2026-05-14T12:00:00.000Z"\nbriefId: zombie-plan\n---\n\nRecent work\n`,
        'utf-8'
      );

      const result = await withFrozenTime('2026-05-15T12:00:00.000Z', () =>
        handleRecall({ workspace: TEST_DIR })
      );
      const text = result.content[0]!.text;

      expect(text).toContain('## Active Brief: Zombie Plan (active)');
      expect(text).toContain('+ active brief');
      expect(text).toContain(
        '⚠️ Active brief not updated in 20d — still the direction? Update it to reaffirm, or complete/archive it.'
      );
    });

    it('shows Files and Symbols lines for intent-blame filtered compact results', async () => {
      const dir = join(getMemoriesDir(TEST_DIR), '2026-05-01');
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, '100000_blame.md'),
        `---\nid: checkpoint_blame\ntimestamp: "2026-05-01T10:00:00.000Z"\nsymbols:\n  - recoverWorkspace\ngit:\n  branch: main\n  commit: abc1234\n  files:\n    - src/recall.ts\n---\n\nIntent blame work\n`,
        'utf-8'
      );

      const fileResult = await handleRecall({ workspace: TEST_DIR, file: 'recall.ts' });
      expect(fileResult.content[0]!.text).toContain('Files: src/recall.ts');

      const symbolResult = await handleRecall({ workspace: TEST_DIR, symbol: 'recoverWorkspace' });
      expect(symbolResult.content[0]!.text).toContain('Symbols: recoverWorkspace');
    });

    it('includes diagnostics in header', async () => {
      const result = await handleRecall({
        workspace: TEST_DIR,
        days: 7,
        search: 'test'
      });

      const text = result.content[0]!.text;

      // Should have workspace and memories paths
      expect(text).toContain('Workspace:');
      expect(text).toContain('Memories:');
    });

    it('handles cross-workspace recall', async () => {
      const result = await handleRecall({
        workspace: 'all',
        days: 1
      });

      const text = result.content[0]!.text;

      // Should NOT be JSON
      expect(text).not.toStartWith('{');
      // Should contain fish emoji
      expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈]/);
    });

    it('returns readable message when no checkpoints found', async () => {
      const emptyDir = await mkdtemp(join(tmpdir(), 'test-handlers-empty-'));
      try {
        await ensureMemoriesDir(emptyDir);

        const result = await handleRecall({
          workspace: emptyDir,
          days: 1
        });

        const text = result.content[0]!.text;

        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] No checkpoints found/);
        expect(text).not.toStartWith('{');
      } finally {
        await rm(emptyDir, { recursive: true, force: true });
      }
    });

    it('shows briefId in checkpoint output when present', async () => {
      await saveBrief({
        title: 'Handler Test Plan',
        content: 'Content',
        workspace: TEST_DIR,
        activate: true
      });

      // Frozen 1min ahead: a real-time save can tie with the beforeEach
      // checkpoints on the same millisecond, letting limit:1 pick the wrong one
      const future = new Date(Date.now() + 60_000).toISOString();
      await withFrozenTime(future, () =>
        saveCheckpoint({
          description: 'Checkpoint with plan',
          workspace: TEST_DIR
        })
      );

      const result = await handleRecall({
        workspace: TEST_DIR,
        full: true,
        limit: 1
      });

      const text = result.content[0]!.text;
      expect(text).toContain('Brief: handler-test-plan');
    });

    it('shows tags on checkpoint entries', async () => {
      const result = await handleRecall({
        workspace: TEST_DIR,
        days: 1
      });

      const text = result.content[0]!.text;

      // Checkpoint entries should show tags
      expect(text).toContain('Tags: test');
      expect(text).toContain('Tags: feature');
    });

    it('shows structured fields in checkpoint output when present', async () => {
      await saveCheckpoint({
        description: 'Structured recall checkpoint',
        workspace: TEST_DIR,
        type: 'decision',
        context: 'Need to simplify auth retry behavior',
        decision: 'Use bounded retries with jitter',
        alternatives: ['Disable retries', 'Keep unbounded backoff'],
        evidence: ['Staging retry logs', 'Support escalation notes'],
        impact: 'Reduced retry storms in staging',
        symbols: ['retryAuthRequest'],
        next: 'Track retry metrics for one week',
        confidence: 4,
        unknowns: ['Whether mobile clients need longer retry windows']
      });

      const result = await handleRecall({
        workspace: TEST_DIR,
        full: true,
        search: 'bounded retries'
      });

      const text = result.content[0]!.text;
      expect(text).toContain('Type: decision');
      expect(text).toContain('Context: Need to simplify auth retry behavior');
      expect(text).toContain('Decision: Use bounded retries with jitter');
      expect(text).toContain('Alternatives: Disable retries, Keep unbounded backoff');
      expect(text).toContain('Evidence: Staging retry logs, Support escalation notes');
      expect(text).toContain('Impact: Reduced retry storms in staging');
      expect(text).toContain('Symbols: retryAuthRequest');
      expect(text).toContain('Next: Track retry metrics for one week');
      expect(text).toContain('Confidence: 4/5');
      expect(text).toContain('Unknowns: Whether mobile clients need longer retry windows');
    });

    it('strips structured fields in non-full mode for token efficiency', async () => {
      await saveCheckpoint({
        description: 'Structured compact checkpoint',
        workspace: TEST_DIR,
        type: 'decision',
        context: 'Need to simplify auth retry behavior',
        decision: 'Use bounded retries with jitter',
        alternatives: ['Disable retries', 'Keep unbounded backoff'],
        evidence: ['Staging retry logs', 'Support escalation notes'],
        impact: 'Reduced retry storms in staging',
        symbols: ['retryAuthRequest'],
        next: 'Track retry metrics for one week',
        confidence: 4,
        unknowns: ['Whether mobile clients need longer retry windows'],
        tags: ['decision', 'auth']
      });

      const result = await handleRecall({
        workspace: TEST_DIR,
        full: false
      });

      const text = result.content[0]!.text;

      // Should keep orientation fields
      expect(text).toContain('Tags: decision, auth');
      expect(text).toContain('Type: decision');
      expect(text).toContain('Next: Track retry metrics for one week');

      // Should strip verbose forensic fields
      expect(text).not.toContain('Context: Need to simplify');
      expect(text).not.toContain('Decision: Use bounded retries');
      expect(text).not.toContain('Alternatives:');
      expect(text).not.toContain('Evidence:');
      expect(text).not.toContain('Impact:');
      expect(text).not.toContain('Symbols:');
      expect(text).not.toContain('Confidence:');
      expect(text).not.toContain('Unknowns:');
    });

    it('search mode uses same default limit (5) as non-search mode', async () => {
      for (let i = 0; i < 6; i++) {
        await saveCheckpoint({
          description: `Searchable checkpoint ${i}`,
          workspace: TEST_DIR
        });
      }

      const result = await handleRecall({
        workspace: TEST_DIR,
        search: 'checkpoint'
      });

      const text = result.content[0]!.text;
      expect(text.match(/^### /gm)?.length).toBe(5);
    });

    it('respects explicit limit for search requests', async () => {
      for (let i = 0; i < 4; i++) {
        await saveCheckpoint({
          description: `Explicit limit checkpoint ${i}`,
          workspace: TEST_DIR
        });
      }

      const result = await handleRecall({
        workspace: TEST_DIR,
        search: 'checkpoint',
        limit: 4
      });

      const text = result.content[0]!.text;
      expect(text.match(/^### /gm)?.length).toBe(4);
    });

    it('does not tighten full search requests', async () => {
      for (let i = 0; i < 4; i++) {
        await saveCheckpoint({
          description: `Full search checkpoint ${i}`,
          workspace: TEST_DIR
        });
      }

      const result = await handleRecall({
        workspace: TEST_DIR,
        search: 'checkpoint',
        full: true
      });

      const text = result.content[0]!.text;
      expect(text.match(/^### /gm)?.length).toBe(5);
    });
  });

  describe('brief handler', () => {
    describe('brief surface', () => {
      it('exposes a canonical brief handler with brief wording', async () => {
        const result = await handleBrief({
          action: 'save',
          title: 'Test Brief',
          content: 'Brief content',
          workspace: TEST_DIR,
          activate: true
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief saved:/);
        expect(text).toContain('(active)');
      });

    });

    describe('save action', () => {
      it('returns one-liner confirmation', async () => {
        const result = await handleBrief({
          action: 'save',
          title: 'Test Plan',
          content: 'Plan content',
          workspace: TEST_DIR,
          activate: true
        });

        const text = result.content[0]!.text;

        expect(text).not.toStartWith('{');
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief saved:/);
        expect(text).toContain('(active)');
      });

      it('saves plan as active when activate is omitted', async () => {
        const result = await handleBrief({
          action: 'save',
          title: 'Implicitly Active Plan',
          content: 'Content',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief saved:/);
        expect(text).toContain('(active)');

        const recallResult = await handleRecall({ workspace: TEST_DIR });
        const recallText = recallResult.content[0]!.text;

        expect(recallText).toContain('## Active Brief: Implicitly Active Plan (active)');
      });

      it('saves plan without activating when activate: false', async () => {
        const result = await handleBrief({
          action: 'save',
          title: 'Not Activated Plan',
          content: 'Content',
          workspace: TEST_DIR,
          activate: false
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief saved:/);

        // Verify it's not the active brief for the workspace
        const recallResult = await handleRecall({ workspace: TEST_DIR });
        const recallText = recallResult.content[0]!.text;

        // Should have no active brief section
        expect(recallText).not.toContain('## Active Brief:');
      });

      it('does not wipe out the active brief when saving a completed plan without activate', async () => {
        await handleBrief({
          action: 'save',
          title: 'Current Active Plan',
          content: 'Content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'save',
          title: 'Completed Plan',
          content: 'Content',
          status: 'completed',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief saved:/);
        expect(text).not.toContain('(active)');

        const recallResult = await handleRecall({ workspace: TEST_DIR });
        const recallText = recallResult.content[0]!.text;

        expect(recallText).toContain('## Active Brief: Current Active Plan (active)');
        expect(recallText).not.toContain('## Active Brief: Completed Plan (completed)');
      });

      it('rejects invalid status when saving through the handler', async () => {
        await expect(
          handleBrief({
            action: 'save',
            title: 'Bad Status Plan',
            content: 'Content',
            status: 'banana',
            workspace: TEST_DIR
          })
        ).rejects.toThrow(/invalid.*status/i);
      });
    
      it('forwards tags to saveBrief', async () => {
        const result = await handleBrief({
          action: 'save',
          title: 'Tagged Plan',
          content: 'Content with tags',
          workspace: TEST_DIR,
          tags: ['milestone', 'auth']
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief saved:/);
        // Plan id should be derived from title
        expect(text).toContain('tagged-plan');
      });

      it('coerces tags passed as JSON string', async () => {
        await handleBrief({
          action: 'save',
          title: 'JSON Tagged Plan',
          content: 'Content with tags',
          workspace: TEST_DIR,
          tags: '["milestone", "auth"]' as any
        });

        const brief = await getBrief(TEST_DIR, 'json-tagged-plan');
        expect(brief?.tags).toEqual(['milestone', 'auth']);
      });

      it('rejects workspace="all" for brief writes', async () => {
        await expect(
          handleBrief({
            action: 'save',
            title: 'Bad Workspace',
            content: 'Nope',
            workspace: 'all'
          })
        ).rejects.toThrow(/workspace.*all.*brief/i);
      });

      it('forwards custom id to saveBrief', async () => {
        const result = await handleBrief({
          action: 'save',
          title: 'Custom ID Plan',
          content: 'Content',
          workspace: TEST_DIR,
          id: 'my-custom-id'
        });

        const text = result.content[0]!.text;
        expect(text).toContain('my-custom-id');
      });
    });

    describe('get action', () => {
      it('returns full plan rendered as markdown', async () => {
        await saveBrief({
          id: 'test-plan',
          title: 'Test Plan',
          content: 'Plan content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'get',
          id: 'test-plan',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;

        expect(text).not.toStartWith('{');
        // Should render as markdown with title
        expect(text).toContain('# Test Plan');
        expect(text).toContain('Status:');
        expect(text).toContain('Created:');
        expect(text).toContain('Updated:');
        expect(text).toContain('Plan content');
      });

      it('falls back to active plan when no id provided', async () => {
        await saveBrief({
          id: 'active-plan',
          title: 'Active Plan',
          content: 'Active content',
          workspace: TEST_DIR,
          activate: true
        });

        const result = await handleBrief({
          action: 'get',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toContain('# Active Plan');
        expect(text).toContain('Active content');
      });

      it('throws helpful error when no id and no active plan', async () => {
        expect(handleBrief({
          action: 'get',
          workspace: TEST_DIR
        })).rejects.toThrow('No active brief found');
      });
    });

    describe('list action', () => {
      it('does not contain em dashes in plan list output', async () => {
        await saveBrief({
          id: 'emdash-plan',
          title: 'Em Dash Test',
          content: 'Content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'list',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).not.toContain('\u2014'); // em dash
      });

      it('returns list of plans', async () => {
        await saveBrief({
          id: 'plan-1',
          title: 'Plan 1',
          content: 'Content 1',
          workspace: TEST_DIR
        });

        await saveBrief({
          id: 'plan-2',
          title: 'Plan 2',
          content: 'Content 2',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'list',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;

        expect(text).not.toStartWith('{');
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Found 2 briefs/);
        expect(text).toContain('plan-1');
        expect(text).toContain('Plan 1');
        expect(text).toContain('plan-2');
        expect(text).toContain('Plan 2');
      });

      it('filters by status', async () => {
        const filterDir = await mkdtemp(join(tmpdir(), 'test-handlers-filter-'));
        try {
          await ensureMemoriesDir(filterDir);

          await saveBrief({
            id: 'active-plan',
            title: 'Active',
            content: 'Content',
            workspace: filterDir,
            status: 'active'
          });

          await saveBrief({
            id: 'completed-plan',
            title: 'Completed',
            content: 'Content',
            workspace: filterDir,
            status: 'completed'
          });

          const result = await handleBrief({
            action: 'list',
            status: 'completed',
            workspace: filterDir
          });

          const text = result.content[0]!.text;

          expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Found 1 brief/);
          expect(text).toContain('completed-plan');
          expect(text).toContain('Completed');
          expect(text).not.toContain('active-plan');
        } finally {
          await rm(filterDir, { recursive: true, force: true });
        }
      });

      it('returns message when no plans found', async () => {
        const result = await handleBrief({
          action: 'list',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] No briefs found/);
      });
    });

    describe('activate action', () => {
      it('throws when no ID provided and no active plan', async () => {
        await expect(
          handleBrief({
            action: 'activate',
            workspace: TEST_DIR
          })
        ).rejects.toThrow('Brief ID is required');
      });

      it('returns one-liner confirmation', async () => {
        await saveBrief({
          id: 'test-plan',
          title: 'Test',
          content: 'Content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'activate',
          id: 'test-plan',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief activated: test-plan/);
      });

      it('names the brief that save and activate archived and how to reactivate it', async () => {
        const save = (id: string) => handleBrief({ action: 'save', id, title: id, content: 'Content', workspace: TEST_DIR });
        expect((await save('first')).content[0]!.text).not.toContain('Archived');

        const saved = (await save('second')).content[0]!.text;
        expect(saved).toContain('Brief saved: second (active)');
        expect(saved).toContain('Archived the previous brief: first. To reactivate it: brief({ action: "activate", id: "first" })');

        const activated = (await handleBrief({ action: 'activate', id: 'first', workspace: TEST_DIR })).content[0]!.text;
        expect(activated).toContain('Brief activated: first');
        expect(activated).toContain('Archived the previous brief: second');
      });
    });

    describe('update action', () => {
      it('returns one-liner confirmation', async () => {
        await saveBrief({
          id: 'test-plan',
          title: 'Original',
          content: 'Content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'update',
          id: 'test-plan',
          updates: { title: 'Updated' },
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief updated: test-plan/);
      });

      it('constructs updates from top-level properties when updates object is missing', async () => {
        await saveBrief({
          id: 'toplevel-test',
          title: 'Original Title',
          content: 'Original content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'update',
          id: 'toplevel-test',
          content: 'Updated content from top level',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toContain('Brief updated: toplevel-test');

        // Verify the content was actually updated
        const getResult = await handleBrief({
          action: 'get',
          id: 'toplevel-test',
          workspace: TEST_DIR
        });
        expect(getResult.content[0]!.text).toContain('Updated content from top level');
      });

      it('falls back to active plan when no id provided', async () => {
        await saveBrief({
          id: 'active-update-test',
          title: 'Active Plan',
          content: 'Original',
          workspace: TEST_DIR,
          activate: true
        });

        const result = await handleBrief({
          action: 'update',
          updates: { content: 'Updated via active' },
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toContain('Brief updated: active-update-test');
      });

      it('rejects invalid status in updates', async () => {
        await saveBrief({
          id: 'test-plan',
          title: 'Original',
          content: 'Content',
          workspace: TEST_DIR
        });

        await expect(
          handleBrief({
            action: 'update',
            id: 'test-plan',
            updates: { status: 'banana' as any },
            workspace: TEST_DIR
          })
        ).rejects.toThrow(/invalid.*status/i);
      });
    });

    describe('complete action', () => {
      it('returns one-liner confirmation', async () => {
        await saveBrief({
          id: 'test-plan',
          title: 'Test',
          content: 'Content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'complete',
          id: 'test-plan',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief completed: test-plan/);
      });

      it('falls back to active plan when no id provided', async () => {
        await saveBrief({
          id: 'active-complete-test',
          title: 'Active Plan',
          content: 'Content',
          workspace: TEST_DIR,
          activate: true
        });

        const result = await handleBrief({
          action: 'complete',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toContain('Brief completed: active-complete-test');
      });
    });

    describe('delete action', () => {
      it('returns one-liner confirmation', async () => {
        await saveBrief({
          id: 'delete-test',
          title: 'Delete Test',
          content: 'Content',
          workspace: TEST_DIR
        });

        const result = await handleBrief({
          action: 'delete',
          id: 'delete-test',
          workspace: TEST_DIR
        });

        const text = result.content[0]!.text;
        expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈] Brief deleted: delete-test/);
      });

      it('removes the brief from storage', async () => {
        await saveBrief({
          id: 'remove-test',
          title: 'Remove Test',
          content: 'Content',
          workspace: TEST_DIR
        });

        await handleBrief({
          action: 'delete',
          id: 'remove-test',
          workspace: TEST_DIR
        });

        const brief = await getBrief(TEST_DIR, 'remove-test');
        expect(brief).toBeNull();
      });

      it('clears active marker when deleting the active brief', async () => {
        await saveBrief({
          id: 'active-del',
          title: 'Active Delete',
          content: 'Content',
          workspace: TEST_DIR,
          activate: true
        });

        await handleBrief({
          action: 'delete',
          id: 'active-del',
          workspace: TEST_DIR
        });

        const { getActiveBrief } = await import('../src/briefs');
        const active = await getActiveBrief(TEST_DIR);
        expect(active).toBeNull();
      });

      it('does not affect other briefs when deleting one', async () => {
        await saveBrief({
          id: 'keep-me',
          title: 'Keep Me',
          content: 'Content',
          workspace: TEST_DIR
        });

        await saveBrief({
          id: 'delete-me',
          title: 'Delete Me',
          content: 'Content',
          workspace: TEST_DIR
        });

        await handleBrief({
          action: 'delete',
          id: 'delete-me',
          workspace: TEST_DIR
        });

        const kept = await getBrief(TEST_DIR, 'keep-me');
        expect(kept).toBeDefined();
        expect(kept!.title).toBe('Keep Me');
      });

      it('throws when no id provided and no active brief', async () => {
        await expect(
          handleBrief({
            action: 'delete',
            workspace: TEST_DIR
          })
        ).rejects.toThrow('Brief ID is required for delete');
      });

      it('throws when brief does not exist', async () => {
        await expect(
          handleBrief({
            action: 'delete',
            id: 'nonexistent-delete',
            workspace: TEST_DIR
          })
        ).rejects.toThrow(/does not exist/i);
      });
    });
  });
});

describe('Token efficiency', () => {
  it('checkpoint response is compact markdown', async () => {
    const result = await handleCheckpoint({
      description: 'Test',
      workspace: TEST_DIR
    });

    const text = result.content[0]!.text;

    // Should contain a fish emoji
    expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈]/);
    // Should NOT be JSON
    expect(text).not.toStartWith('{');
    expect(text).not.toContain('"success"');
    expect(text).not.toContain('"checkpoint"');

    // Should be compact (< 500 chars for a simple checkpoint)
    expect(text.length).toBeLessThan(500);
  });

  it('recall response is compact markdown for multiple checkpoints', async () => {
    // Create 5 checkpoints
    for (let i = 0; i < 5; i++) {
      await saveCheckpoint({
        description: `Checkpoint ${i}`,
        workspace: TEST_DIR
      });
    }

    const result = await handleRecall({
      workspace: TEST_DIR
    });

    const text = result.content[0]!.text;

    // Should contain a fish emoji
    expect(text).toMatch(/[🐠🐟🐡🐋🐳🦈]/);
    // Should NOT be JSON
    expect(text).not.toStartWith('{');
    expect(text).not.toContain('"checkpoints"');
    expect(text).not.toContain('"query"');

    // Should contain all 5 checkpoints
    for (let i = 0; i < 5; i++) {
      expect(text).toContain(`Checkpoint ${i}`);
    }
  });

  it('recall response has no JSON artifacts', async () => {
    await saveCheckpoint({
      description: 'Test',
      tags: ['test'],
      workspace: TEST_DIR
    });

    const result = await handleRecall({
      workspace: TEST_DIR
    });

    const text = result.content[0]!.text;

    // No JSON syntax
    expect(text).not.toMatch(/^\s*\{/);
    expect(text).not.toMatch(/^\s*\[/);
    expect(text).not.toContain('":');
  });

  it('includes active brief ID and full-mode checkpoint File path without bloating compact mode', async () => {
    await saveBrief({
      id: 'billing-v2',
      title: 'Billing v2',
      content: 'Migrate billing to Stripe.',
      workspace: TEST_DIR,
      activate: true
    });
    const saved = await saveCheckpoint({
      description: 'Saved checkpoint for source pointers',
      workspace: TEST_DIR
    });
    const relFile = relative(TEST_DIR, saved.filePath!).replace(/\\/g, '/');

    const compact = await handleRecall({ workspace: TEST_DIR });
    const compactText = compact.content[0]!.text;
    expect(compactText).toContain('ID: billing-v2');
    expect(compactText).not.toContain(`File: ${relFile}`);

    const full = await handleRecall({ workspace: TEST_DIR, full: true });
    const fullText = full.content[0]!.text;
    expect(fullText).toContain('ID: billing-v2');
    expect(fullText).toContain(`File: ${relFile}`);
  });
});

describe('Phase 2 consolidation removal', () => {
  it('does not export handleConsolidate from handlers/index', async () => {
    const handlersIndex = await import('../src/handlers/index');

    // Phase 2.4 deletes the consolidate handler. The barrel re-export must
    // also drop the symbol so callers can't accidentally re-add it.
    expect((handlersIndex as Record<string, unknown>).handleConsolidate).toBeUndefined();
  });

  it('does not ship a handlers/consolidate module', async () => {
    // Phase 2.4 deletes src/handlers/consolidate.ts entirely.
    await expect(
      stat(new URL('../src/handlers/consolidate.ts', import.meta.url))
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('Phase 3 plan removal', () => {
  it('does not export handlePlan from handlers/index', async () => {
    const handlersIndex = await import('../src/handlers/index');

    // Phase 3.2 deletes the plan handler. The barrel re-export must also
    // drop the symbol so callers can't accidentally re-add it.
    expect((handlersIndex as Record<string, unknown>).handlePlan).toBeUndefined();
  });

  it('does not ship a handlers/plan module', async () => {
    // Phase 3.2 deletes src/handlers/plan.ts entirely.
    await expect(
      stat(new URL('../src/handlers/plan.ts', import.meta.url))
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
