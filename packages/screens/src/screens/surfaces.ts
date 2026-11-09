/**
 * Surfaces — connect to something, then inspect and act on it (T14, T15).
 *
 * This is the screen the desktop opens into, and it has two moods. With no
 * session chosen it is the connect flow of T14: discovery grouped by platform
 * with the exact prerequisite shown for anything unavailable, and the sessions
 * that are open now — an agent's as much as a person's.
 *
 * With a session chosen it is T15's **action inspector**: the surface's semantic
 * tree, a selected control, and a form built from what the *catalogue* says that
 * action needs (`ACTION_FORMS`). Fill takes a value, click takes the control,
 * drag takes two, navigate takes a URL — and an HTTP surface, whose `act`
 * refuses everything and whose tree is empty, gets the request form instead.
 *
 * It is a client of the broker and of nothing else. Everything here is a
 * `GET /targets`, `GET /sessions`, `…/capabilities`, `…/snapshot` or
 * `…/describe` answer — the catalogue's own routes, the same sessions the CLI
 * and a generic MCP client address (SF-03). The screen holds no session store,
 * no operation list, and no idea of what an action needs beyond what the
 * contract publishes.
 */
/*
 * The action vocabulary from the browser-safe entry (T18).
 *
 * `@svatah/yam-schema`'s barrel is one bundled file that carries
 * `canonical.ts`'s `node:crypto` import, so a renderer that pulled
 * `offeredActions` from it could not be built at all — the shipped desktop
 * bundle failed on `"createHash" is not exported by "__vite-browser-external"`.
 * The names are identical and the barrel still re-exports them; this import
 * only says which *file* the browser gets.
 */
import { offeredActions, defaultActionForRole, type ActionForm } from "@svatah/yam-schema/action-forms";
import type { CapabilityFlag, SurfaceKind } from "@svatah/yam-schema";
import { hideAddressSecrets } from "../address.js";
import { failureWords, type FailureAction } from "../failures.js";
import { sessionKindWord, sessionName } from "../connect.js";
import { DESKTOP_HOLDER } from "../holder.js";
import { Sources, dotted, plural } from "../load.js";
import type { Pill, ScreenParams, ScreenStateBase } from "../types.js";
import type { ScreenService } from "../service.js";
import { pngDataUrl, pngInfo, previewScale, type SurfaceBox } from "./preview.js";

/** How a person reads an adapter's home: "a browser, an app, a device or an API". */
const FAMILY: Readonly<Record<string, string>> = {
  playwright: "Browser",
  bidi: "Browser",
  ax: "Native app",
  uia: "Native app",
  appium: "Device",
  http: "API",
};
const OTHER_FAMILY = "Other";

/** The order the families are drawn in, so a browser is always the first offer. */
const FAMILY_ORDER = ["Browser", "API", "Native app", "Device", OTHER_FAMILY];

/** How many nodes the inspector's tree asks for. Bounded, and it says when it truncated. */
export const TREE_MAX_NODES = 200;

/** One adapter the service reported, with its readiness and, when not, why. */
export interface SurfaceAdapterRow {
  readonly adapter: string;
  readonly family: string;
  readonly registered: boolean;
  readonly available: boolean;
  readonly platform: readonly string[];
  /** The exact reason it is unavailable, from the service — never inferred here. */
  readonly reason?: string;
  /** What a person would have to install or grant to make it available. */
  readonly prerequisites: readonly string[];
  /** The one command that would make it available, where there is one (`AX-06`). */
  readonly install?: string;
  readonly pill: Pill;
}

/** One target the service discovered — an adapter, or a URL through one. */
export interface SurfaceTargetRow {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly adapter: string;
  readonly url?: string;
  readonly application?: string;
  readonly ready: boolean;
  readonly reason?: string;
}

/** A platform family, with its adapters and any targets discovered under it. */
export interface SurfacePlatformGroup {
  readonly family: string;
  readonly adapters: readonly SurfaceAdapterRow[];
  readonly targets: readonly SurfaceTargetRow[];
}

/** One open session, an agent's or a person's (SF-05, SF-13). */
export interface SurfaceSessionRow {
  readonly sessionId: string;
  readonly adapter: string;
  readonly kind: string;
  /** What the broker kept of what it was opened on (an address without its query, an app's name). */
  readonly label?: string;
  /** The session named by what it is: "Page · shop.example.com/pay" (CA-X03). */
  readonly name: string;
  readonly status: string;
  readonly targetId?: string;
  readonly createdAt?: string;
  readonly pill: Pill;
  readonly selected: boolean;
  /** Who holds this target, when anyone does (SF-13, T16). */
  readonly controller?: string;
  /**
   * Who holds it, as a person reads it: the holder, marked when it is an
   * agent nobody paired (W3A-82), as every other place that names one is.
   */
  readonly controllerSaid?: string;
  /** Whether that is this desktop. */
  readonly heldByYou: boolean;
  /** "You control" / "agent-1 controls" / "Nobody" — never a bare colour. */
  readonly control: string;
}

/* ── T15: the connected surface ────────────────────────────────────────────── */

/** One line of the semantic tree, as the inspector draws it. */
export interface SurfaceTreeLine {
  readonly ref: string;
  readonly role: string;
  readonly name?: string;
  readonly value?: string;
  readonly depth: number;
  readonly states: readonly string[];
  readonly selected: boolean;
  /**
   * Where the control is, in the adapter's units, when the adapter said (T15).
   *
   * What the preview hit-tests against (`refAt`): CSS pixels for a page, screen
   * coordinates for a desktop application, device points for a phone.
   */
  readonly box?: SurfaceBox;
}

/** What `describe` said about the selected control. */
export interface SurfaceElementView {
  readonly ref: string;
  readonly role: string;
  readonly name?: string;
  readonly value?: string;
  readonly description?: string;
  readonly states: readonly string[];
  /** "Text field · Enabled", the subtitle the mockup puts under the name. */
  readonly summary: string;
  /**
   * Whether what is typed into this control is a secret (SF-15).
   *
   * The same evidence the broker withholds on, so Copy command and Copy MCP
   * call never write down a value the broker would have redacted.
   */
  readonly secret: boolean;
}

/** One field of an action's form, as the catalogue describes it. */
export interface SurfaceActionField {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly label: string;
  readonly placeholder?: string;
}

/** One action this surface can perform, with what it needs. */
export interface SurfaceActionOffer {
  readonly action: string;
  readonly label: string;
  readonly needsRef: boolean;
  readonly needsRef2: boolean;
  readonly fields: readonly SurfaceActionField[];
  readonly chosen: boolean;
}

/** The session the inspector is about. */
export interface SurfaceSessionView {
  readonly sessionId: string;
  /** "Page · shop.example.com/pay" (CA-X03). */
  readonly name: string;
  readonly adapter: string;
  readonly kind: string;
  readonly status: string;
  readonly pill: Pill;
  readonly capabilities: Readonly<Record<string, boolean>>;
  /** Who holds this target (SF-13, T16). */
  readonly controller?: string;
  /** The holder, marked when it is an agent nobody paired (W3A-82). */
  readonly controllerSaid?: string;
  readonly heldByYou: boolean;
  readonly control: string;
}

/** What a generic MCP client needs to reach the same sessions (SF-07, T16). */
export interface SurfaceAgentSetup {
  /** The configuration, ready to copy into a client. */
  readonly config: string;
  /**
   * The same, for an agent that may ask to use this computer: `--profile
   * computer` (computer-control design §16.5 step 1, CA-U03). The profile's
   * tools arrive with computer control (CC-14); until then it is the surface
   * profile, and the agent asks for an application with `access_request`.
   */
  readonly computerConfig: string;
  /**
   * The server those name, without a profile: what a paired configuration's
   * command is set to ({@link withAgentServer}).
   */
  readonly server: { readonly command: string; readonly args: readonly string[] };
  /**
   * The server command the service reported (D8), as one line: what the
   * connection test starts, and what the computer configuration names.
   */
  readonly command: string;
  /** Whether the broker an agent would share answered just now. */
  readonly brokerReady: boolean;
  /** Whether the MCP handshake has been tried, and how it went. */
  readonly handshake: Pill;
  /** Exactly what a connection test checked, so the panel claims no more. */
  readonly checks: readonly string[];
}

/**
 * A picture of the surface beside its tree (T15), or why there is none.
 *
 * Taken when the view is loaded with `preview`, straight after the snapshot the
 * tree is drawn from, so a box and the pixels under it are from the same
 * load. Selecting on it is the tree's own selection; nothing here acts.
 */
export type SurfacePreview =
  | {
      readonly shown: true;
      /** A `data:image/png` URL: allowed by the desktop's `img-src`, and nothing to revoke. */
      readonly src: string;
      readonly width: number;
      readonly height: number;
      /** Picture pixels per box unit (`previewScale`). */
      readonly scale: number;
      /** How the scale was arrived at, in a sentence the picture can be checked against. */
      readonly basis: string;
      /** Whether a click can select anything: false when no box lands on the picture. */
      readonly selectable: boolean;
    }
  | {
      readonly shown: false;
      /** Why not, in a person's words: the catalogue's sentence for what the adapter said (W2U-56). */
      readonly message: string;
      /** What the service or the adapter said, word for word, for *Details*, when it was not already the sentence. */
      readonly details?: string;
      /** The SF-17 state that refusal is, when it is one. */
      readonly problem?: SurfaceProblem;
    };

/**
 * A state the inspector is in that is not "ready" (SF-17).
 *
 * Every one names what to do next, because a state with no next action is the
 * dead end this task exists to remove.
 */
export type SurfaceProblemKind =
  | "stale"
  | "busy"
  | "unsupported"
  | "permission"
  | "unknown"
  | "disconnected";

export interface SurfaceProblem {
  readonly kind: SurfaceProblemKind;
  /** The service's own words. */
  readonly message: string;
  /** What a person does about it. */
  readonly nextAction: string;
  /** The action id that does it, when an action does. */
  readonly nextActionId?: string;
  /** The code the broker answered with, when there was one. */
  readonly code?: string;
  /**
   * What happened and what to do, in a person's words (EX-05; W2U-56): the
   * failure catalogue's sentence for the service's words, or the state's own
   * when the catalogue has none. The alert, the Last action card and the
   * cockpit's footer draw this — they drew `message`, which is the broker's
   * own text ("locator.click: Timeout 30000ms exceeded. Call log: …").
   */
  readonly sentence: string;
  /** The way out: the catalogue's action, or — when it knows nothing of this failure — the state's own next action. */
  readonly fix?: FailureAction;
  /** What the service said, word for word but for an address's secrets (W2U-54): *Details*. */
  readonly details: string;
  /** The same for a terminal, which has no Details: the sentence and the command that fixes it. */
  readonly line: string;
}

/**
 * Each state in a person's words, for a failure the catalogue does not know
 * and whose own words are not a sentence a person can read (W2U-56).
 */
const STATE_WORDS: Readonly<Record<SurfaceProblemKind, string>> = {
  stale: "That control is not there any more: the page or app changed. Refresh, then choose it again.",
  busy: "Someone else is using this right now, so Yam did not act on it. Wait for them to finish, or take control.",
  unsupported: "This page or app cannot do that. Choose another action.",
  permission: "Yam may not do that here. Allow it, then check again.",
  unknown: "Yam did not hear back in time, so it does not know whether that happened. Look at it as it is now before doing anything again.",
  disconnected: "That session is no longer open. Connect to it again.",
};

/**
 * A state, said through the failure catalogue (EX-05; W2U-56): its sentence
 * and fix when the catalogue knows the failure, and the state's own words and
 * next action when it does not. A failure the catalogue knows says what to do
 * in its sentence, so the state's generic next action is not added to it.
 */
function said(
  state: { readonly kind: SurfaceProblemKind; readonly message: string; readonly nextAction: string; readonly nextActionId?: string },
  code: string | undefined,
  raw: string,
): SurfaceProblem {
  const words = failureWords({ message: raw, ...(code === undefined ? {} : { code }) }, STATE_WORDS[state.kind]);
  const own: FailureAction | undefined = state.nextActionId === undefined ? undefined : { id: state.nextActionId, label: state.nextAction };
  const fix = words.action ?? (words.kind === "unknown" ? own : undefined);
  return {
    ...state,
    ...(code === undefined ? {} : { code }),
    sentence: words.sentence,
    ...(fix === undefined ? {} : { fix }),
    details: words.details,
    line: fix?.cli === undefined ? words.sentence : `${words.sentence} To fix it: ${fix.cli}`,
  };
}

/** What an act (and its optional postcondition) came to (SF-11). */
export interface SurfaceOutcomeView {
  /** The action reached the target. Never "it worked". */
  readonly dispatched: boolean;
  /**
   * The envelope's own word for what happened (SF-11). `unknown` is the one
   * that matters: a mutation that timed out may have reached the target, and
   * calling it "refused" — as the first cut's pill did — told a person it had
   * not been sent at all.
   */
  readonly outcome: "succeeded" | "failed" | "refused" | "unknown" | "cancelled";
  /** True only when an explicit postcondition passed (SF-11). */
  readonly verified: boolean;
  readonly verification: "none" | "passed" | "failed";
  /** One line for a person: "Field filled · Value verified". */
  readonly summary: string;
  readonly actual?: string;
  readonly expected?: string;
  readonly requestId?: string;
  readonly errorCode?: string;
  readonly problem?: SurfaceProblem;
  /** The envelopes, for the Details disclosure. */
  readonly raw: string;
}

/**
 * What the **do** mode of Session is about (TV-M04).
 *
 * This was `SurfaceView` while Surfaces was a screen. Draft 2.27 made it a
 * mode and Draft 2.28 removed the id, so the shape is a *view* — the fields —
 * and `session.ts` puts the screen envelope round it.
 */
export interface SurfaceView {
  /** Discovery, grouped by platform family (SF-04). */
  readonly groups: readonly SurfacePlatformGroup[];
  /** The sessions the broker holds (SF-05). */
  readonly sessions: readonly SurfaceSessionRow[];
  /** The selected session, when one is chosen. */
  readonly selected?: string;
  /** Whether discovery itself answered, or the broker could not be reached. */
  readonly discovery: "ready" | "error";
  /**
   * What to say when discovery could not answer (SF-17).
   *
   * Inline, not the base `error`: a broker that is briefly unreachable must not
   * blank the whole screen — the connect form still works and starts the broker
   * lazily — so this is drawn as an alert *within* Surfaces with a Recheck.
   */
  readonly discoveryMessage?: string;
  /** What the broker said when it could not list, word for word: for *Details*, never the sentence (EX-05, SF-17). */
  readonly discoveryDetails?: string;
  /**
   * What the discovery pane says when it has nothing to list (SF-17).
   *
   * There are two ways to have nothing, and they are not the same statement.
   * *Nothing is installed* is a claim about the machine; *nothing could be
   * asked* is a claim about Yam. The pane said the first in both cases, so a
   * broker that was briefly unreachable produced "No adapter is installed" on a
   * machine with eight — directly contradicting the alert above it, which was
   * saying the broker could not be reached.
   *
   * A screen that reports its own inability as a fact about the user's system
   * is the failure this project keeps finding in its own harnesses; it is no
   * better in the product.
   */
  readonly discoveryEmpty: string;
  /** Whether anything can be connected to at all — false is the empty state. */
  readonly anyConnectable: boolean;

  /* ── the connected surface (T15), present when a session is chosen ───────── */

  readonly session?: SurfaceSessionView;
  /** The semantic tree. Always available, including where screenshots are not. */
  readonly tree: readonly SurfaceTreeLine[];
  readonly snapshotId?: string;
  /** The tree was cut off at `TREE_MAX_NODES`; the screen says so. */
  readonly truncated: boolean;
  /** The selected control. */
  readonly ref?: string;
  readonly element?: SurfaceElementView;
  /** The actions this surface can perform, from the catalogue (SF-09). */
  readonly offers: readonly SurfaceActionOffer[];
  /** The action the form is showing. Never undefined once a surface is chosen. */
  readonly action?: string;
  /**
   * An HTTP surface has no elements: its form is `request`, not `act`.
   */
  readonly httpSurface: boolean;
  /** The SF-17 state, when the surface is in one. */
  readonly problem?: SurfaceProblem;
  /** What a generic MCP client needs to share these sessions (SF-07, T16). */
  readonly agent: SurfaceAgentSetup;
  /**
   * Whether this client can fetch a picture of a surface at all (T15).
   *
   * `ScreenService.sessionScreenshot` is optional: the desktop has it, and a
   * client that parses every answer as JSON or text — the cockpit's — does
   * not, so `surface.preview` is unavailable there rather than a key that
   * shows nothing.
   */
  readonly previewable: boolean;
  /** The picture, when the view was loaded with `preview` (T15). */
  readonly preview?: SurfacePreview;
}

const NEUTRAL: Pill = { tone: "neutral", label: "—" };

/** A session status → the pill the mockup draws beside it (SF-17). */
function sessionPill(status: string, stopped = false): Pill {
  /*
   * While every agent is stopped, a session an agent could act in says so
   * (W5-332; TV-01): "ready" under the top bar's "Agents stopped" told a
   * person, from Session, that agents could act there. A closed or
   * disconnected session says what it is: nothing can act there anyway.
   */
  if (stopped && (status === "ready" || status === "busy" || status === "connecting")) return { tone: "abort", label: "agents stopped" };
  switch (status) {
    case "ready":
      return { tone: "pass", label: "ready" };
    case "busy":
      return { tone: "info", label: "busy" };
    case "connecting":
      return { tone: "info", label: "connecting" };
    case "disconnected":
      return { tone: "abort", label: "disconnected" };
    case "closed":
      return { tone: "neutral", label: "closed" };
    default:
      return NEUTRAL;
  }
}

/**
 * An adapter's readiness → its pill: ready, or the honest word for not (CA-X03).
 * The whole screen, ready, is for agents (CA-K05): Session does not connect a
 * person to the screen they are already using, so it says who it is for.
 */
function adapterPill(available: boolean, registered: boolean, adapter = ""): Pill {
  if (available && adapter === "display") return { tone: "pass", label: "for agents" };
  if (available) return { tone: "pass", label: "ready" };
  if (!registered) return { tone: "skip", label: "not in this copy" };
  return { tone: "abort", label: "not ready" };
}

/** The `result` of a succeeded envelope, or `undefined` for a failure/refusal. */
function succeededResult(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const env = value as Record<string, unknown>;
  if (env["status"] !== "succeeded") return undefined;
  const result = env["result"];
  return typeof result === "object" && result !== null
    ? (result as Record<string, unknown>)
    : undefined;
}

/** The `error.message` of a failed/refused envelope, when it carries one. */
export function envelopeError(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const env = value as Record<string, unknown>;
  if (env["status"] === "succeeded") return undefined;
  const error = env["error"];
  if (typeof error === "object" && error !== null) {
    const message = (error as Record<string, unknown>)["message"];
    if (typeof message === "string") return message;
  }
  return undefined;
}

/** The `error.code` of a failed/refused envelope. */
function envelopeCode(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const error = (value as Record<string, unknown>)["error"];
  if (typeof error === "object" && error !== null) {
    const code = (error as Record<string, unknown>)["code"];
    if (typeof code === "string") return code;
  }
  return undefined;
}

/**
 * A domain error code → the state it puts the inspector in, and the way out.
 *
 * This is SF-17's table. Every row names a next action; none of them is an
 * unqualified Retry, because a mutation whose outcome is unknown must never be
 * repeated on a guess (SF-14).
 */
export function problemFor(code: string | undefined, raw: string): SurfaceProblem | undefined {
  const state = stateFor(code, raw);
  return state === undefined ? undefined : said(state, code, raw);
}

/** The SF-17 state a code puts the inspector in, with the service's words. */
function stateFor(
  code: string | undefined,
  raw: string,
): { readonly kind: SurfaceProblemKind; readonly message: string; readonly nextAction: string; readonly nextActionId?: string } | undefined {
  // The service's words, with an address's password and tokens masked (W2U-54).
  const message = hideAddressSecrets(raw);
  switch (code) {
    case "STALE_REFERENCE":
      return {
        kind: "stale",
        message,
        nextAction: "Refresh and select again",
        nextActionId: "surface.refresh",
      };
    case "CONTROL_BUSY":
      return {
        kind: "busy",
        message,
        nextAction: "Another client holds control of this target",
      };
    case "UNSUPPORTED_OPERATION":
    case "ADAPTER_UNAVAILABLE":
    case "ADAPTER_NOT_REGISTERED":
      return { kind: "unsupported", message, nextAction: "Choose an action this page or app supports" };
    // OUT_OF_SCOPE: an event or window change outside what the agent may use (W4-50); allowing that application is the fix.
    case "PERMISSION_REQUIRED":
    case "OUT_OF_SCOPE":
      return { kind: "permission", message, nextAction: "Allow it, then Check again", nextActionId: "surface.discover" };
    case "OUTCOME_UNKNOWN":
    case "TIMEOUT":
      return {
        kind: "unknown",
        message,
        // Never "Retry": the mutation may have reached the target (SF-14).
        nextAction: "Inspect the current state before doing anything again",
        nextActionId: "surface.refresh",
      };
    case "SESSION_NOT_FOUND":
    case "SESSION_CLOSED":
      return { kind: "disconnected", message, nextAction: "The session is gone; connect again" };
    default:
      return undefined;
  }
}

function adapterRows(result: Record<string, unknown> | undefined): SurfaceAdapterRow[] {
  const adapters = result?.["adapters"];
  if (!Array.isArray(adapters)) return [];
  return adapters.map((one) => {
    const row = (typeof one === "object" && one !== null ? one : {}) as Record<string, unknown>;
    const adapter = String(row["adapter"] ?? "");
    const registered = row["registered"] === true;
    const available = row["available"] === true;
    return {
      adapter,
      family: FAMILY[adapter] ?? OTHER_FAMILY,
      registered,
      available,
      platform: Array.isArray(row["platform"]) ? (row["platform"] as string[]) : [],
      ...(typeof row["reason"] === "string" ? { reason: row["reason"] } : {}),
      prerequisites: Array.isArray(row["prerequisites"]) ? (row["prerequisites"] as string[]) : [],
      ...(typeof row["install"] === "string" ? { install: row["install"] } : {}),
      pill: adapterPill(available, registered, adapter),
    };
  });
}

function targetRows(result: Record<string, unknown> | undefined): SurfaceTargetRow[] {
  const targets = result?.["targets"];
  if (!Array.isArray(targets)) return [];
  return targets.map((one) => {
    const row = (typeof one === "object" && one !== null ? one : {}) as Record<string, unknown>;
    return {
      id: String(row["id"] ?? ""),
      name: String(row["name"] ?? ""),
      kind: String(row["kind"] ?? ""),
      adapter: String(row["adapter"] ?? ""),
      ...(typeof row["url"] === "string" ? { url: row["url"] } : {}),
      ...(typeof row["application"] === "string" ? { application: row["application"] } : {}),
      ready: row["ready"] === true,
      ...(typeof row["reason"] === "string" ? { reason: row["reason"] } : {}),
    };
  });
}

function sessionRows(
  result: Record<string, unknown> | undefined,
  selected?: string,
  unpaired: ReadonlySet<string> = new Set(),
  stopped = false,
): SurfaceSessionRow[] {
  const sessions = result?.["sessions"];
  if (!Array.isArray(sessions)) return [];
  return sessions.map((one, at) => {
    const row = (typeof one === "object" && one !== null ? one : {}) as Record<string, unknown>;
    const sessionId = String(row["sessionId"] ?? "");
    const status = String(row["status"] ?? "");
    const adapter = String(row["adapter"] ?? "");
    const kind = String(row["kind"] ?? "");
    const label = typeof row["label"] === "string" ? row["label"] : undefined;
    return {
      sessionId,
      adapter,
      kind,
      ...(label === undefined ? {} : { label }),
      name: sessionName({ kind, adapter, ...(label === undefined ? {} : { label }) }, at),
      status,
      ...(typeof row["targetId"] === "string" ? { targetId: row["targetId"] } : {}),
      ...(typeof row["createdAt"] === "string" ? { createdAt: row["createdAt"] } : {}),
      pill: sessionPill(status, stopped),
      selected: sessionId === selected,
      ...(typeof row["controller"] === "string" ? { controller: row["controller"], controllerSaid: unpaired.has(row["controller"]) ? `${row["controller"]} (not paired)` : row["controller"] } : {}),
      heldByYou: row["controller"] === DESKTOP_HOLDER,
      control:
        typeof row["controller"] !== "string"
          ? "Nobody"
          : row["controller"] === DESKTOP_HOLDER
            ? "You control"
            : `${unpaired.has(row["controller"]) ? `${row["controller"]} (not paired)` : row["controller"]} controls`,
    };
  });
}

/**
 * The open sessions under a stop, or after it (W5-332): each one's pill said
 * again from its status, as the broker's `access.stopped` and
 * `access.resumed` change it, with no reload.
 */
export function sessionsUnderStop<T extends { readonly sessions: readonly SurfaceSessionRow[] }>(surface: T, stopped: boolean): T {
  const sessions = surface.sessions.map((one) => {
    const pill = sessionPill(one.status, stopped);
    return pill.label === one.pill.label && pill.tone === one.pill.tone ? one : { ...one, pill };
  });
  return sessions.every((one, at) => one === surface.sessions[at]) ? surface : { ...surface, sessions };
}

/**
 * What Disconnect is called on Session's bar (W5-332): with one session open
 * and none chosen it ends that one, and the inspector says "Nothing
 * selected", so it says which: "Disconnect the screen". With one chosen the
 * inspector names it; with more than one open and none chosen it ends none.
 */
export function disconnectLabel(surface: { readonly sessions: readonly SurfaceSessionRow[]; readonly selected?: string }): string {
  if (surface.selected !== undefined || surface.sessions.length !== 1) return "Disconnect";
  const only = surface.sessions[0]!;
  const word = sessionKindWord(only.kind, only.adapter);
  return `Disconnect the ${word === "API" ? word : word.toLowerCase()}`;
}

/** A snapshot's flat nodes → the indented lines the tree pane draws. */
export function treeLines(
  result: Record<string, unknown> | undefined,
  selectedRef?: string,
): SurfaceTreeLine[] {
  const nodes = result?.["nodes"];
  if (!Array.isArray(nodes)) return [];
  return nodes.map((one) => {
    const node = (typeof one === "object" && one !== null ? one : {}) as Record<string, unknown>;
    const ref = String(node["ref"] ?? "");
    return {
      ref,
      role: String(node["role"] ?? "node"),
      ...(typeof node["name"] === "string" && node["name"] !== "" ? { name: node["name"] } : {}),
      ...(typeof node["value"] === "string" && node["value"] !== "" ? { value: node["value"] } : {}),
      depth: typeof node["depth"] === "number" ? node["depth"] : 0,
      states: Array.isArray(node["states"]) ? (node["states"] as string[]) : [],
      selected: ref === selectedRef,
      ...(boxOf(node["box"]) === undefined ? {} : { box: boxOf(node["box"])! }),
    };
  });
}

/** A snapshot node's `box`, when it is four finite numbers. */
function boxOf(value: unknown): SurfaceBox | undefined {
  if (!Array.isArray(value) || value.length !== 4) return undefined;
  if (!value.every((one) => typeof one === "number" && Number.isFinite(one))) return undefined;
  return [value[0] as number, value[1] as number, value[2] as number, value[3] as number];
}

/**
 * Whether a described control takes a secret (SF-15).
 *
 * `@svatah/yam-schema`'s `isSecretField`, restated: that function is in the
 * schema's bundled barrel, which carries `node:crypto` and cannot be imported
 * into a renderer (T18). `test/equivalents.test.ts` holds the two to the same
 * answers. A value the broker already redacted is the same evidence read from
 * the other side: it would not have been redacted if it were not a secret.
 */
export function secretField(described: Record<string, unknown> | undefined): boolean {
  if (described === undefined) return false;
  const attrs = (typeof described["attrs"] === "object" && described["attrs"] !== null
    ? described["attrs"]
    : {}) as Record<string, unknown>;
  const tag = typeof described["tag"] === "string" ? described["tag"] : "";
  return (
    (typeof attrs["type"] === "string" && attrs["type"].toLowerCase() === "password") ||
    attrs["password"] === "true" ||
    attrs["AXSubrole"] === "AXSecureTextField" ||
    tag === "AXSecureTextField" ||
    tag.endsWith("SecureTextField") ||
    described["value"] === REDACTED_VALUE
  );
}

/** What a withheld secret reads as (`@svatah/yam-schema`'s `REDACTED_VALUE`). */
const REDACTED_VALUE = "[REDACTED]";

/** "Text field · Enabled" — the role and states in the words the mockup uses. */
function elementSummary(role: string, states: readonly string[]): string {
  const ROLE_WORDS: Readonly<Record<string, string>> = {
    textbox: "Text field",
    searchbox: "Search field",
    button: "Button",
    link: "Link",
    checkbox: "Checkbox",
    radio: "Radio button",
    combobox: "Dropdown",
    heading: "Heading",
  };
  const word = ROLE_WORDS[role] ?? role;
  const state = states.includes("disabled") ? "Disabled" : "Enabled";
  return dotted(word, state);
}

function elementView(
  result: Record<string, unknown> | undefined,
): SurfaceElementView | undefined {
  if (result === undefined) return undefined;
  const ref = typeof result["ref"] === "string" ? result["ref"] : undefined;
  if (ref === undefined) return undefined;
  const role = String(result["role"] ?? "");
  const states = Array.isArray(result["states"]) ? (result["states"] as string[]) : [];
  return {
    ref,
    role,
    ...(typeof result["name"] === "string" ? { name: result["name"] } : {}),
    ...(typeof result["value"] === "string" ? { value: result["value"] } : {}),
    ...(typeof result["description"] === "string" ? { description: result["description"] } : {}),
    states,
    summary: elementSummary(role, states),
    secret: secretField(result),
  };
}

/** The catalogue's action forms → what the inspector offers, with one chosen. */
function offerViews(
  forms: readonly ActionForm[],
  chosen: string | undefined,
): SurfaceActionOffer[] {
  return forms.map((form) => ({
    action: form.action,
    label: form.label,
    needsRef: form.needsRef,
    needsRef2: form.needsRef2,
    fields: form.fields.map((field) => ({
      name: field.name,
      type: field.type,
      required: field.required,
      label: field.label,
      ...(field.placeholder === undefined ? {} : { placeholder: field.placeholder }),
    })),
    chosen: form.action === chosen,
  }));
}

/**
 * What an act and its postcondition came to (SF-11, T15).
 *
 * The value an action hands back is `{ act, check? }` — two envelopes, because
 * dispatch and verification are two things. **`verified` is true only when an
 * explicit postcondition passed**: an action that reached the target and was
 * never checked is dispatched and unverified, and the screen says exactly that
 * rather than drawing a tick.
 */
export function surfaceOutcomeView(value: unknown): SurfaceOutcomeView | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const both = value as { act?: unknown; check?: unknown };
  if (both.act === undefined) return undefined;

  const act = both.act;
  const actResult = succeededResult(act);
  const dispatched = actResult !== undefined && actResult["ok"] !== false;
  const actCode = envelopeCode(act);
  const actMessage = envelopeError(act);

  const check = both.check;
  const checkResult = check === undefined ? undefined : succeededResult(check);
  const checkRan = check !== undefined;
  // A check that answered `ok: false` is a *failed verification*, not an error:
  // the postcondition did not hold, and that is information (SF-11).
  const checkOk = checkResult !== undefined && checkResult["ok"] === true;
  const verification: SurfaceOutcomeView["verification"] = !checkRan
    ? "none"
    : checkOk
      ? "passed"
      : "failed";

  const problem =
    actCode === undefined ? undefined : problemFor(actCode, actMessage ?? "The action was refused.");
  const status = String((act as Record<string, unknown>)["status"] ?? "");
  const outcome: SurfaceOutcomeView["outcome"] = dispatched
    ? "succeeded"
    : actCode === "OUTCOME_UNKNOWN" || actCode === "TIMEOUT"
      ? "unknown"
      : status === "refused"
        ? "refused"
        : status === "cancelled"
          ? "cancelled"
          : "failed";

  const summary = !dispatched
    ? // What it came to in words (W2U-56); the broker's own message is in `raw`, behind Details.
      (problem?.sentence ?? failureWords({ message: actMessage ?? "The action was refused.", ...(actCode === undefined ? {} : { code: actCode }) }).sentence)
    : verification === "none"
      ? "Dispatched. Not verified — no postcondition was given."
      : verification === "passed"
        ? "Dispatched and verified."
        : "Dispatched, but the postcondition did not hold.";

  const actual = checkResult?.["actual"];
  const expected = checkResult?.["expected"];

  return {
    dispatched,
    outcome,
    // The whole point: only a postcondition that passed makes this true.
    verified: verification === "passed",
    verification,
    summary,
    ...(actual === undefined ? {} : { actual: String(actual) }),
    ...(expected === undefined ? {} : { expected: String(expected) }),
    ...(typeof (act as Record<string, unknown>)["requestId"] === "string"
      ? { requestId: (act as Record<string, unknown>)["requestId"] as string }
      : {}),
    ...(actCode === undefined ? {} : { errorCode: actCode }),
    ...(problem === undefined ? {} : { problem }),
    // What Details shows, and what is copied from it: never an address's password or token (W2U-54).
    raw: hideAddressSecrets(JSON.stringify(value, null, 2)),
  };
}

/**
 * The server command an agent is told to use when the service has not said
 * (SF-07, PK-05, D8).
 *
 * The service says, in `GET /agents/clients`'s `command`: in Yam.app that is
 * the app's own server, `node …/Resources/yam/dist/bin.js mcp --profile
 * computer`, which only the service can name because only it knows where it
 * was installed. This is the fallback, and the service's own when no server
 * was staged beside its CLI (`MCP_TEST_COMMAND` in `@svatah/yam-service`):
 * `@svatah/yam-mcp` from npm, which `npx -y` fetches on demand. Either way
 * the connection test starts what the panel copies.
 */
export const AGENT_SERVER = { command: "npx", args: ["-y", "@svatah/yam-mcp", "--profile", "computer"] } as const;

/** The server command as words, from the service's answer, when it is one. */
function reportedServer(answer: unknown): { command: string; args: readonly string[] } | undefined {
  const words = (answer as { command?: unknown } | null | undefined)?.command;
  if (!Array.isArray(words) || words.length === 0 || !words.every((one) => typeof one === "string" && one !== "")) return undefined;
  const [command, ...args] = words as string[];
  return { command: command!, args };
}

/**
 * A paired configuration, naming the same server as the bare one (D8).
 *
 * Pairing answers a configuration from the broker, with the agent's own
 * credential in `env`, and the broker cannot know where this copy of Yam keeps
 * its MCP server — only the service can. So the panel keeps the broker's `env`
 * and the profile it was paired for, and sets the command to the one the
 * service reported. Anything not shaped like a configuration is left alone.
 */
export function withAgentServer(
  configuration: unknown,
  server: { readonly command: string; readonly args: readonly string[] },
): unknown {
  const yam = (configuration as { mcpServers?: { yam?: unknown } } | null | undefined)?.mcpServers?.yam;
  if (yam === null || typeof yam !== "object") return configuration;
  const given = (yam as { args?: unknown }).args;
  const args = Array.isArray(given) ? given.filter((one): one is string => typeof one === "string") : [];
  const at = args.indexOf("--profile");
  const profile = at >= 0 && args[at + 1] !== undefined ? ["--profile", args[at + 1]!] : [];
  return {
    ...(configuration as Record<string, unknown>),
    mcpServers: {
      ...(configuration as { mcpServers: Record<string, unknown> }).mcpServers,
      yam: { ...(yam as Record<string, unknown>), command: server.command, args: [...server.args, ...profile] },
    },
  };
}

/** The arguments without a `--profile` and its value, wherever they stand. */
function withoutProfile(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let at = 0; at < args.length; at += 1) {
    if (args[at] === "--profile") at += 1;
    else if (!args[at]!.startsWith("--profile=")) kept.push(args[at]!);
  }
  return kept;
}

/** What a connection test came to, for the agent panel (T16, SF-07). */
export interface AgentTestView {
  /** Both halves held: the broker answered and the handshake completed. */
  readonly ok: boolean;
  readonly handshake: Pill;
  /** What was checked, one sentence each, in the order it was checked. */
  readonly checks: readonly string[];
}

/**
 * `surface.test-agent`'s value → what the panel says was verified.
 *
 * Two answers, kept apart: the broker an agent would share, and an MCP
 * handshake with the server the configuration names. A handshake is
 * `initialize`, `notifications/initialized` and `tools/list` — the server
 * started, spoke the protocol and published its tools. It calls no tool, so it
 * says nothing about a surface, and the sentence does not either.
 */
export function agentTestView(value: unknown): AgentTestView | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const both = value as { broker?: unknown; handshake?: unknown };
  if (both.broker === undefined && both.handshake === undefined) return undefined;

  const checks: string[] = [];
  let handshakeOk = false;
  let handshake: Pill = { tone: "neutral", label: "not tried" };
  const shake = both.handshake as
    | {
        ok?: unknown;
        server?: { name?: unknown; version?: unknown };
        protocolVersion?: unknown;
        tools?: unknown;
        ms?: unknown;
        stage?: unknown;
        message?: unknown;
        command?: unknown;
      }
    | undefined;
  if (shake === undefined) {
    checks.push("This service has no MCP connection test, so no handshake was tried.");
  } else if (shake.ok === true) {
    handshakeOk = true;
    handshake = { tone: "pass", label: "handshake completed" };
    const seconds = typeof shake.ms === "number" ? ` in ${(shake.ms / 1000).toFixed(1)} s` : "";
    const name = typeof shake.server?.name === "string" ? shake.server.name : "an unnamed server";
    const version = typeof shake.server?.version === "string" ? ` ${shake.server.version}` : "";
    const tools = typeof shake.tools === "number" ? plural(shake.tools, "tool") : "its tools";
    const protocol =
      typeof shake.protocolVersion === "string" ? ` over protocol ${shake.protocolVersion}` : "";
    checks.push(`MCP handshake: ${name}${version}, ${tools}${seconds}${protocol}. No tool was called.`);
  } else {
    handshake = { tone: "fail", label: "handshake failed" };
    const stage = typeof shake.stage === "string" ? ` at ${shake.stage}` : "";
    const message = typeof shake.message === "string" ? shake.message : "no reason was given";
    checks.push(`MCP handshake failed${stage}: ${message}`);
  }

  const brokerResult = succeededResult(both.broker);
  const brokerOk = brokerResult !== undefined;
  if (both.broker !== undefined) {
    const adapters = Array.isArray(brokerResult?.["adapters"]) ? (brokerResult["adapters"] as unknown[]) : [];
    checks.push(
      brokerOk
        ? `Yam answered with ${plural(adapters.length, "way")} to connect, so an agent using this configuration reaches the same sessions.`
        : `The part of Yam that keeps your sessions did not answer: ${envelopeError(both.broker) ?? "no reason was given"}.`,
    );
  }
  return { ok: brokerOk && (shake === undefined || handshakeOk), handshake, checks };
}

/** Adapters and targets → the platform-family groups the screen draws. */
export function platformGroups(
  adapters: readonly SurfaceAdapterRow[],
  targets: readonly SurfaceTargetRow[],
): SurfacePlatformGroup[] {
  const families = new Map<string, { adapters: SurfaceAdapterRow[]; targets: SurfaceTargetRow[] }>();
  const ensure = (family: string): { adapters: SurfaceAdapterRow[]; targets: SurfaceTargetRow[] } => {
    const found = families.get(family);
    if (found !== undefined) return found;
    const made = { adapters: [] as SurfaceAdapterRow[], targets: [] as SurfaceTargetRow[] };
    families.set(family, made);
    return made;
  };
  for (const adapter of adapters) ensure(adapter.family).adapters.push(adapter);
  for (const target of targets) {
    ensure(FAMILY[target.adapter] ?? OTHER_FAMILY).targets.push(target);
  }
  return [...families.entries()]
    .sort(([a], [b]) => {
      const ai = FAMILY_ORDER.indexOf(a);
      const bi = FAMILY_ORDER.indexOf(b);
      return (ai === -1 ? FAMILY_ORDER.length : ai) - (bi === -1 ? FAMILY_ORDER.length : bi);
    })
    .map(([family, { adapters: as, targets: ts }]) => ({ family, adapters: as, targets: ts }));
}

/** The view, plus the provenance the loader collected for it. */
export type SurfaceLoad = SurfaceView & Omit<ScreenStateBase, "screen">;

/**
 * Load the **do** mode's half of a Session (TV-M04).
 *
 * A function rather than a screen: Draft 2.28 removed the `surfaces` id, and
 * this is one of the two halves `session.ts` joins. Everything it does it did
 * before — the same endpoints, the same optional calls, the same honest states.
 */
export async function loadSurface(
  service: ScreenService,
  params: ScreenParams = {},
): Promise<SurfaceLoad> {
    const sources = new Sources();
    // Both are `optional`: a broker that is briefly unreachable is a state the
    // screen draws inline and recovers from, not a thrown load that blanks it.
    const targets = await sources.optional<unknown>(
      "GET /targets",
      () => service.getTargets(),
      undefined,
    );
    // No open session is an ordinary answer, not a failure.
    const sessions = await sources.optional<unknown>(
      "GET /sessions",
      () => service.getSessions(),
      undefined,
    );

    const targetsResult = succeededResult(targets);
    const discovery: SurfaceView["discovery"] =
      targets === undefined || targetsResult === undefined ? "error" : "ready";
    const adapters = adapterRows(targetsResult);
    const found = targetRows(targetsResult);
    const groups = platformGroups(adapters, found);
    /*
     * Which holders are agents nobody paired (W3A-82): the same mark Access
     * puts beside them. Read only when an agent holds a session, only to mark
     * it, and never waited on for long: a view that may not list agents, or a
     * broker slow to answer it, marks none rather than holding Session back.
     */
    const listedSessions = succeededResult(sessions)?.["sessions"];
    const heldByAnAgent = Array.isArray(listedSessions) && listedSessions.some((one) => typeof (one as Record<string, unknown>)?.["controller"] === "string" && (one as Record<string, unknown>)["controller"] !== DESKTOP_HOLDER);
    const unpaired = heldByAnAgent
      ? await Promise.race([
          (async (): Promise<Set<string>> => {
            const listed = ((await service.getAccessAgents()) ?? {}) as { agents?: Array<Record<string, unknown>> };
            return new Set((listed.agents ?? []).filter((one) => one["paired"] !== true && typeof one["holder"] === "string").map((one) => one["holder"] as string));
          })().catch(() => new Set<string>()),
          new Promise<Set<string>>((done) => {
            const timer = setTimeout(() => done(new Set()), 1_500);
            (timer as { unref?: () => void }).unref?.();
          }),
        ])
      : new Set<string>();
    /*
     * Whether every agent is stopped (W5-332), so an open session says so:
     * read only when one is open, and never waited on for long, as the
     * agents above. A broker that does not answer stops nothing here.
     */
    const stopped =
      Array.isArray(listedSessions) && listedSessions.length > 0
        ? await Promise.race([
            (async (): Promise<boolean> => {
              const answer = ((await service.getAccess()) ?? {}) as { stop?: { global?: unknown } };
              return answer.stop?.global === true;
            })().catch(() => false),
            new Promise<boolean>((done) => {
              const timer = setTimeout(() => done(false), 1_500);
              (timer as { unref?: () => void }).unref?.();
            }),
          ])
        : false;
    const rows = sessionRows(succeededResult(sessions), params.selected, unpaired, stopped);
    const anyConnectable = adapters.some((one) => one.available);
    /*
     * The MCP server command, as the service worked it out from its own
     * install (D8): in Yam.app the app's own server, not the npm copy, which
     * can be older. Never waited on for long, as the reads above: a service
     * that does not say leaves the fallback.
     */
    const getAgentsClients = service.getAgentsClients?.bind(service);
    if (getAgentsClients !== undefined) sources.note("GET /agents/clients");
    const server =
      (getAgentsClients === undefined
        ? undefined
        : await Promise.race([
            getAgentsClients().then(reportedServer, () => undefined),
            new Promise<undefined>((done) => {
              const timer = setTimeout(() => done(undefined), 1_500);
              (timer as { unref?: () => void }).unref?.();
            }),
          ])) ?? AGENT_SERVER;
    const serverArgs = withoutProfile(server.args);
    const serverLine = [server.command, ...server.args].join(" ");

    const discoveryError =
      discovery === "error"
        ? "Yam could not ask this computer what it can connect to, so nothing is listed. Press Check again. Connecting still works, and starts what it needs."
        : undefined;

    /*
     * An empty list is either an answer or the absence of one, and the sentence
     * has to say which (SF-17). Only the second is a claim about the machine.
     */
    const discoveryEmpty =
      discovery === "error"
        ? "Nothing could be listed, because Yam could not ask. This says nothing about what this computer has. Press Check again; connecting works either way."
        : "This copy of Yam has no way to connect to anything. Run yam surface targets in a terminal to see why.";

    /* ── the connected surface (T15) ─────────────────────────────────────── */

    const chosen = rows.find((one) => one.selected);
    let session: SurfaceSessionView | undefined;
    let tree: SurfaceTreeLine[] = [];
    let snapshotId: string | undefined;
    let truncated = false;
    let element: SurfaceElementView | undefined;
    let offers: SurfaceActionOffer[] = [];
    let action: string | undefined;
    let httpSurface = false;
    let problem: SurfaceProblem | undefined;
    let preview: SurfacePreview | undefined;

    if (params.selected !== undefined && chosen !== undefined) {
      const caps = await sources.optional<unknown>(
        "GET /sessions/:session/capabilities",
        () => service.getSessionsBySessionCapabilities(params.selected!),
        undefined,
      );
      const capsResult = succeededResult(caps);
      const capabilities =
        typeof capsResult?.["capabilities"] === "object" && capsResult["capabilities"] !== null
          ? (capsResult["capabilities"] as Record<string, boolean>)
          : {};
      const kind = String(capsResult?.["kind"] ?? chosen.kind);
      httpSurface = kind === "http";

      session = {
        sessionId: chosen.sessionId,
        name: chosen.name,
        adapter: String(capsResult?.["adapter"] ?? chosen.adapter),
        kind,
        status: chosen.status,
        pill: chosen.pill,
        capabilities,
        ...(chosen.controller === undefined ? {} : { controller: chosen.controller }),
        ...(chosen.controllerSaid === undefined ? {} : { controllerSaid: chosen.controllerSaid }),
        heldByYou: chosen.heldByYou,
        control: chosen.control,
      };
      /*
       * A target somebody else holds is the busy state (SF-13, SF-17): it names
       * the holder and offers the handoff, rather than letting a person press
       * Act and be refused.
       */
      if (chosen.controller !== undefined && !chosen.heldByYou) {
        // In the broker's own words for it, so the catalogue says who has it and offers to take it (W2U-56).
        const held = `"${chosen.controller}"${chosen.controllerSaid !== chosen.controller ? " (not paired)" : ""} holds this target. Take control to act on it.`;
        problem ??= said(
          { kind: "busy", message: held, nextAction: "Take control to act on it", nextActionId: "surface.take-control" },
          "CONTROL_BUSY",
          held,
        );
      }
      problem ??= problemFor(envelopeCode(caps), envelopeError(caps) ?? "");

      /*
       * A bounded snapshot on open (the design's "Open automatically takes a
       * bounded initial snapshot"). An HTTP surface has an empty tree by
       * definition, so it is not asked for one.
       */
      if (!httpSurface) {
        const snap = await sources.optional<unknown>(
          "POST /sessions/:session/snapshot",
          () =>
            service.postSessionsBySessionSnapshot(params.selected!, {
              maxNodes: TREE_MAX_NODES,
              interactiveOnly: true,
            }),
          undefined,
        );
        const snapResult = succeededResult(snap);
        tree = treeLines(snapResult, params.ref);
        snapshotId =
          typeof snapResult?.["snapshotId"] === "string" ? snapResult["snapshotId"] : undefined;
        truncated = snapResult?.["truncated"] === true;
        problem ??= problemFor(envelopeCode(snap), envelopeError(snap) ?? "");

        /*
         * The picture, straight after the tree it is hit-tested against (T15).
         *
         * Taken by the load rather than by `surface.preview`: that action only
         * turns it on. A picture an action took would be of a moment the tree
         * has already moved on from by the next load — and every selection is a
         * load — so its boxes would be drawn over somebody else's pixels.
         */
        if (params.preview === true) {
          preview = await loadPreview(service, sources, params.selected, kind, tree);
        }
      }

      if (params.ref !== undefined && !httpSurface) {
        const described = await sources.optional<unknown>(
          "POST /sessions/:session/describe",
          () =>
            service.postSessionsBySessionDescribe(params.selected!, {
              ref: params.ref,
              // Scoped to the snapshot it was chosen from, so a navigation
              // since makes it stale rather than somebody else's control.
              ...(params.snapshot === undefined ? {} : { snapshot: params.snapshot }),
            }),
          undefined,
        );
        element = elementView(succeededResult(described));
        // A ref that no longer describes is the stale state, and it says so
        // with the way out rather than showing an empty inspector (SF-17).
        problem ??= problemFor(envelopeCode(described), envelopeError(described) ?? "");
        if (element === undefined && problem === undefined && params.ref !== "") {
          const gone = `The control ${params.ref} is not there any more.`;
          problem = said({ kind: "stale", message: gone, nextAction: "Refresh and select again", nextActionId: "surface.refresh" }, undefined, gone);
        }
      }

      const forms = httpSurface
        ? []
        : offeredActions(kind as SurfaceKind, capabilities as Partial<Record<CapabilityFlag, boolean>>);
      // The chosen action: what was asked for, else what suits the selected
      // control. Never undefined — "Choose an action" is not a state (T15).
      action =
        typeof params.action === "string" && forms.some((one) => one.action === params.action)
          ? params.action
          : (forms.find((one) => one.action === defaultActionForRole(element?.role))?.action ??
            forms[0]?.action);
      offers = offerViews(forms, action);
    }

    const subtitle =
      session === undefined
        ? rows.length === 0
          ? "Nothing connected yet"
          : `${plural(rows.length, "session")} open`
        : dotted(session.name, plural(tree.length, "control"));

    return {
      ...sources.envelope(
        /* "Session", not "Surfaces": the screen was renamed in Draft 2.27 (`EX-06`). */
        "Session",
        subtitle,
        session === undefined
          ? rows.length === 0
            ? /*
               * What the field actually takes, and what to press (`EX-05`,
               * `AX-07`, `B18`).
               *
               * "Choose a browser, app, device or API to control" was on the
               * screen four times and over-promised twice over: the runtime
               * takes exactly one of three — a URL launches a browser, a name
               * drives an application already running, an endpoint joins one —
               * and "device" is Appium, which is not installed on most
               * machines. What is ready is named by the discovery panel, which
               * asks the host rather than the copy.
               *
               * One line in the status bar from 1100 wide (W5-210): the longer
               * "Choose what to connect to — a page, an app on this computer,
               * …" wrapped on Linux and Windows, leaving "Connect." alone on a
               * second line, and a sentence is not cut (EX-03, EX-05).
               */
              "Nothing is connected yet. Choose a page, an app on this computer, an API or a program, and press Connect."
            : `${plural(rows.length, "session")} open. Choose one to work in it.`
          : (element?.name ?? "Click a control, or search its name."),
      ),
      groups,
      sessions: rows,
      ...(params.selected === undefined ? {} : { selected: params.selected }),
      discovery,
      ...(discoveryError === undefined ? {} : { discoveryMessage: discoveryError }),
      ...(discovery === "error" && envelopeError(targets) !== undefined ? { discoveryDetails: hideAddressSecrets(envelopeError(targets)!) } : {}),
      discoveryEmpty,
      anyConnectable,
      agent: {
        /*
         * The generic configuration, not a Yam-specific one (SF-07): any
         * compatible client takes this shape. The command is the one the
         * service reported (D8) — in Yam.app, this copy's own server with
         * full paths — and the published package only when it did not say.
         */
        config: JSON.stringify({ mcpServers: { yam: { command: server.command, args: serverArgs } } }, null, 2),
        computerConfig: JSON.stringify(
          { mcpServers: { yam: { command: server.command, args: [...serverArgs, "--profile", "computer"] } } },
          null,
          2,
        ),
        server: { command: server.command, args: serverArgs },
        command: serverLine,
        brokerReady: discovery === "ready",
        handshake: { tone: "neutral", label: "not tried" },
        checks: [
          discovery === "ready"
            ? "Yam answered, so an agent using this configuration reaches the same sessions."
            : "The part of Yam that keeps your sessions did not answer; an agent would start it on its first call.",
          /*
           * What loading did *not* check, said as plainly as what it did. The
           * handshake starts a process, which is a thing a person asks for with
           * Test the connection rather than a side effect of opening a screen.
           */
          `No MCP handshake has been tried. Test the connection starts \`${serverLine}\` as a client would, completes the handshake and counts its tools; it calls none of them.`,
        ],
      },
      ...(session === undefined ? {} : { session }),
      tree,
      ...(snapshotId === undefined ? {} : { snapshotId }),
      truncated,
      ...(params.ref === undefined ? {} : { ref: params.ref }),
      ...(element === undefined ? {} : { element }),
      offers,
      ...(action === undefined ? {} : { action }),
      httpSurface,
      ...(problem === undefined ? {} : { problem }),
      previewable: service.sessionScreenshot !== undefined,
      ...(preview === undefined ? {} : { preview }),
    };
}

/**
 * Fetch the picture and say how it maps onto the tree (T15).
 *
 * A failure is a state of the preview, not of the surface: an adapter that
 * cannot take a screenshot — no Screen Recording grant, an HTTP target, a
 * terminal — still has a tree that works, so the refusal is drawn where the
 * picture would be and the SF-17 alert is left to what affects acting.
 */
async function loadPreview(
  service: ScreenService,
  sources: Sources,
  session: string,
  kind: string,
  tree: readonly SurfaceTreeLine[],
): Promise<SurfacePreview> {
  if (service.sessionScreenshot === undefined) {
    return {
      shown: false,
      message:
        "This window cannot fetch a picture. `yam surface screenshot --session <id> --path <file.png>` writes one to a file.",
    };
  }
  sources.note("GET /sessions/:session/screenshot.png");
  let bytes: Uint8Array;
  try {
    bytes = await service.sessionScreenshot(session);
  } catch (cause) {
    const refusal = refusalOf(cause);
    const problem = problemFor(refusal.code, refusal.message);
    // In words, with what the adapter said behind Details: a locked screen's refusal named a file under the person's home (W2U-56).
    const words = failureWords({ message: refusal.message, ...(refusal.code === undefined ? {} : { code: refusal.code }) });
    const sentence = problem?.sentence ?? words.sentence;
    return {
      shown: false,
      message: sentence,
      ...(words.details === sentence ? {} : { details: words.details }),
      ...(problem === undefined ? {} : { problem }),
    };
  }
  const info = pngInfo(bytes);
  if (info === undefined) {
    return { shown: false, message: "The screenshot the service returned is not a PNG image." };
  }
  const scale = previewScale({
    kind,
    lines: tree,
    width: info.width,
    height: info.height,
    ...(info.pixelsPerInch === undefined ? {} : { pixelsPerInch: info.pixelsPerInch }),
  });
  return {
    shown: true,
    src: pngDataUrl(bytes),
    width: info.width,
    height: info.height,
    scale: scale.scale,
    basis: scale.basis,
    selectable: scale.selectable,
  };
}

/**
 * What a failed picture request said, in the broker's words.
 *
 * A generated client throws with the answer's body attached (`ServiceError`),
 * and for this route that body is the broker's envelope; anything else is a
 * transport failure and its own message is the best account there is.
 */
function refusalOf(cause: unknown): { message: string; code?: string } {
  const body = (cause as { body?: unknown } | undefined)?.body;
  if (typeof body === "string" && body.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(body) as unknown;
      const message =
        envelopeError(parsed) ??
        (typeof (parsed as { message?: unknown }).message === "string"
          ? (parsed as { message: string }).message
          : undefined);
      const code = envelopeCode(parsed);
      if (message !== undefined) return { message, ...(code === undefined ? {} : { code }) };
    } catch {
      // Not JSON after all; fall through to the error's own message.
    }
  }
  return { message: cause instanceof Error ? cause.message : String(cause) };
}
