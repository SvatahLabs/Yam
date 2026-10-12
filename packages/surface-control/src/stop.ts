/**
 * Stop (PA-08, computer-control design §8; CA-F07).
 *
 * One action stops every agent, or one. Every trigger — `yam stop`, `yam
 * access watch`'s `^x`, the app, `SIGUSR2` to the broker — writes the stop
 * state to disk *itself*, signals every driver helper directly, and only then
 * tells the broker; so a broker that is busy, or stuck, cannot delay a stop:
 * the decision point reads this file on every call, and a call it admits after
 * the file is written is refused `ACCESS_STOPPED`.
 *
 * The state is a global flag and a set of stopped agents, so a narrower stop
 * never replaces a wider one. It survives a restart, because it is a file. A
 * stop file that exists and cannot be read means **stopped** (PA-05). Anyone
 * may stop, because a stop only lowers access; only a person resumes.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readPlainFile } from "./plain-file.js";
import { processTableFor, type ProcessTable } from "./process-table.js";

export const STOP_SCHEMA_VERSION = 1;

export interface StopState {
  readonly global: boolean;
  readonly agents: readonly string[];
  /** Who stopped it, as the person would read it. */
  readonly by?: string;
  readonly at?: string;
  /** Set when the file could not be read: that is a stop, and this says why. */
  readonly unreadable?: string;
  /**
   * The configuration of each agent stopped by its id, which a broker knows
   * only while the agent is connected: so resuming the agent after a restart
   * resumes its configuration too (W1B-25).
   */
  readonly configurations?: Readonly<Record<string, string>>;
}

export const NOT_STOPPED: StopState = { global: false, agents: [] };

export function stopPath(stateDir: string): string {
  return join(stateDir, "access", "stop.json");
}

/** The helper registry (design §6): one file per live driver helper, so a stop can reach it without the broker. */
export function helpersDir(stateDir: string): string {
  return join(stateDir, "helpers");
}

/**
 * The stop state as it is on disk. No file is not stopped; a file that cannot
 * be read — another account's, readable by others, or not one this build
 * understands — is stopped, for everyone.
 *
 * So is one that is not a plain file, which is never opened (W2U-38): every
 * stop reads this before it widens it, and a named pipe here held the stop
 * until something opened the pipe to write.
 */
export function readStop(stateDir: string): StopState {
  const path = stopPath(stateDir);
  if (!existsSync(path)) return NOT_STOPPED;
  try {
    if (process.platform !== "win32") {
      const stat = statSync(path);
      if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
        return { global: true, agents: [], unreadable: `${path} belongs to another account` };
      }
      if ((stat.mode & 0o077) !== 0) {
        return { global: true, agents: [], unreadable: `${path} can be read or changed by other accounts` };
      }
    }
    const parsed = JSON.parse(readPlainFile(path)) as Partial<StopState> & { schemaVersion?: unknown };
    if (parsed.schemaVersion !== STOP_SCHEMA_VERSION || typeof parsed.global !== "boolean" || !Array.isArray(parsed.agents)) {
      return { global: true, agents: [], unreadable: `${path} is not a stop this build understands` };
    }
    const configurations =
      parsed.configurations !== null && typeof parsed.configurations === "object"
        ? Object.fromEntries(Object.entries(parsed.configurations).filter((pair): pair is [string, string] => typeof pair[1] === "string"))
        : {};
    return {
      global: parsed.global,
      agents: parsed.agents.filter((one): one is string => typeof one === "string"),
      ...(typeof parsed.by === "string" ? { by: parsed.by } : {}),
      ...(typeof parsed.at === "string" ? { at: parsed.at } : {}),
      ...(Object.keys(configurations).length === 0 ? {} : { configurations }),
    };
  } catch (error) {
    return { global: true, agents: [], unreadable: `${path} could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Whether a principal is stopped by this state: everyone, its connection, or
 * its configuration. A stop of one agent names both, because a connection id
 * is new at every introduction (W1B-05).
 */
export function isStopped(state: StopState, agent: string | undefined, configuration?: string): boolean {
  return (
    state.global ||
    (agent !== undefined && state.agents.includes(agent)) ||
    (configuration !== undefined && state.agents.includes(configuration))
  );
}

function write(stateDir: string, state: StopState | undefined): void {
  const path = stopPath(stateDir);
  const dir = join(stateDir, "access");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  if (state === undefined) {
    rmSync(path, { force: true });
    return;
  }
  const temporary = `${path}.${String(process.pid)}.${String(Date.now())}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ schemaVersion: STOP_SCHEMA_VERSION, ...state })}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}

/**
 * Stop everyone, or one agent, on disk now. Widens what is there and never
 * narrows it: a stop of one agent leaves a global stop global.
 */
export function writeStop(
  stateDir: string,
  input: { readonly agent?: string; readonly configuration?: string; readonly by: string; readonly now?: number },
): StopState {
  const was = readStop(stateDir);
  const global = was.global || input.agent === undefined;
  const named = input.agent === undefined ? [] : [input.agent, ...(input.configuration === undefined ? [] : [input.configuration])];
  const agents = [...was.agents, ...named.filter((one) => !was.agents.includes(one))];
  const configurations = {
    ...was.configurations,
    ...(input.agent === undefined || input.configuration === undefined ? {} : { [input.agent]: input.configuration }),
  };
  const state: StopState = {
    global,
    agents,
    by: input.by,
    at: new Date(input.now ?? Date.now()).toISOString(),
    ...(Object.keys(configurations).length === 0 ? {} : { configurations }),
  };
  write(stateDir, state);
  return state;
}

/** Resume everyone, or one agent. A person's to do; the caller has checked. */
export function writeResume(stateDir: string, input: { readonly agent?: string }): StopState {
  if (input.agent === undefined) {
    write(stateDir, undefined);
    return NOT_STOPPED;
  }
  const was = readStop(stateDir);
  /*
   * The agent, the configuration it was stopped with, and — resuming a
   * configuration — every agent stopped with it (W1B-25).
   */
  const known = was.configurations ?? {};
  const going = new Set([input.agent, ...(known[input.agent] === undefined ? [] : [known[input.agent]!])]);
  for (const [agent, configuration] of Object.entries(known)) if (configuration === input.agent) going.add(agent);
  const agents = was.agents.filter((one) => !going.has(one));
  const configurations = Object.fromEntries(Object.entries(known).filter(([agent]) => !going.has(agent)));
  const { configurations: _gone, ...rest } = was;
  const state: StopState = { ...rest, agents, ...(Object.keys(configurations).length === 0 ? {} : { configurations }) };
  write(stateDir, !state.global && agents.length === 0 ? undefined : state);
  return readStop(stateDir);
}

/** A live driver helper, as it registers itself (design §6, §8). */
export interface HelperRecord {
  readonly pid: number;
  readonly kind: string;
  readonly startedAt: string;
  /**
   * When its process started, as the process table reads it (`processStart`):
   * with the pid, what tells the helper from a process given the same pid
   * after it is gone (W2U-64). A record without it is never signalled.
   */
  readonly start?: string;
}

/** Register a helper so a stop reaches it without the broker; answers how to remove the record. */
export function registerHelper(stateDir: string, record: HelperRecord): () => void {
  const dir = helpersDir(stateDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const path = join(dir, `${String(record.pid)}.json`);
  writeFileSync(path, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  return () => rmSync(path, { force: true });
}

/**
 * When a process started, as the process table reads it — what a helper's
 * record carries (W2U-64); nothing for a process that is gone, or that the
 * table cannot read.
 */
export async function processStart(pid: number, table: ProcessTable = processTableFor()): Promise<string | undefined> {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    return (await table.read(pid))?.start;
  } catch {
    return undefined;
  }
}

/**
 * Signal every registered helper, directly (design §8): `SIGUSR2`, which a
 * helper takes as "release everything you hold and stop". A record whose
 * process is gone is removed. Answers the helpers signalled. Windows has no
 * signals; its helpers (CA-D03) will read the stop file instead.
 *
 * A record that is not a plain file is no helper's, and is removed without
 * being opened (W2U-38): a named pipe here held the stop at its first state,
 * before it had reached any other.
 *
 * And a process is signalled only while it is the helper its record names —
 * the pid, and a start the process table still reads for it (W2U-64). A
 * record was removed only when `kill` failed, so one a helper left when it
 * was killed, or exited without removing it, named a pid the system gives to
 * the next process that comes along: a stop sent that process `SIGUSR2`,
 * which ends a process that does not take it. A record whose pid now starts
 * elsewhere, or that says no start, or names no single process — `0` and
 * `-1` are a process group and every process of the account — is removed,
 * and nothing is signalled for it. Every record is read before the first
 * process is looked up, so what a stop reads it reads at once.
 *
 * It never fails: the broker signals without waiting for the answer, and a
 * failure nobody waits for would end the broker.
 */
export async function signalHelpers(stateDir: string, table: ProcessTable = processTableFor()): Promise<number[]> {
  const dir = helpersDir(stateDir);
  if (process.platform === "win32" || !existsSync(dir)) return [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    // Not a directory: it names no helper.
    return [];
  }
  const remove = (path: string): void => {
    try {
      rmSync(path, { force: true });
    } catch {
      // Not a file: no helper's, and nothing a stop removes.
    }
  };
  const signalled: number[] = [];
  await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        const path = join(dir, name);
        let record: Partial<HelperRecord> | null;
        try {
          record = JSON.parse(readPlainFile(path)) as Partial<HelperRecord> | null;
        } catch {
          remove(path);
          return;
        }
        const pid = record?.pid;
        const start = record?.start;
        if (typeof pid !== "number" || typeof start !== "string" || (await processStart(pid, table)) !== start) {
          remove(path);
          return;
        }
        try {
          process.kill(pid, "SIGUSR2");
          signalled.push(pid);
        } catch {
          remove(path);
        }
      }),
  );
  return signalled;
}
