import { randomUUID } from "node:crypto";
import type { AgentSurface } from "@svatah/yam-surface";

export type SessionStatus = "connecting" | "ready" | "busy" | "disconnected" | "closed";
export type SessionMode = "launch" | "attach";

/**
 * Who opened a session (PA-15, computer-control design §3.5; CA-F05). An agent
 * acts on the sessions it opened and the ones a person shared with it; the id
 * is the agent's principal — what an attributed shell acts for — so a command
 * line the agent runs reaches the sessions its MCP server opened.
 */
export interface SessionOwner {
  readonly id: string;
  readonly kind: "person" | "agent" | "unattributed";
  readonly label: string;
}

/**
 * How long a session may live (PA-17): idle since its last operation, and in
 * all. A target's hold has a limit of its own, in the coordination store.
 */
export interface SessionLimits {
  readonly idleMs?: number;
  readonly maxMs?: number;
  /** The clock, so a test can drive a limit past without waiting for it. */
  readonly now?: () => number;
}

/** Thirty minutes idle, as the store always said and nothing enforced; eight hours in all. */
export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const SESSION_MAX_MS = 8 * 60 * 60 * 1000;

export interface SessionEntry {
  sessionId: string;
  surface: AgentSurface;
  adapter: string;
  status: SessionStatus;
  mode: SessionMode;
  targetId?: string;
  owner?: SessionOwner;
  /**
   * What the session was opened on, as the caller named it: a page's address,
   * an application's name, a joined browser's endpoint (CA-X03). A list of
   * sessions could name each only by its id and its adapter.
   */
  label?: string;
  createdAt: string;
  lastActivity: string;
  ttlMs?: number;
}

export interface SessionStore {
  create(
    surface: AgentSurface,
    adapter: string,
    options?: { mode?: SessionMode; ttlMs?: number; targetId?: string; owner?: SessionOwner; label?: string },
  ): string;
  get(sessionId: string): SessionEntry | undefined;
  touch(sessionId: string): void;
  list(): Array<{
    sessionId: string;
    adapter: string;
    kind: string;
    status: SessionStatus;
    mode: SessionMode;
    targetId?: string;
    owner?: SessionOwner;
    label?: string;
    createdAt: string;
    lastActivity: string;
  }>;
  remove(sessionId: string): void;
  /**
   * What a session's status is now (YB-03): it was `ready` from the create on,
   * so a list said `ready` of a session whose application had gone.
   */
  setStatus(sessionId: string, status: SessionStatus): void;
  closeAll(): Promise<void>;
  /** Close and forget every session past its idle or absolute limit; answers their ids. */
  expireSessions(): Promise<string[]>;
  /**
   * The key a session's hold and lease are kept under (PA-15): its target when
   * it is on one that other sessions can share — a running application, a
   * browser joined by its endpoint — so two sessions on one application
   * contend as one target; otherwise the session itself.
   */
  targetKeyOf(sessionId: string): string;
}

export function createSessionStore(limits: SessionLimits = {}): SessionStore {
  const sessions = new Map<string, SessionEntry>();
  const now = limits.now ?? Date.now;
  const idleMs = limits.idleMs ?? SESSION_IDLE_MS;
  const maxMs = limits.maxMs ?? SESSION_MAX_MS;

  return {
    create(
      surface: AgentSurface,
      adapter: string,
      options?: { mode?: SessionMode; ttlMs?: number; targetId?: string; owner?: SessionOwner; label?: string },
    ): string {
      const sessionId = `s_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const at = new Date(now()).toISOString();
      sessions.set(sessionId, {
        sessionId,
        surface,
        adapter,
        status: "ready",
        mode: options?.mode ?? "launch",
        ...(options?.targetId === undefined ? {} : { targetId: options.targetId }),
        ...(options?.owner === undefined ? {} : { owner: options.owner }),
        ...(options?.label === undefined ? {} : { label: options.label }),
        createdAt: at,
        lastActivity: at,
        ttlMs: options?.ttlMs ?? idleMs,
      });
      return sessionId;
    },

    get(sessionId: string): SessionEntry | undefined {
      return sessions.get(sessionId);
    },

    touch(sessionId: string): void {
      const entry = sessions.get(sessionId);
      if (entry) entry.lastActivity = new Date(now()).toISOString();
    },

    list() {
      return [...sessions.values()].map((e) => ({
        sessionId: e.sessionId,
        adapter: e.adapter,
        kind: e.surface.kind,
        status: e.status,
        mode: e.mode,
        targetId: e.targetId,
        ...(e.owner === undefined ? {} : { owner: e.owner }),
        ...(e.label === undefined ? {} : { label: e.label }),
        createdAt: e.createdAt,
        lastActivity: e.lastActivity,
      }));
    },

    remove(sessionId: string): void {
      sessions.delete(sessionId);
    },

    setStatus(sessionId: string, status: SessionStatus): void {
      const entry = sessions.get(sessionId);
      if (entry) entry.status = status;
    },

    /*
     * Close every session's surface, and let the adapter decide what closing
     * one means (T00, SF-05).
     *
     * This used to close only the sessions whose mode was `launch`, on the
     * reasoning that an attached application is the user's and must not be
     * quit. The reasoning is right and the place was wrong: the adapter already
     * makes that distinction — an attached browser is *disconnected from*, not
     * closed — and skipping the entry here leaks whatever the session was
     * holding instead. It did not show while `connect` recorded every session
     * as `launch` whatever it had done, which is the defect beside this one.
     */
    async closeAll(): Promise<void> {
      const entries = [...sessions.values()];
      sessions.clear();
      await Promise.allSettled(entries.map((e) => e.surface.close()));
    },

    /*
     * PA-17: "today's 30-minute TTL has no caller". The broker now calls this
     * on a timer, and an absolute limit stands beside the idle one, so a
     * session kept busy is still closed in the end.
     */
    async expireSessions(): Promise<string[]> {
      const at = now();
      const expired: string[] = [];
      for (const [id, entry] of sessions) {
        const idle = entry.ttlMs !== undefined && at - new Date(entry.lastActivity).getTime() >= entry.ttlMs;
        const old = at - new Date(entry.createdAt).getTime() >= maxMs;
        if (idle || old) {
          expired.push(id);
          sessions.delete(id);
          // The same rule as `closeAll`: close it, and let the adapter decide
          // whether closing means quitting a target Yam started or letting go
          // of one it only attached to.
          await entry.surface.close().catch(() => {});
        }
      }
      return expired;
    },

    targetKeyOf(sessionId: string): string {
      const target = sessions.get(sessionId)?.targetId;
      return target === undefined ? `${sessionId}:target` : `target:${target}`;
    },
  };
}

/**
 * What a session is attached to, when two sessions can be on the same thing
 * (SF-13).
 *
 * A running browser joined by its endpoint, or a running application driven by
 * its name, is one target however many sessions are opened on it; a URL, and a
 * terminal's program, start a new one each time. `undefined` for those.
 */
export function targetIdFor(input: { adapter?: string; app?: string; attach?: string; display?: string }): string | undefined {
  /*
   * Normalised, so one target has one id: `http://localhost:9222`,
   * `http://127.0.0.1:9222/` and `ws://[::1]:9222/devtools/browser/x` are the
   * same browser, and `Safari` and `safari` the same application — process
   * names are looked up without regard to case. Compared raw, each spelling was
   * a way to open an unheld session on a target somebody held.
   */
  if (input.attach !== undefined) return `attach:${endpointOf(input.attach)}`;
  /*
   * The whole screen (computer-control design §10.1): one hold covers a display
   * however many sessions name it. `primary` when a display session names none.
   * The display is the one the adapter answered for the call's name (W5-174),
   * so a Mac's `--display 1` and `--display primary` are one hold (W5-178).
   */
  if (input.display !== undefined || input.adapter === "display") return `display:${(input.display ?? "primary").trim().toLowerCase()}`;
  if (input.app !== undefined && input.adapter !== "process") return `app:${input.app.trim().toLowerCase()}`;
  return undefined;
}

function endpointOf(attach: string): string {
  try {
    const url = new URL(attach);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const loopback = host === "localhost" || host === "::1" || /^127\.\d+\.\d+\.\d+$/.test(host);
    const port = url.port !== "" ? url.port : url.protocol === "https:" || url.protocol === "wss:" ? "443" : "80";
    return `${loopback ? "loopback" : host}:${port}`;
  } catch {
    return attach.trim().toLowerCase();
  }
}
