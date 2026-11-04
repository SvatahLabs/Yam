/**
 * Session's request card at 200 % gives what it asks the room to be read (W5-704).
 *
 * On the macOS guest (p2d, r2-four-asks-200.png), at 1280×800 zoomed to 200 %,
 * an unpaired agent asked four things. The card kept who asks, "asks you" on
 * a line of its own, the long "Read the whole request …" note and the guard
 * outside what scrolls, so the four asks and what it would do sat in a box 74
 * px tall holding 337: an ask and a half at a time, the first line cut under
 * "asks you", and Allow waited for that box to be scrolled four times over.
 *
 * Measured in the real renderer, as opened: at 200 % the box that scrolls
 * holds who asks with what is asked and is at least 40 % of the window's
 * height; the card says, in one line, how much is left to read; Deny is in
 * view and not under
 * anything; and once the box is scrolled to its end, every ask has been in
 * view and Allow is enabled, in view and not under anything.
 *
 * And what it would do (W5-822, c79's final-c79-four-asks-*-1280x800-at-200):
 * at 200 % "It would" showed one line over "Read the rest to allow it: 3 more
 * lines below.", and nothing said the box scrolls; at 1100x732 one line too,
 * over "Scroll what it asks to its end.". The line offers Show the rest, at
 * both sizes, which brings what it would do into the box, whole, and Allow is
 * then the person's.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize, type SeeState } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

type Raw = Record<string, unknown>;
/** p2d's request: an agent that is not paired asks four things for one task, with what it would do and its own words. */
export function fourAsks(): SeeState {
  const one = SEE_STATES.find((state) => state.name === "session-request")!;
  const access = JSON.parse(JSON.stringify(one.responses.access)) as Raw;
  const status = access["status"] as Raw;
  const first = (status["requests"] as Raw[])[0]!;
  status["requests"] = [
    {
      ...first,
      id: "ar_four",
      principal: "p_cursor",
      batch: "sha256:four",
      asks: [
        { permission: "screen.view", scope: ["TextEdit"] },
        { permission: "input.pointer", scope: ["TextEdit"] },
        { permission: "input.keyboard", scope: ["TextEdit"] },
        { permission: "clipboard.read", scope: [] },
      ],
      preview: ["see the windows of TextEdit", "move and click your pointer in TextEdit", "type in TextEdit", "read what is on your clipboard"],
      risk: "high",
      reason: { text: "p2d: four things for one task", by: "agent" },
    },
  ];
  return { ...one, name: "session-four-asks", responses: { ...one.responses, access } as SeeState["responses"] };
}

describe("Session's request card gives four asks the room to be read at 200 % (W5-704)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: what scrolls, what is left to read, Deny, then Allow`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        try {
          await page.clock.setFixedTime(new Date(SEE_NOW));
          await open(page, host, fourAsks(), "light");
          await page.locator("#request-panel").waitFor({ timeout: 20_000 });
          await settle(page);
          const opened = await page.evaluate(() => {
            const faults: string[] = [];
            const body = document.querySelector<HTMLElement>("#request-panel-body")!;
            const scrolls = body.scrollHeight > body.clientHeight + 1;
            const who = document.querySelector<HTMLElement>("#request-panel-agent");
            const inside = (one: Element | null): boolean => one !== null && body.contains(one);
            const covered = (selector: string): string | undefined => {
              const e = document.querySelector<HTMLElement>(selector);
              if (e === null) return `${selector} not drawn`;
              const r = e.getBoundingClientRect();
              if (r.top < 0 || r.bottom > innerHeight) return `${selector} at y ${Math.round(r.top)}..${Math.round(r.bottom)} of ${innerHeight}`;
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return hit !== null && e.contains(hit) ? undefined : `${selector} under ${hit === null ? "nothing" : hit.tagName.toLowerCase()}`;
            };
            // The window as short as 1280×800 at 200 % (W5-704): a 1100×732 window gives the dock 45 % of itself, as it always has.
            if (scrolls && innerHeight <= 600) {
              if (body.clientHeight < innerHeight * 0.4) faults.push(`what is asked scrolls in a box ${body.clientHeight} px tall holding ${body.scrollHeight}, in a window ${innerHeight} tall`);
              if (!inside(who)) faults.push("who asks is outside what scrolls, above it");
              const note = (document.querySelector("#request-panel-unread")?.textContent ?? "").trim();
              if (!/more (asks?|lines?)/.test(note)) faults.push(`the card does not say how much is left to read: "${note}"`);
              const line = document.querySelector<HTMLElement>("#request-panel-unread");
              if (line !== null && line.getBoundingClientRect().height > 2 * parseFloat(getComputedStyle(line).lineHeight || "20") - 1) faults.push(`what is left to read takes ${Math.round(line.getBoundingClientRect().height)} px, more than a line`);
            }
            const deny = covered("#request-panel-deny");
            if (deny !== undefined) faults.push(`Deny: ${deny}`);
            /*
             * Why Allow waits, beside it (W5-793): at 200 % "Read the rest to
             * allow it" was under More answers, a row below the greyed buttons.
             */
            const allow = document.querySelector<HTMLButtonElement>('#request-panel button[id^="request-panel-allow"]');
            const why = document.querySelector<HTMLElement>("#request-panel-unread");
            if (allow !== null && why !== null && allow.disabled) {
              const a = allow.getBoundingClientRect();
              const w = why.getBoundingClientRect();
              const under = w.top >= a.bottom - 0.5;
              const gap = under ? w.top - a.bottom : a.top - w.bottom;
              const between = Array.from(document.querySelectorAll<HTMLElement>("#request-panel button")).filter((one) => {
                const r = one.getBoundingClientRect();
                return r.height > 0 && one !== allow && (under ? r.top >= a.bottom - 0.5 && r.bottom <= w.top + 0.5 : r.top >= w.bottom - 0.5 && r.bottom <= a.top + 0.5);
              });
              // Beside: nothing between, and less than a button's height apart.
              if (gap > 20 || between.length > 0) faults.push(`why Allow waits is ${Math.round(gap)} px ${under ? "below" : "above"} it, with ${between.map((one) => `"${(one.textContent ?? "").trim()}"`).join(", ") || "nothing"} between`);
            }
            return faults;
          });
          for (const one of opened) faults.push(`${size.name}: ${one}`);
          // How to read the rest, said and offered where Allow waits (W5-822): one press brings what it would do into view.
          {
            const rest = page.locator("#request-panel-read-rest");
            if ((await rest.count()) === 0) faults.push(`${size.name}: nothing offers to show the rest beside "${(await page.locator("#request-panel-unread").textContent()) ?? ""}"`);
            else {
              await rest.click();
              await page.waitForTimeout(300);
              const shown = await page.evaluate(() => {
                const faults: string[] = [];
                const body = document.querySelector<HTMLElement>("#request-panel-body")!.getBoundingClientRect();
                const lines = Array.from(document.querySelectorAll<HTMLElement>("#request-panel-would li"));
                for (const line of lines) {
                  const r = line.getBoundingClientRect();
                  if (r.top < body.top - 0.5 || r.bottom > body.bottom + 0.5) faults.push(`after Show the rest, "${(line.textContent ?? "").trim()}" is at y ${Math.round(r.top)}..${Math.round(r.bottom)}, the box ${Math.round(body.top)}..${Math.round(body.bottom)}`);
                }
                const allow = document.querySelector<HTMLButtonElement>('#request-panel button[id^="request-panel-allow"]');
                if (allow?.disabled !== false) faults.push(`after Show the rest Allow still waits: ${(document.querySelector("#request-panel-unread")?.textContent ?? "").trim()}`);
                return faults;
              });
              for (const one of shown) faults.push(`${size.name}: ${one}`);
            }
          }
          // Read to its end, as a person scrolls it: Allow is then theirs.
          await page.evaluate(() => {
            const body = document.querySelector<HTMLElement>("#request-panel-body")!;
            body.scrollTop = body.scrollHeight;
          });
          await page.waitForTimeout(300);
          const read = await page.evaluate(() => {
            const faults: string[] = [];
            const allow = Array.from(document.querySelectorAll<HTMLButtonElement>('#request-panel button[id^="request-panel-allow"]'))[0];
            if (allow === undefined) return ["Allow: not drawn"];
            if (allow.disabled) faults.push(`Allow still waits after the asks were read: ${(document.querySelector("#request-panel-unread")?.textContent ?? "").trim()}`);
            const r = allow.getBoundingClientRect();
            if (r.top < 0 || r.bottom > innerHeight) faults.push(`Allow at y ${Math.round(r.top)}..${Math.round(r.bottom)} of ${innerHeight}`);
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (hit === null || !allow.contains(hit)) faults.push(`Allow under ${hit === null ? "nothing" : hit.tagName.toLowerCase()}`);
            return faults;
          });
          for (const one of read) faults.push(`${size.name}: ${one}`);
        } finally {
          await context.close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
