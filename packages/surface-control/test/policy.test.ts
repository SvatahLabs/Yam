/**
 * The person's policy file (PA-05, computer-control design §6, CA-F04).
 *
 * Owner-only, versioned, written whole; refused — and the catalogue's defaults
 * applied, and the refusal said — when another account could read or change
 * it. Never "allow everything" because a file could not be read.
 */
import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Grant } from "@svatah/yam-contract";
import {
  CONNECTION_HEADER,
  createAdapterFactory,
  generateToken,
  helloBroker,
  policyPath,
  readPolicy,
  startBroker,
  writePolicy,
} from "../src/index.js";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const state = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-policy-"));
  made.push(dir);
  return dir;
};

const ALLOW_PYTHON: Grant = {
  id: "g_python",
  principal: "agent:*",
  permission: "program.start",
  scope: ["python3"],
  effect: "allow",
  lifetime: { kind: "always" },
  attendance: "attended",
  origin: "policy",
  createdBy: "p_me",
  createdAt: "2026-10-05T00:00:00Z",
};

describe.skipIf(process.platform === "win32")("the policy file (PA-05)", () => {
  it("is written owner-only, in an owner-only directory, and read back", () => {
    const dir = state();
    writePolicy(dir, [ALLOW_PYTHON]);
    expect(statSync(policyPath(dir)).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(policyPath(dir))).mode & 0o777).toBe(0o700);
    expect(readPolicy(dir)).toEqual({ ok: true, grants: [ALLOW_PYTHON], settings: {}, agents: [], switches: {}, known: [] });
  });

  it("is refused when another account can read it, naming the fix", () => {
    const dir = state();
    writePolicy(dir, [ALLOW_PYTHON]);
    chmodSync(policyPath(dir), 0o640);
    const read = readPolicy(dir);
    expect(read.ok).toBe(false);
    expect(read.grants).toEqual([]);
    expect((read as { reason: string }).reason).toContain(`chmod 600 ${policyPath(dir)}`);
  });

  it("is refused when its directory is open to others", () => {
    const dir = state();
    writePolicy(dir, [ALLOW_PYTHON]);
    chmodSync(dirname(policyPath(dir)), 0o755);
    expect(readPolicy(dir).ok).toBe(false);
  });

  it("is refused when it is not a policy this build understands", () => {
    const dir = state();
    writePolicy(dir, []);
    writeFileSync(policyPath(dir), JSON.stringify({ schemaVersion: 99, grants: "everything" }), { mode: 0o600 });
    expect(readPolicy(dir).ok).toBe(false);
  });

  it("decides with it while it is the owner's, and with the defaults — and says so — when it is not", async () => {
    const dir = state();
    writePolicy(dir, [ALLOW_PYTHON]);
    const token = generateToken();
    const broker = await startBroker({
      token,
      stateDir: dir,
      registeredAdapters: ["process"],
      factory: createAdapterFactory(async () => {
        throw new Error("nothing is started in this test");
      }, () => ["process"]),
    });
    try {
      const address = { url: broker.url, token, hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "policy-agent" } } };
      const { connection } = await helloBroker(address);
      const ask = async (): Promise<{ effect: string; reason: string }> =>
        (await (
          await fetch(`${broker.url}/decide`, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
            body: JSON.stringify({ permission: "program.start", target: "python3" }),
          })
        ).json()) as { effect: string; reason: string };
      const health = async (): Promise<{ policy: string }> =>
        (await (await fetch(`${broker.url}/health`, { headers: { authorization: `Bearer ${token}` } })).json()) as { policy: string };

      expect((await ask()).effect).toBe("allow");
      expect((await health()).policy).toBe("in force");

      chmodSync(policyPath(dir), 0o644);
      expect((await ask()).effect).toBe("deny");
      expect((await health()).policy).toContain("Policy unreadable");
    } finally {
      await broker.close();
    }
  });
});
