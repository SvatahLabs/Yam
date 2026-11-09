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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { actionById, pausedSentence, pausedUntil, screenById, statusUnanswered, statusUnread, stillHeldSentence, stoppedSentence, type AccessState } from "@svatah/yam-screens";
import type { ServiceClient } from "./client.js";
import { AccessChip, RequestPanel, isRequestKey } from "./shell/Access.js";
import { refusal, useAccess } from "./shell/access-state.js";
import { platformHere } from "./shell/keys.js";
import { stoppingWithoutService } from "./stop-without-service.js";
import { bridge } from "./bridge.js";

export function SmallWindow(props: { readonly client: ServiceClient }): React.JSX.Element {
  /*
   * Its Access is kept as the main window's is — the newest answer, read again
   * after an event (W2U-42). It loaded and folded its own: a read that set out
   * before a request arrived put the request out of sight when it came back,
   * and of two reads the one that answered last won, until the next read up
   * to fifteen seconds later.
   */
  const load = useCallback(async (): Promise<AccessState> => (await screenById("access").load(props.client, {})) as AccessState, [props.client]);
  const { access: state, reload, follow } = useAccess(load);
  useEffect(() => props.client.subscribe(follow), [follow, props.client]);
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
  /*
   * A stop made here says it was made here (W5-200): the chord, the tray and
   * this window's Stop all recorded "You (Yam)", so no view could say which.
   * Every view then says "You stopped every agent in Yam's small window."
   */
  const here = useMemo(() => {
    // And with the service gone, written by the main process as `yam stop` writes it, as this window's (PA-08; W5-1000).
    const reaching = stoppingWithoutService(props.client, (body) => bridge().stopWithoutService(body));
    const client = Object.create(reaching) as ServiceClient;
    client.postAccessStop = async (body?: unknown) => await reaching.postAccessStop({ ...(typeof body === "object" && body !== null ? body : {}), from: "small-window" });
    return client;
  }, [props.client]);
  const onAction = (id: string, args: Readonly<Record<string, unknown>> = {}): void => {
    const action = actionById(id);
    if (action === undefined) return;
    // As in the main window (W2U-44): what this window may not do now does not run, whatever pressed it.
    const refused = refusal(action, state);
    if (refused !== undefined) {
      setMessage(refused);
      return;
    }
    void action.run(here, { ...args }).then((outcome) => {
      setMessage(outcome.message);
      void reload();
    });
  };
  const unreached = state?.unreached;
  const where = unreached?.copies.map((one) => `${one.place}: ${one.why}`).join("\n") ?? "";
  const waiting = (state?.requests.length ?? 0) > 0;
  /*
   * What may still be held down, and how to let go of it, whole (W4-61): the
   * chip is one line, and in this window "A key and the left mouse button may
   * be held down: press and let go of each" was cut to "A key and the left
   * mouse button may…", the part to do gone. Said here as Access says it,
   * under the chip, while no request takes the window's lines (W2U-73).
   */
  const stillHeld = state?.stillHeld ?? [];
  const heldKeys = stillHeld.flatMap((one) => one.keys ?? []);
  const heldButtons = stillHeld.flatMap((one) => one.buttons ?? []);
  const held = heldKeys.length + heldButtons.length === 0 ? undefined : stillHeldSentence(heldKeys, heldButtons);
  /*
   * A person's hand pausing the agents, said whole (W4-87): the chip cut
   * "Paused: someone is using this computer" to "Paused: someone is using
   * this…", and nothing here said what waits, or until when. Said under the
   * chip as Access says it, while no request takes the window's lines, and
   * drawn away when the pause ends.
   */
  const paused = pausedUntil(state);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (paused === undefined) return undefined;
    const timer = setTimeout(() => redraw((n) => n + 1), Math.max(0, paused - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [paused]);
  return (
    <main className="sv-small" id="small-window" aria-label="Yam access">
      {/*
        A service that is running and has not answered (W5-1415) is said here as the main window's chip says it
        (W5-1547): this chip said "Access not checked" beside the main window's "Not answering". And one that is gone,
        its status not read, as the main window's chip says it (W5-1618): "Yam's service stopped", not "Access not
        checked".
      */}
      <AccessChip
        state={state}
        onOpen={() => undefined}
        onAction={onAction}
        {...(statusUnread(state) ? { serviceGone: true, ...(statusUnanswered(state) ? { serviceSilent: true } : {}) } : {})}
      />
      {held === undefined || waiting ? null : (
        <p className="sv-small-note sv-small-warn" id="small-window-held" role="note">
          {held}
        </p>
      )}
      {/*
        Every agent stopped, said under the chip as Access says it, briefly (W5-205): the chip said only "Agents
        stopped", and nothing here said who stopped them or how to let them act again. How is the chip's button just
        above, which says the act in its own words, "Let agents act again" (W5-286): "To let them act again, choose
        Resume." named it a second way, and naming it again here would say "act again" twice in two lines.
      */}
      {state?.stop.global !== true || waiting ? null : (
        <p className="sv-small-note sv-small-warn" id="small-window-stopped" role="status">
          {stoppedSentence(state.stop, { brief: true,platform: platformHere(), ...(state.stop.chord === undefined ? {} : { keys: state.stop.chord.keys }) })}
        </p>
      )}
      {paused === undefined || waiting ? null : (
        <p className="sv-small-note sv-small-warn" id="small-window-paused" role="status">
          {pausedSentence(state)}
        </p>
      )}
      {/*
        A copy of Yam this window follows and could not read, said here too
        (W3A-52), as Access says it: a request waiting there does not show in
        this window either. Where and why are a hover away. With a request
        waiting here its answers take every line this window has (W2U-73), and
        it is said in one short line where the window's own note is.
      */}
      {unreached === undefined || waiting ? null : (
        <p className="sv-small-note sv-small-warn" id="small-window-unreached" role="note" title={where}>
          {unreached.sentence}
        </p>
      )}
      {/* Its answers always in sight in this small window, however long the request (W2U-73). */}
      {state === undefined ? null : <RequestPanel state={state} onAction={onAction} panelRef={panelRef} small />}
      {message === undefined && unreached !== undefined && waiting ? (
        <p className="sv-small-note sv-small-warn-line" id="small-window-unreached" role="status" title={`${unreached.sentence}\n${where}`}>
          {unreached.short}
        </p>
      ) : message === undefined && waiting ? (
        /*
         * While a request waits, the panel is what this window says, and the
         * line under it gives what is asked its room (W3B-49): at 380×254 the
         * box what is asked scrolls in was one line tall. The live region
         * stays, empty, so what an answer then says is still heard.
         */
        <p className="sv-visually-hidden" id="small-window-status" role="status" />
      ) : (
        <p className="sv-small-note" id="small-window-status" role="status">
          {message ?? "Yam stays here while an agent may use your screen."}
        </p>
      )}
    </main>
  );
}
