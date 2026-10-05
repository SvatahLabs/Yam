/**
 * Keys go to the active window, not to the driven application
 * (computer-control design §10.2, CA-F04).
 *
 * `generateKeyboardEvent` synthesises a key for whichever window is active. A
 * key meant for the driven application, sent while another window — Yam's own
 * among them — was active, went there. The perform script sends none unless
 * the active window is the driven application's, and this runs it against a
 * stand-in `pyatspi` that records what it was asked to type. Skipped on a host
 * with no `python3`.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERFORM_SCRIPT, pythonBridge, type Run } from "../src/bridge.js";

const PYTHON = spawnSync("python3", ["--version"]).status === 0;

const FAKE_PYATSPI = `
import json, os
STATE_ACTIVE = 'STATE_ACTIVE'
KEY_STRING = 3
class _States(object):
    def __init__(self, active):
        self._active = active
    def contains(self, state):
        return state == STATE_ACTIVE and self._active
class _Window(object):
    def __init__(self, active):
        self._active = active
    def getState(self):
        return _States(self._active)
class _App(list):
    def __init__(self, name, active):
        list.__init__(self, [_Window(active)])
        self.name = name
class _Registry(object):
    def getDesktop(self, index):
        return [_App(name, active) for name, active in json.loads(os.environ['FAKE_APPS'])]
    def generateKeyboardEvent(self, code, text, kind):
        with open(os.environ['FAKE_SENT'], 'a') as sent:
            sent.write(text + '\\n')
Registry = _Registry()
`;

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "yam-atspi-perform-"));
  writeFileSync(join(dir, "pyatspi.py"), FAKE_PYATSPI);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Run the perform script with this desktop: application names and whether each one's window is active. */
function perform(command: Record<string, unknown>, apps: ReadonlyArray<readonly [string, boolean]>): { answer: { ok: boolean; error?: string; front?: string }; sent: string[] } {
  const sent = join(dir, `sent-${String(Math.random()).slice(2)}`);
  const ran = spawnSync("python3", ["-c", PERFORM_SCRIPT, JSON.stringify(command)], {
    encoding: "utf8",
    env: { ...process.env, PYTHONPATH: dir, FAKE_APPS: JSON.stringify(apps), FAKE_SENT: sent },
  });
  expect(ran.stderr).toBe("");
  return {
    answer: JSON.parse(ran.stdout) as { ok: boolean; error?: string; front?: string },
    sent: existsSync(sent) ? readFileSync(sent, "utf8").trim().split("\n") : [],
  };
}

describe.skipIf(!PYTHON)("the perform script types only into the active application", () => {
  it("sends no key while another application's window is active, and says which", () => {
    for (const kind of ["keystroke", "key"]) {
      const { answer, sent } = perform({ kind, text: "secret", key: "Return", application: "gedit" }, [["gedit", false], ["Yam", true]]);
      expect(answer, kind).toEqual({ ok: false, error: "not-in-front", front: "Yam" });
      expect(sent, kind).toEqual([]);
    }
  });

  it("sends none when no window is active, or no application was named", () => {
    expect(perform({ kind: "keystroke", text: "x", application: "gedit" }, [["gedit", false]]).sent).toEqual([]);
    expect(perform({ kind: "keystroke", text: "x" }, [["gedit", true]]).sent).toEqual([]);
  });

  it("sends it when the driven application's window is active", () => {
    const { answer, sent } = perform({ kind: "keystroke", text: "hello", application: "gedit" }, [["Yam", false], ["gedit", true]]);
    expect(answer.ok).toBe(true);
    expect(sent).toEqual(["hello"]);
  });

  it("tells the caller nothing was typed, and why", async () => {
    const sent = join(dir, "sent-bridge");
    const env = { ...process.env, PYTHONPATH: dir, FAKE_APPS: JSON.stringify([["gedit", false], ["Yam", true]]), FAKE_SENT: sent };
    const run: Run = (command, args) =>
      new Promise((done) => {
        const child = spawn(command, [...args], { env, stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
        child.on("close", (code) => done({ code, stdout, stderr, timedOut: false }));
      });
    const bridge = pythonBridge({ run });
    // A read names the application the bridge acts on; a stand-in answer will do.
    await bridge.window({ application: "gedit", maxNodes: 1 }).catch(() => undefined);
    await expect(bridge.perform({ kind: "keystroke", text: "secret" })).rejects.toThrow(
      'Nothing was typed: "Yam" is active, not "gedit"',
    );
    expect(existsSync(sent)).toBe(false);
  });
});
