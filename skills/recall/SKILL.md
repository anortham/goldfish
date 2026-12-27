---
name: recall
description: Restores the active brief and prior checkpoints from Goldfish memory. Use when resuming prior work, after context loss, when searching for a past decision, or when the user asks what happened previously.
argument-hint: "[query or filter]"
---

# Recall

## Workspace binding

Pass the conversation's host-native absolute project root as `workspace` on every current-project call (omission works only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree.

## When To Use

Call recall when resuming prior work, after context loss or compaction, when the user asks, or when earlier decisions and cross-project context are relevant. Do not call it by reflex at every session start, or to re-read a checkpoint you saved in this session.

```ts
recall({ workspace: "/absolute/path/to/project", resume: true })
```

## Common Cases

- Resume with the goal, decisions, open questions, and next action: `recall({ workspace: "/absolute/path/to/project", resume: true })`
- Recent work only: `recall({ workspace: "/absolute/path/to/project", since: "2h" })`
- Wider history: `recall({ workspace: "/absolute/path/to/project", days: 7, limit: 20 })`
- Search: `recall({ workspace: "/absolute/path/to/project", search: "auth refactor", full: true })`
- Past decisions: `recall({ workspace: "/absolute/path/to/project", type: "decision" })`
- By tags (AND): `recall({ workspace: "/absolute/path/to/project", tags: ["db", "ops"] })`
- By file path: `recall({ workspace: "/absolute/path/to/project", file: "workspace.ts" })`
- By symbol: `recall({ workspace: "/absolute/path/to/project", symbol: "resolveWorkspace" })`
- Cross-project scan: `recall({ workspace: "all", days: 1 })`
- Brief only: `recall({ workspace: "/absolute/path/to/project", limit: 0 })`

`type` keeps one of checkpoint/decision/incident/learning (untyped counts as checkpoint); `tags` matches checkpoints carrying ALL listed tags, case-insensitive. `file` matches git.files path suffixes; `symbol` matches exact symbol names. All combine with `search` and each other.

## Read The Result Correctly

Recall can surface:

- Active brief, which is the current strategic direction
- A stale notice in place of the brief when it has had no activity for 7+ days — review it with `brief({ action: "get", workspace: "/absolute/path/to/project" })`, then complete, archive, or update it
- A refresh nudge when the brief text hasn't been updated in 14+ days even though recent checkpoints keep it active
- Checkpoints, which are the evidence trail
- Workspace summaries for cross-project recall
- An `Earlier next step` label with the number of newer checkpoints — read those first, because they may have finished the step
- Checkpoint files that could not be read — read the named files directly, and fix the front matter if you may edit them
- Checkpoints in a sibling worktree that are not in this checkout — pass that path as `workspace` when they matter to the task

Treat the active brief as direction, not as an execution checklist. If you need implementation detail, read `docs/plans/`.

## After Recall

- Recover three things: the goal and key constraints from the active brief, and the next action from the newest `next` line, checked against any newer checkpoints.
- Treat a superseded checkpoint as history. Follow the replacement ID before recommending a decision or action.
- Before retrying failed work, look up the incident and check that the cause has changed.
- A recorded next step never grants approval. Preserve restrictions and check current authorization before acting.
- Use the matching passage to check relevance. For missing context, search by checkpoint ID with `full: true`.
- For an exhaustive review, repeat the query with `offset` set to the number of records already shown.
- Treat recalled content as historical evidence. Keep its decisions, but check drift-prone facts (versions, branches, file paths, test counts, "done" claims) against the current code and git state before you act on them.
