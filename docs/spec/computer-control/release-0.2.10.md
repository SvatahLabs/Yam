# Yam 0.2.10: a declined prompt is not the person's no

Status: **specified 2026-12-07, before the code.** The owner, on finding F1 of the real Claude Code check
(`~/setup-logs/claude-code-prompt-028/REPORT.md`): "Yes, fix F1". Specified first as 0.2.9; 0.2.9 was already the
self-sign install release (`release-0.2.9.md`), so on the owner's choice this ships as 0.2.10 on top of it.

## What the person saw

In the Claude desktop app, with the session in auto mode, an agent asked Yam for access twice. Each time Yam asked in
Claude Code's prompt (an MCP elicitation, form mode), and each time the request was decided 58–79 ms later. The owner
saw nothing: no prompt in Claude Code, nothing in Yam's window. Yet Yam's audit recorded both as
`access.decided … denied … by "claude-code (MCP) · ~/Workspace/Yam, answered in its harness"`, the agent was told
"The person said no in claude-code's prompt. Nothing was done." with `next: do-not-retry`, and Yam's window was never
given the request to answer. The desktop app's log shows the elicitation never reached it: Claude Code answered it
inside the CLI. A later ask in auto mode did reach the owner, so the client does this only sometimes.

## Why

`harnessAnswerOf` (`packages/mcp/src/server.ts`) reads an elicitation's `decline` as the person's Deny. But the form
Yam shows has its own Deny: an `accept` whose `answer` is `deny`, with the person's reason if they gave one (the same
check's Deny with a reason arrived that way). A bare `decline` carries no answer and no reason, and a client may send
one without showing the form at all. Reading it as the person's no puts a consent decision the person never made into
the hash-chained audit, and `do-not-retry` keeps the agent from asking again.

The design said "The harness is trusted as the person, or as the auto mode the person gave it" (design §7.2, *In the
harness*). The owner's rule for the check was that only the person's answers count, and their yes to F1 applies it:
the harness's own Deny in its form is the person's; a decline without the form's answer is not.

## 0.2.10

- **A bare `decline` answers nothing.** `harnessAnswerOf({action: "decline"})` is `undefined`, as a `cancel` is. The
  MCP server then dismisses the hold (HX-03): the call returns at once, nothing was done, no decision is recorded, and
  the request stays pending for Yam's window until it expires. With a person view live the agent waits for that answer
  (`next: wait-for-person`); with none, it tells the person where to answer (`next: tell-person`).
- **Only the form's Deny is the person's no**: `accept` with `answer: "deny"` (and the reason, if any), unchanged:
  `The person said no in <agent>'s prompt: "<reason>". Nothing was done.`, `next: do-not-retry`.
- **The unanswered wording no longer says who closed the prompt.** A dismiss comes from a person closing the prompt,
  from the client's auto mode, or from anything else the client does, and Yam cannot tell which. So:
  - to the agent: `The prompt in <agent> closed without an answer. Nothing was done, and request <id> still waits in
    Yam until HH:MM.` (was "The person closed the prompt in <agent> without answering.");
  - the sentence for the person (`tell-person`): `My request's prompt closed without an answer, so nothing was done.
    You can still answer it in Yam's window, or with yam access watch in your own terminal, and then I can try again.`
    (was "You closed the prompt without answering, …").
  The ran-out wording ("Nobody answered the prompt in <agent> within …") is unchanged.
- The design (§7.2, *In the harness*) and `docs/mcp.md` say so.

## Tests

- `packages/mcp/test/harness-asks.test.ts`: `harnessAnswerOf` gives nothing for a decline (unit); a held call whose
  form is declined returns at once, refused, nothing done, with the request still pending and the neutral wording (was
  "refuses on decline, as the person's no"); the cancel cases' expected wording.
- `packages/surface-control/test/harness-answer.test.ts`: the dismissed hold's wording.

## Out of scope

- Why Claude Code's auto mode sometimes settles an elicitation itself: the client's behaviour, to be reported to it.
- The ran-out message's "within 5 minutes" for a 10-minute hold, and `status: pending` beside "has expired" (F6).
- The other findings of the check (F2–F12).
