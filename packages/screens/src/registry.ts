/**
 * The action registry (T9.1, REQ-ADE-10, LLD §13.7).
 *
 * > an `Action` is `{ id, label, run(service, args), availableWhen(state), cli }`
 * > and the same list is what the command palette shows, what the SDK exposes as
 * > `actions`, and what the CLI has a command for; the repository check asserts
 * > the three agree by id.
 *
 * This file is that list. There is one of it, and every surface resolves an
 * action from here rather than declaring its own: the app's palette and toolbar
 * buttons, `yam ui`'s palette and single-letter keys, `@svatah/yam-sdk`'s
 * `actions`, and — through `cli` — the command line.
 *
 * ## Why the CLI string is data and not a link
 *
 * The palette shows the command beside the row ("Same list, same names,
 * everywhere", the Palette artboard), and the point of showing it is that
 * someone can type it. So it is written out as a person would type it, with
 * `<angle brackets>` for what the row fills in, and
 * `tools/repo-checks/test/action-parity.test.ts` asserts that the command it
 * names is one the CLI actually dispatches and documents in its usage. An
 * action whose `cli` named a command that does not exist would be a promise the
 * palette cannot keep.
 *
 * ## Actions with no CLI
 *
 * Navigation has none: "Go to run comp" is not a command, and inventing
 * `yam goto` would put a row in LLD §15's table that nobody would ever type.
 * Neither do the three review decisions (accept, re-pick, reject): they answer a
 * `record.decision` event on an open session, which a command line has no way to
 * be holding.
 */
import type { Action, ActionArgs, ActionOutcome, ScreenId, ScreenStateBase } from "./types.js";
import { NEEDS_PROJECT, SCREEN_IDS } from "./types.js";
import type { ScreenService } from "./service.js";
import { DESKTOP_HOLDER } from "./holder.js";
import { plural } from "./load.js";
import { agentTestView } from "./screens/surfaces.js";
import { openFrom } from "./screens/open-recording.js";
import { addressLabel, hideAddressSecrets } from "./address.js";
import { refusalText } from "./failures.js";
import { inputsSentence, missingInputsOf, type InputsCommand, type NeededInputs } from "./screens/inputs-words.js";
import { agentName, whileStopped } from "./screens/access-words.js";

/** Most actions are available whenever their screen loaded at all. */
const loaded = (state: ScreenStateBase): boolean => state.error === undefined;

/** An action that needs the screen to be about something in particular. */
const has =
  (field: keyof ScreenStateBase | string) =>
  (state: ScreenStateBase): boolean =>
    loaded(state) && (state as unknown as Record<string, unknown>)[field] !== undefined;

/* ────────────────────────────────────────────────────────────────────────────
 * Where a field lives, now that Session has halves (TV-M02, REQ-ADE-14).
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The half of a Session state a field belongs to — or the state itself.
 *
 * Draft 2.27 merged Surfaces and Record into one screen with a `surface` half
 * and a `record` half, and the actions kept their ids. A predicate that read
 * `state.session` before must read `state.surface.session` now, and until
 * TV-M04 removes the old screens both shapes are in flight. So this looks in
 * the half when there is one and at the state when there is not; when the old
 * screens go, the second branch goes with them.
 */
const half = (state: ScreenStateBase, name: "surface" | "record"): Record<string, unknown> => {
  const whole = state as unknown as Record<string, unknown>;
  const part = whole[name];
  return typeof part === "object" && part !== null ? (part as Record<string, unknown>) : whole;
};

/** `has`, against one of Session's halves. */
const hasIn =
  (name: "surface" | "record", field: string) =>
  (state: ScreenStateBase): boolean =>
    loaded(state) && half(state, name)[field] !== undefined;

/** How many sessions the broker is holding, as the loaded state saw it. */
const openSessions = (state: ScreenStateBase): number => {
  const rows = half(state, "surface")["sessions"];
  return Array.isArray(rows) ? rows.length : 0;
};

/** Why an action that needs a chosen session cannot run on Session now (W5-213), or nothing off Session. */
const chooseFirst =
  (doOnly: boolean) =>
  (state: ScreenStateBase): string | undefined => {
    if (state.screen !== "session" || !loaded(state)) return undefined;
    if (doOnly && !inMode("do")(state)) return DO_ONLY;
    if (half(state, "surface")["session"] !== undefined) return undefined;
    return openSessions(state) === 0 ? NOTHING_CONNECTED : NONE_CHOSEN;
  };

/**
 * An action that belongs to some of Session's three modes and not the others
 * (REQ-ADE-14, TV-15).
 *
 * A screen with no `mode` is not a screen with modes, and this says nothing
 * about it: the gate is "when this screen has modes, the action belongs to
 * these ones", so an action is never made unavailable by a question that was
 * not asked.
 */
const inMode =
  (...modes: readonly string[]) =>
  (state: ScreenStateBase): boolean => {
    const mode = (state as unknown as Record<string, unknown>)["mode"];
    return typeof mode !== "string" || modes.includes(mode);
  };

/**
 * The run an action is about: the one the screen shows or has chosen (W5-161).
 *
 * Runs, Run and Heal name it as `runId` (the first listed when none is chosen),
 * and Flows names its newest run. Heal and Run again were available whenever
 * the screen had loaded, so over a project with no runs the hint bars offered
 * "h heal the selected run" and "r run the same thing again", and each changed
 * nothing. The renderers hand this run to the action when the person named
 * none, as the app's Heal screen did.
 */
const NO_RUN = "There is no run here yet.";
const runShown = (state: ScreenStateBase): string | undefined =>
  !loaded(state) ? undefined : typeof (state as { runId?: unknown }).runId === "string" ? undefined : NO_RUN;

/**
 * Why Heal run cannot help the run in view (W5-407): healing repairs the
 * controls a run could not find (a locator failure). A run whose only
 * failure was a missing input ("data") was offered Heal run, and Heal
 * review then had nothing to propose.
 */
const HEALS = new Set(["locator"]);
const nothingToHeal = (state: ScreenStateBase): string | undefined => {
  if (state.screen !== "run" || !loaded(state)) return undefined;
  const classes = [...new Set(((state as { steps?: ReadonlyArray<{ failureClass?: { label?: string } }> }).steps ?? []).map((one) => one.failureClass?.label).filter((one): one is string => one !== undefined && one !== ""))];
  if (classes.length === 0 || classes.some((one) => HEALS.has(one))) return undefined;
  return `Healing repairs controls a run could not find. This run failed on something else (${classes.join(", ")}), which healing cannot repair.`;
};

/**
 * Why Data's Save cannot run (W5-194): Data shows data.yaml and edits none of
 * it. The app says it beside the chosen key, and both palettes on its row.
 */
const NOTHING_EDITED = "Nothing here is edited yet: values change in `data.yaml` itself.";

/*
 * Why Session's actions on what is connected cannot run now (W5-213; TV-08).
 *
 * The palette said "Not available on this screen." of Disconnect, Perform the
 * action, Check the page or app, Read a value and Refresh and select again on
 * Session itself, where they are drawn. What is missing is said instead:
 * nothing connected, none chosen, the wrong mode. Off Session the state does
 * not know what is connected, so they give none, and the renderers say "Not
 * available now."
 */
const NOTHING_CONNECTED = "Nothing is connected yet.";
const NONE_CHOSEN = "No session is chosen: choose one in Open sessions.";
const DO_ONLY = "Only in Do: choose Do to act on what is connected.";

/** Bindings with none listed: nothing for a dry-resolve to resolve. */
const noBindings = (state: ScreenStateBase): string | undefined =>
  state.screen === "bindings" && ((state as { rows?: readonly unknown[] }).rows ?? []).length === 0 ? "There are no bindings to check yet." : undefined;

/** Both, and in this order: the cheap question first. */
const both =
  (a: (state: ScreenStateBase) => boolean, b: (state: ScreenStateBase) => boolean) =>
  (state: ScreenStateBase): boolean =>
    a(state) && b(state);

const ok = (message: string, extra: Partial<ActionOutcome> = {}): ActionOutcome => ({
  ok: true,
  message,
  ...extra,
});

/** A refusal, in its own words, with the code it came with when it came with one (W2U-58). */
/** Stop with nothing recording in this window's service (W5-701): why, and where a recording begun elsewhere stops. */
const NOTHING_TO_STOP =
  "Nothing is recording here, so there is nothing to stop. A recording started in the Yam app is stopped on its Record, " +
  "and one started with yam record by Enter in its terminal.";

/** What Stop recording says as a capture ends: the flow is written on the way out. */
const CAPTURE_STOPPING = "Stopping; the flow and its bindings are being written.";

/** The capture Session's record half holds, running, if any (W5-563). */
const capturingIn = (state: ScreenStateBase): string | undefined => {
  if (state.screen !== "session") return undefined;
  const record = half(state, "record");
  return typeof record["sessionId"] === "string" && record["capturing"] === true && record["ended"] !== true ? record["sessionId"] : undefined;
};

/** Bind targets' session Session shows, while it runs (W5-717): Do's Stop ends it too. */
const bindingIn = (state: ScreenStateBase): string | undefined => {
  if (state.screen !== "session") return undefined;
  const record = half(state, "record");
  const running =
    typeof record["sessionId"] === "string" &&
    record["capturing"] !== true &&
    record["captured"] === undefined &&
    record["failure"] === undefined &&
    record["ended"] !== true;
  return running ? (record["sessionId"] as string) : undefined;
};

/** The service's 409 for a second recording: `already-recording`, whatever client carried it. */
const isAlreadyRecording = (cause: unknown): boolean => {
  const error = cause as { status?: unknown; body?: unknown; code?: unknown } | null;
  if (error?.code === "already-recording") return true;
  return error?.status === 409 && typeof error.body === "string" && error.body.includes("already-recording");
};

const refused = (message: string, code?: string): ActionOutcome => ({ ok: false, message, ...(code === undefined ? {} : { code }) });

/*
 * Try it's failed reach to System Events in a person's words (0.2.6 fix 3;
 * uat-026 m-32). The ax bridge says an unanswered question as "did not answer
 * within 10000 ms … an unanswered Accessibility permission prompt … run
 * `yam surface doctor`": milliseconds, the wrong permission, and a command a
 * person in Set up has no terminal for. Its refusal (-1743) names Automation
 * with a codesign check. Set up says what macOS asked and what to press.
 */
export function reachWords(said: string): string {
  if (said.includes("did not answer within"))
    return "Yam could not reach System Events: macOS's question was not answered in time. Choose Allow on it, then press Try it again.";
  if (said.includes("(-1743)"))
    return "Yam could not reach System Events: macOS was told not to allow it. Switch on System Events for Yam in System Settings → Privacy & Security → Automation, then press Try it again.";
  return said;
}

/**
 * Why Run, Run story or Bind targets cannot run the open flow from Yam's
 * window (YB-24, option C): its stories need inputs the window cannot give
 * yet, and the command line can. Run and Bind targets while any story of the
 * open file needs one; Run story while the chosen story does.
 */
function needsInputs(state: ScreenStateBase, verb: "run" | "record" | "story"): string | undefined {
  const flows = state as ScreenStateBase & { readonly file?: string; readonly story?: string; readonly inputs?: readonly NeededInputs[] };
  const needs = flows.inputs ?? [];
  if (verb === "story") {
    const chosen = needs.filter((one) => one.story === flows.story);
    return chosen.length === 0 ? undefined : inputsSentence(chosen, { verb: "run", story: flows.story! });
  }
  if (needs.length === 0) return undefined;
  return inputsSentence(needs, { verb, ...(flows.file === undefined ? {} : { file: flows.file }) });
}

/** A run the service refused for inputs nothing supplied, said as the screens say it (YB-24); anything else thrown on. */
async function runOrSay(start: () => Promise<unknown>, command: InputsCommand): Promise<{ value: unknown } | ActionOutcome> {
  try {
    return { value: await start() };
  } catch (cause) {
    const missing = missingInputsOf(cause);
    if (missing === undefined) throw cause;
    return refused(inputsSentence(missing, command), "missing-inputs");
  }
}

const said = (outcome: { value: unknown } | ActionOutcome): outcome is ActionOutcome => "ok" in outcome;

/** `{ runId }` off an answer, whatever else came with it. */
const runIdOf = (value: unknown): string | undefined => {
  const id = (value as { runId?: unknown } | undefined)?.runId;
  return typeof id === "string" ? id : undefined;
};

/**
 * A surface `ResultEnvelope`, unwrapped (SF-03).
 *
 * The catalogue's routes answer `{ status, result, error }`. An action reads
 * the outcome from `status` — never from an HTTP code, which the service uses
 * only to say whether it could answer at all — so a refusal reads as a refusal
 * here rather than as a success (the wave-2 defect where refusals exited 0).
 */
const envelopeOf = (
  value: unknown,
): { ok: boolean; result: Record<string, unknown>; message?: string; code?: string } => {
  const env = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const result =
    typeof env["result"] === "object" && env["result"] !== null
      ? (env["result"] as Record<string, unknown>)
      : {};
  const error = env["error"] as { message?: unknown; code?: unknown } | undefined;
  return {
    ok: env["status"] === "succeeded",
    result,
    ...(typeof error?.message === "string" ? { message: error.message } : {}),
    // What the failure is, for the catalogue (W2U-58): the words alone cannot always say.
    ...(typeof error?.code === "string" ? { code: error.code } : {}),
  };
};

/**
 * Which of the three targets a typed string is (SF-04).
 *
 * The CLI has `--url`, `--app` and `--attach`; a person typing one line has one
 * line, so the shape decides. A scheme means a URL; `host:port` or a WebSocket
 * means an endpoint to join; anything else is an application's name.
 *
 * The runtime refuses two at once and says why, so a wrong guess here is a
 * refusal with a reason rather than a silent switch — which is what SF-04
 * requires of the broker and therefore of this.
 */
function namedTarget(
  typed: string,
  url: string,
  args: ActionArgs,
): { url: string } | { app: string } | { attach: string } | undefined {
  const explicit = ["url", "app", "attach"] as const;
  for (const name of explicit) {
    const value = args[name];
    if (typeof value === "string" && value.trim() !== "") {
      return { [name]: value.trim() } as { url: string } | { app: string } | { attach: string };
    }
  }
  const text = typed !== "" ? typed : url;
  if (text === "") return undefined;
  if (/^wss?:\/\//i.test(text)) return { attach: text };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return { url: text };
  if (/^[^\s/]+:\d+(\/\S*)?$/.test(text)) return { attach: text };
  if (/^(localhost|(\d{1,3}\.){3}\d{1,3}|[a-z0-9-]+(\.[a-z0-9-]+)+)(\/\S*)?$/i.test(text)) {
    return { url: `https://${text}` };
  }
  return { app: text };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Actions
 * ──────────────────────────────────────────────────────────────────────────── */

/** What finishing a recording came to: the flow written, or why none was. */
interface Finished {
  readonly ok: boolean;
  readonly message: string;
  readonly code?: string;
  readonly steps: number;
  readonly file?: string;
  readonly written?: Record<string, unknown>;
}

/**
 * Finish Do's recording of a session (owner's UAT, 2026-10-18): the steps
 * taken since `from`, written into `flows/` and the store, and control let go.
 * Stop recording's, and Disconnect's while a recording runs — the broker
 * forgets a session's steps when it closes, so a recording disconnected
 * before it was written was lost without a word.
 */
async function finishRecording(service: ScreenService, session: string, from: number): Promise<Finished> {
  const read = envelopeOf(await service.getSessionsBySessionEvents(session));
  if (!read.ok) return { ok: false, message: read.message ?? "Could not read what this session did.", ...(read.code === undefined ? {} : { code: read.code }), steps: 0 };
  const steps = (Array.isArray(read.result["steps"]) ? read.result["steps"] : []).slice(from);
  const release = async (): Promise<void> => {
    await service.postSessionsBySessionControl(session, { action: "release", holder: DESKTOP_HOLDER }).catch(() => undefined);
  };
  if (steps.length === 0) {
    await release();
    return { ok: true, message: "Stopped recording. Nothing was done, so no flow was written.", steps: 0 };
  }
  // The compiler's own answer, not an envelope (as Save as automation reads it).
  let written: Record<string, unknown>;
  try {
    written = ((await service.postTrajectoryCompile({ lines: steps, into: "flows" })) ?? {}) as Record<string, unknown>;
  } catch (cause) {
    return { ok: false, message: `The recording could not be written into the project: ${cause instanceof Error ? cause.message : String(cause)}`, steps: steps.length };
  }
  await release();
  const file = typeof written["file"] === "string" ? written["file"] : undefined;
  return {
    ok: true,
    message: `Recorded ${plural(steps.length, "step")}${file === undefined ? "" : ` into ${file}`}.`,
    steps: steps.length,
    ...(file === undefined ? {} : { file }),
    written,
  };
}

/** What starting a recording came to: where its steps begin, or why it did not start. */
type Started = { readonly ok: true; readonly from: number } | { readonly ok: false; readonly message: string; readonly code?: string };

/**
 * Start Do's recording of a session: take the target for the app, so every
 * step until Stop is the person's, and note how many steps the session had
 * taken. Taken plainly, and forced only from a holder that answers
 * CONTROL_BUSY and only when `force`: a forced take is the handoff only a
 * person may make (SF-13), and asking for it where nobody holds the target
 * was refused to anyone else.
 */
async function startRecording(service: ScreenService, session: string, force: boolean): Promise<Started> {
  const take = async (forced: boolean): Promise<ReturnType<typeof envelopeOf>> =>
    envelopeOf(
      await service.postSessionsBySessionControl(session, { action: "take", holder: DESKTOP_HOLDER, ...(forced ? { force: forced } : {}) }),
    );
  let taken = await take(false);
  if (!taken.ok && taken.code === "CONTROL_BUSY" && force) taken = await take(true);
  if (!taken.ok) {
    return { ok: false, message: taken.message ?? "Could not take control, so nothing would be recorded as yours.", ...(taken.code === undefined ? {} : { code: taken.code }) };
  }
  const read = envelopeOf(await service.getSessionsBySessionEvents(session));
  if (!read.ok) return { ok: false, message: read.message ?? "Could not read what this session has done.", ...(read.code === undefined ? {} : { code: read.code }) };
  return { ok: true, from: Array.isArray(read.result["steps"]) ? read.result["steps"].length : 0 };
}

const RECORDING = "Recording. Each action you take here becomes a step; press Stop recording when you are done.";

const ACTIONS_ONLY: readonly Action[] = [
  /* ── surfaces: connect, disconnect, recheck (T14, SF-02, SF-04, SF-05) ───── */
  {
    id: "surface.connect",
    /* "Connect", not "Connect surface": a person connects to a page or an app, not to a surface (CA-X03, the glossary). */
    label: "Connect",
    group: "Actions",
    screen: "session",
    cli: "yam surface connect [--url <url> | --app <name> | --attach <endpoint>]",
    /*
     * The target, asked for rather than assumed (SF-04).
     *
     * This refused with "Enter a URL to connect to" and no renderer had anywhere
     * to enter one: the cockpit's only typing line belonged to say mode, so `c`
     * produced that refusal every time. The parity checks passed the whole while
     * — a key that reliably refuses is still reachable.
     *
     * And a URL was never the only answer. The runtime takes exactly one of
     * three (`surface-control/src/dispatcher.ts`): a URL launches a browser, an
     * endpoint joins one already running, a name drives an application already
     * running. The old copy promised "a browser, app, device or API" for a field
     * that accepted the first only.
     */
    /*
     * Connecting is Do's subject (REQ-ADE-14, P-W2-F9).
     *
     * It was offered in every mode, and in Record it was a dead end: the session
     * it makes is stored as `selected`, which is what the surface half reads,
     * while the record half reads `sessionId`. So pressing Connect on the Record
     * screen opened a browser and left the pane saying "No session" — the mode
     * did not change, but the result was only visible in another one, which is
     * indistinguishable from being sent there.
     *
     * And a surface session cannot become a recording one: `record.start` posts
     * a flow and a gateway and gets its own session back. Joining the two is a
     * runtime change, not a view one.
     */
    modes: ["do"],
    needs: [
      {
        name: "target",
        label: "What to connect to: a page's address or an app's name",
        placeholder: "https://example.com",
        /* The three the CLI has and the app's form already sends. */
        satisfiedBy: ["url", "app", "attach"],
      },
    ],
    availableWhen: loaded,
    async run(service, args): Promise<ActionOutcome> {
      const target = typeof args["target"] === "string" ? args["target"].trim() : "";
      const url = typeof args.url === "string" ? args.url.trim() : "";
      const named = namedTarget(target, url, args);
      if (named === undefined) {
        return refused(
          "Say what to connect to: a page's address opens it in a browser, an app's name uses an " +
            "app that is already open, and an API's address sends it requests.",
        );
      }
      const adapter = typeof args.adapter === "string" && args.adapter !== "" ? args.adapter : undefined;
      /*
       * Visible unless asked otherwise (SF-04, TV-A09).
       *
       * The runtime has taken `headed` since the adapter factory was written —
       * `headless: options?.headed !== true` — and neither renderer offered it,
       * so a person driving a browser from the Session screen was driving one
       * they could not see. Headless is right for `yam run` in CI, which is a
       * different code path with its own `--headed`; it is the wrong default for
       * the one screen whose whole subject is watching.
       */
      const headed = args["headed"] === undefined ? true : args["headed"] === true || args["headed"] === "true";
      const answer = await service.postSessions({
        ...named,
        headed,
        ...(adapter === undefined ? {} : { adapter }),
      });
      const { ok: succeeded, result, message, code } = envelopeOf(answer);
      if (!succeeded) {
        // The service's own reason, not one invented here (SF-04, SF-17): a
        // missing adapter, an unreachable host, a refused connection.
        return refused(message ?? "Could not connect.", code);
      }
      const sessionId = typeof result["sessionId"] === "string" ? result["sessionId"] : undefined;
      /*
       * What it connected to, in words; the adapter it used is the session's,
       * not the sentence's (CA-X03, EX-04). The address as a label: its host
       * and path, never the password or the token it carried (W2U-54).
       */
      const what = "url" in named ? addressLabel(named.url) : "app" in named ? named.app : "the browser that was already running";
      return ok(`Connected to ${what}${"url" in named ? (headed ? ", in a window you can see" : ", without a window") : ""}.`, {
        value: answer,
        goTo: "session",
        /*
         * `mode: "do"` with it: the palette can run this from any mode, and a
         * connected surface is only visible in one. Landing a person where the
         * thing they just made is beats leaving them on a pane that says
         * nothing happened.
         */
        params: { mode: "do", ...(sessionId === undefined ? {} : { selected: sessionId }) },
      });
    },
  },
  {
    id: "surface.disconnect",
    label: "Disconnect",
    group: "Actions",
    screen: "session",
    cli: "yam surface close --session <id>",
    /*
     * Wherever a session is open, in every mode (`AX-03`, `B7`).
     *
     * This read `hasIn("surface", "selected")`, and `selected` is a *screen
     * parameter* set by picking a row in the Open sessions list — a list that
     * only the **do** mode draws. So in record mode, with a browser open and
     * nothing else able to close it, Disconnect was a disabled button. That is
     * how the owner came to kill a browser by hand.
     *
     * A session being open is a fact about the broker, not about what a person
     * has clicked. When exactly one is open the action does not need to be told
     * which; when more than one is, it says so rather than guessing.
     */
    availableWhen: (state) =>
      loaded(state) &&
      /*
       * Not a recording's own id (W5-564): a capture's session is the
       * service's, not one of the broker's, and Disconnect offered beside Stop
       * recording with nothing connected had nothing it could close. Stop
       * recording ends a recording; a session the broker lists is counted below.
       */
      (half(state, "surface")["selected"] !== undefined ||
        /*
         * Exactly one, not "at least one".
         *
         * "At least one" made the button live whenever the broker held
         * anything, and with two open and neither chosen it could only refuse —
         * which is the *Reachable* property this specification opens with:
         * "no enabled-looking control refuses". One session needs no choosing;
         * more than one is chosen in Do's session list, and until it is, this
         * has nothing to act on.
         */
        openSessions(state) === 1),
    unavailable: (state) => {
      if (state.screen !== "session" || !loaded(state)) return undefined;
      const open = openSessions(state);
      return open === 0 ? NOTHING_CONNECTED : `${plural(open, "session")} are open: choose one in Open sessions.`;
    },
    async run(service, args): Promise<ActionOutcome> {
      let session =
        typeof args.selected === "string"
          ? args.selected
          : typeof args["sessionId"] === "string"
            ? args["sessionId"]
            : undefined;
      if (session === undefined) {
        const open = await service.getSessions();
        const rows = envelopeOf(open).result["sessions"];
        const ids = (Array.isArray(rows) ? rows : [])
          .map((one) => (one as { sessionId?: unknown }).sessionId)
          .filter((one): one is string => typeof one === "string");
        if (ids.length === 0) return refused("Nothing is connected.");
        if (ids.length > 1) {
          return refused(
            `${String(ids.length)} sessions are open. Choose one under Open sessions in Do, then press Disconnect.`,
          );
        }
        session = ids[0];
      }
      // A recording of this session is written before the session, and its steps, are gone.
      const from = typeof args["recording"] === "number" && session === args.selected ? args["recording"] : undefined;
      const recorded = from === undefined ? undefined : await finishRecording(service, session!, from);
      if (recorded !== undefined && !recorded.ok) return refused(`${recorded.message} The session is still open.`, recorded.code);
      const answer = await service.deleteSessionsBySession(session!);
      const { ok: succeeded, message, code } = envelopeOf(answer);
      if (!succeeded) return refused(message ?? "Could not disconnect.", code);
      if (recorded?.file !== undefined) {
        return ok(`${recorded.message.replace(/\.$/, "")}, and disconnected.`, {
          value: answer,
          goTo: "flows",
          params: { selected: undefined, recording: undefined, file: recorded.file },
        });
      }
      // Back to Surfaces with nothing selected: the session is gone.
      return ok("Disconnected.", { value: answer, goTo: "session", params: { selected: undefined, ...(from === undefined ? {} : { recording: undefined }) } });
    },
  },
  {
    id: "surface.discover",
    label: "Check again",
    group: "Actions",
    screen: "session",
    cli: "yam surface targets",
    /* listing what there is to connect to is part of connecting. */
    modes: ["do"],
    availableWhen: loaded,
    async run(service): Promise<ActionOutcome> {
      // Reads discovery again; the reload the shell does after an action is
      // what refreshes the screen, so this only reports what it found.
      const answer = await service.getTargets();
      const { ok: succeeded, result, message, code } = envelopeOf(answer);
      if (!succeeded) return refused(message ?? "Yam could not ask this computer what it can connect to.", code);
      const adapters = Array.isArray(result["adapters"]) ? result["adapters"] : [];
      const ready = adapters.filter((one) => (one as { available?: unknown }).available === true).length;
      return ok(ready === 0 ? "Nothing here is ready to connect to yet." : `${plural(ready, "way")} to connect ${ready === 1 ? "is" : "are"} ready here.`, { value: answer, goTo: "session" });
    },
  },
  {
    id: "surface.install-browser",
    label: "Install the browser",
    group: "Actions",
    screen: "session",
    cli: "yam surface install-browser",
    /*
     * A page that would not open because its browser is missing (CA-X05). On no
     * mode's toolbar: it is offered where it is needed, beside that failure,
     * and in the palette, which lists every action.
     */
    modes: [],
    availableWhen: loaded,
    async run(service, args): Promise<ActionOutcome> {
      const browser = typeof args["browser"] === "string" ? args["browser"] : "chromium";
      const answer = (await service.postBrowserInstall({ browser })) as { ok?: unknown; said?: unknown } | undefined;
      if (answer?.ok !== true) {
        const said = typeof answer?.said === "string" && answer.said !== "" ? answer.said : "The installer said nothing.";
        return refused(`The browser was not installed. ${said}`);
      }
      return ok("The browser is installed. Connect to the page again.", { value: answer, goTo: "session" });
    },
  },
  /* ── T15: the selected-target action inspector (SF-09, SF-10, SF-11) ────── */
  {
    id: "surface.act",
    label: "Perform the action",
    group: "Actions",
    screen: "session",
    cli: "yam surface act --session <id> --action <action> --ref <ref>",
    // Not on an HTTP surface: its `act` refuses everything, so offering it
    // would be the dead end T15 exists to remove. That surface has `request`.
    modes: ["do"],
    availableWhen: both(inMode("do"), (state) => {
      const surface = half(state, "surface");
      return surface["session"] !== undefined && surface["httpSurface"] !== true;
    }),
    unavailable: (state) =>
      chooseFirst(true)(state) ??
      (state.screen === "session" && half(state, "surface")["httpSurface"] === true ? "An API takes requests, not actions: use Send the request." : undefined),
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");
      const action = typeof args.action === "string" ? args.action : undefined;
      if (action === undefined) return refused("Choose an action.");

      /*
       * Dispatch and verification are two phases (SF-11).
       *
       * The act says the action reached the target. It does *not* say the
       * intended outcome happened — only an explicit postcondition can, so
       * `verified` comes from a separate `check` and is false without one.
       */
      const act = await service.postSessionsBySessionAct(session, {
        action,
        // Named, so a target this desktop took is one it can still act on: the
        // broker refuses a mutation from anyone but the holder (SF-13).
        holder: DESKTOP_HOLDER,
        ...(typeof args.ref === "string" ? { ref: args.ref } : {}),
        ...(typeof args["ref2"] === "string" ? { ref2: args["ref2"] } : {}),
        ...(typeof args["snapshot"] === "string" ? { snapshot: args["snapshot"] } : {}),
        ...(args["args"] === undefined ? {} : { args: args["args"] }),
      });
      const dispatched = envelopeOf(act);
      if (!dispatched.ok) {
        // The service's own reason and its domain code, so the screen can put
        // the inspector into the right SF-17 state with the right way out.
        return { ok: false, message: dispatched.message ?? "The action was refused.", value: { act }, ...(dispatched.code === undefined ? {} : { code: dispatched.code }) };
      }

      const verify = args["verify"];
      let check: unknown;
      if (typeof verify === "object" && verify !== null) {
        const predicate = verify as { kind?: unknown; value?: unknown; name?: unknown };
        if (typeof predicate.kind === "string" && predicate.kind !== "") {
          check = await service.postSessionsBySessionCheck(session, {
            predicate: {
              kind: predicate.kind,
              ...(predicate.value === undefined ? {} : { value: String(predicate.value) }),
              ...(predicate.name === undefined ? {} : { name: String(predicate.name) }),
            },
            subject: typeof args.ref === "string" ? "ref" : "page",
            ...(typeof args.ref === "string" ? { ref: args.ref } : {}),
          });
        }
      }

      const verified = check !== undefined && envelopeOf(check).ok && envelopeOf(check).result["ok"] === true;
      const message =
        check === undefined
          ? "Dispatched. Not verified — no postcondition was given."
          : verified
            ? "Dispatched and verified."
            : "Dispatched, but the postcondition did not hold.";
      return ok(message, { value: { act, ...(check === undefined ? {} : { check }) } });
    },
  },
  {
    id: "surface.check",
    label: "Check the page or app",
    group: "Actions",
    screen: "session",
    cli: "yam surface check --session <id> --input <file.json>",
    modes: ["do"],
    availableWhen: both(inMode("do"), hasIn("surface", "session")),
    unavailable: chooseFirst(true),
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");
      const verify = args["verify"];
      const predicate = (typeof verify === "object" && verify !== null ? verify : {}) as {
        kind?: unknown;
        value?: unknown;
      };
      if (typeof predicate.kind !== "string" || predicate.kind === "") {
        return refused("Choose what to check.");
      }
      const check = await service.postSessionsBySessionCheck(session, {
        predicate: {
          kind: predicate.kind,
          ...(predicate.value === undefined ? {} : { value: String(predicate.value) }),
        },
        subject: typeof args.ref === "string" ? "ref" : "page",
        ...(typeof args.ref === "string" ? { ref: args.ref } : {}),
      });
      const answer = envelopeOf(check);
      if (!answer.ok) return { ok: false, message: answer.message ?? "The check could not run.", value: { act: check }, ...(answer.code === undefined ? {} : { code: answer.code }) };
      const held = answer.result["ok"] === true;
      return ok(held ? "The postcondition holds." : "The postcondition does not hold.", {
        // Shaped like an act outcome so one view renders both (SF-11).
        value: { act: check, check },
      });
    },
  },
  {
    id: "surface.read",
    label: "Read a value",
    group: "Actions",
    screen: "session",
    cli: "yam surface read --session <id> --kind text --ref <ref>",
    modes: ["do"],
    availableWhen: both(inMode("do"), hasIn("surface", "session")),
    unavailable: chooseFirst(true),
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");
      const kind = typeof args["kind"] === "string" ? args["kind"] : "text";
      const answer = await service.postSessionsBySessionRead(session, {
        kind,
        ...(typeof args.ref === "string" ? { ref: args.ref } : {}),
      });
      const read = envelopeOf(answer);
      if (!read.ok) return { ok: false, message: read.message ?? "Nothing could be read.", value: { act: answer }, ...(read.code === undefined ? {} : { code: read.code }) };
      return ok(`${kind}: ${String(read.result["value"] ?? "")}`, { value: { act: answer } });
    },
  },
  {
    id: "surface.refresh",
    label: "Refresh and select again",
    group: "Actions",
    screen: "session",
    cli: "yam surface snapshot --session <id>",
    /* a fresh snapshot is what those two modes act on. */
    modes: ["do", "say"],
    availableWhen: hasIn("surface", "session"),
    unavailable: chooseFirst(false),
    async run(_service, args): Promise<ActionOutcome> {
      /*
       * The way out of a stale reference (SF-17). The screen re-loads with the
       * selection cleared, which takes a fresh bounded snapshot — so the tree is
       * what is there now and nothing is holding a reference to what was.
       */
      return ok("Took a fresh snapshot; choose a control.", {
        goTo: "session",
        params: {
          selected: typeof args.selected === "string" ? args.selected : undefined,
          ref: undefined,
          snapshot: undefined,
        },
      });
    },
  },
  {
    id: "surface.preview",
    label: "Show or hide the preview",
    group: "Actions",
    screen: "session",
    cli: "yam surface screenshot --session <id> --path <file.png>",
    /* a picture of what the Do mode's tree is a tree of. */
    modes: ["do"],
    /*
     * Only where a picture can be both taken and drawn (T15): a session that is
     * not an HTTP one, which has nothing to look at, and a client that can
     * fetch bytes. The cockpit's cannot, so there this is greyed with a reason
     * rather than a key that changes nothing on the screen.
     */
    availableWhen: both(inMode("do"), (state) => {
      const surface = half(state, "surface");
      return (
        surface["session"] !== undefined && surface["httpSurface"] !== true && surface["previewable"] === true
      );
    }),
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");
      if (service.sessionScreenshot === undefined) {
        return refused(
          "This window cannot draw a picture of what you connected to. `yam surface screenshot --session <id> --path <file.png>` writes one to a file.",
        );
      }
      /*
       * `show` when a control says which, else the other of what is showing:
       * the palette row is one row for both, and the app's checkbox knows the
       * state it is asking for.
       */
      const show = typeof args["show"] === "boolean" ? args["show"] : args.preview !== true;
      /*
       * The load takes the picture, not this: straight after the snapshot its
       * boxes are hit-tested against, and again on every load after, so what is
       * drawn is never older than the tree beside it.
       */
      return ok(
        show
          ? "Showing a picture of the page or app beside the tree. Pointing at a control selects it; nothing is clicked in the application."
          : // A page or an app, not a surface (the glossary; W2U-62), as the unavailable preview says it.
            "Preview hidden. The tree is the whole page or app.",
        { goTo: "session", params: { selected: session, preview: show } },
      );
    },
  },
  /* ── T16: shared control, and the agent that shares it (SF-05, SF-13) ────── */
  {
    id: "surface.take-control",
    label: "Take control",
    group: "Actions",
    screen: "session",
    cli: "yam surface control --session <id> --take",
    availableWhen: (state) => {
      const session = half(state, "surface")["session"] as { heldByYou?: boolean } | undefined;
      return session !== undefined && session.heldByYou !== true;
    },
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");
      /*
       * `force` is the explicit handoff (SF-13): a person taking a target an
       * agent has not given up. It is what a person means by pressing this, and
       * the previous holder is told rather than quietly displaced.
       */
      const answer = await service.postSessionsBySessionControl(session, {
        action: "take",
        holder: DESKTOP_HOLDER,
        force: true,
      });
      const { ok: succeeded, result, message, code } = envelopeOf(answer);
      if (!succeeded) return refused(message ?? "Could not take control.", code);
      return ok(`You control this target${result["holder"] === undefined ? "" : ""}.`, {
        value: answer,
        goTo: "session",
        params: { selected: session },
      });
    },
  },
  {
    id: "surface.release-control",
    label: "Give up control",
    group: "Actions",
    screen: "session",
    cli: "yam surface control --session <id> --release",
    availableWhen: (state) =>
      (half(state, "surface")["session"] as { heldByYou?: boolean } | undefined)?.heldByYou === true,
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");
      const answer = await service.postSessionsBySessionControl(session, {
        action: "release",
        holder: DESKTOP_HOLDER,
      });
      const { ok: succeeded, message, code } = envelopeOf(answer);
      if (!succeeded) return refused(message ?? "Could not give up control.", code);
      return ok("Anyone can drive this target now.", {
        value: answer,
        goTo: "session",
        params: { selected: session },
      });
    },
  },
  /**
   * Record, in Do (owner's UAT, 2026-10-18).
   *
   * Recording was a mode of its own whose Record opened a second browser, so
   * what a person did in Do was never in it. It is Do's now: Record takes the
   * target for the app, so every step until Stop is the person's (an agent's
   * act is refused while the app holds it), and notes how many steps the
   * session had taken. Stop recording writes the steps after that as a flow.
   */
  {
    id: "surface.record-start",
    label: "Record",
    group: "Actions",
    screen: "session",
    modes: ["do"],
    availableWhen: (state) =>
      half(state, "surface")["session"] !== undefined &&
      (state as unknown as { recording?: number }).recording === undefined &&
      half(state, "record")["projectOpen"] !== false,
    unavailable: (state) => (half(state, "record")["projectOpen"] === false ? NEEDS_PROJECT.record : undefined),
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Connect something first: a recording is of what you do in it.");
      // Record pressed on this session is the person's handoff, so a holder is taken from.
      const started = await startRecording(service, session, true);
      if (!started.ok) return refused(started.message, started.code);
      return ok(RECORDING, { goTo: "session", params: { selected: session, mode: "do", recording: started.from } });
    },
  },
  {
    id: "surface.record-stop",
    label: "Stop recording",
    group: "Actions",
    screen: "session",
    modes: ["do"],
    /*
     * And a capture the service has open, however it started (W5-563): it was
     * "recording · 1" on Session with no Stop anywhere, since Stop recording
     * was Record mode's and Record was reached only through Bind targets. One
     * Stop recording in Do (W5-342), for whichever recording is running.
     */
    /*
     * And Bind targets' session (W5-717): while it waited for the person's
     * click, Do offered no Stop, and only Record, which Do no longer showed,
     * had one.
     */
    availableWhen: (state) =>
      (state as unknown as { recording?: number }).recording !== undefined || capturingIn(state) !== undefined || bindingIn(state) !== undefined,
    shown(state): ActionArgs {
      const capture = capturingIn(state);
      const bind = bindingIn(state);
      return capture !== undefined ? { capture } : bind !== undefined ? { bind } : {};
    },
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      const from = typeof args["recording"] === "number" ? args["recording"] : undefined;
      const stopped = { goTo: "session" as const, params: { recording: undefined } };
      if ((session === undefined || from === undefined) && typeof args["capture"] === "string") {
        // The flow is written on the way out, so this is how a capture finishes.
        const value = await service.postCaptureByIdStop(args["capture"]);
        return ok(CAPTURE_STOPPING, { value });
      }
      if ((session === undefined || from === undefined) && typeof args["bind"] === "string") {
        // A bind's stop answers the grounding it waits on, as Record's Stop binding targets does.
        const value = await service.postRecordByIdStop(args["bind"]);
        return ok("Stopped the recording session.", { value });
      }
      if (session === undefined || from === undefined) return ok("Nothing was recording.", stopped);
      const done = await finishRecording(service, session, from);
      if (!done.ok) return refused(done.message, done.code);
      if (done.file === undefined && done.steps === 0) return ok(done.message, stopped);
      return ok(done.message, {
        value: done.written,
        goTo: "flows",
        params: { recording: undefined, ...(done.file === undefined ? {} : { file: done.file }) },
      });
    },
  },
  {
    id: "surface.test-agent",
    label: "Test the connection",
    group: "Actions",
    screen: "session",
    cli: "yam surface targets",
    /* the agent's link to the surface is the Do mode's subject. */
    modes: ["do"],
    availableWhen: loaded,
    async run(service): Promise<ActionOutcome> {
      /*
       * Two things, each checked for what it is (T16, SF-07).
       *
       * The broker an agent would share, which is what makes the copied
       * configuration reach the same sessions. And the server that
       * configuration names, spoken to over MCP: the service starts it —
       * a renderer cannot spawn a process — completes `initialize`, sends
       * `notifications/initialized`, lists its tools and stops it. The command
       * is fixed in the service and never taken from here (SF-15), and no tool
       * is called, so the answer says nothing about a surface it did not touch.
       */
      const broker = await service.getTargets();
      const brokerAnswer = envelopeOf(broker);
      if (service.postAgentsTest === undefined) {
        if (!brokerAnswer.ok) return refused(brokerAnswer.message ?? "The part of Yam that keeps your sessions did not answer.", brokerAnswer.code);
        const adapters = Array.isArray(brokerAnswer.result["adapters"]) ? brokerAnswer.result["adapters"] : [];
        return ok(
          `Yam answered with ${plural(adapters.length, "way")} to connect. An agent using this configuration reaches the same sessions. This window cannot start an MCP server, so no handshake was tried.`,
          { value: { broker } },
        );
      }
      let handshake: unknown;
      try {
        handshake = await service.postAgentsTest();
      } catch (cause) {
        // The route itself failing is a handshake that was never attempted.
        handshake = {
          ok: false,
          stage: "request",
          message: cause instanceof Error ? cause.message : String(cause),
        };
      }
      const view = agentTestView({ broker, handshake });
      return {
        ok: view?.ok === true,
        message: (view?.checks ?? ["The connection test answered with nothing."]).join(" "),
        value: { broker, handshake },
      };
    },
  },
  {
    id: "surface.save-automation",
    label: "Save as automation",
    group: "Actions",
    screen: "session",
    cli: "yam trajectory compile <trajectory.jsonl>",
    /* a trajectory becomes a flow, which is what recording makes. */
    modes: ["record"],
    /*
     * Not offered with no project open (W2U-91): it was, and refused only once
     * pressed — after the person had done what it was to save. The record
     * half says whether one is open; a state without one says nothing, and is
     * not refused on a question it was not asked.
     */
    availableWhen: both(hasIn("surface", "session"), (state) => half(state, "record")["projectOpen"] !== false),
    unavailable: (state) => (half(state, "record")["projectOpen"] === false ? NEEDS_PROJECT.save : undefined),
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");

      /*
       * Promote what the session *did*, read from the broker (SF-19).
       *
       * Not what this client believes it asked for: the steps come back with
       * the element each action touched and the page it was on, which is what a
       * binding is made from. A session that has only been looked at has no
       * steps, and says so rather than writing an empty proposal.
       */
      const answer = await service.getSessionsBySessionEvents(session);
      const { ok: succeeded, result, message, code } = envelopeOf(answer);
      if (!succeeded) return refused(message ?? "Could not read what this session did.", code);
      const steps = Array.isArray(result["steps"]) ? result["steps"] : [];
      if (steps.length === 0) {
        return refused(
          "Nothing to promote yet: this session has been looked at, not acted on. Perform an action first.",
        );
      }
      /*
       * No project, no proposal (T14, T17). The app's private workspace loads
       * like a project — it is an empty directory the service can compile
       * into — so without this the promotion "succeeded" into a directory
       * under the app's own data that nobody chose and nobody would find.
       * The shell says whether a project is open; the desktop is the only
       * client that can be projectless.
       */
      if (args["projectless"] === true) {
        return refused(
          "A proposal is written into a project, and none is open. Choose one with “Open a project”, then save again.",
        );
      }

      /*
       * A proposal is written into a *project* — `proposals/` lives in one —
       * and Surfaces works without one. So a promotion with no project open
       * says which thing is missing and where to fix it, rather than surfacing
       * the loader's error (SF-17: every state names its next action).
       */
      let compiled: unknown;
      try {
        compiled = await service.postTrajectoryCompile({
          lines: steps,
          ...(typeof args["name"] === "string" ? { name: args["name"] } : {}),
        });
      } catch {
        return refused(
          "A proposal is written into a project, and none is open. Choose one with “Open a project”, then save again.",
        );
      }
      const dir = (compiled as { dir?: unknown })?.dir;
      return ok(
        `Wrote a proposal from ${steps.length} step(s)${typeof dir === "string" ? ` to ${dir}` : ""}. Every binding in it is unverified until you review it.`,
        { value: compiled },
      );
    },
  },
  {
    id: "surface.request",
    label: "Send the request",
    group: "Actions",
    screen: "session",
    cli: "yam surface request --session <id> --url <url>",
    // Only an HTTP surface has this form; the model says which is which.
    modes: ["do"],
    availableWhen: both(inMode("do"), (state) => half(state, "surface")["httpSurface"] === true),
    async run(service, args): Promise<ActionOutcome> {
      const session = typeof args.selected === "string" ? args.selected : undefined;
      if (session === undefined) return refused("Choose a session first.");
      const url = typeof args["url"] === "string" ? args["url"].trim() : "";
      if (url === "") return refused("Enter a URL or a path to request.");
      const method = (typeof args["method"] === "string" ? args["method"] : "GET").toUpperCase();
      const answer = await service.postSessionsBySessionRequest(session, {
        request: { name: "request", method, url },
        holder: DESKTOP_HOLDER,
      });
      const sent = envelopeOf(answer);
      if (!sent.ok) return { ok: false, message: sent.message ?? "The request could not be sent.", value: { act: answer }, ...(sent.code === undefined ? {} : { code: sent.code }) };
      const response = sent.result["response"] as { status?: unknown } | undefined;
      // The address as it was asked for, but for a secret-looking value in it (W2U-54).
      return ok(`${method} ${hideAddressSecrets(url)} → ${String(response?.status ?? "?")}`, { value: { act: answer } });
    },
  },
  {
    id: "flows.compile",
    label: "Compile",
    group: "Actions",
    screen: "flows",
    cli: "yam compile",
    availableWhen: loaded,
    async run(service: ScreenService): Promise<ActionOutcome> {
      const value = await service.postCompile();
      const errors = (value as { errors?: unknown[] }).errors ?? [];
      const warnings = (value as { warnings?: unknown[] }).warnings ?? [];
      return ok(`Compiled: ${errors.length} error(s), ${warnings.length} warning(s).`, { value });
    },
  },
  {
    id: "flows.save",
    label: "Save flow",
    group: "Actions",
    screen: "flows",
    // `PUT /flows/:file` writes the file the CLI reads; from a terminal you
    // would use an editor, which is what `yam ui`'s `e` key opens.
    availableWhen: has("file"),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.file !== "string") return refused("No flow file is open.");
      if (typeof args["text"] !== "string") return refused("Nothing to save.");
      /*
       * The *name*, not the project-relative path (K6, T11.1).
       *
       * `/flows/:file` is rooted at the project's flows directory and joins
       * what it is given to it, so `flows/simple.flow` asked for
       * `flows/flows/simple.flow` — and the generated client encodes the
       * separator, so the route did not even match. `load()` has always sent
       * the basename to `GET`; this is the same unit, which is why the read
       * worked and the write did not.
       */
      const name = args.file.split("/").pop() ?? args.file;
      const value = await service.putFlowsByFile(name, args["text"]);
      return ok(`Saved ${args.file}.`, { value });
    },
  },
  {
    id: "run.flow",
    label: "Run",
    group: "Actions",
    screen: "flows",
    cli: "yam run --flow <file>",
    // Not a flow whose stories need inputs, which the command line runs (YB-24).
    availableWhen: (state) => loaded(state) && needsInputs(state, "run") === undefined,
    unavailable: (state) => needsInputs(state, "run"),
    async run(service, args): Promise<ActionOutcome> {
      const started = await runOrSay(() => service.postRun(typeof args.file === "string" ? { flows: [args.file] } : {}), { verb: "run", ...(typeof args.file === "string" ? { file: args.file } : {}) });
      if (said(started)) return started;
      const { value } = started;
      const runId = runIdOf(value);
      return ok(runId === undefined ? "Started a run." : `Started run ${runId}.`, {
        value,
        goTo: "run",
        ...(runId === undefined ? {} : { params: { runId } }),
      });
    },
  },
  {
    id: "run.story",
    label: "Run story",
    group: "Actions",
    screen: "flows",
    cli: "yam run --story <name>",
    availableWhen: (state) => loaded(state) && needsInputs(state, "story") === undefined,
    unavailable: (state) => needsInputs(state, "story"),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.story !== "string") return refused("No story is selected.");
      const story = args.story;
      const started = await runOrSay(() => service.postRun({ stories: [story] }), { verb: "run", story });
      if (said(started)) return started;
      const { value } = started;
      const runId = runIdOf(value);
      return ok(`Started run ${runId ?? "?"} for “${args.story}”.`, {
        value,
        goTo: "run",
        ...(runId === undefined ? {} : { params: { runId } }),
      });
    },
  },
  {
    id: "run.again",
    label: "Run again",
    group: "Actions",
    screen: "run",
    cli: "yam run --flow <file>",
    // On Run, the run it repeats (W5-161); elsewhere, what the screen's file names.
    availableWhen: (state) => loaded(state) && (state.screen !== "run" || runShown(state) === undefined),
    unavailable: (state) => (state.screen === "run" ? runShown(state) : undefined),
    async run(service, args): Promise<ActionOutcome> {
      const started = await runOrSay(() => service.postRun(typeof args.file === "string" ? { flows: [args.file] } : {}), { verb: "run", ...(typeof args.file === "string" ? { file: args.file } : {}) });
      if (said(started)) return started;
      const { value } = started;
      const runId = runIdOf(value);
      return ok(`Started run ${runId ?? "?"}.`, {
        value,
        goTo: "run",
        ...(runId === undefined ? {} : { params: { runId } }),
      });
    },
  },
  {
    id: "run.resume",
    label: "Resume from step",
    group: "Actions",
    screen: "run",
    cli: "yam run --resume <runId> --from <stepId>",
    availableWhen: has("resumeFrom"),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.runId !== "string") return refused("No run is selected.");
      const from = args["from"];
      if (typeof from !== "string") return refused("No step to resume from.");
      const value = await service.postRun({ resume: args.runId, from });
      return ok(`Resumed ${args.runId} from ${from}.`, { value, goTo: "run" });
    },
  },
  /**
   * Record a flow by doing it (REQ-REC-13, Draft 2.23), in Do (owner's UAT,
   * 2026-10-18).
   *
   * Record opened a second browser of its own, so a recording was never of the
   * page a person had open in Do. It is Do's Record now: with one page open
   * there, that page is recorded; otherwise Do is shown, to connect or choose
   * one. A page someone else controls is not taken from here — Do's own Record
   * is that handoff. `yam record` at a terminal still opens a browser.
   */
  {
    id: "capture.start",
    label: "Record",
    group: "Actions",
    screen: "flows",
    cli: "yam record",
    availableWhen: loaded,
    async run(service): Promise<ActionOutcome> {
      const toDo = (message: string): ActionOutcome => ok(message, { goTo: "session", params: { mode: "do", recording: undefined } });
      const rows = envelopeOf(await service.getSessions()).result["sessions"];
      const ids = (Array.isArray(rows) ? rows : [])
        .map((one) => (one as { sessionId?: unknown }).sessionId)
        .filter((one): one is string => typeof one === "string");
      if (ids.length === 0) return toDo("Connect a page, then press Record: what you do on it becomes the flow.");
      if (ids.length > 1) return toDo(`${String(ids.length)} pages are open. Choose one under Open sessions, then press Record.`);
      const session = ids[0]!;
      const started = await startRecording(service, session, false);
      if (!started.ok) return toDo(`${started.message} Press Record to take it and record.`);
      return ok(RECORDING, { goTo: "session", params: { selected: session, mode: "do", recording: started.from } });
    },
  },
  /**
   * Record's one Stop recording (W5-342), for either kind of session it runs.
   *
   * There were two, `capture.stop` (with S) and `record.stop`, both offered
   * whenever Record had a session, both called "Stop recording", side by side
   * on the bar: a person had two buttons with one name and no way to choose.
   * They ended the same session — the service keeps captures and binding
   * sessions in one `recording` map — and the one with the key called the
   * capture's route on a binding session, which aborted it without answering
   * the grounding it was waiting on. So this is the one, and it takes the
   * route the session is for: a capture's writes the flow on the way out; a
   * binding session's answers its pending grounding ("the session was
   * stopped") first. The id is the one S, the cockpit's `s` and the screens
   * already knew.
   */
  {
    id: "capture.stop",
    label: "Stop recording",
    group: "Actions",
    screen: "session",
    // No `cli`: at a terminal a capture ends with Enter, which is not a command.
    modes: ["record"],
    // Not once that session has ended (W5-336): there is nothing left to stop.
    availableWhen: both(inMode("record"), (state) => hasIn("record", "sessionId")(state) && half(state, "record")["ended"] !== true),
    /*
     * Why, where it stops nothing (W5-701): the cockpit's `s` over Yam.app's
     * capture did nothing and said nothing. A window's Record follows its own
     * service, and a recording another one started is stopped there.
     */
    unavailable: (state) =>
      half(state, "record")["ended"] === true
        ? "That session has ended, so there is nothing left to stop."
        : NOTHING_TO_STOP,
    /*
     * The session Record shows, and whether it is a capture (W5-374): the
     * state the button was offered from, which a capture's `capture.started`
     * sets, and not only the parameters the screen was opened with.
     */
    shown(state): ActionArgs {
      const record = half(state, "record");
      return typeof record["sessionId"] === "string" ? { sessionId: record["sessionId"], capturing: record["capturing"] === true } : {};
    },
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.sessionId !== "string") return refused("No recording session is open.");
      if (args["capturing"] === true) {
        // The flow is written on the way out, so this is how a capture finishes.
        const value = await service.postCaptureByIdStop(args.sessionId);
        return ok(CAPTURE_STOPPING, { value });
      }
      const value = await service.postRecordByIdStop(args.sessionId);
      return ok("Stopped the recording session.", { value });
    },
  },
  {
    id: "record.start",
    label: "Bind targets",
    group: "Actions",
    screen: "flows",
    cli: "yam record --flow <file>",
    // Not a flow whose stories need inputs: binding runs its stories, and the command line gives them (YB-24).
    availableWhen: (state) => loaded(state) && needsInputs(state, "record") === undefined,
    unavailable: (state) => needsInputs(state, "record"),
    async run(service, args): Promise<ActionOutcome> {
      let value: unknown;
      try {
        value = await service.postRecord({
          ...(typeof args.file === "string" ? { flows: [args.file] } : {}),
          ...(typeof args["gateway"] === "string" ? { gateway: args["gateway"] } : {}),
        });
      } catch (cause) {
        const open = isAlreadyRecording(cause) ? openFrom(await service.getProject().catch(() => ({}) as never)) : undefined;
        if (open === undefined) throw cause;
        /*
         * One recording at a time (REQ-REC-13), and the one open is named, with
         * the way to its Stop (W5-563): "A recording session is already open.
         * Stop it before starting another." stood in red with nothing on screen
         * that showed or stopped that session.
         */
        const what = open.kind === "capture" ? "recording what you do" : "binding targets";
        /*
         * With no id (W5-703): "(session 00mw1cllx1ubjzv0)" named a session
         * by a key nothing on screen shows or takes. What runs, and the Stop
         * on Record that ends it, by the name it has there (W5-700).
         */
        const stop = open.kind === "capture" ? "Stop recording" : "Stop binding targets";
        return {
          ok: false,
          code: "already-recording",
          message: `Yam is already ${what}, and it records one thing at a time. ${stop} on Record ends it; then press Bind targets again.`,
          goTo: "session",
          params: { mode: "record", sessionId: open.sessionId, ...(open.kind === "capture" ? { capturing: true } : {}) },
        };
      }
      const sessionId = (value as { sessionId?: unknown }).sessionId;
      /*
       * What started, in words (W5-333): "Recording session rec-1 started." put
       * the broker's id in the status bar, and "Recording session ? started."
       * claimed a start where the service named no session to follow or stop.
       */
      const flow = typeof args.file === "string" ? args.file.split("/").pop() : undefined;
      const said =
        typeof sessionId !== "string"
          ? "The service named no recording session, so nothing is being bound."
          : `Binding the targets in ${flow ?? "the project's flows"}.`;
      return ok(said, {
        value,
        goTo: "session",
        /* Binding a written flow is the record mode's other half (REQ-REC-13). */
        params: { mode: "record", ...(typeof sessionId === "string" ? { sessionId } : {}) },
      });
    },
  },
  {
    id: "record.accept",
    label: "Accept",
    group: "Actions",
    screen: "session",
    modes: ["record"],
    availableWhen: both(inMode("record"), hasIn("record", "decision")),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.sessionId !== "string") return refused("No recording session is open.");
      // `{ accept: true }` is the body `POST /record/:id/decision` takes; a
      // body it does not understand is read as a *rejection*, which stops the
      // session — so the shape is the service's, not a word of our own.
      const value = await service.postRecordByIdDecision(args.sessionId, { accept: true });
      return ok("Accepted the grounding.", { value });
    },
  },
  {
    id: "record.repick",
    label: "Re-pick",
    group: "Actions",
    screen: "session",
    modes: ["record"],
    availableWhen: both(inMode("record"), hasIn("record", "decision")),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.sessionId !== "string") return refused("No recording session is open.");
      const ref = args["ref"];
      if (typeof ref !== "string") return refused("Pick an element in the driven session first.");
      const value = await service.postRecordByIdDecision(args.sessionId, { repick: ref });
      return ok(`Re-picked ${ref}.`, { value });
    },
  },
  {
    id: "record.reject",
    label: "Reject",
    group: "Actions",
    screen: "session",
    modes: ["record"],
    availableWhen: both(inMode("record"), hasIn("record", "decision")),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.sessionId !== "string") return refused("No recording session is open.");
      const value = await service.postRecordByIdDecision(args.sessionId, {
        accept: false,
        ...(typeof args["why"] === "string" ? { why: args["why"] } : {}),
      });
      return ok("Rejected the grounding.", { value });
    },
  },
  {
    id: "run.stop",
    label: "Stop",
    group: "Actions",
    screen: "run",
    /*
     * No CLI command (Draft 2.12 §13.5, T10.4).
     *
     * `yam run` is the run: stopping it from a terminal is `^C`, which is
     * not a command anyone types into a palette. What the route exists for is a
     * run somebody started from a *screen* and can no longer reach with a
     * keyboard interrupt — the app's and the cockpit's.
     */
    availableWhen: (state) => (state as { live?: boolean }).live === true,
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.runId !== "string") return refused("No run is selected.");
      const value = await service.postRunsByIdStop(args.runId);
      return ok(
        `Stopping run ${args.runId}. The step under way finishes; the rest are skipped.`,
        { value },
      );
    },
  },
  {
    id: "heal.run",
    label: "Heal",
    group: "Actions",
    screen: "run",
    cli: "yam heal --run <id>",
    availableWhen: (state) => loaded(state) && runShown(state) === undefined && nothingToHeal(state) === undefined,
    unavailable: (state) => runShown(state) ?? nothingToHeal(state),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.runId !== "string") return refused("No run is selected.");
      const value = await service.postHeal({ runId: args.runId });
      return ok(`Healing run ${args.runId}.`, { value, goTo: "heal", params: { runId: args.runId } });
    },
  },
  {
    id: "heal.bind-failures",
    label: "Heal from bind failures",
    group: "Actions",
    screen: "heal",
    cli: "yam heal --from-bind-failures",
    availableWhen: loaded,
    async run(service): Promise<ActionOutcome> {
      const value = await service.postHeal({ fromBindFailures: true });
      return ok("Healing from the recorded bind failures.", { value, goTo: "heal" });
    },
  },
  {
    id: "heal.apply",
    label: "Apply proposal",
    group: "Actions",
    screen: "heal",
    availableWhen: has("proposal"),
    async run(service, args): Promise<ActionOutcome> {
      if (typeof args.runId !== "string") return refused("No heal is selected.");
      const value = await service.postHeal({ runId: args.runId, apply: true });
      return ok("Applied the proposal to the bindings store.", { value });
    },
  },
  {
    id: "bindings.verify",
    label: "Verify all bindings",
    group: "Actions",
    screen: "bindings",
    cli: "yam bindings verify",
    /*
     * Not over an empty store (W5-161): Bindings offered "v dry-resolve every
     * binding" with none to resolve. Elsewhere the palette runs it against the
     * whole store, whatever that screen lists.
     */
    availableWhen: (state) => loaded(state) && noBindings(state) === undefined,
    unavailable: noBindings,
    async run(service, args): Promise<ActionOutcome> {
      const value = await service.postBindingsVerify(
        typeof args.bindingId === "string" ? { id: args.bindingId } : {},
      );
      return ok("Dry-resolved the bindings store.", { value });
    },
  },
  {
    id: "bindings.prune",
    label: "Prune unused bindings",
    group: "Actions",
    screen: "bindings",
    cli: "yam bindings prune",
    // Nothing on the service prunes: `yam bindings prune` writes the store
    // directly, and LLD §13.5 has no route for it. The palette shows the
    // command rather than pretending there is a button that runs it.
    availableWhen: () => false,
    async run(): Promise<ActionOutcome> {
      return refused("Run `yam bindings prune` from a terminal; the service has no route for it.");
    },
  },
  {
    id: "api.send",
    label: "Send request",
    group: "Actions",
    screen: "api",
    availableWhen: loaded,
    async run(service, args): Promise<ActionOutcome> {
      const request = args["request"];
      if (request === undefined) return refused("Nothing to send.");
      const value = await service.postApiRequest(request);
      return ok("Sent the request.", { value });
    },
  },
  {
    id: "api.save",
    label: "Save request",
    group: "Actions",
    screen: "api",
    /*
     * `PUT /api/:name` writes the file that declares the name, which is the
     * file the CLI's `api` step reads (K7, T11.1). The Phase 10 verification:
     * "a release cannot ship an 'editor' that does not edit" — the API screen
     * could send a saved request and not change one, so the only way to fix a
     * header was a text editor outside the app.
     */
    availableWhen: has("request"),
    async run(service, args): Promise<ActionOutcome> {
      const request = args["request"];
      if (typeof request !== "object" || request === null) return refused("Nothing to save.");
      const name = (request as { name?: unknown }).name;
      if (typeof name !== "string" || name === "") {
        return refused("A saved request needs a name.");
      }
      /*
       * The request as its file holds it, not as the form does (W2U-80): a
       * header is a name and its value, and the empty row the editor keeps for
       * the next one is not a header; the screen's `file` is the screen's. A
       * field the form has emptied is sent as null, which the service takes
       * off the file, and one the form does not show is not sent, so the
       * file keeps it. The name is the address (`PUT /api/:name`), not a field.
       */
      const { name: _name, file: _file, headers, body: text, ...fields } = request as Record<string, unknown>;
      const named = new Map<string, string>();
      for (const row of Array.isArray(headers) ? headers : []) {
        const key = typeof row?.key === "string" ? row.key.trim() : "";
        if (key !== "") named.set(key, String(row.value ?? ""));
      }
      const value = await service.putApiByName(name, {
        ...fields,
        headers: named.size === 0 ? null : Object.fromEntries(named),
        body: typeof text === "string" && text !== "" ? text : null,
      });
      return ok(`Saved ${name}.`, { value });
    },
  },
  {
    id: "data.save",
    label: "Save data",
    group: "Actions",
    screen: "data",
    /*
     * Unavailable, with why, wherever Data has loaded (W5-194; TV-08). It was
     * available whenever Data had loaded, and always answered "Nothing to
     * save.": it writes the values it is handed, and nothing on Data edits
     * one, in the app or the cockpit. There is no draft to save until Data has
     * an editor, which wave 5 does not build. The SDK, which hands the values
     * in itself, can still run it.
     */
    availableWhen: () => false,
    unavailable: (state) => (loaded(state) ? NOTHING_EDITED : undefined),
    async run(service, args): Promise<ActionOutcome> {
      const values = args["values"];
      if (values === undefined) return refused("Nothing to save.");
      const value = await service.putData({ values });
      return ok("Saved data.yaml. Redacted secrets were left as they were.", { value });
    },
  },
  {
    id: "agents.serve",
    label: "Start the tool server",
    group: "Actions",
    screen: "agents",
    cli: "yam tool serve",
    // The tool server is a process, not a service route (LLD §13.5 has none):
    // the screen lists what is exposed and its invocations, and the command is
    // how it is started.
    availableWhen: () => false,
    // Why, in the palettes (W5-213): it said "Not available on this screen." on the screen that lists the tools.
    unavailable: (state) => (loaded(state) ? "It runs from a terminal, as `yam tool serve`." : undefined),
    async run(): Promise<ActionOutcome> {
      return refused("Run `yam tool serve` from a terminal; the service has no route for it.");
    },
  },
  {
    id: "import.prototype",
    /*
     * "Import the database", not "Import prototype database" (T11.4).
     *
     * The rail's row is called "Import prototype database" — it is a
     * *destination* — and this button did the same, so two controls on one
     * screen had one accessible name and any sentence naming it was ambiguous
     * (`W_AMBIGUOUS_TARGET`). The self suite found it, which is what a suite
     * that drives the application by the words on it is for. A rail row says
     * where you are going; a button says what it does.
     */
    label: "Import the database",
    group: "Actions",
    screen: "import",
    cli: "yam migrate <dest> --from-prototype <electron-db dir>",
    availableWhen: loaded,
    async run(service, args): Promise<ActionOutcome> {
      const source = args["source"];
      if (typeof source !== "string") return refused("Choose the prototype's database directory.");
      const value = await service.postMigrate({ source });
      return ok("Imported into the open project.", { value });
    },
  },
  {
    id: "trajectory.compile",
    label: "Compile a trajectory",
    group: "Actions",
    screen: "agents",
    cli: "yam trajectory compile <trajectory.jsonl>",
    availableWhen: has("trajectory"),
    async run(service, args): Promise<ActionOutcome> {
      const path = args["trajectory"];
      if (typeof path !== "string") return refused("No trajectory has been captured yet.");
      const value = await service.postTrajectoryCompile({ trajectory: path });
      return ok("Wrote a proposal under proposals/.", { value });
    },
  },
];

/* ────────────────────────────────────────────────────────────────────────────
 * Access (PA-10, PA-11, computer-control design §16.1, §14.1; CA-U02)
 * ──────────────────────────────────────────────────────────────────────────── */

/** Who this view is to the broker, as the Access state says. */
const youOf = (state: ScreenStateBase): { channel?: string; decides?: boolean; reason?: string } =>
  ((state as unknown as Record<string, unknown>)["you"] ?? {}) as { channel?: string; decides?: boolean; reason?: string };

const NOT_A_PERSON = "Only a person decides, and this view is not a person's: open Yam, or run yam ui in a terminal of your own.";

/*
 * Said where the state judged is not Access's (W5-952): the desktop palette
 * judges an Access action, over another screen, on the shell's own copy of
 * Access, and until that loads on the screen's own state, which has no `you`.
 * It said "this view is not a person's" to the person in their own window.
 */
const ACCESS_NOT_READ = "Yam has not read Access yet: open Access, then try again.";

/** What only a person may do: unavailable off a person channel, with why; nothing claimed before Access is read. */
const personOnly = (state: ScreenStateBase): string | undefined => {
  if (state.screen !== "access" && !("you" in state)) return ACCESS_NOT_READ;
  if (!loaded(state)) return "Access did not load.";
  const you = youOf(state);
  return you.channel === "app" || you.channel === "terminal" ? undefined : (you.reason ?? NOT_A_PERSON);
};

/**
 * What raises access: a person's, and inert in the app while an agent may
 * drive Yam (design §10.2) — an agent that can click could answer for you.
 * Lowering access (deny, revoke, take back, stop) is never inert.
 */
const raising = (state: ScreenStateBase): string | undefined => {
  const notAPerson = personOnly(state);
  if (notAPerson !== undefined) return notAPerson;
  const you = youOf(state);
  return you.decides === false ? (you.reason ?? "An agent can use Yam right now; answer from a terminal with yam access approve.") : undefined;
};

/**
 * Answering a request: there has to be one waiting (W3A-87). Allow and deny
 * were available to a person with nothing waiting, so the cockpit's footer
 * offered "a allow the request  d deny the request" over an empty list, and
 * `a` there opened a prompt for how long to allow nothing.
 */
const waiting = (state: ScreenStateBase): string | undefined =>
  (((state as { requests?: unknown }).requests ?? []) as readonly unknown[]).length === 0 ? "Nothing is waiting for you." : undefined;

type OsRows = ReadonlyArray<{ readonly permission: string; readonly state: string; readonly canRequest?: boolean; readonly holder?: { readonly program: string; readonly isYam: boolean } }>;
const osOf = (state: ScreenStateBase): OsRows => (((state as { os?: unknown }).os ?? []) as OsRows);

/**
 * Asking the OS (PA-12, CA-U06): raising, and only for a permission Yam would
 * hold — macOS asks a program once, and asking for a terminal would spend that
 * once on the terminal.
 */
const requestable = (state: ScreenStateBase): string | undefined => {
  const raised = raising(state);
  if (raised !== undefined) return raised;
  const rows = osOf(state);
  if (rows.some((one) => one.canRequest === true)) return undefined;
  const elsewhere = rows.find((one) => one.state !== "granted" && one.holder !== undefined && !one.holder.isYam);
  return elsewhere !== undefined
    ? `macOS would attach ${elsewhere.permission} to ${elsewhere.holder!.program}, not to Yam. Bring this copy of Yam under the app first (yam access adopt-broker).`
    : "Nothing is missing that Yam can ask for.";
};

/**
 * Taking a permission back: a person's, and never for what an agent's
 * configuration allows (PA-06; W2U-74). The broker keeps no grant there to
 * take back — it ends when the agent disconnects — and chosen in the cockpit,
 * `r` asked it anyway and said "There is no grant g_launch_1". What the
 * model says where Take back would be is why.
 */
const takeBackable = (state: ScreenStateBase): string | undefined => {
  const notAPerson = personOnly(state);
  if (notAPerson !== undefined) return notAPerson;
  const selected = (state as { selected?: unknown }).selected;
  const grants = ((state as { grants?: unknown }).grants ?? []) as ReadonlyArray<{ readonly id: string; readonly name: string; readonly takeBack?: string }>;
  const chosen = grants.find((one) => one.id === selected && one.takeBack !== undefined);
  /*
   * Nothing to take back is said, not offered (W5-915): with no permission
   * given, the palette listed Take back as live, Enter left it open with the
   * query, and nothing said there was nothing to take back.
   */
  if (chosen === undefined && grants.length === 0) return "Nothing to take back: no agent has been given a permission.";
  if (chosen === undefined && grants.every((one) => one.takeBack !== undefined)) return "Nothing to take back: what agents may do now is their configuration's, which Yam cannot take back.";
  if (chosen?.takeBack === undefined) return undefined;
  return `Yam cannot take back what ${chosen.name}'s configuration allows: ${chosen.takeBack.charAt(0).toLowerCase()}${chosen.takeBack.slice(1)}.`;
};

/**
 * Taking back a shared session: a person's, and only while one is shared
 * (W5-951). With none shared the palette offered it as live, as Take back a
 * permission was with nothing given (W5-915).
 */
const unshareable = (state: ScreenStateBase): string | undefined => {
  const notAPerson = personOnly(state);
  if (notAPerson !== undefined) return notAPerson;
  const shares = ((state as { shares?: unknown }).shares ?? []) as readonly unknown[];
  return shares.length === 0 ? "Nothing to take back: you have not shared a session with an agent." : undefined;
};

/**
 * Letting agents act again: raising, and only while an agent is stopped
 * (W5-162). Gated by `raising` alone, the palette and the app's Access toolbar
 * offered "Let agents act again" with nothing stopped, and it changed nothing.
 */
const resumable = (state: ScreenStateBase): string | undefined => {
  const raised = raising(state);
  if (raised !== undefined) return raised;
  const stop = (state as { stop?: { global?: unknown; agents?: unknown } }).stop;
  const one = Array.isArray(stop?.agents) && stop.agents.length > 0;
  return stop?.global !== true && !one ? "Nothing is stopped." : undefined;
};

/** Moving the broker under the app: only when a program other than Yam holds its permissions. */
const adoptable = (state: ScreenStateBase): string | undefined => {
  const raised = raising(state);
  if (raised !== undefined) return raised;
  const rows = osOf(state);
  if (rows.length === 0) return "This platform attaches no permission to a program.";
  return rows.some((one) => one.holder !== undefined && !one.holder.isYam) ? undefined : "This copy of Yam already runs under the app.";
};

/** How long to allow a request, as the prompt asks it where once does not apply (W3A-23). */
const UNTIL_WORDS = "For how long: until it disconnects, or a time such as 2h";
/** Why once was not sent: the broker's own sentence for it, without the request's id (W2U-11). */
const ONCE_REFUSED =
  "Once is only for a request made by a call that is waiting, and this one was asked ahead: allow it until it disconnects, or for a time.";

/** Whether the request a prompt is about was made by a waiting call (W3A-23): by the call's hash the model keeps on it (W2U-11). */
/** "Deny Claude Code's request to move and click your pointer in gedit: once, or always" (W5-429): the request d answers, by who asks and its first ask. */
function denyingWords(state: ScreenStateBase, args: Readonly<Record<string, unknown>>): string | undefined {
  const requests = (state as { requests?: ReadonlyArray<{ id: string; name?: string; said?: ReadonlyArray<{ verb: string; scope: string }> }> }).requests ?? [];
  const named = [args["request"], args["selected"], (state as { selected?: unknown }).selected].find((one): one is string => typeof one === "string" && one !== "");
  const request = requests.find((one) => one.id === named) ?? requests[0];
  const first = request?.said?.[0];
  if (request === undefined || first === undefined || request.name === undefined || request.name === "") return undefined;
  const more = request.said!.length - 1;
  return `Deny ${request.name}'s request to ${first.scope === "" ? first.verb : `${first.verb} ${first.scope}`}${more > 0 ? `, and ${String(more)} more` : ""}: once, or always`;
}

function onceFor(state: ScreenStateBase, args: Readonly<Record<string, unknown>>): boolean {
  const requests = (state as { requests?: ReadonlyArray<{ id: string; broker?: string; allowOnce?: boolean }> }).requests ?? [];
  const named = [args["request"], args["selected"], (state as { selected?: unknown }).selected].find((one): one is string => typeof one === "string" && one !== "");
  /*
   * Named with no copy, a request is this copy's (W2U-10): read as any copy's,
   * of two copies giving one id the first listed answered for both, and this
   * copy's request asked ahead was offered once for another's waiting call
   * (found re-checking W3A-23 in wave 3b).
   */
  const broker = typeof args["broker"] === "string" && args["broker"] !== "" ? args["broker"] : undefined;
  const request = requests.find((one) => one.id === named && one.broker === broker) ?? (named === undefined ? requests[0] : undefined);
  return request?.allowOnce === true;
}

/**
 * Whether a request was made by a call that is waiting, as the broker lists it
 * now (W3A-23): `false` when it was asked ahead, `undefined` when the broker
 * does not say or no longer lists it — the answer is then sent, and the
 * broker says what it does with it.
 */
async function waitingCall(service: ScreenService, id: string, broker: string | undefined): Promise<boolean | undefined> {
  let status: Record<string, unknown>;
  try {
    status = ((await service.getAccess()) ?? {}) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const requests = Array.isArray(status["requests"]) ? (status["requests"] as Array<Record<string, unknown>>) : [];
  // This copy's when no copy is named, and that copy's when one is (W2U-10; found re-checking W3A-23 in wave 3b).
  const request = requests.find((one) => one["id"] === id && (broker === undefined ? one["broker"] === undefined : one["broker"] === broker));
  if (request === undefined) return undefined;
  return typeof request["batch"] === "string" && request["batch"] !== "";
}

/**
 * What a person just allowed does while its agent is stopped (design §8;
 * W1B-06; W2U-12), read from the broker once the answer is made: allowing
 * during a stop said "Allowed. The agent may go ahead." (W5-1086 took those words) while a waiting call
 * is refused for as long as the stop lasts and the permission applies only
 * once agents may act again. Nothing when it is not stopped, or when the
 * broker will not say.
 */
async function stoppedAfter(service: ScreenService, answer: unknown): Promise<string | undefined> {
  let status: Record<string, unknown>;
  try {
    status = ((await service.getAccess()) ?? {}) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const stop = (status["stop"] ?? {}) as Record<string, unknown>;
  const agents = Array.isArray(stop["agents"]) ? stop["agents"].filter((one): one is string => typeof one === "string") : [];
  // Who was answered: the connection that asked, a paired agent's record — which its Stop names (W2U-76) — and whoever the grants went to.
  const answered = (answer ?? {}) as { request?: { principal?: unknown; agent?: unknown }; grants?: ReadonlyArray<{ principal?: unknown }> };
  const principals = [answered.request?.principal, answered.request?.agent, ...(answered.grants ?? []).map((one) => one.principal)].filter(
    (one): one is string => typeof one === "string" && one !== "",
  );
  return whileStopped({ global: stop["global"] === true, agents }, { principals, name: "That agent" }, "after");
}

/**
 * What the broker answered, as an outcome: a refusal's own sentence, or `done`.
 * A refusal's sentence is in the body the client kept — as text, from the
 * app's client — so it is read from there (W2U-57), not from an object that
 * was never one.
 */
/**
 * Who asked request `id`, by the name Access lists them under (W5-1086): the
 * answer's line said "The agent may go ahead." and "The agent was told no."
 * and never named which agent. Read before the answer, while it waits.
 */
async function askerOf(service: ScreenService, id: string): Promise<string | undefined> {
  try {
    const status = ((await service.getAccess()) ?? {}) as { requests?: unknown };
    const request = (Array.isArray(status.requests) ? status.requests : []).find((one) => (one as { id?: unknown } | null)?.id === id) as { principal?: unknown; agent?: unknown } | undefined;
    if (request === undefined) return undefined;
    const listed = ((await service.getAccessAgents()) ?? {}) as { agents?: unknown };
    const rows = (Array.isArray(listed.agents) ? listed.agents : []) as Array<{ id?: unknown; label?: unknown }>;
    const row = rows.find((one) => one.id === request.principal) ?? rows.find((one) => one.id === request.agent);
    return typeof row?.label === "string" && row.label !== "" ? agentName(row.label).name : undefined;
  } catch {
    return undefined;
  }
}

/** The answer's line, in Recent's words (W5-1086): "You allowed what Claude Code asked." It promises nothing the act may still wait for. */
const answeredWords = (verb: "allowed" | "refused", asker: string | undefined): string => `You ${verb} ${asker === undefined ? "the request" : `what ${asker} asked`}.`;

async function accessCall(call: () => Promise<unknown>, done: string, extra: Partial<ActionOutcome> = {}): Promise<ActionOutcome> {
  try {
    const value = await call();
    const error = (value as { error?: { message?: string } } | undefined)?.error;
    if (error?.message !== undefined) return refused(error.message);
    return ok(done, { value, ...extra });
  } catch (cause) {
    return refused(refusalText(cause));
  }
}

const argText = (args: ActionArgs, ...names: string[]): string | undefined => {
  for (const name of names) {
    const value = args[name];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return undefined;
};

/** One access action: available when its gate says so, and saying why when not. */
function accessAction(
  action: Omit<Action, "group" | "screen" | "availableWhen" | "unavailable">,
  gate: (state: ScreenStateBase) => string | undefined,
): Action {
  return {
    ...action,
    group: "Actions",
    screen: "access",
    availableWhen: (state) => gate(state) === undefined,
    unavailable: gate,
  };
}

const ACCESS_ACTIONS: readonly Action[] = [
  accessAction(
    {
      id: "access.approve",
      label: "Allow the request",
      cli: "yam access approve <request> --until <once|disconnect|2h>",
      needs: [
        {
          name: "until",
          /*
           * Once only for a request a waiting call made (design §7.2; W2U-11,
           * W3A-23): the broker binds it to that call by its hash and refuses it
           * for a request asked ahead. The prompt offered it for every request;
           * where it cannot tell which request, it does not offer it.
           */
          label: UNTIL_WORDS,
          labelFor: (state, args) => (onceFor(state, args) ? `For how long: once, ${UNTIL_WORDS.slice("For how long: ".length)}` : UNTIL_WORDS),
          placeholder: "disconnect",
          /*
           * A handover says how long itself (YB-53): until the agent
           * disconnects. Hand over on the request card over Session asked
           * "For how long" for it, and the answer, run without the request,
           * said "Choose a request to allow first.".
           */
          satisfiedBy: ["handover"],
        },
      ],
      async run(service, args) {
        const id = argText(args, "request", "selected");
        if (id === undefined) return refused("Choose a request to allow first.");
        // Handed over (D2): until the agent disconnects, and nothing else.
        const handover = args["handover"] === true;
        const until = handover ? "disconnect" : (argText(args, "until") ?? "disconnect");
        // Where it waits, for a request on another copy of Yam (W2U-10): its id alone is not where to send the answer.
        const broker = argText(args, "broker");
        // Once for a request no call waits on is refused before anything is sent (W3A-23), in the broker's words.
        if (until === "once" && (await waitingCall(service, id, broker)) === false) return refused(ONCE_REFUSED);
        const said = answeredWords("allowed", await askerOf(service, id));
        const answered = await accessCall(() => service.postAccessRequestsByIdApprove(id, { until, ...(handover ? { handover: true } : {}), ...(broker === undefined ? {} : { broker }) }), said);
        if (!answered.ok) return answered;
        // Allowed during a stop is allowed for later, and says so (W2U-12).
        const stopped = await stoppedAfter(service, answered.value);
        return stopped === undefined ? answered : { ...answered, message: `${said} ${stopped}` };
      },
    },
    (state) => raising(state) ?? waiting(state),
  ),
  accessAction(
    {
      id: "access.deny",
      label: "Deny the request",
      cli: "yam access deny <request>",
      needs: [
        {
          name: "for",
          label: "Once, or always",
          // What it answers (W5-429): with a permission chosen under the requests, "Once, or always ›" named no request.
          labelFor: (state, args) => denyingWords(state, args) ?? "Once, or always",
          placeholder: "once",
        },
      ],
      async run(service, args) {
        const id = argText(args, "request", "selected");
        if (id === undefined) return refused("Choose a request to deny first.");
        const broker = argText(args, "broker");
        const said = answeredWords("refused", await askerOf(service, id));
        return await accessCall(() => service.postAccessRequestsByIdDeny(id, { always: argText(args, "for") === "always", ...(broker === undefined ? {} : { broker }) }), said);
      },
    },
    (state) => personOnly(state) ?? waiting(state),
  ),
  accessAction(
    {
      id: "access.revoke",
      label: "Take back a permission",
      cli: "yam access revoke <grant>",
      async run(service, args) {
        const id = argText(args, "grant", "selected");
        // Where, as the cockpit now says it (W5-874; W5-836): the palette runs this with nothing chosen.
        if (id === undefined) return refused("Choose the permission to take back: each is on Access, under What agents may do, with its own Take back.");
        return await accessCall(() => service.deleteAccessGrantsById(id), "Taken back. The agent can no longer do that.");
      },
    },
    takeBackable,
  ),
  accessAction(
    {
      id: "access.grant",
      label: "Allow an agent to do something",
      cli: "yam access grant <permission> <scope> --agent <agent> --until <until>",
      needs: [
        { name: "agent", label: "Which agent, by its name; or scripts, for programs you run that are not agents", placeholder: "Claude Code" },
        { name: "permission", label: "Which permission", placeholder: "app.drive" },
        { name: "scope", label: "On what, comma-separated", placeholder: "TextEdit" },
        { name: "until", label: "For how long: disconnect, or a time such as 2h", placeholder: "2h" },
      ],
      async run(service, args) {
        // "scripts" is the person's word for what the broker calls unattributed (CA-X06).
        const named = argText(args, "agent");
        const agent = named === "scripts" ? "unattributed" : named;
        const permission = argText(args, "permission");
        if (agent === undefined || permission === undefined) return refused("Name the agent and the permission.");
        const scope = (argText(args, "scope") ?? "*").split(",").map((one) => one.trim()).filter((one) => one !== "");
        return await accessCall(
          () => service.postAccessGrants({ agent, permission, scope, until: argText(args, "until") ?? "disconnect" }),
          "Allowed. The agent may now do that.",
        );
      },
    },
    raising,
  ),
  accessAction(
    {
      id: "access.share",
      label: "Share a session",
      cli: "yam access share --session <session> --agent <agent>",
      needs: [
        { name: "session", label: "Which session" },
        { name: "agent", label: "With which agent" },
      ],
      async run(service, args) {
        const session = argText(args, "session");
        const agent = argText(args, "agent");
        if (session === undefined || agent === undefined) return refused("Name the session and the agent.");
        return await accessCall(() => service.postAccessShares({ session, agent }), `Shared ${session} with ${agent}.`);
      },
    },
    raising,
  ),
  accessAction(
    {
      id: "access.unshare",
      label: "Take back a shared session",
      cli: "yam access unshare --session <session> --agent <agent>",
      needs: [
        { name: "session", label: "Which session" },
        { name: "agent", label: "From which agent" },
      ],
      async run(service, args) {
        const session = argText(args, "session");
        const agent = argText(args, "agent");
        if (session === undefined || agent === undefined) return refused("Name the session and the agent.");
        return await accessCall(() => service.deleteAccessSharesBySessionByAgent(session, agent), `Took back ${session} from ${agent}.`);
      },
    },
    unshareable,
  ),
  accessAction(
    {
      id: "access.confirm",
      label: "Confirm a configuration",
      cli: "yam access confirm <configuration>",
      // Or the permission chosen on Access, which names its configuration (the cockpit's C on a held row).
      needs: [{ name: "configuration", label: "Which configuration", placeholder: "cfg_…", satisfiedBy: ["selected"] }],
      async run(service, args) {
        /*
         * Or the permission chosen on Access (CA-K05): what an agent's
         * configuration allows, held until it is confirmed, names the
         * configuration through the agent it was given to.
         */
        let configuration = argText(args, "configuration");
        const chosen = argText(args, "selected");
        // Whose, in the words the row used (W3B-107): "Confirmed cfg_…" put an id the cockpit shows nowhere on its message line.
        let whose: string | undefined;
        if (configuration === undefined && chosen !== undefined) {
          try {
            const status = ((await service.getAccess()) ?? {}) as Record<string, unknown>;
            const grant = (Array.isArray(status["grants"]) ? (status["grants"] as Array<Record<string, unknown>>) : []).find((one) => one["id"] === chosen);
            const agents = ((await service.getAccessAgents()) ?? {}) as { agents?: Array<Record<string, unknown>> };
            const agent = (agents.agents ?? []).find((one) => grant !== undefined && one["id"] === grant["principal"]);
            if (grant?.["origin"] === "launch" && typeof agent?.["configuration"] === "string") {
              configuration = agent["configuration"];
              if (typeof agent["label"] === "string" && agent["label"] !== "") whose = agentName(agent["label"]).name;
            }
          } catch {
            // Said below, as for no configuration at all.
          }
        }
        if (configuration === undefined) return refused("Choose what an agent's configuration allows on Access, or name the configuration.");
        return await accessCall(() => service.postAccessConfirmations({ configuration }), whose === undefined ? "Confirmed the configuration: what it allows goes ahead without asking." : `Confirmed ${whose}'s configuration: what it allows goes ahead without asking.`);
      },
    },
    raising,
  ),
  accessAction(
    {
      id: "access.stop",
      label: "Stop every agent",
      cli: "yam stop",
      async run(service, args) {
        /*
         * Which way the person stopped them (W5-221): the app's in-window
         * chord passes `from: "keys"`, as the main process's global shortcut
         * does, and the service records the stop keys. The palette's row and
         * Access's button pass nothing and are "You (Yam)". Nothing else is
         * passed on: the service names the tray and the small window from
         * their own doors, and records any caller that is not the person as
         * the service whatever it says.
         */
        return await accessCall(() => service.postAccessStop(args["from"] === "keys" ? { from: "keys" } : {}), "Stopped every agent.");
      },
    },
    /*
     * Anyone may stop: a stop only lowers access (design §5.3) — and before
     * Access has answered too, which says nothing of a stop. Not while every
     * agent is stopped already (W3A-89): Access offered "Stop every agent"
     * beside agents that said "stopped", and shed "Let agents act again" for
     * room before it.
     */
    (state) => ((state as { stop?: { global?: unknown } }).stop?.global === true ? "Every agent is stopped already." : undefined),
  ),
  accessAction(
    {
      id: "access.stop-agent",
      label: "Stop one agent",
      cli: "yam stop --agent <agent>",
      needs: [{ name: "agent", label: "Which agent" }],
      async run(service, args) {
        const agent = argText(args, "agent");
        if (agent === undefined) return refused("Name the agent to stop.");
        return await accessCall(() => service.postAccessStop({ agent }), `Stopped ${agent}.`);
      },
    },
    () => undefined,
  ),
  accessAction(
    {
      id: "access.resume",
      label: "Let agents act again",
      cli: "yam access resume",
      /*
       * The stop Access shows, by when it was made (W5-430): a resume the
       * renderer sends late could reach the service after a stop-keys press
       * made after it, and the service — which names the stop on disk as a
       * resume reaches it (W5-392) — named and lifted that newer one. The
       * service keeps a stop the caller names. Access keeps the time of
       * the stop that remains after one agent is resumed, and a press over
       * another screen reads Access's state where the view holds it (W5-450);
       * with none, the service names it, as before.
       */
      shown(state): ActionArgs {
        if ((state as { screen?: unknown }).screen !== "access") return {};
        const at = (state as { stop?: { at?: unknown } }).stop?.at;
        return typeof at === "string" && at !== "" ? { at } : {};
      },
      async run(service, args) {
        const agent = argText(args, "agent");
        const at = argText(args, "at");
        const done = await accessCall(() => service.postAccessResume({ ...(agent === undefined ? {} : { agent }), ...(at === undefined ? {} : { at }) }), "Agents may act again.");
        // What the resume came to, where the service says (W5-391): the cockpit's, when a broker has not answered yet.
        const said = (done.value as { said?: unknown } | undefined)?.said;
        return done.ok && typeof said === "string" && said !== "" ? { ...done, message: said } : done;
      },
    },
    resumable,
  ),
  accessAction(
    {
      id: "access.os-recheck",
      label: "Check this computer's permissions again",
      cli: "yam access os",
      async run(service) {
        return await accessCall(() => service.getAccessOs(), "Checked the operating system's permissions again.");
      },
    },
    personOnly,
  ),
  accessAction(
    {
      id: "access.os-request",
      label: "Ask this computer for a permission",
      cli: "yam access os --request <permission>",
      needs: [
        { name: "permission", label: "Which permission", placeholder: "screen-recording" },
        { name: "confirm", label: "macOS asks only once per program; type yes to ask now", placeholder: "yes" },
      ],
      async run(service, args) {
        const permission = argText(args, "permission");
        if (permission === undefined) return refused("Name the permission.");
        if (argText(args, "confirm") !== "yes") return refused("Nothing was asked: macOS asks only once per program, so Yam asks only when you say yes.");
        return await accessCall(() => service.postAccessOsByPermission(permission, {}), `Asked macOS for ${permission.replace(/-/g, " ")}.`);
      },
    },
    requestable,
  ),
  accessAction(
    {
      id: "access.os-settings",
      label: "Open a permission's setting",
      cli: "yam access os --open <permission>",
      needs: [{ name: "permission", label: "Which permission", placeholder: "screen-recording" }],
      async run(service, args) {
        const permission = argText(args, "permission");
        if (permission === undefined) return refused("Name the permission.");
        return await accessCall(() => service.postAccessOsByPermission(permission, { open: true }), `Opened the setting for ${permission.replace(/-/g, " ")}.`);
      },
    },
    personOnly,
  ),
  /*
   * Set up's last step on a Mac (YB-63, N3; release-0.2.5 §3): one picture of
   * the screen and one reach to System Events, as the person, so macOS's
   * first-use questions come now and not in the middle of an agent's task.
   */
  accessAction(
    {
      id: "access.try-it",
      label: "Try it",
      async run(service) {
        const step = async (what: string, body: Record<string, unknown>, use?: (session: string) => Promise<unknown>): Promise<string | undefined> => {
          let session: string | undefined;
          try {
            const { ok: succeeded, result, message } = envelopeOf(await service.postSessions(body));
            session = typeof result["sessionId"] === "string" ? result["sessionId"] : undefined;
            if (!succeeded || session === undefined) return `${what}: ${message ?? "it did not connect."}`;
            if (use !== undefined) {
              const used = envelopeOf(await use(session));
              if (!used.ok) return `${what}: ${used.message ?? "it did not work."}`;
            }
            return undefined;
          } catch (cause) {
            return `${what}: ${refusalText(cause)}`;
          } finally {
            if (session !== undefined) await service.deleteSessionsBySession(session).catch(() => undefined);
          }
        };
        /*
         * System Events first, then the picture (0.2.6 fix 3; release-0.2.6 §3).
         * macOS holds an Apple event to System Events until the person answers
         * its prompt, while the picker-bypass prompt does not hold up the
         * capture. Taken the other way round, the connect ran at once and its
         * prompt came over the first (uat-025 m-18). A failed reach stops here,
         * so the second prompt never comes over an unanswered first.
         *
         * The connect alone does not wait for that answer: it brings Finder
         * forward on a best-effort basis and goes on when System Events is silent or refuses
         * (YB-28), so on the 0.2.6 guest Try it said it had reached System
         * Events with macOS's question still on screen (uat-026 m-17).
         * `switchWindow` sends the same Apple event and fails when it is not
         * answered, or answered Don't Allow, so the reach is checked, not assumed.
         */
        const reached = await step("Yam could not reach System Events", { adapter: "ax", app: "Finder" }, (session) =>
          service.postSessionsBySessionAct(session, { action: "switchWindow" }),
        );
        if (reached !== undefined) return refused(reachWords(reached));
        const saw = await step("Yam could not see the screen", { adapter: "display" }, (session) => service.postSessionsBySessionScreenshot(session, {}));
        if (saw !== undefined) return refused(saw);
        // Set up's own line says it is done (0.2.6 fix 5), so this says only what Try it did.
        return ok("Yam reached System Events and saw the screen.");
      },
    },
    personOnly,
  ),
  accessAction(
    {
      id: "access.forget-agent",
      label: "Forget an agent",
      cli: "yam access agents --forget <agent>",
      needs: [{ name: "agent", label: "Which agent" }],
      async run(service, args) {
        const agent = argText(args, "agent");
        if (agent === undefined) return refused("Name the agent to forget.");
        return await accessCall(() => service.deleteAccessAgentsById(agent), "Forgot that agent and everything it was allowed to do.");
      },
    },
    personOnly,
  ),
  accessAction(
    {
      id: "access.pair",
      label: "Pair an agent",
      cli: "yam access agents --pair <name>",
      needs: [{ name: "name", label: "Which agent, as you will recognise it", placeholder: "Claude Code" }],
      async run(service, args) {
        const name = argText(args, "name");
        if (name === undefined) return refused("Name the agent to pair.");
        const profile = argText(args, "profile");
        return await accessCall(
          () => service.postAccessAgents({ name, ...(profile === undefined ? {} : { profile }) }),
          `Paired ${name}. Its configuration carries its credential: put it in the agent's own MCP settings.`,
        );
      },
    },
    // Pairing hands out a credential a person reads off the screen: an agent that can click must not.
    raising,
  ),
  accessAction(
    {
      id: "access.rename-agent",
      label: "Rename an agent",
      cli: "yam access agents --rename <agent> --name <name>",
      needs: [
        { name: "agent", label: "Which agent" },
        { name: "name", label: "A name you will recognise" },
      ],
      async run(service, args) {
        const agent = argText(args, "agent");
        const name = argText(args, "name");
        if (agent === undefined || name === undefined) return refused("Name the agent and its new name.");
        return await accessCall(() => service.patchAccessAgentsById(agent, { name }), `Renamed ${agent} to ${name}.`);
      },
    },
    // A name is what a person reads before answering, so an agent that can click must not choose it.
    raising,
  ),
  /*
   * What Yam may control and with whom (D12, W2U-90). A switch Off and a
   * program set to Deny only lower access, so they are the person's on any
   * person channel, as a stop is; Ask and Allowed, Allow and Ask, may raise
   * it, so the renderers draw them inert while an agent may drive Yam, and
   * the broker refuses them then from the app (design §10.2).
   */
  accessAction(
    {
      id: "access.switch",
      label: "Change what Yam may control",
      cli: "yam access switch <capability> <off|ask|allowed>",
      needs: [
        // The switch chosen on Access answers it: the cockpit's `w` asks only what to change it to.
        { name: "capability", label: "Which: screen, pointer, keyboard, clipboard, windows, programs, apps or live-view", placeholder: "screen", satisfiedBy: ["selected"] },
        { name: "state", label: "Off, ask or allowed", placeholder: "ask" },
      ],
      async run(service, args) {
        const capability = argText(args, "capability", "selected");
        const state = argText(args, "state")?.toLowerCase();
        if (capability === undefined || state === undefined) return refused("Choose what to change, and whether it is off, ask or allowed.");
        if (capability === "live-view" && state === "allowed") return refused("Live view is Off or Ask: an agent always asks before it watches.");
        const words = state === "off" ? "Turned off. No agent may use it, whatever it was allowed." : state === "allowed" ? "Allowed for the programs you allow; every other agent asks." : "Agents ask you first.";
        return await accessCall(() => service.postAccessControlsSwitches({ capability, state }), words);
      },
    },
    personOnly,
  ),
  accessAction(
    {
      id: "access.known",
      label: "Allow, ask about or deny a program",
      cli: "yam access known <allow|ask|deny> --agent <agent>",
      needs: [
        { name: "agent", label: "Which agent", placeholder: "Claude Code", satisfiedBy: ["selected", "program", "name"] },
        { name: "effect", label: "Allow, ask or deny", placeholder: "ask" },
      ],
      async run(service, args) {
        const effect = argText(args, "effect")?.toLowerCase();
        /*
         * Or the line chosen on Access, as the cockpit chooses it: a path is a
         * program, an agent's id an agent, anything else the name it gives.
         */
        const chosen = argText(args, "selected");
        const agent = argText(args, "agent") ?? (chosen !== undefined && /^[ap]_/.test(chosen) ? chosen : undefined);
        const program = argText(args, "program") ?? (chosen !== undefined && /^[\\/]|^[A-Za-z]:[\\/]/.test(chosen) ? chosen : undefined);
        const name = argText(args, "name") ?? (chosen !== undefined && agent === undefined && program === undefined ? chosen : undefined);
        if (effect === undefined || (agent === undefined && program === undefined && name === undefined)) return refused("Choose the program, and whether to allow, ask about or deny it.");
        const who = program !== undefined ? { program } : name !== undefined ? { name } : { agent: agent! };
        const words = effect === "allow" ? "Allowed. It uses what is Allowed without asking you." : effect === "deny" ? "Denied. It may not use this computer." : "It asks you first.";
        return await accessCall(() => service.postAccessControlsKnown({ effect, ...who }), words);
      },
    },
    personOnly,
  ),
  accessAction(
    {
      id: "access.forget-known",
      label: "Take a program off the known programs",
      cli: "yam access known --forget <id>",
      needs: [{ name: "known", label: "Which program" }],
      async run(service, args) {
        const id = argText(args, "known");
        if (id === undefined) return refused("Choose the program to take off the list.");
        return await accessCall(() => service.deleteAccessControlsKnownById(id), "Taken off the list. It asks you first, as anything not listed does.");
      },
    },
    // Taking a Deny off the list lets it ask again: an agent that can click must not.
    raising,
  ),
  accessAction(
    {
      id: "access.never",
      label: "Never allow an application, a website or a program",
      cli: "yam access never --app <name> | --host <host> | --program <path>",
      needs: [{ name: "app", label: "Which application, website (--host) or program (--program)", satisfiedBy: ["host", "program", "remove", "default"] }],
      async run(service, args) {
        // An application, a website or a program to add; an entry to take off; or a default switched (0.2.13).
        const asked = Object.fromEntries((["app", "host", "program", "remove", "default"] as const).flatMap((one) => (argText(args, one) === undefined ? [] : [[one, argText(args, one)!]])));
        if (Object.keys(asked).length !== 1) return refused("Choose one application, website or program, an entry to take off, or a default.");
        const on = args["on"] === true ? { on: true } : args["off"] === true ? { off: true } : {};
        if (asked["default"] !== undefined && Object.keys(on).length === 0) return refused("Say whether that default is on or off.");
        const words = asked["remove"] !== undefined ? "Taken off the never-allowed list." : asked["default"] !== undefined ? (args["on"] === true ? "Refused again, for every agent and program." : "Off: Yam no longer refuses these by default.") : "On the never-allowed list: no agent or program may use it.";
        return await accessCall(() => service.postAccessControlsNever({ ...asked, ...on }), words);
      },
    },
    // Taking one off, or switching a default off, lets agents reach it: an agent that can click must not.
    raising,
  ),
  accessAction(
    {
      id: "access.export-log",
      label: "Export the access log",
      cli: "yam access log --export <file>",
      async run(service) {
        return await accessCall(() => service.getAccessLog(), "Read the access log; yam access log --export writes it to a file.");
      },
    },
    personOnly,
  ),
  accessAction(
    {
      id: "access.adopt-broker",
      label: "Bring this copy of Yam under the app",
      cli: "yam access adopt-broker",
      async run(service) {
        return await accessCall(() => service.postAccessBrokerAdopt({}), "This copy of Yam now runs under the app, which holds the operating system's permissions.");
      },
    },
    adoptable,
  ),
];

/**
 * The palette's second group: one row per screen (LLD §13.7).
 *
 * Generated from `SCREEN_IDS` rather than written out, because "every old
 * screen has exactly one home" is a property of the list of screens, and a
 * hand-written copy of it would be a place for a screen to go missing. The
 * labels are the rail's, which is what the mockups show.
 */
const GO_TO_LABEL: Readonly<Record<ScreenId, string>> = {
  session: "Session",
  flows: "Flows",
  runs: "Runs",
  run: "Run",
  heal: "Heal review",
  bindings: "Bindings",
  agents: "Agents and tools",
  api: "API",
  data: "Data",
  import: "Import prototype database",
  access: "Access",
  settings: "Settings",
};

const GO_TO: readonly Action[] = SCREEN_IDS.map((id) => ({
  id: `go.${id}`,
  label: `Go to ${GO_TO_LABEL[id]}`,
  group: "Go to" as const,
  screen: id,
  availableWhen: () => true,
  async run(_service: ScreenService, args: ActionArgs): Promise<ActionOutcome> {
    return ok(`Opened ${GO_TO_LABEL[id]}.`, { goTo: id, params: args });
  },
}));

/** Every action, in palette order: Actions first, then Go to (LLD §13.7). */
export const ACTIONS: readonly Action[] = [...ACTIONS_ONLY, ...ACCESS_ACTIONS, ...GO_TO];

/** One action by id, or `undefined`. The renderers and the SDK both use this. */
export function actionById(id: string): Action | undefined {
  return ACTIONS.find((one) => one.id === id);
}

/**
 * The state an action is judged and run over (W5-450): the screen's, or —
 * pressed over another screen — its own screen's, where the view holds it.
 * The app's shell and the cockpit hold Access's whatever is in view, for the
 * top bar's chip; the chip and the palette run "Let agents act again" over Do
 * or Flows, whose state has none of Access's, so the palette greyed it
 * "Nothing is stopped." under "Agents stopped", and the chip's resume named no
 * stop, leaving the service to name the disk's as the resume reached it.
 */
export function stateFor(action: Action, state: ScreenStateBase, own?: ScreenStateBase): ScreenStateBase {
  return state.screen !== action.screen && own !== undefined && own.screen === action.screen ? own : state;
}

/**
 * What an action is run with: what it is given, and over it what its screen
 * shows (`Action.shown`, W5-374). The app's shell and the cockpit both call
 * this, so an action pressed over a screen acts on what that screen draws.
 * What is shown wins: it is what the person pressed the button over, and the
 * parameters are only what the screen was opened with.
 */
export function argsFor(action: Action, state: ScreenStateBase, given: ActionArgs, own?: ScreenStateBase): ActionArgs {
  const shown = action.shown?.(stateFor(action, state, own));
  return shown === undefined ? given : { ...given, ...shown };
}

/** The actions a screen offers, in registry order. */
export function actionsForScreen(screen: ScreenId): readonly Action[] {
  return ACTIONS.filter((one) => one.screen === screen && one.group === "Actions");
}
