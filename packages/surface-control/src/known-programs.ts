/**
 * Known programs (D12, the owner's decision of 2026-10-14; computer-control
 * design §5.4): who a person allows, asks about or refuses ahead of time.
 *
 * An entry is an identity Yam verifies, never a name an agent gives itself:
 *
 * - **a paired agent**, by its record (PA-16): the credential its
 *   configuration carries is what makes a connection that agent, whatever its
 *   client calls itself;
 * - **an executable**, by its real path — the program that started an agent's
 *   MCP server, its *host* (design §3.1), read from the operating system — and,
 *   on macOS, its code signature: the team and identifier a developer signed it
 *   with, or, for a program signed only ad hoc, the hash of its code, so a
 *   different program put at the same path is not the one the person allowed.
 *   One that runs whatever code it is handed — an interpreter or a shell — is
 *   the host of every agent and script started with it, not of one, so it can
 *   be *Ask* or *Deny* and never *Allow*;
 * - **a name**, which is only what an agent says it is. Any program can say it,
 *   so a name can be *Ask* or *Deny* — refusing a name only lowers access — and
 *   never *Allow*.
 *
 * A connection matches every entry its identity does; *Deny* wins, then
 * *Allow*, then *Ask*. A program no entry names is *Ask*. A paired agent is
 * matched by its pairing, never by a name entry (W3B-32, the owner's answer
 * of 2026-10-18): denying an impostor that gives the paired agent's exact
 * name denied the paired agent too. Names fold as the views fold them
 * (`foldName`, W3A-83), so a lookalike of a denied name is denied as well.
 */
import { execFile } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { basename } from "node:path";
import { NAME_NOT_ALLOWED, RUNS_CODE_NOT_ALLOWED, runsAnyCode, type KnownIdentity, type KnownProgram } from "@svatah/yam-contract";
import { foldName } from "@svatah/yam-schema";

/** Who a connection is, as a known program would name it. */
export interface KnownSubject {
  /** Its paired record, when it presented one's credential. */
  readonly paired?: string;
  /** The program that started its MCP server, read from the operating system. */
  readonly host?: string;
  /** The name its client declared. */
  readonly declared?: string;
}

/** How a code signature is read: the broker's own, or a test's. */
export type SignerOf = (path: string) => Promise<string | undefined>;

/** A path as the operating system opens it, or as given when it cannot be resolved. */
export function realPathOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

const signatures = new Map<string, { readonly stamp: string; readonly signer: Promise<string | undefined> }>();

/**
 * An executable's code signature on macOS (D12): `team:<team>/<identifier>`
 * for a developer's signature, `cdhash:<hash>` for one signed ad hoc — which
 * pins its contents — and nothing for one unsigned or whose signature does not
 * verify. Kept per path while the file is the same size and age. Elsewhere
 * there is no signature to read, and the real path is the identity.
 */
export const codeSigner: SignerOf = async (path) => {
  if (process.platform !== "darwin") return undefined;
  let stamp: string;
  try {
    const stat = statSync(path);
    stamp = `${String(stat.size)}:${String(stat.mtimeMs)}:${String(stat.ino)}`;
  } catch {
    return undefined;
  }
  const kept = signatures.get(path);
  if (kept !== undefined && kept.stamp === stamp) return await kept.signer;
  const signer = readSigner(path);
  signatures.set(path, { stamp, signer });
  return await signer;
};

function run(command: string, args: readonly string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((done) => {
    execFile(command, [...args], { timeout: 5_000 }, (error, _stdout, stderr) => {
      const code = error === null ? 0 : typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1;
      done({ code, stderr: String(stderr) });
    });
  });
}

async function readSigner(path: string): Promise<string | undefined> {
  const verified = await run("/usr/bin/codesign", ["--verify", "--strict", path]);
  if (verified.code !== 0) return undefined;
  const shown = await run("/usr/bin/codesign", ["--display", "--verbose=2", path]);
  if (shown.code !== 0) return undefined;
  const field = (name: string): string | undefined => new RegExp(`^${name}=(.+)$`, "m").exec(shown.stderr)?.[1]?.trim();
  const team = field("TeamIdentifier");
  const identifier = field("Identifier");
  if (team !== undefined && team !== "not set" && identifier !== undefined) return `team:${team}/${identifier}`;
  const hash = field("CDHash");
  return hash === undefined ? undefined : `cdhash:${hash}`;
}

/**
 * Why an identity is never *Allow* (D12), in the sentence a person reads, or
 * nothing: a name, which any program can give itself, and a program that
 * runs whatever code it is handed — an interpreter or a shell — which is the
 * host of every agent and script it runs.
 */
export function allowRefusedFor(identity: KnownIdentity): string | undefined {
  if (identity.kind === "name") return NAME_NOT_ALLOWED;
  if (identity.kind === "executable" && runsAnyCode(identity.path)) return RUNS_CODE_NOT_ALLOWED;
  return undefined;
}

/** A known program as Yam reads it, with what the policy says beside it when that is not what Yam takes. */
export type ReadKnownProgram = KnownProgram & { readonly notAllowed?: string; readonly written?: "allow" };

/**
 * An entry as Yam reads it (D12): one that can never be *Allow* carries why,
 * and an *Allow* the policy holds for it anyway — hand-edited, or written
 * before Yam refused it — is read as *Ask*, with what the policy says beside
 * it, so Access says so rather than drawing an Allow that allows nothing.
 */
export function asRead(entry: KnownProgram): ReadKnownProgram {
  const notAllowed = allowRefusedFor(entry.identity);
  if (notAllowed === undefined) return entry;
  return entry.effect === "allow" ? { ...entry, effect: "ask", written: "allow", notAllowed } : { ...entry, notAllowed };
}

/**
 * The known program a connection is (D12): *Deny* if any entry it matches
 * says so, else *Allow* if an entry by an identity Yam verifies says so, else
 * the *Ask* entry it matches, else none — which is *Ask* too.
 */
export async function knownFor(known: readonly KnownProgram[], subject: KnownSubject, signerOf: SignerOf = codeSigner): Promise<KnownProgram | undefined> {
  const matching: KnownProgram[] = [];
  const host = subject.host === undefined ? undefined : realPathOf(subject.host);
  // A name, or an interpreter or a shell, allows nothing, whatever a policy says.
  for (const entry of known.map(asRead)) {
    const identity = entry.identity;
    if (identity.kind === "agent" && subject.paired !== undefined && identity.agent === subject.paired) matching.push(entry);
    if (identity.kind === "name" && subject.paired === undefined && subject.declared !== undefined && foldName(identity.name) === foldName(subject.declared)) matching.push(entry);
    if (identity.kind === "executable" && host !== undefined && identity.path === host) {
      /*
       * On macOS the signature is the identity as much as the path: an entry
       * made there carries it, and a program that does not carry the same one
       * now is not that program. An entry without one allows nothing there.
       */
      if (process.platform === "darwin" && entry.effect === "allow") {
        const signer = identity.signer === undefined ? undefined : await signerOf(host);
        matching.push(signer !== undefined && signer === identity.signer ? entry : { ...entry, effect: "ask" });
      } else matching.push(entry);
    }
  }
  return matching.find((one) => one.effect === "deny") ?? matching.find((one) => one.effect === "allow") ?? matching[0];
}

/** What a person reads for an executable: its file name, then where it is. */
export function executableLabel(path: string): string {
  return basename(path);
}
