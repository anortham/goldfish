import { afterEach, beforeEach, expect, test } from 'bun:test';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleRecall } from '../src/handlers/recall';
import { recall } from '../src/recall';
import { findSiblingWorktreeCheckpoints } from '../src/worktrees';

let root: string;
let main: string;

async function git(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdout: 'ignore', stderr: 'pipe' });
  if (await proc.exited !== 0) throw new Error(await new Response(proc.stderr).text());
}
async function addWorktree(name: string): Promise<string> {
  await git(main, 'worktree', 'add', '-q', '-b', name, join(root, name));
  return join(root, name);
}
async function writeCheckpoint(workspace: string, date: string, file: string) {
  await mkdir(join(workspace, '.memories', date), { recursive: true });
  const id = `checkpoint_${file}`;
  await writeFile(join(workspace, '.memories', date, `${file}.md`), `---\nid: ${id}\ntimestamp: ${date}T10:00:00.000Z\n---\n\nWork ${file}\n`);
}
const recallText = async (args: Record<string, unknown> = {}) =>
  (await handleRecall({ workspace: main, ...args })).content[0]!.text;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'goldfish-worktree-')));
  main = join(root, 'main');
  await mkdir(main);
  await git(main, 'init', '-q');
  await git(main, 'commit', '-q', '--allow-empty', '-m', 'start');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test('recall names a sibling worktree with checkpoints that this checkout does not have', async () => {
  const feature = await addWorktree('feature');
  await writeCheckpoint(main, '2026-01-05', 'shared');
  await writeCheckpoint(feature, '2026-01-05', 'shared');
  await writeCheckpoint(feature, '2026-01-05', 'extra');
  await writeCheckpoint(feature, '2026-01-06', 'newer');
  for (const args of [{}, { resume: true }, { search: 'nothing-matches' }]) {
    const text = await recallText(args);
    expect(text).toContain(`2 checkpoints in worktree ${feature} are not in this checkout`);
    expect(text).not.toContain('Work extra');
  }
});

test('the hint works from a linked worktree toward the main checkout', async () => {
  const feature = await addWorktree('feature');
  await writeCheckpoint(main, '2026-01-05', 'landed');
  const text = (await handleRecall({ workspace: feature })).content[0]!.text;
  expect(text).toContain(`1 checkpoint in worktree ${main} is not in this checkout`);
});

test('one line covers several worktrees and names the one with the newest checkpoint', async () => {
  const older = await addWorktree('older');
  const newer = await addWorktree('newer');
  await writeCheckpoint(older, '2026-01-05', 'a');
  await writeCheckpoint(newer, '2026-01-06', 'b');
  const lines = (await recallText()).split('\n').filter(line => line.includes('not in this checkout'));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain(newer);
  expect(lines[0]).toContain('1 other worktree also has some');
});

test('there is no hint when siblings have nothing new, or for brief-only, paged and cross-project recall', async () => {
  const feature = await addWorktree('feature');
  await writeCheckpoint(main, '2026-01-05', 'shared');
  await mkdir(join(feature, '.memories', '2026-01-05'), { recursive: true });
  await copyFile(join(main, '.memories/2026-01-05/shared.md'), join(feature, '.memories/2026-01-05/shared.md'));
  expect((await recall({ workspace: main })).worktreeHint).toBeUndefined();

  await writeCheckpoint(feature, '2026-01-05', 'extra');
  expect((await recall({ workspace: main })).worktreeHint).toBeDefined();
  expect((await recall({ workspace: main, limit: 0 })).worktreeHint).toBeUndefined();
  expect((await recall({ workspace: main, offset: 1 })).worktreeHint).toBeUndefined();
  expect((await recall({ workspace: 'all', _registryDir: join(root, 'registry') })).worktreeHint).toBeUndefined();
});

test('recall works outside git, with a broken git link, and with a deleted worktree', async () => {
  const feature = await addWorktree('feature');
  await writeCheckpoint(feature, '2026-01-05', 'extra');
  await rm(feature, { recursive: true });
  expect(await findSiblingWorktreeCheckpoints(main)).toBeUndefined();

  const plain = join(root, 'plain');
  await writeCheckpoint(plain, '2026-01-05', 'only');
  expect(await findSiblingWorktreeCheckpoints(plain)).toBeUndefined();
  await writeFile(join(plain, '.git'), 'gitdir: /nonexistent');
  expect((await recall({ workspace: plain })).checkpoints).toHaveLength(1);
});

test('the search gives up when its time limit passes', async () => {
  const feature = await addWorktree('feature');
  await writeCheckpoint(feature, '2026-01-05', 'extra');
  expect(await findSiblingWorktreeCheckpoints(main, 0)).toBeUndefined();
});
