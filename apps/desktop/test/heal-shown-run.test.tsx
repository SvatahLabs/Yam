// @vitest-environment jsdom
/**
 * The app's Heal heals the run the screen shows (W5-163; EX-04).
 *
 * The registry offers Heal wherever a screen shows a run (W5-161): Flows
 * names its newest, Runs the one drawn as chosen, and Run, opened without
 * one, its latest. The cockpit's h hands Heal that run since c14
 * (`8d0c85e5`); the app's H on Flows and Runs, and Run's Heal button, sent
 * the screen's parameters, which name none there, so Heal answered "No run
 * is selected." The app's own Heal screen already passed its run.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { screenById, type FlowsState, type RunState } from "@svatah/yam-screens";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const healed = (shell: Mounted): unknown[] => shell.fake.calls.filter((one) => one.method === "postHeal").map((one) => one.args[0]);
const title = (shell: Mounted): string => shell.container.querySelector("#toolbar-title")?.textContent ?? "";

/** The window, with the fake answering a screenshot as the service does: Run and Runs fetch the failure's. */
async function mount(): Promise<Mounted> {
  const shell = await mountShell(access());
  Object.assign(shell.fake, { screenshot: async () => new Blob([]) });
  return shell;
}

async function pressHeal(shell: Mounted): Promise<void> {
  const button = await waitFor(() => {
    const found = shell.container.querySelector<HTMLButtonElement>("#action-heal-run");
    expect(found, "Heal is on the toolbar").not.toBeNull();
    expect(found!.disabled, "Heal is offered").toBe(false);
    return found!;
  });
  fireEvent.click(button);
  await settle();
}

describe("the app's Heal, where the screen's parameters name no run (W5-163)", () => {
  it("on Flows, H heals the newest run, the one Flows names", async () => {
    const shell = await mount();
    const newest = ((await screenById("flows").load(shell.fake as never, {})) as FlowsState).runId;
    expect(typeof newest, "the fixture project has a run").toBe("string");
    fireEvent.click(shell.container.querySelector("#rail-flows")!);
    await waitFor(() => expect(title(shell)).toBe("Flows"));
    fireEvent.keyDown(window, { key: "h" });
    await settle();
    expect(healed(shell)).toEqual([{ runId: newest }]);
    expect(shell.container.textContent).not.toContain("No run is selected.");
  });

  it("on Run opened from the palette with no run named, its Heal button heals the run it shows", async () => {
    const shell = await mount();
    const latest = ((await screenById("run").load(shell.fake as never, {})) as RunState).runId;
    expect(typeof latest, "the fixture project has a run").toBe("string");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const go = await waitFor(() => {
      const row = document.querySelector<HTMLButtonElement>('button[aria-label="Go to Run"]');
      expect(row).not.toBeNull();
      return row!;
    });
    fireEvent.click(go);
    await waitFor(() => expect(shell.container.querySelector("#action-heal-run")).not.toBeNull());
    await pressHeal(shell);
    expect(healed(shell)).toEqual([{ runId: latest }]);
    expect(shell.container.textContent).not.toContain("No run is selected.");
  });

  it("on Runs, H heals the run drawn as chosen", async () => {
    const shell = await mount();
    const chosen = ((await screenById("runs").load(shell.fake as never, {})) as { runId?: string }).runId;
    expect(typeof chosen, "the fixture project has a run").toBe("string");
    fireEvent.click(shell.container.querySelector("#rail-runs")!);
    await waitFor(() => expect(title(shell)).toBe("Runs"));
    fireEvent.keyDown(window, { key: "h" });
    await settle();
    expect(healed(shell)).toEqual([{ runId: chosen }]);
    expect(shell.container.textContent).not.toContain("No run is selected.");
  });
});
