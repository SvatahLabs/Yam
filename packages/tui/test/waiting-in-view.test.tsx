/**
 * A click in Access's "Waiting for you" chooses the row under the pointer, the
 * waiting requests stay in view, and r takes back the permission the cursor
 * is on (W5-480).
 *
 * On GNOME (g3+2, R/g3/shots/c1-desk-4-cockpit-*.png) a click at the middle
 * of the cockpit's Access, over "Waiting for you · 3", put the cursor on the
 * setting "Windows" far below the requests: the click took the row's number
 * on screen as the index of a line, and the pane's lines wrap, carry notes and
 * headings. The pane then scrolled to show "Windows", the three requests out
 * of view under their own title, and `r` said "Choose a permission to take
 * back first." over a setting drawn as chosen: r took the permission Enter
 * had chosen, not the one the cursor marked.
 *
 * At 120×40 and 80×24, with three requests and three permissions: a click on
 * the second request's row chooses that request and scrolls nothing; r there
 * says what it takes back; a click on a permission's row and r take back that
 * permission.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { App, TAKE_BACK_WHICH } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };

class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  constructor(
    readonly columns: number,
    readonly rows: number,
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

const settle = (ms = 80): Promise<void> => new Promise((done) => setTimeout(done, ms));
// eslint-disable-next-line no-control-regex -- the frames are ANSI
const plain = (frame: string): string => frame.replace(/\u001b\[[0-9;]*m/g, "");

/* The cockpit reads the mouse from the process's own stdin, where a terminal sends it (TV-10). */
let wasTTY: PropertyDescriptor | undefined;
let mounted: Array<() => void> = [];
beforeEach(() => {
  wasTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
});
afterEach(() => {
  for (const one of mounted) one();
  mounted = [];
  if (wasTTY === undefined) delete (process.stdin as { isTTY?: boolean }).isTTY;
  else Object.defineProperty(process.stdin, "isTTY", wasTTY);
});

const NOW = Date.now();
const asked = (id: string, program: string) => ({
  id,
  principal: "p_claude",
  agent: "a_claude",
  batch: `sha256:${id}`,
  asks: [{ permission: "input.pointer", scope: [program] }, { permission: "input.keyboard", scope: [program] }],
  preview: [`click in ${program}`, `type into ${program}: “ok”`],
  risk: "high",
  status: "pending",
  createdAt: new Date(NOW).toISOString(),
  expiresAt: new Date(NOW + 600_000).toISOString(),
});
const REQUESTS = [asked("ar_one", "gedit"), asked("ar_two", "GNOME Terminal"), asked("ar_three", "Firefox")];
const STATUS = { ...PERSON.status, holds: [], requests: REQUESTS };

async function cockpit(size: { columns: number; rows: number }): Promise<{ service: FakeService; frame: () => string; press: (bytes: string) => Promise<void> }> {
  const service = fakeService({ ...FIXTURES, access: { status: STATUS, agents: PERSON.agents, os: PERSON.os } } as FakeResponses);
  const stdout = new FakeStdout(size.columns, size.rows);
  const stdin = new FakeStdin();
  const instance = render(<App service={service} connection={CONNECTION} screen="access" params={{}} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  mounted.push(instance.unmount);
  await settle(600);
  return {
    service,
    frame: () => plain(stdout.lastFrame()),
    press: async (bytes) => {
      stdin.write(bytes);
      await settle();
    },
  };
}

/** A click where `text` is drawn in the frame, through the process's stdin as a terminal sends it. */
async function clickOn(frame: string, text: string): Promise<{ row: number; column: number }> {
  const rows = frame.split("\n");
  const row = rows.findIndex((one) => one.includes(text));
  expect(row, `"${text}" is on screen`).toBeGreaterThanOrEqual(0);
  const column = rows[row]!.indexOf(text) + 2;
  process.stdin.emit("data", `\u001b[<0;${String(column)};${String(row + 1)}M`);
  process.stdin.emit("data", `\u001b[<0;${String(column)};${String(row + 1)}m`);
  await settle(200);
  return { row, column };
}

const revoked = (service: FakeService): string[] => service.calls.filter((one) => one.method === "deleteAccessGrantsById").map((one) => String(one.args[0]));

describe("Access's waiting requests stay in view, and r takes back what the cursor is on (W5-480)", () => {
  for (const size of [{ columns: 120, rows: 40 }, { columns: 80, rows: 24 }]) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const one = await cockpit(size);
      const before = one.frame();
      expect(before).toContain("Waiting for you · 3");
      // The second request's row, as drawn: clicked, it is chosen where it is, and nothing scrolls.
      const at = await clickOn(before, "in GNOME Terminal");
      const after = one.frame().split("\n");
      expect(after.filter((row) => row.includes("▌")).join("\n"), "the clicked request is chosen").toContain("in GNOME Terminal");
      // Where both are whole, nothing moves; where they are not (80×24), the chosen one is read whole, what it would do with it.
      if (size.rows >= 40) expect(after[at.row], "on the row it was drawn on").toMatch(/▌.*in GNOME Terminal/);
      // The requests are what is in view, never the permissions and settings under them (g3+2's "Windows").
      for (const below of ["WHAT AGENTS MAY DO", "WHAT YAM MAY CONTROL", "KNOWN PROGRAMS"]) {
        if (!before.toUpperCase().includes(below)) expect(after.join("\n").toUpperCase(), `${below} not scrolled into view`).not.toContain(below);
      }
      // r on a request says what r takes back, and takes nothing.
      await one.press("r");
      expect(one.frame()).toContain(TAKE_BACK_WHICH.slice(0, 40));
      expect(revoked(one.service)).toEqual([]);
      // The cursor moved down onto a permission with j, then r: that permission is taken back.
      const grants = (STATUS as { grants?: unknown }).grants as Array<{ id: string; scope: string[] }>;
      const chosen = (): { id: string } | undefined => {
        const row = one.frame().split("\n").find((line) => line.includes("▌")) ?? "";
        return grants.find((grant) => row.includes(grant.scope[0]!));
      };
      for (let step = 0; step < 12 && chosen() === undefined; step += 1) await one.press("j");
      const target = chosen();
      expect(target, "j reaches a permission").toBeDefined();
      await one.press("r");
      await settle(300);
      expect(revoked(one.service)).toEqual([target!.id]);
    }, 30_000);
  }
});

/*
 * W5-421 (p1d+1 on GNOME, a fresh cockpit at 111x33): a request raised by an
 * agent opens the request box below the panes (PA-11), and the box holds the
 * keyboard. A click on a permission behind it still moved pane 2's
 * highlight, and r and d did nothing and said nothing: r on the clicked
 * permission left all four as they were. Now a click behind the box moves
 * nothing, any key the box does not take says why and what does, and d,
 * Access's "deny the request", denies the request the box shows.
 */
describe("the request box open below the panes: the keys act on it, or say why not (W5-421)", () => {
  const decided = (service: FakeService): unknown[][] => service.calls.filter((one) => /^postAccessRequests/.test(one.method)).map((one) => [one.method, ...one.args]);
  it("at 111x33", async () => {
    const one = await cockpit({ columns: 111, rows: 33 });
    one.service.emit({ kind: "access.requested", request: asked("ar_four", "xterm") });
    await settle(200);
    const before = one.frame();
    expect(before).toContain("o once");
    // The marked rows, without the scrollbar, which a message row moves.
    const marked = (frame: string): string => frame.split("\n").filter((row) => row.includes("▌")).join("\n").replace(/[▓░]/g, " ");
    // A click on a row behind the box, one it does not show: nothing behind it moves, and it says why.
    const other = ["in GNOME Terminal", "in gedit", "in Firefox"].find((text) => before.includes(text) && !marked(before).includes(text));
    expect(other, "another request's row is drawn behind the box").toBeDefined();
    await clickOn(before, other!);
    expect(marked(one.frame())).toBe(marked(before));
    expect(one.frame()).toContain("The request box is open");
    // r says why it does nothing, and takes nothing back.
    await one.press("r");
    expect(one.frame()).toContain("The request box is open: answer it with o, t or n, or press esc to put it away first.");
    expect(revoked(one.service)).toEqual([]);
    // d denies the request the box shows, as n does.
    await settle(800);
    await one.press("d");
    await settle(200);
    expect(decided(one.service)).toEqual([["postAccessRequestsByIdDeny", "ar_four", { always: false }]]);
  }, 30_000);
});

/*
 * W5-429 (p1d+1 on GNOME): with requests waiting, the cursor moved onto a
 * permission under them. The window centred on it, and the request the
 * inspector shows, the one d answers, went off the top of Waiting at
 * 120x40, where every request fits with the permission. d then asked "Once,
 * or always ›" without saying what it answers, and at 80x24 the footer gave
 * its room to the cockpit's own keys and dropped "d deny the request", a key
 * that still works there.
 */
describe("a permission chosen under waiting requests: the request stays in view, d says what it answers, the footer keeps its keys (W5-429)", () => {
  /* Pane 2's text: what is drawn between its heavy borders. */
  const waitingPane = (frame: string): string =>
    frame
      .split("\n")
      .map((row) => /┃(.*?)┃/.exec(row)?.[1] ?? "")
      .join("\n");
  for (const size of [{ columns: 120, rows: 40 }, { columns: 80, rows: 24 }]) {
    it(`at ${String(size.columns)}x${String(size.rows)}`, async () => {
      const one = await cockpit(size);
      const grants = (STATUS as { grants?: unknown }).grants as Array<{ id: string; scope: string[] }>;
      const chosen = (): boolean => grants.some((grant) => (one.frame().split("\n").find((line) => line.includes("▌")) ?? "").includes(grant.scope[0]!));
      for (let step = 0; step < 12 && !chosen(); step += 1) await one.press("j");
      expect(chosen(), "j reaches a permission").toBe(true);
      const pane = waitingPane(one.frame());
      // Where every request fits with the permission, every one is drawn; where not, the last is, whole from its first row.
      if (size.rows >= 40) for (const program of ["gedit", "GNOME", "Firefox"]) expect(pane, `the request in ${program} in view`).toContain(`pointer in ${program}`);
      else expect(pane, "a request in view").toMatch(/Claude Code +asks to move and click your/);
      const footer = one.frame().split("\n").at(-1)!;
      expect(footer, "the footer keeps a and d").toMatch(/a allow.*d deny/);
      // And r, for the permission chosen, where it fits: at 80 columns it is one column over, and ? lists it.
      if (size.columns >= 120) expect(footer, "and r, for the permission chosen").toContain("r take back the permission");
      // d says which request it answers, and how: the last the cursor marked on its way down, the one kept in view (W5-1223).
      await one.press("d");
      expect(one.frame()).toContain("Deny Claude Code's request to move and click your pointer in Firefox");
    }, 30_000);
  }
});
