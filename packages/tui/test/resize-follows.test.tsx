/**
 * The cockpit draws at its terminal's new size when the terminal changes size (W5-702).
 *
 * On the macOS guest the cockpit started at 171x47 and kept drawing at that
 * width after its window became 113x32 (the font went up). It ran under
 * script(1), and a probe in a pseudo-terminal (R/c68/w702) showed why: a
 * program run directly in the terminal is told of the new size (Node's
 * stdout emits `resize`, 113x32), and the same program under macOS's
 * script(1) is not (it stays at 171x47). The cockpit follows `resize`; this
 * holds it to that, so a rig that runs it under script(1) is the thing to fix.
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
const FIXTURES = JSON.parse(readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

class SizedStdout extends EventEmitter {
  readonly frames: string[] = [];
  constructor(
    public columns: number,
    public rows: number,
  ) {
    super();
  }
  write = (frame: string): void => {
    this.frames.push(frame);
  };
  lastFrame = (): string => this.frames[this.frames.length - 1] ?? "";
}
class QuietStdin extends EventEmitter {
  isTTY = true;
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  read = (): string | null => null;
}

const settle = (ms = 120): Promise<void> => new Promise((done) => setTimeout(done, ms));
// eslint-disable-next-line no-control-regex
const plain = (frame: string): string[] => frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/gu, "").split("\n");
let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

describe("the cockpit follows its terminal's size (W5-702)", () => {
  it("draws at 113x32 once a 171x47 terminal says it is 113x32", async () => {
    const stdout = new SizedStdout(171, 47);
    const instance = render(<App service={fakeService(FIXTURES)} connection={{ url: "http://127.0.0.1:55702", project: "yam-fixtures" }} screen="session" params={{ mode: "record" }} />, {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: new QuietStdin() as unknown as NodeJS.ReadStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    });
    unmount = instance.unmount;
    await settle();
    expect(stdout.lastFrame()).toContain("171×47");

    stdout.columns = 113;
    stdout.rows = 32;
    stdout.emit("resize");
    await settle();
    const lines = plain(stdout.lastFrame());
    expect(lines.join("\n")).toContain("113×32");
    expect(Math.max(...lines.map((line) => [...line].length)), "a line drawn wider than the terminal").toBeLessThanOrEqual(113);
    expect(lines.length, "more rows than the terminal has").toBeLessThanOrEqual(32);
  });
});
