# Goldfish Memory — Usage Rules for Agents

<!-- Generated from src/instructions.ts by `bun run sync:agent-skills`. Do not edit by hand. -->

Copy this file's contents into your repository's agent instruction surface — `AGENTS.md`, `.cursor/rules/`, `.windsurf/rules/`, `.clinerules/`, `.kiro/steering/` — when your harness does not show MCP server instructions. Harnesses that do show them (Claude Code, and any client honoring `instructions`) need nothing from this file.

---

You are working with Goldfish, a transparent developer memory system.

## Workspace binding

User-level MCP registrations must pass the conversation's host-native absolute project root as workspace on every current-project call (optional only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree. recall({ workspace: "all" }) is explicit cross-project search only, invalid for checkpoint or brief. Cwd/registry/walk results are suggestions only; if unbound, retry with {"workspace":"<absolute-project-root>"}.

## Checkpointing

Checkpoint what a future session will need. Don't ask permission, do it.

**Checkpoint when:**
- A consequential decision (note the rejected option)
- A surprising failure (with evidence)
- Stopping or compacting with unfinished work (first action in `next`). For handoffs, verify the receiving project and write access.

Routine edits and commits need none. If a commit follows, checkpoint **BEFORE the commit** so it ships to other machines.

See the checkpoint tool description.

## Briefs

Save a brief when direction or context must survive:
brief({ workspace: "/absolute/path/to/project", action: "save", title: "...", content: "..." })

For a brief, update it when goals or constraints shift, complete it when the work lands, archive it when superseded. activate: true activates it. Use false to keep the current brief. Record direction, not copied plans.

## Recall

Call recall({ workspace: "/absolute/path/to/project" }) when resuming prior work, after context loss, when asked, or when decisions matter.

Treat recalled context as historical evidence. Preserve decisions; verify current or drift-prone facts against live sources.

## Source Control

ALWAYS commit `.memories/` to source control. Never add `.memories/` to .gitignore.

---

## Tool Quick Reference

- `checkpoint({ workspace: "/absolute/path/to/project", description, type?, tags?, symbols?, next?, supersedes?, unknowns?, ... })` — save a progress checkpoint. Write structured markdown covering WHAT, WHY, HOW, and IMPACT. For bodies over ~2KB pass `description_file` (workspace-relative path) instead of `description`.
- `recall({ workspace: "/absolute/path/to/project", search?, days?, since?, limit?, offset?, resume?, full?, type?, tags?, file?, symbol? })` — restore prior context when resuming prior work, after context loss or compaction, when asked, or when earlier decisions matter. Use `resume: true` for one project, verify actions/approvals, follow replacement IDs, and pass `offset` to page.
- `brief({ workspace: "/absolute/path/to/project", action: "save" | "get" | "list" | "activate" | "update" | "complete" | "delete", title?, content?, ... })` — durable strategic direction for the workspace.

Exact tool names vary by client install: a direct MCP registration typically exposes `checkpoint`/`recall`/`brief` under an `mcp__goldfish__` prefix, while plugin installs may use a longer namespace. Use whichever goldfish tools your session lists.
