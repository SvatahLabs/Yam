/**
 * Person views and the broker's event stream (PA-07, PA-11, computer-control
 * design §7.1, §16.4; CA-F06, CA-F09).
 *
 * A person view — the app, the cockpit, `yam access watch` — is a stream of
 * the broker's access events held open by a connection the broker judged a
 * person (design §3.3). While one is open, asking a person is possible and an
 * agent's call waits for the answer; when the last one closes, `ask` is a
 * refusal with a sentence to pass on. The stream is the registration: the
 * broker knows the moment it ends, which a heartbeat file could only guess.
 *
 * The stream is for person channels only. An agent learns about itself
 * through `access_status`; it never sees another agent's requests, or yours.
 */
import type { ServerResponse } from "node:http";
import type { DisplayPresence } from "@svatah/yam-surface";

/** The kinds of event the broker's stream carries (design §16.4). */
export const ACCESS_EVENT_KINDS = [
  "access.requested",
  "access.decided",
  "access.revoked",
  "access.stopped",
  "access.resumed",
  /** A configuration a person confirmed (D10), with who may drive Yam now (W3B-43). */
  "access.confirmed",
  /** An agent refused the window where a person answers Yam, and the stretch of tries it is one of (W5-203). */
  "access.view-refused",
  /** The first time an agent reaches a web host, this broker run (YB-60, Yam 0.2.5): shown in Recent, though nobody was asked. */
  "access.web-reached",
  "access.app-used",
  "access.program-started",
  "agent.connected",
  "agent.left",
  "control.changed",
  /** Input admitted and about to be sent (CA-D05): what the mark on the screen is shown from. */
  "input.starting",
  "input.dispatched",
  "screenshot.taken",
  /** A live clip is about to be taken, which waits for the app's sign on the screen; and it is over (live view). */
  "live.starting",
  "live.ended",
  /** What a helper held may still be down: nothing could let go of it (computer-control design §8). */
  "display.held",
  /** Whether a person's hand can be told apart on a screen session, and a pause for one as it starts and ends (CC-16; CA-D04). */
  "display.person",
] as const;
export type AccessEventKind = (typeof ACCESS_EVENT_KINDS)[number] | "access.snapshot";

/**
 * A screen session's person, as a view reads it (CC-16; CA-D04): whether
 * their keyboard and mouse can be told from Yam's here and, where not, why;
 * and while agent input waits for them, until when. Times as the rest of the
 * stream gives them.
 */
export function presenceRow(session: string, presence: DisplayPresence): Record<string, unknown> {
  return {
    session,
    detectable: presence.detectable,
    ...(presence.reason === undefined ? {} : { reason: presence.reason }),
    ...(presence.lastAt === undefined ? {} : { lastAt: new Date(presence.lastAt).toISOString() }),
    ...(presence.pausedUntil === undefined ? {} : { pausedUntil: new Date(presence.pausedUntil).toISOString() }),
    // A pause for another program's input, and where that cannot be told here (W4-51).
    ...(presence.by === undefined ? {} : { by: presence.by }),
    ...(presence.programsReason === undefined ? {} : { programsReason: presence.programsReason }),
  };
}

/**
 * How far apart an agent's tries at the window where a person answers Yam
 * may be and still be one stretch (W5-203): a minute. A try within it of the
 * last adds to the stretch's count; one after it starts a stretch of its own,
 * which the views say again. An agent that retries in a loop is one line, and
 * one that comes back later is said again.
 */
export const VIEW_REFUSED_HOLD_MS = 60_000;

/** How often a person view's stream says it is still there (W3A-85). */
export const VIEW_HEARTBEAT_MS = 10_000;

export interface PersonView {
  readonly id: number;
  /** Which person channel holds it: what the Access screen counts (design §16.1). */
  readonly channel: "app" | "terminal";
  /** Which view it is: the app, the cockpit, or `yam access watch` (design §16.1's `views`). */
  readonly kind: "app" | "cockpit" | "watch";
  readonly since: string;
  /** The process that holds it, when the broker read one: the terminal it runs in is no agent's to reach (§10.2). */
  readonly pid?: number;
}

export class PersonViews {
  private readonly streams = new Map<ServerResponse, PersonView>();
  /** What hears every event as it is told, with views live or not (W5-708): a call waiting inside itself, woken by what the person says. */
  private readonly hearers = new Set<(kind: AccessEventKind) => void>();
  private next = 1;
  private readonly heartbeat: ReturnType<typeof setInterval>;

  constructor() {
    /*
     * A comment line every few seconds, so a proxy or a sleeping laptop
     * notices a stream that died — and a view notices a broker that hangs
     * with its stream open: a busy broker's loop writes no heartbeat, and
     * `yam access watch` says a copy that sent nothing past its silence has
     * stopped answering (W3A-85).
     */
    this.heartbeat = setInterval(() => {
      for (const stream of this.streams.keys()) stream.write(": still here\n\n");
    }, VIEW_HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  /** Open a stream to a person; answers its view. */
  open(response: ServerResponse, channel: "app" | "terminal", first: Record<string, unknown>, kind?: "cockpit" | "watch", pid?: number): PersonView {
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    const view: PersonView = { id: this.next++, channel, kind: channel === "app" ? "app" : (kind ?? "watch"), since: new Date().toISOString(), ...(pid === undefined ? {} : { pid }) };
    this.streams.set(response, view);
    response.on("close", () => this.streams.delete(response));
    this.write(response, "access.snapshot", first);
    return view;
  }

  /** How many person views are live. */
  live(): number {
    return this.streams.size;
  }

  list(): PersonView[] {
    return [...this.streams.values()];
  }

  /** The live views by kind (design §16.1). */
  counts(): { app: boolean; cockpit: number; watch: number } {
    const views = this.list();
    return {
      app: views.some((one) => one.kind === "app"),
      cockpit: views.filter((one) => one.kind === "cockpit").length,
      watch: views.filter((one) => one.kind === "watch").length,
    };
  }

  /** Every live view sees it, at once — and so does what listens in the broker (`hear`). */
  broadcast(kind: AccessEventKind, data: Record<string, unknown>): void {
    for (const stream of this.streams.keys()) this.write(stream, kind, data);
    for (const hearer of [...this.hearers]) hearer(kind);
  }

  /** Hear each event's kind as it is broadcast, until the answer is called (W5-708). */
  hear(hearer: (kind: AccessEventKind) => void): () => void {
    this.hearers.add(hearer);
    return () => void this.hearers.delete(hearer);
  }

  private write(stream: ServerResponse, kind: AccessEventKind, data: Record<string, unknown>): void {
    stream.write(`event: ${kind}\ndata: ${JSON.stringify({ kind, at: new Date().toISOString(), ...data })}\n\n`);
  }

  /** End every stream, for a broker that is closing. */
  close(): void {
    clearInterval(this.heartbeat);
    for (const stream of this.streams.keys()) stream.end();
    this.streams.clear();
  }
}
