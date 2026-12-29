import { z } from "zod";
import {
  refSchema,
  actArgsSchema,
  readKindSchema,
  checkSubjectSchema,
  surfaceKindSchema,
  snapshotSchema,
  actResultSchema,
  checkResultSchema,
  capabilitiesSchema,
  apiRequestSchema,
  apiResponseSchema,
  inputEventSchema,
  inputOutcomeSchema,
  frameSchema,
  INPUT_EVENTS_MAX,
  CLIPBOARD_TEXT_MAX,
  clipboardResultSchema,
  displayPointSchema,
  windowActionSchema,
  windowResultSchema,
  pointResultSchema,
} from "@svatah/yam-schema";
import { SURFACE_ACTIONS, canonicalHash } from "@svatah/yam-schema";
import { errorNextSchema, type Permission } from "./access.js";
import { ACCESS_OPERATIONS } from "./access-operations.js";
import { LIVE_CLIP_LIMITS, LIVE_CLIP_OPERATION } from "./live-view.js";

const sessionIdSchema = z.string().min(1);

const resultEnvelopeSchema = z.object({
  schemaVersion: z.literal("1.0"),
  requestId: z.string(),
  sessionId: z.string().optional(),
  status: z.enum(["succeeded", "failed", "refused"]),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
      retryable: z.boolean(),
      details: z.record(z.unknown()).optional(),
      /*
       * What would change the answer (computer-control design §7.3) — the
       * `nextAction` the surface-first design promised and the envelope never
       * carried. Never in `message`, which stays what it was so a script that
       * matched it keeps matching.
       */
      next: errorNextSchema.optional(),
    })
    .optional(),
  timing: z
    .object({
      totalMs: z.number(),
      adapterMs: z.number().optional(),
    })
    .optional(),
});

export type ResultEnvelope = z.infer<typeof resultEnvelopeSchema>;

export const ERROR_CODES = [
  "TARGET_AMBIGUOUS",
  "SESSION_CLOSED",
  "SESSION_NOT_FOUND",
  "PERMISSION_REQUIRED",
  "UNSUPPORTED_OPERATION",
  "STALE_REFERENCE",
  "INVALID_ARGUMENT",
  "CONTROL_BUSY",
  "CHECK_FAILED",
  "TIMEOUT",
  "OUTCOME_UNKNOWN",
  "ADAPTER_UNAVAILABLE",
  "ADAPTER_NOT_REGISTERED",
  "TARGET_NOT_FOUND",
  "CONNECT_FAILED",
  /** Every agent, or this one, was stopped by a person or a stop chord (PA-08). */
  "ACCESS_STOPPED",
  /*
   * A display session's own refusals (computer-control design §12.1; W4-50,
   * the owner, 2026-10-25). They were `PERMISSION_REQUIRED`, which sends an
   * agent to ask for a permission that cannot help.
   */
  /** An `up` whose button is not down: nothing was sent, since a release nobody here pressed could be a person's (CA-K11). */
  "NOT_HELD",
  /** The agent's own mouse button is held across calls, and only a move, a wait, a screenshot or its release may come; Yam let go of it (CA-K11). */
  "BUTTON_HELD",
  /** The event or window change would reach an application, or a place, outside what the agent may use; nothing reached it. */
  "OUT_OF_SCOPE",
  /**
   * Another program holds that input there — a grab of the keyboard or the
   * pointer, or a claim on that click or key (design §12.4) — so it would not
   * reach the application; nothing was sent, and no grant changes it (W5-411).
   */
  "HELD_BY_ANOTHER_PROGRAM",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const CLI_EXIT_CODES = {
  OK: 0,
  FAILED: 1,
  CHECK_FAILED: 20,
  SESSION_ERROR: 21,
  ADAPTER_ERROR: 22,
  CONNECT_FAILED: 23,
  /*
   * After the flow exit codes, which end at 12, and the surface ones at 20–23
   * (computer-control design §14.1); 64 and 75 are taken by convention.
   */
  ACCESS_STOPPED: 24,
  INVALID_INPUT: 64,
  TIMEOUT: 75,
} as const;

export interface OperationDescriptor {
  name: string;
  description: string;
  mutation: boolean;
  requiresSession: boolean;
  cli: {
    subcommand: string;
    flags: CliFlag[];
    exitCodes: { code: number; meaning: string }[];
  };
  mcp: {
    toolName: string;
    /**
     * The MCP profile that lists the tool (computer-control design §14.2):
     * `surface`, the default, when absent. `surface_input`,
     * `surface_clipboard`, `surface_window` and `surface_point` are the
     * `computer` profile's (CA-K06, CA-D06): an MCP server lists them only
     * when started with that profile.
     */
    profile?: McpProfile;
    annotations: {
      title: string;
      readOnlyHint: boolean;
      destructiveHint: boolean;
      openWorldHint: boolean;
    };
  };
  service: {
    method: "GET" | "POST" | "DELETE";
    path: string;
  };
  /**
   * The permissions the decision point may ask about for this operation
   * (PA-03, computer-control design §4) — which one depends on the target:
   * `connect` to a URL is `web.open`, to a program `program.start`.
   * `session.observe` means the operation reaches a session; on one the caller
   * did not open, a read needs it and a mutation needs the session shared
   * (PA-15). Empty only for an operation that touches no target.
   */
  permissions: readonly Permission[];
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
}

/** The MCP tool profiles (computer-control design §14.2). */
export type McpProfile = "surface" | "computer";

export interface CliFlag {
  name: string;
  alias?: string;
  type: "string" | "number" | "boolean" | "file";
  required: boolean;
  description: string;
}

const targetsInputSchema = z.object({
  url: z.string().optional(),
  adapter: z.string().optional(),
});

const targetsOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    targets: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        kind: z.enum(["browser", "http", "native", "process", "display"]),
        adapter: z.string(),
        url: z.string().optional(),
        application: z.string().optional(),
        ready: z.boolean(),
        reason: z.string().optional(),
        /**
         * For an agent: what it would be told about this target now (I6),
         * decided quietly, without asking anyone. `asks` says who would be
         * asked: Yam's window, the agent's harness, both, or nobody.
         */
        access: z
          .object({
            permission: z.string(),
            effect: z.enum(["allow", "ask", "deny"]),
            source: z.string(),
            asks: z.enum(["yam", "harness", "both", "nobody"]),
          })
          .optional(),
      }),
    ),
    adapters: z.array(
      z.object({
        adapter: z.string(),
        registered: z.boolean(),
        available: z.boolean(),
        platform: z.array(z.string()),
        reason: z.string().optional(),
        prerequisites: z.array(z.string()).optional(),
        /*
         * The one command that would make it available (`AX-06`, PK-03).
         *
         * Not part of the fingerprint: `catalogueFingerprint()` is derived from
         * operation names, flags, tool names and paths, so an optional field on
         * a response is a thing a client may read and never a thing that makes
         * two Yams incompatible.
         */
        install: z.string().optional(),
      }),
    ),
  }),
});

/**
 * What `connect` may be pointed at (SF-04, T18).
 *
 * Wave 2 gave it a URL and nothing else, and wave 3 recorded the consequence as
 * a deviation: "attach to a discovered target is not expressible through it
 * yet". Two things could not be said, and both are the primary journey of a
 * *native* surface:
 *
 *   * `app` — an application that is already running, by the name of its
 *     process. Native adapters address a window that way (`SessionInit.
 *     processName`); without it the AX and UIA adapters could be selected and
 *     never told what to drive, and answered by refusing.
 *   * `attach` — a browser that is already running, by its DevTools endpoint
 *     (`SessionInit.attach.cdpUrl`). A URL *launches* one; this joins the one
 *     somebody else started, which is how a packaged application's renderer is
 *     reached.
 *
 * They are mutually exclusive with each other and with `url`: a request that
 * named two connection modes would leave the caller unable to say which target
 * the session is on, and SF-04 forbids a silent choice between them.
 */
const connectInputSchema = z
  .object({
    url: z.string().url().optional(),
    /** An already-running application to drive, by process name (native adapters). */
    app: z.string().min(1).optional(),
    /** An already-running browser to join, by DevTools endpoint (web adapters). */
    attach: z.string().min(1).optional(),
    /**
     * A display, `primary` or a display id (computer-control design §10.1): a
     * session on the whole screen, through the `display` adapter. A fourth
     * target, so it is one of the four a connect names. It opens as the
     * person's grants allow: the broker's decision point asks for `screen.view`
     * on that display before anything is dispatched (CA-K05). A monitor's own
     * id, other than the primary's, opens that monitor alone (W5-300; the
     * owner, 2026-11-03): its screenshots are that monitor's, its points never
     * leave it, and each check is decided on it.
     */
    display: z.string().min(1).optional(),
    adapter: z.string().optional(),
    headed: z.boolean().optional(),
    /**
     * Adapter-specific launch details, as the design's own nested object
     * (design.md, "One public contract"; T22).
     *
     * > Adapter-specific launch details live in a typed nested options object
     * > or config file.
     *
     * There was no way to give any: `connect` could name a target and nothing
     * about how to start it, so a desktop adapter could not be told the bundle
     * and a terminal could not be told the program's arguments. One typed
     * object for every adapter rather than a flag each — `path` is where it
     * runs and, for a terminal, the only directory that session may read.
     */
    launch: z
      .object({
        bundle: z.string().min(1).optional(),
        path: z.string().min(1).optional(),
        args: z.array(z.string()).optional(),
        env: z.record(z.string().min(1), z.string()).optional(),
        /** `false` starts the program with only a shell's environment plus `env` (SF-15). */
        inheritEnv: z.boolean().optional(),
        timeoutMs: z.number().int().positive().optional(),
        size: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
      })
      .strict()
      .optional(),
    intent: z.string().optional(),
    /**
     * Values that must never come back in a result, an event, a trajectory or
     * the audit, as for `act` (W1B-32): a token in the address it opens, the
     * endpoint it joins or the program it starts.
     */
    secrets: z.array(z.string().min(1)).optional(),
  })
  .refine(
    (one) => [one.url, one.app, one.attach, one.display].filter((v) => v !== undefined).length <= 1,
    {
      message:
        "Name one target: --url launches a browser, --attach joins one that is already " +
        "running, --app drives an application that is already running, --display is the whole screen.",
    },
  );

const connectOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    sessionId: z.string(),
    targetId: z.string().optional(),
    adapter: z.string(),
    kind: surfaceKindSchema,
    capabilities: capabilitiesSchema,
  }),
});

const snapshotInputSchema = z.object({
  session: sessionIdSchema,
  root: refSchema.optional(),
  maxNodes: z.number().int().positive().optional(),
  interactiveOnly: z.boolean().optional(),
  intent: z.string().optional(),
});

const snapshotOutputSchema = resultEnvelopeSchema.extend({
  result: snapshotSchema,
});

const actInputSchema = z.object({
  session: sessionIdSchema,
  action: z.enum(SURFACE_ACTIONS as unknown as [string, ...string[]]),
  ref: refSchema.optional(),
  args: actArgsSchema.optional(),
  ref2: refSchema.optional(),
  snapshot: z.string().optional(),
  intent: z.string().optional(),
  /**
   * Values that must never come back in a result, an event or a trajectory
   * (SF-15). The command line has had `--secret` and the broker `secrets`; the
   * schema every other client is generated from did not, so an SDK caller could
   * not say that the password it typed was one.
   */
  secrets: z.array(z.string().min(1)).optional(),
});

const actOutputSchema = resultEnvelopeSchema.extend({
  result: actResultSchema,
});

const readInputSchema = z.object({
  session: sessionIdSchema,
  kind: readKindSchema,
  ref: refSchema.optional(),
  name: z.string().optional(),
  intent: z.string().optional(),
});

const readOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    value: z.unknown(),
  }),
});

const checkInputSchema = z.object({
  session: sessionIdSchema,
  predicate: z.object({
    kind: z.string(),
    value: z.string().optional(),
    name: z.string().optional(),
    negate: z.boolean().optional(),
  }),
  subject: checkSubjectSchema,
  ref: refSchema.optional(),
  intent: z.string().optional(),
});

const checkOutputSchema = resultEnvelopeSchema.extend({
  result: checkResultSchema,
});

const closeInputSchema = z.object({
  session: sessionIdSchema,
  intent: z.string().optional(),
});

const closeOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    closed: z.boolean(),
  }),
});

const sessionsInputSchema = z.object({});

const sessionsOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    sessions: z.array(
      z.object({
        sessionId: z.string(),
        adapter: z.string(),
        kind: surfaceKindSchema,
        status: z.enum(["connecting", "ready", "busy", "disconnected", "closed"]),
        targetId: z.string().optional(),
        createdAt: z.string(),
        /** Who holds this target, when anyone does (SF-13, T16). */
        controller: z.string().optional(),
        controlledSince: z.string().optional(),
      }),
    ),
  }),
});

const capabilitiesInputSchema = z.object({
  session: sessionIdSchema,
});

const capabilitiesOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    capabilities: capabilitiesSchema,
    adapter: z.string(),
    kind: surfaceKindSchema,
  }),
});

const describeInputSchema = z.object({
  session: sessionIdSchema,
  ref: refSchema,
  /**
   * The snapshot the reference came from (SF-10). With it, a reference chosen
   * before a navigation is refused as stale rather than resolved to whatever
   * holds the same id on the page that came after — which is what happened to
   * the desktop's selection, because it re-snapshots on every reload and the
   * ids come back the same.
   */
  snapshot: z.string().optional(),
  intent: z.string().optional(),
});

const describeOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    ref: refSchema,
    role: z.string(),
    name: z.string().optional(),
    value: z.string().optional(),
    description: z.string().optional(),
    states: z.array(z.string()),
    box: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  }),
});

/**
 * An HTTP request, on a surface that is one (T15, SF-04).
 *
 * An HTTP surface is not an element surface: its `act` refuses everything, its
 * tree is empty, and the only thing a person can do to it is send a request and
 * read the response. Without this operation the desktop's HTTP form had nothing
 * to send and `yam surface` could drive a browser and not an API — which is
 * half of a surface the support matrix calls validated.
 *
 * The request is the published `ApiRequest`, so an `api` step in a flow and this
 * send the same shape through the same adapter.
 */
const requestInputSchema = z.object({
  session: sessionIdSchema,
  request: apiRequestSchema,
  withSessionCookies: z.boolean().optional(),
  /** Who is sending it, so a held target refuses anyone else (SF-13). */
  holder: z.string().optional(),
  intent: z.string().optional(),
});

const requestOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({ response: apiResponseSchema }),
});

/**
 * Take, release, or ask who holds a target (SF-13, T16).
 *
 * A person and an agent can drive the same session; this is how they hand over
 * explicitly rather than racing each mutation. With no `action` it reports.
 */
const controlInputSchema = z.object({
  session: sessionIdSchema,
  action: z.enum(["take", "release", "status"]).optional(),
  holder: z.string().optional(),
  /** An explicit handoff: take a target its holder has not given up. */
  force: z.boolean().optional(),
  intent: z.string().optional(),
});

const controlOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    holder: z.string().optional(),
    since: z.string().optional(),
    heldByYou: z.boolean(),
  }),
});

/**
 * What a session did (T17, SF-19, SF-21).
 *
 * `events` is the redacted record; `steps` is the same session in the shape a
 * proposal compiles from, so "Save as automation" promotes what happened.
 */
const eventsInputSchema = z.object({
  session: sessionIdSchema,
  intent: z.string().optional(),
});

const eventsOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    events: z.array(z.record(z.unknown())),
    steps: z.array(z.record(z.unknown())),
  }),
});

/*
 * `screenshot` keeps its name and its fields and gains frames (computer-control
 * design §11, §14.1): on a display session it answers the frame the image is
 * in — where it sits on the display, its scale, and which regions were masked
 * and why — and takes the limits it is scaled to. *Capture* is not reused: in
 * Yam it means recording a flow from what a person does.
 */
const screenshotInputSchema = z.object({
  session: sessionIdSchema,
  path: z.string().optional(),
  /** A display session: which monitor, `primary` by default; one that holds a monitor alone (W5-300), that monitor, and no other. */
  display: z.string().min(1).optional(),
  /** A display session: `[x, y, width, height]` in display units; a web session: in CSS pixels of its viewport. */
  region: z.tuple([z.number().int(), z.number().int(), z.number().int().positive(), z.number().int().positive()]).optional(),
  /** A display or web session: the longest edge the image may have, in pixels. */
  maxLongEdge: z.number().int().positive().optional(),
  /** A display or web session: the most pixels the image may have. */
  maxPixels: z.number().int().positive().optional(),
  intent: z.string().optional(),
});

const screenshotOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    path: z.string(),
    width: z.number().optional(),
    height: z.number().optional(),
    /** A display session's frame, or a web session's viewport frame (design §11.1; CC-12). */
    frame: frameSchema.optional(),
  }),
});

/**
 * Input on a display session (computer-control design §12.1, CA-K01): a batch
 * of up to fifty pointer and key events, resolved against the decision point
 * as a whole and then run in order, each checked again where it is injected
 * (CA-K05). And inside a web page (CC-12, CA-K09): through the page's own
 * mouse and keyboard, with points in its viewport's frame, under the rules any
 * act on the session has.
 */
const inputInputSchema = z.object({
  session: sessionIdSchema,
  /** The frame every point is in, unless a point says otherwise. */
  frame: z.string().min(1).optional(),
  events: z.array(inputEventSchema).min(1).max(INPUT_EVENTS_MAX),
  /** Return a fresh frame after the batch settles (design §12.5). */
  screenshot: z.boolean().optional(),
  /** Values that must never come back, as for `act`. */
  secrets: z.array(z.string().min(1)).optional(),
  idempotencyKey: z.string().optional(),
  holder: z.string().optional(),
  intent: z.string().optional(),
});

const inputOutputSchema = resultEnvelopeSchema.extend({
  result: z.object({
    outcomes: z.array(inputOutcomeSchema),
    cursor: z.object({ x: z.number().int(), y: z.number().int() }).optional(),
    verified: z.literal(false),
    frame: frameSchema.optional(),
    /** A mouse button left down for the next call, let go after `letGoAfterMs` with no call (CA-K11). */
    held: z.object({ button: z.enum(["left", "right", "middle"]), letGoAfterMs: z.number().int().positive() }).optional(),
  }),
});

/**
 * The clipboard of a display session (design §14.1; CC-10, CA-D06): read, or
 * replaced and read back. `clipboard.read` and `clipboard.write` are asked
 * for apart, and the Clipboard switch decides both (D12).
 */
const clipboardInputSchema = z.object({
  session: sessionIdSchema,
  action: z.enum(["read", "write"]),
  /** A write: the text the clipboard is to hold. */
  text: z.string().max(CLIPBOARD_TEXT_MAX).optional(),
  secrets: z.array(z.string().min(1)).optional(),
  idempotencyKey: z.string().optional(),
  holder: z.string().optional(),
  intent: z.string().optional(),
});

const clipboardOutputSchema = resultEnvelopeSchema.extend({ result: clipboardResultSchema });

/**
 * A window of a display session (design §14.1; CC-11, CA-D06): focused,
 * moved, resized, minimised, maximised, restored or closed, and read back.
 * `window.manage` on the application that owns it; the Windows switch
 * decides it (D12).
 */
const windowInputSchema = z.object({
  session: sessionIdSchema,
  action: windowActionSchema,
  /** The window, by the id the display snapshot gives it. */
  window: z.string().min(1).max(64).optional(),
  /** Or the window under this point of the frame. */
  at: displayPointSchema.optional(),
  frame: z.string().min(1).optional(),
  /** A move: the window's new top-left, in the frame's pixels. */
  to: z.object({ x: z.number().int(), y: z.number().int() }).optional(),
  /** A resize: its new size, in the frame's pixels. */
  size: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).optional(),
  idempotencyKey: z.string().optional(),
  holder: z.string().optional(),
  intent: z.string().optional(),
});

const windowOutputSchema = resultEnvelopeSchema.extend({ result: windowResultSchema });

/**
 * What is at a point of a display session's frame (design §14.1, §15;
 * CA-D06): the application, its window and the element there, and the
 * nearest element at or above it a click acts on (W4-71), as far as
 * `screen.view` shows that window.
 */
const pointInputSchema = z.object({
  session: sessionIdSchema,
  at: displayPointSchema,
  frame: z.string().min(1).optional(),
});

const pointOutputSchema = resultEnvelopeSchema.extend({ result: pointResultSchema });

export const OPERATIONS: readonly OperationDescriptor[] = [
  {
    name: "targets",
    description: "Discover available targets and adapter readiness on this machine",
    mutation: false,
    requiresSession: false,
    cli: {
      subcommand: "targets",
      flags: [
        { name: "url", type: "string", required: false, description: "Filter targets that can drive this URL" },
        { name: "adapter", type: "string", required: false, description: "Filter to a specific adapter" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Targets listed" },
      ],
    },
    mcp: {
      toolName: "surface_targets",
      annotations: { title: "Discover available targets", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "GET", path: "/targets" },
    permissions: [],
    inputSchema: targetsInputSchema,
    outputSchema: targetsOutputSchema,
  },
  {
    name: "connect",
    description: "Connect to a target and open a surface session",
    mutation: false,
    requiresSession: false,
    cli: {
      subcommand: "connect",
      flags: [
        { name: "url", type: "string", required: false, description: "URL to connect to" },
        { name: "app", type: "string", required: false, description: "Drive an application that is already running, by process name" },
        { name: "attach", type: "string", required: false, description: "Join a browser that is already running, by its DevTools endpoint" },
        { name: "display", type: "string", required: false, description: "The whole screen: primary, or a display such as :99" },
        { name: "adapter", type: "string", required: false, description: "Adapter to use (playwright, bidi, appium, uia, ax, atspi, http, process, display)" },
        { name: "headed", type: "boolean", required: false, description: "Run in headed mode" },
        { name: "launch", type: "string", required: false, description: "How to start the target, as JSON: {\"args\":[…],\"path\":\"…\",\"env\":{…},\"size\":[w,h]}" },
        { name: "input", type: "file", required: false, description: "The same launch object as a JSON file or stdin, for one with a secret in it" },
        { name: "secret", type: "string", required: false, description: "A value that must never come back in a result, event, trajectory or the audit; repeatable" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Connected" },
        { code: CLI_EXIT_CODES.ADAPTER_ERROR, meaning: "Adapter unavailable or not registered, or a permission it needs is not granted" },
        { code: CLI_EXIT_CODES.CONNECT_FAILED, meaning: "Connection failed" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid arguments" },
      ],
    },
    mcp: {
      toolName: "surface_connect",
      annotations: { title: "Connect to a surface", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    service: { method: "POST", path: "/sessions" },
    // `screen.view` for a display (design §4, §10.1, CA-K05): decided on the display itself, `display:<id>`.
    permissions: ["web.open", "web.attach", "program.start", "app.drive", "http.request", "screen.view"],
    inputSchema: connectInputSchema,
    outputSchema: connectOutputSchema,
  },
  {
    name: "snapshot",
    description: "Take a semantic snapshot of the current surface state",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "snapshot",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "root", type: "string", required: false, description: "Subtree root ref" },
        { name: "max-nodes", type: "number", required: false, description: "Max nodes to return" },
        { name: "interactive-only", type: "boolean", required: false, description: "Only interactive elements" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Snapshot taken" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found or closed" },
      ],
    },
    mcp: {
      toolName: "surface_snapshot",
      annotations: { title: "Take a surface snapshot", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/sessions/:session/snapshot" },
    permissions: ["session.observe"],
    inputSchema: snapshotInputSchema,
    outputSchema: snapshotOutputSchema,
  },
  {
    name: "act",
    description: "Perform an action on the surface",
    mutation: true,
    requiresSession: true,
    cli: {
      subcommand: "act",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "action", type: "string", required: true, description: "Action to perform" },
        { name: "ref", type: "string", required: false, description: "Element reference" },
        { name: "ref2", type: "string", required: false, description: "Second reference (for dragTo)" },
        { name: "input", type: "file", required: false, description: "Action arguments as JSON file or stdin" },
        { name: "snapshot", type: "string", required: false, description: "Snapshot ID for reference validation" },
        /*
         * Three the command line already read and the catalogue never declared
         * (T18). The catalogue is what generates help and what a command line
         * is now validated against, so a flag missing from here is one
         * `yam surface act --help` never mentions and the unknown-flag check
         * would reject — an argument that works and is not written down.
         */
        { name: "idempotency-key", type: "string", required: false, description: "Deduplicate this mutation within the retention period" },
        { name: "holder", type: "string", required: false, description: "Who you are; defaults to a name for this client" },
        { name: "secret", type: "string", required: false, description: "A value that must never come back in a result, event or trajectory; repeatable" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Action performed" },
        { code: CLI_EXIT_CODES.FAILED, meaning: "Action failed" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found or closed" },
        { code: CLI_EXIT_CODES.ADAPTER_ERROR, meaning: "The adapter cannot perform this action, or needs a permission not granted" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid action or arguments" },
      ],
    },
    mcp: {
      toolName: "surface_act",
      annotations: { title: "Perform a surface action", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    service: { method: "POST", path: "/sessions/:session/act" },
    permissions: ["session.observe", "web.open", "web.script", "file.upload"],
    inputSchema: actInputSchema,
    outputSchema: actOutputSchema,
  },
  {
    name: "read",
    description: "Read a value from the surface",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "read",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "kind", type: "string", required: true, description: "What to read: text, value, attribute, title, url, result" },
        { name: "ref", type: "string", required: false, description: "Element reference" },
        { name: "name", type: "string", required: false, description: "Attribute name (when kind=attribute)" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Value read" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found or closed" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid kind or missing ref" },
      ],
    },
    mcp: {
      toolName: "surface_read",
      annotations: { title: "Read a surface value", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/sessions/:session/read" },
    permissions: ["session.observe"],
    inputSchema: readInputSchema,
    outputSchema: readOutputSchema,
  },
  {
    name: "check",
    description: "Check a predicate against the surface",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "check",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "ref", type: "string", required: false, description: "Element reference" },
        { name: "input", type: "file", required: true, description: "Check predicate as JSON file or stdin" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Check passed" },
        { code: CLI_EXIT_CODES.CHECK_FAILED, meaning: "Check failed (predicate not satisfied)" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found or closed" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid predicate" },
      ],
    },
    mcp: {
      toolName: "surface_check",
      annotations: { title: "Check a surface predicate", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/sessions/:session/check" },
    permissions: ["session.observe"],
    inputSchema: checkInputSchema,
    outputSchema: checkOutputSchema,
  },
  {
    name: "close",
    description: "Close a surface session",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "close",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Session closed" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
      ],
    },
    mcp: {
      toolName: "surface_close",
      annotations: { title: "Close a surface session", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "DELETE", path: "/sessions/:session" },
    permissions: ["session.observe"],
    inputSchema: closeInputSchema,
    outputSchema: closeOutputSchema,
  },
  {
    name: "sessions",
    description: "List active surface sessions",
    mutation: false,
    requiresSession: false,
    cli: {
      subcommand: "sessions",
      flags: [],
      exitCodes: [{ code: CLI_EXIT_CODES.OK, meaning: "Sessions listed" }],
    },
    mcp: {
      toolName: "surface_sessions",
      annotations: { title: "List surface sessions", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "GET", path: "/sessions" },
    permissions: [],
    inputSchema: sessionsInputSchema,
    outputSchema: sessionsOutputSchema,
  },
  {
    name: "capabilities",
    description: "Get the capabilities of a session's adapter",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "capabilities",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Capabilities returned" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
      ],
    },
    mcp: {
      toolName: "surface_capabilities",
      annotations: { title: "Get adapter capabilities", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "GET", path: "/sessions/:session/capabilities" },
    permissions: ["session.observe"],
    inputSchema: capabilitiesInputSchema,
    outputSchema: capabilitiesOutputSchema,
  },
  {
    name: "describe",
    description: "Describe a specific element on the surface",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "describe",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "ref", type: "string", required: true, description: "Element reference" },
        { name: "snapshot", type: "string", required: false, description: "The snapshot the reference came from; refused if the surface has changed since" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Element described" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid reference" },
      ],
    },
    mcp: {
      toolName: "surface_describe",
      annotations: { title: "Describe a surface element", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/sessions/:session/describe" },
    permissions: ["session.observe"],
    inputSchema: describeInputSchema,
    outputSchema: describeOutputSchema,
  },
  {
    name: "events",
    description: "What this session did: its redacted events, and the steps a proposal compiles from",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "events",
      flags: [{ name: "session", type: "string", required: true, description: "Session ID" }],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Events listed" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
      ],
    },
    mcp: {
      toolName: "surface_events",
      annotations: { title: "What this session did", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "GET", path: "/sessions/:session/events" },
    permissions: ["session.observe"],
    inputSchema: eventsInputSchema,
    outputSchema: eventsOutputSchema,
  },
  {
    name: "control",
    description: "Take, release or report who holds control of a target",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "control",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "take", type: "boolean", required: false, description: "Take control of the target" },
        { name: "release", type: "boolean", required: false, description: "Give control up" },
        { name: "holder", type: "string", required: false, description: "Who you are; defaults to a name for this client (the terminal, the agent or the desktop)" },
        { name: "force", type: "boolean", required: false, description: "Take a target its holder has not given up" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Control reported, taken or released" },
        { code: CLI_EXIT_CODES.FAILED, meaning: "Another client holds it" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
      ],
    },
    mcp: {
      toolName: "surface_control",
      annotations: { title: "Take or release control", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/sessions/:session/control" },
    permissions: ["session.observe"],
    inputSchema: controlInputSchema,
    outputSchema: controlOutputSchema,
  },
  {
    name: "request",
    description: "Send an HTTP request on an HTTP surface and return the response",
    mutation: true,
    requiresSession: true,
    cli: {
      subcommand: "request",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "method", type: "string", required: false, description: "HTTP method (default GET)" },
        { name: "url", type: "string", required: false, description: "URL or path, joined to the session's base URL" },
        { name: "input", type: "file", required: false, description: "The full ApiRequest as a JSON file or stdin" },
        { name: "holder", type: "string", required: false, description: "Who you are; defaults to a name for this client" },
        { name: "with-session-cookies", type: "boolean", required: false, description: "Send session cookies the caller supplies; a session opened here has no browser of its own to take them from, so in a flow it is the run's browser that supplies them" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Request sent" },
        { code: CLI_EXIT_CODES.FAILED, meaning: "The request could not be sent" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found or closed" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid request" },
      ],
    },
    mcp: {
      toolName: "surface_request",
      annotations: { title: "Send an HTTP request", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    service: { method: "POST", path: "/sessions/:session/request" },
    permissions: ["session.observe", "http.request"],
    inputSchema: requestInputSchema,
    outputSchema: requestOutputSchema,
  },
  {
    name: "screenshot",
    description: "Take a screenshot of the current surface",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "screenshot",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "path", type: "string", required: false, description: "Output file path" },
        { name: "display", type: "string", required: false, description: "A display session: which display (default primary)" },
        { name: "max-long-edge", type: "number", required: false, description: "A display or web session: the longest edge of the image, in pixels" },
        { name: "max-pixels", type: "number", required: false, description: "A display or web session: the most pixels the image may have" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Screenshot saved" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
      ],
    },
    mcp: {
      toolName: "surface_screenshot",
      annotations: { title: "Take a screenshot", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/sessions/:session/screenshot" },
    // `screen.view` on a display session (design §14.1; W2U-70): looking at the screen is a permission of its own.
    permissions: ["session.observe", "screen.view"],
    inputSchema: screenshotInputSchema,
    outputSchema: screenshotOutputSchema,
  },
  {
    name: "input",
    description: "Point, click, scroll, press keys and type on a display session, or inside a web page",
    mutation: true,
    requiresSession: true,
    cli: {
      subcommand: "input",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "input", type: "file", required: true, description: "The events, as a JSON file or stdin: {\"events\":[…]}" },
        { name: "frame", type: "string", required: false, description: "The frame every point is in" },
        { name: "screenshot", type: "boolean", required: false, description: "Take a screenshot after the events settle" },
        { name: "idempotency-key", type: "string", required: false, description: "Deduplicate this mutation within the retention period" },
        { name: "holder", type: "string", required: false, description: "Who you are; defaults to a name for this client" },
        { name: "secret", type: "string", required: false, description: "A value that must never come back in a result, event or trajectory; repeatable" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Every event ran" },
        { code: CLI_EXIT_CODES.FAILED, meaning: "An event failed or was refused; the rest did not run" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
        { code: CLI_EXIT_CODES.ADAPTER_ERROR, meaning: "A permission it needs is not granted, or an event would reach an application it may not use" },
        { code: CLI_EXIT_CODES.ACCESS_STOPPED, meaning: "Agents were stopped" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid arguments" },
      ],
    },
    mcp: {
      toolName: "surface_input",
      profile: "computer",
      annotations: { title: "Point and type on the screen", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    service: { method: "POST", path: "/sessions/:session/input" },
    permissions: ["session.observe", "input.pointer", "input.keyboard", "input.system", "clipboard.read", "clipboard.write"],
    inputSchema: inputInputSchema,
    outputSchema: inputOutputSchema,
  },
  {
    name: "clipboard",
    description: "Read the clipboard's text on a display session, or replace it",
    mutation: true,
    requiresSession: true,
    cli: {
      subcommand: "clipboard",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "action", type: "string", required: true, description: "read or write" },
        { name: "text", type: "string", required: false, description: "A write: the text the clipboard is to hold" },
        { name: "input", type: "file", required: false, description: "A write: the text as a JSON file or stdin, {\"text\":\"…\"}" },
        { name: "idempotency-key", type: "string", required: false, description: "Deduplicate this mutation within the retention period" },
        { name: "holder", type: "string", required: false, description: "Who you are; defaults to a name for this client" },
        { name: "secret", type: "string", required: false, description: "A value that must never come back in a result, event or trajectory; repeatable" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Read, or written and read back" },
        { code: CLI_EXIT_CODES.CHECK_FAILED, meaning: "The clipboard did not take the text: it read back something else" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
        { code: CLI_EXIT_CODES.ADAPTER_ERROR, meaning: "A permission it needs is not granted" },
        { code: CLI_EXIT_CODES.ACCESS_STOPPED, meaning: "Agents were stopped" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid arguments" },
      ],
    },
    mcp: {
      toolName: "surface_clipboard",
      profile: "computer",
      annotations: { title: "Read or replace the clipboard", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    service: { method: "POST", path: "/sessions/:session/clipboard" },
    permissions: ["session.observe", "clipboard.read", "clipboard.write"],
    inputSchema: clipboardInputSchema,
    outputSchema: clipboardOutputSchema,
  },
  {
    name: "window",
    description: "Focus, move, resize, minimise, maximise, restore or close a window on a display session",
    mutation: true,
    requiresSession: true,
    cli: {
      subcommand: "window",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "action", type: "string", required: true, description: "focus, move, resize, minimize, maximize, restore or close" },
        { name: "window", type: "string", required: false, description: "The window, by the id the display snapshot gives it" },
        { name: "at", type: "string", required: false, description: "Or the window under this point of the frame, as x,y" },
        { name: "frame", type: "string", required: false, description: "The frame the points and sizes are in" },
        { name: "to", type: "string", required: false, description: "A move: the new top-left, as x,y" },
        { name: "size", type: "string", required: false, description: "A resize: the new size, as WIDTHxHEIGHT" },
        { name: "idempotency-key", type: "string", required: false, description: "Deduplicate this mutation within the retention period" },
        { name: "holder", type: "string", required: false, description: "Who you are; defaults to a name for this client" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Changed and read back" },
        { code: CLI_EXIT_CODES.CHECK_FAILED, meaning: "The window did not take the change: it read back otherwise, or would not let itself be changed" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
        { code: CLI_EXIT_CODES.ADAPTER_ERROR, meaning: "A permission it needs is not granted, or the window belongs to an application it may not use" },
        { code: CLI_EXIT_CODES.ACCESS_STOPPED, meaning: "Agents were stopped" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid arguments" },
      ],
    },
    mcp: {
      toolName: "surface_window",
      profile: "computer",
      annotations: { title: "Arrange a window", readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    service: { method: "POST", path: "/sessions/:session/window" },
    permissions: ["session.observe", "window.manage"],
    inputSchema: windowInputSchema,
    outputSchema: windowOutputSchema,
  },
  {
    name: "point",
    description: "Say which application, window and element are at a point of a display session's screenshot, and what a click there acts on",
    mutation: false,
    requiresSession: true,
    cli: {
      subcommand: "point",
      flags: [
        { name: "session", type: "string", required: true, description: "Session ID" },
        { name: "at", type: "string", required: true, description: "The point, as x,y in the frame" },
        { name: "frame", type: "string", required: false, description: "The frame the point is in (the latest by default)" },
      ],
      exitCodes: [
        { code: CLI_EXIT_CODES.OK, meaning: "Answered" },
        { code: CLI_EXIT_CODES.SESSION_ERROR, meaning: "Session not found" },
        { code: CLI_EXIT_CODES.ADAPTER_ERROR, meaning: "A permission it needs is not granted" },
        { code: CLI_EXIT_CODES.INVALID_INPUT, meaning: "Invalid arguments" },
      ],
    },
    mcp: {
      toolName: "surface_point",
      profile: "computer",
      annotations: { title: "What is at a point", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/sessions/:session/point" },
    permissions: ["session.observe", "screen.view"],
    inputSchema: pointInputSchema,
    outputSchema: pointOutputSchema,
  },
] as const;

export function operationByName(name: string): OperationDescriptor | undefined {
  return OPERATIONS.find((op) => op.name === name);
}

export function operationByCliSubcommand(sub: string): OperationDescriptor | undefined {
  return OPERATIONS.find((op) => op.cli.subcommand === sub);
}

export function operationByMcpTool(toolName: string): OperationDescriptor | undefined {
  return OPERATIONS.find((op) => op.mcp.toolName === toolName);
}

export function operationByServicePath(method: string, path: string): OperationDescriptor | undefined {
  return OPERATIONS.find(
    (op) => op.service.method === method && pathMatches(op.service.path, path),
  );
}

function pathMatches(pattern: string, actual: string): boolean {
  const patternParts = pattern.split("/");
  const actualParts = actual.split("/");
  if (patternParts.length !== actualParts.length) return false;
  return patternParts.every(
    (p, i) => p.startsWith(":") || p === actualParts[i],
  );
}

/**
 * A fingerprint of the contract this build serves (T18, SF-03).
 *
 * The broker is one process per machine, it outlives the commands that use it,
 * and it is discovered through a descriptor that says only where it is. Nothing
 * said *what it speaks* — so a client built from a newer catalogue could send an
 * argument an older broker had never heard of, and the older broker would drop
 * it and answer `succeeded`.
 *
 * That is not hypothetical either. `yam surface connect --attach <endpoint>`
 * reached a broker the packaged application had started from its own staged
 * copy of the CLI, built before `attach` existed. The argument vanished, the
 * adapter launched a fresh blank browser instead of joining the application's,
 * and the session came back healthy — pointing at the wrong target, which is
 * the one thing SF-04 forbids ("no silent switch to another adapter, tab or
 * foreground application"). Every snapshot after it was empty and every one
 * said `succeeded`.
 *
 * So the contract carries a fingerprint, and a client that does not recognise a
 * broker's fingerprint does not talk to it. It is *derived*, not declared:
 * every operation name, every CLI flag, every tool name and every service path.
 * Nobody has to remember to bump it, which is the only kind of version marker
 * that stays true.
 */
export function catalogueFingerprint(): string {
  const shape = OPERATIONS.map((op) => ({
    name: op.name,
    mutation: op.mutation,
    requiresSession: op.requiresSession,
    cli: {
      subcommand: op.cli.subcommand,
      flags: op.cli.flags.map((flag) => `${flag.name}:${flag.type}${flag.required ? "!" : ""}`).sort(),
    },
    mcp: op.mcp.toolName,
    profile: op.mcp.profile ?? "surface",
    service: `${op.service.method} ${op.service.path}`,
    permissions: [...op.permissions].sort(),
  }));
  /*
   * And the access operations (computer-control design §2). A broker that
   * does not know `POST /access/stop` must not be mistaken for one that does:
   * the stop would answer 404 and a person would believe their agents stopped.
   */
  const access = ACCESS_OPERATIONS.map((op) => ({
    name: op.name,
    caller: op.caller,
    cli: op.cli === undefined ? null : op.cli.command,
    mcp: op.mcp === undefined ? null : op.mcp.toolName,
    service: `${op.service.method} ${op.service.path}`,
  }));
  // And the `computer` tool map (design §14.3), which the MCP server generates its tools from.
  const computer = COMPUTER_TOOLS.map((tool) => `${tool.name}:${tool.maps}:${tool.parameters.join(",")}`);
  // And the live clip, which is beside the catalogue: a broker that does not know it must not be asked for one.
  const live = { name: LIVE_CLIP_OPERATION.name, mcp: LIVE_CLIP_OPERATION.mcp.toolName, permissions: [...LIVE_CLIP_OPERATION.permissions].sort(), limits: LIVE_CLIP_LIMITS };
  return canonicalHash({ operations: shape, access, computer, live }).slice(0, 16);
}

/** The operations an MCP profile lists as tools (design §14.2). */
export function operationsInProfile(profile: McpProfile): OperationDescriptor[] {
  return OPERATIONS.filter((op) => (op.mcp.profile ?? "surface") === profile);
}

/**
 * The `surface` profile's tools: what every MCP server lists. `surface_input`,
 * `surface_clipboard`, `surface_window` and `surface_point` are the
 * `computer` profile's and are not here (CA-K06, CA-D06).
 */
export const SURFACE_TOOL_NAMES = operationsInProfile("surface").map((op) => op.mcp.toolName);
export const SURFACE_CLI_SUBCOMMANDS = OPERATIONS.map((op) => op.cli.subcommand);

export {
  resultEnvelopeSchema,
  targetsInputSchema,
  targetsOutputSchema,
  connectInputSchema,
  connectOutputSchema,
  snapshotInputSchema,
  snapshotOutputSchema,
  actInputSchema,
  actOutputSchema,
  readInputSchema,
  readOutputSchema,
  checkInputSchema,
  checkOutputSchema,
  closeInputSchema,
  closeOutputSchema,
  sessionsInputSchema,
  sessionsOutputSchema,
  capabilitiesInputSchema,
  capabilitiesOutputSchema,
  describeInputSchema,
  describeOutputSchema,
  controlInputSchema,
  controlOutputSchema,
  eventsInputSchema,
  eventsOutputSchema,
  requestInputSchema,
  requestOutputSchema,
  screenshotInputSchema,
  screenshotOutputSchema,
  inputInputSchema,
  inputOutputSchema,
  clipboardInputSchema,
  clipboardOutputSchema,
  windowInputSchema,
  windowOutputSchema,
  pointInputSchema,
  pointOutputSchema,
};

/* ── the `computer` profile's seventeen tools, as data (design §14.3) ─────── */

/**
 * One `computer_*` tool: a thin mapping onto `screenshot` or `input` on one
 * display session per MCP connection. The parameter names are the computer-use
 * vocabulary's, so an agent's training applies. The MCP server generates the
 * tools from this table in CA-K06; until then nothing lists them.
 */
export interface ComputerTool {
  readonly name: string;
  /** The operation it maps to, and the event type for `input`. */
  readonly maps: "screenshot" | "cursor" | `input.${string}`;
  /** Its parameters, as the computer-use vocabulary names them; `?` marks an optional one. */
  readonly parameters: readonly string[];
  /** For a click: the button and the count it sends. */
  readonly click?: { readonly button: "left" | "right" | "middle"; readonly count: 1 | 2 | 3 };
  readonly readOnly: boolean;
}

export const COMPUTER_TOOLS: readonly ComputerTool[] = [
  { name: "computer_screenshot", maps: "screenshot", parameters: [], readOnly: true },
  { name: "computer_zoom", maps: "screenshot", parameters: ["region"], readOnly: true },
  { name: "computer_left_click", maps: "input.click", parameters: ["coordinate?", "text?"], click: { button: "left", count: 1 }, readOnly: false },
  { name: "computer_right_click", maps: "input.click", parameters: ["coordinate?", "text?"], click: { button: "right", count: 1 }, readOnly: false },
  { name: "computer_middle_click", maps: "input.click", parameters: ["coordinate?", "text?"], click: { button: "middle", count: 1 }, readOnly: false },
  { name: "computer_double_click", maps: "input.click", parameters: ["coordinate?", "text?"], click: { button: "left", count: 2 }, readOnly: false },
  { name: "computer_triple_click", maps: "input.click", parameters: ["coordinate?", "text?"], click: { button: "left", count: 3 }, readOnly: false },
  { name: "computer_left_click_drag", maps: "input.drag", parameters: ["start_coordinate", "coordinate", "text?"], readOnly: false },
  { name: "computer_mouse_move", maps: "input.move", parameters: ["coordinate"], readOnly: false },
  { name: "computer_left_mouse_down", maps: "input.down", parameters: [], readOnly: false },
  { name: "computer_left_mouse_up", maps: "input.up", parameters: [], readOnly: false },
  { name: "computer_cursor_position", maps: "cursor", parameters: [], readOnly: true },
  { name: "computer_scroll", maps: "input.scroll", parameters: ["scroll_direction", "scroll_amount", "coordinate?", "text?"], readOnly: false },
  { name: "computer_type", maps: "input.type", parameters: ["text"], readOnly: false },
  { name: "computer_key", maps: "input.key", parameters: ["text", "repeat?"], readOnly: false },
  { name: "computer_hold_key", maps: "input.hold", parameters: ["text", "duration"], readOnly: false },
  { name: "computer_wait", maps: "input.wait", parameters: ["duration"], readOnly: false },
];
