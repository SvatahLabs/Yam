#!/usr/bin/env node
/**
 * Requirements scenarios 3 and 13 of computer control, on an X server and an
 * account of their own (CA-K08; docs/spec/computer-control/requirements.md).
 *
 *   node scripts/display-scenarios.mjs [--display :99] [--report <file.tsv>]
 *                                      [--only 3|13]
 *
 * 3. **Headless CI.** The runner's setup makes `unattended` grants for this
 *    display and an hour, as design §5.3 has it — `yam access grant … --agent
 *    '*' --unattended --display :99 --until 1h`, naming the browser, which is
 *    in the sensitive set and so is covered only by a grant that names it.
 *    An unmodified MCP SDK client drives the input oracle page in a headed
 *    Chromium through `computer_*` alone. What the page received — trusted
 *    events at the screen points aimed at, and the text in its field — is
 *    read from the page, never from a tool's answer. No request is raised,
 *    and the audit records the batches and verifies.
 * 13. **A broker of its own.** An agent configuration sets
 *    `YAM_BROKER_STATE_DIR` to a folder of its own. Its broker appears in the
 *    person's Access state as not Yam's usual one, its agent's request
 *    reaches the person's `yam access watch`, and `yam stop` stops it.
 *
 * Both use the account's own Yam — its usual state and its registry, which is
 * what a person's views follow — so this refuses to run unless
 * `YAM_THROWAWAY_ACCOUNT=1` says the account is one nobody uses: a container,
 * or a CI runner. Never on a computer a person uses.
 *
 * Exit 0 when every scenario passed, 1 when one did not, 2 when this host
 * cannot run them.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");

const argv = process.argv.slice(2);
const option = (name) => {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
};
const display = option("--display") ?? process.env["DISPLAY"] ?? ":99";
const report = option("--report");
const only = option("--only");

const note = (line) => {
  process.stdout.write(`${line}\n`);
  if (report !== undefined) writeFileSync(report, `${line}\n`, { flag: "a" });
};
const cannot = (why) => {
  process.stderr.write(`This host cannot run the display scenarios: ${why}\n`);
  process.exit(2);
};

if (process.platform !== "linux") cannot(`they need Linux and an X server; this is ${process.platform}`);
if (process.env["YAM_THROWAWAY_ACCOUNT"] !== "1") {
  cannot("they use this account's own Yam — its usual state and its registry — so they run only where YAM_THROWAWAY_ACCOUNT=1 says nobody uses the account: a container or a CI runner");
}
if (process.env["YAM_BROKER_STATE_DIR"] !== undefined || process.env["YAM_TEST_REGISTRY"] !== undefined) {
  cannot("YAM_BROKER_STATE_DIR or YAM_TEST_REGISTRY is set, and these scenarios are about the account's own Yam");
}
if (spawnSync("xdpyinfo", ["-display", display], { encoding: "utf8" }).status !== 0) cannot(`no X server answers on ${display}`);

const env = { ...process.env, DISPLAY: display };
/** The command line, as a person's terminal runs it: in a pseudo-terminal, which is what makes it a person's view (design §3.3). */
const yamAsPerson = (...args) => spawnSync("python3", ["-I", PTY, process.execPath, CLI, ...args], { encoding: "utf8", env, timeout: 60_000 });
const json = (ran) => {
  const text = ran.stdout.trim();
  const start = text.indexOf("{");
  return start === -1 ? undefined : JSON.parse(text.slice(start));
};

/**
 * A module a package of the workspace depends on, as that package imports it
 * (the root depends on none of them): its folder in the package's
 * node_modules, and the entry its exports give `import`.
 */
async function importFrom(pkg, name, subpath = ".") {
  const dir = join(ROOT, "packages", pkg, "node_modules", name);
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const entry = manifest.exports?.[subpath];
  const file = typeof entry === "string" ? entry : (entry?.import?.default ?? entry?.import ?? entry?.default ?? (subpath === "." ? manifest.main : subpath));
  return await import(pathToFileURL(join(dir, file)).href);
}
const results = [];
const check = (scenario, what, ok, seen) => {
  results.push(ok);
  note(`${scenario}\t${ok ? "pass" : "FAIL"}\t${what}${seen === undefined ? "" : `\t${typeof seen === "string" ? seen : JSON.stringify(seen)}`}`);
};

/**
 * An agent, in a process tree of its own (`scripts/lib/display-agent.mjs`):
 * started detached through a shell that exits at once, so its parent is the
 * system's first process and nothing this script runs for the person is under
 * it. Under this script, the person's commands were the agent's (PA-02), and
 * were rightly refused.
 */
async function mcpClient(extraEnv = {}) {
  const folder = mkdtempSync(join(tmpdir(), "yam-display-agent-"));
  // The SDK gives a server a minimal environment unless told: Yam's variables go with it (W2-18).
  writeFileSync(join(folder, "env.json"), JSON.stringify({ ...env, ...extraEnv }));
  const host = join(ROOT, "scripts", "lib", "display-agent.mjs");
  spawnSync("sh", ["-c", `setsid "$0" "$1" "$2" > /dev/null 2>&1 < /dev/null &`, process.execPath, host, folder], { env });
  for (let waited = 0; waited < 300 && !existsSync(join(folder, "ready")); waited += 1) await new Promise((done) => setTimeout(done, 100));
  if (!existsSync(join(folder, "ready"))) throw new Error("the agent's host did not connect");
  const host_ = JSON.parse(readFileSync(join(folder, "ready"), "utf8"));
  let n = 0;
  return {
    folder,
    pid: host_.pid,
    parent: host_.parent,
    async callTool({ name, arguments: args }) {
      const at = n;
      n += 1;
      writeFileSync(join(folder, `call-${String(at)}.json`), JSON.stringify({ name, arguments: args }));
      const answer = join(folder, `answer-${String(at)}.json`);
      for (let waited = 0; waited < 1200 && !existsSync(answer); waited += 1) await new Promise((done) => setTimeout(done, 50));
      const read = JSON.parse(readFileSync(answer, "utf8"));
      if (read.error !== undefined) throw new Error(read.error);
      return read;
    },
    async close() {
      writeFileSync(join(folder, `call-${String(n)}.json`), JSON.stringify({ close: true }));
      await new Promise((done) => setTimeout(done, 1_000));
      try {
        process.kill(host_.pid, "SIGTERM");
      } catch {
        // It ended as asked.
      }
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
/** A process's ancestors, by /proc, nearest first. */
function ancestors(pid) {
  const out = [];
  for (let at = pid; at > 1 && out.length < 64; ) {
    let stat;
    try {
      stat = readFileSync(`/proc/${String(at)}/stat`, "utf8");
    } catch {
      break;
    }
    at = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
    out.push(at);
  }
  return out;
}
const call = async (client, name, args = {}) => {
  const answer = await client.callTool({ name, arguments: args });
  const text = answer.content.find((one) => one.type === "text")?.text ?? "{}";
  return { envelope: JSON.parse(text), content: answer.content };
};

async function scenario3() {
  const S = "3 headless CI";
  const { chromium } = await importFrom("adapter-display", "playwright");
  const { startSampleApp } = await importFrom("adapter-display", "sample-web");
  const app = await startSampleApp(0);
  const browser = await chromium.launch({
    headless: false,
    env,
    args: ["--window-position=0,0", "--window-size=1000,720", "--force-device-scale-factor=1", "--disable-smooth-scrolling"],
  });
  let client;
  try {
    const page = await browser.newPage({ viewport: null });
    await page.goto(`${app.origin}/oracle`);
    await page.waitForFunction(() => globalThis.oracle !== undefined);
    // The browser, as the decision point names its application: its executable's file name.
    const named = basename(chromium.executablePath()).toLowerCase();
    // The runner's setup (design §5.3): the runner owner's terminal, this display, an hour.
    for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) {
      const granted = yamAsPerson("access", "grant", permission, named, "--agent", "*", "--unattended", "--display", display, "--until", "1h");
      check(S, `the runner grants ${permission} on ${named}, unattended for ${display} and an hour`, granted.status === 0, granted.stdout.trim().split("\n").at(-1));
    }
    client = await mcpClient();
    check(S, "the agent's host is in a process tree of its own, not under this script", !ancestors(client.pid).includes(process.pid), ancestors(client.pid).join(" < "));
    const shot = await call(client, "computer_screenshot");
    check(S, "computer_screenshot succeeds with no person view", shot.envelope.status === "succeeded", shot.envelope.error?.message);
    const frame = shot.envelope.result?.frame;
    const toFrame = (p) => [Math.round((p.x - frame.origin.x) / frame.scale), Math.round((p.y - frame.origin.y) / frame.scale)];
    // Where the page's top-left is on the screen: a move the page receives says it.
    await page.evaluate(() => globalThis.oracle.clear());
    await call(client, "computer_mouse_move", { coordinate: toFrame({ x: 300, y: 300 }), screenshot: false });
    await page.waitForTimeout(200);
    const probe = (await page.evaluate(() => globalThis.oracle.events)).filter((one) => one.type === "mousemove").at(-1);
    check(S, "the page received the move, trusted", probe?.isTrusted === true, probe);
    const offset = { x: (probe?.screenX ?? 0) - (probe?.clientX ?? 0), y: (probe?.screenY ?? 0) - (probe?.clientY ?? 0) };
    const centre = async (id) => {
      const box = await page.locator(`#${id}`).boundingBox();
      return { x: Math.round(offset.x + box.x + box.width / 2), y: Math.round(offset.y + box.y + box.height / 2) };
    };
    await page.evaluate(() => globalThis.oracle.clear());
    const target = await centre("target");
    const clicked = await call(client, "computer_left_click", { coordinate: toFrame(target) });
    check(S, "computer_left_click on the target succeeds and returns the settled screen", clicked.envelope.status === "succeeded" && clicked.content.some((one) => one.type === "image"), clicked.envelope.error?.message);
    const field = await centre("field");
    await call(client, "computer_left_click", { coordinate: toFrame(field), screenshot: false });
    const typed = await call(client, "computer_type", { text: "Yam in CI", screenshot: false });
    check(S, "computer_type succeeds", typed.envelope.status === "succeeded", typed.envelope.error?.message);
    await page.waitForTimeout(300);
    const events = await page.evaluate(() => globalThis.oracle.events);
    const click = events.find((one) => one.type === "click" && one.target === "target");
    check(S, "the page received a trusted click on the target, within a pixel of the point", click?.isTrusted === true && Math.abs(click.screenX - target.x) <= Math.ceil(frame.scale) && Math.abs(click.screenY - target.y) <= Math.ceil(frame.scale), click);
    const value = await page.locator("#field").inputValue();
    check(S, "the field holds what was typed", value === "Yam in CI", value);
    // No prompt was raised, and the audit has the batches and verifies.
    const waiting = json(yamAsPerson("access", "requests", "--json"));
    check(S, "no request was raised", (waiting?.requests ?? []).length === 0, waiting?.requests?.map((one) => one.id));
    const log = json(yamAsPerson("access", "log", "--json"));
    const batches = (log?.entries ?? []).filter((one) => one.kind === "input");
    check(S, "the audit holds the batches", batches.length >= 3, `${String(batches.length)} input entries`);
    check(S, "the audit's text holds nothing typed", !JSON.stringify(log ?? {}).includes("Yam in CI"));
    const verified = yamAsPerson("access", "log", "--verify");
    check(S, "yam access log --verify passes", verified.status === 0, verified.stdout.trim().split("\n").at(-1));
  } finally {
    await client?.close().catch(() => undefined);
    await browser.close();
    await app.close();
  }
}

async function scenario13() {
  const S = "13 a broker of its own";
  const own = mkdtempSync(join(tmpdir(), "yam-s13-"));
  let client;
  let watch;
  let watched = "";
  try {
    // The agent's server, configured with a broker state of its own: its broker starts, and joins the account's list of copies.
    client = await mcpClient({ YAM_BROKER_STATE_DIR: own });
    const first = await call(client, "computer_screenshot");
    const request = first.envelope.error?.details?.accessRequest?.id;
    check(S, "the agent's broker asks for the screen, and says it asked", first.envelope.status === "refused" && typeof request === "string", first.envelope.error?.message);
    const status = json(yamAsPerson("access", "status", "--json"));
    const listed = (status?.brokers ?? []).find((one) => resolve(one.stateDir ?? "") === resolve(own));
    check(S, "the person's Access state lists the agent's broker, not as Yam's usual one", listed !== undefined && listed.canonical === false, status?.brokers);
    /*
     * The person's view: `yam access watch`, in a terminal of its own. Started
     * after the agent's broker, because a watch follows the copies that were
     * running when it started (W3B-02); what waits there it shows on opening.
     */
    watch = spawn("python3", ["-I", PTY, process.execPath, CLI, "access", "watch"], { env, stdio: ["pipe", "pipe", "pipe"] });
    watch.stdout.on("data", (chunk) => (watched += String(chunk)));
    for (let waited = 0; waited < 100 && (request === undefined || !watched.includes(request)); waited += 1) await new Promise((done) => setTimeout(done, 100));
    check(S, "its request reaches the person's yam access watch", request !== undefined && watched.includes(request), request !== undefined && watched.includes(request) ? request : watched.replace(/\s+/g, " ").slice(-800));
    const stopped = yamAsPerson("stop");
    check(S, "yam stop stops every copy of Yam on the account", stopped.status === 0, stopped.stdout.trim().split("\n").at(-1));
    const after = await call(client, "computer_screenshot");
    check(S, "the agent's next call is refused ACCESS_STOPPED", after.envelope.error?.code === "ACCESS_STOPPED", after.envelope.error);
    yamAsPerson("resume");
  } finally {
    await client?.close().catch(() => undefined);
    watch?.kill("SIGTERM");
    // The agent's broker outlives its server: ended by the pid the account's list gives it, then its folder removed.
    const listed = json(yamAsPerson("access", "status", "--json"))?.brokers ?? [];
    for (const one of listed.filter((each) => resolve(each.stateDir ?? "") === resolve(own))) {
      try {
        process.kill(one.pid, "SIGTERM");
      } catch {
        // Gone already.
      }
    }
    await new Promise((done) => setTimeout(done, 1_000));
    rmSync(own, { recursive: true, force: true });
  }
}

const wanted = only === undefined ? ["3", "13"] : only.split(",");
note(`display ${display}\tstart ${new Date().toISOString()}`);
if (wanted.includes("3")) await scenario3().catch((error) => check("3 headless CI", "ran to its end", false, String(error)));
if (wanted.includes("13")) await scenario13().catch((error) => check("13 a broker of its own", "ran to its end", false, String(error)));
note(`end ${new Date().toISOString()}\t${String(results.filter(Boolean).length)} of ${String(results.length)} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
