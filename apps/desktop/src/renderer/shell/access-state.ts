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
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { applyAccessEvent, type AccessState } from "@svatah/yam-screens";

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
