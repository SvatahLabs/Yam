/**
 * What the project's check said, as the cockpit draws it (EX-04; the wave 2U
 * verification, W2U-81).
 *
 * The check words a problem as a document would — "api/orders.yaml at
 * `headers`: Expected object, received array" — and puts a problem with the
 * whole file at line 0. The cockpit's Lint pane and the footer under Flows drew
 * the marks, and the pane a 0 in its line column. A terminal has no code type,
 * so the cockpit draws the key plain.
 *
 * Settings' Diagnostics pane draws the same problem, from `GET /project`, and
 * still drew the marks after W2U-81: no golden frame has a project with a
 * marked problem in it, so no pass read that pane with one (the wave 3a
 * verification found it).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, screenById, type FakeResponses } from "@svatah/yam-screens";
import { paneModel } from "../src/rows.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(
  readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8"),
) as FakeResponses & { compile: Record<string, unknown> };

const BROKEN = {
  code: "E_SYNTAX",
  severity: "error",
  message: "api/orders.yaml at `headers`: Expected object, received array",
  file: "api/orders.yaml",
  line: 0,
};

describe("a problem the project's check found, in the cockpit (W2U-81)", () => {
  it("is drawn without its marks, and with no line for a problem with the whole file", async () => {
    const service = fakeService({ ...FIXTURES, compile: { ...FIXTURES["compile"], ok: false, errors: [BROKEN] } } as FakeResponses);
    const state = await screenById("flows")!.load(service, { file: "flows/guards-and-compensation.flow" });
    const model = paneModel(state);
    const lint = model.audit.lines.map((line) => line.cells.map((cell) => cell.text));
    const broken = lint.find((cells) => cells.some((text) => text.includes("api/orders.yaml")));
    expect(broken, "the Lint pane lists the request file's problem").toBeDefined();
    expect(broken!.join(" ")).not.toContain("`");
    expect(broken!.join(" ")).toContain("at headers:");
    for (const cells of lint) expect(cells[0]).not.toBe("0");
    expect(model.main.footer?.text ?? "").not.toContain("`");
  });
});

describe("the same problem on Settings, in the cockpit (W2U-81)", () => {
  it("is drawn in the Diagnostics pane without its marks", async () => {
    const project = FIXTURES["project"] as Record<string, unknown>;
    const service = fakeService({ ...FIXTURES, project: { ...project, diagnostics: [BROKEN, ...((project["diagnostics"] as unknown[] | undefined) ?? [])] } } as FakeResponses);
    const state = await screenById("settings")!.load(service, {});
    const lines = paneModel(state).audit.lines.map((line) => line.cells.map((cell) => cell.text).join(" "));
    const broken = lines.find((line) => line.includes("api/orders.yaml"));
    expect(broken, "the Diagnostics pane lists the request file's problem").toBeDefined();
    expect(broken).not.toContain("`");
    expect(broken).toContain("at headers:");
  });
});
