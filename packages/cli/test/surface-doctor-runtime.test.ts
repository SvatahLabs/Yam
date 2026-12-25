/**
 * The doctor's "Yam's Node.js" row on a macOS app with two Nodes (BN-1, 2026-12-23).
 *
 * The Node inside Yam.app starts only for Yam.app. The doctor used to ask that
 * Node its version from wherever it ran, and from a terminal macOS would now
 * kill it and the row would call a healthy install broken. So from a terminal
 * the row names the app's Node without starting it and names the second Node
 * as the one a terminal runs; under the app it reports the app's own, as
 * before. Each case has an app and a home of its own, and no Node is started:
 * the version is injected.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { runtimeCheck } from "../src/commands/surface-doctor.js";

const NODE = Buffer.from("#!/bin/sh\n");
const scratch = (): string => mkdtempSync(join(tmpdir(), "yam-doctor-runtime-"));
const QUIET = { loginPath: () => undefined, wellKnown: () => [] } as const;

function app(): { cli: string; own: string } {
  const yam = join(scratch(), "Yam.app", "Contents", "Resources", "yam");
  mkdirSync(join(yam, "dist"), { recursive: true });
  writeFileSync(join(yam, "dist", "bin.js"), "");
  writeFileSync(join(yam, "node"), NODE, { mode: 0o755 });
  writeFileSync(join(yam, "runtime-node.gz"), gzipSync(NODE));
  writeFileSync(join(yam, "runtime-node.sha256"), `${createHash("sha256").update(NODE).digest("hex")}  node\n`);
  return { cli: join(yam, "dist", "bin.js"), own: join(yam, "node") };
}

function unpacked(home: string): string {
  const second = join(home, "Library", "Application Support", "Yam", "runtime", "node");
  mkdirSync(dirname(second), { recursive: true });
  writeFileSync(second, NODE, { mode: 0o755 });
  return second;
}

describe("the doctor's Node row on macOS, where the app's Node starts only for Yam.app (BN-1)", () => {
  it("from a terminal: names the app's Node without starting it, and the second Node as the terminal's", () => {
    const { cli, own } = app();
    const home = scratch();
    const second = unpacked(home);
    const started: string[] = [];
    const check = runtimeCheck({ cli, execPath: second, platform: "darwin", home, env: { PATH: "" }, probe: (path) => (started.push(path), "v22.23.2"), ...QUIET });
    expect(check.ok).toBe(true);
    expect(started).not.toContain(own);
    expect(check.detail).toContain(own);
    expect(check.detail).toMatch(/macOS starts it only for Yam\.app/);
    expect(check.detail).toContain(`${second} (v22.23.2`);
  });

  it("from a terminal with the second Node missing: fails, and says to open Yam once", () => {
    const { cli } = app();
    const home = scratch();
    const onPath = scratch();
    writeFileSync(join(onPath, "node"), "");
    const check = runtimeCheck({ cli, execPath: join(onPath, "node"), platform: "darwin", home, env: { PATH: onPath }, probe: () => "v22.23.2", ...QUIET });
    expect(check.ok).toBe(false);
    expect(check.fix).toMatch(/Open Yam once, or run `yam setup refresh`/);
  });

  /*
   * The guest check of 2026-12-24 (steps 54, 67 and 68): a broker whose app
   * had quit measured the macOS permission rows, this row asked the app's Node
   * its version by starting it, twice a measurement, and macOS refused each
   * start: four kernel lines and four crash reports every time. A process
   * that runs on the app's own Node already knows that Node's version.
   */
  it("under the app, on the app's own Node: reports that Node from this process, and starts none", () => {
    const { cli, own } = app();
    const home = scratch();
    unpacked(home);
    const started: string[] = [];
    const check = runtimeCheck({ cli, execPath: own, platform: "darwin", home, env: { PATH: "" }, probe: (path) => (started.push(path), "v0.0.0"), ...QUIET });
    expect(started).toEqual([]);
    expect(check.ok).toBe(true);
    expect(check.detail).toBe(`runtime: ${own} (${process.version}, from resources)`);
  });

  it("on Linux the app's one Node is reported from anywhere, as before", () => {
    const { cli, own } = app();
    const check = runtimeCheck({ cli, execPath: "/usr/bin/node", platform: "linux", home: scratch(), env: { PATH: "" }, probe: () => "v22.23.2", ...QUIET });
    expect(check.ok).toBe(true);
    expect(check.detail).toBe(`runtime: ${own} (v22.23.2, from resources)`);
  });
});
