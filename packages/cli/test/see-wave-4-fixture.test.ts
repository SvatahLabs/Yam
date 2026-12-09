/**
 * What wave 4 draws, as the see passes draw it (contract step 15; W4-39):
 * `packages/screens/test/fixtures/access-wave-4.json`, built here from the code
 * that says each string — the doctor's rows from `macReadiness` (against a fake
 * `osascript` that says hello as the helper does, so nothing here asks this Mac
 * anything) and `accessOsRows`, a request's lines from the decision point's
 * `previewOf` and a batch's from `batchPreview` and `batchAsks` — and held to
 * it: a change to any of those words fails here until the file is written
 * again (`UPDATE_FIXTURE=1`), and the see passes then draw the new words.
 *
 * What only a helper says (why a person's hand is not detectable) is copied
 * from the helper's source, where it is a JXA or Python string, and checked to
 * be there still.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { macReadiness } from "@svatah/yam-adapter-display";
import { drawnFindings, presenceWords } from "@svatah/yam-screens";
import { batchAsks, batchChecks, batchPreview, previewOf, type JudgedApplication } from "@svatah/yam-surface-control";
import type { InputPlan } from "@svatah/yam-surface";
import { accessOsRows, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const FIXTURE = join(ROOT, "packages", "screens", "test", "fixtures", "access-wave-4.json");
type Raw = Record<string, unknown>;
const PERSON = JSON.parse(readFileSync(join(ROOT, "packages", "screens", "test", "fixtures", "access-person.json"), "utf8")) as { status: Raw; agents: Raw; os: Raw };

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** An `osascript` that answers as the helper would with this hello, then waits for its standard input to close. */
function helperSaying(hello: Raw): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-see-4-"));
  dirs.push(dir);
  const path = join(dir, "osascript");
  writeFileSync(path, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(JSON.stringify({ hello: true, ok: true, pid: 1, ...hello }))} + "\\n");\nprocess.stdin.resume();\nprocess.stdin.on("end", () => process.exit(0));\n`);
  chmodSync(path, 0o755);
  return path;
}

const YAM = { pid: 10, executable: "/Applications/Yam.app/Contents/MacOS/Yam", name: "Yam" };
const TERMINAL = { pid: 11, executable: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", name: "Terminal" };
const HELD_BY = (who: typeof YAM) => ({ program: who.name, path: who.executable.replace(/\/Contents\/MacOS\/.*$/, ""), isYam: who === YAM });

/** macOS's rows as the doctor reads them: the accessibility adapter's, then the screen helper's (access-os-macos.test.ts). */
async function macRows(hello: Raw, who: typeof YAM): Promise<{ platform: string; rows: unknown[]; probe: Raw }> {
  const answer = await macReadiness({ osascript: helperSaying({ accessibility: true, screenRecording: true, responsible: who, ...hello }) });
  const ax = (name: string, ok: boolean, detail: string, fix?: string): SurfaceCheck => ({ adapter: "ax", name, ok, detail, ...(fix === undefined ? {} : { fix }), holder: HELD_BY(who) });
  const display = (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
  const rows = accessOsRows([ax("accessibility", true, "granted"), ax("automation", true, "System Events: granted"), ax("screen-recording", true, "granted"), ...display]);
  return { platform: "darwin", rows, probe: { present: answer.present, ...(answer.reason === undefined ? {} : { reason: answer.reason }) } };
}

/** What the macOS helper says when it cannot watch a person's hand (macos-helper.ts `watchPhysical`), and X11's (x11-helper.ts). */
const MAC_NOT_WATCHING = (holder: string): string =>
  `${holder} does not have Input Monitoring. Turn on ${holder} in System Settings \u2192 Privacy & Security \u2192 Input Monitoring.`;
const XVFB = "This screen is a virtual one, with no keyboard or mouse of its own.";
const NO_XI = "A library Yam needs to hear the keyboard and mouse is not installed. Install it from your system's packages: on Debian and Ubuntu it is libxi6.";

/** Each reason the helpers give for not watching a person's hand: macOS's for Yam and for Terminal, and X11's. */
function helperReasons(): string[] {
  const mac = readFileSync(join(ROOT, "packages", "adapter-display", "src", "drivers", "macos-helper.ts"), "utf8");
  const x11 = readFileSync(join(ROOT, "packages", "adapter-display", "src", "drivers", "x11-helper.ts"), "utf8");
  const macSaid = [...mac.matchAll(/watching: false, reason: ((?:'[^']*'|"[^"]*"|holder|\s*\+\s*)+) \}/g)].map((one) => one[1]!);
  const pythonString = (literal: string): string => JSON.parse(literal) as string;
  const suffix = /^NOT_DETECTABLE = ("[^"\n]*")$/m.exec(x11)?.[1];
  const x11Said = [...x11.matchAll(/(?:return no\(|return False, )("[^"\n]*")( \+ NOT_DETECTABLE)?/g)].map((one) => pythonString(one[1]!) + (one[2] === undefined ? "" : pythonString(suffix!)));
  expect(macSaid.length).toBeGreaterThan(0);
  expect(x11Said.length).toBeGreaterThan(0);
  return [
    ...macSaid.flatMap((expression) => ["Yam", "Terminal"].map((holder) => new Function("holder", `return ${expression};`)(holder) as string)),
    ...x11Said,
  ];
}

/** The first run of three words said twice in one sentence, if any. */
function repeated(said: string): string | undefined {
  const words = said.toLowerCase().match(/[\p{L}\d]+(?:['’][\p{L}]+)?/gu) ?? [];
  const seen = new Set<string>();
  for (let at = 0; at + 3 <= words.length; at++) {
    const run = words.slice(at, at + 3).join(" ");
    if (seen.has(run)) return run;
    seen.add(run);
  }
  return undefined;
}

const AT = "2026-09-09T18:44:56.000Z";
const quiet = (change: Raw = {}): Raw => ({ ...PERSON.status, holds: [], shares: [], recent: [], grants: [], requests: [], views: { app: true, cockpit: 0, watch: 0 }, ...change });
/** The paired agent using the whole screen, as a display session's hold names it. */
const SCREEN_HOLD = { target: "display:primary", holder: "Claude Code (MCP)", label: "the whole screen", kind: "display", adapter: "display" };

/** A request asked ahead (`access_request`), its lines the decision point's. */
function asked(id: string, asks: Array<[string, string[]]>): Raw {
  return {
    id,
    principal: "p_claude",
    agent: "a_claude",
    asks: asks.map(([permission, scope]) => ({ permission, scope })),
    batch: `sha256:${id.replace(/\W/g, "").padEnd(64, "4")}`,
    preview: asks.map(([permission, scope]) => previewOf({ permission: permission as never, target: scope.join(", ") })),
    risk: "high",
    status: "pending",
    createdAt: "2026-09-09T18:41:30.000Z",
    expiresAt: "2026-09-09T18:51:30.000Z",
  };
}

/** A batch on macOS's main display that clicks, pastes, opens Spotlight and types: what `computer_batch` asks. */
function batch(): Raw {
  const apps: JudgedApplication[] = [{ name: "TextEdit", names: ["TextEdit"], executable: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit" }];
  const plan = {
    display: "primary",
    applications: [],
    events: [
      { index: 0, type: "click", pointer: 0, needs: [] },
      { index: 1, type: "key", keys: "cmd+v", keyboard: 0, needs: ["clipboard.read"] },
      { index: 2, type: "key", keys: "cmd+space", keyboard: 0, needs: ["input.system"] },
      { index: 3, type: "type", text: "Meeting notes", keyboard: 0, needs: [] },
    ],
  } as unknown as InputPlan;
  const checks = batchChecks(plan, apps);
  return {
    id: "ar_4b01",
    principal: "p_claude",
    agent: "a_claude",
    asks: batchAsks(checks),
    batch: `sha256:${"4b01".padEnd(64, "b")}`,
    preview: batchPreview(plan, apps, []),
    risk: "high",
    status: "pending",
    createdAt: "2026-09-09T18:41:30.000Z",
    expiresAt: "2026-09-09T18:51:30.000Z",
  };
}

async function build(): Promise<Raw> {
  const ready = await macRows({ inputMonitoring: true, secureInput: false }, YAM);
  const terminal = await macRows({ inputMonitoring: true, secureInput: false }, TERMINAL);
  const noWatch = await macRows({ inputMonitoring: false, secureInput: false }, YAM);
  const secure = await macRows({ inputMonitoring: true, secureInput: true }, YAM);
  const os = (one: { platform: string; rows: unknown[] }): Raw => ({ platform: one.platform, rows: one.rows });
  const view = (status: Raw, rows: Raw, agents: Raw = PERSON.agents): Raw => ({ status, agents, os: rows });
  return {
    $comment:
      "What wave 4 draws (contract step 15; W4-39), built by packages/cli/test/see-wave-4-fixture.test.ts from the code that says it: macOS's rows from macReadiness (a fake osascript's hello) and accessOsRows, requests from previewOf, batchPreview and batchAsks; the person and agents of access-person.json. `targets` is the display adapter's entry in GET /targets on macOS, ready and held by a terminal.",
    macReady: view(quiet(), os(ready)),
    macHeldByTerminal: view(quiet(), os(terminal)),
    macNoInputMonitoring: view(quiet({ holds: [SCREEN_HOLD], presence: [{ session: "s_display", detectable: false, reason: MAC_NOT_WATCHING("Yam") }] }), os(noWatch)),
    macSecureInput: view(quiet({ holds: [SCREEN_HOLD] }), os(secure)),
    macPaused: view(quiet({ holds: [SCREEN_HOLD], presence: [{ session: "s_display", detectable: true, lastAt: "2026-09-09T18:44:59.000Z", pausedUntil: "2026-09-09T18:45:02.000Z" }] }), os(ready)),
    macStillHeld: view(
      quiet({
        holds: [SCREEN_HOLD],
        stillHeld: [{ session: "s_display", keys: ["Shift_L"], buttons: ["1"], at: AT }],
        recent: [{ at: AT, kind: "access", detail: { event: "display.held", session: "s_display", keys: ["Shift_L"], buttons: ["1"] } }],
      }),
      os(ready),
    ),
    asksWave4: view(quiet({ requests: [asked("ar_4a01", [["clipboard.read", ["display:primary"]], ["window.manage", ["TextEdit"]], ["input.system", ["display:primary"]]])] }), os(ready)),
    batchMacos: view(quiet({ requests: [batch()] }), os(ready)),
    // The same asks on a Linux desktop, GNOME's terminal named as X11 names it, while keys and a button may still be held (W4-22).
    asksWave4Held: view(
      quiet({
        holds: [{ ...SCREEN_HOLD, target: "display::99" }],
        stillHeld: [{ session: "s_display", keys: ["Shift_L", "Control_R"], buttons: ["1"], at: AT }],
        requests: [asked("ar_4a02", [["clipboard.read", ["display:primary"]], ["window.manage", ["gnome-terminal-server"]], ["input.system", ["display:primary"]]])],
      }),
      os(ready),
    ),
    x11Xvfb: view(quiet({ holds: [{ ...SCREEN_HOLD, target: "display::99" }], presence: [{ session: "s_display", detectable: false, reason: XVFB }] }), PERSON.os),
    x11NoXInput: view(quiet({ holds: [{ ...SCREEN_HOLD, target: "display::99" }], presence: [{ session: "s_display", detectable: false, reason: NO_XI }] }), PERSON.os),
    targets: {
      ready: { adapter: "display", registered: true, available: ready.probe["present"], platform: ["linux", "darwin"], prerequisites: DISPLAY_PREREQUISITES, probe: ready.probe },
      heldByTerminal: {
        adapter: "display",
        registered: true,
        available: terminal.probe["present"],
        platform: ["linux", "darwin"],
        ...(terminal.probe["reason"] === undefined ? {} : { reason: terminal.probe["reason"] }),
        prerequisites: DISPLAY_PREREQUISITES,
        probe: terminal.probe,
      },
    },
  };
}

const DISPLAY_PREREQUISITES = [
  "Linux: an X11 display",
  "Linux: the X server's XTEST and X Resource extensions, and libXRes",
  "Linux: python3 with ctypes in a system location",
  "macOS: the Yam app holding Accessibility and Screen Recording (System Settings > Privacy & Security)",
];

describe("the see passes' wave 4 states (W4-39)", () => {
  it("say what the helpers say", () => {
    const mac = readFileSync(join(ROOT, "packages", "adapter-display", "src", "drivers", "macos-helper.ts"), "utf8");
    const x11 = readFileSync(join(ROOT, "packages", "adapter-display", "src", "drivers", "x11-helper.ts"), "utf8");
    expect(mac).toContain(`reason: holder + ' does not have Input Monitoring. Turn on ' + holder + ' in System Settings \\u2192 Privacy & Security \\u2192 Input Monitoring.'`);
    expect(x11).toContain(JSON.stringify(XVFB));
    expect(x11).toContain(JSON.stringify(NO_XI));
  });

  /*
   * Every reason a helper gives for a hand it cannot hear, as Access, the
   * cockpit and `yam access watch` say it (W4-55): "Not detectable here: yam
   * does not have Input Monitoring: a person's hand is not detectable here, …"
   * drew Yam's name in lower case and said the phrase twice, and no rule
   * checks case or repetition. Read from the helpers' sources, so a reason
   * added later is held to it too.
   */
  it("say once why a person's hand is not detectable, and name Yam as Yam", () => {
    for (const reason of helperReasons()) {
      const said = presenceWords(false, reason);
      expect(said.replace(/`[^`]*`/g, ""), said).not.toMatch(/(?<![\w-])yam(?![\w-])/);
      expect(repeated(said), said).toBeUndefined();
    }
  });

  /*
   * And in a person's words (W4-60): X11's said "XInput", "libXi.so.6", "X
   * server" and "Xvfb" in Access and the cockpit, and the see passes only
   * listed them on their ledgers. A command a person may type keeps its own.
   */
  it("say why in a person's words, with no name from inside X11 or macOS", () => {
    for (const reason of helperReasons()) {
      const said = presenceWords(false, reason);
      expect(drawnFindings(said).map((one) => `${one.rule} "${one.match}"`), said).toEqual([]);
    }
  });

  /*
   * A key still held on macOS, as the helper names it (W4-62): the state
   * held "56", a bare keycode no helper sends since W4-45 named each key
   * pressed (`keyName`), so every view said "a key" where a person pressed
   * Shift. Read from the helper's names, so the state says what it says.
   */
  // Built from macReadiness against a fake `osascript`, a script with a `#!` line that Windows cannot spawn: macOS's rows, read on macOS and Linux.
  it.skipIf(process.platform === "win32")("hold a macOS key by the name the helper gives it", async () => {
    const mac = readFileSync(join(ROOT, "packages", "adapter-display", "src", "drivers", "macos-helper.ts"), "utf8");
    const names = /^var MODIFIER_NAMES = (\{[^}\n]*\});$/m.exec(mac)?.[1];
    expect(names).toBeDefined();
    const named = Object.values(new Function(`return ${names!};`)() as Record<string, string>);
    const status = ((await build())["macStillHeld"] as Raw)["status"] as Raw;
    const held = [
      ...(status["stillHeld"] as { keys: string[] }[]).flatMap((one) => one.keys),
      ...(status["recent"] as { detail: { keys?: string[] } }[]).flatMap((one) => one.detail.keys ?? []),
    ];
    expect(held.length).toBeGreaterThan(0);
    for (const key of held) expect(named, key).toContain(key);
  });

  // Built from macReadiness against a fake `osascript`, a script with a `#!` line that Windows cannot spawn: macOS's rows, read on macOS and Linux.
  it.skipIf(process.platform === "win32")("are what the code says now", async () => {
    const built = `${JSON.stringify(await build(), null, 2)}\n`;
    if (process.env["UPDATE_FIXTURE"] === "1" || !existsSync(FIXTURE)) writeFileSync(FIXTURE, built);
    expect(built).toBe(readFileSync(FIXTURE, "utf8"));
  });
});
