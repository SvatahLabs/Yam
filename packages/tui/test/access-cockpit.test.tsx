/**
 * The cockpit's access (PA-09, PA-10, PA-11, computer-control design §16.3;
 * CA-U05).
 *
 * A request raised elsewhere appears with no key pressed, over whatever screen
 * is showing; nothing is answered in its first moment; decision keys are a
 * person's; `^x` stops from anywhere; the chip is on the status line of every
 * screen. Read from the frames a person sees and from what reached the service.
 */
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { App } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const PERSON = JSON.parse(readFileSync(join(SCREENS, "access-person.json"), "utf8")) as { status: Record<string, unknown>; agents: unknown; os: unknown };
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };

class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  readonly columns = 120;
  readonly rows = 40;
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

/** The cockpit on a screen, over a service whose access answers are `status` — or `access`, every answer given. */
async function cockpit(
  screen: "session" | "flows" | "access",
  status: Record<string, unknown> | undefined,
  access?: FakeResponses["access"],
): Promise<{ service: FakeService; frame: () => string; press: (bytes: string) => Promise<void> }> {
  const service = fakeService({ ...FIXTURES, ...(access !== undefined ? { access } : status === undefined ? {} : { access: { status, agents: PERSON.agents, os: PERSON.os } }) });
  const stdout = new FakeStdout();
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
const REQUEST = {
  id: "ar_new",
  principal: "p_cursor",
  asks: [{ permission: "program.start", scope: ["bash"] }],
  preview: ["start bash"],
  risk: "high",
  reason: { text: "look around", by: "agent" },
  status: "pending",
  expiresAt: "2026-09-09T18:59:00.000Z",
};
const decisions = (service: FakeService): unknown[][] =>
  service.calls.filter((one) => /^post(AccessRequests|AccessStop)/.test(one.method)).map((one) => [one.method, ...one.args]);

describe("the cockpit's access (CA-U05)", () => {
  it("draws a request raised elsewhere with no key pressed, over the screen that is showing", async () => {
    const one = await cockpit("flows", QUIET);
    expect(one.frame()).not.toContain("Request ·");
    one.service.emit({ kind: "access.requested", request: REQUEST });
    await settle(120);
    expect(one.frame()).toContain("Request · cursor (MCP)");
    expect(one.frame()).toContain("wants to start bash");
    expect(one.frame()).toContain("allowing it allows everything you can do");
    expect(one.frame()).toContain("o once  t until it disconnects  n deny");
    // And on the status line, the chip.
    expect(one.frame().split("\n")[0]).toContain("1 request waiting · ^o");
  });

  it("answers nothing with a key that came as the request arrived, and answers it after", async () => {
    const one = await cockpit("session", QUIET);
    one.service.emit({ kind: "access.requested", request: REQUEST });
    await settle(30);
    await one.press("o");
    expect(decisions(one.service)).toEqual([]);
    expect(one.frame()).toContain("press it again to answer");
    await settle(800);
    await one.press("o");
    expect(decisions(one.service)).toEqual([["postAccessRequestsByIdApprove", "ar_new", { until: "once" }]]);
  });

  /* Shown failing by mutation: with the channel check removed, `o` approved for a view that is not a person's. */
  it("takes decision keys only on a person channel", async () => {
    const one = await cockpit("session", { ...QUIET, you: { kind: "unattributed", label: "Unattributed command line" } });
    one.service.emit({ kind: "access.requested", request: REQUEST });
    await settle(900);
    expect(one.frame()).toContain("not a person's");
    await one.press("o");
    await one.press("t");
    await one.press("n");
    expect(decisions(one.service)).toEqual([]);
  });

  it("stops every agent on ^x, from any screen, with an overlay open or not", async () => {
    const one = await cockpit("flows", QUIET);
    one.service.emit({ kind: "access.requested", request: REQUEST });
    await settle(120);
    await one.press(String.fromCharCode(24));
    expect(decisions(one.service)).toEqual([["postAccessStop", {}]]);
  });

  it("puts the chip on the status line of every screen", async () => {
    for (const screen of ["session", "flows", "access"] as const) {
      const one = await cockpit(screen, { ...QUIET, holds: [{ target: "app:TextEdit", holder: "Claude Code (MCP)" }] });
      expect(one.frame().split("\n")[0], screen).toContain("Claude Code (MCP) controlling app:TextEdit · ^x stop");
    }
  });

  /*
   * W2-13: a request named its asker by label alone, and a client that gives a
   * paired agent's name has that agent's label. The request carries the paired
   * record when its asker is one; one that does not is marked where its name is.
   */
  it("marks a request from a client that is not paired, by the record a request carries (W2-13)", async () => {
    const unpaired = await cockpit("session", QUIET);
    unpaired.service.emit({ kind: "access.requested", request: REQUEST });
    await settle(120);
    expect(unpaired.frame()).toContain("Request · cursor (MCP)");
    expect(unpaired.frame()).toContain("not paired — this is the name it gives itself");
    const own = await cockpit("session", QUIET);
    own.service.emit({ kind: "access.requested", request: { ...REQUEST, id: "ar_own", principal: "p_claude", agent: "a_claude" } });
    await settle(120);
    expect(own.frame()).toContain("Request · Claude Code (MCP)");
    expect(own.frame()).not.toContain("not paired");
    // And on the Access screen, beside its name in the inspector.
    const { paneModel } = await import("../src/rows.js");
    const { screenById } = await import("@svatah/yam-screens");
    const state = await screenById("access").load(fakeService({ access: { status: { ...QUIET, requests: [REQUEST] }, agents: PERSON.agents, os: PERSON.os } }));
    const said = paneModel(state).inspector.lines.map((line) => line.cells.map((cell) => cell.text).join(" "));
    expect(said[0]).toContain("cursor (MCP)");
    expect(said).toContain(" not paired — this is the name it gives itself");
  });

  /*
   * W2-26: a broker or a service that did not answer drew every zero state —
   * "No agent is connected", "Nothing has been decided yet", and on ^o
   * "Nothing is waiting for you" — while requests might be waiting.
   */
  it("says the broker or its service could not be reached where it would say there is nothing (W2-26)", async () => {
    const unreachable = new TypeError("fetch failed");
    const one = await cockpit("access", undefined, { status: unreachable, agents: unreachable, os: unreachable });
    for (const nothing of ["No agent is connected", "No agent may do anything", "Nothing has been decided yet", "0 agents · 0 requests"]) {
      expect(one.frame(), nothing).not.toContain(nothing);
    }
    expect(one.frame()).toContain("could not reach the broker");
    await one.press(String.fromCharCode(15));
    expect(one.frame()).not.toContain("Nothing is waiting for you");
    expect(one.frame()).toContain("could not reach the broker");
  });
});

describe("the cockpit's OS permissions (PA-12, CA-U06)", () => {
  it("shows each permission, its state and who holds it, when nothing is waiting", async () => {
    const { paneModel } = await import("../src/rows.js");
    const { screenById } = await import("@svatah/yam-screens");
    const terminal = { program: "Terminal", isYam: false };
    const rows = (PERSON.os as { rows: Array<Record<string, unknown>> }).rows.map((one, at) => (at === 1 ? { ...one, holder: terminal } : one));
    const status = { ...PERSON.status, requests: [] };
    const state = await screenById("access").load(fakeService({ access: { status, agents: PERSON.agents, os: { ...(PERSON.os as object), rows } } }));
    const lines = paneModel(state).inspector.lines.map((line) => line.cells.map((cell) => ("text" in cell ? cell.text : "")).join(" "));
    expect(lines).toContain("Accessibility granted, Yam");
    expect(lines).toContain("Screen Recording denied, Terminal (not Yam)");
  });

  /* W2-27: the cockpit drew no OS zero state; with no rows, the section was simply not there. */
  it("says why there are none to show, where they would be (W2-27)", async () => {
    const { paneModel } = await import("../src/rows.js");
    const { screenById } = await import("@svatah/yam-screens");
    for (const access of [
      { status: { you: { kind: "unattributed", label: "Unattributed service" } } },
      { status: { ...PERSON.status, requests: [] }, agents: PERSON.agents, os: { rows: [], platform: "freebsd", measuredAt: "2026-09-09T18:41:00.000Z", note: "This operating system has no permission for Yam to ask for." } },
    ]) {
      const state = (await screenById("access").load(fakeService({ access }))) as { osNote?: string };
      const said = paneModel(state as never).inspector.lines.map((line) => line.cells.map((cell) => cell.text).join(" ")).join(" ");
      expect(state.osNote).toBeDefined();
      expect(said).toContain(state.osNote);
    }
  });
});
