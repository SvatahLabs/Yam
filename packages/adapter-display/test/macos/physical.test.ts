/**
 * A person's hand wins on macOS (CC-16; CA-D04), live, in a guest only: as
 * the conformance suite, skipped without `YAM_MACOS_LIVE=1`, on a Mac that is
 * not a virtual machine, or with no oracle.
 *
 * - `watchPhysical` answers as Input Monitoring stands, and Yam's own events,
 *   stamped, are not heard as a person's.
 * - With `YAM_TEST_PHYSICAL=1`, the helper's stand-in for a person's hand
 *   (`physicalForTest`, which injects nothing) stops a long typing batch into
 *   the oracle, which lets go of everything; a batch within 3 s is refused
 *   before anything is sent, and one after runs.
 */
import { appendFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { onlyIn } from "../../src/conformance.js";
import type { PhysicalInput } from "../../src/driver.js";
import type { Helper } from "../../src/drivers/helper-process.js";
import { macBench, macHere, oracleBinary } from "./bench.js";

const here = macHere();
const note = (line: string): void => {
  if (process.env["YAM_MACOS_REPORT"]) appendFileSync(process.env["YAM_MACOS_REPORT"], `${line}\n`);
};
const sleep = (ms: number): Promise<void> => new Promise((settled) => setTimeout(settled, ms));

describe.skipIf(!here.ready)(`a person's hand on macOS (CA-D04)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  let oracle = "";
  beforeAll(() => {
    oracle = oracleBinary();
    process.env["YAM_TEST_PHYSICAL"] = "1"; // the helper's stand-in for a person's hand, which the bench's helper inherits
  }, 240_000);

  it("answers as Input Monitoring stands, and does not hear Yam's own clicks and moves as a person's", async () => {
    const bench = await macBench({ oracle });
    try {
      const heard: PhysicalInput[] = [];
      const watch = await bench.mac.watchPhysical((input) => heard.push(input));
      note(`physical\twatch ${JSON.stringify(watch)}\tinputMonitoring ${String(bench.mac.hello?.inputMonitoring)}`);
      expect(watch.watching).toBe(bench.mac.hello?.inputMonitoring === true);
      if (!watch.watching) {
        expect(watch.reason).toContain("Input Monitoring");
        return;
      }
      const window = await bench.open("in", { x: 200, y: 200, width: 400, height: 300 });
      await bench.focus(window);
      await sleep(3_200); // past the grace of anything before
      heard.length = 0;
      const centre = { x: window.box.x + 200, y: window.box.y + 150 };
      const outcomes = await bench.mac.run({ events: [{ type: "move", at: centre }, { type: "click", at: centre, button: "left", count: 1, modifiers: [] }, { type: "type", text: "yam" }], guard: onlyIn(bench) });
      await sleep(300);
      note(`physical\town events ${JSON.stringify(outcomes)}\theard ${JSON.stringify(heard)}`);
      expect(outcomes.map((one) => one.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
      expect(heard).toEqual([]);
    } finally {
      await bench.dispose();
    }
  }, 90_000);

  it("stops a long typing batch at a person's hand, letting go of everything, and refuses one within 3 s", async () => {
    const bench = await macBench({ oracle });
    try {
      const window = await bench.open("in", { x: 200, y: 200, width: 400, height: 300 });
      await bench.focus(window);
      const helper = (bench.mac as unknown as { helper: Helper }).helper;
      const text = "a".repeat(80);
      const typing = bench.mac.run({ events: [{ type: "type", text }, { type: "key", chords: [["Return"]], repeat: 1 }], guard: onlyIn(bench), typingDelayMs: 40 });
      await sleep(600);
      const hand = await helper.send({ op: "physicalForTest", kind: "key" });
      const outcomes = await typing;
      await bench.settle();
      const pressed = await bench.pressed();
      note(`physical\thand ${JSON.stringify(hand)}\tbatch ${JSON.stringify(outcomes)}\tpressed ${JSON.stringify(pressed)}`);
      expect(hand).toMatchObject({ ok: true });
      expect(outcomes[0]).toMatchObject({ status: "refused", code: "CONTROL_BUSY" });
      expect(outcomes[0]!.typed ?? 0).toBeGreaterThan(0);
      expect(outcomes[0]!.typed ?? 0).toBeLessThan(text.length);
      expect(outcomes[1]).toMatchObject({ status: "not-run" });
      expect(pressed).toEqual({ keys: [], buttons: [] });

      const soon = await bench.mac.run({ events: [{ type: "type", text: "b" }], guard: onlyIn(bench) });
      expect(soon[0]).toMatchObject({ status: "refused", code: "CONTROL_BUSY" });
      await sleep(3_100);
      const later = await bench.mac.run({ events: [{ type: "type", text: "c" }], guard: onlyIn(bench) });
      note(`physical\twithin 3 s ${JSON.stringify(soon)}\tafter ${JSON.stringify(later)}`);
      expect(later[0]).toMatchObject({ status: "succeeded" });
    } finally {
      await bench.dispose();
    }
  }, 90_000);
});
