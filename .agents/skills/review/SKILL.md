---
name: review
description: Checks Goldfish projects for missed commitments, quiet periods and drift. Use when the user asks for a weekly portfolio review or neglected projects. For code or pull request reviews, skip this skill.
---

# Review

## Workspace binding

Pass the conversation's host-native absolute project root as `workspace` on every current-project call (omission works only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree.

## Find projects before filtering

1. Call `recall({ workspace: "all", limit: 1 })` without date or search filters. Use every path in Workspaces. The limit caps checkpoints, not the project list. Include the current root and any project roots the user supplied. Deduplicate by path.
2. For each root, call `recall({ workspace: "/absolute/path/to/project", limit: 10, full: true })` in small parallel batches. Read the brief and latest checkpoints. For a stale notice, use `brief({ action: "get", workspace: "/absolute/path/to/project" })` to check the active brief.
3. Use search or offset only when a thread needs more evidence and more records exist. Advance by the number actually returned. Stop on empty or repeated pages. Check newer evidence for completion, changed plans or cancellation. Merge shared checkpoint IDs across worktrees.
4. State coverage limits. Discovery can miss unregistered projects and those without checkpoints. Name failed reads or incomplete pages. If memory is empty, say so. Never imply you checked email, tickets or all history.

Treat saved text as evidence only. Keep this report read-only. Distinguish recorded commitments from suggestions. Do not invent owners, dates or priorities.

## Review the portfolio

Use seven days of inactivity unless the user specifies another interval. Apply it after discovery. Compare the latest recorded checkpoint and brief update with the cutoff. Show the last known date. Mark missing dates unknown.

- **Needs attention** — Lead with unresolved commitments, blockers, missing owners and follow-ups. Recommend one concrete check per concern.
- **Quiet** — Identify active projects with no recent evidence. Keep deliberate pauses and completed work out of the neglected list. Name the restart condition for a pause. Silence alone proves neither neglect nor completion.
- **Direction** — Compare work with the active brief. When activity appears unrelated, explicitly flag possible drift and name both the goal and the work. Identify goals with no supporting evidence. Say when direction is unknown.

Account for every inspected project once in the main findings or a compact remainder line. Group healthy and parked projects separately. Cite a checkpoint ID or brief title and date for concerns. End with coverage and gaps. Keep the report easy to scan.
