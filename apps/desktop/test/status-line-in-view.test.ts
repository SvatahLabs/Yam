/**
 * What a person must press is in view when a screen opens, and the window's
 * foot pins only what is said now (W5-602, W5-621).
 *
 * At 1280 x 800 zoomed to 200 %, a 640 x 400 page, the app is a page that
 * scrolls (W2U-13), and its status line was the page's foot: below the frame
 * on every screen. What the line says was out of view where it mattered most:
 * Session's "Yam is recording what you do on …" and Bind targets' refusal over
 * a capture (c55's and c57's frames). Pinned whole to the window's foot
 * (W5-602), it took two or three rows of the 400: the screen's description,
 * "Yam is running" and the keys. On Access it covered the waiting request's
 * only answer, "Read and allow", when the screen opened (W5-621). A
 * description is not worth the answer it covers.
 *
 * So each window the app draws, at both sizes, is measured:
 * - when it opens, the screen's primary action (on a screen with a waiting
 *   request, the request's first answer) wholly in the window, below what is
 *   pinned at the top, above what is pinned at the foot, and not drawn over;
 * - at 200 %, the foot pins nothing on a screen with nothing to say now, and
 *   never the service or the keys hints: those stay at the page's foot, where
 *   they scroll, and are in the window at the page's end;
 * - a capture's sentence, which is about now, pinned at the foot on one row,
 *   in the window at the page's top and its end, with nothing drawn under it;
 * - each control a person reaches with Tab, once focused, drawn above what is
 *   pinned at the foot.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { SEE_NOW, SEE_STATES, type SeeSize, type SeeState } from "./see/states.js";

const SIZES: readonly SeeSize[] = [
  { name: "1100x732", width: 1100, height: 732 },
  { name: "1280x800 at 200 %", width: 640, height: 400, scale: 2 },
];

/**
 * The rail's screens, opened, with nothing answered and nothing recording:
 * each says only what it is for. (session-one is reached by pressing Connect,
 * and "Connected to …" is that action's answer, which is about now.)
 */
const QUIET = ["session-empty", "session-request", "access-quiet", "access-one-request", "access-many-requests", "flows", "runs", "run", "heal", "bindings", "agents", "api", "data", "import", "settings"];

/** The states reached by scrolling to a section below the first screen: not a screen as it opens. */
const SCROLLED = [
  "session-not-ready",
  "session-linux",
  "session-macos",
  "session-macos-not-yam",
  "access-os-unread",
  "access-known-programs",
  "access-linux",
  "access-linux-not-ready",
  "access-unconfirmed",
  "access-refused-asked-again",
  "access-macos-ready",
  "access-macos-not-yam",
  "access-macos-no-input-monitoring-rows",
  "access-macos-secure-input",
];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const outOfView: string[] = [];
const under: string[] = [];
const covered: string[] = [];
const primaries: string[] = [];
const pinnedQuiet: string[] = [];
const pinnedHints: string[] = [];
const nowFaults: string[] = [];
let measured = 0;
let primariesMeasured = 0;

/** Session in Do with a capture open, begun over the API, one step written down (W5-550): what it says is about now. */
const captureState = (): SeeState => {
  const one = SEE_STATES.find((state) => state.name === "session-empty")!;
  const project = { ...(one.responses.project as Record<string, unknown>), recording: { open: [{ sessionId: "cap-9", kind: "capture" }], ended: [] } };
  return {
    ...one,
    name: "w621-capture-open",
    responses: { ...one.responses, project } as SeeState["responses"],
    reach: async (page) => {
      host.emit("w621-capture-open", { kind: "capture.step", sessionId: "cap-9", sentence: "Click the Search box" });
      await page.locator("#status-context", { hasText: "Yam is recording what you do" }).waitFor({ state: "attached", timeout: 10_000 });
      await page.waitForTimeout(400);
    },
  };
};

/**
 * What is pinned at the window's foot, if anything: an element the page keeps
 * at the bottom as it scrolls (fixed, or sticky to the bottom), with its box,
 * its text, the rows its sentence takes, and whether it carries the hints.
 */
interface Foot {
  readonly pinned: boolean;
  readonly top: number;
  readonly bottom: number;
  readonly inside: boolean;
  readonly text: string;
  readonly rows: number;
  readonly hints: boolean;
}
const footAt = (page: Page): Promise<Foot> =>
  page.evaluate(() => {
    const pinned = Array.from(document.querySelectorAll<HTMLElement>(".sv-app *")).find((one) => {
      if (one.closest("dialog, [role=dialog]") !== null || one.getClientRects().length === 0) return false;
      const style = getComputedStyle(one);
      return style.position === "fixed" || (style.position === "sticky" && style.bottom !== "auto");
    });
    if (pinned === undefined) return { pinned: false, top: window.innerHeight, bottom: window.innerHeight, inside: true, text: "", rows: 0, hints: false };
    const box = pinned.getBoundingClientRect();
    const message = pinned.querySelector("#status-context") ?? pinned;
    const range = document.createRange();
    range.selectNodeContents(message);
    const rows = new Set(Array.from(range.getClientRects()).filter((one) => one.width > 0).map((one) => Math.round(one.top + one.height / 2))).size;
    /*
     * Yam's service gone is the one foot that is pinned whole: its chip, in the
     * line's place, with what to do (W5-790; service-gone-in-view.test.ts). It
     * is said now, not a hint. Pinned beside anything else, or the keys, it is.
     */
    const goneChip = pinned.matches("#service-chip[data-service='gone']");
    const hints = !goneChip && Array.from(document.querySelectorAll<HTMLElement>("#service-chip, .sv-statusbar-keys")).some((one) => pinned.contains(one) && one.getClientRects().length > 0);
    return {
      pinned: true,
      top: Math.round(box.top),
      bottom: Math.round(box.bottom),
      inside: box.top >= -0.5 && box.bottom <= window.innerHeight + 0.5,
      text: (pinned.textContent ?? "").replace(/\s+/g, " ").trim(),
      rows,
      hints,
    };
  });

/**
 * The screen's primary action: a waiting request's first answer, where one
 * waits; otherwise the first primary button drawn. Where it is when the
 * screen opens, against what is pinned at the top and at the foot, and whether
 * what is drawn at its middle is it.
 */
const primaryAt = (page: Page): Promise<{ name: string; fault: string } | undefined> =>
  page.evaluate(() => {
    const drawn = (one: HTMLElement): boolean =>
      one.closest("dialog, [role=dialog], [inert], [hidden]") === null && one.getClientRects().length > 0 && getComputedStyle(one).visibility !== "hidden";
    // The bar's primary, where the screen has one (a stop's "Let agents act again"); then a waiting request's first answer; then the first primary drawn.
    const bar = Array.from(document.querySelectorAll<HTMLElement>(".sv-toolbar .sv-btn-primary")).filter(drawn);
    // A request is answered in the dock, in its row, or beside the list (a link names it): the first of those in the window counts.
    // In the window and drawn there: a row's answer scrolled under the screen's title line is not in view (W5-640).
    const inWindow = (one: HTMLElement): boolean => {
      const box = one.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight) return false;
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit !== null && one.contains(hit);
    };
    const answers = [
      ...Array.from(document.querySelectorAll<HTMLElement>('.sv-request-dock .sv-request-acts button, [id^="access-requests-read"]')),
      ...Array.from(document.querySelectorAll<HTMLElement>("#inspector-request-answers button")),
    ]
      .filter(drawn)
      .sort((one, other) => Number(inWindow(other)) - Number(inWindow(one)));
    const primary = bar[0] ?? answers[0] ?? Array.from(document.querySelectorAll<HTMLElement>(".sv-btn-primary")).filter(drawn)[0];
    if (primary === undefined) return undefined;
    const name = primary.id !== "" ? `#${primary.id}` : `"${(primary.textContent ?? "").trim().slice(0, 30)}"`;
    const pinnedTop = Math.max(
      0,
      ...Array.from(document.querySelectorAll<HTMLElement>(".sv-topbar, .sv-request-dock"))
        .filter((one) => one.getClientRects().length > 0 && !one.contains(primary) && ["sticky", "fixed"].includes(getComputedStyle(one).position))
        .map((one) => one.getBoundingClientRect().bottom),
    );
    const foot = Array.from(document.querySelectorAll<HTMLElement>(".sv-app *")).find((one) => {
      const style = getComputedStyle(one);
      return one.getClientRects().length > 0 && (style.position === "fixed" || (style.position === "sticky" && style.bottom !== "auto"));
    });
    const pinnedFoot = foot === undefined ? window.innerHeight : foot.getBoundingClientRect().top;
    const box = primary.getBoundingClientRect();
    const where = `y ${String(Math.round(box.top))}..${String(Math.round(box.bottom))}, x ${String(Math.round(box.left))}..${String(Math.round(box.right))}`;
    if (box.top < pinnedTop - 0.5) return { name, fault: `${name} at ${where} starts under what is pinned at the top (to y ${String(Math.round(pinnedTop))})` };
    if (box.bottom > pinnedFoot + 0.5) return { name, fault: `${name} at ${where} is below ${foot === undefined ? "the window's foot" : `what is pinned at the foot (from y ${String(Math.round(pinnedFoot))})`} at ${String(window.innerHeight)}` };
    if (box.left < -0.5 || box.right > window.innerWidth + 0.5) return { name, fault: `${name} at ${where} runs out of the window's ${String(window.innerWidth)}` };
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (hit === null || !primary.contains(hit)) return { name, fault: `${name} at ${where} is drawn over by ${hit === null ? "nothing" : `${hit.tagName.toLowerCase()}.${hit.className}`}` };
    return { name, fault: "" };
  });

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  const states = [...SEE_STATES.filter((one) => one.small !== true && one.failedToOpen === undefined), captureState()];
  await Promise.all(
    SIZES.map(async (size) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, colorScheme: "light", reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      for (const state of states) {
        await open(page, host, state, "light");
        const at = `${state.name} at ${size.name}`;
        /*
         * What a person must press, in view and uncovered: where the app
         * leaves the window once the person has done what reaches the state (a
         * session chosen below the fold, Connect pressed, a link opened), or
         * else at the page's top, as the screen opens (W5-640). Measured only
         * at the top, a failed connect's fix the app had brought into sight
         * counted as out of view; measured only where the person was, the
         * toolbar's primary above a toggle they had scrolled to did.
         */
        await settle(page);
        if (!SCROLLED.includes(state.name)) {
          const left = await primaryAt(page);
          await page.evaluate(() => window.scrollTo(0, 0));
          await settle(page);
          const primary = left === undefined || left.fault === "" ? left : await primaryAt(page);
          if (primary !== undefined) {
            primariesMeasured += 1;
            if (primary.fault !== "") primaries.push(`${at}: ${primary.fault}${left !== undefined && left.fault !== primary.fault ? `; where the app left it, ${left.fault}` : ""}`);
          }
        }
        await page.evaluate(() => window.scrollTo(0, 0));
        await settle(page);
        const top = await footAt(page);
        if (size.scale === 2) {
          if (top.pinned && QUIET.includes(state.name)) pinnedQuiet.push(`${at}: "${top.text.slice(0, 90)}" is pinned at y ${String(top.top)}..${String(top.bottom)}`);
          if (top.hints) pinnedHints.push(`${at}: the pinned foot carries the service or the keys: "${top.text.slice(0, 90)}"`);
        }
        if (state.name === "w621-capture-open") {
          if (size.scale === 2 && !top.pinned) nowFaults.push(`${at}: the capture's sentence is not pinned`);
          if (size.scale === 2 && top.pinned && !top.text.startsWith("Yam is recording what you do")) nowFaults.push(`${at}: what is pinned is "${top.text.slice(0, 90)}"`);
          if (size.scale === 2 && top.rows !== 1) nowFaults.push(`${at}: the capture's sentence takes ${String(top.rows)} rows`);
        }
        if (!top.inside) outOfView.push(`${at}, at the page's top: what is pinned at the foot is at y ${String(top.top)}..${String(top.bottom)} of ${String(size.height)}`);
        await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
        await settle(page);
        const end = await footAt(page);
        if (!end.inside) outOfView.push(`${at}, at the page's end: what is pinned at the foot is at y ${String(end.top)}..${String(end.bottom)} of ${String(size.height)}`);
        // At the page's end the status bar, with the service and the keys, is in the window.
        const bar = await page.evaluate(() => {
          const box = document.querySelector(".sv-statusbar")!.getBoundingClientRect();
          return { top: Math.round(box.top), bottom: Math.round(box.bottom), inside: box.top >= -0.5 && box.bottom <= window.innerHeight + 0.5 };
        });
        if (!bar.inside) outOfView.push(`${at}, at the page's end: the status bar is at y ${String(bar.top)}..${String(bar.bottom)} of ${String(size.height)}`);
        if (end.pinned) {
          // At the page's end, what the regions draw ends above what is pinned.
          const below = await page.evaluate((line) => {
            return Array.from(document.querySelectorAll<HTMLElement>(".sv-rail, .sv-workspace, .sv-inspector, #service-chip, .sv-statusbar-keys"))
              // What is pinned is not under itself (the gone chip, W5-790).
              .filter((one) => one.getClientRects().length > 0 && getComputedStyle(one).position !== "fixed" && one.getBoundingClientRect().bottom > line + 1)
              .map((one) => `${one.id || one.className.split(" ")[0] || "a region"} ends at y ${String(Math.round(one.getBoundingClientRect().bottom))}, under the line at ${String(line)}`);
          }, end.top);
          if (below.length > 0) under.push(`${at}: ${below.join("; ")}`);
          // What is pinned at the top, a docked request's answers and the chip's Stop, stays above it.
          const pinnedUnder = await page.evaluate((line) => {
            return Array.from(document.querySelectorAll<HTMLElement>("#access-chip-stop, #access-chip-resume, .sv-request-dock button"))
              .filter((one) => one.getClientRects().length > 0 && one.getBoundingClientRect().bottom > line + 1)
              .map((one) => `${one.id || (one.textContent ?? "").trim().slice(0, 30)} ends at y ${String(Math.round(one.getBoundingClientRect().bottom))}, under the line at ${String(line)}`);
          }, end.top);
          if (pinnedUnder.length > 0) under.push(`${at}: ${pinnedUnder.join("; ")}`);
        }
        /*
         * Each control Tab reaches, focused, is drawn above what is pinned at
         * the foot: the browser scrolls a focused control into view, and what
         * is pinned is not part of what is in view. What is under the pinned
         * top is the top's own question (W3B-24), not the foot's.
         */
        const hidden = await page.evaluate(() => {
          const isFoot = (one: HTMLElement): boolean => {
            const style = getComputedStyle(one);
            return style.position === "fixed" || (style.position === "sticky" && style.bottom !== "auto");
          };
          const footOf = (): HTMLElement | undefined => Array.from(document.querySelectorAll<HTMLElement>(".sv-app *")).find((one) => one.getClientRects().length > 0 && isFoot(one));
          const pinnedFoot = footOf();
          const pinned = ".sv-topbar, .sv-request-dock, dialog, [role=dialog], [inert]";
          const top = (): number => Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>(".sv-topbar, .sv-request-dock")).filter((one) => one.getClientRects().length > 0 && getComputedStyle(one).position === "sticky").map((one) => one.getBoundingClientRect().bottom));
          const foot = (): number => (pinnedFoot === undefined ? window.innerHeight : pinnedFoot.getBoundingClientRect().top);
          const controls = Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')).filter(
            (one) =>
              one.closest(pinned) === null &&
              (pinnedFoot === undefined || !pinnedFoot.contains(one)) &&
              one.getClientRects().length > 0 &&
              !(one as HTMLButtonElement).disabled &&
              one.tabIndex >= 0 &&
              getComputedStyle(one).visibility !== "hidden",
          );
          const out: string[] = [];
          for (const one of controls) {
            one.focus();
            if (document.activeElement !== one) continue;
            const box = one.getBoundingClientRect();
            const name = one.id !== "" ? `#${one.id}` : `${one.tagName.toLowerCase()} "${(one.textContent ?? "").trim().slice(0, 30)}"`;
            // What fits above the foot ends above it; what is taller starts above it.
            const seen = box.height <= foot() - top() ? box.bottom <= foot() + 1 : box.top < foot() - 1;
            if (!seen) out.push(`${name} at y ${String(Math.round(box.top))}..${String(Math.round(box.bottom))}, the foot at ${String(Math.round(foot()))}`);
          }
          (document.activeElement as HTMLElement | null)?.blur();
          return { out, count: controls.length };
        });
        measured += hidden.count;
        if (hidden.out.length > 0) covered.push(`${at}: ${hidden.out.slice(0, 4).join("; ")}${hidden.out.length > 4 ? ` and ${String(hidden.out.length - 4)} more` : ""}`);
      }
      await context.close();
    }),
  );
}, 900_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("what a person must press is in view, and the foot pins only what is said now (W5-602, W5-621)", () => {
  it("has each screen's primary action, or a waiting request's answer, in view and uncovered when it opens, at 1100x732 and at 200 %", () => {
    // No screen is let off (W5-640): a Session screen at 200 % under a tall panel, or a linked request at 1100, fails here.
    expect(primaries).toEqual([]);
    expect(primariesMeasured).toBeGreaterThan(80);
  });
  it("pins nothing at the foot at 200 % on a screen with nothing to say now, and never the service or the keys", () => {
    expect(pinnedQuiet).toEqual([]);
    expect(pinnedHints).toEqual([]);
  });
  it("pins a capture's sentence at the foot at 200 %, on one row", () => {
    expect(nowFaults).toEqual([]);
  });
  it("keeps what is pinned at the foot, and the status bar at the page's end, wholly in the window", () => {
    expect(outOfView).toEqual([]);
  });
  it("has nothing drawn under what is pinned at the foot at the page's end, and covers nothing pinned at the top", () => {
    expect(under).toEqual([]);
  });
  it("leaves each control Tab reaches drawn above the foot once focused", () => {
    expect(measured).toBeGreaterThan(500);
    expect(covered).toEqual([]);
  });
});
