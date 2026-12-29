/**
 * The access operations, and the operations the broker does not dispatch but
 * still decides (PA-03, PA-11, computer-control design §4, §14.1).
 *
 * `ACCESS_OPERATIONS` is a list **beside** `OPERATIONS`, not in it.
 * `OPERATIONS` is the fourteen surface operations that every transport
 * publishes the same way: a CLI subcommand of `yam surface`, an MCP tool named
 * `surface_*`, a service route. An access operation is not shaped like that —
 * most have no MCP tool at all, because a person-only operation must not be
 * something an agent can even list — and putting them in one list would make
 * every lookup and every count that is true of surface operations false.
 *
 * Generated into commands, routes and clients in wave 1b (CA-F09). Until then
 * this is the contract the broker's routes are written against.
 */
import { z } from "zod";
import type { CliFlag } from "./catalogue.js";
import { accessRequestSchema, accessSwitchSchema, errorNextSchema, grantSchema, knownEffectSchema, listedGrantSchema, knownProgramSchema, permissionSchema, switchStateSchema, type Permission } from "./access.js";

/** Who may call an access operation (design §3.5, §14.1). */
export type AccessCaller =
  /** A proven person only: everything that raises access, or reads another's. */
  | "person"
  /** A person, or an agent about its own grants and requests only. */
  | "person-or-self"
  /** An agent about itself; a person about anyone. */
  | "self"
  /** Anyone: a stop only lowers access. */
  | "anyone"
  /**
   * The MCP connection whose call is held on the request, while it is held,
   * once (the owner's requirement of 2026-11-09: Yam in MCP mode is an
   * extension of the harness driving it). Its MCP server asked its harness, and
   * the harness's answer counts as the person's. Never an MCP tool and never a
   * command: only the server's own code calls it, with its own token.
   */
  | "asker";

export interface AccessOperationDescriptor {
  readonly name: string;
  readonly description: string;
  readonly caller: AccessCaller;
  readonly mutation: boolean;
  /** `yam access <command>`, or `yam stop`. Absent where only a view uses it. */
  readonly cli?: { readonly command: string; readonly flags: readonly CliFlag[] };
  /** Absent for every operation an agent must not be able to list (design §14.1). */
  readonly mcp?: {
    readonly toolName: string;
    readonly annotations: {
      readonly title: string;
      readonly readOnlyHint: boolean;
      readonly destructiveHint: boolean;
      readonly openWorldHint: boolean;
    };
  };
  readonly service: { readonly method: "GET" | "POST" | "PATCH" | "DELETE"; readonly path: string };
  readonly inputSchema: z.ZodType;
  readonly outputSchema: z.ZodType;
}

const flag = (name: string, type: CliFlag["type"], description: string, required = false): CliFlag => ({
  name,
  type,
  required,
  description,
});

const UNTIL = flag("until", "string", "How long: a duration such as 2h, disconnect, or always");
const AGENT = flag("agent", "string", "An agent's id, or * for every agent");

const asks = z.array(z.object({ permission: permissionSchema, scope: z.array(z.string()) })).min(1);
const ok = z.object({ ok: z.literal(true) }).passthrough();

const statusOutput = z.object({
  you: z.object({ kind: z.enum(["person", "agent", "unattributed"]), label: z.string(), notAPerson: z.string().optional().describe("From a remote login, or a command whose input or output is not a terminal: why the caller is not the person, the reason approve refuses with") }),
  stopped: z.boolean(),
  watched: z.boolean(),
  /**
   * Each screen session's person (CC-16; CA-D04) — an agent's own, every one
   * for a person: whether their keyboard and mouse can be told from Yam's
   * there, why not, and until when agent input waits for them; `by` while the
   * wait is for another program's input, not a person's, and why another
   * program's input cannot be told from Yam's there (W4-51).
   */
  presence: z
    .array(
      z.object({
        session: z.string(),
        detectable: z.boolean(),
        reason: z.string().optional(),
        lastAt: z.string().optional(),
        pausedUntil: z.string().optional(),
        by: z.literal("another-program").optional(),
        programsReason: z.string().optional(),
        /**
         * An act a person allowed in a request that waits for this pause to
         * end (W5-419; CC-16): the request, and whose act — the agent's label
         * and id. It runs once their hands have been off the keyboard and
         * mouse for the grace.
         */
        allowed: z.object({ request: z.string(), by: z.string(), agent: z.string().optional(), paired: z.boolean().optional() }).optional(),
      }),
    )
    .optional(),
  grants: z.array(listedGrantSchema),
  requests: z.array(accessRequestSchema),
});

export const ACCESS_OPERATIONS: readonly AccessOperationDescriptor[] = [
  {
    name: "status",
    description: "What you may do, what is waiting, and whether anyone is watching",
    caller: "self",
    mutation: false,
    cli: { command: "access status", flags: [] },
    mcp: {
      toolName: "access_status",
      annotations: { title: "What I may do", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "GET", path: "/access" },
    inputSchema: z.object({}),
    outputSchema: statusOutput,
  },
  {
    name: "request",
    description: "Ask the person, once, for what a task needs, with a reason",
    caller: "self",
    mutation: true,
    mcp: {
      toolName: "access_request",
      annotations: { title: "Ask for access", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    service: { method: "POST", path: "/access/requests" },
    /*
     * No `until` (RC-3): a harness answers once or until the agent disconnects,
     * and a person in Yam's window chooses their own time; a time the agent
     * named was read and dropped. `handover` asks for the computer until the
     * agent disconnects (D2), and then `asks` may be left out.
     */
    inputSchema: z.object({ asks: asks.optional(), handover: z.boolean().optional(), reason: z.string().max(2000) }),
    /*
     * Held for the person in the agent's harness (HX-01), the answer says, in
     * `message`, what was allowed, who said no and why, or that nobody answered.
     */
    outputSchema: z.object({ request: accessRequestSchema, message: z.string().optional(), next: errorNextSchema.optional() }),
  },
  {
    name: "decide",
    description: "Ask the decision point about an operation that runs outside the broker",
    caller: "anyone",
    mutation: false,
    service: { method: "POST", path: "/decide" },
    inputSchema: z.object({ permission: permissionSchema, target: z.string(), operation: z.string() }),
    outputSchema: z.object({ effect: z.enum(["allow", "deny"]), next: errorNextSchema.optional(), reason: z.string() }),
  },
  {
    name: "watch",
    description: "Watch requests as they arrive and answer them; the smallest person view",
    caller: "person",
    mutation: false,
    cli: { command: "access watch", flags: [] },
    service: { method: "GET", path: "/access/events" },
    inputSchema: z.object({}),
    outputSchema: z.object({}).passthrough(),
  },
  {
    name: "requests",
    description: "Requests waiting for an answer",
    caller: "person",
    mutation: false,
    cli: { command: "access requests", flags: [] },
    service: { method: "GET", path: "/access/requests" },
    inputSchema: z.object({}),
    outputSchema: z.object({ requests: z.array(accessRequestSchema) }),
  },
  {
    name: "approve",
    description: "Approve a request",
    caller: "person",
    mutation: true,
    cli: {
      command: "access approve",
      flags: [flag("id", "string", "The request", true), UNTIL, flag("handover", "boolean", "Hand the computer over to the agent until it disconnects")],
    },
    service: { method: "POST", path: "/access/requests/:id/approve" },
    // Or hand over (D2): everything an agent uses to act on this computer, until it disconnects.
    inputSchema: z.object({ id: z.string(), until: z.string().optional(), handover: z.boolean().optional() }),
    outputSchema: z.object({ request: accessRequestSchema }),
  },
  {
    name: "deny",
    description: "Deny a request; an agent may withdraw its own",
    caller: "person-or-self",
    mutation: true,
    cli: { command: "access deny", flags: [flag("id", "string", "The request", true), flag("always", "boolean", "Refuse it from now on without asking")] },
    service: { method: "POST", path: "/access/requests/:id/deny" },
    inputSchema: z.object({ id: z.string(), always: z.boolean().optional() }),
    outputSchema: z.object({ request: accessRequestSchema }),
  },
  {
    /*
     * The harness's answer (D1, D2, D5; interface I3). A handover (D2), once
     * or for this session, or no with a reason: never always, never a time, and never a
     * write to the person's policy. Or *dismiss* (HX-03): the person closed
     * the prompt unanswered, so the held call ends now and the request stays
     * pending in Yam. The broker refuses a request it does not have (404), a
     * token that did not raise this held request (403), and a request that is
     * no longer pending or no longer held (409, `INVALID_ARGUMENT`: the
     * contract has no code for a conflict; HX-08).
     */
    name: "answer",
    description: "Answer a request the calling connection's held call raised, as its harness's person answered",
    caller: "asker",
    mutation: true,
    service: { method: "POST", path: "/access/requests/:id/answer" },
    inputSchema: z.object({ id: z.string(), answer: z.enum(["handover", "once", "session", "deny", "dismiss"]), reason: z.string().max(200).optional() }),
    outputSchema: z.object({ request: z.string(), state: z.enum(["approved", "denied", "pending"]) }),
  },
  {
    name: "grants",
    description: "Every grant, by agent and by permission",
    caller: "person",
    mutation: false,
    cli: { command: "access grants", flags: [AGENT] },
    service: { method: "GET", path: "/access/grants" },
    inputSchema: z.object({ agent: z.string().optional() }),
    outputSchema: z.object({
      grants: z.array(listedGrantSchema),
      /** Each denial or ask kept whose `exe:` names no program, so it stops nothing (W5-78): kept, and said. */
      stopsNothing: z.array(z.object({ grant: z.string(), permission: permissionSchema, effect: z.enum(["deny", "ask"]), entry: z.string(), sentence: z.string() })).optional(),
    }),
  },
  {
    name: "grant",
    description: "Grant a permission",
    caller: "person",
    mutation: true,
    cli: {
      command: "access grant",
      flags: [
        flag("permission", "string", "The permission", true),
        flag("scope", "string", "What it covers; * for anything but the sensitive set"),
        AGENT,
        UNTIL,
        flag("unattended", "boolean", "Allow it with nobody watching, for one display and a time"),
        flag("display", "string", "The display an unattended grant covers"),
      ],
    },
    service: { method: "POST", path: "/access/grants" },
    inputSchema: z.object({
      permission: permissionSchema,
      scope: z.array(z.string()),
      agent: z.string(),
      until: z.string().optional(),
      unattended: z.object({ display: z.string(), until: z.string() }).optional(),
    }),
    outputSchema: z.object({ grant: grantSchema }),
  },
  {
    name: "revoke",
    description: "Revoke a grant; an agent may give up its own",
    caller: "person-or-self",
    mutation: true,
    cli: { command: "access revoke", flags: [flag("id", "string", "The grant", true)] },
    service: { method: "DELETE", path: "/access/grants/:id" },
    inputSchema: z.object({ id: z.string() }),
    outputSchema: ok,
  },
  {
    name: "share",
    description: "Let an agent see and use a session someone else opened",
    caller: "person",
    mutation: true,
    cli: { command: "access share", flags: [flag("session", "string", "The session", true), AGENT] },
    service: { method: "POST", path: "/access/shares" },
    inputSchema: z.object({ session: z.string(), agent: z.string() }),
    outputSchema: ok,
  },
  {
    name: "shares",
    description: "The sessions a person has shared, and with which agent",
    caller: "person",
    mutation: false,
    cli: { command: "access shares", flags: [] },
    service: { method: "GET", path: "/access/shares" },
    inputSchema: z.object({}),
    outputSchema: z.object({ shares: z.array(z.object({ session: z.string(), agent: z.string(), at: z.string().optional() })) }),
  },
  {
    /*
     * W1B-18 (owner, 2026-10-10): a share ended only with its session. A
     * person takes one back; the agent's holds there are released with it.
     */
    name: "unshare",
    description: "Take back a session shared with an agent",
    caller: "person",
    mutation: true,
    cli: { command: "access unshare", flags: [flag("session", "string", "The session", true), flag("agent", "string", "The agent it was shared with", true)] },
    // In the path, not a query: the generated clients send none.
    service: { method: "DELETE", path: "/access/shares/:session/:agent" },
    inputSchema: z.object({ session: z.string(), agent: z.string() }),
    outputSchema: ok,
  },
  {
    name: "confirm",
    description: "Confirm an agent configuration's launch grants, once",
    caller: "person",
    mutation: true,
    cli: { command: "access confirm", flags: [flag("configuration", "string", "The configuration's fingerprint", true)] },
    service: { method: "POST", path: "/access/confirmations" },
    inputSchema: z.object({ configuration: z.string() }),
    outputSchema: ok,
  },
  {
    name: "stop",
    description: "Stop every agent, or one, now",
    caller: "anyone",
    mutation: true,
    cli: { command: "stop", flags: [AGENT] },
    service: { method: "POST", path: "/access/stop" },
    /*
     * `written`: when a trigger that has already written this stop into the
     * broker's state did so (W2-48). A stop a person lifted after that is
     * left lifted, rather than written again by the notice of it.
     *
     * `from`: which of the app's ways the person stopped agents with (W5-200)
     * — its stop keys, its tray or its small window — so that every view can
     * say which. Only the person's is kept; anyone else's stop is the
     * service's.
     */
    inputSchema: z.object({ agent: z.string().optional(), written: z.string().optional(), from: z.enum(["keys", "tray", "small-window"]).optional() }),
    outputSchema: ok,
  },
  {
    /*
     * Whether the app's main process registered the global stop chord, and why
     * not (design §8, CA-U04): crowded keys fail to register, and the Access
     * screen says so. The app's, with no command line: a terminal has no chord.
     */
    name: "chord",
    description: "Say whether the global stop chord is registered",
    caller: "person",
    mutation: true,
    service: { method: "POST", path: "/access/chord" },
    inputSchema: z.object({ keys: z.string(), registered: z.boolean(), reason: z.string().optional() }),
    outputSchema: ok,
  },
  {
    /*
     * What the app says of its sign for a live clip (live view): up, and which
     * window it is, or not and why. The broker holds the clip until it hears,
     * and the capture helper then looks for that window itself. The app's, with
     * no command line: a terminal has no sign.
     */
    name: "live-mark",
    description: "Say whether the sign for a live clip is on the screen",
    caller: "person",
    mutation: true,
    service: { method: "POST", path: "/access/live-mark" },
    inputSchema: z.object({ clip: z.string(), up: z.boolean(), window: z.object({ id: z.number().int(), pid: z.number().int() }).optional(), reason: z.string().optional() }),
    outputSchema: ok,
  },
  {
    name: "resume",
    description: "Let agents act again after a stop",
    caller: "person",
    mutation: true,
    cli: { command: "access resume", flags: [AGENT] },
    service: { method: "POST", path: "/access/resume" },
    inputSchema: z.object({
      agent: z.string().optional(),
      /*
       * The stop it lifts, by when it was made (W5-390, W5-392; W5-335): a
       * stop made later stays, answered 409. The command line, the watch and
       * the cockpit read it from each broker's disk; the service names its
       * own as the resume reaches it, and keeps one its caller names.
       */
      at: z.string().optional().describe("When the stop this resume lifts was made, as Yam's stop says it; a stop made later stays"),
    }),
    outputSchema: ok,
  },
  {
    name: "log",
    description: "The access log, verified or exported",
    caller: "person",
    mutation: false,
    cli: {
      command: "access log",
      flags: [flag("verify", "boolean", "Check the chain and say where it breaks"), flag("export", "string", "Write the log to this file")],
    },
    service: { method: "GET", path: "/access/log" },
    inputSchema: z.object({ verify: z.boolean().optional() }),
    outputSchema: z.object({ entries: z.array(z.record(z.unknown())), verified: z.boolean().optional() }),
  },
  {
    name: "os",
    description: "The operating system's permissions, which program holds each, and the fix",
    caller: "person",
    mutation: false,
    cli: {
      command: "access os",
      flags: [flag("request", "string", "Ask the operating system for this permission"), flag("open", "string", "Open this permission's system setting")],
    },
    service: { method: "GET", path: "/access/os" },
    inputSchema: z.object({}),
    outputSchema: z.object({ rows: z.array(z.record(z.unknown())) }),
  },
  {
    name: "os-request",
    description: "Ask the operating system for a permission, or open its setting",
    caller: "person",
    mutation: true,
    service: { method: "POST", path: "/access/os/:permission" },
    inputSchema: z.object({ permission: z.string(), open: z.boolean().optional() }),
    outputSchema: ok,
  },
  {
    name: "agents",
    description: "Agents that have connected, paired or not",
    caller: "person",
    mutation: false,
    cli: {
      command: "access agents",
      flags: [
        flag("rename", "string", "Give an agent a name you will recognise: its id"),
        flag("name", "string", "The name, with --rename"),
        flag("forget", "string", "Forget an agent and its grants"),
        flag("pair", "string", "Pair an agent by the name you give it, and print its configuration"),
        flag("profile", "string", "With --pair: the tool profile its configuration starts (computer for computer control)"),
      ],
    },
    service: { method: "GET", path: "/access/agents" },
    inputSchema: z.object({}),
    outputSchema: z.object({ agents: z.array(z.record(z.unknown())) }),
  },
  {
    name: "pair",
    description: "Pair an agent: a record with its own credential, and the configuration that carries it",
    caller: "person",
    mutation: true,
    service: { method: "POST", path: "/access/agents" },
    inputSchema: z.object({ name: z.string().min(1).max(200), profile: z.enum(["surface", "computer"]).optional() }),
    outputSchema: z.object({
      agent: z.object({ id: z.string(), name: z.string() }),
      credential: z.string(),
      configuration: z.record(z.unknown()),
    }),
  },
  {
    name: "rename-agent",
    description: "Rename an agent",
    caller: "person",
    mutation: true,
    service: { method: "PATCH", path: "/access/agents/:id" },
    inputSchema: z.object({ id: z.string(), name: z.string().min(1).max(200) }),
    outputSchema: ok,
  },
  {
    name: "forget-agent",
    description: "Forget an agent and its grants",
    caller: "person",
    mutation: true,
    service: { method: "DELETE", path: "/access/agents/:id" },
    inputSchema: z.object({ id: z.string() }),
    outputSchema: ok,
  },
  /*
   * D12 (the owner, 2026-10-14; design §5.4): what a person keeps ahead of
   * time on Access — a switch per capability, and the known programs. Person
   * only, as every change to what agents may do is; no MCP tool lists them.
   */
  {
    name: "controls",
    description: "What Yam may control, and which programs it knows: each switch, and each known program",
    caller: "person",
    mutation: false,
    cli: { command: "access controls", flags: [] },
    service: { method: "GET", path: "/access/controls" },
    inputSchema: z.object({}),
    outputSchema: z.object({
      switches: z.array(z.object({ capability: accessSwitchSchema, state: switchStateSchema, permissions: z.array(permissionSchema) })),
      known: z.array(knownProgramSchema),
    }).passthrough(),
  },
  {
    name: "switch",
    description: "Turn one capability Off, to Ask, or Allowed",
    caller: "person",
    mutation: true,
    cli: {
      command: "access switch",
      flags: [
        flag("capability", "string", "screen, pointer, keyboard, clipboard, windows, programs, apps or live-view", true),
        flag("state", "string", "off, ask or allowed; live-view is off or ask", true),
      ],
    },
    service: { method: "POST", path: "/access/controls/switches" },
    inputSchema: z.object({ capability: accessSwitchSchema, state: switchStateSchema }),
    outputSchema: ok,
  },
  {
    name: "known",
    description: "Allow, ask about or deny a known program: a paired agent, a program by its path, or a name it gives itself",
    caller: "person",
    mutation: true,
    cli: {
      command: "access known",
      flags: [
        flag("effect", "string", "allow, ask or deny", true),
        flag("agent", "string", "An agent's id: a paired agent, or a connected one"),
        flag("program", "string", "A program by its path, which Yam checks"),
        flag("name", "string", "A name an agent gives itself: ask or deny only"),
        flag("forget", "string", "Take a known program off the list: its id"),
      ],
    },
    service: { method: "POST", path: "/access/controls/known" },
    inputSchema: z.object({
      effect: knownEffectSchema,
      agent: z.string().optional(),
      program: z.string().optional(),
      name: z.string().min(1).max(200).optional(),
    }),
    outputSchema: z.object({ known: knownProgramSchema }).passthrough(),
  },
  {
    name: "never",
    description: "The deny list: an application, a website or a program no agent or command-line program may use, or one of the defaults on or off",
    caller: "person",
    mutation: true,
    cli: {
      command: "access never",
      flags: [
        flag("app", "string", "An application no agent or program may use"),
        flag("host", "string", "A website, by its host, no agent or program may open or send requests to"),
        flag("program", "string", "A program, by its path, no agent or program may start or drive"),
        flag("default", "string", "One of the deny list's defaults: metadata, schemes or remote-browsers"),
        flag("off", "boolean", "With --default: switch that entry off, so it refuses nothing"),
        flag("on", "boolean", "With --default: switch that entry back on"),
        flag("remove", "string", "Take one of your own entries off the list: its id"),
      ],
    },
    service: { method: "POST", path: "/access/controls/never" },
    inputSchema: z.object({
      app: z.string().min(1).max(200).optional(),
      host: z.string().min(1).max(253).optional(),
      program: z.string().min(1).optional(),
      default: z.enum(["metadata", "schemes", "remote-browsers"]).optional(),
      off: z.boolean().optional(),
      on: z.boolean().optional(),
      remove: z.string().optional(),
    }),
    outputSchema: ok,
  },
  {
    name: "forget-known",
    description: "Take a program off the known programs; it is asked about again",
    caller: "person",
    mutation: true,
    service: { method: "DELETE", path: "/access/controls/known/:id" },
    inputSchema: z.object({ id: z.string() }),
    outputSchema: ok,
  },
  {
    name: "adopt-broker",
    description: "Move the broker under the app, so the app holds the operating system's permissions",
    caller: "person",
    mutation: true,
    cli: { command: "access adopt-broker", flags: [] },
    service: { method: "POST", path: "/access/broker/adopt" },
    /*
     * `startup`: the app's own takeover as it opens (0.2.6 fix 6), not the
     * person's press, so Recent can say Yam did it. Recent said "You moved
     * this copy of Yam under the app" for a takeover nobody pressed.
     */
    inputSchema: z.object({ startup: z.boolean().optional() }),
    outputSchema: ok,
  },
];

export function accessOperationByName(name: string): AccessOperationDescriptor | undefined {
  return ACCESS_OPERATIONS.find((one) => one.name === name);
}

/* ── operations that run outside the broker and ask it (design §4, T15) ───── */

export interface DecidedElsewhere {
  /** `POST /run` for a service route; `yam_run` for an MCP tool. */
  readonly operation: string;
  readonly where: "service" | "mcp";
  readonly permissions: readonly Permission[];
}

/**
 * Every service route and MCP tool that runs a project's code or changes it,
 * or starts a program, without going through the broker's dispatcher. Each
 * asks `POST /decide` and enforces the answer (CA-F04). A repository check
 * reads the service's routes and the MCP server's tools and fails on one that
 * is not here, so a new route cannot quietly skip the decision point.
 *
 * A route that only stops what is running names no permission: a stop only
 * lowers, and a stop of agents, which refuses `project.run` to all but the
 * app, must not keep anyone from stopping a run, a recording or a capture
 * (W1B-20).
 */
export const DECIDED_ELSEWHERE: readonly DecidedElsewhere[] = [
  { where: "service", operation: "PUT /flows/*", permissions: ["project.edit"] },
  { where: "service", operation: "POST /compile", permissions: ["project.run"] },
  { where: "service", operation: "POST /run", permissions: ["project.run"] },
  { where: "service", operation: "POST /runs/:id/stop", permissions: [] },
  { where: "service", operation: "PUT /data", permissions: ["project.edit"] },
  { where: "service", operation: "PUT /api/:name", permissions: ["project.edit"] },
  { where: "service", operation: "POST /api/request", permissions: ["project.run", "http.request"] },
  { where: "service", operation: "POST /record", permissions: ["project.run", "project.edit"] },
  { where: "service", operation: "POST /record/:id/decision", permissions: ["project.edit"] },
  { where: "service", operation: "POST /record/:id/stop", permissions: [] },
  { where: "service", operation: "POST /surface/:session/snapshot", permissions: ["project.edit"] },
  { where: "service", operation: "POST /capture", permissions: ["project.run", "project.edit"] },
  { where: "service", operation: "POST /capture/:id/stop", permissions: [] },
  { where: "service", operation: "POST /migrate", permissions: ["project.edit"] },
  { where: "service", operation: "POST /browser/install", permissions: ["program.start"] },
  { where: "service", operation: "POST /bindings/verify", permissions: ["project.run"] },
  { where: "service", operation: "POST /heal", permissions: ["project.run", "project.edit"] },
  { where: "service", operation: "POST /trajectory/compile", permissions: ["project.edit"] },
  { where: "service", operation: "POST /agents/test", permissions: ["program.start"] },
  { where: "mcp", operation: "yam_compile", permissions: ["project.run"] },
  { where: "mcp", operation: "yam_lint", permissions: ["project.run"] },
  { where: "mcp", operation: "yam_run", permissions: ["project.run"] },
  { where: "mcp", operation: "yam_record", permissions: ["project.run", "project.edit"] },
  { where: "mcp", operation: "yam_heal", permissions: ["project.run", "project.edit"] },
  { where: "mcp", operation: "yam_bindings", permissions: ["project.run"] },
  { where: "mcp", operation: "yam_results", permissions: ["project.run"] },
];
