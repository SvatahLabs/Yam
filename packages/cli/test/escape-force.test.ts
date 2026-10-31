/**
 * W1A-11: the escape is refused (computer-control design §3.5; CA-U05).
 *
 * `env -u YAM_PRINCIPAL setsid -f yam surface control --take --force` — a
 * command that has left an agent's tree, its variable and its session — is
 * unattributed, and an unattributed command line could still force a handoff
 * and name the app's holder. Accepted as a residual until the cockpit was a
 * person channel (wave 1a, D4); refused now. Run through the built binary, in a
 * session of its own (`detach.py`: macOS has no `setsid`), against a target the
 * person took as the app, on a broker and a registry of this file's own. What
 * reached the target is read back as the person.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { callBroker, discoverBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const FIXTURES = join(HERE, "..", "..", "surface-control", "test", "fixtures");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform !== "win32";

let root: string;
let before: string | undefined;
let session = "";

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-escape-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "state");
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left its broker running, re-parented to 1 (W5-31).
  endWithThisProcess({ stateDir: join(root, "state") });
  const broker = await connectToBroker(io, { registry: join(root, "registry") });
  const opened = (await callBroker(broker, "connect", { app: "bash", adapter: "process" })) as { result?: { sessionId: string } };
  session = opened.result!.sessionId;
}, 60_000);

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(join(root, "state"));
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

/** The command line as the person: a terminal of its own. */
function asPerson(...args: string[]): Record<string, unknown> {
  const ran = spawnSync("python3", ["-I", join(FIXTURES, "run-in-pty.py"), "/bin/sh", "-c", 'exec "$@" 2>/dev/null', "sh", process.execPath, CLI, "surface", ...args, "--json"], { encoding: "utf8", env: process.env, timeout: 60_000 });
  return JSON.parse((ran.stdout ?? "").replace(/\r\n/g, "\n")) as Record<string, unknown>;
}

/** The escape: no YAM_PRINCIPAL, a session of its own, on pipes. */
function escaped(...args: string[]): Record<string, unknown> {
  const ran = spawnSync("env", ["-u", "YAM_PRINCIPAL", "python3", "-I", join(FIXTURES, "detach.py"), process.execPath, CLI, "surface", ...args, "--json"], { encoding: "utf8", env: process.env, timeout: 60_000 });
  return JSON.parse(ran.stdout ?? "{}") as Record<string, unknown>;
}

describe("the escape from an agent's tree takes nothing by force (W1A-11)", () => {
  it.runIf(posix)("is refused a forced take and the app's name; the person keeps the target", () => {
    const taken = asPerson("control", "--session", session, "--take", "--holder", "Yam desktop");
    expect(taken["status"], JSON.stringify(taken)).toBe("succeeded");

    const forced = escaped("control", "--session", session, "--take", "--force");
    expect(forced["status"], JSON.stringify(forced)).toBe("refused");
    expect((forced["error"] as { code: string }).code).toBe("PERMISSION_REQUIRED");
    const named = escaped("control", "--session", session, "--take", "--force", "--holder", "Yam desktop");
    expect(named["status"]).toBe("refused");

    const status = asPerson("control", "--session", session);
    expect((status["result"] as { holder?: string }).holder).toBe("Yam desktop");
  }, 120_000);
});
