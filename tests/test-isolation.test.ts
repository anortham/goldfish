/**
 * Guard: the test suite must never touch the real ~/.goldfish.
 *
 * tests/preload.ts (wired via bunfig.toml) points GOLDFISH_HOME at a
 * per-run temp directory before any test file loads. Without it, any test
 * that saves a checkpoint registers its temp workspace in the user's real
 * registry (registerProject falls back to ~/.goldfish when GOLDFISH_HOME
 * is unset). This file fails if the preload is removed or stops working.
 */

import { describe, it, expect } from 'bun:test';
import { mkdtemp, readdir, rm, writeFile } from 'fs/promises';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { getGoldfishHomeDir } from '../src/workspace';

describe('test isolation', () => {
  it('GOLDFISH_HOME points at a per-run temp dir, not the real ~/.goldfish', () => {
    const home = process.env.GOLDFISH_HOME;
    expect(home).toBeDefined();
    expect(home!.startsWith(tmpdir())).toBe(true);
    expect(home).not.toBe(join(homedir(), '.goldfish'));
  });

  it('getGoldfishHomeDir() resolves to the isolated dir', () => {
    expect(getGoldfishHomeDir()).toBe(process.env.GOLDFISH_HOME!);
  });

  it('GOLDFISH_HARNESS, GOLDFISH_MODEL, and GOLDFISH_SESSION are unset by preload', () => {
    expect(process.env.GOLDFISH_HARNESS).toBeUndefined();
    expect(process.env.GOLDFISH_MODEL).toBeUndefined();
    expect(process.env.GOLDFISH_SESSION).toBeUndefined();
  });

  it('keeps the temp home until the last test file ends, then removes it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'goldfish-preload-check-'));
    try {
      const probe = [
        "import { expect, it } from 'bun:test';",
        "import { existsSync } from 'fs';",
        "it('has the home', () => expect(existsSync(process.env.GOLDFISH_HOME!)).toBe(true));"
      ].join('\n');
      await writeFile(join(root, 'first.test.ts'), probe);
      await writeFile(join(root, 'second.test.ts'), probe);

      const preload = join(import.meta.dir, 'preload.ts');
      const run = await Bun.$`${process.execPath} test --preload ${preload}`
        .cwd(root)
        .env({ ...process.env, TMPDIR: root, TEMP: root, TMP: root })
        .nothrow()
        .quiet();

      expect(run.stderr.toString()).toContain('2 pass');
      expect(run.exitCode).toBe(0);
      const left = (await readdir(root)).filter(name => name.startsWith('goldfish-test-home-'));
      expect(left).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
