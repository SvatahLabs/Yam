/**
 * What the cockpit says when something fails (EX-05; the wave 2U
 * verification): the failure catalogue's sentence and the command that fixes
 * it, never the system's own words — a terminal has no *Details* to hold them.
 *
 * The cockpit over the fake service, as `access-cockpit.test.tsx` renders it:
 * Ink into a fake terminal of a stated size, the frame read back as text.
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
const REAL = JSON.parse(readFileSync(join(SCREENS, "real-failures.json"), "utf8")) as Record<string, { code: string; said: string }>;
const CONNECTION = { url: "http://127.0.0.1:55702", project: "yam-fixtures" };
const COLOUR = new RegExp(String.fromCharCode(27) + "\\[[0-9;]*m", "g");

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
  lastFrame = (): string => (this.frames[this.frames.length - 1] ?? "").replace(COLOUR, "");
}
class FakeStdin extends EventEmitter {
  isTTY = true;
  setEncoding(): void {}
  setRawMode(): void {}
  resume(): void {}
  pause(): void {}
  ref(): void {}
  unref(): void {}
  read = (): string | null => null;
}

const settle = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
let mounted: Array<() => void> = [];
afterEach(() => {
  for (const one of mounted) one();
  mounted = [];
});

/** The cockpit on `screen`, as a terminal of `columns` × `rows` shows it once it has loaded. */
async function frame(responses: FakeResponses, screen: "session" | "flows", params: Record<string, string> = {}, columns = 160, rows = 40): Promise<string> {
  const stdout = new FakeStdout(columns, rows);
  const instance = render(<App service={fakeService(responses)} connection={CONNECTION} screen={screen} params={params} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: new FakeStdin() as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  mounted.push(instance.unmount);
  await settle(500);
  return stdout.lastFrame();
}

/**
 * The focused pane's text, its rows joined: what lies between its heavy
 * borders on each row, without the cursor's bar. A sentence wraps onto the
 * rows under it (W2-25), so it is read across them.
 */
function focusedPane(frame: string): string {
  return frame
    .split("\n")
    .map((row) => (/┃(.*)┃/.exec(row)?.[1] ?? "").replace(/▌/g, "").trim())
    .filter((one) => one !== "")
    .join(" ")
    .replace(/\s+/g, " ");
}

const refused = (code: string, message: string): unknown => ({ schemaVersion: "1.0", requestId: "req_tui", status: "failed", error: { code, message, retryable: false } });
const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_tui", status: "succeeded", result });
const SESSION = { sessionId: "s_2b3c4d5e6f7a", adapter: "ax", kind: "native", status: "ready", mode: "attach", label: "TextEdit", createdAt: "2026-09-09T18:40:00.000Z", lastActivity: "2026-09-09T18:44:00.000Z" };

/*
 * Session's footer, under the session list (W2U-56): it drew the broker's
 * message and the state's next action — "The accessibility bridge did not
 * finish reading the window of "TextEdit" within 8000 ms: … (LLD §7.5) …
 * Inspect the current state …" — in one row, cut at the pane's edge. It now
 * says the catalogue's sentence, and the command when there is one, wrapped
 * onto as many rows as it needs.
 */
describe("the cockpit's Session footer says what happened in words (W2U-56)", () => {
  it("a window too big to read in time: the sentence, not the bridge's report", async () => {
    const budget = REAL["axBudget"]!;
    const shown = await frame(
      { ...FIXTURES, surface: { sessions: ok({ sessions: [SESSION] }), capabilities: ok({ adapter: "ax", kind: "native", capabilities: {} }), snapshot: refused(budget.code, budget.said) } },
      "session",
      { selected: SESSION.sessionId, mode: "do" },
    );
    expect(shown).not.toContain("accessibility bridge");
    expect(shown).not.toContain("LLD");
    expect(focusedPane(shown)).toContain('"TextEdit" has more in its window than Yam could read in time. Close what you do not need in it, then try again.');
  });

  it("a target an agent holds: who has it, and the command that takes it", async () => {
    const shown = await frame(
      {
        ...FIXTURES,
        surface: {
          sessions: ok({ sessions: [{ ...SESSION, adapter: "playwright", kind: "web", label: "http://127.0.0.1:4173/checkout", controller: "Claude Code (MCP)" }] }),
          capabilities: ok({ adapter: "playwright", kind: "web", capabilities: {} }),
          snapshot: ok({ nodes: [] }),
        },
      },
      "session",
      { selected: SESSION.sessionId, mode: "do" },
      200,
      40,
    );
    expect(shown).not.toContain("holds this target");
    // Whole, the command too: a one-row footer cut it at "To fix it:…".
    expect(focusedPane(shown)).toContain('"Claude Code (MCP)" is using this right now, so Yam did not act on it. Wait for it to finish, or take control. To fix it: yam surface control --session <id> --take');
  });
});

/*
 * A screen that did not load says what failed, and the status line does not
 * say "live" (EX-05; the wave 2U verification, W2U-59). With its service
 * stopped the real `yam ui` drew "Nothing connected yet", "no session open",
 * "no flow files · run `yam init`" and "live" (real-K-C4); with a
 * yam.config.yaml that is not valid YAML, the same empty Flows (real-K-U5).
 * The panes drew the screen's fallback rows, because only Access drew a load
 * that failed, and the stream was "live" the moment `subscribe` returned.
 */
describe("a screen that did not load says what failed, and is not live (W2U-59)", () => {
  /**
   * A service that has stopped: every call fails as Node's fetch does when
   * nothing answers, and its event stream fails to open as the SDK reports
   * it, through `onError`.
   */
  const stopped = (): FakeResponses & object =>
    new Proxy(fakeService(FIXTURES), {
      get(target, name, receiver) {
        const value = Reflect.get(target, name, receiver) as unknown;
        if (name === "subscribe") {
          return (_listener: unknown, options?: { onError?: (error: Error) => void }) => {
            setTimeout(() => options?.onError?.(new TypeError("fetch failed")), 0);
            return () => undefined;
          };
        }
        if (typeof value !== "function" || name === "emit") return value;
        return async () => {
          throw new TypeError("fetch failed");
        };
      },
    }) as unknown as FakeResponses & object;

  /** The cockpit over `service` as it is, rather than over recorded answers. */
  async function over(service: object, screen: "session" | "flows", columns = 160, rows = 40): Promise<string> {
    const stdout = new FakeStdout(columns, rows);
    const instance = render(<App service={service as never} connection={CONNECTION} screen={screen} params={{}} />, {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: new FakeStdin() as unknown as NodeJS.ReadStream,
      debug: true,
      exitOnCtrlC: false,
      patchConsole: false,
    });
    mounted.push(instance.unmount);
    await settle(500);
    return stdout.lastFrame();
  }

  for (const [screen, zero] of [
    ["session", /Nothing connected yet|no session open/],
    ["flows", /no flow files|0 files · 0 stories/],
  ] as const) {
    it(`${screen}, with its service stopped: Yam's service has stopped, with the command, and no zero state, and not live`, async () => {
      const shown = await over(stopped(), screen);
      expect(shown).not.toMatch(zero);
      expect(shown.split("\n")[0]).not.toMatch(/\blive\b/);
      expect(focusedPane(shown)).toContain("Yam's service has stopped, so nothing new can be shown. To fix it: yam ui");
    });
  }

  it("Flows over a yam.config.yaml that is not valid YAML: which line, and no empty Flows", async () => {
    const service = fakeService(FIXTURES);
    // What the cockpit's client throws for the real service's answer (the check's real-R8c).
    const body = '{"statusCode":500,"code":"BLOCK_AS_IMPLICIT_KEY","error":"Internal Server Error","message":"Nested mappings are not allowed in compact mappings at line 1, column 10:\\n\\nproject: x\\n         ^\\n"}';
    service.getProject = async () => {
      throw Object.assign(new Error(`/project answered 500: ${body}`), { name: "ServiceError", status: 500, path: "/project", body });
    };
    const shown = await over(service, "flows");
    expect(shown).not.toMatch(/no flow files|0 files · 0 stories/);
    expect(focusedPane(shown)).toContain("A file in this project is not valid YAML: line 1, column 10. Fix it there, then try again.");
    expect(shown).not.toMatch(/BLOCK_AS|statusCode|answered 500/);
  });
});
