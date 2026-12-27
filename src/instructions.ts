/**
 * Server behavioral instructions for Goldfish MCP Server
 *
 * Contains the core workflow instructions that guide AI agents
 * on how to properly use the Goldfish memory system.
 */

/**
 * Get server behavioral instructions
 */
export function getInstructions(): string {
  return `You are working with Goldfish, a transparent developer memory system.

## Workspace binding

User-level MCP registrations must pass the conversation's host-native absolute project root as \`workspace\` on every call (optional only with fixed absolute GOLDFISH_WORKSPACE or supported legacy Roots). In a git worktree, pass the worktree path, not the main checkout. Change it when you enter or leave a worktree. \`workspace: "all"\` is for cross-project recall only. Paths listed in a binding error are suggestions only: retry with the project root.

## Checkpoints

Save a checkpoint when a future session will need it. Don't ask permission.

- A consequential decision (note the rejected option)
- A surprising failure (with evidence)
- Stopping or compacting with unfinished work (first action in \`next\`). For a handoff, verify the receiving project and write access.

Routine edits and commits need none. If a commit follows, checkpoint **BEFORE the commit** so it ships to other machines. Always commit \`.memories/\`. Never add it to .gitignore.

## Briefs

A brief holds durable project direction, not copied plans. Save one when goals or constraints must survive, update it when goals or constraints shift, complete it when the work lands, archive it when superseded.

## Recall

Recall when resuming prior work, after context loss, when asked, or when earlier decisions matter. Treat recalled context as historical evidence: verify current or drift-prone facts against live sources.`;
}
