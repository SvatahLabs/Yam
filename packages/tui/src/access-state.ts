/**
 * The cockpit's Access state (PA-09, PA-10, design §16.3; CA-U05): what the
 * chip in the status line and the request overlay are drawn from — loaded
 * beside the screen, and folded with the broker's access events as they
 * arrive.
 *
 * Kept newest (W2U-48), as the app's is (W2-51,
 * `apps/desktop/src/renderer/shell/access-state.ts`). A load sets out on
 * start, after every access answer and on the events that change more than
 * they say, so loads overlap; and an event is folded in the moment it
 * arrives. The cockpit put whatever a load answered in place of what it had,
 * so a load that set out before a request arrived, answering after it, took
 * the request away — and every agent sends `agent.connected`, which starts a
 * load, just before it asks. In the real `yam ui` the overlay was drawn for a
 * moment and gone, and `^o` then said "Nothing is waiting for you." while the
 * broker listed the request pending.
 *
 * So every load and every event takes a turn, and a load's answer is kept
 * only if nothing newer — a later load's answer, or an event — came while it
 * was out. What an event did then stands; and when an event was the newest, the
 * cockpit reads again at once, for what the event could not say.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accessLoaded, applyAccessEvent, type AccessState } from "@svatah/yam-screens";
import { toldApart } from "./told-apart.js";

type AccessEvent = Parameters<typeof applyAccessEvent>[1];

export function useAccess(load: () => Promise<AccessState>): {
  readonly access: AccessState | undefined;
  readonly reload: () => Promise<void>;
  readonly apply: (event: AccessEvent) => void;
} {
  const [access, setAccess] = useState<AccessState | undefined>(undefined);
  const turn = useRef(0);
  const lastEvent = useRef(0);
  const landed = useRef(0);
  const reload = useCallback(async (): Promise<void> => {
    const mine = ++turn.current;
    let loaded: AccessState;
    try {
      loaded = await load();
    } catch {
      // Nothing to show is not a crash: the chip says "no agents".
      return;
    }
    /*
     * Kept unless something newer is: a load that answered after setting out
     * later, or an event since it set out (W3B-80, as the app's window keeps
     * one). Kept only when no load set out after it, a load slower than the
     * reads after it — each stream opening and each event that changes more
     * than it says starts one — was always overtaken and never landed.
     */
    if (mine > landed.current && lastEvent.current < mine) {
      landed.current = mine;
      // One that could not read the status keeps what waits (W3B-80).
      setAccess((before) => accessLoaded(before, loaded));
    } else if (lastEvent.current === turn.current) await reload();
  }, [load]);
  const apply = useCallback((event: AccessEvent): void => {
    lastEvent.current = ++turn.current;
    setAccess((before) => (before === undefined ? before : applyAccessEvent(before, event)));
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  // Two agents of one name, each called by the order it connected in wherever the cockpit names it (W5-906).
  const told = useMemo(() => toldApart(access), [access]);
  return { access: told, reload, apply };
}
