/**
 * The audit (PA-13, computer-control design §9; CA-F08).
 *
 * Every access decision, every operation an agent or an unattributed client
 * makes — reads included — every change a person makes, and every request,
 * answer, stop and resume, appended to a log that outlives the broker: one
 * JSON line per entry in `<state>/audit/YYYY-MM-DD.jsonl`, owner-only.
 *
 * Each entry is hash-chained to the one before it — `hash = sha256(prev ‖
 * canonical(entry))`, the first of a day chaining to the last of the day
 * before — and the latest hash is also kept apart, in `<state>/audit/head`.
 * So `yam access log --verify` finds an entry that was edited, removed or
 * moved, and a tail that was cut off. It cannot find a chain and a head
 * rewritten together by a program running as the user, and says so: that is
 * the threat model's own residual (§17, T8).
 *
 * What it does not keep: typed text and printable keys, which are recorded as
 * their length — a secret typed key by key would otherwise be recorded one key
 * at a time — unless the person turns on `auditTypedText`, and then never for a
 * declared secret. Retention is bounded, by age and by size, and a file it
 * removes leaves a `retention-cut` entry naming the hash it cut from.
 */
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isPrintableKey } from "./redaction.js";

/** Where the chain starts: before the first entry there is nothing to hash. */
export const GENESIS = `sha256:${"0".repeat(64)}`;
export const AUDIT_RETENTION_DAYS = 30;
export const AUDIT_MAX_BYTES = 100 * 1024 * 1024;
/**
 * The longest string, and the longest list, one entry keeps (W1B-07): enough
 * to say what was done and to what, and not enough for a caller to fill the
 * log — and so have the size limit remove every earlier day — in a few calls.
 */
export const AUDIT_STRING_CAP = 512;
export const AUDIT_LIST_CAP = 64;

/** What an entry keeps of a value a caller chose: every string and list cut to its cap, and says so. */
function capped(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > AUDIT_STRING_CAP ? `${value.slice(0, AUDIT_STRING_CAP)}… (${String(value.length)} characters)` : value;
  }
  if (Array.isArray(value)) {
    const kept = value.slice(0, AUDIT_LIST_CAP).map(capped);
    return value.length > AUDIT_LIST_CAP ? [...kept, `… (${String(value.length)} in all)`] : kept;
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, one]) => [key, capped(one)]));
  }
  return value;
}

export type AuditKind = "decision" | "operation" | "access" | "retention-cut";

export interface AuditEntry {
  readonly seq: number;
  readonly at: string;
  readonly prev: string;
  readonly hash: string;
  readonly kind: AuditKind;
  readonly principal?: { readonly id: string; readonly kind: string; readonly label: string; readonly verified?: boolean; readonly actingFor?: string };
  readonly decision?: Record<string, unknown>;
  readonly operation?: Record<string, unknown>;
  readonly outcome?: string;
  readonly detail?: Record<string, unknown>;
}

export type AuditInput = Omit<AuditEntry, "seq" | "at" | "prev" | "hash">;

/** Keys in order at every depth, so one entry has one hash wherever it is written. */
function canonical(value: unknown): string {
  const sort = (one: unknown): unknown =>
    Array.isArray(one)
      ? one.map(sort)
      : one !== null && typeof one === "object"
        ? Object.fromEntries(Object.keys(one as object).sort().map((key) => [key, sort((one as Record<string, unknown>)[key])]))
        : one;
  return JSON.stringify(sort(value));
}

export function hashOf(prev: string, entry: Omit<AuditEntry, "hash">): string {
  return `sha256:${createHash("sha256").update(prev).update(canonical(entry)).digest("hex")}`;
}

/**
 * What an operation's arguments may say in the audit (design §9): what was
 * done and to what, never what was typed. `type`, `fill` and anything carrying
 * a `value` or `text` keep its length; a printable key keeps its length; a
 * named key or a chord keeps its name. With `typedText` on, typed text is kept
 * — except a declared secret.
 */
export function auditArgs(operation: string, args: Record<string, unknown>, options: { typedText?: boolean } = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const secrets = Array.isArray(args["secrets"]) ? (args["secrets"] as unknown[]).filter((one): one is string => typeof one === "string") : [];
  const typed = (text: string): Record<string, unknown> =>
    options.typedText === true && !secrets.some((secret) => secret !== "" && text.includes(secret)) ? { text, length: [...text].length } : { length: [...text].length, secret: secrets.length > 0 };
  // A declared secret is kept nowhere, wherever the caller put it — a URL, a reference (W1B-12).
  const scrub = (value: unknown): unknown =>
    typeof value === "string" ? secrets.reduce((text, secret) => (secret === "" ? text : text.split(secret).join("[secret]")), value) : value;
  for (const key of ["session", "action", "ref", "ref2", "adapter", "app", "url", "attach", "kind", "what", "predicate", "subject"]) {
    if (args[key] !== undefined && typeof args[key] !== "object") out[key] = scrub(args[key]);
  }
  const inner = (args["args"] ?? {}) as Record<string, unknown>;
  if (typeof inner["url"] === "string") out["url"] = scrub(inner["url"]);
  for (const key of ["value", "text"]) {
    if (typeof inner[key] === "string") out["typed"] = typed(inner[key] as string);
  }
  /*
   * A key that types a character is one character long, whatever its name;
   * in a call that declares secrets it is never kept as text, typed text on
   * or not — one key matches no secret, so a secret pressed key by key was
   * kept a key at a time (W1B-12).
   */
  const pressed = inner["key"];
  if (typeof pressed === "string") {
    out["key"] = isPrintableKey(pressed)
      ? { printable: true, length: 1, secret: secrets.length > 0, ...(options.typedText === true && secrets.length === 0 ? { text: pressed } : {}) }
      : scrub(pressed);
  }
  if (operation === "connect" && typeof args["launch"] === "object" && args["launch"] !== null) {
    const launch = args["launch"] as { path?: unknown; args?: unknown };
    if (typeof launch.path === "string") out["program"] = launch.path;
  }
  return out;
}

export interface AuditOptions {
  readonly stateDir: string;
  readonly now?: () => number;
  /** Keep this many days of files; 30 by default. */
  readonly retentionDays?: number;
  /** Keep at most this many bytes of files; 100 MB by default. */
  readonly maxBytes?: number;
}

export interface VerifyProblem {
  readonly kind: "edited" | "removed" | "reordered" | "truncated" | "unreadable";
  readonly where: string;
  readonly sentence: string;
}

/** One line as an entry, or `undefined` when it is not one: not JSON, cut short, or JSON that is no entry. */
function entryOf(line: string): AuditEntry | undefined {
  try {
    const parsed = JSON.parse(line) as unknown;
    if (parsed === null || typeof parsed !== "object") return undefined;
    const entry = parsed as Partial<AuditEntry>;
    return typeof entry.seq === "number" && typeof entry.hash === "string" && typeof entry.prev === "string" ? (entry as AuditEntry) : undefined;
  } catch {
    return undefined;
  }
}

export class AuditLog {
  readonly dir: string;
  private readonly now: () => number;
  private readonly retentionDays: number;
  private readonly maxBytes: number;
  private last: { seq: number; hash: string } | undefined;

  constructor(options: AuditOptions) {
    this.dir = join(options.stateDir, "audit");
    this.now = options.now ?? Date.now;
    this.retentionDays = options.retentionDays ?? AUDIT_RETENTION_DAYS;
    this.maxBytes = options.maxBytes ?? AUDIT_MAX_BYTES;
  }

  private prepare(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(this.dir, 0o700);
  }

  /** The day files, oldest first: files, not whatever else carries a day's name (W1B-21). */
  files(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir, { withFileTypes: true })
      .filter((one) => one.isFile() && /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(one.name))
      .map((one) => one.name)
      .sort();
  }

  /** The head as written: the latest sequence number and hash; none when it cannot be read. */
  head(): { seq: number; hash: string } | undefined {
    const path = join(this.dir, "head");
    if (!existsSync(path)) return undefined;
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
    const [seq, hash] = text.trim().split(/\s+/);
    return seq === undefined || hash === undefined ? undefined : { seq: Number(seq), hash };
  }

  /** Where the chain is now: from the head, which a broker restart reads back. */
  private tip(): { seq: number; hash: string } {
    this.last ??= this.head() ?? { seq: 0, hash: GENESIS };
    return this.last;
  }

  /** Append one entry, chained to the last. */
  append(input: AuditInput): AuditEntry {
    this.prepare();
    const tip = this.tip();
    const at = new Date(this.now()).toISOString();
    const body: Omit<AuditEntry, "hash"> = { seq: tip.seq + 1, at, prev: tip.hash, ...(capped(input) as AuditInput) };
    const entry: AuditEntry = { ...body, hash: hashOf(tip.hash, body) };
    const file = join(this.dir, `${at.slice(0, 10)}.jsonl`);
    appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    if (process.platform !== "win32") chmodSync(file, 0o600);
    const head = join(this.dir, "head");
    const temporary = `${head}.${String(process.pid)}.tmp`;
    writeFileSync(temporary, `${String(entry.seq)} ${entry.hash}\n`, { mode: 0o600 });
    renameSync(temporary, head);
    this.last = { seq: entry.seq, hash: entry.hash };
    return entry;
  }

  /**
   * Every entry, oldest first, and what would not read: a file (`name`) or a
   * line (`name:line`). A file that cannot be read, or a line that is valid
   * JSON but no entry — a `null` — is named, never thrown (W1B-21).
   */
  read(): { entries: AuditEntry[]; unreadable: string[] } {
    const entries: AuditEntry[] = [];
    const unreadable: string[] = [];
    for (const name of this.files()) {
      let text: string;
      try {
        text = readFileSync(join(this.dir, name), "utf8");
      } catch {
        unreadable.push(name);
        continue;
      }
      text.split("\n").forEach((line, at) => {
        if (line.trim() === "") return;
        const entry = entryOf(line);
        if (entry === undefined) unreadable.push(`${name}:${String(at + 1)}`);
        else entries.push(entry);
      });
    }
    return { entries, unreadable };
  }

  /**
   * Walk the chain (`yam access log --verify`): each entry's hash recomputed,
   * each linked to the one before, the numbers in order, and the last equal to
   * the head kept apart. Names what is wrong, and where.
   */
  verify(): { ok: boolean; entries: number; problems: VerifyProblem[] } {
    const { entries, unreadable } = this.read();
    const problems: VerifyProblem[] = unreadable.map((where) => ({
      kind: "unreadable",
      where,
      sentence: where.includes(":") ? `The line at ${where} is not an entry.` : `The file ${where} cannot be read: its entries are not checked.`,
    }));
    const cuts = new Set(entries.filter((one) => one.kind === "retention-cut").map((one) => String(one.detail?.["cutFrom"] ?? "")));
    let previous: AuditEntry | undefined;
    for (const entry of entries) {
      const { hash, ...body } = entry;
      if (hashOf(entry.prev, body) !== hash) {
        problems.push({ kind: "edited", where: `seq ${String(entry.seq)}`, sentence: `Entry ${String(entry.seq)} was changed after it was written: its hash does not match what it says.` });
      }
      if (previous === undefined) {
        // The first entry kept: the start of the chain, or where retention cut it.
        if (entry.prev !== GENESIS && !cuts.has(entry.prev)) {
          problems.push({ kind: "removed", where: `seq ${String(entry.seq)}`, sentence: `The log starts at entry ${String(entry.seq)}, and nothing says why the entries before it are gone.` });
        }
      } else if (entry.seq <= previous.seq) {
        problems.push({ kind: "reordered", where: `seq ${String(entry.seq)}`, sentence: `Entry ${String(entry.seq)} comes after entry ${String(previous.seq)}: the entries were moved.` });
      } else if (entry.seq !== previous.seq + 1 || entry.prev !== previous.hash) {
        const gap = entry.seq - previous.seq - 1;
        problems.push(
          gap > 0
            ? { kind: "removed", where: `seq ${String(previous.seq + 1)}`, sentence: `${gap === 1 ? `Entry ${String(previous.seq + 1)} was` : `Entries ${String(previous.seq + 1)} to ${String(entry.seq - 1)} were`} removed.` }
            : { kind: "edited", where: `seq ${String(entry.seq)}`, sentence: `Entry ${String(entry.seq)} does not follow from entry ${String(previous.seq)}.` },
        );
      }
      if (previous === undefined || entry.seq > previous.seq) previous = entry;
    }
    const head = this.head();
    /*
     * The end is checked against the head kept apart; a log that has entries
     * and no head cannot be checked, and deleting the head along with the end
     * read as intact (W1B-08).
     */
    if (head === undefined && entries.length > 0) {
      problems.push({
        kind: "truncated",
        where: `seq ${String(previous?.seq ?? 0)}`,
        sentence: `The log ends at entry ${String(previous?.seq ?? 0)}, and the record of its last entry kept beside it is gone, so whether the end was cut off cannot be told.`,
      });
    }
    if (head !== undefined && (previous === undefined || previous.seq !== head.seq || previous.hash !== head.hash)) {
      problems.push({
        kind: "truncated",
        where: `seq ${String(previous?.seq ?? 0)}`,
        sentence: `The log ends at entry ${String(previous?.seq ?? 0)}, but entry ${String(head.seq)} was written: the end of the log was cut off.`,
      });
    }
    return { ok: problems.length === 0, entries: entries.length, problems };
  }

  /**
   * Remove what is past the person's limits (design §9): files older than the
   * retention, then the oldest until the rest fit the size. Each removal
   * leaves a `retention-cut` entry naming the hash the chain is cut from, so
   * a verifier knows the start of the log is missing on purpose.
   */
  prune(): string[] {
    const removed: string[] = [];
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const oldest = new Date(this.now() - this.retentionDays * 86_400_000).toISOString().slice(0, 10);
    const sizeOf = (name: string): number => statSync(join(this.dir, name)).size;
    let files = this.files();
    let total = files.reduce((sum, name) => sum + sizeOf(name), 0);
    while (files.length > 1) {
      const name = files[0]!;
      if (name.slice(0, 10) >= oldest && total <= this.maxBytes) break;
      if (name.slice(0, 10) === today) break;
      /*
       * The last entry the file holds whole: a line a crash cut short is not
       * one (W1B-10), and reading it threw inside the broker's sweep.
       */
      let lines: string[] = [];
      try {
        lines = readFileSync(join(this.dir, name), "utf8").trim().split("\n");
      } catch {
        // Unreadable: it is cut all the same, and the cut says so.
      }
      let lastOfFile: AuditEntry | undefined;
      // Cut short, or not an entry at all (a `null`): the line before it is the last whole one.
      for (let at = lines.length - 1; at >= 0 && lastOfFile === undefined; at -= 1) lastOfFile = entryOf(lines[at]!);
      total -= sizeOf(name);
      rmSync(join(this.dir, name), { force: true });
      removed.push(name);
      files = files.slice(1);
      this.append({
        kind: "retention-cut",
        detail: { file: name, ...(lastOfFile === undefined ? { unreadable: true } : { cutFrom: lastOfFile.hash, through: lastOfFile.seq }) },
      });
    }
    return removed;
  }
}
