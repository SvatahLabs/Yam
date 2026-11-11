// @vitest-environment jsdom
/**
 * The app's Access and its small window say who stopped the agents, how, and
 * how to let them act again (design §8; W5-205, W5-200).
 *
 * Access said "Every agent is stopped by You (Yam)." whichever of the chord,
 * the tray, the small window or Access's Stop made the stop, and the small
 * window said only "Agents stopped" on its chip. Both now say it in the
 * words the watch and the cockpit use, with the system's names for the stop
 * keys as Access shows them beside its chord.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, STOPPED_BY, stopKeysBy, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessInspector, AccessScreen } from "../src/renderer/shell/Access.js";
import { platformHere } from "../src/renderer/shell/keys.js";
import { access, mountShell, mountSmall, settle } from "./shell-harness.js";

afterEach(cleanup);

const load = async (answers: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access: answers }), {})) as AccessState;
const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;
const flat = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
const tray = platformHere() === "darwin" ? "menu bar" : "tray";
const WHAT = "What they were doing was cancelled, permissions for a while were taken back, and lasting ones are paused until you let agents act again.";

describe("the app's Access says who stopped the agents, and how (W5-205)", () => {
  it.each([
    ["the stop keys", stopKeysBy("Ctrl+Alt+Shift+Esc"), "You stopped every agent with the stop keys (Ctrl+Alt+Shift+Esc)."],
    ["the tray", STOPPED_BY.tray, `You stopped every agent from Yam's icon in the ${tray}.`],
    ["the small window", STOPPED_BY.smallWindow, "You stopped every agent in Yam's small window."],
    ["Access", STOPPED_BY.app, "You stopped every agent in Yam."],
    ["yam stop", STOPPED_BY.command, "Every agent was stopped by the command yam stop."],
  ])("%s", async (_how, by, lead) => {
    const state = await load(access({ stopped: true, stop: { global: true, agents: [], by, chord: { keys: "Ctrl+Alt+Shift+Esc", registered: true } } }));
    const banner = flat(render(<AccessScreen state={state} {...shared} />).container.querySelector("#access-stopped")?.textContent);
    // How they act again in the act's own words, the bar's button's (W5-286): not "choose Resume".
    expect(banner).toBe(`${lead} ${WHAT}`);
    expect(banner).not.toContain("You (");
  });
});

describe("the app's Access says a stop ends every handover (YB-18)", () => {
  it("says, under the stop's sentence, that letting agents act again does not hand the computer back", async () => {
    const state = await load(access({ stopped: true, stop: { global: true, agents: [], by: STOPPED_BY.app } }));
    const view = render(<AccessScreen state={state} {...shared} />);
    expect(flat(view.container.querySelector("#access-stopped-handover")?.textContent)).toBe(
      "A stop also ends every handover. Choosing “Let agents act again” does not hand the computer back: an agent that still needs it has to ask you again, and you answer that new question.",
    );
  });

  it("says nothing of it while agents may act", async () => {
    const state = await load(access());
    expect(render(<AccessScreen state={state} {...shared} />).container.querySelector("#access-stopped-handover")).toBeNull();
  });
});

describe("the small window says it too, under its chip (W5-205)", () => {
  it("says who stopped the agents, under the chip whose button lets them act again, while no request waits", async () => {
    const view = await mountSmall(access({ stopped: true, stop: { global: true, agents: [], by: STOPPED_BY.tray } }));
    await settle();
    expect(flat(view.container.querySelector("#small-window-stopped")?.textContent)).toBe(`You stopped every agent from Yam's icon in the ${tray}.`);
    expect(flat(view.container.querySelector("#access-chip-resume")?.textContent)).toBe("Let agents act again");
  });
});

describe("the small window's Stop says it is the small window's (W5-200)", () => {
  it("asks the service to stop every agent from the small window", async () => {
    const view = await mountSmall(access());
    const stop = view.container.querySelector<HTMLButtonElement>("#access-chip-stop");
    expect(stop, view.container.innerHTML).not.toBeNull();
    fireEvent.click(stop!);
    await settle(100);
    const stops = view.fake.calls.filter((one) => one.method === "postAccessStop");
    expect(stops.map((one) => one.args[0])).toEqual([{ from: "small-window" }]);
  });
});

describe("a stop made with the stop keys in the window is the keys' (W5-221)", () => {
  /** What each stop asked the service for, in order. */
  const stops = (view: Awaited<ReturnType<typeof mountShell>>): unknown[] => view.fake.calls.filter((one) => one.method === "postAccessStop").map((one) => one.args[0]);

  it("the chord, pressed in the window, stops from the keys, as the main process's shortcut does", async () => {
    const view = await mountShell(access());
    fireEvent.keyDown(window, { key: "Escape", ctrlKey: true, altKey: true, shiftKey: true });
    await settle(100);
    expect(stops(view)).toEqual([{ from: "keys" }]);
  });

  it("the palette's Stop, chosen with the pointer, stops as Yam: the two record different `by`s", async () => {
    const view = await mountShell(access());
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(document.querySelector('button.sv-palette-row[aria-label="Stop every agent"]')).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>('button.sv-palette-row[aria-label="Stop every agent"]')!);
    await settle(100);
    expect(stops(view)).toEqual([{}]);
  });
});

/*
 * W5-220 (c24): the app's Recent said a stop as the record's label and a verb:
 * "You stopped every agent" for the tray, the small window and Access alike,
 * "The stop keys (Ctrl+Alt+Shift+Escape) stopped every agent", "yam stop
 * stopped every agent". It says the stop's own sentence now, from screens.
 */
describe("the app's Recent says a stop as the stop is said (W5-220)", () => {
  const stopRecord = (at: string, by: string) => ({ at, kind: "access", detail: { event: "access.stopped", global: true, stoppedAgents: 0, by, revoked: [] } });
  it("says who stopped every agent and how, in this system's names", async () => {
    const platform = platformHere() === "darwin" ? "darwin" : "linux";
    const answers = access({
      recent: [stopRecord("2026-11-02T21:40:00.000Z", STOPPED_BY.tray), stopRecord("2026-11-02T21:41:00.000Z", stopKeysBy("Ctrl+Alt+Shift+Escape")), stopRecord("2026-11-02T21:42:00.000Z", STOPPED_BY.command)],
    });
    const state = await load({ ...answers, os: { rows: [], platform } });
    const recent = [...render(<AccessInspector state={state} {...shared} />).container.querySelectorAll("#access-recent li")].map((one) => flat(one.textContent));
    const keys = platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc";
    expect(recent.some((one) => one.endsWith(`You stopped every agent from Yam's icon in the ${tray}`)), recent.join("\n")).toBe(true);
    expect(recent.some((one) => one.endsWith(`You stopped every agent with the stop keys (${keys})`)), recent.join("\n")).toBe(true);
    expect(recent.some((one) => one.endsWith("Every agent was stopped by the command yam stop")), recent.join("\n")).toBe(true);
    for (const one of recent) expect(one).not.toMatch(/You \(|The stop keys \(|yam stop stopped/);
  });
});
