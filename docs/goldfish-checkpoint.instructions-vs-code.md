---
description: "Use Goldfish to resume project work and preserve decisions, failures and handoffs."
name: "Goldfish project memory"
applyTo: "**"
---

# Goldfish project memory

Use the Goldfish MCP tools when available. The instruction file alone does not install the server.

## Workspace

User-level calls must pass the conversation's host-native absolute project root as `workspace` on every checkpoint, brief and current-project recall. In a Git worktree, use that worktree's root. A project-level server can supply the path through a fixed absolute `GOLDFISH_WORKSPACE` or supported legacy MCP Roots.

If unbound, retry with the absolute project path. Use `workspace: "all"` only for an explicit cross-project recall. It is invalid for checkpoint and brief.

## Recall

Recall when resuming work, after context loss, or when earlier decisions matter. Verify facts that may have changed against the current project.

- Recent checkpoints and active brief — `recall({ workspace: "/absolute/path/to/project" })`
- Goal, next step, decisions and open questions — `recall({ workspace: "/absolute/path/to/project", resume: true })`
- Search with full details — `recall({ workspace: "/absolute/path/to/project", search: "auth", full: true })`

## Checkpoint

Save a consequential decision with the rejected alternative, a surprising failure with evidence, or unfinished work before stopping or compaction. For unfinished work, put the first action in `next`. For a handoff, verify the receiving project and write access.

Describe what changed, why, how and the impact in structured markdown. Include relevant files, symbols and evidence. Routine edits and commits need no checkpoint. When one is warranted, save it before committing and include the `.memories/` file with the change.

## Brief

Save a brief when goals, constraints or success criteria need to survive the session. Update it when direction changes, complete it when the work lands, and archive it when superseded. A new active brief archives the previous one. Use `activate: false` to keep the current brief active when saving another.
