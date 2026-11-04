/**
 * `yam ui --screen session --mode <mode>` (W5-714, TV-M01).
 *
 * The session screen's mode is a screen parameter, "so it is a deep link in
 * both renderers and a `--screen session --mode say` on the command line"
 * (docs/spec/view-layers/tasks.md, TV-M01). On the GNOME guest (g4, workflow
 * 6), `yam ui --screen session --mode record` opened the cockpit on Do,
 * "Nothing connected yet", and said nothing about the `--mode` it dropped: the
 * command read `--screen`, `--flow`, `--run`, `--story` and `--select`, and no
 * `--mode`. c68's live case for W5-701 asked a person to type it.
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

const ui = (...rest: string[]) => {
  const root = mkdtempSync(join(tmpdir(), "yam-ui-mode-"));
  try {
    // A port nothing listens on: the screen does not load, and no service starts.
    return spawnSync(process.execPath, [CLI, "ui", FIXTURES, ...rest, "--url", "http://127.0.0.1:9", "--token", "x"], {
      encoding: "utf8",
      env: { ...process.env, YAM_BROKER_STATE_DIR: join(root, "state"), YAM_STOP_REGISTRY: join(root, "registry") },
      timeout: 60_000,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

describe("yam ui --mode (W5-714)", () => {
  it("opens Session in the mode it names", () => {
    const ran = ui("--screen", "session", "--mode", "record", "--json");
    const printed = JSON.parse(ran.stdout) as { screen: string; params: Record<string, unknown> };
    expect(printed.screen).toBe("session");
    expect(printed.params["mode"]).toBe("record");
  }, 90_000);

  it("refuses a mode the screen does not have, says which it has, and opens nothing", () => {
    const ran = ui("--screen", "session", "--mode", "recrod", "--json");
    expect(ran.stdout).toBe("");
    expect(ran.stderr).toMatch(/No mode "recrod"\. Session has 3: do, record, say\./);
    expect(ran.status).toBe(64); // EXIT.usage
  }, 90_000);

  it("refuses --mode on a screen that has no modes", () => {
    const ran = ui("--screen", "flows", "--mode", "record", "--json");
    expect(ran.stdout).toBe("");
    expect(ran.stderr).toMatch(/--mode is for --screen session/);
    expect(ran.status).toBe(64); // EXIT.usage
  }, 90_000);
});
