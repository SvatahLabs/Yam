/**
 * The whole screen's rows on macOS (computer-control design §13.6; CA-D02),
 * as the doctor and Access read them: one check each (W2-01, W3B-01).
 *
 * The doctor's Accessibility row scripted System Events, which is Automation,
 * a permission of its own, while Access read `AXIsProcessTrusted`: with
 * Accessibility granted and Automation refused one said granted and the other
 * did not. Accessibility is now one check, and Automation its own row. The
 * screen helper's rows come from `macReadiness` itself, against a fake
 * `osascript` that says hello as the helper does, so no check here asks this
 * Mac anything.
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HELD_BY_THE_HELPER, MACOS_HELPER_WORDS } from "@svatah/yam-contract";
import { afterEach, describe, expect, it } from "vitest";
import { macReadiness } from "@svatah/yam-adapter-display";
import { wordsFindings } from "@svatah/yam-screens";
import { accessOsRows, brokerOsHooks, oneHolder, surfaceChecks, type SurfaceCheck } from "../src/commands/surface-doctor.js";
import { accessSentence } from "../src/commands/access.js";

// The fake `osascript` is a script with a `#!` line, which Windows cannot spawn, and these rows are macOS's: every describe here is skipped there.
const windows = process.platform === "win32";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** An `osascript` that answers as the helper would with this hello, then waits for its standard input to close. */
function helperSaying(hello: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-os-macos-"));
  dirs.push(dir);
  const path = join(dir, "osascript");
  writeFileSync(path, `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(JSON.stringify({ hello: true, ok: true, pid: 1, ...hello }))} + "\\n");\nprocess.stdin.resume();\nprocess.stdin.on("end", () => process.exit(0));\n`);
  chmodSync(path, 0o755);
  return path;
}

type AdapterCheckWords = { readonly detail: string; readonly fix?: string };

const YAM = { pid: 10, executable: "/Applications/Yam.app/Contents/MacOS/Yam", name: "Yam" };
const ax = (name: string, ok: boolean, detail: string): SurfaceCheck => ({ adapter: "ax", name, ok, detail, holder: { program: "Yam", isYam: true } });

async function rows(hello: Record<string, unknown>, more: SurfaceCheck[] = []): Promise<Record<string, string>> {
  const answer = await macReadiness({ osascript: helperSaying(hello) });
  // As the doctor reads them on macOS: Accessibility and Screen Recording are the accessibility adapter's rows.
  const display = (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
  return Object.fromEntries(accessOsRows([...more, ...display]).map((row) => [row.permission, row.state]));
}

describe.skipIf(windows)("macOS's rows, one check each (W2-01, W3B-01)", () => {
  it("says Accessibility granted and Automation refused as two rows, not one disagreeing with the other", async () => {
    const answer = await rows({ accessibility: true, screenRecording: true, inputMonitoring: true, secureInput: false, responsible: YAM }, [
      ax("accessibility", true, "granted"),
      ax("automation", false, "System Events: denied"),
      ax("screen-recording", true, "granted"),
    ]);
    expect(answer).toMatchObject({ Accessibility: "granted", Automation: "denied", "Screen Recording": "granted" });
  });

  it("names whether Yam holds the permissions, and Input Monitoring off as not granted", async () => {
    expect(await rows({ accessibility: true, screenRecording: true, inputMonitoring: false, secureInput: false, responsible: YAM })).toEqual({
      "Computer control": "granted",
      "Input Monitoring": "denied",
      Typing: "granted",
    });
  });

  /*
   * W4-66: "Held by Yam: allowed" and "Secure typing: allowed" read
   * awkwardly — a state said of a fact, not of something allowed — and Secure
   * typing had no one given it. Each row is named by what is allowed or not,
   * and says who macOS gives it to.
   */
  it("names each of the screen's own rows by what is allowed, with who holds it (W4-66)", async () => {
    const answer = await macReadiness({ osascript: helperSaying({ accessibility: true, screenRecording: true, inputMonitoring: false, secureInput: true, responsible: YAM }) });
    const display = (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
    expect(accessOsRows(display).map((row) => [row.permission, row.state, row.holder?.program])).toEqual([
      ["Computer control", "granted", "Yam"],
      ["Input Monitoring", "denied", "Yam"],
      ["Typing", "denied", "Yam"],
    ]);
  });

  /*
   * W4-57: a terminal holding the permissions, which the helper names, read
   * "not known" with no one given them: every display row that was not ready
   * was "unknown", which is for what a Linux desktop lacks and nothing
   * refused. The helper knows who holds them and whether a password field
   * holds the keyboard.
   */
  it("says who macOS gives them to, and a terminal holding them or a password field holding the keyboard as known (W4-57)", async () => {
    const terminal = { pid: 11, executable: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", name: "Terminal" };
    const answer = await macReadiness({ osascript: helperSaying({ accessibility: true, screenRecording: true, inputMonitoring: true, secureInput: true, responsible: terminal }) });
    const display = (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
    const held = { program: "Terminal", path: "/System/Applications/Utilities/Terminal.app", isYam: false };
    expect(accessOsRows(display).map((row) => [row.check, row.state, row.holder])).toEqual([
      ["display/holder", "denied", held],
      ["display/input-monitoring", "granted", held],
      ["display/secure-input", "denied", held],
    ]);
  });

  /*
   * W4-137: a program nested in another application's folder (Xcode's
   * Simulator) was named by the first ".app" in its path, "Xcode", while the
   * holder's path, and the accessibility adapter's rows, named Simulator.app:
   * every fix said "Turn on Xcode". The holder is named from its path.
   */
  it("names a program nested in another application's folder as its path does (W4-137)", async () => {
    const simulator = { pid: 12, executable: "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app/Contents/MacOS/Simulator", name: "Simulator" };
    const answer = await macReadiness({ osascript: helperSaying({ accessibility: false, screenRecording: true, inputMonitoring: false, secureInput: false, responsible: simulator }) });
    const held = { program: "Simulator", path: "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app", isYam: false };
    expect((answer.checks ?? []).map((one) => one.holder)).toEqual(Array(6).fill(held));
    expect((answer.checks ?? []).filter((one) => one.fix?.startsWith("Turn on")).map((one) => one.fix)).toEqual([
      "Turn on Simulator in System Settings → Privacy & Security → Accessibility.",
      "Turn on Simulator in System Settings → Privacy & Security → Input Monitoring.",
    ]);
    expect(JSON.stringify(answer.checks)).not.toMatch(/Xcode(?!\.app)/);
  });

  /*
   * W4-136: with no holder named (no responsibility call, or a process macOS
   * gives neither a path nor a name for), every row said "a program macOS did
   * not name" in its sentence ("macOS holds a program macOS did not name to
   * the permissions below") or "process 4242", and each fix said "Turn on a
   * program macOS did not name in System Settings", which cannot be followed.
   * Each says the program running Yam, and which programs to turn on.
   */
  it("says what to turn on, in a person's words, when macOS names no holder (W4-136)", async () => {
    for (const responsible of [null, { pid: 4242 }]) {
      const answer = await macReadiness({ osascript: helperSaying({ accessibility: false, screenRecording: false, inputMonitoring: false, secureInput: false, responsible }) });
      const said = (answer.checks ?? []).flatMap((one) => [one.detail, ...(one.fix === undefined ? [] : [one.fix])]);
      expect(said.filter((one) => /did not name|process \d/.test(one) || wordsFindings(one).length > 0)).toEqual([]);
      const of = (name: string): AdapterCheckWords | undefined => (answer.checks ?? []).find((one) => one.name === name);
      expect(of("holder")?.detail).toBe("macOS did not say which program it holds to the permissions below, so Yam cannot tell whether it is Yam, and refuses computer control here.");
      expect(of("accessibility")).toMatchObject({
        detail: "The program running Yam does not have Accessibility, so Yam cannot point or type here.",
        fix: "Turn on Yam, or the terminal or app you started it from, in System Settings → Privacy & Security → Accessibility.",
      });
      expect(of("screen-recording")?.fix).toBe("Turn on Yam, or the terminal or app you started it from, in System Settings → Privacy & Security → Screen & System Audio Recording.");
      expect(of("input-monitoring")?.fix).toBe("Turn on Yam, or the terminal or app you started it from, in System Settings → Privacy & Security → Input Monitoring.");
      // Yam refuses computer control where it cannot tell, so macOS asks nothing (W5-1481).
      expect(of("capture-confirmed")).toMatchObject({ skipped: true, detail: "Not asked: Yam refuses computer control here, so it does not capture the screen." });
    }
  });

  /*
   * W4-58: what to do about a terminal holding them said "Access offers to
   * move the broker under the app": a word the glossary retired. Access's
   * offer is "Bring this copy of Yam under the app".
   */
  it("says what to do about a terminal holding them in a person's words (W4-58)", async () => {
    const terminal = { pid: 11, executable: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", name: "Terminal" };
    const answer = await macReadiness({ osascript: helperSaying({ accessibility: true, screenRecording: true, inputMonitoring: true, secureInput: false, responsible: terminal }) });
    const fix = (answer.checks ?? []).find((one) => one.name === "holder")?.fix ?? "";
    expect(wordsFindings(fix).map((one) => `${one.rule} "${one.match}"`)).toEqual([]);
    expect(fix).toMatch(/Access offers to bring this copy of Yam under the app/);
  });

  it("lists no row twice: the helper's Accessibility and Screen Recording are not rows of their own", async () => {
    const answer = await macReadiness({ osascript: helperSaying({ accessibility: true, screenRecording: true, responsible: YAM }) });
    const all = accessOsRows((answer.checks ?? []).map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck));
    expect(all.map((row) => row.check)).not.toContain("display/accessibility");
    expect(all.map((row) => row.check)).not.toContain("display/screen-recording");
  });
});

/*
 * What the broker answers Access, the cockpit and `yam access os` with
 * (W4-142): it measured the whole screen's rows on Linux only, so on a Mac
 * they showed Accessibility and Screen Recording and none of the rows above,
 * while the doctor said a password field held the keyboard. Here the broker's
 * own hook measures, with the doctor's checks standing in for this Mac's.
 */
describe.skipIf(windows)("the broker's rows on macOS are the doctor's (W4-142)", () => {
  it("has Computer control, Input Monitoring and Typing beside Accessibility and Screen Recording", async () => {
    const hello = { accessibility: true, screenRecording: true, inputMonitoring: true, secureInput: true, responsible: YAM };
    const accessibility = [ax("accessibility", true, "granted"), ax("screen-recording", true, "granted")];
    const asked: string[] = [];
    const measure = async (only?: string): Promise<SurfaceCheck[]> => {
      asked.push(only ?? "every adapter");
      if (only === "ax") return accessibility;
      if (only !== "display") return [];
      const answer = await macReadiness({ osascript: helperSaying(hello) });
      return (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
    };
    const broker = await brokerOsHooks("darwin", measure).osPermissions();
    expect(asked).toEqual(["ax", "display"]);
    expect(broker.map((row) => row.permission)).toEqual(expect.arrayContaining(["Computer control", "Input Monitoring", "Typing"]));
    expect(Object.fromEntries(broker.map((row) => [row.permission, row.state]))).toEqual(await rows(hello, accessibility));
  });
});

describe.skipIf(windows)("one holder, named one way on every row (W4-11, W4-104)", () => {
  /*
   * The broker's answer keeps the permission rows only, so the doctor's Node
   * row is not measured for it: that row starts a Node to ask its version,
   * and in a broker whose app has quit macOS refuses the start of the app's
   * own Node (BN-1 guest check, 2026-12-24, steps 54, 67 and 68).
   */
  it("does not measure the doctor's Node row: both measurements are asked to leave it out", async () => {
    const asked: Array<{ only: string | undefined; runtime: unknown }> = [];
    const measure = async (only?: string, options?: { readonly runtime?: false }): Promise<SurfaceCheck[]> => {
      asked.push({ only, runtime: options?.runtime });
      return [];
    };
    await brokerOsHooks("darwin", measure).osPermissions();
    expect(asked).toEqual([
      { only: "ax", runtime: false },
      { only: "display", runtime: false },
    ]);
  });

  it("the doctor's checks leave the Node row out when asked to, and have it otherwise", async () => {
    const without = await surfaceChecks("http", { runtime: false });
    expect(without.some((one) => one.name === "node-runtime")).toBe(false);
    const withIt = await surfaceChecks("http");
    expect(withIt.some((one) => one.name === "node-runtime")).toBe(true);
  });

  /*
   * Over SSH in the guest, `yam access os` named node — the accessibility
   * adapter asks macOS about the broker's own pid — while the doctor and
   * Access named osascript, which the screen helper is: the process that
   * posts the events and takes the screenshots, and so the one macOS holds.
   * Every row names the helper's answer, and each fix names it too.
   */
  it("names the screen helper's holder on the accessibility adapter's rows and in their fixes", async () => {
    const hello = { accessibility: false, screenRecording: false, inputMonitoring: false, secureInput: false, responsible: { pid: 4200, executable: "/usr/bin/osascript", name: "osascript" } };
    const node = { program: "node", path: "/opt/homebrew/bin/node", isYam: false };
    const own = (name: string): SurfaceCheck => ({
      adapter: "ax",
      name,
      ok: false,
      detail: "not granted",
      holder: node,
      fix: `macOS attaches ${name} to the program running Yam. Switch it on for the program running Yam.`,
    });
    const measure = async (only?: string): Promise<SurfaceCheck[]> => {
      if (only === "ax") return [own("accessibility"), { ...own("automation"), detail: "System Events: denied" }, own("screen-recording")];
      if (only !== "display") return [];
      const answer = await macReadiness({ osascript: helperSaying(hello) });
      return (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ ...one, adapter: "display" }) as SurfaceCheck);
    };
    const broker = await brokerOsHooks("darwin", measure).osPermissions();
    const held = broker.filter((row) => row.holder !== undefined);
    expect(held.map((row) => row.permission)).toEqual(expect.arrayContaining(["Accessibility", "Screen Recording", "Computer control"]));
    // osascript is Yam's own helper, named as one, and its step is the app, not switching it on (W5-1311).
    expect(new Set(held.map((row) => row.holder!.program))).toEqual(new Set([MACOS_HELPER_WORDS]));
    for (const permission of ["Accessibility", "Screen Recording"]) {
      const fix = broker.find((row) => row.permission === permission)?.fix ?? "";
      expect(fix).toContain("yam access adopt-broker");
      expect(fix).not.toMatch(/node|the program running Yam/);
    }
  });

  /*
   * And the doctor asked for the accessibility adapter alone (W5-110). Only
   * the screen's rows carried the helper's answer, so `yam surface doctor
   * --adapter ax` named the command's own holder, node, on Accessibility and
   * Screen Recording, while `yam access os` named osascript: the gate at
   * 6412ac9c failed access-os.test.ts on it, 3 of 3. The helper is asked for
   * its holder wherever no screen row answered it.
   */
  it.runIf(process.platform === "darwin")("names the screen helper's holder when the doctor is asked for the accessibility adapter alone (W5-110)", async () => {
    const helper = { program: "Screen Helper Holder", path: "/Applications/Screen Helper Holder.app", isYam: false };
    const checks = await surfaceChecks("ax", { quiet: true, screenHolder: async () => helper });
    const held = checks.filter((one) => one.holder !== undefined);
    expect(held.map((one) => one.name)).toEqual(expect.arrayContaining(["accessibility", "screen-recording"]));
    expect(held.map((one) => one.holder)).toEqual(held.map(() => helper));
    for (const name of ["accessibility", "screen-recording"]) {
      const fix = checks.find((one) => one.adapter === "ax" && one.name === name)?.fix ?? "";
      expect(fix).toContain("Screen Helper Holder");
    }
  }, 60_000);
});

describe.skipIf(windows)("the app's executable spawned directly (W4-12)", () => {
  /*
   * Design §13.3 said such an executable was its own holder; in the guest it
   * was its parent's. The naming follows macOS, which is what decides: the
   * row names the holder the helper reads, here Terminal, and says it is
   * not Yam.
   */
  it("names the holder macOS gives it, Terminal from Terminal, not Yam Test", async () => {
    const hello = { accessibility: true, screenRecording: true, inputMonitoring: true, secureInput: false, responsible: { pid: 300, executable: "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal", name: "Terminal" } };
    const answer = await macReadiness({ osascript: helperSaying(hello) });
    const holder = (answer.checks ?? []).find((one) => one.name === "holder");
    expect(holder?.ok).toBe(false);
    expect(holder?.holder).toMatchObject({ program: "Terminal", isYam: false });
    expect(holder?.detail).toContain("macOS holds Terminal");
  });
});

/*
 * W5-76: over SSH macOS named no holder. The doctor said Yam "cannot tell
 * whether it is Yam"; `yam access os` and Access said "a program macOS did
 * not name (not Yam)". Every row carries that macOS named none, and each
 * view says Yam cannot tell.
 */
describe.skipIf(windows)("a holder macOS did not name (W5-76)", () => {
  it("is carried as unnamed on every row, and `yam access os` says Yam cannot tell", async () => {
    const answer = await macReadiness({ osascript: helperSaying({ accessibility: true, screenRecording: true, inputMonitoring: true, secureInput: false, responsible: null }) });
    const display: SurfaceCheck[] = (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ adapter: "display", name: one.name, ok: one.ok, detail: one.detail, ...(one.holder === undefined ? {} : { holder: one.holder }) }));
    const rows = accessOsRows(oneHolder([ax("accessibility", true, "granted"), ax("screen-recording", true, "granted"), ...display], "darwin"));
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) expect(row.holder, row.check).toEqual({ program: "a program macOS did not name", isYam: false, named: false });
    const said = accessSentence("os", 200, { rows });
    expect(said).not.toContain("not Yam");
    expect(said).toContain("Accessibility: granted, held by a program macOS did not name: Yam cannot tell whether it is Yam");
  });
});

/*
 * W5-1311: a broker a yam command started over ssh, on a Mac without the
 * Command Line Tools, has no app above it, so macOS holds Yam's own screen
 * helper, /usr/bin/osascript, to itself. The rows named "osascript", a
 * program nobody started, with a terminal's sentence ("would let every
 * program it starts"), and their fix said to switch it on in Accessibility,
 * which would let any osascript script drive the screen. Every view (the
 * doctor, `yam access os`, Access's "Given to") is given the same words.
 */
describe.skipIf(windows)("Yam's own screen helper held to the permissions (W5-1311)", () => {
  it("is named as Yam's helper on every row, with one sentence and the app's fix", async () => {
    const answer = await macReadiness({
      osascript: helperSaying({ accessibility: false, screenRecording: false, inputMonitoring: false, secureInput: false, responsible: { pid: 1, executable: "/usr/bin/osascript", name: "osascript" } }),
    });
    const display: SurfaceCheck[] = (answer.checks ?? []).filter((one) => one.name !== "accessibility" && one.name !== "screen-recording").map((one) => ({ adapter: "display", name: one.name, ok: one.ok, detail: one.detail, ...(one.fix === undefined ? {} : { fix: one.fix }), ...(one.holder === undefined ? {} : { holder: one.holder }) }));
    const helper = { program: "osascript", path: "/usr/bin/osascript", isYam: false };
    const checks = oneHolder([{ ...ax("accessibility", false, "not granted"), holder: helper }, { ...ax("screen-recording", false, "not granted"), holder: helper }, ...display], "darwin");
    for (const one of checks.filter((each) => each.holder !== undefined)) {
      expect(one.holder, one.name).toEqual({ program: MACOS_HELPER_WORDS, path: "/usr/bin/osascript", isYam: false });
      expect(`${one.detail} ${one.fix ?? ""}`.replaceAll(HELD_BY_THE_HELPER, "").replaceAll(MACOS_HELPER_WORDS, ""), one.name).not.toMatch(/\bosascript\b/);
      expect(one.detail, one.name).not.toContain("every program it starts");
      expect(one.fix ?? "", one.name).not.toContain("switch it on for");
    }
    expect(checks.find((one) => one.name === "holder")?.detail).toBe(HELD_BY_THE_HELPER);
    expect(checks.find((one) => one.name === "accessibility")?.fix).toContain("yam access adopt-broker");
    const said = accessSentence("os", 200, { rows: accessOsRows(checks) });
    expect(said).toContain(`Accessibility: denied, held by ${MACOS_HELPER_WORDS} (not Yam)`);
  });
});
