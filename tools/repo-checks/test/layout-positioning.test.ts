/**
 * No screen positions a control against a sibling (CA-X02, EX-03).
 *
 * The request panel was `position: fixed` over the workspace's bottom right,
 * and its buttons sat on Session's adapter list; the question box was absolute
 * in the window's corner. Both are laid out now, and the geometry pass (CA-X01)
 * would see either come back — on the states the fixtures produce. This holds
 * the stylesheets themselves to it: every rule that takes an element out of the
 * flow is one of the few below, each with the reason it may.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");
const SHEETS = ["packages/ui/ui.css", "apps/desktop/src/renderer/shell/shell.css"];

/** Every selector allowed out of the flow, and why. */
const ALLOWED: Record<string, string> = {
  ".sv-visually-hidden": "a 1 px box read by an accessibility tree and drawn as nothing",
  "#open-command-palette .sv-btn-label": "the palette button's words in a window under 820 px (W5-253): its name for an accessibility tree and its hover, drawn as nothing, as `.sv-visually-hidden` is",
  ".sv-crumb:has(#crumb-screen) > #crumb-section": "the crumb's section in a window under 820 px (W5-285): its name for an accessibility tree, drawn as nothing, as `.sv-visually-hidden` is; the rail's heading says it",
  ".sv-section .sv-table-caption": "a table's caption inside a titled section: its accessible name, drawn as nothing (the section's heading says it)",
  ".sv-table-titled .sv-table > .sv-table-caption": "a table's caption the screen's title names (W3A-89): its accessible name, drawn as nothing (the title says it), held in the table's own box",
  ".sv-table-stack .sv-table > thead": "a stacked table's header row (W3A-64): kept for the accessibility tree and drawn as nothing, because each block names its cells beside them",
  ".sv-palette-overlay": "the command palette's scrim: a modal covers the window by intent",
  ".sv-palette": "the command palette: a modal dialog",
  ".sv-keys-sheet-overlay": "the keys sheet's scrim (W5-191): a modal covers the window by intent",
  ".sv-keys-sheet": "the keys sheet (W5-191): a modal dialog, like the palette",
  ".sv-picker": "a question the app asks (AskOverlay, ConfirmDialog): a modal over a scrim",
  ".sv-switch-knob::after": "the knob drawn inside its own switch, not beside another control",
  ".sv-statusbar[data-now] > .sv-status-line": "what the status line says now, pinned across the window's foot where the app is a page that scrolls (W5-602, W5-621), as the sticky top bar is pinned across its top: the page's scroll padding and its own padding at the foot are its height (`--statusbar-now`), so a focused control stops above it and the page's end is drawn above it",
  '.sv-statusbar > .sv-statusbar-service[data-service="gone"]': "the service's chip while the service is gone, pinned across the window's foot where the app is a page that scrolls, as what the status line says now is (W5-790): there it was the page's last row, below the window",
  ".sv-topbar::after": "a fade under the pinned top bar's foot, drawn only while the page is scrolled, taking no clicks (W5-981): at 1214x550 at 200 % a button was cut through by the bar's edge",
  '.sv-statusbar[data-now] > .sv-status-line::before, .sv-statusbar > .sv-statusbar-service[data-service="gone"]::before': "a fade over the pinned foot's top edge, drawn only, taking no clicks (W5-761): the page went under the foot with a box's edge or half a word showing above it",
  ".sv-preview-box": "the highlight drawn over the preview picture of a page, not a control (pointer-events: none)",
  ".sv-access-chip-says": "the chip's Stop words under it (W5-1482): drawn in the window, right-aligned to the chip, in place of a native title the window cut; words only, taking no clicks, so a click aimed under them lands there",
  "#inspector-request > #inspector-request-heading::after": "a fade under the inspector's pinned \"Request from …\" heading, drawn only while the request has scrolled under it, taking no clicks (W5-1183): at 1214x550 at 200 % a strip of text fragments showed under the heading",
};

/** Each rule that sets `position: absolute` or `fixed`, by its selector. */
function outOfFlow(css: string): string[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  for (const rule of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (/position:\s*(absolute|fixed)/.test(rule[2] ?? "")) found.push((rule[1] ?? "").trim().replace(/\s+/g, " "));
  }
  return found;
}

describe("no screen positions a control against a sibling (CA-X02)", () => {
  it("takes nothing out of the flow but the allowed few", () => {
    const found = SHEETS.flatMap((sheet) => outOfFlow(readFileSync(join(ROOT, sheet), "utf8")));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((selector) => ALLOWED[selector] === undefined)).toEqual([]);
  });

  it("and no component sets it inline", () => {
    const dirs = ["apps/desktop/src/renderer", "apps/desktop/src/renderer/shell", "packages/ui/src/components"];
    const offenders = dirs.flatMap((dir) =>
      readdirSync(join(ROOT, dir))
        .filter((file) => file.endsWith(".tsx"))
        .filter((file) => /position:\s*["'](absolute|fixed)["']/.test(readFileSync(join(ROOT, dir, file), "utf8")))
        .map((file) => `${dir}/${file}`),
    );
    expect(offenders).toEqual([]);
  });

  it("bites on a rule that floats a panel", () => {
    expect(outOfFlow(".sv-request-panel { position: fixed; right: 16px; }")).toEqual([".sv-request-panel"]);
  });
});
