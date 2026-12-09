/**
 * The display's "Screen, pointer, keys" row says a step, and names the row
 * below that says what is missing, rather than that row's sentence again
 * (W5-182; computer-control design §13.6; packaging PK-03, PK-10).
 *
 * Without libxtst6, on an X server that has XTEST (p1c, R/p1c/out/w451-noxtst),
 * `yam surface doctor` printed the same sentence twice, and the first row's
 * arrow was the range Yam is driven against, which nobody can act on:
 *
 *   FAIL  Screen, pointer, keys  The XTEST client library (libXtst.so.6) is not installed, …
 *         → Driven here against an X11 server with the XTEST and X Resource extensions, …
 *   FAIL  Mouse, keys            The XTEST client library (libXtst.so.6) is not installed, …
 *         → Install libXtst (Debian and Ubuntu: libxtst6).
 *
 * The display adapter's probe and its rows are stubbed here as drivers/x11.ts
 * writes them, so the case runs on any computer and asks no X server.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerAdapterProbe, type AdapterProbeAnswer } from "@svatah/yam-surface";
import { forgetProbes } from "@svatah/yam-surface-control";
import { wordsFindings } from "@svatah/yam-screens";
import type * as Display from "@svatah/yam-adapter-display";
import { doctorLines, surfaceChecks, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const readiness = vi.hoisted(() => ({ answer: undefined as AdapterProbeAnswer | undefined }));
vi.mock("@svatah/yam-adapter-display", async (original) => ({
  ...(await original<typeof Display>()),
  displayReadiness: async () => readiness.answer!,
}));

const NO_XTST = "The XTEST client library (libXtst.so.6) is not installed, so Yam cannot move the pointer or type here.";
const XTST_STEP = "Install libXtst (Debian and Ubuntu: libxtst6).";
const XRES_STEP = "Install libXRes (Debian and Ubuntu: libxres1).";
const PYTHON_STEP = "Install Python 3 from your system's packages (Debian and Ubuntu: python3). Yam runs its screen helper with the system's own, never one found on PATH.";
const SCREEN = { name: "x-server", ok: true, detail: ":97, 1280×800 at 24 bits" };
const XTEST = { name: "xtest", ok: true, detail: "the XTEST extension 2.2" };
const XRES = { name: "x-resource", ok: true, detail: "the X Resource extension and libXRes" };
const HELPER = { name: "python", ok: true, detail: "/usr/bin/python3, run in isolated mode" };

/** The adapter's answer as x11Readiness gives it: not present, with the first row that is not ready as the reason. */
function answer(checks: AdapterProbeAnswer["checks"] & object): AdapterProbeAnswer {
  const missing = checks.find((one) => !one.ok);
  return missing === undefined ? { present: true, checks } : { present: false, reason: missing.detail, checks };
}

async function doctor(checks: AdapterProbeAnswer["checks"] & object): Promise<{ rows: SurfaceCheck[]; reachable: SurfaceCheck; lines: string[] }> {
  readiness.answer = answer(checks);
  registerAdapterProbe("display", async () => readiness.answer!);
  forgetProbes();
  const rows = (await surfaceChecks("display", { screenHolder: false })).filter((one) => one.adapter === "display");
  return { rows, reachable: rows.find((one) => one.name === "reachable")!, lines: doctorLines(rows, 200) };
}

afterEach(() => {
  readiness.answer = undefined;
});

describe("the display's reachable row says a step, and points at the row that names what is missing (W5-182)", () => {
  // The display adapter is for Linux and macOS: on Windows its reachable row is "skip", another platform's, with no FAIL and no arrow.
  it.skipIf(process.platform === "win32")("without libxtst6: one sentence about the library, and both arrows say to install it", async () => {
    const { reachable, lines } = await doctor([SCREEN, { name: "xtest", ok: false, detail: NO_XTST, fix: XTST_STEP }, XRES, HELPER]);
    expect(reachable.ok).toBe(false);
    expect(reachable.detail).toBe('Not ready: "Mouse, keys" below says what is missing.');
    expect(reachable.fix).toBe(XTST_STEP);
    expect(lines.filter((line) => line.includes(NO_XTST)), lines.join("\n")).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("Driven here against");
    expect(lines.slice(0, 2)).toEqual([`FAIL  Screen, pointer, keys  Not ready: "Mouse, keys" below says what is missing.`, `      → ${XTST_STEP}`]);
    // Its own sentence passes the words pass; the step is the row's own, in the doctor's X11 words (W5-64).
    expect(wordsFindings(reachable.detail).map((one) => `${one.rule} "${one.match}"`)).toEqual([]);
  });

  // The display adapter is for Linux and macOS: on Windows its reachable row is "skip", another platform's, with no FAIL and no arrow.
  it.skipIf(process.platform === "win32")("keeps the JSON's shape: the same keys, the row's words and its step changed", async () => {
    const { reachable } = await doctor([SCREEN, { name: "xtest", ok: false, detail: NO_XTST, fix: XTST_STEP }, XRES, HELPER]);
    expect(Object.keys(reachable).sort()).toEqual(["adapter", "detail", "fix", "name", "ok", "skipped"]);
    expect(reachable.skipped).toBe(false);
  });

  it("names every row below that has a step, and gives their steps in their order", async () => {
    const { reachable } = await doctor([
      SCREEN,
      { name: "xtest", ok: false, detail: NO_XTST, fix: XTST_STEP },
      { name: "x-resource", ok: false, detail: "The X Resource client library (libXRes.so.1) is not installed, so Yam cannot tell which app owns a window: every window is refused and hidden.", fix: XRES_STEP },
      HELPER,
    ]);
    expect(reachable.detail).toBe('Not ready: "Mouse, keys" and "App windows" below say what is missing.');
    expect(reachable.fix).toBe(`${XTST_STEP} ${XRES_STEP}`);
  });

  it("without python3, names the Screen helper, not the rows it could not check", async () => {
    const notChecked = (name: string): { name: string; ok: boolean; detail: string; state: string } => ({ name, ok: false, detail: name === "x-server" ? "Not checked: there is no python3 to ask :97 with." : "Not checked: there is no python3.", state: "unknown" });
    const { reachable } = await doctor([notChecked("x-server"), notChecked("xtest"), notChecked("x-resource"), { name: "python", ok: false, detail: "No python3 in /usr/bin, /usr/local/bin or /bin.", fix: PYTHON_STEP }]);
    expect(reachable.detail).toBe('Not ready: "Screen helper" below says what is missing.');
    expect(reachable.fix).toBe(PYTHON_STEP);
  });

  it("is as it was where every row is ready", async () => {
    const { reachable, lines } = await doctor([SCREEN, XTEST, XRES, HELPER]);
    expect(reachable).toMatchObject({ ok: true, detail: "present" });
    expect(reachable.fix).toBeUndefined();
    expect(lines[0]).toBe("ok    Screen, pointer, keys  present");
  });
});

/*
 * A step wrapped over two rows had an arrow on each, so one step read as two:
 * p1c's doctor.txt had "→ Driven here against an X11 server with the XTEST
 * and X Resource extensions, as Xvfb 21" and then "→ serves them." (W5-361).
 * A step has one arrow; its next rows start under its first word.
 */
describe("a step wrapped over rows has one arrow (W5-361)", () => {
  it("puts the arrow on a step's first row only, and the rest under its first word", () => {
    const rows: SurfaceCheck[] = [{ adapter: "display", name: "python", ok: false, detail: "No python3 in /usr/bin, /usr/local/bin or /bin.", fix: PYTHON_STEP }];
    for (const columns of [200, 100, 80, 40]) {
      const lines = doctorLines(rows, columns);
      const step = lines.slice(lines.findIndex((line) => line.includes("→")));
      expect(step.length, `${String(columns)}: ${lines.join("\n")}`).toBeGreaterThan(columns >= 200 ? 0 : 1);
      expect(step.filter((line) => line.includes("→")), `${String(columns)}:\n${lines.join("\n")}`).toEqual([step[0]]);
      expect(step[0]!.startsWith("      → Install Python 3")).toBe(true);
      for (const line of step.slice(1)) expect(line.search(/\S/), `${String(columns)}: "${line}"`).toBe("      → ".length);
      expect(step.map((line) => line.replace("→", "").trim()).join(" ")).toBe(PYTHON_STEP);
    }
  });
});
