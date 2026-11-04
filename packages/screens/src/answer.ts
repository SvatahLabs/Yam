/**
 * When an action's answer leaves the status line (W5-470, W5-401).
 *
 * Both views show the last action's answer over the screen's own status, and
 * nothing but the next action ended an answer. "Binding the targets in the
 * project's flows." stood through a capture begun at a terminal after Bind
 * targets' session had finished. "Agents were stopped again after you chose to
 * resume…" stood in red after agents were let act again, and "Denied. The
 * agent was told no." stood through a stop.
 *
 * One rule for both views: an answer is said for the moment it was given, and
 * the service's next word on what it was said over ends it.
 * - An event that changes what the screen in view says of itself, its status,
 *   ends it. Access is the exception: its status counts what waits, which
 *   every request changes and its list shows.
 * - A stop, or agents let act again, ends it. Every screen's chip shows that,
 *   and any answer is said under it. An answer that worked, heard back as the
 *   change its own action made, is kept: it is the same news.
 */
import type { ScreenStateBase } from "./types.js";

/** What answered: the action, and whether it worked. */
export interface Answer {
  readonly from?: string;
  readonly ok: boolean;
}

/** The actions each stop event is the echo of. */
const OWN: Readonly<Record<string, readonly string[]>> = {
  "access.stopped": ["access.stop", "access.stop-agent"],
  "access.resumed": ["access.resume"],
};

/**
 * The events that say an action's work is over (W5-408): "Healing run <id>."
 * stood on the status line after the healer had finished.
 */
/** A person's answer to a request, whose line a new request ends (W5-1086). */
const ANSWERS: readonly string[] = ["access.approve", "access.deny"];

const FINISHES: Readonly<Record<string, readonly string[]>> = {
  "heal.summary": ["heal.run"],
  "heal.finished": ["heal.run"],
};

/** Whether `event`, which folded the screen in view from `before` to `after`, ends `answer`. */
export function endsAnswer(answer: Answer, event: { readonly kind: string }, before?: ScreenStateBase, after?: ScreenStateBase): boolean {
  // An answer's line goes when a new request waits (W5-1086): "You refused what cursor asked." stood beside the next request.
  if (event.kind === "access.requested" && answer.from !== undefined && ANSWERS.includes(answer.from)) return true;
  if (answer.from !== undefined && FINISHES[event.kind]?.includes(answer.from) === true) return true;
  const own = OWN[event.kind];
  if (own !== undefined) return !(answer.ok && answer.from !== undefined && own.includes(answer.from));
  return before !== undefined && after !== undefined && before.screen !== "access" && after.status !== before.status;
}
