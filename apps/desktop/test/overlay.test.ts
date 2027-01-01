/**
 * The mark on the screen while an agent drives it (PA-19; CA-D05): when it is
 * shown, what it says, and that `index.ts` keeps it out of capture, out of
 * the pointer's way and off the keyboard.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { stopKeysShown, wordsFindings } from "@svatah/yam-screens";
import { CLICK_THROUGH_AGAIN_MS, compositorRuns, keepClickThrough, markBounds, markChord, markDisplayFor, markShower, monitorInDips, OVERLAY_TITLE, placeNewMark, overlayAgent, overlayHow, overlayMonitor, overlayMonitors, overlayPage, overlayPoint, overlayWords, chipOnScreen, LIVE_OVERDUE_MS, LIVE_SAID_AFTER_MS, liveTracker, markLines, markTracker, markWindowId, type CompositorAsk, type MarkWindow, type MarkWindowEvents } from "../src/main/overlay.js";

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

  /*
   * An act a person has just allowed waits out their hands (W5-419): the chip
   * said "claude-code: waits for your hands" while the mark across the top of
   * the screen said "claude-code (not paired) is using this screen" (W5-1046,
   * g7's d1 frame). The mark says it waits, and "is using this screen" only
   * once it goes ahead.
   */
  it("says an allowed act waits for the person's hands while it waits, and that it is using the screen only once it goes ahead (W5-1046)", () => {
    const now = Date.parse("2026-11-04T12:00:00.000Z");
    const later = new Date(now + 3_000).toISOString();
    const mark = markTracker(() => now);
    const by = { by: "claude-code (MCP) · ~/proj", agent: "a_1", paired: false };
    // The person's hands are on: the session is paused, and the act the person allowed starts into it.
    expect(mark.see({ kind: "display.person", session: "s_1", detectable: true, pausedUntil: later })).toBeUndefined();
    expect(mark.see({ kind: "input.starting", session: "s_1", ...by })).toEqual({ agent: "claude-code (not paired)", waits: "hands" });
    expect(mark.see({ kind: "display.person", session: "s_1", detectable: true, pausedUntil: later, allowed: { request: "ar_1", ...by } })).toEqual({ agent: "claude-code (not paired)", waits: "hands" });
    expect(overlayWords("claude-code (not paired)", "hands")).toMatch(/^claude-code \(not paired\) waits for your hands\. .+ stops it\.$/);
    expect(overlayWords("claude-code (not paired)", "hands")).not.toContain("is using");
    expect(findings(overlayWords("claude-code (not paired)", "hands"))).toEqual([]);
    // Hands still on: it still waits, and the mark stays up while it does.
    expect(mark.see({ kind: "display.person", session: "s_1", detectable: true, pausedUntil: new Date(now + 5_000).toISOString() })).toEqual({ agent: "claude-code (not paired)", waits: "hands" });
    // The pause ends: it goes ahead, and is using the screen.
    expect(mark.see({ kind: "display.person", session: "s_1", detectable: true })).toEqual({ agent: "claude-code (not paired)" });
    expect(mark.see({ kind: "input.dispatched", session: "s_1", ...by })).toEqual({ agent: "claude-code (not paired)" });
    // A pause on another session says nothing of this one.
    expect(mark.see({ kind: "display.person", session: "s_2", detectable: true })).toBeUndefined();
  });

  it("takes the mark down when the waiting act ran out or was taken back, nothing sent, and says another program's wait as that (W5-1046)", () => {
    const now = Date.parse("2026-11-04T12:00:00.000Z");
    const mark = markTracker(() => now);
    const by = { by: "Codex (MCP) · ~/proj", agent: "a_2", paired: true };
    mark.see({ kind: "input.starting", session: "s_1", ...by });
    expect(mark.see({ kind: "display.person", session: "s_1", detectable: true, pausedUntil: new Date(now + 3_000).toISOString(), by: "another-program", allowed: { request: "ar_2", ...by } })).toEqual({ agent: "Codex", waits: "program" });
    expect(overlayWords("Codex", "program")).toMatch(/^Codex waits until the keyboard and mouse are left alone\. .+ stops it\.$/);
    expect(mark.see({ kind: "display.person", session: "s_1", detectable: true, notRun: { request: "ar_2", why: "hands-past-deadline" } })).toBe("hide");
    // An act already under way when the person's hands come: it acted, so the mark is not changed by the pause.
    mark.see({ kind: "input.dispatched", session: "s_1", ...by });
    expect(mark.see({ kind: "display.person", session: "s_1", detectable: true, pausedUntil: new Date(now + 3_000).toISOString() })).toBeUndefined();
    // With no pause, it is using the screen.
    expect(markTracker(() => now).see({ kind: "input.starting", session: "s_3", ...by })).toEqual({ agent: "Codex" });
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
    expect(main).toContain("markBounds(markOn, process.platform, screen.getAllDisplays().map((one) => one.bounds), markAround)");
  });
  /*
   * macOS keeps a window under the menu bar unless the window says it may be
   * larger than the screen, and Electron's frameless window says so only when
   * asked. The mark, asked for the whole display at 0,0, 1280×800, was drawn
   * at 0,30, 1280×800: the menu bar went unmarked and the bottom edge was off
   * the display (p2b's L16-2, the macOS guest).
   */
  it("asks macOS to let the mark over the menu bar, so it covers the whole display (W5-171)", () => {
    const options = main.slice(main.indexOf("overlay = new BrowserWindow({"), main.indexOf("overlay.setContentProtection(true)"));
    expect(options).toContain("...placed,");
    expect(options).toContain("enableLargerThanScreen: true,");
  });

  /*
   * A pixel above and left of the display is another display's where one sits
   * up and to the left (the revert round, re-checking W4-82): that display's
   * bottom-right corner took a person's click for the mark. The pixel that
   * takes input is on no display, wherever the others are; the drawn
   * display's own top-left is the person's whatever the arrangement.
   */
  it("keeps the pixel that takes input on X11 off every display, wherever the others are (W4-114)", () => {
    type Box = { x: number; y: number; width: number; height: number };
    const on = (box: Box, x: number, y: number): boolean => x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;
    const covers = (outer: Box, inner: Box): boolean => outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;
    const primary = { x: 0, y: 0, width: 1920, height: 1080 };
    const arrangements: Record<string, Box[]> = {
      alone: [],
      "left and taller, bottoms aligned (the repro)": [{ x: -2560, y: -360, width: 2560, height: 1440 }],
      "up and to the left": [{ x: -1920, y: -1080, width: 1920, height: 1080 }],
      above: [{ x: 0, y: -1080, width: 1920, height: 1080 }],
      left: [{ x: -1920, y: 0, width: 1920, height: 1080 }],
      "left and above": [{ x: -1920, y: 0, width: 1920, height: 1080 }, { x: 0, y: -1080, width: 1920, height: 1080 }],
      "up-left and above": [{ x: -1920, y: -1080, width: 1920, height: 1080 }, { x: 0, y: -1080, width: 1920, height: 1080 }],
      "up-left and left": [{ x: -1920, y: -1080, width: 1920, height: 1080 }, { x: -1920, y: 0, width: 1920, height: 1080 }],
      right: [{ x: 1920, y: 0, width: 2560, height: 1440 }],
    };
    for (const [name, others] of Object.entries(arrangements)) {
      const displays = [primary, ...others];
      const mark = markBounds(primary, "linux", displays);
      expect(covers(mark, primary), `${name}: ${JSON.stringify(mark)}`).toBe(true);
      const where = displays.find((one) => on(one, mark.x, mark.y));
      expect(where, `${name}: the pixel at ${String(mark.x)},${String(mark.y)} is a person's, on ${JSON.stringify(where)}`).toBeUndefined();
      expect(markBounds(primary, "darwin", displays)).toEqual(primary);
    }
    // Another display drawn, in its own coordinates: one to the right of the primary.
    const second = { x: 1920, y: 0, width: 2560, height: 1440 };
    const mark = markBounds(second, "linux", [primary, second]);
    expect(covers(mark, second)).toBe(true);
    expect([primary, second].some((one) => on(one, mark.x, mark.y)), JSON.stringify(mark)).toBe(false);
    // Displays on all three sides of the corner leave no pixel beside it off them: the one above and left, never the display's own.
    const boxed = markBounds(primary, "linux", [primary, ...arrangements["up-left and above"]!, ...arrangements["left"]!]);
    expect({ x: boxed.x, y: boxed.y }).toEqual({ x: -1, y: -1 });
  });

  /*
   * In two monitors side by side on one X11 output (3840×1080), the mark asked
   * for 1920×1081 at 1920,-1 over the right one was 1920×1080 on its first
   * show, with and without a window manager, so that monitor's bottom row had
   * no border; after it hid, the next show was 1920×1081 (p1c's mark4, L18-7;
   * W5-181). On one monitor to an output, 1280×800, it was 1279×799 at -1,-1
   * at every show, so the display's two right columns and two bottom rows had
   * no border (wave 4's ov48 run, "Electron caps the window"). Chromium fits a
   * window it creates into its display's work area, and on X11 makes a window
   * of a display's own size a pixel smaller each way, so that no window
   * manager takes it for full screen; a later setBounds is not fitted. The
   * stand-in is created as Chromium creates one: fitted, a pixel smaller where
   * that made it the display's size, then moved to where it was asked.
   */
  it("shows the mark first with the bounds asked, though its new window was fitted into the display (W5-181)", async () => {
    type Box = { x: number; y: number; width: number; height: number };
    const created = (asked: Box, display: Box): Box => {
      const width = Math.min(asked.width, display.width);
      const height = Math.min(asked.height, display.height);
      const whole = width === display.width && height === display.height;
      return { x: asked.x, y: asked.y, width: whole ? width - 1 : width, height: whole ? height - 1 : height };
    };
    const output = { x: 0, y: 0, width: 3840, height: 1080 };
    const right = { x: 1920, y: 0, width: 1920, height: 1080 };
    const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
    // As p1c and wave 4 saw them: 1920×1080 at 1920,-1, and 1279×799 at -1,-1.
    expect(created(markBounds(right, "linux", [output], [{ x: 0, y: 0, width: 1920, height: 1080 }, right]), output)).toEqual({ x: 1920, y: -1, width: 1920, height: 1080 });
    expect(created(markBounds({ x: 0, y: 0, width: 1280, height: 800 }, "linux"), { x: 0, y: 0, width: 1280, height: 800 })).toEqual({ x: -1, y: -1, width: 1279, height: 799 });
    for (const [name, display, monitor, monitors] of [
      ["the side layout's right monitor", output, right, [{ x: 0, y: 0, width: 1920, height: 1080 }, right]],
      ["one monitor, one output", { x: 0, y: 0, width: 1280, height: 800 }, { x: 0, y: 0, width: 1280, height: 800 }, []],
    ] as const) {
      const asked = markBounds(monitor, "linux", [display], monitors);
      expect(asked.height > display.height || asked.width > display.width, `${name}: the mark fits its display, so this case checks nothing`).toBe(true);
      let bounds = created(asked, display);
      const calls: string[] = [];
      const window = {
        isDestroyed: () => false,
        isVisible: () => calls.includes("show"),
        loadURL: () => Promise.resolve(),
        showInactive: () => calls.push(`show at ${JSON.stringify(bounds)}`, "show"),
        setIgnoreMouseEvents: (ignore: boolean) => calls.push(`click-through ${String(ignore)}`),
        getBounds: () => bounds,
        setBounds: (to: Box) => {
          calls.push("setBounds");
          bounds = { ...to };
        },
      };
      placeNewMark(window, asked);
      markShower(window)(overlayWords("Claude"), () => undefined);
      await tick();
      expect(calls[calls.indexOf("show") - 1], name).toBe(`show at ${JSON.stringify(asked)}`);
      // W4-48's order holds: click-through once shown.
      expect(calls[calls.indexOf("show") + 1]).toBe("click-through true");
      // A window already where it was asked is not resized: on X11 a resize undoes the click-through (W5-66).
      calls.length = 0;
      placeNewMark(window, asked);
      expect(calls).toEqual([]);
    }
    const creating = main.slice(main.indexOf("overlay = new BrowserWindow({"), main.indexOf("overlayShow ??= markShower(overlay)"));
    expect(creating).toContain("placeNewMark(overlay, placed);");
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

  it("says that words are up each time, and never for words that others replaced before they had loaded (LV-05)", async () => {
    let visible = false;
    const pending: Array<() => void> = [];
    const window: MarkWindow = {
      isDestroyed: () => false,
      isVisible: () => visible,
      loadURL: async () => await new Promise<void>((done) => pending.push(done)),
      showInactive: () => void (visible = true),
      setIgnoreMouseEvents: () => undefined,
    };
    const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
    const show = markShower(window);
    const up: string[] = [];
    show("one", () => undefined, () => up.push("one"));
    show("two", () => undefined, () => up.push("two"));
    pending.shift()!();
    await tick();
    expect(up, "the first words, already replaced").toEqual([]);
    pending.shift()!();
    await tick();
    expect(up).toEqual(["two"]);
    // Already on the screen: a second clip with the same words is told too.
    show("two", () => undefined, () => up.push("again"));
    await tick();
    expect(up).toEqual(["two", "again"]);
  });

  /*
   * Moved while shown, the mark took every click on the monitor it moved to
   * (W5-66; p1's mark rig: the packaged app on Xvfb with xcompmgr and two
   * monitors on one output, with and without openbox). On X11, Electron's
   * handling of a move, a resize or a show, a moment after it, gives the
   * window the whole of itself as its input shape again, undoing the
   * click-through set with it: a re-apply in the same task, or on the event
   * itself, was undone too; one a task after the event held (p1's shapeexp).
   * For the ten seconds the mark stayed, a person's click on that monitor
   * went to the mark, and the agent's was refused.
   */
  it("is made click-through again a task after each move, resize and show on Linux, and only there (W5-66)", () => {
    const listeners = new Map<string, Array<() => void>>();
    const calls: string[] = [];
    const queued: Array<() => void> = [];
    const window: MarkWindowEvents = {
      on: (event, listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
      isDestroyed: () => false,
      setIgnoreMouseEvents: (ignore) => calls.push(`click-through ${String(ignore)}`),
    };
    keepClickThrough(window, "linux", (run) => queued.push(run));
    expect([...listeners.keys()].sort()).toEqual(["move", "resize", "show"]);
    for (const event of ["move", "resize", "show"]) {
      calls.length = 0;
      for (const listener of listeners.get(event) ?? []) listener();
      expect(calls, `not on the ${event} event itself, which Electron undoes`).toEqual([]);
      for (const run of queued.splice(0)) run();
      expect(calls).toEqual(["click-through true"]);
    }
    const elsewhere = new Map<string, Array<() => void>>();
    for (const platform of ["darwin", "win32"] as const) keepClickThrough({ ...window, on: (event, listener) => elsewhere.set(event, [listener]) }, platform);
    expect(elsewhere.size).toBe(0);
    // The app keeps its mark so, from the moment it makes it.
    expect(main).toContain("keepClickThrough(overlay, process.platform)");
  });

  /*
   * A monitor taken away under a mark at the origin only resized it: the
   * re-apply a task after Electron's resize event came before the server's
   * answer, which brings no event of its own, and the mark took every click
   * on the whole screen again (W5-66; p1's mark rig, the up-left layout with
   * RandR's primary flag, both window managers). So the re-apply repeats.
   */
  it("makes the mark click-through again a task later, then at 10, 25, 50 and 250 ms and a second, after each event (W5-66)", () => {
    vi.useFakeTimers();
    try {
      let resized = (): void => undefined;
      let applied = 0;
      keepClickThrough({ on: (event, listener) => (event === "resize" ? (resized = listener) : undefined), isDestroyed: () => false, setIgnoreMouseEvents: () => (applied += 1) }, "linux");
      resized();
      expect(applied).toBe(0);
      const seen: number[] = [];
      let now = 0;
      for (const ms of [0, 10, 25, 50, 250, 1000]) {
        vi.advanceTimersByTime(ms - now);
        now = ms;
        seen.push(applied);
      }
      expect(seen).toEqual([1, 2, 3, 4, 5, 6]);
      expect(CLICK_THROUGH_AGAIN_MS).toEqual([0, 10, 25, 50, 250, 1000]);
    } finally {
      vi.useRealTimers();
    }
  });

  /*
   * The mark is on the display being driven (PA-19; W4-69): an agent driving
   * a second display showed none there, as the mark was always the primary's.
   * The broker's input events carry the point the batch drives, placed on the
   * display; the mark goes to the display that holds it, and stays where it
   * was for a batch of keys alone.
   */
  it("goes to the display that holds the point being driven, and stays there for keys alone (W4-69)", () => {
    const left = { x: 0, y: 0, width: 1920, height: 1080 };
    const right = { x: 1920, y: 0, width: 1280, height: 1024 };
    const displays = [left, right];
    expect(markDisplayFor({ x: 2000, y: 100 }, displays, left)).toEqual(right);
    expect(markDisplayFor({ x: 10, y: 10 }, displays, right)).toEqual(left);
    // Keys alone: where it was; a display that has gone: the first, the primary.
    expect(markDisplayFor(undefined, displays, right)).toEqual(right);
    expect(markDisplayFor(undefined, displays, { x: 5000, y: 0, width: 800, height: 600 })).toEqual(left);
    expect(markDisplayFor(undefined, displays)).toEqual(left);
    // Off every display (a gap between them): the nearest.
    expect(markDisplayFor({ x: 3300, y: 500 }, displays, left)).toEqual(right);
    expect(markDisplayFor({ x: -40, y: 500 }, displays, right)).toEqual(left);
  });

  it("reads the point an input event drives, and nothing else (W4-69)", () => {
    expect(overlayPoint({ kind: "input.starting", by: "Claude Code", point: { x: 2000, y: 40 }, at: "2026-10-30T12:00:00.000Z" })).toEqual({ x: 2000, y: 40 });
    expect(overlayPoint({ kind: "input.dispatched", point: { x: 1.5, y: -3 } })).toEqual({ x: 1.5, y: -3 });
    expect(overlayPoint({ kind: "input.starting", at: "2026-10-30T12:00:00.000Z" })).toBeUndefined();
    expect(overlayPoint({ kind: "input.starting", point: { x: "1", y: 2 } })).toBeUndefined();
    expect(overlayPoint({ kind: "input.starting", point: { x: Number.NaN, y: 2 } })).toBeUndefined();
    expect(overlayPoint({ kind: "access.changed", point: { x: 1, y: 2 } })).toBeUndefined();
    // The app moves its mark there as each comes, and no longer always to the primary display.
    expect(main).toContain("markDisplayFor(");
    expect(main).toContain("overlayPoint(event)");
    expect(main).not.toContain("markBounds(screen.getPrimaryDisplay().bounds");
  });

  /*
   * On X11 Electron's displays are RandR outputs, and the driver's are RandR
   * 1.5 monitors: with two monitors on one output (`xrandr --setmonitor`, an
   * ultrawide split), Electron saw one display, so the mark covered both
   * monitors whichever one was driven, and its banner straddled the seam (p1,
   * colima, p1/out/mark/root-side-openbox.png; W5-60). The broker's events
   * carry the bounds of the monitor the point is on, as the driver knows it;
   * the mark covers that monitor, and Electron's display only when none came.
   */
  it("covers the driver's monitor the point is on, not the whole output that holds two (W5-60)", () => {
    type Box = { x: number; y: number; width: number; height: number };
    const on = (box: Box, x: number, y: number): boolean => x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;
    const output = { x: 0, y: 0, width: 3840, height: 1080 };
    const left = { x: 0, y: 0, width: 1920, height: 1080 };
    const right = { x: 1920, y: 0, width: 1920, height: 1080 };
    const starting = { kind: "input.starting", by: "Claude Code", point: { x: 2500, y: 40 }, monitor: right, at: "2026-11-01T12:00:00.000Z" };
    expect(overlayMonitor(starting)).toEqual(right);
    const drawn = markDisplayFor(overlayPoint(starting), [output], left, overlayMonitor(starting));
    expect(drawn).toEqual(right);
    // The window over it, by W4-114's corner rule against the screen's outputs: its one input pixel on no display.
    const mark = markBounds(drawn!, "linux", [output]);
    expect(mark.x >= right.x - 1 && mark.x + mark.width === right.x + right.width && mark.y + mark.height === right.y + right.height, JSON.stringify(mark)).toBe(true);
    expect(on(output, mark.x, mark.y), `the pixel at ${String(mark.x)},${String(mark.y)} is a person's`).toBe(false);
    // Its banner is centred on the window, so on the right monitor, away from the seam.
    const banner = mark.x + mark.width / 2;
    expect(banner > right.x + 300 && banner < right.x + right.width - 300, String(banner)).toBe(true);
    // And to the left monitor when the agent drives there.
    expect(markDisplayFor({ x: 100, y: 40 }, [output], right, left)).toEqual(left);
    expect(markBounds(left, "linux", [output])).toEqual({ x: -1, y: -1, width: 1921, height: 1081 });
    // Keys alone: the monitor it is on, while that is still on the screen.
    expect(markDisplayFor(undefined, [output], right)).toEqual(right);
    // No monitor from the driver (an older broker): Electron's display, the whole output, as before.
    expect(markDisplayFor({ x: 2500, y: 40 }, [output], left, overlayMonitor({ kind: "input.starting", point: { x: 2500, y: 40 } }))).toEqual(output);
    // Bounds that are not on Electron's screen (units that do not match): Electron's display that holds the point.
    expect(markDisplayFor({ x: 2500, y: 40 }, [output], left, { x: 7680, y: 0, width: 1920, height: 1080 })).toEqual(output);
    // A tiled display, one monitor over two outputs: the monitor, across both.
    const tiled = { x: 0, y: 0, width: 5120, height: 2880 };
    expect(markDisplayFor({ x: 4000, y: 40 }, [{ x: 0, y: 0, width: 2560, height: 2880 }, { x: 2560, y: 0, width: 2560, height: 2880 }], undefined, tiled)).toEqual(tiled);
    // The main process places it so, from each event.
    expect(main).toContain("overlayMonitor(event)");
  });

  /*
   * W4-114's corner put the mark's one input pixel above and left of the
   * monitor, off every display, and the window one column wider to its left.
   * With a monitor or display beside it on the left, that column was on it:
   * the mark's border drawn down the other monitor's edge, beside the one
   * driven (c16, from W5-60's split output). Of the corners off every
   * display, the mark takes one whose extra row and column are off them too.
   */
  it("draws nothing of the mark on a monitor beside the one driven, where a corner allows (W5-167)", () => {
    const output = { x: 0, y: 0, width: 3840, height: 1080 };
    const left = { x: 0, y: 0, width: 1920, height: 1080 };
    const right = { x: 1920, y: 0, width: 1920, height: 1080 };
    // The right half of a split output: the pixel above, not above and left, which was over the left half's last column.
    expect(markBounds(right, "linux", [output])).toEqual({ x: 1920, y: -1, width: 1920, height: 1081 });
    expect(markBounds(left, "linux", [output])).toEqual({ x: -1, y: -1, width: 1921, height: 1081 });
    // Two outputs, one to the left (W4-114's arrangement): the same.
    expect(markBounds(left, "linux", [left, { x: -1920, y: 0, width: 1920, height: 1080 }])).toEqual({ x: 0, y: -1, width: 1920, height: 1081 });
    // One above: the pixel to the left, and no row of the mark on the one above.
    expect(markBounds(left, "linux", [left, { x: 0, y: -1080, width: 1920, height: 1080 }])).toEqual({ x: -1, y: 0, width: 1921, height: 1080 });
    // Displays on all three sides: no corner is clear, and W4-114's choice stands.
    expect(markBounds(left, "linux", [left, { x: -1920, y: -1080, width: 1920, height: 1080 }, { x: 0, y: -1080, width: 1920, height: 1080 }, { x: -1920, y: 0, width: 1920, height: 1080 }])).toEqual({ x: -1, y: -1, width: 1921, height: 1081 });
  });

  it("reads a monitor's bounds from an input event, and nothing else (W5-60)", () => {
    expect(overlayMonitor({ kind: "input.dispatched", point: { x: 1, y: 2 }, monitor: { x: -1920, y: 0, width: 1920, height: 1080 } })).toEqual({ x: -1920, y: 0, width: 1920, height: 1080 });
    expect(overlayMonitor({ kind: "input.starting", monitor: { x: 0, y: 0, width: 0, height: 1080 } })).toBeUndefined();
    expect(overlayMonitor({ kind: "input.starting", monitor: { x: 0, y: 0, width: "1920", height: 1080 } })).toBeUndefined();
    expect(overlayMonitor({ kind: "input.starting", monitor: { x: Number.NaN, y: 0, width: 1920, height: 1080 } })).toBeUndefined();
    expect(overlayMonitor({ kind: "input.starting", monitor: null })).toBeUndefined();
    expect(overlayMonitor({ kind: "access.changed", monitor: { x: 0, y: 0, width: 1920, height: 1080 } })).toBeUndefined();
  });

  /*
   * W4-114's corner was chosen against Electron's displays, which on X11 are
   * outputs. With two RandR 1.5 monitors on one output, one up and to the
   * left of the other (p1upleft at 0,0, p1primary at 1920,1080, on one
   * 3840×2160 output), every pixel round p1primary's corner is on that one
   * output, so the mark took W4-114's fallback, 1919,1079: its input pixel,
   * and a pixel of its border, on p1upleft's bottom-right corner, where a
   * click reached the mark (p1, mark-upleft-*.jsonl; W5-67). The broker's
   * events carry the driver's monitors, and the corner is chosen so the input
   * pixel and the border are on none of them.
   */
  it("keeps the mark's input pixel and its border off every monitor of the driver's, not only off Electron's displays (W5-67)", () => {
    type Box = { x: number; y: number; width: number; height: number };
    const on = (box: Box, x: number, y: number): boolean => x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;
    const meets = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    const output = { x: 0, y: 0, width: 3840, height: 2160 };
    const upleft = { x: 0, y: 0, width: 1920, height: 1080 };
    const primary = { x: 1920, y: 1080, width: 1920, height: 1080 };
    const starting = { kind: "input.starting", by: "Claude Code", point: { x: 2500, y: 1500 }, monitor: primary, monitors: [upleft, primary], at: "2026-11-01T12:00:00.000Z" };
    expect(overlayMonitors(starting)).toEqual([upleft, primary]);
    const drawn = markDisplayFor(overlayPoint(starting), [output], undefined, overlayMonitor(starting));
    expect(drawn).toEqual(primary);
    const mark = markBounds(drawn!, "linux", [output], overlayMonitors(starting));
    expect(mark.x + mark.width === primary.x + primary.width && mark.y + mark.height === primary.y + primary.height && mark.x <= primary.x && mark.y <= primary.y, JSON.stringify(mark)).toBe(true);
    expect(on(upleft, mark.x, mark.y), `the input pixel at ${String(mark.x)},${String(mark.y)} is on p1upleft`).toBe(false);
    expect(meets(mark, upleft), `the mark ${JSON.stringify(mark)} draws on p1upleft`).toBe(false);
    expect(mark).toEqual({ x: 1920, y: 1079, width: 1920, height: 1081 });
    // Driving p1upleft: its corner is off the output, as it was.
    expect(markBounds(upleft, "linux", [output], [upleft, primary])).toEqual({ x: -1, y: -1, width: 1921, height: 1081 });
    // Side by side on one output (p1's other layout), the driver's monitors choose as Electron's output did.
    const left = { x: 0, y: 0, width: 1920, height: 1080 };
    const right = { x: 1920, y: 0, width: 1920, height: 1080 };
    const wide = { x: 0, y: 0, width: 3840, height: 1080 };
    expect(markBounds(right, "linux", [wide], [left, right])).toEqual(markBounds(right, "linux", [wide]));
    expect(markBounds(left, "linux", [wide], [left, right])).toEqual(markBounds(left, "linux", [wide]));
    // Of two corners off the driver's monitors, the one off Electron's displays too.
    expect(markBounds(left, "linux", [left, { x: -1920, y: 0, width: 1920, height: 1080 }], [left])).toEqual({ x: 0, y: -1, width: 1920, height: 1081 });
    // No list (an older broker): W4-114's corner against Electron's displays, as before.
    expect(markBounds(primary, "linux", [output])).toEqual({ x: 1919, y: 1079, width: 1921, height: 1081 });
    expect(markBounds(primary, "linux", [output], [])).toEqual({ x: 1919, y: 1079, width: 1921, height: 1081 });
    // Elsewhere the mark is the display.
    expect(markBounds(primary, "darwin", [output], [upleft, primary])).toEqual(primary);
    // The main process places it so, from each event's monitors.
    expect(main).toContain("overlayMonitors(event)");
  });

  it("reads the driver's monitors from an input event, and leaves out what is not one (W5-67)", () => {
    const left = { x: -1920, y: 0, width: 1920, height: 1080 };
    const right = { x: 0, y: 0, width: 1920, height: 1080 };
    expect(overlayMonitors({ kind: "input.dispatched", monitors: [left, right] })).toEqual([left, right]);
    expect(overlayMonitors({ kind: "input.starting", monitors: [left, { x: 0, y: 0, width: 0, height: 1080 }, { x: "0", y: 0, width: 1920, height: 1080 }, null, right] })).toEqual([left, right]);
    expect(overlayMonitors({ kind: "input.starting", monitors: [] })).toBeUndefined();
    expect(overlayMonitors({ kind: "input.starting", monitors: [{ x: Number.NaN, y: 0, width: 1920, height: 1080 }] })).toBeUndefined();
    expect(overlayMonitors({ kind: "input.starting", monitors: left })).toBeUndefined();
    expect(overlayMonitors({ kind: "input.starting" })).toBeUndefined();
    expect(overlayMonitors({ kind: "access.changed", monitors: [left, right] })).toBeUndefined();
  });

  /*
   * The driver's units are the window system's: X11's pixels, Windows'
   * physical pixels, macOS's points. Electron places windows in DIPs, which
   * are macOS's points, and elsewhere the pixels over the display's scale.
   */
  it("puts a monitor's bounds in Electron's units: as they are on macOS, over the display's scale elsewhere (W5-60)", () => {
    const right = { x: 1920, y: 0, width: 1920, height: 1080 };
    const half = (point: { x: number; y: number }): { x: number; y: number } => ({ x: point.x / 2, y: point.y / 2 });
    expect(monitorInDips(right, "linux", half, () => 2)).toEqual({ x: 960, y: 0, width: 960, height: 540 });
    expect(monitorInDips(right, "win32", half, () => 2)).toEqual({ x: 960, y: 0, width: 960, height: 540 });
    expect(monitorInDips(right, "linux", (point) => point, () => 1)).toEqual(right);
    expect(monitorInDips(right, "darwin", half, () => 2)).toEqual(right);
  });
});

/*
 * W4-108 (the owner's acceptance, wave 5): the mark read "Unattributed command
 * line is using this screen. ⌃⌥⇧⎋ stops it.": the principal kind's internal
 * name, and at the mark's 14 px ⎋ read as a circular arrow in the guest's VNC
 * frame. A program Yam cannot attribute is "An unnamed program", as on the
 * chip, in Access and in the watch; the chord ends in a word.
 */
describe("the mark names a program Yam cannot attribute, and the chord, in words a person reads (W4-108)", () => {
  it("says an unnamed program, never the kind's name", () => {
    const who = overlayAgent({ kind: "input.starting", by: "An unnamed program · command line · pid 4164" });
    expect(who).toBe("An unnamed program");
    const words = overlayWords(who!);
    expect(words).toMatch(/^An unnamed program is using this screen\. .+ stops it\.$/);
    expect(words).not.toMatch(/unattributed/i);
  });

  it("names the chord's last key in a word, on every platform", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) {
      const chord = markChord(platform);
      expect(chord, platform).not.toContain("⎋");
      expect(chord, platform).toMatch(/Esc(ape)?$/);
    }
    expect(markChord("linux")).toBe("Ctrl+Alt+Shift+Esc");
    expect(overlayWords("Claude")).toContain(`${markChord(process.platform)} stops it.`);
  });
});

/*
 * The mark said the chord in the menus' glyphs, "⌃⌥⇧ Esc", while the app's
 * Access, the cockpit and the watch say "Control-Option-Shift-Escape" (W5-152:
 * at a small size the glyphs read "^⌥⇧⊘"). One chord, one way of saying it,
 * wherever a person reads it (W5-272).
 */
describe("the mark says the stop chord in the words Access says it (W5-272)", () => {
  it("draws stopKeysShown's words on every platform, with no modifier glyphs", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) {
      expect(markChord(platform), platform).toBe(stopKeysShown(platform));
      expect(markChord(platform), platform).not.toMatch(/[⌃⌥⇧⌘]/);
    }
    expect(markChord("darwin")).toBe("Control-Option-Shift-Escape");
    expect(overlayWords("Claude")).toBe(`Claude is using this screen. ${stopKeysShown(process.platform)} stops it.`);
  });
});

describe("the mark promises the chip's Stop only while a chip is on the screen (W5-1416)", () => {
  const shown = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false };
  const minimised = { ...shown, isMinimized: () => true };
  const hidden = { ...shown, isVisible: () => false };
  const gone = { ...shown, isDestroyed: () => true };
  it("finds a chip in Yam's window or the small one, shown and not minimised", () => {
    expect(chipOnScreen([shown, undefined])).toBe(true);
    expect(chipOnScreen([minimised, shown])).toBe(true);
    expect(chipOnScreen([minimised, undefined])).toBe(false);
    expect(chipOnScreen([hidden, gone])).toBe(false);
    expect(chipOnScreen([undefined, undefined])).toBe(false);
  });
  it("says how to stop it where no chip is shown and the stop keys are not Yam's", () => {
    const words = overlayWords("Claude", undefined, false, false);
    expect(words).not.toContain("chip");
    expect(words).toBe("Claude is using this screen. Open Yam and press Stop to stop it.");
    expect(overlayWords("Codex", "program", false, false)).toMatch(/left alone\. Open Yam and press Stop to stop it\.$/);
    expect(findings(words)).toEqual([]);
    // With a chip shown, or the keys Yam's, the words are as they were.
    expect(overlayWords("Claude", undefined, false, true)).toBe("Claude is using this screen. Stop on the chip stops it.");
    expect(overlayWords("Claude", undefined, true, false)).toBe(`Claude is using this screen. ${markChord(process.platform)} stops it.`);
  });
  it("is asked of Yam's window and the small one each time the mark is drawn", () => {
    expect(main).toMatch(/markLines\(live, inputMarked, keysYams, chipOnScreen\(\[window_, small\]\)\)/);
  });
});

describe("the sign while an agent watches (live view, LV-05)", () => {
  const starting = (clip: string, extra: Record<string, unknown> = {}) => ({ kind: "live.starting", clip, display: 1, seconds: 3, by: "Claude Code (MCP) · ~/proj", agent: "a_1", paired: true, applications: ["TextEdit"], ...extra });
  const ended = (clip: string, extra: Record<string, unknown> = {}) => ({ ...starting(clip, extra), kind: "live.ended", watched: true, ...extra });
  const T0 = Date.parse("2026-12-29T12:00:00Z");
  const chord = markChord(process.platform);

  it("says who is watching what and how to stop it, and for five seconds after, in the past, with nothing to stop", () => {
    let now = T0;
    const live = liveTracker(() => now);
    expect(live.see(starting("c1"))).toBe(true);
    expect(markLines(live.says(), undefined)).toEqual([`Claude Code is watching TextEdit. ${chord} stops it.`]);
    expect(live.says()?.display).toBe(1);
    expect(live.see(ended("c1"))).toBe(true);
    expect(markLines(live.says(), undefined)).toEqual(["Claude Code watched TextEdit."]);
    expect(live.says()?.display).toBeUndefined();
    now += LIVE_SAID_AFTER_MS - 1;
    expect(live.says()?.recheckAt).toBe(T0 + LIVE_SAID_AFTER_MS);
    now += 1;
    expect(live.says()).toBeUndefined();
    expect(markLines(live.says(), undefined)).toEqual([]);
  });
  it("never repeats what an unpaired agent calls itself", () => {
    const live = liveTracker(() => T0);
    live.see(starting("c1", { paired: false, by: "Yam (MCP) · ~/proj" }));
    expect(markLines(live.says(), undefined)[0]).toMatch(/^An agent \(not paired\) is watching TextEdit\. /);
  });
  it("has a line for each of three clips and counts the rest, and the input's own line beside them", () => {
    const live = liveTracker(() => T0);
    for (const clip of ["c1", "c2", "c3", "c4", "c5"]) live.see(starting(clip));
    const lines = markLines(live.says(), { agent: "Claude Code" });
    expect(lines).toHaveLength(6);
    expect(lines.slice(3)).toEqual(["And 2 more.", "Claude Code is using this screen.", `${chord} stops it.`]);
  });
  it("names several applications, and cuts a name that would fill the screen", () => {
    const live = liveTracker(() => T0);
    live.see(starting("c1", { applications: ["TextEdit", "Notes", "x".repeat(200)] }));
    const [line] = live.says()!.lines;
    expect(line).toMatch(/^Claude Code is watching TextEdit, Notes and x{39}…\.$/);
    for (const said of [line!, ...markLines(live.says(), undefined)]) expect(findings(said.replace(/x+…/, "Maps"))).toEqual([]);
  });
  it("says nothing of a clip that captured nothing, and stops saying one is running at a stop, or when its broker went silent", () => {
    let now = T0;
    const live = liveTracker(() => now);
    live.see(starting("c1"));
    live.see(ended("c1", { watched: false }));
    expect(live.says()).toBeUndefined();
    live.see(starting("c2"));
    expect(live.see({ kind: "access.stopped" })).toBe(true);
    expect(live.running()).toEqual([]);
    live.see(starting("c3"));
    now += 3_000 + LIVE_OVERDUE_MS;
    expect(live.running()).toEqual([]);
    expect(live.see({ kind: "input.starting", by: "Claude" })).toBe(false);
  });
  it("draws each line on its own, as text", () => {
    const page = overlayPage("a <b> is watching.\nStop it.");
    expect(page).toContain("a &#60;b&#62; is watching.<br>Stop it.");
  });
  it("gives the window's number as the system has it, and nothing for what is no window", () => {
    expect(markWindowId("window:4711:0")).toBe(4711);
    for (const other of ["screen:1:0", "window:0:0", "window:x:0", ""]) expect(markWindowId(other), other).toBeUndefined();
  });
});
