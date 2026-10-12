/**
 * Every state, at both sizes and in both themes, measured (CA-X01).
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
import { SEE_NOW, SEE_SIZES, SEE_STATES, SEE_THEMES, type SeeState } from "./states.js";


export interface SeeReport {
  readonly findings: SeeFinding[];
  readonly measured: number;
  readonly states: readonly string[];
}

/** Open a state in a page, and reach it as a person does. */
export async function open(page: Page, host: SeeHost, state: SeeState, theme: string): Promise<void> {
  host.set(state.name, state.responses);
  const hash = new URLSearchParams({ state: state.name, theme, ...(state.failedToOpen === undefined ? {} : { failed: state.failedToOpen }) });
  await page.goto(`${host.origin}/?state=${encodeURIComponent(state.name)}#${hash.toString()}`);
  if (state.failedToOpen === undefined) {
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
      SEE_SIZES.flatMap((size) =>
        SEE_THEMES.map(async (theme) => {
          const context = await browser!.newContext({ viewport: size, colorScheme: theme, deviceScaleFactor: 1, reducedMotion: "reduce" });
          await context.addInitScript(bridgeScript());
          const page = await context.newPage();
          await page.clock.setFixedTime(new Date(SEE_NOW));
          const at = `${size.width}x${size.height} ${theme}`;
          for (const state of states) {
            await open(page, host, state, theme);
            for (const finding of await findingsOf(page, state.name, at)) {
              const known = byKey.get(finding.key);
              if (known === undefined) byKey.set(finding.key, { key: finding.key, state: finding.state, rule: finding.rule, detail: finding.detail, seen: [finding.at] });
              else if (!known.seen.includes(finding.at)) known.seen.push(finding.at);
            }
            if (options.shots !== undefined) await page.screenshot({ path: join(options.shots, `${state.name}-${size.width}x${size.height}-${theme}.png`) });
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
  return { findings, measured, states: states.map((one) => one.name) };
}
