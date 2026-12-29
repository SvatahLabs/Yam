/**
 * A display helper process as its driver sees it (computer-control design §8,
 * §13): one child speaking JSON lines, shared by the X11 driver and the macOS
 * one, whose helpers speak the same protocol.
 *
 * - Requests carry an `id`, and the answer the same `id`; `hello` is id 0.
 * - Lines of the helper's own accord: `beat` every 250 ms while it works,
 *   `{"e": n}` as event n starts, `{"p": key, "n": name}` before a press and
 *   `{"r": key | "*"}` after a release — the mirror of what is down —,
 *   `{"d": button, "o": [x, y]}` where a button went down, and `{"event": …}`.
 * - A helper that says nothing for `watchdogMs` while a call waits is killed,
 *   and its owner is told it is gone with what its mirror holds.
 * - Until its hello the watchdog does not judge it: a helper that has not
 *   started holds nothing, and a busy machine can take longer than the
 *   watchdog just to start one. `HELPER_START_MS` bounds that wait instead.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * How long a helper may take to say its hello. Judged by the 2 s watchdog, a
 * helper was killed before it had said or done anything on a busy runner,
 * which took over 300 ms, and could take over 2 s, only to start the process
 * (CI run 48717517199, attempt 2). It holds nothing before its hello, so the
 * longer bound lets nothing stay down: it only ends a start that never comes.
 */
export const HELPER_START_MS = 30_000;

/** What a helper says first: whether it could start, and what it found. */
export interface HelperHello {
  readonly ok: boolean;
  readonly pid?: number;
  readonly start?: string;
  readonly message?: string;
  readonly [more: string]: unknown;
}

/** The helper stopped answering, or ended, with a call waiting. */
export class HelperGone extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HelperGone";
  }
}

interface Pending {
  readonly resolve: (answer: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
}

export class Helper {
  readonly pending = new Map<number, Pending>();
  /** What the helper has said it pressed and not yet released: "k<keycode>", "b<button>" (design §8). */
  readonly mirror = new Set<string>();
  /** What each of those is called, as the helper named it: "Shift_L", "button 1". */
  readonly names = new Map<string, string>();
  /** Where each button in the mirror went down, "b1" → [x, y]: where whoever lets go for it does (W3B-68's residual). */
  readonly origins = new Map<string, readonly [number, number]>();
  /** The event of the running batch the helper last said it started. */
  current = 0;
  /** Once it is gone holding something: whether the replacement let go of it (design §8), when that is known. */
  letGo: Promise<boolean> | undefined;
  private next = 1;
  lastHeard = Date.now();
  hello: HelperHello | undefined;
  exited = false;
  readonly events: Array<Record<string, unknown>> = [];
  onEvent: ((event: Record<string, unknown>) => void) | undefined;
  private readonly watch: NodeJS.Timeout;

  constructor(
    readonly child: ChildProcessWithoutNullStreams,
    private readonly watchdogMs: number,
    private readonly onGone: (helper: Helper) => void,
    private readonly startMs: number = HELPER_START_MS,
  ) {
    const started = Date.now();
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => this.heard(line));
    child.stderr.on("data", () => {
      this.lastHeard = Date.now();
    });
    child.on("exit", () => this.gone("The display helper ended."));
    // A program that never started has no pid and never exits; another error (a signal not delivered) says nothing of its life.
    child.on("error", (error) => {
      if (child.pid === undefined) this.gone(`The display helper did not start: ${error.message}`);
    });
    child.stdin.on("error", () => undefined);
    const judge = (): void => {
      if (this.exited || this.pending.size === 0) return;
      if (this.hello === undefined) {
        // Not started yet: nothing is held, so only a start that never comes is ended.
        if (Date.now() - started <= this.startMs) return;
        child.kill("SIGKILL");
        this.gone(`The display helper did not start: it had not said it was ready ${String(this.startMs)} ms after it was started, and was ended.`);
        return;
      }
      if (Date.now() - this.lastHeard <= this.watchdogMs) return;
      // Hung: ended, and a replacement lets go of what it held (design §8; W3A-01).
      child.kill("SIGKILL");
      // What became of what it held is said once the replacement has tried (W3B-55, L12).
      this.gone(`The display helper said nothing for ${String(this.watchdogMs)} ms and was ended.`);
    };
    let lastTick = Date.now();
    this.watch = setInterval(() => {
      const now = Date.now();
      const away = now - lastTick > 500;
      lastTick = now;
      /*
       * The owner itself was not running — a broker blocked in a synchronous
       * call — so what the helper said meanwhile waits unread in the pipe,
       * behind this timer. Judged now, a healthy helper was killed the moment
       * its owner came back (found by the stop chord's blocked-owner case).
       * So after such a gap the silence is judged once the pipe has been
       * read: `setImmediate` runs after the event loop's poll phase. The
       * owner's absence buys nothing more — forgiven outright, an owner that
       * stalled 600 ms every second kept a stopped helper's keys down for
       * good (W3A-31).
       */
      if (away) setImmediate(judge);
      else judge();
    }, 100);
    this.watch.unref?.();
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  private heard(line: string): void {
    this.lastHeard = Date.now();
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (message["hello"] === true) {
      this.hello = message as HelperHello;
      this.pending.get(0)?.resolve(message);
      this.pending.delete(0);
      return;
    }
    if (message["beat"] !== undefined) return;
    if (typeof message["e"] === "number") {
      this.current = message["e"];
      return;
    }
    if (typeof message["p"] === "string") {
      this.mirror.add(message["p"]);
      if (typeof message["n"] === "string") this.names.set(message["p"], message["n"]);
      return;
    }
    if (typeof message["d"] === "string" && Array.isArray(message["o"])) {
      const [x, y] = message["o"] as number[];
      if (typeof x === "number" && typeof y === "number") this.origins.set(message["d"], [x, y]);
      return;
    }
    if (typeof message["r"] === "string") {
      if (message["r"] === "*") {
        this.mirror.clear();
        this.names.clear();
        this.origins.clear();
      } else {
        this.mirror.delete(message["r"]);
        this.names.delete(message["r"]);
        this.origins.delete(message["r"]);
      }
      return;
    }
    if (message["event"] !== undefined) {
      this.events.push(message);
      this.onEvent?.(message);
      return;
    }
    const id = typeof message["id"] === "number" ? message["id"] : undefined;
    const waiting = id === undefined ? undefined : this.pending.get(id);
    if (waiting !== undefined && id !== undefined) {
      this.pending.delete(id);
      waiting.resolve(message);
    }
  }

  private gone(reason: string): void {
    if (this.exited) return;
    this.exited = true;
    clearInterval(this.watch);
    for (const [, waiting] of this.pending) waiting.reject(new HelperGone(reason));
    this.pending.clear();
    this.onGone(this);
  }

  waitHello(): Promise<Record<string, unknown>> {
    if (this.hello !== undefined) return Promise.resolve(this.hello as unknown as Record<string, unknown>);
    return new Promise((resolve, reject) => this.pending.set(0, { resolve, reject }));
  }

  /** The id the next request will carry, kept for one: a batch's cancellation names its run by it (W3A-86). */
  reserve(): number {
    return this.next++;
  }

  send(request: Record<string, unknown>, id: number = this.next++): Promise<Record<string, unknown>> {
    if (this.exited) return Promise.reject(new HelperGone("The display helper has ended."));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.lastHeard = Date.now();
      this.child.stdin.write(`${JSON.stringify({ ...request, id })}\n`);
    });
  }

  /** A line that is answered at once, between events of a running batch. */
  control(op: "release" | "touch"): Promise<Record<string, unknown>> {
    return this.send({ op });
  }
}
