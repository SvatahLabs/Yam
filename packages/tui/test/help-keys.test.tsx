/**
 * The `?` help says each key once, as it works on the screen it is opened on
 * (TV-07; W2U-34, W3A-26).
 *
 * W2U-34 made the footer draw Enter once, saying what it does on the screen:
 * a screen's own Enter is read before the cockpit's. The help overlay listed
 * both — on API "Enter  open what the cursor is on" and "Enter  Send the
 * request" — so it said Enter does two things, one of them false there: on
 * API, Enter sends an HTTP request.
 */
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses } from "@svatah/yam-screens";
import { App } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCREENS = join(HERE, "..", "..", "screens", "test", "fixtures");
const FIXTURES = JSON.parse(readFileSync(join(SCREENS, "fixtures-project.json"), "utf8")) as FakeResponses;
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };
class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  constructor(readonly columns = 120, readonly rows = 40) { super(); }
  write = (frame: string): void => { this.frames.push(frame); };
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
  read = (): string | null => { const { data } = this; this.data = null; return data; };
  write = (data: string): void => { this.data = data; this.emit("readable"); this.emit("data", data); };
}
const settle = (ms = 60): Promise<void> => new Promise((done) => setTimeout(done, ms));
let mounted: Array<() => void> = [];
afterEach(() => { for (const one of mounted) one(); mounted = []; });
async function cockpit(screen: string, size = { columns: 120, rows: 40 }) {
  const service = fakeService({ ...FIXTURES });
  const stdout = new FakeStdout(size.columns, size.rows);
  const stdin = new FakeStdin();
  const instance = render(<App service={service} connection={CONNECTION} screen={screen as never} params={{}} />, {
    stdout: stdout as unknown as NodeJS.WriteStream, stdin: stdin as unknown as NodeJS.ReadStream, debug: true, exitOnCtrlC: false, patchConsole: false,
  });
  mounted.push(instance.unmount);
  await settle(150);
  return { frame: stdout.lastFrame, press: async (bytes: string) => { stdin.write(bytes); await settle(120); } };
}
// eslint-disable-next-line no-control-regex
const plain = (frame: string): string => frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/u;

describe("the help lists Enter once on every screen (W3A-26)", () => {
  for (const screen of ["api", "runs", "agents"]) {
    it(`says Enter once on ${screen}, as the screen binds it, and draws no control character`, async () => {
      const one = await cockpit(screen, { columns: 120, rows: 40 });
      await one.press("?");
      const frame = plain(one.frame());
      const lines = frame.split("\n").filter((line) => /(^|[│ ])Enter\b/.test(line));
      expect.soft(frame.split("\n").filter((line) => CONTROL.test(line)), `${screen}: a control character in the help overlay`).toEqual([]);
      const help = lines.filter((line) => /│ Enter {2}/.test(line));
      expect.soft(help.length, `${screen}: the help overlay says Enter ${help.length} times:\n${help.join("\n")}`).toBe(1);
      expect.soft(help[0] ?? "", `${screen}: Enter is not what the screen binds it to`).not.toContain("open what the cursor is on");
    });
  }
  it("says the cockpit's Enter on a screen that does not bind it", async () => {
    const one = await cockpit("flows", { columns: 120, rows: 40 });
    await one.press("?");
    const lines = plain(one.frame()).split("\n").filter((line) => /(^|[│ ])Enter\b/.test(line));
    expect(lines.length, lines.join("\n")).toBe(1);
    expect(lines[0]).toContain("open what the cursor is on");
  });
});
