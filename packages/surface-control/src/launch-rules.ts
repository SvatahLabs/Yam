/**
 * Today's launch rules, where every client meets them (PA-01, PA-20,
 * computer-control design §1, §18, CA-F04).
 *
 * These lived in `packages/mcp/src/server.ts` and were checked there and
 * nowhere else, so the command line, the service, the SDK and any process that
 * read `broker.json` reached the broker without them. They move here, into the
 * broker's package, unchanged — the launch-refusal fixture extracted at
 * `e5cd7c2` is what says "unchanged". The MCP server asks the broker as every
 * other client does: its own earlier refusal of a page lacked the broker's
 * `details` and `next` and was in no audit entry (W3B-40).
 *
 * Each message says "through this server" because each was written for the MCP
 * server, and a refusal an agent gets through a shell is the same refusal: the
 * server is where the agent's launch grants were configured.
 */
import { isIP } from "node:net";
import { basename, delimiter, dirname, resolve } from "node:path";

/**
 * What a person lets an agent start and open (SF-15): the MCP server's flags,
 * which the server forwards to the broker when it introduces its agent.
 */
export interface LaunchPolicy {
  readonly allowPrograms?: readonly string[];
  readonly allowApps?: readonly string[];
  readonly allowFileUrls?: boolean;
  readonly allowUpload?: boolean;
  /**
   * `--grant <permission>[=<scope>[,<scope>…]]` (computer-control design §5.3,
   * PA-06): what the person who configures the server grants its agent beyond
   * the flags above — computer control among it. Held as *ask* until a person
   * confirms the configuration (`yam access confirm`), as `--allow-program` and
   * `--allow-app` now are (D10).
   */
  readonly grants?: readonly string[];
}

/** Why an agent may not open this page, or `undefined` when it may. */
export function urlRefusal(url: string, policy: LaunchPolicy): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // A path, resolved against the session's base URL by the adapter.
    return undefined;
  }
  if (["http:", "https:", "about:"].includes(parsed.protocol)) return undefined;
  if (parsed.protocol === "file:") {
    return policy.allowFileUrls === true
      ? undefined
      : `An agent may not open file: pages through this server; start it with --allow-file-urls to allow them.`;
  }
  return `An agent may open http, https and about: pages; a ${parsed.protocol} URL is refused.`;
}

/**
 * Every spelling of a URL argument an adapter might open.
 *
 * The tool's schema lets an argument be a list, and the web adapters join a
 * list into one string before they navigate — so `url: ["file:///…"]` was a
 * `file:` page the string check never saw. Each element, and the joined whole.
 */
export function urlsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    const parts = value.map((one) => String(one));
    return [...parts, parts.join(",")];
  }
  return [];
}

/** Whether `host` is this machine's loopback, parsed rather than prefix-matched. */
export function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (bare === "localhost") return true;
  if (isIP(bare) === 4) return bare.split(".")[0] === "127";
  if (isIP(bare) !== 6) return false;
  if (bare === "::1" || bare === "0:0:0:0:0:0:0:1") return true;
  /*
   * An IPv4-mapped address, as a URL serialises it: `[::ffff:127.0.0.1]`
   * becomes `[::ffff:7f00:1]`, so the dotted form is not the one seen here.
   */
  const mapped = /^::ffff:(?:(\d+)\.\d+\.\d+\.\d+|([0-9a-f]{1,4}):[0-9a-f]{1,4})$/.exec(bare);
  if (mapped === null) return false;
  return mapped[1] !== undefined ? mapped[1] === "127" : parseInt(mapped[2]!, 16) >> 8 === 127;
}

/**
 * Whether a list a person wrote names this program (SF-15).
 *
 * An entry with a path names that path. A bare name names the program a shell
 * would find by that name — the bare name itself, or that name in one of the
 * `PATH` directories — and not any file that happens to be called it: allowing
 * `sh` did not mean allowing `/tmp/x/sh`. The `PATH` is the broker's own, never
 * one an agent supplied (design §4).
 */
export function programAllowed(program: string, allowed: readonly string[], path: string = process.env["PATH"] ?? ""): boolean {
  if (allowed.includes("*")) return true;
  const onPath = path.split(delimiter).filter((one) => one !== "");
  return allowed.some((entry) => {
    if (entry.includes("/") || entry.includes("\\")) return samePath(entry, program);
    if (program === entry) return true;
    return basename(program) === entry && onPath.some((dir) => samePath(dir, dirname(program)));
  });
}

/**
 * Whether two paths name the same place.
 *
 * Case matters on Linux and not on Windows, where `PATH` holds
 * `C:\Windows\system32` and a caller writes `C:\Windows\System32\cmd.exe`.
 */
function samePath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/*
 * Starting a program and driving an application need a person's permission
 * (D4, the owner's amendment of 2026-11-09). Until then these sentences told
 * an agent that the person who configures its server allows programs with
 * --allow-program and applications with --allow-app, "none are allowed by
 * default": since D10 those flags allow nothing until a person confirms them,
 * and the sentence sent the agent to the wrong place. The launch-refusal
 * oracle carries the amendment.
 */
export const PROGRAM_REFUSAL = (program: string): string => `This needs a person's permission: start "${program}".`;

/** `app` as it may be named: the caller names one in the sensitive set or the exclusions as a window the agent may not use (design §7.3). */
export const APP_REFUSAL = (app: string): string => `This needs a person's permission: drive ${app}.`;

export const ATTACH_REFUSAL = (attach: string): string =>
  `An agent may join a browser on this machine's loopback only; "${attach}" is not one.`;

export const UPLOAD_REFUSAL =
  "An agent may not put a file from this machine into a page through this server; start it " +
  "with --allow-upload to allow it.";

/**
 * A second session on a target somebody holds. Until W4-47 (the owner,
 * 2026-10-25) it ended "ask them to hand it over", which no tool can do; the
 * launch-refusal oracle carries the amendment, and CHANGELOG.md says so.
 */
export const HELD_TARGET_REFUSAL = (holder: string): string =>
  `"${holder}" holds a session on this target. It is theirs until they let it go or a person takes it back; try again then.`;

export const CLOSE_HELD_REFUSAL = (holder: string): string => `"${holder}" holds this session, so it is theirs to close.`;

/** Every program an adapter might start for this connect, not the one it reads first. */
export function programsStarted(input: { adapter?: string; app?: string; launch?: { bundle?: string; path?: string } }): string[] {
  /*
   * A terminal starts its `app` (or `launch.path`); a desktop adapter starts
   * `launch.bundle` on macOS and `launch.path` elsewhere — so checking one of
   * the two let `bundle: "notepad"` stand beside `path: "cmd.exe"`.
   */
  const programs = input.adapter === "process" ? [input.app ?? input.launch?.path] : [input.launch?.bundle, input.launch?.path];
  return programs.filter((one): one is string => one !== undefined);
}

/** Why an agent may not open this session, or `undefined` when it may. */
export function launchRefusal(
  input: {
    url?: string;
    app?: string;
    attach?: string;
    adapter?: string;
    launch?: { bundle?: string; path?: string };
  },
  policy: LaunchPolicy,
): string | undefined {
  if (input.url !== undefined) {
    const refused = urlRefusal(input.url, policy);
    if (refused !== undefined) return refused;
  }
  if (input.attach !== undefined) {
    let host: string | undefined;
    try {
      host = new URL(input.attach).hostname;
    } catch {
      host = undefined;
    }
    if (host === undefined || !isLoopback(host)) return ATTACH_REFUSAL(input.attach);
  }
  for (const program of programsStarted(input)) {
    if (!programAllowed(program, policy.allowPrograms ?? [])) return PROGRAM_REFUSAL(program);
  }
  if (input.app !== undefined && input.adapter !== "process") {
    const allowed = (policy.allowApps ?? []).map((one) => one.toLowerCase());
    if (!allowed.includes("*") && !allowed.includes(input.app.trim().toLowerCase())) return APP_REFUSAL(input.app);
  }
  return undefined;
}
