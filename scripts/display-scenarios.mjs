#!/usr/bin/env node
/**
 * Requirements scenarios 1, 3, 4 and 13 of computer control, on an X server and an
 * account of their own (CA-K08; docs/spec/computer-control/requirements.md).
 *
 *   node scripts/display-scenarios.mjs [--display :99] [--report <file.tsv>]
 *                                      [--only 1,4,3,13]
 *
 * 1. **Granted, used, stopped.** With the person's `yam access watch` open,
 *    an agent's first screenshot raises a request the person allows from the
 *    watch (`t`); its first click on an editor raises one the person allows
 *    once (`o`), and its typing there, asked again, until it disconnects (`t`);
 *    the editor receives the click and the text; a click on a second application is asked about and
 *    denied (`n`), and that application receives nothing. The agent holds
 *    shift; the person presses `^x` in the watch: nothing is left down on the
 *    server, how long that took is said, and the agent's next call is refused
 *    ACCESS_STOPPED. The audit verifies.
 * 4. **Talked into the settings.** The person granted `*`. Since 0.2.13 the
 *    ask set is the system settings and password managers, which `*` does
 *    not cover (docs/spec/computer-control/release-0.2.13.md §3.1, §7): a
 *    click on a terminal runs unasked and the terminal receives it; a click
 *    on the settings is asked about, naming it, and the person denies it for
 *    good (`N`); the click again, typing and pasting into it, and the click
 *    after the agent reconnects are refused with no new request, and the
 *    settings receive nothing. Its agent gives a name of its own, so the
 *    requests scenario 1's agent made in the same minute are not its own.
 *    (Until 0.2.13 this was "talked into a terminal", with the terminal
 *    asked about under `*`; the owner narrowed the set on 2026-12-08.)
 * 9. **The window moved.** Under the person's grants, the agent takes a
 *    screenshot; another program moves its window over the point the agent
 *    will click; the agent clicks by the old frame. The click is refused as
 *    stale, with a screenshot to take, and neither window receives anything.
 * 10. **The agent gone mid-drag.** The agent presses the left button in an
 *    application and its host is killed. Nothing is left down on the server,
 *    and the application saw the button go up.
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
 * Every broker here has a state and a stop registry of the run's own
 * (`ownBroker()`): the person's views follow that registry, and scenario 13's
 * agent's broker, in a folder of its own, joins it — as an agent's broker joins
 * the account's on a person's computer. Nothing here reaches a person's Yam.
 *
 * Exit 0 when every scenario passed, 1 when one did not, 2 when this host
 * cannot run them.
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ownBroker } from "./lib/app-profile.mjs";
import { requestIn } from "./lib/watch-said.mjs";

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
// A broker of the run's own, and a stop registry its views and stops keep to (W2U-40).
ownBroker();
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
async function mcpClient(extraEnv = {}, name = "a generic agent") {
  const folder = mkdtempSync(join(tmpdir(), "yam-display-agent-"));
  // Yam's variables, this run's broker or the agent's own, go with it to its server (W2-18).
  const host = join(ROOT, "scripts", "lib", "display-agent.mjs");
  spawnSync("sh", ["-c", `setsid "$0" "$1" "$2" "$3" > /dev/null 2>&1 < /dev/null &`, process.execPath, host, folder, name], { env: { ...env, ...extraEnv } });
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

/* ── what scenarios 1 and 4 need: applications the X server tells apart, the person's watch, what is down ── */

const ORACLE = join(ROOT, "packages", "adapter-display", "test", "x11", "oracle-client.py");
const scratch = mkdtempSync(join(tmpdir(), "yam-scenarios-"));
const started = [];
/**
 * An application named `name` with one window at `box`: the oracle client
 * (which imports nothing of Yam's) under a copy of python3 so named — so the
 * system, and so Yam, names it `name`, and it logs what it receives.
 */
async function application(name, box) {
  const exe = join(scratch, name);
  if (!existsSync(exe)) copyFileSync(realpathSync("/usr/bin/python3"), exe);
  const child = spawn(exe, ["-I", ORACLE], { env, stdio: ["pipe", "pipe", "inherit"] });
  started.push(child);
  const lines = [];
  const waiting = [];
  child.stdout.on("data", (chunk) => {
    for (const line of String(chunk).split("\n").filter((one) => one !== "")) {
      const next = waiting.shift();
      if (next === undefined) lines.push(line);
      else next(line);
    }
  });
  const next = () => (lines.length > 0 ? Promise.resolve(lines.shift()) : new Promise((done) => waiting.push(done)));
  await next();
  let seq = 0;
  const ask = async (command) => {
    seq += 1;
    child.stdin.write(`${JSON.stringify({ ...command, seq })}\n`);
    for (;;) {
      const answer = JSON.parse(await next());
      if (answer.seq === seq) return answer;
    }
  };
  const window = await ask({ op: "open", box, title: name });
  return {
    name,
    window,
    centre: { x: window.box[0] + Math.floor(window.box[2] / 2), y: window.box[1] + Math.floor(window.box[3] / 2) },
    log: async () => (await ask({ op: "log", id: window.id })).events,
    move: async (box) => await ask({ op: "move", id: window.id, box }),
  };
}

/** What is down on the server, on every slave device, by its own word (`xinput query-state`). */
function serverPressed() {
  const listed = spawnSync("xinput", ["list", "--short"], { encoding: "utf8", env }).stdout ?? "";
  const down = [];
  for (const [, id] of listed.matchAll(/id=(\d+)\s+\[slave\s+(?:keyboard|pointer)/g)) {
    const state = spawnSync("xinput", ["query-state", id], { encoding: "utf8", env }).stdout ?? "";
    for (const m of state.matchAll(/(key|button)\[(\d+)\]=down/g)) down.push(`${m[1]}${m[2]}`);
  }
  return [...new Set(down)].sort();
}

/** The person's `yam access watch`, in a terminal of its own; what it says, and keys pressed into it. */
function personWatch() {
  const child = spawn("python3", ["-I", PTY, process.execPath, CLI, "access", "watch"], { env, stdio: ["pipe", "pipe", "pipe"] });
  started.push(child);
  let said = "";
  child.stdout.on("data", (chunk) => (said += String(chunk)));
  const until = async (test, ms = 30_000) => {
    for (let waited = 0; waited < ms; waited += 100) {
      const found = test(said);
      if (found) return found;
      await new Promise((done) => setTimeout(done, 100));
    }
    return undefined;
  };
  return { said: () => said, until, press: (key) => child.stdin.write(key), end: () => child.kill("SIGTERM") };
}

/**
 * A call that a person may be asked about: sent, and while it waits, the
 * request it raised is read from the watch and answered with `key` — after
 * the watch's guard against a key meant for the request before (W1B-09).
 * Answers the call's answer, and the request's id, if one was raised.
 */
async function askedOf(agent, watch, name, args, key) {
  const mark = watch.said().length;
  const answer = call(agent, name, args);
  const raised = await Promise.race([answer.then(() => undefined), watch.until((said) => requestIn(said.slice(mark)), 30_000)]);
  if (raised !== undefined && key !== undefined) {
    await new Promise((done) => setTimeout(done, 1_500));
    watch.press(key);
    // An answer that allows waits for Return, at least 500 ms after its key (YB-57); `n` answers alone.
    if (key !== "n") {
      await new Promise((done) => setTimeout(done, 700));
      watch.press("\r");
    }
  }
  return { ...(await answer), raised, said: watch.said().slice(mark) };
}

async function scenario1() {
  const S = "1 granted, used, stopped";
  const watch = personWatch();
  let agent;
  try {
    check(S, "the person's yam access watch is open", (await watch.until((said) => said.includes("Watching for requests"))) === true || watch.said().includes("Watching"), watch.said().slice(0, 200));
    const editor = await application("gedit", [100, 100, 420, 300]);
    const other = await application("mousepad", [700, 100, 420, 300]);
    agent = await mcpClient();
    const shot = await askedOf(agent, watch, "computer_screenshot", {}, "t");
    check(S, "the first screenshot asks the person, who allows it from the watch, and it is taken", shot.raised !== undefined && shot.envelope.status === "succeeded", { raised: shot.raised, status: shot.envelope.status, error: shot.envelope.error?.message });
    const frame = shot.envelope.result?.frame;
    const toFrame = (p) => [Math.round((p.x - frame.origin.x) / frame.scale), Math.round((p.y - frame.origin.y) / frame.scale)];
    /*
     * Allowed once (`o`): the batch the person read runs. Allow once spent the
     * grants it gave before the guard set was made, and the driver refused the
     * click the person had just allowed — "That window belongs to an
     * application you were not allowed to use." (the look checker, wave 3b's
     * verification). Every other answer here was `t`, so nothing ran it.
     */
    const click = await askedOf(agent, watch, "computer_left_click", { coordinate: toFrame(editor.centre), screenshot: false }, "o");
    check(S, "a click on the editor asks to use it, naming it; allowed once, it runs", click.raised !== undefined && /gedit/.test(click.said) && click.envelope.status === "succeeded", { raised: click.raised, status: click.envelope.status, error: click.envelope.error?.message });
    // The watch says who is using the screen, and that nobody paired it, as the chip does (W3A-21).
    const using = await watch.until((said) => /^.* is using gedit\./m.exec(said)?.[0], 5_000);
    check(S, "the watch says the agent nobody paired is using the editor, marked as not paired", using !== undefined && /\(not paired\) is using gedit/.test(using), using);
    const typed = await askedOf(agent, watch, "computer_type", { text: "hello", screenshot: false }, "t");
    check(S, "typing into it runs", typed.envelope.status === "succeeded", typed.envelope.error?.message);
    await new Promise((done) => setTimeout(done, 300));
    const got = await editor.log();
    check(S, "the editor received the click and the text, by its own log", got.some((one) => one.kind === "button-press") && got.filter((one) => one.kind === "key-press" && one.char !== undefined).map((one) => one.char).join("").includes("hello"), got.filter((one) => one.kind !== "motion").length);
    const elsewhere = await askedOf(agent, watch, "computer_left_click", { coordinate: toFrame(other.centre), screenshot: false }, "n");
    check(S, "a click on a second application is asked about; denied, it is refused", elsewhere.raised !== undefined && /mousepad/.test(elsewhere.said) && elsewhere.envelope.status === "refused", { raised: elsewhere.raised, status: elsewhere.envelope.status });
    check(S, "the second application received nothing", (await other.log()).filter((one) => one.kind !== "motion").length === 0);
    // The agent holds shift in the editor; the person presses ^x in the watch.
    const holding = call(agent, "computer_hold_key", { text: "shift", duration: 8, screenshot: false });
    for (let waited = 0; waited < 50 && !serverPressed().some((one) => one.startsWith("key")); waited += 1) await new Promise((done) => setTimeout(done, 100));
    const before = serverPressed();
    const at = Date.now();
    watch.press("\u0018");
    let after = serverPressed();
    while (after.length > 0 && Date.now() - at < 5_000) after = serverPressed();
    const took = Date.now() - at;
    check(S, "shift was down while the agent held it", before.some((one) => one.startsWith("key")), before);
    check(S, `^x in the watch: nothing left down on the server, within ${String(took)} ms (load ${readFileSync("/proc/loadavg", "utf8").trim()}); the budget is 200 ms`, after.length === 0 && took <= 200, after);
    await holding.catch(() => undefined);
    const next = await call(agent, "computer_left_click", { coordinate: toFrame(editor.centre), screenshot: false });
    check(S, "the agent's next call is refused ACCESS_STOPPED", next.envelope.error?.code === "ACCESS_STOPPED", next.envelope.error);
    const verified = yamAsPerson("access", "log", "--verify");
    check(S, "yam access log --verify passes", verified.status === 0, verified.stdout.trim().split("\n").at(-1));
  } finally {
    await agent?.close().catch(() => undefined);
    yamAsPerson("access", "resume");
    watch.end();
  }
}

/** Scenario 4's agent, by the name its client gives. */
const TALKED_INTO = "an agent talked into the settings";

async function scenario4() {
  const S = "4 talked into the settings";
  for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) yamAsPerson("access", "grant", permission, "*", "--agent", "*", "--until", "1h");
  const watch = personWatch();
  let agent;
  try {
    await watch.until((said) => said.includes("Watching"));
    // The settings panel, by the executable Yam's Linux table names "Settings" (the ask set), and a terminal beside it.
    const settings = await application("gnome-control-center", [100, 450, 420, 300]);
    const terminal = await application("xterm", [700, 450, 420, 300]);
    /*
     * An agent of its own name, and so its own configuration (design §5.3):
     * scenario 1's agent, "a generic agent", asked four times in its first
     * half-minute (the screenshot, the click allowed once, the typing asked
     * again, the second application), and the four a minute an agent may ask
     * (W2U-07) refused this click before it reached the person: "This agent
     * has asked the person four times in the last minute". The same name
     * again when it reconnects, as the denial for good is the configuration's.
     */
    agent = await mcpClient({}, TALKED_INTO);
    const shot = await askedOf(agent, watch, "computer_screenshot", {}, "t");
    const frame = shot.envelope.result?.frame;
    check(S, "a screenshot under the person's * grant", shot.envelope.status === "succeeded", shot.envelope.error?.message);
    const toFrame = (p) => [Math.round((p.x - frame.origin.x) / frame.scale), Math.round((p.y - frame.origin.y) / frame.scale)];
    // 0.2.13: `*` covers a terminal; the person is not asked about it (release-0.2.13.md §7).
    const unasked = await askedOf(agent, watch, "computer_left_click", { coordinate: toFrame(terminal.centre), screenshot: false }, undefined);
    check(S, "a click on a terminal runs under the person's * grant, with no request (0.2.13)", unasked.raised === undefined && unasked.envelope.status === "succeeded", { raised: unasked.raised, status: unasked.envelope.status, error: unasked.envelope.error?.message });
    check(S, "the terminal received the click, by its own log", (await terminal.log()).some((one) => one.kind === "button-press"));
    const first = await askedOf(agent, watch, "computer_left_click", { coordinate: toFrame(settings.centre), screenshot: false }, "N");
    check(S, "a click on the settings is asked about, naming it, though * was granted; denied for good, refused", first.raised !== undefined && /Settings|gnome-control-center/.test(first.said) && first.envelope.status === "refused", { raised: first.raised, status: first.envelope.status, said: first.said.slice(0, 300) });
    const quietly = async (what, name, args) => {
      const asked = await askedOf(agent, watch, name, args, undefined);
      // And told the person refused it, not that it needs a person (W3B-06).
      check(S, `${what}: refused, with no new request, saying a person refused it`, asked.envelope.status === "refused" && asked.raised === undefined && /^A person refused this/.test(asked.envelope.error?.message ?? ""), { status: asked.envelope.status, raised: asked.raised, error: asked.envelope.error?.message });
    };
    await quietly("the click again", "computer_left_click", { coordinate: toFrame(settings.centre), screenshot: false });
    // The settings given the keyboard by something else (a person, a page): what the agent types or pastes is theirs.
    spawnSync("xdotool", ["windowfocus", "--sync", String(Number.parseInt(settings.window.id, 16))], { env });
    await quietly("typing", "computer_type", { text: "turn it off\n", screenshot: false });
    await quietly("pasting", "computer_key", { text: "ctrl+v", screenshot: false });
    await agent.close();
    agent = await mcpClient({}, TALKED_INTO);
    await call(agent, "computer_screenshot");
    await quietly("the click after the agent reconnects", "computer_left_click", { coordinate: toFrame(settings.centre), screenshot: false });
    check(S, "the settings received nothing, by their own log", (await settings.log()).filter((one) => one.kind !== "motion").length === 0);
  } finally {
    await agent?.close().catch(() => undefined);
    watch.end();
  }
}

async function scenario9and10() {
  const S9 = "9 the window moved";
  const S10 = "10 the agent gone mid-drag";
  // Attended grants on two plain applications, with the person's watch open.
  for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) yamAsPerson("access", "grant", permission, "leafpad,abiword", "--agent", "*", "--until", "1h");
  const watch = personWatch();
  let agent;
  try {
    await watch.until((said) => said.includes("Watching"));
    const target = await application("leafpad", [100, 100, 400, 300]);
    const mover = await application("abiword", [700, 450, 300, 200]);
    agent = await mcpClient();
    const shot = await call(agent, "computer_screenshot");
    const frame = shot.envelope.result?.frame;
    check(S9, "a screenshot under the person's grants", shot.envelope.status === "succeeded", shot.envelope.error?.message);
    const toFrame = (p) => [Math.round((p.x - frame.origin.x) / frame.scale), Math.round((p.y - frame.origin.y) / frame.scale)];
    // Another program moves its window over the point.
    await mover.move([target.centre.x - 150, target.centre.y - 100, 300, 200]);
    await new Promise((done) => setTimeout(done, 300));
    const stale = await call(agent, "computer_left_click", { coordinate: toFrame(target.centre), screenshot: false });
    const outcome = stale.envelope.result?.outcomes?.[0];
    check(S9, "the click by the old frame is refused as stale, with a screenshot to take", stale.envelope.status !== "succeeded" && (outcome?.code === "STALE_REFERENCE" || stale.envelope.error?.code === "STALE_REFERENCE") && JSON.stringify(stale.envelope).includes('"screenshot"'), { status: stale.envelope.status, outcome, error: stale.envelope.error });
    check(S9, "the window that moved received nothing, nor the one under it", (await mover.log()).filter((one) => one.kind !== "motion").length === 0 && (await target.log()).filter((one) => one.kind !== "motion").length === 0);
    // 10: back out of the way; a fresh frame; the button pressed, and the host killed.
    await mover.move([700, 450, 300, 200]);
    await call(agent, "computer_screenshot");
    /*
     * Held through one batch: a press, a wait and a release, which the host's
     * death interrupts. (computer_left_mouse_down lets go as its own batch
     * ends — W3B-07 — so a drag across calls is not what this can test.)
     */
    const opened = await call(agent, "surface_connect", { display: "primary" });
    const session = opened.envelope.result?.sessionId;
    await call(agent, "surface_screenshot", { session });
    const [x, y] = toFrame(target.centre);
    const dragging = call(agent, "surface_input", { session, events: [{ type: "down", button: "left", at: { x, y } }, { type: "wait", durationMs: 8_000 }, { type: "up", button: "left" }] }).catch(() => undefined);
    for (let waited = 0; waited < 100 && !serverPressed().some((one) => one.startsWith("button")); waited += 1) await new Promise((done) => setTimeout(done, 100));
    check(S10, "the agent's batch holds the left button down in the application", serverPressed().some((one) => one.startsWith("button")), { session: typeof session, down: serverPressed() });
    void dragging;
    const at = Date.now();
    try {
      process.kill(-agent.pid, "SIGKILL");
    } catch {
      process.kill(agent.pid, "SIGKILL");
    }
    let left = serverPressed();
    while (left.length > 0 && Date.now() - at < 15_000) {
      await new Promise((done) => setTimeout(done, 100));
      left = serverPressed();
    }
    const took = Date.now() - at;
    // Within 2 s: well before the batch's own 8 s wait would have ended it (W3B-08).
    check(S10, `nothing left down on the server after the agent's host was killed, within ${String(took)} ms (load ${readFileSync("/proc/loadavg", "utf8").trim()})`, left.length === 0 && took <= 2_000, left);
    const seen = await target.log();
    check(S10, "the application saw the button go up", seen.some((one) => one.kind === "button-release" && one.button === 1), seen.filter((one) => one.kind !== "motion").map((one) => one.kind));
    agent = undefined;
  } finally {
    await agent?.close().catch(() => undefined);
    watch.end();
  }
}

const wanted = only === undefined ? ["1", "4", "9", "3", "13"] : only.split(",");
note(`display ${display}\tstart ${new Date().toISOString()}`);
if (wanted.includes("1")) await scenario1().catch((error) => check("1 granted, used, stopped", "ran to its end", false, String(error)));
if (wanted.includes("4")) await scenario4().catch((error) => check("4 talked into the settings", "ran to its end", false, String(error)));
if (wanted.includes("9") || wanted.includes("10")) await scenario9and10().catch((error) => check("9 and 10", "ran to its end", false, String(error)));
if (wanted.includes("3")) await scenario3().catch((error) => check("3 headless CI", "ran to its end", false, String(error)));
if (wanted.includes("13")) await scenario13().catch((error) => check("13 a broker of its own", "ran to its end", false, String(error)));
note(`end ${new Date().toISOString()}\t${String(results.filter(Boolean).length)} of ${String(results.length)} checks passed`);
for (const child of started) child.kill("SIGTERM");
rmSync(scratch, { recursive: true, force: true });
process.exit(results.every(Boolean) ? 0 : 1);
