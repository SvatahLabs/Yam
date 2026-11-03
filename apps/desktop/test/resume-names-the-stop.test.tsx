// @vitest-environment jsdom
/**
 * Every press of "Let agents act again" names the stop it shows (W5-450).
 *
 * Access's own button sent the stop Access shows (W5-430), so a resume the
 * renderer sends late cannot lift a stop the person made after it. The top
 * bar's chip and the palette ran the same action over the screen in view,
 * whose state holds nothing of Access's, and sent no `at`: the service named
 * the stop on disk as the resume reached it. And after one agent was resumed
 * while another stayed stopped, Access's own button sent none either, because
 * the fold of `access.resumed` dropped the stop's time.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { CLICK_GUARD_MS } from "../src/renderer/shell/Access.js";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const AT = "2026-11-03T05:40:00.000Z";
const STOP = { global: true, agents: [], by: "You (Yam)", at: AT };
const resumes = (shell: Mounted): unknown[] => shell.fake.calls.filter((one) => one.method === "postAccessResume").map((one) => one.args[0]);
const row = (label: string): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`button.sv-palette-row[aria-label="${label}"]`);

describe("every resume names the stop it shows (W5-450)", () => {
  it("the top bar's chip, pressed over Session", async () => {
    const shell = await mountShell(access({ stop: STOP, stopped: true }));
    const chip = await waitFor(() => {
      const button = shell.container.querySelector<HTMLButtonElement>("#access-chip-resume");
      expect(button).not.toBeNull();
      return button!;
    });
    // The chip takes no press for a moment after it turns (W2-50).
    await settle(CLICK_GUARD_MS + 50);
    fireEvent.click(chip);
    await waitFor(() => expect(resumes(shell)).toHaveLength(1));
    expect(resumes(shell)[0]).toMatchObject({ at: AT });
  });

  it("the palette, opened over Flows", async () => {
    const shell = await mountShell(access({ stop: STOP, stopped: true }));
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await settle(60);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(row("Let agents act again")?.disabled).toBe(false));
    fireEvent.click(row("Let agents act again")!);
    await waitFor(() => expect(resumes(shell)).toHaveLength(1));
    expect(resumes(shell)[0]).toMatchObject({ at: AT });
  });

  it("Access's own button, after one agent was resumed and another stays stopped", async () => {
    const shell = await mountShell(access({ stop: { global: false, agents: ["p_one", "p_two"], by: "You (Yam)", at: AT }, stopped: false }));
    shell.fire({ kind: "access.resumed", stop: { global: false, agents: ["p_two"], by: "You (Yam)", at: AT }, by: "You (Yam)" });
    await settle(60);
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await settle(60);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(row("Let agents act again")?.disabled).toBe(false));
    fireEvent.click(row("Let agents act again")!);
    await waitFor(() => expect(resumes(shell)).toHaveLength(1));
    expect(resumes(shell)[0]).toMatchObject({ at: AT });
  });
});
