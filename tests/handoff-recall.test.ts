import { beforeEach, afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatCheckpoint, saveCheckpoint, __setCheckpointDependenciesForTests } from '../src/checkpoints';
import { saveBrief } from '../src/briefs';
import { handleRecall } from '../src/handlers/recall';
import { recall } from '../src/recall';
import { registerProject } from '../src/registry';
import { getTools } from '../src/tools';
import type { Checkpoint } from '../src/types';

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

async function writeDatedCheckpoint(daysAgo: number, id: string, fields: Partial<Checkpoint> = {}) {
  const timestamp = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  const dateDir = join(workspace, '.memories', timestamp.slice(0, 10));
  await mkdir(dateDir, { recursive: true });
  await writeFile(join(dateDir, `${id}.md`), formatCheckpoint({ id, timestamp, description: `Work ${id}`, ...fields }));
}

const resume = (limit?: number) => recall({ workspace, resume: true, ...(limit ? { limit } : {}) });
const resumeText = async (limit?: number) =>
  (await handleRecall({ workspace, resume: true, ...(limit ? { limit } : {}) })).content[0]!.text;

test('advertises resume and paging to agents', () => {
  const schema = getTools().find(tool => tool.name === 'recall')!.inputSchema.properties;
  expect(schema).toMatchObject({ resume: { type: 'boolean' }, offset: { type: 'integer', minimum: 0 } });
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

test('resume selects the newest checkpoint, latest next step, decision and open question ahead of routine activity', async () => {
  await saveBrief({ workspace, title: 'Delivery', content: '## Goal\nShip offline.\n' + 'detail '.repeat(500) });
  await saveCheckpoint({ workspace, description: 'Old work', next: 'Publish draft' });
  await saveCheckpoint({ workspace, type: 'decision', description: 'Cache', decision: 'Keep SQLite' });
  await saveCheckpoint({ workspace, description: 'Wait', unknowns: ['Who signs?'] });
  await saveCheckpoint({ workspace, description: 'Test', next: 'Test offline. '.repeat(20) + 'No publication.' });
  for (let i = 0; i < 3; i++) await saveCheckpoint({ workspace, description: 'Routine ' + i });
  const text = (await handleRecall({ workspace, resume: true, limit: 4 })).content[0]!.text;
  expect(text).toContain('Ship offline.');
  expect(text).not.toContain('detail '.repeat(10));
  expect(text.indexOf('Routine 2')).toBeLessThan(text.indexOf('No publication.'));
  expect(text).toContain('Keep SQLite');
  expect(text).toContain('Who signs?');
  expect(text).toContain('No publication.');
  expect(text).not.toContain('Publish draft');
  expect(text).toContain('Verify');
});

test('resume puts the newest checkpoint before the newest next step', async () => {
  await writeDatedCheckpoint(3, 'decided', { decision: 'Keep SQLite' });
  await writeDatedCheckpoint(2, 'planned', { next: 'Publish draft' });
  await writeDatedCheckpoint(1, 'newer');
  await writeDatedCheckpoint(0, 'newest');
  expect((await resume()).checkpoints.map(c => c.id)).toEqual(['newest', 'planned', 'decided', 'newer']);
});

test('resume does not present a next step as current when newer checkpoints exist', async () => {
  await writeDatedCheckpoint(2, 'planned', { next: 'Publish draft' });
  await writeDatedCheckpoint(1, 'newer');
  await writeDatedCheckpoint(0, 'newest');
  const text = await resumeText();
  expect(text).toContain('2 newer checkpoints since this next step');
  expect(text).toContain('Publish draft');
  expect(text).not.toMatch(/^Next: /m);
});

test('resume shows the next step of the newest checkpoint as current', async () => {
  await writeDatedCheckpoint(1, 'older', { next: 'Old step' });
  await writeDatedCheckpoint(0, 'newest', { next: 'Publish draft' });
  const text = await resumeText();
  expect(text).toMatch(/^Next: Publish draft$/m);
  expect(text).not.toContain('Old step');
  expect(text).not.toContain('since this next step');
});

test('resume gives no priority to decisions and questions older than 14 days', async () => {
  await writeDatedCheckpoint(40, 'old-decision', { decision: 'Use Redis' });
  await writeDatedCheckpoint(30, 'old-question', { unknowns: ['Who signs?'] });
  await writeDatedCheckpoint(3, 'recent-decision', { decision: 'Keep SQLite' });
  await writeDatedCheckpoint(2, 'routine');
  await writeDatedCheckpoint(0, 'newest');
  expect((await resume()).checkpoints.map(c => c.id))
    .toEqual(['newest', 'recent-decision', 'routine', 'old-question', 'old-decision']);
});

test('resume with limit 1 returns the newest checkpoint and the newest next line', async () => {
  await writeDatedCheckpoint(2, 'planned', { next: 'Publish draft' });
  await writeDatedCheckpoint(0, 'newest');
  expect((await resume(1)).checkpoints.map(c => c.id)).toEqual(['newest']);
  const text = await resumeText(1);
  expect(text).toContain('Work newest');
  expect(text).not.toContain('Work planned');
  expect(text).toContain('1 newer checkpoint since this next step');
  expect(text).toContain('planned');
  expect(text).toContain('Publish draft');
});

test('resume shows the newest checkpoint even when it belongs to another brief', async () => {
  await saveBrief({ workspace, id: 'current', title: 'Current', content: 'Current goal' });
  await writeDatedCheckpoint(2, 'planned', { briefId: 'current', next: 'Publish draft' });
  await writeDatedCheckpoint(1, 'unrelated', { briefId: 'other' });
  await writeDatedCheckpoint(0, 'newest', { briefId: 'other', next: 'Rename module' });
  const result = await resume();
  expect(result.checkpoints.map(c => c.id)).toEqual(['newest', 'planned']);
  const text = await resumeText();
  expect(text).toContain('Next (outside the active brief): Rename module');
  expect(text).toContain('2 newer checkpoints since this next step');
});

test('resume filters do not hide newer project work from the next step label', async () => {
  await writeDatedCheckpoint(3, 'planned', { type: 'decision', tags: ['x'], briefId: 'b1', symbols: ['deploy'], next: 'Do deploy' });
  await writeDatedCheckpoint(1, 'newest');
  const to = new Date(Date.now() - 2 * 86_400_000).toISOString();
  for (const filter of [{ type: 'decision' as const }, { tags: ['x'] }, { briefId: 'b1' }, { symbol: 'deploy' }, { to }]) {
    const text = (await handleRecall({ workspace, resume: true, ...filter })).content[0]!.text;
    expect(text).toContain('1 newer checkpoint since this next step');
    expect(text).not.toMatch(/^Next: /m);
    expect(text).not.toContain('Work newest');
  }
});

test('a filtered next step outside the active brief also counts newer work', async () => {
  await saveBrief({ workspace, id: 'current', title: 'Current', content: 'Current goal' });
  await writeDatedCheckpoint(2, 'planned', { type: 'decision', briefId: 'other', next: 'Rename module' });
  await writeDatedCheckpoint(1, 'newest', { briefId: 'current' });
  const text = (await handleRecall({ workspace, resume: true, type: 'decision' })).content[0]!.text;
  expect(text).toContain('1 newer checkpoint since this next step');
});

test('the newest next step survives when the full text budget drops its checkpoint', async () => {
  await writeDatedCheckpoint(2, 'planned', { next: 'Do deploy' });
  await writeDatedCheckpoint(0, 'newest', { description: 'a'.repeat(21_000) });
  const text = (await handleRecall({ workspace, resume: true, full: true })).content[0]!.text;
  expect(text).toContain('showing 1 of 2');
  expect(text).toContain('1 newer checkpoint since this next step, verify first), from planned: Do deploy');
});

test('resume prints the newest next step once when its checkpoint is shown', async () => {
  await writeDatedCheckpoint(2, 'planned', { next: 'Do deploy' });
  await writeDatedCheckpoint(0, 'newest');
  expect((await resumeText()).split('Do deploy')).toHaveLength(2);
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
  await Bun.sleep(2);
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

test('a brief-only recall says that checkpoints were not read', async () => {
  await saveCheckpoint({ workspace, description: 'Existing work' });
  const withoutBrief = (await handleRecall({ workspace, limit: 0 })).content[0]!.text;
  expect(withoutBrief).toContain('Checkpoints not read (limit 0), no active brief');
  expect(withoutBrief).not.toContain('No checkpoints found');

  await saveBrief({ workspace, title: 'Delivery', content: 'Ship offline.' });
  const withBrief = (await handleRecall({ workspace, limit: 0, offset: 5 })).content[0]!.text;
  expect(withBrief).toContain('Checkpoints not read (limit 0) + active brief');
  expect(withBrief).not.toContain('of 0 checkpoints');

  const crossProject = (await handleRecall({ workspace: 'all', limit: 0 })).content[0]!.text;
  expect(crossProject).not.toContain('No checkpoints found');
  expect(crossProject).toContain('cross-project recall has no brief');
});
