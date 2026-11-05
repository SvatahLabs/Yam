/**
 * What a query finds, the rows that can run first (W5-1184).
 *
 * g9 at 1100x732 on GNOME (R/g9/sheets/t1-app.png): the palette, after typing
 * "b", listed six "Not available now" rows before the one that could run,
 * Bind targets, in the registry's order. The arrows skip greyed rows
 * (W5-1085), but a person reads down the list and found the usable row
 * seventh. The rows that can run come first in each group, in the order
 * they were given; the others follow, still shown, greyed, with why.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { CommandPalette, type PaletteRow } from "../src/index.js";

afterEach(cleanup);

const row = (id: string, label: string, available: boolean, group = "Actions"): PaletteRow => ({
  id,
  label,
  group,
  area: id.split(".")[0]!,
  available,
  ...(available ? {} : { detail: "Not available now" }),
});

const ROWS: readonly PaletteRow[] = [
  row("surface.back", "Go back", false),
  row("bindings.bulk", "Bind all on the page", false),
  row("surface.browse", "Browse the page", false),
  row("record.bind", "Bind this element", false),
  row("bindings.build", "Build bindings", false),
  row("bindings.rebind", "Rebind broken", false),
  row("bindings.targets", "Bind targets", true),
  row("go.bindings", "Go to Bindings", true, "Go to"),
  row("go.debug", "Go to Debug", false, "Go to"),
  row("go.builds", "Go to Builds", true, "Go to"),
];

const drawn = (): string[] => Array.from(document.querySelectorAll<HTMLButtonElement>('#command-palette [role="option"]')).map((one) => `${one.getAttribute("aria-label") ?? ""}${one.disabled ? " (not available)" : ""}`);

describe("the palette lists what can run first (W5-1184)", () => {
  it('after "b": Bind targets before the six that are not available now, which stay below, greyed', () => {
    render(<CommandPalette open rows={ROWS} onClose={() => undefined} onChoose={() => undefined} />);
    fireEvent.change(document.querySelector<HTMLInputElement>("#command-palette-query")!, { target: { value: "b" } });
    expect(drawn()).toEqual([
      "Bind targets",
      "Go back (not available)",
      "Bind all on the page (not available)",
      "Browse the page (not available)",
      "Bind this element (not available)",
      "Build bindings (not available)",
      "Rebind broken (not available)",
      "Go to Bindings",
      "Go to Builds",
      "Go to Debug (not available)",
    ]);
    // The first row the keys choose is the first drawn.
    expect(document.querySelector('#command-palette [aria-selected="true"]')?.getAttribute("aria-label")).toBe("Bind targets");
  });
});
