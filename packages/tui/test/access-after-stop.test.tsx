/**
 * The cockpit's Access after a stop, and while a person's hand pauses agents
 * (design §8, CC-16; W5-84). On GNOME's Xorg desktop (p3,
 * shots/hand-1-held-key.png and hand-3-stop-chord.png) it contradicted
 * itself after the stop chord:
 * - panel 2 still said "Paused while you use the keyboard or mouse… wait until
 *   3 seconds after…" under the header's "Agents stopped";
 * - Recent kept "asked to see … waiting" beside "had its request withdrawn
 *   by the stop" (W5-75 withdraws what stopped agents asked);
 * - while paused, panel 2 began mid-sentence: "computer. Agents' clicks…".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { App } from "../src/app.js";
import { pauseIsOwnKeys } from "../src/rows.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };

class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  constructor(
    readonly columns = 120,
    readonly rows = 40,
  ) {
    super();
  }
  write = (frame: string): void => {
    this.frames.push(frame);
  };
  lastFrame = (): string => this.frames[this.frames.length - 1] ?? "";
}
class FakeStdin extends EventEmitter {
  isTTY = true;
  private data: string | null = null;
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  read = (): string | null => {
    const { data } = this;
    this.data = null;
    return data;
  };
  write = (data: string): void => {
    this.data = data;
    this.emit("readable");
    this.emit("data", data);
  };
}

const settle = (ms = 60): Promise<void> => new Promise((done) => setTimeout(done, ms));
let mounted: Array<() => void> = [];
afterEach(() => {
  for (const one of mounted) one();
  mounted = [];
});

/** The cockpit on a screen, over a service whose access answers are `status` — or `access`, every answer given — in a terminal of this size. */
async function cockpit(
  screen: "session" | "flows" | "access",
  status: Record<string, unknown> | undefined,
  size: { columns: number; rows: number } = { columns: 120, rows: 40 },
  access?: FakeResponses["access"],
  surface?: FakeResponses["surface"],
): Promise<{ service: FakeService; frame: () => string; press: (bytes: string) => Promise<void> }> {
  const service = fakeService({ ...FIXTURES, ...(surface === undefined ? {} : { surface }), ...(access !== undefined ? { access } : status === undefined ? {} : { access: { status, agents: PERSON.agents, os: PERSON.os } }) });
  const stdout = new FakeStdout(size.columns, size.rows);
  const stdin = new FakeStdin();
  const instance = render(<App service={service} connection={CONNECTION} screen={screen} params={{}} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  mounted.push(instance.unmount);
  await settle(120);
  return {
    service,
    frame: stdout.lastFrame,
    press: async (bytes) => {
      stdin.write(bytes);
      await settle();
    },
  };
}

const QUIET = { ...PERSON.status, requests: [], holds: [] };
const NOW = Date.now();
const PAUSED = [{ session: "s_1", detectable: true, lastAt: new Date(NOW).toISOString(), pausedUntil: new Date(NOW + 600_000).toISOString() }];
const CHORD = { global: true, agents: [], by: "The stop keys (Ctrl+Alt+Shift+Escape)", at: new Date(NOW).toISOString() };
const ASKED = {
  id: "ar_term",
  principal: "p_cursor",
  batch: "sha256:5f1c",
  asks: [{ permission: "input.keyboard", scope: ["GNOME Terminal"] }],
  preview: ["press shift in GNOME Terminal"],
  risk: "high",
  status: "pending",
  expiresAt: new Date(NOW + 600_000).toISOString(),
};
/** The audit's line of a request asked, and of how it ended. */
const asked = (at: string) => ({ at, kind: "access", who: "cursor", detail: { event: "access.requested", request: "ar_term", agent: "p_cursor", status: "pending", asks: ASKED.asks } });
const ended = (at: string, status: string, by?: string) => ({ at, kind: "access", who: "cursor", detail: { event: "access.decided", request: "ar_term", agent: "p_cursor", status, asks: ASKED.asks, ...(by === undefined ? {} : { by }) } });
/** The rows of a frame that hold `text`. */
const rowsWith = (frame: string, text: string): string[] => frame.split("\n").filter((one) => one.includes(text));

describe("the cockpit's Access says one thing after a stop (W5-84)", () => {
  it("says the stop in panel 2, by what and how to resume, and no person's pause under it", async () => {
    const one = await cockpit("access", { ...QUIET, stop: CHORD, presence: PAUSED }, { columns: 100, rows: 30 });
    const frame = one.frame();
    expect(frame.split("\n")[0]).toContain("Agents stopped");
    expect(frame).not.toContain("Paused: someone is using");
    expect(frame).not.toContain("wait until 3 seconds");
    // Who stopped them and how, in this system's names for the keys, and how to resume (W5-205).
    expect(frame).toContain("You stopped every agent");
    expect(frame).toContain(process.platform === "darwin" ? "Control-Option-Shift-Escape" : "Ctrl+Alt+Shift+Esc)");
    if (process.platform !== "darwin") expect(frame).not.toContain("Escape)");
    expect(frame).toMatch(/press[ \u00a0]R\./);
  });

  it("shows on the row that asked how the request ended: withdrawn by the stop, not waiting", async () => {
    const one = await cockpit("access", { ...QUIET, stop: CHORD, recent: [asked("2026-11-02T21:40:00.000Z"), ended("2026-11-02T21:40:05.000Z", "cancelled", "the stop")] }, { columns: 120, rows: 40 });
    const row = rowsWith(one.frame(), "asked to");
    expect(row.length, one.frame()).toBe(1);
    expect(row[0]).not.toContain("waiting");
    expect(row[0]).toContain("withdrawn");
  });

  it("starts panel 2's notice at its first word while a person's hand pauses agents and a request waits", async () => {
    const one = await cockpit("access", { ...QUIET, presence: PAUSED, requests: [ASKED] }, { columns: 100, rows: 30 });
    one.service.emit({ kind: "access.requested", request: { ...ASKED, id: "ar_term2" } });
    await new Promise((done) => setTimeout(done, 150));
    const frame = one.frame().split("\n");
    // Panel 2's first row, under its title: the header's chip says "Paused while you use the keyboard or mouse" too.
    const title = frame.findIndex((row) => row.includes("2 Waiting for you"));
    expect(title, frame.join("\n")).toBeGreaterThan(0);
    // A pause is the chip's to say (W5-424): panel 2's first row is the request's, where it was.
    expect(frame[title + 1], frame.join("\n")).not.toContain("Paused");
    expect(frame[0], frame.join("\n")).toContain("Paused while you use the keyboard or mouse");
  });
});

/*
 * W5-202: panel 2's notices were cut into 36-column lines whatever the pane's
 * width, so at 120 wide the stop took three short lines and the pause four.
 * Each is a sentence now, wrapped to the pane it is drawn in.
 */
describe("the cockpit's notices fill the pane they are in (W5-202)", () => {
  const TRAY = { global: true, agents: [], by: "You (Yam's tray)", at: new Date(NOW).toISOString() };
  // Panel 2 is 44 columns inside at 120 wide: a row of 36 broke "Yam's" from "icon", and "this" from "computer."
  it("fills the pane's width with the stop at 120 wide, and says it whole at 80", async () => {
    const wide = (await cockpit("access", { ...QUIET, stop: TRAY }, { columns: 120, rows: 40 })).frame();
    expect(rowsWith(wide, "You stopped every agent from Yam's icon").length, wide).toBe(1);
    const narrow = (await cockpit("access", { ...QUIET, stop: TRAY }, { columns: 80, rows: 24 })).frame();
    for (const word of `You stopped every agent from Yam's icon in the ${process.platform === "darwin" ? "menu bar" : "tray"}. To let them act again,`.split(" ")) expect(narrow, narrow).toContain(word);
    // "press" and its key are never parted by the pane's edge.
    expect(narrow, narrow).toMatch(/press\u00a0R\./);
  });

  it("fills the pane's width with a person's pause at 120 wide", async () => {
    const wide = (await cockpit("access", { ...QUIET, presence: PAUSED }, { columns: 120, rows: 40 })).frame();
    // Said once, in the status line, and not in the pane (W5-424).
    expect(rowsWith(wide, "Paused while you use the keyboard or mouse").length, wide).toBe(1);
  });
});

/*
 * W5-220 (c24): Recent's line for a stop read "You (Yam's tray) stopped every
 * agent", then "You stopped every agent" for every way a person stops them,
 * "The stop keys (Ctrl+Alt+Shift+Escape) stopped every agent" for the keys and
 * "yam stop stopped every agent" for the command. It is the stop's own
 * sentence now, from screens, in the names of the system the broker runs on.
 */
describe("the cockpit's Recent says a stop as the stop is said (W5-220)", () => {
  const stopRecord = (at: string, by: string) => ({ at, kind: "access", detail: { event: "access.stopped", global: true, stoppedAgents: 0, by, revoked: [] } });
  const words = (frame: string): string => frame.replace(/[│┃|]/g, " ").replace(/\s+/g, " ");

  it("says who stopped every agent and how, for the tray, the keys and the command", async () => {
    const recent = [
      stopRecord("2026-11-02T21:40:00.000Z", "You (Yam's tray)"),
      stopRecord("2026-11-02T21:41:00.000Z", "The stop keys (Control-Option-Shift-Escape)"),
      stopRecord("2026-11-02T21:42:00.000Z", "yam stop"),
    ];
    const one = await cockpit("access", undefined, { columns: 200, rows: 50 }, { status: { ...QUIET, recent }, agents: PERSON.agents, os: PERSON.os });
    const frame = one.frame();
    const said = words(frame);
    expect(said, frame).toContain("You stopped every agent from Yam's icon in the menu bar");
    expect(said, frame).toContain("You stopped every agent with the stop keys (Control-Option-Shift-Escape)");
    expect(said, frame).toContain("Every agent was stopped by the command yam stop");
    expect(frame).not.toContain("You (Yam's tray)");
    expect(frame).not.toContain("The stop keys (");
    expect(frame).not.toContain("yam stop stopped");
  });
});

/*
 * W5-261 (c28): with notices in panel 2 and no permission or request — a key
 * that may still be held, a person's pause, "Not detectable here" — the
 * cockpit never said its zero state: a notice was a line, so the pane was not
 * empty. The app says "What agents may do"'s zero state under its notices
 * (TV-01: the views say the same thing). The cockpit says it under them now,
 * except while a stop is in force: then panel 2 says one thing, the stop
 * (W5-84).
 */
describe("panel 2 says its zero state under its notices, except after a stop (W5-261)", () => {
  const ZERO = "No agent may do more than Yam allows on its own. When one asks for more, ^o opens its request here.";
  const HELD = [{ session: "s_1", keys: ["Shift"], buttons: [], at: new Date(NOW).toISOString() }];
  /** The words inside panel 2's border, read down from its title, as one line. */
  const panel2 = (frame: string): string => {
    const lines = frame.split("\n");
    const row = lines.findIndex((line) => line.includes("2 What agents may do"));
    if (row < 0) return "";
    const at = lines[row]!.indexOf("2 What agents may do");
    const left = Math.max(lines[row]!.lastIndexOf("│", at), lines[row]!.lastIndexOf("┃", at));
    const right = Math.min(...["│", "┃"].map((one) => lines[row]!.indexOf(one, at)).filter((one) => one >= 0));
    const out: string[] = [];
    for (const line of lines.slice(row + 1)) {
      const cell = line.slice(left, right + 1);
      if (/^[└┗]/.test(cell)) break;
      out.push(cell.slice(1, -1).replace(/[▌▓░]/g, " "));
    }
    return out.join(" ").replace(/\s+/g, " ").trim();
  };

  for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }]) {
    const at = `${String(size.columns)}x${String(size.rows)}`;
    it(`says it under a person's pause, at ${at}`, async () => {
      const said = panel2((await cockpit("access", { ...QUIET, grants: [], presence: PAUSED }, size)).frame());
      // The pause is the chip's (W5-424): the zero state is where it is without one.
      expect(said).not.toContain("Paused");
      expect(said).toContain(ZERO);
    });

    it(`says it under a key that may still be held, at ${at}`, async () => {
      const said = panel2((await cockpit("access", { ...QUIET, grants: [], stillHeld: HELD }, size)).frame());
      expect(said).toMatch(/^A key may still be held down/);
      expect(said).toContain(ZERO);
    });

    it(`says only the stop while one is in force, at ${at}`, async () => {
      const said = panel2((await cockpit("access", { ...QUIET, grants: [], stop: CHORD, stillHeld: HELD }, size)).frame());
      expect(said).toMatch(/^You stopped every agent/);
      expect(said).not.toContain("No agent may do anything");
    });
  }

  it("says it once, as the pane's zero state, when nothing else is in the pane", async () => {
    const frame = (await cockpit("access", { ...QUIET, grants: [] }, { columns: 120, rows: 40 })).frame();
    expect(panel2(frame).split(ZERO).length - 1, panel2(frame)).toBe(1);
  });
});

/*
 * W5-270 (p2b, the macOS guest, run3 tui0): read as words, the cockpit's
 * Flows said "● Checking access… · ^x stop" in its header while every agent
 * was stopped, and Access said "Agents stopped · R resumes". The typescript
 * (tui-flows-stopped.typescript) has three frames: the first, drawn before
 * the first read of Access answered, says "Checking access…" (W3A-45: nothing
 * is known yet, and Stop is kept); the second and third say "● Agents stopped
 * · R on Access resumes". The words were the first frame's. Every screen's
 * header says the stop once Access is read, and this keeps it so.
 */
describe("every screen's header says the stop (W5-270)", () => {
  for (const screen of ["flows", "session"] as const) {
    for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }]) {
      it(`on ${screen}, at ${String(size.columns)}x${String(size.rows)}`, async () => {
        const one = await cockpit(screen, { ...QUIET, stop: CHORD }, size);
        const header = one.frame().split("\n")[0] ?? "";
        expect(header, one.frame()).toContain("Agents stopped");
        expect(header).not.toContain("Checking access");
        expect(header).not.toContain("^x stop");
      });
    }
  }
});

/*
 * One agent's two requests say what each would do under its row (W5-65), and a
 * short pane cannot hold that and a person's pause above them: the pause is
 * what a person must read first, so the notes give, not the notice. The
 * answer box and the inspector still say what the chosen one would do.
 */
const TYPED = { ...ASKED, id: "ar_type", batch: "sha256:6a2d", preview: ["type into GNOME Terminal: “y”"] };
/** Panel 2's rows, from its title to its foot, inside its heavy border. */
const panelTwo = (frame: string): string[] => {
  const rows = frame.split("\n");
  const title = rows.findIndex((row) => row.includes("2 Waiting for you"));
  const foot = rows.findIndex((row, at) => at > title && row.includes("┗"));
  return rows.slice(title + 1, foot).map((row) => row.slice(row.indexOf("┃") + 1, row.lastIndexOf("┃")));
};

describe("a short pane keeps a person's pause over one agent's two requests (W5-65, W5-84)", () => {
  it("at 100x30 opens panel 2 on the first request, the pause in the chip (W5-424), and the box says what its own would do", async () => {
    const one = await cockpit("access", { ...QUIET, presence: PAUSED, requests: [ASKED] }, { columns: 100, rows: 30 });
    one.service.emit({ kind: "access.requested", request: TYPED });
    await settle(150);
    const panel = panelTwo(one.frame());
    expect(panel[0], one.frame()).not.toContain("Paused");
    expect(one.frame().split("\n")[0], one.frame()).toContain("Paused while you use the keyboard or mouse");
    // Both requests are still there to choose between, and the box says what its own would do.
    expect(panel.filter((row) => row.includes("type and press keys in GNOME Terminal")).length, one.frame()).toBe(2);
    expect(one.frame()).toContain("it would · type into GNOME Terminal: “y”");
  });

  it("at 120x40 has the rows for the pause, both requests and what each would do", async () => {
    const one = await cockpit("access", { ...QUIET, presence: PAUSED, requests: [ASKED] }, { columns: 120, rows: 40 });
    one.service.emit({ kind: "access.requested", request: TYPED });
    await settle(150);
    const panel = panelTwo(one.frame());
    expect(panel[0], one.frame()).not.toContain("Paused");
    // Read across its rows: the panel is narrow beside the inspector, and its notes wrap.
    const squash = (text: string): string => text.replace(/[\s▓░▌]+/g, "");
    const said = squash(panel.join(""));
    expect(said, one.frame()).toContain(squash("it would press shift in GNOME Terminal"));
    expect(said, one.frame()).toContain(squash("it would type into GNOME Terminal: “y”"));
  });
});

/* Session says the stop as the header does (W5-332; TV-01): its open session read "ready" under "Agents stopped". */
describe("the cockpit's Session while every agent is stopped (W5-332)", () => {
  const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
  const SURFACE = {
    targets: ok({ adapters: [{ adapter: "display", registered: true, available: true, platform: ["linux"] }], targets: [] }),
    sessions: ok({ sessions: [{ sessionId: "s_screen", adapter: "display", kind: "display", label: "The whole screen", status: "ready", mode: "attach" }] }),
  } as FakeResponses["surface"];
  it("says agents are stopped in the open session, and ready again after the resume", async () => {
    const one = await cockpit("session", { ...QUIET, stop: CHORD }, { columns: 120, rows: 40 }, undefined, SURFACE);
    const row = (): string => rowsWith(one.frame(), "Screen · The whole screen").join("\n");
    expect(one.frame().split("\n")[0]).toContain("Agents stopped");
    expect(row(), one.frame()).toContain("agents stopped");
    one.service.emit({ kind: "access.resumed", stop: { global: false, agents: [] } });
    await settle(150);
    expect(row(), one.frame()).toContain("ready");
    expect(row(), one.frame()).not.toContain("agents stopped");
  });
});

/*
 * Every press of "Let agents act again" names the stop it shows (W5-450): the
 * palette, opened over another screen, ran the resume over that screen's
 * state, which holds nothing of Access's, so it sent no `at` and the service
 * named the stop on disk as the resume reached it — one the person could have
 * made after pressing (W5-430).
 */
describe("the cockpit's resume from the palette names the stop (W5-450)", () => {
  it("sends the stop's time over Flows, as R on Access does", async () => {
    const one = await cockpit("flows", { ...QUIET, stop: CHORD, stopped: true });
    await settle(600);
    await one.press("\u000b");
    await one.press("let agents act again");
    await one.press("\r");
    await settle(300);
    const sent = one.service.calls.filter((call) => call.method === "postAccessResume").map((call) => call.args[0]);
    expect(sent).toEqual([{ at: CHORD.at }]);
  });
});

/*
 * W5-520 (c50): an act the person had just allowed with a key waits until
 * their hands have been off the keyboard and mouse for 3 s (W5-419; the
 * owner, 2026-11-03: "Wait, then run"), and the cockpit said only "Paused:
 * someone is using this computer": the person saw nothing happen after they
 * allowed it. Access says so once, by the agent, and nothing once it is over.
 */
describe("the cockpit's Access says an allowed act waits for the person's hands (W5-520)", () => {
  const WAITS = [{ ...PAUSED[0], allowed: { request: "ar_term", by: "cursor (MCP)", agent: "p_cursor" } }];
  // Panel 2's words, between its edges, without the scroll bar beside them: panel 1 sits on the same rows.
  const words = (frame: string): string =>
    frame
      .split("\n")
      .map((line) => line.split("┃")[1] ?? "")
      .join(" ")
      .replace(/[▓░▌]/g, " ")
      .replace(/\s+/g, " ");
  for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }]) {
    it(`says it once at ${String(size.columns)}x${String(size.rows)}, in place of the pause's sentence, and clears it when the wait is over`, async () => {
      const one = await cockpit("access", { ...QUIET, presence: WAITS }, size);
      const frame = one.frame();
      expect(words(frame), frame).toContain("Allowed. cursor goes ahead once your hands have been off the keyboard and mouse for 3 seconds.");
      expect(rowsWith(frame, "Allowed.").length, frame).toBe(1);
      expect(words(frame), frame).not.toContain("Agents' clicks and keys wait until 3 seconds after");
      one.service.emit({ kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(NOW).toISOString() });
      await new Promise((done) => setTimeout(done, 100));
      expect(one.frame(), one.frame()).not.toContain("Allowed.");
    });
  }
});

/* W5-524: the broker says an allowed act did not run (`notRun`); the cockpit said nothing of it. */
describe("the cockpit's Access says an allowed act that did not run, once (W5-524)", () => {
  const RAN = { session: "s_1", detectable: true, lastAt: new Date(NOW).toISOString(), notRun: { request: "ar_term", by: "cursor (MCP)", agent: "p_cursor", why: "hands-past-deadline", said: "The act you allowed did not run: your hands were on the keyboard or mouse until its time ran out. Nothing was sent; the agent may ask again." } };
  const words = (frame: string): string => frame.split("\n").map((line) => line.split("┃")[1] ?? "").join(" ").replace(/[▓░▌]/g, " ").replace(/\s+/g, " ");
  for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }]) {
    it(`at ${String(size.columns)}x${String(size.rows)}, in place of Allowed, and in the status line's chip`, async () => {
      const one = await cockpit("access", { ...QUIET, presence: [{ ...PAUSED[0], allowed: { request: "ar_term", by: "cursor (MCP)", agent: "p_cursor" } }] }, size);
      one.service.emit({ kind: "display.person", ...RAN } as never);
      await new Promise((done) => setTimeout(done, 150));
      const frame = one.frame();
      expect(words(frame), frame).toContain("The act you allowed did not run: your hands were on the keyboard or mouse until its time ran out.");
      expect(words(frame).split("The act you allowed did not run:").length - 1, frame).toBe(1);
      expect(frame, frame).not.toContain("Allowed. cursor goes ahead");
      expect(frame.split("\n")[0], frame).toMatch(/did not run/);
    });
  }
});

/*
 * W5-424 (p1d+1 on GNOME): the cockpit put "Paused: someone is using this
 * computer…" at the top of Waiting as the person's hand moved, and took it
 * away again, so the rows under it moved under the pointer. The chip says a
 * pause; Waiting's rows stay where they are.
 */
describe("a pause moves no row of the cockpit's Access (W5-424)", () => {
  for (const size of [{ columns: 80, rows: 24 }, { columns: 120, rows: 40 }]) {
    it(`draws every row below the status line in the same place at ${String(size.columns)}x${String(size.rows)}, paused or not`, async () => {
      const paused = (await cockpit("access", { ...QUIET, presence: PAUSED }, size)).frame();
      const still = (await cockpit("access", { ...QUIET, presence: [] }, size)).frame();
      expect(paused.split("\n")[0], paused).toContain("Paused while you use the keyboard or mouse");
      expect(paused.split("\n").slice(1).join("\n"), paused).toBe(still.split("\n").slice(1).join("\n"));
    });
  }
});

/*
 * W5-425: the status line said "Paused: someone is using this computer" as
 * the person pressed a key in the cockpit itself. A pause that ends the
 * grace after the cockpit's own last key is that key, and takes nothing over.
 */
describe("a pause from the cockpit's own key (W5-425)", () => {
  it("is the cockpit's own when it ends no later than a second past the grace after its last key", () => {
    expect(pauseIsOwnKeys(NOW + 3_000, NOW)).toBe(true);
    expect(pauseIsOwnKeys(NOW + 3_900, NOW)).toBe(true);
    // The person's hand elsewhere after the key: someone's input the cockpit did not have.
    expect(pauseIsOwnKeys(NOW + 6_000, NOW)).toBe(false);
    expect(pauseIsOwnKeys(NOW + 3_000, undefined)).toBe(false);
    expect(pauseIsOwnKeys(undefined, NOW)).toBe(false);
  });
});

/*
 * W5-740: with an act the person allowed once waiting for their hands, the
 * app opened on "Waiting for you · nothing" and the act's Take back was below
 * the fold; the cockpit put it among What agents may do, under the notice.
 * It is the first row of Waiting now, with what it will do and why it waits,
 * and r on it takes it back.
 */
describe("the cockpit's Access puts an allowed act that waits at the top of Waiting (W5-740)", () => {
  const WAITS = (JSON.parse(readFileSync(join(SCREENS, "access-allowed-waits.json"), "utf8")) as Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>)["macAllowedWaits"]!;
  const grant = { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date(NOW).toISOString() };
  const presence = [{ session: "s_display", detectable: true, lastAt: new Date(NOW).toISOString(), pausedUntil: new Date(NOW + 600_000).toISOString(), allowed: { request: "ar_allowed", by: "Claude Code (MCP)", agent: "p_claude", paired: true } }];
  for (const size of [
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
  ]) {
    it(`at ${size.columns}x${size.rows}: the act and why it waits under Waiting's title, said once, and r takes it back`, async () => {
      const one = await cockpit("access", undefined, size, { status: { ...WAITS.status, grants: [grant], presence }, agents: WAITS.agents, os: WAITS.os } as FakeResponses["access"]);
      const lines = one.frame().split("\n");
      const title = lines.findIndex((line) => line.includes("Waiting for you · 1 not sent yet"));
      expect(title, one.frame()).toBeGreaterThan(-1);
      expect(lines[title + 1], one.frame()).toContain("Claude Code");
      expect(lines[title + 1], one.frame()).toContain("will move and click your");
      // Panel 2 alone, between its heavy borders: at 120x40 the panes beside it share its lines.
      const pane = lines.slice(title, title + 12).map((line) => line.split("┃")[1] ?? "").join(" ").replace(/\s+/g, " ");
      expect(pane, pane).toContain("Allowed once, not sent yet: it waits until your hands have been off the keyboard and mouse for 3 seconds.");
      // Said once: the row says the wait, not a notice over it as well.
      expect(one.frame()).not.toContain("Allowed. Claude Code goes ahead");
      await one.press("2");
      await one.press("r");
      await settle(200);
      expect(one.service.calls.filter((call) => call.method === "deleteAccessGrantsById").map((call) => call.args[0]), one.frame()).toEqual(["g_waiting"]);
    });
  }
});

/*
 * W5-831: with an act waiting, pane 2 read "2 Waiting for you · 1 not sent
 * yet"; just after 2 then r it read "2 What agents may do · 0", with the
 * take-back sentence under it (c74's cockpit-act-taken-back-80x24). The pane
 * the person was in changed its name under them. It keeps its name, says
 * "nothing", says the sentence, and what agents may do follows as before.
 */
describe("pane 2 keeps its name when the act it showed is taken back (W5-831)", () => {
  const WAITS = (JSON.parse(readFileSync(join(SCREENS, "access-allowed-waits.json"), "utf8")) as Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>)["macAllowedWaits"]!;
  const DID_NOT_RUN = "The act you allowed did not run: your access changed while it waited. Nothing was sent.";
  for (const size of [
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
  ]) {
    it(`at ${size.columns}x${size.rows}: "Waiting for you · nothing", the sentence, and then what agents may do`, async () => {
      const now = Date.now();
      const grant = { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date(now).toISOString() };
      const allowed = { request: "ar_allowed", by: "Claude Code (MCP)", agent: "p_claude", paired: true };
      const status: Record<string, unknown> = { ...WAITS.status, grants: [grant], presence: [{ session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 600_000).toISOString(), allowed }] };
      const one = await cockpit("access", undefined, size, { status, agents: WAITS.agents, os: WAITS.os } as FakeResponses["access"]);
      expect(one.frame(), one.frame()).toContain("Waiting for you · 1 not sent yet");
      // A take-back answered as a broker answers it (c70's three events, in order).
      const service = one.service as FakeService & { emit: (event: Record<string, unknown>) => void; deleteAccessGrantsById: (id: string) => Promise<unknown> };
      const remove = service.deleteAccessGrantsById.bind(service);
      service.deleteAccessGrantsById = async (id: string) => {
        const answer = await remove(id);
        status["grants"] = [];
        const row = { session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), notRun: { ...allowed, why: "access-changed", said: DID_NOT_RUN } };
        status["presence"] = [row];
        setTimeout(() => {
          service.emit({ kind: "access.revoked", grant: id, by: "You (terminal)" });
          service.emit({ kind: "display.person", ...row });
          service.emit({ kind: "access.revoked", ended: [id], by: "Yam" });
        }, 20);
        return answer;
      };
      await one.press("2");
      await one.press("r");
      await settle(400);
      const frame = one.frame();
      expect(frame, frame).toContain("2 Waiting for you · nothing");
      expect(frame, frame).not.toContain("What agents may do · 0");
      const lines = frame.split("\n");
      const title = lines.findIndex((line) => line.includes("Waiting for you · nothing"));
      const pane = lines.slice(title, title + 12).map((line) => line.split("┃")[1] ?? "").join(" ").replace(/\s+/g, " ");
      expect(pane, frame).toContain(DID_NOT_RUN);
      expect(pane, frame).toContain("No agent may do more than Yam allows on its own.");
    });
  }
});

/*
 * W5-842: in GNOME, the person's first own key in a focused cockpit made the
 * status line read "Paused while you use the keyboard or mouse" for about
 * 0.1 s. The broker hears the key before the terminal hands it to the
 * cockpit, so its pause came first and was drawn before W5-425 could tell it
 * was the cockpit's own key. A pause newly heard waits a moment before it is
 * drawn; a key of the cockpit's own in that moment makes it nothing.
 */
describe("a pause the cockpit hears before its own key (W5-842)", () => {
  const PERSON_WORDS = "Paused while you use the keyboard or mouse";
  const pauseNow = (service: FakeService): void => {
    const now = Date.now();
    (service as FakeService & { emit: (event: Record<string, unknown>) => void }).emit({ kind: "display.person", session: "s_1", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 3_000).toISOString() });
  };
  it("is never drawn when the key it was arrives just after it", async () => {
    const one = await cockpit("access", { ...QUIET, presence: [{ session: "s_1", detectable: true }] }, { columns: 111, rows: 33 });
    expect(one.frame(), one.frame()).not.toContain(PERSON_WORDS);
    pauseNow(one.service);
    await settle(40);
    expect(one.frame(), one.frame()).not.toContain(PERSON_WORDS);
    await one.press("j");
    await settle(500);
    expect(one.frame(), one.frame()).not.toContain(PERSON_WORDS);
  });
  it("is drawn a moment later when no key of the cockpit's came with it", async () => {
    const one = await cockpit("access", { ...QUIET, presence: [{ session: "s_1", detectable: true }] }, { columns: 111, rows: 33 });
    pauseNow(one.service);
    await settle(600);
    expect(one.frame(), one.frame()).toContain(PERSON_WORDS);
  });
});

/*
 * W5-844: on Access the request box takes d as deny, as n (W5-421), but its
 * legend showed only "n deny" (g4, g4-box-111-open-c.png). It shows both.
 */
describe("the request box shows the keys that work (W5-844)", () => {
  for (const size of [
    { columns: 80, rows: 24 },
    { columns: 111, rows: 33 },
  ]) {
    it(`at ${size.columns}x${size.rows} on Access: "n or d deny"`, async () => {
      const one = await cockpit("access", { ...QUIET, requests: [ASKED] }, size);
      await one.press("\u000f");
      await settle(100);
      expect(one.frame(), one.frame()).toContain("v view  esc");
      expect(one.frame(), one.frame()).toContain("n or d deny");
    });
  }
});

/*
 * W5-836: r in the Agents pane said "! Choose a permission to take back
 * first.", and nothing said where: the act that waited was in pane 2 (g4).
 */
describe("r where no permission can be chosen says where to go (W5-836)", () => {
  const WAITS = (JSON.parse(readFileSync(join(SCREENS, "access-allowed-waits.json"), "utf8")) as Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>)["macAllowedWaits"]!;
  it("with an act waiting: it is in pane 2, and r there takes it back", async () => {
    const now = Date.now();
    const grant = { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date(now).toISOString() };
    const presence = [{ session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 600_000).toISOString(), allowed: { request: "ar_allowed", by: "Claude Code (MCP)", agent: "p_claude", paired: true } }];
    const one = await cockpit("access", undefined, { columns: 80, rows: 24 }, { status: { ...WAITS.status, grants: [grant], presence }, agents: WAITS.agents, os: WAITS.os } as FakeResponses["access"]);
    await one.press("1");
    await one.press("r");
    await settle(200);
    expect(one.frame(), one.frame()).not.toContain("Choose a permission to take back first");
    expect(one.frame(), one.frame()).toContain("The act that waits is in pane 2: press 2, then r to take it back.");
    expect(one.service.calls.filter((call) => call.method === "deleteAccessGrantsById")).toEqual([]);
  });
  it("with none: the permissions are in pane 2", async () => {
    const one = await cockpit("access", PERSON.status, { columns: 120, rows: 40 });
    await one.press("1");
    await one.press("r");
    await settle(200);
    expect(one.frame(), one.frame()).not.toContain("Choose a permission to take back first");
    expect(one.frame(), one.frame()).toContain("Permissions are in pane 2: press 2, move to one with j or k, then press r.");
  });
});

/*
 * W5-868 (g5's L74-4): after Take back, the take-back was said where it did
 * not stay. Panel 2 said "The act you allowed did not run…" for its 30 s;
 * then, with the foot's row no longer hidden (W5-904), "✓ Taken back. The
 * agent can no longer do that." took its place under the panes: said twice,
 * in two places. It is said once, in panel 2, until the person's next act, at
 * every size; and while the hands are busy the chip keeps the pause (W5-886).
 */
describe("a take-back is said once, in panel 2, until the person's next act (W5-868)", () => {
  const WAITS = (JSON.parse(readFileSync(join(SCREENS, "access-allowed-waits.json"), "utf8")) as Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>)["macAllowedWaits"]!;
  const DID_NOT_RUN = "The act you allowed did not run: your access changed while it waited. Nothing was sent.";
  afterEach(() => {
    vi.restoreAllMocks();
  });
  for (const busy of [false, true])
    for (const size of [
      { columns: 80, rows: 24 },
      { columns: 111, rows: 33 },
      { columns: 120, rows: 40 },
    ]) {
      it(`at ${size.columns}x${size.rows}, the hands ${busy ? "busy" : "off"}`, async () => {
        const now = Date.now();
        const grant = { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date(now).toISOString() };
        const allowed = { request: "ar_allowed", by: "Claude Code (MCP)", agent: "p_claude", paired: true };
        const hands = busy ? { pausedUntil: new Date(now + 600_000).toISOString() } : {};
        const status: Record<string, unknown> = { ...WAITS.status, grants: [grant], presence: [{ session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 600_000).toISOString(), allowed }] };
        const one = await cockpit("access", undefined, size, { status, agents: WAITS.agents, os: WAITS.os } as FakeResponses["access"]);
        const service = one.service as FakeService & { emit: (event: Record<string, unknown>) => void; deleteAccessGrantsById: (id: string) => Promise<unknown> };
        const remove = service.deleteAccessGrantsById.bind(service);
        service.deleteAccessGrantsById = async (id: string) => {
          const answer = await remove(id);
          status["grants"] = [];
          const row = { session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), ...hands, notRun: { ...allowed, why: "access-changed", said: DID_NOT_RUN } };
          status["presence"] = [row];
          setTimeout(() => {
            service.emit({ kind: "access.revoked", grant: id, by: "You (terminal)" });
            service.emit({ kind: "display.person", ...row });
            service.emit({ kind: "access.revoked", ended: [id], by: "Yam" });
          }, 20);
          return answer;
        };
        await one.press("2");
        await one.press("r");
        await settle(400);
        const panel = (frame: string): string => {
          const lines = frame.split("\n");
          const title = lines.findIndex((line) => line.includes("2 Waiting for you") || line.includes("2 What agents may do"));
          return lines.slice(title, title + 12).map((line) => line.split(/[┃│]/)[3] ?? "").join(" ").replace(/\s+/g, " ");
        };
        // Just after r, and 31 s later (past the 30 s a not-run sentence is said for), drawn again by an event, with no key between.
        for (const later of [0, 31_000]) {
          if (later > 0) {
            const real = Date.now.bind(Date);
            vi.spyOn(Date, "now").mockImplementation(() => real() + later);
            service.emit({ kind: "access.revoked", ended: [], by: "Yam" });
            await settle(200);
          }
          const frame = one.frame();
          const chip = frame.split("\n")[0] ?? "";
          expect(panel(frame), frame).toContain(DID_NOT_RUN);
          expect(frame.split(DID_NOT_RUN.slice(0, 20)).length - 1, frame).toBe(1);
          expect(frame, frame).not.toContain("Taken back. The agent can no longer do that.");
          expect(chip, frame).not.toContain("Taken back");
          if (busy) expect(chip, frame).toContain("Paused while you use the keyboard or mouse");
        }
      });
    }
});
