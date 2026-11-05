/**
 * The cockpit drawn by Ink into a fake terminal of a size, over a fake
 * service, for the tests that look at two Claude Codes with the later one
 * asking (c88: W5-945, W5-946, W5-947) and at an act that waits (W5-867).
 */
import { afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { render } from "ink";
import { fakeService, type FakeResponses } from "@svatah/yam-screens";
import { App } from "../src/app.js";
import { fixture, twoOfOneName } from "./pty/in-pty.js";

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

const settle = (ms = 60): Promise<void> => new Promise((done) => setTimeout(done, ms));
let mounted: Array<() => void> = [];
afterEach(() => {
  for (const one of mounted) one();
  mounted = [];
});

export const SIZES = [
  { columns: 80, rows: 24 },
  { columns: 111, rows: 33 },
  { columns: 120, rows: 40 },
] as const;

// eslint-disable-next-line no-control-regex
export const plain = (frame: string): string => frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");

/** The cockpit on a screen over these answers, in a terminal of this size: its last frame as text, and keys to press. */
export async function cockpit(responses: Record<string, unknown>, size: { columns: number; rows: number }, screen: "access" | "session" = "access", params: Record<string, string> = {}): Promise<{ frame: () => string; press: (bytes: string) => Promise<void>; service: ReturnType<typeof fakeService> }> {
  const service = fakeService(responses as FakeResponses);
  const stdout = new FakeStdout(size.columns, size.rows);
  const stdin = new FakeStdin();
  const instance = render(<App service={service} connection={{ url: "http://127.0.0.1:55702", project: "yam-fixtures" }} screen={screen} params={params} />, {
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
    frame: () => plain(stdout.lastFrame()),
    press: async (bytes) => {
      stdin.write(bytes);
      await settle();
    },
  };
}

/** The rows of the pane whose title is `title`, inside its borders. */
export function paneOf(frame: string, title: string): string[] {
  const lines = frame.split("\n");
  const row = lines.findIndex((line) => line.includes(title));
  if (row < 0) return [];
  const at = lines[row]!.indexOf(title);
  const left = Math.max(lines[row]!.lastIndexOf("│", at), lines[row]!.lastIndexOf("┃", at));
  const right = Math.min(...["│", "┃"].map((one) => lines[row]!.indexOf(one, at)).filter((one) => one >= 0));
  const out: string[] = [];
  for (const line of lines.slice(row)) {
    const cell = line.slice(left, right + 1);
    if (/^[└┗]/.test(cell)) break;
    out.push(cell.slice(1, -1));
  }
  return out;
}

/** Words with every run of spaces made one. */
export const words = (lines: readonly string[]): string => lines.join(" ").replace(/\s+/g, " ");

/**
 * Two Claude Codes, #1 (connected first) with an act allowed once that waits
 * for the person's hands, and #2 asking to type in TextEdit, listed first as
 * the broker may list them. The record of the ask carries what it asked, as
 * the broker writes it (surface-control's server, `asks`), unless `asks` is
 * false: a record of an older broker's, or one cut to fit.
 */
export function twoAsking(options: { asks?: boolean } = {}): Record<string, unknown> {
  const two = twoOfOneName() as { access: { status: Record<string, unknown>; agents: { agents: Array<Record<string, unknown>> } } };
  const now = Date.now();
  const asks = [{ permission: "input.keyboard", scope: ["TextEdit"] }];
  const request = { id: "ar_c2", principal: "p_claude2", agent: "a_claude2", batch: "sha256:c2", asks, preview: ["type in TextEdit"], risk: "medium", reason: { text: "fill the form", by: "agent" }, status: "pending", createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 600_000).toISOString() };
  const asked = { at: new Date(now).toISOString(), kind: "access", detail: { event: "access.requested", request: "ar_c2", agent: "p_claude2", status: "pending", ...(options.asks === false ? {} : { asks }) } };
  const agents = two.access.agents.agents;
  return {
    ...two,
    access: {
      ...two.access,
      status: { ...two.access.status, requests: [request], recent: [asked] },
      agents: { ...two.access.agents, agents: [...agents.filter((one) => String(one["id"]).endsWith("_claude2")), ...agents.filter((one) => !String(one["id"]).endsWith("_claude2"))] },
    },
  };
}

const NOW = Date.now();
/** A request of Claude Code's to click and type in gedit, asked `at` ms after the harness loaded (W5-1156, W5-1157). */
export const askedInGedit = (id: string, at: number): Record<string, unknown> => ({
  id,
  principal: "p_claude",
  agent: "a_claude",
  batch: `sha256:${id}`,
  asks: [{ permission: "input.pointer", scope: ["gedit"] }, { permission: "input.keyboard", scope: ["gedit"] }],
  preview: ["click in gedit"],
  risk: "high",
  status: "pending",
  createdAt: new Date(NOW + at).toISOString(),
  expiresAt: new Date(NOW + 600_000).toISOString(),
});
const XVFB = "This screen is a virtual one (Xvfb): it has no keyboard or mouse of its own to tell apart.";

/** Access on GNOME as g7's a2 drew it: these requests waiting, another program's input pausing agents, and the first permission naming three programs. */
export function onGnomePaused(requests: Array<Record<string, unknown>>): Record<string, unknown> {
  const person = fixture<{ status: Record<string, unknown>; agents: unknown; os: unknown }>("access-person.json");
  const grants = (person.status["grants"] as Array<Record<string, unknown>>).map((one, at) => (at === 0 ? { ...one, scope: ["gedit", "yam-test", "gnome-terminal-server"] } : one));
  const presence = [{ session: "s_display", detectable: false, reason: XVFB, lastAt: new Date(NOW).toISOString(), pausedUntil: new Date(NOW + 600_000).toISOString(), by: "another-program" }];
  return { ...fixture("fixtures-project.json"), access: { status: { ...person.status, grants, holds: [], requests, presence }, agents: person.agents, os: person.os } };
}

export { fixture, twoOfOneName };
