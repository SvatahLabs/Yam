/**
 * A host with no display: a bare `yam surface doctor` warns about the
 * display's rows and exits 0; `--adapter display` fails, on the row that says
 * why (owner, 2026-12-18).
 *
 * 0.2.14 marked "The screen", "Mouse, keys" and "App windows" FAIL when
 * `DISPLAY` was unset, below an advisory "Screen, pointer, keys" row, so a
 * bare doctor exited 1 on every server and CI runner with no X server, and the
 * nightly registry check of the published package (`monitors.yml`,
 * registry-mcp) was red for it.
 *
 * Every adapter's probe is stubbed, and the display's rows are as
 * drivers/x11.ts writes them with `DISPLAY` unset, so the case runs on any
 * computer, asks no X server and starts no helper.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseArgs, EXIT } from "@svatah/yam-bindings-cli";
import type { AdapterProbeAnswer } from "@svatah/yam-surface";
import type * as Display from "@svatah/yam-adapter-display";
import type * as Control from "@svatah/yam-surface-control";
import { surfaceDoctorCommand, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const NO_DISPLAY = "There is no display to reach here: DISPLAY is not set.";
const NO_DISPLAY_STEP = "Run Yam inside an X11 desktop session, or point DISPLAY at an X server.";
const NO_DISPLAY_ROWS: NonNullable<AdapterProbeAnswer["checks"]> = [
  { name: "x-server", ok: false, detail: NO_DISPLAY, fix: NO_DISPLAY_STEP },
  { name: "xtest", ok: false, detail: "Not checked: there is no display.", state: "unknown" },
  { name: "x-resource", ok: false, detail: "Not checked: there is no display.", state: "unknown" },
  { name: "python", ok: true, detail: "/usr/bin/python3, run in isolated mode" },
];
const NO_DISPLAY_ANSWER: AdapterProbeAnswer = { present: false, reason: NO_DISPLAY, checks: NO_DISPLAY_ROWS };

vi.mock("@svatah/yam-adapter-display", async (original) => ({
  ...(await original<typeof Display>()),
  displayReadiness: async () => NO_DISPLAY_ANSWER,
}));
// No adapter here answers, as on a runner with none of what they drive: the display says why from its rows.
vi.mock("@svatah/yam-surface-control", async (original) => ({
  ...(await original<typeof Control>()),
  probeAdapter: async (adapter: string) => (adapter === "display" ? NO_DISPLAY_ANSWER : { present: false, reason: "Not on this test host." }),
}));

let saved: string | undefined;
beforeAll(() => {
  saved = process.env["DISPLAY"];
  delete process.env["DISPLAY"];
});
afterAll(() => {
  if (saved !== undefined) process.env["DISPLAY"] = saved;
});

async function doctor(...argv: string[]): Promise<{ code: number; checks: SurfaceCheck[]; out: string }> {
  let out = "";
  const io = { out: (text: string) => (out += `${text}\n`), err: (text: string) => (out += `${text}\n`) };
  const code = await surfaceDoctorCommand(parseArgs(["surface", "doctor", ...argv, "--json"]), io, { broker: async () => undefined, columns: () => undefined });
  return { code, checks: (JSON.parse(out) as { checks: SurfaceCheck[] }).checks, out };
}

const display = (checks: readonly SurfaceCheck[]): SurfaceCheck[] => checks.filter((one) => one.adapter === "display");

describe("a host with no display (owner, 2026-12-18)", () => {
  it("a bare doctor warns about every display row and exits 0", async () => {
    const { code, checks } = await doctor();
    const rows = display(checks);
    expect(rows.map((one) => one.name)).toEqual(["reachable", "x-server", "xtest", "x-resource", "python"]);
    // Not asked for by name: advisory, every row of it, as its reachable row is.
    for (const row of rows.filter((one) => !one.ok && one.skipped !== true)) expect(row.advisory, row.name).toBe(true);
    expect(rows.find((one) => one.name === "x-server")).toMatchObject({ ok: false, advisory: true, detail: NO_DISPLAY, fix: NO_DISPLAY_STEP });
    expect(code).toBe(EXIT.ok);
  });

  it("prints them as warnings, not failures", async () => {
    let out = "";
    const io = { out: (text: string) => (out += `${text}\n`), err: (text: string) => (out += `${text}\n`) };
    await surfaceDoctorCommand(parseArgs(["surface", "doctor"]), io, { broker: async () => undefined, columns: () => undefined });
    const screen = out.split("\n").find((line) => line.includes(NO_DISPLAY));
    expect(screen, out).toMatch(/^warn {2}The screen /);
    expect(out).not.toMatch(/^FAIL {2}(The screen|Mouse, keys|App windows)/m);
  });

  // The display adapter is for Linux and macOS: on Windows its reachable row is "skip", another platform's.
  it.skipIf(process.platform === "win32")("`--adapter display` fails, and the screen's row says DISPLAY is not set", async () => {
    const { code, checks } = await doctor("--adapter", "display");
    const rows = display(checks);
    // Asked for by name: no row of it is advisory.
    expect(rows.filter((one) => one.advisory === true)).toEqual([]);
    expect(rows.find((one) => one.name === "reachable")).toMatchObject({ ok: false, detail: 'Not ready: "The screen" below says what is missing.', fix: NO_DISPLAY_STEP });
    expect(rows.find((one) => one.name === "x-server")).toMatchObject({ ok: false, detail: NO_DISPLAY, fix: NO_DISPLAY_STEP });
    expect(code).toBe(EXIT.failed);
  });
});
