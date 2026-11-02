// @vitest-environment jsdom
/**
 * A denial kept whose exe: names no program stops nothing (W5-78). The broker
 * says so beside GET /access/grants, and `yam access grants` and the doctor
 * draw it; Access drew the rule as if it held (W5-160). It is said under the
 * rule, with how to change it or take it back.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessScreen } from "../src/renderer/shell/Access.js";
import { access } from "./shell-harness.js";

afterEach(cleanup);

const dead = { id: "g_dead", principal: "p_cursor", permission: "input.pointer", scope: ["exe:/opt/nowhere/notepad"], effect: "deny", lifetime: { kind: "persistent" }, origin: "person", attendance: "unattended" };
const sentence = "This denial names no program, so it stops nothing: there is no program at /opt/nowhere/notepad.";

async function drawn(grants: unknown): Promise<HTMLElement> {
  const answers = access({ grants: [dead] }) as NonNullable<FakeResponses["access"]>;
  const state = (await screenById("access").load(fakeService({ access: { ...answers, grants } }), {})) as AccessState;
  return render(<AccessScreen state={state} params={{}} actions={actionsForScreen("access")} onAction={() => undefined} onParams={() => undefined} />).container;
}

describe("a rule that stops nothing is said under it (W5-160)", () => {
  it("draws the broker's sentence under the rule, with how to change it or take it back", async () => {
    const container = await drawn({ grants: [dead], stopsNothing: [{ grant: "g_dead", permission: "input.pointer", effect: "deny", entry: "exe:/opt/nowhere/notepad", sentence }] });
    const row = [...container.querySelectorAll("#access-grants tbody tr")].find((one) => (one.textContent ?? "").includes("notepad"));
    expect(row?.textContent).toContain(`${sentence} Change its path in the policy file, or take it back.`);
    expect(row?.querySelector("[role=note]")?.textContent).toContain("stops nothing");
  });
  it("draws nothing more for a rule the broker does not name", async () => {
    const container = await drawn({ grants: [dead] });
    expect(container.textContent).not.toContain("stops nothing");
  });
});
