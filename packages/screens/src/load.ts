/**
 * The small things every `load()` does the same way (T9.1, LLD §13.7).
 *
 * A screen's `load` is "call the service, turn the answers into rows". Two
 * details are worth having in one place rather than twelve:
 *
 * 1. **A failed call is state, not an exception.** A renderer that had to catch
 *    would be a renderer with logic in it; the mockups draw a failed load as an
 *    alert on the screen, which is a value. `collect()` records what it asked
 *    for and what refused.
 * 2. **The screen rule is visible.** Every state carries `sources`: the
 *    endpoints it was built from, in call order (§13.6's "every screen renders a
 *    service response or a project file and nothing the CLI cannot produce").
 *    `yam ui --json` prints them, so an agent reading the model can see where
 *    each number came from.
 */
import type { ScreenStateBase } from "./types.js";

/** Collects the endpoints a load touched and the first thing that went wrong. */
export class Sources {
  private readonly names: string[] = [];
  private failure: string | undefined;

  /**
   * Call one endpoint, record its name, and answer with `fallback` if it threw.
   *
   * The fallback matters: a project whose `runs/` is empty answers 404 for a
   * run, and a screen that showed nothing at all would be indistinguishable
   * from a screen that could not reach the service.
   */
  async get<T>(name: string, call: () => Promise<unknown>, fallback: T): Promise<T> {
    this.names.push(name);
    try {
      const value = await call();
      return (value ?? fallback) as T;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      this.failure ??= `${name} failed: ${message}`;
      return fallback;
    }
  }

  /**
   * Like `get`, but a refusal — a 404, a 502 — is an expected answer and not a
   * failure.
   *
   * A call that got no answer at all is not one (W2U-59): with its service
   * stopped, Runs, Bindings, Agents, API, Data, Heal and Run read every call
   * through here, swallowed each failure as a 404, and drew "No runs yet",
   * "0 elements" — a claim about the project from a service that never
   * answered. An error with no HTTP status was never answered (`statusOf`).
   */
  async optional<T>(name: string, call: () => Promise<unknown>, fallback: T): Promise<T> {
    this.names.push(name);
    try {
      return ((await call()) ?? fallback) as T;
    } catch (cause) {
      if (statusOf(cause) === undefined) {
        const message = cause instanceof Error ? cause.message : String(cause);
        this.failure ??= `${name} failed: ${message}`;
      }
      return fallback;
    }
  }

  /**
   * Call one endpoint whose refusal is an answer, and say which it was (W2-26).
   *
   * The broker refuses a view that is not a person's the person's routes, with
   * 403, and that view still loads and says why it decides nothing. Anything
   * else that went wrong — no answer at all, a broker that failed — is no
   * answer, and `failed` says so: the caller says what happened in its own
   * words (`fail`), because a screen that drew the fallback as if it had been
   * answered would say "nothing is waiting" while something might be.
   *
   * And why it failed (W5-1077): with only `failed` kept, a service that
   * never answered could not be told from a broker that answered with a
   * failure, and the chip said "Access not checked" beside the foot's "Yam's
   * service stopped". `why` is the error's own words; `unanswered` says the
   * call got no answer at all (no HTTP status, as `optional` reads it).
   */
  async answered<T>(
    name: string,
    call: () => Promise<unknown>,
    fallback: T,
  ): Promise<{ readonly value: T; readonly refused: boolean; readonly failed: boolean; readonly why?: string; readonly unanswered?: boolean }> {
    this.names.push(name);
    try {
      return { value: ((await call()) ?? fallback) as T, refused: false, failed: false };
    } catch (cause) {
      const refused = statusOf(cause) === 403;
      if (refused) return { value: fallback, refused, failed: false };
      const why = cause instanceof Error ? cause.message : String(cause);
      return { value: fallback, refused, failed: true, why, unanswered: statusOf(cause) === undefined };
    }
  }

  /**
   * Adopt what another `load()` already recorded (TV-M01).
   *
   * A screen composed of two loaders has one provenance, not two: `session`
   * calls the surface loader and the record loader and joins them, and a person
   * reading `--json` should see the endpoints in call order as though one
   * function had made every call.
   */
  note(name: string): void {
    this.names.push(name);
  }

  /** Adopt a failure a composed load already caught. The first one wins, as here. */
  fail(message: string): void {
    this.failure ??= message;
  }

  /**
   * The base a *loader* fills in, without the screen it belongs to (TV-M04).
   *
   * Session's two halves are loaded by functions rather than by screens now —
   * `surfaces` and `record` are not ids any more — and a function that had to
   * name a screen to describe its own provenance would be naming one it is not.
   */
  envelope(title: string, subtitle: string, status: string): Omit<ScreenStateBase, "screen"> {
    const { screen, ...rest } = this.base("session", title, subtitle, status);
    void screen;
    return rest;
  }

  base(
    screen: ScreenStateBase["screen"],
    title: string,
    subtitle: string,
    status: string,
  ): ScreenStateBase {
    return {
      screen,
      title,
      subtitle,
      status,
      sources: [...this.names],
      ...(this.failure === undefined ? {} : { error: this.failure }),
    };
  }
}

/**
 * The HTTP status a client's error carries, when it carries one: the generated
 * clients' `ServiceError`, the cockpit's broker refusal, the fake's. An error
 * with none — a refused connection, a dropped one — was never answered.
 */
function statusOf(cause: unknown): number | undefined {
  const status = (cause as { status?: unknown } | null | undefined)?.status;
  return typeof status === "number" ? status : undefined;
}

/** `["a", "b"]` → `"a · b"`, dropping the empties. The mockups' subtitle style. */
export const dotted = (...parts: ReadonlyArray<string | undefined>): string =>
  parts.filter((one) => one !== undefined && one !== "").join(" · ");

/** `1`/`2` → `"1 story"`/`"2 stories"`. */
export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n} ${n === 1 ? one : many}`;
