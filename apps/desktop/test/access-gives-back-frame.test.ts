/**
 * Access says the give-back line as Yam's own sentence, after what the agent
 * would do (W5-1133's app half; the owner's W5-1106).
 *
 * g9 on GNOME: the request read "It would Yam puts the keyboard back in gedit,
 * then types; type into gedit: …", which is not a sentence. Since c123,
 * screens carries Yam's line apart (`yamDoes`, "Yam puts the keyboard back in
 * gedit first."), and Access drew it nowhere: the app no longer said the
 * give-back before an answer at all. Here, in the real renderer, the table's
 * row and the inspector each read "It would type into gedit: “hello”" and then
 * Yam's sentence, never "It would Yam …"; and Yam's sentence is not one of the
 * lines read before Allow.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeState } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  renderer?.remove();
});

/** Access's batch state, its request typing into gedit after Yam gives the keyboard back. */
function givesBack(): SeeState {
  const one = SEE_STATES.find((state) => state.name === "access-batch")!;
  const access = one.responses.access as unknown as { status: { requests: Record<string, unknown>[] } } & Record<string, unknown>;
  const request = {
    ...access.status.requests[0],
    asks: [{ permission: "input.keyboard", scope: ["gedit"] }],
    preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “hello”"],
  };
  const status = { ...access.status, requests: [request] };
  return { ...one, name: "c125-gives-back", responses: { ...one.responses, access: { ...access, status } } as unknown as SeeState["responses"] };
}

describe("Access says Yam gives the keyboard back, after what the agent would do (W5-1133)", () => {
  it("in the row and in the inspector, as its own sentence, not one of the lines read before Allow", async () => {
    const host = await startHost(renderer.dir);
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    try {
      await page.clock.setFixedTime(new Date(SEE_NOW));
      await open(page, host, givesBack(), "light");
      await page.locator("#inspector-request-would").waitFor({ state: "attached", timeout: 20_000 });
      await settle(page);
      const read = await page.evaluate(() => {
        // As drawn: a heading and the list under it are read apart.
        const words = (one: Element | null | undefined): string => ((one as HTMLElement | null | undefined)?.innerText ?? "").replace(/\s+/g, " ").trim();
        const after = (one: Element | null): string => words(one?.nextElementSibling);
        const row = document.querySelector("#access-requests .sv-request-would-row");
        const inspector = document.querySelector("#inspector-request-would");
        return {
          row: words(row),
          rowThen: after(row),
          inspector: words(inspector),
          inspectorThen: after(inspector),
          counted: [...document.querySelectorAll("#inspector-request [data-ask]")].map((one) => words(one)),
          body: words(document.body),
        };
      });
      expect(read.row).toBe("It would type into gedit: “hello”");
      expect(read.rowThen).toBe("Yam puts the keyboard back in gedit first.");
      expect(read.inspector).toBe("It would type into gedit: “hello”");
      expect(read.inspectorThen).toBe("Yam puts the keyboard back in gedit first.");
      expect(read.counted.some((line) => line.startsWith("Yam "))).toBe(false);
      expect(read.body).not.toMatch(/It would\s*Yam/);
    } finally {
      await context.close();
      await host.close().catch(() => undefined);
    }
  }, 240_000);
});
