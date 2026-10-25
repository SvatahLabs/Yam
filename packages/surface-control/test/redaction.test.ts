import { describe, expect, it } from "vitest";
import {
  createRedactionPolicy,
  addSecretLiteral,
  addSecretPattern,
  redactString,
  redactObject,
  hasSecret,
  forgetSecrets,
  withholdFieldValues,
  withholdSecrets,
  withoutSecrets,
} from "../src/redaction.js";

describe("redaction (T09, SF-15)", () => {
  it("redacts a literal secret from a string", () => {
    const policy = createRedactionPolicy();
    addSecretLiteral(policy, "s3cr3t-token");
    expect(redactString(policy, "Bearer s3cr3t-token")).toBe("Bearer [REDACTED]");
  });

  it("redacts a pattern from a string", () => {
    const policy = createRedactionPolicy();
    addSecretPattern(policy, /password=[^&\s]+/g);
    expect(redactString(policy, "url?password=abc123&foo=bar")).toBe("url?[REDACTED]&foo=bar");
  });

  it("redacts secrets deep in an object", () => {
    const policy = createRedactionPolicy();
    addSecretLiteral(policy, "MY_SECRET");
    const obj = {
      result: { value: "The token is MY_SECRET here" },
      nested: [{ text: "another MY_SECRET occurrence" }],
    };
    const redacted = redactObject(policy, obj) as Record<string, unknown>;
    expect(JSON.stringify(redacted)).not.toContain("MY_SECRET");
    expect(JSON.stringify(redacted)).toContain("[REDACTED]");
  });

  it("hasSecret detects the presence of a secret", () => {
    const policy = createRedactionPolicy();
    addSecretLiteral(policy, "token-xyz");
    expect(hasSecret(policy, "carries token-xyz inside")).toBe(true);
    expect(hasSecret(policy, "clean string")).toBe(false);
  });

  it("handles empty and null inputs", () => {
    const policy = createRedactionPolicy();
    addSecretLiteral(policy, "secret");
    expect(redactObject(policy, null)).toBeNull();
    expect(redactObject(policy, undefined)).toBeUndefined();
    expect(redactObject(policy, 42)).toBe(42);
    expect(redactObject(policy, true)).toBe(true);
  });

  it("redacts multiple occurrences of the same secret", () => {
    const policy = createRedactionPolicy();
    addSecretLiteral(policy, "abc");
    expect(redactString(policy, "abc and abc again")).toBe("[REDACTED] and [REDACTED] again");
  });
});

describe("the arguments a session keeps (SF-15)", () => {
  const field = (attrs: Record<string, string>, tag = "input") => ({
    ref: "e1",
    role: "textbox",
    name: "Password",
    tag,
    attrs,
    text: "",
    neighbours: { before: [], after: [] },
    rolePath: [],
    box: { x: 0, y: 0, width: 1, height: 1 },
    index: 0,
    states: [],
  });

  it("withholds a declared secret wherever it appears", () => {
    expect(
      withholdSecrets({ value: "hunter2", note: "typed hunter2" }, { secrets: ["hunter2"] }),
    ).toEqual({ value: "[REDACTED]", note: "typed [REDACTED]" });
  });

  it("withholds what is typed into a password field, declared or not", () => {
    expect(withholdSecrets({ value: "hunter2" }, { describe: field({ type: "password" }) })).toEqual({
      value: "[REDACTED]",
    });
    // An NSSecureTextField: role AXTextField, subrole AXSecureTextField.
    expect(
      withholdSecrets({ value: "hunter2" }, { describe: field({ AXSubrole: "AXSecureTextField" }, "AXTextField") }),
    ).toEqual({ value: "[REDACTED]" });
    expect(
      withholdSecrets({ value: "hunter2" }, { describe: field({}, "XCUIElementTypeSecureTextField") }),
    ).toEqual({ value: "[REDACTED]" });
  });

  it("withholds a typed value when nothing says what the field was, if asked to fail closed", () => {
    expect(withholdSecrets({ value: "hunter2" }, { failClosed: true })).toEqual({ value: "[REDACTED]" });
    expect(withholdSecrets({ value: "hunter2" }, {})).toEqual({ value: "hunter2" });
  });

  it("withholds a secret field's own value from describe, read and check answers", () => {
    const described = { ...field({ type: "password" }), value: "hunter2" };
    expect(withholdFieldValues({ describe: described, url: "http://app.test/" }, described)).toEqual({
      describe: { ...described, value: "[REDACTED]" },
      url: "http://app.test/",
    });
    expect(withholdFieldValues({ ok: false, actual: "hunter2", expected: "x" }, described)).toEqual({
      ok: false,
      actual: "[REDACTED]",
      expected: "[REDACTED]",
    });
    const email = { ...field({ type: "email" }), value: "ada@example.test" };
    expect(withholdFieldValues({ value: "ada@example.test" }, email)).toEqual({ value: "ada@example.test" });
  });

  it("keeps an ordinary value, and leaves nothing to withhold alone", () => {
    expect(withholdSecrets({ value: "ada@example.test" }, { describe: field({ type: "email" }) })).toEqual({
      value: "ada@example.test",
    });
    expect(withholdSecrets(undefined, { secrets: ["hunter2"] })).toBeUndefined();
    expect(withholdSecrets({ value: "hunter2" }, { describe: { not: "a description" } })).toEqual({
      value: "hunter2",
    });
  });
});

describe("a secret cannot stop the broker, or reach past its own session (SF-15)", () => {
  it("returns when a secret is part of the placeholder itself", () => {
    // The loop replaced until nothing matched, and "[REDACTED]" contains "E".
    const policy = createRedactionPolicy();
    for (const secret of ["E", "RED", "[", "REDACTED]"]) addSecretLiteral(policy, secret);
    expect(redactString(policy, "Press Enter to REDEEM")).toBe("Press Enter to [REDACTED]EEM");
    expect(redactString(policy, "E")).toBe("[REDACTED]");
  });

  it("redacts a short secret only where it is the whole value", () => {
    const policy = createRedactionPolicy();
    addSecretLiteral(policy, "42");
    expect(redactString(policy, "42")).toBe("[REDACTED]");
    expect(redactString(policy, "Order 1042 of 42 items")).toBe("Order 1042 of 42 items");
  });

  it("redacts a session's secret from that session's answers only, until it closes", () => {
    const policy = createRedactionPolicy();
    addSecretLiteral(policy, "Delete account", "s_agent");
    expect(redactString(policy, "Delete account", "s_agent")).toBe("[REDACTED]");
    expect(redactString(policy, "Delete account", "s_person")).toBe("Delete account");
    expect(redactString(policy, "Delete account")).toBe("Delete account");
    expect(hasSecret(policy, "Delete account now", "s_agent")).toBe(true);
    forgetSecrets(policy, "s_agent");
    expect(redactString(policy, "Delete account", "s_agent")).toBe("Delete account");
  });
});

describe("a secret typed key by key (PA-13, W1B-12)", () => {
  /*
   * The steps and the trajectory withheld a printable key pressed in a call
   * that declares secrets, but only a one-character key counted: the same
   * secret pressed as `Shift+H`, `KeyU`, `Space` was kept, in order, by name.
   */
  it("withholds every key that types a character in a call that declares secrets, and keeps shortcuts", () => {
    for (const key of ["h", "Shift+H", "KeyU", "shift+KeyN", "Digit2", "Space"]) {
      expect(withholdSecrets({ key }, { secrets: ["Hunter2"] })?.["key"], key).toBe("[REDACTED]");
    }
    expect(withholdSecrets({ key: "ctrl+s" }, { secrets: ["Hunter2"] })?.["key"]).toBe("ctrl+s");
    expect(withholdSecrets({ key: "Enter" }, { secrets: ["Hunter2"] })?.["key"]).toBe("Enter");
  });

  /*
   * W1B-22: spelled with spaces, which the AX adapter trims; a numpad
   * operator; and a key under Alt, Option or AltGr, which types a character
   * on macOS and on many layouts — each was kept by name, key by key.
   */
  it("withholds a key that types a character however it is spelled, and still keeps Control and Meta shortcuts", () => {
    for (const key of ["Shift + H", "NumpadAdd", "NumpadMultiply", "Alt+s", "Option+e", "AltGr+q", "Shift+Alt+KeyH"]) {
      expect(withholdSecrets({ key }, { secrets: ["Hunter2"] })?.["key"], key).toBe("[REDACTED]");
    }
    for (const key of ["Control+a", "Meta+v", "Alt+Control+Delete", "F5"]) {
      expect(withholdSecrets({ key }, { secrets: ["Hunter2"] })?.["key"], key).toBe(key);
    }
  });
});

/*
 * The display's keys are X keysym names (design §12.2): `minus`, `exclam`,
 * `at`, `KP_4`. Each types one character, and none was a printable key here,
 * so a secret pressed key by key through `input` was kept by name — in the
 * audit always, and in a promoted session's steps even with the secret
 * declared: a keypad PIN declared a secret was in the audit as KP_4 KP_8 KP_2
 * KP_1 (the wave 3b verification, checker "policy").
 */
describe("a secret pressed key by key by its X keysym names (PA-13)", () => {
  it("withholds a keysym that types a character, however it is cased, and keeps the keys that type none", () => {
    for (const key of ["minus", "exclam", "at", "numbersign", "dollar", "period", "comma", "slash", "asciitilde", "underscore", "space", "Exclam", "KP_4", "KP_0", "KP_Add", "KP_Decimal", "shift+exclam", "Shift+KP_1"]) {
      expect(withholdSecrets({ key }, { secrets: ["p@ss-4821!"] })?.["key"], key).toBe("[REDACTED]");
    }
    for (const key of ["Return", "KP_Enter", "BackSpace", "Escape", "F5", "Page_Up", "ctrl+minus", "ctrl+KP_Add"]) {
      expect(withholdSecrets({ key }, { secrets: ["p@ss-4821!"] })?.["key"], key).toBe(key);
    }
  });

  /*
   * The display takes `opt` for Option (Alt_L), as it takes `option` and `alt`,
   * and Option with a letter types a character on macOS (ß, é, ©): `opt+s`
   * was kept by name, in the audit and the session's steps, declared or not.
   */
  it("withholds a key under Option by every name the display takes for it, `opt` as `option`", () => {
    for (const key of ["opt+s", "Opt+e", "OPT+3", "shift+opt+k", "opt+shift+k", "option+s"]) {
      expect(withholdSecrets({ key }, { secrets: ["p@ss-4821!"] })?.["key"], key).toBe("[REDACTED]");
    }
    for (const key of ["ctrl+opt+t", "cmd+opt+Escape", "opt+Return"]) {
      expect(withholdSecrets({ key }, { secrets: ["p@ss-4821!"] })?.["key"], key).toBe(key);
    }
  });

  /*
   * Only a modifier that makes a shortcut keeps a key by name: under one no
   * driver knows, a key may be typed as itself. The AX adapter dropped such a
   * modifier and typed the key — `x+hunter2` typed hunter2 — while the
   * session's steps kept `x+hunter2`, `fn+s` and `lalt+s` by name (the wave 4
   * verification's revert round of W4-25).
   */
  it("withholds a key under a modifier no driver knows, as a key that may type", () => {
    for (const key of ["fn+s", "Fn+e", "x+hunter2", "lalt+s", "shift+fn+k", "fn+shift+k"]) {
      expect(withholdSecrets({ key }, { secrets: ["p@ss-4821!"] })?.["key"], key).toBe("[REDACTED]");
      expect(withholdSecrets({ key }, {})?.["key"], `${key}, nothing declared`).toBe("[REDACTED]");
    }
    for (const key of ["ctrl+s", "Control_L+v", "cmd+s", "command+a", "meta+v", "super+c", "win+r", "Super_L+e", "hyper+k", "fn+Return"]) {
      expect(withholdSecrets({ key }, { secrets: ["p@ss-4821!"] })?.["key"], key).toBe(key);
    }
  });
});

/*
 * W3B-39's open part: `act press` kept a key that types a character unless
 * the call declared secrets, so an undeclared secret pressed key by key was
 * kept whole, in order, where the same secret typed as a string into a field
 * nothing described was withheld. A printable key is withheld as typed text
 * is: unless the field it was pressed in is described, and is not a password.
 */
describe("a secret pressed key by key with nothing declared (W3B-39)", () => {
  const field = (attrs: Record<string, string>) => ({
    ref: "e1",
    role: "textbox",
    name: "Field",
    tag: "input",
    attrs,
    text: "",
    neighbours: { before: [], after: [] },
    rolePath: [],
    box: { x: 0, y: 0, width: 1, height: 1 },
    index: 0,
    states: [],
  });

  it("withholds a printable key pressed where nothing describes the field, or in a password field", () => {
    for (const key of ["h", "Shift+H", "KeyU", "KP_4", "minus", "adiaeresis"]) {
      expect(withholdSecrets({ key }, {})?.["key"], key).toBe("[REDACTED]");
      expect(withholdSecrets({ key }, { describe: field({ type: "password" }) })?.["key"], key).toBe("[REDACTED]");
    }
  });

  it("keeps a printable key pressed in a field described as an ordinary one, and every named key or shortcut", () => {
    expect(withholdSecrets({ key: "h" }, { describe: field({ type: "text" }) })?.["key"]).toBe("h");
    for (const key of ["Enter", "Return", "ctrl+s", "Control+a", "F5", "KP_Enter"]) {
      expect(withholdSecrets({ key }, {})?.["key"], key).toBe(key);
    }
  });
});

/*
 * W1B-22, from the independent re-check of its fix (2026-10-10): an address
 * carries a secret encoded more ways than `encodeURIComponent` writes it — a
 * space as `+` in a query, hexadecimal in lower case, or encoded twice — and
 * each was kept verbatim.
 */
describe("a declared secret is withheld however an address encodes it (W1B-22)", () => {
  it("withholds it written, percent-encoded in either case, with + for a space, and encoded twice", () => {
    const secret = "my s3cret/key";
    for (const form of [
      "my s3cret/key",
      "my%20s3cret%2Fkey",
      "my%20s3cret%2fkey",
      "my+s3cret%2Fkey",
      "my%2520s3cret%252Fkey",
    ]) {
      expect(withoutSecrets(`https://example.com/a?q=${form}&next=1`, [secret]), form).toBe("https://example.com/a?q=[secret]&next=1");
    }
  });

  it("withholds it in any case: a parser writes a host in lower case, and a host is the same in any case (W3A-72)", () => {
    expect(withoutSecrets("GET http://tok3nxyz.localhost:59999/api failed: fetch failed", ["Tok3nXYZ"])).toBe("GET http://[secret].localhost:59999/api failed: fetch failed");
    expect(withoutSecrets("http://TOK3NXYZ.localhost/", ["Tok3nXYZ"])).toBe("http://[secret].localhost/");
    expect(withoutSecrets("http://tok3nxyz%2Ehost/", ["Tok3nXYZ.host"])).toBe("http://[secret]/");
  });

  it("leaves what is not the secret as it was", () => {
    expect(withoutSecrets("https://example.com/my+other/thing", ["my s3cret/key"])).toBe("https://example.com/my+other/thing");
    expect(withoutSecrets("no secret here", [""])).toBe("no secret here");
  });
});
