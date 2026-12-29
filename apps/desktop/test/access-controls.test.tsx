// @vitest-environment jsdom
/**
 * What Yam may control and with whom, as the app draws it (D12, W2U-90;
 * computer-control design §16.2).
 *
 * A switch per capability, Off, Ask or Allowed, and the known programs, Allow,
 * Ask or Deny. A name an agent gives itself is never offered Allow from
 * Access: the button is drawn disabled with its reason, and the sentence that
 * says why is on the screen. While an agent may drive Yam, Off and Deny stay
 * the person's — they only lower access — and the rest are inert.
 *
 * Shown failing (the W2U-90 commit says how): with the name's `noAllow` left
 * out of the button's `disabled`, "never offers Allow for a name" sees it live.
 * And (W3B-41) before a shell or an interpreter carried why, node's Allow was
 * live and nothing said its settings' Allow is read as Ask.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessScreen } from "../src/renderer/shell/Access.js";

afterEach(cleanup);

const NAME_NOT_ALLOWED =
  "A name is only what an agent calls itself, and any program can call itself that, so a name can be Ask or Deny but never Allow. Pair the agent, or name its program, to allow it.";
const you = { kind: "person", label: "You (Yam)", channel: "app" };
const agents = {
  agents: [
    { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude", holder: "Claude Code (MCP)" },
    { id: "p_claude", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: true, paired: true, agent: "a_claude", holder: "Claude Code (MCP)" },
    { id: "p_cursor", label: "cursor (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "cursor (MCP)", configuration: "cfg_cursor" },
  ],
};
const controls = {
  switches: [
    ["screen", "off", "The screen"],
    ["pointer", "allowed", "The pointer"],
    ["keyboard", "ask", "The keyboard"],
    ["clipboard", "ask", "The clipboard"],
    ["windows", "ask", "Windows"],
    ["programs", "ask", "Programs"],
    ["apps", "ask", "Apps"],
  ].map(([capability, state, name]) => ({ capability, state, name, covers: "What it covers.", permissions: [] })),
  states: {
    off: { label: "Off", sentence: "No agent may, whatever it was allowed." },
    ask: { label: "Ask", sentence: "Agents ask you first, unless you allowed them already." },
    allowed: { label: "Allowed", sentence: "Programs you set to Allow may, without asking; every other agent asks." },
  },
  known: [{ id: "k_claude", identity: { kind: "agent", agent: "a_claude" }, label: "Claude Code", effect: "allow", setBy: "You (Yam)", setAt: "" }],
  unlisted: "ask",
  nameNotAllowed: NAME_NOT_ALLOWED,
};
const load = async (extra: Record<string, unknown> = {}): Promise<AccessState> =>
  (await screenById("access").load(
    fakeService({
      access: { status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [], controls, ...extra }, agents, os: { rows: [] } } as FakeResponses["access"],
    }),
    {},
  )) as AccessState;
const shared = { params: {}, actions: actionsForScreen("access"), onParams: () => undefined } as const;

describe("what Yam may control, and with whom, on Access (D12)", () => {
  it("draws every switch with the others to choose, and sends what is chosen", async () => {
    const pressed: Array<[string, unknown]> = [];
    const screen = render(<AccessScreen state={await load()} {...shared} onAction={(id, args) => pressed.push([id, args])} />).container;
    const rows = [...screen.querySelectorAll("#access-switches tbody tr")].map((one) => one.textContent ?? "");
    expect(rows).toHaveLength(7);
    expect(rows[0]).toContain("The screen");
    expect(rows[0]).toContain("Off");
    const allow = screen.querySelector<HTMLButtonElement>("#access-switch-allowed-screen")!;
    expect(allow.disabled).toBe(false);
    fireEvent.click(allow);
    fireEvent.click(screen.querySelector<HTMLButtonElement>("#access-switch-off-pointer")!);
    expect(pressed).toEqual([
      ["access.switch", { capability: "screen", state: "allowed" }],
      ["access.switch", { capability: "pointer", state: "off" }],
    ]);
  });

  it("draws live view's switch with Ask alone to choose while it is off, and what it sees under it", async () => {
    const row = { capability: "live-view", state: "off", name: "Live view", covers: "Watch the applications you allow.", note: "Yam keeps no picture.", states: ["off", "ask"], permissions: ["screen.live"] };
    const pressed: Array<[string, unknown]> = [];
    const state = await load({ controls: { ...controls, switches: [...controls.switches, row] } });
    const screen = render(<AccessScreen state={state} {...shared} onAction={(id, args) => pressed.push([id, args])} />).container;
    expect(screen.querySelector("#access-switch-note-live-view")?.textContent).toBe("Yam keeps no picture.");
    expect(screen.querySelector("#access-switch-allowed-live-view")).toBeNull();
    expect(screen.querySelector("#access-switch-off-live-view")).toBeNull();
    fireEvent.click(screen.querySelector<HTMLButtonElement>("#access-switch-ask-live-view")!);
    expect(pressed).toEqual([["access.switch", { capability: "live-view", state: "ask" }]]);
  });

  it("never offers Allow for a name an agent gives itself, and says why on the screen", async () => {
    const pressed: Array<[string, unknown]> = [];
    const screen = render(<AccessScreen state={await load()} {...shared} onAction={(id, args) => pressed.push([id, args])} />).container;
    const text = screen.querySelector("#access-known")?.textContent ?? "";
    expect(text).toContain("Claude Code");
    expect(text).toContain("cursor");
    const allow = screen.querySelector<HTMLButtonElement>("#access-known-allow-p-cursor")!;
    expect(allow.disabled).toBe(true);
    expect(allow.title).toBe(NAME_NOT_ALLOWED);
    expect(screen.querySelector("#access-known-names")?.textContent).toBe(NAME_NOT_ALLOWED);
    // Deny it can, and the paired agent may be set back to Ask.
    fireEvent.click(screen.querySelector<HTMLButtonElement>("#access-known-deny-p-cursor")!);
    fireEvent.click(screen.querySelector<HTMLButtonElement>("#access-known-ask-k-claude")!);
    expect(pressed).toEqual([
      ["access.known", { effect: "deny", agent: "p_cursor" }],
      ["access.known", { effect: "ask", agent: "a_claude" }],
    ]);
  });

  it("never offers Allow for a shell or an interpreter, says why, and draws an Allow the settings hold for one as Ask, saying so", async () => {
    const RUNS_CODE = "A shell or an interpreter runs whatever code it is handed, so allowing it would allow every agent and script it runs, not one. It can be Ask or Deny but never Allow. Pair the agent to allow it.";
    const withNode = {
      ...controls,
      known: [
        ...controls.known,
        // As the broker lists it (W3B-41): written as Allow before Yam refused it, read as Ask.
        { id: "k_node", identity: { kind: "executable", path: "/usr/local/bin/node" }, label: "node", effect: "ask", written: "allow", notAllowed: RUNS_CODE, setBy: "You (terminal)", setAt: "" },
      ],
    };
    const pressed: Array<[string, unknown]> = [];
    const screen = render(<AccessScreen state={await load({ controls: withNode })} {...shared} onAction={(id, args) => pressed.push([id, args])} />).container;
    const allow = screen.querySelector<HTMLButtonElement>("#access-known-allow-k-node")!;
    expect(allow.disabled).toBe(true);
    expect(allow.title).toBe(RUNS_CODE);
    expect(screen.querySelector("#access-known-programs")?.textContent).toBe(RUNS_CODE);
    expect(screen.querySelector("#access-known-read-as-k-node")?.textContent).toContain("Your settings say Allow for it, and Yam reads it as Ask.");
    // The names' sentence stays the names' own.
    expect(screen.querySelector("#access-known-names")?.textContent).toBe(NAME_NOT_ALLOWED);
    // Deny it can: that only lowers access.
    fireEvent.click(screen.querySelector<HTMLButtonElement>("#access-known-deny-k-node")!);
    expect(pressed).toEqual([["access.known", { effect: "deny", program: "/usr/local/bin/node" }]]);
  });

  it("keeps Off and Deny the person's while an agent may drive Yam, and the rest inert with why", async () => {
    const screen = render(<AccessScreen state={await load({ yamDrivers: ["yam-on-yam (MCP)"] })} {...shared} onAction={() => undefined} />).container;
    expect(screen.querySelector<HTMLButtonElement>("#access-switch-off-pointer")!.disabled).toBe(false);
    expect(screen.querySelector<HTMLButtonElement>("#access-known-deny-k-claude")!.disabled).toBe(false);
    const allowed = screen.querySelector<HTMLButtonElement>("#access-switch-allowed-screen")!;
    expect(allowed.disabled).toBe(true);
    expect(allowed.title).toContain("can use Yam right now");
    expect(screen.querySelector<HTMLButtonElement>("#access-forget-known-k-claude")!.disabled).toBe(true);
  });

  it("draws neither section for a broker that sent none", async () => {
    const screen = render(<AccessScreen state={await load({ controls: undefined })} {...shared} onAction={() => undefined} />).container;
    expect(screen.querySelector("#access-switches-section")).toBeNull();
    expect(screen.querySelector("#access-known-section")).toBeNull();
  });
});

/*
 * What a configuration allows, held until a person confirms it (D10; CA-K05):
 * the broker answers it as `ask`, and Access drew it "not move and click your
 * pointer in gedit" beside "its configuration allows it once you confirm it"
 * and Confirm — a refusal next to the button that allows it (the look
 * checker, wave 3b's verification, from a real broker in the X11 image).
 */
describe("what a configuration allows, held until confirmed, on Access (D10)", () => {
  it("says what it would allow, not that it may not", async () => {
    const held = { id: "g_launch_1", principal: "p_cursor", permission: "input.pointer", scope: ["gedit"], effect: "ask", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "launch", createdBy: "configuration", createdAt: "2026-09-09T18:02:00.000Z", reason: "its configuration is not confirmed" };
    const screen = render(<AccessScreen state={await load({ grants: [held] })} {...shared} onAction={() => undefined} />).container;
    const row = screen.querySelector("#access-grants tbody tr")?.textContent ?? "";
    expect(row).toContain("once you confirm it");
    expect(row).toContain("move and click your pointer in");
    expect(row).not.toContain("not move");
  });

  /*
   * And while the agents could not be read (W3A-56; found re-checking W3B-51
   * in wave 3b's verification): Yam cannot name the configuration then, and
   * the held permission was drawn as refused again — "not move and click your
   * pointer in gedit · its configuration allows it".
   */
  it("says what it would allow while the agents could not be read, and that it waits for a confirmation", async () => {
    const held = { id: "g_launch_1", principal: "p_cursor", permission: "input.pointer", scope: ["gedit"], effect: "ask", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "launch", createdBy: "configuration", createdAt: "2026-09-09T18:02:00.000Z", reason: "its configuration is not confirmed" };
    const state = (await screenById("access").load(
      fakeService({
        access: { status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [held], requests: [], controls }, agents: new TypeError("fetch failed"), os: { rows: [] } } as FakeResponses["access"],
      }),
      {},
    )) as AccessState;
    expect(state.agentsNote, "the agents were read").toBeDefined();
    const screen = render(<AccessScreen state={state} {...shared} onAction={() => undefined} />).container;
    const row = screen.querySelector("#access-grants tbody tr")?.textContent ?? "";
    expect(row).toContain("move and click your pointer in");
    expect(row, "a held permission drawn as refused").not.toContain("not move");
    expect(row, "a held permission said to be allowed").toContain("once you confirm it");
  });
});

/*
 * The same faults the macOS guest's cockpit showed (W5-73), in the app's
 * Access: "Known programs · 0 listed" over the agents it listed, and a
 * permission for a while that lasted "until in 2 hours".
 */
describe("Access counts what it lists, and says how long in words (W5-73)", () => {
  it("counts every known program it draws", async () => {
    const screen = render(<AccessScreen state={await load()} {...shared} onAction={() => undefined} />).container;
    const section = screen.querySelector("#access-known-section")?.textContent ?? "";
    // The paired agent the person listed, and the agent known only by its name: two rows, one of them listed.
    const drawn = screen.querySelectorAll("#access-known tbody tr").length;
    expect(drawn).toBe(2);
    expect(section).toContain(`Known programs · ${String(drawn)}`);
    expect(section).not.toMatch(/\d+ listed/);
  });

  it("says a permission for a while lasts for so long more, never \"until in\"", async () => {
    const until = new Date(Date.now() + 2 * 3_600_000 + 60_000).toISOString();
    const grant = { id: "g_while", principal: "p_cursor", permission: "screen.view", scope: ["G1Oracle"], effect: "allow", lifetime: { kind: "until", until }, attendance: "attended", origin: "policy", createdBy: "You (Yam)", createdAt: new Date().toISOString() };
    const screen = render(<AccessScreen state={await load({ grants: [grant] })} {...shared} onAction={() => undefined} />).container;
    const text = screen.textContent ?? "";
    expect(text).not.toMatch(/until\s*in /);
    expect(text).toMatch(/for 2 hours more/);
  });
});

/*
 * W5-76: over SSH macOS named no holder. The doctor said Yam "cannot tell
 * whether it is Yam"; Access's Given to said "a program macOS did not name,
 * not Yam" on every row.
 */
describe("Given to, where macOS named no holder (W5-76)", () => {
  it("says Yam cannot tell whether it is Yam, never not Yam", async () => {
    const nobody = { program: "a program macOS did not name", isYam: false, named: false };
    const os = { platform: "darwin", rows: [{ permission: "Accessibility", state: "granted", holder: nobody, enables: ["pointing and typing"], canRequest: false, check: "ax/accessibility" }] };
    const state = (await screenById("access").load(
      fakeService({ access: { status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [], controls }, agents, os } as FakeResponses["access"] }),
      {},
    )) as AccessState;
    const table = render(<AccessScreen state={state} {...shared} onAction={() => undefined} />).container.querySelector("#access-os")?.textContent ?? "";
    expect(table).not.toContain("not Yam");
    expect(table).toContain("a program macOS did not name: Yam cannot tell whether it is Yam");
  });
});
