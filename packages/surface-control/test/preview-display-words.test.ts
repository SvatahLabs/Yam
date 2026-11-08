/**
 * A request's lines name the person's screen in words, never by its key
 * (EX-04; the wave 4 verification). An agent asking ahead for
 * `input.system` on `display:primary` — as a batch asks it — had every view
 * draw "press shortcuts your operating system keeps for itself, such as
 * opening a launcher: display:primary" as a line of what it would do, and
 * `input.pointer` on the screen read "use display:primary". The app's see
 * pass drew it (access-asks-wave-4) and no rule looks inside a line of what
 * an agent would do, which is the agent's to word.
 */
import { describe, expect, it } from "vitest";
import { previewOf, requestPreviewOf } from "../src/index.js";

describe("a request's lines on the whole screen (EX-04)", () => {
  it("names no display by its key", () => {
    for (const permission of ["input.system", "input.pointer", "input.keyboard", "clipboard.read", "clipboard.write", "window.manage", "screen.view"] as const) {
      for (const target of ["display:primary", "display::98"]) {
        const line = previewOf({ permission, target });
        expect(line, `${permission} on ${target}`).not.toMatch(/display:/);
      }
    }
  });

  it("still says which screen when it is not the person's own", () => {
    expect(previewOf({ permission: "input.system", target: "display::98" })).toMatch(/the screen named :98/);
    expect(previewOf({ permission: "input.system", target: "display:primary" })).toBe("press shortcuts your operating system keeps for itself, such as opening a launcher");
  });
});

/*
 * W5-1222 (p2e continuation 3, macOS): a request for clipboard.read,
 * screen.view and input.pointer on `*` read "read what is on your clipboard;
 * use anything (*); use anything (*)". The broker wrote a wildcard as
 * "anything (*)", and both of the other asks said "use": the person read the
 * symbol, and two different permissions as one line twice. Each now says its
 * own verb, and a wildcard is "any app" (screens' access-words, W5-1211).
 */
describe("a request's lines for a wildcard, each in its own words (W5-1222)", () => {
  it("says each permission's own verb on every app, with no symbol", () => {
    const lines = [
      requestPreviewOf("clipboard.read", ["*"]),
      requestPreviewOf("screen.view", ["*"]),
      requestPreviewOf("input.pointer", ["*"]),
      requestPreviewOf("input.keyboard", ["*"]),
    ];
    expect(lines).toEqual([
      "read what is on your clipboard",
      "see the windows of any app",
      "move and click your pointer in any app",
      "type and press keys in any app",
    ]);
    expect(new Set(lines).size).toBe(lines.length);
    for (const line of lines) expect(line).not.toMatch(/\(\*\)|\*/);
  });

  it("says names before a wildcard, and then every other one of their kind", () => {
    expect(requestPreviewOf("program.start", ["git", "*"])).toBe("start git, and any other program");
    expect(requestPreviewOf("program.start", ["*"])).toBe("start any program");
    expect(requestPreviewOf("screen.view", ["TextEdit", "*"])).toBe("see the windows of TextEdit, and any other app");
    expect(requestPreviewOf("web.open", ["*"])).toBe("open any address");
  });

  it("says one app's permissions apart too", () => {
    expect(requestPreviewOf("screen.view", ["TextEdit"])).toBe("see the windows of TextEdit");
    expect(requestPreviewOf("input.pointer", ["TextEdit"])).toBe("move and click your pointer in TextEdit");
    expect(requestPreviewOf("input.keyboard", ["TextEdit"])).toBe("type and press keys in TextEdit");
    expect(requestPreviewOf("app.drive", ["TextEdit"])).toBe("use TextEdit");
  });
});
