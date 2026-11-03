/**
 * W5-405 — a page that does not open is said in a sentence, not a stack trace.
 *
 * Found on the macOS guest (p2c, 2026-11-03): `yam record --flow flows/simple.flow
 * --gateway fake` against an application that did not answer in time printed
 * Playwright's TimeoutError with Node's own trace ("at Module.recordCommand
 * (…/chunk-ED4BF3F7.js:102:19)", "Node.js v22.23.2") and exited 1: the
 * first navigation was outside every handler. `yam record` alone (capture)
 * opened the page the same way. `yam run` says the same failure as a failed
 * step, so only recording read as a crash.
 *
 * Here the application is a server that takes the connection and never
 * answers, with a short step timeout, so the page cannot open. Headless: the
 * scripted person (`YAM_OBSERVE`) and the fake gateway need no window.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT } from "@svatah/yam-bindings-cli";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const YAM = join(ROOT, "packages", "cli", "dist", "bin.js");
let silent: Server;
let origin = "";

beforeAll(async () => {
  silent = createServer(() => undefined); // takes every request, answers none
  await new Promise<void>((done) => silent.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${String((silent.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  silent.closeAllConnections();
  await new Promise<void>((done) => silent.close(() => done()));
});

function scaffold(): string {
  const dir = mkdtempSync(join(tmpdir(), "yam-not-open-"));
  mkdirSync(join(dir, "flows"), { recursive: true });
  writeFileSync(join(dir, "flows", "one.flow"), 'story: One\n  Click the send button\n\ntest: One\n', "utf8");
  writeFileSync(
    join(dir, "yam.config.yaml"),
    `schemaVersion: "1.0.0"\nproject: "not-open"\nadapter: playwright\napp: { baseUrl: "${origin}" }\nbindings: { dir: bindings, testIdAttributes: ["data-testid"] }\nrun: { headless: true, stepTimeoutMs: 1500, candidateTimeoutMs: 500 }\n`,
    "utf8",
  );
  return dir;
}

function cli(args: readonly string[], cwd: string, env: Record<string, string> = {}): Promise<{ code: number; output: string }> {
  return new Promise((done) => {
    let output = "";
    const child = spawn(process.execPath, [YAM, ...args], {
      cwd,
      env: { ...process.env, ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", CI: "true", ...env },
    });
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.on("exit", (code) => done({ code: code ?? 1, output }));
  });
}

const noTrace = (output: string): void => {
  expect(output).not.toMatch(/^\s+at /m);
  expect(output).not.toContain("Node.js v");
};

describe("yam record when the page does not open (W5-405)", () => {
  it("binding (--gateway fake) says the page did not open and that nothing was bound, with no stack trace", async () => {
    const { code, output } = await cli(["record", ".", "--gateway", "fake"], scaffold());
    noTrace(output);
    expect(output).toContain(`The page at ${origin}`);
    expect(output).toContain("did not open, so nothing was bound.");
    expect(output).toContain("Timeout 1500ms exceeded");
    expect(code).toBe(EXIT.failed);
  }, 60_000);

  it("capturing (yam record alone) says the page did not open and that nothing was recorded, with no stack trace", async () => {
    const { code, output } = await cli(["record", ".", "--name", "One"], scaffold(), { YAM_OBSERVE: "[]" });
    noTrace(output);
    expect(output).toContain(`The page at ${origin}`);
    expect(output).toContain("did not open, so nothing was recorded.");
    expect(code).toBe(EXIT.failed);
  }, 60_000);
});
