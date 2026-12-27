# Goldfish - Implementation Specification

## Design Philosophy

**Radical Simplicity**: Everything persisted is markdown. There is no database or derived state on disk; fingerprint-validated in-memory caches avoid repeated parsing and indexing. Let the agent's intelligence handle complexity, we just provide transparent storage and retrieval.

**Test-Driven Development**: Write tests first. Every feature starts with a failing test.

**Lessons Learned**: This is iteration #5. We're taking the best from each previous attempt:
- Original Goldfish: Workspace normalization, transparency
- Tusk: Directive behavioral language (recalibrated for quality over frequency)
- .NET attempt: Behavioral adoption patterns, tool priorities
- Goldfish 4.0: Markdown-only storage, radical simplicity, centralized ~/.goldfish/
- Fixing: Race conditions, date bugs, cross-workspace issues, hook spam
- Goldfish 7.0 subtract sprint: removed semantic stack, hooks, consolidation, and the plan tool; settled on Orama BM25 over the markdown corpus

---

## Architecture

```
{project}/.memories/
  {date}/{HHMMSS}_{hash}.md   # Individual checkpoints (YAML frontmatter)
  briefs/{brief-id}.md         # Briefs (YAML frontmatter)
  .active-brief                # Active brief ID

~/.goldfish/
  registry.json                # Cross-project registry
```

Legacy `.memories/plans/` and `.active-plan` paths are still read so older repos keep working, but new writes land in the brief paths above.

### Core Principles
1. **One file per checkpoint** (YAML frontmatter + markdown body)
2. **One file per brief** (already YAML frontmatter)
3. **Project-local storage** (git-committable)
4. **Cross-project via registry** (~/.goldfish/registry.json)
5. **Atomic writes** (write-then-rename with locking)
6. **No derived disk state** -- parsed-checkpoint and search-index caches stay in memory and are reused only while source fingerprints match

### Workspace binding

User-level MCP registrations must pass the conversation's host-native absolute project root as `workspace` on every checkpoint, brief, and current-project recall call. A project-level server may omit `workspace` when `GOLDFISH_WORKSPACE` is fixed to an absolute path or a supported legacy Roots binding supplies it. Omission and `"current"` do not bind user-level calls. `recall({ workspace: "all" })` is explicit cross-project search, never a fallback, and `"all"` is invalid for checkpoint and brief. Cwd, registry, and parent-walk candidates are suggestions only. An unbound call returns `Workspace is not bound. User-level MCP registrations must pass the host-native absolute project root on every workspace-scoped call. Retry with {"workspace":"<absolute-project-root>"}`.

---

## Data Formats

### Checkpoint Format

**File**: `{project}/.memories/2026-02-14/103000_a1b2c3d4.md`

```markdown
---
id: checkpoint_a1b2c3d4
timestamp: "2026-02-14T10:30:00.000Z"
tags:
  - bug-fix
  - auth
git:
  branch: main
  commit: abc1234
  files:
    - src/auth/jwt.ts
actor:
  harness: claude-code
  model: claude-opus-4
  session: 7f3a2c
  user: murphy
  git_user: Murphy
  git_email: murphy@example.com
summary: "Fixed JWT validation bug"
---

Fixed JWT validation bug where expired tokens were accepted. Root cause was inverted expiry check.
```

Git context is always read from the workspace path the call passed, never from the server's launch directory. A save from a git worktree passes the worktree path, so the file lands in that worktree's `.memories/` and `git.branch` is the worktree branch. `git.worktree` is a legacy field: older checkpoints may carry it, and parsing keeps it, but new saves never write it.

`actor` is server-observed identity: `GOLDFISH_HARNESS`/`GOLDFISH_MODEL`/`GOLDFISH_SESSION` env vars beat MCP-observed values, `user` is the OS username, and `git_user`/`git_email` come from `git config` in the workspace. It is never taken from tool arguments. Empty fields are omitted and the whole block disappears when nothing is observable.

### Handoff to an external report

Goldfish recall searches checkpoint files in date-named directories and the active brief. A report stored as an ordinary root-level file such as `.memories/razorback-review.md` is not indexed by recall. A report-producing tool can leave its full report there and create a normal checkpoint pointer:

```js
checkpoint({
  workspace: "/absolute/path/to/project",
  description: "## What\nRazorback review completed; full report: `.memories/razorback-review.md`.\n\n## Why\nThe findings need follow-up.\n\n## How\nThe report contains the supporting evidence.\n\n## Impact\nThe pointer makes the handoff searchable.",
  next: "Read `.memories/razorback-review.md` and address its findings."
})
```

The explicit `workspace` is the project root. The checkpoint's description and `next` field make the handoff searchable through normal recall; Goldfish does not ingest the report itself.

### Brief Format

**File**: `{project}/.memories/briefs/auth-system.md`

```markdown
---
id: auth-system
status: active
created: 2026-02-14T09:00:00Z
updated: 2026-02-14T16:45:00Z
tags: [backend, security, high-priority]
---

# Authentication System Redesign

## Goal

Redesign auth around durable refresh-token sessions.

## Why Now

Timeout bugs and session drift keep burning time across sessions.

## Constraints

- Keep one-release compatibility for existing auth clients
- Do not break admin SSO

## Success Criteria

- Recall and checkpoint evidence line up with the new auth direction
- `docs/plans/` contains the execution breakdown

## References

- docs/plans/2026-02-14-auth-system-redesign.md
```

### Active Brief Tracker

**File**: `{project}/.memories/.active-brief`

```
auth-system
```

That's it. Just the brief ID. Simple.

When `save` or `activate` moves this pointer, the brief that it named before gets status `archived` if its status was still `active`. Activation locks the brief file, then the pointer, and sets status `active`. It archives the previous brief after it releases both locks, and only if that brief did not become active again.

### Cross-Project Registry

**File**: `~/.goldfish/registry.json`

```json
{
  "projects": [
    {
      "path": "/Users/user/source/goldfish",
      "name": "goldfish",
      "registered": "2026-02-14T10:30:00.000Z"
    },
    {
      "path": "/Users/user/source/other-project",
      "name": "other-project",
      "registered": "2026-02-13T15:00:00.000Z"
    }
  ]
}
```

Used for cross-project recall and standup aggregation. Reads filter out entries without `.memories/` and never write. `registerProject` removes entries whose project folder no longer exists (`ENOENT` only) when it adds a new project, so removed worktrees do not accumulate.

Each registered worktree is a separate workspace, so a checkpoint committed in shared history exists once in every registered worktree or clone that contains it. Cross-project recall keeps one copy: the project with the earliest `registered` time keeps the checkpoint (path order breaks a tie). The match key is `id` plus `timestamp`, because the 8-hex id alone can collide between unrelated checkpoints. Removed copies do not count in workspace summaries.

Measured on 2026-11-09 against a real registry: 34 live projects held 16,097 checkpoint files with 6,452 unique ids, and a cross-project search rebuilt an index over all of them on each call (about 15 s). After duplicate removal the cold search took about 6 s. A whole-corpus cross-project search now reuses its index while the combined project fingerprints match (about 0.2 s). That index held about 400 MB of heap, so it is dropped after five idle minutes (`CROSS_PROJECT_INDEX_IDLE_RELEASE_MS`). Date-window and filtered cross-project searches build a per-call index over the subset.

---

## Modules

| Module | Purpose |
|--------|---------|
| `src/workspace.ts` | Workspace path validation, `getMemoriesDir()`, `getBriefsDir()`, `ensureMemoriesDir()` (legacy `getPlansDir()` is retained internally for reading old plan files) |
| `src/checkpoints.ts` | YAML frontmatter individual files, `generateCheckpointId()`, `saveCheckpoint()`, `getCheckpointsForDay()`, `getCheckpointsForDateRange()` |
| `src/briefs.ts` | Brief CRUD, active brief tracking, legacy plan-path reads |
| `src/recall.ts` | Aggregation across date ranges and workspaces, cross-project recall via registry |
| `src/resume.ts` | Checkpoint order for `resume: true` |
| `src/worktrees.ts` | Hint about checkpoints in sibling worktrees |
| `src/open-next.ts` | Open next step named after a save |
| `src/ranking.ts` | Orama BM25 search ranking |
| `src/digests.ts` | Compact retrieval digests and compact result presentation |
| `src/file-io.ts` | Atomic write helpers |
| `src/logger.ts` | File-based logging |
| `src/registry.ts` | `~/.goldfish/registry.json` management, auto-registration, stale filtering |
| `src/git.ts` | Git context capture (branch, commit, files) |
| `src/lock.ts` | File locking for concurrent writes |
| `src/summary.ts` | Auto-summary generation for long descriptions |
| `src/emoji.ts` | Fish emoji helper |
| `src/server.ts` | MCP server setup |
| `src/handlers/` | Tool handlers (checkpoint, recall, brief) |
| `src/tools.ts` | Tool definitions |
| `src/instructions.ts` | Server behavioral instructions |
| `src/hook-context.ts` | SessionStart hook payload: a short text with the core rules |
| `src/types.ts` | TypeScript interfaces |

---

## Plugin Structure

```
goldfish/
├── .claude-plugin/plugin.json   # Claude Code manifest (MCP server + skills + hooks)
├── .codex-plugin/plugin.json    # Codex manifest (skills + hooks + mcpServers)
├── .mcp.json                    # Canonical Codex MCP server map
├── .cursor-plugin/plugin.json   # Native Cursor Plugin manifest
├── mcp.json                     # Cursor stdio MCP server map
├── hooks/
│   ├── goldfish-hooks.json      # SessionStart map shared by both manifests
│   ├── session-start.ts         # Prints src/hook-context.ts payload to stdout
│   ├── cursor-hooks.json        # Native Cursor version-1 sessionStart map
│   └── cursor-session-start.ts  # Prints Cursor additional_context JSON
├── .agents/skills/              # Repo-local skill mirror for Codex/OpenCode/Cursor
├── skills/
│   ├── brief/SKILL.md
│   ├── brief-status/SKILL.md
│   ├── checkpoint/SKILL.md
│   ├── handoff/SKILL.md
│   ├── recall/SKILL.md
│   ├── report-issue/SKILL.md
│   ├── review/SKILL.md
│   ├── standup/SKILL.md
│   └── today/SKILL.md
├── src/
├── tests/
├── CLAUDE.md
└── README.md
```

### SessionStart Hook

Both plugin manifests point at the same `hooks/goldfish-hooks.json`: one `SessionStart` event, matcher `startup|clear|compact` (never `resume` — a resumed transcript already contains the prior injection), one `bun` command with a PowerShell `commandWindows` variant. The script is branchless and emits Codex's required SessionStart JSON envelope with the static context in `additionalContext`; Cursor uses its separate hook script. The payload is a short text in `src/hook-context.ts`; `tests/hooks.test.ts` holds its character budget. Static content only; the hook makes no tool calls and writes no state.

### Cursor Native Hook

Cursor uses a separate native hook map rather than the Claude/Codex compatibility map. `hooks/cursor-hooks.json` declares top-level `version: 1` and exactly one lowercase `sessionStart` command with a 5-second timeout. `hooks/cursor-session-start.ts` wraps `getHookContext()` as JSON `{ "additional_context": "..." }`, reports import or setup failures to stderr, and exits successfully so startup is never blocked.

The Cursor Plugin manifest (`.cursor-plugin/plugin.json`) points to `skills/`, `hooks/cursor-hooks.json`, and `mcp.json`. The MCP map is stdio: Bun launches `${CURSOR_PLUGIN_ROOT}/src/server.ts`. Cursor expands that placeholder; `${PLUGIN_ROOT}` is left literal and the server never starts. User-level Cursor calls pass the conversation's host-native absolute project root as `workspace`. A project `.cursor/mcp.json` entry with an absolute server path and `GOLDFISH_WORKSPACE=${workspaceFolder}` provides a fixed project-level binding; registry and parent-walk candidates never authorize access.

---

## Behavioral Language Strategy

Tool descriptions are **directive about quality, encouraging about frequency**. Quality guidance is strong (structured markdown, WHAT/WHY/HOW/IMPACT). Frequency guidance is selective and positive: checkpoint a consequential decision, a surprising failure, or unfinished work (with `next`), not routine edits or commits. A warranted checkpoint is still written before its commit. No "Do NOT" lists.

The rule was recalibrated three times: aggressive language caused overuse (100+ checkpoints/day), then a defensive "Do NOT" list caused underuse, then a 2026-09 transcript audit showed that commit-time checkpoints were rarely the ones that changed later decisions.

### Recall Tool

**Dual-mode recall:**
- **Last-N mode** (default): When no date parameters are provided, returns the last `limit` checkpoints (default: 5) regardless of age. No date window.
- **Date-window mode**: When `days`, `since`, `from`, or `to` is provided, filters checkpoints to that date range.

**Recall flow:**
1. Load markdown checkpoints from `.memories/` and build compact retrieval digests.
2. When `search` is supplied, run an Orama BM25 query with field-weighted ranking (checkpoint ID, description body, structured fields, tags, git metadata). Dotted versions index as whole terms, and words joined by `-` or `_` also index as their parts. Checkpoints that contain every query word come first; when none do, results rank by the number of query words matched, then by score.
3. Quote a matching passage from the indexed fields. Use the search tokenizer to recognize prefixes and word stems.
4. Aggregate the active brief and (when `workspace: "all"`) results from peer projects discovered through the registry.

### Unreadable and plain text files

- A `.md` file in a date directory without front matter is a plain text checkpoint. The date comes from the directory, and the time from an `HHMMSS` filename prefix, or midnight. The ID is a hash of the path.
- A file with broken front matter, an invalid date directory, or no text is unreadable. The per-day cache keeps this result with the file stats, and recall names the count and up to three paths. A failed disk read is not cached.

### Sibling worktrees

`src/worktrees.ts` runs `git worktree list` when the workspace root holds `.git`. It compares checkpoint file names in the newest 30 date directories of up to 30 worktrees, and stops after 500 ms. It opens no checkpoint of another store, and the caller must pass that worktree as `workspace` to read it. Recall skips this check for `limit: 0`, for later pages, and for `workspace: "all"`. Any failure means no hint.

### Handoff and history

- Store `supersedes` on the new checkpoint. Require distinct, unambiguous IDs in that workspace.
- Derive `supersededBy` before filtering. Date searches include later replacements when checking the status of older records.
- For `resume: true`, skip replaced records and use the active brief unless the caller specifies a brief ID.
- Resume order: the newest checkpoint, the newest checkpoint with a next step, open questions and decisions from the last 14 days, then the rest. The active brief filter never hides the newest checkpoint of the project.
- Only the newest next step of the scope appears in resume mode. When newer checkpoints exist in the project, its label gives their number, also when a filter or date window hides them. When the first page does not show its checkpoint (`limit: 1` or the full text budget), the next step gets its own line.
- A save looks at the last 30 date directories for the newest checkpoint of the same branch, or else of the same brief. If that checkpoint has a next step and nothing supersedes it, the reply names it.
- Flag actions older than seven days. Preserve complete actions even when the first result exceeds the full text budget.
- Count matches after filtering, ranking and cross-project deduplication. Apply `offset` before `limit`.
- The continuation offset counts displayed records. Use fixed time bounds for a report that spans multiple pages.
- A brief status change preserves the original checklist. Only explicit content edits change it.

Agents call `recall()` when resuming prior work or when earlier decisions matter. Users can also invoke `/recall` for targeted queries (search, cross-project, time ranges).

### Brief Tool
- Keeps strong guidance around maintaining durable strategic direction
- Does not mirror harness plan mode or copy execution checklists into Goldfish

---

## Anti-Patterns to Avoid

Based on lessons from previous iterations:

- **Don't mix local dates with UTC ISO strings** (caused timeline bug in original)
- **Don't use direct file writes** (use atomic write-then-rename pattern)
- **Don't persist derived indexes** (reuse parsed checkpoints and search indexes in memory only while source fingerprints match)
- **Don't add database** (we're going simpler this time)
- **Don't deduplicate cross-workspace recall by id alone** (unrelated checkpoints can share an 8-hex id; match on id plus timestamp)
- **Don't add redundant scoring fields without evidence** (confidence is already part of the checkpoint schema; avoid piling on more metadata)

---

## Performance Targets

- Checkpoint save: < 50ms
- Recall (7 days, single workspace): < 100ms
- Recall (7 days, all workspaces): < 500ms
- Search (BM25, 100 checkpoints): < 50ms
- Workspace detection: < 10ms

We achieve this through:
- Individual file writes (no append locking needed)
- Fingerprint-validated per-day checkpoint caching
- Efficient YAML frontmatter parsing
- Orama BM25 index reused across calls until the corpus fingerprint changes; filtered subsets build a fresh index

---

## Implementation Status

### Complete

1. **Workspace utilities** - Detection, normalization, `.memories/` directory management
2. **Git context** - Branch, commit, files capture
3. **Checkpoint storage** - YAML frontmatter individual files, atomic writes, concurrent safety
4. **Brief storage** - YAML frontmatter, CRUD, active brief tracking, legacy plan-path reads
5. **Recall** - BM25 search via Orama, cross-workspace aggregation, date range filtering
6. **Cross-project registry** - `~/.goldfish/registry.json`, auto-registration, stale filtering
7. **MCP server** - Tools (checkpoint, recall, brief), behavioral guidance
8. **Claude Code plugin** - Skills, plugin.json
9. **Auto-summary** - Summary generation for long descriptions
10. **File locking** - Concurrent write safety
11. **Hooks tier (7.5+)** - SessionStart guidance injection for Claude Code + Codex plugin installs; Codex manifest bundles the MCP server
12. **Cursor Plugin** - Native Cursor manifest, stdio MCP map, bundled skills, and version-1 `sessionStart` hook with explicit workspace binding guidance

**Current architecture:** markdown source of truth in `.memories/`, registry under `~/.goldfish/`, runtime dependencies `@modelcontextprotocol/server`, `@orama/orama`, and `yaml`. The stdio entry serves legacy 2025-era and modern 2026-07-28 clients; legacy Roots remain supported, while modern user-level calls pass a host-native absolute workspace or use a fixed absolute `GOLDFISH_WORKSPACE`. Candidate paths never authorize access.

---

## Success Metrics

1. Agents checkpoint proactively without being asked (observe in real sessions)
2. Agents recall at session start (observe behavior)
3. Standup reports work across all workspaces (manual test)
4. All data is readable in any text editor (manual inspection)
5. No race conditions on concurrent writes (stress test)
6. Date handling is correct (timezone test)
7. Search finds relevant results (accuracy test)
8. Performance targets met (benchmark)

---

## Development Workflow

1. **Write test** for new feature (TDD)
2. **Run test** (watch it fail)
3. **Implement** minimum code to pass
4. **Refactor** if needed
5. **Commit** with test + implementation together
6. **Repeat**

Every commit should have tests. No feature without tests.
