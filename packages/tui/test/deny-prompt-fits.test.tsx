/**
 * W5-1321: at a true 80x24 (vg shots/M-80-d-term.png, macOS Terminal under
 * script(1)), d's deny prompt made the frame one line too tall: the header
 * scrolled out of the terminal and the tab row ended with a stray "›24". The
 * prompt's line, "Deny Claude Code's request to start bash -c npm run build:
 * once, or always  ›  esc cancels", is wider than 80 columns and took two
 * rows, while the body was given room as if it took one.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { App } from "../src/app.js";
import { twoOfOneName } from "./pty/in-pty.js";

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
): Promise<{ service: FakeService; frame: () => string; press: (bytes: string) => Promise<void> }> {
  const service = fakeService({ ...FIXTURES, ...(access !== undefined ? { access } : status === undefined ? {} : { access: { status, agents: PERSON.agents, os: PERSON.os } }) });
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


describe("d's deny prompt keeps the frame to the terminal (W5-1321)", () => {
  for (const size of [{ columns: 80, rows: 24 }, { columns: 60, rows: 16 }, { columns: 120, rows: 40 }]) {
    it(`at ${String(size.columns)}x${String(size.rows)}, the header stays on the first row`, async () => {
      const one = await cockpit("access", PERSON.status, size);
      await one.press("d");
      const lines = one.frame().split("\n");
      expect(lines.join("\n")).toContain("Deny Claude Code's request");
      expect(lines.length).toBeLessThanOrEqual(size.rows);
      expect(lines[0], lines.join("\n")).toMatch(/^ yam Access/);
      expect(lines[0], lines.join("\n")).toContain(`${String(size.columns)}×${String(size.rows)}`);
    });
  }
});
