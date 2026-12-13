import { describe, it, expect, afterEach } from 'bun:test';
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { getGitContext, getGitIdentity, isGitRepository, MAX_GIT_FILES, parseGitStatusPorcelainV2, parseGitIdentityOutput } from '../src/git';

let originalCwd: string | null = null;
let repoDir: string | null = null;

afterEach(async () => {
  if (originalCwd) {
    process.chdir(originalCwd);
    originalCwd = null;
  }
  if (repoDir) {
    await rm(repoDir, { recursive: true, force: true });
    repoDir = null;
  }
});

describe('Git context', () => {
  it('preserves Unicode names for staged, unstaged, and untracked files', async () => {
    repoDir = await mkdtemp(join(tmpdir(), 'git-unicode-'));
    const git = async (...args: string[]) => {
      const exit = await Bun.spawn(['git', ...args], {
        cwd: repoDir!, stdout: 'ignore', stderr: 'ignore'
      }).exited;
      expect(exit).toBe(0);
    };
    await git('init');
    await git('config', 'core.quotePath', 'true');
    await writeFile(join(repoDir, 'café.ts'), 'initial');
    await git('add', '.');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init');
    await writeFile(join(repoDir, '変更.ts'), 'staged');
    await git('add', '.');
    await writeFile(join(repoDir, 'café.ts'), 'changed');
    await writeFile(join(repoDir, 'π.ts'), 'untracked');

    expect((await getGitContext(repoDir)).files).toEqual(['café.ts', 'π.ts', '変更.ts']);
  });

  it('includes untracked files in changed files list', async () => {
    originalCwd = process.cwd();
    repoDir = await mkdtemp(join(tmpdir(), 'git-context-'));
    process.chdir(repoDir);

    await Bun.spawn(['git', 'init'], {
      stdout: 'ignore',
      stderr: 'ignore'
    }).exited;

    await writeFile('tracked.txt', 'initial');
    await Bun.spawn(['git', 'add', 'tracked.txt']).exited;
    await Bun.spawn(
      ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'],
      { stdout: 'ignore', stderr: 'ignore' }
    ).exited;

    await writeFile('untracked.txt', 'hello');

    const context = await getGitContext();
    expect(context.files).toBeDefined();
    expect(context.files).toContain('untracked.txt');
  });

  it('returns empty object when not in git repository', async () => {
    originalCwd = process.cwd();
    repoDir = await mkdtemp(join(tmpdir(), 'non-git-'));
    process.chdir(repoDir);

    // Not a git repo
    const context = await getGitContext();
    expect(context).toEqual({});
  });

  it('detects git repository correctly', async () => {
    originalCwd = process.cwd();
    repoDir = await mkdtemp(join(tmpdir(), 'git-detect-'));
    process.chdir(repoDir);

    // Not a git repo initially
    expect(isGitRepository()).toBe(false);

    // Initialize git repo
    await Bun.spawn(['git', 'init'], {
      stdout: 'ignore',
      stderr: 'ignore'
    }).exited;

    // Now it should be detected
    expect(isGitRepository()).toBe(true);
  });

  it('returns false for git detection when git command fails', async () => {
    originalCwd = process.cwd();
    repoDir = await mkdtemp(join(tmpdir(), 'git-fail-'));
    process.chdir(repoDir);

    // Mock git command failure by being in a directory without git
    // The function should handle exceptions gracefully
    expect(isGitRepository()).toBe(false);
  });

  it('excludes .memories/ files from changed files list', async () => {
    originalCwd = process.cwd();
    repoDir = await mkdtemp(join(tmpdir(), 'git-memories-'));
    process.chdir(repoDir);

    await Bun.spawn(['git', 'init'], { stdout: 'ignore', stderr: 'ignore' }).exited;

    await writeFile('tracked.txt', 'initial');
    await Bun.spawn(['git', 'add', 'tracked.txt']).exited;
    await Bun.spawn(
      ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'],
      { stdout: 'ignore', stderr: 'ignore' }
    ).exited;

    // Create .memories/ files (should be excluded)
    await mkdir('.memories/2026-02-28', { recursive: true });
    await writeFile('.memories/2026-02-28/checkpoint.md', 'checkpoint data');
    await writeFile('.memories/.active-plan', 'some-plan-id');

    // Create a normal untracked file (should be included)
    await writeFile('real-change.txt', 'hello');

    const context = await getGitContext();
    expect(context.files).toBeDefined();
    expect(context.files).toContain('real-change.txt');
    expect(context.files!.every(f => !f.startsWith('.memories/'))).toBe(true);
  });

  it('uses optional cwd parameter instead of process.cwd()', async () => {
    // Create a separate git repo in a temp directory
    const targetDir = await mkdtemp(join(tmpdir(), 'git-cwd-'));
    try {
      await Bun.spawn(['git', 'init'], {
        cwd: targetDir,
        stdout: 'ignore',
        stderr: 'ignore'
      }).exited;

      await writeFile(join(targetDir, 'target-file.txt'), 'hello');
      await Bun.spawn(['git', 'add', 'target-file.txt'], { cwd: targetDir }).exited;
      await Bun.spawn(
        ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'],
        { cwd: targetDir, stdout: 'ignore', stderr: 'ignore' }
      ).exited;

      // Create an untracked file in the target repo
      await writeFile(join(targetDir, 'new-in-target.txt'), 'content');

      // Call getGitContext with the cwd parameter (NOT changing process.cwd())
      const context = await getGitContext(targetDir);
      expect(context.files).toBeDefined();
      expect(context.files).toContain('new-in-target.txt');
    } finally {
      await rm(targetDir, { recursive: true, force: true });
    }
  });

  it('caps file list at MAX_GIT_FILES entries', async () => {
    originalCwd = process.cwd();
    repoDir = await mkdtemp(join(tmpdir(), 'git-cap-'));
    process.chdir(repoDir);

    await Bun.spawn(['git', 'init'], { stdout: 'ignore', stderr: 'ignore' }).exited;

    await writeFile('initial.txt', 'initial');
    await Bun.spawn(['git', 'add', 'initial.txt']).exited;
    await Bun.spawn(
      ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'],
      { stdout: 'ignore', stderr: 'ignore' }
    ).exited;

    // Create more than MAX_GIT_FILES untracked files
    for (let i = 0; i < MAX_GIT_FILES + 10; i++) {
      await writeFile(`file-${String(i).padStart(3, '0')}.txt`, `content ${i}`);
    }

    const context = await getGitContext();
    expect(context.files).toBeDefined();
    expect(context.files!.length).toBe(MAX_GIT_FILES);
  });

  it('includes staged files before the first commit when HEAD is unborn', async () => {
    originalCwd = process.cwd();
    repoDir = await mkdtemp(join(tmpdir(), 'git-unborn-head-'));
    process.chdir(repoDir);

    await Bun.spawn(['git', 'init'], { stdout: 'ignore', stderr: 'ignore' }).exited;

    await writeFile('staged-before-first-commit.txt', 'hello');
    await Bun.spawn(['git', 'add', 'staged-before-first-commit.txt']).exited;

    const context = await getGitContext();
    expect(context.commit).toBeUndefined();
    expect(context.files).toContain('staged-before-first-commit.txt');
  });

  it('captures renamed files, paths with spaces, and detached HEAD via porcelain v2', async () => {
    repoDir = await mkdtemp(join(tmpdir(), 'git-v2-edges-'));
    const git = async (...args: string[]) => {
      const exit = await Bun.spawn(['git', ...args], {
        cwd: repoDir!, stdout: 'ignore', stderr: 'ignore'
      }).exited;
      expect(exit).toBe(0);
    };
    await git('init');
    await writeFile(join(repoDir, 'old name.txt'), 'initial');
    await git('add', '.');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init');
    await git('mv', 'old name.txt', 'new name.txt');
    await writeFile(join(repoDir, 'space file.ts'), 'untracked');
    await git('checkout', '--detach', 'HEAD');

    const context = await getGitContext(repoDir);
    expect(context.branch).toBe('HEAD');
    expect(context.commit).toMatch(/^[a-f0-9]{7,}$/);
    expect(context.files).toEqual(['new name.txt', 'space file.ts']);
  });

  it('reads git user.name and user.email with local config overriding global', async () => {
    repoDir = await mkdtemp(join(tmpdir(), 'git-identity-'));
    const git = async (...args: string[]) => {
      const exit = await Bun.spawn(['git', ...args], {
        cwd: repoDir!, stdout: 'ignore', stderr: 'ignore'
      }).exited;
      expect(exit).toBe(0);
    };
    await git('init');
    await git('config', 'user.name', 'Jane Doe');
    await git('config', 'user.email', 'jane@example.com');

    const identity = await getGitIdentity(repoDir);
    expect(identity).toEqual({ name: 'Jane Doe', email: 'jane@example.com' });
  });

  it('excludes .memories/ files when workspace is a subfolder of a monorepo', async () => {
    repoDir = await mkdtemp(join(tmpdir(), 'git-monorepo-'));
    const subDir = join(repoDir, 'packages', 'app');
    await mkdir(join(subDir, '.memories', '2026-04-01'), { recursive: true });
    const git = async (...args: string[]) => {
      const exit = await Bun.spawn(['git', ...args], {
        cwd: repoDir!, stdout: 'ignore', stderr: 'ignore'
      }).exited;
      expect(exit).toBe(0);
    };
    await git('init');
    await writeFile(join(repoDir, 'root.txt'), 'root');
    await git('add', 'root.txt');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init');

    await writeFile(join(subDir, '.memories', '2026-04-01', '120000_abcd.md'), 'checkpoint');
    await writeFile(join(subDir, 'index.ts'), 'export const x = 1;');

    const context = await getGitContext(subDir);
    expect(context.files).toEqual(['packages/app/index.ts']);
  });

  it('does not contend on .git/index.lock when another git process holds the lock', async () => {
    repoDir = await mkdtemp(join(tmpdir(), 'git-index-lock-'));
    const git = async (...args: string[]) => {
      const exit = await Bun.spawn(['git', ...args], {
        cwd: repoDir!, stdout: 'ignore', stderr: 'ignore'
      }).exited;
      expect(exit).toBe(0);
    };
    await git('init');
    await writeFile(join(repoDir, 'tracked.txt'), 'v1');
    await git('add', 'tracked.txt');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init');
    await writeFile(join(repoDir, 'tracked.txt'), 'v2');

    // Simulate a concurrent `git add`/`git commit` holding .git/index.lock
    const lockPath = join(repoDir, '.git', 'index.lock');
    await writeFile(lockPath, 'locked');

    const context = await getGitContext(repoDir);
    expect(context.files).toEqual(['tracked.txt']);
    expect(await Bun.file(lockPath).exists()).toBe(true);
  });
});

describe('Porcelain v2 and identity parsers', () => {
  it('parses ordinary, renamed, unmerged, untracked, detached, and unborn HEAD entries', () => {
    const raw = [
      '# branch.oid 0123456789abcdef0123456789abcdef01234567',
      '# branch.head (detached)',
      '1 .M N... 100644 100644 100644 aaa bbb src/my file.ts',
      '2 R. N... 100644 100644 100644 aaa bbb R100 src/renamed file.ts',
      'src/old file.ts',
      'u UU N... 100644 100644 100644 100644 aaa bbb ccc src/conflict.ts',
      '? .memories/2026-04-01/120000_abcd.md',
      '? notes/new doc.md',
      ''
    ].join('\0');

    expect(parseGitStatusPorcelainV2(raw)).toEqual({
      branch: 'HEAD',
      commit: '0123456',
      files: ['notes/new doc.md', 'src/conflict.ts', 'src/my file.ts', 'src/renamed file.ts']
    });
  });

  it('omits commit on unborn HEAD while keeping branch and staged files', () => {
    const raw = [
      '# branch.oid (initial)',
      '# branch.head main',
      '1 A. N... 000000 100644 100644 0000000 aaa staged.ts',
      ''
    ].join('\0');

    expect(parseGitStatusPorcelainV2(raw)).toEqual({
      branch: 'main',
      files: ['staged.ts']
    });
  });

  it('uses last occurrence when git config -z returns multiple scopes', () => {
    const raw = [
      'user.name\nGlobal Name',
      'user.email\nglobal@example.com',
      'user.name\nLocal Name',
      ''
    ].join('\0');

    expect(parseGitIdentityOutput(raw)).toEqual({
      name: 'Local Name',
      email: 'global@example.com'
    });
  });
});
