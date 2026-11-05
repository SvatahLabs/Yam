import { afterEach, describe, expect, it } from "vitest";
import { registerAdapter, registerAdapterProbe } from "@svatah/yam-surface";
import { forgetProbes, probeAdapter } from "../src/probes.js";

/*
 * W5-1088's cause (R/c113/c115-note.md): the service said "A page: ready"
 * while the launch said the browser was missing. The probe asked
 * `chromium.executablePath()` of the playwright surface-control resolves; the
 * adapter launches with the one adapter-playwright resolves. Two installs, or
 * two versions, give two paths: the probe found one that exists, the launch
 * looked for another. The probe now asks the adapter's own playwright, which
 * the adapter registered how to ask.
 */
describe("the playwright probe asks the playwright the adapter launches with (W5-1088)", () => {
  afterEach(() => forgetProbes());

  it("says the browser is missing where the adapter's playwright has none, whatever this package's own playwright finds", async () => {
    // The adapter's playwright is another version, whose browser is not installed.
    registerAdapter("playwright", async () => ({}) as never, { name: "playwright", resolved: true, install: "npm i playwright && npx playwright install chromium" });
    const asked: string[] = [];
    registerAdapterProbe("playwright", async () => {
      asked.push("adapter");
      return { present: false, version: "1.99.0", reason: "Playwright 1.99.0 is installed but has no browser to drive. Run `npx playwright@1.99.0 install chromium`." };
    });
    forgetProbes();
    const probe = await probeAdapter("playwright");
    expect(asked).toEqual(["adapter"]);
    expect(probe).toMatchObject({ present: false, version: "1.99.0", reason: "Playwright 1.99.0 is installed but has no browser to drive. Run `npx playwright@1.99.0 install chromium`." });
  });
});
