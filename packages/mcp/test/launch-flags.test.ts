/**
 * A launch flag whose scope can never be held as it reads is refused when it
 * is given (W5-30; design §4), as the grant and request routes refuse the
 * same scope (W4-100, W4-27). `--grant clipboard.read=TextEdit` and
 * `--allow-app 'Term*'` were taken: the grant never matched, the pattern
 * allowed nothing, and the agent was refused with them in force. The server
 * says which flag and why, and does not start, over stdio and over HTTP.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");
const started = (...flags: string[]) => spawnSync(process.execPath, [BIN, ...flags], { encoding: "utf8", env: process.env, timeout: 30_000, input: "" });

describe("a launch flag that can never be held (W5-30)", () => {
  it("refuses to start with a clipboard grant for one application, saying which flag and why", () => {
    const ran = started("--grant", "clipboard.read=TextEdit");
    expect(ran.status).toBe(64);
    expect(ran.stderr).toContain("--grant clipboard.read=TextEdit can never be held as it reads");
    expect(ran.stderr).toContain("The clipboard is the computer's");
  });

  it("refuses to start over HTTP with a pattern of application names", () => {
    const ran = started("--http", "--allow-app", "Terminal,Term*");
    expect(ran.status).toBe(64);
    expect(ran.stderr).toContain("--allow-app Term* can never be held as it reads");
  });
});
