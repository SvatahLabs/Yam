/**
 * A hint only where its key does something (W5-161).
 *
 * With nothing in the project, the hint bars offered keys that changed
 * nothing: Runs "Enter open run" and "h heal the selected run", Run "r run the
 * same thing again" and "h heal this run", Heal "h heal the selected run",
 * Agents "Enter open run", Bindings "v dry-resolve every binding". And where
 * there was a run, `h` on Runs, Heal and Run (opened without naming one) said
 * "No run is selected." over the run drawn as chosen; on Flows, "h heal the
 * last run" said the same whatever had run. W5-158 fixed Access's footer the
 * same way. Drawn at 240 columns, where the footer has room for every key.
 */
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type FakeService, type ScreenId } from "@svatah/yam-screens";
import { App } from "../src/app.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(
  readFileSync(join(HERE, "..", "..", "screens", "test", "fixtures", "fixtures-project.json"), "utf8"),
) as FakeResponses;
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };

class FakeStdout extends EventEmitter {
  readonly frames: string[] = [];
  readonly columns = 240;
  readonly rows = 50;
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

// eslint-disable-next-line no-control-regex -- the escapes a terminal frame carries are what it strips
const plain = (frame: string): string => frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");

async function cockpit(
  screen: ScreenId,
  responses: FakeResponses,
): Promise<{ service: FakeService; frame: () => string; footer: () => string; press: (bytes: string) => Promise<void> }> {
  const service = fakeService(responses);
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
  const frame = (): string => plain(stdout.lastFrame());
  return {
    service,
    frame,
    footer: () => frame().replace(/\n$/, "").split("\n").at(-1) ?? "",
    press: async (bytes) => {
      stdin.write(bytes);
      await settle(120);
    },
  };
}

/** What each screen's footer offered over an empty project, and offers over one with runs and bindings. */
const OFFERED: ReadonlyArray<{ screen: ScreenId; hints: readonly string[] }> = [
  { screen: "runs", hints: ["Enter open run", "h heal the selected run"] },
  { screen: "run", hints: ["r run the same thing again", "h heal this run"] },
  { screen: "heal", hints: ["h heal the selected run"] },
  { screen: "agents", hints: ["Enter open run"] },
  { screen: "bindings", hints: ["v dry-resolve every binding"] },
];

/** The fixture project has no invocations: Agents' Enter needs one of a run to open. */
const INVOKED: FakeResponses = {
  ...FIXTURES,
  tools: {
    tools: { tools: [], refused: [] },
    invocations: [{ at: "2026-09-09T18:00:00.000Z", tool: "checkout", invoker: { kind: "agent", id: "p_cursor" }, runId: "comp", status: "passed" }],
  },
} as FakeResponses;

describe("a screen offers a key only where it does something (W5-161)", () => {
  for (const { screen, hints } of OFFERED) {
    it(`${screen}: not over an empty project, and still in the help`, async () => {
      const one = await cockpit(screen, {});
      for (const hint of hints) expect(one.footer()).not.toContain(hint);
      await one.press("?");
      for (const hint of hints) {
        const label = hint.replace(/^\S+ /, "");
        expect(one.frame().toLowerCase()).toContain(label.replace("open run", "open the").toLowerCase());
      }
    });

    it(`${screen}: over the fixture project`, async () => {
      const one = await cockpit(screen, screen === "agents" ? INVOKED : FIXTURES);
      for (const hint of hints) expect(one.footer()).toContain(hint);
    });
  }

  for (const screen of ["runs", "heal", "run", "flows"] as const) {
    it(`h on ${screen} heals the run the screen shows, without Enter first`, async () => {
      const one = await cockpit(screen, FIXTURES);
      expect(one.footer()).toMatch(/h heal the (selected|last) run|h heal this run/);
      await one.press("h");
      expect(one.frame()).not.toContain("No run is selected.");
      const healed = one.service.calls.filter((call) => call.method === "postHeal");
      expect(healed).toHaveLength(1);
      expect((healed[0]?.args[0] as { runId?: unknown } | undefined)?.runId).toEqual(expect.any(String));
    });
  }
});
