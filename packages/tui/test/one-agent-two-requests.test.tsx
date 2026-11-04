/**
 * Two requests from one agent, in the cockpit's Access (W5-65).
 *
 * p1's run (cockpit/10d-openbox-7-watch-after-t.png): one agent asked twice,
 * and the rows read the same once cut to the column — "generic-compu… move
 * and click your… high risk", twice. The answer box (the overlay, opened by
 * the second request as it arrived) said "it would · type into xterm: “y”"
 * while the inspector beside the list, and the row drawn as chosen, were the
 * first request: "it would · click in xterm · paste what is on your clipboard". A
 * person who read the inspector and pressed `t` in the box allowed the request
 * they had not read.
 *
 * The chosen row, the inspector and the answer box are one request: the box's,
 * from the moment it opens; and `^o` on Access opens the request chosen there.
 * Each row says what the request would do, so two rows of one agent's asks are
 * told apart by what the person is answering.
 */
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "ink";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import type { AccessState } from "@svatah/yam-screens";
import { App } from "../src/app.js";
import type { UiState } from "../src/model.js";
import { chosenRequest } from "../src/rows.js";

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
/**
 * Until a check holds, up to a deadline (W5-604). Each case waited a fixed
 * while (150 ms for the screen, 60 ms a key, 200 ms or 900 ms an event) and
 * then looked: on a loaded machine the cockpit had not drawn yet, and the case
 * failed 2 or 3 times in 8 while passing 8 of 8 alone (c52). Now each waits
 * for what it checks, and fails with the check's own words at the deadline.
 */
async function until(check: () => void, deadline = 15_000): Promise<void> {
  const end = Date.now() + deadline;
  for (;;) {
    try {
      check();
      return;
    } catch (cause) {
      if (Date.now() > end) throw cause;
    }
    await settle(20);
  }
}
let mounted: Array<() => void> = [];
afterEach(() => {
  for (const one of mounted) one();
  mounted = [];
});

const QUIET = { ...PERSON.status, requests: [], holds: [] };
/** One agent's two input batches on one terminal: the same agent, the same apps, different things done (p1's 10d). */
const FIRST = {
  id: "ar_paste",
  principal: "p_cursor",
  batch: "sha256:aa01",
  asks: [
    { permission: "input.pointer", scope: ["xterm"] },
    { permission: "input.keyboard", scope: ["xterm"] },
  ],
  preview: ["click in xterm", "paste what is on your clipboard"],
  risk: "high",
  reason: { text: "finish the form", by: "agent" },
  status: "pending",
  expiresAt: "2026-09-09T18:59:00.000Z",
};
const SECOND = { ...FIRST, id: "ar_type", batch: "sha256:bb02", preview: ["click in xterm", "type into xterm: “y”"], expiresAt: "2026-09-09T19:00:00.000Z" };

// eslint-disable-next-line no-control-regex -- the terminal's colour codes, taken out
const plain = (frame: string): string => frame.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
/** The overlay's rows: up from its keys to the border over it. */
function overlayOf(frame: string): string {
  const lines = plain(frame).split("\n");
  const keys = lines.findIndex((line) => line.includes("v view  esc"));
  if (keys < 0) return "";
  let top = keys;
  while (top > 0 && !lines[top]!.startsWith("┌")) top -= 1;
  return lines.slice(top + 1, keys + 1).join("\n");
}

async function access(size: { columns: number; rows: number }, waiting: unknown[]): Promise<{ service: FakeService; now: { requests: unknown[] }; frame: () => string; ui: () => UiState; press: (bytes: string) => Promise<void> }> {
  const now = { ...QUIET, requests: waiting };
  const service = fakeService({ ...FIXTURES, access: { status: now, agents: PERSON.agents, os: PERSON.os } as unknown as FakeResponses["access"] });
  const stdout = new FakeStdout(size.columns, size.rows);
  const stdin = new FakeStdin();
  let seen: UiState | undefined;
  const instance = render(<App service={service} connection={CONNECTION} screen="access" params={{}} onState={(ui) => (seen = ui)} />, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  });
  mounted.push(instance.unmount);
  // Loaded and drawn: the screen's state given, and its Waiting for you pane on the terminal.
  await until(() => {
    expect(seen?.state.screen).toBe("access");
    expect(plain(stdout.frames[stdout.frames.length - 1] ?? "")).toContain("Waiting for you");
    if (waiting.length > 0) expect(chosenRequest(seen!.state as AccessState, seen!.params)?.id).toBeDefined();
  });
  return {
    service,
    now,
    frame: () => stdout.frames[stdout.frames.length - 1] ?? "",
    ui: () => seen!,
    press: async (bytes) => {
      stdin.write(bytes);
      await settle();
    },
  };
}

/** The request the screen behind the box has chosen: its inspector's and its marked row's. */
const chosen = (ui: UiState): string | undefined => chosenRequest(ui.state as AccessState, ui.params)?.id;

for (const size of [
  { columns: 80, rows: 24 },
  { columns: 120, rows: 40 },
]) {
  describe(`the chosen row, the inspector and the answer box are one request, at ${String(size.columns)}x${String(size.rows)} (W5-65)`, () => {
    it("a second request arriving opens the box on it, and Access chooses it too", async () => {
      const one = await access(size, [FIRST]);
      expect(chosen(one.ui())).toBe("ar_paste");
      one.now.requests = [FIRST, SECOND];
      one.service.emit({ kind: "access.requested", request: SECOND });
      await until(() => {
        expect(overlayOf(one.frame())).toContain("type into xterm");
        expect(chosen(one.ui()), "the inspector and the chosen row stayed on the first request under the second's answer box").toBe("ar_type");
      });
    });

    it("^o on Access opens the request chosen there, not the first that waits", async () => {
      const one = await access(size, [FIRST, SECOND]);
      // Choose the second row (Enter on it), as a person does to read it in the inspector.
      const lines = one.ui();
      expect(chosen(lines)).toBe("ar_paste");
      for (let step = 0; step < 6 && chosen(one.ui()) !== "ar_type"; step += 1) {
        await one.press("j");
        await one.press("\r");
        await until(() => expect(chosen(one.ui())).toBe("ar_type"), 2_000).catch(() => undefined);
      }
      expect(chosen(one.ui())).toBe("ar_type");
      await one.press("\u000f");
      await until(() => expect(overlayOf(one.frame()), "^o opened the first request over the second, chosen").toContain("type into xterm"));
      const box = overlayOf(one.frame());
      expect(box).not.toContain("paste what is on your clipboard");
      expect(chosen(one.ui())).toBe("ar_type");
    });

    it("`n` in the box answers the request the screen shows as chosen", async () => {
      const one = await access(size, [FIRST]);
      one.now.requests = [FIRST, SECOND];
      one.service.emit({ kind: "access.requested", request: SECOND });
      // The box open on the second, chosen, before `n` is pressed in it.
      await until(() => {
        expect(overlayOf(one.frame())).toContain("type into xterm");
        expect(chosen(one.ui())).toBe("ar_type");
      });
      // Past the box's guard, from when it was drawn: a key within 750 ms of a request arriving is no answer to it (app.tsx).
      await settle(800);
      await one.press("n");
      const denied = (): string[] => one.service.calls.filter((call) => /^postAccessRequests/.test(call.method)).map((call) => JSON.stringify(call.args));
      await until(() => expect(denied().join("\n")).toContain("ar_type"));
      expect(denied().join("\n")).not.toContain("ar_paste");
    });
  });
}

const squash = (text: string): string => text.replace(/[\s▓░↪▌]+/g, "");
/** A pane's rows, inside its border, from the row its title is on. */
function paneOf(frame: string, title: string): string[] {
  const lines = plain(frame).split("\n");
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
for (const size of [
  { columns: 80, rows: 24 },
  { columns: 120, rows: 40 },
]) {
  describe(`one agent's two requests read apart in Waiting for you, at ${String(size.columns)}x${String(size.rows)} (W5-65)`, () => {
    it("each row says what its batch would do, so the two rows are not the same words", async () => {
      const one = await access(size, [FIRST, SECOND]);
      const { paneModel } = await import("../src/rows.js");
      const lines = paneModel(one.ui().state, undefined, one.ui().params).main.lines;
      const said = (id: string): string => lines.filter((line) => line.key.endsWith(`\u0000${id}`)).map((line) => line.cells.map((cell) => cell.text).join(" ")).join(" / ");
      expect(said("ar_paste")).toContain("it would click in xterm; paste what is on your clipboard");
      expect(said("ar_type")).toContain("it would click in xterm; type into xterm: “y”");
      expect(said("ar_paste")).not.toBe(said("ar_type"));
      // Drawn in panel 2: the first whole; the second whole where the pane has the rows (at 80x24 it is six rows tall, and the list scrolls).
      const pane = squash(paneOf(one.frame(), "2 Waiting for you").join("\n"));
      expect(pane).toContain(squash("it would click in xterm; paste what is on your clipboard"));
      expect(pane).toContain(squash(size.rows >= 40 ? "it would click in xterm; type into xterm: “y”" : "it would click in xterm;"));
    });
  });
}
