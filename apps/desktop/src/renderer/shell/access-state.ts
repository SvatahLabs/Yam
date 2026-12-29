/**
 * The window's Access state (PA-09, PA-10; CA-U03): what the chip on every
 * screen and the request panel over it are drawn from — loaded beside the
 * screen, and folded with the broker's access events as they arrive.
 *
 * Kept newest (W2-51). A load sets out on start, after every access answer,
 * on the events that change more than they say, and every fifteen seconds, so
 * loads overlap; and an event is folded in the moment it arrives. A load that
 * set out before a request arrived, coming back after it, put the older state
 * back: the request was gone from the window until the next load, up to
 * fifteen seconds later — a request's arrival starts none. So every load and
 * every event takes a turn, and a load's answer is kept only if nothing newer
 * — a later load's answer, or an event — came while it was out. What an event did
 * then stands; and when an event was the newest, the window reads again at
 * once, for what the event could not say (a grant an approval made, which the
 * just-allowed receipt is drawn from).
 *
 * Every holder of Access is this one (W2U-42). The Access screen drew a state
 * of its own, loaded by the shell's screen load and folded by its own fold,
 * and the small window kept another: each kept whatever load answered last, so
 * a request that arrived while one was out went out of sight there — on
 * Access, "Nothing is waiting for you." beside a chip saying a request waits,
 * with no timer to bring it back. The Access screen is now drawn from the
 * window's state, and the small window holds its own through this hook; both
 * take the broker's events through `follow`, so they cannot take them
 * differently either.
 *
 * And what the window may not do while the state says so (W2U-44): `refusal`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accessLoaded, applyAccessEvent, type AccessState, type Action, type ScreenStateBase } from "@svatah/yam-screens";
import { askersOf, toldApart } from "./told-apart.js";

type AccessEvent = Parameters<typeof applyAccessEvent>[1];

/**
 * The events Access is folded from: access., agent. and control.changed — and
 * an agent's input on the screen and what a helper may still hold (CA-K05),
 * which the chip and Access draw. Those two were left out, so the chip said an
 * agent was using the screen only when a read every fifteen seconds fell inside
 * the ten seconds it says so for (the wave 3b verification).
 */
export const isAccessKind = (kind: string): boolean =>
  kind.startsWith("access.") || kind.startsWith("agent.") || kind === "control.changed" || kind === "input.dispatched" || kind === "live.starting" || kind === "live.ended" || kind === "display.held" || kind === "display.person";

/**
 * The events that change more than they say — a new agent's grants, what a
 * stop took back — so the window reads Access again on them. And
 * access.revoked (found re-checking W3A-49 in wave 3b): a program taken off
 * the known programs (D12) is said with it, which the model's fold does not
 * read — it takes back grants — and the program stayed listed as it was set.
 */
const READ_AGAIN = new Set(["agent.connected", "agent.left", "access.decided", "access.revoked", "access.stopped", "access.resumed", "access.confirmed"]);

export function useAccess(load: () => Promise<AccessState>): {
  readonly access: AccessState | undefined;
  readonly reload: () => Promise<void>;
  readonly apply: (event: AccessEvent) => void;
  /** One of the service's events: folded in when it is about Access, and read again after when it changes more than it says. */
  readonly follow: (event: AccessEvent) => void;
} {
  const [access, setAccess] = useState<AccessState | undefined>(undefined);
  const turn = useRef(0);
  const lastEvent = useRef(0);
  const landed = useRef(0);
  const reload = useCallback(async (): Promise<void> => {
    const mine = ++turn.current;
    const loaded = await load();
    /*
     * Kept unless something newer is: a load that answered after setting out
     * later, or an event since it set out. Kept only when no load set out after
     * it, a load slower than the fifteen seconds between reads was always
     * overtaken and never landed (W3B-80).
     */
    if (mine > landed.current && lastEvent.current < mine) {
      landed.current = mine;
      // A load that could not read the status keeps the requests already shown (W3B-80).
      setAccess((before) => accessLoaded(before, loaded));
    } else if (lastEvent.current === turn.current) await reload();
  }, [load]);
  const apply = useCallback((event: AccessEvent): void => {
    lastEvent.current = ++turn.current;
    setAccess((before) => (before === undefined ? before : applyAccessEvent(before, event)));
  }, []);
  const follow = useCallback(
    (event: AccessEvent): void => {
      if (!isAccessKind(event.kind)) return;
      apply(event);
      if (READ_AGAIN.has(event.kind)) void reload();
    },
    [apply, reload],
  );
  useEffect(() => {
    void reload();
    // What an event cannot carry — a new agent's grants, a share — arrives with a load now and then.
    const timer = setInterval(() => void reload(), 15_000);
    return () => clearInterval(timer);
  }, [reload]);
  /*
   * Two connected agents of one name, each called by the order it connected
   * in wherever the window names it, as the cockpit calls them (W5-1181,
   * W5-906): the Agents list drew two identical "claude-code" rows, each with
   * a Stop, and a person could not tell which Stop stopped which.
   */
  /*
   * And who asked each request it saw (W5-1204): an answered request leaves
   * the list, and Recent's line for it lost its number.
   */
  const asked = useRef(new Map<string, ReadonlyArray<string | undefined>>());
  const told = useMemo(() => {
    for (const [request, ids] of askersOf(access)) asked.current.set(request, ids);
    return toldApart(access, asked.current);
  }, [access]);
  return { access: told, reload, apply, follow };
}

/** What a window knows about Access before the broker's first answer: nothing yet. */
const UNCHECKED_WORDS = "Yam is still checking who may use your computer. Try again in a moment.";
const UNCHECKED: ScreenStateBase = { screen: "access", title: "Access", subtitle: "", status: "", sources: [], error: UNCHECKED_WORDS };

/**
 * The Access screen before the broker's first answer (W3A-45): its own title,
 * and a status line that says Yam is still checking. Opened then, Access drew
 * the screen that was showing before it — "Settings / Session", Session's
 * form under Access's actions — for as long as the read was out.
 */
export const ACCESS_CHECKING_WORDS = "Yam is still checking who may use your computer.";
export const ACCESS_CHECKING: ScreenStateBase = { screen: "access", title: "Access", subtitle: "", status: ACCESS_CHECKING_WORDS, sources: [] };

/**
 * Why this window may not run an access action now, or `undefined` when it
 * may (design §10.2, §16.1; W2U-44).
 *
 * Judged by the window's Access state — who this view is to the broker, and
 * whether an agent may see or drive Yam — whatever screen is showing: a
 * Session state says nothing about either. The broker takes this window's
 * call as the person's whatever pressed the button, so the window is where an
 * agent that can click is refused, and every way it runs an action asks this
 * first. Before the first answer nothing is known, and only what anyone may do
 * runs: a stop. Any other action is about its own screen, whose state says
 * whether it may run, and its run refuses what it cannot do.
 */
export function refusal(action: Action, access: AccessState | undefined): string | undefined {
  if (!action.id.startsWith("access.")) return undefined;
  if (access === undefined) return action.availableWhen(UNCHECKED) ? undefined : UNCHECKED_WORDS;
  return action.availableWhen(access) ? undefined : (action.unavailable?.(access) ?? "That is not available here right now.");
}
