/**
 * The small window, for a desktop with no tray (PA-09, computer-control design
 * §8, §16.2; CA-U04; the `Access-Tray` artboard).
 *
 * Stock GNOME has no tray, so where Yam stays resident while an attended grant
 * needs a person watching is a small window: the chip, with Stop or Resume,
 * and a waiting request with its answers. It is the same renderer as the main
 * window, loaded with `?small=1`, through the same service and the same
 * preload — so it adds nothing to the bridge, and its requests carry the
 * launch's secret as the main window's do.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { actionById, applyAccessEvent, screenById, type AccessState } from "@svatah/yam-screens";
import type { ServiceClient } from "./client.js";
import { AccessChip, RequestPanel, isRequestKey } from "./shell/Access.js";
import { refusal } from "./shell/access-state.js";

export function SmallWindow(props: { readonly client: ServiceClient }): React.JSX.Element {
  const [state, setState] = useState<AccessState | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  /*
   * ⌘⇧A moves focus to the waiting request here too, as the panel says it
   * does — the request itself, never one of its answers (W2U-45). Nothing here
   * bound the key, so the panel's "⌘⇧A moves here." was not so.
   */
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!isRequestKey(event) || panelRef.current === null) return;
      event.preventDefault();
      panelRef.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const load = useCallback(async () => {
    setState((await screenById("access").load(props.client, {})) as AccessState);
  }, [props.client]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15_000);
    const off = props.client.subscribe((event) => {
      setState((before) => (before === undefined ? before : applyAccessEvent(before, event)));
      if (["agent.connected", "agent.left", "access.decided", "access.stopped", "access.resumed"].includes(event.kind)) void load();
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [load, props.client]);
  const onAction = (id: string, args: Readonly<Record<string, unknown>> = {}): void => {
    const action = actionById(id);
    if (action === undefined) return;
    // As in the main window (W2U-44): what this window may not do now does not run, whatever pressed it.
    const refused = refusal(action, state);
    if (refused !== undefined) {
      setMessage(refused);
      return;
    }
    void action.run(props.client, { ...args }).then((outcome) => {
      setMessage(outcome.message);
      void load();
    });
  };
  return (
    <main className="sv-small" id="small-window" aria-label="Yam access">
      <AccessChip state={state} onOpen={() => undefined} onAction={onAction} />
      {state === undefined ? null : <RequestPanel state={state} onAction={onAction} panelRef={panelRef} />}
      <p className="sv-small-note" id="small-window-status" role="status">
        {message ?? "Yam stays here while an agent may use your screen."}
      </p>
    </main>
  );
}
