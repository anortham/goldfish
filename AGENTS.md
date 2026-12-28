# Goldfish Development Guide for AI Agents

**Target: AI agents contributing to Goldfish development**

## MANDATORY: Test-Driven Development

**THIS IS A TDD PROJECT. NO EXCEPTIONS.**

1. **Write test FIRST** (watch it fail)
2. **Implement** minimum code to pass
3. **Refactor** if needed
4. **Commit** test + implementation together

**If you write production code before tests, STOP. Delete it. Start over with the test.**

---

## Project Context: Iteration #5

This is the **fifth iteration** of a developer memory system. We've learned hard lessons:

1. **Original Goldfish (TypeScript)** - Good concepts, critical bugs (race conditions, date handling)
2. **Tusk (Bun + SQLite)** - Fixed bugs, became too complex, hook spam disaster
3. **.NET rewrite** - Over-engineered, never finished
4. **Goldfish 4.0** - Radical simplicity, markdown storage, evidence-based features
5. **Goldfish 5.x-6.x** - Claude Code plugin, project-local `.memories/`, cross-project registry, hybrid semantic recall, consolidation, skills & hooks
6. **Goldfish 7.0** - Subtract sprint: removed semantic stack, hooks, consolidation, and the plan tool in favor of Orama BM25 search and brief-first storage
7. **Goldfish 7.5+** - Hooks return, narrowly: a SessionStart-only static hook for Claude Code + Codex after harness changes (2k instruction cap, deferred tool loading) gutted the ambient behavioral surface. The 7.0 lesson (no recurring hooks) still stands

**Core principle:** We only add complexity when we have EVIDENCE we need it.

---

## Architecture Overview

### Storage: Project-Local Markdown Files (No Database)

```
{project}/.memories/
  {date}/
    {HHMMSS}_{hash}.md    # Individual checkpoint files (YAML frontmatter)
  briefs/
    {brief-id}.md          # Individual briefs (YAML frontmatter)
  .active-brief            # Contains active brief ID

~/.goldfish/
  registry.json            # Cross-project registry (auto-populated)
```

**Checkpoint and brief markdown in `.memories/` is the source of truth.** Nothing derived is written to disk. The server keeps small in-memory caches (per-day corpus, search index) validated against file stats on every read, so external edits are always picked up.

### Claude Code, Codex, and Cursor Plugins

Goldfish ships plugin packaging for Claude Code, Codex, and Cursor:

- **`.claude-plugin/plugin.json`** - Claude Code manifest (MCP server registration + skills + hooks)
- **`.codex-plugin/plugin.json`** - Codex manifest (skills + hooks + root `.mcp.json` server map)
- **`skills/`** - 9 skills: `brief`, `brief-status`, `checkpoint`, `handoff`, `recall`, `report-issue`, `review`, `standup`, `today`
- **`hooks/`** - SessionStart hook shared by both manifests: `goldfish-hooks.json` (one event, one command, matcher `startup|clear|compact`) runs `session-start.ts`, which emits Codex's SessionStart JSON envelope containing `getHookContext()` (`src/hook-context.ts`). Static content only, always exit 0, never any other event — the 7.0 hook-spam lesson is enforced by `tests/hooks.test.ts`

### Cursor Native Plugin

Cursor uses `.cursor-plugin/plugin.json`, `mcp.json`, and `hooks/cursor-hooks.json` as a native plugin bundle. The manifest exposes the same nine skills, the stdio Bun server through `${CURSOR_PLUGIN_ROOT}/src/server.ts`, and one version-1 lowercase `sessionStart` hook with a 5-second timeout. `hooks/cursor-session-start.ts` returns JSON `{ additional_context: getHookContext() }` and reports failures without blocking startup.

Cursor discovers repo-local skills from `.agents/skills/` as well as plugin skills, so slash invocation can use `/brief`, `/brief-status`, `/checkpoint`, `/handoff`, `/recall`, `/report-issue`, `/review`, `/standup`, and `/today`. Its native hook injects static context on new conversations. User-level calls must pass the conversation's host-native absolute project root as `workspace` on every checkpoint, brief, and current-project recall call. A project `.cursor/mcp.json` entry with `type: "stdio"`, Bun plus an absolute `src/server.ts`, and `GOLDFISH_WORKSPACE=${workspaceFolder}` can provide the fixed project-level binding; registry and parent-walk candidates never authorize access.

### Core Modules

| Module | Purpose | Test File |
|--------|---------|-----------|
| `src/workspace.ts` | Workspace normalization plus `.memories/` paths | `tests/workspace.test.ts` |
| `src/checkpoints.ts` | Checkpoint storage and brief affinity | `tests/checkpoints.test.ts` |
| `src/briefs.ts` | Brief storage and activation | `tests/briefs.test.ts` |
| `src/recall.ts` | Recall aggregation across date ranges and workspaces | `tests/recall.test.ts` |
| `src/resume.ts` | Checkpoint order for `resume: true` | `tests/handoff-recall.test.ts` |
| `src/worktrees.ts` | Hint about checkpoints in sibling worktrees | `tests/worktree-hint.test.ts` |
| `src/open-next.ts` | Open next step named after a save | `tests/open-next.test.ts` |
| `src/ranking.ts` | Orama BM25 search ranking | `tests/ranking.test.ts` |
| `src/digests.ts` | Compact retrieval digests and compact search descriptions | `tests/digests.test.ts` |
| `src/registry.ts` | Cross-project registry | `tests/registry.test.ts` |
| `src/git.ts` | Git context capture | `tests/git.test.ts` |
| `src/lock.ts` | File locking utilities | `tests/lock.test.ts` |
| `src/file-io.ts` | Atomic write helpers | `tests/file-io.test.ts` |
| `src/logger.ts` | Structured logging | `tests/logger.test.ts` |
| `src/server.ts` | MCP server | `tests/server.test.ts` |
| `src/handlers/` | Tool handlers (checkpoint, recall, brief) | `tests/handlers.test.ts` |
| `src/hook-context.ts` | SessionStart hook payload composition | `tests/hooks.test.ts` |
| `src/tools.ts` | Tool definitions | - |
| `src/instructions.ts` | Server instructions | - |
| `src/types.ts` | Type definitions | - |
| `src/emoji.ts` | Fish emoji helper | - |
| `src/summary.ts` | Auto-summary generation | - |

### Key Types

```typescript
interface Checkpoint {
  id: string;             // checkpoint_{hash} unique identifier
  timestamp: string;      // ISO 8601 UTC (ALWAYS UTC!)
  description: string;    // Markdown body
  workspace?: string;     // Workspace label added in cross-workspace recall results
  tags?: string[];
  git?: GitContext;        // Nested git context
  summary?: string;       // Auto-generated concise summary
  briefId?: string;       // ID of active brief when checkpoint was created
  type?: 'checkpoint' | 'decision' | 'incident' | 'learning';
  context?: string;
  decision?: string;
  alternatives?: string[];
  impact?: string;
  evidence?: string[];
  symbols?: string[];
  next?: string;
  confidence?: number;
  unknowns?: string[];
}

interface GitContext {
  branch?: string;
  commit?: string;
  files?: string[];
}

interface Brief {
  id: string;
  title: string;
  content: string;        // Markdown body
  status: 'active' | 'completed' | 'archived';
  created: string;        // ISO 8601 UTC
  updated: string;        // ISO 8601 UTC
  tags: string[];
}

interface RecallOptions {
  workspace?: string;     // Absolute path; 'all' is explicit cross-project recall only
  limit?: number;         // Max checkpoints (default: 5). When no date params, uses last-N mode
  days?: number;          // Look back N days (enables date-window mode)
  from?: string;          // ISO 8601 UTC
  to?: string;            // ISO 8601 UTC
  since?: string;         // Human-friendly ("2h", "30m", "3d", "1w") or ISO 8601 UTC
  search?: string;        // BM25 search query (Orama)
  full?: boolean;         // Include full descriptions + git metadata (default: false)
  briefId?: string;       // Filter to checkpoints associated with this brief
  type?: string;          // Filter to a single checkpoint type (untyped == 'checkpoint')
  tags?: string[];        // Filter to checkpoints containing ALL of these tags (case-insensitive)
  file?: string;          // Filter to checkpoints whose git.files match this path suffix
  symbol?: string;        // Filter to checkpoints listing this exact symbol (case-insensitive)
}

interface RegisteredProject {
  path: string;           // Absolute path to project
  name: string;           // Normalized workspace name
  registered: string;     // ISO 8601 UTC
}

interface Registry {
  projects: RegisteredProject[];
}
```

---

## Critical Patterns (ALWAYS Follow)

### 1. Atomic File Writes

**ALWAYS use write-then-rename pattern** (prevents corruption on crashes):

```typescript
const tmpPath = `${filePath}.tmp`;
await writeFile(tmpPath, content, 'utf-8');
await rename(tmpPath, filePath);  // Atomic!
```

### 2. UTC Timestamps Everywhere

```typescript
// CORRECT
const timestamp = new Date().toISOString();

// WRONG - caused bugs in v1
const localDate = new Date().toLocaleDateString();
```

### 3. Workspace Normalization

```typescript
// /Users/user/source/goldfish → goldfish
// /home/dev/@org/project → org-project
function normalizeWorkspace(path: string): string {
  let name = path.replace(/^.*[/\\]/, '');
  name = name.replace(/^@/, '').replace(/\//g, '-');
  return name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
}
```

### 4. File Locking for Concurrent Writes

```typescript
import { open } from 'fs/promises';

const fd = await open(lockPath, 'wx');  // Exclusive create
try {
  // Critical section
} finally {
  await fd.close();
  await unlink(lockPath);
}
```

---

## TDD Workflow (Mandatory)

```bash
# 1. Write failing test
bun test tests/checkpoints.test.ts --watch

# 2. Implement minimum code to pass
# Edit src/checkpoints.ts

# 3. Watch test pass (automatic in watch mode)

# 4. Refactor if needed (keep tests green)

# 5. Commit test + implementation together
git add tests/checkpoints.test.ts src/checkpoints.ts
git commit -m "Add checkpoint storage with atomic writes"
```

Keep documentation honest: do not hardcode stale test counts or module line counts. Verify with `bun test` / `tsc --noEmit` when you need exact numbers.

---

## Project Principles

### DO

- Write tests first (TDD mandatory)
- Keep data human-readable (markdown)
- Use atomic file operations (write-then-rename)
- Keep timestamps in UTC
- Trust the agent's intelligence (let Claude be smart)
- Read `docs/IMPLEMENTATION.md` for detailed specs
- Keep code well-structured and maintainable
- Store memories with the project (`.memories/` directory)
- Always commit `.memories/` — checkpoints are source-controlled project artifacts, never leave them untracked

### DON'T

- Write code before tests (TDD violation)
- Add database (we're staying simple)
- Mix local dates with UTC (caused bugs in v1)
- Add "intelligence" to storage layer (Goldfish is dumb storage, Claude is smart)
- Add features without evidence from real usage
- Add aggressive frequency-pushing language back to tool descriptions (we tuned this down deliberately)

---

## Behavioral Language Pattern

MCP tool descriptions are **directive about quality, encouraging about frequency**.

- **Quality guidance stays strong**: checkpoint descriptions must be structured markdown with WHAT/WHY/HOW/IMPACT. Lazy descriptions are unacceptable.
- **Frequency guidance is selective and positive**: three concrete triggers — a consequential decision, a surprising failure, unfinished work (stopping point or compaction, with `next`). A routine edit or commit needs no checkpoint; a warranted checkpoint is still written before its commit. No "Do NOT" lists.
- **Recall is invoked manually and conditionally**: agents call `recall()` when resuming prior work, after context loss or compaction, or when earlier decisions are relevant — not reflexively at every session start; users can also invoke `/recall` for targeted queries. Recalled context is historical evidence: preserve its decisions, verify drift-prone facts.
- **Intent-blame filters**: `file` and `symbol` params query already-captured frontmatter; encourage `symbols` on checkpoints, and writing a warranted checkpoint before its commit for file coverage.
- **One active brief**: when a brief becomes active, Goldfish archives the previous active one and says so. A 2026-12 usage study found 36 briefs with status active in 18 projects, because agents did not archive them by hand.
- **Open next step**: the reply to a checkpoint save names the open `next` on the same branch or brief, so the agent can supersede it.
- **Brief lifecycle nudges**: recall suppresses an active brief with no activity for 7+ days (a stale notice appears in its place), and surfaces a refresh warning when the brief text hasn't been updated in 14+ days even though recent checkpoints keep it active.
- **Briefs keep strong language**: brief persistence genuinely matters and the directive tone is warranted there.

Recalibrated three times: first overuse, then underuse, then (8.0.6) selective triggers after a transcript audit of 208 recalls. The audit found that commit-time checkpoints were 35% of saves but only 16% of the checkpoints that changed a later decision, while the `next` line drove the most decisions. The lesson: positive, specific triggers drive adoption better than prohibitions or "when in doubt".

### Character Limits (Claude Code MCP Cap)

Claude Code enforces a **2,000 character cap** on both server instructions (`getInstructions()`) and individual tool descriptions. Content beyond 2k is silently truncated. A test in `server.test.ts` enforces this.

- **Server instructions** carry behavioral framing (when/why to use tools). Detailed "how to use" guidance belongs in tool descriptions.
- **Tool descriptions** carry usage details, parameter tips, and examples for their specific tool.
- Don't duplicate content between instructions and tool descriptions. If instructions reference a tool's quality guidance, point to the tool description ("see the checkpoint tool description") rather than repeating it.
- Deliberate exception: the checkpoint trigger list (including the write-before-commit rule) appears in both surfaces because non-Claude MCP clients may never show server instructions — the tool description is the only behavioral surface they see.
- `getTools()` marks every tool with `_meta["anthropic/alwaysLoad"]: true` so Claude Code loads it at session start instead of deferring it behind ToolSearch. code-kb measured the same fix: a hook line telling agents to search for deferred tools changed nothing (0/12 runs), the flag did (22/24). The hook's deferred-tools paragraph stays for hosts that ignore the flag.
- Every session pays for the hook payload, the instructions, the tool schemas, and the skill descriptions. `tests/hooks.test.ts` and `tests/agent-assets.test.ts` hold a character budget for each. Cut other text before you raise a budget.
- The SessionStart hook payload (`src/hook-context.ts`) is a short text of its own, not a copy of `getInstructions()`. It holds the rules that must survive in a host that hides both the instructions and the tool descriptions. In tests on 2026-12-27 (Claude Code 2.1.358, Opus 5.6) an agent that stopped with unfinished work saved and committed a checkpoint in 10 of 10 runs with the short payload, 8 of 8 with the long one, and 2 of 8 with no hook. The text changed after that test, and the new text has no eval result yet.

---

## Adding New Features

Before adding ANY feature, ask:

1. **Do we have EVIDENCE this is needed?** (from real usage)
2. **Can the agent handle this with existing tools?** (let Claude be smart)
3. **Does this add significant complexity?** (keep it simple)
4. **Have we written the test first?** (TDD mandatory)

If you can't answer "yes" to 1, 2, 4 and "no" to 3, **DON'T ADD IT.**

---

## Common Mistakes to Avoid

- Writing implementation before tests
- Using local time instead of UTC
- Direct file writes (use atomic pattern)
- Adding features without evidence
- Adding database "because it's better"
- Premature optimization
- Skipping file locking for concurrent writes

---

## Performance Expectations

- Checkpoint save: < 50ms (currently ~10ms)
- Recall (7 days, single workspace): < 100ms (currently ~30ms)
- Recall (7 days, all workspaces): < 500ms (currently ~150ms)
- Search (100 checkpoints): < 50ms (currently ~15ms)

**Don't optimize prematurely.** Profile first if hitting issues.

---

## Testing

```bash
# Run all tests (final check only, ~8s)
bun test

# Watch mode (use during development)
bun test --watch

# Single test file
bun test tests/workspace.test.ts

# Single test by name pattern
bun test tests/workspace.test.ts -t "normalizes full path"

# Coverage
bun test --coverage
```

Every test run is isolated from the real `~/.goldfish`: `tests/preload.ts` (wired via `bunfig.toml`) points `GOLDFISH_HOME` at a per-run temp dir before any test file loads and removes it after the last one, and `tests/test-isolation.test.ts` fails if that stops working. Tests that save checkpoints register their temp workspaces in that isolated registry, never the user's.

### Targeted Test Groups

Run the group matching your change instead of the full suite. Use the full suite as a final check.

| Group | Command | Covers |
|-------|---------|--------|
| Storage & utils | `bun test workspace lock git summary digests file-io logger` | Paths, file ops, utilities |
| Checkpoints | `bun test checkpoints` | Checkpoint CRUD, formatting, parsing |
| Briefs | `bun test briefs` | Brief CRUD, activation |
| Search & ranking | `bun test ranking search` | BM25 search via Orama |
| Recall | `bun test recall` | Aggregation, filtering, date windows |
| Handlers | `bun test handlers` | MCP tool handler responses |
| Server & registry | `bun test server registry` | Server startup, cross-project registry |
| Hooks | `bun test hooks` | Shared and Cursor hook payloads, session-start scripts, manifest wiring |
| Agent assets | `bun test agent-assets` | Skill mirror, AGENTS.md, usage-doc freshness, version-tag guard, skill limits, eval suite shape |

These work because bun matches filenames containing the given substring.

### Skill Evals

`evals/` holds `claude plugin eval` cases: at least three per skill, tagged with the skill name. Each case checks that the skill fired, that the goldfish tool got the right input, and the quality of the result. The `goldfish` MCP server is mocked from `evals/mocks/goldfish/`, so a run never touches real memory. `bun run sync:agent-skills` regenerates `_tools.json` from `src/tools.ts`.

Eval runs call models and cost money. Run them when you change a skill or a tool description, not as part of `bun test`:

```bash
claude plugin eval . --tag recall --model claude-haiku-4-5   # one skill, one model
claude plugin eval . --model claude-sonnet-5 --max-cost-usd 20
```

The skill authoring guide asks for tests on Haiku, Sonnet, and Opus. Results go to `evals/results/` (git-ignored).

**Every feature MUST have tests. No exceptions.**

---

## Version Bumping

The version must be updated in seven surfaces (tests in `tests/server.test.ts` enforce they stay in sync):

1. `src/server.ts` (`SERVER_VERSION` constant) — canonical source of truth
2. `package.json` (`version` field)
3. `.claude-plugin/plugin.json` (`version` field)
4. `.codex-plugin/plugin.json` (`version` field)
5. `.claude-plugin/marketplace.json` (`plugins[0].version`)
6. `.cursor-plugin/plugin.json` (`version` field)
7. `README.md` version banner (`**Version X.Y.Z**`)

Add a `## [X.Y.Z]` section to `CHANGELOG.md` at the same time.

After tagging a release, run `bun run check:version-tag` (also enforced by `tests/agent-assets.test.ts` when tests run on the tagged commit). The seven-surface tests only prove the files agree with each other — they all pass when every surface is stale together; the tag check catches that.

Push the branch and the tag in **separate** `git push` commands: pushing both in one command can coalesce the events on GitHub's side so the tag never triggers CI's `version-tag` job (observed on the 7.6.2 release).

Codex voids hook approval when the plugin content changes. After each update, the user must run `codex` in a terminal, open `/hooks`, trust the Goldfish SessionStart hook again, and start a new thread. T3 Code shows no approval prompt, so the hook fails there until the user does this. Say this in the release report.

---

## Tech Stack

- **Runtime:** Bun (for speed + built-in test runner)
- **MCP SDK:** `@modelcontextprotocol/server` (^2.0.0); `@modelcontextprotocol/client` (^2.0.0) for protocol tests
- **Search:** `@orama/orama` (BM25 ranking over checkpoint markdown)
- **YAML:** `yaml` package (for brief frontmatter)
- **Language:** TypeScript

---

## Documentation Structure

- **`README.md`** - User-facing documentation (humans using Goldfish)
- **`CONTRIBUTING.md`** - Detailed development guide (comprehensive patterns)
- **`docs/IMPLEMENTATION.md`** - Technical specification
- **`skills/`** - Canonical plugin skills for Claude Code, Codex, and Cursor (slash commands): `brief`, `brief-status`, `checkpoint`, `handoff`, `recall`, `report-issue`, `review`, `standup`, `today`

---

## Success Criteria

You're doing it right when:

- Every commit has tests
- Tests are written BEFORE implementation
- Data is readable in any text editor
- Code stays well-structured and maintainable
- No features added without evidence
- Performance stays under target thresholds

---

## Remember

**Radical simplicity.** Evidence-based features. TDD mandatory. Trust Claude's intelligence.

Let markdown be your database. Keep Goldfish as transparent, dumb storage. ~150ms.

**For detailed patterns and debugging, see `CONTRIBUTING.md`.**
