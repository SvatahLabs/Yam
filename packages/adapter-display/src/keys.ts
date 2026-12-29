/**
 * Key names (computer-control design §12.2; CC-04).
 *
 * Names follow X keysyms — `Return`, `Tab`, `Escape`, `BackSpace`, `Page_Up`,
 * `F1` — which is what agents trained on computer use emit, and the table
 * also takes the aliases agents send (`Enter`, `Esc`, `ArrowUp`, `cmd`). A
 * chord is names joined by `+` (`ctrl+shift+t`); a sequence is chords
 * separated by spaces (`ctrl+a Delete`). An unknown name is refused before
 * anything is sent, with the closest known names as suggestions.
 *
 * One table, mapped per platform by the driver: on X11 a keysym name is what
 * `XStringToKeysym` reads. `super` is the Windows key, Command on macOS and
 * Super on Linux.
 */
import { CLIPBOARD_CHORDS, OS_RESERVED_CHORDS_BY_PLATFORM, STOP_CHORD, osReservedChords, type DisplayPlatform } from "@svatah/yam-contract";
import { PRODUCT, saidFor } from "./product.js";

/** The four modifiers a chord may hold, as keysyms. */
export const MODIFIER_KEYSYMS = {
  shift: "Shift_L",
  ctrl: "Control_L",
  alt: "Alt_L",
  super: "Super_L",
} as const;
export type ModifierName = keyof typeof MODIFIER_KEYSYMS;

const FUNCTION_KEYS = Array.from({ length: 24 }, (_, i) => `F${String(i + 1)}`);
const KEYPAD = ["KP_0", "KP_1", "KP_2", "KP_3", "KP_4", "KP_5", "KP_6", "KP_7", "KP_8", "KP_9", "KP_Add", "KP_Subtract", "KP_Multiply", "KP_Divide", "KP_Decimal", "KP_Enter", "KP_Equal"];

/** Keysym names the table knows, beyond single characters. */
export const KEYSYM_NAMES: readonly string[] = [
  "Return", "Tab", "Escape", "BackSpace", "Delete", "Insert", "Home", "End", "Page_Up", "Page_Down",
  "Left", "Right", "Up", "Down", "space", "Print", "Pause", "Scroll_Lock", "Menu", "Caps_Lock", "Num_Lock",
  "Shift_L", "Shift_R", "Control_L", "Control_R", "Alt_L", "Alt_R", "Super_L", "Super_R", "Meta_L", "Meta_R",
  "minus", "equal", "bracketleft", "bracketright", "backslash", "semicolon", "apostrophe", "grave", "comma", "period", "slash",
  "exclam", "at", "numbersign", "dollar", "percent", "asciicircum", "ampersand", "asterisk", "parenleft", "parenright",
  "underscore", "plus", "braceleft", "braceright", "bar", "colon", "quotedbl", "less", "greater", "question", "asciitilde",
  ...FUNCTION_KEYS, ...KEYPAD,
];

/**
 * The aliases agents send, and the key each is (CC-04's "published table").
 * Matched without regard to case, as are the keysym names above.
 */
export const KEY_ALIASES: Readonly<Record<string, string>> = {
  enter: "Return",
  return: "Return",
  esc: "Escape",
  escape: "Escape",
  del: "Delete",
  delete: "Delete",
  backspace: "BackSpace",
  ins: "Insert",
  insert: "Insert",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  pgup: "Page_Up",
  pageup: "Page_Up",
  page_up: "Page_Up",
  pgdn: "Page_Down",
  pagedown: "Page_Down",
  page_down: "Page_Down",
  home: "Home",
  end: "End",
  tab: "Tab",
  space: "space",
  spacebar: "space",
  capslock: "Caps_Lock",
  numlock: "Num_Lock",
  printscreen: "Print",
  prtsc: "Print",
  // The modifiers, by every name agents use for them.
  shift: "Shift_L",
  ctrl: "Control_L",
  control: "Control_L",
  alt: "Alt_L",
  option: "Alt_L",
  opt: "Alt_L",
  super: "Super_L",
  cmd: "Super_L",
  command: "Super_L",
  meta: "Super_L",
  win: "Super_L",
  windows: "Super_L",
};

/** Which modifier a keysym is, when it is one. */
export function modifierOf(keysym: string): ModifierName | undefined {
  if (keysym === "Shift_L" || keysym === "Shift_R") return "shift";
  if (keysym === "Control_L" || keysym === "Control_R") return "ctrl";
  if (keysym === "Alt_L" || keysym === "Alt_R" || keysym === "Meta_L" || keysym === "Meta_R") return "alt";
  if (keysym === "Super_L" || keysym === "Super_R") return "super";
  return undefined;
}

const BY_LOWER = new Map<string, string>([
  ...KEYSYM_NAMES.map((name) => [name.toLowerCase(), name] as [string, string]),
  ...Object.entries(KEY_ALIASES),
]);

/**
 * For a name near no known one, where there is nothing to suggest: names Yam
 * knows, from the table and its aliases, so every unknown name gets help
 * (CC-04; W3A-41).
 */
const KNOWN_NAMES = "Yam knows keys by names such as Return, Tab, Escape, BackSpace, Delete, Page_Up, Left and F1; by a single character; and by common names such as Enter, Esc, ArrowUp, PageDown, ctrl, alt, shift and cmd.";

export class UnknownKey extends Error {
  constructor(
    readonly key: string,
    readonly suggestions: readonly string[],
    product: string = PRODUCT,
  ) {
    super(
      suggestions.length === 0
        ? `"${key}" is not a key ${product} knows. ${saidFor(KNOWN_NAMES, product)} Nothing was sent.`
        : `"${key}" is not a key ${product} knows. Did you mean ${suggestions.map((one) => `"${one}"`).join(", ")}? Nothing was sent.`,
    );
    this.name = "UnknownKey";
  }
}

/** One key name to its keysym, or `UnknownKey` with suggestions. */
export function keysymOf(name: string): string {
  if (name.length === 1) {
    const code = name.codePointAt(0)!;
    // A printable character is its own key; a control character is not a name.
    if (code >= 0x20 && code !== 0x7f) return name === " " ? "space" : name;
  }
  const known = BY_LOWER.get(name.toLowerCase());
  if (known !== undefined) return known;
  throw new UnknownKey(name, suggestionsFor(name));
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const here = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = here;
    }
  }
  return row[b.length]!;
}

/** The closest known names: up to three, within two edits, or sharing a start. */
export function suggestionsFor(name: string): string[] {
  const lower = name.toLowerCase();
  // The keysym's own spelling first; an alias only where no keysym is spelt the same.
  const spelt = new Set(KEYSYM_NAMES.map((one) => one.toLowerCase()));
  const names = [...KEYSYM_NAMES, ...Object.keys(KEY_ALIASES).filter((one) => !spelt.has(one))];
  return names
    .map((one) => ({ one, d: distance(lower, one.toLowerCase()) }))
    .filter(({ one, d }) => d <= 2 || (lower.length >= 3 && one.toLowerCase().startsWith(lower)))
    .sort((a, b) => a.d - b.d || a.one.localeCompare(b.one))
    .slice(0, 3)
    .map(({ one }) => one);
}

/** A chord: the keysyms pressed together, modifiers first, in the order given. */
export type Chord = readonly string[];

/** `ctrl+shift+t` → `["Control_L", "Shift_L", "t"]`; `+` alone, or a trailing `++`, is the plus key. */
export function parseChord(text: string): Chord {
  if (text === "") throw new UnknownKey(text, []);
  const parts: string[] = [];
  let rest = text;
  while (rest !== "") {
    if (rest === "+") {
      parts.push("+");
      break;
    }
    const at = rest.indexOf("+", 1);
    if (at === -1) {
      parts.push(rest);
      break;
    }
    parts.push(rest.slice(0, at));
    rest = rest.slice(at + 1);
    if (rest === "") throw new UnknownKey(text, []);
  }
  return parts.map((one) => keysymOf(one));
}

/** `ctrl+a Delete` → two chords. Spaces separate chords; `space` names the space bar. */
export function parseKeys(text: string): Chord[] {
  const chords = text.split(" ").filter((one) => one !== "");
  if (chords.length === 0) throw new UnknownKey(text, []);
  return chords.map((one) => parseChord(one));
}

/** A chord as a comparable string: modifiers in a fixed order, then the key, lower case. */
export function chordKey(chord: Chord): string {
  const mods = new Set<string>();
  const keys: string[] = [];
  for (const keysym of chord) {
    const mod = modifierOf(keysym);
    if (mod !== undefined) mods.add(mod);
    else keys.push(keysym.toLowerCase());
  }
  const order: ModifierName[] = ["ctrl", "alt", "shift", "super"];
  return [...order.filter((one) => mods.has(one)), ...keys].join("+");
}

const normal = (text: string): string => chordKey(parseChord(text));
/** Each platform's reserved chords, normalised; `any` is every platform's together. */
const RESERVED: Readonly<Record<DisplayPlatform | "any", ReadonlySet<string>>> = {
  darwin: new Set(OS_RESERVED_CHORDS_BY_PLATFORM.darwin.map(normal)),
  linux: new Set(OS_RESERVED_CHORDS_BY_PLATFORM.linux.map(normal)),
  win32: new Set(OS_RESERVED_CHORDS_BY_PLATFORM.win32.map(normal)),
  any: new Set(osReservedChords().map(normal)),
};
const PASTE = new Set(CLIPBOARD_CHORDS.read.map(normal));
const COPY = new Set(CLIPBOARD_CHORDS.write.map(normal));
/** The stop chord: pressing it stops every agent, the one pressing it included. */
export const STOP_CHORD_KEY = normal(STOP_CHORD);

/**
 * What a chord needs beyond the keyboard (design §12.1): `input.system`,
 * `clipboard.read`, `clipboard.write`. `input.system` only on the platform
 * whose system keeps the chord for itself (`OS_RESERVED_CHORDS_BY_PLATFORM`):
 * the session's, where it is known; every platform's where none is named.
 * Elsewhere it is an ordinary key, for the window with the keyboard.
 */
export function chordNeeds(chord: Chord, platform?: string): Array<"input.system" | "clipboard.read" | "clipboard.write"> {
  const key = chordKey(chord);
  const needs: Array<"input.system" | "clipboard.read" | "clipboard.write"> = [];
  const reserved = platform === "darwin" || platform === "linux" || platform === "win32" ? RESERVED[platform] : RESERVED.any;
  if (reserved.has(key)) needs.push("input.system");
  if (PASTE.has(key)) needs.push("clipboard.read");
  if (COPY.has(key)) needs.push("clipboard.write");
  return needs;
}
