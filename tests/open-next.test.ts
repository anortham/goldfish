import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveBrief } from '../src/briefs';
import { __setCheckpointDependenciesForTests } from '../src/checkpoints';
import { handleCheckpoint } from '../src/handlers/checkpoint';
import type { CheckpointArgs } from '../src/types';

let workspace: string;
let branch: string | undefined;
let restore: () => void;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'goldfish-open-next-'));
  branch = 'main';
  restore = __setCheckpointDependenciesForTests({
    getGitContext: () => (branch ? { branch } : {}),
    getGitIdentity: () => ({})
  });
});
afterEach(async () => {
  restore();
  await rm(workspace, { recursive: true, force: true });
});

async function save(description: string, args: CheckpointArgs = {}): Promise<{ id: string; text: string }> {
  await Bun.sleep(2);
  const text = (await handleCheckpoint({ workspace, description, ...args })).content[0]!.text;
  return { id: text.match(/checkpoint_[0-9a-f]+(?:_\d+)?/)![0], text };
}

test('a save names the open next step of the newest checkpoint on the same branch', async () => {
  const planned = await save('Plan', { next: 'Publish  the\ndraft' });
  expect(planned.text).not.toContain('Open next step');
  const { text } = await save('Published');
  const lines = text.split('\n').filter(line => line.includes('Open next step'));
  expect(lines).toEqual([
    `Open next step from ${planned.id}: "Publish the draft". If this work finished it, pass supersedes: ["${planned.id}"] in your next save.`
  ]);
});

test('a long next step is shortened', async () => {
  await save('Plan', { next: 'word '.repeat(100) });
  const line = (await save('Done')).text.split('\n').find(l => l.includes('Open next step'))!;
  expect(line.length).toBeLessThan(260);
  expect(line).toContain('…');
});

test('there is no line when the save supersedes the open next step', async () => {
  await save('Older plan', { next: 'Older step' });
  const planned = await save('Plan', { next: 'Publish draft' });
  expect((await save('Published', { supersedes: [planned.id] })).text).not.toContain('Open next step');
});

test('a superseded next step is not open', async () => {
  const planned = await save('Plan', { next: 'Publish draft' });
  await save('Published', { supersedes: [planned.id] });
  expect((await save('Later work')).text).not.toContain('Open next step');
});

test('the line does not repeat after a newer checkpoint without a next step', async () => {
  await save('Plan', { next: 'Publish draft' });
  await save('Progress');
  expect((await save('More progress')).text).not.toContain('Open next step');
});

test('a next step on another branch is not named unless it has the same brief', async () => {
  await save('Plan', { next: 'Publish draft' });
  branch = 'feature';
  expect((await save('Feature work')).text).not.toContain('Open next step');

  await saveBrief({ workspace, title: 'Delivery', content: 'Ship.' });
  branch = 'main';
  const briefPlan = await save('Brief plan', { next: 'Tag release' });
  branch = 'other';
  expect((await save('Other work')).text).toContain(`Open next step from ${briefPlan.id}`);
});

test('without a branch or a brief there is no line', async () => {
  branch = undefined;
  await save('Plan', { next: 'Publish draft' });
  expect((await save('Work')).text).not.toContain('Open next step');
});
