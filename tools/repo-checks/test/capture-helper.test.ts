/**
 * `yam-capture`, the compiled helper that records a few seconds of the listed
 * windows on macOS (apps/desktop/native/yam-capture;
 * docs/spec/computer-control/live-view-first-clip.md, "Part A").
 *
 * Nothing here captures a screen or needs the permission to. The helper's rules
 * are plain Swift functions, compiled with a test program and run; its two
 * pipes are run around a clip that captures nothing; and the helper itself,
 * built by its own build script, is run only in ways that end before it asks
 * macOS for anything. **Never give the helper a valid request here**: on a Mac
 * whose terminal has Screen Recording it would record that person's screen.
 * What it does with a real one is measured in a guest.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile, spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { checkedClip, helperSource, type CaptureRequest } from "@svatah/yam-surface-control";
import { fromRoot } from "../src/repo.js";

const SOURCE = fromRoot("apps/desktop/native/yam-capture");
const BUILD = fromRoot("scripts/build-capture-helper.mjs");
const swift = (name: string): string => readFileSync(join(SOURCE, name), "utf8");
/** The code without its comments, which name what the helper must not do. */
const code = (name: string): string => swift(name).replace(/^\s*\/\/.*$/gm, "");
const run = promisify(execFile);

describe("the capture helper's source", () => {
  it("captures the listed windows and nothing else: one filter, by its windows, with no child windows, menu bar or pointer", () => {
    const main = code("main.swift");
    expect(main.match(/SCContentFilter\(/g)).toHaveLength(1);
    expect(main).toContain("SCContentFilter(display: display, including: windows)");
    expect(main).toContain("filter.includeMenuBar = false");
    expect(main).toContain("configuration.includeChildWindows = false");
    expect(main).toContain("configuration.showsCursor = false");
    for (const never of ["excludingWindows", "excludingApplications", "SCScreenshotManager", "CGDisplayCreateImage", "CGWindowListCreateImage", "SCRecordingOutput"]) {
      expect(main).not.toContain(never);
    }
  });

  it("reads no environment, opens no file and no socket, in every file it is built from", () => {
    for (const name of ["Rules.swift", "Picture.swift", "Pipes.swift", "main.swift"]) {
      expect(code(name), name).not.toMatch(/ProcessInfo|getenv|FileManager|FileHandle|\bopen\(\s*"|\bsocket\(|URLSession|NWConnection|contentsOf|write\(to/);
    }
  });

  it("is built from every Swift file beside main.swift, and the Info.plist names the oldest macOS the build does", () => {
    const script = readFileSync(BUILD, "utf8");
    const listed = [.../const FILES = \[([^\]]*)\]/.exec(script)![1]!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!).sort();
    expect(listed).toEqual(readdirSync(SOURCE).filter((name) => name.endsWith(".swift")).sort());
    const oldest = /const MINIMUM_MACOS = "([^"]+)"/.exec(script)![1]!;
    expect(readFileSync(join(SOURCE, "Info.plist"), "utf8")).toContain(`<key>LSMinimumSystemVersion</key>\n    <string>${oldest}</string>`);
  });
});

describe.runIf(process.platform === "darwin")("the capture helper, compiled", () => {
  let dir = "";
  let helper = "";
  let rules = "";

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "yam-capture-helper-"));
    helper = join(dir, "yam-capture");
    rules = join(dir, "rules-test");
    // One after the other: a compiler uses more than one core by itself. This Mac's own architecture only.
    const arch = process.arch === "x64" ? "x86_64" : "arm64";
    await run(process.execPath, [BUILD, "--out", dir], { env: { ...process.env, YAM_CAPTURE_HELPER_ARCHS: arch } });
    await run("/usr/bin/xcrun", ["swiftc", "-swift-version", "5", "-target", `${arch}-apple-macos14.2`, "-o", rules, ...["Rules.swift", "Picture.swift", "Pipes.swift", "test/main.swift"].map((name) => join(SOURCE, name))]);
  }, 240_000);
  afterAll(() => {
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
  });

  it("holds its rules: the request's limits, the size, the pace, what ends a clip, the answer's lines, the pictures", () => {
    const ran = spawnSync(rules, [], { encoding: "utf8", timeout: 30_000 });
    expect(ran.stdout).toMatch(/^\d+ checks, 0 failed\n$/);
    expect(ran.status).toBe(0);
  });

  /** Runs the helper itself with `input` and its closing, and gives its one line and its exit code. */
  function helped(input: string, args: string[] = []): { status: number | null; answer: Record<string, unknown> } {
    const ran = spawnSync(helper, args, { input, encoding: "utf8", env: {}, timeout: 5_000 });
    expect(ran.stderr).toBe("");
    const lines = ran.stdout.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe("");
    return { status: ran.status, answer: JSON.parse(lines[0]!) as Record<string, unknown> };
  }

  it("takes no argument", () => {
    const { status, answer } = helped("", ["--display", "1"]);
    expect(status).toBe(2);
    expect(answer).toEqual({ format: 2, kind: "error", stage: "arguments", message: expect.any(String) });
  });

  it("refuses an input that closes before a request, and every line that is not one, before it asks macOS for anything", () => {
    // Every one of these is refused by the parser. None may ever be a request it would accept.
    const bad = [
      "",
      '{"format":2,"display":1',
      "hello\n",
      "{}\n",
      '{"format":1,"display":1,"mark":{"id":7,"pid":8},"windows":[{"id":1,"pid":1}],"seconds":0,"fps":4,"frames":1,"longEdge":64,"maxPixels":4096}\n',
      '{"format":2,"display":1,"mark":{"id":7,"pid":8},"windows":[],"seconds":0,"fps":4,"frames":1,"longEdge":64,"maxPixels":4096}\n',
      '{"format":2,"display":1,"mark":{"id":7,"pid":8},"windows":[{"id":1,"pid":1}],"seconds":11,"fps":4,"frames":1,"longEdge":64,"maxPixels":4096}\n',
      `${"x".repeat(20_000)}\n`,
    ];
    for (const input of bad) {
      const { status, answer } = helped(input);
      expect(status, input.slice(0, 80)).toBe(1);
      expect(answer).toEqual({ format: 2, kind: "error", stage: "request", message: expect.any(String) });
    }
  });

  it("carries the identifier both signers give it, and an ad-hoc signature with its own entitlements leaves it running", () => {
    const copy = join(dir, "signed");
    copyFileSync(helper, copy);
    const entitlements = fromRoot("apps/desktop/build/entitlements.mac.capture.plist");
    const signed = spawnSync("codesign", ["--force", "--sign", "-", "--options", "runtime", "--entitlements", entitlements, copy], { encoding: "utf8" });
    expect(signed.stderr).not.toContain("error");
    expect(signed.status).toBe(0);
    const shown = spawnSync("codesign", ["-dv", "--verbose=2", copy], { encoding: "utf8" });
    expect(shown.stderr).toContain("Identifier=com.svatah.yam.capture");
    expect(shown.stderr).toMatch(/flags=.*runtime/);
    expect(spawnSync(copy, ["x"], { encoding: "utf8" }).status).toBe(2);
  });

  /*
   * The pipes, in the test program: Pipes.swift is the helper's own, and the
   * clip it serves captures nothing. The request is a good one here because
   * nothing in this program can reach the screen.
   */
  const REQUEST = '{"format":2,"display":1,"mark":{"id":7,"pid":8},"windows":[{"id":123,"pid":456}],"seconds":3,"fps":4,"frames":12,"longEdge":1280,"maxPixels":12300000}\n';

  /** Starts the pipes around `what`, gives them `input`, closes the input after `started`, and times the end. */
  async function closed(what: string, read = true): Promise<{ code: number | null; signal: string | null; took: number; out: string }> {
    const child = spawn(rules, ["pipe", what], { env: {}, stdio: ["pipe", "pipe", "inherit"] });
    const ended = new Promise<{ code: number | null; signal: string | null; at: number }>((done) => {
      child.on("exit", (code, signal) => done({ code, signal, at: performance.now() }));
    });
    let out = "";
    const started = new Promise<void>((done) => {
      child.stdout.on("data", (chunk: Buffer) => {
        out += chunk.toString("latin1");
        if (!out.includes("\n")) return;
        if (!read) child.stdout.pause();
        done();
      });
    });
    child.stdin.write(REQUEST);
    await started;
    await new Promise((done) => setTimeout(done, 200));
    const at = performance.now();
    child.stdin.end();
    const end = await ended;
    return { code: end.code, signal: end.signal, took: end.at - at, out };
  }

  /** What the broker asks for at most, and the helper's own pipes as the broker starts them. */
  const ASKED: CaptureRequest = { display: 1, mark: { id: 7, pid: 8 }, windows: [{ id: 123, pid: 456 }, { id: 4_000_000_000, pid: 99_999 }], seconds: 3, fps: 4, frames: 12, longEdge: 1280, maxPixels: 12_300_000 };

  it("gives the broker a whole clip of the largest pictures there are, through the code of both sides", async () => {
    const got = await helperSource({ path: rules, args: ["pipe", "clip"] }).start(ASKED).done;
    if (got.kind !== "clip") throw new Error(JSON.stringify(got));
    expect(got).toMatchObject({ reason: "full", changed: true });
    expect(got.frames.map((one) => one.t)).toEqual(Array.from({ length: 12 }, (_, index) => index * 250));
    expect(got.frames.every((one) => one.width === 1280 && one.height === 800)).toBe(true);
    expect(got.frames[0]!.windows.map(({ id, pid }) => ({ id, pid }))).toEqual(ASKED.windows);
    expect(checkedClip(ASKED, got)).toEqual(got);
    process.stdout.write(`a clip of noise is ${String(Math.round(got.frames.reduce((sum, one) => sum + one.jpeg.length, 0) / 1024))} KB in base64\n`);
  });

  it("ends for the broker with no frames when the broker closes it", async () => {
    const capture = helperSource({ path: rules, args: ["pipe", "idle"] }).start(ASKED);
    await new Promise((done) => setTimeout(done, 300));
    const at = performance.now();
    capture.close();
    expect(await capture.done).toEqual({ kind: "ended", reason: "stopped" });
    expect(performance.now() - at).toBeLessThan(1_000);
  });

  it("is gone within a second of its input closing during a clip, and says so with no frames", async () => {
    for (const what of ["idle", "busy"]) {
      const { code, took, out } = await closed(what);
      expect(code).toBe(0);
      expect(took).toBeLessThan(1_000);
      const lines = out.trimEnd().split("\n").map((one) => JSON.parse(one) as Record<string, unknown>);
      expect(lines.map((one) => one["kind"])).toEqual(["started", "ended"]);
      expect(lines[1]).toEqual({ format: 2, kind: "ended", reason: "stopped" });
    }
  });

  it("is gone within a second also while its closing line is stuck in a pipe nobody reads, and never finishes that line", async () => {
    const { code, took, out } = await closed("closing", false);
    expect(code).toBe(0);
    expect(took).toBeLessThan(1_000);
    expect(out.split("\n").slice(1).join("")).not.toContain("}]}");
  });

  it("does not wait for ever for a request that never comes", async () => {
    const child = spawn(rules, ["pipe", "impatient"], { env: {}, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
    const code = await new Promise((done) => child.on("close", done));
    expect(code).toBe(1);
    expect(JSON.parse(out)).toMatchObject({ kind: "error", stage: "request" });
  });
});
