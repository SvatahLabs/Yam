/**
 * Points inside a page (computer-control CC-12's web half, design §11.1 and
 * §12; CA-K09): the viewport's frame, and input through the page's own mouse
 * and keyboard.
 *
 * Every positive case is read back from the page's own record of what it
 * received — `/oracle`'s `window.oracle.events`, or the canvas page's output —
 * which the adapter does not write. Every refusal is shown to have sent
 * nothing: the oracle's record stays empty.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frameSchema, inputResultSchema } from "@svatah/yam-schema";
import { PAGE_KEY_NAMES, pageKeyOf, ViewportInput } from "../src/viewport.js";
import type { Page } from "playwright";
import type { PlaywrightSurface } from "../src/index.js";
import { expect, test } from "./fixtures.js";

const shot = (): string => join(mkdtempSync(join(tmpdir(), "yam-viewport-")), "frame.png");

type Recorded = { type: string; isTrusted: boolean; clientX: number; clientY: number; target: string | null; button: number; detail: number; shift: boolean; ctrl: boolean; alt: boolean; key?: string; deltaX: number; deltaY: number; value?: string };
async function recorded(surface: PlaywrightSurface, type?: string): Promise<Recorded[]> {
  const all = JSON.parse(String((await surface.act("evaluate", undefined, { expression: "JSON.stringify(window.oracle.events)" })).value)) as Recorded[];
  return type === undefined ? all : all.filter((one) => one.type === type);
}

/*
 * What the page received before this, forgotten: Chromium on Linux sends a
 * page one trusted mousemove at (0, 0) of its own after it loads, which the
 * oracle logged as if a refused batch had reached it (wave 3b's Linux leg).
 */
async function forget(surface: PlaywrightSurface): Promise<void> {
  await surface.act("evaluate", undefined, { expression: "window.oracle.clear()" });
}

/*
 * What the page received, but Chromium's own mousemove at (0, 0): right after
 * a load, forgetting can come before it does (2 of 25 and 4 of 60 on Linux at
 * 75cfc02d). A refused batch here points at (100, 100), so what it sent stays.
 */
async function recordedButChromiums(surface: PlaywrightSurface): Promise<Recorded[]> {
  return (await recorded(surface)).filter((one) => !(one.type === "mousemove" && one.clientX === 0 && one.clientY === 0 && one.button === 0 && !one.shift && !one.ctrl && !one.alt));
}

/*
 * What the adapter sends through the page's own mouse and keyboard from now
 * on, by method: what a refusal is read for, besides the page's record. That
 * record cannot tell Chromium's own mousemove at (0, 0) from one a refusal
 * sent, so a refusal that moved the pointer there before it answered passed
 * (the wave 4 verification's revert round of W4-29).
 */
type Devices = Record<"mouse" | "keyboard", Record<string, unknown>>;
function sentThrough(surface: PlaywrightSurface): () => string[] {
  const page = (surface as unknown as { page(): Devices }).page();
  const sent: string[] = [];
  for (const device of ["mouse", "keyboard"] as const) {
    const each = page[device];
    for (const method of Object.getOwnPropertyNames(Object.getPrototypeOf(each))) {
      const original = each[method];
      if (method === "constructor" || typeof original !== "function") continue;
      each[method] = (...args: unknown[]): unknown => {
        sent.push(`${device}.${method}`);
        return (original as (...args: unknown[]) => unknown).apply(each, args);
      };
    }
  }
  return () => sent;
}

test.describe("a page's frame is its viewport (design §11.1)", () => {
  /* Chromium has no frame yet just after a page opens, and says so (CI runs 48486988076 and 48511961394 on macOS). */
  test("a screenshot is asked again when the page has drawn no frame yet, and other errors are not", async ({ page }) => {
    await page.setContent("<body style='margin:0;background:#fff'>frame</body>");
    let failures = 0;
    const answer = (message: string, times: number): Page =>
      new Proxy(page, {
        get(target, name, receiver) {
          if (name !== "screenshot") return Reflect.get(target, name, receiver) as unknown;
          return async (...args: Parameters<Page["screenshot"]>) => {
            if (failures < times) {
              failures += 1;
              throw new Error(`page.screenshot: Protocol error (Page.captureScreenshot): ${message}`);
            }
            return await target.screenshot(...args);
          };
        },
      });
    const frame = await new ViewportInput(() => answer("Unable to capture screenshot", 2)).screenshot(shot());
    expect([failures, frame.origin]).toEqual([2, { x: 0, y: 0 }]);
    failures = 0;
    await expect(new ViewportInput(() => answer("Unable to capture screenshot", 3)).screenshot(shot())).rejects.toThrow("Unable to capture screenshot");
    expect(failures).toBe(3);
    failures = 0;
    await expect(new ViewportInput(() => answer("Target closed", 1)).screenshot(shot())).rejects.toThrow("Target closed");
    expect(failures).toBe(1);
  });

  test("a screenshot answers a frame at the viewport's top-left, in CSS pixels, sized as the image is", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    const path = shot();
    const frame = await surface.screenshotFrame(path);
    expect(frameSchema.parse(frame)).toEqual(frame);
    expect(frame).toMatchObject({ display: "viewport", origin: { x: 0, y: 0 }, scale: 1, width: 1280, height: 720, masked: [] });
    // The image is the size the frame says.
    const png = readFileSync(path);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 720]);
  });

  test("past the limits the image is scaled down, and a point in it lands where the transform says", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    const path = shot();
    const frame = await surface.screenshotFrame(path, { maxLongEdge: 640 });
    expect(frame).toMatchObject({ origin: { x: 0, y: 0 }, scale: 2, width: 640, height: 360 });
    const png = readFileSync(path);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([640, 360]);
    // (60, 70) in the frame is (120, 140) in the viewport: origin + p × scale.
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 60, y: 70 } }] });
    expect(ran.outcomes[0]?.status).toBe("succeeded");
    expect(ran.cursor).toEqual({ x: 60, y: 70 });
    expect((await recorded(surface, "click")).map((one) => [one.clientX, one.clientY, one.target, one.isTrusted])).toEqual([[120, 140, "target", true]]);
  });

  test("a region's frame starts at the region's top-left", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    const frame = await surface.screenshotFrame(shot(), { region: [480, 40, 360, 260] });
    expect(frame).toMatchObject({ origin: { x: 480, y: 40 }, scale: 1, width: 360, height: 260 });
    // (120, 16) in the region is (600, 56) in the viewport: the field.
    await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 120, y: 16 } }] });
    expect((await recorded(surface, "click")).map((one) => [one.clientX, one.clientY, one.target])).toEqual([[600, 56, "field"]]);
  });
});

test.describe("input through the page's own mouse and keyboard (design §12.1)", () => {
  test("a click by point inside the canvas reaches the canvas, and only the painted button approves", async ({ openSurface }) => {
    const surface = await openSurface("own", "/widgets");
    // The canvas, where the page lays it out: the page answers its box, so the test does not guess it.
    await surface.act("evaluate", undefined, { expression: "document.getElementById('canvas-control').scrollIntoView({ block: 'center' })" });
    const box = JSON.parse(String((await surface.act("evaluate", undefined, { expression: "JSON.stringify(document.getElementById('canvas-control').getBoundingClientRect())" })).value)) as { left: number; top: number };
    const frame = await surface.screenshotFrame(shot());
    const result = async (): Promise<unknown> => (await surface.act("evaluate", undefined, { expression: "document.getElementById('canvas-result').textContent" })).value;
    // Inside the canvas, beside the button it paints (80..240 × 35..79): nothing approved.
    await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: Math.round(box.left + 20), y: Math.round(box.top + 20) } }] });
    expect(await result()).toBe("");
    // On the painted button: approved.
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: Math.round(box.left + 160), y: Math.round(box.top + 57) } }] });
    // The evidence beside the answer is the broker's, never the agent's (design §15): the rest is an InputResult.
    const { hits, ...answer } = ran;
    expect(inputResultSchema.parse(answer)).toEqual(answer);
    expect(ran).toMatchObject({ outcomes: [{ index: 0, type: "click", status: "succeeded" }], verified: false });
    // A canvas is a picture: the hit-test names no element inside it, so promotion makes it a line to write (CC-21).
    expect(hits).toEqual([{ index: 0, frame: frame.id, point: { x: Math.round(box.left + 160), y: Math.round(box.top + 57) }, url: expect.stringContaining("/widgets") }]);
    expect(await result()).toBe("approved");
  });

  /*
   * The evidence names what the press reached, not what was under the point
   * before the pointer got there (CC-21; W3B-63's variant). A row that shows
   * its own control over another when the pointer enters it — a Delete over a
   * Save, as lists do — took the click on Delete while the hit-test, taken
   * before the move, named Save: promotion wrote "Click the Save button".
   * The row is clear of (0, 0), where Chromium on Linux moves the mouse itself (W3B-11).
   */
  test("a click names the control the press reached, after the pointer moved there", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    await surface.act("evaluate", undefined, {
      expression: `document.body.innerHTML = '<div id="row" style="position:absolute;left:0;top:200px;width:400px;height:100px"><button id="save" style="position:absolute;left:20px;top:20px;width:120px;height:40px">Save</button><button id="del" style="position:absolute;left:20px;top:20px;width:120px;height:40px;display:none">Delete everything</button></div>';
        window.clicked = [];
        document.getElementById("row").addEventListener("mouseenter", () => { document.getElementById("del").style.display = "block"; });
        for (const id of ["save", "del"]) document.getElementById(id).addEventListener("click", () => window.clicked.push(id));
        "ok"`,
    });
    const frame = await surface.screenshotFrame(shot());
    const at = { x: Math.round(80 / frame.scale), y: Math.round(240 / frame.scale) };
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at }] });
    expect((await surface.act("evaluate", undefined, { expression: "JSON.stringify(window.clicked)" })).value).toBe('["del"]');
    expect(ran.hits?.[0]?.element).toEqual({ role: "button", name: "Delete everything" });
  });

  test("double clicks, right clicks, modifiers, drags and the wheel arrive as the page's own trusted events", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    await surface.screenshotFrame(shot());
    const ran = await surface.input({
      events: [
        { type: "click", at: { x: 100, y: 100 }, count: 2 },
        { type: "click", at: { x: 110, y: 100 }, button: "right" },
        // Not ctrl: on macOS a control-click is a right click, and the page says so.
        { type: "click", at: { x: 120, y: 100 }, modifiers: ["shift", "alt"] },
        { type: "drag", from: { x: 500, y: 400 }, to: { x: 700, y: 500 } },
        { type: "scroll", at: { x: 200, y: 400 }, direction: "down", amount: 3 },
      ],
    });
    expect(ran.outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded", "succeeded", "succeeded"]);
    const events = await recorded(surface);
    expect(events.every((one) => one.isTrusted)).toBe(true);
    expect(events.filter((one) => one.type === "dblclick").map((one) => [one.clientX, one.clientY])).toEqual([[100, 100]]);
    expect(events.filter((one) => one.type === "contextmenu").map((one) => [one.clientX, one.button])).toEqual([[110, 2]]);
    expect(events.filter((one) => one.type === "click" && one.clientX === 120).map((one) => [one.shift, one.alt, one.ctrl])).toEqual([[true, true, false]]);
    const downs = events.filter((one) => one.type === "mousedown" && one.target === "drop");
    const ups = events.filter((one) => one.type === "mouseup" && one.target === "drop");
    expect(downs.map((one) => [one.clientX, one.clientY])).toEqual([[500, 400]]);
    expect(ups.map((one) => [one.clientX, one.clientY])).toEqual([[700, 500]]);
    // The page's wheel event arrives in its own time: the browser does not wait for it.
    await expect.poll(async () => (await recorded(surface, "wheel")).map((one) => [one.clientX, one.clientY, one.deltaY, one.isTrusted])).toEqual([[200, 400, 300, true]]);
  });

  test("keys by the display's names and aliases, held, pressed and released", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    await surface.screenshotFrame(shot());
    const ran = await surface.input({
      events: [
        { type: "click", at: { x: 600, y: 56 } },
        { type: "type", text: "abc" },
        { type: "key", keys: "Left Left" },
        { type: "key", keys: "BackSpace" },
        { type: "keyDown", key: "shift" },
        { type: "key", keys: "x" },
        { type: "keyUp", key: "shift" },
        { type: "key", keys: "End", repeat: 2 },
        { type: "key", keys: "Return" },
      ],
    });
    expect(ran.outcomes.every((one) => one.status === "succeeded")).toBe(true);
    expect((await surface.act("evaluate", undefined, { expression: "document.getElementById('field').value" })).value).toBe("Xbc");
    expect((await recorded(surface, "keydown")).map((one) => one.key)).toContain("Enter");
  });

  test("every key name the display knows is a key of the page's, or refused in words for one a page lacks", () => {
    for (const name of PAGE_KEY_NAMES) {
      try {
        expect(pageKeyOf(name)).not.toBe("");
      } catch (err) {
        expect((err as Error).message, name).toMatch(/^A page's keyboard has no F(1[3-9]|2[0-4]): it has F1 to F12\. Nothing was sent\.$/);
      }
    }
  });
});

test.describe("what a page refuses, before anything is sent", () => {
  const refusals: ReadonlyArray<readonly [string, Parameters<PlaywrightSurface["input"]>[0]["events"], RegExp, string]> = [
    ["a point in display space", [{ type: "click", at: { x: 10, y: 10, space: "display", display: "primary" } }], /A page has no display space/, "INVALID_ARGUMENT"],
    ["a point outside the screenshot", [{ type: "click", at: { x: 5000, y: 10 } }], /is not inside the 1280×720 screenshot/, "INVALID_ARGUMENT"],
    ["a chord the operating system keeps for itself", [{ type: "key", keys: "alt+F2" }], /the operating system keeps for itself/, "UNSUPPORTED_OPERATION"],
    ["the stop chord", [{ type: "key", keys: "ctrl+alt+shift+Escape" }], /is the stop chord/, "UNSUPPORTED_OPERATION"],
    ["a clipboard chord", [{ type: "key", keys: "ctrl+v" }], /reads or writes the clipboard/, "UNSUPPORTED_OPERATION"],
    ["a key a page's keyboard lacks", [{ type: "key", keys: "F20" }], /has no F20/, "UNSUPPORTED_OPERATION"],
    ["an unknown key", [{ type: "key", keys: "Retrun" }], /"Retrun" is not a key Yam knows\. Did you mean "return"/, "INVALID_ARGUMENT"],
  ];
  for (const [what, events, says, code] of refusals) {
    test(`${what}: refused, with the rest not run, and nothing reaches the page`, async ({ openSurface }) => {
      const surface = await openSurface("own", "/oracle");
      await surface.screenshotFrame(shot());
      await forget(surface);
      const sent = sentThrough(surface);
      const ran = await surface.input({ events: [{ type: "click", at: { x: 100, y: 100 } }, ...events] });
      expect(ran.outcomes[0]).toEqual({ index: 0, type: "click", status: "not-run" });
      expect(ran.outcomes[1]).toMatchObject({ index: 1, status: "refused", code });
      expect(ran.outcomes[1]?.reason).toMatch(says);
      expect(sent(), "nothing moved, pressed or typed").toEqual([]);
      expect(await recorded(surface)).toEqual([]);
    });
  }

  test("a point before any screenshot is refused with a screenshot as the next step", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    await forget(surface);
    const sent = sentThrough(surface);
    const ran = await surface.input({ events: [{ type: "click", at: { x: 100, y: 100 } }] });
    expect(ran.outcomes[0]).toMatchObject({ status: "refused", code: "STALE_REFERENCE", next: { kind: "screenshot" } });
    expect(ran.outcomes[0]?.reason).toBe("There is no screenshot to point into yet. Take a screenshot, then point into it. Nothing was sent.");
    expect(sent(), "nothing moved, pressed or typed").toEqual([]);
    expect(await recordedButChromiums(surface)).toEqual([]);
    // And the watch sees what a batch that runs sends.
    await surface.screenshotFrame(shot());
    expect((await surface.input({ events: [{ type: "click", at: { x: 100, y: 100 } }] })).outcomes[0]?.status).toBe("succeeded");
    expect(sent()).toContain("mouse.move");
  });

  test("a frame of a viewport since resized is refused, and a frame no one took is too", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    const frame = await surface.screenshotFrame(shot());
    // Each refusal is read back on its own: the resize's own mousemove is forgotten below, and must not hide what this one sent.
    await forget(surface);
    const unknown = await surface.input({ frame: "vf_nothing", events: [{ type: "click", at: { x: 100, y: 100 } }] });
    expect(unknown.outcomes[0]).toMatchObject({ status: "refused", code: "STALE_REFERENCE", next: { kind: "screenshot" } });
    expect(await recorded(surface)).toEqual([]);
    // The viewport changes size under the frame.
    await (surface as unknown as { page(): { setViewportSize(size: { width: number; height: number }): Promise<void> } }).page().setViewportSize({ width: 1000, height: 700 });
    await forget(surface);
    const ran = await surface.input({ frame: frame.id, events: [{ type: "click", at: { x: 100, y: 100 } }] });
    expect(ran.outcomes[0]).toMatchObject({ status: "refused", code: "STALE_REFERENCE", next: { kind: "screenshot" } });
    expect(ran.outcomes[0]?.reason).toMatch(/viewport changed size/);
    expect(await recorded(surface)).toEqual([]);
  });
});
