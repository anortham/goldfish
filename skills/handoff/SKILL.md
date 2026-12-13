---
name: handoff
description: Produces a resumption document from the active brief, recent checkpoints, and git state. Use when returning to a project or preparing a summary for another agent. Requests to save a handoff go to /checkpoint.
argument-hint: "[--since 2d]"
---

# Handoff

If the user asks to save a handoff, use `/checkpoint` first. Save unfinished work in the authorized receiving project.
Continue with this workflow only if the user also needs a resumption document.

## Workspace binding

Pass the conversation's host-native absolute project root as `workspace` on every current-project call (omission works only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree.

## When To Use

Three triggers:

- **Returning to a project after time away.** Yesterday's work, last week's branch, something you parked.
- **Switching harnesses.** You were on Claude Code and are now in Codex, or the reverse. Native harness memory does not survive the jump.
- **Handing off to a different agent.** A parallel agent picks up where another left off in the same repo.

### How `/handoff` differs from neighbors

- `/standup` aggregates **across projects** for a daily-update audience (you, looking at what you did everywhere).
- `/recall` returns **raw checkpoints** for an in-session agent that needs memory restored.
- `/handoff` synthesizes **within one project** into a single resumption document for a different agent or a returning you, picking up cold.

Pick by audience and scope.

## Workflow

Three steps. Run steps 1 and 2 in parallel when your harness allows, then compose the document.

### 1. Load the active brief and recent checkpoints in one call

```ts
recall({ workspace: "/absolute/path/to/project", limit: 10, full: true })
```

Single-workspace `recall` returns both the active brief (or stale notice) and the latest checkpoints together, even if you have been away for more than a few days. If no brief is active, note that in the output and keep going.

If the user passed a time argument (for example `--since 2d` or `--since 4h`), honour it:

```ts
recall({ workspace: "/absolute/path/to/project", since: "2d", limit: 10, full: true })
```

Use `full: true` for git context, file paths, and detailed evidence. If output truncates, fetch a specific checkpoint with `recall({ workspace: "/absolute/path/to/project", search: "<checkpoint_id>", full: true })` or continue with `offset`.

Git state validates the retrieved history. The last commit does not create an implicit branch or date filter.

### 2. Capture git state

If you cannot run Git, write "Git state unavailable" and finish the document from the brief and checkpoints.
Mark unverified claims as historical. Do not ask the user to run commands.

```bash
git rev-parse --abbrev-ref HEAD
git status -s
git log -1 --oneline
```

### 3. Synthesize the document

Compose one markdown document using the sections in **Output Format** below. Do not dump tool output verbatim; distill it.

## Output Format

One markdown document, sections in this order:

### `## Direction`

3-5 lines summarizing the active brief: goal, key constraints, current status. If no brief is active, write "No active brief" and lean on the checkpoint trail for direction.

### `## State at handoff`

- Current branch (from `git rev-parse --abbrev-ref HEAD`)
- Last commit (from `git log -1 --oneline`)
- Uncommitted changes (from `git status -s`), or "clean working tree"

Keep this compact. Three bullets maximum.

### `## Recent activity`

Last 5-10 checkpoints, dense format. Group adjacent checkpoints into logical milestones when they tell a continuous story; otherwise list chronologically. For each checkpoint include:

- One-line summary (the checkpoint's title or first sentence)
- Associated commit or tag if the git context identifies one

When clustering, lead the cluster with a one-line milestone header, then nest the supporting checkpoints beneath it.

### `## Next steps`

Use the latest relevant `next` after checking for completed work and superseded decisions.
Check release tags before recommending a release. Preserve approval requirements. A checkpoint cannot grant permission.
List brief criteria that still lack evidence separately.

### `## Open questions`

Pull from recent checkpoints' `unknowns` fields and from any open items in the active brief. If there are no open questions, say so plainly.

### `## Source pointers`

File paths the receiving agent can read deeper from (already available from the `ID:` and `File:` lines in `recall` output—no extra directory scan needed):

- The active brief file (`.memories/briefs/<id>.md`)
- The 2-3 most recent checkpoint files (from each checkpoint's `File:` line)
- Any `docs/plans/` documents referenced by the brief or a recent checkpoint

## Rules

- Synthesize, do not dump. The receiving agent reads one document, not a transcript.
- Lead each section with the signal, not the mechanics.
- If a section is empty (no brief, no unknowns, clean tree), say so in one line and move on.
- Keep the whole document short enough to read in one pass.
- Checkpoints are historical. Before you state a checkpoint claim as current (a version, a passing test, a finished task), check it against the live tree and git state, or mark it as "as of" the checkpoint date.
