#!/usr/bin/env node
/**
 * The X11 display driver's suite, on an X server this run may drive
 * (computer-control CA-K04; docs/ci.md §5's shape, as desktop-conformance.mjs
 * has it).
 *
 *   node scripts/display-conformance.mjs [--wm openbox|none] [--display :99]
 *                                        [--large :98] [--report <file.tsv>]
 *                                        [--summary <file.json>]
 *
 * It runs `packages/adapter-display`'s X11 tests — the driver conformance
 * suite, fault injection, the stop chord, masking's canaries, the guard, a
 * border, another application's window inside one and a shaped window's hole,
 * readiness and the oracle page in a headed Chromium — against the X server in
 * `--display` (or `DISPLAY`), after checking that everything they need is
 * there, and says which thing is missing when one is not:
 *
 * - an X server answering, with the XTEST and X Resource extensions;
 * - libXRes (Debian and Ubuntu: libxres1), python3 in a system location;
 * - xinput and xdotool, which the oracle reads and lets go with;
 * - xclip or xsel, the other program in the clipboard's cases, and xcompmgr,
 *   the compositor the mark's case runs under: without them those cases
 *   were skipped and the run passed (W4-81). A desktop whose window manager
 *   composites (mutter owns `_NET_WM_CM_S0`) needs no xcompmgr: the mark's
 *   case uses that compositor (W5-80);
 * - with `--wm openbox`, a window manager that says so
 *   (`_NET_SUPPORTING_WM_CHECK`); with `--wm none`, that there is none.
 *
 * Exit 0 when every case passed, 1 when one did not, 2 when this host is not
 * ready for the suite. An injecting helper runs only on a server the run was
 * given: never a display a person is using (working rule 6).
 *
 * Then `packages/mcp`'s end-to-end (`test/x11-computer.test.ts`, CA-K06): an
 * unmodified MCP SDK client drives an oracle window through the seventeen
 * `computer_*` tools alone, over stdio and Streamable HTTP, with a broker of
 * its own.
 *
 * `--large` names a 2560×1600 server for the scaled cases. `--summary` writes
 * what ran — each suite's passed, failed and skipped cases, the server's size
 * and depth, the window manager — for `scripts/display-evidence.mjs`, which
 * the support matrix's display rows are derived from. CI's
 * `display-conformance-x11` leg runs it (CA-K08).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? undefined : args[at + 1];
};
const wm = option("wm");
const display = option("display") ?? process.env.DISPLAY;
const large = option("large");
const report = option("report");
const summary = option("summary");

const missing = [];
const run = (command, argv, env = {}) => spawnSync(command, argv, { encoding: "utf8", env: { ...process.env, ...env } });
/** Whether a compositor already owns the display's _NET_WM_CM_S0, as mutter does on a GNOME desktop (W5-80). */
const composited = (on) => run("python3", ["-I", "-c", [
  "import ctypes, ctypes.util, os",
  "x = ctypes.cdll.LoadLibrary(ctypes.util.find_library('X11'))",
  "x.XOpenDisplay.restype = ctypes.c_void_p; x.XInternAtom.restype = ctypes.c_ulong; x.XGetSelectionOwner.restype = ctypes.c_ulong",
  "x.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]; x.XGetSelectionOwner.argtypes = [ctypes.c_void_p, ctypes.c_ulong]",
  "d = x.XOpenDisplay(os.environ['DISPLAY'].encode())",
  "print('yes' if d and x.XGetSelectionOwner(d, x.XInternAtom(d, b'_NET_WM_CM_S0', 0)) else 'no')",
].join("\n")], { DISPLAY: on }).stdout.trim() === "yes";
const have = (command) => run("sh", ["-c", `command -v ${command}`]).stdout.trim() !== "";

if (process.platform !== "linux") missing.push(`Linux: the X11 driver is Linux's, and this host is ${process.platform}`);
if (display === undefined || display === "") missing.push("an X server: DISPLAY is not set and --display was not given");
if (missing.length === 0) {
  const info = run("xdpyinfo", ["-queryExtensions"], { DISPLAY: display });
  if (info.status !== 0) missing.push(`an X server answering at ${display} (xdpyinfo: ${(info.stderr || "not installed").trim()})`);
  else {
    if (!/\bXTEST\b/.test(info.stdout)) missing.push(`the XTEST extension on ${display}`);
    if (!/\bX-Resource\b/.test(info.stdout)) missing.push(`the X Resource extension on ${display}`);
  }
  if (run("sh", ["-c", "ls /usr/lib/*/libXRes.so.1 /usr/lib/libXRes.so.1 2>/dev/null"]).stdout.trim() === "") missing.push("libXRes.so.1 (Debian and Ubuntu: libxres1)");
  if (!["/usr/bin/python3", "/usr/local/bin/python3", "/bin/python3"].some((one) => existsSync(one))) missing.push("python3 in /usr/bin, /usr/local/bin or /bin");
  for (const tool of ["xinput", "xdotool", "xmodmap"]) if (!have(tool)) missing.push(`${tool} (the oracle reads what is down, and lets go, with it)`);
  if (!have("xclip") && !have("xsel")) missing.push("xclip or xsel (the other program that copies and pastes in the clipboard's cases)");
  if (!have("xcompmgr") && !composited(display)) missing.push("xcompmgr (the compositor the mark's case runs under), or a compositing window manager running");
  if (wm !== undefined) {
    // The window the root names must still exist and name itself: a manager that exited can leave the root's
    // property behind (W5-1250).
    const named = (args) => /window id # (0x[0-9a-f]+)/i.exec(run("xprop", args, { DISPLAY: display }).stdout ?? "")?.[1];
    const checkWindow = named(["-root", "_NET_SUPPORTING_WM_CHECK"]);
    const running = checkWindow !== undefined && named(["-id", checkWindow, "_NET_SUPPORTING_WM_CHECK"]) === checkWindow;
    if (wm === "none" && running) missing.push(`no window manager on ${display}, and one is running`);
    if (wm !== "none" && !running) missing.push(`a window manager on ${display} (${wm}), and none says it is running`);
  }
}
if (["adapter-display/dist/index.js", "cli/dist/bin.js", "mcp/dist/bin.js"].some((one) => !existsSync(join(ROOT, "packages", one)))) {
  missing.push("a build: run pnpm -r build first");
}
if (missing.length > 0) {
  process.stderr.write(`This host is not ready for the X11 display suite. Missing:\n${missing.map((one) => `  - ${one}`).join("\n")}\n`);
  process.exit(2);
}

const env = {
  ...process.env,
  DISPLAY: display,
  YAM_X11_DISPLAY: display,
  YAM_X11_SUITE: "1",
  ...(wm === undefined ? {} : { YAM_X11_WM: wm }),
  ...(large === undefined ? {} : { YAM_X11_DISPLAY_LARGE: large }),
  ...(report === undefined ? {} : { YAM_X11_REPORT: resolve(report) }),
};
const scratch = mkdtempSync(join(tmpdir(), "yam-display-conformance-"));
/** One suite, as vitest runs it, and what it says it ran (its JSON report, beside the console's). */
const runSuite = (name, pkg, files) => {
  const json = join(scratch, `${name}.json`);
  const ran = spawnSync("pnpm", ["exec", "vitest", "run", ...files, "--reporter=default", "--reporter=json", `--outputFile.json=${json}`], { cwd: join(ROOT, "packages", pkg), env, stdio: "inherit" });
  let counts = { passed: 0, failed: 0, skipped: 0 };
  try {
    const read = JSON.parse(readFileSync(json, "utf8"));
    counts = { passed: read.numPassedTests ?? 0, failed: read.numFailedTests ?? 0, skipped: (read.numPendingTests ?? 0) + (read.numTodoTests ?? 0) };
  } catch {
    // No report: a suite that did not start. Its exit code says it failed.
  }
  return { suite: name, exit: ran.status, ...counts };
};
const suites = [runSuite("the X11 driver", "adapter-display", ["test/x11"]), runSuite("the seventeen over MCP", "mcp", ["test/x11-computer.test.ts"])];
rmSync(scratch, { recursive: true, force: true });
if (summary !== undefined) {
  const info = run("xdpyinfo", [], { DISPLAY: display }).stdout;
  writeFileSync(
    summary,
    `${JSON.stringify(
      {
        ranAt: new Date().toISOString(),
        host: { platform: process.platform, arch: process.arch, node: process.version },
        display: { name: display, size: /dimensions:\s+(\S+)/.exec(info)?.[1], depth: Number(/depth of root window:\s+(\d+)/.exec(info)?.[1]) },
        windowManager: wm ?? "unstated",
        suites,
      },
      null,
      2,
    )}\n`,
  );
}
process.exit(suites.every((one) => one.exit === 0) ? 0 : 1);
