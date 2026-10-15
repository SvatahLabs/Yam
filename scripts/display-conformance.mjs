#!/usr/bin/env node
/**
 * The X11 display driver's suite, on an X server this run may drive
 * (computer-control CA-K04; docs/ci.md §5's shape, as desktop-conformance.mjs
 * has it).
 *
 *   node scripts/display-conformance.mjs [--wm openbox|none] [--display :99]
 *                                        [--large :98] [--report <file.tsv>]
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
 * `--large` names a 2560×1600 server for the scaled cases. CA-K08 (wave 3b)
 * makes this a CI leg; until then it is run by hand, in Docker (progress/
 * wave-3a.md says how).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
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

const missing = [];
const run = (command, argv, env = {}) => spawnSync(command, argv, { encoding: "utf8", env: { ...process.env, ...env } });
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
  if (wm !== undefined) {
    const check = run("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { DISPLAY: display });
    const running = /window id/.test(check.stdout);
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
const suite = spawnSync("pnpm", ["exec", "vitest", "run", "test/x11"], { cwd: join(ROOT, "packages", "adapter-display"), env, stdio: "inherit" });
const computer = spawnSync("pnpm", ["exec", "vitest", "run", "test/x11-computer.test.ts"], { cwd: join(ROOT, "packages", "mcp"), env, stdio: "inherit" });
process.exit(suite.status === 0 && computer.status === 0 ? 0 : 1);
