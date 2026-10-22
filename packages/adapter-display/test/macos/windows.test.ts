/**
 * Windows changed through AX on macOS, live (CA-D06), in a guest only: as the
 * conformance suite, skipped without `YAM_MACOS_LIVE=1`, on a Mac that is not
 * a virtual machine, or with no oracle. An oracle window is moved and resized
 * and read back from the window server; another application's is refused and
 * stays where it was. Nothing here sends a key or a click.
 */
import { appendFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { GuardSet } from "../../src/scope.js";
import { macBench, macHere, oracleBinary } from "./bench.js";

const here = macHere();
const note = (line: string): void => {
  if (process.env["YAM_MACOS_REPORT"]) appendFileSync(process.env["YAM_MACOS_REPORT"], `${line}\n`);
};

describe.skipIf(!here.ready)(`windows through AX on macOS (CA-D06)${here.ready ? "" : ` — skipped: ${here.why ?? ""}`}`, () => {
  let oracle = "";
  beforeAll(() => {
    oracle = oracleBinary();
  }, 240_000);

  it("moves and resizes an application's window in scope, each read back, and refuses another's, which stays", async () => {
    const bench = await macBench({ oracle });
    try {
      const guard = (pid: number): GuardSet => ({ view: {}, pointer: {}, keyboard: {}, excluded: {}, windows: { pids: [pid] } });
      const mine = await bench.open("in", { x: 200, y: 200, width: 400, height: 300 }, { titled: true });
      const theirs = await bench.open("out", { x: 700, y: 200, width: 300, height: 200 }, { titled: true });
      await bench.settle();
      const moved = await bench.mac.changeWindow(mine.id, { action: "move", to: { x: 260, y: 240 } }, guard(bench.apps.in.pid));
      const resized = await bench.mac.changeWindow(mine.id, { action: "resize", size: { width: 500, height: 320 } }, guard(bench.apps.in.pid));
      // macOS animates a change AX asks for: read back until the window comes to rest where it was sent, or 2 s.
      const want = { x: 260, y: 240, width: 500, height: 320 };
      let now = await bench.mac.windowStatus(mine.id);
      for (const until = Date.now() + 2000; Date.now() < until && JSON.stringify(now.window?.bounds) !== JSON.stringify(want); ) {
        await new Promise((settled) => setTimeout(settled, 100));
        now = await bench.mac.windowStatus(mine.id);
      }
      const refused = await bench.mac.changeWindow(theirs.id, { action: "move", to: { x: 0, y: 40 } }, guard(bench.apps.in.pid));
      const still = await bench.mac.windowStatus(theirs.id);
      note(`windows\tmove ${JSON.stringify(moved)}\tresize ${JSON.stringify(resized)}\tread back ${JSON.stringify(now.window?.bounds)}\tanother's ${JSON.stringify(refused)} at ${JSON.stringify(still.window?.bounds)}`);
      expect(moved).toEqual({ sent: true });
      expect(resized).toEqual({ sent: true });
      expect(now.window?.bounds).toEqual(want);
      expect(refused).toMatchObject({ sent: false, code: "OUT_OF_SCOPE" });
      expect(still.window?.bounds).toEqual(theirs.box);
    } finally {
      await bench.dispose();
    }
  }, 90_000);
});
