---
name: brief-status
description: Reports progress against the active Goldfish brief, with checkpoints and docs/plans as evidence. Use when the user asks for progress against current project direction, wants a status check on the active brief, or needs evidence-backed assessment across briefs, checkpoints, and docs/plans
argument-hint: "[brief-id]"
---

# Brief Status

## Workspace binding

Pass the conversation's host-native absolute project root as `workspace` on every current-project call (omission works only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree.

## Core Split

Assess status from three sources:

- Goldfish brief = strategic direction
- `docs/plans/` = execution detail
- Checkpoints = evidence

## Workflow

### 1. Load the active brief and recent evidence in one call

```ts
recall({ workspace: "/absolute/path/to/project", days: 7, limit: 20 })
```

Single-workspace `recall` returns both the active brief (or a stale notice) and recent checkpoints together—no separate brief-only call is needed.

- If the user asks about a specific non-active brief, or a stale notice hid the brief body, fetch it with `brief({ action: "get", id: "brief-id", workspace: "/absolute/path/to/project" })`.
- If the brief spans more than 7 days or work is interleaved across efforts, filter by `briefId` (using the `ID:` shown on the brief). If output indicates more records, continue with `offset`.
- Keep the initial pass compact; only call `recall` with `full: true` for specific checkpoints (for example via `search: "<checkpoint_id>"`) when you need file lists or detailed evidence.

### 2. Read `docs/plans/` when execution detail matters

Use project plan docs to understand implementation sequencing, task lists, and status headers. Do not trust the status header blindly. Verify it against checkpoints.

## What To Report

- Which brief goals have checkpoint evidence
- Which goals are active but unfinished
- Which goals have no recent evidence
- Whether `docs/plans/` execution detail matches the brief
- Drift, blockers, and unplanned work

## Report Shape

Use short sections:

- `Direction` for the active brief
- `Evidence` for completed and active work
- `Drift` for work that does not map back to the brief
- `Next` for likely immediate follow-up

Be direct. If the brief is stale, say so. If the implementation work has drifted away from the brief, say so.

## Rules

- Do not fabricate progress.
- Checkpoints beat status headers.
- `docs/plans/` can explain how the team is executing, but the brief explains why.
- If no brief exists, say that and assess status from checkpoints plus `docs/plans/`.
