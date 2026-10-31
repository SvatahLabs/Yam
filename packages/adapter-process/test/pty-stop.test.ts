/**
 * A terminal stopped however soon after it started is gone at once (W5-130).
 *
 * `stop()` sent the allocator SIGTERM and waited five seconds before SIGKILL.
 * `expect` takes SIGTERM with a trap of its own (it exits 143), and one that
 * arrives while it is still starting is lost: measured on this Mac at load 7
 * to 10, a SIGTERM 8 to 15 ms after the spawn left `expect` running, deaf to
 * every SIGTERM after it, in 4 to 8 of 25 tries, until the SIGKILL. A person's
 * `yam surface close` straight after `yam surface connect` took five seconds,
 * and cli's process-connect test timed out in one run of 25 to 50.
 *
 * SIGHUP is what a terminal's closing sends. `expect` does not trap it, so it
 * ends at once, whenever it comes (none lost in 175 tries from 0 to 30 ms),
 * and the program in the terminal gets the SIGHUP it got before, when `expect`
 * closed the terminal on its way out.
 */
import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPty, ptyReadiness, type Pty } from "../src/pty.js";

const started: Pty[] = [];
const dirs: string[] = [];
afterEach(async () => {
  while (started.length > 0) await started.pop()!.stop(100).catch(() => undefined);
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const env = (): Record<string, string> =>
  Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));

/** How long `stop()` took, in milliseconds. */
async function timedStop(pty: Pty): Promise<number> {
  const from = Date.now();
  await pty.stop();
  return Date.now() - from;
}

describe.skipIf(process.platform === "win32")("a terminal stopped as it starts (W5-130)", () => {
  it("ends an allocator that lost its SIGTERM, as `expect` does while it starts, without waiting for the SIGKILL", async () => {
    // An `expect` that never hears SIGTERM, first on the PATH the allocator is started with.
    const dir = mkdtempSync(join(tmpdir(), "yam-pty-stop-"));
    dirs.push(dir);
    writeFileSync(join(dir, "expect"), "#!/bin/sh\ntrap '' TERM\necho up\nwhile :; do sleep 0.05; done\n");
    chmodSync(join(dir, "expect"), 0o755);
    const pty = openPty({
      command: "/bin/sh",
      args: [],
      cwd: dir,
      env: { ...env(), PATH: `${dir}:${process.env["PATH"] ?? ""}` },
      columns: 80,
      rows: 24,
      allocator: "expect",
      probed: true,
    });
    started.push(pty);
    await new Promise<void>((done) => pty.onData((chunk) => chunk.includes("up") && done()));
    const took = await timedStop(pty);
    expect(pty.running).toBe(false);
    expect(took, "stopped within a second, not at the 5 s SIGKILL").toBeLessThan(1_000);
  }, 30_000);

  it.skipIf(!ptyReadiness("expect").ready)("ends the real `expect` at once, stopped 0 to 19 ms after it starts", async () => {
    const slow: string[] = [];
    for (let delay = 0; delay < 20; delay += 1) {
      const pty = openPty({ command: "bash", args: [], cwd: tmpdir(), env: env(), columns: 80, rows: 24, allocator: "expect", probed: true });
      started.push(pty);
      await new Promise((done) => setTimeout(done, delay));
      const took = await timedStop(pty);
      if (took >= 1_000) slow.push(`${String(delay)} ms after the start: ${String(took)} ms`);
    }
    expect(slow, "stops that waited for the SIGKILL").toEqual([]);
  }, 180_000);
});
