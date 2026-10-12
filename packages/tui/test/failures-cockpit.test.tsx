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
 * borders on each row. A sentence wraps onto the rows under it (W2-25), so it
 * is read across them.
 */
function focusedPane(frame: string): string {
  return frame
    .split("\n")
    .map((row) => /┃(.*)┃/.exec(row)?.[1]?.trim() ?? "")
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
