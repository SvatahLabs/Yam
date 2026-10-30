/**
 * A test file that holds its worker until it is killed: worker-ends-with-run.test.ts
 * runs it under this package's own vitest configuration (fixtures/vitest.hold.config.ts)
 * and then kills the run (W4-80). Its name has no `.test.`, so the suite itself
 * never runs it.
 */
import { writeFileSync } from "node:fs";
import { it } from "vitest";

it("holds its worker until the run is killed", async () => {
  const file = process.env["YAM_HOLD_PID_FILE"];
  if (file === undefined) throw new Error("YAM_HOLD_PID_FILE is not set: only worker-ends-with-run.test.ts runs this file");
  writeFileSync(file, String(process.pid));
  await new Promise((resolve) => setTimeout(resolve, 120_000));
}, 130_000);
