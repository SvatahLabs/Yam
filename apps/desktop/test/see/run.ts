/**
 * Every state, at both sizes and in both themes, measured (CA-X01); and at
 * 1100×760, and the first-use states at smaller windows too (W2U-13); and the
 * small window's states at its own size (W2U-73).
 *
 * One browser; one context per size and theme; one page load per state. What
 * comes back is a list of findings keyed so a ledger can name them: the state,
 * the rule and the elements, without the size and theme they were seen at
 * (those are kept beside, for the report), so a defect seen at both sizes is
 * one line to fix, not four.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { chipOf, fakeService, screenById, type AccessState } from "@svatah/yam-screens";
import { bridgeScript, buildRenderer, settle, startHost, type SeeHost } from "./host.js";
import { findingsOf, type SeeFinding } from "./findings.js";

export type { SeeFinding };
import { ALL_SIZES, SEE_NOW, SEE_STATES, SEE_THEMES, sizesOf, type SeeState } from "./states.js";

export interface SeeReport {
  readonly findings: SeeFinding[];
  /** How many state, size and theme triples were drawn and measured. */
  readonly measured: number;
  /** How many there should have been: each state at each of its sizes, in both themes. */
  readonly planned: number;
  readonly states: readonly string[];
}

let opened = 0;

/*
 * What a page said went wrong, kept from when it was opened, for the message
 * when its window never draws (CI run 50374484248: "#rail-flows" not drawn in
 * 30 s, and nothing said why).
 */
const TROUBLE = new WeakMap<Page, string[]>();
function troubleOf(page: Page): string[] {
  let said = TROUBLE.get(page);
  if (said === undefined) {
    const kept: string[] = [];
    said = kept;
    TROUBLE.set(page, kept);
    const keep = (line: string): void => {
      kept.push(line.slice(0, 300));
      if (kept.length > 5) kept.shift();
    };
    page.on("pageerror", (error) => keep(`page error: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") keep(`console: ${message.text()}`);
    });
    // A request the next state's load cancels (the event stream, net::ERR_ABORTED) is no trouble.
    page.on("requestfailed", (request) => {
      const why = request.failure()?.errorText ?? "no reason";
      if (!why.includes("ERR_ABORTED")) keep(`request failed: ${request.url()} (${why})`);
    });
    page.on("crash", () => keep("the page crashed"));
  }
  return said;
}

/** Wait for what a window draws once it is open, and say what the page showed if it never comes. */
async function drawnOrSaid(page: Page, selector: string, state: SeeState): Promise<void> {
  try {
    await page.locator(selector).first().waitFor({ timeout: 30_000 });
  } catch (error) {
    const shown = await Promise.race([
      page
        .evaluate(() => `${document.readyState}, ${String(document.getElementsByTagName("*").length)} elements, saying "${(document.body?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 200)}"`)
        .catch((why: unknown) => `not readable (${String(why).slice(0, 120)})`),
      new Promise<string>((done) => setTimeout(() => done("not answering in 5 s"), 5_000).unref()),
    ]);
    const trouble = troubleOf(page);
    throw new Error(`${state.name}: ${selector} was not drawn in 30 s. The page at ${page.url()} was ${shown}; ${trouble.length === 0 ? "it reported no error" : trouble.join("; ")}`, { cause: error });
  }
}

/** Open a state in a page, and reach it as a person does. */
export async function open(page: Page, host: SeeHost, state: SeeState, theme: string): Promise<void> {
  // A state that changes once reached is the host's under a name of its own: the pass draws each size and theme at once (W5-1263).
  const key = state.then === undefined ? state.name : `${state.name}--${(opened += 1)}`;
  host.set(key, state.responses);
  const hash = new URLSearchParams({
    state: key,
    theme,
    ...(state.failedToOpen === undefined ? {} : { failed: state.failedToOpen }),
    ...(state.firstRun === undefined ? {} : { firstRun: "1", recents: JSON.stringify(state.firstRun.recents) }),
    ...(state.unanswered === undefined ? {} : { unanswered: state.unanswered }),
    ...(state.noMark === undefined ? {} : { noMark: state.noMark }),
  });
  const address = `${host.origin}/?state=${encodeURIComponent(key)}${state.small === true ? "&small=1" : ""}#${hash.toString()}`;
  troubleOf(page);
  // Windows can run out of socket buffers for a moment on a busy runner (ERR_NO_BUFFER_SPACE, CI run
  // 48717517199): that is the machine, not the page, so it is asked again, a few times, before failing.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await page.goto(address);
      break;
    } catch (error) {
      if (attempt >= 4 || !String(error).includes("ERR_NO_BUFFER_SPACE")) throw error;
      await new Promise<void>((done) => setTimeout(done, 1_000 * attempt));
    }
  }
  await drawnOrSaid(page, state.small === true ? "#small-window" : state.failedToOpen === undefined ? "#rail-flows" : "#screen-welcome, .sv-welcome", state);
  // Until it has settled, not for a fixed while (W2U-67): fonts in, the service's answers drawn, nothing moving.
  await settle(page);
  if (state.reach !== undefined) {
    await state.reach(page);
    await settle(page);
  }
  // And what changes once it is reached (W5-1263): the service killed under `yam serve`, as a person would meet it.
  if (state.then !== undefined) {
    if (state.then.first !== undefined) await page.locator(state.then.first).first().waitFor({ timeout: 20_000 });
    host.set(key, state.then.responses);
    if (state.then.event !== undefined) host.emit(key, state.then.event);
    await page.locator(state.then.drawn).first().waitFor({ state: "attached", timeout: 20_000 });
    await settle(page);
  }
}

/**
 * What the state says a person must find drawn, and is not (W3A-45): a
 * control whose absence is the defect, which no measure of what is drawn can
 * see — the chip's Stop before the broker's first answer was not cut or
 * covered, it was not there. And what it says must not be drawn, and is
 * (W3A-51).
 */
async function missingOf(page: Page, state: SeeState, at: string): Promise<Array<Omit<SeeFinding, "seen"> & { at: string }>> {
  const missing: Array<Omit<SeeFinding, "seen"> & { at: string }> = [];
  /*
   * Drawn means drawn where a person sees it, not only in the page (W4-56): the
   * offer to bring this copy of Yam under the app was in the page at every
   * size, shed behind ⌘K by the toolbar, while the row's words said Access
   * offers it. A control a bar hides is as missing as one never drawn.
   */
  for (const selector of state.shows ?? []) {
    const found = page.locator(selector);
    const count = await found.count();
    let seen = false;
    for (let at = 0; at < count && !seen; at += 1) seen = await found.nth(at).isVisible();
    if (seen) continue;
    missing.push({
      key: `${state.name} · missing · ${selector}`,
      state: state.name,
      rule: "missing",
      detail: count === 0 ? `${selector} is not drawn, and a person needs it here` : `${selector} is in the page but hidden, and a person needs it here`,
      at,
    });
  }
  // And what the state says must not be drawn there, and is (W3A-51).
  for (const selector of state.hides ?? []) {
    const drawn = page.locator(selector);
    if ((await drawn.count()) === 0) continue;
    const words = ((await drawn.first().innerText()) ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    missing.push({ key: `${state.name} · drawn · ${selector}`, state: state.name, rule: "drawn", detail: `${selector} is drawn here, and says what is not so: "${words}"`, at });
  }
  return missing;
}

/**
 * What the state's model says, and the page does not (W4-44; W3B-50, the
 * app's half): the pass asked whether a state drew a selector, never what it
 * said there. A batch's last "It would" line dropped, the chip saying "1 agent
 * connected" while an agent controlled the screen, and the held notice
 * without its keys all passed it. The model is read from the state's own
 * answers, as the window reads them, and three things are held to it: every
 * line a batch would do, the chip's words, and what may still be held.
 */
const MODELS = new Map<string, Promise<AccessState | undefined>>();
function modelOf(state: SeeState): Promise<AccessState | undefined> {
  let model = MODELS.get(state.name);
  if (model === undefined) {
    // What the window reads last: a state that changes once reached is held to what it answers then (W5-1263).
    const responses = state.then?.responses ?? state.responses;
    model =
      responses.access === undefined
        ? Promise.resolve(undefined)
        : Promise.race([
            (screenById("access").load(fakeService(responses) as never, {}) as Promise<AccessState>).catch(() => undefined),
            // A state still checking is never answered (access-checking): it has no model to hold the page to.
            new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 2_000)),
          ]);
    MODELS.set(state.name, model);
  }
  return model;
}

async function saysOf(page: Page, state: SeeState, at: string): Promise<Array<Omit<SeeFinding, "seen"> & { at: string }>> {
  const model = await modelOf(state);
  if (model === undefined || model.error !== undefined) return [];
  const found: Array<Omit<SeeFinding, "seen"> & { at: string }> = [];
  const say = (what: string, detail: string): void => {
    found.push({ key: `${state.name} · says · ${what}`, state: state.name, rule: "says", detail, at });
  };
  // Every line a batch would do (CA-K05): as many as the request has, in the panel and in the inspector.
  const first = model.requests[0];
  for (const where of ["#request-panel-would", "#inspector-request-would"]) {
    if ((await page.locator(where).count()) === 0 || first?.would === undefined) continue;
    const drawn = await page.locator(`${where} li`).count();
    if (drawn !== first.would.length) say(where, `${where} draws ${String(drawn)} of the ${String(first.would.length)} lines the batch would do`);
  }
  // The chip's words, as the model says them: whole to a screen reader, and fitted, never other words, on the screen (W3A-47).
  // The model's own fewer words for what may be held (`shorter`, W4-61) are its words too: the chip may draw one of them, or cut it.
  if ((await page.locator("#access-chip").count()) > 0) {
    const chip = chipOf(model, Date.parse(SEE_NOW));
    const label = (await page.locator("#access-chip").getAttribute("aria-label")) ?? "";
    const shown = (await page.locator("#access-chip .sv-access-chip-words").innerText()).trim();
    const pieces = shown.split("…").map((one) => one.trim()).filter((one) => one !== "");
    const fitted = [chip.words, ...(chip.shorter ?? [])].some((words) => {
      let from = 0;
      return pieces.every((piece) => {
        const at = words.indexOf(piece, from);
        if (at < 0) return false;
        from = at + piece.length;
        return true;
      });
    });
    if (label !== `Access: ${chip.words}` || !fitted) say("#access-chip", `the chip says "${shown}" (to a screen reader "${label}"); the model says "${chip.words}"`);
  }
  // What may still be held down, and how to let go: the model's words, each session's (W3B-105).
  for (const one of model.stillHeld ?? []) {
    const where = `#access-held-${one.session}`;
    if ((await page.locator(where).count()) === 0) continue;
    const drawn = (await page.locator(where).innerText()).replace(/\s+/g, " ").trim();
    if (drawn !== one.words) say(where, `${where} says "${drawn}"; the model says "${one.words}"`);
  }
  return found;
}

export async function seeAll(options: { shots?: string; only?: (name: string) => boolean; within?: number } = {}): Promise<SeeReport> {
  const began = Date.now();
  const renderer = buildRenderer();
  const host = await startHost(renderer.dir);
  let browser: Browser | undefined;
  const byKey = new Map<string, SeeFinding>();
  let measured = 0;
  const states = SEE_STATES.filter((one) => options.only === undefined || options.only(one.name));
  const planned = states.reduce((sum, one) => sum + sizesOf(one).length * SEE_THEMES.length, 0);
  // What each window is drawing, for the message when the pass runs out of time.
  const drawing = new Map<string, string>();
  /*
   * The pass's own deadline, inside its test's (CI run 50374484248): a test
   * that timed out left its pass drawing, beside the retry's and the next
   * file's. Past it the browser is closed, so nothing of it goes on, and the
   * pass says what it had measured and what it was drawing.
   */
  let timer: NodeJS.Timeout | undefined;
  const outOfTime =
    options.within === undefined
      ? new Promise<never>(() => undefined)
      : new Promise<never>((_, fail) => {
          timer = setTimeout(() => {
            fail(new Error(`the pass ran out of its ${String(options.within)} ms with ${String(measured)} of ${String(planned)} states drawn and measured; still drawing ${[...drawing.values()].join("; ") || "nothing"}`));
          }, Math.max(0, options.within! - (Date.now() - began)));
        });
  try {
    browser = await chromium.launch();
    if (options.shots !== undefined) mkdirSync(options.shots, { recursive: true });
    const windows = ALL_SIZES.flatMap((size) => SEE_THEMES.map((theme) => ({ size, theme, here: states.filter((one) => sizesOf(one).includes(size)) }))).filter(
      (one) => one.here.length > 0,
    );
    // Once one window fails the others draw nothing more: the pass has failed, and its work would only slow what runs beside it.
    let failed = false;
    const lane = async ({ size, theme, here }: (typeof windows)[number]): Promise<void> => {
      const context = await browser!.newContext({
        viewport: { width: size.width, height: size.height },
        colorScheme: theme,
        deviceScaleFactor: size.scale ?? 1,
        reducedMotion: "reduce",
      });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      const at = `${size.name} ${theme}`;
      for (const state of here) {
        if (failed) return;
        drawing.set(at, `${state.name} at ${at}`);
        await open(page, host, state, theme);
        for (const finding of [...(await findingsOf(page, state.name, at)), ...(await missingOf(page, state, at)), ...(await saysOf(page, state, at))]) {
          const known = byKey.get(finding.key);
          if (known === undefined) byKey.set(finding.key, { key: finding.key, state: finding.state, rule: finding.rule, detail: finding.detail, seen: [finding.at] });
          else if (!known.seen.includes(finding.at)) known.seen.push(finding.at);
        }
        if (options.shots !== undefined) await page.screenshot({ path: join(options.shots, `${state.name}-${size.name.replace("%", "")}-${theme}.png`) });
        measured += 1;
      }
      drawing.delete(at);
      await context.close();
    };
    const drawn = Promise.all(
      windows.map(async (one) => {
        try {
          await lane(one);
        } catch (error) {
          failed = true;
          throw error;
        }
      }),
    );
    // Past the deadline what is still drawing fails as the browser closes under it, and is not waited for.
    drawn.catch(() => undefined);
    await Promise.race([outOfTime, drawn]);
  } finally {
    clearTimeout(timer);
    await browser?.close();
    await host.close();
    renderer.remove();
  }
  const findings = [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  return { findings, measured, planned, states: states.map((one) => one.name) };
}
