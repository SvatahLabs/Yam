/**
 * The small window shows what a request asks, and allows it once it has been
 * read (design §7.1, §16.2; W2U-47, W3A-20; W3B-49).
 *
 * Where the desktop has no tray, the small window is where a person answers
 * while an agent uses the screen. It kept the answers in sight (W2U-73,
 * W3A-46) and held *Allow* until every ask had been on screen (W3A-20) — and
 * at 380×300 and 380×254 it gave what is asked a box 42 to 54 px tall, filled
 * by who asks: not one ask, nor one line of what a batch would do, was in
 * sight, and *Allow* waited for a list the window did not show ("Read the
 * whole request before allowing it: 5 more asks below."). The look checker
 * found it in the wave 3b verification. Its line saying why was cut by the
 * panel's own edge at 380×254 too (W3B-25).
 *
 * Every small-window state with a request waiting, at both of the window's
 * sizes: what it asks begins in sight, in a box that scrolls; Stop, Deny,
 * More answers and the line saying why Allow waits are whole in sight; and
 * once the box has been scrolled to its end, Allow is offered. Where it
 * arrives, the box ends between two lines: none is half under its foot (W3B-98).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { SEE_NOW, SEE_STATES, SMALL_WINDOW_SIZES } from "./see/states.js";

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

/** Whether the element is whole in sight: inside the window and inside every box around it that hides what overflows. */
const whole = async (page: Page, selector: string): Promise<boolean> =>
  page.evaluate((one) => {
    const element = document.querySelector(one);
    if (element === null) return false;
    const box = element.getBoundingClientRect();
    let top = 0;
    let bottom = window.innerHeight;
    let left = 0;
    let right = window.innerWidth;
    for (let at = element.parentElement; at !== null; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (!/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
      const clip = at.getBoundingClientRect();
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
    return box.height > 0 && box.top >= top - 1 && box.bottom <= bottom + 1 && box.left >= left - 1 && box.right <= right + 1;
  }, selector);

/** The small window's states; those with a request waiting are read. */
const SMALL = SEE_STATES.filter((one) => one.small === true && one.unanswered === undefined);

describe("the small window shows what a request asks before it offers Allow (W3B-49)", () => {
  for (const size of SMALL_WINDOW_SIZES) {
    it(`at ${size.name}`, async () => {
      const found: string[] = [];
      let drawn = 0;
      for (const state of SMALL) {
        host.set(state.name, state.responses);
        const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, reducedMotion: "reduce" });
        await context.addInitScript(bridgeScript());
        const page = await context.newPage();
        await page.clock.setFixedTime(new Date(SEE_NOW));
        await page.goto(`${host.origin}/?state=${state.name}&small=1#${new URLSearchParams({ state: state.name, theme: "light" }).toString()}`);
        await page.locator("#small-window").waitFor({ timeout: 30_000 });
        await settle(page);
        if ((await page.locator("#request-panel").count()) === 0) {
          await context.close();
          continue;
        }
        drawn += 1;
        const at = `${state.name} ${size.name}`;
        /*
         * What it asks is in a box that scrolls, four lines tall at the least, and
         * begins in sight where it arrives: the first ask whole, under who asks —
         * or, where who asks and what it must say first (a stop, another copy, a
         * lookalike's mark) take that box, a box's height of scrolling below it.
         */
        const box = await page.evaluate(() => {
          const body = document.querySelector<HTMLElement>("#request-panel-body")!.getBoundingClientRect();
          const ask = document.querySelector<HTMLElement>("#request-panel li[data-ask='0']")!.getBoundingClientRect();
          const line = parseFloat(getComputedStyle(document.querySelector<HTMLElement>("#request-panel li[data-ask='0']")!).lineHeight) || 18;
          // The box's own floor (W4-22, W5-1272): what keeps four lines where the window has no more room to give it.
          const floor = parseFloat(getComputedStyle(document.querySelector<HTMLElement>("#request-panel-body")!).minHeight) || 0;
          return { height: body.height, line, floor, before: ask.top - body.top, below: ask.bottom - body.bottom };
        });
        if (box.height < 4 * box.line - 1) found.push(`${at}: what is asked has a box ${String(Math.round(box.height))} px tall, under four lines`);
        if (box.floor < 4 * box.line - 1) found.push(`${at}: what is asked may shrink to ${String(Math.round(box.floor))} px, under four lines (W4-22)`);
        if (!(await whole(page, "#request-panel li[data-ask='0']")) && !(box.before > box.height / 2 && box.below <= box.height)) found.push(`${at}: not one ask in sight`);
        // Stop, or Resume while every agent is stopped: the chip's one control.
        const chip = (await page.locator("#access-chip-stop").count()) > 0 ? "#access-chip-stop" : "#access-chip-resume";
        for (const one of [chip, "#request-panel-deny", "#request-panel-more"]) if (!(await whole(page, one))) found.push(`${at}: ${one} not whole in sight`);
        const held = (await page.locator("#request-panel-unread").count()) > 0;
        if (held && !(await whole(page, "#request-panel-unread"))) found.push(`${at}: why Allow waits is cut (W3B-25)`);
        /*
         * Why Allow waits says what is still unseen, each by what it is (W4-64):
         * "4 more asks below" was said where one ask and three lines of what a
         * batch would do were below it, and a person scrolled for asks that
         * were not there. Unseen is what the hook counts: its end below what
         * shows, nothing having been scrolled yet.
         */
        if (held) {
          const unseen = await page.evaluate(() => {
            const list = document.querySelector<HTMLElement>("#request-panel-wants")!;
            let bottom = window.innerHeight;
            for (let at = list.parentElement; at !== null; at = at.parentElement) {
              const style = getComputedStyle(at);
              if (/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) bottom = Math.min(bottom, at.getBoundingClientRect().bottom);
            }
            const below = (selector: string): number => [...document.querySelectorAll<HTMLElement>(selector)].filter((one) => one.getBoundingClientRect().bottom > bottom + 1).length;
            const note = document.querySelector<HTMLElement>("#request-panel-unread")!;
            return { asks: below("#request-panel-wants li[data-ask]"), lines: below("#request-panel-would li[data-ask]"), said: note.textContent ?? "", title: note.title };
          });
          for (const words of [unseen.said, unseen.title]) {
            const count = (pattern: RegExp): number => Number(pattern.exec(words)?.[1] ?? 0);
            const said = { asks: count(/(\d+) more asks?\b/), lines: count(/(\d+) more lines?\b/) };
            if (said.asks !== unseen.asks || said.lines !== unseen.lines) found.push(`${at}: "${words}" with ${String(unseen.asks)} asks and ${String(unseen.lines)} lines of what it would do below (W4-64)`);
          }
          // And in one line, where what is asked keeps its room (W3B-49): the whole sentence is a hover away.
          const lines = await page.evaluate(() => {
            const note = document.querySelector<HTMLElement>("#request-panel-unread")!;
            return Math.round(note.getBoundingClientRect().height / (parseFloat(getComputedStyle(note).lineHeight) || 18));
          });
          if (lines > 1) found.push(`${at}: "${unseen.said}" takes ${String(lines)} lines (W3B-49)`);
        }
        /*
         * No line of text half under the box's foot where the request arrives
         * (W3B-98): what scrolls ends between two lines, so the last one in
         * sight is whole and the shade says more is below. "1 more waiting on
         * Access" was drawn cut through the middle at 380×254.
         */
        for (const line of await page.evaluate(() => {
          const body = document.querySelector<HTMLElement>("#request-panel-body")!;
          const foot = body.getBoundingClientRect().bottom;
          const halves: string[] = [];
          const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            if ((node.textContent ?? "").trim() === "" || node.parentElement?.closest(".sv-visually-hidden") !== null) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) if (rect.height > 0 && rect.top < foot - 2 && rect.bottom > foot + 2) halves.push(`"${(node.textContent ?? "").trim().slice(0, 40)}" ${String(Math.round(foot - rect.top))} of ${String(Math.round(rect.height))} px in sight`);
          }
          return halves;
        }))
          found.push(`${at}: a line half under the foot of what is asked (W3B-98): ${line}`);
        if (process.env["YAM_SEE_SHOTS"]) await page.screenshot({ path: `${process.env["YAM_SEE_SHOTS"]}/small-read-${state.name}-${size.name}.png` });
        // Read it: scroll what is asked to its end, a step at a time, as a person does.
        for (let step = 0; step < 80; step += 1) {
          const end = await page.evaluate(() => {
            const body = document.querySelector<HTMLElement>("#request-panel-body")!;
            body.scrollTop += 24;
            return body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
          });
          await page.waitForTimeout(20);
          if (end) break;
        }
        await page.waitForTimeout(150);
        if (await page.locator("#request-panel-allow-disconnect").isDisabled()) found.push(`${at}: Allow still held with what is asked read to its end`);
        for (const one of [chip, "#request-panel-deny"]) if (!(await whole(page, one))) found.push(`${at}: ${one} not whole in sight once read`);
        await context.close();
      }
      expect(drawn, "no small-window state drew a request").toBeGreaterThan(3);
      expect(found, "a person in the small window would meet these").toEqual([]);
    }, 300_000);
  }
});
