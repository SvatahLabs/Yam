// @vitest-environment jsdom
/**
 * The window's Stop with Yam's service gone (PA-08, design §8; W5-1000).
 *
 * W5-980 greyed Access's Stop every agent, each agent's Stop, the chip's Stop
 * and the in-window stop keys with the service gone, since they went through
 * the service; Access meanwhile said "Stopping every agent still works,
 * without that check." PA-08 says every trigger writes the stop to disk and
 * signals the driver helpers directly. Now they stay live, and a press with the
 * service gone goes to the main process, which writes it as `yam stop` does:
 * here the main process's own `stopWithoutService`, on a broker of the test's
 * own in a registry of the test's own (YAM_TEST_REGISTRY=1). Let agents act
 * again stays grey with its reason. Back, the stop goes through the service.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { readStop, registerBroker, registryDir } from "@svatah/yam-surface-control";
import { stopWithoutService } from "../src/main/stop-direct.js";
import type { StopWithoutService } from "../src/renderer/stop-without-service.js";
import { access, mountShell, mountSmall, type Mounted } from "./shell-harness.js";

const BUDGET_MS = 200;
const RESUME_WHY = "Yam's service stopped, so agents cannot be let act again from here now. Press Start Yam's service again, at the bottom of the window, first.";
const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();
const stop = (shell: Mounted): HTMLButtonElement | null => shell.container.querySelector<HTMLButtonElement>("#action-access-stop");
const agentStops = (shell: Mounted): HTMLButtonElement[] => [...shell.container.querySelectorAll<HTMLButtonElement>("[id^='access-stop-agent']")];

let root: string;
let broker: string;
let unregister: () => void;
/** What the main process was asked. */
let asked: Array<{ agent?: string; from?: string }>;
const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_TEST_REGISTRY"] };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "yam-w5-1000-r-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
  process.env["YAM_TEST_REGISTRY"] = "1";
  broker = join(root, "broker");
  // A broker nothing answers for: it is stopped on disk, and told for nothing.
  unregister = registerBroker({ pid: process.pid, url: "http://127.0.0.1:1", token: "t", stateDir: broker, startedAt: new Date().toISOString() }, registryDir());
  asked = [];
});

afterEach(() => {
  cleanup();
  unregister();
  rmSync(root, { recursive: true, force: true });
  for (const [name, value] of [["YAM_BROKER_STATE_DIR", saved.state], ["YAM_TEST_REGISTRY", saved.registry]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

/** The main process's stop, as `ipcMain.handle("access:stop")` runs it. */
const mainStop: StopWithoutService = async (body) => {
  asked.push(body);
  const from = body.from === "keys" || body.from === "small-window" ? body.from : "app";
  const done = await stopWithoutService({ from, ...(body.agent === undefined ? {} : { agent: body.agent }), tellWithin: 50 });
  expect(done.registry.startsWith(`${root}${sep}`)).toBe(true);
  return { ok: done.ok, stopped: done.stopped, at: done.at, brokers: done.brokers, told: done.told, said: done.said };
};

async function killed(shell: Mounted): Promise<void> {
  const fake = shell.fake as unknown as Record<string, unknown>;
  fake["getProject"] = () => Promise.reject(new TypeError("fetch failed"));
  fake["postAccessStop"] = () => Promise.reject(new TypeError("fetch failed"));
  shell.dropStream(new TypeError("network error"));
  await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
}

async function onAccess(): Promise<Mounted> {
  const shell = await mountShell(access(), { stopWithoutService: mainStop });
  fireEvent.click(shell.container.querySelector("#rail-access")!);
  await waitFor(() => expect(stop(shell)).not.toBeNull());
  return shell;
}

/** The stop is on disk in the app's state and the registered broker's, written within the budget of the press. */
function writtenWithin(pressed: number): void {
  for (const dir of [join(root, "own"), broker]) expect(readStop(dir).global).toBe(true);
  const at = Date.parse((readStop(broker) as { at?: string }).at ?? "");
  expect(at - pressed).toBeLessThanOrEqual(BUDGET_MS);
}

describe("with Yam's service gone, every Stop in the window still stops (W5-1000)", () => {
  it("Access's Stop every agent, each agent's Stop and the chip's Stop stay live; Let agents act again stays grey with why", async () => {
    const shell = await onAccess();
    await killed(shell);
    expect(stop(shell)!.disabled).toBe(false);
    expect(agentStops(shell).length).toBeGreaterThan(0);
    expect(agentStops(shell).every((one) => !one.disabled)).toBe(true);
    expect(shell.container.querySelector<HTMLButtonElement>("#access-chip-stop")?.disabled).toBe(false);
    expect(shell.container.textContent ?? "").not.toContain("Stop cannot reach any agent");
    const resume = shell.container.querySelector<HTMLButtonElement>("#action-access-resume");
    if (resume !== null) expect(resume.title).toBe(RESUME_WHY);
  });

  it("Stop every agent writes the stop within 200 ms and says what it stopped", async () => {
    const shell = await onAccess();
    await killed(shell);
    const pressed = Date.now();
    fireEvent.click(stop(shell)!);
    await waitFor(() => expect(readStop(broker).global).toBe(true));
    writtenWithin(pressed);
    expect(asked[0]?.from).toBeUndefined();
    await waitFor(() => expect(text(shell, "#status-context")).toContain("Stopped every agent."));
  });

  it("the stop keys in the window write the stop, as the stop keys", async () => {
    const shell = await onAccess();
    await killed(shell);
    const pressed = Date.now();
    fireEvent.keyDown(window, { key: "Escape", ctrlKey: true, altKey: true, shiftKey: true });
    await waitFor(() => expect(readStop(broker).global).toBe(true));
    writtenWithin(pressed);
    expect(asked[0]?.from).toBe("keys");
  });

  it("an agent's Stop writes that agent's stop", async () => {
    const shell = await onAccess();
    await killed(shell);
    fireEvent.click(agentStops(shell)[0]!);
    await waitFor(() => expect(readStop(broker).agents).toContain("p_one"));
    expect(readStop(broker).global).toBe(false);
    // By the name Access shows, not its id (W5-1064).
    await waitFor(() => expect(text(shell, "#status-context")).toContain("Stopped one."));
  });

  it("the small window's Stop, with its service gone, writes the stop as the small window", async () => {
    const small = await mountSmall(access(), { stopWithoutService: mainStop });
    (small.fake as unknown as Record<string, unknown>)["postAccessStop"] = () => Promise.reject(new TypeError("fetch failed"));
    const button = small.container.querySelector<HTMLButtonElement>("#access-chip-stop, #action-access-stop");
    expect(button).not.toBeNull();
    const pressed = Date.now();
    fireEvent.click(button!);
    await waitFor(() => expect(readStop(broker).global).toBe(true));
    writtenWithin(pressed);
    expect(asked[0]?.from).toBe("small-window");
  });

  /*
   * With the service back, the stop keys still go to the main process, which
   * writes the stop first and only then tells the service (W5-1044, PA-08):
   * the window asked the service itself while it was up, so one that was up
   * and did not answer held the window's Stop.
   */
  it("back: the stop keys are still written by the main process first, the service told after", async () => {
    const shell = await onAccess();
    const live = (shell.fake as unknown as Record<string, unknown>)["postAccessStop"];
    await killed(shell);
    (shell.fake as unknown as Record<string, unknown>)["postAccessStop"] = live;
    shell.reopenStream();
    await waitFor(() => expect(text(shell, "#service-chip")).toBe("Yam is running"));
    const started = Date.now();
    fireEvent.keyDown(window, { key: "Escape", ctrlKey: true, altKey: true, shiftKey: true });
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]?.from).toBe("keys");
    expect(Date.parse(readStop(join(root, "own")).at ?? "") - started).toBeLessThanOrEqual(BUDGET_MS);
  });
});
