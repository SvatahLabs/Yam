/**
 * `yam eval self` outlives the clean-up of its throwaway profile.
 *
 * CI run 52946310768 (2026-12-31) ended in `ENOTEMPTY` from the delete, after
 * forty minutes of checks and before the report was written: the profile was
 * deleted while something that had just been told to stop still wrote in it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isProcessAlive } from "@svatah/yam-surface-control";
import { deleteOnceEnded, processesNaming } from "../src/throwaway-profile.js";

/**
 * Writes in a folder, making it again when it is gone, as the broker's audit
 * does; told to stop, it goes on for `lingerMs` first.
 */
const WRITER = `
  const { mkdirSync, writeFileSync } = require("node:fs");
  const { join } = require("node:path");
  const [dir, lingerMs] = process.argv.slice(1);
  let count = 0;
  const write = () => {
    try {
      mkdirSync(join(dir, "broker", "audit"), { recursive: true });
      writeFileSync(join(dir, "broker", "audit", String(count++)), "");
      writeFileSync(join(dir, "written-" + String(count % 50)), "");
    } catch {}
  };
  process.on("SIGTERM", () => setTimeout(() => process.exit(0), Number(lingerMs)));
  write();
  setInterval(write, 1);
`;

/**
 * Started by a process that then ends, as the broker is: a child of this one
 * would stay a zombie, and count as running, while the code under test blocks.
 */
const STARTER = `
  const child = require("node:child_process").spawn(process.execPath, ["-e", ...process.argv.slice(1)], { detached: true, stdio: "ignore" });
  child.unref();
  console.log(child.pid);
`;

const pids: number[] = [];
const dirs: string[] = [];

function throwaway(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-throwaway-test-"));
  dirs.push(dir);
  return dir;
}

function startWriter(dir: string, lingerMs: number): number {
  const pid = Number(spawnSync(process.execPath, ["-e", STARTER, WRITER, dir, String(lingerMs)], { encoding: "utf8" }).stdout);
  expect(pid).toBeGreaterThan(0);
  pids.push(pid);
  for (let waited = 0; waited < 10_000 && readdirSync(dir).length === 0; waited += 50) {
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 50)"]);
  }
  expect(readdirSync(dir), "the writer never wrote").not.toEqual([]);
  return pid;
}

afterEach(async () => {
  for (const pid of pids.splice(0)) {
    if (isProcessAlive(pid)) process.kill(pid, "SIGKILL");
    for (let waited = 0; waited < 5_000 && isProcessAlive(pid); waited += 50) await new Promise((done) => setTimeout(done, 50));
  }
  for (const dir of dirs.splice(0)) {
    if (existsSync(dir)) chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

// The gate that uses this runs on macOS only, and Windows has neither `SIGTERM` nor `pgrep`.
describe.skipIf(process.platform === "win32")("the throwaway profile of `yam eval self`", () => {
  it("is deleted although a process told to stop goes on writing in it for a second", () => {
    const dir = throwaway();
    const pid = startWriter(dir, 1_000);
    const said: string[] = [];
    process.kill(pid, "SIGTERM");

    const gone = deleteOnceEnded({ dir, running: () => [pid].filter(isProcessAlive), err: (line) => said.push(line) });

    expect(said).toEqual([]);
    expect(gone).toBe(true);
    expect(isProcessAlive(pid), "it was deleted while the process still ran").toBe(false);
    expect(existsSync(dir)).toBe(false);
  });

  it("names a process that does not end within the limit, and does not throw", () => {
    const dir = throwaway();
    const pid = startWriter(dir, 60_000);
    const said: string[] = [];
    process.kill(pid, "SIGTERM");

    deleteOnceEnded({ dir, running: () => [pid].filter(isProcessAlive), err: (line) => said.push(line), endWithinMs: 300, deleteWithinMs: 300 });

    expect(said[0]).toContain(`still running 0.3 s after being told to stop: process ${pid}`);
  });

  // Root deletes from a folder nobody may write in.
  it.skipIf(process.getuid?.() === 0)("says a folder it cannot delete, and does not throw", () => {
    const parent = throwaway();
    const dir = join(parent, "profile");
    mkdirSync(dir);
    writeFileSync(join(dir, "developer.json"), "{}");
    chmodSync(dir, 0o500);
    const said: string[] = [];
    try {
      expect(deleteOnceEnded({ dir, running: () => [], err: (line) => said.push(line), deleteWithinMs: 300 })).toBe(false);
      expect(said).toHaveLength(1);
      expect(said[0]).toContain(`could not delete the throwaway profile ${dir}`);
    } finally {
      chmodSync(dir, 0o700);
    }
  });

  it("finds the processes started with the profile on their command line", () => {
    const dir = throwaway();
    const pid = startWriter(dir, 0);
    expect(processesNaming(dir)).toEqual([pid]);
    expect(processesNaming(`${dir}-another`)).toEqual([]);
  });

  it("is deleted no other way by the command", () => {
    const source = readFileSync(new URL("../src/commands/eval-self.ts", import.meta.url), "utf8");
    expect(source).toContain("deleteOnceEnded(");
    expect(source, "a delete that throws loses the parity result").not.toMatch(/\brmSync\(/);
  });
});
