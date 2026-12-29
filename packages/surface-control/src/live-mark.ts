/**
 * The sign on the screen while an agent watches it (live view).
 *
 * No clip is taken unless Yam's app shows, on the display being captured, who
 * is watching what and how to stop it. The app draws it; the broker holds the
 * clip until the app says the sign is up, and which window it is; and the
 * capture helper then looks for that window itself, thirty times a second, so
 * an app that only says so gives no picture.
 *
 * Here is the broker's part: it tells the app of each clip, waits for its
 * answer, and says when the clip is over.
 */

/** How long the app has to put the sign up and say so. */
export const MARK_WAIT_MS = 3_000;
/** How long the words are up before anything is captured. */
export const MARK_LEAD_MS = 500;

/** The sign's window, as the app gives it and the helper looks for it. */
export interface MarkWindow {
  readonly id: number;
  readonly pid: number;
}

/** A clip the sign is asked for. */
export interface MarkAsked {
  readonly clip: string;
  readonly session: string;
  /** Who asks, as a view names them. */
  readonly by: string;
  readonly agent: string;
  readonly paired: boolean;
  readonly applications: readonly string[];
  readonly display: number;
  readonly seconds: number;
}

/** What the app says of the sign for a clip: up, in this window; or not, and why. */
export type MarkReport = { readonly clip: string; readonly up: true; readonly window: MarkWindow } | { readonly clip: string; readonly up: false; readonly reason?: string };

export type MarkRaised = { readonly window: MarkWindow } | { readonly why: "no-app" | "not-shown" };

export interface LiveMarksOn {
  readonly tell: (kind: "live.starting" | "live.ended", data: Record<string, unknown>) => void;
  /** Whether Yam's app follows this broker's events now. */
  readonly appLive: () => boolean;
  /** Whether a process is Yam's own app, by what it runs: never by what was said of it. */
  readonly isYam: (pid: number) => Promise<boolean>;
  /** Tests shorten both. */
  readonly waitMs?: number;
  readonly leadMs?: number;
  readonly now?: () => number;
}

/** One hour, for which the tray and the chip count the clips taken. */
const HOUR_MS = 3_600_000;

export class LiveMarks {
  private readonly running = new Map<string, { readonly asked: MarkAsked; readonly at: string }>();
  private taken: number[] = [];
  private readonly waiting = new Map<string, { readonly answer: (report: MarkReport | undefined) => void }>();

  constructor(private readonly on: LiveMarksOn) {}

  /** Whether there is an app to show the sign: asked before the person is asked anything. */
  possible(): boolean {
    return this.on.appLive();
  }

  /** For a person's status: who watches what now, and when each clip of the last hour was taken. */
  status(): { readonly now: ReadonlyArray<Record<string, unknown>>; readonly taken: readonly string[] } {
    const now = (this.on.now ?? Date.now)();
    this.taken = this.taken.filter((one) => now - one < HOUR_MS);
    return { now: [...this.running.values()].map(({ asked, at }) => ({ ...asked, applications: [...asked.applications], at })), taken: this.taken.map((one) => new Date(one).toISOString()) };
  }

  /** Ask for the sign, and wait until it has been up long enough to be read. */
  async raise(asked: MarkAsked): Promise<MarkRaised> {
    if (!this.on.appLive()) return { why: "no-app" };
    let timer: NodeJS.Timeout | undefined;
    const answered = new Promise<MarkReport | undefined>((answer) => {
      this.waiting.set(asked.clip, { answer });
      timer = setTimeout(() => answer(undefined), this.on.waitMs ?? MARK_WAIT_MS);
    });
    const at = new Date((this.on.now ?? Date.now)()).toISOString();
    this.running.set(asked.clip, { asked, at });
    this.on.tell("live.starting", { ...asked, applications: [...asked.applications], at });
    const report = await answered;
    clearTimeout(timer);
    this.waiting.delete(asked.clip);
    if (report === undefined || !report.up) return { why: "not-shown" };
    if (!(await this.on.isYam(report.window.pid).catch(() => false))) return { why: "not-shown" };
    await new Promise<void>((done) => setTimeout(done, this.on.leadMs ?? MARK_LEAD_MS));
    return { window: report.window };
  }

  /** What the app said. False when no clip waits for it: it is over, or another broker's. */
  report(report: MarkReport): boolean {
    const waiting = this.waiting.get(report.clip);
    if (waiting === undefined) return false;
    waiting.answer(report);
    return true;
  }

  /** The clip is over, whichever way: `watched` when anything was captured for it. */
  lower(clip: string, watched: boolean): void {
    this.waiting.get(clip)?.answer(undefined);
    const asked = this.running.get(clip)?.asked;
    if (asked === undefined) return;
    this.running.delete(clip);
    const now = (this.on.now ?? Date.now)();
    if (watched) this.taken = [...this.taken.filter((one) => now - one < HOUR_MS), now];
    this.on.tell("live.ended", { ...asked, applications: [...asked.applications], watched, at: new Date(now).toISOString() });
  }
}
