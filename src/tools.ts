/**
 * Tool definitions for Goldfish MCP Server
 *
 * Contains the core tools: checkpoint, recall, and brief.
 */

import type { Tool } from '@modelcontextprotocol/server';

const WORKSPACE_DESCRIPTION = 'Host-native absolute project/workspace path. User-level MCP registrations must pass the conversation\'s host-native absolute project root on every checkpoint, brief, and current-project recall call. In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree. Optional only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots. Omission and "current" do not bind user-level calls. For recall, workspace: "all" is explicit cross-project search only. Cwd/registry/walk results are suggestions only; if unbound, retry with {"workspace":"<absolute-project-root>"}.';

/**
 * Get tool definitions, each marked to load at session start in Claude Code.
 */
export function getTools(): Tool[] {
  return toolDefinitions().map(tool => ({ ...tool, _meta: ALWAYS_LOAD }));
}

// Claude Code otherwise defers MCP tools behind ToolSearch, which agents rarely call.
const ALWAYS_LOAD = { 'anthropic/alwaysLoad': true };

function toolDefinitions(): Tool[] {
  return [
    {
      name: 'checkpoint',
      description: `Save a checkpoint to developer memory when a future session will need what you know now.

Checkpoint when:
- You make a consequential decision (record the rejected alternative)
- A surprising failure teaches something (record the evidence)
- You stop with unfinished work, or context compaction is near (record the next step in \`next\`)

For a warranted save, use the checkpoint skill if available. In Claude Code, invoke Skill("goldfish:checkpoint") before saving unless already loaded. Call this tool once to persist the checkpoint.

For unfinished handoffs, verify the receiving project's path and write permission. Save only relevant context there with the first action in \`next\`.

A routine edit or commit needs no checkpoint. When a checkpoint is warranted and a commit follows, write it **BEFORE the commit** so the checkpoint file is included in the commit.

Space out checkpoints so each captures distinct progress, one per logical milestone. If you've already checkpointed in this conversation, capture only what's new: progress, decisions, and discoveries since your last checkpoint.

Write descriptions in MARKDOWN with structure (headers, bullets). Include WHAT, WHY, HOW, and IMPACT. Descriptions power recall and search, make them findable.

For long descriptions (over ~2KB), write the markdown to a file in the workspace and pass \`description_file\` instead of \`description\` — large inline text with \`\\\` paths or real newlines can break tool-call JSON before the server runs.

Automatically captures git context (branch, commit, changed files), timestamp (UTC), tags, and observed actor identity.

Classify with \`type\` for better recall:
- \`type: "decision"\` → include \`decision\` + \`alternatives\`
- \`type: "incident"\` → include \`context\` + \`evidence\`
- \`type: "learning"\` → include \`impact\`

Returns: Confirmation with checkpoint details and captured context.`,
      inputSchema: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: `Checkpoint description in MARKDOWN format. This becomes the body of a .md file, format it properly.

Your description powers recall and search. Future you needs context.

MUST INCLUDE (use markdown structure):
- WHAT - The change/accomplishment
- WHY - Problem solved or goal achieved
- HOW - Key approach, decision, or discovery
- IMPACT - What unblocked, what improved, what you learned

GOOD (markdown formatted):
"## Fixed JWT validation bug\\n\\nExpired tokens were being accepted due to inverted expiry check in \`validateToken()\`.\\n\\n- **Root cause:** Comparison operator was flipped\\n- **Fix:** Corrected the expiry comparison, added test coverage\\n- **Impact:** Unblocks the auth PR"

BAD (wall of text): "Fixed JWT validation bug where expired tokens were accepted. Root cause was inverted expiry check in validateToken(). Added test coverage for edge case. This was blocking the auth PR."

BAD (no context): "Fixed auth bug"

For long bodies use description_file instead. Use / path separators inside the text, even on Windows.`
          },
          description_file: {
            type: 'string',
            description: `Path to a UTF-8 markdown file whose content becomes the checkpoint description. Use INSTEAD of description (exactly one of the two) for long writeups — the file content skips tool-call JSON, so escaping cannot break it.

The resolved file, including symlink targets, must be inside the workspace. Relative paths resolve against the workspace; use / separators. To use an external writeup, copy the intended content into a draft inside the workspace first. Goldfish does not copy external files, and it does not delete the source file.`
          },
          type: {
            type: 'string',
            enum: ['checkpoint', 'decision', 'incident', 'learning'],
            description: 'Optional memory type for stronger retrieval: checkpoint, decision, incident, or learning.'
          },
          context: {
            type: 'string',
            description: 'Optional context: what problem/state triggered this work.'
          },
          decision: {
            type: 'string',
            description: 'Optional decision statement: the chosen approach (one sentence).'
          },
          alternatives: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional rejected alternatives and why they were not chosen.'
          },
          impact: {
            type: 'string',
            description: 'Optional impact: what changed, improved, unblocked, or what risk was introduced.'
          },
          evidence: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional verification evidence (tests, metrics, logs, PRs, benchmarks).'
          },
          symbols: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional symbols touched/affected (e.g., ["AuthMiddleware.handle", "refreshToken"]).'
          },
          supersedes: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
            minItems: 1,
            uniqueItems: true,
            description: 'IDs of earlier checkpoints in this workspace whose decisions or next steps this checkpoint replaces. History stays searchable.'
          },
          next: {
            type: 'string',
            description: 'Optional concrete next step or open question.'
          },
          confidence: {
            type: 'number',
            minimum: 1,
            maximum: 5,
            description: 'Optional confidence score from 1 (low) to 5 (high).'
          },
          unknowns: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional unresolved uncertainties or risks.'
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional tags for categorization (e.g., ["bug-fix", "auth", "critical"])'
          },
          workspace: {
            type: 'string',
            description: WORKSPACE_DESCRIPTION
          }
        }
      }
    },
    {
      name: 'recall',
      description: `Retrieve prior context from developer memory. Use when you need session history or past work.

When to use:
- Resuming prior work in a new session, or the user invokes /recall
- After context compaction
- Searching for past decisions
- Cross-project standup reports

Treat recalled context as historical evidence: preserve decisions, but verify current or drift-prone facts against live sources.

Key parameters (all optional):
- limit: Max checkpoints (default: 5). Use offset to continue.
- resume: Show the goal, latest next step, decisions and open questions in one project. Verify live state before acting.
- Search shows matching passages. Superseded records remain in history.
- since: Human-friendly span ("2h", "30m", "3d", "1w") or ISO timestamp
- days: Look back N days
- from/to: Explicit date range
- search: Query over descriptions, tags, branches, and files
- type: Checkpoint type
- tags: All listed tags
- file: Git file suffix
- symbol: Exact symbol
- full: Full descriptions + metadata (default: false)
- workspace: Absolute path; "all" for explicit cross-project recall
- briefId: Filter by brief

Examples (pass an absolute workspace for current-project calls):
- recall({ workspace: "/absolute/path/to/project" }) - last 5 checkpoints
- recall({ workspace: "/absolute/path/to/project", since: "2h" }) - recent history
- recall({ workspace: "/absolute/path/to/project", search: "auth", full: true }) - full search results
- recall({ workspace: "/absolute/path/to/project", limit: 0 }) - active brief only
- recall({ workspace: "all", days: 1 }) - cross-project standup

Returns: Active brief + chronological checkpoints + optional workspace summaries.`,
      inputSchema: {
        type: 'object',
        properties: {
          resume: {
            type: 'boolean',
            description: 'Compact handoff for one project. Excludes replaced checkpoints and prioritizes action, questions and decisions.'
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Number of matches to skip. Keep other filters unchanged between pages.'
          },
          limit: {
            type: 'number',
            description: 'Maximum number of checkpoints to return (default: 5). Use lower values for leaner context. Set to 0 to return the active brief only.'
          },
          since: {
            type: 'string',
            description: 'Human-friendly time span or ISO timestamp. Examples: "2h" (last 2 hours), "30m" (last 30 minutes), "3d" (last 3 days), "1w" (last week), or "2025-10-14T15:30:00Z" (since specific time). Takes priority over days parameter.'
          },
          days: {
            type: 'number',
            description: 'Number of days to look back. When set, enables date-window mode instead of last-N mode. Ignored if since is provided.'
          },
          from: {
            type: 'string',
            description: 'Start date/time (YYYY-MM-DD or ISO 8601). Use with to for explicit range.'
          },
          to: {
            type: 'string',
            description: 'End date/time (YYYY-MM-DD or ISO 8601). Use with from for explicit range.'
          },
          search: {
            type: 'string',
            description: 'Search query over descriptions, tags, branches, and files. Optional - omit to see all checkpoints in range.'
          },
          type: {
            type: 'string',
            enum: ['checkpoint', 'decision', 'incident', 'learning'],
            description: 'Filter to a single checkpoint type. Untyped checkpoints count as "checkpoint". Combines with search and tags.'
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Filter to checkpoints that contain ALL of these tags (case-insensitive AND match). Combines with type and search.'
          },
          file: {
            type: 'string',
            description: 'Filter to checkpoints whose git.files match this path suffix (case-insensitive, /-boundary). Combines with other filters.'
          },
          symbol: {
            type: 'string',
            description: 'Filter to checkpoints listing this exact symbol name (case-insensitive). Combines with other filters.'
          },
          full: {
            type: 'boolean',
            description: 'Return full checkpoint details including files, git metadata (default: false for minimal token usage).'
          },
          workspace: {
            type: 'string',
            description: WORKSPACE_DESCRIPTION
          },
          briefId: {
            type: 'string',
            description: 'Filter to checkpoints created while a specific brief was active. Use to see progress on a particular direction.'
          }
        }
      }
    },
    {
      name: 'brief',
      description: `Briefs capture durable strategic context for the current workspace.

Use a brief when project direction changes, architectural decisions need to survive, or future sessions need a compact "what matters now" document.

Briefs are NOT execution plans. Do not copy every harness plan into Goldfish.

Briefs:
- Survive context compaction and crashes
- Appear automatically at the top of recall results
- Guide work across multiple sessions
- Stay small enough to remain legible
- Get saved as markdown files with YAML frontmatter

Actions:
- save: Create a new brief. Active-status saves become active unless you pass activate: false.
- get: Retrieve a specific brief. Falls back to the active brief if no id provided.
- list: See all briefs (filterable by status)
- activate: Set as active brief (shows in recall). Only ONE brief can be active per workspace.
- update: Update brief content or status. Pass fields in an updates object, or directly as top-level parameters (title, content, status, tags). Falls back to the active brief if no id provided.
- complete: Mark a brief as done (sets status to 'completed'). Falls back to the active brief if no id provided.
- delete: Delete a brief; requires an id and has no active-brief fallback.

IMPORTANT: Only ONE brief can be active per workspace. Saving an active brief makes it active by default, and activate: false preserves the opt-out. Completed or archived saves do not replace the current active brief. Briefs are saved to {project}/.memories/briefs/ as markdown files with YAML frontmatter.

Returns: Brief details, status updates, or list of briefs.`,
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['save', 'get', 'list', 'activate', 'update', 'complete', 'delete'],
            description: 'Action to perform'
          },
          id: {
            type: 'string',
            description: 'Brief ID (auto-generated from title if not provided). Required for activate/delete. Alias: briefId'
          },
          briefId: {
            type: 'string',
            description: 'Alias for id. Prefer briefId for new callers.'
          },
          title: {
            type: 'string',
            description: 'Brief title (required for save)'
          },
          content: {
            type: 'string',
            description: 'Brief content in markdown (required for save)'
          },
          workspace: {
            type: 'string',
            description: WORKSPACE_DESCRIPTION
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional tags for categorization (e.g., ["milestone", "auth"]). Used with save action.'
          },
          activate: {
            type: 'boolean',
            description: 'Activate brief after saving. Defaults to true for active-status saves; pass false to keep the current active brief unchanged.'
          },
          status: {
            type: 'string',
            enum: ['active', 'completed', 'archived'],
            description: 'Brief status (for filtering)'
          },
          updates: {
            type: 'object',
            description: 'Updates to apply (for update action). Accepts: title (string), content (string), status ("active" | "completed" | "archived"), tags (string[])',
            properties: {
              title: { type: 'string' },
              content: { type: 'string' },
              status: { type: 'string', enum: ['active', 'completed', 'archived'] },
              tags: { type: 'array', items: { type: 'string' } }
            }
          }
        },
        required: ['action']
      }
    }
  ];
}
