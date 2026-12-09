/**
 * A Linux row that is not ready says what to do, in a person's words (EX-04;
 * the wave 3a verification, W3A-70).
 *
 * Access → "This computer's permissions" lists Linux's Accessibility row and
 * the whole screen's four (CA-K04). A macOS row that is not allowed offers
 * *Ask for it* or *Open the setting*; a Linux one offered nothing. Its fix was
 * loaded and drawn nowhere — and it was the doctor's own line, written for a
 * terminal in X11's names: "Start the X server, or point DISPLAY at one that
 * is running", "Start the X server with XTEST", "Install libXRes (Debian and
 * Ubuntu: libxres1)". A row the doctor did not check, because another row is
 * not ready, had no fix at all. The doctor keeps its lines (`yam surface
 * doctor`); the row Access draws says what to start or install, without
 * X11's names, and a row not checked says which other row it waits for.
 * These read the rows as the broker makes them, from the adapter's own
 * answer where it can be had without an X server, and as x11Readiness writes
 * the rest.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { x11Readiness } from "@svatah/yam-adapter-display";
import { drawnFindings } from "@svatah/yam-screens";
import { accessOsRows, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const display = (checks: ReadonlyArray<Omit<SurfaceCheck, "adapter">>): SurfaceCheck[] => checks.map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
const SCREEN = { name: "x-server", ok: true, detail: ":0, 1280×800 at 24 bits" };
const HELPER = { name: "python", ok: true, detail: "/usr/bin/python3, run in isolated mode" };
/** AT-SPI's bus not answering, as the probe and the doctor say it (surface-doctor's reachable line). */
const NO_ACCESSIBILITY: SurfaceCheck = {
  adapter: "atspi",
  name: "reachable",
  ok: false,
  detail: "`org.a11y.Bus` did not answer on the session bus. Turn toolkit accessibility on and make sure `at-spi2-registryd` is running.",
  fix: "Driven here against AT-SPI2 over D-Bus, as GNOME 40+ and GTK 3.24+ publish it",
};

/** Each way a Linux computer is not ready, with the checks the broker reads for it. */
const CASES: Record<string, () => Promise<SurfaceCheck[]>> = {
  "no X display": async () => display((await x11Readiness({ display: "", python: ["/bin/sh"] })).checks ?? []),
  "no python3": async () => display((await x11Readiness({ display: ":99", python: ["/nonexistent/python3"] })).checks ?? []),
  // As drivers/x11.ts writes these rows when the helper's hello says so.
  "an X server without XTEST, and no libXRes": async () =>
    display([
      SCREEN,
      { name: "xtest", ok: false, detail: "This X server has no XTEST extension, so Yam cannot move the pointer or type here.", fix: "Start the X server with XTEST (Xvfb and Xorg have it unless it is turned off with -extension XTEST)." },
      { name: "x-resource", ok: false, detail: "The X Resource client library (libXRes.so.1) is not installed, so Yam cannot tell which app owns a window: every window is refused and hidden.", fix: "Install libXRes (Debian and Ubuntu: libxres1)." },
      HELPER,
    ]),
  // XTEST on the server, libXtst.so.6 not installed (W5-64): what was there to do is install a library (W5-360).
  "an X server with XTEST, without its client library": async () =>
    display([
      SCREEN,
      { name: "xtest", ok: false, detail: "The XTEST client library (libXtst.so.6) is not installed, so Yam cannot move the pointer or type here.", fix: "Install libXtst (Debian and Ubuntu: libxtst6)." },
      { name: "x-resource", ok: true, detail: "the X Resource extension and libXRes" },
      HELPER,
    ]),
  "an X server without the X Resource extension": async () =>
    display([
      SCREEN,
      { name: "xtest", ok: true, detail: "the XTEST extension 2.2" },
      { name: "x-resource", ok: false, detail: "This X server has no X Resource extension, so Yam cannot tell which app owns a window: every window is refused and hidden.", fix: "Use an X server with the X Resource extension (Xorg and Xvfb have it)." },
      HELPER,
    ]),
  "no accessibility bus": async () => [NO_ACCESSIBILITY],
};

describe("a Linux row that is not ready says what to do (W3A-70)", () => {
  for (const [name, checks] of Object.entries(CASES)) {
    it(`${name}: every row not ready has a fix, in words the words pass passes`, async () => {
      const rows = accessOsRows(await checks());
      const notReady = rows.filter((one) => one.state !== "granted" && one.state !== "not-applicable");
      expect(notReady.length, "no row was not ready: this case checks nothing").toBeGreaterThan(0);
      expect(notReady.filter((one) => one.fix === undefined).map((one) => one.permission), "a row not ready, with nothing to do").toEqual([]);
      expect(notReady.flatMap((one) => drawnFindings(one.fix ?? "").map((found) => `${one.permission}: ${found.rule} "${found.match}" in "${one.fix ?? ""}"`))).toEqual([]);
    });
  }

  // "no X display" takes /bin/sh for python3, and the helper is found only at an absolute POSIX path: Linux behaviour, read on macOS and Linux.
  it.skipIf(process.platform === "win32")("says what to start or install, and a row not checked says which row it waits for", async () => {
    const fixOf = async (name: string, permission: string): Promise<string | undefined> => accessOsRows(await CASES[name]!()).find((one) => one.permission === permission)?.fix;
    expect(await fixOf("no X display", "The screen")).toMatch(/Run Yam inside your desktop session/);
    expect(await fixOf("no X display", "Mouse, keys")).toMatch(/once it can reach the screen/);
    expect(await fixOf("no python3", "The screen")).toMatch(/once its screen helper can run/);
    expect(await fixOf("no python3", "Screen helper")).toMatch(/^Install Python 3/);
    expect(await fixOf("an X server without XTEST, and no libXRes", "Mouse, keys")).toMatch(/move the pointer or type/);
    // The row names the library and how to install it, not another command to run for its name (W5-567).
    expect(await fixOf("an X server without XTEST, and no libXRes", "App windows")).toMatch(/is not installed, so Yam shows no window\. Install the libxres1 package from your system's packages \(its name on Debian and Ubuntu\)\.$/);
    // Without the library, signing in to another session changes nothing: it says to install it (W5-360).
    expect(await fixOf("an X server with XTEST, without its client library", "Mouse, keys")).toBe("A library Yam needs to move the pointer and type is not installed. Install the libxtst6 package from your system's packages (its name on Debian and Ubuntu).");
    expect(await fixOf("an X server without the X Resource extension", "App windows")).toMatch(/cannot say which app owns a window/);
    // The probe's line was what the adapter is driven against, not anything to do.
    expect(await fixOf("no accessibility bus", "Accessibility")).toMatch(/^Yam could not reach this desktop's accessibility features/);
  });

  it("macOS's rows keep the doctor's fix: they are already a person's, beside a way to ask", () => {
    const fix = "Turn on Screen Recording for Yam in System Settings.";
    const rows = accessOsRows([{ adapter: "ax", name: "screen-recording", ok: false, detail: "not granted", fix, holder: { program: "Yam", isYam: true } }]);
    expect(rows.map((one) => [one.permission, one.fix, one.canRequest])).toEqual([["Screen Recording", fix, true]]);
  });

  it("the not-ready state the see pass draws is the broker's answer for a computer with no accessibility bus and no python3", async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const fixture = JSON.parse(readFileSync(join(here, "..", "..", "screens", "test", "fixtures", "access-os-linux-not-ready.json"), "utf8")) as { platform: string; rows: unknown[] };
    expect(fixture.platform).toBe("linux");
    expect(fixture.rows).toEqual(accessOsRows([NO_ACCESSIBILITY, ...(await CASES["no python3"]!())]));
  });
});
