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
 * - **Attributed to an agent** when one of its ancestors is a program the
 *   broker launched for an agent; when one of its ancestors is the *host* of a
 *   connected agent — the program that started that agent's MCP server, which
 *   is how the host's own shell tool is caught — or it is in the job the
 *   person's shell made for that host; or when its POSIX session's leader is
 *   one of those, or was while it lived (design §3.4). `YAM_PRINCIPAL` can
 *   only agree with these or lower: on its own it makes a process an agent
 *   Yam cannot confirm, with nothing of the agent it names (CA-F12, W1A-06).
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
import { programRunOf, type ProgramRun } from "./program-runs.js";
import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { basename } from "node:path";
import { INTERPRETER_EXECUTABLE, type Grant, type Principal } from "@svatah/yam-contract";
import { ancestry, type ProcessFacts, type ProcessTable } from "./process-table.js";
import { capPolicy, launchGrants } from "./decide.js";
import type { LaunchPolicy } from "./launch-rules.js";
import { isYamAppExecutable } from "./yam-app.js";
import { notATerminal, windowsTerminalCheck } from "./windows-console.js";
import { remoteLoginCheck } from "./remote-login.js";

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
  /**
   * For an agent: the credential its configuration carries when a person
   * paired it (PA-16, CA-U07). Presented, it makes this the paired agent —
   * its name, its grants — whatever the client calls itself. Never recorded.
   */
  readonly credential?: string;
  /**
   * For an agent: its MCP client can show its person a form (the MCP
   * elicitation capability, form mode), so an *ask* can be put to the person
   * in the harness driving it (D1; interface I1). Kept only for a verified
   * introduction that is not nested inside another agent's tree.
   */
  readonly harness?: { readonly form: true };
  /**
   * For a command-line program (Yam 0.2.13): how long a call it makes waits
   * for the person's answer in Yam's window, in milliseconds — `yam … --wait`
   * or `--no-wait` (0). The broker caps it at a request's lifetime.
   */
  readonly askWaitMs?: number;
}

/** The environment variable every program Yam starts for an agent carries. */
export const PRINCIPAL_VARIABLE = "YAM_PRINCIPAL";

/**
 * Where a paired agent's credential travels (PA-16, CA-U07): the environment
 * its configuration gives its MCP server over stdio, and a header on the
 * request that initializes each MCP session over HTTP.
 */
export const AGENT_KEY_VARIABLE = "YAM_AGENT_KEY";
export const AGENT_KEY_HEADER = "x-yam-agent-key";

/** The suffix that marks an agent's holder, so no spelling passes for a person's client. */
export const AGENT_SUFFIX = " (MCP)";

/**
 * The name the person gave a paired agent (PA-16), as its label carries it — set when it introduced itself and on each
 * rename — or undefined for an agent nobody paired, or one nested inside a paired agent, which goes by its own client's.
 */
function pairedNameOf(principal: { readonly agent?: string; readonly attributedFrom?: string; readonly label: string }): string | undefined {
  if (principal.agent === undefined || principal.attributedFrom !== undefined) return undefined;
  const at = principal.label.lastIndexOf(AGENT_SUFFIX);
  const name = at <= 0 ? "" : principal.label.slice(0, at);
  return name === "" ? undefined : name;
}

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
  /**
   * Who an *ask* raised by this connection's streamed calls can be put to
   * besides Yam's own window (D1, D3; I1): `"harness"` for an agent's MCP
   * server whose client can show a form, introduced verified and not nested.
   */
  readonly asks?: "harness";
  /** A command-line program's wait for an answer (0.2.13), as its introduction gave it. */
  readonly askWaitMs?: number;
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
  /**
   * Sessions created inside this agent's tree, by their leader's identity: a
   * session is remembered only while that leader lives (W1A-07), so a pid
   * reused as a new leader is nobody's.
   */
  readonly sessions: Map<number, string>;
  /** When it introduced itself, for the Access screen (design §16.1). */
  readonly since: string;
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

/**
 * How long after a connection's close an agent's server, still running then,
 * is read once more (W4-77): a killed process's sockets close a moment before
 * it is a zombie.
 */
const CLOSED_RECHECK_MS = 250;

export interface PrincipalsOptions {
  readonly table: ProcessTable;
  /** The broker's own pid: a process it is an ancestor of is never a person. */
  readonly brokerPid?: number;
  /** Whether a real executable path is Yam's app (design §3.3); a test hands in its own. */
  readonly isYamApp?: (executable: string) => Promise<boolean>;
  /** Told when an agent's own connection leaves, so what it held until it disconnected goes (design §5.1). */
  readonly onAgentGone?: (agent: string) => void;
  /** Told when an agent introduces itself (design §16.4, `agent.connected`). */
  /** An agent introduced itself; with its MCP server's process, which outlives a broker (YB-51). */
  readonly onAgentConnected?: (agent: Principal, seen: { readonly process?: string }) => void;
  /** The paired agent a credential names (PA-16): the person's policy, read when an agent introduces itself. */
  readonly paired?: (credential: string | undefined) => { readonly id: string; readonly name: string } | undefined;
  /** A paired agent's name by its record's id (a_…), from the person's policy: what a grant to it is named by (W5-1341). */
  readonly pairedName?: (id: string) => string | undefined;
}

/**
 * An agent's configuration (design §5.3): its server's flags — `--grant`
 * among them — and project, its client's name (a paired agent's record), its
 * transport, its working directory, and the programs that started it with
 * interpreters skipped. A reconnected copy of the same agent has the same one,
 * and a person's confirmation of it (D10) holds across restarts; a changed
 * flag, directory or host is another configuration. The environment it was
 * started with is not in it: macOS lets no process read another's, and on
 * Linux it holds values that change with every start. Of what Yam reads there,
 * `YAM_BROKER_STATE_DIR` moves the broker — whose confirmations are its own —
 * and `YAM_AGENT_KEY` pairs the agent, which is in it as the record. §5.3 says
 * so.
 */
export function configurationOf(input: {
  readonly client: string;
  readonly transport: string;
  readonly launch: LaunchPolicy;
  readonly project?: string;
  readonly chain: readonly ProcessFacts[];
}): string {
  const executables = input.chain
    .map((facts) => facts.executable)
    // Interpreters skipped (the contract's list): for an `npx` server the parent is `node`, which names nothing.
    .filter((path) => path !== "" && !INTERPRETER_EXECUTABLE.test(basename(path.replace(/\\/g, "/"))));
  const sorted = (list: readonly string[] | undefined): string[] => [...(list ?? [])].sort();
  const body = JSON.stringify({
    client: input.client,
    transport: input.transport,
    launch: {
      allowPrograms: sorted(input.launch.allowPrograms),
      allowApps: sorted(input.launch.allowApps),
      allowFileUrls: input.launch.allowFileUrls === true,
      allowUpload: input.launch.allowUpload === true,
      // `--grant` is a flag like the rest (§5.3): a changed one is another configuration, to be confirmed again.
      ...((input.launch.grants ?? []).length === 0 ? {} : { grants: sorted(input.launch.grants) }),
    },
    project: input.project ?? null,
    cwd: input.chain[0]?.cwd ?? null,
    executables,
  });
  return `cfg_${createHash("sha256").update(body).digest("hex").slice(0, 20)}`;
}

/** Why a connection is the agent it is, said the way `yam access` repeats it. */
type Why = "launched" | "host" | "job" | "session" | "unconfirmed" | "shared";

/** Where a chain was placed: the agent, why, and — for a host that runs several — the agents it could not tell apart (W4-101). */
type Placed = { record: AgentRecord; why: Why; among?: readonly AgentRecord[] };

export class Principals {
  private readonly byToken = new Map<string, Connection>();
  private readonly agents = new Map<string, AgentRecord>();
  /** The POSIX sessions a person has proved a terminal in: a script there is the person's own (W2-17). */
  private readonly personSessions = new Set<number>();
  private readonly table: ProcessTable;
  private readonly brokerPid: number;
  private readonly isYamApp: (executable: string) => Promise<boolean>;
  private readonly onAgentGone: ((agent: string) => void) | undefined;
  private readonly onAgentConnected: PrincipalsOptions["onAgentConnected"];
  private readonly paired: PrincipalsOptions["paired"];
  private readonly pairedName: PrincipalsOptions["pairedName"];
  /** Programs just started for an agent, still being read (W1A-03). */
  private readonly pending = new Set<Promise<void>>();
  /** Agents being checked because a connection of theirs closed (W4-77). */
  private readonly checking = new Set<AgentRecord>();

  constructor(options: PrincipalsOptions) {
    this.table = options.table;
    this.brokerPid = options.brokerPid ?? process.pid;
    this.isYamApp = options.isYamApp ?? isYamAppExecutable;
    this.onAgentGone = options.onAgentGone;
    this.onAgentConnected = options.onAgentConnected;
    this.paired = options.paired;
    this.pairedName = options.pairedName;
  }

  /**
   * Every agent, for a person (`yam access agents`, design §16.1): connected
   * or gone, how it connects, whether it is verified, and the holder it acts
   * under.
   */
  agentList(): Array<Record<string, unknown>> {
    return [...this.agents.values()].map((one) => ({
      id: one.principal.id,
      label: one.principal.label,
      connected: one.live,
      transport: one.principal.transport,
      verified: one.principal.process?.verified === true,
      paired: one.principal.agent !== undefined,
      ...(one.principal.agent === undefined ? {} : { agent: one.principal.agent }),
      holder: one.holder,
      since: one.since,
      ...(one.principal.configuration === undefined ? {} : { configuration: one.principal.configuration }),
      ...(one.principal.host === undefined ? {} : { host: one.principal.host.executable }),
      ...(one.principal.attributedFrom === undefined ? {} : { attributedFrom: one.principal.attributedFrom }),
    }));
  }

  /** A person's name for an agent (design §16.1). Answers whether it knew the agent. */
  rename(id: string, name: string): boolean {
    const record = this.agents.get(id);
    if (record === undefined) return false;
    this.agents.set(id, { ...record, principal: { ...record.principal, label: cleanName(name, 200) } });
    return true;
  }

  /** Forget an agent (design §16.1): it is not remembered, and nothing up its old tree is its any more. */
  forgetAgent(id: string): boolean {
    const record = this.agents.get(id);
    if (record === undefined) return false;
    this.agents.delete(id);
    for (const [token, connection] of [...this.byToken]) {
      if (connection.principal.id === id || connection.principal.actingFor === id) this.byToken.delete(token);
    }
    this.onAgentGone?.(id);
    return true;
  }

  /**
   * Whose budget a connection's audit entries are charged to (W1B-26, W2-17):
   * nobody's, for a person; for an agent, its configuration, and for one that
   * is not paired its server's process as well — an unpaired client's
   * configuration is the name it gives itself, and a new name each time got a
   * new budget; for a script, the budget of the person's terminals when it runs
   * in a session a person proved, or else the one every other unattributed
   * caller shares — so an agent that drops its attribution and leaves the
   * terminal cannot spend the person's scripts' budget.
   */
  writersOf(connection: Connection): string[] {
    const principal = connection.principal;
    if (principal.kind === "person") return [];
    if (principal.kind === "unattributed") {
      const session = principal.process?.session;
      return session !== undefined && session > 1 && this.personSessions.has(session) ? ["unattributed:your-terminals"] : ["unattributed"];
    }
    const id = principal.actingFor ?? principal.id;
    const writers = [principal.configuration ?? id];
    const server = this.serverOf(this.agents.get(id));
    if (server !== undefined) writers.push(server);
    return writers;
  }

  /**
   * An unpaired agent's MCP server, by its process's pid and start: what its
   * audit writes (W2-17) and its requests (W2U-07) count against as well as
   * its configuration, which for such a client is the name it declares. None
   * for a paired agent, whose configuration follows its record, not a name.
   */
  private serverOf(record: AgentRecord | undefined): string | undefined {
    return record === undefined || record.principal.agent !== undefined || record.server === undefined
      ? undefined
      : `server:${String(record.server.pid)}:${record.server.start}`;
  }

  /**
   * An agent's MCP server process, by pid and start, for a server over stdio
   * (YB-51): the one thing about an agent a broker that starts again, or the
   * app's broker after a handover, can know it by when it introduces itself
   * under a new id. Paired or not. Over HTTP one server serves many agents,
   * so it names none of them.
   */
  private processOf(record: AgentRecord | undefined): string | undefined {
    return record === undefined || record.server === undefined || record.principal.transport === "http"
      ? undefined
      : `process:${String(record.server.pid)}:${record.server.start}`;
  }

  /** The agent a connection is or acts for, when it is one this broker knows. */
  agentOf(connection: Connection):
    | {
        readonly id: string;
        readonly label: string;
        readonly name: string;
        readonly configuration: string;
        readonly live: boolean;
        readonly paired?: string;
        readonly server?: string;
        /** Its MCP server process over stdio (YB-51): what a request it makes remembers it by. */
        readonly process?: string;
        /** The program that started its MCP server, read from the operating system: what a known program names (D12). */
        readonly host?: string;
        /** That program's pid (0.2.13): what a browser it started descends from. */
        readonly hostPid?: number;
      }
    | undefined {
    if (connection.principal.kind !== "agent") return undefined;
    const id = connection.principal.actingFor ?? connection.principal.id;
    const record = this.agents.get(id);
    if (record === undefined) {
      // An agent this broker cannot confirm (W1A-06) has its own identity, and its own quota.
      return { id, label: connection.principal.label, name: connection.principal.label, configuration: connection.principal.configuration ?? id, live: false };
    }
    // `name` is what a sentence calls it, as a person knows it: a paired agent's, the name the person gave it (W5-1316);
    // any other's, the name its client gave.
    const name = pairedNameOf(record.principal) ?? record.principal.client?.name ?? "an agent";
    const server = this.serverOf(record);
    const process_ = this.processOf(record);
    return {
      id,
      label: record.principal.label,
      name,
      configuration: record.principal.configuration ?? id,
      live: record.live,
      ...(record.principal.agent === undefined ? {} : { paired: record.principal.agent }),
      ...(server === undefined ? {} : { server }),
      ...(process_ === undefined ? {} : { process: process_ }),
      ...(record.principal.host === undefined ? {} : { host: record.principal.host.executable, hostPid: record.principal.host.pid }),
    };
  }

  /** The connection a token names, if it is one this broker issued. */
  connection(token: string | undefined): Connection | undefined {
    return token === undefined ? undefined : this.byToken.get(token);
  }

  /**
   * The grants a connection's flags made: its own agent's, or, for a
   * connection attributed to an agent, that agent's (design §5.3).
   */
  /** The launch grants of every agent still connected, for a person's view of who may do what. */
  liveLaunchGrants(): readonly Grant[] {
    return [...this.agents.values()].filter((one) => one.live).flatMap((one) => one.grants);
  }

  /** The same, by the configuration that made them: what a person's confirmation is recorded against (D10). */
  liveLaunchGrantsByConfiguration(): Array<{ readonly configuration?: string; readonly grants: readonly Grant[] }> {
    return [...this.agents.values()]
      .filter((one) => one.live)
      .map((one) => ({ ...(one.principal.configuration === undefined ? {} : { configuration: one.principal.configuration }), grants: one.grants }));
  }

  /**
   * A name a person can read for a grant's principal: an agent, a
   * configuration, every agent, or the programs a person runs that are not
   * agents — Access's words (c114's f6088fc1); "every script" read as every
   * script an agent writes (W5-1161).
   */
  labelFor(principal: string): string {
    if (principal === "unattributed") return "programs you run that are not agents";
    if (principal === "agent:*") return "every agent";
    const byId = this.agents.get(principal);
    if (byId !== undefined) return byId.principal.label;
    const byConfiguration = [...this.agents.values()].find((one) => one.principal.configuration === principal);
    if (byConfiguration !== undefined) return byConfiguration.principal.label;
    /*
     * Never an id (W5-1341): a grant to a paired agent is to its record (a_…),
     * which no connection is keyed by, and the views said "a_Xk3… may type
     * into a terminal". A paired agent is the name the person gave it (one
     * that left is still held, by the name it had); a configuration or a
     * connection the broker does not hold now, words.
     */
    const paired = /^a_/.test(principal) ? this.pairedName?.(principal) : undefined;
    if (paired !== undefined) return `${cleanName(paired, 200)}${AGENT_SUFFIX}`;
    if (/^p_/.test(principal)) return "an agent that has gone";
    if (/^(a_|cfg_)/.test(principal)) return "an agent that is not connected";
    return principal;
  }

  launchGrantsFor(connection: Connection): readonly Grant[] {
    const id = connection.principal.actingFor ?? connection.principal.id;
    return this.agents.get(id)?.grants ?? [];
  }

  /** One agent this broker knows, by its id. */
  agentOfId(id: string): { readonly configuration?: string; readonly paired?: string; readonly name?: string } | undefined {
    const record = this.agents.get(id);
    return record === undefined
      ? undefined
      : {
          ...(record.principal.configuration === undefined ? {} : { configuration: record.principal.configuration }),
          ...(record.principal.agent === undefined ? {} : { paired: record.principal.agent }),
          // A paired agent's, the name the person gave it (W5-1316); otherwise the name its client declared: all Yam knows
          // of an agent that is not paired (D12).
          ...((pairedNameOf(record.principal) ?? record.principal.client?.name) === undefined ? {} : { name: (pairedNameOf(record.principal) ?? record.principal.client?.name)! }),
        };
  }

  /** A paired agent renamed (PA-16): every connection it has made is called the new name. */
  renamePaired(agent: string, name: string): void {
    for (const [id, record] of this.agents) {
      if (record.principal.agent !== agent) continue;
      const label = record.principal.label.replace(/^.*? \(MCP\)/, `${cleanName(name, 200)}${AGENT_SUFFIX}`);
      this.agents.set(id, { ...record, principal: { ...record.principal, label } });
    }
  }

  /** A paired agent forgotten (PA-16): its connections are unpaired from here on, and keep nothing of it. */
  unpair(agent: string): void {
    for (const [id, record] of this.agents) {
      if (record.principal.agent !== agent) continue;
      const { agent: _gone, ...rest } = record.principal;
      this.agents.set(id, { ...record, principal: rest });
    }
  }

  /**
   * The holder names agents act under — every agent's, or one's — so a stop
   * can release their holds (design §8). One agent is its configuration: the
   * id of any connection it made, or the configuration's own (W1B-05, W1B-13).
   */
  holdersOf(agent?: string): Set<string> {
    const configuration = agent === undefined ? undefined : (this.agents.get(agent)?.principal.configuration ?? agent);
    return new Set(
      [...this.agents.values()]
        .filter((one) => agent === undefined || one.principal.id === agent || one.principal.configuration === configuration || one.principal.agent === agent)
        .map((one) => one.holder),
    );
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

  /**
   * Programs the broker has just started for an agent, by pid, called the
   * moment the adapter has started them (W1A-03). Their start times are read
   * asynchronously, and every introduction waits for that first: otherwise a
   * program that introduces itself at once could arrive before it is recorded
   * and be nobody's.
   */
  launching(agentId: string, pids: readonly number[]): void {
    const record = this.agents.get(agentId);
    if (record === undefined || pids.length === 0) return;
    const job = (async () => {
      for (const pid of pids) {
        const facts = await this.table.read(pid);
        if (facts !== undefined) record.launched.add(identity(facts));
      }
    })();
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
  }

  /** The program each connected agent runs in, and its MCP server, by pid: what live view never shows (nor what they run under). */
  liveHosts(): number[] {
    return [...new Set([...this.agents.values()].filter((one) => one.live).flatMap((one) => [one.host?.pid, one.server?.pid]))].filter((pid): pid is number => pid !== undefined && pid > 1);
  }

  /** Every program the broker launched for any agent, by pid and start: what a session started is not Yam's (CA-K05). */
  launchedAll(): Array<{ pid: number; start: string }> {
    return [...this.agents.values()].flatMap((one) =>
      [...one.launched].map((tag) => {
        const at = tag.indexOf("@");
        return { pid: Number(tag.slice(0, at)), start: tag.slice(at + 1) };
      }),
    );
  }

  /** A connection is gone; its agent stops being live but is still remembered. */
  forget(token: string): void {
    const connection = this.byToken.get(token);
    this.byToken.delete(token);
    if (connection?.principal.kind === "agent") {
      const record = this.agents.get(connection.principal.id);
      if (record !== undefined) this.gone(record);
    }
  }

  /**
   * An agent's connection has ended, by a goodbye or because its server has
   * gone: it stops being live, and what it held until it disconnected goes
   * (design §5.1, §8) — once, however many ways the broker hears of it.
   */
  private gone(record: AgentRecord): void {
    if (!record.live) return;
    record.live = false;
    this.onAgentGone?.(record.principal.id);
  }

  /**
   * Whether each agent still counted as connected is (design §5.1, §8): one
   * whose server has gone without a goodbye — killed, or ended by its host
   * before it could say one — is gone, as a goodbye would have made it. The
   * broker's sweep asks every thirty seconds. Its server was read only when an
   * introduction happened to look, and then the agent was marked gone and
   * nothing else: no `agent.left`, its display sessions and their helpers left
   * open, and the app's answers inert for an agent that had left (W3B-42).
   */
  async noticeGone(): Promise<void> {
    for (const record of [...this.agents.values()]) {
      if (!record.live) continue;
      try {
        await this.live(record);
      } catch {
        // A table that could not answer now says nothing about the server: read again at the next sweep.
      }
    }
  }

  /**
   * A TCP connection that carried this token has closed (W4-77; design §3.4):
   * the agent it served is checked now, not at the next sweep. A server killed
   * without a goodbye closes its connections as it dies, and what its agent
   * held — a button among them — goes when the check finds it gone. A server
   * still running at the close is read once more a moment later, since the
   * kernel closes a killed process's sockets before it is a zombie. One check
   * at a time per agent; a connection that closed because it was idle finds
   * the server running, and nothing changes.
   */
  async connectionClosed(token: string): Promise<void> {
    const connection = this.byToken.get(token);
    if (connection?.principal.kind !== "agent") return;
    const record = this.agents.get(connection.principal.id);
    if (record === undefined || !record.live || this.checking.has(record)) return;
    this.checking.add(record);
    try {
      if (!(await this.live(record))) return;
      await new Promise((done) => setTimeout(done, CLOSED_RECHECK_MS).unref());
      await this.live(record);
    } finally {
      this.checking.delete(record);
    }
  }

  /**
   * Whether the process a connection is bound to holds this socket. Asked on
   * every new TCP connection (design §3.2).
   */
  async holdsSocket(connection: Connection, clientPort: number, serverPort: number): Promise<boolean> {
    const process_ = connection.principal.process;
    if (!this.table.verifies) return process_?.verified !== true;
    /*
     * A table that verifies, and a connection it knows no process for: nothing
     * can be checked, so nothing is let through (W1A-05). This was `true`, so
     * a token whose introduction raced its process's exit was good anywhere.
     */
    if (process_ === undefined) return false;
    const owns = await this.table.ownsConnection(process_.pid, clientPort, serverPort);
    // A verified connection stays proven only by its process; an unverified one is refused only on evidence.
    return process_.verified ? owns === true : owns !== false;
  }

  /**
   * Introduce a connection. Refuses a declared pid that demonstrably does not
   * own the socket; otherwise decides what the connection is.
   */
  async hello(
    declared: HelloDeclaration,
    socket: { clientPort: number; serverPort: number },
  ): Promise<{ refused: string } | { connection: Connection }> {
    const owns = this.table.verifies
      ? await this.table.ownsConnection(declared.pid, socket.clientPort, socket.serverPort)
      : undefined;
    if (owns === false) {
      return { refused: "The process you named does not hold this connection." };
    }
    const verified = owns === true;
    /*
     * Where reading a chain costs a slow child (Windows), it is read only when
     * the answer can change: an agent's server naming its host, the app's
     * service, or anyone while an agent with a host is live.
     */
    const reads = verified && (this.table.costly !== true || declared.kind === "agent" || declared.channel === "app" || this.lendsAnything());
    const chain = reads ? await ancestry(this.table, declared.pid) : [];
    if (reads && chain[0]?.pid !== declared.pid) {
      /*
       * Verified, and then gone before it could be read (W1A-05): nothing can
       * be said about who it was. Answering it would issue a token with no
       * process behind it.
       */
      return { refused: "The process you named has gone; the broker could not read it." };
    }
    const self = chain[0];
    const token = randomBytes(24).toString("base64url");
    const id = `p_${randomBytes(9).toString("base64url")}`;
    const clientName = cleanName(declared.client?.name);
    const processFacts =
      self === undefined
        ? verified
          ? { pid: declared.pid, executable: "", parent: 0, verified }
          : undefined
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
       * A paired agent (PA-16, CA-U07): the credential its configuration
       * carries names it, and its name is the one the person gave — not the
       * one its client declares, which any client can declare.
       */
      const paired = this.paired?.(declared.credential);
      /*
       * Over HTTP the server is a program a person started, and its agents are
       * its MCP sessions: what started the server is the person's shell, not
       * an agent's host, and lending it an agent's name would make the person's
       * next command the agent's (design §3.5).
       */
      const host = declared.transport === "http" ? undefined : declared.embedded === true ? chain[0] : this.hostOf(chain);
      const named = paired === undefined ? (clientName === "" ? "an agent" : clientName) : cleanName(paired.name, 200);
      const label = `${named}${AGENT_SUFFIX}${self?.cwd === undefined ? "" : ` · ${short(self.cwd)}`}`;
      const launchFor = attributed === undefined ? (declared.launch ?? {}) : capPolicy(declared.launch ?? {}, attributed.launch);
      const principal: Principal = {
        ...base,
        kind: "agent",
        label,
        /*
         * A server started inside another agent's tree is that agent (§3.4;
         * W1B-28, owner 2026-10-10): its configuration is the parent's, so
         * the parent's quotas, timed approvals, deny-always and stops are
         * its own. With one of its own, a stop of the parent did not reach
         * it, and a new server was a way to a fresh quota.
         */
        configuration:
          attributed?.principal.configuration ??
          configurationOf({
            // A paired agent's configuration is keyed by its record, not by a name any client can declare (W1B-16).
            client: paired === undefined ? clientName : paired.id,
            transport: declared.transport,
            launch: launchFor,
            ...(declared.project === undefined ? {} : { project: declared.project }),
            chain,
          }),
        ...(host === undefined ? {} : { host: { pid: host.pid, executable: host.executable } }),
        // A server started inside another agent's tree is that agent's too (§3.4, nested servers).
        ...(attributed === undefined ? {} : { attributedFrom: `started inside ${attributed.principal.label}` }),
        // Paired, or nested inside a paired agent: that agent's record (W1B-28's rule, for pairing).
        ...((paired?.id ?? attributed?.principal.agent) === undefined ? {} : { agent: (paired?.id ?? attributed?.principal.agent)! }),
      };
      const holder = this.uniqueHolder(`${named}${AGENT_SUFFIX}`, id);
      const hostIdentity = host === undefined ? undefined : { pid: host.pid, start: host.start };
      // A server started inside another agent's tree hands out no more than that agent holds.
      const launch = launchFor;
      const project = attributed === undefined ? declared.project : undefined;
      this.agents.set(id, {
        principal,
        holder,
        launch,
        grants: launchGrants(id, launch, project, new Date().toISOString()),
        ...(self === undefined ? {} : { server: { pid: self.pid, start: self.start } }),
        ...(hostIdentity === undefined ? {} : { host: hostIdentity }),
        launched: new Set(),
        sessions: new Map(),
        since: new Date().toISOString(),
        live: true,
      });
      const seen = this.processOf(this.agents.get(id));
      this.onAgentConnected?.(principal, seen === undefined ? {} : { process: seen });
      /*
       * Its harness can ask its person (D1; I1) only when the broker read the
       * process that holds this socket, and it is no server nested inside
       * another agent's tree: that one is the parent agent, whose harness is
       * not this one's.
       */
      const asks = declared.harness?.form === true && verified && attributed === undefined ? { asks: "harness" as const } : {};
      return this.issue({ token, principal, holder, ...(hostIdentity === undefined ? {} : { host: hostIdentity }), ...asks });
    }

    /* Anything else: attributed to an agent, proven a person, or neither. */
    const attributed = await this.attributed(chain);
    if (attributed !== undefined) {
      const { record: agent, why, among } = attributed;
      if (among !== undefined) {
        const names = among.map((one) => one.holder);
        const listed = names.length === 2 ? `${names[0]!} and ${names[1]!}` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
        this.cannotTell.set(
          agent.principal.id,
          `Yam cannot tell which agent this came from: the program that started it runs ${String(names.length)} agents (${listed}), so it acts for none of them, with none of their own grants, sessions or holds.`,
        );
      }
      const principal: Principal = {
        ...base,
        kind: "agent",
        label: agent.principal.label,
        attributedFrom: this.reason(why, agent, among),
        actingFor: agent.principal.id,
        ...(agent.principal.configuration === undefined ? {} : { configuration: agent.principal.configuration }),
        // A paired agent's shell is that agent, and its grants are its own (PA-16).
        ...(agent.principal.agent === undefined ? {} : { agent: agent.principal.agent }),
      };
      return this.issue({ token, principal, holder: agent.holder });
    }
    const failed = await this.personCheck(declared, chain, verified);
    if (failed === undefined && declared.kind === "person") {
      const channel = declared.channel ?? "terminal";
      const principal: Principal = {
        ...base,
        kind: "person",
        channel,
        label: channel === "app" ? "You (Yam)" : "You (terminal)",
      };
      if (channel !== "app" && self !== undefined && self.session > 1) this.personSessions.add(self.session);
      // The person's terminal holds as the person, never as "yam cli", which every script sends too (W2-38).
      return this.issue({ token, principal, holder: channel === "app" ? "Yam desktop" : "You (terminal)" });
    }
    /*
     * Named by the program it runs under, and one principal for that
     * program's run (Yam 0.2.13): Codex's commands are "Codex (command line)",
     * one id, until Codex's process ends. Where the chain names nothing, as
     * before: an unnamed program, its own principal.
     */
    // The command line only: Yam's own service is Yam, never named by the program that started it (0.2.13).
    const run = declared.transport === "cli" ? programRunOf(chain) : undefined;
    const principal: Principal =
      run === undefined
        ? { ...base, kind: "unattributed", label: unnamedProgram(declared.transport, self?.pid) }
        : {
            ...base,
            id: run.id,
            kind: "unattributed",
            label: run.label,
            host: { pid: run.root.pid, executable: run.root.executable },
            program: { name: run.name, start: run.root.start },
          };
    if (run !== undefined) this.runs.set(run.id, { run, last: new Date().toISOString() });
    return this.issue({
      token,
      principal,
      ...(typeof declared.askWaitMs === "number" && Number.isFinite(declared.askWaitMs) && declared.askWaitMs >= 0 ? { askWaitMs: Math.floor(declared.askWaitMs) } : {}),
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

  /** The command-line programs' runs seen since the broker started (Yam 0.2.13): Access lists them. */
  private readonly runs = new Map<string, { readonly run: ProgramRun; last: string; gone?: true }>();

  /** The command-line programs seen, newest first: whether each run's process is still the same one. */
  async programRuns(): Promise<Array<{ readonly id: string; readonly name: string; readonly label: string; readonly executable: string; readonly pid: number; readonly last: string; readonly live: boolean }>> {
    const out: Array<{ id: string; name: string; label: string; executable: string; pid: number; last: string; live: boolean }> = [];
    for (const [id, entry] of this.runs) {
      if (entry.gone !== true) {
        const now = await this.table.read(entry.run.root.pid);
        if (now === undefined || now.start !== entry.run.root.start) {
          entry.gone = true;
          this.onAgentGone?.(id);
        }
      }
      out.push({ id, name: entry.run.name, label: entry.run.label, executable: entry.run.root.executable, pid: entry.run.root.pid, last: entry.last, live: entry.gone !== true });
    }
    return out.sort((a, b) => b.last.localeCompare(a.last));
  }

  /** A command-line program's run by its id, while it is known: what a stop or a known-program setting names. */
  programRun(id: string): ProgramRun | undefined {
    return this.runs.get(id)?.run;
  }

  /** Forget connections whose process has gone, and stop lending a gone agent's host its name. */
  async prune(): Promise<void> {
    for (const [token, connection] of [...this.byToken]) {
      const pid = connection.principal.process?.pid;
      if (pid === undefined) continue;
      if ((await this.table.read(pid)) === undefined) this.forget(token);
    }
    for (const record of this.agents.values()) await this.live(record);
    // A command-line program's run that ended (0.2.13): what it was allowed while it ran goes with it.
    await this.programRuns();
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
   * stops lending its host's subtree its name (§3.4 rule 3), and is gone as a
   * goodbye would have made it (W3B-42).
   */
  private async live(record: AgentRecord): Promise<boolean> {
    if (!record.live) return false;
    if (record.server === undefined) return true;
    const now = await this.table.read(record.server.pid);
    if (now === undefined || now.start !== record.server.start) {
      this.gone(record);
      return false;
    }
    return true;
  }

  /** Whether any live agent lends its host's subtree, so an introduction's chain matters. */
  private lendsAnything(): boolean {
    return [...this.agents.values()].some((one) => one.live && one.host !== undefined) || this.pending.size > 0;
  }

  /** The agent a process chain belongs to, and why (design §3.4). */
  private async attribute(chain: readonly ProcessFacts[]): Promise<AgentRecord | undefined> {
    return (await this.attributed(chain))?.record;
  }

  private async attributed(chain: readonly ProcessFacts[]): Promise<Placed | undefined> {
    if (chain.length === 0) return undefined;
    // A program just started for an agent is recorded before anything is decided about it (W1A-03).
    while (this.pending.size > 0) await Promise.all([...this.pending]);
    const found = await this.byProcesses(chain);
    /*
     * 1. YAM_PRINCIPAL, which the broker sets last on everything it starts for
     * an agent. It can only agree with the process rules or lower: on Linux
     * any process of the user can read it out of another agent's
     * `/proc/<pid>/environ`, so on its own it names nobody it can act as — the
     * owner's decision of 2026-10-05 on W1A-06. A process carrying it that no
     * rule below places is an agent Yam cannot confirm: never a person, and
     * holding none of the named agent's grants, sessions or holds. On macOS
     * another process's environment cannot be read at all, and this never
     * fires.
     */
    if (found !== undefined) return found;
    for (const facts of chain) {
      const named = facts.environment?.[PRINCIPAL_VARIABLE];
      if (named !== undefined && named !== "") return { record: this.unconfirmedAgent(named), why: "unconfirmed" };
    }
    return undefined;
  }

  /** Rules 2–4, from the processes alone. */
  private async byProcesses(chain: readonly ProcessFacts[]): Promise<Placed | undefined> {
    const self = chain[0]!;
    const near = await this.upTheChain(chain);
    if (near?.among !== undefined) return near;
    if (near !== undefined) return { record: this.remember(near.record, chain), why: near.why };
    /*
     * 3, continued. The job the person's shell made for a live host: a process
     * that left the host's tree by a double fork stays in it (W1A-01). A group's
     * id is its leader's pid, so a group whose id is the host's is one the host
     * leads — never a group it merely shares with whoever started it.
     */
    if (self.group > 0) {
      const leads: AgentRecord[] = [];
      for (const record of this.agents.values()) {
        if (this.sameProcess(record, self) || record.host?.pid !== self.group) continue;
        if (!(await this.live(record))) continue;
        const host = await this.table.read(record.host.pid);
        if (host?.start === record.host.start) leads.push(record);
      }
      // A host that runs several agents leads one job for all of them: its job is none of theirs alone (W4-101).
      const several = this.servers(leads);
      if (several.length > 1) return this.sharedHost(several);
      if (leads[0] !== undefined) return { record: leads[0], why: "job" };
    }
    /*
     * 4. Its POSIX session: the agent's when the session's leader is the agent's
     * by rules 2 and 3 — a process that left its parent but not its session —
     * or when the leader was seen inside the agent's tree, while that leader
     * lives (W1A-07). The person's own terminal session never qualifies: its
     * leader is the person's shell, which no rule places.
     */
    const session = self.session;
    if (session > 0 && !chain.some((facts) => facts.pid === session)) {
      for (const record of this.agents.values()) {
        const start = record.sessions.get(session);
        if (start === undefined || this.sameProcess(record, self)) continue;
        const leader = await this.table.read(session);
        if (leader?.start === start && leader.session === session) return { record, why: "session" };
        record.sessions.delete(session);
      }
      const leaderChain = await ancestry(this.table, session);
      if (leaderChain[0]?.session === session) {
        const byLeader = await this.upTheChain(leaderChain, 0);
        if (byLeader?.among !== undefined) return byLeader;
        if (byLeader !== undefined && !this.sameProcess(byLeader.record, self)) return { record: byLeader.record, why: "session" };
      }
    }
    return undefined;
  }

  /** A second identity in the same process — an HTTP server's next MCP session — is a sibling of the first, not something it started. */
  private sameProcess(record: AgentRecord, self: ProcessFacts): boolean {
    return record.server !== undefined && record.server.pid === self.pid && record.server.start === self.start;
  }

  /**
   * 2. A program the broker launched for it, and 3. the host of a live agent —
   * the host's own shell tool — anywhere up the chain. The nearest wins: a
   * host inside another host's tree is the agent its own server says it is.
   *
   * A host that runs several live agents — an IDE that started two Yam MCP
   * servers — lends its subtree to none of them (W4-101): which one its shell
   * tool acts for, the processes cannot say. It was the first the broker met
   * and found live, so one program's consecutive calls went to different
   * agents. It is an agent Yam cannot confirm instead, one for that host.
   */
  private async upTheChain(chain: readonly ProcessFacts[], hostFrom = 1): Promise<(Placed & { at: number }) | undefined> {
    const self = chain[0]!;
    let nearest: { record: AgentRecord; why: Why; at: number } | undefined;
    let tied: AgentRecord[] = [];
    for (const record of this.agents.values()) {
      if (this.sameProcess(record, self)) continue;
      let at = chain.findIndex((facts) => record.launched.has(identity(facts)));
      let why: Why = "launched";
      if (at < 0 && record.host !== undefined && (await this.live(record))) {
        const host = record.host;
        at = chain.findIndex((facts, index) => index >= hostFrom && facts.pid === host.pid && facts.start === host.start);
        why = "host";
      }
      if (at < 0) continue;
      if (nearest === undefined || at < nearest.at) {
        nearest = { record, why, at };
        tied = [record];
      } else if (at === nearest.at && why === "host" && nearest.why === "host") tied.push(record);
    }
    const several = this.servers(tied);
    if (nearest !== undefined && several.length > 1) return { ...this.sharedHost(several), at: nearest.at };
    return nearest;
  }

  /** Agents of distinct MCP servers: one server's second identity (an HTTP server's next session) is no other agent. */
  private servers(records: readonly AgentRecord[]): AgentRecord[] {
    const out: AgentRecord[] = [];
    for (const record of records) {
      if (!out.some((one) => one.server !== undefined && record.server !== undefined && one.server.pid === record.server.pid && one.server.start === record.server.start)) out.push(record);
    }
    return out;
  }

  /**
   * The agent Yam cannot confirm that a host running several agents' process
   * is (W4-101): one identity for that host, so a program's consecutive calls
   * are one agent's — its sessions its own — holding none of theirs.
   */
  private sharedHost(among: readonly AgentRecord[]): Placed {
    const host = among[0]!.host!;
    return { record: this.unconfirmedAgent(`host:${String(host.pid)}:${host.start}`), why: "shared", among };
  }

  /** What a refusal of a call from a host's process that Yam could not place under one of its agents adds (W4-101), by agent id. */
  private readonly cannotTell = new Map<string, string>();

  /** The sentence a refusal of this connection's call adds, when Yam could not tell which of a host's agents it came from (W4-101). */
  sharedHostSaid(connection: Connection): string | undefined {
    return connection.principal.kind === "agent" ? this.cannotTell.get(connection.principal.actingFor ?? connection.principal.id) : undefined;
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
      if (facts.session === facts.pid && facts.session > 0) record.sessions.set(facts.session, facts.start);
    }
    return record;
  }

  /**
   * An agent named by `YAM_PRINCIPAL` that no process rule confirms: an agent,
   * never a person, under an identity of its own derived from the value — so a
   * program that carries it keeps one name across its commands — and never
   * the identity it names (W1A-06).
   */
  private unconfirmedAgent(named: string): AgentRecord {
    const id = `u_${createHash("sha256").update(named).digest("base64url").slice(0, 16)}`;
    const principal: Principal = {
      id,
      kind: "agent",
      label: "an agent Yam cannot confirm",
      transport: "cli",
    };
    return {
      principal,
      holder: this.uniqueHolder(`an unconfirmed agent${AGENT_SUFFIX}`, id),
      launch: {},
      grants: [],
      launched: new Set(),
      since: new Date().toISOString(),
      sessions: new Map(),
      live: false,
    };
  }

  private reason(why: Why, agent: AgentRecord, among: readonly AgentRecord[] = []): string {
    switch (why) {
      case "shared":
        return `a process of a host that runs several agents (${among.map((one) => one.holder).join(", ")}), which Yam cannot tell apart`;
      case "launched":
        return "a program Yam launched for the agent";
      case "host":
        return `a process the agent's host (${basename(agent.principal.host?.executable ?? "its host")}) started`;
      case "job":
        return `a process in the job of the agent's host (${basename(agent.principal.host?.executable ?? "its host")})`;
      case "session":
        return "a session the agent created";
      case "unconfirmed":
        return "it carries an agent's variable that nothing else confirms";
    }
  }

  /**
   * The person channels (design §3.3). Answers why a connection is not a
   * person, or `undefined` when it is one.
   */
  private async personCheck(declared: HelloDeclaration, chain: readonly ProcessFacts[], verified: boolean): Promise<string | undefined> {
    if (declared.kind !== "person") return "it did not say it was the person";
    if (!verified) return "the broker could not verify which process it is";
    const self = chain[0];
    if (self === undefined) return "the broker could not read the process";
    if (chain.slice(1).some((facts) => facts.pid === this.brokerPid)) return "the broker started it";
    if (declared.channel === "app") {
      /*
       * By the executable the OS says the parent runs, and the files a real
       * build has beside it (W1A-02). This was the parent's name matched
       * against `yam|electron` — on macOS `argv[0]`, which `exec -a` sets —
       * and it did not know the test build, "Yam Test".
       */
      const parent = chain[1];
      if (parent === undefined) return "it was not started by the Yam app";
      if (parent.cannot?.executable !== undefined) return `it was not started by the Yam app: ${parent.cannot.executable}`;
      if (!(await this.isYamApp(parent.executable))) return "it was not started by the Yam app";
      return undefined;
    }
    // A fact the table could not read is never assumed (W1A-01, W1A-04).
    if (self.cannot?.terminal !== undefined) return self.cannot.terminal;
    // Windows: the console, as Windows says it (design §3.3; CA-D03).
    if (self.windows !== undefined) return windowsTerminalCheck(chain);
    if (!self.stdinTerminal || !self.stdoutTerminal) return notATerminal(self.stdinTerminal, self.stdoutTerminal);
    if (self.terminal === 0) return "it has no controlling terminal";
    if (self.group !== self.foreground) return "it is not in the foreground of its terminal";
    // A terminal in a remote login is not the person (design §3.3, W5-1027).
    return await remoteLoginCheck(chain, this.table);
  }
}

/**
 * What a program Yam cannot attribute is called (W4-108): *an unnamed
 * program*, the glossary's word (CA-X06), never the principal kind's name
 * ("Unattributed command line" was drawn on the mark, the chip, Access and
 * `yam access watch`). How it reached Yam and its pid follow, after " · ",
 * where a view that has no room drops them, as the mark does.
 */
export function unnamedProgram(transport: Principal["transport"], pid?: number): string {
  const how = { cli: "command line", stdio: "MCP over standard input", http: "MCP over HTTP", service: "Yam's service" }[transport];
  return `An unnamed program · ${how}${pid === undefined ? "" : ` · pid ${pid}`}`;
}
