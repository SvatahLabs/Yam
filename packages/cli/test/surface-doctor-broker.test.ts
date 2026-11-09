/**
 * The doctor and Access, against one broker (W5-72; CA-U06).
 *
 * In the macOS guest a person's Terminal ran `yam surface doctor --adapter
 * display` against the broker the Yam app had started. Access, which reads
 * that broker's rows, said Accessibility and Screen Recording were "allowed,
 * for Yam"; the doctor, which measured its own process, said FAIL on
 * display/reachable and display/holder: "macOS holds Terminal to the
 * permissions below, not Yam … so Yam refuses computer control here". It is
 * the broker that points, types and sees the screen for every agent and
 * command run from that Terminal, and macOS held Yam to it: the doctor was
 * the one that was wrong. Where a broker serves, the doctor's macOS rows are
 * that broker's, Access's own; this terminal's holder is said beside them.
 *
 * And its lines broke mid-word at the terminal's edge ("Ya" / "m refuses"):
 * each line is wrapped on word boundaries at the terminal's width.
 */
import { describe, expect, it } from "vitest";
import { accessOsRows, asTheBrokerSees, doctorLines, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const TERMINAL = { program: "Terminal", path: "/System/Applications/Utilities/Terminal.app", isYam: false };
const YAM_TEST = { program: "Yam Test", path: "/Users/lume/Applications/Yam Test.app", isYam: true };

const REFUSED =
  "macOS holds Terminal to the permissions below, not Yam: its permissions would let every program it starts point, type and see the screen, so Yam refuses computer control here.";

/** What the doctor measured in a person's Terminal, as the guest printed it. */
const here: SurfaceCheck[] = [
  { adapter: "-", name: "platform", ok: true, detail: "darwin arm64, Node v22.23.2" },
  { adapter: "display", name: "reachable", ok: false, detail: REFUSED, fix: "Driven here against macOS 26, with the Yam app holding Accessibility and Screen Recording." },
  { adapter: "display", name: "holder", ok: false, detail: REFUSED, fix: "Open the Yam app and use computer control from it; with no session open, Access offers to bring this copy of Yam under the app (yam access adopt-broker).", holder: TERMINAL },
  { adapter: "display", name: "input-monitoring", ok: true, state: "off", detail: "Terminal does not have Input Monitoring: a person's hand is not detectable here, and does not pause an agent. Optional.", holder: TERMINAL },
  { adapter: "display", name: "secure-input", ok: true, detail: "Secure Event Input is off", holder: TERMINAL },
  { adapter: "display", name: "capture-confirmed", ok: true, state: "not yet", detail: "macOS may ask once whether Terminal may capture the screen, the first time Yam does; the question takes the keys and clicks under it until it is answered.", holder: TERMINAL },
];

/** The same rows measured in the broker the Yam app started, as Access reads them. */
const inBroker: SurfaceCheck[] = [
  { adapter: "ax", name: "accessibility", ok: true, detail: "granted", holder: YAM_TEST },
  { adapter: "ax", name: "screen-recording", ok: true, detail: "granted", holder: YAM_TEST },
  { adapter: "display", name: "holder", ok: true, detail: "macOS holds Yam Test to the permissions below, and it is Yam", holder: YAM_TEST },
  { adapter: "display", name: "input-monitoring", ok: true, detail: "Yam Test may watch the keyboard and mouse, so a person's hand can pause an agent", holder: YAM_TEST },
  { adapter: "display", name: "secure-input", ok: true, detail: "Secure Event Input is off", holder: YAM_TEST },
];
const broker = { rows: accessOsRows(inBroker), startedBy: "the Yam app", pid: 2490 };

describe("the doctor measures where computer control runs (W5-72)", () => {
  it("says what Access says, row for row, where a broker the app started serves", () => {
    const seen = asTheBrokerSees(here, broker);
    const of = (name: string): SurfaceCheck | undefined => seen.find((one) => one.adapter === "display" && one.name === name);
    expect(of("holder")).toMatchObject({ ok: true, holder: YAM_TEST, detail: "macOS holds Yam Test to the permissions below, and it is Yam" });
    expect(of("reachable")?.ok).toBe(true);
    expect(of("input-monitoring")).toMatchObject({ ok: true, holder: YAM_TEST });
    // Row for row: what Access draws from the broker, the doctor's rows say.
    const doctorRows = accessOsRows(seen).map((one) => [one.check, one.state, one.holder?.program, one.holder?.isYam]);
    for (const row of broker.rows.filter((one) => one.check.startsWith("display/"))) expect(doctorRows).toContainEqual([row.check, row.state, row.holder?.program, row.holder?.isYam]);
    // Nothing fails, so the command exits 0, as Access lets computer control run.
    expect(seen.filter((one) => !one.ok)).toEqual([]);
  });

  it("names the broker it measured, and this terminal's own holder, in plain words", () => {
    const seen = asTheBrokerSees(here, broker);
    const reachable = seen.find((one) => one.adapter === "display" && one.name === "reachable")!;
    expect(reachable.detail).toContain("the broker the Yam app started");
    expect(reachable.detail).toContain("Terminal");
    // Only that sentence names this terminal: every other row is the broker's.
    expect(seen.filter((one) => one !== reachable && one.holder !== undefined && JSON.stringify(one).includes("Terminal"))).toEqual([]);
  });

  // But the capture question, where that holder is refused: Yam captures nothing there (W5-1481).
  it("changes nothing where the broker's holder is this process's own, but the capture question Yam refuses", () => {
    const same = { rows: accessOsRows(here.filter((one) => one.holder !== undefined)), startedBy: "yam surface connect", pid: 77 };
    const seen = asTheBrokerSees(here, same);
    const asked = (one: SurfaceCheck): boolean => one.adapter === "display" && one.name === "capture-confirmed";
    expect(seen.filter((one) => !asked(one))).toEqual(here.filter((one) => !asked(one)));
    for (const one of seen.filter(asked)) expect(one).toMatchObject({ ok: true, skipped: true });
  });

  it("refuses as the broker does where the broker's holder is not Yam", () => {
    const terminalBroker = { rows: accessOsRows(here.filter((one) => one.holder !== undefined)), startedBy: "yam surface connect", pid: 77 };
    const yamHere = here.map((one) => (one.holder === undefined ? one : { ...one, holder: YAM_TEST }));
    const seen = asTheBrokerSees(yamHere, terminalBroker);
    expect(seen.find((one) => one.adapter === "display" && one.name === "holder")).toMatchObject({ ok: false, holder: TERMINAL });
    expect(seen.find((one) => one.adapter === "display" && one.name === "reachable")?.ok).toBe(false);
  });
});

describe("the doctor's lines break between words (W5-72)", () => {
  it("wraps every line at the terminal's width, on word boundaries, under its own column", () => {
    for (const columns of [172, 120, 80]) {
      const lines = doctorLines(here, columns);
      for (const line of lines) expect(line.length, `${String(columns)}: ${line}`).toBeLessThanOrEqual(columns);
      // Every word of every sentence is whole on one line.
      const words = here.flatMap((one) => [...one.detail.split(/\s+/), ...(one.fix ?? "").split(/\s+/)]).filter((one) => one !== "");
      const whole = lines.flatMap((line) => line.split(/\s+/));
      for (const word of words) expect(whole, `${String(columns)}: "${word}"`).toContain(word);
      // A continued sentence starts under the first word of its sentence, not at the edge: a detail's past its words, a step's after its arrow (W5-361).
      let inStep = false;
      for (const line of lines) {
        if (/^\S/.test(line)) inStep = false;
        else if (line.startsWith("      → ")) inStep = true;
        else if (inStep) expect(line.search(/\S/), line).toBe("      → ".length);
        else expect(line.search(/\S/), line).toBeGreaterThan(20);
      }
    }
  });

  it("leaves a line whole where the width is not known", () => {
    expect(doctorLines(here, undefined).find((one) => one.startsWith("FAIL  Computer control"))).toBe(`FAIL  ${"Computer control".padEnd(22)} ${REFUSED}`);
  });
});

/*
 * W5-295 (p2b+1, the macOS guest, doctor-pending-80): `yam surface doctor`
 * named each check by its id, "-/platform", "display/capture-confirmed",
 * "ax/screen-recording": words nobody says, and an id longer than its column
 * pushed that check's detail further right than the others'. Each check is
 * said in words at one indent; the ids stay in `--json`.
 */
describe("the doctor says each check in words, its detail at one indent (W5-295)", () => {
  const IDS = ["-/platform", "app/node-runtime", "playwright/reachable", "bidi/reachable", "ax/reachable", "ax/accessibility", "ax/automation", "ax/session", "ax/screen-recording", "uia/reachable", "atspi/reachable", "process/reachable", "http/reachable", "appium/reachable", "display/reachable", "display/holder", "display/input-monitoring", "display/secure-input", "display/capture-confirmed"];
  const checks = IDS.map((id) => {
    const [adapter, name] = id.split("/") as [string, string];
    return { adapter, name, ok: true, detail: "macOS may ask once whether Yam Test may capture the screen, the first time Yam does." } as SurfaceCheck;
  });
  it("names no check by its id, at 80 columns", () => {
    const lines = doctorLines(checks, 80);
    for (const id of IDS) expect(lines.filter((line) => line.includes(id)), id).toEqual([]);
    for (const line of lines) expect(line.length, line).toBeLessThanOrEqual(80);
  });
  it("starts every check's detail at the same column", () => {
    const lines = doctorLines(checks, 80);
    const starts = new Set(lines.map((line) => line.indexOf("macOS may ask")).filter((at) => at >= 0));
    const under = new Set(lines.filter((line) => /^\s/.test(line)).map((line) => line.search(/\S/)));
    expect([...starts], lines.join("\n")).toHaveLength(1);
    expect([...under].every((at) => starts.has(at) || at === 2), lines.join("\n")).toBe(true);
  });
});
