// @vitest-environment jsdom
/**
 * The app's Recent lists the newest first (W5-284).
 *
 * The status gives `recent` oldest first, and the app drew it that way: the
 * last twelve, the decision just made at the foot of the list and, in a short
 * inspector, below its fold, while the cockpit's Recent lists the newest
 * first. packages/screens keeps the order it gives, since the cockpit reads
 * it too; the app turns it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState } from "@svatah/yam-screens";
import { AccessInspector } from "../src/renderer/shell/Access.js";
import { access } from "./shell-harness.js";

afterEach(cleanup);

describe("Recent lists the newest first (W5-284)", () => {
  it("the decision made last is the first line, and the twelve shown are the newest twelve", async () => {
    const loaded = (await screenById("access").load(fakeService({ access: access() }), {})) as AccessState;
    // Fourteen decisions, oldest first, as the status gives them.
    const recent = Array.from({ length: 14 }, (_, n) => ({ at: new Date(Date.UTC(2026, 10, 2, 10, n)).toISOString(), agent: "codex", summary: `decision ${String(n + 1)}`, outcome: "" }));
    const state: AccessState = { ...loaded, recent };
    const { container } = render(<AccessInspector state={state} params={{}} actions={actionsForScreen("access")} onAction={() => undefined} onParams={() => undefined} />);
    const lines = [...container.querySelectorAll("#access-recent > li")].map((one) => (one.textContent ?? "").replace(/\s+/g, " ").trim());
    expect(lines).toHaveLength(12);
    expect(lines[0]).toContain("decision 14");
    expect(lines[11]).toContain("decision 3");
    expect(lines.some((one) => one.includes("decision 2 ") || one.endsWith("decision 2"))).toBe(false);
  });
});
