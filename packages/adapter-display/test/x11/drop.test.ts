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
import { X11Driver } from "../../src/drivers/x11.js";
import type { DriverEvent } from "../../src/driver.js";
import { serverPressed, x11Here, xEnv } from "./bench.js";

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
<script>
globalThis.seen = [];
const rec = (e) => seen.push({ type: e.type, target: e.target.id, x: e.screenX, y: e.screenY, trusted: e.isTrusted });
src.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", "a file"); rec(e); });
src.addEventListener("dragend", rec);
dst.addEventListener("dragenter", (e) => { e.preventDefault(); rec(e); });
dst.addEventListener("dragover", (e) => e.preventDefault());
dst.addEventListener("drop", (e) => { e.preventDefault(); rec(e); });
after.addEventListener("click", rec);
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
async function waitFor(what: string, test: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (!(await test())) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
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
    // Where the page is on the screen: a move it receives says so.
    const probe = new X11Driver({ display });
    try {
      for (let tries = 0; tries < 20; tries += 1) {
        await probe.run({ events: [{ type: "move", at: { x: 400 + tries, y: 400 } }], guard: GUARD });
        await sleep(100);
        if ((await page.evaluate(() => (globalThis as any).offset)) !== undefined) break;
      }
    } finally {
      await probe.close();
    }
    const offset = (await page.evaluate(() => (globalThis as any).offset)) as { x: number; y: number };
    const centre = async (id: string): Promise<{ x: number; y: number }> => {
      const box = (await page.locator(`#${id}`).boundingBox()) as { x: number; y: number; width: number; height: number };
      return { x: Math.round(offset.x + box.x + box.width / 2), y: Math.round(offset.y + box.y + box.height / 2) };
    };
    [src, dst, after] = [await centre("src"), await centre("dst"), await centre("after")];
    note(`drop page\tthe page's top-left at ${JSON.stringify(offset)}; source ${JSON.stringify(src)}, drop zone ${JSON.stringify(dst)}, button ${JSON.stringify(after)}`);
  }, 120_000);

  afterAll(async () => {
    raw?.end();
    await browser?.close();
    for (const state of states) rmSync(state, { recursive: true, force: true });
  });

  describe("a drag a batch builds, abandoned with the button down, drops nothing (W3B-68)", () => {
    /** One case: a driver of its own, the held drag running, and `interrupt` once the drag is over the drop zone. */
    async function abandoned(name: string, interrupt: (driver: X11Driver) => Promise<void> | void, options: { grabStop?: boolean } = {}): Promise<Awaited<ReturnType<X11Driver["run"]>>> {
      await sleep(500);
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
      await sleep(500);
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

    it("its release refused (no window under it): back to the origin, Escape, then the release there (CC-05)", async () => {
      await sleep(500);
      await clearSeen();
      raw.clear();
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        const events = heldDrag(300);
        events[events.length - 1] = { type: "up", button: "left", at: { x: 1200, y: 760 } };
        const outcomes = await driver.run({ events, guard: GUARD });
        note(`drop refused release\toutcomes ${JSON.stringify(outcomes.filter((one) => one.status !== "succeeded"))}`);
        expect(outcomes[outcomes.length - 1]).toMatchObject({ type: "up", status: "refused", code: "OUT_OF_SCOPE" });
      } finally {
        await driver.close();
      }
      await judged("refused release", { escape: true });
    }, 60_000);

    it("its owner killed (the broker gone): the helper goes back, presses Escape and lets go at the origin itself", async () => {
      await sleep(500);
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
        await sleep(500);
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
        await sleep(500);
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
  });

  describe("a pointer event right after a drag (W3B-65)", () => {
    it("a drag, a click, a drag and a scroll, each right after the last: all run, and the page receives both drops and the click", async () => {
      const driver = new X11Driver({ display, stateDir: newState() });
      try {
        for (let round = 0; round < 3; round += 1) {
          await sleep(500);
          await clearSeen();
          const drag = { type: "drag", from: src, to: dst, button: "left", modifiers: [] } as const;
          const outcomes = await driver.run({ events: [drag, { type: "click", at: after, button: "left", count: 1, modifiers: [] }, drag, { type: "scroll", at: after, direction: "down", amount: 1, modifiers: [] }], guard: GUARD });
          await sleep(300);
          const got = await seen();
          note(`drag then click, round ${String(round)}\t${JSON.stringify(outcomes)}; page ${JSON.stringify(got.map((one) => one.type))}; load ${load()}`);
          expect(outcomes, `round ${String(round)}`).toMatchObject([{ status: "succeeded" }, { status: "succeeded" }, { status: "succeeded" }, { status: "succeeded" }]);
          expect(got.filter((one) => one.type === "drop").length, `round ${String(round)}: the drops`).toBe(2);
          expect(got.filter((one) => one.type === "click" && one.target === "after").length, `round ${String(round)}: the click`).toBe(1);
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
        await sleep(500);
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
