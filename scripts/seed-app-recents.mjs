#!/usr/bin/env node
/**
 * Put a project into the Recent list of the person's own Yam (T11.2, T11.4).
 *
 *   node scripts/seed-app-recents.mjs --my-profile [--project evals/fixtures]
 *
 * **This writes the profile of the person who runs it** — their own Yam's
 * `preferences.json` — and that is what it is for. It is the one script here
 * that reaches into the person's profile on purpose, and so it does nothing
 * unless told so with `--my-profile`, and nothing at all under a test runner,
 * which must never write a person's profile whatever it is told (W2U-40).
 *
 * Why it exists: `evals/self`'s flows open the fixtures project **through the
 * app's own Recent list**, because that is the gesture a person makes and the
 * one T11.2's Validate names, and the accessibility side of `yam eval self`
 * still starts the app from `evals/self/yam.config.yaml` on the person's own
 * profile (W2-06, open). On a machine where nobody has opened a project the
 * list is empty and the first sentence of every self flow has nothing to
 * click; on a person's, it is whatever they opened last. `pnpm self` and CI's
 * self-parity job run this first, with the flag: on a hosted runner the
 * profile is nobody's. Every other harness that needs the list — the copies
 * `self-record` and `self-parity-bite` run, `yam eval self`'s attaching side —
 * seeds a throwaway profile of its own instead (`scripts/lib/app-profile.mjs`),
 * and this goes when W2-06 gives the accessibility side one too.
 *
 * It writes that one entry, in the shape `withRecentProject` writes it, and
 * nothing else: the theme and the window size are left as they are, and a
 * project already in the list is moved to the front rather than duplicated.
 *
 * The alternative was `YAM_APP_PROJECT`, which opens a project *for* the app
 * on ready — and then the welcome screen never appears and the flow is not
 * about the Recent list at all. Seeding the list and clicking it is the flow
 * the Validate item asks for.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

/** The runners whose tests must never reach a person's profile, by the variable each sets. */
const runner = ["VITEST", "JEST_WORKER_ID", "NODE_TEST_CONTEXT"].find((name) => (process.env[name] ?? "") !== "");
if (runner !== undefined) {
  process.stderr.write(
    `seed-app-recents writes the Recent list of the person running it, and a test runner is running it (${runner} is set). ` +
      "A test gives the app a throwaway profile with its Recent list already in it: `throwawayProfile({ recentProjects })` " +
      "in scripts/lib/app-profile.mjs.\n",
  );
  process.exit(2);
}
if (!args.includes("--my-profile")) {
  process.stderr.write(
    "seed-app-recents writes your own Yam's Recent list (its preferences.json), so it asks first.\n" +
      "Run it with --my-profile if that is what you want; a harness that needs the list seeds a throwaway profile instead.\n",
  );
  process.exit(2);
}

const at = args.indexOf("--project");
const project = resolve(at < 0 ? join(ROOT, "evals", "fixtures") : args[at + 1]);

/** Where Electron puts the app's user data, per platform. */
const userData =
  process.platform === "darwin"
    ? join(homedir(), "Library", "Application Support", "Yam")
    : process.platform === "win32"
      ? join(process.env["APPDATA"] ?? homedir(), "Yam")
      : join(process.env["XDG_CONFIG_HOME"] ?? join(homedir(), ".config"), "Yam");

const path = join(userData, "preferences.json");
let preferences = { theme: "system", window: { width: 1280, height: 860 }, recentProjects: [] };
if (existsSync(path)) {
  try {
    preferences = { ...preferences, ...(JSON.parse(readFileSync(path, "utf8")) ?? {}) };
  } catch {
    // A file nobody can read is the defaults, exactly as the app treats it.
  }
}

const recent = [
  project,
  ...(preferences.recentProjects ?? []).filter((one) => resolve(one) !== project),
].slice(0, 10);

mkdirSync(userData, { recursive: true });
writeFileSync(path, `${JSON.stringify({ ...preferences, recentProjects: recent }, null, 2)}\n`, "utf8");
process.stdout.write(`${project} is the app's first recent project (${path})\n`);
