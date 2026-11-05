import { test, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { adapterProbe } from "@svatah/yam-surface";
import { probePlaywright } from "../src/probe.js";
import { registerPlaywrightAdapter } from "../src/register.js";

/*
 * W5-1088's cause: the service's probe asked another package's playwright
 * where the browser is, and the launch used this adapter's. The adapter now
 * answers readiness from the playwright it launches with. No browser is
 * started here: only where it would be is asked.
 */
test.describe("the adapter's readiness, from the playwright it launches with (W5-1088)", () => {
  test("says the browser is missing, with the pinned install, where its playwright's browser path is absent", async () => {
    const answer = await probePlaywright(async () => ({ chromium: { executablePath: () => "/nowhere/chromium-9999/chrome" } }), () => ({ version: "1.99.0" }));
    expect(answer).toEqual({ present: false, version: "1.99.0", reason: "Playwright 1.99.0 is installed but has no browser to drive. Run `npx playwright@1.99.0 install chromium`." });
  });

  test("is registered with the adapter, and answers as the playwright the adapter launches with finds its browser", async () => {
    registerPlaywrightAdapter();
    const own = adapterProbe("playwright");
    expect(own).toBeDefined();
    expect((await own!()).present).toBe(existsSync(chromium.executablePath()));
  });
});
