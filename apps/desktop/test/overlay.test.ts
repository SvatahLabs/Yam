/**
 * The mark on the screen while an agent drives it (PA-19; CA-D05): when it is
 * shown, what it says, and that `index.ts` keeps it out of capture, out of
 * the pointer's way and off the keyboard.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { wordsFindings } from "@svatah/yam-screens";
import { compositorRuns, markBounds, markShower, OVERLAY_TITLE, overlayAgent, overlayHow, overlayPage, overlayWords, type CompositorAsk, type MarkWindow } from "../src/main/overlay.js";

const main = readFileSync(join(import.meta.dirname, "..", "src", "main", "index.ts"), "utf8");
const shower = readFileSync(join(import.meta.dirname, "..", "src", "main", "overlay.ts"), "utf8");
const findings = (said: string): string[] => wordsFindings(said).map((found) => `${found.rule} "${found.match}"`);

describe("the mark on the screen (CA-D05)", () => {
  it("names the agent from a batch of input, as it starts and once it is sent, and nothing else starts it", () => {
    expect(overlayAgent({ kind: "input.starting", by: "Claude (MCP) · ag_1" })).toBe("Claude");
    expect(overlayAgent({ kind: "input.dispatched", by: "Claude (MCP) · ag_1" })).toBe("Claude");
    expect(overlayAgent({ kind: "input.dispatched" })).toBe("An agent");
    expect(overlayAgent({ kind: "screenshot.taken", by: "Claude" })).toBeUndefined();
  });

  /*
   * The name a client gives itself is any name: one nobody paired calling
   * itself "Claude Code" or "Yam" had the always-on-top mark say so, unmarked,
   * where the chip, Access and `yam access watch` say "(not paired)" (W4-21).
   */
  it("marks an agent nobody paired, as the chip does, and names a person's own input as theirs", () => {
    expect(overlayAgent({ kind: "input.starting", by: "Claude Code (MCP) · ~/proj", agent: "a_1" })).toBe("Claude Code (not paired)");
    expect(overlayAgent({ kind: "input.dispatched", by: "Yam (MCP) · ~/proj", agent: "a_2", paired: false })).toBe("Yam (not paired)");
    expect(overlayAgent({ kind: "input.starting", by: "Claude Code (MCP) · ~/proj", agent: "a_3", paired: true })).toBe("Claude Code");
    expect(overlayAgent({ kind: "input.starting", by: "an agent (MCP) · ~/proj", agent: "a_4" })).toBe("An agent (not paired)");
    expect(overlayAgent({ kind: "input.starting", by: "You (Yam)" })).toBe("You");
    expect(overlayWords("You")).toMatch(/^You are using this screen\. .+ stops it\.$/);
    expect(overlayWords("Claude Code (not paired)")).toMatch(/^Claude Code \(not paired\) is using this screen\. /);
  });

  it("says who and how to stop it in plain words", () => {
    const words = overlayWords("Claude");
    expect(words).toMatch(/^Claude is using this screen\. .+ stops it\.$/);
    expect(findings(words)).toEqual([]);
  });

  it("is shown where the system keeps it out of capture, and on X11 says why there is none", () => {
    expect(overlayHow("darwin")).toEqual({ shown: true });
    expect(overlayHow("win32")).toEqual({ shown: true });
    const linux = overlayHow("linux");
    expect(linux.shown).toBe(false);
    expect(linux.shown ? [] : findings(linux.why)).toEqual([]);
  });

  it("is shown on X11 only where a compositor runs, which hides it for each screenshot", () => {
    expect(overlayHow("linux", true)).toEqual({ shown: true });
    expect(overlayHow("linux", false)).toEqual(overlayHow("linux"));
    expect(overlayHow("freebsd", true).shown).toBe(false);
  });

  it("asks the X display whether a compositor runs, and takes anything but a plain yes as no", async () => {
    const asked: Array<{ python: string; program: string; env: NodeJS.ProcessEnv }> = [];
    const answering =
      (said: string | Error): CompositorAsk =>
      async (python, program, env) => {
        asked.push({ python, program, env });
        if (said instanceof Error) throw said;
        return said;
      };
    const python = process.execPath; // a file that exists, standing in for python3
    const env = { DISPLAY: ":99", XAUTHORITY: "/tmp/auth", ANTHROPIC_API_KEY: "secret" };
    expect(await compositorRuns(env, answering("1\n"), ["/nowhere/python3", python])).toBe(true);
    expect(asked[0]!.python).toBe(python);
    expect(asked[0]!.program).toContain("_NET_WM_CM_S%d");
    expect(asked[0]!.env).toEqual({ DISPLAY: ":99", XAUTHORITY: "/tmp/auth", PATH: "/usr/bin:/bin" });
    expect(await compositorRuns(env, answering("0\n"), [python])).toBe(false);
    expect(await compositorRuns(env, answering(new Error("timed out")), [python])).toBe(false);
    expect(await compositorRuns({}, answering("1"), [python])).toBe(false);
    expect(await compositorRuns(env, answering("1"), ["/nowhere/python3"])).toBe(false);
    expect(asked).toHaveLength(3);
  });

  it("carries the title the X11 helper looks for, in the window and in its page", () => {
    expect(main).toContain("title: OVERLAY_TITLE");
    expect(main).toContain('overlay.on("page-title-updated", (event) => event.preventDefault())');
    expect(overlayPage(overlayWords("Claude"))).toContain(`<title>${OVERLAY_TITLE}</title>`);
  });

  it("draws its words at AA contrast on a plate of their own, so they read over any screen (W4-67)", () => {
    // The words sit on an opaque plate, never on what is behind the window; the plate and the words are held to 4.5:1.
    const rule = /p\{([^}]*)\}/.exec(overlayPage(overlayWords("Claude")))?.[1] ?? "";
    const colour = (name: string): string => {
      const hex = new RegExp(`(?:^|;)${name}:#([0-9a-f]{6}|[0-9a-f]{3})(?:;|$)`, "i").exec(rule)?.[1] ?? "";
      return hex.length === 3 ? `#${[...hex].map((one) => one + one).join("")}` : hex.length === 6 ? `#${hex}` : "";
    };
    const plate = colour("background");
    const text = colour("color");
    expect(plate, "the plate is an opaque colour").toMatch(/^#[0-9a-f]{6}$/i);
    expect(text, "the words are an opaque colour").toMatch(/^#[0-9a-f]{6}$/i);
    const luminance = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((at) => {
        const c = parseInt(hex.slice(at, at + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const [light, dark] = [luminance(plate), luminance(text)].sort((a, b) => b - a);
    const ratio = (light! + 0.05) / (dark! + 0.05);
    expect(ratio, `the mark's words on its plate (${text} on ${plate}) are ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
  });

  it("is a page with no script, whose words cannot become markup", () => {
    const page = overlayPage(overlayWords("<img src=x onerror=alert(1)>"));
    expect(page).not.toMatch(/<script|<img/);
    expect(page).toContain("default-src 'none'");
  });

  it("is drawn click-through, unfocused, kept out of capture, and shown without taking the keyboard", () => {
    for (const call of ["setContentProtection(true)", "setIgnoreMouseEvents(true)", "focusable: false", "javascript: false", "markShower(overlay)"]) expect(main).toContain(call);
    expect(shower).toContain("window.showInactive()");
  });

  /*
   * Electron's click-through on X11 is an input shape of one pixel, the
   * window's top-left, and the mark's top-left was the display's: while an
   * agent drove, a person's click on that corner (GNOME's Activities) reached
   * nothing, and an agent's was refused as "something else is at that point",
   * which no new screenshot changes (wave 4's verification, the packaged app
   * under xcompmgr; W4-82). On Linux the mark starts a pixel above and left
   * of the display, so that pixel is off it.
   */
  it("keeps the one pixel that takes input on X11 off the display, and asks for a window over all of it (W4-82)", () => {
    const covers = (outer: { x: number; y: number; width: number; height: number }, inner: typeof outer): boolean =>
      outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;
    for (const display of [{ x: 0, y: 0, width: 1280, height: 800 }, { x: 1920, y: 0, width: 2560, height: 1440 }]) {
      const linux = markBounds(display, "linux");
      expect(covers(linux, display), JSON.stringify(linux)).toBe(true);
      const pixel = { x: linux.x, y: linux.y, width: 1, height: 1 };
      expect(covers(display, pixel), `the pixel at ${String(pixel.x)},${String(pixel.y)} is on the display`).toBe(false);
      for (const platform of ["darwin", "win32"] as const) expect(markBounds(display, platform)).toEqual(display);
    }
    expect(main).toContain("markBounds(screen.getPrimaryDisplay().bounds, process.platform)");
  });

  /*
   * Made click-through only while hidden, the mark took every click on X11
   * with a compositor: Electron gives a window it has not shown, or one shown
   * before its page has loaded, no input shape, so the full-screen mark's was
   * the whole screen, another program's click never reached the window under
   * it, and the agent's screenshot was the mark (wave 4's verification, the
   * packaged app under xcompmgr; W4-48). A second batch in the same burst —
   * input.starting, then input.dispatched — showed it before its page had
   * loaded, so making it click-through after the show was not enough.
   */
  it("is shown, and made click-through, only once its page has loaded, however many batches come meanwhile", async () => {
    const calls: string[] = [];
    const pending: Array<() => void> = [];
    let visible = false;
    const window: MarkWindow = {
      isDestroyed: () => false,
      isVisible: () => visible,
      loadURL: async () => {
        calls.push("load");
        await new Promise<void>((done) => pending.push(done));
        calls.push("loaded");
      },
      showInactive: () => {
        visible = true;
        calls.push("show");
      },
      setIgnoreMouseEvents: (ignore) => calls.push(`click-through ${String(ignore)}`),
    };
    const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
    const show = markShower(window);
    show(overlayWords("Claude"), () => calls.push("told"));
    show(overlayWords("Claude"), () => calls.push("told"));
    await tick();
    expect(calls, "shown before its page loaded").toEqual(["load"]);
    pending.shift()!();
    await tick();
    expect(calls.indexOf("show")).toBeGreaterThan(calls.indexOf("loaded"));
    expect(calls[calls.indexOf("show") + 1]).toBe("click-through true");
    expect(calls.filter((one) => one === "told")).toHaveLength(1);
    // Other words while it shows: loaded again, and click-through again once they have.
    calls.length = 0;
    show(overlayWords("Codex"), () => calls.push("told"));
    pending.shift()!();
    await tick();
    expect(calls).toEqual(["load", "loaded", "click-through true"]);
  });
});
