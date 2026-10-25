import { isSecretField, REDACTED_VALUE, type ElementDescription } from "@svatah/yam-schema";

const REDACTED = REDACTED_VALUE;

export interface RedactionPolicy {
  patterns: RegExp[];
  /** Secrets every session's output is redacted of. */
  literals: string[];
  /**
   * Secrets one session declared, redacted from that session's output only
   * (SF-15). One client's `secrets` used to join the broker-wide list, so an
   * agent could blank words out of the Activity a person reads on another
   * session.
   */
  sessions?: Map<string, string[]>;
}

/**
 * The shortest secret redacted wherever it appears inside a longer string.
 *
 * A shorter one is redacted only where it is the whole value. Replacing every
 * `E` in every answer is not redaction, it is noise — and it was worse than
 * noise: the placeholder itself contains `E`, `RED` and `[`, and the old loop
 * replaced until nothing matched, so a one-letter secret never returned and
 * the broker every client shares stopped answering.
 */
const SHORTEST_SUBSTRING_SECRET = 3;

export function createRedactionPolicy(): RedactionPolicy {
  return { patterns: [], literals: [], sessions: new Map() };
}

export function addSecretPattern(policy: RedactionPolicy, pattern: RegExp): void {
  policy.patterns.push(pattern);
}

/** A secret for every session, or — given `session` — for that session alone. */
export function addSecretLiteral(policy: RedactionPolicy, literal: string, session?: string): void {
  if (literal.length === 0) return;
  if (session === undefined) {
    if (!policy.literals.includes(literal)) policy.literals.push(literal);
    return;
  }
  policy.sessions ??= new Map();
  const declared = policy.sessions.get(session) ?? [];
  if (!declared.includes(literal)) declared.push(literal);
  policy.sessions.set(session, declared);
}

/** Forget what a session declared, when it closes. */
export function forgetSecrets(policy: RedactionPolicy, session: string): void {
  policy.sessions?.delete(session);
}

function literalsFor(policy: RedactionPolicy, session: string | undefined): string[] {
  const declared = session === undefined ? [] : (policy.sessions?.get(session) ?? []);
  // Longest first, so a secret that contains another is replaced whole.
  return [...policy.literals, ...declared].sort((a, b) => b.length - a.length);
}

export function redactString(policy: RedactionPolicy, value: string, session?: string): string {
  const literals = literalsFor(policy, session);
  if (literals.includes(value) || policy.patterns.some((pattern) => wholeMatch(pattern, value))) {
    return REDACTED;
  }
  /*
   * Segments, so a placeholder already written is never searched again: one
   * pass per secret over the text that is still text.
   */
  let parts: Array<{ text: string; redacted: boolean }> = [{ text: value, redacted: false }];
  const splitBy = (find: (text: string) => string[]): void => {
    parts = parts.flatMap((part) => {
      if (part.redacted) return [part];
      const pieces = find(part.text);
      return pieces.flatMap((piece, index) => [
        ...(index === 0 ? [] : [{ text: REDACTED, redacted: true }]),
        ...(piece === "" ? [] : [{ text: piece, redacted: false }]),
      ]);
    });
  };
  for (const literal of literals) {
    if (literal.length < SHORTEST_SUBSTRING_SECRET) continue;
    /*
     * As written and however an address encodes it (W1B-22): the audit has
     * withheld every form since W1B-22, and an answer only the one written,
     * so a failure that quoted the address it was sent to — `new URL(…)`
     * writes a space as %20, a form as + — kept the secret (W2U-55).
     */
    const forms = secretPattern(literal);
    splitBy((text) => text.split(forms));
  }
  for (const pattern of policy.patterns) {
    const every = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
    splitBy((text) => text.replace(every, "\u0000").split("\u0000"));
  }
  return parts.map((part) => part.text).join("");
}

function wholeMatch(pattern: RegExp, value: string): boolean {
  const found = new RegExp(pattern.source, pattern.flags.replace("g", "")).exec(value);
  return found !== null && found[0] === value && value !== "";
}

export function redactObject(policy: RedactionPolicy, obj: unknown, session?: string): unknown {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === "string") return redactString(policy, obj, session);
  if (typeof obj === "number" || typeof obj === "boolean") return obj;
  if (Array.isArray(obj)) return obj.map((item) => redactObject(policy, item, session));
  if (typeof obj === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      result[key] = redactObject(policy, value, session);
    }
    return result;
  }
  return obj;
}

export function hasSecret(policy: RedactionPolicy, value: string, session?: string): boolean {
  return redactString(policy, value, session) !== value;
}

/** Whether a `describe()` answer, of whatever provenance, names a secret field. */
function describesSecretField(describe: unknown): boolean {
  const described = describe as ElementDescription | undefined;
  return (
    typeof described === "object" &&
    described !== null &&
    typeof described.attrs === "object" &&
    isSecretField(described)
  );
}

/**
 * An action's arguments as they may be kept: in a trajectory, in the promotion
 * store, in a proposal (SF-15).
 *
 * Redacting only what a result echoed left the arguments themselves raw, and
 * those are what a session is promoted from — so a password typed with an
 * intent reached `runs/<id>/trajectory.jsonl` and then a proposal's `.flow`,
 * which is a file a person commits. A declared secret is withheld wherever it
 * appears; a value typed into a field that says it is a password is withheld
 * whether or not anybody declared it.
 *
 * `failClosed` withholds the typed value when nothing says what the field was:
 * a `describe` that failed — a stale reference, a page that navigated — is not
 * evidence that the field was an ordinary one.
 */
export function withholdSecrets(
  args: Record<string, unknown> | undefined,
  evidence: { secrets?: readonly string[]; describe?: unknown; failClosed?: boolean },
): Record<string, unknown> | undefined {
  if (args === undefined) return undefined;
  const policy = createRedactionPolicy();
  for (const secret of evidence.secrets ?? []) addSecretLiteral(policy, secret);
  const out = redactObject(policy, args) as Record<string, unknown>;
  const withhold =
    describesSecretField(evidence.describe) ||
    (evidence.failClosed === true && evidence.describe === undefined);
  if (withhold && typeof out["value"] === "string" && out["value"] !== "") out["value"] = REDACTED;
  /*
   * A secret typed key by key (PA-13, design §9): one printable key matches no
   * declared secret on its own, so each would be kept, one call at a time,
   * and the secret could be read back in order. A call that declares secrets
   * keeps no printable key it presses; a named one (`Enter`, `ctrl+s`) stays.
   *
   * Nor does a call that declares none (W3B-39): a printable key was kept
   * unless secrets were declared, so an undeclared secret pressed key by key
   * was kept whole, in order, where the same secret typed as a string was
   * withheld. A key is withheld as typed text is, fail-closed whatever the
   * caller asked: kept only when the field it was pressed in is described and
   * is not a password, as `inputStep` keeps none on a display, which describes
   * no field.
   */
  const keyWithheld =
    (evidence.secrets ?? []).length > 0 || describesSecretField(evidence.describe) || evidence.describe === undefined;
  if (keyWithheld && isPrintableKey(out["key"])) out["key"] = REDACTED;
  return out;
}

/** A key code that types a character (the `KeyboardEvent.code` names adapters accept). */
const TYPING_CODE =
  /^(?:Key[A-Za-z]|Digit\d|Numpad\d|Numpad(?:Add|Subtract|Multiply|Divide|Decimal|Comma|Equal)|Space|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|IntlBackslash)$/;
/**
 * An X keysym that types one character (design §12.2): the display's keys are
 * named so — `minus`, `exclam`, `at`, the keypad's `KP_4` — and an agent
 * pressing a secret key by key names them so. Matched without regard to case,
 * as the display's key table is. `KP_Enter` types none, and is not here.
 */
const TYPING_KEYSYM =
  /^(?:space|spacebar|minus|equal|bracketleft|bracketright|backslash|semicolon|apostrophe|grave|comma|period|slash|exclam|at|numbersign|dollar|percent|asciicircum|ampersand|asterisk|parenleft|parenright|underscore|plus|braceleft|braceright|bar|colon|quotedbl|less|greater|question|asciitilde|kp_\d|kp_(?:add|subtract|multiply|divide|decimal|equal|separator|space))$/i;
/**
 * Modifiers under which a key still types a character: Shift, and Alt, Option
 * or AltGr, which type a layout's second set — by every name the display
 * driver reads them by: `Shift_L`, `Alt_R`, `Meta_L` (an Alt there) and Caps
 * Lock (W3B-39's second re-check: `Shift_L+p` typed P and was kept by name),
 * and `opt`, which the display takes for Option as it takes `option`.
 */
const TYPING_MODIFIER = /^(?:shift|alt|option|opt|altgr|altgraph|shift_[lr]|alt_[lr]|meta_[lr]|caps_lock|capslock)$/i;

/** What a withheld secret reads as. */
const WITHHELD = "[secret]";

/**
 * Text with every declared secret withheld, as written and however an address
 * encodes it (W1B-22): each character as itself or percent-encoded, in either
 * case, once or twice, and a space as `+` too. An empty secret withholds
 * nothing.
 *
 * In any case of its letters (W3A-72): an address's parser writes its host in
 * lower case — new URL() in adapter-http, the broker's own name for a session —
 * and a host is the same in any case, so a secret declared in a host was kept,
 * lower-cased, in a failure, the session's events and its name.
 */
export function withoutSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret !== "") out = out.replace(secretPattern(secret), WITHHELD);
  }
  return out;
}

/**
 * Which characters of `text` `withoutSecrets` withholds, one flag for each
 * UTF-16 unit: those a secret matched, and those a later secret matched
 * together with what an earlier one put in its place — the passes run in
 * order, as `withoutSecrets` runs them. What a request may not hide is asked
 * of this (W2-21).
 */
export function withheldAt(text: string, secrets: readonly string[]): boolean[] {
  const withheld = text.split("").map(() => false);
  // The text as each pass leaves it, every unit knowing where it came from; a placeholder came from nowhere.
  let units: Array<{ readonly unit: string; readonly from?: number }> = text.split("").map((unit, from) => ({ unit, from }));
  for (const secret of secrets) {
    if (secret === "") continue;
    const current = units.map((one) => one.unit).join("");
    const next: typeof units = [];
    let done = 0;
    for (const match of current.matchAll(secretPattern(secret))) {
      const end = match.index + match[0].length;
      next.push(...units.slice(done, match.index));
      for (const one of units.slice(match.index, end)) if (one.from !== undefined) withheld[one.from] = true;
      next.push(...WITHHELD.split("").map((unit) => ({ unit })));
      done = end;
    }
    units = [...next, ...units.slice(done)];
  }
  return withheld;
}

/** One byte percent-encoded, in either case, or encoded twice (`%2F`, `%2f`, `%252F`). */
const encodedByte = (byte: number): string =>
  `%(?:25)?${[...byte.toString(16).padStart(2, "0")].map((digit) => (/[a-f]/.test(digit) ? `[${digit}${digit.toUpperCase()}]` : digit)).join("")}`;

/** A secret, character by character, in every form `withoutSecrets` withholds. */
function secretPattern(secret: string): RegExp {
  const encoder = new TextEncoder();
  const parts = [...secret].map((char) => {
    const literal = char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const encoded = [...encoder.encode(char)].map(encodedByte).join("");
    return `(?:${literal}|${encoded}${char === " " ? "|\\+" : ""})`;
  });
  return new RegExp(parts.join(""), "gi");
}

/**
 * A key that types a character, as against a named key or a shortcut: one
 * character, a key code that types one (`KeyH`, `Digit2`, `Space`), or either
 * with Shift alone held (`Shift+H`). Only one character used to count, so a
 * secret pressed as `Shift+H`, `KeyU`, `Space` was kept key by key by name
 * (W1B-12). A chord with Control, Alt or Meta is a shortcut, kept by name.
 */
export function isPrintableKey(key: unknown): key is string {
  if (typeof key !== "string") return false;
  if ([...key].length === 1) return true;
  /*
   * However it is spelled (W1B-22): `Shift + H` with spaces, which the AX
   * adapter trims, a numpad operator, and a key under Alt, Option or AltGr,
   * which types a character on macOS and on many layouts — each was kept by
   * name, key by key. A chord with Control or Meta is a shortcut.
   */
  const parts = key.split("+").map((one) => one.trim());
  const last = parts[parts.length - 1]!;
  /*
   * And what is not a named key that types nothing is taken to type (W3B-39's
   * re-check): the display reads any keysym name, so `adiaeresis`, `eacute`,
   * `Cyrillic_a` and `U00FC` each type a letter, and were kept by name.
   */
  const types = [...last].length === 1 || TYPING_CODE.test(last) || TYPING_KEYSYM.test(last) || !NAMED_KEY.test(last);
  /*
   * And a key stays one that types unless a modifier that makes a shortcut is
   * held with it: under one no driver knows, the key may be typed as itself.
   * The AX adapter dropped such a modifier, so `x+hunter2` typed hunter2, and
   * it was kept by name (the wave 4 verification's revert round of W4-25).
   */
  return types && !parts.slice(0, -1).some((one) => SHORTCUT_MODIFIER.test(one) && !TYPING_MODIFIER.test(one));
}

/** The modifiers under which a key makes a shortcut, by every name a driver reads them by: Control, Command, Super and Hyper. */
const SHORTCUT_MODIFIER = /^(?:ctrl|control|control_[lr]|cmd|command|meta|super|super_[lr]|win|windows|hyper|hyper_[lr])$/i;

/** The keys that type no character, by any name a driver takes: what a step may keep by name. */
const NAMED_KEY =
  /^(?:Return|Enter|KP_Enter|Tab|ISO_Left_Tab|BackSpace|Backspace|Delete|Del|KP_Delete|Escape|Esc|Insert|KP_Insert|Home|End|Prior|Next|Page_Up|Page_Down|PageUp|PageDown|Left|Right|Up|Down|Arrow(?:Left|Right|Up|Down)|KP_(?:Left|Right|Up|Down|Home|End|Prior|Next|Page_Up|Page_Down|Begin)|F\d{1,2}|(?:Shift|Control|Ctrl|Alt|Meta|Super|Hyper)(?:_[LR])?|Cmd|Command|Option|Win|AltGr|AltGraph|Caps_Lock|CapsLock|Num_Lock|NumLock|Scroll_Lock|ScrollLock|Print|PrintScreen|Sys_Req|Pause|Break|Menu|ContextMenu|Clear|Help|Undo|Redo|Find|Cancel|XF86\w+|Multi_key|Mode_switch|ISO_Level3_Shift)$/i;

/**
 * What a call about a secret field may keep of the field's own value (SF-15).
 *
 * `describe()` answers a password field's `value`, a `read` returns it and a
 * `check` reports it as `actual` — so evidence gathered for a step on the field
 * carried the password even when the typed arguments did not. Every `value`,
 * `actual` and `expected` inside is withheld when the field is a secret one;
 * anything else is returned as it came.
 */
export function withholdFieldValues<T>(answer: T, describe: unknown): T {
  if (!describesSecretField(describe)) return answer;
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        ["value", "actual", "expected"].includes(key) && item !== undefined && item !== null && typeof item !== "object"
          ? REDACTED
          : walk(item),
      ]),
    );
  };
  return walk(answer) as T;
}
