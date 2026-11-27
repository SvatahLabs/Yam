/**
 * An answer that gives access, confirmed (YB-57).
 *
 * In the 0.2.2 guest UAT a person typed `q`, then "yam access watch" and
 * Return, meaning to quit the cockpit, while it showed a high-risk request:
 * the `t` of "watch" allowed it until its agent disconnected. Answers were
 * single letters with nothing after them. So, in the cockpit's request box
 * and in `yam access watch` alike, a key that allows (once, until it
 * disconnects, always, a handover) or refuses for good only opens a line that
 * says what it does and to whom. Return confirms it, and only when it comes
 * at least `CONFIRM_SETTLE_MS` after the key: a Return sooner came with
 * typing. Any other key cancels it, and does nothing else.
 */

/** How long after the answer key a Return must come to confirm it: sooner, it came with typing. */
export const CONFIRM_SETTLE_MS = 500;

/** What a confirmed answer does. */
export type ConfirmedAnswer = "once" | "disconnect" | "always" | "handover" | "never";

/** An answer key pressed and waiting for its Return. */
export interface PendingAnswer {
  /** The key the person pressed, as the view names it: `t`, `o`, `A`, `h`, `N`. */
  readonly key: string;
  readonly answer: ConfirmedAnswer;
  /** The request it answers, as the view tells requests apart (its copy of Yam and its id). */
  readonly request: string;
  /** When the key came (`Date.now()`). */
  readonly at: number;
}

/** The view's answer keys that need a confirm, and what each does. */
export function confirmedBy(key: string): ConfirmedAnswer | undefined {
  if (key === "o") return "once";
  if (key === "t") return "disconnect";
  if (key === "A") return "always";
  if (key === "h") return "handover";
  if (key === "N") return "never";
  return undefined;
}

/**
 * The confirm line: what the answer does, to whom, and the one key that does it.
 * `what` is what the request asks, in its own words ("start bash").
 */
export function confirmLine(answer: ConfirmedAnswer, who: string, what: string): string {
  if (answer === "handover") return `Hand this computer over to ${who} until it disconnects? Press Return to hand it over; any other key cancels.`;
  if (answer === "never") return `Refuse ${who} for good: it may never ${what}? Press Return to refuse; any other key cancels.`;
  const how = answer === "once" ? "this once" : answer === "always" ? "always" : "until it disconnects";
  return `Allow ${who} to ${what} ${how}? Press Return to allow; any other key cancels.`;
}

/** What a key does to a pending answer. */
export type ConfirmStep = { readonly kind: "send" } | { readonly kind: "cancel"; readonly said: string };

/** "allowed", "handed over" or "refused", for what a cancel did not do. */
function notDone(answer: ConfirmedAnswer): string {
  return answer === "handover" ? "handed over" : answer === "never" ? "refused" : "allowed";
}

/**
 * What a key does while `pending` waits: Return, past the settle time and on
 * the request still shown, sends it; anything else cancels it, with why.
 */
export function confirmStep(pending: PendingAnswer, key: { readonly return: boolean }, now: number, shownRequest: string | undefined): ConfirmStep {
  const nothing = `Nothing was ${notDone(pending.answer)}`;
  if (shownRequest !== pending.request) return { kind: "cancel", said: `${nothing}: the request you pressed ${pending.key} for is no longer the one shown.` };
  if (!key.return) return { kind: "cancel", said: `${nothing}: a key other than Return came after ${pending.key}. The request still waits.` };
  if (now - pending.at < CONFIRM_SETTLE_MS) {
    return { kind: "cancel", said: `${nothing}: Return came right after ${pending.key}, as it does when you type. To answer it, press ${pending.key}, read the line, then press Return.` };
  }
  return { kind: "send" };
}

/** Said when a confirm is left with q, Esc or ^x: nothing was sent. */
export function confirmLeft(pending: PendingAnswer): string {
  return `Nothing was ${notDone(pending.answer)}. The request still waits.`;
}
