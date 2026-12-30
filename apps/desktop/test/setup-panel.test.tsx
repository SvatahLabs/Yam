// @vitest-environment jsdom
/**
 * The Access screen's setup panel (D3): one button, "Connect Claude Code",
 * where Yam's background service runs, and each missing macOS permission
 * with the System Settings pane that grants it. And the app's owner record,
 * which makes a terminal or an agent wait for the app's broker, or open the
 * app by its path.
 */
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState } from "@svatah/yam-screens";
import { AccessScreen, SETUP_LOOK_MS } from "../src/renderer/shell/Access.js";
import { MAC_PANES, MAC_USES, setupStatus } from "../src/renderer/shell/setup-status.js";
import { brokerUnder, recordAppOwner } from "../src/main/service.js";
import { access } from "./shell-harness.js";

afterEach(() => {
  cleanup();
  delete (window as unknown as { yam?: unknown }).yam;
});

type Row = AccessState["os"][number];
const row = (permission: string, state: Row["state"], settings?: string): Row => ({ permission, state, enables: [], canRequest: false, ...(settings === undefined ? {} : { settings }) });

describe("the setup status (D3)", () => {
  it("lists each missing macOS permission once, with its System Settings pane", () => {
    const status = setupStatus(
      [
        row("Accessibility", "denied", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"),
        row("Screen Recording", "granted"),
        row("Input Monitoring", "unknown"),
        row("Automation", "denied"),
        row("Automation", "granted"),
      ],
      { under: "yam", platform: "darwin" },
    );
    expect(status.missing).toEqual([
      { permission: "Accessibility", settings: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility", use: MAC_USES.Accessibility },
      { permission: "Input Monitoring", settings: MAC_PANES["Input Monitoring"], use: MAC_USES["Input Monitoring"] },
      { permission: "Automation", settings: MAC_PANES.Automation, use: MAC_USES.Automation },
    ]);
    expect(MAC_PANES["Input Monitoring"]).toContain("Privacy_ListenEvent");
    expect(MAC_PANES["Screen Recording"]).toContain("Privacy_ScreenCapture");
    expect(status.underYam).toBe(true);
    expect(status.broker).toBe("Computer control runs inside Yam, so the macOS permissions it needs are Yam's.");
  });

  it("says who holds the broker when it is not Yam", () => {
    const status = setupStatus([], { under: "other", where: "@svatah/yam 0.2.0 (/opt/yam/dist/bin.js)", platform: "darwin" });
    expect(status.underYam).toBe(false);
    expect(status.broker).toContain("started by @svatah/yam 0.2.0 (/opt/yam/dist/bin.js), not Yam");
    // A next step, not only a state (HM-08).
    expect(status.broker).toContain("quit and reopen Yam");
  });

  it("says that a closed Yam left it, and that nothing is to be done but end the session", () => {
    const status = setupStatus([], { under: "other", left: true, where: "Yam.app 0.2.16", platform: "darwin" });
    expect(status.underYam).toBe(false);
    expect(status.broker).toMatch(/^Yam was closed while an agent was connected/);
    expect(status.broker).toContain("When the agent's session ends, Yam takes over by itself.");
    expect(status.broker).not.toMatch(/not Yam|reopen/);
  });

  it("lists no macOS permission off macOS", () => {
    expect(setupStatus([row("Accessibility", "denied")], { under: "yam", platform: "linux" }).missing).toEqual([]);
  });

  it("names macOS only on a Mac (0.2.6 fix 4, N6: Ubuntu's Set up spoke of macOS permissions)", () => {
    for (const platform of ["linux", "win32"]) {
      const under = setupStatus([], { under: "yam", platform });
      expect(under.broker).toBe("Computer control runs inside Yam.");
      const other = setupStatus([], { under: "other", where: "@svatah/yam 0.2.0 (/usr/lib/node_modules/@svatah/yam/dist/bin.js)", platform });
      expect(other.broker).toBe(
        "Computer control was started by @svatah/yam 0.2.0 (/usr/lib/node_modules/@svatah/yam/dist/bin.js), not Yam. End the agent's session there, then quit and reopen Yam: Yam takes it over.",
      );
      for (const one of [under, other, setupStatus([], { under: "none", platform })]) expect(one.broker, platform).not.toMatch(/macOS/);
    }
    expect(setupStatus([], { under: "other", platform: "darwin" }).broker).toContain("so macOS checks that program's permissions instead of Yam's");
  });
});

describe("the setup panel (D3)", () => {
  it("connects Claude Code on one click, shows the line to copy when it could not, and opens each missing pane", async () => {
    let connects = 0;
    (window as unknown as { yam: unknown }).yam = {
      setupStatus: async () => ({ under: "yam", platform: "darwin" }),
      connectClaudeCode: async () => {
        connects += 1;
        return { connected: false, said: "Claude Code's `claude` command was not found on this computer.", copy: "claude mcp add-json --scope user yam '{}'" };
      },
      onFront: () => () => undefined,
    };
    const answers = access({});
    const state = (await screenById("access").load(fakeService({ access: answers }), {})) as AccessState;
    const asked: Array<[string, unknown]> = [];
    const drawn = { ...state, os: [row("Screen Recording", "denied"), row("Accessibility", "granted")] };
    const { container } = render(<AccessScreen state={drawn} params={{}} actions={actionsForScreen("access")} onAction={(id, args) => void asked.push([id, args])} onParams={() => undefined} />);
    await waitFor(() => expect(container.querySelector("#access-setup-broker")?.textContent).toContain("runs inside Yam"));
    const missing = container.querySelector("#access-setup-missing");
    expect(missing?.textContent).toContain("Screen Recording");
    expect(missing?.textContent).not.toContain("Accessibility");
    fireEvent.click(missing!.querySelector("button")!);
    expect(asked).toContainEqual(["access.os-settings", { permission: "Screen Recording" }]);
    fireEvent.click(container.querySelector("#access-connect-claude-code")!);
    await waitFor(() => expect(container.querySelector("#access-connect-copy")?.textContent).toBe("claude mcp add-json --scope user yam '{}'"));
    expect(connects).toBe(1);
  });

  it("offers Install the yam command beside Connect Claude Code, and shows what it said (N7)", async () => {
    let installs = 0;
    (window as unknown as { yam: unknown }).yam = {
      setupStatus: async () => ({ under: "yam", platform: "darwin" }),
      connectClaudeCode: async () => ({ connected: true, said: "Claude Code can use Yam now." }),
      installYamCommand: async () => {
        installs += 1;
        return { installed: true, said: "Installed the yam command in ~/.local/bin. Open a new terminal window, then run yam ui." };
      },
      onFront: () => () => undefined,
    };
    const state = (await screenById("access").load(fakeService({ access: access({}) }), {})) as AccessState;
    const { container } = render(<AccessScreen state={state} params={{}} actions={actionsForScreen("access")} onAction={() => undefined} onParams={() => undefined} />);
    const buttons = container.querySelector("#access-setup-buttons");
    expect(buttons?.querySelector("#access-connect-claude-code")).not.toBeNull();
    expect(buttons?.querySelector("#access-install-yam-command")?.textContent).toBe("Install the yam command");
    // A button like Connect Claude Code, not a borderless one that reads as a label (0.2.6 fix 1; uat-025 m-05).
    expect(buttons?.querySelector("#access-install-yam-command")?.className).toBe(buttons?.querySelector("#access-connect-claude-code")?.className);
    fireEvent.click(container.querySelector("#access-install-yam-command")!);
    await waitFor(() => expect(container.querySelector("#access-yam-command-said")?.textContent).toContain("Installed the yam command in ~/.local/bin"));
    expect(installs).toBe(1);
  });

  it("does not offer the yam command where the window cannot install it", async () => {
    (window as unknown as { yam: unknown }).yam = { setupStatus: async () => ({ under: "yam", platform: "darwin" }), onFront: () => () => undefined };
    const state = (await screenById("access").load(fakeService({ access: access({}) }), {})) as AccessState;
    const { container } = render(<AccessScreen state={state} params={{}} actions={actionsForScreen("access")} onAction={() => undefined} onParams={() => undefined} />);
    await waitFor(() => expect(container.querySelector("#access-setup-broker")).not.toBeNull());
    expect(container.querySelector("#access-install-yam-command")).toBeNull();
  });
});

describe("Set up's Try it (YB-63, N3)", () => {
  const drawWith = async (platform: string, os: Row[], under: "yam" | "other" = "yam") => {
    (window as unknown as { yam: unknown }).yam = { setupStatus: async () => ({ under, platform }), onFront: () => () => undefined };
    const state = (await screenById("access").load(fakeService({ access: access({}) }), {})) as AccessState;
    return { ...state, os };
  };
  const GRANTED = [row("Accessibility", "granted"), row("Screen Recording", "granted")];

  it("is hidden while Screen Recording is missing, and shown once it is granted, on a Mac only", async () => {
    for (const [platform, os, under, shown] of [
      ["darwin", [row("Accessibility", "granted"), row("Screen Recording", "denied")], "yam", false],
      ["darwin", [row("Accessibility", "granted")], "yam", false],
      ["darwin", GRANTED, "yam", true],
      ["darwin", GRANTED, "other", false],
      ["linux", GRANTED, "yam", false],
    ] as const) {
      const drawn = await drawWith(platform, [...os], under);
      const { container, unmount } = render(<AccessScreen state={drawn} params={{}} actions={actionsForScreen("access")} onAction={() => undefined} onParams={() => undefined} />);
      await waitFor(() => expect(container.querySelector("#access-setup-broker")).not.toBeNull());
      expect(container.querySelector("#access-setup-try") !== null, `${platform} ${under} ${JSON.stringify(os)}`).toBe(shown);
      unmount();
    }
  });

  it("runs access.try-it, and says its answer in #access-setup-try-said, with Try it again after a failure", async () => {
    const drawn = await drawWith("darwin", GRANTED);
    const asked: string[] = [];
    const draw = (lastOutcome?: { id: string; ok: boolean; value: unknown; message?: string }) => (
      <AccessScreen state={drawn} params={{}} actions={actionsForScreen("access")} onAction={(id) => void asked.push(id)} onParams={() => undefined} {...(lastOutcome === undefined ? {} : { lastOutcome })} />
    );
    // An earlier outcome of another press is not this press's answer.
    const earlier = { id: "access.try-it", ok: true, value: undefined, message: "from before" };
    const { container, rerender } = render(draw(earlier));
    await waitFor(() => expect(container.querySelector("#access-setup-try")).not.toBeNull());
    expect(container.querySelector("#access-setup-try-note")?.textContent).toContain("choose Allow");
    expect(container.querySelector("#access-setup-try-said")).toBeNull();
    await waitFor(() => expect(container.querySelector("#access-setup-ready")?.textContent).toBe("One step is left: press Try it, below."));
    fireEvent.click(container.querySelector("#access-setup-try")!);
    expect(asked).toEqual(["access.try-it"]);
    expect(container.querySelector("#access-setup-try-said")).toBeNull();
    rerender(draw({ id: "access.try-it", ok: false, value: undefined, message: "Yam could not see the screen: Screen Recording is not granted to Yam." }));
    expect(container.querySelector("#access-setup-try-said")?.textContent).toBe("Yam could not see the screen: Screen Recording is not granted to Yam.");
    expect(container.querySelector("#access-setup-try")?.textContent).toBe("Try it again");
    // The line above names the button as it reads now (uat-026 m-32).
    expect(container.querySelector("#access-setup-ready")?.textContent).toBe("One step is left: press Try it again, below.");
    fireEvent.click(container.querySelector("#access-setup-try")!);
    rerender(draw({ id: "access.try-it", ok: true, value: undefined, message: "Yam reached System Events and saw the screen." }));
    expect(container.querySelector("#access-setup-try-said")?.textContent).toBe("Yam reached System Events and saw the screen.");
    expect(container.querySelector("#access-setup-try")?.textContent).toBe("Try it");
  });

  it("keeps its answer, and the button, when another outcome comes after it (the re-check when Yam comes to the front; 0.2.5 guest)", async () => {
    const drawn = await drawWith("darwin", GRANTED);
    const asked: string[] = [];
    const draw = (lastOutcome?: { id: string; ok: boolean; value: unknown; message?: string }) => (
      <AccessScreen state={drawn} params={{}} actions={actionsForScreen("access")} onAction={(id) => void asked.push(id)} onParams={() => undefined} {...(lastOutcome === undefined ? {} : { lastOutcome })} />
    );
    const recheck = (n: number) => ({ id: "access.os-recheck", ok: true, value: n, message: "Checked the operating system's permissions again." });
    const { container, rerender } = render(draw());
    await waitFor(() => expect(container.querySelector("#access-setup-try")).not.toBeNull());
    expect(container.querySelector("#access-setup-try-note")?.textContent).toBe(
      "macOS may ask twice, one question at a time: first to let Yam control System Events, then to let Yam see the screen directly. Each time, choose Allow; neither needs a password.",
    );
    fireEvent.click(container.querySelector("#access-setup-try")!);
    // A prompt closes while the Try runs: Yam comes to the front and re-checks.
    rerender(draw(recheck(1)));
    expect((container.querySelector("#access-setup-try") as HTMLButtonElement).disabled).toBe(true);
    rerender(draw({ id: "access.try-it", ok: false, value: undefined, message: "Yam could not reach System Events: no." }));
    // The other prompt closes after the answer: another re-check.
    rerender(draw(recheck(2)));
    expect(container.querySelector("#access-setup-try-said")?.textContent).toBe("Yam could not reach System Events: no.");
    const button = container.querySelector("#access-setup-try") as HTMLButtonElement;
    expect(button.textContent).toBe("Try it again");
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(asked).toEqual(["access.try-it", "access.try-it"]);
    expect(container.querySelector("#access-setup-try-said")).toBeNull();
  });
});

describe("Set up's one line on where it stands (0.2.6 fix 5; uat-025 m-37)", () => {
  const DONE = "Set up is done: nothing else is in the way of an agent using this computer.";
  const LEFT = "One step is left: press Try it, below.";
  const GRANTED = [row("Accessibility", "granted"), row("Screen Recording", "granted")];
  /** A bridge whose preferences keep Set up's progress as the main process would, with every write seen. */
  const withPreferences = (platform: string, setup?: { underway: boolean; tried: boolean }) => {
    const writes: unknown[] = [];
    let now = setup;
    (window as unknown as { yam: unknown }).yam = {
      setupStatus: async () => ({ under: "yam", platform }),
      onFront: () => () => undefined,
      preferences: async (next?: { setup?: { underway: boolean; tried: boolean } }) => {
        if (next !== undefined) {
          writes.push(next);
          now = next.setup ?? now;
        }
        return { theme: "system", window: { width: 1, height: 1 }, recentProjects: [], ...(now === undefined ? {} : { setup: now }) };
      },
    };
    return writes;
  };
  const drawn = async (os: Row[], lastOutcome?: { id: string; ok: boolean; value: unknown; message?: string }) => {
    const state = (await screenById("access").load(fakeService({ access: access({}) }), {})) as AccessState;
    return <AccessScreen state={{ ...state, os }} params={{}} actions={actionsForScreen("access")} onAction={() => undefined} onParams={() => undefined} {...(lastOutcome === undefined ? {} : { lastOutcome })} />;
  };
  const panelText = (container: HTMLElement): string => container.querySelector("#access-setup-section")?.textContent ?? "";

  it("says Try it is what is left on a Mac before it has worked, then says done once, after it works", async () => {
    const writes = withPreferences("darwin");
    const { container, rerender } = render(await drawn(GRANTED));
    await waitFor(() => expect(container.querySelector("#access-setup-ready")?.textContent).toBe(LEFT));
    expect(panelText(container)).not.toMatch(/done|You are set/);
    fireEvent.click(container.querySelector("#access-setup-try")!);
    rerender(await drawn(GRANTED, { id: "access.try-it", ok: true, value: undefined, message: "Yam reached System Events and saw the screen." }));
    await waitFor(() => expect(container.querySelector("#access-setup-ready")?.textContent).toBe(DONE));
    expect(container.querySelector("#access-setup-try-said")?.textContent).toBe("Yam reached System Events and saw the screen.");
    expect(panelText(container).match(/done/g)).toHaveLength(1);
    expect(container.querySelectorAll("#access-setup-ready")).toHaveLength(1);
    expect(writes).toContainEqual({ setup: { underway: false, tried: true } });
  });

  it("keeps saying Try it is left after a failed Try, named as its button now reads (uat-026 m-32)", async () => {
    withPreferences("darwin");
    const { container, rerender } = render(await drawn(GRANTED));
    await waitFor(() => expect(container.querySelector("#access-setup-try")).not.toBeNull());
    fireEvent.click(container.querySelector("#access-setup-try")!);
    rerender(await drawn(GRANTED, { id: "access.try-it", ok: false, value: undefined, message: "Yam could not reach System Events: no." }));
    expect(container.querySelector("#access-setup-ready")?.textContent).toBe("One step is left: press Try it again, below.");
    expect(container.querySelector("#access-setup-try")?.textContent).toBe("Try it again");
  });

  it("knows after a restart that Try it worked", async () => {
    withPreferences("darwin", { underway: false, tried: true });
    const { container } = render(await drawn(GRANTED));
    await waitFor(() => expect(container.querySelector("#access-setup-ready")?.textContent).toBe(DONE));
  });

  it("forgets that Try it worked when a permission is missing again, and says no line while one is", async () => {
    const writes = withPreferences("darwin", { underway: false, tried: true });
    const { container } = render(await drawn([row("Accessibility", "granted"), row("Screen Recording", "denied")]));
    await waitFor(() => expect(writes).toContainEqual({ setup: { underway: false, tried: false } }));
    expect(container.querySelector("#access-setup-ready")).toBeNull();
    expect(container.querySelector("#access-setup-missing")).not.toBeNull();
  });

  it("marks Set up underway on Open the setting, and not underway once it is done (0.2.6 fix 2)", async () => {
    const writes = withPreferences("darwin");
    const { container } = render(await drawn([row("Accessibility", "granted"), row("Screen Recording", "denied")]));
    await waitFor(() => expect(container.querySelector("#access-setup-missing button")).not.toBeNull());
    fireEvent.click(container.querySelector("#access-setup-missing button")!);
    expect(writes).toContainEqual({ setup: { underway: true, tried: false } });
    cleanup();
    const after = withPreferences("darwin", { underway: true, tried: true });
    const done = render(await drawn(GRANTED));
    await waitFor(() => expect(done.container.querySelector("#access-setup-ready")?.textContent).toBe(DONE));
    await waitFor(() => expect(after).toContainEqual({ setup: { underway: false, tried: true } }));
  });

  it("looks at the broker again until Yam has taken it over, as after macOS's Quit & Reopen (0.2.6; uat-026 m-13)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      withPreferences("darwin", { underway: true, tried: true });
      const yam = (window as unknown as { yam: { setupStatus: () => Promise<unknown> } }).yam;
      // The window mounts before its service has taken the broker over.
      let under = "none";
      let asked = 0;
      yam.setupStatus = async () => {
        asked += 1;
        return { under, platform: "darwin" };
      };
      const { container } = render(await drawn(GRANTED));
      await waitFor(() => expect(panelText(container)).toContain("Computer control is not running yet."));
      expect(container.querySelector("#access-setup-ready")?.textContent).not.toBe(DONE);
      under = "yam";
      await vi.advanceTimersByTimeAsync(SETUP_LOOK_MS);
      await waitFor(() => expect(panelText(container)).toContain("Computer control runs inside Yam"));
      expect(panelText(container)).not.toContain("not running");
      await waitFor(() => expect(container.querySelector("#access-setup-ready")?.textContent).toBe(DONE));
      // Under Yam it stops looking: the front still re-reads it.
      const then = asked;
      await vi.advanceTimersByTimeAsync(SETUP_LOOK_MS * 3);
      expect(asked).toBe(then);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says done off a Mac, where there is no Try it", async () => {
    withPreferences("linux");
    const { container } = render(await drawn([]));
    await waitFor(() => expect(container.querySelector("#access-setup-ready")?.textContent).toBe(DONE));
    expect(container.querySelector("#access-setup-try")).toBeNull();
  });
});

describe("the app's owner record (D3)", () => {
  it("records the bundle a packaged app runs from, and nothing for a development build", () => {
    const written: unknown[] = [];
    expect(recordAppOwner({ packaged: false, executable: "/x/Electron.app/Contents/MacOS/Electron", write: (one) => void written.push(one) })).toBeUndefined();
    expect(written).toEqual([]);
    // Joined, so the bundle is found by this system's separator (bundlePathOf): the same strings on macOS.
    const bundle = join("/Applications", "Yam.app");
    const executable = join(bundle, "Contents", "MacOS", "Yam");
    const owner = recordAppOwner({ packaged: true, executable, write: (one) => void written.push(one) });
    expect(owner).toMatchObject({ pid: process.pid, appPath: bundle, executable });
    expect(written).toHaveLength(1);
  });

  it("tells a broker under this app from one a terminal started", () => {
    const base = { url: "http://127.0.0.1:1", token: "t", pid: 1, startedAt: "" };
    expect(brokerUnder(42, () => ({ ...base, appPid: 42 }))).toEqual({ under: "yam" });
    expect(brokerUnder(42, () => ({ ...base, startedBy: "@svatah/yam 0.2.0", bin: "/opt/yam/dist/bin.js" }))).toEqual({ under: "other", where: "@svatah/yam 0.2.0 (/opt/yam/dist/bin.js)" });
    expect(brokerUnder(42, () => undefined)).toEqual({ under: "none" });
    // One a copy of Yam that has closed left, and one another running copy holds.
    const other = () => ({ ...base, appPid: 41, startedBy: "Yam.app 0.2.16" });
    expect(brokerUnder(42, other, () => false)).toEqual({ under: "other", left: true, where: "Yam.app 0.2.16" });
    expect(brokerUnder(42, other, () => true)).toEqual({ under: "other", where: "Yam.app 0.2.16" });
  });
});
