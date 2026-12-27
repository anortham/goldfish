import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import * as fsPromises from 'node:fs/promises';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveCheckpoint, __clearDayCacheForTests, __getDayCacheStatsForTests, __setCheckpointDependenciesForTests } from '../src/checkpoints';
import { handleRecall } from '../src/handlers/recall';
import { recall } from '../src/recall';
import { registerProject } from '../src/registry';

const BROKEN = '---\nid: checkpoint_broken\ntimestamp: 2026-01-05T10:00:00.000Z\nnext: Resolved: shipped\n---\n\nLesson\n';

let workspace: string;
let restore: () => void;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'goldfish-unreadable-'));
  restore = __setCheckpointDependenciesForTests({ getGitContext: () => ({}), getGitIdentity: () => ({}) });
  __clearDayCacheForTests();
});
afterEach(async () => {
  restore();
  await rm(workspace, { recursive: true, force: true });
});

async function writeMemory(date: string, file: string, content: string) {
  await mkdir(join(workspace, '.memories', date), { recursive: true });
  await writeFile(join(workspace, '.memories', date, file), content);
}
const recallText = async (args = {}) => (await handleRecall({ workspace, ...args })).content[0]!.text;

test('recall names a checkpoint file that it could not read, also from the cache', async () => {
  await saveCheckpoint({ workspace, description: 'Good' });
  await writeMemory('2026-01-05', '100000_abcd.md', BROKEN);
  for (let run = 0; run < 2; run++) {
    const text = await recallText();
    expect(text).toContain('Recalled 1 checkpoint');
    expect(text).toContain('1 checkpoint file could not be read: .memories/2026-01-05/100000_abcd.md');
  }
  expect(__getDayCacheStatsForTests().fileReads).toBe(2);
});

test('the unreadable line goes away after the file is fixed', async () => {
  await writeMemory('2026-01-05', '100000_abcd.md', BROKEN);
  expect(await recallText()).toContain('could not be read');
  await writeMemory('2026-01-05', '100000_abcd.md', BROKEN.replace('Resolved: shipped', '"Resolved: shipped"'));
  const text = await recallText();
  expect(text).toContain('checkpoint_broken');
  expect(text).not.toContain('could not be read');
});

test('a long list of unreadable files is shortened', async () => {
  for (let i = 0; i < 7; i++) await writeMemory('2026-01-05', `10000${i}_abcd.md`, BROKEN);
  const text = await recallText();
  expect(text).toContain('7 checkpoint files could not be read');
  expect(text).toContain('and 4 more');
});

test('a date window lists only unreadable files inside the window', async () => {
  await writeMemory('2026-01-05', '100000_abcd.md', BROKEN);
  await writeMemory('2026-02-05', '100000_abcd.md', BROKEN);
  const result = await recall({ workspace, from: '2026-01-01', to: '2026-01-31' });
  expect(result.unreadable).toEqual([join(workspace, '.memories', '2026-01-05', '100000_abcd.md')]);
});

test('cross-project recall lists unreadable files', async () => {
  const _registryDir = join(workspace, 'registry');
  await registerProject(workspace, _registryDir);
  const path = join(workspace, '.memories', '2026-01-05', '100000_abcd.md');
  await writeMemory('2026-01-05', '100000_abcd.md', BROKEN);
  for (const search of [undefined, 'lesson']) {
    const result = await recall({ workspace: 'all', _registryDir, ...(search ? { search } : {}) });
    expect(result.unreadable).toEqual([path]);
  }
});

test('a file without front matter is read as plain text with the date from its path', async () => {
  await writeMemory('2026-01-05', '142530_release-closeout.md', '# Release closeout\n\nPrune deletes unpushed tags.\n');
  await writeMemory('2026-01-04', 'notes.md', 'Untimed note');
  const { checkpoints, unreadable } = await recall({ workspace, full: true });
  expect(unreadable).toBeUndefined();
  expect(checkpoints.map(c => [c.timestamp, c.description])).toEqual([
    ['2026-01-05T14:25:30.000Z', '# Release closeout\n\nPrune deletes unpushed tags.'],
    ['2026-01-04T00:00:00.000Z', 'Untimed note']
  ]);
  expect(checkpoints[0]!.id).toMatch(/^checkpoint_[0-9a-f]{8}$/);
  expect((await recall({ workspace, search: 'unpushed tags' })).checkpoints).toHaveLength(1);
});

test('a plain text file keeps its ID when its text changes', async () => {
  await writeMemory('2026-01-05', 'notes.md', 'First');
  const before = (await recall({ workspace })).checkpoints[0]!;
  await writeMemory('2026-01-05', 'notes.md', 'Second text');
  const after = (await recall({ workspace })).checkpoints[0]!;
  expect(after.id).toBe(before.id);
  expect(after.description).toBe('Second text');
});

test('files that are not safe to read as plain text are listed as unreadable', async () => {
  await writeMemory('2026-01-05', 'cut-off.md', '---\nid: checkpoint_cut\n');
  await writeMemory('2026-01-05', 'empty.md', ' \n');
  await writeMemory('2026-01-05', 'binary.md', 'a\0b');
  await writeMemory('2026-02-31', 'bad-date.md', 'Text');
  await writeMemory('2026-01-05', 'bad.json', '{');
  const { checkpoints, unreadable } = await recall({ workspace });
  expect(checkpoints).toEqual([]);
  expect(unreadable).toHaveLength(5);
});

test('search finds a checkpoint again after a temporary read failure', async () => {
  await writeMemory('2026-01-05', 'aaaa.md', 'zebra one');
  await writeMemory('2026-01-05', 'bbbb.md', 'zebra two');
  const readFile = fsPromises.readFile;
  const failingRead = spyOn(fsPromises, 'readFile').mockImplementation(((path: string, ...rest: any[]) =>
    String(path).endsWith('bbbb.md')
      ? Promise.reject(Object.assign(new Error('too many open files'), { code: 'EMFILE' }))
      : (readFile as any)(path, ...rest)) as typeof readFile);
  try {
    const failed = await recall({ workspace, search: 'zebra' });
    expect(failed.checkpoints).toHaveLength(1);
    expect(failed.unreadable).toHaveLength(1);
  } finally {
    failingRead.mockRestore();
  }
  const recovered = await recall({ workspace, search: 'zebra' });
  expect(recovered.checkpoints).toHaveLength(2);
  expect(recovered.unreadable).toBeUndefined();
});
