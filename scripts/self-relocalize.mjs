#!/usr/bin/env node
/**
 * A binding *recorded* against the app relocalizes at variant 1 (T11.3).
 *
 *   node scripts/self-relocalize.mjs --project <a recorded self project>
 *
 * The third of T11.3's Validate items:
 *
 *   > a variant-1 rename relocalizes live.
 *
 * `YAM_A11Y_VARIANT=1` renames the Flows rail item to "Editor" and changes
 * nothing else about it — its id is the same, and the relocalizer is blind to
 * the id by design (LLD §16: it is the ground-truth key, and scoring on it
 * would let the check find the answer in the answer key). So what has to carry
 * the repair is the fingerprint the recorder wrote, and what says the repair is
 * *right* is that the element it proposes has the recorded id.
 *
 * Separate from `scripts/self-record.mjs` because it needs the app at a
 * different variant: a relocalization measured against the window the binding
 * was recorded from would measure nothing.
 *
 * ## On a profile and a broker of its own (W2U-40)
 *
 * The app it opens used to run on the person's own profile and broker state:
 * `open` passes the app none of this process's environment, and nothing named
 * either. It now runs on a throwaway profile (`scripts/lib/app-profile.mjs`)
 * with the broker state and stop registry inside it, removed at the end. And it
 * ends only what it started: it used to quit "Yam" by its bundle identifier and
 * `pkill` this build's executable, before and after, which reaches the person's
 * own Yam as readily. It reads the app by its name, so it refuses to start
 * beside a Yam it did not start, and it quits the one its profile names.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { besideAnotherYam, throwawayProfile, yamsRunning } from "./lib/app-profile.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const at = args.indexOf("--project");
const project = at < 0 ? join(ROOT, "evals", "self") : args[at + 1];
const bundle = join(ROOT, "apps", "desktop", "out", "Yam-darwin-arm64", "Yam.app");

const store = join(project, "bindings", "flows-rail-item.yaml");
if (!existsSync(store)) {
  process.stderr.write(`No recorded binding at ${store}. Run \`pnpm self:record --keep\` first.\n`);
  process.exit(2);
}

const { parse } = await import(pathToFileURL(join(ROOT, "node_modules", "yaml", "dist", "index.js")).href);
const { relocalize } = await import(pathToFileURL(join(ROOT, "packages", "bindings", "dist", "index.js")).href);
const { createSurface } = await import(pathToFileURL(join(ROOT, "packages", "surface", "dist", "index.js")).href);
const ax = await import(pathToFileURL(join(ROOT, "packages", "adapter-ax", "dist", "index.js")).href);
const { DEFAULT_CONFIG } = await import(pathToFileURL(join(ROOT, "packages", "schema", "dist", "index.js")).href);
ax.registerAxAdapter();

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const entry = parse(readFileSync(store, "utf8")).entries[0];
process.stderr.write(
  `recorded at variant 0: text ${JSON.stringify(entry.fingerprint.text)}, ` +
    `candidates ${entry.candidates.map((one) => one.by).join(", ")}\n`,
);

// It reads the app by its name: beside a Yam it did not start, it would read that one (W2U-40).
const others = yamsRunning("Yam");
if (others.length > 0) {
  process.stderr.write(`${besideAnotherYam("The relocalization check", others)}\n`);
  process.exit(2);
}
// A profile of its own, with a broker and a stop registry inside it; the app on it ended, and it removed, at exit.
const profile = throwawayProfile({ prefix: "yam-relocalize-profile-" });
process.on("exit", () => profile.remove());
/** The app this run opened, and only it: its own quit by process id, then a signal (W2U-40). */
const stop = () => profile.quit({ gracefulMs: 20_000, signalMs: 10_000 });

const environment = {
  YAM_A11Y: "1",
  YAM_A11Y_VARIANT: "1",
  YAM_CLI: join(ROOT, "packages", "cli", "dist", "bin.js"),
  YAM_APP_PROJECT: join(ROOT, "evals", "fixtures"),
};
const open = ["-n", "-F"];
for (const [name, value] of Object.entries(environment)) open.push("--env", `${name}=${value}`);
// The profile's broker and stop registry, named: `open` passes the app none of ours.
open.push(...profile.openEnv);
open.push("-a", bundle, "--args", ...profile.args);
spawnSync("open", open, { encoding: "utf8" });
await sleep(13_000);

const surface = await createSurface({
  ...DEFAULT_CONFIG,
  project: "self-relocalize",
  adapter: "ax",
  app: { processName: "Yam" },
  run: { ...DEFAULT_CONFIG.run, candidateTimeoutMs: 8_000 },
});
await surface.open({ processName: "Yam" });

const live = (await surface.snapshot()).nodes.find(
  (one) => one.native?.["automationId"] === "rail-flows",
);
process.stderr.write(`at variant 1 the same control is named ${JSON.stringify(live?.name)}\n`);

/*
 * The variant has to break the recorded candidate, or the case proves nothing:
 * a binding that still resolves has not been healed, it has simply not been
 * hurt.
 */
const byName = entry.candidates.find((one) => one.by === "role");
const stillResolves = byName === undefined ? [] : await surface.locate(byName);
process.stderr.write(
  `the recorded role+name candidate now resolves to ${stillResolves.length === 0 ? "no element" : stillResolves.length === 1 ? "1 element" : `${stillResolves.length} elements`}\n`,
);

const result = await relocalize(surface, entry.fingerprint, {
  preferRole: "button",
  // LLD §16: the ground-truth key can never help the repair.
  ignoreAttributes: ["automationId"],
});
const proposed =
  result.outcome === "relocalized" ? await surface.describe(result.match.ref) : undefined;
const key = proposed?.native?.["automationId"];
process.stderr.write(
  `relocalize: ${result.outcome}` +
    (result.outcome === "relocalized" ? ` ${result.match.score.total.toFixed(3)}` : "") +
    `; proposed ${key ?? "nothing"} against the recorded rail-flows\n`,
);

stop();
const ok = stillResolves.length === 0 && result.outcome === "relocalized" && key === "rail-flows";
process.stdout.write(
  ok
    ? "a binding recorded at variant 0 relocalized onto the right element at variant 1\n"
    : "the variant-1 relocalization did not hold\n",
);
process.exit(ok ? 0 : 1);
