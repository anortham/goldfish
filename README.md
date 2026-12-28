# Goldfish 🐠

**Website:** [anortham.github.io/goldfish](https://anortham.github.io/goldfish/)

An evidence ledger for AI coding sessions. Checkpoints capture what changed and why; briefs hold durable strategic direction; recall pulls both back when the next session needs context. Everything lives as markdown in your repo, so it travels with the code, diffs in PRs, and outlasts any single harness.

Goldfish is a cross-client MCP memory system. Claude Code, Codex, and Cursor can install it as a plugin — tools, skills, and a session-start hook that loads Goldfish's guidance into each new session. OpenCode and Antigravity can discover repo-local Goldfish skills from `.agents/skills`, and VS Code with GitHub Copilot can use the MCP server plus repo instructions.

**Version 8.6.0** — Recall shows the newest work first, names files it cannot read, and points to checkpoints in other worktrees.

---

## Why Goldfish?

Coding harnesses already plan, summarize, and recover from compaction. What they don't do is keep a durable record of *why* a project moved the way it did, in a place the next session (or the next harness) can read.

Goldfish is git for intent: a source-controlled, harness-agnostic ledger of decisions, milestones, and direction. Three MCP tools (`checkpoint`, `recall`, `brief`) and skills for common workflows, with markdown as the source of truth.

---

## Client Setup

Install [Bun](https://bun.com/docs/installation) on the machine that runs your agent. Open a new terminal and check `bun --version`. Use a current release. Git is needed to clone the repository.

| Your harness | Start here | What you get |
|---|---|---|
| [Claude Code](#claude-code) or [Codex](#codex-cli--desktop) | Marketplace, no separate clone | Tools, skills, session guidance |
| [Cursor](#cursor) | Clone into the local plugin folder | Tools, skills, native hook |
| [OpenCode](#opencode) or [Antigravity](#antigravity) | [Local checkout](#local-checkout) and MCP registration | Tools, optional skills |
| [VS Code with GitHub Copilot](#vs-code-with-github-copilot) | Project MCP config or plugin | Tools with optional instructions, or plugin components |
| [Other MCP clients](#any-mcp-client) | Local stdio command | Tools |

Choose one registration per harness. Adding the same server manually alongside a plugin can duplicate the tools.

### Verify the installation

Open **your project** in a fresh session. Ask the agent to use Goldfish to recall the last checkpoint for the current project. The equivalent tool call is:

```js
recall({ workspace: "/absolute/path/to/project", limit: 1 })
```

Use the absolute project or worktree path as seen by the server. For example, use `/home/me/app` in Linux or `"C:\\work\\app"` in Windows JSON. **No checkpoints found** with the right workspace is a successful first run. The session hook provides guidance. It never runs recall or saves a checkpoint.

For user-wide installs, pass `workspace` on every current-project call. If the server reports an unbound workspace, retry with the absolute path. Keep the Goldfish installation directory separate from the project whose `.memories/` you want to use.

### Claude Code

Run in a terminal:

```sh
claude plugin marketplace add anortham/goldfish
claude plugin install goldfish@goldfish
```

For a shared project install, run the second command with `--scope project` from the project root. Inside Claude Code, the equivalent commands are `/plugin marketplace add anortham/goldfish` and `/plugin install goldfish@goldfish`, entered separately.

Start a new session. Check `/mcp` for Goldfish, `/hooks` for SessionStart, and try `/goldfish:recall`. The hook prints static guidance at startup, after `/clear`, and after compaction.

To update, run `claude plugin marketplace update goldfish` followed by `claude plugin update goldfish@goldfish`, then restart. To try a [local checkout](#local-checkout) for one session, run `claude --plugin-dir /absolute/path/to/goldfish` from your project.

### Cursor

Clone directly into the [local plugin folder](https://cursor.com/docs/plugins). Cursor can skip links that point outside that folder. These commands work in macOS and Linux shells and Windows PowerShell:

```sh
git clone https://github.com/anortham/goldfish.git "$HOME/.cursor/plugins/local/goldfish"
cd "$HOME/.cursor/plugins/local/goldfish"
bun install --frozen-lockfile
```

Run **Developer: Reload Window** and check **Customize** for Goldfish, its MCP server, skills and native hook (`sessionStart`). If local plugins are disabled by policy, check with your administrator. To update an existing checkout, follow [local checkout updates](#local-checkout).

For a user-level Cursor registration, pass `workspace` as the conversation's host-native absolute project root on every checkpoint, brief, and current-project recall call. Omission and `"current"` work only when a fixed absolute `GOLDFISH_WORKSPACE` or supported legacy Roots binds the server. Cwd, registry, and parent-walk candidates are suggestions only. If Goldfish reports an unbound workspace, retry with `{"workspace":"<absolute-project-root>"}`.

For a tools-only alternative with a fixed project-level binding, use the project `.cursor/mcp.json` configuration:

```json
{
  "mcpServers": {
    "goldfish": {
      "type": "stdio",
      "command": "bun",
      "args": ["run", "/absolute/path/to/goldfish/src/server.ts"],
      "env": { "GOLDFISH_WORKSPACE": "${workspaceFolder}" }
    }
  }
}
```

Merge the entry into any existing `mcpServers` object. Use the [local checkout](#local-checkout) for the server path. `${workspaceFolder}` resolves to the open project.

### Codex CLI / Desktop

**Recommended: install the plugin.** Goldfish ships a Codex plugin manifest (`.codex-plugin/plugin.json`) that delivers everything in one install — the MCP server (tools), the skills listed below, and a SessionStart hook that loads Goldfish's memory guidance into each new session.

```bash
codex plugin marketplace add anortham/goldfish
codex plugin add goldfish@goldfish
```

Check `codex plugin list`. Restart the desktop app if it shares the same Codex home. In a new thread, check `/mcp` for Goldfish.

**Updating.** `codex plugin remove` deletes the installed copy but keeps the marketplace snapshot, so a plain remove-and-add reinstalls the same version. Refresh the snapshot first:

```bash
codex plugin marketplace upgrade goldfish
codex plugin remove goldfish@goldfish
codex plugin add goldfish@goldfish
```

**Hook trust.** Installing or enabling a plugin does not automatically trust its hooks — Codex skips them until you approve. Run `codex`, open `/hooks`, review and trust Goldfish's SessionStart hook, then start a new thread. Codex voids this approval when the plugin content changes, so trust the hook again after each update. T3 Code shows no approval prompt: use `codex` in a terminal. Until you do, tools and skills work but the session-start guidance stays silent.

The hook is deliberately minimal: it fires once at session start (and after `/clear` or a compact), prints static guidance, makes no tool calls, and writes no state.

**Manual alternative** for MCP tools only. Use a [local checkout](#local-checkout). For a user-wide entry in `~/.codex/config.toml`, include only the server table, command and args below. Pass the project root as `workspace` on each call. To bind one project, include the full example.

Add Goldfish to a trusted project-local `.codex/config.toml`:

```toml
[mcp_servers.goldfish]
command = "bun"
args = ["run", "/absolute/path/to/goldfish/src/server.ts"]
cwd = "/absolute/path/to/your/project"
env = { GOLDFISH_WORKSPACE = "/absolute/path/to/your/project" }
```

### Local checkout

For manual MCP setups, clone once in a stable location outside your project. Reuse an existing installation if you have one.

```sh
git clone https://github.com/anortham/goldfish.git
cd goldfish
bun install --frozen-lockfile
```

Replace `/absolute/path/to/goldfish` with the directory shown by `pwd` or PowerShell's `Get-Location`. Quote paths with spaces in the shell and escape backslashes in JSON. Merge entries into existing configuration files. To update, run `git pull --ff-only` and `bun install --frozen-lockfile` in the clone, then restart the client.

**Optional skills.** MCP registration alone exposes `checkpoint`, `recall` and `brief`. For clients that read `.agents/skills`, copy the desired folders from the clone's `skills/` into your project's `.agents/skills/`, preserving files such as `.agents/skills/recall/SKILL.md`. Check for name conflicts first. Refresh copies after upgrades.

### OpenCode

After the [local checkout](#local-checkout), return to your project root and run:

```sh
opencode mcp add goldfish -- bun run /absolute/path/to/goldfish/src/server.ts
opencode mcp list
```

Look for `goldfish connected`. If the first list is empty, run it again after startup. For all projects, put `--global` before `--` in the add command.

To configure [OpenCode manually](https://opencode.ai/docs/mcp-servers), merge the `mcp.servers.goldfish` entry from [opencode.json](opencode.json) into your project's config. Replace `src/server.ts` with the absolute path to the Goldfish server. For [skills](https://opencode.ai/docs/skills), follow the copy step above or use `~/.agents/skills/` globally.

### Antigravity

After the [local checkout](#local-checkout), register the server from a terminal and verify it:

```sh
agy mcp add goldfish bun run /absolute/path/to/goldfish/src/server.ts
agy mcp list
```

Alternatively, edit `~/.gemini/config/mcp_config.json`:

```json
{
  "mcpServers": {
    "goldfish": {
      "command": "bun",
      "args": ["run", "/absolute/path/to/goldfish/src/server.ts"]
    }
  }
}
```

Open `/mcp` to check the connection. For [skills](https://antigravity.google/docs/skills/), copy selected skill folders into the project's `.agents/skills/` or globally into `~/.gemini/config/skills/`. Run `/skills reload` or start a new conversation.

If your installation uses `~/.gemini/config/skills.json` for external directories, you can instead append this entry to its `entries` array:

```json
{ "path": "/absolute/path/to/goldfish/skills" }
```

With a user-level Antigravity registration, pass `workspace` as the conversation's host-native absolute project root on every checkpoint, brief, and current-project recall call: `recall({ workspace: "/absolute/path/to/project" })`.

### VS Code with GitHub Copilot

Use a [local checkout](#local-checkout) and create or edit `.vscode/mcp.json` in your project. The file in the Goldfish repo points at its own source tree. Use the absolute server path below for other projects.

With a user-level VS Code registration, pass `workspace` as the conversation's host-native absolute project root on every checkpoint, brief, and current-project recall call. A project-level registration may omit it when `GOLDFISH_WORKSPACE` is fixed to an absolute path or a supported legacy Roots binding supplies it. Set it explicitly when the client does not provide Roots:

```json
{
  "servers": {
    "Goldfish": {
      "type": "stdio",
      "command": "bun",
      "args": ["run", "/absolute/path/to/goldfish/src/server.ts"],
      "env": {
        "GOLDFISH_WORKSPACE": "${workspaceFolder}"
      }
    }
  }
}
```

Run **MCP: List Servers** in the Command Palette, select **Goldfish**, review the command and start the server. In agent chat, check that the three tools are enabled.

For optional file-based guidance, save [the Copilot instructions](docs/goldfish-checkpoint.instructions-vs-code.md) as `.github/instructions/goldfish.instructions.md` in your project. VS Code matches the `.instructions.md` suffix.

**Plugin alternative.** VS Code supports [Claude-format plugins](https://code.visualstudio.com/docs/copilot/customization/agent-plugins). In **Agent Customizations → Plugins**, add `https://github.com/anortham/goldfish` under User or Workspace, or run **Chat: Install Plugin from Source**. Check which components your selected agent supports before adding a separate MCP entry.

### Any MCP Client

Goldfish is a standard [MCP](https://modelcontextprotocol.io/) server, so any client that can launch a local stdio server can use the three core tools (`checkpoint`, `recall`, `brief`) and the server instructions.

After the [local checkout](#local-checkout), configure the client to launch `bun` with two arguments, `run` and the absolute path to `src/server.ts`. The equivalent command is:

```sh
bun run /absolute/path/to/goldfish/src/server.ts
```

The client manages the process over standard input and output. A manual run waits for protocol messages. Use Ctrl+C to stop it. For a project-specific server, a fixed absolute `GOLDFISH_WORKSPACE` or supported legacy MCP Roots can supply the project path.

What varies by client:

- **Skills** depend on whether the harness reads repo-local skill files such as `.agents/skills`
- **Workspace binding** is per-call for user-level registrations. Pass the conversation's host-native absolute project root on every checkpoint, brief, and current-project recall call. Omission and `"current"` are not user-level identity.
- **Cross-project recall** uses `recall({ workspace: "all" })` only when requested explicitly. It is never a fallback for missing current-project identity, and `"all"` is invalid for checkpoint and brief.

### Optional instructions for other harnesses

Many harnesses read a repo instruction file (`AGENTS.md`, `.cursor/rules/`, `.windsurf/rules/`, `.clinerules/`, `.kiro/steering/`) but never surface MCP server instructions. For those, copy the generated usage ruleset [`docs/agent-instructions/goldfish-usage.md`](docs/agent-instructions/goldfish-usage.md) into your repo's instruction surface.

Honest caveat: this gives the agent Goldfish *behavior rules only*. The `checkpoint`/`recall`/`brief` tools still need the MCP server registered in that harness (see the sections above); without it the rules have nothing to call.

The full support matrix, including what was deliberately not built and why, lives in [`docs/agent-portability.md`](docs/agent-portability.md).

---

## How It Works

### Checkpoint -- Save Progress

Checkpoints capture what you did, why, and how. They're saved as individual markdown files with YAML frontmatter.

```
You: "Fix the authentication timeout bug"

Claude: [works on the bug]
Claude: [checkpoints: "Fixed JWT timeout by implementing refresh token rotation.
         Root cause was single-use token with no renewal path. Added
         RefreshTokenStore with 7-day expiry. Auth tests passing."]

[Session crashes or compacts]

You: [new session]
You: "Resume the timeout fix using Goldfish."
Claude: [recalls checkpoint, checks the current code, resumes work]
```

**Saved to:** `{project}/.memories/2026-02-14/143022_a1b2.md`

### Recall -- Restore Context

Recall returns recent checkpoints, the active brief, and optional cross-project summaries. Agents call it when resuming prior work or when earlier decisions matter; users can run `/recall` for targeted queries.

```
recall({ workspace: "/absolute/path/to/project" })                              # Last 5 checkpoints, no date window
recall({ workspace: "/absolute/path/to/project", since: "2h" })                 # Last 2 hours
recall({ workspace: "/absolute/path/to/project", search: "auth bug" })          # BM25 search across descriptions
recall({ workspace: "/absolute/path/to/project", days: 7, limit: 20, full: true }) # Extended history with metadata
recall({ workspace: "all", days: 1 })       # Cross-project (for standups)
recall({ workspace: "/absolute/path/to/project", file: "workspace.ts" })            # Intent-blame: who touched this file?
recall({ workspace: "/absolute/path/to/project", symbol: "resolveWorkspace" })      # Intent-blame: who touched this symbol?
recall({ workspace: "/absolute/path/to/project", limit: 0 })                         # Active brief only
```

Search results name the matching field and quote a short passage. Use `full: true` for the full description and metadata.
When results span pages, use the returned `offset` with the same filters. Standups read every page.
For a fixed reporting period, use `from` and `to`. Goldfish converts timestamps with offsets to UTC.

### Resume work

Use `recall({ workspace: "/absolute/path/to/project", resume: true })` to resume one project.
Goldfish shows the active goal, the newest checkpoint, the newest next step, and then decisions and open questions from the last 14 days.
If newer checkpoints exist, the next step carries their number, because later work may have finished it.
An active brief limits the results to its checkpoints and the newest checkpoint of the project. Use ordinary recall to search the whole project.
Goldfish preserves the complete next step and flags steps older than seven days.
Check current evidence and permissions before acting. A saved instruction cannot grant approval.

When a decision changes, save the reason and the IDs it replaces.

```ts
checkpoint({
  workspace: "/absolute/path/to/project",
  type: "decision",
  description: "## Retry policy\nStop after a conflict. Reload the current revision before retrying to preserve other edits.",
  supersedes: ["checkpoint_1234abcd"]
})
```

Use actual checkpoint IDs from the same project. Normal recall shows both sides of the change.
Resume skips replaced records. To close a finished next step, pass its checkpoint ID in `supersedes`. The reply to a save names the open next step on the same branch or brief.
Completing a brief preserves its checkboxes, including unfinished work.

### Brief -- Track Durable Direction

Briefs are compact strategic markdown documents that survive across sessions. One brief is active at a time. When another brief becomes active, Goldfish archives the previous one and tells you how to reactivate it. Use `activate: false` to save a brief without this change. Project recall shows the active brief or a notice when it has gone stale.

```markdown
---
id: auth-system-redesign
title: Auth System Redesign
status: active
created: 2026-02-10T10:00:00.000Z
updated: 2026-02-14T14:30:00.000Z
tags: [auth, architecture, security]
---

## Goal

Redesign auth around durable refresh-token sessions.

## Why Now

Timeout bugs and session drift keep burning time across sessions.

## Constraints

- Keep one-release compatibility for existing auth clients
- Do not break admin SSO

## Success Criteria

- Recall and checkpoint evidence line up with the new auth direction
- Standup reports stay consistent with the brief and recent checkpoints

## References

- docs/plans/2026-02-14-auth-system-redesign.md
```

**Saved to:** `{project}/.memories/briefs/auth-system-redesign.md`

---

## Skills

Goldfish ships 9 skills. The table uses short names. Claude Code plugin skills use a prefix, such as `/goldfish:recall`. In Codex, use the skill picker or type `$` and select the Goldfish skill. Other clients may use slash commands or load skills by description.

| Skill | What It Does |
|-------|-------------|
| `/brief` | Create and manage durable strategic briefs |
| `/brief-status` | Assess progress against the active brief |
| `/checkpoint` | Save a checkpoint with rich description and tags |
| `/handoff` | Produce a structured session-resumption summary for a returning or different agent |
| `/recall` | Restore context from recent checkpoints and the active brief |
| `/report-issue` | File a GitHub issue against Goldfish with versions and recent server errors, after you approve the text |
| `/review` | Find quiet projects, open commitments and work that diverges from the brief |
| `/standup` | Generate a cross-project standup report |
| `/today` | Pick up to three priorities and identify follow-ups across projects |

`skills/` is the canonical source. `.agents/skills/` is a checked-in mirror for clients that scan repo-local skills.

---

## Storage Format

Markdown in `.memories/` is the source of truth. Goldfish writes no derived state to disk. Small in-memory caches reuse parsed checkpoints and search indexes only while source directory fingerprints match; no cache or index is persisted.

Because every checkpoint and brief is plain markdown with YAML frontmatter, `.memories/` also works with generic markdown-database tools. For example, open your project in [Obsidian](https://obsidian.md) and point a [Base](https://help.obsidian.md/bases) at `.memories/` to browse checkpoints as a sortable, filterable table — no Goldfish code involved.

### Project-Level Storage

```
your-project/
  .memories/
    2026-02-13/
      091500_a1b2.md          # Individual checkpoint (YAML frontmatter + markdown)
      143022_c3d4.md
    2026-02-14/
      101530_e5f6.md
    razorback-review.md       # Ordinary report; Goldfish recall does not index this root-level file
    briefs/
      auth-system-redesign.md  # Brief (YAML frontmatter + markdown body)
      api-v2-migration.md
    .active-brief              # Contains the active brief ID
```

Legacy `.memories/plans/` and `.active-plan` paths are still read so older repos keep working, but new writes land in the brief paths above.

Goldfish recall searches checkpoints in date-named directories and the active brief. A Markdown file without front matter in a date directory is read as plain text, and recall names files that it cannot read. It does not index arbitrary Markdown files at the `.memories/` root. Another tool can keep a detailed report at `.memories/razorback-review.md` and save a normal checkpoint that points to it:

```js
checkpoint({
  workspace: "/absolute/path/to/project",
  description: "## What\nRazorback review completed; full report: `.memories/razorback-review.md`.\n\n## Why\nThe findings need follow-up.\n\n## How\nThe report contains the supporting evidence.\n\n## Impact\nThe pointer makes the handoff searchable.",
  next: "Read `.memories/razorback-review.md` and address its findings."
})
```

The explicit `workspace` is the project root. The checkpoint's description and `next` field make the report discoverable through normal recall while the detailed report remains an ordinary file.

### Checkpoint File Format

```markdown
---
id: checkpoint_a1b2c3d4
timestamp: 2026-02-14T14:30:22.000Z
tags:
  - bug-fix
  - auth
git:
  branch: fix/jwt-timeout
  commit: abc1234
  files:
    - src/auth/jwt.ts
    - tests/auth.test.ts
actor:
  harness: claude-code
  model: claude-opus-4
  session: 7f3a2c
  user: murphy
  git_user: Murphy
  git_email: murphy@example.com
summary: Fixed JWT timeout bug with refresh token rotation
---

Fixed JWT validation bug where expired tokens were accepted. Root cause
was inverted expiry check in validateToken(). Added test coverage for
the edge case and verified the fix prevents token reuse attacks.
```

Git context comes from the `workspace` path of the call. When you work in a git worktree, pass the worktree path: the checkpoint lands in that worktree's `.memories/` and records the worktree branch. Older checkpoints may carry a `git.worktree` field; new saves do not write it. Recall in one checkout prints one line when a sibling worktree holds checkpoints that this checkout does not have. To read them, pass that worktree path as `workspace`.

`actor` records who and what saved the checkpoint, observed by the server itself — never from tool arguments. `GOLDFISH_HARNESS`, `GOLDFISH_MODEL`, and `GOLDFISH_SESSION` env vars beat MCP-observed values; `user` is the OS username; `git_user` and `git_email` come from `git config` in the workspace. Fields that cannot be observed are omitted, and the block disappears entirely when nothing is observable.

### Cross-Project Registry

```
~/.goldfish/
  registry.json              # Auto-populated list of projects using Goldfish
```

The registry tracks which projects have `.memories/` directories. It is populated automatically on checkpoint save and used by cross-project recall for standup reports.

---

## Cross-Project Features

### Standup Reports

Standup reports are built from briefs and checkpoints, not `docs/plans/`.

Start the day with `/today`. It suggests up to three actions and separates work that depends on someone else.
Use `/review` each week to check for missed promises and changes in direction. Ask for another inactivity threshold if needed.

Both skills check projects with saved checkpoints across the registry, even outside the last week.
They also check the current project and any project paths you supply.
Give an absolute path for a project with only a brief. A brief alone does not register a project.
These reports use saved evidence. They cannot confirm that an old request is still open.

The `/standup` skill aggregates work across all registered projects:

```
## Standup -- February 14, 2026

### goldfish
- Brief says the current push is cross-client portability for Goldfish
- Checkpoints show roots support landed and repo-local skill mirroring landed

> **Next:** Finish client docs and keep standup scoped to memory evidence

### api-gateway
- Fixed rate limiter race condition in Redis cluster mode

> **Blocked:** Waiting on DevOps for staging Redis cluster provisioning
```

Cross-project recall uses `~/.goldfish/registry.json` to discover projects, then reads each project's `.memories/` directory.

Each registered worktree is a separate workspace. A committed checkpoint that several worktrees or clones share appears once in cross-project recall. The project that registered first keeps it, and the other copies do not count in the workspace summaries. Two checkpoints are the same when both the id and the timestamp match.

A whole-corpus cross-project search keeps its index in memory and drops it after five idle minutes. When a new project registers, Goldfish removes registry entries whose project folder no longer exists.

---

## Local usage statistics

Run `bun run usage` from the Goldfish checkout. It reads the last seven UTC calendar days from `~/.goldfish/logs`.
Set `GOLDFISH_HOME` to read another Goldfish home. The report groups entries by agent and model.

| Column | What it counts |
| --- | --- |
| listed | Server instances that received their first tool list request in this window |
| used | Server instances that received their first tool call, including failed calls |
| recall, checkpoint, brief | Successful calls to each tool |
| next | Successful checkpoint calls with a nonblank `next` field |
| errors | Failed calls |

A client can reuse a server across sessions, reconnect, or call a tool without listing it.
These counts cannot measure the percentage of conversations that use Goldfish.
Use transcript samples for that question. A completed task may need no next step.

The server groups known client names into agent families. `GOLDFISH_HARNESS` overrides the client name.
Only set `GOLDFISH_MODEL` if the server uses one known model. Missing labels appear as `unknown`.
Use a public model name. Never put user or project details in it.

The server records timing and usage locally. It sends no statistics to a remote service.
New usage lines omit prompts, arguments, results, paths, raw error messages and session IDs.
Old logs may contain paths. The report skips older formats. Log cleanup runs at server startup.
Set `GOLDFISH_USAGE=off` before starting the server to keep only basic diagnostic logging.
Log levels above `info` omit success and discovery counts. Restart older servers to collect the new fields.

## Architecture Decisions

Goldfish has evolved through several storage and search designs.

1. **Original Goldfish (TypeScript)** -- Good concepts, critical bugs: race conditions, date handling
2. **Tusk (Bun + SQLite)** -- Fixed bugs, added complexity, hook spam disaster
3. **.NET rewrite** -- Over-engineered, never finished
4. **Goldfish 4.0 (Bun + Markdown)** -- Radical simplicity, centralized `~/.goldfish/` storage, proved the markdown-only approach
5. **Goldfish 5.x-6.x** -- Claude Code plugin, project-local `.memories/`, hybrid semantic recall, consolidation, hooks
6. **Goldfish 7.0** -- Subtract sprint: removed hooks, semantic stack, consolidation, and the plan tool; settled on Orama BM25 over markdown and brief-first storage

Foundational decisions (load-bearing since v5):

| Decision | Rationale |
|----------|-----------|
| Markdown storage, no database | Human-readable, git-friendly, transparent |
| Project-local `.memories/` | Git-committable, travels with the codebase |
| Individual checkpoint files | No merge conflicts, no corruption from concurrent writes |
| Atomic file operations | Write-to-temp then rename prevents corruption on crash |
| UTC timestamps everywhere | No timezone bugs (learned the hard way in v1) |
| Quality-focused behavioral language | Directive about checkpoint quality, restrained about frequency |
| Evidence-based features only | Complexity is added only when real usage demands it |

What v7 subtracted, and why:

| Decision | Rationale |
|----------|-----------|
| Orama BM25 over hybrid fuse + embeddings | LLM-issued queries are well-formed; relevance ranking matters more than typo tolerance, and BM25 is a fraction of the runtime weight |
| No hooks *(reversed in 7.5, narrowly)* | The spam came from recurring hooks, and those stay banned. When harness changes capped server instructions at 2k and deferred tool descriptions out of sight, a SessionStart-only static hook became the fix, not the disease — see `docs/agent-portability.md` |
| No consolidation | Token math was net-negative; reading consolidated digests cost more than reading checkpoints directly |
| Briefs replace plans | Harnesses own session execution planning; Goldfish owns durable strategic context that outlasts a session |
| 3 tools, not more | Checkpoint, recall, brief cover all use cases without bloat |
| Skills over slash commands | Plugin-native, no manual `bun setup` step |

---

## Repository Structure

```
goldfish/
  .agents/
    skills/               # Repo-local skill mirror for Codex/OpenCode/Antigravity
  .claude-plugin/
    plugin.json           # Claude Code plugin manifest
  .codex-plugin/
    plugin.json           # Codex plugin manifest (tools + skills + hooks)
  .mcp.json               # Canonical Codex MCP server map
  .cursor-plugin/
    plugin.json           # Native Cursor plugin manifest
  mcp.json                # Cursor stdio MCP server map
  hooks/
    goldfish-hooks.json   # SessionStart hook map, shared by both manifests
    session-start.ts      # Prints the session guidance to stdout
    cursor-hooks.json     # Native Cursor sessionStart hook map
    cursor-session-start.ts # Prints Cursor additional_context JSON
  skills/
    brief/SKILL.md        # Canonical brief skill
    brief-status/SKILL.md # Canonical brief-status skill
    checkpoint/SKILL.md   # Canonical checkpoint skill
    handoff/SKILL.md      # Canonical handoff skill
    recall/SKILL.md       # Canonical recall skill
    report-issue/SKILL.md # Canonical report-issue skill
    review/SKILL.md       # Portfolio review
    standup/SKILL.md      # Canonical standup skill
    today/SKILL.md        # Daily priorities
  src/
    server.ts             # MCP server entry point
    tools.ts              # Tool definitions (checkpoint, recall, brief)
    instructions.ts       # Server behavioral instructions
    types.ts              # TypeScript interfaces
    checkpoints.ts        # Checkpoint storage and retrieval
    briefs.ts             # Brief storage and activation
    recall.ts             # Recall aggregation across date ranges and workspaces
    resume.ts             # Checkpoint order for resume recall
    worktrees.ts          # Hint about checkpoints in sibling worktrees
    open-next.ts          # Open next step named after a save
    ranking.ts            # Orama BM25 search ranking
    digests.ts            # Compact retrieval/search digests
    file-io.ts            # Atomic write helpers
    logger.ts             # File-based logging
    registry.ts           # Cross-project registry (~/.goldfish/registry.json)
    workspace.ts          # Workspace detection and normalization
    git.ts                # Git context capture
    lock.ts               # File locking for concurrent writes
    summary.ts            # Auto-summary generation
    emoji.ts              # Emoji utilities
    handlers/             # Tool handler implementations (checkpoint, recall, brief)
  tests/                  # Test files
```

---

## Development

**This is a TDD project. Tests are written before implementation. No exceptions.**

```bash
# Run all tests
bun test

# Watch mode (recommended during development)
bun test --watch

# Run a specific test file
bun test tests/checkpoints.test.ts

# Run with coverage
bun test --coverage

# Type check
bun run typecheck
```

### Stats

- **Storage:** markdown source of truth in `.memories/`; cross-project registry at `~/.goldfish/registry.json`
- **Runtime dependencies:** `@modelcontextprotocol/server`, `@orama/orama`, `yaml`
- **Protocol-test dependency:** `@modelcontextprotocol/client`

### TDD Workflow

1. Write test first (watch it fail)
2. Implement minimum code to pass
3. Refactor if needed (keep tests green)
4. Commit test + implementation together

See `CONTRIBUTING.md` for detailed development patterns.

---

## Performance

| Operation | Target | Actual |
|-----------|--------|--------|
| Checkpoint save | < 50ms | ~10ms |
| Recall (7 days, single project) | < 100ms | ~30ms |
| Recall (7 days, all projects) | < 500ms | ~150ms |
| BM25 search (100 checkpoints) | < 50ms | ~15ms |

Benchmarked on Apple Silicon (M-series).

---

## Troubleshooting

### Plugin not loading

1. **Claude Code:** verify the plugin is installed with `claude plugin list`
2. Ensure Bun is installed and available in your PATH
3. Restart Claude Code (plugins load at startup)
4. **Codex:** run `codex plugin list`, review `/hooks` and trust Goldfish's SessionStart hook, then start a new thread
5. **Cursor:** verify Goldfish under **Customize**; restart Cursor or run **Developer: Reload Window** after changing the local plugin copy

### Cursor writes are refused

If Goldfish refuses a Cursor write because no workspace is bound, pass the conversation's host-native absolute project root as `workspace` on the call. For a project-level server, add the `type: "stdio"` entry with the absolute Bun server path and `GOLDFISH_WORKSPACE: "${workspaceFolder}"` to the project `.cursor/mcp.json`, then reload the window. Registry and parent-walk candidates are suggestions only and never authorize writes.

### Checkpoints not saving

1. Check that `.memories/` is writable in your project directory
2. From a local Goldfish checkout, run `bun run src/server.ts` to check for startup errors. Stop it with Ctrl+C.
3. Check the workspace path in the [installation test](#verify-the-installation).

### Recall returns nothing

1. Checkpoints are per-project: each project has its own `.memories/` directory
2. Default recall returns last 5 checkpoints regardless of age -- try `recall({ workspace: "/absolute/path/to/project", days: 7 })` for date-windowed history
3. Verify checkpoints exist: `ls .memories/` in your project root

### Cross-project recall is empty

1. The registry at `~/.goldfish/registry.json` must have entries
2. Projects are auto-registered on first checkpoint save
3. Check that listed projects still have `.memories/` directories

### Session-start guidance not appearing

1. The hook fires only in sessions started **after** the plugin was installed or updated -- start a new session
2. **Claude Code:** check `/hooks` for Goldfish's SessionStart entry; verify the plugin is enabled (`claude plugin list`)
3. **Codex:** plugin hooks stay silent until trusted -- run `/hooks`, review and trust the Goldfish SessionStart hook, then start a new thread
4. **Cursor:** verify the native `sessionStart` hook under **Customize**, then restart or run **Developer: Reload Window** and start a new conversation
5. The hook runs `bun`, so Bun must be on your PATH (already true if the MCP tools work)

---

## Documentation

| File | Audience | Content |
|------|----------|---------|
| `README.md` | Users | This file -- overview, installation, usage |
| `CLAUDE.md` | AI agents (developing Goldfish) | TDD rules, architecture, coding patterns |
| `CONTRIBUTING.md` | Contributors | Detailed development guide |
| `docs/IMPLEMENTATION.md` | Contributors | Technical specification |
| `docs/agent-portability.md` | Contributors | Per-harness support tiers, deliberate non-support, drift guards |

---

## License

MIT
