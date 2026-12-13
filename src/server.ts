#!/usr/bin/env bun
/**
 * Goldfish MCP Server
 *
 * Provides core tools for AI agents:
 * - checkpoint: Save work progress
 * - recall: Restore context
 * - brief: Manage durable strategic context
 */

import { CLIENT_INFO_META_KEY, Server, type Root } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { getTools } from './tools.js';
import { getInstructions } from './instructions.js';
import { handleCheckpoint, handleRecall, handleBrief } from './handlers/index.js';
import type { CheckpointArgs, RecallArgs, BriefArgs, ObservedActor } from './types.js';
import { getLogger } from './logger.js';
import {
  WORKSPACE_UNBOUND_MESSAGE,
  resolveWorkspaceWithSource
} from './workspace.js';
import {
  formatKnownProjects,
  WORKSPACE_SUGGESTIONS_LABEL
} from './workspace-recovery.js';
import { listRegisteredProjects } from './registry.js';
import { usageLabels } from './usage.js';

export const SERVER_VERSION = '8.4.0';
const WORKSPACE_AWARE_TOOLS = new Set(['checkpoint', 'recall', 'brief']);
export const DEFAULT_SESSION_KEY = 'default';
const ROOTS_LIST_TIMEOUT_MS = 500;

// Re-export for backward compatibility with tests
export { getTools, getInstructions, handleCheckpoint, handleRecall, handleBrief };

/**
 * Read the MCP client name for the request's protocol era. On 2026-07-28 the
 * client's identity rides on every request's `_meta` envelope under
 * CLIENT_INFO_META_KEY; 2025-era connections keep the initialize-scoped
 * `getClientVersion()`.
 */
function readMcpClientName(
  ctx: { mcpReq: { envelope?: unknown } },
  server: Server
): string | undefined {
  const envelope = ctx.mcpReq.envelope;
  if (envelope === undefined) {
    const name = server.getClientVersion()?.name?.trim();
    return name ? name : undefined;
  }

  if (envelope === null || typeof envelope !== 'object') {
    return undefined;
  }
  const clientInfo = (envelope as Record<string, unknown>)[CLIENT_INFO_META_KEY];
  if (!clientInfo || typeof clientInfo !== 'object') {
    return undefined;
  }
  const name = (clientInfo as Record<string, unknown>).name;
  if (typeof name !== 'string') {
    return undefined;
  }
  const trimmed = name.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Extract MCP-observed identity for a checkpoint save. This is the only place
 * allowed to inspect MCP request context; storage receives a plain object.
 */
function extractObservedActor(
  ctx: { sessionId?: string; mcpReq: { envelope?: unknown } },
  server: Server
): ObservedActor | undefined {
  const observed: ObservedActor = {};
  const harness = readMcpClientName(ctx, server);
  const session = ctx.sessionId;
  if (harness) observed.harness = harness;
  if (session && session !== DEFAULT_SESSION_KEY) observed.session = session;
  return observed.harness || observed.session ? observed : undefined;
}

function asObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return { ...value as Record<string, unknown> };
  }

  return {};
}

async function requestRoots(
  sendRequest: (request: { method: 'roots/list' }) => Promise<{ roots: Root[] }>
): Promise<Root[] | undefined> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      sendRequest({ method: 'roots/list' }),
      new Promise<undefined>(resolve => {
        timeout = setTimeout(() => resolve(undefined), ROOTS_LIST_TIMEOUT_MS);
      })
    ]);
    return result?.roots;
  } catch {
    return undefined;
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

/**
 * Claude Code updates roots/list after EnterWorktree but sends no
 * notifications/roots/list_changed, so roots are requested on every call.
 */
export async function hydrateWorkspaceArguments(
  name: string,
  rawArgs: unknown,
  canRequestRoots: boolean,
  sendRequest: (request: { method: 'roots/list' }) => Promise<{ roots: Root[] }>
): Promise<{ args: Record<string, unknown> }> {
  const args = asObject(rawArgs);

  if (!WORKSPACE_AWARE_TOOLS.has(name)) {
    return { args };
  }

  const workspace = typeof args.workspace === 'string' ? args.workspace : undefined;

  if (workspace === 'all') {
    if (name === 'recall') return { args };
    throw new Error(`workspace="all" is only valid for recall, not ${name}`);
  }

  const explicit = workspace !== undefined && workspace !== 'current' ? workspace : undefined;
  const fixedEnv = process.env.GOLDFISH_WORKSPACE;
  const roots = explicit !== undefined || fixedEnv?.trim() || !canRequestRoots
    ? undefined
    : await requestRoots(sendRequest);

  const resolved = await resolveWorkspaceWithSource(explicit, {
    ...(roots !== undefined ? { roots } : {}),
    cwd: process.cwd()
  });
  return {
    args: {
      ...args,
      workspace: resolved.path
    }
  };
}

export function createServer() {
  const server = new Server(
    {
      name: 'goldfish',
      version: SERVER_VERSION
    },
    {
      capabilities: {
        tools: {}
      },
      instructions: getInstructions()
    }
  );
  let listed = false;
  let used = false;
  const trackUsage = process.env.GOLDFISH_USAGE !== 'off';
  server.setRequestHandler('tools/list', async (_, ctx) => {
    if (trackUsage && !listed) {
      listed = true;
      void getLogger().info(`tools.list ${usageLabels(readMcpClientName(ctx, server))}`);
    }
    return { tools: getTools() };
  });

  server.setRequestHandler('tools/call', async (request, ctx) => {
    const { name, arguments: args } = request.params;
    const log = getLogger();
    const start = performance.now();
    const actor = extractObservedActor(ctx, server);
    const tool = WORKSPACE_AWARE_TOOLS.has(name) ? name : 'unknown';
    const first = Number(!used);
    used = true;
    const record = (failed: boolean) => {
      const ms = (performance.now() - start).toFixed(1);
      const next = !failed && tool === 'checkpoint' && typeof args?.next === 'string' && args.next.trim() !== '';
      const usage = trackUsage ? ` ${usageLabels(actor?.harness)} first=${first} next=${Number(next)}` : '';
      void log[failed ? 'error' : 'info'](`tool.call name=${tool} duration=${ms}ms${usage}`);
    };

    try {
      const { args: hydratedArgs } = await hydrateWorkspaceArguments(
        name,
        args,
        ctx.mcpReq.envelope === undefined,
        request => ctx.mcpReq.send(request)
      );
      let result;
      switch (name) {
        case 'checkpoint':
          result = await handleCheckpoint(
            hydratedArgs as unknown as CheckpointArgs,
            actor
          );
          break;
        case 'recall':
          result = await handleRecall(hydratedArgs as RecallArgs);
          break;
        case 'brief':
          result = await handleBrief(hydratedArgs as unknown as BriefArgs);
          break;
        default:
          throw new Error(`Unknown tool: ${name}`);
      }

      record(false);
      return result;
    } catch (error: any) {
      record(true);
      let message = error?.message ?? String(error);
      if (typeof message === 'string' && message.includes(WORKSPACE_UNBOUND_MESSAGE)) {
        try {
          const projects = await listRegisteredProjects();
          const hasSuggestions = message.includes(WORKSPACE_SUGGESTIONS_LABEL);
          message += formatKnownProjects(projects, !hasSuggestions);
        } catch {
          message = String(message);
        }
      }
      return {
        content: [
          {
            type: 'text',
            text: `Error: ${message}`
          }
        ],
        isError: true
      };
    }
  });

  return server;
}

/**
 * Start MCP server (when run directly)
 */
export async function startServer() {
  void serveStdio(() => createServer());

  const log = getLogger();
  log.info(`server.start version=${SERVER_VERSION}`);
  log.cleanup();

  console.error('Goldfish MCP Server started');
  console.error('Tools: checkpoint, recall, brief');
}

// Run server if executed directly
if (import.meta.main) {
  startServer().catch(console.error);
}
