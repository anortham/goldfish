# Goldfish use in local agent transcripts

On December 13, 2026, I found Goldfish calls in **15 of 27 project sessions** across eight starting workspaces.
The full sample had 16 of 35 sessions across ten workspaces.
The difference includes two Cursor connection tests, one of which called Goldfish four times.

## Project work

Each column counts sessions with at least one call. A session can use several tools.
Dates show the first and last session starts in each sample. All dates are in 2026.

| Agent and model | Dates | Sessions | Any | Recall | Checkpoint | Brief |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Claude Opus 5.5 | Nov 21 to Dec 12 | 7 | 4 | 3 | 4 | 1 |
| Claude Fable 5.2 | Nov 14 to Dec 5 | 3 | 3 | 3 | 3 | 1 |
| Codex GPT-6.3 Astra | Dec 12 to 13 | 9 | 7 | 4 | 7 | 1 |
| Antigravity Gemini 4 Neon High | Nov 28 to Dec 12 | 5 | 0 | 0 | 0 | 0 |
| Antigravity, model unknown | Sep 15 | 1 | 0 | 0 | 0 | 0 |
| Grok 4.6 | Aug 17 to 22 | 2 | 1 | 1 | 0 | 0 |
| Total | | 27 | 15 | 11 | 14 | 3 |

The agents made 16 recall calls, 25 checkpoint calls and nine brief calls.
All 25 saves returned confirmation. One Codex user explicitly requested a checkpoint.
Another told Codex that Goldfish was available again. These totals include prompted use.

The samples differ by project, date, task and tool access.
All three Fable sessions and six of seven Opus sessions worked on the same project.
Codex history covered only two days. The counts cannot establish a model ranking or a trend.

## What the agents remembered

- **Resume.** Two Claude sessions opened with a pasted handoff. Both called recall within five tool calls.
  The prompts already included instructions. The transcripts cannot show whether recall was necessary.
- **Decisions.** Agents marked 13 of 25 saves as decisions. Claude recorded a change to release scope.
  Codex recorded two user policy choices together. It also recorded a database test choice after a user request.
  The tags include proposals. Counting them cannot measure the fraction of all decisions saved.
- **Handoffs.** Claude included a structured `next` field in 13 of 13 saves. Codex included it in 5 of 12.
  Three of the five Codex entries came from one session. An absent field can be correct when work is complete.
  In two explicit requests to start a new session, Claude had saved a relevant next step.
  Codex pointed to starter documents in a new project. Its earlier checkpoint covered a different project.
  Both provided a handoff. Only one had a matching Goldfish next step.
- **Effect of recall.** I checked the returned text and subsequent actions for all 16 project recalls.
  Two calls clearly redirected the next action. Grok saw the wrong workspace and retried with an explicit path.
  Codex spotted a release instruction that Git contradicted and investigated stale handoffs.
  That gives a lower bound of 2 of 16, including one recovery from an error.
  Other calls accompanied planning, status checks and brief updates. I could not isolate their effect from other evidence.
  The [September audit](../../TODO.md) used different judges and selection rules. Do not compare the rates.

## What to test next

1. Check Antigravity tool access first. Both local MCP configuration files were empty at audit time.
   MCP is the protocol agents use to call Goldfish. Two sessions used T3 tools through that protocol.
   Neither proves Goldfish was available. Test tool discovery and a read in each host before changing prompts.
2. Test a cross-project handoff. Check whether the destination project receives a usable next step when work remains.
   Include a completed task as a control. It should need no checkpoint.
3. Compare models on the same tasks with verified access. Record whether the user prompted each call.
   Check the next session for evidence that it used the saved decision. Keep routine edits out of the target.

## How to repeat the audit

Use retained local history across all workspaces. Include sessions with an assistant response and zero calls.
Count the main agent once per user-started session. Use the starting workspace for sessions that change projects.
Exclude the audit itself, child agents, inherited history, four delegated Claude reviews and one provider continuation.
The continuation did save a checkpoint after Antigravity stopped. It is outside both samples.

- Read top-level Claude project transcripts and Codex session files. Use the first Codex session record to identify children.
- Join Antigravity full transcript chunks in order before parsing. Include both native and T3 provider storage.
  Keep conversations that start with explicit user input.
- Read Grok primary chat histories and Cursor agent transcripts. Cursor did not report a model.
- Count structured tool invocations, including Grok and Cursor wrappers and executed Codex tool calls inside scripts.
  Exclude tool searches, mentions, direct file access and calls copied into child sessions.
- For project work, exclude three Claude sessions about general questions or usage analysis, three Codex setup sessions
  and both Cursor connection tests. Keep reviews, build checks and releases even if no save was warranted.

The audit covers this machine's retained history. Deleted sessions, other machines and missing tool records remain unknown.
The report contains aggregate findings. It includes no raw transcripts or user identifiers.

## Follow-up checks on December 13

After the audit, I enabled Goldfish in the local Antigravity CLI and in T3.
Both agents read an empty test workspace through Goldfish. T3 exposed the tools on demand.
An Antigravity CLI session saved a cursor pagination handoff in the receiving project only.
A fresh session recovered the exact first action. Both sessions had explicit prompts.
The isolated [usage report](../../README.md#local-usage-statistics) counted two server instances,
four recalls and one checkpoint with a next step. The server had no model label.

Claude Haiku 4.5 ran seven mocked cases after the guidance changes.
All three handoff documents and the routine edit passed. All three checkpoint cases saved the expected content.
Those three cases failed the skill invocation check because the model called the tool directly.
Earlier runs also missed saves. One run per final case cannot establish reliability.
Keep the skill and tool checks separate. Repeat the same tasks with verified tool access before comparing models.
