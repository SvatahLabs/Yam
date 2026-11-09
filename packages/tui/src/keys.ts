/**
 * The cockpit's key map (TV-M03, TV-07, LLD §13.7).
 *
 * Keys left the model in TV-M03. `@svatah/yam-screens` says which actions a screen
 * has; *which key runs which action* is a property of the terminal, and the app
 * answers it differently — `⌘↵` is not a keystroke a terminal can be sent.
 * Two tables over one registry, which is what "the model shares, the view owns"
 * means when it is written down rather than asserted.
 *
 * The table is data so that three things are generated from it and cannot
 * disagree: the footer, the `?` overlay, and `yam ui --keys --json`. A key that
 * is advertised and unbound is not a mistake this file can make.
 */
import { SCREEN_IDS, actionById, type ScreenId, type SessionMode } from "@svatah/yam-screens";

/**
 * Where the cockpit opens (TV-14, `REQ-ADE-11`).
 *
 * The app opens on Session and the cockpit opened on Flows — a divergence that
 * outlived Draft 2.25 because nothing checked it. One constant, read by both
 * entry points, and `tools/repo-checks/test/palette-parity.test.ts` holds the
 * two renderers to one default.
 */
export const DEFAULT_SCREEN: ScreenId = "session";

/** One key, and the action it runs. */
export interface KeyBinding {
  /** As a person presses it and as the footer prints it. */
  readonly key: string;
  /** The registry's action id. Never a label; never a second name for one. */
  readonly action: string;
  /** What the `?` overlay says it does. */
  readonly label: string;
  /**
   * The Session modes this key belongs to (REQ-ADE-14, TV-15).
   *
   * Absent means every mode. The merge of Surfaces and Record put `s` on two
   * actions — refresh the snapshot, and stop recording — which were unambiguous
   * only while they lived on two screens. A mode-scoped table is how one screen
   * keeps both without asking a person which `s` they meant.
   */
  readonly modes?: readonly SessionMode[];
  /**
   * The word the footer prints when this key is one the footer always draws
   * (W2U-34). Enter is: the footer said "Enter open" on every screen, and a
   * screen that binds Enter to something else printed it a second time, as a
   * bare carriage return. Now the one Enter the footer draws says what Enter
   * does on this screen, as short as the word it replaces.
   */
  readonly footer?: string;
}

/**
 * The screen-specific keys. The keys every screen has — `^K`, `?`, `1`–`4`,
 * `Tab`, `j`/`k`, `q` — are the cockpit's own and live with the input layer that
 * owns them (TV-T11), because they run commands rather than actions.
 */
/**
 * The keys the cockpit itself has, which run commands rather than actions.
 *
 * They are here so that the `?` overlay and `yam ui --keys --json` are one table
 * with the screens' keys, rather than a list somebody keeps in step by hand —
 * which is what TV-07 means by "the key map is data".
 */
export interface CommandKey {
  readonly key: string;
  readonly command: string;
  readonly label: string;
  /**
   * The word the footer prints, for the keys the footer always draws.
   *
   * The footer kept its own list of these in `layout.ts` — a third copy of this
   * table, free to drift from it, and it did: `g` was spent and advertised
   * nowhere. One flag here, and the footer is derived rather than maintained.
   */
  readonly footer?: string;
  /**
   * Where the footer has no room for every key it draws (W3A-87): the round in
   * which this one gives way — Tab moves between panes as 1-4 does, `[ ]`
   * walks the screens `g` jumps to, the arrows move as `j k` do — or, for `?`,
   * that it is drawn then, with its footer word, so a person knows where the
   * rest went. The six and `q` are 73 columns, and at 60 to 72 the terminal
   * cut the footer, `q quit` with it.
   */
  readonly narrow?: number | "joins";
}

export const COMMAND_KEYS: readonly CommandKey[] = [
  { key: "^K", command: "palette.open", label: "every action" , footer: "commands" },
  { key: "?", command: "help.open", label: "this list", footer: "keys", narrow: "joins" },
  { key: "1-4", command: "region.focus", label: "focus a region" , footer: "pane" },
  { key: "Tab", command: "region.next", label: "next region" , footer: "next", narrow: 1 },
  { key: "j k", command: "cursor.move", label: "row down / up" , footer: "move", narrow: 3 },
  { key: "Enter", command: "row.open", label: "open what the cursor is on" , footer: "open" },
  { key: "[ ]", command: "screen.walk", label: "previous / next screen" , footer: "screen", narrow: 1 },
  /*
   * Named in the footer (W5-1421): the rail draws "a Agents and tools", a
   * letter works only after `g`, and the strip says "g then:"; the footer, the
   * line read for the keys, did not name `g`. It outlasts Tab and `[ ]`, and gives
   * way before `j k`, which a 60-column footer kept before `g` joined it.
   */
  { key: "g", command: "screen.jump", label: "go to a screen by its rail letter", footer: "go to", narrow: 2 },
  /*
   * `m`, and not `1`/`2`/`3` — a deviation from the `TUI-Session` board, on
   * purpose (TV-15).
   *
   * That board printed `1 record 2 say 3 do` in the mode strip while every other
   * board printed `1-4 region` in the footer: the same digits, two meanings, on
   * the one screen that has both. A person cannot be asked which they meant.
   * Regions keep the digits because they are the navigation every screen has,
   * and the mode cycles on a key that collides with nothing.
   */
  /*
   * Do is the one mode a strip offers now (owner's UAT, 2026-10-18), as in the
   * app: Record is Do's own key and Say is hidden. `m` is the app's Back to Do,
   * from the view Bind targets opens. Say's `i` went with Say.
   */
  { key: "m", command: "mode.next", label: "back to connect and act (from Bind targets)" },
  { key: "^r", command: "stream.retry", label: "retry the event stream" },
  /*
   * Stop and the waiting request, from every screen (PA-08, PA-10, design
   * §16.3; CA-U05). `^x` stops every agent on the account, as `yam stop` does;
   * `^o` opens the waiting request with its own keys. Both work wherever the
   * cockpit is, so neither may be any screen's.
   */
  { key: "^x", command: "access.stop", label: "stop every agent" },
  { key: "^o", command: "request.open", label: "answer a waiting request" },
  { key: "q", command: "quit", label: "quit" , footer: "quit" },
];

/** What holds the keyboard over a screen, when something does: the input handler takes these before the screen's keys. */
export type Held = "request" | "palette" | "typing" | "help";

/**
 * One key the footer prints while something holds the keyboard. `short` is
 * its word where the whole one does not fit, and `optional` a key the footer
 * leaves out before it cuts anything (W3A-18): at 60 columns the footer under
 * a request was cut to "^x stop every a…".
 */
export interface HeldKey {
  readonly key: string;
  readonly label: string;
  readonly short?: string;
  readonly optional?: boolean;
}

/**
 * Said in the footer while a request waits behind a line being typed or the
 * palette (W3A-18): it does not take their keys, and `^o` opens it.
 */
export const REQUEST_WAITING: HeldKey = { key: "^o", label: "a request is waiting", short: "request" };

/**
 * A held footer that fits `columns` (W3A-18): every key with its whole word
 * when they fit, then the short words, then without the optional keys — and
 * the stop key, `^x`, always whole.
 */
export function fitHeld(keys: ReadonlyArray<HeldKey>, columns: number): Array<{ readonly key: string; readonly label: string }> {
  const width = (all: ReadonlyArray<{ key: string; label: string }>): number => all.reduce((sum, one, at) => sum + (at === 0 ? 0 : 2) + one.key.length + 1 + one.label.length, 0);
  const whole = keys.map((one) => ({ key: one.key, label: one.label }));
  if (width(whole) <= columns) return whole;
  const short = keys.map((one) => ({ key: one.key, label: one.short ?? one.label }));
  if (width(short) <= columns) return short;
  return keys.filter((one) => one.optional !== true).map((one) => ({ key: one.key, label: one.short ?? one.label }));
}

/**
 * What the footer prints while something holds the keyboard (W2U-31).
 *
 * The footer printed the screen's keys under the request overlay — "c connect
 * s refresh the tree t take control" — while the overlay took every key, and
 * `t` as *until it disconnects*: a person pressing t to take control allowed
 * a high-risk request until its agent disconnected. Under the palette, the
 * help overlay and a line being typed it printed the same keys, and none of
 * them did there what it said. So while one of these holds the keyboard the
 * footer prints its keys and nothing else. A request's answers are not here:
 * they are on the overlay's own last row, beside what they answer; these are
 * the keys that read it, leave it, and stop every agent, which `^x` does from
 * anywhere. `j k` is printed only while the request has more rows than show.
 */
export const HELD_KEYS: Readonly<Record<Held, ReadonlyArray<HeldKey>>> = {
  request: [
    { key: "j k", label: "read on / back", short: "read" },
    { key: "esc", label: "back to the screen", short: "back" },
    { key: "^x", label: "stop every agent" },
  ],
  palette: [
    { key: "↑ ↓", label: "move", optional: true },
    { key: "Enter", label: "run" },
    { key: "esc", label: "close" },
    { key: "^x", label: "stop every agent" },
  ],
  typing: [
    { key: "Enter", label: "done" },
    { key: "esc", label: "cancel" },
    { key: "^x", label: "stop every agent" },
  ],
  help: [
    { key: "esc", label: "close" },
    { key: "^x", label: "stop every agent" },
  ],
};

/**
 * The keys a screen may not bind, expanded from `COMMAND_KEYS`.
 *
 * `1-4` and `j k` are one row in the footer and several keys in the terminal, so
 * the footer's spelling is not the collision test. This is.
 *
 * A screen *may* bind a key on this list where the cockpit's use of it is scoped
 * — `i` and `m` are Session's alone, `Enter` opens a row only where no screen
 * claims it — and the input handler consults the screen's table first, so the
 * screen wins. What no screen may bind is a key the cockpit spends
 * unconditionally, because that binding could never run.
 */
export const COCKPIT_ONLY: readonly string[] = ["^k", "?", "1", "2", "3", "4", "\t", "j", "k", "[", "]", "g", "^r", "^x", "^o", "q"];

const SCREEN_KEYS: Partial<Record<ScreenId, readonly KeyBinding[]>> = {
  session: [
    /*
     * Record in Do (owner's UAT, 2026-10-18), as the app's toolbar has it: what
     * you do on the page from R until S is written into flows/ as a flow. Two
     * keys, never both drawn: Record is offered only while nothing records,
     * and Stop recording only while something does. First in the table, so
     * the footer, which prints a screen's keys in this order until the row is
     * full, never cuts them: the app's Record was shed for the same reason.
     * `a` performs the selected control's action, which is how a step is
     * taken here.
     */
    { key: "R", action: "surface.record-start", label: "Record", modes: ["do"] },
    { key: "S", action: "surface.record-stop", label: "Stop recording", modes: ["do"] },
    { key: "a", action: "surface.act", label: "Act on the selected control", modes: ["do"] },
    /*
     * `do` only, as the model says (P-W2-F9). Connecting from Record opened a
     * browser and left the pane saying "No session", because the session it
     * makes is the surface half's and the record half reads a different key.
     */
    { key: "c", action: "surface.connect", label: "Connect", modes: ["do"] },
    { key: "s", action: "surface.refresh", label: "Refresh the tree", modes: ["do"] },
    /*
     * `do` only, as the model says. It was every mode, so `r` in Record ran an
     * action `availableWhen` then refused — a key that could only ever report
     * "not available here". `tools/repo-checks/test/action-modes.test.ts` found
     * it the first time it ran.
     */
    { key: "r", action: "surface.discover", label: "Check what you can connect to again", modes: ["do"] },
    /*
     * One key takes the target back (TV-13, SF-13). Seeing that an agent is
     * driving is half of a handoff; the other half is being able to do something
     * about it without opening a palette and reading.
     */
    { key: "t", action: "surface.take-control", label: "Take control" },
    { key: "T", action: "surface.release-control", label: "Give up control" },
    { key: "a", action: "record.accept", label: "Accept the grounding", modes: ["record"] },
    { key: "p", action: "record.repick", label: "Re-pick in the session", modes: ["record"] },
    { key: "x", action: "record.reject", label: "Reject the grounding", modes: ["record"] },
    /*
     * One key, one Stop recording (W5-342). `Q` stopped `record.stop` and `s`
     * stopped `capture.stop`, and the two ended the same session; the model has
     * one now, which takes the route the session is for. (`Q` was there because
     * the cockpit quits on `q`, which no screen may take.)
     */
    { key: "s", action: "capture.stop", label: "Stop recording", modes: ["record"] },
  ],
  flows: [
    { key: "r", action: "run.flow", label: "Run the selected flow" },
    { key: "R", action: "capture.start", label: "Record a flow from what you do" },
    { key: "b", action: "record.start", label: "Bind the selected flow's targets" },
    { key: "h", action: "heal.run", label: "Heal the last run" },
    { key: "e", action: "flows.save", label: "Edit the open flow" },
    { key: "c", action: "flows.compile", label: "Compile and lint" },
  ],
  run: [
    { key: "r", action: "run.again", label: "Run the same thing again" },
    { key: "R", action: "run.resume", label: "Resume from the failing step" },
    { key: "s", action: "run.stop", label: "Stop this run between steps" },
    { key: "h", action: "heal.run", label: "Heal this run" },
  ],
  runs: [
    /* Enter as a person presses it and as the footer prints it; the input layer reads Ink's return as this (W2U-34). */
    { key: "Enter", action: "go.run", label: "Open the selected run", footer: "open run" },
    { key: "h", action: "heal.run", label: "Heal the selected run" },
  ],
  bindings: [
    { key: "v", action: "bindings.verify", label: "Dry-resolve every binding" },
  ],
  heal: [
    { key: "a", action: "heal.apply", label: "Apply the proposal" },
    { key: "h", action: "heal.run", label: "Heal the selected run" },
  ],
  agents: [
    { key: "Enter", action: "go.run", label: "Open the call's run", footer: "open run" },
  ],
  /*
   * Access (design §16.3): chosen against COCKPIT_ONLY — `G`, not `g`, which
   * is the cockpit's jump. Each runs a person's action, and off a person
   * channel the action says why it cannot.
   */
  access: [
    /* "allow" and "deny" where the whole words do not fit beside the selected request (W5-403). */
    { key: "a", action: "access.approve", label: "Allow the request", footer: "allow" },
    { key: "d", action: "access.deny", label: "Deny the request", footer: "deny" },
    { key: "r", action: "access.revoke", label: "Take back the permission" },
    { key: "G", action: "access.grant", label: "Allow an agent to do something" },
    { key: "R", action: "access.resume", label: "Let agents act again" },
    // Where a permission says what to do about it, checking again once it is done (W3A-88), as the app's Check again.
    { key: "c", action: "access.os-recheck", label: "Check this computer's permissions again" },
    // What an agent's configuration allows waits for this once (D10; CA-K05): last, so a narrow footer gives it up first.
    { key: "C", action: "access.confirm", label: "Confirm the agent's configuration" },
    /*
     * What Yam may control and with whom (D12, W2U-90): the switch or the known
     * program the cursor is on, changed to what the person types. Last, after
     * C, so a narrow footer gives them up first; `?` lists them.
     */
    { key: "w", action: "access.switch", label: "Change what Yam may control" },
    { key: "p", action: "access.known", label: "Allow, ask about or deny a program" },
  ],
  api: [
    { key: "Enter", action: "api.send", label: "Send the request", footer: "send" },
  ],
  data: [
    { key: "^s", action: "data.save", label: "Save data.yaml" },
  ],
};

/**
 * The keys this screen binds in this mode, in the order the footer prints them.
 *
 * A screen with no modes ignores the argument; a mode-scoped key is dropped when
 * its mode is not the one showing, which is what stops one letter meaning two
 * things on the one screen that has three modes.
 */
export const keysFor = (screen: ScreenId, mode?: SessionMode): readonly KeyBinding[] =>
  (SCREEN_KEYS[screen] ?? []).filter(
    (one) => one.modes === undefined || mode === undefined || one.modes.includes(mode),
  );

/** The action a key runs on this screen in this mode, if any binds it. */
export const actionForKey = (
  screen: ScreenId,
  pressed: string,
  mode?: SessionMode,
): string | undefined => keysFor(screen, mode).find((one) => one.key === pressed)?.action;

/**
 * The whole key map, as `yam ui --keys --json` prints it and the `?` overlay
 * draws it (TV-07).
 *
 * One table, three readers. A key advertised and unbound is not a mistake this
 * can make.
 */
export function keyMap(): {
  readonly commands: readonly CommandKey[];
  readonly screens: Record<string, ReadonlyArray<KeyBinding>>;
} {
  const screens: Record<string, ReadonlyArray<KeyBinding>> = {};
  for (const screen of SCREEN_IDS) {
    const bound = keysFor(screen);
    if (bound.length > 0) screens[screen] = bound;
  }
  return { commands: COMMAND_KEYS, screens };
}

/**
 * Every binding, for the check that no key names an action the registry does
 * not have (TV-T12).
 */
export const ALL_KEYS: ReadonlyArray<KeyBinding & { readonly screen: ScreenId }> = SCREEN_IDS.flatMap(
  (screen) => keysFor(screen).map((one) => ({ ...one, screen })),
);

/** Every key that names an action nobody declared. Empty, and checked. */
export const unknownBindings = (): readonly string[] =>
  ALL_KEYS.filter((one) => actionById(one.action) === undefined).map(
    (one) => `${one.screen} binds ${one.key} to ${one.action}, which is not an action`,
  );

/**
 * The keys the footer always draws, in the order the `TUI` artboard prints them.
 *
 * Always drawn: a cockpit whose `q` scrolled off is a cockpit a person cannot
 * leave. Everything else competes for the room that is left.
 */
export const FOOTER_KEYS: ReadonlyArray<{ key: string; label: string }> = footerKeysAt(0);

/**
 * The keys the footer draws once `round` rounds of them have given way for a
 * narrow terminal (W3A-87): at 0, every one; after that, without those whose
 * round has come, and with `?`, which lists them all.
 */
export function footerKeysAt(round: number): ReadonlyArray<{ key: string; label: string }> {
  return COMMAND_KEYS.filter(
    (one) => one.footer !== undefined && (one.narrow === undefined || (one.narrow === "joins" ? round > 0 : one.narrow > round)),
  ).map((one) => ({ key: one.key, label: one.footer as string }));
}

/** How many rounds of keys can give way for a narrow terminal. */
export const FOOTER_ROUNDS = Math.max(0, ...COMMAND_KEYS.map((one) => (typeof one.narrow === "number" ? one.narrow : 0)));
