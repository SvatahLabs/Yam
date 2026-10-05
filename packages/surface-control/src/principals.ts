/**
 * Who is asking: the person, proven; an agent, attributed; or neither
 * (PA-02, PA-14, computer-control design §3, CA-F03).
 *
 * Every client opens a connection with `POST /hello` and is given a connection
 * token bound to its process. What it declares — its name, that it is a
 * person, that it is the app — is a claim. What decides is what the operating
 * system says about the process that holds the socket:
 *
 * - **Verified** when the declared process owns the connection (on every new
 *   TCP connection, not once). A connection token used from another process
 *   fails here.
 * - **Attributed to an agent** when its environment carries `YAM_PRINCIPAL`,
 *   when one of its ancestors is a program the broker launched for an agent,
 *   when one of its ancestors is the *host* of a connected agent — the program
 *   that started that agent's MCP server, which is how the host's own shell
 *   tool is caught — or when its POSIX session was created inside an agent's
 *   tree (design §3.4).
 * - **A person** only on a person channel: the app's service, started by the
 *   app; or a terminal that is verified, interactive, in the foreground of its
 *   own controlling terminal, attributed to nobody and not started by the
 *   broker (§3.3).
 * - **Unattributed** otherwise. Unattributed keeps today's behaviour for the
 *   fourteen surface operations (D4) and can never be the person.
 *
 * What escapes, said where the rule is: a program written to leave its
 * session (`setsid`), drop its environment and fabricate a terminal. It takes
 * an agent writing such a program on purpose through a shell it was given;
 * granting a shell grants that.
 */
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { basename } from "node:path";
import type { Grant, Principal } from "@svatah/yam-contract";
import { ancestry, type ProcessFacts, type ProcessTable } from "./process-table.js";
import { capPolicy, launchGrants } from "./decide.js";
import type { LaunchPolicy } from "./launch-rules.js";

/** What a client says about itself at `POST /hello`. A claim, checked. */
export interface HelloDeclaration {
  readonly kind?: "person" | "agent" | "unattributed";
  readonly channel?: "app" | "terminal";
  readonly transport: Principal["transport"];
  readonly client?: { readonly name: string; readonly version?: string };
  readonly pid: number;
  /**
   * For an agent: what the person who configured its MCP server allowed — the
   * server's flags, which become this agent's launch grants (design §5.3).
   */
  readonly launch?: LaunchPolicy;
  /** For an agent: the project its server was started on, which it may run and edit. */
  readonly project?: string;
  /**
   * For an agent: its MCP server runs inside its host's own process — an SDK
   * embedding, a test — so the host is this process, not the one that started
   * it (design §3.4 rule 3). Taking the parent would lend the agent everything
   * else the parent ever starts.
   */
  readonly embedded?: boolean;
}

/** The environment variable every program Yam starts for an agent carries. */
export const PRINCIPAL_VARIABLE = "YAM_PRINCIPAL";

/** The suffix that marks an agent's holder, so no spelling passes for a person's client. */
export const AGENT_SUFFIX = " (MCP)";

/** Executables that are the app's main process (design §3.3). */
const APP_EXECUTABLES = /^(yam|electron)(\.exe)?$/i;

/** One connection, as the broker knows it. */
export interface Connection {
  readonly token: string;
  readonly principal: Principal;
  /** The holder name this connection acts under, unique among live agents. */
  readonly holder: string;
  /** For an agent: its host process, whose subtree is attributed to it. */
  readonly host?: { readonly pid: number; readonly start: string };
  /** Why a person check failed, for `yam access` to say (design §3.3). */
  readonly notAPerson?: string;
}

interface AgentRecord {
  readonly principal: Principal;
  readonly holder: string;
  /** The MCP server's own process; the agent is live while it is. */
  readonly server?: { readonly pid: number; readonly start: string };
  readonly host?: { readonly pid: number; readonly start: string };
  /** What its server's flags allowed, capped at its parent's when nested. */
  readonly launch: LaunchPolicy;
  /** The grants those flags make (design §5.3). */
  readonly grants: readonly Grant[];
  /** Programs the broker launched for this agent. */
  readonly launched: Set<string>;
  /** Sessions created inside this agent's tree. */
  readonly sessions: Set<number>;
  live: boolean;
}

const short = (path: string): string => {
  const home = homedir();
  return path === home ? "~" : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
};

/** Control and format characters out, whitespace collapsed, capped: a name a person reads. */
export function cleanName(name: string | undefined, cap = 80): string {
  const cleaned = (name ?? "")
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > cap ? `${cleaned.slice(0, cap - 1)}…` : cleaned;
}

/** The facts that identify a process across pid reuse. */
const identity = (facts: { pid: number; start: string }): string => `${facts.pid}@${facts.start}`;

export interface PrincipalsOptions {
  readonly table: ProcessTable;
  /** The broker's own pid: a process it is an ancestor of is never a person. */
  readonly brokerPid?: number;
}

export class Principals {
  private readonly byToken = new Map<string, Connection>();
  private readonly agents = new Map<string, AgentRecord>();
  private readonly table: ProcessTable;
  private readonly brokerPid: number;

  constructor(options: PrincipalsOptions) {
    this.table = options.table;
    this.brokerPid = options.brokerPid ?? process.pid;
  }

  /** The connection a token names, if it is one this broker issued. */
  connection(token: string | undefined): Connection | undefined {
    return token === undefined ? undefined : this.byToken.get(token);
  }

  /**
   * The grants a connection's flags made: its own agent's, or, for a
   * connection attributed to an agent, that agent's (design §5.3).
   */
  launchGrantsFor(connection: Connection): readonly Grant[] {
    const id = connection.principal.actingFor ?? connection.principal.id;
    return this.agents.get(id)?.grants ?? [];
  }

  /** Every agent this broker has seen, live or gone, for the views and for attribution. */
  knownAgents(): Principal[] {
    return [...this.agents.values()].map((one) => one.principal);
  }

  /**
   * A program the broker started for an agent (§3.4 rule 2): its subtree is
   * that agent's.
   */
  launchedFor(agentId: string, facts: { pid: number; start: string }): void {
    this.agents.get(agentId)?.launched.add(identity(facts));
  }

  /** A connection is gone; its agent stops being live but is still remembered. */
  forget(token: string): void {
    const connection = this.byToken.get(token);
    this.byToken.delete(token);
    if (connection?.principal.kind === "agent") {
      const record = this.agents.get(connection.principal.id);
      if (record !== undefined) record.live = false;
    }
  }

  /**
   * Whether the process a connection is bound to holds this socket. Asked on
   * every new TCP connection (design §3.2).
   */
  async holdsSocket(connection: Connection, clientPort: number, serverPort: number): Promise<boolean> {
    const pid = connection.principal.process?.pid;
    if (pid === undefined || !this.table.verifies) return !connection.principal.process?.verified;
    return await this.table.ownsConnection(pid, clientPort, serverPort);
  }

  /**
   * Introduce a connection. Refuses a declared pid that demonstrably does not
   * own the socket; otherwise decides what the connection is.
   */
  async hello(
    declared: HelloDeclaration,
    socket: { clientPort: number; serverPort: number },
  ): Promise<{ refused: string } | { connection: Connection }> {
    const verified =
      this.table.verifies && (await this.table.ownsConnection(declared.pid, socket.clientPort, socket.serverPort));
    if (this.table.verifies && !verified) {
      return { refused: "The process you named does not hold this connection." };
    }
    const chain = verified ? await ancestry(this.table, declared.pid) : [];
    const self = chain[0];
    const token = randomBytes(24).toString("base64url");
    const id = `p_${randomBytes(9).toString("base64url")}`;
    const clientName = cleanName(declared.client?.name);
    const processFacts =
      self === undefined
        ? undefined
        : {
            pid: self.pid,
            executable: self.executable,
            parent: self.parent,
            session: self.session,
            verified,
          };
    const base = {
      id,
      transport: declared.transport,
      ...(clientName === "" ? {} : { client: { name: clientName, ...(declared.client?.version === undefined ? {} : { version: cleanName(declared.client.version, 40) }) } }),
      ...(processFacts === undefined ? {} : { process: processFacts }),
    };

    /* An MCP server introducing an agent. Its parent is the agent's host. */
    if (declared.kind === "agent") {
      const attributed = await this.attribute(chain);
      /*
       * Over HTTP the server is a program a person started, and its agents are
       * its MCP sessions: what started the server is the person's shell, not
       * an agent's host, and lending it an agent's name would make the person's
       * next command the agent's (design §3.5).
       */
      const host = declared.transport === "http" ? undefined : declared.embedded === true ? chain[0] : this.hostOf(chain);
      const label = `${clientName === "" ? "an agent" : clientName}${AGENT_SUFFIX}${self?.cwd === undefined ? "" : ` · ${short(self.cwd)}`}`;
      const principal: Principal = {
        ...base,
        kind: "agent",
        label,
        ...(host === undefined ? {} : { host: { pid: host.pid, executable: host.executable } }),
        // A server started inside another agent's tree is that agent's too (§3.4, nested servers).
        ...(attributed === undefined ? {} : { attributedFrom: `started inside ${attributed.principal.label}` }),
      };
      const holder = this.uniqueHolder(`${clientName === "" ? "an agent" : clientName}${AGENT_SUFFIX}`, id);
      const hostIdentity = host === undefined ? undefined : { pid: host.pid, start: host.start };
      // A server started inside another agent's tree hands out no more than that agent holds.
      const launch = attributed === undefined ? (declared.launch ?? {}) : capPolicy(declared.launch ?? {}, attributed.launch);
      const project = attributed === undefined ? declared.project : undefined;
      this.agents.set(id, {
        principal,
        holder,
        launch,
        grants: launchGrants(id, launch, project, new Date().toISOString()),
        ...(self === undefined ? {} : { server: { pid: self.pid, start: self.start } }),
        ...(hostIdentity === undefined ? {} : { host: hostIdentity }),
        launched: new Set(),
        sessions: new Set(),
        live: true,
      });
      return this.issue({ token, principal, holder, ...(hostIdentity === undefined ? {} : { host: hostIdentity }) });
    }

    /* Anything else: attributed to an agent, proven a person, or neither. */
    const agent = await this.attribute(chain);
    if (agent !== undefined) {
      const principal: Principal = {
        ...base,
        kind: "agent",
        label: agent.principal.label,
        attributedFrom: this.reason(chain, agent),
        actingFor: agent.principal.id,
      };
      return this.issue({ token, principal, holder: agent.holder });
    }
    const failed = this.personCheck(declared, chain, verified);
    if (failed === undefined && declared.kind === "person") {
      const channel = declared.channel ?? "terminal";
      const principal: Principal = {
        ...base,
        kind: "person",
        channel,
        label: channel === "app" ? "You (Yam)" : "You (terminal)",
      };
      return this.issue({ token, principal, holder: channel === "app" ? "Yam desktop" : "yam cli" });
    }
    const principal: Principal = {
      ...base,
      kind: "unattributed",
      label: `Unattributed ${declared.transport === "cli" ? "command line" : declared.transport}${self === undefined ? "" : ` · pid ${self.pid}`}`,
    };
    return this.issue({
      token,
      principal,
      holder: "",
      ...(declared.kind === "person" && failed !== undefined ? { notAPerson: failed } : {}),
    });
  }

  private issue(connection: Connection): { connection: Connection } {
    this.byToken.set(connection.token, connection);
    this.issued += 1;
    // Every command line introduces itself once and exits without saying
    // goodbye; what they leave behind is swept now and then rather than kept.
    if (this.issued % 64 === 0) void this.prune();
    return { connection };
  }

  private issued = 0;

  /** Forget connections whose process has gone, and stop lending a gone agent's host its name. */
  async prune(): Promise<void> {
    for (const [token, connection] of [...this.byToken]) {
      const pid = connection.principal.process?.pid;
      if (pid === undefined) continue;
      if ((await this.table.read(pid)) === undefined) this.forget(token);
    }
    for (const record of this.agents.values()) await this.live(record);
  }

  /** A holder name nobody else live is using, so two agents named alike never pass each other's hold. */
  private uniqueHolder(wanted: string, id: string): string {
    const taken = new Set([...this.agents.values()].filter((one) => one.live && one.principal.id !== id).map((one) => one.holder));
    if (!taken.has(wanted)) return wanted;
    for (let n = 2; ; n += 1) {
      const candidate = `${wanted} ${n}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  /**
   * The program that started an MCP server: its parent, past the wrappers that
   * started it on someone's behalf (`npx`, `npm exec`, `pnpm`, a `sh -c`) —
   * whose own command line names the server.
   */
  private hostOf(chain: readonly ProcessFacts[]): ProcessFacts | undefined {
    for (const facts of chain.slice(1)) {
      const line = facts.command.join(" ");
      const wrapper = /yam-mcp|yam mcp|\bnpx\b|\bnpm\b.*\bexec\b|\bpnpm\b.*\b(dlx|exec)\b/.test(line);
      if (!wrapper) return facts.pid > 1 ? facts : undefined;
    }
    return undefined;
  }

  /**
   * Whether an agent's server is still running: the same pid with the same
   * start time, so a reused pid is not mistaken for it. An agent that is gone
   * stops lending its host's subtree its name (§3.4 rule 3).
   */
  private async live(record: AgentRecord): Promise<boolean> {
    if (!record.live) return false;
    if (record.server === undefined) return true;
    const now = await this.table.read(record.server.pid);
    if (now === undefined || now.start !== record.server.start) {
      record.live = false;
      return false;
    }
    return true;
  }

  /** The agent a process chain belongs to, by the four rules of design §3.4. */
  private async attribute(chain: readonly ProcessFacts[]): Promise<AgentRecord | undefined> {
    if (chain.length === 0) return undefined;
    const self = chain[0]!;
    /*
     * A second identity in the same process — an HTTP server's next MCP
     * session — is a sibling of the first, not something it started.
     */
    const sameProcess = (record: AgentRecord): boolean =>
      record.server !== undefined && record.server.pid === self.pid && record.server.start === self.start;
    // 1. YAM_PRINCIPAL, which the broker sets last on everything it starts for an agent.
    for (const facts of chain) {
      const named = facts.environment?.[PRINCIPAL_VARIABLE];
      if (named !== undefined && named !== "") {
        return this.agents.get(named) ?? this.unknownAgent(named);
      }
    }
    /*
     * 2. A program the broker launched for it, and 3. the host of a live agent
     * — the host's own shell tool — anywhere up the chain. The nearest wins:
     * a host inside another host's tree is the agent its own server says it is.
     */
    let nearest: { record: AgentRecord; at: number } | undefined;
    for (const record of this.agents.values()) {
      if (sameProcess(record)) continue;
      let at = chain.findIndex((facts) => record.launched.has(identity(facts)));
      if (at < 0 && record.host !== undefined && (await this.live(record))) {
        const host = record.host;
        const found = chain.findIndex((facts, index) => index > 0 && facts.pid === host.pid && facts.start === host.start);
        at = found;
      }
      if (at >= 0 && (nearest === undefined || at < nearest.at)) nearest = { record, at };
    }
    if (nearest !== undefined) return this.remember(nearest.record, chain);
    // 4. A session created inside an agent's tree, which outlives the parent that made it.
    const session = self.session;
    for (const record of this.agents.values()) {
      if (!sameProcess(record) && record.sessions.has(session)) return record;
    }
    return undefined;
  }

  /**
   * Remember the sessions an attributed process's tree created, so a child
   * that loses its parent is still the agent's (§3.4 rule 4). Only a session
   * whose leader is itself in the attributed part of the chain: the host runs
   * in the person's own terminal session, and remembering *that* would make the
   * person's next command an agent's.
   */
  private remember(record: AgentRecord, chain: readonly ProcessFacts[]): AgentRecord {
    const hostAt = chain.findIndex(
      (facts) => (record.host !== undefined && facts.pid === record.host.pid) || record.launched.has(identity(facts)),
    );
    const inside = hostAt < 0 ? chain : chain.slice(0, hostAt);
    for (const facts of inside) {
      if (facts.session === facts.pid) record.sessions.add(facts.session);
    }
    return record;
  }

  /** An agent named by `YAM_PRINCIPAL` that this broker does not know: still an agent, never a person. */
  private unknownAgent(named: string): AgentRecord {
    const principal: Principal = {
      id: named.slice(0, 64),
      kind: "agent",
      label: "an agent this broker did not start",
      transport: "cli",
    };
    return {
      principal,
      holder: this.uniqueHolder(`an agent${AGENT_SUFFIX}`, principal.id),
      launch: {},
      grants: [],
      launched: new Set(),
      sessions: new Set(),
      live: false,
    };
  }

  private reason(chain: readonly ProcessFacts[], agent: AgentRecord): string {
    if (chain.some((facts) => facts.environment?.[PRINCIPAL_VARIABLE] !== undefined)) {
      return "a program Yam started for the agent";
    }
    if (chain.some((facts) => agent.launched.has(identity(facts)))) return "a program Yam launched for the agent";
    if (agent.host !== undefined && chain.some((facts) => facts.pid === agent.host!.pid)) {
      return `a process the agent's host (${basename(agent.principal.host?.executable ?? "its host")}) started`;
    }
    return "a session the agent created";
  }

  /**
   * The person channels (design §3.3). Answers why a connection is not a
   * person, or `undefined` when it is one.
   */
  private personCheck(declared: HelloDeclaration, chain: readonly ProcessFacts[], verified: boolean): string | undefined {
    if (declared.kind !== "person") return "it did not say it was the person";
    if (!verified) return "the broker could not verify which process it is";
    const self = chain[0];
    if (self === undefined) return "the broker could not read the process";
    if (chain.slice(1).some((facts) => facts.pid === this.brokerPid)) return "the broker started it";
    if (declared.channel === "app") {
      const parent = chain[1];
      if (parent === undefined || !APP_EXECUTABLES.test(basename(parent.executable))) {
        return "it was not started by the Yam app";
      }
      return undefined;
    }
    if (!self.stdinTerminal || !self.stdoutTerminal) return "its input and output are not a terminal";
    if (self.terminal === 0) return "it has no controlling terminal";
    if (self.group !== self.foreground) return "it is not in the foreground of its terminal";
    return undefined;
  }
}
