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
  return `# Goldfish

This session has the goldfish MCP tools \`checkpoint\`, \`recall\`, and \`brief\`. If they are not listed, they are deferred: search for them before you say that memory is unavailable.

- **Save a checkpoint without asking** when you make a consequential decision, hit a surprising failure, or stop with unfinished work. Put the first action in \`next\`. Routine edits and commits need none.
- Save a project decision or verdict even when no file changed: other agents cannot read your private memory notes.
- Write it **BEFORE the commit**, as markdown with WHAT, WHY, HOW, IMPACT. Commit \`.memories/\` with it. Never git-ignore it.
- Call \`recall\` when resuming prior work, after context loss, when asked, or when earlier decisions matter. Verify drift-prone facts against live sources.
- Keep project direction in a \`brief\`. Update it when direction changes or the project is dropped, complete it when the work lands, archive it when superseded.
- Pass the host-native absolute project root as \`workspace\` on every call. In a git worktree, pass the worktree path, not the main checkout.`;
}
