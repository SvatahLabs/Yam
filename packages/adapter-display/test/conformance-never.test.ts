/**
 * Every guard the conformance suite hands a driver carries the platform's
 * never-driven set (design §10.2; W4-132): a batch's, a held button's, a
 * screenshot's and a window change's, whatever else it excludes. The broker
 * puts that set in every guard it makes (surface-control's `guardFor`); a
 * bench whose guards excluded nothing clicked a keychain prompt that came up
 * over its windows eight times, on a Mac a person uses.
 *
 * Each case runs against the fake bench, named as the macOS bench and as the
 * X11 one, with a driver that keeps every guard it is handed; a screenshot's
 * guard is handed to `takeFrame`, not the driver, so that is kept there.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { LINUX_NEVER_EXECUTABLES, MACOS_NEVER_NAMES } from "@svatah/yam-contract";
import type * as Capture from "../src/capture.js";
import { DRIVER_CASES, runCase } from "../src/conformance.js";
import type { DriverBatch, DriverOutcome, WindowChange, WindowChanged } from "../src/driver.js";
import { FakeDriver, fakeBench } from "../src/drivers/fake.js";
import type { GuardSet } from "../src/scope.js";

const handed = vi.hoisted(() => ({ guards: [] as Array<{ readonly how: string; readonly guard: Pick<GuardSet, "excluded"> }> }));

vi.mock("../src/capture.js", async (importOriginal) => {
  const real = await importOriginal<typeof Capture>();
  const takeFrame: typeof real.takeFrame = async (...args) => {
    handed.guards.push({ how: "a screenshot", guard: args[2] });
    return await real.takeFrame(...args);
  };
  return { ...real, takeFrame };
});

/** The fake, keeping every guard it is handed. */
class Keeping extends FakeDriver {
  override run(batch: DriverBatch, signal?: AbortSignal): Promise<DriverOutcome[]> {
    handed.guards.push({ how: batch.hold === undefined ? "a batch" : "a batch holding a button", guard: batch.guard });
    return super.run(batch, signal);
  }

  override async changeWindow(id: string, change: WindowChange, guard: GuardSet): Promise<WindowChanged> {
    handed.guards.push({ how: `a window ${change.action}`, guard });
    return await super.changeWindow(id, change, guard);
  }
}

const kinds = new Set<string>();

describe.each([
  ["macos", MACOS_NEVER_NAMES],
  ["x11", LINUX_NEVER_EXECUTABLES],
] as const)("the %s bench's guards carry its never-driven set (design §10.2; W4-132)", (name, never) => {
  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (_id, one) => {
    handed.guards.length = 0;
    const answer = await runCase(async () => ({ ...fakeBench((screen) => new Keeping(screen)), name }), one);
    expect(answer.skipped).toBeUndefined();
    const lacking = handed.guards
      .map(({ how, guard }) => ({ how, missing: never.filter((each) => guard.excluded.names?.includes(each) !== true) }))
      .filter(({ missing }) => missing.length > 0)
      .map(({ how, missing }) => `${how} without ${missing.join(", ")}`);
    expect(lacking).toEqual([]);
    for (const { how } of handed.guards) kinds.add(how.replace(/ (move|focus|resize|minimize|maximize|restore|close)$/, ""));
  }, 20_000);
});

afterAll(() => {
  // Not vacuous: every kind of hand-off was seen, and held to the set.
  expect([...kinds].sort()).toEqual(["a batch", "a batch holding a button", "a screenshot", "a window"]);
});
