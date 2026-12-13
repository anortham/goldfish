---
name: standup
description: Builds a short done, next, and blocked report from Goldfish briefs and checkpoints across projects. Use when the user asks for a standup, daily update, progress summary, or cross-project report
argument-hint: "[today | 3d | 1w]"
---

# Standup

## Workspace binding

Pass the conversation's host-native absolute project root as `workspace` on every current-project call (omission works only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree.

## Core Split

- Goldfish brief explains the direction
- Checkpoints show what happened
- Standup ties the two together across projects

## Timeframe

Default to the last 24 hours (`days: 1`). Use `since` for a duration such as `3d` or `1w`.
For a calendar period such as yesterday, convert the user's local boundaries to UTC timestamps for `from` and `to`.

## Workflow

1. Recall cross-project activity over the requested timeframe:

```ts
recall({ workspace: "all", days: 1, limit: 25 })
recall({ workspace: "all", since: "1w", limit: 25 })
```

2. Read every page before grouping work. Keep the same filters and set `offset` to the number of checkpoints already shown.
   For example, after 25 of 32 records, request `offset: 25`. Stop when you reach the total.
   If a page fails or returns no records before the total, report the gap.
3. For active projects returned in the window, fetch their current direction in parallel using `recall({ workspace: "/absolute/path/to/project", limit: 0 })`.
4. Group related work. Keep each project's blockers, including those on older pages.
5. Report done, next, and blocked. Exclude superseded actions from next steps.

## Reporting Rules

- Lead with impact, not motion.
- Group noisy checkpoint clusters into one accomplishment.
- Call out blockers plainly.
- Mention drift when work does not line up with the brief.
- If no brief exists, say so and rely on checkpoints.

## Format

For multiple projects, group by project.

For one project, use:

- `Done`
- `Next`
- `Blocked`

Keep it short enough to read in one pass.
