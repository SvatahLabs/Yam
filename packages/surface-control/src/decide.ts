/**
 * The decision point (PA-01, PA-04, computer-control design §5.2, CA-F04).
 *
 * One pure function decides whether a principal may use a permission on a
 * target, from the grants that apply, the catalogue's defaults, the hard
 * exclusions and whether a person can be asked. The broker calls it before
 * every surface operation reaches the dispatcher; the MCP server calls the same
 * rules earlier for a faster answer; the service and MCP's project tools ask
 * it through `POST /decide`. Nothing else decides.
 *
 * Ordering is by specificity, not by effect: a broad `ask` from a
 * configuration must not override a person's narrower `allow`, or every call
 * re-asks and teaches the person to click *Allow* without reading. `deny`
 * still wins outright.
 *
 * With no person view live — all of wave 1a — `ask` is `deny`, and every
 * existing permission refuses with today's message, byte for byte (design §4):
 * the launch-refusal fixture holds that.
 */
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, normalize, sep } from "node:path";
import type { ErrorNext, Grant, Permission, Principal } from "@svatah/yam-contract";
import { permissionByName } from "@svatah/yam-contract";
import {
  APP_REFUSAL,
  ATTACH_REFUSAL,
  PROGRAM_REFUSAL,
  UPLOAD_REFUSAL,
  isLoopback,
  programAllowed,
  urlRefusal,
  type LaunchPolicy,
} from "./launch-rules.js";

/** What one operation needs, against what. */
export interface Check {
  readonly permission: Permission;
  /** A URL, an endpoint, a program, an application, a path, a host, a project. */
  readonly target: string;
  /** For `program.start`: the arguments it would be started with. */
  readonly args?: readonly string[];
  /** Set by the caller when the target is a hard exclusion, saying what it is. */
  readonly excluded?: string;
  /** The hash of the call this check is part of: what an *allow once* is bound to (design §5.1). */
  readonly batch?: string;
  /** What the call declared secret: kept out of every record of this check (W1B-22). */
  readonly secrets?: readonly string[];
}

export interface DecisionContext {
  /** Every live grant that might apply: policy, launch, approvals. */
  readonly grants: readonly Grant[];
  /** Whether any person view is live; with none, `ask` is `deny` (§7). */
  readonly personViewLive: boolean;
  /** The stop state (§8). Wave 1b writes it; wave 1a reads nothing stopped. */
  readonly stopped?: { readonly global: boolean; readonly agents: readonly string[] };
  /** For an attributed connection: the agent connection whose grants it acts under. */
  readonly actingFor?: string;
  /** The agent's configuration (design §5.3): what a timed approval names, so it outlives a reconnect. */
  readonly configuration?: string;
  /** Now, for grants that end at a time. */
  readonly now?: number;
}

export type Decision =
  | { readonly effect: "allow"; readonly because: string; readonly grant?: Grant }
  /*
   * A person view is live and this is the person's to answer (design §7):
   * the caller makes a request and waits. `message` is what the refusal says
   * if nobody answers — today's, for a permission that existed.
   */
  | { readonly effect: "ask"; readonly message: string; readonly grant?: Grant }
  | {
      readonly effect: "deny";
      readonly code: "PERMISSION_REQUIRED" | "ACCESS_STOPPED";
      readonly kind: "grant" | "excluded" | "unattended" | "stopped";
      readonly message: string;
      readonly next: ErrorNext;
      readonly grant?: Grant;
      /** The answer was `ask` and nobody could be asked: a request is still worth making, for a person to answer later. */
      readonly asked?: true;
    };

const COMPUTER_CONTROL = new Set<Permission>([
  "screen.view",
  "input.pointer",
  "input.keyboard",
  "input.system",
  "clipboard.read",
  "clipboard.write",
  "window.manage",
]);

/*
 * What touches the person's display besides computer control (PA-08,
 * W2U-68): an application, driven through its accessibility interface, and a
 * browser that was already running — the person's own, with its signed-in
 * sessions, or an application's renderer, Yam's among them; design §10.2
 * names these two as the ways onto Yam's own window. Neither is computer
 * control by the catalogue's flag, so a stop let anyone but an agent drive
 * them. A page opened or scripted in a browser Yam starts for the session is
 * not here: it is headless unless asked for, driven through the browser's own
 * protocol rather than the person's pointer and keyboard, and reaches nothing
 * else on the display, so a script keeps it through a stop (D4, W1B-06).
 */
const TOUCHES_THE_DISPLAY = new Set<Permission>(["app.drive", "web.attach"]);

/** What an agent can be told to pass on when nobody can be asked (§7.3). */
const NOBODY_TO_ASK: ErrorNext = {
  kind: "tell-person",
  sentence:
    "Nobody is at Yam to approve this. Open Yam, or run yam access watch in a terminal, then I can ask again.",
};

/**
 * Whether a grant names this principal: itself, the agent it acts for, its
 * configuration, its paired agent, or a class. What `access_status` shows an
 * agent as its own grants, too (W2-31).
 */
export function namesPrincipal(grant: Grant, principal: Principal, actingFor: string | undefined, configuration?: string): boolean {
  if (grant.principal === principal.id) return true;
  if (actingFor !== undefined && grant.principal === actingFor) return true;
  if (configuration !== undefined && grant.principal === configuration) return true;
  if (principal.agent !== undefined && grant.principal === principal.agent) return true;
  if (principal.kind === "unattributed" && grant.principal === "unattributed") return true;
  if (principal.kind === "agent" && grant.principal === "agent:*") return true;
  return false;
}

const isWildcard = (entry: string): boolean => entry.includes("*");

/** An address as it is, with its dot segments resolved; what is not one, as it was given. */
const addressOf = (target: string): string => {
  try {
    return new URL(target).href;
  } catch {
    return target;
  }
};

/**
 * A scope entry as it is granted and shown (W1B-19): trimmed, and a path or an
 * address with its dot segments resolved, so what a person reads is what it
 * covers. `/usr/bin/git/../../../bin/sh` is `/bin/sh`, and `" *"` is `*`. An
 * entry that reads as nothing is no entry: `undefined`, which covers nothing.
 */
export function normalizeScope(permission: Permission, entry: string): string | undefined {
  const trimmed = entry.trim();
  if (trimmed === "") return undefined;
  if (trimmed === "*") return "*";
  switch (permission) {
    case "web.open":
      return /^[a-z][a-z0-9+.-]*:$/i.test(trimmed) ? trimmed.toLowerCase() : addressOf(trimmed);
    case "program.start": {
      const [program, ...args] = trimmed.split(/\s+/);
      return [/[\\/]/.test(program!) ? normalize(program!) : program!, ...args].join(" ");
    }
    case "file.upload":
    case "project.run":
    case "project.edit":
      return normalize(trimmed);
    default:
      return trimmed;
  }
}

/**
 * A path as the operating system will open it (W1B-33): through every link,
 * as far as it exists, and the rest as written. An upload named a link inside
 * a granted folder and was judged there, while the adapter read the file it
 * pointed at outside it. A path that is not absolute is left alone — `*`, the
 * upload that names no file, is one.
 */
function realPath(path: string): string {
  if (!isAbsolute(path)) return path;
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : `${realPath(parent).replace(/[\\/]$/, "")}${sep}${basename(path)}`;
  }
}

/** Whether one scope entry covers a check's target, by the permission's scope type. */
export function scopeCovers(permission: Permission, entry: string, check: Check): boolean {
  const scope = normalizeScope(permission, entry);
  if (scope === undefined) return false;
  if (scope === "*") return true;
  switch (permission) {
    case "web.open": {
      // `file:` names a scheme; anything else is a prefix of the address, both with their dot segments resolved.
      if (/^[a-z][a-z0-9+.-]*:$/.test(scope)) {
        try {
          return new URL(check.target).protocol === scope;
        } catch {
          return false;
        }
      }
      return addressOf(check.target).startsWith(scope);
    }
    case "program.start": {
      // `git` covers git with any arguments; `git status` covers `git status …` only.
      const [program, ...required] = scope.split(/\s+/).filter((one) => one !== "");
      if (program === undefined || !programAllowed(check.target, [program])) return false;
      return required.every((arg, at) => check.args?.[at] === arg);
    }
    case "app.drive":
    case "screen.view":
    case "input.pointer":
    case "input.keyboard":
    case "window.manage":
      return scope.toLowerCase() === check.target.trim().toLowerCase();
    case "file.upload": {
      // Both by their real paths: the file the adapter will read, and the folder as it is (on macOS `/tmp` is `/private/tmp`).
      const target = realPath(normalize(check.target));
      const root = realPath(scope.length > 1 ? scope.replace(/[\\/]+$/, "") : scope);
      return target === root || target.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
    }
    case "project.run":
    case "project.edit": {
      const target = normalize(check.target);
      return target === scope || target.startsWith(scope.endsWith(sep) ? scope : `${scope}${sep}`);
    }
    default:
      return scope === check.target;
  }
}

/** How narrow a grant is: a named target beats a pattern, a pattern beats `*`. */
function specificity(grant: Grant): number {
  if (grant.scope.length === 0) return 0;
  if (grant.scope.every((one) => one === "*")) return 1;
  if (grant.scope.some(isWildcard)) return 2;
  return 3;
}

const ORIGIN_RANK: Record<Grant["origin"], number> = { approval: 3, policy: 3, launch: 2, default: 1 };

/** Today's refusal for an existing permission's default, byte for byte (design §4, §18). */
function todaysRefusal(check: Check): string {
  switch (check.permission) {
    case "web.open":
      return urlRefusal(check.target, {}) ?? `An agent may not open "${check.target}".`;
    case "web.attach":
      return ATTACH_REFUSAL(check.target);
    case "program.start":
      return PROGRAM_REFUSAL(check.target);
    case "app.drive":
      return APP_REFUSAL(check.target);
    case "file.upload":
      return UPLOAD_REFUSAL;
    case "web.script":
      return "An agent may not run its own script in a page through this server; a person can allow it for a site.";
    case "project.run":
      return "An agent may not run this project's flows, which runs its code, unless its server was started on the project.";
    case "project.edit":
      return "An agent may not change this project's flows unless its server was started on the project.";
    default: {
      const sentence = permissionByName(check.permission)?.sentence ?? check.permission;
      return `This needs a person's permission: ${sentence.charAt(0).toLowerCase()}${sentence.slice(1)}`;
    }
  }
}

/** The catalogue's default for an agent, made concrete for this target (design §4). */
function agentDefault(check: Check): "allow" | "ask" | "deny" {
  switch (check.permission) {
    case "web.open":
      return urlRefusal(check.target, {}) === undefined ? "allow" : "deny";
    case "web.attach": {
      try {
        return isLoopback(new URL(check.target).hostname) ? "allow" : "deny";
      } catch {
        return "deny";
      }
    }
    case "http.request":
      return "allow";
    case "session.observe":
      return "deny";
    default:
      return permissionByName(check.permission)?.defaultForAgents ?? "deny";
  }
}

function denied(
  check: Check,
  kind: "grant" | "excluded" | "unattended" | "stopped",
  message: string,
  next: ErrorNext,
  grant?: Grant,
): Decision {
  return {
    effect: "deny",
    code: kind === "stopped" ? "ACCESS_STOPPED" : "PERMISSION_REQUIRED",
    kind,
    message,
    next,
    ...(grant === undefined ? {} : { grant }),
  };
}

/** Whether `principal` may use `check.permission` on `check.target` (design §5.2). */
export function decide(principal: Principal, check: Check, context: DecisionContext): Decision {
  const control = COMPUTER_CONTROL.has(check.permission);
  /*
   * One agent's stop names its connection and its configuration (W1B-05): a
   * connection id is new at every introduction, so an agent that came back
   * as a new connection was no longer stopped.
   */
  const stopped =
    context.stopped !== undefined &&
    (context.stopped.global ||
      context.stopped.agents.includes(context.actingFor ?? principal.id) ||
      (context.configuration !== undefined && context.stopped.agents.includes(context.configuration)) ||
      // A paired agent stopped by its record (PA-16): every connection it makes, under any name.
      (principal.agent !== undefined && context.stopped.agents.includes(principal.agent)));
  /*
   * What a stop refuses (PA-08, design §8; W1B-06): anything that touches the
   * display — computer control, an application, a browser already running
   * (W2U-68) — or starts a program — and a project's run starts browsers and
   * applications — for anyone but the app; and a stopped agent, everything it
   * would do, as the broker already refuses its operations that act. Reading
   * another principal's session only looks. Before, an agent's `yam_run` and
   * `yam_record` went on through a stop, and a call that had waited for the
   * person went on once they approved it, whatever had been stopped meanwhile.
   */
  const actsAnywhere =
    control || TOUCHES_THE_DISPLAY.has(check.permission) || check.permission === "program.start" || check.permission === "project.run";
  const agentActs = principal.kind === "agent" && check.permission !== "session.observe";
  if (stopped && (actsAnywhere || agentActs) && !(principal.kind === "person" && principal.channel === "app")) {
    return denied(check, "stopped", "Agents were stopped by a person. Nothing was done.", { kind: "do-not-retry" });
  }
  if (principal.kind === "person") return { effect: "allow", because: "a person" };

  /*
   * What no grant covers (§10.2), unless a person named it — and a wildcard is
   * never naming it.
   */
  const live = (grant: Grant): boolean =>
    // *Once* approves exactly the call it was asked for; a time-boxed grant ends on time (§5.1, PA-17).
    (grant.lifetime.kind !== "once" || (check.batch !== undefined && grant.lifetime.batch === check.batch)) &&
    (grant.lifetime.kind !== "until" || context.now === undefined || Date.parse(grant.lifetime.until) > context.now);
  const candidates = context.grants.filter(
    (grant) =>
      grant.permission === check.permission &&
      live(grant) &&
      namesPrincipal(grant, principal, context.actingFor, context.configuration ?? principal.configuration) &&
      grant.scope.some((entry) => scopeCovers(check.permission, entry, check)),
  );
  if (check.excluded !== undefined) {
    const named = candidates.find(
      (grant) => grant.effect === "allow" && grant.scope.some((entry) => !isWildcard(entry) && scopeCovers(check.permission, entry, check)),
    );
    if (named === undefined) {
      return denied(check, "excluded", `${check.excluded} Nothing was done.`, { kind: "do-not-retry" });
    }
  }

  const deny = candidates.find((grant) => grant.effect === "deny");
  if (deny !== undefined) return denied(check, "grant", todaysRefusal(check), { kind: "do-not-retry" }, deny);

  const ranked = [...candidates].sort(
    (a, b) =>
      specificity(b) - specificity(a) ||
      (a.effect === "ask" ? 0 : 1) - (b.effect === "ask" ? 0 : 1) ||
      ORIGIN_RANK[b.origin] - ORIGIN_RANK[a.origin],
  );
  const grant = ranked[0];

  // Unattributed keeps today's behaviour for every permission that existed (D4).
  const effect =
    grant?.effect ?? (principal.kind === "unattributed" ? (control ? "deny" : "allow") : agentDefault(check));

  if (effect === "allow") {
    if (control && grant !== undefined && grant.attendance === "attended" && !context.personViewLive) {
      return denied(check, "unattended", "This needs a person watching, and nobody is. Nothing was done.", NOBODY_TO_ASK, grant);
    }
    return { effect: "allow", because: grant === undefined ? "the catalogue's default" : `grant ${grant.id}`, ...(grant === undefined ? {} : { grant }) };
  }
  /*
   * `ask` with a person view live is the person's to answer (§7). With nobody
   * to ask it is `deny`, with today's message and a sentence to pass on (§4,
   * §7.3) — and marked, so the caller still makes the request a person can
   * answer later.
   */
  if (effect === "ask" && context.personViewLive) {
    return { effect: "ask", message: todaysRefusal(check), ...(grant === undefined ? {} : { grant }) };
  }
  if (effect === "ask") return { ...denied(check, "grant", todaysRefusal(check), NOBODY_TO_ASK, grant), asked: true } as Decision;
  return denied(check, "grant", todaysRefusal(check), { kind: "do-not-retry" }, grant);
}

/* ── the launch grants an MCP server's flags make (design §5.3) ────────────── */

let counter = 0;
const grantId = (): string => `g_launch_${(counter += 1).toString(36)}`;

/**
 * The grants a server's flags make for the agent it introduces. A server
 * started inside another agent's tree is capped at what that agent holds
 * (§3.5, nested servers).
 */
export function launchGrants(principal: string, policy: LaunchPolicy, root: string | undefined, now: string): Grant[] {
  const grant = (permission: Permission, scope: string[]): Grant => ({
    id: grantId(),
    principal,
    permission,
    scope,
    effect: "allow",
    lifetime: { kind: "disconnect" },
    attendance: "attended",
    origin: "launch",
    createdBy: "configuration",
    createdAt: now,
  });
  const out: Grant[] = [];
  if ((policy.allowPrograms ?? []).length > 0) out.push(grant("program.start", [...policy.allowPrograms!]));
  if ((policy.allowApps ?? []).length > 0) out.push(grant("app.drive", [...policy.allowApps!]));
  if (policy.allowFileUrls === true) out.push(grant("web.open", ["file:"]));
  if (policy.allowUpload === true) out.push(grant("file.upload", ["*"]));
  if (root !== undefined) {
    out.push(grant("project.run", [root]));
    out.push(grant("project.edit", [root]));
  }
  return out;
}

/** A nested server's flags, capped at its parent's: it cannot hand out more than it was given. */
/** The packaged app's bundle identifier (`forge.config.ts`). */
const YAM_BUNDLE_ID = "com.svatah.yam";

/** Names Yam goes by, as an application (design §10.2): what no wildcard covers. */
export const YAM_NAMES = new RegExp(`^(yam|yam desktop|yam\\.app|yam\\.exe|${YAM_BUNDLE_ID.replace(/\./g, "\\.")})$`, "i");

export function capPolicy(child: LaunchPolicy, parent: LaunchPolicy): LaunchPolicy {
  const cap = (mine: readonly string[] | undefined, theirs: readonly string[] | undefined, allowed: (one: string) => boolean): string[] => {
    const wanted = mine ?? [];
    if (wanted.includes("*")) return [...(theirs ?? [])];
    return wanted.filter(allowed);
  };
  const parentPrograms = parent.allowPrograms ?? [];
  const parentApps = (parent.allowApps ?? []).map((one) => one.toLowerCase());
  return {
    allowPrograms: cap(child.allowPrograms, parent.allowPrograms, (one) => programAllowed(one, parentPrograms)),
    // A parent's '*' does not cover Yam, so it cannot hand Yam on either (design §10.2).
    allowApps: cap(child.allowApps, parent.allowApps, (one) => (parentApps.includes("*") && !YAM_NAMES.test(one.trim())) || parentApps.includes(one.toLowerCase())),
    allowFileUrls: child.allowFileUrls === true && parent.allowFileUrls === true,
    allowUpload: child.allowUpload === true && parent.allowUpload === true,
  };
}
