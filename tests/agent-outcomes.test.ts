import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { parse } from 'yaml';

const read = (...parts: string[]) => Bun.file(join(import.meta.dir, '..', ...parts)).text();
const skill = (name: string) => read('skills', name, 'SKILL.md');

test('standup pages through the whole reporting window', async () => {
  const instructions = await skill('standup');
  const calls = [...instructions.matchAll(/recall\(\{ workspace: "all", ([^}]+)\}\)/g)];
  expect(calls.length).toBeGreaterThanOrEqual(2);
  for (const call of calls) expect(call[1]).toMatch(/limit: [1-9]\d*/);
  expect(instructions).toContain('offset');
  expect(instructions).toContain('total');
});

test('agents record replacements and verify next steps before acting', async () => {
  expect(await skill('checkpoint')).toContain('supersedes: [');
  expect(await skill('recall')).toContain('resume: true');
  for (const name of ['recall', 'handoff']) {
    const instructions = await skill(name);
    expect(instructions).toMatch(/superseded/i);
    expect(instructions).toMatch(/approval/i);
  }
});

for (const [scenario, evidence] of [
  ['avoid-repeat', '412'],
  ['approval', 'operations lead'],
  ['changed-decision', 'checkpoint_5e18d7d3']
] as const) {
  test(`recall outcome depends on memory for ${scenario}`, async () => {
    const dir = `recall-${scenario}`;
    const prompt = await read('evals', dir, 'prompt.md');
    const mock = await read('evals', dir, 'mocks', 'goldfish', 'recall.md');
    const grader = await read('evals', dir, 'graders', 'outcome.md');
    expect(prompt).not.toContain(evidence);
    expect(mock).toContain(evidence);
    expect(grader).toContain(evidence);
    expect(parse(grader.split('---')[1]!)).toMatchObject({ type: 'llm', focus: 'last_message' });
    expect(await read('evals', dir, 'graders', 'recall-called.md')).toContain('mcp__plugin_goldfish_goldfish__recall');
    expect(await read('evals', dir, 'graders', 'skill-fired.md')).toContain('tool: Skill');
  });
}
