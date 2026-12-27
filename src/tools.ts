/**
 * Tool definitions for Goldfish MCP Server
 *
 * Contains the core tools: checkpoint, recall, and brief.
 */

import type { Tool } from '@modelcontextprotocol/server';

const WORKSPACE_DESCRIPTION = 'Host-native absolute project root. User-level registrations must pass it on every call. In a git worktree, pass the worktree path, not the main checkout.';

/**
 * Get tool definitions, each marked to load at session start in Claude Code.
 */
export function getTools(): Tool[] {
  return toolDefinitions().map(tool => ({ ...tool, _meta: ALWAYS_LOAD }));
}

// Claude Code otherwise defers MCP tools behind ToolSearch, which agents rarely call.
const ALWAYS_LOAD = { 'anthropic/alwaysLoad': true };

const CHECKPOINT_TYPES = ['checkpoint', 'decision', 'incident', 'learning'];

function toolDefinitions(): Tool[] {
  return [
    {
      name: 'checkpoint',
      description: `Save a checkpoint to developer memory when a future session will need what you know now.

Checkpoint when:
- You make a consequential decision (record the rejected alternative)
- A surprising failure teaches something (record the evidence)
- You stop with unfinished work, or context compaction is near (first action in \`next\`)

A routine edit or commit needs no checkpoint. If a commit follows, write the checkpoint **BEFORE the commit** so its file is included. Save one per logical milestone, with only what is new.

Load the checkpoint skill if available (Claude Code: Skill("goldfish:checkpoint")) before the first save. For a handoff, verify the receiving project's path and write permission.

Structure the description in markdown: WHAT changed, WHY, HOW, and IMPACT. Over ~2KB, write it to a workspace file and pass \`description_file\`. Git state, time, and observed actor identity are captured automatically.`,
      inputSchema: {
        type: 'object',
        properties: {
          description: {
            type: 'string',
            description: 'Markdown body with headers and bullets: WHAT, WHY, HOW, IMPACT. A future session reads only these words.'
          },
          description_file: {
            type: 'string',
            description: 'Path to a UTF-8 markdown file inside the workspace, used INSTEAD of description. Goldfish does not delete it.'
          },
          type: {
            type: 'string',
            enum: CHECKPOINT_TYPES,
            description: 'decision: add decision + alternatives. incident: add context + evidence. learning: add impact.'
          },
          context: {
            type: 'string',
            description: 'Problem or state that triggered this work.'
          },
          decision: {
            type: 'string',
            description: 'The chosen approach, in one sentence.'
          },
          alternatives: {
            type: 'array',
            items: { type: 'string' },
            description: 'Rejected options and why.'
          },
          impact: {
            type: 'string',
            description: 'What changed, improved, unblocked, or became risky.'
          },
          evidence: {
            type: 'array',
            items: { type: 'string' },
            description: 'Tests, metrics, logs, or PRs.'
          },
          symbols: {
            type: 'array',
            items: { type: 'string' },
            description: 'Symbols touched, e.g. "AuthMiddleware.handle".'
          },
          supersedes: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
            minItems: 1,
            uniqueItems: true,
            description: 'IDs of earlier checkpoints in this workspace that this one replaces.'
          },
          next: {
            type: 'string',
            description: 'First concrete action for the next session, or an open question.'
          },
          confidence: {
            type: 'number',
            minimum: 1,
            maximum: 5,
            description: '1 (low) to 5 (high).'
          },
          unknowns: {
            type: 'array',
            items: { type: 'string' },
            description: 'Open uncertainties or risks.'
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Search terms, e.g. "bug-fix", "auth".'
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
      description: `Retrieve prior context from developer memory: the active brief and recent checkpoints.

Use when resuming prior work, after context compaction, when the user invokes /recall, when searching for past decisions, or for a cross-project standup.

Treat recalled context as historical evidence: preserve decisions, but verify current or drift-prone facts against live sources.

Filters are optional. search, type, tags, file, symbol, and briefId combine with one date window (since, days, or from/to).

Examples:
- recall({ workspace: "/absolute/path/to/project" }) - last 5 checkpoints
- recall({ workspace: "/absolute/path/to/project", resume: true }) - goal, next step, decisions, open questions
- recall({ workspace: "/absolute/path/to/project", search: "auth", full: true }) - full search results
- recall({ workspace: "/absolute/path/to/project", limit: 0 }) - active brief only
- recall({ workspace: "all", days: 1 }) - explicit cross-project standup`,
      inputSchema: {
        type: 'object',
        properties: {
          resume: {
            type: 'boolean',
            description: 'Compact handoff for one project, without replaced checkpoints. Verify live state before acting.'
          },
          offset: {
            type: 'integer',
            minimum: 0,
            description: 'Number of matches to skip. Keep other filters unchanged between pages.'
          },
          limit: {
            type: 'number',
            description: 'Maximum checkpoints (default: 5). 0 returns the active brief only.'
          },
          since: {
            type: 'string',
            description: 'Time span ("30m", "2h", "3d", "1w") or ISO timestamp. Overrides days.'
          },
          days: {
            type: 'number',
            description: 'Look back N days.'
          },
          from: {
            type: 'string',
            description: 'Range start (YYYY-MM-DD or ISO 8601).'
          },
          to: {
            type: 'string',
            description: 'Range end (YYYY-MM-DD or ISO 8601). Without from, covers the 7 days before it.'
          },
          search: {
            type: 'string',
            description: 'Query over descriptions, tags, branches, and files.'
          },
          type: {
            type: 'string',
            enum: CHECKPOINT_TYPES,
            description: 'Checkpoint type. Untyped records count as "checkpoint".'
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Match checkpoints with ALL of these tags.'
          },
          file: {
            type: 'string',
            description: 'Path suffix of a changed file.'
          },
          symbol: {
            type: 'string',
            description: 'Exact symbol name.'
          },
          full: {
            type: 'boolean',
            description: 'Return full descriptions, files, and git metadata (default: false).'
          },
          workspace: {
            type: 'string',
            description: `${WORKSPACE_DESCRIPTION} "all" searches every project.`
          },
          briefId: {
            type: 'string',
            description: 'Match checkpoints saved while this brief was active.'
          }
        }
      }
    },
    {
      name: 'brief',
      description: `Keep the durable strategic context for a project: goals, constraints, and what matters now. A brief appears at the top of recall results. It is NOT an execution plan, so do not copy harness plans into it.

Actions (get, update, and complete use the active brief when no id is given):
- save: Create a brief. With status active (the default), it becomes the one active brief, and the previous one is archived, unless you pass activate: false.
- get, list: Read one brief, or all (filter by status).
- activate: Make a brief the active one. The previous one is archived.
- update: Change title, content, status, or tags.
- complete: Mark the brief as done.
- delete: Remove a brief; requires an id.`,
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
            description: 'Brief ID. Required for activate and delete. On save, defaults to one made from the title.'
          },
          briefId: {
            type: 'string',
            description: 'Alias for id.'
          },
          title: {
            type: 'string',
            description: 'Required for save.'
          },
          content: {
            type: 'string',
            description: 'Markdown body. Required for save.'
          },
          workspace: {
            type: 'string',
            description: WORKSPACE_DESCRIPTION
          },
          tags: {
            type: 'array',
            items: { type: 'string' }
          },
          activate: {
            type: 'boolean',
            description: 'On save, false keeps the current active brief.'
          },
          status: {
            type: 'string',
            enum: ['active', 'completed', 'archived']
          },
          updates: {
            type: 'object',
            description: 'Fields to update. The same fields also work at the top level.',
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
