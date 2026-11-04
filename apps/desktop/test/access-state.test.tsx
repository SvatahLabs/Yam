// @vitest-environment jsdom
/**
 * The window's Access, folded from loads and the broker's events (PA-10;
 * CA-U03; W2-51).
 *
 * The chip and the request panel are drawn from one Access state, loaded on
 * start, after every access answer, on some events and every fifteen seconds,
 * and folded with each access event as it arrives. Loads overlap, and nothing
 * kept the newest: a load that set out before a request arrived could come
 * back after it and put the older state back — the request gone from the
 * window until the next load, up to fifteen seconds later, with nothing to
 * bring it back sooner (a request's arrival starts no load). Under load the
 * wave 2 verification's desktop e2e met it as a request panel, its live region
 * or a just-allowed receipt that was not there, in a different case each run.
 *
 * And not only the main window's chip and panel hold an Access state (W2U-42):
 * the Access screen drew its own, and the small window kept another, each
 * loaded and folded the old way. They are the same state now, and kept the
 * same way — so each is a case here too.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { fakeService, screenById, type AccessState } from "@svatah/yam-screens";
import { useAccess } from "../src/renderer/shell/access-state.js";
import { access, holdClock, mountShell, mountSmall, pending as asked, settle, status as answered, type Mounted } from "./shell-harness.js";

let clock: ReturnType<typeof holdClock> | undefined;
afterEach(() => {
  clock?.release();
  clock = undefined;
  cleanup();
});

const you = { kind: "person", label: "You (Yam)", channel: "app" };
const pending = { asks: [{ permission: "program.start", scope: ["uptime"] }], preview: ["start uptime"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" };
const status = (requests: unknown[]): Record<string, unknown> => ({ you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests });
const loaded = async (requests: unknown[]): Promise<AccessState> =>
  (await screenById("access").load(fakeService({ access: { status: status(requests), agents: { agents: [] }, os: { rows: [] } } }), {})) as AccessState;

/** A load the test answers when it chooses. */
function deferred(): { promise: Promise<AccessState>; answer: (state: AccessState) => void } {
  let answer: (state: AccessState) => void = () => undefined;
  const promise = new Promise<AccessState>((done) => (answer = done));
  return { promise, answer };
}

/*
 * A program taken off the known programs elsewhere (D12; found re-checking
 * W3A-49 in wave 3b): the broker says it as access.revoked with the program,
 * which the model's fold does not read, and the window did not read again —
 * the program stayed listed with its old setting until the fifteen-second read.
 */
describe("the window's Access reads again when a program is taken off the known programs (W3A-49, D12)", () => {
  it("sets out a read on access.revoked", async () => {
    const before = await loaded([]);
    let loads = 0;
    // One load, as the window's is: a new one each render would read again on every render.
    const load = async (): Promise<AccessState> => {
      loads += 1;
      return before;
    };
    const { result } = renderHook(() => useAccess(load));
    await waitFor(() => expect(result.current.access).toBeDefined());
    // The reads a window sets out as it opens, all of them answered first.
    await act(async () => new Promise((done) => setTimeout(done, 300)));
    const was = loads;
    act(() => result.current.follow({ kind: "access.revoked", known: "k_sketchy", by: "You (terminal)" }));
    await waitFor(() => expect(loads, "no read set out after the program was taken off").toBeGreaterThan(was));
  });
});

describe("the window's Access keeps what is newest (W2-51)", () => {
  it("does not put back a state older than a request that arrived while it loaded", async () => {
    const before = await loaded([]);
    const loads: Array<ReturnType<typeof deferred>> = [];
    const load = (): Promise<AccessState> => {
      const one = deferred();
      loads.push(one);
      return one.promise;
    };
    const { result } = renderHook(() => useAccess(load));
    await act(async () => loads[0]!.answer(before));
    expect(result.current.access?.requests).toEqual([]);

    // A load sets out — after an answer, say — and before it comes back, a request arrives.
    act(() => void result.current.reload());
    act(() => result.current.apply({ kind: "access.requested", request: { ...pending, id: "ar_new", principal: "p_one" } }));
    expect(result.current.access?.requests.map((one) => one.id)).toEqual(["ar_new"]);
    // The load comes back with what was true when it set out.
    await act(async () => loads[1]!.answer(before));
    expect(result.current.access?.requests.map((one) => one.id), "an older load put the request out of sight").toEqual(["ar_new"]);
    // And the window reads again at once, for what the event could not say.
    expect(loads, "no load set out after the event").toHaveLength(3);
    const after = await loaded([{ ...pending, id: "ar_new", principal: "p_one" }]);
    await act(async () => loads[2]!.answer(after));
    expect(result.current.access?.requests.map((one) => one.id)).toEqual(["ar_new"]);
  });

  it("keeps the answer of the newest load when two come back out of order", async () => {
    const none = await loaded([]);
    const one = await loaded([{ ...pending, id: "ar_one", principal: "p_one" }]);
    const loads: Array<ReturnType<typeof deferred>> = [];
    const load = (): Promise<AccessState> => {
      const next = deferred();
      loads.push(next);
      return next.promise;
    };
    const { result } = renderHook(() => useAccess(load));
    await act(async () => loads[0]!.answer(none));
    act(() => void result.current.reload());
    act(() => void result.current.reload());
    await act(async () => loads[2]!.answer(one));
    await act(async () => loads[1]!.answer(none));
    expect(result.current.access?.requests.map((row) => row.id), "the older load's answer replaced the newer one's").toEqual(["ar_one"]);
  });

  /*
   * W3B-80: a load kept only if no other load set out while it was out never
   * landed when the broker took longer than the fifteen seconds between reads
   * — each was overtaken by the next, and the window stayed "still checking"
   * with every answer thrown away. A load is kept unless a newer one has
   * answered, or an event came, while it was out.
   */
  it("keeps a load slower than the reads after it, until a newer one answers", async () => {
    const none = await loaded([]);
    const one = await loaded([{ ...pending, id: "ar_one", principal: "p_one" }]);
    const loads: Array<ReturnType<typeof deferred>> = [];
    const load = (): Promise<AccessState> => {
      const next = deferred();
      loads.push(next);
      return next.promise;
    };
    const { result } = renderHook(() => useAccess(load));
    // The next read sets out, as the timer's does, while the first is still out.
    act(() => void result.current.reload());
    await act(async () => loads[0]!.answer(none));
    expect(result.current.access, "a load overtaken by the next read never landed").toBeDefined();
    await act(async () => loads[1]!.answer(one));
    expect(result.current.access?.requests.map((row) => row.id)).toEqual(["ar_one"]);
  });
});

/** The broker's `GET /access` held until the test answers it: each read waits in `held`, in the order it set out. */
function holdLoads(window: Mounted): { held: Array<(answer: unknown) => void>; release(): void } {
  const service = window.fake as unknown as { getAccess: () => Promise<unknown> };
  const real = service.getAccess;
  const held: Array<(answer: unknown) => void> = [];
  service.getAccess = () => new Promise((done) => held.push(done));
  return { held, release: () => (service.getAccess = real) };
}

/** `GET /access` held from the `skip`+1-th read on, as `holdLoads` holds every one; the first `skip` reads answer as the broker does. */
function holdLoadsAfter(window: Mounted, skip: number): { held: Array<(answer: unknown) => void>; release(): void } {
  const service = window.fake as unknown as { getAccess: () => Promise<unknown> };
  const real = service.getAccess;
  const held: Array<(answer: unknown) => void> = [];
  let reads = 0;
  service.getAccess = () => {
    reads += 1;
    return reads <= skip ? real() : new Promise((done) => held.push(done));
  };
  return { held, release: () => (service.getAccess = real) };
}

/** What the Access screen shows: its table of requests, whether its inspector says nothing waits, and the chip. */
const accessScreen = (window: Mounted): { table: string; nothing: boolean; chip: string } => ({
  table: window.container.querySelector("#access-requests")?.textContent ?? "",
  nothing: /Nothing is waiting for you/.test(window.container.querySelector("#inspector")?.textContent ?? ""),
  chip: window.container.querySelector("#access-chip")?.getAttribute("aria-label") ?? "",
});

describe("every holder of Access keeps the newest (W2U-42)", () => {
  /*
   * W2-51 made the window's chip and panel keep the newest answer. The small
   * window loaded its own Access, on start, on the events that change more
   * than they say, after an answer and every fifteen seconds, and kept every
   * load's answer: a load that set out before a request arrived put it out of
   * sight, and an older load coming back last replaced the newer one's — until
   * the next load, up to fifteen seconds later.
   */
  it("the small window: a load that set out before a request arrived does not put the request out of sight", async () => {
    const small = await mountSmall(access());
    const loads = holdLoads(small);
    // An agent connects: the window reads Access again, as it does on that event.
    small.fire({ kind: "agent.connected", agent: { id: "p_two", label: "two (MCP)", transport: "stdio" } });
    await waitFor(() => expect(loads.held.length).toBe(1));
    // A request arrives while that read is out.
    small.fire({ kind: "access.requested", request: asked("ar_new") });
    await waitFor(() => expect(small.container.querySelector("#request-panel")).not.toBeNull());
    // The read comes back with what was true when it set out.
    await act(async () => loads.held[0]!(answered()));
    await settle(50);
    expect(small.container.querySelector("#request-panel"), "the small window put the request out of sight").not.toBeNull();
    expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 request waiting");
  });

  it("the small window: two reads that come back out of order keep the newer one's answer", async () => {
    const small = await mountSmall(access());
    const loads = holdLoads(small);
    small.fire({ kind: "agent.connected", agent: { id: "p_two", label: "two (MCP)", transport: "stdio" } });
    small.fire({ kind: "agent.left", agent: "p_two" });
    await waitFor(() => expect(loads.held.length).toBe(2));
    // The newer read answers first, with a request waiting; then the older one, without it.
    await act(async () => loads.held[1]!(answered({ requests: [asked("ar_one")] })));
    await waitFor(() => expect(small.container.querySelector("#request-panel")).not.toBeNull());
    await act(async () => loads.held[0]!(answered()));
    await settle(50);
    expect(small.container.querySelector("#request-panel"), "the older read's answer replaced the newer one's").not.toBeNull();
  });

  /*
   * The Access screen's table and inspector were drawn from the screen's own
   * state, loaded by the shell's screen load and folded by its own fold —
   * newest load wins, and an event between the two lost. On Access the docked
   * panel is not drawn, so they are the only place the request shows there.
   */
  it("the Access screen: a read that set out before a request arrived does not put it out of the table and the inspector", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await waitFor(() => expect(shell.container.querySelector("#access-requests")).not.toBeNull());
    await settle(50);
    const loads = holdLoads(shell);
    // The screen reads again — the chip's open does, as a selection, an answer and a return to the screen do.
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await waitFor(() => expect(loads.held.length).toBeGreaterThanOrEqual(1));
    shell.fire({ kind: "access.requested", request: asked("ar_new") });
    await waitFor(() => expect(accessScreen(shell).table).toContain("uptime"));
    // The reads come back with what was true when they set out.
    for (const one of loads.held.splice(0)) await act(async () => one(answered()));
    await settle(100);
    const shown = accessScreen(shell);
    expect(shown.table, "the Access screen put the request out of sight").toContain("uptime");
    expect(shown.nothing, "the inspector says nothing is waiting").toBe(false);
    expect(shown.chip).toBe("Access: 1 request waiting");
  });

  /*
   * The realistic one: a person allows A on Access, and B arrives while the
   * reads that follow the answer are out. W2U-42 shipped it holding every
   * read after the answer, the approve's own among them (W2U-12's
   * `stoppedAfter`, which reads Access to say whether the agent is stopped)
   * — so the read it held was not the one the old screen kept, and it passed
   * with W2U-42 reverted (the wave 3a re-check, W3A-61). The approve's own
   * read is let through here, as the app makes it, and only the window's and
   * the screen's reads after the answer are held: the ones W2U-42 is about.
   */
  it("the Access screen: the next request, arriving while the window and the screen read Access after an answer, is not put out of sight", async () => {
    const shell = await mountShell(access({ requests: [asked("ar_a", "hostname")] }));
    clock = holdClock();
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await waitFor(() => expect(shell.container.querySelector("#inspector-request-deny")).not.toBeNull());
    clock.advance(900);
    // What the broker says once A is answered, before B: nothing waits. The approve's own read gets it at once.
    shell.responses.access = access();
    const loads = holdLoadsAfter(shell, 1);
    // A person allows A on Access.
    act(() => shell.container.querySelector<HTMLButtonElement>("#inspector-request-allow-disconnect")!.click());
    await waitFor(() => expect(shell.approved()).toEqual(["ar_a"]));
    // The window's read and the screen's, after the answer.
    await waitFor(() => expect(loads.held.length).toBeGreaterThanOrEqual(1));
    await settle(30);
    const heldAfterAnswer = loads.held.length;
    // While those reads are out, the broker says A was decided, and B arrives.
    shell.fire({ kind: "access.decided", request: { id: "ar_a", principal: "p_one", status: "approved" }, by: "You (Yam)" });
    shell.fire({ kind: "access.requested", request: asked("ar_b", "uptime") });
    // The reads held so far answer with what the broker said after A and before B.
    for (const one of loads.held.splice(0, heldAfterAnswer)) await act(async () => one(answered()));
    await settle(50);
    // From then on the broker answers truthfully: B waits.
    shell.responses.access = access({ requests: [asked("ar_b", "uptime")] });
    for (const one of loads.held.splice(0)) await act(async () => one(answered({ requests: [asked("ar_b", "uptime")] })));
    loads.release();
    await settle(100);
    // The wave 2U verification found this unchanged 16 s later: the screen's state has no timer.
    const shown = accessScreen(shell);
    expect(heldAfterAnswer, "no read after the answer was held").toBeGreaterThanOrEqual(1);
    expect(shown.table, "B is not on the Access screen").toContain("uptime");
    expect(shown.nothing, "the inspector says nothing is waiting").toBe(false);
    expect(shown.chip).toBe("Access: 1 request waiting");
  });
});

/**
 * Before the broker's first answer (W3A-45, from the wave 3a re-check of
 * W2U-24). The window has no Access yet the moment it opens, and for as long
 * as a broker that took the connection keeps it without answering — and the
 * chip drew that as its quiet state, "No agents", with no Stop: in the small
 * window, no Stop anywhere. Nothing is known then, which is the unchecked
 * state, and a stop needs no answer from the broker.
 */
describe("before the broker's first answer (W3A-45)", () => {
  /** `GET /access` as a broker answers it that took the connection and never answers. */
  const NEVER = (): Promise<unknown> => new Promise(() => undefined);
  /** The chip's words and its Stop. */
  const chipOf = (window: Mounted): { label: string; stop: HTMLButtonElement | null } => ({
    label: window.container.querySelector("#access-chip")?.getAttribute("aria-label") ?? "",
    stop: window.container.querySelector<HTMLButtonElement>("#access-chip-stop"),
  });

  it("the main window: the chip says Yam is still checking, keeps Stop, and Stop stops", async () => {
    const shell = await mountShell({ ...access(), status: NEVER() }, { answered: false });
    await settle(50);
    const chip = chipOf(shell);
    expect(chip.label, "the chip said a quiet state nobody had told it").toBe("Access: Checking access…");
    expect(chip.stop, "no Stop on the chip before Access answered").not.toBeNull();
    await act(async () => chip.stop!.click());
    await waitFor(() => expect(shell.called()).toContain("postAccessStop"));
  });

  it("the main window's Access: its own title, Stop every agent, and that Yam is still checking — not the screen that was showing", async () => {
    const shell = await mountShell({ ...access(), status: NEVER() }, { answered: false });
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await settle(50);
    const title = shell.container.querySelector("#toolbar-title")?.textContent;
    expect(title, "Access drew the screen that was showing before it").toBe("Access");
    expect(shell.container.querySelector("#crumb-screen")?.textContent ?? "", "the top bar named another screen").not.toBe("Session");
    expect(shell.container.querySelector("#action-access-stop"), "no Stop every agent on Access before it answered").not.toBeNull();
    expect(shell.container.querySelector("#workspace")?.textContent).toContain("Yam is still checking who may use your computer.");
    expect(shell.container.querySelector("#session-mode-explain"), "Session's own controls on Access").toBeNull();
  });

  it("the small window: the chip says Yam is still checking, keeps Stop, and Stop stops", async () => {
    const small = await mountSmall({ ...access(), status: NEVER() }, { answered: false });
    await settle(50);
    const chip = chipOf(small);
    expect(chip.label, "the chip said a quiet state nobody had told it").toBe("Access: Checking access…");
    expect(chip.stop, "no Stop anywhere in the small window before Access answered").not.toBeNull();
    await act(async () => chip.stop!.click());
    await waitFor(() => expect(small.called()).toContain("postAccessStop"));
  });

  it("the small window: a first answer that comes late — Stop while it is out, what it says once it is in", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const late = new Promise((done) => (answer = done));
    const small = await mountSmall({ ...access(), status: late }, { answered: false });
    await settle(50);
    expect(chipOf(small).label).toBe("Access: Checking access…");
    expect(chipOf(small).stop, "no Stop while the first answer was out").not.toBeNull();
    await act(async () => answer(answered({ requests: [asked("ar_late")] })));
    await waitFor(() => expect(chipOf(small).label).toBe("Access: 1 request waiting"));
    expect(small.container.querySelector("#request-panel")).not.toBeNull();
  });

  /*
   * Access open when the first answer comes in (W3B-19, from the wave 3b
   * verification's packaged run: a fresh app whose first screen was Access).
   * The answer arrived a render before the screen's state followed it, and
   * that render drew the whole Access screen from "still checking", which has
   * no brokers: it threw, and the window went blank for good.
   */
  it("the main window's Access, open when the first answer comes in: it draws Access, and nothing throws", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const late = new Promise((done) => (answer = done));
    const shell = await mountShell({ ...access(), status: late }, { answered: false });
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await settle(50);
    expect(shell.container.querySelector("#workspace")?.textContent).toContain("Yam is still checking who may use your computer.");
    const thrown: unknown[] = [];
    const caught = (event: ErrorEvent): void => void thrown.push(event.error);
    window.addEventListener("error", caught);
    try {
      await act(async () => answer(answered({ requests: [asked("ar_first")] })));
      await settle(50);
    } finally {
      window.removeEventListener("error", caught);
    }
    expect(thrown.map(String), "drawing Access threw as its first answer came in").toEqual([]);
    await waitFor(() => expect(shell.container.querySelector("#inspector-you"), "Access was not drawn once it answered").not.toBeNull());
    expect(shell.container.querySelector("#workspace")?.textContent).not.toContain("Yam is still checking who may use your computer.");
  });
});

/**
 * Another copy's resume (W3A-57, from the wave 3a re-check: the checker's
 * variant D of W2U-42). The window follows every copy of Yam on the account,
 * and took another copy's access.resumed as this copy's: while this copy's
 * agents were stopped, the small window's chip turned back to Stop until the
 * read the event set out answered.
 */
describe("another copy's resume, while this copy is stopped (W3A-57)", () => {
  it("the small window: the chip stays stopped, with Resume, while the read after it is out and after", async () => {
    const stopped = { stopped: true, stop: { global: true, agents: [], by: "You (Yam)", at: "2026-10-12T20:00:00.000Z" } };
    const small = await mountSmall(access(stopped));
    await waitFor(() => expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: Agents stopped"));
    const loads = holdLoads(small);
    small.fire({ kind: "access.resumed", elsewhere: true, broker: "http://127.0.0.1:49152", stop: { global: false, agents: [] }, by: "You (terminal)" });
    await settle(30);
    const chip = small.container.querySelector("#access-chip")?.getAttribute("aria-label");
    const resume = small.container.querySelector("#access-chip-resume") !== null;
    expect(chip, "another copy's resume turned this copy's chip back to Stop").toBe("Access: Agents stopped");
    expect(resume).toBe(true);
    for (const one of loads.held.splice(0)) await act(async () => one(answered(stopped)));
    loads.release();
    await settle(30);
    expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: Agents stopped");
  });
});

/**
 * An agent's input on the screen, as it happens (CA-K05, design §16.2; the
 * wave 3b verification, from the re-check of W3A-57). The chip says "<agent>
 * is using <applications>" for ten seconds after a batch, from the broker's
 * input.dispatched — but the window folded only access., agent. and
 * control.changed events, so the event never reached the chip: it said so only
 * when one of the window's reads, every fifteen seconds, fell inside those ten
 * seconds, and late. And as W3A-57 holds a stop to the copy that says it,
 * another copy's input is not this copy's to draw: its read does not carry it.
 */
describe("an agent's input on the screen, as it happens (CA-K05)", () => {
  const input = (change: Record<string, unknown> = {}): Record<string, unknown> => ({
    kind: "input.dispatched",
    session: "s_display",
    by: "one (MCP)",
    agent: "p_one",
    applications: ["gedit"],
    at: new Date().toISOString(),
    ...change,
  });

  it("the small window: the chip says the agent is using the screen, with Stop", async () => {
    const small = await mountSmall(access());
    await waitFor(() => expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 agent connected"));
    small.fire(input());
    await waitFor(() => expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label"), "the chip did not follow the agent's input").toBe("Access: Unpaired one in gedit"));
    expect(small.container.querySelector("#access-chip-stop")).not.toBeNull();
  });

  it("the main window: the chip says it too", async () => {
    const shell = await mountShell(access());
    await waitFor(() => expect(shell.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 agent connected"));
    shell.fire(input());
    await waitFor(() => expect(shell.container.querySelector("#access-chip")?.getAttribute("aria-label"), "the chip did not follow the agent's input").toBe("Access: Unpaired one in gedit"));
  });

  it("another copy's input leaves this copy's chip as this copy's read says, while the read after it is out and after", async () => {
    const small = await mountSmall(access());
    await waitFor(() => expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 agent connected"));
    const loads = holdLoads(small);
    small.fire(input({ elsewhere: true, broker: "http://127.0.0.1:49152", agent: "a_there", by: "Claude Code (MCP)" }));
    small.fire({ kind: "display.held", elsewhere: true, broker: "http://127.0.0.1:49152", session: "s_there", keys: ["ctrl"], buttons: [], at: new Date().toISOString() });
    await settle(30);
    expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label"), "another copy's input turned this copy's chip").toBe("Access: 1 agent connected");
    for (const one of loads.held.splice(0)) await act(async () => one(answered()));
    loads.release();
    await settle(30);
    expect(small.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 agent connected");
  });
});

/*
 * W3B-105: what an agent's helper could not let go of was said only on Access;
 * the chip in both windows said "1 agent connected" while Shift may have been
 * down. The owner (2026-10-18): the chip says it, with the way to let go.
 */
describe("what may still be held, on the chip (W3B-105)", () => {
  const held = { kind: "display.held", session: "s_display", keys: ["Shift_L"], buttons: [], at: new Date().toISOString() };
  for (const [where, mount] of [["the small window", () => mountSmall(access())], ["the main window", () => mountShell(access())]] as const) {
    it(`${where}: the chip says what may be down and how to let go, with Stop`, async () => {
      const one = await mount();
      await waitFor(() => expect(one.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 agent connected"));
      one.fire(held);
      await waitFor(() => expect(one.container.querySelector("#access-chip")?.getAttribute("aria-label"), "the chip said nothing of a key still down").toBe("Access: Shift may be held down: press and let go of it"));
      expect(one.container.querySelector("#access-chip")?.getAttribute("data-chip")).toBe("held");
      expect(one.container.querySelector("#access-chip-stop")).not.toBeNull();
    });
  }
});

/*
 * CC-16; CA-D04: a person's hand wins. While someone at the computer uses its
 * keyboard or mouse the chip in both windows says agents are paused for them,
 * from the broker's `display.person` as the pause starts, and lets it go as
 * it ends.
 */
describe("a person at the computer, on the chip (CC-16; CA-D04)", () => {
  for (const [where, mount] of [["the small window", () => mountSmall(access())], ["the main window", () => mountShell(access())]] as const) {
    it(`${where}: the chip says paused while someone uses this computer, with Stop, and not after`, async () => {
      const one = await mount();
      await waitFor(() => expect(one.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 agent connected"));
      const now = Date.now();
      one.fire({ kind: "display.person", session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 3_000).toISOString(), at: new Date(now).toISOString() });
      await waitFor(() => expect(one.container.querySelector("#access-chip")?.getAttribute("aria-label"), "the chip said nothing of the person").toBe("Access: Paused while you use the keyboard or mouse"));
      expect(one.container.querySelector("#access-chip")?.getAttribute("data-chip")).toBe("paused");
      expect(one.container.querySelector("#access-chip-stop")).not.toBeNull();
      one.fire({ kind: "display.person", session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), at: new Date().toISOString() });
      await waitFor(() => expect(one.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 1 agent connected"));
    });
  }
});

/*
 * W5-520 (c50): an act the person had just allowed with a click waits until
 * their hands have been off the keyboard and mouse for 3 s (W5-419; the owner,
 * 2026-11-03: "Wait, then run"), and Access said only "Paused: someone is
 * using this computer": the person saw nothing happen after allowing it. It
 * says so once, in place of the pause, and nothing once the wait is over.
 */
describe("Access says an act the person allowed waits for their hands (W5-520)", () => {
  it("says it is allowed and runs once their hands are off, then clears it when the broker says the wait is over", async () => {
    const one = await mountShell(access());
    fireEvent.click(one.container.querySelector("#rail-access")!);
    await waitFor(() => expect(one.container.querySelector("#access-requests-section")).not.toBeNull());
    const now = Date.now();
    const row = { kind: "display.person", session: "s_display", detectable: true, lastAt: new Date(now).toISOString() };
    one.fire({ ...row, pausedUntil: new Date(now + 3_000).toISOString(), allowed: { request: "ar_1", by: "Claude Code (MCP)", agent: "p_claude" }, at: new Date(now).toISOString() });
    await waitFor(() => expect(one.container.querySelector("#access-allowed-waits")?.textContent, "Access said nothing of the act it allowed").toBe("Allowed. Claude Code goes ahead once your hands have been off the keyboard and mouse for 3 seconds."));
    expect(one.container.querySelector("#access-person-paused"), "the pause's sentence beside it said it twice").toBeNull();
    one.fire({ ...row, at: new Date().toISOString() });
    await waitFor(() => expect(one.container.querySelector("#access-allowed-waits")).toBeNull());
    expect(one.container.querySelector("#access-person-paused")).toBeNull();
  });
});

/*
 * W3B-43: a confirmation that makes an agent able to drive Yam reached no
 * window, so the request panel's Allow stayed live for ten seconds — until the
 * fifteen-second read — though the broker already refused it. The window folds
 * the confirmation at once and reads Access again for the rest.
 */
describe("the window's Access follows a confirmation (W3B-43)", () => {
  it("is inert the moment a confirmation lets an agent drive Yam, and reads Access again", async () => {
    const before = await loaded([{ ...pending, id: "ar_waiting", principal: "p_one" }]);
    const loads: Array<ReturnType<typeof deferred>> = [];
    const load = (): Promise<AccessState> => {
      const one = deferred();
      loads.push(one);
      return one.promise;
    };
    const { result } = renderHook(() => useAccess(load));
    await act(async () => loads[0]!.answer(before));
    expect(result.current.access?.you.decides).toBe(true);

    act(() => result.current.follow({ kind: "access.confirmed", configuration: "cfg_0123456789abcdef0123", by: "You (terminal)", yamDrivers: ["yam-driver (MCP)"] }));
    expect(result.current.access?.you.decides, "the panel's Allow still live").toBe(false);
    expect(result.current.access?.yamDrivers).toEqual(["yam-driver (MCP)"]);
    expect(loads, "no read set out after the confirmation").toHaveLength(2);
  });
});

/* W5-524: the broker says an allowed act did not run (`notRun`), and Access said nothing of it. */
describe("Access says an allowed act that did not run, once, where Allowed was (W5-524)", () => {
  it("draws the broker's words in place of Allowed, and once", async () => {
    const one = await mountShell(access());
    fireEvent.click(one.container.querySelector("#rail-access")!);
    await waitFor(() => expect(one.container.querySelector("#access-requests-section")).not.toBeNull());
    const now = Date.now();
    const row = { kind: "display.person", session: "s_display", detectable: true, lastAt: new Date(now).toISOString() };
    one.fire({ ...row, pausedUntil: new Date(now + 3_000).toISOString(), allowed: { request: "ar_1", by: "Claude Code (MCP)", agent: "p_claude" }, at: new Date(now).toISOString() });
    await waitFor(() => expect(one.container.querySelector("#access-allowed-waits")).not.toBeNull());
    one.fire({ ...row, notRun: { request: "ar_1", by: "Claude Code (MCP)", agent: "p_claude", why: "hands-past-deadline", said: "The act you allowed did not run: your hands were on the keyboard or mouse until its time ran out. Nothing was sent; the agent may ask again." }, at: new Date().toISOString() });
    await waitFor(() => expect(one.container.querySelector("#access-not-run")?.textContent).toBe("The act you allowed did not run: your hands were on the keyboard or mouse until its time ran out. Nothing was sent; the agent may ask again."));
    expect(one.container.querySelector("#access-allowed-waits")).toBeNull();
    expect((one.container.textContent ?? "").split("The act you allowed did not run:").length - 1, "said once").toBe(1);
    expect(one.container.querySelector("#access-chip")?.textContent ?? "").toContain("did not run");
  });
});

/*
 * W5-740 (the coordinator, from c67's frames): with an act the person allowed
 * once waiting to be sent, Access opened on "Waiting for you · nothing" and
 * "Nothing is waiting for you."; the act's Take back was under What agents
 * may do, below the fold. It is at the top of Waiting now, with what it will
 * do and why it waits, and its Take back reaches the broker.
 */
describe("an allowed act that waits is at the top of Waiting, with its Take back (W5-740)", () => {
  it("is said over the requests, counted in Waiting's note, drawn once, and Take back sends DELETE /access/grants/{id}", async () => {
    const grant = { id: "g_click", principal: "p_one", permission: "input.pointer", scope: ["gedit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date().toISOString() };
    const one = await mountShell(access({ grants: [grant] }));
    fireEvent.click(one.container.querySelector("#rail-access")!);
    await waitFor(() => expect(one.container.querySelector("#access-requests-section #access-act-g-click"), "no row for the act in Waiting").not.toBeNull());
    const section = one.container.querySelector("#access-requests-section")!;
    expect(section.querySelector("h2")?.textContent).toBe("Waiting for you · 1 not sent yet");
    expect(section.textContent).not.toContain("Nothing is waiting for you.");
    const row = section.querySelector("#access-act-g-click")!;
    // By its name, as its row under Agents says it, then what it will do.
    expect(row.querySelector(".sv-access-act-what")?.textContent).toMatch(/^one\b.* will move and click your pointer in gedit$/);
    expect(row.textContent).toContain("Allowed once, not sent yet.");
    // Over the requests' list, not under it.
    expect(row.compareDocumentPosition(section.querySelector("#access-requests")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One Take back for one act: not a second under What agents may do.
    expect(one.container.querySelector("#access-revoke-g-click")).toBeNull();
    fireEvent.click(row.querySelector("#access-act-take-back-g-click")!);
    await waitFor(() => expect(one.fake.calls.filter((call) => call.method === "deleteAccessGrantsById").map((call) => call.args[0])).toEqual(["g_click"]));
    expect(one.fake.calls.find((call) => call.method === "deleteAccessGrantsById")).toBeDefined();
  });

  // c69's frame at 1280x800 at 200 %: the pause's sentence over Waiting said the wait the act's row says, and pushed the row down.
  it("does not say the pause over the act's row, which says why it waits", async () => {
    const grant = { id: "g_click", principal: "p_one", permission: "input.pointer", scope: ["gedit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date().toISOString() };
    const one = await mountShell(access({ grants: [grant] }));
    fireEvent.click(one.container.querySelector("#rail-access")!);
    await waitFor(() => expect(one.container.querySelector("#access-act-g-click")).not.toBeNull());
    const now = Date.now();
    one.fire({ kind: "display.person", session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 60_000).toISOString(), allowed: { request: "ar_1", by: "one (MCP)", agent: "p_one" }, at: new Date(now).toISOString() });
    await waitFor(() => expect(one.container.querySelector("#access-act-g-click")?.textContent).toContain("it waits until your hands have been off the keyboard and mouse for 3 seconds."));
    expect(one.container.querySelector("#access-person-paused"), "the pause said over the row").toBeNull();
    expect(one.container.querySelector("#access-allowed-waits"), "the wait said over the row").toBeNull();
  });
});
