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

/** Open a state in a page, and reach it as a person does. */
export async function open(page: Page, host: SeeHost, state: SeeState, theme: string): Promise<void> {
  host.set(state.name, state.responses);
  const hash = new URLSearchParams({
    state: state.name,
    theme,
    ...(state.failedToOpen === undefined ? {} : { failed: state.failedToOpen }),
    ...(state.firstRun === undefined ? {} : { firstRun: "1", recents: JSON.stringify(state.firstRun.recents) }),
    ...(state.unanswered === undefined ? {} : { unanswered: state.unanswered }),
    ...(state.noMark === undefined ? {} : { noMark: state.noMark }),
  });
  await page.goto(`${host.origin}/?state=${encodeURIComponent(state.name)}${state.small === true ? "&small=1" : ""}#${hash.toString()}`);
  if (state.small === true) {
    await page.locator("#small-window").waitFor({ timeout: 30_000 });
  } else if (state.failedToOpen === undefined) {
    await page.locator("#rail-flows").waitFor({ timeout: 30_000 });
  } else {
    await page.locator("#screen-welcome, .sv-welcome").first().waitFor({ timeout: 30_000 });
  }
  // Until it has settled, not for a fixed while (W2U-67): fonts in, the service's answers drawn, nothing moving.
  await settle(page);
  if (state.reach !== undefined) {
    await state.reach(page);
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

export async function seeAll(options: { shots?: string; only?: (name: string) => boolean } = {}): Promise<SeeReport> {
  const renderer = buildRenderer();
  const host = await startHost(renderer.dir);
  let browser: Browser | undefined;
  const byKey = new Map<string, SeeFinding>();
  let measured = 0;
  const states = SEE_STATES.filter((one) => options.only === undefined || options.only(one.name));
  try {
    browser = await chromium.launch();
    if (options.shots !== undefined) mkdirSync(options.shots, { recursive: true });
    await Promise.all(
      ALL_SIZES.flatMap((size) =>
        SEE_THEMES.map(async (theme) => {
          const here = states.filter((one) => sizesOf(one).includes(size));
          if (here.length === 0) return;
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
            await open(page, host, state, theme);
            for (const finding of [...(await findingsOf(page, state.name, at)), ...(await missingOf(page, state, at))]) {
              const known = byKey.get(finding.key);
              if (known === undefined) byKey.set(finding.key, { key: finding.key, state: finding.state, rule: finding.rule, detail: finding.detail, seen: [finding.at] });
              else if (!known.seen.includes(finding.at)) known.seen.push(finding.at);
            }
            if (options.shots !== undefined) await page.screenshot({ path: join(options.shots, `${state.name}-${size.name.replace("%", "")}-${theme}.png`) });
            measured += 1;
          }
          await context.close();
        }),
      ),
    );
  } finally {
    await browser?.close();
    await host.close();
    renderer.remove();
  }
  const findings = [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  const planned = states.reduce((sum, one) => sum + sizesOf(one).length * SEE_THEMES.length, 0);
  return { findings, measured, planned, states: states.map((one) => one.name) };
}
