/**
 * Yam, by identity, before its app has said hello (W2-39, W3A-10; wave 3b).
 *
 * The broker learnt Yam's executable fingerprint only from the app's own
 * channel. In wave 3b's run of the packaged Linux app under openbox, a copy of
 * Yam's executable under another name, clicked before the app's hello, was an
 * ordinary application: one click went through, in one run of four. A process
 * whose executable is Yam's shape is Yam by its path already, so the broker now
 * learns what such a process runs before it judges an application it cannot
 * place, or makes a guard set.
 *
 * Shown failing: with `learnRunning` not called from `judgeApplications`, the
 * copy is judged an ordinary application (no `excluded`); with it not called
 * from `exclusions`, the guard set's fingerprints are empty.
 */
import { afterAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executableFingerprint, type InputPlan } from "@svatah/yam-surface";
import { YamIdentity, judgeApplications } from "../src/index.js";

const root = mkdtempSync(join(tmpdir(), "yam-identity-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Yam's executable as the packaged Linux test build names it (`yam-test`, W5-51), and a copy of it elsewhere under another name.
const installed = join(root, "yam-test-linux-arm64", "yam-test");
mkdirSync(join(root, "yam-test-linux-arm64"));
writeFileSync(installed, Buffer.alloc(3 * 1024 * 1024, 7));
const copy = join(root, "elsewhere-notes");
copyFileSync(installed, copy);
const other = join(root, "gedit");
writeFileSync(other, Buffer.alloc(1024, 1));

const plan = (executable: string): InputPlan => ({
  display: ":99",
  applications: [{ pid: 4242, start: "t1", executable, name: "notes", fingerprint: executableFingerprint(executable)!, ancestors: ["4242@t1"] }],
  events: [{ index: 0, type: "click", pointer: 0, needs: [] }],
});

describe("Yam by what it is, before its app has said hello", () => {
  it("judges a copy of Yam's executable, under another name, Yam's — from what runs as Yam now", () => {
    const yam = new YamIdentity(join(root, "state-a"), () => [installed, other]);
    expect(judgeApplications(plan(copy), yam, [])[0]?.excluded).toBe("yam");
    // An application that is not Yam is not caught by it.
    expect(judgeApplications(plan(other), yam, [])[0]?.excluded).toBeUndefined();
  });

  it("puts what runs as Yam into the guard set's fingerprints", () => {
    const yam = new YamIdentity(join(root, "state-b"), () => [installed]);
    expect(yam.exclusions([]).fingerprints).toContain(executableFingerprint(copy));
  });

  it("knows nothing of a copy while no Yam runs and none was learnt: what it cannot know it does not claim", () => {
    const yam = new YamIdentity(join(root, "state-c"), () => [other]);
    expect(judgeApplications(plan(copy), yam, [])[0]?.excluded).toBeUndefined();
  });
});
