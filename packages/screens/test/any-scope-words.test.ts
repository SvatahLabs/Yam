/**
 * p2e (R/p2e/…/p2eg-l1157-1-l1136-1-access-111x33.png): a request for
 * clipboard.read on every app read "read what is on your clipboard anything":
 * the scope's word for `*` glued to a verb that already ends its sentence. Every
 * permission's sentence for `*`, alone and beside a name, as a table, so no verb
 * reads "use the app anything" or "see the windows of gedit, and anything else".
 */
import { describe, expect, it } from "vitest";
import { PERMISSION_WORDS, said } from "../src/screens/access-words.js";

const sentence = (permission: string, scope: readonly string[]): string => {
  const parts = said(permission, scope);
  return parts.scope === "" ? parts.verb : `${parts.verb} ${parts.scope}`;
};

/** Each permission: its sentence for `*`, and for `x` and `*`. The whole computer's never names one (decide.ts WHOLE_COMPUTER). */
const TABLE: Readonly<Record<string, readonly [string, string | undefined]>> = {
  "web.open": ["open any address", "open x, and any other address"],
  "web.attach": ["join the browser at any address", "join the browser at x, and any other address"],
  "web.script": ["run its own script in any page", "run its own script in x, and any other page"],
  "program.start": ["start any program", "start x, and any other program"],
  "app.drive": ["use any app", "use the app x, and any other app"],
  "file.upload": ["put files into a page from any folder", "put files into a page from x, and any other folder"],
  "http.request": ["send requests to any host", "send requests to x, and any other host"],
  "session.observe": ["see the sessions of anyone", "see the sessions of x, and anyone else"],
  "project.run": ["run the flows of any project", "run the flows of x, and any other project"],
  "project.edit": ["change the flows and data of any project", "change the flows and data of x, and any other project"],
  "screen.view": ["see the windows of any app", "see the windows of x, and any other app"],
  "screen.live": ["see live clips of any app", "see live clips of x, and any other app"],
  "input.pointer": ["move and click your pointer in any app", "move and click your pointer in x, and any other app"],
  "input.keyboard": ["type and press keys in any app", "type and press keys in x, and any other app"],
  "input.system": ["press shortcuts your computer keeps for itself", undefined],
  "clipboard.read": ["read what is on your clipboard", undefined],
  "clipboard.write": ["replace what is on your clipboard", undefined],
  "window.manage": ["move, resize and close the windows of any app", "move, resize and close the windows of x, and any other app"],
};

describe("a scope of every one, in each permission's own words (p2e, the clipboard's 'anything')", () => {
  it("covers every permission the broker has", () => {
    expect(Object.keys(TABLE).sort()).toEqual(Object.keys(PERMISSION_WORDS).sort());
  });

  for (const [permission, [every, besides]] of Object.entries(TABLE)) {
    it(`says ${permission} on every one as a sentence`, () => {
      expect(sentence(permission, ["*"])).toBe(every);
      if (besides !== undefined) expect(sentence(permission, ["x", "*"])).toBe(besides);
    });
  }

  it("says the whole computer's permissions whole on every app, and on a display beside it", () => {
    expect(sentence("clipboard.read", ["display:primary", "*"])).toBe("read what is on your clipboard");
    expect(sentence("input.system", ["*", "display:99"])).toBe("press shortcuts your computer keeps for itself");
  });

  it("still says what it has no words for, with anything", () => {
    expect(sentence("something.new", ["*"])).toBe("do something Yam has no words for, with anything");
  });
});
