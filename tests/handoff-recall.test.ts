import { beforeEach, afterEach, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveCheckpoint, __setCheckpointDependenciesForTests } from '../src/checkpoints';
import { saveBrief } from '../src/briefs';
import { handleRecall } from '../src/handlers/recall';
import { recall } from '../src/recall';
import { registerProject } from '../src/registry';
import { getTools } from '../src/tools';
import { getHookContext } from '../src/hook-context';

let workspace: string;
let restore: () => void;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'goldfish-handoff-'));
  restore = __setCheckpointDependenciesForTests({ getGitContext: () => ({}), getGitIdentity: () => ({}) });
});
afterEach(async () => {
  restore();
  await rm(workspace, { recursive: true, force: true });
});

test('advertises resume and paging to agents', () => {
  const schema = getTools().find(tool => tool.name === 'recall')!.inputSchema.properties;
  expect(schema).toMatchObject({ resume: { type: 'boolean' }, offset: { type: 'integer', minimum: 0 } });
  expect(getHookContext()).toContain('resume: true');
  expect(getHookContext()).toContain('supersedes');
  expect(getHookContext()).toContain('offset');
});

test('old next steps are labeled for review even without an explicit replacement', async () => {
  const text = (await handleRecall({ workspace, resume: true }, async () => ({
    checkpoints: [{ id: 'a', timestamp: '2020-01-01T00:00:00Z', description: 'Release', next: 'Publish' }]
  }))).content[0]!.text;
  expect(text).toContain('Stale next step (verify first): Publish');
  expect(text).not.toContain('Next: Publish');
});

test('resume keeps actions from a previous brief out of the active goal', async () => {
  await saveBrief({ workspace, title: 'Previous', content: 'Old goal' });
  await saveCheckpoint({ workspace, description: 'Old', next: 'Publish draft' });
  await saveBrief({ workspace, title: 'Current', content: 'Current goal' });
  await saveCheckpoint({ workspace, description: 'Current progress' });
  const text = (await handleRecall({ workspace, resume: true })).content[0]!.text;
  expect(text).toContain('Current progress');
  expect(text).not.toContain('Publish draft');
});

test('resume selects the latest next step, decision and open question ahead of routine activity', async () => {
  await saveBrief({ workspace, title: 'Delivery', content: '## Goal\nShip offline.\n' + 'detail '.repeat(500) });
  await saveCheckpoint({ workspace, description: 'Old work', next: 'Publish draft' });
  await saveCheckpoint({ workspace, type: 'decision', description: 'Cache', decision: 'Keep SQLite' });
  await saveCheckpoint({ workspace, description: 'Wait', unknowns: ['Who signs?'] });
  await saveCheckpoint({ workspace, description: 'Test', next: 'Test offline. '.repeat(20) + 'No publication.' });
  for (let i = 0; i < 3; i++) await saveCheckpoint({ workspace, description: 'Routine ' + i });
  const text = (await handleRecall({ workspace, resume: true, limit: 3 })).content[0]!.text;
  expect(text).toContain('Ship offline.');
  expect(text).not.toContain('detail '.repeat(10));
  expect(text).toContain('Keep SQLite');
  expect(text).toContain('Who signs?');
  expect(text).toContain('No publication.');
  expect(text).not.toContain('Publish draft');
  expect(text).toContain('Verify');
});

test('search shows the source field and a passage around the actual match', async () => {
  await saveCheckpoint({ workspace, description: '# Deployment\n' + 'notes '.repeat(100) + 'canary rollback failed', decision: 'Stop rollout' });
  const text = (await handleRecall({ workspace, search: 'rollback' })).content[0]!.text;
  expect(text).toContain('Match (description)');
  expect(text).toContain('canary rollback failed');
  const metadata = (await handleRecall({ workspace, search: 'rollout' })).content[0]!.text;
  expect(metadata).toContain('Match (decision)');
});

test('reports total matches and pages beyond the first result across scopes', async () => {
  const _registryDir = join(workspace, 'registry');
  await registerProject(workspace, _registryDir);
  for (let i = 0; i < 3; i++) await saveCheckpoint({ workspace, description: 'canary ' + i });
  for (const scope of [workspace, 'all']) {
    for (const search of [undefined, 'canary']) {
      const opts = { workspace: scope, _registryDir, ...(search ? { search } : {}), limit: 2 };
      const text = (await handleRecall(opts)).content[0]!.text;
      expect(text).toContain('showing 2 of 3');
      expect(text).toContain('offset: 2');
      const first = await recall(opts);
      const last = await recall({ ...opts, offset: 2 });
      expect(last.checkpoints).toHaveLength(1);
      expect(first.checkpoints.map(c => c.id)).not.toContain(last.checkpoints[0]!.id);
    }
  }
});

test('invalid offsets fail instead of silently repeating the first page', async () => {
  await expect(recall({ workspace, offset: -1 })).rejects.toThrow('offset');
});

test('date windows skip older paths and include replacements after the window', async () => {
  const old = await saveCheckpoint({ workspace, description: 'Before' });
  const replacement = await saveCheckpoint({ workspace, description: 'After', supersedes: [old.id] });
  await writeFile(join(workspace, '.memories', '2001-01-01'), 'unrelated file');
  const result = await recall({ workspace, from: old.timestamp, to: old.timestamp });
  expect(result.checkpoints).toHaveLength(1);
  expect(result.checkpoints[0]?.supersededBy).toEqual([replacement.id]);
});

test('the full text budget preserves a long next step including final restrictions', async () => {
  const next = 'a'.repeat(20100) + ' Do not deploy.';
  const text = (await handleRecall({ workspace, full: true }, async () => ({
    checkpoints: [{ id: 'a', timestamp: new Date().toISOString(), description: 'Details', next }]
  }))).content[0]!.text;
  expect(text).toContain(next);
});
