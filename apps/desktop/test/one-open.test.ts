/**
 * One press of "Start Yam's service again" starts one service (W5-1001).
 *
 * Two presses 180 ms apart started two `yam serve` for one project: the second
 * press found no service yet (it is kept once its handshake is back), so it
 * spawned again, and `service` kept only the last, leaving the first running
 * unheld. An open of a directory while one is starting now joins it. The open
 * here stands for `startOrAdopt`'s spawn: each call is one `yam serve`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { oneOpenPerDirectory } from "../src/main/one-open.js";

const wait = async (ms: number): Promise<void> => await new Promise((done) => setTimeout(done, ms));

/** A fake spawn: counts each `yam serve`, and answers its handshake after `ms`. */
function fakeSpawn(ms = 400, fails = false): { spawned: string[]; open: (directory: string, remember: boolean) => Promise<{ url: string; directory: string }> } {
  const spawned: string[] = [];
  return {
    spawned,
    open: async (directory) => {
      spawned.push(directory);
      await wait(ms);
      if (fails) throw new Error("`yam serve` exited with 1");
      return { url: `http://127.0.0.1:${String(4100 + spawned.length)}/`, directory };
    },
  };
}

describe("an open of a directory while one is starting joins it (W5-1001)", () => {
  it("two presses 180 ms apart: one spawn, and both are answered the same service", async () => {
    const fake = fakeSpawn();
    const open = oneOpenPerDirectory(fake.open);
    const first = open("/tmp/project");
    await wait(180);
    const second = open("/tmp/project/");
    const [a, b] = await Promise.all([first, second]);
    expect(fake.spawned).toHaveLength(1);
    expect(b).toBe(a);
  });

  it("a press after the service started opens again, as it did", async () => {
    const fake = fakeSpawn(20);
    const open = oneOpenPerDirectory(fake.open);
    await open("/tmp/project");
    await open("/tmp/project");
    expect(fake.spawned).toHaveLength(2);
  });

  it("another directory is not joined", async () => {
    const fake = fakeSpawn(100);
    const open = oneOpenPerDirectory(fake.open);
    await Promise.all([open("/tmp/one"), open("/tmp/two")]);
    expect(fake.spawned).toEqual(["/tmp/one", "/tmp/two"]);
  });

  it("a failed start fails both presses, and the next press tries again", async () => {
    const fake = fakeSpawn(50, true);
    const open = oneOpenPerDirectory(fake.open);
    const both = await Promise.allSettled([open("/tmp/project"), open("/tmp/project")]);
    expect(both.map((one) => one.status)).toEqual(["rejected", "rejected"]);
    expect(fake.spawned).toHaveLength(1);
    await open("/tmp/project").catch(() => undefined);
    expect(fake.spawned).toHaveLength(2);
  });

  it("the main process's openProject goes through it", () => {
    const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main", "index.ts"), "utf8");
    expect(main).toMatch(/const openOnce = oneOpenPerDirectory\(/);
    const body = main.slice(main.indexOf("async function openProject("), main.indexOf("async function openProject(") + 200);
    expect(body).toContain("openOnce(directory, remember)");
  });
});
