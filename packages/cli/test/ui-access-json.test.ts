/**
 * `yam ui --screen access --json`: what it prints, and how it exits (CA-U02;
 * W2-26).
 *
 * It prints the model's state. So a view that reached neither the service nor
 * the broker says so, and exits failed — rather than printing the state of a
 * broker that had nothing to say, "0 agents · 0 requests · 0 grants", and
 * exiting 0.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const FIXTURES = join(HERE, "..", "..", "..", "evals", "fixtures");

describe("yam ui --screen access --json (W2-26)", () => {
  it("says the broker or its service could not be reached, and exits failed, when nothing answered", () => {
    const root = mkdtempSync(join(tmpdir(), "yam-ui-access-json-"));
    try {
      // A port nothing listens on: no service there, and so no broker behind it.
      const ran = spawnSync(process.execPath, [CLI, "ui", FIXTURES, "--screen", "access", "--json", "--url", "http://127.0.0.1:9", "--token", "x"], {
        encoding: "utf8",
        env: { ...process.env, YAM_BROKER_STATE_DIR: join(root, "state"), YAM_STOP_REGISTRY: join(root, "registry") },
        timeout: 60_000,
      });
      const printed = JSON.parse(ran.stdout) as { state: { error?: string; subtitle: string } };
      expect(printed.state.error).toMatch(/could not reach the broker or its service/);
      expect(printed.state.subtitle).not.toMatch(/0 agents/);
      expect(ran.status, ran.stderr).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});
