/**
 * A measurement turned into findings a ledger can name (CA-X01).
 *
 * Kept apart from the fixture harness so the packaged-app suite can load it:
 * `apps/desktop` is not an ES module package, and Playwright compiles its specs
 * to CommonJS, where the harness's `import.meta` is a syntax error — and where
 * the screens package (ES modules only) and the measurement load by `import()`.
 */
import type { Page } from "@playwright/test";
import type { Seen } from "./measure.d.mts";
import type * as Measure from "./measure.mjs";

export interface SeeFinding {
  /** `state · rule · element[ × element]`, or `state · words:rule · "match"`. */
  readonly key: string;
  readonly state: string;
  readonly rule: string;
  readonly detail: string;
  /** Where it was seen: `1280x800 light`, … */
  readonly seen: string[];
}

/**
 * A key that names the same defect on every run: a live app's ids, ports,
 * process ids and temporary names change each time, so runs of hex or digits
 * become one mark. The fixture states are deterministic; the packaged app's are not.
 */
export function stableKey(key: string): string {
  return key.replace(/(?<![0-9a-z])(?=[0-9a-z]*\d)[0-9a-z]{6,}(?![0-9a-z])/gi, "…").replace(/\d{3,}/g, "#").replace(/(yam-[a-z]+-)[A-Za-z0-9]+/g, "$1…")
    .replace(/\b([psga])-[a-z0-9]{4,}(-[a-z0-9]{4,})*\b/g, "$1-…");
}

/** Measure what the page shows now, and turn it into findings for one state. */
export async function findingsOf(page: Page, state: string, at: string): Promise<Array<Omit<SeeFinding, "seen"> & { at: string }>> {
  const { measure } = (await import("./measure.mjs")) as typeof Measure;
  const { wordsFindings } = await import("@svatah/yam-screens");
  const seen = (await page.evaluate(measure, { tolerance: 1 })) as Seen;
  const out: Array<Omit<SeeFinding, "seen"> & { at: string }> = [];
  for (const one of seen.violations) {
    out.push({ key: stableKey(`${state} · ${one.rule} · ${one.a}${one.b === undefined ? "" : ` × ${one.b}`}`), state, rule: one.rule, detail: one.detail, at });
  }
  for (const string of seen.strings) {
    for (const found of wordsFindings(string.text, { code: string.code, yours: string.yours })) {
      out.push({ key: stableKey(`${state} · words:${found.rule} · "${found.match}"`), state, rule: `words:${found.rule}`, detail: `${string.where} (${string.source}): "${string.text.slice(0, 120)}"`, at });
    }
  }
  return out;
}

