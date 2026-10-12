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
 * — another load, or an event — took one while it was out. What an event did
 * then stands; and when an event was the newest, the window reads again at
 * once, for what the event could not say (a grant an approval made, which the
 * just-allowed receipt is drawn from).
 *
 * And what the window may not do while the state says so (W2U-44): `refusal`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { applyAccessEvent, type AccessState, type Action, type ScreenStateBase } from "@svatah/yam-screens";

type AccessEvent = Parameters<typeof applyAccessEvent>[1];

export function useAccess(load: () => Promise<AccessState>): {
  readonly access: AccessState | undefined;
  readonly reload: () => Promise<void>;
  readonly apply: (event: AccessEvent) => void;
} {
  const [access, setAccess] = useState<AccessState | undefined>(undefined);
  const turn = useRef(0);
  const lastEvent = useRef(0);
  const reload = useCallback(async (): Promise<void> => {
    const mine = ++turn.current;
    const loaded = await load();
    if (mine === turn.current) setAccess(loaded);
    else if (lastEvent.current === turn.current) await reload();
  }, [load]);
  const apply = useCallback((event: AccessEvent): void => {
    lastEvent.current = ++turn.current;
    setAccess((before) => (before === undefined ? before : applyAccessEvent(before, event)));
  }, []);
  useEffect(() => {
    void reload();
    // What an event cannot carry — a new agent's grants, a share — arrives with a load now and then.
    const timer = setInterval(() => void reload(), 15_000);
    return () => clearInterval(timer);
  }, [reload]);
  return { access, reload, apply };
}

/** What a window knows about Access before the broker's first answer: nothing yet. */
const UNCHECKED_WORDS = "Yam is still checking who may use your computer. Try again in a moment.";
const UNCHECKED: ScreenStateBase = { screen: "access", title: "Access", subtitle: "", status: "", sources: [], error: UNCHECKED_WORDS };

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
