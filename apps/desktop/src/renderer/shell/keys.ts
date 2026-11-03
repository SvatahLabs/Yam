/**
 * The app's key map and its accelerators (TV-M03, TV-16).
 *
 * Keys left the model in TV-M03: `@svatah/yam-screens` says which actions a screen
 * has, and each renderer says which key runs them. This is the app's answer —
 * `⌘↵`, `⌘S`, `⌘K` — and `packages/tui/src/keys.ts` is the terminal's, which
 * cannot be sent a `⌘` and does not pretend it can.
 *
 * `ACCELERATOR` is what a button prints beside its label. It was `Action.key` in
 * the registry, where it was one renderer's convention living in the shared
 * model; the action ids are unchanged, and this is the only file that decides
 * what a person presses.
 *
 * The keys are written here as macOS draws them, and `keyShown` says them in
 * the names of the system the window runs on (W3B-44): Linux and Windows have
 * no ⌘ key, and the app drew "⌘K" and "⌘⇧A moves here." on Ubuntu, where the
 * key is Ctrl and a chord is written "Ctrl+Shift+A". The handlers take ⌘ or
 * Ctrl on every system (`Shell.tsx`, `Access.tsx` `isRequestKey`,
 * `Flows.tsx`). No other renderer file writes a glyph
 * (`test/key-names.test.ts`).
 */
import { actionById, type ScreenId, type ScreenStateBase } from "@svatah/yam-screens";

export interface AppKey {
  readonly key: string;
  readonly action: string;
  readonly label: string;
}

/*
 * Only keys the window binds (W5-192): `test/keys-reach.test.tsx` presses each
 * one on its screen. ⌘B (Compile and lint, on Flows) and ⇧R (Resume from the
 * failing step, on Run) were here and bound by nothing. Neither is the
 * design's: LLD §13.7 names R, H, A, P, X, V and ⌘↵, the Run artboard draws
 * "Resume from step 5" with no key, and Flows draws no Compile (W3A-78), since
 * GET /plan compiles on every load. Both actions stay in the palette, which
 * reaches every action (TV-02), and Run's Resume is on its toolbar.
 *
 * Three more were here and did nothing (W5-193). ↵ on Runs and on Agents said
 * "Open the run": Enter on a row chooses it, for the inspector, and opens
 * nothing, and the design gives Enter no other meaning (LLD §13.7). ⌘S on Data
 * said "Save data.yaml": Data has nothing to edit, and nothing bound it.
 */
const SCREEN_KEYS: Partial<Record<ScreenId, readonly AppKey[]>> = {
  session: [
    { key: "C", action: "surface.connect", label: "Connect" },
    { key: "S", action: "surface.refresh", label: "Refresh the tree" },
    { key: "R", action: "surface.discover", label: "Check what you can connect to again" },
    { key: "A", action: "record.accept", label: "Accept the grounding" },
    { key: "P", action: "record.repick", label: "Re-pick in the session" },
    { key: "X", action: "record.reject", label: "Reject the grounding" },
    { key: "Q", action: "record.stop", label: "Stop the session" },
    { key: "S", action: "capture.stop", label: "Stop recording and write the flow" },
  ],
  flows: [
    { key: "⌘↵", action: "run.flow", label: "Run the selected flow" },
    { key: "R", action: "capture.start", label: "Record a flow from what you do" },
    { key: "B", action: "record.start", label: "Bind the selected flow's targets" },
    { key: "H", action: "heal.run", label: "Heal the last run" },
    { key: "⌘S", action: "flows.save", label: "Save the flow you are editing" },
  ],
  run: [
    { key: "⌘↵", action: "run.again", label: "Run the same thing again" },
    { key: "S", action: "run.stop", label: "Stop this run between steps" },
    { key: "H", action: "heal.run", label: "Heal this run" },
  ],
  runs: [
    { key: "H", action: "heal.run", label: "Heal the selected run" },
  ],
  bindings: [
    { key: "V", action: "bindings.verify", label: "Dry-resolve every binding" },
  ],
  heal: [
    { key: "A", action: "heal.apply", label: "Apply the proposal" },
    { key: "H", action: "heal.run", label: "Heal the selected run" },
  ],
  api: [
    { key: "⌘↵", action: "api.send", label: "Send the request" },
  ],
};

/** The keys this screen binds. */
export const keysFor = (screen: ScreenId): readonly AppKey[] => SCREEN_KEYS[screen] ?? [];

/**
 * Whether a key's action belongs to the mode the screen is in: Session's
 * Record keys are not Do's (REQ-ADE-14). The keys sheet lists only these.
 */
export function keyInMode(binding: AppKey, state: ScreenStateBase): boolean {
  const mode = (state as unknown as { mode?: unknown }).mode;
  const modes: readonly string[] | undefined = actionById(binding.action)?.modes;
  return modes === undefined || typeof mode !== "string" || modes.includes(mode);
}

/**
 * The binding a single letter runs on a screen in this state (W5-193).
 *
 * Session gives S to Refresh in Do and to Stop recording in Record, and the
 * window ran the first S in the map whatever the mode, so S never stopped a
 * recording. Now: the one that is in the mode and can run; else one that can
 * run; else the one for the mode, which then says why it cannot.
 */
export function bindingFor(screen: ScreenId, key: string, state: ScreenStateBase): AppKey | undefined {
  const bound = keysFor(screen).filter((one) => one.key.length === 1 && one.key.toLowerCase() === key.toLowerCase());
  const available = (one: AppKey): boolean => actionById(one.action)?.availableWhen(state) ?? false;
  return (
    bound.find((one) => keyInMode(one, state) && available(one)) ??
    bound.find(available) ??
    bound.find((one) => keyInMode(one, state)) ??
    bound[0]
  );
}

/**
 * The keys the window binds on every screen, which the keys sheet lists under
 * the screen's own (W5-191). Their `action` is the window's own command, not
 * an action of the registry: `Shell.tsx`'s key handler is what binds each, and
 * `test/keys-reach.test.tsx` presses each one and checks what it did, so a key
 * listed here and bound nowhere fails there.
 */
export const APP_KEYS: readonly AppKey[] = [
  { key: "⌘K", action: "palette.open", label: "Search or run a command" },
  { key: "?", action: "keys.open", label: "Show these keys" },
  { key: "⌘⇧A", action: "request.focus", label: "Move to a request waiting for your answer" },
  { key: "⌃⌥⇧⎋", action: "access.stop", label: "Stop every agent" },
  { key: "⎋", action: "overlay.close", label: "Close this list, the palette or a question" },
];

/**
 * What a button prints beside an action's label, when the app gives it one.
 *
 * Not every action has an accelerator and none needs one: the palette reaches
 * all of them, which is the guarantee TV-02 makes.
 */
const ACCELERATOR: Readonly<Record<string, string>> = {
  "surface.connect": "C",
  "surface.discover": "R",
  "surface.act": "⌘↵",
  "surface.refresh": "S",
  "surface.request": "⌘↵",
  "flows.save": "⌘S",
  "run.flow": "⌘↵",
  "run.again": "⌘↵",
  "capture.start": "R",
  "capture.stop": "S",
  "record.start": "B",
  "record.accept": "A",
  "record.repick": "P",
  "record.reject": "X",
  "run.stop": "S",
  "heal.run": "H",
  "bindings.verify": "V",
  "api.send": "⌘↵",
  "api.save": "⌘S",
};

/** The systems whose names for keys the window knows. */
export type KeyPlatform = "darwin" | "linux" | "win32";

/**
 * The system a window runs on, from its user agent: what the renderer reads to
 * learn it (`long-wait.ts` too). The preload bridge carries no platform, and
 * none is added for this. Undefined when the agent names none of the three.
 */
export function platformOf(userAgent: string): KeyPlatform | undefined {
  if (/Macintosh|Mac OS X|darwin/i.test(userAgent)) return "darwin";
  if (/Windows|win32/i.test(userAgent)) return "win32";
  if (/Linux|X11/i.test(userAgent)) return "linux";
  return undefined;
}

/** This window's system. */
export const platformHere = (): KeyPlatform | undefined => platformOf(typeof navigator === "undefined" ? "" : navigator.userAgent);

/** Linux's and Windows' names for macOS's glyphs. */
const NAMES: Readonly<Record<string, string>> = { "⌘": "Ctrl", "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift", "↵": "Enter", "⎋": "Esc" };
/** The order Linux and Windows write modifiers in: `Ctrl+Alt+Shift+Esc`, as the stop chord is said (main/residency.ts). */
const MODIFIERS = ["Ctrl", "Alt", "Shift"];

/**
 * A key, written as macOS draws it, in the names of the system the window runs
 * on: unchanged on macOS (`⌘⇧A`) but for Escape, which is "Esc", and elsewhere the keys' names joined by
 * "+", Ctrl for ⌘ (`Ctrl+Shift+A`). A system the window cannot tell gets the
 * names, since only a Mac's keyboard has ⌘.
 */
export function keyShown(key: string, platform: KeyPlatform | undefined = platformHere()): string {
  /*
   * Escape is "Esc" on a Mac too, as its key cap says: ⎋ read as "⊘" on the
   * chip's Stop (W5-152) and as a circular arrow on the mark (main/overlay.ts),
   * and in the keys sheet it read as "⊘" as well (W5-191).
   */
  if (platform === "darwin") return key.replace("⎋", "Esc");
  const held = /^[⌘⌃⌥⇧]*/.exec(key)![0];
  const last = key.slice(held.length);
  const modifiers = [...new Set([...held].map((one) => NAMES[one]!))].sort((a, b) => MODIFIERS.indexOf(a) - MODIFIERS.indexOf(b));
  return [...modifiers, NAMES[last] ?? last].join("+");
}

/** The keys the window names in its sentences, beside the buttons' accelerators. */
const NAMED = {
  /** Opens the command palette (LLD §13.7). */
  palette: "⌘K",
  /** Moves focus to a waiting request (design §16.2). */
  request: "⌘⇧A",
  /** Runs the screen's first available primary action (`Shell.tsx`). */
  primary: "⌘↵",
} as const;

/** One of the keys the window names, in this system's names. */
export const namedKey = (which: keyof typeof NAMED, platform: KeyPlatform | undefined = platformHere()): string => keyShown(NAMED[which], platform);

/** What a button prints beside an action's label, in this system's names. */
export const acceleratorFor = (action: string, platform: KeyPlatform | undefined = platformHere()): string | undefined => {
  const key = ACCELERATOR[action];
  return key === undefined ? undefined : keyShown(key, platform);
};
