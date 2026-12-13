import { describe, it, expect } from 'bun:test';
import { readdir, readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'bun';
import { parse as parseYaml } from 'yaml';
import { checkVersionAgainstTags } from '../scripts/version-tag-check';
import { buildUsageDoc } from '../scripts/build-usage-doc';
import { SERVER_VERSION } from '../src/server';
import { getInstructions } from '../src/instructions';
import { getTools } from '../src/tools';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const ABSOLUTE_WORKSPACE_EXAMPLE = 'workspace: "/absolute/path/to/project"';

async function listSkillDirs(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true });
  return entries.filter(e => e.isDirectory()).map(e => e.name).sort();
}

function currentProjectExamples(content: string): string[] {
  const calls = content.match(/(?:checkpoint|brief|recall)\(\)|(?:checkpoint|brief|recall)\(\{[\s\S]*?\}\)/g) ?? [];
  return calls.filter(call => !call.includes('workspace: "all"'));
}

describe('installation guides', () => {
  it('registers the local Goldfish server in the OpenCode server map', async () => {
    const config = JSON.parse(await readFile(join(repoRoot, 'opencode.json'), 'utf8'));
    expect(config.mcp.servers?.goldfish).toEqual({
      type: 'local',
      command: ['bun', 'run', 'src/server.ts']
    });
  });

  it('lists the shipped skills on GitHub Pages', async () => {
    const site = await readFile(join(repoRoot, 'docs/site/index.html'), 'utf8');
    const skills = await listSkillDirs(join(repoRoot, 'skills'));
    const listed = Array.from(site.matchAll(/<tr><td><code>\/([^<]+)<\/code>/g), match => match[1]!);
    expect(listed.sort()).toEqual(skills);
    expect(site).toContain(`${skills.length} skills`);
  });

  it('keeps install commands and the first recall consistent across both guides', async () => {
    for (const path of ['README.md', 'docs/site/index.html']) {
      const guide = await readFile(join(repoRoot, path), 'utf8');
      for (const command of [
        'claude plugin install goldfish@goldfish',
        'codex plugin add goldfish@goldfish',
        'git clone https://github.com/anortham/goldfish.git "$HOME/.cursor/plugins/local/goldfish"',
        'agy mcp add goldfish bun run',
        'opencode mcp add goldfish -- bun run /absolute/path/to/goldfish/src/server.ts',
        'opencode mcp list',
        '.github/instructions/goldfish.instructions.md',
        'recall({ workspace: "/absolute/path/to/project", limit: 1 })'
      ]) expect(guide.includes(command), `${path} missing ${command}`).toBe(true);
    }
  });
});

describe('version/tag agreement', () => {
  it('accepts a matching release tag', () => {
    expect(checkVersionAgainstTags(['v7.4.3'], '7.4.3').ok).toBe(true);
  });

  it('rejects a release tag that disagrees with the version', () => {
    const result = checkVersionAgainstTags(['v7.4.3'], '7.5.0');
    expect(result.ok).toBe(false);
    expect(result.message).toContain('v7.4.3');
    expect(result.message).toContain('7.5.0');
  });

  it('passes when HEAD carries no release tag', () => {
    expect(checkVersionAgainstTags([], '7.5.0').ok).toBe(true);
    expect(checkVersionAgainstTags(['nightly', 'some-other-tag'], '7.5.0').ok).toBe(true);
  });

  it('checks every tag on HEAD, not just one', () => {
    expect(checkVersionAgainstTags(['nightly', 'v7.4.3'], '7.4.3').ok).toBe(true);
    expect(checkVersionAgainstTags(['v7.4.2', 'v7.4.3'], '7.4.3').ok).toBe(false);
  });

  it('live repo: release tags on HEAD must equal SERVER_VERSION', () => {
    const result = spawnSync(['git', 'tag', '--points-at', 'HEAD'], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const tags = result.success
      ? (result.stdout?.toString().trim() || '').split('\n').filter(Boolean)
      : [];
    expect(checkVersionAgainstTags(tags, SERVER_VERSION).ok).toBe(true);
  });
});

describe('mirrored agent assets stay fresh', () => {
  it('.agents/skills mirrors skills/ byte-for-byte with no strays', async () => {
    const canonical = await listSkillDirs(join(repoRoot, 'skills'));
    const mirrored = await listSkillDirs(join(repoRoot, '.agents', 'skills'));

    expect(mirrored).toEqual(canonical);

    for (const dir of canonical) {
      const source = await readFile(join(repoRoot, 'skills', dir, 'SKILL.md'), 'utf-8');
      const mirror = await readFile(join(repoRoot, '.agents', 'skills', dir, 'SKILL.md'), 'utf-8');
      expect(mirror).toBe(source);
    }
  });

  it('AGENTS.md is the CLAUDE.md contributor mirror', async () => {
    const claude = await readFile(join(repoRoot, 'CLAUDE.md'), 'utf-8');
    const agents = await readFile(join(repoRoot, 'AGENTS.md'), 'utf-8');
    expect(agents).toBe(claude);
  });

  it('the generated usage ruleset matches the current server instructions', async () => {
    const onDisk = await readFile(
      join(repoRoot, 'docs', 'agent-instructions', 'goldfish-usage.md'),
      'utf-8'
    );
    const normalized = onDisk.replace(/\r\n/g, '\n');
    expect(normalized).toBe(buildUsageDoc());
    expect(normalized).toContain(getInstructions());
    expect(normalized).toContain('tool names vary by client');
  });

  it('documents absolute workspace binding in every canonical skill', async () => {
    const canonical = await listSkillDirs(join(repoRoot, 'skills'));

    expect(canonical).toEqual(['brief', 'brief-status', 'checkpoint', 'handoff', 'recall', 'report-issue', 'review', 'standup', 'today']);

    for (const dir of canonical) {
      const content = await readFile(join(repoRoot, 'skills', dir, 'SKILL.md'), 'utf-8');

      expect(content).toContain('host-native absolute project root');
      expect(content).toContain('In a git worktree, pass the worktree path, not the main checkout.');
      expect(content).toContain('Change it when you enter or leave a worktree.');
      expect(content).toContain('fixed absolute GOLDFISH_WORKSPACE');
      expect(content).toContain('supported legacy Roots');
      expect(content).not.toContain('defaults to current workspace');
      expect(content).not.toContain('registry recovery');
    }
  });

  it('keeps every canonical skill inside the published Agent Skills limits', async () => {
    const canonical = await listSkillDirs(join(repoRoot, 'skills'));

    for (const dir of canonical) {
      const content = await readFile(join(repoRoot, 'skills', dir, 'SKILL.md'), 'utf-8');
      const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
      expect(frontmatter).not.toBeNull();
      const name = frontmatter![1]!.match(/^name: (.+)$/m)?.[1] ?? '';
      const description = frontmatter![1]!.match(/^description: (.+)$/m)?.[1] ?? '';
      const bodyLines = content.slice(frontmatter![0].length).split('\n').length;

      expect(name).toBe(dir);
      expect(name).toMatch(/^[a-z0-9-]{1,64}$/);
      expect(name).not.toMatch(/anthropic|claude/);
      expect(description.length).toBeGreaterThan(0);
      expect(description.length).toBeLessThanOrEqual(1024);
      expect(description).not.toMatch(/<[^>]+>/);
      expect(bodyLines).toBeLessThan(500);
    }
  });

  it('describes what each canonical skill does before when to use it', async () => {
    const canonical = await listSkillDirs(join(repoRoot, 'skills'));

    for (const dir of canonical) {
      const content = await readFile(join(repoRoot, 'skills', dir, 'SKILL.md'), 'utf-8');
      const frontmatter = parseYaml(content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)![1]!) as { description: string };

      expect(frontmatter.description).toMatch(/^[A-Z][a-z]+s /);
      expect(frontmatter.description).toMatch(/\. Use when /);
    }
  });

  it('describes the current search and storage model in skills', async () => {
    const canonical = await listSkillDirs(join(repoRoot, 'skills'));

    for (const dir of canonical) {
      const content = await readFile(join(repoRoot, 'skills', dir, 'SKILL.md'), 'utf-8');

      expect(content).not.toContain('fuzzy');
      expect(content).not.toContain('daily markdown file');
    }
  });

  it('gives every canonical skill at least three plugin eval cases', async () => {
    const canonical = await listSkillDirs(join(repoRoot, 'skills'));
    const caseDirs = (await listSkillDirs(join(repoRoot, 'evals'))).filter(dir => dir !== 'mocks' && dir !== 'results');
    const casesPerSkill = new Map<string, number>();

    for (const dir of caseDirs) {
      const prompt = await readFile(join(repoRoot, 'evals', dir, 'prompt.md'), 'utf-8');
      const frontmatter = parseYaml(prompt.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)![1]!) as { tags: string[] };
      const graders = await readdir(join(repoRoot, 'evals', dir, 'graders'));

      expect(graders.filter(name => name.endsWith('.md')).length).toBeGreaterThan(0);
      for (const tag of frontmatter.tags) casesPerSkill.set(tag, (casesPerSkill.get(tag) ?? 0) + 1);
    }

    for (const skill of canonical) {
      expect(casesPerSkill.get(skill) ?? 0).toBeGreaterThanOrEqual(3);
    }
  });

  it('writes eval graders and mocks the plugin eval runner accepts', async () => {
    const graderTypes = ['regex', 'tool_used', 'tool_order', 'file_exists', 'llm', 'baseline'];
    const mockKeys = ['type', 'expect', 'error', 'abort_when'];
    const evalFiles = Array.from(new Bun.Glob('**/*.md').scanSync({ cwd: join(repoRoot, 'evals'), dot: true })).map(file => file.replaceAll('\\', '/'));
    const mocksDir = join(repoRoot, 'evals', 'mocks', 'goldfish');
    const frontmatterOf = (content: string) =>
      parseYaml(content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1] ?? '') as Record<string, unknown>;

    for (const file of evalFiles.filter(path => path.includes('/graders/'))) {
      const grader = frontmatterOf(await readFile(join(repoRoot, 'evals', file), 'utf-8'));

      expect(graderTypes).toContain(grader.type as string);
      if (typeof grader.input_match === 'string') expect(() => new RegExp(grader.input_match as string)).not.toThrow();
    }

    for (const file of evalFiles.filter(path => /mocks\/goldfish\/[^/]+\.md$/.test(path))) {
      const mock = frontmatterOf(await readFile(join(repoRoot, 'evals', file), 'utf-8'));

      for (const key of Object.keys(mock)) expect(mockKeys).toContain(key);
    }

    const briefMock = frontmatterOf(await readFile(join(mocksDir, 'brief.md'), 'utf-8')) as { expect: { action: string[] } };
    for (const action of briefMock.expect.action) {
      expect(await Bun.file(join(mocksDir, 'fixtures', `brief-${action}.md`)).exists()).toBe(true);
    }
  });

  it('keeps the eval mock tool definitions in sync with the server', async () => {
    const { getTools } = await import('../src/tools');
    const onDisk = await readFile(join(repoRoot, 'evals', 'mocks', 'goldfish', '_tools.json'), 'utf-8');

    expect(JSON.parse(onDisk)).toEqual({ tools: getTools() });
  });

  it('keeps plugin eval results out of git', async () => {
    const gitignore = await readFile(join(repoRoot, '.gitignore'), 'utf-8');

    expect(gitignore).toContain('evals/results/');
  });

  it('includes an absolute workspace in every current-project example', async () => {
    const canonical = await listSkillDirs(join(repoRoot, 'skills'));
    const paths = [
      'src/tools.ts',
      'src/instructions.ts',
      'src/hook-context.ts',
      'README.md',
      'docs/site/index.html',
      'docs/goldfish-checkpoint.instructions-vs-code.md',
      'docs/agent-instructions/goldfish-usage.md',
      ...canonical.map(dir => join('skills', dir, 'SKILL.md'))
    ];

    for (const relativePath of paths) {
      const content = await readFile(join(repoRoot, relativePath), 'utf-8');
      const examples = currentProjectExamples(content);

      for (const example of examples) {
        expect(example).toContain(ABSOLUTE_WORKSPACE_EXAMPLE);
      }
    }
  });

  it('describes workspace identity without a current-workspace default', async () => {
    const content = await readFile(join(repoRoot, 'src', 'types.ts'), 'utf-8');

    expect(content).toContain('workspace?: string;     // Absolute path; user-level calls pass the project root');
    expect(content).toContain('workspace?: string;     // Absolute path; "all" is explicit cross-project recall');
    expect(content).not.toContain('Defaults to current workspace');
    expect(content).not.toContain("'current' | 'all' | specific path");
  });

  it('accepts native absolute checkpoint paths and rejects relative mock destinations', async () => {
    const mock = await readFile(join(repoRoot, 'evals/mocks/goldfish/checkpoint.md'), 'utf8');
    const { expect: fields } = parseYaml(mock.split('---')[1]!);
    expect(fields.workspace).toContain('/work/client');
    expect(fields.workspace).toContain('C:\\work\\client');
    for (const root of fields.workspace) expect(root).toMatch(/^(?:\/|[A-Za-z]:[\\/])/);
  });

  it('exposes unfinished handoff routing before and after checkpoint discovery', async () => {
    const skill = await readFile(join(repoRoot, 'skills/checkpoint/SKILL.md'), 'utf8');
    const summary = skill.match(/^description: (.+)$/m)![1]!;
    const tool = getTools().find(t => t.name === 'checkpoint')!;
    for (const text of [summary, tool.description!]) {
      expect(text).toContain('receiving project');
      expect(text).toContain('next');
    }
    expect(skill).toContain('If the destination is unclear');
    expect(tool.description).toContain('checkpoint skill if available');
  });

  it('keeps handoffs useful without git and names the Claude checkpoint skill', async () => {
    const handoff = await readFile(join(repoRoot, 'skills/handoff/SKILL.md'), 'utf8');
    expect(handoff).toContain('Git state unavailable');
    expect(handoff).toContain('finish the document');
    expect(getTools().find(t => t.name === 'checkpoint')!.description).toContain('goldfish:checkpoint');
  });

  it('routes requests to save a handoff to the checkpoint skill before reading history', async () => {
    const handoff = await readFile(join(repoRoot, 'skills/handoff/SKILL.md'), 'utf8');
    expect(handoff.split('## Workflow')[0]).toContain('save a handoff');
    expect(handoff.split('## Workflow')[0]).toContain('/checkpoint');
  });

  it('avoids redundant double-recall workflows in handoff and brief-status', async () => {
    const handoff = await readFile(join(repoRoot, 'skills', 'handoff', 'SKILL.md'), 'utf-8');
    const briefStatus = await readFile(join(repoRoot, 'skills', 'brief-status', 'SKILL.md'), 'utf-8');

    expect(handoff).not.toContain('limit: 0');
    expect(handoff).not.toContain('days: 3');
    expect(handoff).toContain('search:');
    expect(briefStatus).not.toContain('limit: 0');
    expect(briefStatus).toContain('briefId');
    expect(briefStatus).toContain('offset');
  });

  it('uses cross-platform Bun diagnostics in report-issue without POSIX-only pipelines or undefined scratch placeholders', async () => {
    const reportIssue = await readFile(join(repoRoot, 'skills', 'report-issue', 'SKILL.md'), 'utf-8');

    expect(reportIssue).toContain('bun -e');
    expect(reportIssue).toContain('String.fromCharCode(92)');
    expect(reportIssue).not.toContain('uname -sr');
    expect(reportIssue).not.toContain('grep -h');
    expect(reportIssue).not.toContain('<scratch>');
    expect(reportIssue).not.toContain('Nothing else is masked');
  });

  it('documents unknowns in checkpoint, parallel brief checks in standup, and removes stale checkbox guidance in brief', async () => {
    const checkpoint = await readFile(join(repoRoot, 'skills', 'checkpoint', 'SKILL.md'), 'utf-8');
    const standup = await readFile(join(repoRoot, 'skills', 'standup', 'SKILL.md'), 'utf-8');
    const brief = await readFile(join(repoRoot, 'skills', 'brief', 'SKILL.md'), 'utf-8');

    expect(checkpoint).toContain('unknowns');
    expect(standup).toMatch(/parallel/i);
    expect(brief).not.toContain('preserves checkboxes');
  });

  it('keeps instructions safely under the 2000-char cap and avoids repeating workspace binding in TOOL_QUICK_REFERENCE', async () => {
    const { TOOL_QUICK_REFERENCE } = await import('../src/hook-context');
    const { getTools } = await import('../src/tools');

    expect(getInstructions().length).toBeLessThanOrEqual(1920);
    expect(getInstructions()).toContain('Change it when you enter or leave a worktree.');
    expect(TOOL_QUICK_REFERENCE).not.toContain('User-level MCP registrations must pass');
    const wsDesc = (getTools()[0]!.inputSchema.properties as Record<string, any>).workspace.description as string;
    expect(wsDesc).toContain('Change it when you enter or leave a worktree.');
    expect(wsDesc).toContain('Omission and "current" do not bind user-level calls.');
  });
});
