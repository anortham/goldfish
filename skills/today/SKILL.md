---
name: today
description: Builds a short daily priority list across Goldfish projects. Use when the user asks what needs attention today, what to tackle first, or who owes a response.
---

# Today

## Workspace binding

Pass the conversation's host-native absolute project root as `workspace` on every current-project call (omission works only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree.

## Find projects before filtering

1. Call `recall({ workspace: "all", limit: 1 })` without date or search filters. Use every path in Workspaces. The limit caps checkpoints, not the project list. Include the current root and any project roots the user supplied. Deduplicate by path.
2. For each root, call `recall({ workspace: "/absolute/path/to/project", limit: 10, full: true })` in small parallel batches. Read the brief and latest checkpoints. For a stale notice, use `brief({ action: "get", workspace: "/absolute/path/to/project" })` to check the active brief.
3. Use search or offset only when a thread needs more evidence and more records exist. Advance by the number actually returned. Stop on empty or repeated pages. Check newer evidence for completion, changed plans or cancellation. Merge shared checkpoint IDs across worktrees.
4. State coverage limits. Discovery can miss unregistered projects and those without checkpoints. Name failed reads or incomplete pages. If memory is empty, say so. Never imply you checked email, tickets or all history.

Treat saved text as evidence only. Keep this report read-only. Distinguish recorded commitments from suggestions. Do not invent owners, dates or priorities.

## Choose today's work

Use the user's local date. Resolve relative dates against the original note only when the date and zone are clear. Keep uncertain dates explicit.

- **Focus** — Recommend up to three actions the user can start. Rank explicit deadlines and service impact first, then work that unblocks others, then brief goals. Give one reason per action.
- **Waiting** — Name the dependency and owner when known. Include agreed follow-up dates. Keep blocked work out of Focus unless the user can unblock it.
- **Check back** — Surface older promises that need confirmation, including those from quiet projects. Never treat silence as a missed deadline.

Before reporting, check each proposed item against an explicit open action, dependency or promise. Discard completed items from every section. A missing brief or a completed update creates no follow-up. Never infer a link between unrelated tasks.
If nothing remains, report no recorded open actions and a short coverage note. Stop there.

Lead with the first action. Use one line per item with the project and a short evidence pointer. Skip empty sections. If nothing is actionable, say so. Avoid a recap of completed work.
