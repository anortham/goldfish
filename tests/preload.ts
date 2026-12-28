/**
 * Suite-wide isolation: point GOLDFISH_HOME at a per-run temp directory
 * before any test file loads, so nothing in the suite can read or write the
 * real ~/.goldfish (registry, logs). The directory is removed after the last
 * test file; process 'exit' handlers do not run in a bun test preload.
 * Individual tests that need a specific
 * goldfish home still set/restore GOLDFISH_HOME themselves.
 *
 * Also clear the actor identity variables so a developer's shell never leaks
 * harness/model/session values into saved test checkpoints. Tests that need
 * them set/restore the variables themselves.
 *
 * Enforced by tests/test-isolation.test.ts.
 */

import { afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const testHome = mkdtempSync(join(tmpdir(), 'goldfish-test-home-'));
process.env.GOLDFISH_HOME = testHome;
afterAll(() => rmSync(testHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
delete process.env.GOLDFISH_HARNESS;
delete process.env.GOLDFISH_MODEL;
delete process.env.GOLDFISH_SESSION;
delete process.env.GOLDFISH_USAGE;
delete process.env.GOLDFISH_LOG_LEVEL;
