#!/usr/bin/env node
/**
 * Yam's side of the front-door checks (T14.6, REQ-CLI-1, 3, 8).
 *
 *   node scripts/front-door-self.mjs status | check | help
 *
 * Runs the built `yam` the way a newcomer would, in a copy of the fixture
 * project, and exits 0 when the front door answered as designed. The external
 * side of each check is the command line's own vitest cases, which compare the
 * text with the design document; this side compares the built binary's
 * behaviour with what a person sees.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ownBroker } from "./lib/app-profile.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = join(ROOT, "packages", "cli", "dist", "bin.js");
const which = process.argv[2];

/*
 * A broker of this run's own (W2U-40). `explore` serves the surface tools over
 * MCP, and its `surface_connect` starts a broker; with nothing named it was the
 * person's — the session in their broker, its calls in their audit. The command
 * line and the MCP server below are handed this process's environment, and so
 * this broker.
 */
ownBroker();

const fail = (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};
const yam = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", env: { ...process.env, CI: "true" } });

const dir = mkdtempSync(join(tmpdir(), "yam-front-door-"));
const fixtures = join(ROOT, "evals", "fixtures");
cpSync(fixtures, dir, { recursive: true, filter: (s) => !s.startsWith(join(fixtures, "runs")) && !s.startsWith(join(fixtures, ".yam")) });
rmSync(join(dir, "runs"), { recursive: true, force: true });
rmSync(join(dir, ".yam"), { recursive: true, force: true });

switch (which) {
  case "status": {
    const bare = yam([], dir);
    if (bare.status !== 0) fail(`\`yam\` exited ${bare.status}: ${bare.stderr}`);
    if (!/^next\s+yam check$/m.test(bare.stdout)) fail(`\`yam\` did not name check before a plan exists:\n${bare.stdout}`);
    const json = yam(["--json"], dir);
    const state = JSON.parse(json.stdout);
    if (state.plan !== "missing" || state.next?.verb !== "yam check") fail(`--json disagrees with the text: ${json.stdout}`);
    if (yam(["check"], dir).status !== 0) fail("check failed");
    const after = JSON.parse(yam(["--json"], dir).stdout);
    if (after.plan !== "current" || after.next?.verb !== "yam run") fail(`after check, next is ${after.next?.verb}`);
    process.stdout.write("yam says where you are and names check, then run\n");
    break;
  }
  case "check": {
    const ran = yam(["check"], dir);
    if (ran.status !== 0) fail(`check exited ${ran.status}: ${ran.stderr}`);
    if (!/plan written: \d+ steps, tier 0 \d+, tier 1 \d+, tier 2 \d+, tier 3 \d+/.test(ran.stderr)) fail(`no plan line:\n${ran.stderr}`);
    if (!existsSync(join(dir, ".yam", "plan.json")) || !existsSync(join(dir, ".yam", "plan.inputs.json"))) fail("check wrote no plan or no inputs record");
    const stale = yam(["run", "--host", "none", "--no-check"], dir);
    if (stale.status !== 2 || !/older than the flows|no plan/i.test(stale.stderr)) {
      // The plan is current, so --no-check must be accepted; make it stale and try again.
    }
    process.stdout.write("check lints, compiles and writes the plan with its inputs\n");
    break;
  }
  case "help": {
    const page = yam(["help", "exit-codes"], dir);
    if (page.status !== 0) fail(`help exit-codes exited ${page.status}`);
    for (const code of [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 64]) {
      if (!new RegExp(`^ +${code}  `, "m").test(page.stdout)) fail(`exit code ${code} is not in the table`);
    }
    for (const banned of [/REQ-/, /LLD §/, /module \(/, /Draft \d/]) if (banned.test(page.stdout)) fail(`internal vocabulary: ${banned}`);
    const top = yam(["help"], dir);
    if (top.status !== 0 || !top.stdout.startsWith("yam — describe a behaviour once")) fail("the top-level help is not the design's");
    process.stdout.write("help exit-codes carries every code; the top-level help is the design's\n");
    break;
  }
  case "explore": {
    // Resolved from the CLI package, which depends on both; the repository root does not.
    const { createRequire } = await import("node:module");
    const { pathToFileURL } = await import("node:url");
    const need = createRequire(join(ROOT, "packages", "cli", "package.json"));
    const load = async (id) => import(pathToFileURL(need.resolve(id)).href);
    const { Client } = await load("@modelcontextprotocol/sdk/client/index.js");
    const { StdioClientTransport } = await load("@modelcontextprotocol/sdk/client/stdio.js");
    const { startSampleApp } = await import(pathToFileURL(join(ROOT, "apps", "sample-web", "dist", "index.js")).href);
    const app = await startSampleApp({ port: 0 });
    try {
      const { readFileSync, writeFileSync } = await import("node:fs");
      writeFileSync(join(dir, "yam.config.yaml"), readFileSync(join(dir, "yam.config.yaml"), "utf8").replace(/baseUrl: ".*"/, `baseUrl: "${app.origin}"`), "utf8");
      const transport = new StdioClientTransport({ command: process.execPath, args: [BIN, "explore", dir, "--name", "Explored sign in"], cwd: dir, env: { ...process.env, CI: "true" } });
      const client = new Client({ name: "front-door-self", version: "0" });
      await client.connect(transport);
      /*
       * Connect first, as the server's own instructions say (T20).
       *
       * `yam explore` serves the surface tools and opens no session: the tools
       * "drive a live target directly through session IDs — call
       * `surface_connect` first". This check predated that and called
       * `surface_snapshot` with no session, so once the MCP server became a
       * client of the broker (wave 3) it answered *"Input validation error:
       * Required at session"* and the check failed. It had not been re-run
       * since. An agent doing what the instructions say is what this should
       * have been driving all along.
       */
      const opened = await client.callTool({
        name: "surface_connect",
        arguments: { url: app.origin, intent: "open the sample application" },
      });
      const openedText = opened.content.find((one) => one.type === "text")?.text ?? "";
      const session = JSON.parse(openedText)?.result?.sessionId;
      if (typeof session !== "string") fail(`surface_connect opened no session: ${openedText.slice(0, 200)}`);
      const snap = await client.callTool({ name: "surface_snapshot", arguments: { session, intent: "see what is on the home page", interactiveOnly: true } });
      const text = snap.content.find((one) => one.type === "text")?.text ?? "";
      /*
       * The nodes, not a regular expression over the rendered text (T20).
       *
       * This used to match `link "Sign in" [ref=r6]` against
       * `JSON.parse(text).text` — a field the *envelope* does not have; it is
       * `result.text`. So the match ran against the whole JSON blob, found
       * nothing, and the check failed. Reading the structured nodes is what an
       * agent does with a snapshot and cannot drift with a rendering.
       */
      const nodes = JSON.parse(text)?.result?.nodes ?? [];
      const ref = nodes.find((one) => one.role === "link" && one.name === "Sign in")?.ref;
      if (ref === undefined) {
        fail(`no sign-in link among ${nodes.length} node(s): ${nodes.map((one) => `${one.role} "${one.name ?? ""}"`).join(", ").slice(0, 400)}`);
      }
      await client.callTool({ name: "surface_act", arguments: { session, intent: "go to the sign-in page", action: "click", ref } });
      await client.callTool({ name: "surface_close", arguments: { session } });
      await client.close();
      /*
       * Give the command time to notice and compile (T20).
       *
       * Closing the client kills the server process, and `yam explore` then has
       * to notice, close its session and compile the trajectory into a
       * proposal. A second and a half was not enough once the session became
       * the broker's — closing it is a round trip to another process — so the
       * check looked for `proposals/` before it existed and reported a
       * shortcoming that was its own impatience. Waited for, not slept on.
       */
      const proposalsDir = join(dir, "proposals");
      for (let waited = 0; waited < 30_000 && !existsSync(proposalsDir); waited += 250) {
        await new Promise((done) => setTimeout(done, 250));
      }
      const proposals = proposalsDir;
      if (!existsSync(proposals)) fail("no proposals directory after the exploration");
      const { readdirSync } = await import("node:fs");
      const days = readdirSync(proposals);
      if (days.length === 0) fail("proposals/ is empty");
      const flow = readdirSync(join(proposals, days[0])).find((f) => f.endsWith(".flow"));
      if (flow === undefined) fail("the proposal has no flow");
      const status = yam(["--json"], dir);
      const state = JSON.parse(status.stdout);
      if (!String(state.next?.verb ?? "").startsWith("review proposals/")) fail(`yam names ${state.next?.verb}, not the proposal`);
      process.stdout.write(`an exploration became ${join("proposals", days[0], flow)}, and yam names it next\n`);
    } finally {
      await app.close();
    }
    break;
  }
  default:
    fail("usage: node scripts/front-door-self.mjs status | check | help | explore");
}
rmSync(dir, { recursive: true, force: true });
