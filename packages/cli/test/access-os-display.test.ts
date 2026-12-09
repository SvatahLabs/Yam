/**
 * The whole screen's rows on Access are what this computer has, not what it
 * refused (computer-control design §13.6; the wave 3a verification).
 *
 * On Linux, Access → "This computer's permissions" lists four rows for the
 * whole screen beside Accessibility (CA-K04): The screen, Mouse and keys, App
 * windows, Screen helper. None of them is a permission anything can refuse:
 * each is whether this computer has an X display, its XTEST and X Resource
 * extensions, and python3. A row that failed was drawn "not allowed", in the
 * colour of a refusal, with no way to learn what was missing — on a computer
 * with no X display, "The screen · not allowed". AT-SPI's bus not answering
 * has been "not known" since W2U-65 for the same reason: it is not a refusal.
 * These read the rows as the broker makes them, from the adapter's own answer
 * where it can be had without an X server, and as x11Readiness writes the
 * rest.
 */
import { describe, expect, it } from "vitest";
import { x11Readiness } from "@svatah/yam-adapter-display";
import { accessOsRows, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const display = (checks: ReadonlyArray<Omit<SurfaceCheck, "adapter">>): SurfaceCheck[] => checks.map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
const states = (checks: SurfaceCheck[]): Record<string, string> => Object.fromEntries(accessOsRows(checks).map((row) => [row.permission, row.state]));

describe("the whole screen's rows say what this computer has, never that it refused (CA-K04)", () => {
  // Its python3 is /bin/sh, and the helper is found only at an absolute POSIX path: Linux behaviour, read on macOS and Linux.
  it.skipIf(process.platform === "win32")("with no X display, The screen is not known, not refused", async () => {
    const answer = await x11Readiness({ display: "", python: ["/bin/sh"] });
    expect(states(display(answer.checks ?? []))).toEqual({ "The screen": "unknown", "Mouse, keys": "unknown", "App windows": "unknown", "Screen helper": "granted" });
  });

  it("with no python3, the Screen helper is not known, not refused", async () => {
    const answer = await x11Readiness({ display: ":99", python: ["/nonexistent/python3"] });
    expect(Object.values(states(display(answer.checks ?? [])))).not.toContain("denied");
    expect(states(display(answer.checks ?? []))["Screen helper"]).toBe("unknown");
  });

  it("with an X server that lacks XTEST or libXRes, neither is refused", () => {
    // As x11Readiness writes these rows when the helper's hello says so (drivers/x11.ts).
    const rows = display([
      { name: "x-server", ok: true, detail: ":0, 1280×800 at 24 bits" },
      { name: "xtest", ok: false, detail: "This X server has no XTEST extension, so Yam cannot move the pointer or type here.", fix: "Start the X server with XTEST." },
      { name: "x-resource", ok: false, detail: "The X Resource client library (libXRes.so.1) is not installed.", fix: "Install libXRes (Debian and Ubuntu: libxres1)." },
      { name: "python", ok: true, detail: "/usr/bin/python3, run in isolated mode" },
    ]);
    expect(states(rows)).toEqual({ "The screen": "granted", "Mouse, keys": "unknown", "App windows": "unknown", "Screen helper": "granted" });
  });
});
