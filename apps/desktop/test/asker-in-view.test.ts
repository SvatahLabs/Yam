/**
 * Wherever Allow can be pressed, the agent that asks is named in view (W5-933).
 *
 * The coordinator's look at c81's frames (final-c81-four-asks-shown-darwin-
 * 1280x800-at-200): after "Show the rest" (W5-822) Session's request card
 * scrolled to "It would …", and "Cursor asks you to" went above the box's top
 * while Allow was live; the only agent named in view was the top bar's chip,
 * "Claude Code is using TextEdit", another agent. A person deciding on Allow
 * must see who they allow (W5-660's rule: a name where a person decides).
 *
 * Measured in the real renderer, in headless Chromium: Session's card with
 * four asks at 1100x732, at 1280x800 at 200 % and at GNOME's 1214x550 at
 * scale 2, after Show the rest and after the box is scrolled to its end; the
 * small window at its sizes, scrolled to its end; and Access's inspector after
 * a row's "Read and allow". Each time Allow is enabled, who asks is whole in
 * sight: inside the window, inside every box around it that hides what
 * overflows, and the element drawn at its middle.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, SMALL_WINDOW_SIZES, type SeeSize, type SeeState } from "./see/states.js";

const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
} as const;
const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800-at-200", width: 640, height: 400, scale: 2 },
  { name: "gnome-1214x550-at-200", width: 1214, height: 550, scale: 2 },
];

type Raw = Record<string, unknown>;
/** p2d's request (as request-asks-in-view.test.ts has it): Cursor, not paired, asks four things for one task. */
function fourAsks(): SeeState {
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

/** Where an Allow is enabled in `scope`, whether `who` is whole in sight; a fault, or undefined. */
async function askerInSight(page: Page, scope: string, who: string): Promise<string | undefined> {
  return page.evaluate(
    ({ scope, who }) => {
      const allow = Array.from(document.querySelectorAll<HTMLButtonElement>(`${scope} button[id*="-allow"]`)).find((one) => !one.disabled && one.getBoundingClientRect().height > 0);
      if (allow === undefined) return `no Allow is enabled in ${scope}: "${(document.querySelector(`${scope} .sv-request-inert`)?.textContent ?? "").trim()}"`;
      const name = document.querySelector<HTMLElement>(who);
      if (name === null) return `${who} is not drawn while Allow is live`;
      const r = name.getBoundingClientRect();
      let top = 0;
      let bottom = innerHeight;
      for (let at = name.parentElement; at !== null; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (!/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
        const box = at.getBoundingClientRect();
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      if (r.top < top - 0.5 || r.bottom > bottom + 0.5) return `who asks ("${(name.textContent ?? "").trim()}") is at y ${Math.round(r.top)}..${Math.round(r.bottom)}, what shows is ${Math.round(top)}..${Math.round(bottom)}, while "${(allow.textContent ?? "").trim()}" is live`;
      const hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 12), r.top + r.height / 2);
      if (hit === null || !(name.contains(hit) || hit.contains(name))) return `who asks is under ${hit === null ? "nothing" : `${hit.tagName.toLowerCase()}#${hit.id}`}`;
      return undefined;
    },
    { scope, who },
  );
}

async function windowFor(state: SeeState, size: SeeSize, system: keyof typeof AGENT): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce", userAgent: AGENT[system] });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  await open(page, host, state, "light");
  return { page, close: () => context.close() };
}

describe("who asks is in view wherever Allow can be pressed (W5-933)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: Session's card after Show the rest and at its end, the small window, Access's inspector`, async () => {
      const faults: string[] = [];
      for (const size of SIZES) {
        const { page, close } = await windowFor(fourAsks(), size, system);
        try {
          await page.locator("#request-panel").waitFor({ timeout: 20_000 });
          await settle(page);
          const rest = page.locator("#request-panel-read-rest");
          if ((await rest.count()) > 0) {
            await rest.click();
            await page.waitForTimeout(300);
            const shown = await askerInSight(page, "#request-panel", "#request-panel-agent");
            if (shown !== undefined) faults.push(`${size.name}, after Show the rest: ${shown}`);
          }
          await page.evaluate(() => {
            const body = document.querySelector<HTMLElement>("#request-panel-body")!;
            body.scrollTop = body.scrollHeight;
          });
          await page.waitForTimeout(300);
          const end = await askerInSight(page, "#request-panel", "#request-panel-agent");
          if (end !== undefined) faults.push(`${size.name}, scrolled to its end: ${end}`);
        } finally {
          await close();
        }
      }
      // The small window, where the desktop has no tray (W3B-49): who asks is in what scrolls.
      for (const size of SMALL_WINDOW_SIZES) {
        const { page, close } = await windowFor({ ...fourAsks(), name: "small-four-asks", small: true }, size, system);
        try {
          await page.locator("#request-panel").waitFor({ timeout: 20_000 });
          await page.evaluate(() => {
            const body = document.querySelector<HTMLElement>("#request-panel-body")!;
            body.scrollTop = body.scrollHeight;
          });
          await page.waitForTimeout(300);
          const end = await askerInSight(page, "#request-panel", "#request-panel-agent");
          if (end !== undefined) faults.push(`small window ${size.name}, scrolled to its end: ${end}`);
        } finally {
          await close();
        }
      }
      // Access's inspector, opened at its answers by a row's Read and allow (W5-151).
      for (const size of SIZES) {
        const state = SEE_STATES.find((one) => one.name === "access-one-request")!;
        const { page, close } = await windowFor(state, size, system);
        try {
          const read = page.locator('[id^="access-requests-read"]').first();
          await read.click({ timeout: 5_000 });
          await page.waitForTimeout(400);
          // Where Read and allow leaves it, if Allow is live there (whether it is, at 200 %, is W5-940's).
          const landed = await askerInSight(page, "#inspector-request", "#inspector-request-heading");
          if (landed !== undefined && !landed.startsWith("no Allow")) faults.push(`Access ${size.name}, after Read and allow: ${landed}`);
          // And a little further on, as a person's wheel moves the page.
          await page.mouse.move(size.width / 2, size.height / 2);
          await page.mouse.wheel(0, 60);
          await page.waitForTimeout(300);
          const on = await askerInSight(page, "#inspector-request", "#inspector-request-heading");
          if (on !== undefined && !on.startsWith("no Allow")) faults.push(`Access ${size.name}, scrolled on: ${on}`);
        } finally {
          await close();
        }
      }
      expect(faults).toEqual([]);
    }, 240_000);
  }
});

/**
 * What Show the rest brings in is not drawn under who asks (W5-941). The
 * coordinator's look at c83's frames (final-c83-four-asks-shown-darwin-
 * 1280x800-at-200): after Show the rest, "It would" sat half under the pinned
 * "Cursor asks you to", whose painted gap below it covered the heading's top.
 * A line of the card cut by the pinned line's painted edge is a fault.
 */
async function cutByPinned(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>("#request-panel-body");
    const pinned = body?.querySelector<HTMLElement>(":scope > .sv-request-top");
    if (body === null) return "no #request-panel-body";
    // Where who asks heads the card outside what scrolls (the full card), nothing is pinned.
    if (pinned === null || pinned === undefined) return undefined;
    const style = getComputedStyle(pinned);
    // Only where it is pinned (the compact card, the small window); elsewhere it scrolls away with the rest.
    if (style.position !== "sticky") return undefined;
    const shadow = /(-?[\d.]+)px\s+(-?[\d.]+)px/.exec(style.boxShadow);
    const painted = pinned.getBoundingClientRect().bottom + Math.max(0, shadow === null ? 0 : Number(shadow[2]));
    for (const line of Array.from(body.querySelectorAll<HTMLElement>(".sv-request-wants > .sv-request-src, [data-ask]"))) {
      const r = line.getBoundingClientRect();
      if (r.height === 0) continue;
      if (r.top < painted - 0.5 && r.bottom > painted + 0.5) return `"${(line.textContent ?? "").trim().slice(0, 40)}" at y ${r.top.toFixed(1)}..${r.bottom.toFixed(1)} is cut by who asks, painted to y ${painted.toFixed(1)}`;
    }
    return undefined;
  });
}

describe("what Show the rest brings in is not under who asks (W5-941)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: each Show the rest leaves the next line whole below the pinned asker`, async () => {
      const faults: string[] = [];
      let pressed = 0;
      for (const size of SIZES) {
        const { page, close } = await windowFor(fourAsks(), size, system);
        try {
          await page.locator("#request-panel").waitFor({ timeout: 20_000 });
          await settle(page);
          for (let press = 1; press <= 4; press++) {
            const rest = page.locator("#request-panel-read-rest");
            if ((await rest.count()) === 0 || !(await rest.isEnabled())) break;
            await rest.click();
            pressed++;
            await page.waitForTimeout(300);
            const cut = await cutByPinned(page);
            if (cut !== undefined) faults.push(`${size.name}, Show the rest ${press}: ${cut}`);
          }
        } finally {
          await close();
        }
      }
      expect(pressed).toBeGreaterThan(0);
      expect(faults).toEqual([]);
    }, 240_000);
  }
});

/**
 * Who asks stays in view with Access's inspector scrolled to its end, at every
 * width the app takes (W5-1084). g8 on GNOME at 1100x732, scale 1 (s5c a4-4):
 * the side inspector, which holds the request, You and Recent, was scrolled to
 * its end, and "Request from claude-code" went to y −421 while Allow once and
 * Allow until it disconnects stayed in view and enabled. c83 had pinned the
 * heading only where the inspector is part of the page (narrow, or short).
 */
const EVERY_WIDTH: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1920x1080", width: 1920, height: 1080 },
  { name: "1100x560", width: 1100, height: 560 },
  ...SIZES.slice(1),
];

/** An enabled Allow in `scope` that a person can see and press, by its words; or undefined. */
async function allowInSight(page: Page, scope: string): Promise<string | undefined> {
  return page.evaluate((scope) => {
    for (const allow of Array.from(document.querySelectorAll<HTMLButtonElement>(`${scope} button[id*="-allow"]`))) {
      const r = allow.getBoundingClientRect();
      if (allow.disabled || r.height === 0) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit !== null && allow.contains(hit)) return (allow.textContent ?? "").trim();
    }
    return undefined;
  }, scope);
}

describe("who asks stays in view with Access's inspector scrolled to its end (W5-1084)", () => {
  for (const system of ["darwin", "linux"] as const) {
    it(`on ${system}: at 1100x732, the wide layouts and the narrow ones, each scroll area at its end`, async () => {
      const faults: string[] = [];
      let moved = 0;
      for (const size of EVERY_WIDTH) {
        const state = SEE_STATES.find((one) => one.name === "access-one-request")!;
        const { page, close } = await windowFor(state, size, system);
        try {
          await page.locator('[id^="access-requests-read"]').first().click({ timeout: 5_000 });
          await page.waitForTimeout(400);
          // As g8's rig did: every box that scrolls, and the page, to its end.
          moved = Math.max(
            moved,
            await page.evaluate(() => {
              let most = 0;
              for (const box of [document.scrollingElement, ...Array.from(document.querySelectorAll<HTMLElement>("main, aside, [class*=scroll], [class*=inspector]"))]) {
                if (box === null) continue;
                const before = box.scrollTop;
                box.scrollTop = box.scrollHeight;
                most = Math.max(most, box.scrollTop - before);
              }
              return most;
            }),
          );
          await page.waitForTimeout(300);
          const allow = await allowInSight(page, "#inspector-request");
          if (allow === undefined) continue;
          const shown = await askerInSight(page, "#inspector-request", "#inspector-request-heading");
          if (shown !== undefined) faults.push(`Access ${size.name}, scrolled to its end, "${allow}" in sight: ${shown}`);
        } finally {
          await close();
        }
      }
      expect(moved, "nothing scrolled: the case proves nothing").toBeGreaterThan(0);
      expect(faults).toEqual([]);
    }, 240_000);
  }
});
