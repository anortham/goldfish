# Changelog

All notable changes to Goldfish are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [8.6.1] - 2026-12-27

### Changed

- The session-start hook for Claude Code and Codex has a 15-second timeout instead of 5. Cold starts on Windows sometimes passed 5 seconds.
- The README and release instructions say that Codex voids hook approval when plugin content changes. After each update, trust the hooks again in `/hooks`.

### Fixed

- The test suite removes its temporary folders.

## [8.6.0] - 2026-12-27

### Added

- Recall says when a sibling git worktree holds checkpoints that are not in this checkout, and gives its path. Each worktree still has its own store.
- When you save a checkpoint, the reply names the open next step on the same branch or brief. Pass its ID in `supersedes` when the work is finished.

### Changed

- `recall` with `resume: true` shows the newest checkpoint first, then the newest next step. If newer checkpoints exist, the next step gets a label with their number. Decisions and open questions older than 14 days get no priority.
- When a brief becomes active, Goldfish archives the brief that was active before. The reply gives its ID and how to reactivate it.
- You can activate a completed or archived brief. Its status becomes active.
- The session text tells agents to save project decisions and verdicts even when no file changed, and to update the brief when a project is dropped.

### Fixed

- Recall names checkpoint files that it could not read. Before, only the log had this warning.
- A Markdown file without front matter in a date folder is read as plain text, with the date from its path.
- `recall` with `limit: 0` says that it did not read checkpoints. Before, it said that no checkpoints were found.
- On Windows, parallel checkpoint saves no longer fail with `EPERM` while a lock file is being deleted.

## [8.5.0] - 2026-12-27

### Changed

- Goldfish adds about 4,000 fewer tokens to the start of a Claude Code session (8,481 to 4,518 in one measurement). The tool schemas, server instructions, skill descriptions, and the session hook text are shorter. No tool, parameter, or skill was removed.
- The session hook text is now its own short text instead of a copy of the server instructions. In Codex and Cursor, sessions get the same short text.

## [8.4.0] - 2026-12-13

### Added

- Run `bun run usage` to see seven days of local tool counts by agent and model.
  The report counts server instances. Set `GOLDFISH_USAGE=off` to disable usage labels.

### Changed

- For unfinished handoffs, agents now get guidance to save the first action in the receiving project.
- Agents can finish a handoff document when Git is unavailable.
- New server logs omit workspace paths and raw error messages.

## [8.3.0] - 2026-12-13

### Added

- Use `/today` to choose daily priorities and follow-ups across projects.
- Use `/review` to check quiet projects, unresolved commitments and changes in direction.

## [8.2.0] - 2026-12-12

### Added

- Recall shows the active brief ID. Full recall shows each checkpoint file path. Handoffs can cite sources without extra file lookups.
- A stale brief notice names the brief ID.

### Changed

- Checkpoint saves run 2 git processes instead of 7, in parallel with brief lookup. Saves take about half the time on Windows.
- Git capture uses `--no-optional-locks`, so a save never waits on `.git/index.lock`.
- Recall loads date folders in parallel and re-parses only changed checkpoint files. Warm recall is 3 to 5 times faster.
- Search reuses document IDs on cache hits and builds the index in batches. Warm search is about 6 times faster.
- Skills: handoff and brief-status use one recall call. Handoff reads the last 10 checkpoints, not a fixed 3-day window. Standup loads project briefs in parallel.
- Report-issue diagnostics run with Bun, so they work in PowerShell and on macOS.
- Shorter workspace-binding text in skills, tool descriptions and startup context (about 1,800 fewer characters).

### Fixed

- Git file lists exclude `.memories/` files of a workspace in a subfolder of a repository.

## [8.1.0] - 2026-12-12

### Added

- Use `resume: true` to see the active goal, latest next step, decisions and open questions for one project.
- Use `supersedes` to link a checkpoint to the records it replaces. Resume skips replaced records. History keeps them searchable.
- Search quotes a matching passage and names its source field. Recall reports omitted results and gives the next `offset`.

### Changed

- Recall preserves complete next steps and flags steps older than seven days for review.
- Standups read every page. Handoffs check release tags and approval requirements.
- Added three agent evaluations for changed decisions, failed migrations and publication approval.

### Fixed

- Completing a brief preserves unfinished checklist items.
- Date filters accept time zone offsets that cross midnight in UTC.
- Git file lists preserve non-ASCII names. Windows tests accept native paths and line endings.
- Windows lock acquisition retries a temporary permission error when a previous holder removes its lock.

## [8.0.11] - 2026-11-09

### Fixed

- Cross-project recall returned the same checkpoint once for each registered worktree or clone that held it, and the copies used result slots. Each shared checkpoint now appears once, labeled with the project that registered first. The match uses id plus timestamp. Workspace summaries count each checkpoint for one project only.
- Cross-project search built a new index over every copy of every checkpoint on each call (about 15 seconds on a registry with 16,097 checkpoint files). The index now covers unique checkpoints only and is reused until a checkpoint file changes (about 6 seconds cold, about 0.2 seconds after). It is dropped after five idle minutes to release memory.
- The project registry kept entries for deleted worktrees forever. A new registration now removes entries whose project folder no longer exists.

## [8.0.10] - 2026-11-04

### Fixed

- Checkpoint descriptions imported from files are limited to canonical paths inside the selected workspace. External files and symlinks resolving outside it are rejected; copy the intended content into a workspace draft before importing it.
- Evaluation mocks now enforce explicit workspace binding and describe the current `description_file` behavior.

### Changed

- Checkpoint guidance and workspace documentation explain how to hand off to ordinary Markdown reports, along with current cache and cross-worktree recall behavior.
- Client setup documentation refers to the current skill inventory instead of duplicating skill counts across client sections.

## [8.0.9] - 2026-10-11

### Fixed

- Claude Code hid the `checkpoint`, `recall`, and `brief` tools behind ToolSearch, and agents rarely searched for them. Each tool now sets `_meta["anthropic/alwaysLoad"]: true`, so Claude Code loads it at session start. A headless `claude -p` check showed all three tools deferred before the change and loaded after it.

## [8.0.8] - 2026-10-02

### Added

- `/report-issue` skill: files a GitHub issue against Goldfish. It collects the Goldfish version, OS, Bun, client, and the last 10 server errors from `~/.goldfish/logs`, masks home directories, and shows the full text to the user. It files nothing until the user approves the text. Without `gh` it gives the user the approved file and the new-issue link. Three plugin eval cases cover it.
- `.github/ISSUE_TEMPLATE/bug_report.md` with the same sections as the skill's report.

## [8.0.7] - 2026-10-02

### Changed

- Skill descriptions follow the Anthropic skill authoring guide: each one says what the skill does, then "Use when …". All earlier trigger phrases are kept.
- The checkpoint skill described search as "fuzzy" and used a "daily markdown file" example. It now says BM25 search and a checkpoint file. The concept tag range is 3-6, to match its own examples.
- The handoff skill no longer has its "Why This Skill Exists" rationale or a duplicate time-scoping section.

### Added

- `evals/`: a `claude plugin eval` suite with three cases per skill (18 in all). Each case checks that the skill fired, that the goldfish tool got the right input, and the quality of the result. One case checks that a routine commit gets no checkpoint. The goldfish MCP server is mocked with output from the real handlers.
- Tests guard the published skill limits (name format, description length, body under 500 lines), the description shape, eval coverage, grader and mock shape, and the mock tool schemas.

## [8.0.6] - 2026-09-24

### Changed

- Checkpoint guidance is selective. Checkpoint a consequential decision (with the rejected option), a surprising failure (with evidence), or unfinished work (with `next`). "When in doubt, checkpoint" and the before-every-commit trigger are gone: a routine edit or commit needs no checkpoint, and a warranted checkpoint is still written before its commit. A transcript audit found commit-time checkpoints were 35% of saves but only 16% of those that changed a later decision.
- Recall guidance is conditional: resume, context loss, or a past decision that matters, not every session start. After recall, agents recover the goal, constraints, and `next` line and check drift-prone facts against the live tree. Handoff no longer cites the `summary` field, which recall output never includes, and its default window is the last 3 days (up to 10 checkpoints) instead of an unimplemented branch-based window. Briefs exclude git logs and command output.

### Fixed

- Checkpoint summaries were the single word "WHAT" when a description started with a `## WHAT` heading, so compact recall showed nothing useful. Summaries and compact search headings now skip one-word section labels, and stored label-only summaries are rebuilt from the body on read.
- Search split dotted versions into bare digits, so "3.3.1" matched any checkpoint with a 3 and a 1. Versions ("2.41.1", "v2.0.0", "julie-2.41.1") now index as whole terms, and "2.0" still finds "2.0.0".
- Search could not find one part of a word joined by `-` or `_`: "delegation" missed the brief ID `agent-tier-delegation-gate-policy-feedback`, and "extract" missed "julie-extract". These words now index whole and as parts. A hyphenated query word still requires every part.
- Checkpoint IDs were not searchable. The ID now has its own search field with the highest boost, so "c1902f4f" or "checkpoint_c1902f4f" finds that checkpoint.
- When no checkpoint matched every query word, results were ordered by score alone, so one repeated word could outrank a checkpoint that matched most of the query. The fallback now ranks by the number of query words matched first.
- Multi-word search dropped the best matches. Orama's all-terms mode counts matched index words, so a term that also prefixes another word in the same field ("auth" in "authentication") excluded the document. Goldfish now checks each query term with its own search.

## [8.0.5] - 2026-09-23

### Fixed

- Checkpoints saved with a git worktree as `workspace` recorded the main checkout's branch and commit. The server read git from its own launch directory, which does not follow Claude Code `EnterWorktree`. Git context now always comes from the `workspace` path. New saves no longer write `git.worktree`; old files still parse.
- MCP roots were cached for the life of the server. Claude Code updates `roots/list` after `EnterWorktree` but sends no `notifications/roots/list_changed`, so a call without `workspace` kept the old root. The server now asks for roots on every call that needs them.

### Changed

- The checkpoint save reply prints the absolute path of the saved file, so a save to the wrong root is visible at once.
- Server instructions, the `workspace` parameter, the SessionStart hook, and all six skills now say: in a git worktree, pass the worktree path, not the main checkout.

## [8.0.4] - 2026-09-12

### Added

- Documented Antigravity global skills discovery (`~/.gemini/config/skills.json`) and CLI configuration (`agy mcp add`) in `README.md` and `docs/agent-portability.md`.

### Fixed

- Fixed path separator mismatch in `tests/server.test.ts` when asserting workspace suggestions on Windows.
- Fixed line ending mismatch in `tests/agent-assets.test.ts` when comparing generated usage ruleset on Windows.

## [8.0.3] - 2026-09-04

### Fixed

- Prevented duplicate checkpoint IDs from crashing Orama search index creation; duplicate checkpoints remain recallable through unique internal document IDs.
- Fixed cached searches that omitted valid filtered results or failed to fall back to partial matches when exact matches were outside the selected subset.
- Corrected the storage documentation to distinguish fingerprint-validated in-memory caches from the markdown source of truth persisted on disk.

## [8.0.2] - 2026-09-04

### Added

- Documented Antigravity setup, repo-local skill discovery, and explicit workspace binding in README.md.
- Documented how to browse Goldfish's markdown memories with generic markdown-database tooling such as Obsidian Bases.

### Fixed

- Codex SessionStart hooks now emit the required nested `hookSpecificOutput` JSON envelope with the Goldfish guidance in `additionalContext`; the hook remains static and exits successfully on setup failures.
- Cursor's plugin MCP configuration now uses `CURSOR_PLUGIN_ROOT`, so installed Cursor plugins resolve the server from their actual plugin root.

## [8.0.1] - 2026-08-31

### Fixed

- Protocol test setup created sibling directories concurrently with their parent, so `tests/protocol-compatibility.test.ts` failed intermittently with `EEXIST` (observed on the v8.0.0 tag CI run). The parent directory is now created before the children. Test-only change; runtime behavior is identical to 8.0.0.

### Notes

- Supersedes the `v8.0.0` tag, which points at a commit whose CI run failed. Use 8.0.1.

## [8.0.0] - 2026-08-31

### Changed

- **Breaking:** User-level MCP registrations must pass the conversation's host-native absolute project root as `workspace` on every checkpoint, brief, and current-project recall call. Project-level servers may use a fixed absolute `GOLDFISH_WORKSPACE` or supported legacy Roots. Cwd, registry, and parent-walk candidates never authorize access; `recall({ workspace: "all" })` remains explicit cross-project search only.

## [7.9.0] - 2026-08-19

### Added

- Checkpoints record a server-observed `actor` block (`harness`, `model`, `session`, `user`, `git_user`, `git_email`) in frontmatter. Identity is never taken from tool arguments: `GOLDFISH_HARNESS`/`GOLDFISH_MODEL`/`GOLDFISH_SESSION` env vars beat MCP-observed values, the MCP client name is read from the 2026-07-28 request envelope (with `getClientVersion()` as the 2025-era fallback), `user` comes from the OS, and `git_user`/`git_email` come from `git config` at the git query cwd. Empty fields are omitted, a `default` session is never recorded, and detection failure never fails the save. The save response and full recall print one labeled `Actor:` line; compact recall omits the block

### Fixed

- Checkpoints saved from a git worktree recorded the registered main checkout's branch and commit. Git capture now probes `--git-common-dir` at the caller's cwd; when it belongs to the same repository as the workspace, branch/commit/files are queried at that worktree's toplevel and the checkpoint records `git.worktree` (absolute path). Files still write under the workspace `.memories/`

## [7.8.0] - 2026-08-18

### Added

- First-class Cursor plugin setup: `.cursor-plugin/plugin.json` manifest, `mcp.json` server map, and a native `sessionStart` hook (`hooks/cursor-hooks.json` running `hooks/cursor-session-start.ts`) that injects the shared Goldfish guidance

- Checkpoint `description_file` parameter: pass a workspace-relative (or absolute) path to a UTF-8 markdown file instead of an inline `description`. Large writeups skip tool-call JSON, which hosts reject when the model emits unescaped `\` (Windows paths), unescaped control characters, or truncated output — verified against a real Windows report where three ~4KB inline checkpoints failed with `InputValidationError` before Goldfish ran (related Claude Code issues #5504, #14442). Exactly one of `description` / `description_file` is required; backslash separators in relative paths are normalized; the file is never deleted

### Changed

- Checkpoint skill, tool description, and SessionStart hook quick reference now advise keeping inline descriptions under ~2KB, using `/` path separators on Windows, drafting long bodies under `.memories/`, and deleting the draft after the save

## [7.7.0] - 2026-08-08

### Added

- Modern MCP 2026-07-28 compatibility over the existing stdio command, verified by a pinned v2 client spawning the real Bun server with isolated filesystem state

### Changed

- Migrated from the monolithic `@modelcontextprotocol/sdk` 1.30.0 package to `@modelcontextprotocol/server` 2.0.0 at runtime and `@modelcontextprotocol/client` 2.0.0 for protocol tests
- Replaced schema-based low-level handler registration with v2 method strings and request context APIs
- Replaced direct `StdioServerTransport` startup with the dual-era `serveStdio` factory while retaining legacy client support

### Preserved

- Legacy roots discovery, cache invalidation, retry, timeout, and late-roots behavior remain unchanged; modern clients skip push roots and use explicit workspace, `GOLDFISH_WORKSPACE`, cwd recovery, or safe refusal

## [7.6.2] - 2026-08-02

### Added

- GitHub Actions CI: frozen-lockfile install, typecheck, and the full test suite on pushes and PRs; the `check:version-tag` release guard runs on pushed `v*` tags

### Changed

- Dependencies: `@modelcontextprotocol/sdk` 1.26.0 → 1.30.0, `yaml` 2.8.2 → 2.9.0, `@types/bun` pinned at `^1.3.14` instead of floating `latest`

### Fixed

- The test suite no longer writes temp test workspaces into the real `~/.goldfish/registry.json`: `tests/preload.ts` (wired via `bunfig.toml`) points `GOLDFISH_HOME` at a per-run temp directory before any test file loads, with `tests/test-isolation.test.ts` as the regression guard
- Two `limit: 1` handler tests raced their `beforeEach` saves — same-millisecond checkpoint timestamps tie in recall's sort, letting the filename hash pick the winner. Their saves are now frozen one minute ahead

## [7.6.1] - 2026-07-17

### Added

- `recall`'s `since` parameter accepts week spans (`"1w"`, `"2w"`) alongside minutes, hours, and days.
- The standup skill honors a user-supplied timeframe (`/standup 7d`, `/standup 1w`, `/standup 3d`, or phrasing like "last week") instead of always reporting on the last day.

## [7.6.0] - 2026-07-16

Hooks return, narrowly. Harness changes (the 2k server-instruction cap plus deferred tool loading that hides tool descriptions until searched) removed the ambient surfaces Goldfish relied on for behavioral adoption — sessions were ignoring the tools entirely. This release answers that evidence with a SessionStart-only static hook; the 7.0 lesson (no recurring hooks) still stands. Codex integration was validated against a real plugin install.

### Added

- **SessionStart hooks tier** for Claude Code and Codex plugin installs: one shared hooks map (`hooks/goldfish-hooks.json`, matcher `startup|clear|compact` — never `resume`), one branchless `bun` script printing static guidance as raw stdout. The payload (`src/hook-context.ts`) embeds the server instructions verbatim plus what the caps hide: a tool-existence advertisement for deferred loading, the shared tool quick reference, and the WHAT/WHY/HOW/IMPACT checkpoint quality format. Kept within a 10,000-character safety budget, test-enforced

  Erratum (2026-09-04): Codex SessionStart now receives the guidance through its required `hookSpecificOutput` JSON envelope; Cursor's separate payload remains unchanged.
- **Codex plugin manifest** (`.codex-plugin/plugin.json`) bundling the MCP server (canonical root `.mcp.json`), the 6 skills, and the SessionStart hook — Codex setup is now one marketplace install plus a one-time `/hooks` trust review (documented in README); `.codex/config.toml` remains the manual alternative
- `.codex-plugin/plugin.json` becomes the sixth synced version surface; `tests/hooks.test.ts` guards hook content invariants, the subprocess stdout contract, failure containment, manifest wiring, and the hooks-map shape (exactly one event, one command)

### Changed

- **Recall guidance is conditional, not reflexive**: call `recall()` when resuming prior work, after context loss or compaction, when the user asks, or when earlier decisions are relevant — replaces "call recall() at session start" across instructions, tool description, recall skill, and the hook payload
- **Recalled context is historical evidence**: preserve its decisions and reasoning, but verify current or drift-prone facts against live sources — replaces "trust recalled context, don't re-verify"
- Hook script hardened after Codex install validation: guarded dynamic import, stderr failure reporting that cannot itself throw, always exit 0 so a broken install degrades to pre-hook behavior instead of blocking session start
- Tool quick reference extracted to a shared constant (`src/hook-context.ts`) imported by the usage-doc generator, so the two surfaces cannot drift

### Docs

- Every surface now teaches the hooks tier: README install/trust instructions for both harnesses plus a "session-start guidance not appearing" troubleshooting entry, `docs/agent-portability.md` hooks rows and the recorded reversal of the "no hooks" decision, CLAUDE.md/IMPLEMENTATION.md/TEST_COVERAGE.md module, budget, and test-group updates

## [7.5.0] - 2026-07-16

Review-driven release: cross-workspace recall correctness, brief lifecycle adoption nudges at the moments that matter, large performance gains from validated in-memory caches, and wider harness support. Externally reviewed (Codex) with all findings fixed.

### Added

- Checkpoint responses show the saved file path with a commit-inclusion reminder, and nudge when the active brief's text is 7+ days old ("still the direction? Update or complete it.")
- Server instructions carry brief lifecycle triggers (update when goals shift, complete when the work lands, archive when superseded), not just save guidance
- Stale-brief notices include a content gist (first non-heading line) so complete-vs-update is decidable without another call, and offer update as a first-class action
- Generated instruction-tier usage ruleset (`docs/agent-instructions/goldfish-usage.md`, built from the server instructions) for harnesses that read repo instruction files but never surface MCP server instructions
- `docs/agent-portability.md`: harness support matrix, deliberate non-support decisions, and the uninstall story for `~/.goldfish/registry.json`
- Release version guard: every release tag on HEAD must equal `SERVER_VERSION` (`bun run check:version-tag`, also enforced by tests on tagged commits) — catches all version surfaces going stale together
- Drift-guard tests for mirrored agent assets (`.agents/skills` byte-equality, AGENTS.md mirror, generated usage-doc freshness)
- Committed working client configs: `opencode.json` and `.vscode/mcp.json`

### Fixed

- Cross-workspace recall without date parameters silently capped every workspace at 5 checkpoints and under-reported workspace summary counts; `/standup`-style aggregation now sees the full corpus
- Skills no longer hardcode `mcp__goldfish__*` tool names (they never match plugin installs, which namespace tools differently); examples now use bare tool names
- Checkpoint skill no longer instructs checkpointing after commits — contradicting the checkpoint-before-commit rule — and no longer references the PreCompact hook removed in 7.0
- Stale-brief thresholds documented correctly: 7-day stale suppression and 14-day refresh nudge are distinct
- Compact search descriptions no longer waste their 220-char budget repeating the heading/decision; containment dedup is word-boundary-aware so short tags are not swallowed by unrelated words
- Stale-brief notices no longer claim an exact activity age beyond what was verified; past the bounded 28-day scan they report a lower bound ("untouched 28d+")

### Changed

- Search over a 1,000-checkpoint corpus: ~247ms per call → ~11ms warm. A per-day corpus cache (file-stat fingerprints including ctime and inode, validated on every read; nothing derived is written to disk) removes repeated read+parse work, and a corpus-fingerprint-keyed Orama index cache removes per-call index rebuilds
- Structured recall filters (`type`/`tags`/`file`/`symbol`): ~122ms → ~10ms at the same corpus size
- Checkpoint saves: git context capture runs its five git queries concurrently with async spawns (~43ms → ~21ms) and no longer blocks the MCP server's event loop
- `recall({ limit: 0 })` no longer scans deep history for brief activity (bounded 28-day window)
- Full-mode recall output is budgeted at 20k chars with explicit truncation notes — a single tool call can no longer flood the caller's context window; default-mode `next` fields cap at 140 chars

## [7.4.3] - 2026-07-07

Patch release for a file-lock mutual exclusion race and Bun 1.3 compatibility on Windows.

### Fixed

- **File locking could admit two concurrent holders.** `writeFile(lockPath, data, {flag: 'wx'})` creates the lock file before its content lands, so a concurrent waiter could read it empty, treat it as malformed/stale, and steal a live lock. A malformed lock is now given a 1s mtime grace window (presumed mid-write) before it can be reclaimed; genuinely corrupt old locks are still stolen promptly. Bun 1.3 on Windows widened the create-to-content window enough to lose cross-project registry updates under concurrency.
- Atomic writes now retry the final rename on transient Windows sharing violations (`EPERM`/`EACCES`/`EBUSY`), which occur when the destination is briefly held open by a concurrent replace, an unclosed reader, or an antivirus scan. The temp file is also cleaned up when the rename ultimately fails.
- `bun install` no longer fails under Bun 1.3, whose built-in shell rejects two consecutive redirects (`>/dev/null 2>&1`) in the `prepare` script. The script now uses the combined `&>/dev/null` form, which Bun's shell parses and which remains valid bash/zsh.
- Tests are no longer platform-dependent on Windows: workspace/recall assertions compare paths separator-insensitively, roots fixtures use real absolute paths (Windows `fileURLToPath` rejects drive-less `file:///` URLs), the registry drive-case dedup test uses genuine drive-letter case variants, and the two POSIX-only `chmod`-based lock tests are skipped on Windows where directory write bits are not enforced.

## [7.4.2] - 2026-07-06

Patch release for source archive install safety.

### Fixed

- `bun install --frozen-lockfile` now succeeds from GitHub-generated source archives by making the `prepare` script skip git hook configuration outside a git checkout.

## [7.4.1] - 2026-07-06

Patch release for Windows registry deduplication and stuck MCP roots recovery.

### Fixed

- Windows registry path comparisons now use a case-insensitive normalized key, so `C:/...`, `c:/...`, and separator variants do not register as duplicate workspaces. Listing registered projects also collapses legacy duplicate entries on read so cross-workspace recall does not scan the same workspace twice.
- Request-time MCP `roots/list` hydration now times out and falls back through the existing workspace resolution/recovery path instead of hanging indefinitely when a client connection is dead or desynced.
- The package build script now targets Bun, matching the server runtime and Bun APIs used by the source.

## [7.4.0] - 2026-07-03

Intent-blame recall filters and a brief refresh nudge for zombie briefs.

### Added

- Brief refresh nudge when an active brief has not been updated in 14+ days but recent checkpoints keep it from being suppressed (non-destructive)
- `file:` recall filter for intent-blame queries over `git.files` (path-suffix match with normalization)
- `symbol:` recall filter for exact, case-insensitive symbol name match over checkpoint `symbols`
- Compact recall results retain `Files:` / `Symbols:` metadata when the matching filter is active

### Fixed

- Abandoned-staleness suppression now honors `brief.updated`, so updating an abandoned brief un-suppresses it

## [7.3.0] - 2026-06-26

Workspace recovery for harnesses that spawn the plugin with an unsafe cwd and no MCP roots, plus a realpath fix to the unsafe-cwd guard.

### Added

- Registry + parent-walk workspace recovery. When the resolution chain (explicit arg > `GOLDFISH_WORKSPACE` > MCP `roots/list`) falls through to `process.cwd()`, goldfish now tries to recover a project root before accepting cwd or refusing: (4a) gather the deepest registered ancestor candidate; (5) gather the nearest safe parent-walk candidate containing `.memories/` (preferred) or `.git/`; choose the deeper candidate, keeping `registry` when both identify the same on-disk path; (4b) else, if exactly one project is registered and the calling tool is `recall`, use it. This resolves the Cursor plugin scenario where the plugin server is spawned with `cwd=home` and the `roots` capability is never advertised to plugin-launched servers (only to user-config servers), so every `checkpoint`/`recall`/`brief` call previously hard-refused. Recovery runs on every cwd fallback, so a safe cwd that is a subdirectory of a project now resolves to the nearest project root instead of writing `.memories/` into the subdir or an outer registered repo.
- `recoverWorkspace` orchestrator in a new `src/workspace-recovery.ts` module (kept out of `workspace.ts` to avoid a cycle with `registry.ts`, which already imports from `workspace.ts`). The registry reader is injected, so tests never touch the real `~/.goldfish/registry.json`.
- `parentWalkWorkspace` pure helper in `src/workspace.ts` (registry-free) and `resolveUnsafeCwdReason` async helper (realpath-aware).
- Sharpened refusal message: when recovery fails and the cwd is unsafe, the error now appends a "Known projects: … — pass one as `workspace:`." line listing registered projects when the registry is non-empty, turning a generic refusal into actionable guidance.
- Observability: recovery events are logged (`workspace.recovered source=registry|walk path=… cwd=…`).
- Recovery feedback: `checkpoint` and `brief` responses now append a `Workspace: <path> (recovered via <source>)` line when the workspace was recovered, so a wrong-but-plausible root (e.g. a parent `.git`) is visible to the agent instead of silent. `recall` already prints its workspace line.

### Changed

- `4b` single-registered auto-pick is `recall`-only. A single historical registration is usable evidence for where to *read* memories from, not where to *write* them; `checkpoint` and `brief` refuse-with-list so a wrong-path write (a silent data-placement bug) cannot happen. A safe-subdir cwd that is inside a registered or markered project still resolves via 4a/5 for all tools.

### Fixed

- The unsafe-cwd guard now recognizes home through a symlink. Previously `getUnsafeCwdWorkspaceReason` compared `cwd` against `HOME` via string equality, so on macOS — where `process.cwd()` resolves to `/private/var/...` while `HOME` is `/var/...` — a home cwd slipped past the guard and `.memories/` could be written into home. `resolveUnsafeCwdReason` canonicalizes both sides through `fs.realpath` (with a string-compare fallback when `realpath` fails) and is used at the async call sites (server hydration, parent walk, recovery). The sync `getUnsafeCwdWorkspaceReason` is unchanged for the cheap checks (`/`, `~`, Windows system dirs) and still used where async is not available.
- A registered `$HOME` can no longer bypass the mutating-tool guard. The 4a registry-ancestor candidate is now checked with `resolveUnsafeCwdReason` for mutating tools (`checkpoint`/`brief`); if the registered candidate is itself an unsafe dir (e.g. `~` was registered after a one-off run from home), it is dropped and recovery falls back to the parent walk rather than writing into home. Recall remains read-only and may still use a registered home. Closes a regression where the new recovery layer would have re-opened the silent-home-write class of bug it was built to prevent.

## [7.2.1] - 2026-06-26

Fixes a stale-roots-cache bug that blocked desktop MCP clients from recovering a usable workspace.

### Fixed

- `roots/list` results are no longer cached when empty or failed. Previously, `getCachedRoots` cached empty root lists and thrown/failed lookups for the entire session, so a desktop MCP client (Cursor) that spawned the plugin with a home or filesystem-root cwd — and returned empty roots or a transient failure on the first tool call — would lock every later `checkpoint`/`recall`/`brief` call out of the workspace, surfacing as "Refusing to use home directory (/Users/...) as workspace from process cwd" even after the client later advertised the real project root. Only non-empty successful results are cached now; empty and failed lookups return without caching so the next workspace-aware call re-queries `roots/list` and recovers. This mirrors the deferred-retry pattern already used by Miller and Eros in the same Cursor environment.

## [7.2.0] - 2026-06-01

Recall filtering plus a cluster of resilience fixes for corrupt or contended state.

### Added

- Recall `type` filter: `recall({ type: "decision" })` narrows to a single checkpoint type (`checkpoint` | `decision` | `incident` | `learning`). Untyped checkpoints count as `checkpoint`. Matched case-insensitively.
- Recall `tags` filter: `recall({ tags: ["db", "ops"] })` returns checkpoints carrying ALL listed tags (case-insensitive AND match). Accepts an array or a comma-separated string for non-Claude clients.
- Both filters compose with each other and with `search`, and scan the full corpus (not just the most-recent-N window) so older matches are not lost — in single- and cross-workspace recall.
- Checkpoint `type` is now part of the BM25 search corpus, so a free-text search like `incident` surfaces incident-typed checkpoints even when the word is absent from the body.

### Fixed

- File locking no longer stalls ~30s when the lock directory is unwritable: non-`EEXIST` errors now fail fast. Stale-lock detection is liveness-aware (checks the holder PID on the same host via `process.kill(pid, 0)`, age-based otherwise) and reclaims via atomic rename to close a TOCTOU window.
- A corrupt `.active-brief` file (or any unreadable brief) no longer crashes recall: `getActiveBrief` returns null and `listBriefs` skips the bad file, both with a warning. `getBrief` still throws loudly for direct callers.
- A corrupt `~/.goldfish/registry.json` is backed up to `registry.json.corrupt-<ts>-<rand>` and reinitialized instead of being silently overwritten (which previously dropped every registered project). Applies to both register and unregister; if the backup itself fails, the write aborts rather than wiping data.
- The active-brief staleness scan is bounded to date directories at/after the brief's creation date, keeping fresh-brief recall off a full-history scan.

### Removed

- Dead v7.0 legacy-directory cleanup code in the server startup path (the migration window has passed).

## [7.1.0] - 2026-05-28

Stale active briefs no longer clutter recall.

### Added

- Recall now detects stale active briefs and, instead of surfacing the full brief on every call, emits a one-line action-oriented nudge ("complete or archive it, or it'll keep surfacing stale"). Staleness is based on the newest checkpoint referencing the brief (falling back to the brief's creation time), with a 7-day threshold.
- `findLatestCheckpointTimestampForBrief` in the checkpoint store: a newest-first, early-exiting scan that returns the most recent checkpoint timestamp referencing a brief (matches both `briefId` and legacy `planId`).
- `RecallResult.staleBrief` (`StaleBriefNotice`) carries the suppressed brief's id, title, last-activity timestamp, and age in days.

### Changed

- Single-workspace recall withholds the active brief body once it is stale and surfaces the nudge in its place; the header reads `+ stale brief notice`. Cross-workspace (`workspace: 'all'`) recall is unchanged.

### Notes

- Fully non-destructive: a brief's `status` on disk is never mutated by recall (covered by a regression test). Auto-archiving, retire-on-supersede, and applying staleness to handoff/standup/brief-status were considered and deliberately left out of this release.

## [7.0.5] - 2026-05-09

Patch release for safer default workspace resolution in user-level MCP installs.

### Added

- Added source-aware workspace resolution so MCP request hydration can distinguish explicit, environment, roots-derived, and weak cwd-derived workspace paths.
- Added unsafe cwd fallback detection for filesystem roots, home directories, Windows user-profile roots, and Windows system directories.

### Fixed

- Goldfish now refuses unsafe cwd-derived default workspaces with a helpful `GOLDFISH_WORKSPACE`/project-folder error instead of writing `.memories/` into broad system or home paths.
- MCP roots and explicit workspace overrides still take precedence, allowing user-level installs to bind correctly when the client provides project roots or the caller passes a concrete workspace.

## [7.0.4] - 2026-05-05

Patch release for the brief deletion MCP surface.

### Fixed

- Exposed `delete` as a documented `brief` action in the MCP tool schema, with
  handler coverage and guidance that deletion requires an explicit brief ID.

## [7.0.3] - 2026-04-22

Patch release for the structured checkpoint search fix.

### Fixed

- Search now indexes the raw checkpoint description again, so narrative text on
  structured checkpoints remains searchable instead of disappearing behind the
  digest fallback.
- Restored search hits for `briefId` and legacy `planId` terms by indexing them
  explicitly, preserving brief-linked recall while keeping the description fix.
- Awaited Orama `create()`, `insert()`, and `search()` operations and added a
  deterministic score, timestamp, and ID tie-break for stable result ordering.

## [7.0.2] - 2026-04-22

Patch release for the reviewed defect sweep.

### Fixed

- Prevented duplicate checkpoint IDs when two saves collide on timestamp and
  description. Collision handling now suffixes the persisted checkpoint ID as
  well as the filename, so search recall no longer trips Orama's duplicate-doc
  guard.
- Awaited cross-project registration before `saveCheckpoint()` returns, so an
  immediate `recall({ workspace: "all" })` sees the newly written workspace.
- Hardened legacy JSON checkpoint reads. Files missing an `id` or carrying an
  invalid timestamp are now rejected and skipped instead of surfacing garbage
  checkpoint entries.
- Fixed cross-workspace search summaries so `workspaces[]` includes only
  matching workspaces and `checkpointCount` reflects matched hits instead of the
  pre-search candidate pool.
- Coerced brief `tags` from MCP JSON-string inputs on save and update, matching
  the checkpoint handler behavior.
- Rejected `workspace: "all"` for write-oriented `checkpoint` and `brief`
  operations, closing the footgun that could create `.memories/` under a literal
  `./all/` path.

### Changed

- `ensureMemoriesDir()` no longer creates the dead `.memories/plans/`
  directory during normal setup. Legacy reads from `.memories/plans/` remain
  intact.

## [7.0.1] - 2026-04-17

Patch release to clean up the v7 surface after the subtract sprint landed.

### Fixed

- Restored `bun run typecheck` to green under `exactOptionalPropertyTypes`.
  Workspace-root hydration, recall option normalization, git spawn options,
  and related tests now satisfy the stricter typing contract instead of
  passing only under Bun's runtime test path.
- Removed stale post-v7 guidance that still mentioned fuzzy search,
  consolidation, and `/consolidate` after those concepts were deleted.
  Tool descriptions, recall skills, and regression tests now describe the
  shipped v7 behavior.

### Documentation

- Documented the Codex Desktop caveat that it does not send MCP roots today.
  The README now recommends a project-local `.codex/config.toml` with
  `GOLDFISH_WORKSPACE` set per repo so Goldfish binds to the correct
  workspace.

## [7.0.0] - 2026-04-16

The "subtract sprint" release. Goldfish shrinks its surface to three MCP tools
and six skills, replaces the semantic stack with BM25 search, and ships one new
capability (`/handoff`). The story is: shrink the surface, sharpen the
primitives, add one focused thing.

For the full design and execution record see
[`docs/plans/2026-04-16-v7-subtract-sprint-design.md`](docs/plans/2026-04-16-v7-subtract-sprint-design.md)
and
[`docs/plans/2026-04-16-v7-subtract-sprint-implementation.md`](docs/plans/2026-04-16-v7-subtract-sprint-implementation.md).

### Breaking Changes

- Removed the `mcp__goldfish__plan` MCP tool. There is no compatibility alias.
  Callers must move to `mcp__goldfish__brief`, which carries broader semantics:
  durable strategic context, not execution checklists.
- Removed the `mcp__goldfish__consolidate` MCP tool and the consolidation
  routine. Token math was net-negative in practice; recall now reads
  checkpoints directly.
- Removed the SessionStart and PreCompact Claude Code hooks. They were
  intrusive at 1M context and Claude-Code-only. Recall is invoked manually
  (or via the `/recall` skill) and works without auto-triggering.
- Removed the `consolidate`, `plan`, and `plan-status` skills.
- Dropped `@huggingface/transformers` and the local embedding stack. Semantic
  recall is gone; a single search primitive replaces it.
- Dropped `fuse.js`. BM25 ranking via Orama replaces the fuzzy matcher.

### Added

- `/handoff` skill at `skills/handoff/SKILL.md`. Composes the existing `recall`
  and `brief` MCP tools with `Bash` (git) to produce a structured
  session-resumption summary: Direction, State at handoff, Recent activity,
  Next steps, Open questions, Source pointers. No new MCP tool surface; this
  is pure skill composition built on primitives that already shipped.

### Changed

- Search engine swapped from `fuse.js` fuzzy matching to `@orama/orama` BM25
  ranking with the English tokenizer (stemming + stopword removal). The
  ranker uses a two-pass strategy: AND semantics first, fall back to OR if
  AND returns no matches. Validated empirically against 12 conversational
  queries where fuse silently returned zero hits on five of them.
- Renamed `src/plans.ts` to `src/briefs.ts`. The narrower "plan" tool's role
  is now filled by the broader `brief` tool that already existed.
- MCP tool surface shrunk from 5 to 3: `checkpoint`, `recall`, `brief`.
- Skill surface shrunk from 8 to 6: `brief`, `brief-status`, `checkpoint`,
  `handoff`, `recall`, `standup`.
- `src/recall.ts` shrunk from 799 to roughly 400 lines after stripping the
  semantic and consolidation paths.
- `RecallOptions` cleaned up: `_semanticRuntime` removed.
  `Checkpoint.planId` is retained ONLY for legacy file-read compatibility so
  existing on-disk checkpoints continue to load; new checkpoints write
  `briefId` instead.
- The server self-cleans legacy on-disk artifacts on startup:
  `~/.goldfish/cache/semantic/`, `~/.goldfish/models/transformers/`, and
  `~/.goldfish/consolidation-state/`. The cleanup call sites are marked
  "REMOVE IN v7.1.0" in source.
- Repositioned: Goldfish is framed as an "evidence ledger" or "git for
  intent" instead of a memory system. README and tool descriptions reflect
  the shift.
- `AGENTS.md` is auto-generated byte-for-byte from `CLAUDE.md` by
  `scripts/sync-agent-skills.ts` so non-Claude harnesses (Codex, OpenCode,
  Copilot via the `.agents/skills` mirror) read identical instructions. Edit
  `CLAUDE.md` and rerun `bun run sync:agent-skills`.

### Removed

- Source modules deleted: `src/semantic.ts`, `src/semantic-cache.ts`,
  `src/transformers-embedder.ts`, `src/consolidation-prompt.ts`,
  `src/handlers/consolidate.ts`, `src/handlers/plan.ts`, `src/memory.ts`.
- The `hooks/` directory deleted along with all SessionStart and PreCompact
  hook scripts.

### Migration Notes (6.x to 7.0)

- Anything calling `mcp__goldfish__plan` must move to `mcp__goldfish__brief`.
  The brief tool stores durable strategic context, not execution checklists;
  if your prior plan content was a checklist, lift the strategic intent into
  the brief and let the harness own the checklist.
- Anything calling `mcp__goldfish__consolidate` should drop the dependency.
  Recall reads checkpoints directly and the consolidation routine is gone.
- Anyone who installed the SessionStart or PreCompact hooks should remove
  them. Recall works fine without auto-triggering.
- `@huggingface/transformers` is no longer pulled in at install. Uninstall
  is automatic via the missing dependency on next `bun install`. Local
  caches at `~/.goldfish/cache/semantic/` and
  `~/.goldfish/models/transformers/` are deleted automatically on first
  v7 startup; the consolidation state directory is cleaned the same way.
- No data migration is required for `.memories/` content. Existing
  checkpoint and brief markdown is read as-is, and old checkpoints retaining
  `planId` continue to load through the legacy compatibility path.
