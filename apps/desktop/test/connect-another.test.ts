/**
 * With something connected, Session still offers to connect something else
 * (CA-X03, EX-03; the wave 2U verification, W2U-89).
 *
 * Connecting selects the new session, and the connect form is drawn only
 * while no session is selected; Connect itself is the form's, never the
 * bar's. So once a page was open, nothing on the screen led to a second
 * connection — an API beside the page — but Disconnect, or ⌘K for a person
 * who knew to look there. The packaged check of contract step 5, a page and
 * then an API from the form, waited out its four minutes for the form.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, goTo } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light", deviceScaleFactor: 1, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  const state = SEE_STATES.find((one) => one.name === "session-one");
  if (state === undefined) throw new Error("no see state session-one");
  await open(page, host, state, "light");
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("connecting something else while a session is open (W2U-89)", () => {
  it("is offered on the screen, and brings back the form with the open sessions still listed", async () => {
    await expect.poll(async () => await page.locator("#surfaces-sessions").innerText()).toContain("Page ·");
    expect(await page.locator("#connect-kinds").count(), "the form is put away while a session is shown").toBe(0);
    const another = page.locator("#surfaces-connect-another");
    expect(await another.count(), "a way to connect something else is drawn").toBe(1);
    expect(await another.isVisible()).toBe(true);
    expect((await another.innerText()).trim()).toBe("Connect something else");
    await another.click();
    await expect.poll(async () => await page.locator("#connect-kinds").count()).toBe(1);
    expect(await page.locator("#connect-kind-api").isVisible()).toBe(true);
    expect(await page.locator("#surfaces-sessions").innerText()).toContain("Page ·");
    // What is open is still said, and Do still says it is connected: a page is.
    expect(await page.locator("#session-connected").count(), "Do says it is connected").toBe(1);
    const said = (await page.locator("#workspace").innerText()).replace(/\s+/g, " ");
    expect(said).not.toContain("Nothing connected yet");
    expect(said).toContain("1 session open");
    // And from there, an API is one choice away, without Advanced.
    await page.locator("#connect-kind-api").click();
    expect(await page.locator("#surfaces-url").isVisible()).toBe(true);
    expect(await page.locator("#surfaces-advanced[open]").count()).toBe(0);
  });
});

/*
 * W3A-51, from the wave 3a re-check of W2U-89: with a page open and none
 * chosen — after Connect something else, or after going to Flows and back,
 * which clears the choice — Record and Say said "Nothing is connected, so
 * there is nothing to watch yet" beside "1 session open", Do's connected
 * mark and a status line naming the page. What is open is open, chosen or
 * not, as the mode strip and the status line already said (W2U-89).
 */
describe("Record and Say with a page open and none chosen (W3A-51)", () => {
  const says = async (mode: "record" | "say"): Promise<{ needs: string; subtitle: string }> => {
    await page.locator(`#session-mode-${mode}`).click();
    await settle(page);
    return {
      needs: (await page.locator(`#session-${mode}-needs-surface`).count()) === 0 ? "" : await page.locator(`#session-${mode}-needs-surface`).innerText(),
      subtitle: (await page.locator("#workspace").innerText()).replace(/\s+/g, " "),
    };
  };

  it("after Connect something else: neither says nothing is connected", async () => {
    const state = SEE_STATES.find((one) => one.name === "session-connect-another")!;
    await open(page, host, state, "light");
    for (const mode of ["record", "say"] as const) {
      const seen = await says(mode);
      expect(seen.needs, `${mode} says nothing is connected beside a page that is open`).not.toMatch(/Nothing is connected/);
      // Record's title line says what is open; Say draws none.
      if (mode === "record") expect(seen.subtitle).toContain("1 session open");
    }
  });

  it("after Flows and back: Record does not say nothing is connected", async () => {
    const state = SEE_STATES.find((one) => one.name === "session-one")!;
    await open(page, host, state, "light");
    await goTo(page, "flows");
    await page.locator("#rail-session").click();
    await settle(page);
    const seen = await says("record");
    expect(seen.needs, "Record says nothing is connected beside a page that is open").not.toMatch(/Nothing is connected/);
    expect(seen.subtitle).toContain("1 session open");
  });
});
