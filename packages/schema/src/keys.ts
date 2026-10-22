/**
 * The display's key names as a page's keyboard names them (design §12.2).
 *
 * An agent names a key as the display adapter does: an X keysym (`Return`,
 * `BackSpace`, `KP_4`) or an alias agents send (`Enter`, `ctrl`). A page's
 * keyboard knows neither the keysyms nor the aliases, so the viewport presses
 * each by this table, and a key promoted from a page into a flow is written by
 * it, for a web replay to press (W3B-64). It lives here, not in the viewport,
 * because an adapter may not import another and the trajectory compiler may
 * not import an adapter; the command line's tests hold it to the display
 * adapter's table, name for name.
 */

const FUNCTION_KEYS = Array.from({ length: 24 }, (_, i) => `F${String(i + 1)}`);
/** The function keys a page's keyboard has: F1 to F12. */
const PAGE_FUNCTION_KEYS = new Set(FUNCTION_KEYS.slice(0, 12));

/**
 * Every name the display's table knows (its keysyms and its aliases, matched
 * without regard to case), as the key a page's keyboard presses for it.
 * `null`: a key the display knows and a page's keyboard does not have.
 */
export const PAGE_KEYS: Readonly<Record<string, string | null>> = {
  // Keysyms (design §12.2).
  return: "Enter", tab: "Tab", escape: "Escape", backspace: "Backspace", delete: "Delete", insert: "Insert",
  home: "Home", end: "End", page_up: "PageUp", page_down: "PageDown",
  left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown", space: "Space",
  print: "PrintScreen", pause: "Pause", scroll_lock: "ScrollLock", menu: "ContextMenu", caps_lock: "CapsLock", num_lock: "NumLock",
  shift_l: "Shift", shift_r: "ShiftRight", control_l: "Control", control_r: "ControlRight", alt_l: "Alt", alt_r: "AltRight",
  super_l: "Meta", super_r: "MetaRight",
  // X's Meta is Alt on a PC keyboard, as the display's table has it (`modifierOf`).
  meta_l: "Alt", meta_r: "AltRight",
  minus: "-", equal: "=", bracketleft: "[", bracketright: "]", backslash: "\\", semicolon: ";", apostrophe: "'", grave: "`",
  comma: ",", period: ".", slash: "/", exclam: "!", at: "@", numbersign: "#", dollar: "$", percent: "%", asciicircum: "^",
  ampersand: "&", asterisk: "*", parenleft: "(", parenright: ")", underscore: "_", plus: "+", braceleft: "{", braceright: "}",
  bar: "|", colon: ":", quotedbl: '"', less: "<", greater: ">", question: "?", asciitilde: "~",
  ...Object.fromEntries(FUNCTION_KEYS.map((one) => [one.toLowerCase(), PAGE_FUNCTION_KEYS.has(one) ? one : null])),
  kp_0: "Numpad0", kp_1: "Numpad1", kp_2: "Numpad2", kp_3: "Numpad3", kp_4: "Numpad4", kp_5: "Numpad5", kp_6: "Numpad6",
  kp_7: "Numpad7", kp_8: "Numpad8", kp_9: "Numpad9", kp_add: "NumpadAdd", kp_subtract: "NumpadSubtract", kp_multiply: "NumpadMultiply",
  kp_divide: "NumpadDivide", kp_decimal: "NumpadDecimal", kp_enter: "NumpadEnter", kp_equal: "NumpadEqual",
  // The aliases agents send (design §12.2).
  enter: "Enter", esc: "Escape", del: "Delete", ins: "Insert",
  arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight",
  pgup: "PageUp", pageup: "PageUp", pgdn: "PageDown", pagedown: "PageDown", spacebar: "Space",
  capslock: "CapsLock", numlock: "NumLock", printscreen: "PrintScreen", prtsc: "PrintScreen",
  shift: "Shift", ctrl: "Control", control: "Control", alt: "Alt", option: "Alt", opt: "Alt",
  super: "Meta", cmd: "Meta", command: "Meta", meta: "Meta", win: "Meta", windows: "Meta",
};

/**
 * A key or a chord as a page's keyboard names it (`ctrl+s` → `Control+s`,
 * `Return` → `Enter`), or `undefined` when one of its keys is not one a page's
 * keyboard has: a function key past F12, a media key, a name the table does
 * not know. One character is its own key; `+` alone, or a trailing `++`, is
 * the plus key.
 */
export function pageChordOf(keys: string): string | undefined {
  const text = keys.trim();
  if (text === "") return undefined;
  const parts =
    text === "+" ? ["+"] : text.endsWith("++") ? [...text.slice(0, -2).split("+"), "+"] : text.split("+");
  const named: string[] = [];
  for (const raw of parts) {
    const part = raw === "+" ? raw : raw.trim();
    if ([...part].length === 1) {
      named.push(part === " " ? "Space" : part);
      continue;
    }
    const key = Object.hasOwn(PAGE_KEYS, part.toLowerCase()) ? PAGE_KEYS[part.toLowerCase()] : undefined;
    if (key === undefined || key === null) return undefined;
    named.push(key);
  }
  return named.join("+");
}
