/**
 * A drag a batch builds from its own events — the left button down on a
 * draggable element, moves onto a drop zone, a wait, the button up — let go
 * of when the batch is abandoned with the button still down (design §8,
 * "never stuck"; §12.1, "a refusal never becomes a drop"; scenario 10, "the
 * drag drops nothing"; W3B-68). Not the helper hung: its release-only
 * replacement (§8) knows nothing of where the button went down. And a
 * pointer event right after a drag, while Chromium still holds the pointer
 * from its own release (W3B-65).
 *
 * The target is an HTML5 drag and drop in a headed Chromium: its own X
 * client, with its own drag loop, so what the page records — a trusted drop,
 * where the drag ended — is the toolkit's word, not the helper's. Beside it,
 * the X server's: `xinput test-xi2 --root` for the order of the raw key and
 * button events (Escape before the button's release), `xdotool
 * getmouselocation` for where the pointer was let go, and `xinput
 * query-state` for what is still down. Chromium and xinput stay connected
 * through every case, so an XTEST press nobody releases stays down (W3A-29).
 *
 * The scenarios checker found the stop chord and the agent's host killed
 * mid-drag each released the button where the pointer was, over the drop
 * zone, and the page recorded a trusted drop there: `drag()` went back and
 * pressed Escape, a batch's own down, move and up did not.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { X11Driver, releaseLeftPressed } from "../../src/drivers/x11.js";
import type { DriverEvent } from "../../src/driver.js";
import { pointerGrabbed, serverPressed, x11Here, xEnv } from "./bench.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const here = x11Here();
const display = here.display ?? ":99";
const REPORT = process.env["YAM_X11_REPORT"];
const note = (line: string): void => {
  if (REPORT !== undefined) writeFileSync(REPORT, `${line}\n`, { flag: "a" });
};
const ALL = { all: true };
const GUARD = { view: ALL, pointer: ALL, keyboard: ALL, excluded: {} };
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const load = (): string => {
  try {
    return readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
  } catch {
    return "?";
  }
};

/** What a helper's own note in a state names pressed, read as releaseLeftPressed reads it; nothing when there is none. */
const notedNames = (state: string, pid: number): string[] => {
  try {
    return (JSON.parse(readFileSync(join(state, "x11-pressed", `${String(pid)}.json`), "utf8")) as { names?: string[] }).names ?? [];
  } catch {
    return [];
  }
};
/** A process's state by /proc ("R", "S", "Z" …), or "gone". Killed, it runs on until it is scheduled to exit. */
const procState = (pid: number): string => {
  try {
    const text = readFileSync(`/proc/${String(pid)}/stat`, "utf8");
    return text.slice(text.lastIndexOf(")") + 2).split(" ")[0] ?? "?";
  } catch {
    return "gone";
  }
};

interface Seen {
  type: string;
  target: string;
  x: number;
  y: number;
  trusted: boolean;
}

const PAGE = `<!doctype html><body style="margin:0">
<div id="src" draggable="true" style="position:absolute;left:60px;top:120px;width:220px;height:160px;background:#36c;color:#fff">drag me</div>
<div id="dst" style="position:absolute;left:560px;top:120px;width:300px;height:240px;background:#c63">drop here</div>
<button id="after" style="position:absolute;left:60px;top:420px;width:200px;height:60px">after</button>
<div id="slow" style="position:absolute;left:560px;top:420px;width:300px;height:200px;background:#963">slow to answer</div>
<script>
globalThis.seen = [];
const rec = (e) => seen.push({ type: e.type, target: e.target.id, x: e.screenX, y: e.screenY, trusted: e.isTrusted });
src.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", "a file"); rec(e); });
src.addEventListener("dragend", rec);
dst.addEventListener("dragenter", (e) => { e.preventDefault(); rec(e); });
dst.addEventListener("dragover", (e) => e.preventDefault());
dst.addEventListener("drop", (e) => { e.preventDefault(); rec(e); });
after.addEventListener("click", rec);
after.addEventListener("wheel", rec, { passive: true });
// A drop zone whose page is busy as the drag comes in: its first dragover answers 120 ms late, as a loaded renderer's
// does (W5-417). The drag's source is told whether the zone takes the drop only once that answer is in.
let slowFirst = true;
slow.addEventListener("dragenter", (e) => { e.preventDefault(); slowFirst = true; rec(e); });
slow.addEventListener("dragover", (e) => { e.preventDefault(); if (slowFirst) { slowFirst = false; const t = performance.now(); while (performance.now() - t < 120); } });
slow.addEventListener("drop", (e) => { e.preventDefault(); rec(e); });
// A drag the page builds from mouse events, as list and canvas libraries do: the left button down on #src, and where it comes up.
let held = false;
document.addEventListener("mousedown", (e) => { if (e.button === 0 && e.target.id === "src") held = true; });
document.addEventListener("mouseup", (e) => { if (e.button === 0 && held) { held = false; seen.push({ type: "mouse-drop", target: e.target.id, x: e.screenX, y: e.screenY, trusted: e.isTrusted }); } });
document.addEventListener("mousemove", (e) => { globalThis.offset = { x: e.screenX - e.clientX, y: e.screenY - e.clientY }; });
</script></body>`;

/** The X server's raw key and button events, in its order, from a client of no part of Yam's. */
class RawEvents {
  readonly events: Array<{ type: string; detail: number }> = [];
  private constructor(private readonly child: ChildProcess) {
    let type: string | undefined;
    createInterface({ input: child.stdout! }).on("line", (line) => {
      const head = /^EVENT type \d+ \((\w+)\)/.exec(line);
      if (head !== null) {
        type = head[1];
        return;
      }
      const detail = /^\s+detail: (\d+)/.exec(line);
      if (detail !== null && type !== undefined && /^Raw(Key|Button)(Press|Release)$/.test(type)) {
        this.events.push({ type, detail: Number(detail[1]) });
        type = undefined;
      }
    });
  }
  static async start(): Promise<RawEvents> {
    // Line-buffered: xinput writes to a pipe in blocks otherwise.
    const child = spawn("stdbuf", ["-oL", "xinput", "test-xi2", "--root"], { env: xEnv(display), stdio: ["ignore", "pipe", "ignore"] });
    const raw = new RawEvents(child);
    await sleep(500);
    return raw;
  }
  clear(): void {
    this.events.length = 0;
  }
  end(): void {
    this.child.kill("SIGKILL");
  }
}

/** Where the pointer is, by the X server's word. */
const pointerNow = (): { x: number; y: number } => {
  const out = spawnSync("xdotool", ["getmouselocation", "--shell"], { encoding: "utf8", env: xEnv(display) }).stdout ?? "";
  return { x: Number(/X=(\d+)/.exec(out)?.[1]), y: Number(/Y=(\d+)/.exec(out)?.[1]) };
};
const ESCAPE = Number(/keycode\s+(\d+) = Escape/.exec(spawnSync("xmodmap", ["-pke"], { encoding: "utf8", env: xEnv(display) }).stdout ?? "")?.[1] ?? 9);

/* eslint-disable @typescript-eslint/no-explicit-any */
let browser: any;
let page: any;
let raw: RawEvents;
let src = { x: 0, y: 0 };
let dst = { x: 0, y: 0 };
let after = { x: 0, y: 0 };
let slow = { x: 0, y: 0 };
const states: string[] = [];

const chromiumHere = (): boolean => {
  if (!here.ready) return false;
  try {
    return spawnSync("node", ["-e", "require('playwright').chromium.executablePath()"], { encoding: "utf8" }).status === 0;
  } catch {
    return false;
  }
};

const seen = async (): Promise<Seen[]> => (await page.evaluate(() => (globalThis as any).seen)) as Seen[];
const clearSeen = async (): Promise<void> => void (await page.evaluate(() => ((globalThis as any).seen = [])));
/** The page back at its top, where its elements were measured (W5-711): a scroll moves them from under those points. */
const toTop = async (): Promise<void> => {
  await page.evaluate(() => (globalThis as any).scrollTo(0, 0));
  await waitFor("the page at its top", async () => (await page.evaluate(() => (globalThis as any).scrollY)) === 0, 2_000);
};
async function waitFor(what: string, test: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (!(await test())) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}
/*
 * Before each case and each round: what the last one left of Chromium's drag loop or menu is over (W5-1249). Under
 * concurrent load Chromium let go of its pointer grab more than 500 ms after a drag ended, and the next case's first
 * event was refused HELD_BY_ANOTHER_PROGRAM (4 of 25 once, each the first event of its case). So the wait is on the
 * condition itself, no other client holding the pointer, as the helper judges it; 500 ms stays its floor.
 */
async function settled(): Promise<void> {
  await sleep(500);
  try {
    await waitFor("no other client holding the pointer", () => !pointerGrabbed(display), 15_000);
  } catch (error) {
    // What holds it, said (W5-1402): Chromium's drag loop shows as a dragstart with no dragend.
    throw new Error(`${String(error)}; the page saw ${JSON.stringify(await seen().catch(() => "nothing it could say"))}; down ${JSON.stringify(serverPressed(display))}; load ${load()}`);
  }
}
/*
 * A drag Chromium begins after the button it began with was let go (W5-1402, W5-1490). Chromium's page starts a drag
 * on a move with the button down, and its browser process enters the drag loop, which takes the pointer and keyboard,
 * only once that word comes back from the page. Under load (32 busy shells, no WM) it came after the helper's Escape
 * and release: the page had a dragstart and no dragend, nothing was down, and the loop held the pointer until an
 * Escape (shown: settled() timed out 15 s, a later Escape let go at once), so the next four cases' first events were
 * refused. The helper let go as it should (nothing down, no drop); what is left is Chromium's, ended here as a person
 * would, with Escape, and said. Answers whether it had to.
 */
async function endLateDrag(name: string): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < 3_000) {
    if (!pointerGrabbed(display)) return false;
    await sleep(50);
  }
  const got = await seen();
  if (!(got.some((one) => one.type === "dragstart") && !got.some((one) => one.type === "dragend"))) return false;
  spawnSync("xdotool", ["key", "Escape"], { env: xEnv(display) });
  await waitFor("Chromium's late drag loop to end on Escape", () => !pointerGrabbed(display), 5_000);
  note(`late drag ${name}\tChromium's drag loop began after the release and held the pointer 3 s on; ended with Escape (W5-1490); page ${JSON.stringify(got)}; load ${load()}`);
  return true;
}
const newState = (): string => {
  const state = mkdtempSync(join(tmpdir(), "yam-x11-drop-"));
  states.push(state);
  return state;
};

/** The left button down on the draggable element, the pointer onto the drop zone, and there a long wait before the release. */
const heldDrag = (holdMs: number): DriverEvent[] => {
  const events: DriverEvent[] = [{ type: "down", button: "left", at: src }];
  for (let i = 1; i <= 6; i += 1) events.push({ type: "move", at: { x: src.x + i * 12, y: src.y } }, { type: "wait", durationMs: 40 });
  events.push({ type: "move", at: { x: dst.x - 30, y: dst.y } }, { type: "wait", durationMs: 100 }, { type: "move", at: dst }, { type: "wait", durationMs: holdMs }, { type: "up", button: "left", at: dst });
  return events;
};

/** What a case is judged by, once the drag has ended. */
async function judged(name: string, options: { escape: boolean }): Promise<void> {
  await waitFor("the drag to end", async () => (await seen()).some((one) => one.type === "dragend"), 5_000).catch(() => undefined);
  await sleep(300);
  const got = await seen();
  const drops = got.filter((one) => one.type === "drop");
  const ended = got.find((one) => one.type === "dragend");
  const pointer = pointerNow();
  const pressed = serverPressed(display);
  const release = raw.events.findIndex((one) => one.type === "RawButtonRelease" && one.detail === 1);
  const escape = raw.events.findIndex((one) => one.type === "RawKeyPress" && one.detail === ESCAPE);
  note(`drop ${name}\tpage ${JSON.stringify(got)}; pointer ${JSON.stringify(pointer)} (origin ${JSON.stringify(src)}); raw ${JSON.stringify(raw.events)}; down ${JSON.stringify(pressed)}; load ${load()}`);
  expect(got.some((one) => one.type === "dragenter"), `${name}: the drag reached the drop zone before it was abandoned`).toBe(true);
  expect(drops, `${name}: the page received no drop`).toEqual([]);
  expect(Math.abs((ended?.x ?? -1) - src.x) <= 2 && Math.abs((ended?.y ?? -1) - src.y) <= 2, `${name}: the drag ended at its origin ${JSON.stringify(src)}, not at ${JSON.stringify(ended)}`).toBe(true);
  expect(pointer, `${name}: the pointer was let go at the origin`).toEqual(src);
  expect(release, `${name}: the server saw button 1 released`).toBeGreaterThanOrEqual(0);
  if (options.escape) expect(escape >= 0 && escape < release, `${name}: Escape before the release (${JSON.stringify(raw.events)})`).toBe(true);
  expect(pressed, `${name}: nothing is left down`).toEqual({ keys: [], buttons: [] });
}

describe.skipIf(!chromiumHere())(`drags on a headed Chromium${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  beforeAll(async () => {
    const { chromium } = (await import("playwright")) as { chromium: { launch(options: Record<string, unknown>): Promise<any> } };
    browser = await chromium.launch({ headless: false, env: { ...process.env, DISPLAY: display }, args: ["--window-position=0,0", "--window-size=1000,700", "--force-device-scale-factor=1"] });
    page = await browser.newPage({ viewport: null });
    await page.setContent(PAGE);
    raw = await RawEvents.start();
    // Where the page is on the screen: a move it receives says so. On a busy runner, headed Chromium can take seconds
    // to map its window and start taking input. A fixed count of tries (20 × 100 ms) ran out before that once, left
    // `offset` undefined and crashed below on `offset.x`. So the wait is on the condition itself: the page has
    // seen a move. Each try moves to a new spot, so it is a real motion, until the hook's own budget runs low.
    const probe = new X11Driver({ display });
    let tries = 0;
    try {
      await page.waitForFunction(() => (globalThis as any).document.visibilityState === "visible", undefined, { timeout: 60_000 });
      await waitFor("the page to see the pointer move", async () => {
        tries += 1;
        await probe.run({ events: [{ type: "move", at: { x: 400 + (tries % 2 === 0 ? 0 : 40), y: 400 + (tries % 40) } }], guard: GUARD });
        await sleep(100);
        return (await page.evaluate(() => (globalThis as any).offset)) !== undefined;
      }, 90_000);
    } finally {
      await probe.close();
    }
    const offset = (await page.evaluate(() => (globalThis as any).offset)) as { x: number; y: number };
    note(`drop page\tthe page saw the pointer after ${tries} move(s); load ${load()}`);
    const centre = async (id: string): Promise<{ x: number; y: number }> => {
      const box = (await page.locator(`#${id}`).boundingBox()) as { x: number; y: number; width: number; height: number };
      return { x: Math.round(offset.x + box.x + box.width / 2), y: Math.round(offset.y + box.y + box.height / 2) };
    };
    [src, dst, after, slow] = [await centre("src"), await centre("dst"), await centre("after"), await centre("slow")];
    note(`drop page\tthe page's top-left at ${JSON.stringify(offset)}; source ${JSON.stringify(src)}, drop zone ${JSON.stringify(dst)}, button ${JSON.stringify(after)}`);
  }, 180_000);

  afterAll(async () => {
    raw?.end();
    await browser?.close();
    for (const state of states) rmSync(state, { recursive: true, force: true });
  });

  describe("a drag a batch builds, abandoned with the button down, drops nothing (W3B-68)", () => {
    /** One case: a driver of its own, the held drag running, and `interrupt` once the drag is over the drop zone. */
    async function abandoned(name: string, interrupt: (driver: X11Driver) => Promise<void> | void, options: { grabStop?: boolean } = {}): Promise<Awaited<ReturnType<X11Driver["run"]>>> {
      await settled();
      await clearSeen();
      raw.clear();
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        await driver.start();
        if (options.grabStop === true) expect(await driver.grabStop(() => undefined)).toEqual({ registered: true });
        const running = driver.run({ events: heldDrag(6_000), guard: GUARD });
        await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
        await sleep(300);
        await interrupt(driver);
        const outcomes = await running;
        note(`drop ${name}\toutcomes ${JSON.stringify(outcomes.filter((one) => one.status !== "succeeded" && one.status !== "not-run"))}`);
        return outcomes;
      } finally {
        await driver.close();
      }
    }

    it("the stop, as every trigger signals a helper (SIGUSR2): back to the origin, Escape, then the release there", async () => {
      const outcomes = await abandoned("stop by signal", (driver) => void process.kill(driver.pid!, "SIGUSR2"));
      expect(outcomes.find((one) => one.status === "refused")).toMatchObject({ code: "ACCESS_STOPPED" });
      await judged("stop by signal", { escape: true });
    }, 60_000);

    it("the person's stop chord: no drop, the release at the origin", async () => {
      const outcomes = await abandoned("stop chord", () => void spawnSync("xdotool", ["key", "ctrl+alt+shift+Escape"], { env: xEnv(display) }), { grabStop: true });
      expect(outcomes.find((one) => one.status === "refused")).toMatchObject({ code: "ACCESS_STOPPED" });
      // The person's own Escape is in the chord, so the order of the helper's says nothing here.
      await judged("stop chord", { escape: false });
    }, 60_000);

    it("a cancellation (the agent's call ended): back to the origin, Escape, then the release there", async () => {
      const cancel = new AbortController();
      await settled();
      await clearSeen();
      raw.clear();
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        const running = driver.run({ events: heldDrag(6_000), guard: GUARD }, cancel.signal);
        await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
        await sleep(300);
        cancel.abort();
        expect((await running).find((one) => one.status === "failed")).toMatchObject({ code: "CANCELLED" });
      } finally {
        await driver.close();
      }
      await judged("cancelled", { escape: true });
    }, 60_000);

    it("its release refused (no window under it): back to the origin, Escape, then the release there (CC-05)", async (ctx) => {
      await settled();
      await clearSeen();
      raw.clear();
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        const release = { x: 1200, y: 760 };
        // A desktop may lay a window of its own over the whole screen (GNOME's desktop icons): no point is then free
        // of windows, and the release, on a window the guard allows, is not refused. Said, not judged.
        await driver.start();
        const under = (await driver.windowsWithTitles()).filter(
          (one) => one.visible && [one.frameBounds ?? one.bounds].some((box) => release.x >= box.x && release.x < box.x + box.width && release.y >= box.y && release.y < box.y + box.height),
        );
        if (under.length > 0) {
          const named = under.map((one) => `${one.title ?? one.id} (${one.owner?.executable ?? "?"})`).join(", ");
          const why = `skipped: no point on this display is free of windows; under (${String(release.x)},${String(release.y)}): ${named}`;
          note(`drop refused release\t${why}`);
          console.warn(`its release refused (no window under it) — ${why}`);
          ctx.skip();
        }
        const events = heldDrag(300);
        events[events.length - 1] = { type: "up", button: "left", at: release };
        const outcomes = await driver.run({ events, guard: GUARD });
        note(`drop refused release\toutcomes ${JSON.stringify(outcomes.filter((one) => one.status !== "succeeded"))}`);
        expect(outcomes[outcomes.length - 1]).toMatchObject({ type: "up", status: "refused", code: "OUT_OF_SCOPE" });
      } finally {
        await driver.close();
      }
      await judged("refused release", { escape: true });
    }, 60_000);

    /*
     * W3B-68's residual, closed in CA-K11: the helper hung mid-drag (SIGSTOP,
     * its X connection open). The watchdog ends it, and its release-only
     * replacement let go where the pointer was, over the drop zone: a drop. The
     * mirror now has where each button went down, and the replacement goes
     * back there first. No Escape: the replacement presses nothing.
     */
    it("its helper hung (SIGSTOP): ended by the watchdog, and the replacement lets go at the origin, not on the drop zone", async () => {
      let hung: number | undefined;
      const outcomes = await abandoned("helper hung", (driver) => {
        hung = driver.pid!;
        process.kill(hung, "SIGSTOP");
      });
      try {
        if (hung !== undefined) process.kill(hung, "SIGCONT");
      } catch {
        // Ended by the watchdog, as it should be.
      }
      expect(outcomes.some((one) => one.status === "failed"), JSON.stringify(outcomes)).toBe(true);
      await judged("helper hung", { escape: false });
    }, 60_000);

    it("its owner killed (the broker gone): the helper goes back, presses Escape and lets go at the origin itself", async () => {
      await settled();
      await clearSeen();
      raw.clear();
      const owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", newState(), "--events", JSON.stringify(heldDrag(6_000))], { env: xEnv(display), stdio: ["ignore", "pipe", "inherit"] });
      try {
        await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
        await sleep(300);
        owner.kill("SIGKILL");
        await judged("owner killed", { escape: true });
      } finally {
        owner.kill("SIGKILL");
      }
    }, 60_000);
  });

  /*
   * The helper kept one drag: the first button down. A batch that put the middle button down on the drop zone and
   * then dragged with the left from the source, stopped, went back to where the middle went down — the drop zone —
   * and let the left go there: a page's own drag recorded a trusted drop on it, with the stop chord and with the
   * signal (found re-checking W3B-68 a second time, wave 3b's verification; Chromium starts no HTML5 drag with
   * another button down, so the page's mouse events say it).
   */
  describe("a drag with two buttons down, stopped, drops nothing (W3B-68)", () => {
    const twoButtons = (): DriverEvent[] => {
      const events: DriverEvent[] = [{ type: "down", button: "middle", at: dst }, { type: "wait", durationMs: 50 }, ...heldDrag(6_000)];
      events.push({ type: "up", button: "middle", at: dst });
      return events;
    };
    for (const how of ["chord", "signal"] as const) {
      it(`stopped by ${how === "chord" ? "the stop chord" : "the signal"}: the left button let go at its own origin, not on the drop zone`, async () => {
        await settled();
        await clearSeen();
        raw.clear();
        const driver = new X11Driver({ display, stateDir: newState() });
        try {
          await driver.start();
          if (how === "chord") expect(await driver.grabStop(() => undefined)).toEqual({ registered: true });
          const running = driver.run({ events: twoButtons(), guard: GUARD });
          await sleep(1_800);
          if (how === "chord") spawnSync("xdotool", ["key", "ctrl+alt+shift+Escape"], { env: xEnv(display) });
          else process.kill(driver.pid!, "SIGUSR2");
          expect((await running).find((one) => one.status === "refused")).toMatchObject({ code: "ACCESS_STOPPED" });
        } finally {
          await driver.close();
        }
        await sleep(300);
        const got = await seen();
        note(`drop two buttons ${how}	page ${JSON.stringify(got)}; pointer ${JSON.stringify(pointerNow())} (origin ${JSON.stringify(src)}, drop zone ${JSON.stringify(dst)}); raw ${JSON.stringify(raw.events)}; load ${load()}`);
        expect(got.filter((one) => one.type === "drop"), "no HTML5 drop").toEqual([]);
        const dropped = got.find((one) => one.type === "mouse-drop");
        expect(dropped === undefined || (Math.abs(dropped.x - src.x) <= 2 && Math.abs(dropped.y - src.y) <= 2), `the left button let go at its origin ${JSON.stringify(src)}, not at ${JSON.stringify(dropped)}`).toBe(true);
        expect(serverPressed(display), "nothing is left down").toEqual({ keys: [], buttons: [] });
      }, 60_000);
    }
  });

  /*
   * And the other way round: the left drag onto the drop zone, then the middle button pressed there. Letting each go at
   * its own origin, the last pressed first, let the middle go on the drop zone while the left's HTML5 drag was still
   * under way, and with the stop chord (no Escape of the helper's) headed Chromium took that release as a trusted drop
   * there (found by the third round of wave 3b's re-checks). Each is let go in the order it went down: the left at the
   * source first, then the middle at its own origin.
   */
  describe("a button pressed on the drop zone after the drag reached it, stopped, drops nothing (W3B-68)", () => {
    const later = (): DriverEvent[] => {
      const left = heldDrag(6_000);
      const upAt = left.length - 2; // before the long wait and the up
      return [...left.slice(0, upAt), { type: "wait", durationMs: 50 }, { type: "down", button: "middle", at: dst }, { type: "move", at: { x: dst.x + 3, y: dst.y + 2 } }, { type: "wait", durationMs: 6_000 }, { type: "up", button: "middle", at: dst }, { type: "up", button: "left", at: dst }];
    };
    for (const how of ["chord", "signal"] as const) {
      it(`stopped by ${how === "chord" ? "the stop chord" : "the signal"}: no drop, the left let go at its origin`, async () => {
        await settled();
        await clearSeen();
        raw.clear();
        const driver = new X11Driver({ display, stateDir: newState() });
        try {
          await driver.start();
          if (how === "chord") expect(await driver.grabStop(() => undefined)).toEqual({ registered: true });
          const running = driver.run({ events: later(), guard: GUARD });
          await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
          await sleep(600);
          if (how === "chord") spawnSync("xdotool", ["key", "ctrl+alt+shift+Escape"], { env: xEnv(display) });
          else process.kill(driver.pid!, "SIGUSR2");
          expect((await running).find((one) => one.status === "refused")).toMatchObject({ code: "ACCESS_STOPPED" });
        } finally {
          await driver.close();
        }
        await sleep(300);
        const got = await seen();
        note(`drop middle after ${how}\tpage ${JSON.stringify(got)}; pointer ${JSON.stringify(pointerNow())} (origin ${JSON.stringify(src)}, drop zone ${JSON.stringify(dst)}); raw ${JSON.stringify(raw.events)}; load ${load()}`);
        expect(got.some((one) => one.type === "dragenter"), "the drag reached the drop zone before it was stopped").toBe(true);
        expect(got.filter((one) => one.type === "drop"), "no HTML5 drop").toEqual([]);
        const ended = got.find((one) => one.type === "dragend");
        expect(ended === undefined || (Math.abs(ended.x - src.x) <= 2 && Math.abs(ended.y - src.y) <= 2), `the drag ended at its origin ${JSON.stringify(src)}, not at ${JSON.stringify(ended)}`).toBe(true);
        expect(serverPressed(display), "nothing is left down").toEqual({ keys: [], buttons: [] });
      }, 60_000);
    }

    it("its helper hung (SIGSTOP): the replacement lets go of each in the order it went down, no drop", async () => {
      await settled();
      await clearSeen();
      raw.clear();
      const driver = new X11Driver({ display, stateDir: newState() });
      let hung: number | undefined;
      try {
        await driver.start();
        const running = driver.run({ events: later(), guard: GUARD });
        await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
        await sleep(600);
        hung = driver.pid!;
        process.kill(hung, "SIGSTOP");
        const outcomes = await running;
        expect(outcomes.some((one) => one.status === "failed"), JSON.stringify(outcomes)).toBe(true);
      } finally {
        try {
          if (hung !== undefined) process.kill(hung, "SIGCONT");
        } catch {
          // Ended by the watchdog, as it should be.
        }
        await driver.close();
      }
      await sleep(300);
      const got = await seen();
      note(`drop middle after hung\tpage ${JSON.stringify(got)}; pointer ${JSON.stringify(pointerNow())} (origin ${JSON.stringify(src)}, drop zone ${JSON.stringify(dst)}); raw ${JSON.stringify(raw.events)}; load ${load()}`);
      expect(got.some((one) => one.type === "dragenter"), "the drag reached the drop zone before its helper hung").toBe(true);
      expect(got.filter((one) => one.type === "drop"), "no HTML5 drop").toEqual([]);
      const ended = got.find((one) => one.type === "dragend");
      expect(ended === undefined || (Math.abs(ended.x - src.x) <= 2 && Math.abs(ended.y - src.y) <= 2), `the drag ended at its origin ${JSON.stringify(src)}, not at ${JSON.stringify(ended)}`).toBe(true);
      expect(serverPressed(display), "nothing is left down").toEqual({ keys: [], buttons: [] });
    }, 60_000);

    it("its helper and owner killed together: what the helper noted is let go of in the order it went down, no drop", async () => {
      await settled();
      await clearSeen();
      raw.clear();
      const state = newState();
      const owner = spawn(process.execPath, [join(HERE, "owner.mjs"), "--display", display, "--state", state, "--events", JSON.stringify(later())], { env: xEnv(display), stdio: ["ignore", "pipe", "inherit"] });
      let helper: number | undefined;
      try {
        const lines = createInterface({ input: owner.stdout! });
        helper = await new Promise<number>((done) => lines.once("line", (line) => done((JSON.parse(line) as { helper: number }).helper)));
        await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
        // Killed once the middle is down, by the helper's note and on the server, not after a fixed 600 ms: under 32
        // busy shells the kill came first 1 run in 33, and the case read what it had not set up (W5-1512).
        const pid = helper;
        await waitFor("the middle pressed on the drop zone, noted by the helper and down on the server", () => notedNames(state, pid).includes("button 2") && serverPressed(display).buttons.includes(2), 20_000);
        // Killed together: the owner stopped first, so it cannot see its helper go and let go for it with a replacement,
        // as it does (design §8). Killed one after the other, under 32 busy shells the owner outlived its helper 1 run
        // in 31 and its replacement let go of both and removed the note: the case found nothing noted (W5-1512).
        owner.kill("SIGSTOP");
        await waitFor("the owner stopped", () => procState(owner.pid!) === "T", 10_000);
        process.kill(helper, "SIGKILL");
        owner.kill("SIGKILL");
        const killed = Date.now();
        // Let go of only once the helper is gone: a helper killed but not yet exited still runs by /proc, and its note is its own.
        await waitFor("the killed helper gone", () => ["gone", "Z", "X"].includes(procState(pid)), 10_000);
        const left = serverPressed(display);
        note(`drop middle both killed, before the release\thelper ${procState(pid)} ${String(Date.now() - killed)} ms after the kill; noted ${JSON.stringify(notedNames(state, pid))}; down on the server ${JSON.stringify(left)}; load ${load()}`);
        expect(left.buttons, "a helper killed with its owner lets go of nothing: both buttons stay down on the server").toEqual(expect.arrayContaining([1, 2]));
        const asked = Date.now();
        const released = await releaseLeftPressed({ stateDir: state, display });
        const said = `${JSON.stringify(released)} in ${String(Date.now() - asked)} ms; the note after it ${JSON.stringify(notedNames(state, pid))}; down on the server ${JSON.stringify(serverPressed(display))}`;
        expect(released.flatMap((one) => one.names), said).toEqual(expect.arrayContaining(["button 1", "button 2"]));
      } finally {
        owner.kill("SIGKILL");
      }
      await sleep(300);
      const got = await seen();
      note(`drop middle after both killed\tpage ${JSON.stringify(got)}; pointer ${JSON.stringify(pointerNow())} (origin ${JSON.stringify(src)}, drop zone ${JSON.stringify(dst)}); raw ${JSON.stringify(raw.events)}; load ${load()}`);
      expect(got.some((one) => one.type === "dragenter"), "the drag reached the drop zone before its helper died").toBe(true);
      expect(got.filter((one) => one.type === "drop"), "no HTML5 drop").toEqual([]);
      const ended = got.find((one) => one.type === "dragend");
      expect(ended === undefined || (Math.abs(ended.x - src.x) <= 2 && Math.abs(ended.y - src.y) <= 2), `the drag ended at its origin ${JSON.stringify(src)}, not at ${JSON.stringify(ended)}`).toBe(true);
      expect(serverPressed(display), "nothing is left down").toEqual({ keys: [], buttons: [] });
    }, 60_000);
  });

  /*
   * CA-K11: the button a batch's `down` pressed stays down into the next
   * calls, so a drag built in calls of its own — the down, then moves, then
   * the up — drops where it was let go; and every bound lets go of it at its
   * origin, Escape first, so none of them is a drop: the idle time, a refused
   * call, a stop between calls, its owner going away, and a helper that hung
   * between calls (its release-only replacement goes back to the origin the
   * mirror recorded; W3B-68's last part).
   */
  describe("a drag held across calls (CA-K11)", () => {
    /** The down on the draggable element in a call of its own, then the moves onto the drop zone in another, each kept. */
    async function heldAcross(driver: X11Driver, idleMs: number): Promise<void> {
      const moves = heldDrag(0).slice(1, -2);
      const pressed = await driver.run({ events: [{ type: "down", button: "left", at: src }], guard: GUARD, hold: { idleMs } });
      expect(pressed.map((one) => one.status), JSON.stringify(pressed)).toEqual(["succeeded"]);
      expect(driver.held()).toMatchObject({ button: "left", origin: src });
      const moved = await driver.run({ events: moves, guard: GUARD, hold: { idleMs } });
      expect(moved.every((one) => one.status === "succeeded"), JSON.stringify(moved)).toBe(true);
      await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
      expect(serverPressed(display).buttons).toEqual([1]);
    }
    async function fresh(): Promise<X11Driver> {
      await settled();
      await clearSeen();
      raw.clear();
      const driver = new X11Driver({ display, stateDir: newState() });
      await driver.start();
      return driver;
    }

    it("drops where the up in a call of its own lets go", async () => {
      const driver = await fresh();
      try {
        await heldAcross(driver, 10_000);
        const up = await driver.run({ events: [{ type: "wait", durationMs: 100 }, { type: "up", button: "left", at: dst }], guard: GUARD });
        expect(up.map((one) => one.status), JSON.stringify(up)).toEqual(["succeeded", "succeeded"]);
      } finally {
        await driver.close();
      }
      await sleep(300);
      const got = await seen();
      note(`drop held across calls\tpage ${JSON.stringify(got)}; load ${load()}`);
      const drop = got.find((one) => one.type === "drop");
      expect(drop !== undefined && drop.trusted && Math.abs(drop.x - dst.x) <= 2 && Math.abs(drop.y - dst.y) <= 2, `a trusted drop at ${JSON.stringify(dst)}, not ${JSON.stringify(drop)}`).toBe(true);
      expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
    }, 60_000);

    it("its idle time with no call: back to the origin, Escape, then the release there", async () => {
      const driver = await fresh();
      try {
        await heldAcross(driver, 1_500);
        const quiet = Date.now();
        await waitFor("the idle let-go", () => serverPressed(display).buttons.length === 0, 8_000);
        note(`drop held idle\tlet go ${String(Date.now() - quiet)} ms after the last call returned; load ${load()}`);
        expect(Date.now() - quiet).toBeGreaterThanOrEqual(1_000);
        // The helper's "let-go" line follows the release it sent: the server can show nothing down a moment before it is read.
        await waitFor("the driver told of the let-go", () => driver.held() === undefined, 1_000);
      } finally {
        await driver.close();
      }
      await judged("held idle", { escape: true });
    }, 60_000);

    it("a call that is neither a move, a wait nor the up: refused, and back to the origin, Escape, then the release there", async () => {
      const driver = await fresh();
      try {
        await heldAcross(driver, 10_000);
        const click = await driver.run({ events: [{ type: "click", at: after, button: "left", count: 1, modifiers: [] }], guard: GUARD });
        expect(click[0]).toMatchObject({ status: "refused", code: "BUTTON_HELD" });
      } finally {
        await driver.close();
      }
      await judged("held then refused", { escape: true });
      expect((await seen()).some((one) => one.type === "click"), "the click ran").toBe(false);
    }, 60_000);

    it("a stop between calls, as every trigger signals a helper (SIGUSR2): back to the origin, Escape, then the release there", async () => {
      const driver = await fresh();
      try {
        await heldAcross(driver, 10_000);
        process.kill(driver.pid!, "SIGUSR2");
        await waitFor("the stop's let-go", () => serverPressed(display).buttons.length === 0, 3_000);
      } finally {
        await driver.close();
      }
      await judged("held then stopped", { escape: true });
    }, 60_000);

    it("its owner going away between calls (standard input closed): back to the origin, Escape, then the release there", async () => {
      const driver = await fresh();
      await heldAcross(driver, 10_000);
      await driver.close();
      await judged("held then closed", { escape: true });
    }, 60_000);

    it("a helper that hung between calls (SIGSTOP): ended at the next call, and its replacement lets go at the origin", async () => {
      const driver = await fresh();
      try {
        await heldAcross(driver, 10_000);
        const pid = driver.pid!;
        process.kill(pid, "SIGSTOP");
        // The broker's next word to it — here, its own bound's release() — finds it hung; the watchdog ends it, and the
        // release is answered with that (the surface's letGo takes it as let go: the replacement is what lets go).
        const said = await driver.release().then(
          () => "released",
          (error: unknown) => (error instanceof Error ? error.name : String(error)),
        );
        expect(["released", "HelperGone"]).toContain(said);
        await waitFor("the replacement's let-go", () => serverPressed(display).buttons.length === 0, 6_000);
        try {
          process.kill(pid, "SIGCONT");
        } catch {
          // Gone, as it should be.
        }
      } finally {
        await driver.close();
      }
      await judged("held then hung", { escape: false });
    }, 60_000);

    /*
     * W4-03. The helper went back to the origin only when its own moves had
     * left it: a button pressed and then moved by someone else — the person's
     * mouse, another client — was let go wherever the pointer had got to, a
     * drop. Whether the pointer left is now the server's word. Here the down
     * is the helper's and the moves are xdotool's, a client of no part of Yam's.
     */
    it("moved by another client while held, then its idle time: back to the origin, Escape, then the release there (W4-03)", async () => {
      const driver = await fresh();
      try {
        const pressed = await driver.run({ events: [{ type: "down", button: "left", at: src }], guard: GUARD, hold: { idleMs: 1_500 } });
        expect(pressed.map((one) => one.status), JSON.stringify(pressed)).toEqual(["succeeded"]);
        for (const [x, y] of [[src.x + 20, src.y], [src.x + 60, src.y], [dst.x - 30, dst.y], [dst.x, dst.y]] as const) {
          spawnSync("xdotool", ["mousemove", String(x), String(y)], { env: xEnv(display) });
          await sleep(100);
        }
        await waitFor("the drag over the drop zone", async () => (await seen()).some((one) => one.type === "dragenter"));
        await waitFor("the idle let-go", () => serverPressed(display).buttons.length === 0, 8_000);
      } finally {
        await driver.close();
      }
      await judged("held, moved by another client, then idle", { escape: true });
    }, 60_000);

    /*
     * W4-04. A batch that did not ask to hold ended with release_all alone:
     * the button carried into it was let go where the pointer was — over the
     * drop zone, a drop — not at its origin, as the driver's contract and the
     * fake have it ("absent: everything is let go as the batch ends").
     */
    it("a batch that does not ask to hold, while one is held: back to the origin, Escape, then the release there (W4-04)", async () => {
      const driver = await fresh();
      try {
        await heldAcross(driver, 10_000);
        const waited = await driver.run({ events: [{ type: "wait", durationMs: 100 }], guard: GUARD });
        expect(waited.map((one) => one.status), JSON.stringify(waited)).toEqual(["succeeded"]);
        expect(driver.held()).toBeUndefined();
      } finally {
        await driver.close();
      }
      await judged("held then a batch without hold", { escape: true });
    }, 60_000);

    /*
     * W4-05. With two buttons down at the end of a batch that asked to hold,
     * the helper kept both while its driver named one. Only one is held across
     * calls: with more, none is, each let go of at its origin.
     */
    it("a batch that leaves two buttons down keeps neither, and lets go of each at its origin (W4-05)", async () => {
      const driver = await fresh();
      try {
        const two = await driver.run({ events: [{ type: "down", button: "left", at: src }, { type: "down", button: "middle", at: { x: src.x + 40, y: src.y + 20 } }], guard: GUARD, hold: { idleMs: 10_000 } });
        expect(two.map((one) => one.status), JSON.stringify(two)).toEqual(["succeeded", "succeeded"]);
        expect(driver.held()).toBeUndefined();
        expect(serverPressed(display), "nothing is left down").toEqual({ keys: [], buttons: [] });
        expect(pointerNow(), "the middle button was let go at its own origin, the last").toEqual({ x: src.x + 40, y: src.y + 20 });
      } finally {
        await driver.close();
      }
      expect((await seen()).filter((one) => one.type === "drop"), "no drop").toEqual([]);
      // The move to the middle button's point, with the left down, starts Chromium's drag; under load its loop begins late.
      await endLateDrag("two buttons (W4-05)");
      expect((await seen()).filter((one) => one.type === "drop"), "no drop, after it too").toEqual([]);
    }, 60_000);

    /*
     * W4-06. The helper's idle bound counted every request, and a held
     * session has readers besides its holder: read less than the idle time
     * apart, the button stayed down for good. Only a batch and the holder's
     * `touch` count now.
     */
    it("read again and again while held, its idle time still lets go at the origin; the holder's touch keeps it down (W4-06)", async () => {
      const driver = await fresh();
      try {
        await heldAcross(driver, 1_500);
        const touched = Date.now();
        while (Date.now() - touched < 2_500) {
          driver.touchHeld();
          await sleep(400);
        }
        expect(serverPressed(display).buttons, "the holder's touches kept it down").toEqual([1]);
        const quiet = Date.now();
        while (serverPressed(display).buttons.length > 0 && Date.now() - quiet < 8_000) {
          await driver.pointer();
          await driver.windows();
          await sleep(300);
        }
        expect(serverPressed(display).buttons, "let go though read meanwhile").toEqual([]);
        expect(Date.now() - quiet).toBeLessThan(4_000);
        expect(pointerNow(), "back at the origin").toEqual(src);
      } finally {
        await driver.close();
      }
      expect((await seen()).filter((one) => one.type === "drop"), "no drop").toEqual([]);
    }, 60_000);
  });

  describe("a pointer event right after a drag (W3B-65)", () => {
    /*
     * Each round starts with the page at its top (W5-711). The batch's own scroll, at the end of a round, moves the page:
     * on GNOME's desktop the viewport is 571 px and the page 620, so it scrolled 49 px, and from round 1 on the click,
     * aimed where the button was measured, came up on the page's body under it — the page had the press and the release
     * at that point (its mouseup), and Chromium had them with no grab held (g5's xtrace), but no click on the button. A
     * wait of up to 500 ms between the drop and the click changed nothing; the page put back at its top, every click
     * landed. Under Xvfb the viewport is taller and the page barely scrolls, so it passed there.
     */
    it("a drag, a click, a drag and a scroll, each right after the last: all run, and the page receives both drops, the click and the scroll", async () => {
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        for (let round = 0; round < 3; round += 1) {
          await settled();
          await toTop();
          await clearSeen();
          const drag = { type: "drag", from: src, to: dst, button: "left", modifiers: [] } as const;
          const outcomes = await driver.run({ events: [drag, { type: "click", at: after, button: "left", count: 1, modifiers: [] }, drag, { type: "scroll", at: after, direction: "down", amount: 1, modifiers: [] }], guard: GUARD });
          await sleep(300);
          const got = await seen();
          note(`drag then click, round ${String(round)}\t${JSON.stringify(outcomes)}; page ${JSON.stringify(got.map((one) => one.type))}; load ${load()}`);
          expect(outcomes, `round ${String(round)}`).toMatchObject([{ status: "succeeded" }, { status: "succeeded" }, { status: "succeeded" }, { status: "succeeded" }]);
          expect(got.filter((one) => one.type === "drop").length, `round ${String(round)}: the drops`).toBe(2);
          expect(got.filter((one) => one.type === "click" && one.target === "after").length, `round ${String(round)}: the click`).toBe(1);
          expect(got.filter((one) => one.type === "wheel" && one.target === "after").length, `round ${String(round)}: the scroll`).toBeGreaterThanOrEqual(1);
        }
        expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
      } finally {
        await driver.close();
        await toTop();
      }
    }, 60_000);

    /*
     * A drag lets go only once the drop zone can have answered (W5-417). Chromium's drag loop drops on its release only
     * when the drop zone has answered a position since the drag entered it (XdndStatus; Chromium answers its own
     * windows in-process, so none of it is on the wire). The helper let go 15 ms after its last move, and on GNOME's
     * desktop 2 drags of 3 ended with dragstart, dragenter and dragend, no drop, while every outcome said succeeded (g4's
     * probe, xtrace: the release reached Chromium 18 ms after the move onto the zone). A zone whose page is busy for
     * 120 ms as the drag comes in shows the same on any X server.
     */
    it("a drag onto a drop zone that is slow to answer: it waits at the zone, and the page receives the drop (W5-417)", async () => {
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        for (let round = 0; round < 3; round += 1) {
          await settled();
          await clearSeen();
          const outcomes = await driver.run({ events: [{ type: "drag", from: src, to: slow, button: "left", modifiers: [] }], guard: GUARD });
          await waitFor("the drag to end", async () => (await seen()).some((one) => one.type === "dragend"), 5_000).catch(() => undefined);
          await sleep(300);
          const got = await seen();
          note(`slow drop zone, round ${String(round)}\t${JSON.stringify(outcomes)}; page ${JSON.stringify(got.map((one) => one.type))}; load ${load()}`);
          expect(outcomes, `round ${String(round)}`).toMatchObject([{ status: "succeeded" }]);
          expect(got.filter((one) => one.type === "drop" && one.target === "slow").length, `round ${String(round)}: the drop (${JSON.stringify(got)})`).toBe(1);
        }
        expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
      } finally {
        await driver.close();
      }
    }, 60_000);

    /*
     * A menu the helper's own press opened holds the pointer too, and for as long as it is open. The refusal right
     * after that press told the agent to wait about 300 ms and send it again — and, after the wait, the same: a wait
     * that cannot help (found re-checking W3B-65, wave 3b's verification: Chromium's context menu under openbox). It
     * says what most likely holds the pointer — the application finishing with it, or a menu — and what to do for each.
     */
    it("a right click that opens a context menu, then a click: refused, saying a menu may hold the pointer, not only to wait", async () => {
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        await settled();
        const outcomes = await driver.run({ events: [{ type: "click", at: after, button: "right", count: 1, modifiers: [] }, { type: "wait", durationMs: 300 }, { type: "click", at: dst, button: "left", count: 1, modifiers: [] }], guard: GUARD });
        note(`menu then click\t${JSON.stringify(outcomes)}; load ${load()}`);
        expect(outcomes[2], JSON.stringify(outcomes)).toMatchObject({ status: "refused", code: "HELD_BY_ANOTHER_PROGRAM" });
        const reason = String((outcomes[2] as { reason?: string }).reason);
        expect(reason, "names a menu").toMatch(/\bmenu\b/);
        expect(reason, "and for a menu, not a wait").toMatch(/ask the person to close it/);
      } finally {
        spawnSync("xdotool", ["key", "Escape"], { env: xEnv(display) });
        await sleep(300);
        await driver.close();
      }
      expect(serverPressed(display)).toEqual({ keys: [], buttons: [] });
    }, 60_000);
  });
});
