/**
 * Session-start hook payload for harnesses that inject context (Claude Code, Codex CLI, Cursor).
 *
 * Every session pays for this text, and hosts that show the server instructions
 * or the tool descriptions already carry the details. The payload therefore holds
 * only the rules that must survive when the host shows neither.
 */

/**
 * Build the static guidance injected at session start.
 */
export function getHookContext(): string {
  return `# Goldfish Memory

This session has the goldfish MCP tools \`checkpoint\`, \`recall\`, and \`brief\`. If they are not listed, they are deferred: search for them before you say that memory is unavailable.

- **Save a checkpoint without asking** when you make a consequential decision, hit a surprising failure, or stop with unfinished work that a later session or another person continues. Put the first action in \`next\`. Routine edits and commits need none.
- Write the checkpoint **BEFORE the commit** and commit \`.memories/\` with it. Never add \`.memories/\` to .gitignore.
- Write the description as structured markdown: WHAT changed, WHY, HOW, and the IMPACT on the next session.
- Call \`recall\` when resuming prior work, after context loss, when asked, or when earlier decisions matter. Verify drift-prone facts against live sources.
- Keep project direction in a \`brief\`. Update it when goals shift, complete it when the work lands, archive it when superseded.
- Pass the host-native absolute project root as \`workspace\` on every call. In a git worktree, pass the worktree path, not the main checkout.`;
}
