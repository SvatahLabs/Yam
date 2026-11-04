/**
 * A drag inside a page claims what was sent, and no drop (W5-780; design
 * §12.1, the display surface's W5-710). The page's mouse sends the press, the
 * moves and the release; whether the page under the end point took a drop is
 * the page's to decide, and it tells Yam nothing. So a `drag` that succeeded,
 * and an `up` that let go of a drag made in steps — in one batch or across
 * calls — say `drop: "unknown"`, on a page that takes the drop and on one that
 * does not alike. What the page did is read from the page here, never by the
 * adapter: Playwright's own drag events are not proof that the page took it.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inputResultSchema } from "@svatah/yam-schema";
import type { PlaywrightSurface } from "../src/index.js";
import { expect, test } from "./fixtures.js";

const shot = (): string => join(mkdtempSync(join(tmpdir(), "yam-drop-")), "frame.png");

/*
 * A draggable source and a zone below the oracle's own boxes. A zone that
 * takes a drop cancels `dragover` and counts each `drop`; one that does not
 * leaves `dragover` alone, so the browser fires no `drop` on it.
 */
async function dropZone(surface: PlaywrightSurface, takes: boolean): Promise<void> {
  await surface.act("evaluate", undefined, {
    expression: `(() => {
      document.body.insertAdjacentHTML("beforeend",
        '<div id="src" draggable="true" style="position:absolute;left:40px;top:610px;width:120px;height:60px;background:#cfc">source</div>' +
        '<div id="zone" style="position:absolute;left:300px;top:600px;width:240px;height:100px;background:#fcc">zone</div>');
      window.took = 0;
      window.dragged = 0;
      document.getElementById("src").addEventListener("dragstart", () => { window.dragged += 1; });
      const zone = document.getElementById("zone");
      if (${String(takes)}) zone.addEventListener("dragover", (event) => event.preventDefault());
      zone.addEventListener("drop", (event) => { event.preventDefault(); window.took += 1; });
      return true;
    })()`,
  });
}

async function pageSays(surface: PlaywrightSurface, name: "took" | "dragged"): Promise<number> {
  return Number((await surface.act("evaluate", undefined, { expression: `window.${name}` })).value);
}

test.describe("a drag inside a page says the drop is not known (W5-780)", () => {
  for (const takes of [true, false]) {
    test(`a drag onto a zone that ${takes ? "takes" : "does not take"} the drop answers succeeded, drop unknown`, async ({ openSurface }) => {
      const surface = await openSurface("own", "/oracle");
      await dropZone(surface, takes);
      await surface.screenshotFrame(shot());
      const ran = await surface.input({ events: [{ type: "drag", from: { x: 100, y: 640 }, to: { x: 420, y: 650 } }] });
      expect(inputResultSchema.parse({ outcomes: ran.outcomes, verified: ran.verified })).toBeTruthy();
      expect(ran.outcomes).toEqual([{ index: 0, type: "drag", status: "succeeded", drop: "unknown" }]);
      // What the page did, read from the page: a drag began on both, and only the zone that takes one got a drop.
      await expect.poll(async () => await pageSays(surface, "dragged")).toBe(1);
      await expect.poll(async () => await pageSays(surface, "took")).toBe(takes ? 1 : 0);
    });
  }

  test("an up that lets go of a drag made in steps says it, and a press let go where it was does not", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    await surface.screenshotFrame(shot());
    const ran = await surface.input({
      events: [
        { type: "down", at: { x: 500, y: 400 } },
        { type: "move", at: { x: 700, y: 500 } },
        { type: "up" },
        { type: "down", at: { x: 100, y: 100 } },
        { type: "up" },
        { type: "down", at: { x: 520, y: 420 } },
        { type: "up", at: { x: 640, y: 460 } },
      ],
    });
    expect(ran.outcomes.map((one) => [one.type, one.status, one.drop])).toEqual([
      ["down", "succeeded", undefined],
      ["move", "succeeded", undefined],
      ["up", "succeeded", "unknown"],
      ["down", "succeeded", undefined],
      ["up", "succeeded", undefined],
      ["down", "succeeded", undefined],
      ["up", "succeeded", "unknown"],
    ]);
  });

  test("an up in a later call lets go of a drag that moved in an earlier one, and says it", async ({ openSurface }) => {
    const surface = await openSurface("own", "/oracle");
    await surface.screenshotFrame(shot());
    expect((await surface.input({ events: [{ type: "down", at: { x: 500, y: 400 } }] })).outcomes[0]?.drop).toBeUndefined();
    expect((await surface.input({ events: [{ type: "move", at: { x: 650, y: 480 } }] })).outcomes[0]?.drop).toBeUndefined();
    expect((await surface.input({ events: [{ type: "up" }] })).outcomes).toEqual([{ index: 0, type: "up", status: "succeeded", drop: "unknown" }]);
    // A button pressed in one call and let go in the next, where it went down, is a click's halves: no drop.
    await surface.input({ events: [{ type: "down", at: { x: 100, y: 100 } }] });
    expect((await surface.input({ events: [{ type: "up" }] })).outcomes).toEqual([{ index: 0, type: "up", status: "succeeded" }]);
  });
});
