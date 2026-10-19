/**
 * `yam surface screenshot --path` after the broker stopped writing to callers'
 * paths (PA-20, CA-F10, design §11.5).
 *
 * The broker now writes only into its own store. `--path` is honoured by the
 * command line, from the person's own process: relative to the directory the
 * command was typed in — at `e5cd7c2` a relative path was resolved against the
 * *broker's* working directory, wherever its first client happened to be — and
 * the stored copy is removed once it has been copied.
 *
 * A terminal session, because it needs no browser: its screenshot is its text.
 */
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT } from "@svatah/yam-bindings-cli";

const YAM = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "bin.js");

interface Ran {
  readonly code: number;
  readonly envelope: Record<string, unknown>;
  readonly stderr: string;
}

function run(cwd: string, args: readonly string[]): Promise<Ran> {
  return new Promise((done) => {
    let out = "";
    let err = "";
    const child = spawn(process.execPath, [YAM, ...args], { cwd, env: { ...process.env, CI: "true" } });
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (err += String(chunk)));
    child.on("exit", (code) => {
      let envelope: Record<string, unknown> = {};
      try {
        envelope = JSON.parse(out) as Record<string, unknown>;
      } catch {
        envelope = {};
      }
      done({ code: code ?? 1, envelope, stderr: err });
    });
  });
}

const resultOf = (ran: Ran): Record<string, unknown> => (ran.envelope["result"] ?? {}) as Record<string, unknown>;

describe("yam surface screenshot --path (PA-20)", () => {
  it.skipIf(process.platform === "win32")(
    "copies the broker's stored screenshot to a path relative to where the command ran",
    async () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), "yam-shot-cli-")));
      const connect = await run(dir, ["surface", "connect", "--app", "bash", "--adapter", "process", "--json"]);
      expect(connect.code, connect.stderr).toBe(EXIT.ok);
      const session = String(resultOf(connect)["sessionId"]);

      try {
        const shot = await run(dir, ["surface", "screenshot", "--session", session, "--path", "shot.txt", "--json"]);
        expect(shot.code, shot.stderr).toBe(EXIT.ok);
        expect(resultOf(shot)["path"]).toBe(join(dir, "shot.txt"));
        expect(readdirSync(dir)).toEqual(["shot.txt"]);
        expect(readFileSync(join(dir, "shot.txt"), "utf8").length).toBeGreaterThan(0);

        // Without --path the answer is the stored file, inside the broker's
        // state directory and nowhere near the caller's.
        const stored = await run(dir, ["surface", "screenshot", "--session", session, "--json"]);
        expect(stored.code, stored.stderr).toBe(EXIT.ok);
        const path = String(resultOf(stored)["path"]);
        expect(path.startsWith(dir)).toBe(false);
        expect(dirname(path).endsWith("screenshots")).toBe(true);
        expect(existsSync(path)).toBe(true);
      } finally {
        await run(dir, ["surface", "close", "--session", session, "--json"]);
      }
    },
    60_000,
  );
});
