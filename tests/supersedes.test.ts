import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { formatCheckpoint, getAllCheckpoints, parseCheckpointFile, saveCheckpoint } from '../src/checkpoints';
import { handleCheckpoint } from '../src/handlers/checkpoint';
import { handleRecall } from '../src/handlers/recall';
import { recall } from '../src/recall';
import { registerProject } from '../src/registry';
import { annotateSuperseded } from '../src/supersedes';
import { getTools } from '../src/tools';

let workspace: string;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'goldfish-replacement-'));
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

it('exposes a list of checkpoint IDs to replace', () => {
  const schema = getTools().find(tool => tool.name === 'checkpoint')!.inputSchema;
  expect(schema.properties?.supersedes).toMatchObject({ type: 'array', items: { type: 'string' } });
});

it('saves replacement links without editing the original checkpoint', async () => {
  const a = await saveCheckpoint({ workspace, description: 'Use SQLite.' });
  const b = await saveCheckpoint({ workspace, description: 'Use Postgres.' });
  const original = await readFile(a.filePath!, 'utf8');
  const response = await handleCheckpoint({
    workspace, description: 'Use Markdown.', supersedes: JSON.stringify([a.id, b.id])
  });
  expect(response.content[0]!.text).toContain(`Supersedes: ${a.id}, ${b.id}`);
  const replacement = (await getAllCheckpoints(workspace)).find(cp => cp.description === 'Use Markdown.');
  expect(replacement?.supersedes).toEqual([a.id, b.id]);
  expect(await readFile(a.filePath!, 'utf8')).toBe(original);
  expect(parseCheckpointFile(original).supersededBy).toBeUndefined();
});

it('rejects missing or malformed links before saving', async () => {
  for (const supersedes of ['oops', [], [''], ['checkpoint_deadbeef'], '[34]']) {
    await expect(handleCheckpoint({ workspace, description: 'Invalid', supersedes })).rejects.toThrow(/supersedes/);
  }
  expect(await getAllCheckpoints(workspace)).toEqual([]);
});

it('keeps replacement evidence when filters exclude the replacing checkpoints', async () => {
  const _registryDir = join(workspace, 'registry');
  await registerProject(workspace, _registryDir);
  const old = await saveCheckpoint({ workspace, description: 'Prior choice', tags: ['former'] });
  const first = await saveCheckpoint({ workspace, description: 'First revision', supersedes: [old.id] });
  const second = await saveCheckpoint({ workspace, description: 'Second revision', supersedes: [old.id] });
  for (const scope of [workspace, 'all']) {
    const history = await recall({ workspace: scope, _registryDir, tags: ['former'], search: old.id });
    expect(history.checkpoints[0]?.supersededBy?.sort()).toEqual([first.id, second.id].sort());
  }
  expect((await getAllCheckpoints(workspace)).find(cp => cp.id === old.id)?.supersededBy).toBeUndefined();
});

it('rejects ambiguous IDs instead of replacing unrelated decisions', async () => {
  const day = join(workspace, '.memories', '2026-01-01');
  await mkdir(day, { recursive: true });
  for (const time of ['01', '02']) {
    const cp = { id: 'checkpoint_deadbeef', timestamp: `2026-01-01T00:00:${time}Z`, description: time };
    await writeFile(join(day, `0000${time}_dead.md`), formatCheckpoint(cp));
  }
  await expect(saveCheckpoint({
    workspace, description: 'New direction', supersedes: ['checkpoint_deadbeef']
  })).rejects.toThrow(/ambiguous/);
});

it('ignores edited links that point forward in time', () => {
  const a = { id: 'a', description: 'Prior', timestamp: '2026-01-01T00:00:00Z', supersedes: ['b'] };
  const b = { id: 'b', description: 'Later', timestamp: '2026-01-02T00:00:00Z' };
  expect(annotateSuperseded([a, b])).toEqual([a, b]);
});

it('shows replacement IDs in history and skips outdated instructions at resume', async () => {
  const old = await saveCheckpoint({ workspace, description: 'Awaiting release', next: 'Publish version one' });
  const current = await saveCheckpoint({ workspace, description: 'Released', supersedes: [old.id] });
  const history = await handleRecall({ workspace, search: old.id });
  expect(history.content[0]!.text).toContain(`Superseded by: ${current.id}`);
  const resumed = await recall({ workspace, resume: true });
  expect(resumed.checkpoints.map(cp => cp.id)).toEqual([current.id]);
});
