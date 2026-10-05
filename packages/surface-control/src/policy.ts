/**
 * The person's policy: the grants that outlive a connection (PA-05,
 * computer-control design §5.3, §6, CA-F04).
 *
 * One file, `<state>/access/policy.json`, owner-only in an owner-only
 * directory, written whole by a temporary file and a rename, with a schema
 * version. It is read on every decision, so a person's change applies to the
 * next call, and checked on every read: a file or directory any other account
 * could read or write is refused, the catalogue's defaults apply, and the
 * reason is said — never "allow everything" because a file could not be read.
 *
 * Only a person writes it (PA-05). No route that writes it exists before wave
 * 1b; when one does, it is a person-only access operation, and no MCP tool
 * reaches it.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { grantSchema, type Grant } from "@svatah/yam-contract";
import { z } from "zod";

export const POLICY_SCHEMA_VERSION = 1;

const policySchema = z.object({
  schemaVersion: z.literal(POLICY_SCHEMA_VERSION),
  grants: z.array(grantSchema),
});

export type PolicyRead =
  | { readonly ok: true; readonly grants: readonly Grant[] }
  | { readonly ok: false; readonly grants: readonly []; readonly reason: string };

export function policyPath(stateDir: string): string {
  return join(stateDir, "access", "policy.json");
}

/** Whether a file or directory is only its owner's, and that owner is this user. */
function ownersOnly(path: string, mode: number): string | undefined {
  if (process.platform === "win32") return undefined;
  const stat = statSync(path);
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    return `${path} belongs to another account.`;
  }
  if ((stat.mode & 0o077) !== 0) {
    const octal = (stat.mode & 0o777).toString(8);
    return `${path} can be read or changed by other accounts (mode ${octal}); make it ${mode.toString(8)} with chmod ${mode.toString(8)} ${path}.`;
  }
  return undefined;
}

/** The person's grants, or the reason there are none: the file is refused, and the defaults apply. */
export function readPolicy(stateDir: string): PolicyRead {
  const path = policyPath(stateDir);
  if (!existsSync(path)) return { ok: true, grants: [] };
  const refused = ownersOnly(dirname(path), 0o700) ?? ownersOnly(path, 0o600);
  if (refused !== undefined) return { ok: false, grants: [], reason: `Policy unreadable: ${refused}` };
  try {
    const parsed = policySchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) {
      return { ok: false, grants: [], reason: `Policy unreadable: ${path} is not a policy this build understands.` };
    }
    return { ok: true, grants: parsed.data.grants };
  } catch (error) {
    return { ok: false, grants: [], reason: `Policy unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Replace the person's grants: owner-only, whole, atomically. */
export function writePolicy(stateDir: string, grants: readonly Grant[]): void {
  const path = policyPath(stateDir);
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const temporary = `${path}.${String(process.pid)}.${String(Date.now())}.tmp`;
  const body = { schemaVersion: POLICY_SCHEMA_VERSION, grants: grants.map((one) => grantSchema.parse(one)) };
  writeFileSync(temporary, `${JSON.stringify(body, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}
