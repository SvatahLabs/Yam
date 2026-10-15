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
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { grantSchema, type Grant } from "@svatah/yam-contract";
import { z } from "zod";

export const POLICY_SCHEMA_VERSION = 1;

/**
 * The person's settings beside their grants. How long sessions and holds last
 * (PA-17) is the person's to choose, so it lives in the person's file — not in
 * an environment variable, which an agent's configuration can set.
 */
export const policySettingsSchema = z.object({
  sessionIdleMinutes: z.number().positive().optional(),
  sessionMaxHours: z.number().positive().optional(),
  holdMaxMinutes: z.number().positive().optional(),
  /** The audit (design §9): how many days and megabytes it keeps, and whether it keeps typed text. */
  auditRetentionDays: z.number().positive().optional(),
  auditMaxMegabytes: z.number().positive().optional(),
  /** The days the size limit never cuts (W1B-26); 0 turns the floor off. */
  auditFloorDays: z.number().nonnegative().optional(),
  auditTypedText: z.boolean().optional(),
});
export type PolicySettings = z.infer<typeof policySettingsSchema>;

/**
 * A paired agent (PA-16, design §3.1, §6; CA-U07): a name the person gave it
 * and a credential its configuration carries, kept here as a hash. An MCP
 * server that presents the credential is this agent whatever its client calls
 * itself, so its grants — *always* among them, which only a paired agent can
 * have — follow it across restarts and host programs.
 */
export const pairedAgentSchema = z.object({
  id: z.string().regex(/^a_[A-Za-z0-9_-]+$/),
  name: z.string().min(1).max(200),
  /** SHA-256 of the credential, hex. The credential itself is in the agent's configuration only. */
  credential: z.string().regex(/^[0-9a-f]{64}$/),
  /** The profile its configuration was copied with ("computer" for computer control). */
  profile: z.string().optional(),
  createdAt: z.string(),
  createdBy: z.string(),
});
export type PairedAgent = z.infer<typeof pairedAgentSchema>;

const policySchema = z.object({
  schemaVersion: z.literal(POLICY_SCHEMA_VERSION),
  grants: z.array(grantSchema),
  settings: policySettingsSchema.optional(),
  agents: z.array(pairedAgentSchema).optional(),
});

export type PolicyRead =
  | { readonly ok: true; readonly grants: readonly Grant[]; readonly settings: PolicySettings; readonly agents: readonly PairedAgent[] }
  | { readonly ok: false; readonly grants: readonly []; readonly settings: PolicySettings; readonly agents: readonly []; readonly reason: string };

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
  if (!existsSync(path)) return { ok: true, grants: [], settings: {}, agents: [] };
  const refused = ownersOnly(dirname(path), 0o700) ?? ownersOnly(path, 0o600);
  if (refused !== undefined) return { ok: false, grants: [], settings: {}, agents: [], reason: `Policy unreadable: ${refused}` };
  try {
    const parsed = policySchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.success) {
      return { ok: false, grants: [], settings: {}, agents: [], reason: `Policy unreadable: ${path} is not a policy this build understands.` };
    }
    return { ok: true, grants: parsed.data.grants, settings: parsed.data.settings ?? {}, agents: parsed.data.agents ?? [] };
  } catch (error) {
    return { ok: false, grants: [], settings: {}, agents: [], reason: `Policy unreadable: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Replace the person's grants, keeping their settings and paired agents unless
 * given new ones: owner-only, whole, atomically.
 */
export function writePolicy(stateDir: string, grants: readonly Grant[], settings?: PolicySettings, agents?: readonly PairedAgent[]): void {
  const path = policyPath(stateDir);
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const temporary = `${path}.${String(process.pid)}.${String(Date.now())}.tmp`;
  const before = settings === undefined || agents === undefined ? readPolicy(stateDir) : undefined;
  const kept = settings ?? before!.settings;
  const paired = agents ?? before!.agents;
  const body = {
    schemaVersion: POLICY_SCHEMA_VERSION,
    grants: grants.map((one) => grantSchema.parse(one)),
    ...(Object.keys(kept).length === 0 ? {} : { settings: policySettingsSchema.parse(kept) }),
    ...(paired.length === 0 ? {} : { agents: paired.map((one) => pairedAgentSchema.parse(one)) }),
  };
  writeFileSync(temporary, `${JSON.stringify(body, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

const hashOf = (credential: string): string => createHash("sha256").update(credential, "utf8").digest("hex");

/**
 * Pair an agent (PA-16): a record, and the credential its configuration will
 * carry — answered once, here, and kept only as its hash.
 */
export function pairAgent(stateDir: string, input: { readonly name: string; readonly profile?: string; readonly by: string; readonly now?: number }): { readonly agent: PairedAgent; readonly credential: string } {
  const policy = readPolicy(stateDir);
  if (!policy.ok) throw new Error(policy.reason);
  const credential = `yam_agent_${randomBytes(32).toString("base64url")}`;
  const agent: PairedAgent = {
    id: `a_${randomBytes(9).toString("base64url")}`,
    name: input.name,
    credential: hashOf(credential),
    ...(input.profile === undefined ? {} : { profile: input.profile }),
    createdAt: new Date(input.now ?? Date.now()).toISOString(),
    createdBy: input.by,
  };
  writePolicy(stateDir, policy.grants, policy.settings, [...policy.agents, agent]);
  return { agent, credential };
}

/** The paired agent a credential names, compared in constant time; none for anything else. */
export function pairedByCredential(stateDir: string, credential: string | undefined): PairedAgent | undefined {
  if (typeof credential !== "string" || credential === "") return undefined;
  const given = Buffer.from(hashOf(credential), "hex");
  return readPolicy(stateDir).agents.find((one) => timingSafeEqual(Buffer.from(one.credential, "hex"), given));
}

/** Rename a paired agent; whether there was one. */
export function renamePaired(stateDir: string, id: string, name: string): boolean {
  const policy = readPolicy(stateDir);
  if (!policy.ok || !policy.agents.some((one) => one.id === id)) return false;
  writePolicy(stateDir, policy.grants, policy.settings, policy.agents.map((one) => (one.id === id ? { ...one, name } : one)));
  return true;
}

/**
 * Take back the person's grants for a while — of these principals, or of all —
 * as a stop does (design §8 step 4; W2U-06), and answer them. A grant for a
 * while is one whose lifetime is not *always*: what `yam access grant --until
 * 1h` and the app's *Allow an agent to do something* make. Only what allows:
 * a refusal or an ask for a while is kept, because taking either back could
 * raise access, and a stop only lowers it. A policy this broker cannot read
 * is left as it is — written back, it would lose every grant and paired
 * agent in it.
 */
export function revokeTemporary(stateDir: string, principals?: readonly string[]): Grant[] {
  const policy = readPolicy(stateDir);
  if (!policy.ok) return [];
  const gone = policy.grants.filter(
    (one) => one.effect === "allow" && one.lifetime.kind !== "always" && (principals === undefined || principals.includes(one.principal)),
  );
  if (gone.length > 0) writePolicy(stateDir, policy.grants.filter((one) => !gone.includes(one)), policy.settings, policy.agents);
  return gone;
}

/** Forget a paired agent: its record, its credential and every grant naming it. Whether there was one. */
export function forgetPaired(stateDir: string, id: string): boolean {
  const policy = readPolicy(stateDir);
  if (!policy.ok || !policy.agents.some((one) => one.id === id)) return false;
  writePolicy(
    stateDir,
    policy.grants.filter((one) => one.principal !== id),
    policy.settings,
    policy.agents.filter((one) => one.id !== id),
  );
  return true;
}

/**
 * The configurations a person has confirmed (design §5.3, PA-06):
 * `<state>/access/confirmations.json`, written by `yam access confirm`. Read
 * at every decision, as the policy is; owner-only, or none count — an
 * unconfirmed configuration is only asked about, never allowed more.
 */
export function confirmedConfigurations(stateDir: string): Set<string> {
  const path = join(stateDir, "access", "confirmations.json");
  if (!existsSync(path)) return new Set();
  if (ownersOnly(dirname(path), 0o700) !== undefined || ownersOnly(path, 0o600) !== undefined) return new Set();
  try {
    const kept = JSON.parse(readFileSync(path, "utf8")) as { confirmations?: Array<{ configuration?: unknown }> };
    return new Set((kept.confirmations ?? []).map((one) => one.configuration).filter((one): one is string => typeof one === "string"));
  } catch {
    return new Set();
  }
}
