// @vitest-environment jsdom
/**
 * Access as the app draws it (PA-10, computer-control design §16.2): the
 * inspector, the chip and the request panel, from the model's state.
 *
 * What a person reads when the broker's answer is not the whole story: a
 * client that gives a paired agent's name is not that agent (W2-13); Access
 * that did not load is not Access with nothing in it (W2-26); and OS
 * permissions with none to show say why in the model's words (W2-27).
 */
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessChip, AccessInspector, AccessScreen, CLICK_GUARD_MS, RequestPanel } from "../src/renderer/shell/Access.js";
import { access, mountSmall, pending } from "./shell-harness.js";

afterEach(cleanup);

const load = async (access: FakeResponses["access"]): Promise<AccessState> =>
  (await screenById("access").load(fakeService({ access }), {})) as AccessState;

const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;

describe("a client that gives a paired agent's name (W2-13)", () => {
  /*
   * The broker labels a client that declares a paired agent's name with that
   * agent's label, and lists the paired record first. The panel found the
   * paired record by label for the impostor's request: it named it as the
   * paired agent, marked nothing, and offered "Allow always" (wave 2
   * verification, attack 2, 1b). The request now carries the paired record.
   */
  const you = { kind: "person", label: "You (Yam)", channel: "app" };
  const pending = { asks: [{ permission: "app.drive", scope: ["Terminal"] }], preview: ["use Terminal"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" };
  const agents = {
    agents: [
      { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude", holder: "Claude Code (MCP)" },
      { id: "p_claude", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: true, paired: true, agent: "a_claude", holder: "Claude Code (MCP)" },
      { id: "p_imposter", label: "Claude Code (MCP)", connected: true, transport: "http", verified: true, paired: false, holder: "Claude Code (MCP)", configuration: "cfg_x" },
    ],
  };
  const asking = async (request: Record<string, unknown>): Promise<AccessState> =>
    await load({ status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [{ ...pending, ...request }] }, agents, os: { rows: [] } });
  /** The panel, its "More answers" open; what it says, what its live region says, and whether it offers always. */
  const panel = (state: AccessState): { text: string; who: string; unpaired: string | undefined; announced: string; always: boolean } => {
    const { container } = render(<RequestPanel state={state} onAction={() => undefined} />);
    const more = container.querySelector<HTMLButtonElement>("#request-panel-more");
    if (more !== null) fireEvent.click(more);
    return {
      text: container.textContent ?? "",
      who: container.querySelector("#request-panel-agent")?.textContent ?? "",
      unpaired: container.querySelector("#request-panel-unpaired")?.textContent ?? undefined,
      announced: container.querySelector("#request-panel-announce")?.textContent ?? "",
      always: container.querySelector("#request-panel-allow-always") !== null,
    };
  };

  it("marks it not paired where its name is shown, and offers it no Allow always", async () => {
    const state = await asking({ id: "ar_imp", principal: "p_imposter", reason: { text: "trust me", by: "agent" } });
    const shown = panel(state);
    expect(shown.who).toBe("Claude Code");
    expect(shown.always, "always offered to a client that is not paired").toBe(false);
    // It gives the paired agent's very name, and the mark says so (W2U-32).
    expect(shown.unpaired).toBe("not paired — it uses the name of an agent you paired");
    // What a screen reader hears says it too: the live region, on its own (W2U-46) — the mark beside the name made the panel's text say it whatever the live region did.
    expect(shown.announced, "the live region names the impostor as the paired agent").toContain("not paired");
    cleanup();
    // On the Access screen too: the table's row, and the inspector beside it.
    const table = render(<AccessScreen state={state} {...shared} />).container.querySelector("#access-requests")?.textContent ?? "";
    expect(table).toContain("not paired — it uses the name of an agent you paired");
    cleanup();
    const inspector = render(<AccessInspector state={state} {...shared} />).container;
    expect(inspector.querySelector("#inspector-request-unpaired")?.textContent).toBe("not paired — it uses the name of an agent you paired");
    // Always is behind More answers: opened first, or its absence says nothing (W2U-46).
    fireEvent.click(inspector.querySelector("#inspector-request-more")!);
    expect(inspector.querySelector("#inspector-request-deny-always"), "More answers did not open").not.toBeNull();
    expect(inspector.querySelector("#inspector-request-allow-always"), "always offered in the inspector to a client that is not paired").toBeNull();
  });

  it("offers the paired agent its Allow always, and marks nothing", async () => {
    const shown = panel(await asking({ id: "ar_own", principal: "p_claude", agent: "a_claude" }));
    expect(shown.unpaired).toBeUndefined();
    expect(shown.text).not.toContain("not paired");
    expect(shown.always).toBe(true);
  });
});

describe("the OS permissions with none to show (W2-27)", () => {
  /*
   * The app wrote this sentence itself, in front of whatever note there was:
   * "Computer control is not available here yet: This view is not a
   * person's…" — a claim the note did not make. It is the model's now.
   */
  it("draws the model's sentence for each reason, and nothing in front of it", async () => {
    const person = { you: { kind: "person", label: "You (Yam)", channel: "app" }, requests: [], grants: [] };
    for (const access of [
      { status: { you: { kind: "unattributed", label: "An unnamed program · Yam's service" } } },
      { status: person, os: { rows: [], platform: "darwin", note: "This broker was started without the doctor's checks; yam surface doctor reports them." } },
      { status: person, os: { rows: [], platform: "freebsd", measuredAt: "2026-09-09T18:41:00.000Z", note: "This operating system has no permission for Yam to ask for." } },
    ]) {
      const state = await load(access);
      const table = render(<AccessScreen state={state} {...shared} />).container.querySelector("#access-os")?.textContent ?? "";
      expect(state.osNote).toBeDefined();
      expect(table).toContain(state.osNote);
      expect(table).not.toContain("Computer control is not available here yet");
      cleanup();
    }
  });
});

describe("Access that did not load (W2-26)", () => {
  it("says so in the inspector and on the chip, and never that nothing is waiting", async () => {
    const unreachable = new TypeError("fetch failed");
    const state = await load({ status: unreachable, agents: unreachable, os: unreachable });
    const inspector = render(<AccessInspector state={state} {...shared} />).container.textContent ?? "";
    expect(inspector).not.toContain("Nothing is waiting for you");
    expect(inspector).not.toContain("Nothing has been decided yet");
    // Not that it is empty, and not the reason again: the red panel says it, beside its fix (W5-1185; CA-X05).
    expect(inspector).toContain("Nothing to show here yet.");
    expect(inspector).not.toContain("could not check who may use your computer");
    const chip = render(<AccessChip state={state} onOpen={() => undefined} onAction={() => undefined} />).container;
    // In any case (W2U-46): the chip says "No agents" since CA-X04, and a check for "no agents" could not fail.
    expect(chip.textContent).not.toMatch(/no agents/i);
    expect(chip.querySelector("#access-chip")?.getAttribute("aria-label")).toContain("Yam's service stopped");
  });
});

describe("one of Access's reads failing, the rest read (W3A-56)", () => {
  /*
   * One failed read was the whole screen's: this computer's permissions alone
   * — a Linux broker's X11 rows, say — or the agents alone, and Access said it
   * "did not load" and "cannot show what is waiting", beside the request its
   * own inspector showed. Each part says what it could not read now, and the
   * rest is drawn.
   */
  const PERSON = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "screens", "test", "fixtures", "access-person.json"), "utf8")) as { status: unknown; agents: unknown; os: unknown };
  const down = new TypeError("fetch failed");

  it("this computer's permissions: that table says so, and what waits, who is connected and what is given are drawn", async () => {
    const state = await load({ status: PERSON.status, agents: PERSON.agents, os: down });
    const { container } = render(<AccessScreen state={state} {...shared} />);
    expect(container.querySelector("#access-os")?.textContent ?? "").toContain("Yam could not read this computer's permissions just now.");
    expect(container.querySelector("#access-requests")?.textContent ?? "", "the request waiting is not drawn").toContain("bash -c npm run build");
    expect(container.querySelector("#access-agents")?.textContent ?? "").toContain("Claude Code");
    expect(container.querySelector("#access-grants")?.textContent ?? "").toContain("TextEdit");
    expect(container.textContent).not.toMatch(/did not load|cannot show what is waiting/);
  });

  it("the agents: that table says so, with no count of agents nobody listed, and never that no agent is connected", async () => {
    const state = await load({ status: PERSON.status, agents: down, os: PERSON.os });
    const { container } = render(<AccessScreen state={state} {...shared} />);
    const agents = container.querySelector("#access-agents-section")?.textContent ?? "";
    expect(agents).toContain("Yam could not list the agents just now, so it cannot say who is connected.");
    expect(agents).not.toContain("No agent is connected");
    expect(agents).not.toMatch(/\b0 connected/);
    expect(container.querySelector("#access-requests")?.textContent ?? "", "the request waiting is not drawn").toContain("bash -c npm run build");
    expect(container.querySelector("#toolbar-title")?.parentElement?.parentElement?.textContent ?? "").not.toMatch(/agents connected/);
  });
});

describe("a copy of Yam that could not be read (W2U-09)", () => {
  /*
   * The app follows every copy of Yam on the account (W2-15), and one that did
   * not answer was passed over without a word: Access said "Nothing is waiting
   * for you" while a request might be waiting there.
   */
  it("says so on Access and in the inspector, with where and why a hover away, and never that nothing is waiting", async () => {
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const state = await load({
      status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [], unreachable: [{ stateDir: "/Users/someone/yam-elsewhere", canonical: false, why: "it could not be reached" }] },
      agents: { agents: [] },
      os: { rows: [] },
    });
    const sentence = "Yam could not reach 1 other copy of Yam on this computer, so a request waiting there does not show here.";
    const screen = render(<AccessScreen state={state} {...shared} />).container;
    const note = screen.querySelector("#access-unreached");
    expect(note?.textContent).toBe(sentence);
    expect(note?.getAttribute("title")).toBe("a folder of its own (yam-elsewhere): it could not be reached");
    expect(screen.querySelector("#access-requests-section")?.textContent).not.toContain("Nothing is waiting for you");
    cleanup();
    const inspector = render(<AccessInspector state={state} {...shared} />).container.textContent ?? "";
    expect(inspector).toContain(sentence);
    expect(inspector).not.toContain("Nothing is waiting for you");
  });

  /*
   * W3A-52: the small window — where a person on a desktop with no tray
   * answers — never said it. With nothing waiting it showed the chip and "Yam
   * stays here while an agent may use your screen", while a request might be
   * waiting on the copy it could not reach.
   */
  it("says so in the small window too, with where and why a hover away", async () => {
    const small = await mountSmall(access({ unreachable: [{ stateDir: "/Users/someone/yam-elsewhere", canonical: false, why: "it could not be reached" }] }));
    const note = small.container.querySelector("#small-window-unreached");
    expect(note?.textContent, "the small window does not say a copy could not be reached").toBe(
      "Yam could not reach 1 other copy of Yam on this computer, so a request waiting there does not show here.",
    );
    expect(note?.getAttribute("title")).toBe("a folder of its own (yam-elsewhere): it could not be reached");
    cleanup();
    // With a request waiting, its answers have every line the window has (W2U-73): the same in one short line, where the window's note is.
    const asking = await mountSmall(access({ requests: [pending("ar_here")], unreachable: [{ stateDir: "", canonical: false, record: true, why: "Yam could not read it" }] }));
    const line = asking.container.querySelector("#small-window-unreached");
    expect(line?.textContent).toBe("A request on 1 other copy of Yam does not show here.");
    expect(line?.getAttribute("title")).toContain("one entry in Yam's list of its copies: Yam could not read it");
    expect(asking.container.querySelector("#request-panel")).not.toBeNull();
  });
});

describe("an answer to a request on another copy of Yam (W2U-10)", () => {
  /*
   * The app answered a request by its id alone, and the service sent the
   * answer to whichever copy of Yam last gave that id: another copy giving the
   * id of a request waiting here took the person's answer. An answer now names
   * the copy its request waits on.
   */
  it("names the copy the request waits on", async () => {
    const copy = "http://127.0.0.1:2";
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const pending = { principal: "p_x", asks: [{ permission: "program.start", scope: ["uptime"] }], preview: ["start uptime"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" };
    const state = await load({
      // A waiting call's request, which Allow once answers (W2U-11).
      status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [{ ...pending, id: "ar_there", batch: "sha256:5f1c", elsewhere: true, broker: copy }] },
      agents: { agents: [] },
      os: { rows: [] },
    });
    const answered: Array<[string, unknown]> = [];
    // The answers take no click for 750 ms after the request appears (W2U-43): the clock is held, then moved past it.
    const real = Date.now;
    let now = real();
    Date.now = () => now;
    try {
      const { container } = render(<AccessInspector state={state} {...shared} onAction={(id, args) => answered.push([id, args])} />);
      now += CLICK_GUARD_MS + 1;
      fireEvent.click(container.querySelector("#inspector-request-allow-once")!);
      fireEvent.click(container.querySelector("#inspector-request-deny")!);
    } finally {
      Date.now = real;
    }
    expect(answered).toEqual([
      ["access.approve", { request: "ar_there", broker: copy, until: "once" }],
      ["access.deny", { request: "ar_there", broker: copy, for: "once" }],
    ]);
  });

  /*
   * W3A-53: the person's status lists each copy's request, told apart by the
   * copy it names, though two give one id — listed once, a copy giving
   * another's id hid the real request, which no view could then answer. So
   * the table draws a row for each, and choosing one shows that one, whose
   * answers name its copy.
   */
  it("draws a row for each copy's request of one id, and chooses and answers each by its copy (W3A-53)", async () => {
    const copy = "http://127.0.0.1:2";
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const asking = (program: string) => ({ principal: "p_x", asks: [{ permission: "program.start", scope: [program] }], preview: [`start ${program}`], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" });
    const state = await load({
      status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [{ ...asking("git"), id: "ar_twin" }, { ...asking("sh"), id: "ar_twin", elsewhere: true, broker: copy }] },
      agents: { agents: [] },
      os: { rows: [] },
    });
    const keys: unknown[] = [];
    const error = console.error;
    console.error = (...args: unknown[]) => keys.push(args.map(String).join(" "));
    const chosen: unknown[] = [];
    try {
      const { container } = render(<AccessScreen state={state} {...shared} onParams={(params) => chosen.push(params)} />);
      const rows = [...container.querySelectorAll("#access-requests tbody tr")];
      expect(rows.map((one) => one.textContent ?? ""), "a copy's request of the same id was not drawn").toEqual([expect.stringContaining("start git"), expect.stringContaining("start sh")]);
      // Told apart by where each waits.
      expect(rows[0]!.textContent).not.toContain("on another copy of Yam");
      expect(rows[1]!.textContent).toContain("on another copy of Yam");
      fireEvent.click(rows[1]!);
    } finally {
      console.error = error;
    }
    expect(keys.filter((one) => /same key/.test(one)), "two rows drawn under one key").toEqual([]);
    expect(chosen).toEqual([{ selected: "ar_twin", broker: copy }]);
    cleanup();
    // Chosen, the inspector shows that one, and its answers name its copy.
    const answered: Array<[string, unknown]> = [];
    const real = Date.now;
    let now = real();
    Date.now = () => now;
    try {
      const { container } = render(<AccessInspector state={{ ...state, selected: "ar_twin" }} {...shared} params={{ selected: "ar_twin", broker: copy }} onAction={(id, args) => answered.push([id, args])} />);
      expect(container.querySelector("#inspector-request-body")?.textContent).toContain("start sh");
      expect(container.querySelector("#inspector-request-elsewhere")?.textContent).toBe("another copy of Yam on this computer");
      now += CLICK_GUARD_MS + 1;
      fireEvent.click(container.querySelector("#inspector-request-deny")!);
    } finally {
      Date.now = real;
    }
    expect(answered).toEqual([["access.deny", { request: "ar_twin", broker: copy, for: "once" }]]);
  });
});

describe("the chip's one button takes no press as it turns between Stop and Resume (W2-50)", () => {
  /*
   * The chip has one button: Stop while agents may act, Resume once they are
   * stopped, in the same place — the same element, relabelled. A press that
   * landed as it turned did the other: in the desktop e2e, Resume pressed just
   * as the chip turned back to Stop stopped every agent again; the other way,
   * Stop pressed as someone else's stop arrived would resume the agents they
   * had stopped. Like a request's answers, it takes no press for 750 ms after
   * it turns.
   */
  const you = { kind: "person", label: "You (Yam)", channel: "app" };
  const agents = { agents: [{ id: "p_one", label: "one (MCP)", connected: true, transport: "stdio", verified: true, paired: false, holder: "one (MCP)" }] };
  const status = (stop: Record<string, unknown>): Record<string, unknown> => ({
    you,
    stopped: stop["global"] === true,
    stop,
    views: { app: true },
    brokers: [],
    holds: [],
    shares: [],
    recent: [],
    yamDrivers: [],
    grants: [],
    requests: [],
  });

  it("ignores a press within 750 ms of turning, and takes it after", async () => {
    const running = await load({ status: status({ global: false, agents: [] }), agents, os: { rows: [] } });
    const stopped = await load({ status: status({ global: true, agents: [], by: "someone else" }), agents, os: { rows: [] } });
    const pressed: string[] = [];
    let now = 1_000_000;
    const real = Date.now;
    Date.now = () => now;
    try {
      const { container, rerender } = render(<AccessChip state={running} onOpen={() => undefined} onAction={(id) => pressed.push(id)} />);
      expect(container.querySelector("#access-chip-stop")).not.toBeNull();
      // Someone else's stop arrives: the button turns into Resume where Stop was.
      rerender(<AccessChip state={stopped} onOpen={() => undefined} onAction={(id) => pressed.push(id)} />);
      now += 40;
      fireEvent.click(container.querySelector("#access-chip-resume")!);
      expect(pressed, "a press as the button turned was taken").toEqual([]);
      now += 800;
      fireEvent.click(container.querySelector("#access-chip-resume")!);
      expect(pressed).toEqual(["access.resume"]);
    } finally {
      Date.now = real;
    }
  });
});

describe("what an agent's configuration allows (PA-06; W2U-74)", () => {
  /*
   * A person's status lists it now, as the broker gives it: a grant whose
   * origin is the agent's launch, by its connection. The broker keeps no grant
   * there to take back — it ends when the agent disconnects, and is changed
   * where the agent is configured — so where Take back would be, its row says
   * that, and the rest keep their Take back.
   */
  it("draws it with no Take back, saying where it is changed", async () => {
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const grant = (id: string, permission: string, scope: string[], origin: string): Record<string, unknown> => ({
      id,
      principal: "p_claude",
      permission,
      scope,
      effect: "allow",
      lifetime: { kind: "disconnect" },
      attendance: "attended",
      origin,
      createdBy: origin === "launch" ? "configuration" : "You (Yam)",
      createdAt: "2026-09-09T18:02:00.000Z",
    });
    const state = await load({
      status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], requests: [], grants: [grant("g_textedit", "app.drive", ["TextEdit"], "approval"), grant("g_launch_1", "program.start", ["git"], "launch")] },
      agents: { agents: [{ id: "p_claude", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: true, paired: false, holder: "Claude Code (MCP)", configuration: "cfg_claude" }] },
      os: { rows: [] },
    });
    const rows = [...render(<AccessScreen state={state} {...shared} />).container.querySelectorAll("#access-grants tbody tr")];
    const launched = rows.find((row) => row.textContent?.includes("start git"));
    expect(launched?.textContent).toContain("its configuration allows it");
    expect(launched?.querySelector("button"), "Take back offered for what a configuration allows").toBeNull();
    expect(launched?.querySelector("#access-take-back-g-launch-1")?.textContent).toBe("Change it where Claude Code is configured");
    expect(rows.find((row) => row.textContent?.includes("TextEdit"))?.querySelector("#access-revoke-g-textedit")?.textContent).toBe("Take back");
  });
});

describe("what an agent is using, on the chip (W2U-75)", () => {
  /*
   * The broker files a hold under its target's key, and gave a person the key
   * alone: the chip said "Claude Code is using target:app:textedit". With each
   * hold it gives the session it is on now — its label, kind and adapter — and
   * the chip names what is held as a person does: an app by its name, a page
   * by its address.
   */
  it("names an app by its name and a page by its address, never by the key", async () => {
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const agents = { agents: [{ id: "p_claude", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: true, paired: false, holder: "Claude Code (MCP)", configuration: "cfg_claude" }] };
    const chipFor = async (hold: Record<string, unknown>): Promise<string> => {
      const state = await load({ status: { you, stopped: false, views: { app: true }, brokers: [], holds: [{ holder: "Claude Code (MCP)", ...hold }], shares: [], recent: [], yamDrivers: [], grants: [], requests: [] }, agents, os: { rows: [] } });
      const chip = render(<AccessChip state={state} onOpen={() => undefined} onAction={() => undefined} />).container;
      const words = chip.querySelector(".sv-access-chip-words")?.textContent ?? "";
      expect(chip.querySelector("#access-chip")?.getAttribute("aria-label")).toBe(`Access: ${words}`);
      cleanup();
      return words;
    };
    // As a broker answers it: the key it files the hold under, and the session it is on.
    // This agent is not paired, so the chip says so at the front of its name (W3A-21, W5-569): what it uses is named as before.
    expect(await chipFor({ target: "target:app:textedit", label: "TextEdit", kind: "desktop", adapter: "ax" })).toBe("Unpaired Claude Code in TextEdit");
    expect(await chipFor({ target: "s_6f7a8b9c0d1e:target", label: "https://shop.example.com/pay", kind: "web", adapter: "playwright" })).toBe("Unpaired Claude Code in shop.example.com/pay");
    // A hold whose session closed has its key alone, and is not drawn as one.
    expect(await chipFor({ target: "target:app:textedit" })).toBe("Unpaired Claude Code in textedit");
    expect(await chipFor({ target: "s_6f7a8b9c0d1e:target" })).toBe("Unpaired Claude Code in a session");
  });
});

describe("a paired agent, listed once (W2U-76)", () => {
  /*
   * The broker lists a paired agent by its record and again by each
   * connection that presents its credential, and the Agents table drew both:
   * "3 connected", and Claude Code "controlling" twice, each with a Stop.
   * The agent is one row now, stopped by its record, which stops every one
   * of its connections.
   */
  it("draws one row for it, counts it once, and stops it by its record", async () => {
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const agents = {
      agents: [
        { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude", holder: "Claude Code (MCP)" },
        { id: "p_claude", label: "Claude Code (MCP) · ~/Workspace/Yam", connected: true, transport: "stdio", verified: true, paired: true, agent: "a_claude", holder: "Claude Code (MCP)", configuration: "cfg_claude" },
        { id: "p_cursor", label: "cursor (MCP)", connected: true, transport: "http", verified: true, paired: false, holder: "cursor (MCP)", configuration: "cfg_cursor" },
      ],
    };
    const holds = [{ target: "target:app:textedit", holder: "Claude Code (MCP)", label: "TextEdit", kind: "desktop", adapter: "ax" }];
    const state = await load({ status: { you, stopped: false, views: { app: true }, brokers: [], holds, shares: [], recent: [], yamDrivers: [], grants: [], requests: [] }, agents, os: { rows: [] } });
    const pressed: unknown[] = [];
    const screen = render(<AccessScreen state={state} {...shared} onAction={(id, args) => pressed.push([id, args])} />).container;
    const rows = [...screen.querySelectorAll("#access-agents tbody tr")];
    expect(rows.map((row) => row.querySelector(".sv-who-name")?.textContent), "a paired agent was drawn by its record and by its connection").toEqual(["Claude Code", "cursor"]);
    expect(screen.querySelector("#access-agents-section-heading")?.textContent).toBe("Agents · 2 connected");
    expect(rows.filter((row) => row.textContent?.includes("controlling"))).toHaveLength(1);
    fireEvent.click(screen.querySelector("#access-stop-agent-a-claude")!);
    expect(pressed).toEqual([["access.stop-agent", { agent: "a_claude" }]]);
    expect(screen.querySelector("#access-stop-agent-p-claude")).toBeNull();
  });
});

describe("the agents connected now first, the gone ones folded (W5-824)", () => {
  /*
   * g4 on GNOME, again in c79's final-c79-agents-gone frames: "2 connected"
   * over six rows, four of them "gone", in the broker's order, so the two
   * connected were the second and the fourth. Now the connected ones are the
   * table, and the gone ones are under one line a person can open.
   */
  it("lists the connected agents, and puts the gone ones under one closed line that opens to them", async () => {
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const row = (id: string, label: string, connected: boolean): Record<string, unknown> => ({ id, label, connected, transport: "stdio", verified: true, paired: true, holder: label, configuration: `cfg_${id}` });
    const agents = { agents: [row("p_a", "Claude Code", false), row("p_b", "Cursor", true), row("p_c", "Codex", false), row("p_d", "Claude Code", true), row("p_e", "Zed", false), row("p_f", "Goose", false)] };
    const state = await load({ status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [] }, agents, os: { rows: [] } });
    const screen = render(<AccessScreen state={state} {...shared} />).container;
    expect(screen.querySelector("#access-agents-section-heading")?.textContent).toBe("Agents · 2 connected");
    const names = (sel: string): (string | null | undefined)[] => [...screen.querySelectorAll(`${sel} tbody tr`)].map((one) => one.querySelector(".sv-who-name")?.textContent);
    expect(names("#access-agents")).toEqual(["Cursor", "Claude Code"]);
    expect(screen.querySelector("#access-agents")?.textContent).not.toContain("gone");
    const fold = screen.querySelector<HTMLDetailsElement>("details#access-agents-gone-fold");
    expect(fold, "the gone agents under one line").not.toBeNull();
    expect(fold!.open).toBe(false);
    expect(fold!.querySelector("summary")?.textContent).toBe("4 agents not connected now");
    expect(names("#access-agents-gone")).toEqual(["Claude Code", "Codex", "Zed", "Goose"]);
  });
});

describe("no Stop for an agent that is already stopped (W3A-89)", () => {
  /*
   * Access drew "Stop Claude Code" and "Stop cursor" beside agents whose state
   * said "stopped": with every agent stopped, and beside an agent stopped by
   * itself. Pressed, it stopped what was stopped.
   */
  const you = { kind: "person", label: "You (Yam)", channel: "app" };
  const agents = {
    agents: [
      { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude", holder: "Claude Code (MCP)" },
      { id: "p_claude", label: "Claude Code (MCP) · ~/Workspace/Yam", connected: true, transport: "stdio", verified: true, paired: true, agent: "a_claude", holder: "Claude Code (MCP)", configuration: "cfg_claude" },
      { id: "p_cursor", label: "cursor (MCP)", connected: true, transport: "http", verified: true, paired: false, holder: "cursor (MCP)", configuration: "cfg_cursor" },
    ],
  };
  const stops = async (stop: Record<string, unknown>): Promise<string[]> => {
    const state = await load({ status: { you, stopped: stop["global"] === true, stop, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [] }, agents, os: { rows: [] } });
    const screen = render(<AccessScreen state={state} {...shared} />).container;
    const ids = [...screen.querySelectorAll("[id^='access-stop-agent-']")].map((one) => one.id);
    // And Stop every agent, as the toolbar offers it: not while every agent is stopped.
    const all = screen.querySelector<HTMLButtonElement>("#action-access-stop");
    if (all !== null && !all.disabled) ids.push("stop every agent");
    cleanup();
    return ids;
  };

  it("offers Stop only beside an agent that may act", async () => {
    expect(await stops({ global: false, agents: [] })).toEqual(["access-stop-agent-a-claude", "access-stop-agent-p-cursor", "stop every agent"]);
    expect(await stops({ global: true, agents: [], by: "You (Yam)" }), "every agent stopped").toEqual([]);
    // One agent stopped, by its connection, its configuration, or a paired agent's record.
    expect(await stops({ global: false, agents: ["p_cursor"] })).toEqual(["access-stop-agent-a-claude", "stop every agent"]);
    expect(await stops({ global: false, agents: ["cfg_cursor"] })).toEqual(["access-stop-agent-a-claude", "stop every agent"]);
    expect(await stops({ global: false, agents: ["a_claude"] })).toEqual(["access-stop-agent-p-cursor", "stop every agent"]);
  });
});

describe("Allow once, only for a request made for one waiting call (W2U-11)", () => {
  /*
   * The panel offered "Allow once" for every request, and the broker refuses
   * it for one that is not for a waiting call — an agent asking ahead. Pressed
   * in the packaged app, the request stayed waiting under "That did not work"
   * (the wave 2U verification, step 6, b1). Once is offered by the call's hash
   * the broker keeps on a request, never for one without it.
   */
  const you = { kind: "person", label: "You (Yam)", channel: "app" };
  const pending = { principal: "p_one", asks: [{ permission: "program.start", scope: ["uptime"] }], preview: ["start uptime"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" };
  const asking = async (request: Record<string, unknown>): Promise<AccessState> =>
    await load({
      status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [{ ...pending, ...request }] },
      agents: { agents: [{ id: "p_one", label: "one (MCP)", connected: true, transport: "stdio", verified: true, paired: false, holder: "one (MCP)" }] },
      os: { rows: [] },
    });

  it("offers Allow once for a request a waiting call made, in the panel and the inspector", async () => {
    const state = await asking({ id: "ar_call", batch: "sha256:5f1c" });
    expect(render(<RequestPanel state={state} onAction={() => undefined} />).container.querySelector("#request-panel-allow-once")).not.toBeNull();
    cleanup();
    expect(render(<AccessInspector state={state} {...shared} />).container.querySelector("#inspector-request-allow-once")).not.toBeNull();
  });

  it("offers it for no request asked ahead, and still offers the answers that can apply", async () => {
    const state = await asking({ id: "ar_ahead" });
    const panel = render(<RequestPanel state={state} onAction={() => undefined} />).container;
    expect(panel.querySelector("#request-panel-allow-once"), "Allow once offered for a request no call waits on").toBeNull();
    expect(panel.querySelector("#request-panel-allow-disconnect")).not.toBeNull();
    expect(panel.querySelector("#request-panel-deny")).not.toBeNull();
    cleanup();
    const inspector = render(<AccessInspector state={state} {...shared} />).container;
    expect(inspector.querySelector("#inspector-request-allow-once")).toBeNull();
    expect(inspector.querySelector("#inspector-request-allow-disconnect")).not.toBeNull();
  });
});

describe("a request while its agent is stopped (W2U-12)", () => {
  /*
   * With every agent stopped the panel offered Allow and said nothing of the
   * stop; allowing made the grant, and nothing on the screen said it applies
   * only once agents may act again (the verification's step 6, b2). The panel
   * says so above its answers, and what was just allowed says so beside it.
   */
  const you = { kind: "person", label: "You (Yam)", channel: "app" };
  const pending = { id: "ar_one", principal: "p_one", asks: [{ permission: "program.start", scope: ["whoami"] }], preview: ["start whoami"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" };
  const agents = { agents: [{ id: "p_one", label: "one (MCP)", connected: true, transport: "stdio", verified: true, paired: false, holder: "one (MCP)", configuration: "cfg_one" }] };
  const stoppedStatus = (extra: Record<string, unknown>): Record<string, unknown> => ({
    you,
    stopped: true,
    stop: { global: true, agents: [], by: "You (Yam)" },
    views: { app: true },
    brokers: [],
    holds: [],
    shares: [],
    recent: [],
    yamDrivers: [],
    grants: [],
    requests: [],
    ...extra,
  });

  it("says above the answers that an answer applies when agents may act again, in the panel and the inspector", async () => {
    const state = await load({ status: stoppedStatus({ requests: [pending] }), agents, os: { rows: [] } });
    const panel = render(<RequestPanel state={state} onAction={() => undefined} />).container;
    expect(panel.querySelector("#request-panel-stopped")?.textContent).toBe("Every agent is stopped. An answer now applies when you let agents act again.");
    cleanup();
    const inspector = render(<AccessInspector state={state} {...shared} />).container;
    expect(inspector.querySelector("#inspector-request-stopped")?.textContent).toBe("Every agent is stopped. An answer now applies when you let agents act again.");
  });

  it("says beside what was just allowed that it applies when agents may act again", async () => {
    const grant = { id: "g_new", principal: "p_one", permission: "program.start", scope: ["whoami"], effect: "allow", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "approval", createdBy: "You (Yam)", createdAt: new Date().toISOString() };
    const state = await load({ status: stoppedStatus({ grants: [grant] }), agents, os: { rows: [] } });
    const receipt = render(<RequestPanel state={state} onAction={() => undefined} />).container.querySelector("#request-receipt")?.textContent ?? "";
    expect(receipt).toContain("You allowed one to start whoami");
    expect(receipt).toContain("Every agent is stopped: this applies when you let agents act again.");
  });

  it("in the small window, says it in what scrolls, under what is asked, so the answers keep their room (W2U-73, W3B-49)", async () => {
    const state = await load({ status: stoppedStatus({ requests: [pending] }), agents, os: { rows: [] } });
    const panel = render(<RequestPanel state={state} onAction={() => undefined} small />).container;
    const note = panel.querySelector("#request-panel-stopped");
    expect(note?.textContent).toBe("Every agent is stopped. An answer now applies when you let agents act again.");
    expect(note?.closest("#request-panel-body"), "the note is not in what scrolls").not.toBeNull();
    expect(panel.querySelector(".sv-request-top #request-panel-stopped"), "the note squeezes the first row of the small window").toBeNull();
  });

  it("says nothing of a stop while agents may act", async () => {
    const running = await load({ status: { ...stoppedStatus({ requests: [pending] }), stopped: false, stop: { global: false, agents: [] } }, agents, os: { rows: [] } });
    expect(render(<RequestPanel state={running} onAction={() => undefined} />).container.querySelector("#request-panel-stopped")).toBeNull();
  });
});

describe("a client that uses a paired agent's name, or a lookalike of it (W2U-32)", () => {
  /*
   * Marked as any unpaired client was — "not paired — this is the name it
   * gives itself" — though what matters is that the name is, or looks like,
   * the name of an agent the person paired: "Claude Cоde" with a Cyrillic о.
   */
  const BORROWED = "not paired — it uses the name of an agent you paired";
  const you = { kind: "person", label: "You (Yam)", channel: "app" };
  const pending = { asks: [{ permission: "app.drive", scope: ["Terminal"] }], preview: ["use Terminal"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" };
  const lookalike = `Claude C${String.fromCodePoint(0x43e)}de (MCP)`;
  const agents = {
    agents: [
      { id: "a_claude", label: "Claude Code (MCP)", connected: true, transport: "paired", verified: false, paired: true, agent: "a_claude", holder: "Claude Code (MCP)" },
      { id: "p_look", label: lookalike, connected: true, transport: "http", verified: false, paired: false, holder: lookalike, configuration: "cfg_look" },
      { id: "p_cursor", label: "cursor (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "cursor (MCP)", configuration: "cfg_cursor" },
    ],
  };
  const asking = async (principal: string): Promise<AccessState> =>
    await load({ status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [{ ...pending, id: `ar_${principal}`, principal }] }, agents, os: { rows: [] } });

  it("says it uses the name of an agent you paired, in the panel, the Access table, the inspector and the agents list", async () => {
    const state = await asking("p_look");
    expect(render(<RequestPanel state={state} onAction={() => undefined} />).container.querySelector("#request-panel-unpaired")?.textContent).toBe(BORROWED);
    cleanup();
    const screen = render(<AccessScreen state={state} {...shared} />).container;
    expect(screen.querySelector("#access-requests")?.textContent).toContain(BORROWED);
    expect(screen.querySelector("#access-agents")?.textContent).toContain("the name of an agent you paired, which it gives itself");
    cleanup();
    expect(render(<AccessInspector state={state} {...shared} />).container.querySelector("#inspector-request-unpaired")?.textContent).toBe(BORROWED);
  });

  it("marks any other unpaired client as before", async () => {
    const shown = render(<RequestPanel state={await asking("p_cursor")} onAction={() => undefined} />).container.querySelector("#request-panel-unpaired")?.textContent;
    expect(shown).toBe("not paired — this is the name it gives itself");
  });
});

describe("what was given to an agent nobody paired says so (W2U-33)", () => {
  /*
   * Marked only where it asked and in the agents list: "What agents may do",
   * "Sessions you shared" and Recent named it plainly, so a person reviewing
   * what they gave away could not see it went to an agent nobody paired.
   */
  const MARK = "not paired — this is the name it gives itself";
  it("marks it in what agents may do, the sessions shared and the recent decisions", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const person = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "packages", "screens", "test", "fixtures", "access-person.json"), "utf8")) as Record<string, unknown>;
    const state = await load(person as FakeResponses["access"]);
    const screen = render(<AccessScreen state={state} {...shared} />).container;
    const grants = [...screen.querySelectorAll("#access-grants tbody tr")].map((row) => row.textContent ?? "");
    expect(grants.find((row) => row.includes("docs.example.com"))).toContain(MARK);
    expect(grants.find((row) => row.includes("TextEdit"))).not.toContain("not paired");
    expect(screen.querySelector("#access-shares")?.textContent).toContain(MARK);
    cleanup();
    const recent = [...render(<AccessInspector state={state} {...shared} />).container.querySelectorAll("#access-recent li")].map((one) => one.textContent ?? "");
    // Said once, on the newest line about the agent, as the cockpit says it (W5-835, W5-994): it was on both of cursor's lines.
    expect(recent.filter((one) => one.includes("not paired")), recent.join("\n")).toHaveLength(1);
    expect(recent.find((one) => one.includes("cursor"))).toContain(`cursor is ${MARK}`);
    expect(recent.find((one) => one.includes("Claude Code"))).not.toContain("not paired");
  });
});

/*
 * W3A-19: an arrow that could pass for the cockpit's carry-on mark is drawn as
 * a mark in the app too, where every scope is drawn from the same pieces.
 */
describe("an arrow that could pass for a mark of Yam's own (W3A-19)", () => {
  it("is drawn as a mark in the panel, with the sentence that says what marks are", async () => {
    const state = await load({
      status: { you: { kind: "person", label: "You (Yam)", channel: "app" }, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [{ id: "ar_hook", principal: "p_cursor", asks: [{ permission: "program.start", scope: [`rm -rf /Users/someone ${String.fromCodePoint(0x21aa)}/Projects`] }], preview: ["start rm -rf /Users/someone /Projects"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" }] },
      agents: { agents: [] },
    });
    const text = render(<RequestPanel state={state} onAction={() => undefined} />).container.textContent ?? "";
    expect(text).toContain("⟨U+21AA⟩/Projects");
    expect(text).not.toContain(String.fromCodePoint(0x21aa));
    expect(text).toContain("look like Yam's own marks");
  });
});

/* W3A-21: the chip marks a holder nobody paired, as the agents list does. */
describe("the chip marks a holder nobody paired (W3A-21)", () => {
  it("says not paired beside the name of an unpaired agent that is using an app", async () => {
    const state = await load({
      status: { you: { kind: "person", label: "You (Yam)", channel: "app" }, stopped: false, views: { app: true }, brokers: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [], holds: [{ target: "app:Terminal", holder: "Claude Code (MCP) borrowed", label: "Terminal", kind: "App" }] },
      agents: { agents: [{ id: "p_borrow", label: "Claude Code (MCP)", connected: true, transport: "stdio", verified: false, paired: false, holder: "Claude Code (MCP) borrowed", configuration: "cfg_borrow" }] },
    });
    const chip = render(<AccessChip state={state} onOpen={() => undefined} onAction={() => undefined} />).container;
    expect(chip.textContent).toContain("Unpaired Claude Code in Terminal");
  });
});

describe("Access that could not be checked keeps Stop on the chip (W2U-24)", () => {
  /*
   * The chip said "Access not checked" with no Stop, and the page kept only
   * the failure: every Stop in the app was gone. A stop needs no answer from
   * the broker, so the chip keeps it.
   */
  it("offers Stop, and Stop stops", async () => {
    const unreachable = new TypeError("fetch failed");
    const state = await load({ status: unreachable, agents: unreachable, os: unreachable });
    const pressed: string[] = [];
    const { container } = render(<AccessChip state={state} onOpen={() => undefined} onAction={(id) => pressed.push(id)} />);
    expect(container.querySelector("#access-chip")?.getAttribute("aria-label")).toContain("Yam's service stopped");
    const stop = container.querySelector<HTMLButtonElement>("#access-chip-stop");
    expect(stop, "no Stop on the chip while access could not be checked").not.toBeNull();
    const real = Date.now;
    Date.now = () => real() + 5_000;
    try {
      fireEvent.click(stop!);
    } finally {
      Date.now = real;
    }
    expect(pressed).toEqual(["access.stop"]);
  });
});

/*
 * W3B-54's rest (the look checker, wave 3b's verification, L10): the broker
 * says a sensitive application's risk first among a batch's lines, and the
 * panel drew it as the first "It would" line, in the agent's content's type,
 * then said the risk again in other words. Drawn once now, as a warning.
 */
describe("a batch's risk, said once and not as what it would do (W3B-54)", () => {
  it("draws the terminal's risk once, as a warning, outside It would", async () => {
    const risk = "xterm runs commands as you: allowing it allows everything you can do.";
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const request = {
      id: "ar_paste",
      principal: "p_cursor",
      batch: "sha256:5f1c",
      asks: ["screen.view", "input.pointer", "input.keyboard"].map((permission) => ({ permission, scope: ["xterm"] })),
      preview: [risk, "press ctrl+v in xterm"],
      risk: "high",
      status: "pending",
      expiresAt: "2026-12-09T18:59:00.000Z",
    };
    const state = await load({ status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [request] }, agents: { agents: [] }, os: { permissions: [] } });
    const { container } = render(<RequestPanel state={state} onAction={() => undefined} />);
    const text = container.textContent ?? "";
    expect(text.split(risk).length - 1, "the risk was drawn more than once").toBe(1);
    expect(container.querySelector("[id$='-would']")?.textContent ?? "").not.toContain(risk);
    expect(container.querySelector("[data-risk='0']")?.textContent).toBe(risk);
    expect(text, "the everything sentence said the risk again").not.toContain("A shell, a terminal or an interpreter runs anything you can");
  });
});

/*
 * W5-428 (p1d+1 on GNOME): a click's request asked to "type and press keys in
 * gedit" too, and nothing said why. A batch's request asks for an app as a
 * whole (design §4, D7); the request says what it asks beyond what it would
 * do, why, and what allowing it means, under what it would do.
 */
describe("a click's request says why it asks to type as well (W5-428)", () => {
  it("says it under what the click would do", async () => {
    const you = { kind: "person", label: "You (Yam)", channel: "app" };
    const click = {
      id: "ar_click",
      principal: "p_x",
      batch: "sha256:5f1c",
      asks: [
        { permission: "input.pointer", scope: ["gedit"] },
        { permission: "input.keyboard", scope: ["gedit"] },
      ],
      preview: ["click in gedit"],
      risk: "high",
      status: "pending",
      expiresAt: "2026-12-09T18:59:00.000Z",
    };
    const state = await load({
      status: { you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests: [click] },
      agents: { agents: [] },
      os: { rows: [] },
    });
    const { container } = render(<AccessInspector state={state} {...shared} onAction={() => undefined} />);
    const would = container.querySelector("[id$='-would']");
    expect(would?.textContent).toContain("click in gedit");
    const also = container.querySelector(".sv-request-also");
    expect(also?.textContent).toBe("Yam asks for the whole app, so allowing this lets it type there too.");
    // Under what it would do, before the answers.
    expect(would!.compareDocumentPosition(also!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
