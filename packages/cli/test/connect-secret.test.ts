/**
 * `yam surface connect --secret` keeps the value out of the audit (W1B-32).
 *
 * `connect` took no secrets, so a token in the address it opened, the endpoint
 * it joined or the program it started was kept in the audit's decision and
 * operation entries. The flag is `act`'s, and the broker withholds the value
 * the same way. Read here from the audit's own files, through the built
 * binary, on a broker and a registry of this file's own.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");
const io = { out: () => undefined, err: () => undefined };
const TOKEN = "tok-cli-3e81d20f";

let root: string;
let before: string | undefined;

beforeAll(async () => {
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-connect-secret-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "state");
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: join(root, "state") });
  // A registry of this file's own (PA-21), so no other suite's stop reaches its broker.
  await connectToBroker(io, { registry: join(root, "registry") });
}, 60_000);

afterAll(() => {
  const broker = discoverBroker(join(root, "state"));
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

function audit(): string {
  const dir = join(root, "state", "audit");
  if (!existsSync(dir)) return "";
  return readdirSync(dir)
    .filter((one) => one.endsWith(".jsonl"))
    .map((one) => readFileSync(join(dir, one), "utf8"))
    .join("");
}

describe("yam surface connect --secret (W1B-32)", () => {
  it("keeps a token in the address it opens out of the audit", () => {
    const ran = spawnSync(
      process.execPath,
      [CLI, "surface", "connect", "--url", `http://127.0.0.1:9/start?token=${TOKEN}`, "--secret", TOKEN, "--json"],
      { encoding: "utf8", env: process.env, timeout: 60_000 },
    );
    expect(`${ran.stdout}${ran.stderr}`, "the flag was refused").not.toContain("is not a flag");
    const kept = audit();
    expect(kept, "nothing was recorded of the connect").toContain("127.0.0.1:9");
    expect(kept, "the audit kept the token").not.toContain(TOKEN);
  }, 90_000);
});
