---
name: checkpoint
description: Saves a structured Goldfish checkpoint. Use when asked to save a handoff, or when a consequential decision, a surprising failure, or unfinished work must survive the session. For handoffs, record the first action in the next field of the receiving project.
argument-hint: "[summary of decision, failure, or next step]"
---

# Checkpoint — Save Developer Memory

For a warranted save, call the Goldfish checkpoint tool. Confirm the returned workspace and file before reporting success.

## Workspace binding

Pass the conversation's host-native absolute project root as `workspace` on every current-project call (omission works only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree.

## When to Checkpoint

Checkpoint when a future session will need what you know now:

- **Consequential decision** — an architecture, tradeoff, or approach choice that future sessions must follow. Record the option you rejected and why.
- **Surprising failure** — a root cause, blocker, or discovery that cost real investigation. Record the evidence.
- **Unfinished work** — a stopping point, a task switch, or context compaction ahead while work remains. Record the next step in `next`.

A project decision or verdict needs a checkpoint even when no file changed. Other agents cannot read your private memory notes.

A routine edit or commit needs no checkpoint; git already records it. When a checkpoint is warranted and a commit follows, write the checkpoint BEFORE the commit so the checkpoint file rides along in it.

For a handoff across projects, check the receiving project's absolute path and permission to write there.
Save only the context that belongs there. Put the first concrete action in `next`.
If the destination is unclear or you lack permission, give the user a handoff without writing to another project.

Set `next` whenever work continues: it is the field a resuming session uses most. Space out checkpoints so each one captures a distinct piece of progress — one per logical milestone is the right cadence.

## How to Write Good Descriptions

Your description becomes the **markdown body** of a `.md` file. Format it with structure — headers, bullet points, bold, code spans.

### The WHAT/WHY/HOW/IMPACT Formula

```
checkpoint({
  workspace: "/absolute/path/to/project",
  description: "## Implemented JWT refresh token rotation\n\nThe existing single-token approach was vulnerable to token theft.\n\n- **Approach:** Rotate tokens on each use, limiting the attack window\n- **Added:** `RefreshTokenStore` with atomic file writes and 7-day expiry\n- **Tests:** All 12 auth tests passing\n- **Impact:** Unblocks the session management PR",
  tags: ["feature", "auth", "security", "jwt", "refresh-token", "token-rotation", "session-management"]
})
```

### Good vs Bad

**GOOD (structured markdown):**
```
## Fixed race condition in checkpoint writes

Concurrent saves could corrupt a checkpoint file.

- **Root cause:** Non-atomic write pattern
- **Fix:** Switched to write-tmp-then-rename with file locking
- **Verified:** Reproduced with parallel test, confirmed fix
```

**BAD (no structure):** "Fixed race condition in checkpoint file writes where concurrent saves could corrupt a checkpoint file. Root cause was non-atomic write pattern."

**BAD (no context):** "Fixed file writing bug"

## Long Descriptions — Use description_file

Large inline descriptions can break the tool call before Goldfish runs. Unescaped `\` from Windows paths and real newlines corrupt the tool-call JSON, and the host rejects it.

- Keep the inline `description` under ~2KB.
- For a longer writeup, write the markdown to a file inside the selected workspace and pass `description_file` instead of `description`. Pass exactly one of the two. Absolute paths work only when the resolved file is inside the workspace; traversal and symlink targets outside it are rejected.
- If the source writeup is outside the workspace, copy the intended content into a workspace draft first. Goldfish does not copy external files for you.
- Draft under `.memories/` (for example `.memories/draft.md`) — that directory is excluded from the captured changed-files list.
- Delete the draft after the checkpoint saves. Goldfish does not delete it.
- Use `/` path separators, even on Windows. Do not draft in `/tmp` on Windows — Git Bash `/tmp` is invisible to native Windows tools.

## Structured Fields

Use `type` to classify your checkpoint for better searchability:

- `type: "decision"` → include `decision` + `alternatives`
- `type: "incident"` → include `context` + `evidence`
- `type: "learning"` → include `impact`

All types benefit from `symbols`, `next`, `impact`, and `unknowns` (open questions/risks surfaced by `/handoff` and `recall({ workspace: "/absolute/path/to/project", resume: true })`).

When a decision replaces an earlier one, include its verified checkpoint ID in `supersedes: ["checkpoint_5e18d7d3"]`.
List only records this checkpoint replaces in the same project. Explain why the decision changed.
The reply to a save can name an open next step. If your work finished it, pass that ID in `supersedes` in your next save. Do not edit the old file.
If a task still needs approval, preserve that condition in `next`.

Populate `symbols` with the key functions, classes, or modules you touched (e.g. `["resolveWorkspace", "resolveActiveBrief"]`). Intent-blame recall can filter on them later with `recall({ workspace: "/absolute/path/to/project", symbol: "resolveWorkspace" })`.

## Tags — Think About Future Search

Recall search (BM25 ranking) indexes tags. Combine 1–2 category tags (`feature`, `bug-fix`, `refactor`, `decision`, `blocked`, area) with 3–5 concept/synonym tags representing terms a future search might use that do not appear verbatim in the prose.

Example (payment webhook retry logic):
- BAD: `["bug-fix", "payments"]`
- GOOD: `["bug-fix", "payments", "retry", "resilience", "webhooks", "idempotency"]`

## What Gets Captured Automatically

You don't need to include these — Goldfish captures them:
- **Git branch** — current branch name
- **Git commit** — current HEAD short hash
- **Changed files** — files modified since last commit (`.memories/` excluded)
- **Timestamp** — UTC, always

`git.files` reflects the working tree at checkpoint time. When a commit follows, **checkpoint first** so captured paths match what you just changed; committed-only changes are not in the diff snapshot.

Focus your description on the MEANING, not the mechanics.
