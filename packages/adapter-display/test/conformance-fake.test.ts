/**
 * The driver conformance suite against the fake driver, and each case against
 * the broken fake made for it (CA-K03's Done; verification contract step 8).
 *
 * Every case passes against the fake. Every case fails against its broken
 * fake — the stuck-key cases included — and the fake each is broken from is
 * the same driver, so the failure is the one rule taken away. And every case
 * runs against every broken fake: each fails its own case and no other, so
 * each breaks the thing its case names and nothing else (W3A-12); a broken
 * driver whose rule many cases stand on is caught by at least one.
 */
import { describe, expect, it, vi } from "vitest";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DRIVER_CASES, Mismatch, onlyIn, runCase, type DriverBench, type DriverCase } from "../src/conformance.js";
import { FakeDriver, fakeBench, type FakeScreen } from "../src/drivers/fake.js";
import { BROKEN, CAUGHT } from "./broken-drivers.js";

describe("the driver conformance suite, against the fake driver (CA-K03)", () => {
  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (_id, one) => {
    const answer = await runCase(async () => fakeBench(), one);
    expect(answer.skipped).toBeUndefined();
  }, 20_000);
});

describe("each case fails against the broken fake made for it (CA-K03)", () => {
  it("has a broken fake for every case", () => {
    expect(DRIVER_CASES.map((one) => one.id).filter((id) => BROKEN[id] === undefined)).toEqual([]);
  });

  it.each(DRIVER_CASES.map((one) => [one.id, one] as const))("%s", async (id, one) => {
    const Broken = BROKEN[id]!;
    // The oracle disagrees — a mismatch, not a crash: the broken rule is what the case caught.
    const failed = await runCase(async () => fakeBench((screen) => new Broken(screen)), one).then(() => undefined, (error: unknown) => error);
    expect(failed).toBeInstanceOf(Mismatch);
    // `YAM_BROKEN_REPORT=<file>` keeps what each broken fake was caught by, for the record.
    if (process.env["YAM_BROKEN_REPORT"]) appendFileSync(process.env["YAM_BROKEN_REPORT"], `${id}\t${new Broken(undefined as never).name}\t${(failed as Error).message}\n`);
  }, 20_000);
});

describe("every case against every broken fake (W3A-12; verification contract step 8)", () => {
  type Broken = new (screen: FakeScreen) => FakeDriver;
  const fails = async (Make: Broken, one: DriverCase): Promise<boolean> => (await runCase(async () => fakeBench((screen) => new Make(screen)), one).then(() => undefined, (error: unknown) => error)) instanceof Mismatch;

  it("each broken fake fails its own case and no other, and each in CAUGHT fails at least one", async () => {
    const rows: Array<{ Make: Broken; own: string[] }> = [];
    for (const [id, Make] of Object.entries(BROKEN)) {
      const row = rows.find((one) => one.Make === Make);
      if (row === undefined) rows.push({ Make, own: [id] });
      else row.own.push(id);
    }
    for (const Make of CAUGHT) rows.push({ Make, own: [] });
    /*
     * Six fakes at a time, each case in turn: a case that times what it sees
     * can be late under that load, so an answer off the diagonal is asked
     * again alone before it counts. Alone means once the six are done: asked
     * again inside its worker, the other five still ran beside it, and a
     * fake that clicks correctly failed multi-click twice in a row (CI run
     * 49389390153 attempt 2 on Linux; 49362496613 on macOS).
     */
    const answers = new Map<Broken, Map<string, boolean>>();
    const doubted: Array<{ Make: Broken; one: DriverCase }> = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let r = next++; r < rows.length; r = next++) {
        const { Make, own } = rows[r]!;
        const answer = new Map<string, boolean>();
        for (const one of DRIVER_CASES) {
          const failed = await fails(Make, one);
          answer.set(one.id, failed);
          if (failed !== own.includes(one.id)) doubted.push({ Make, one });
        }
        answers.set(Make, answer);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    for (const { Make, one } of doubted) answers.get(Make)!.set(one.id, await fails(Make, one));
    const failing = new Map<Broken, string[]>(rows.map(({ Make }) => [Make, DRIVER_CASES.map((one) => one.id).filter((id) => answers.get(Make)!.get(id) === true)]));
    const lines = rows.map(({ Make, own }) => `${new Make(undefined as never).name}\t${own.join(",") || "-"}\t${failing.get(Make)!.join(",")}`);
    // `YAM_BROKEN_MATRIX=<file>` keeps which cases each broken fake failed, for the record.
    if (process.env["YAM_BROKEN_MATRIX"]) writeFileSync(process.env["YAM_BROKEN_MATRIX"], `${lines.join("\n")}\n`);
    const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one) => b.includes(one));
    const wrong = rows.filter(({ Make, own }) => (own.length === 0 ? failing.get(Make)!.length === 0 : !same(failing.get(Make)!, own)));
    expect(wrong.map(({ Make, own }) => `${new Make(undefined as never).name} (${own.join(",") || "caught by some case"}) failed ${failing.get(Make)!.join(",") || "nothing"}`)).toEqual([]);
  }, 600_000);
});

describe("a bench with no Secure Event Input skips its case, saying so (W4-89)", () => {
  it("an X11 bench says it has none to arrange, and what is not shown", async () => {
    const one = DRIVER_CASES.find((each) => each.id === "secure-input")!;
    const x11Like = async () => {
      const { secureInput: _none, ...rest } = fakeBench();
      return { ...rest, name: "x11" };
    };
    const answer = await runCase(x11Like, one);
    expect(answer.skipped).toBe(
      "The x11 bench has no Secure Event Input to arrange (it is macOS's: a password field asking that no other program read the keys), so it is not shown here that the driver refuses keys and typing while a password field holds Secure Event Input, before any key reaches a window, with nothing typed.",
    );
  });
});

describe("a bench without what a case needs skips it in a sentence (W4-92)", () => {
  type Need = NonNullable<DriverCase["needs"]>[number];
  const OFFER: Readonly<Record<Need, keyof DriverBench>> = { stop: "stop", disconnect: "disconnect", unproducible: "unproducible", "secure-input": "secureInput" };
  // The fake bench, named as another, with what the case needs taken away.
  const without = (name: string, needs: readonly Need[]) => async (): Promise<DriverBench> => {
    const bench: Record<string, unknown> = { ...fakeBench(), name };
    for (const need of needs) delete bench[OFFER[need]];
    return bench as unknown as DriverBench;
  };

  it("macOS with no character its keyboard cannot type says so, and what is not shown, rather than \"macos cannot unproducible\"", async () => {
    const one = DRIVER_CASES.find((each) => each.id === "unproducible")!;
    const answer = await runCase(without("macos", ["unproducible"]), one);
    expect(answer.skipped).toBe("The macos bench cannot arrange a character this keyboard cannot type, so it is not shown here that the driver refuses a character it cannot type before typing any of the text.");
  });

  it.each(DRIVER_CASES.filter((one) => (one.needs ?? []).length > 0).map((one) => [one.id, one] as const))("%s: what the bench cannot arrange, and so what is not shown", async (_id, one) => {
    const needs = one.needs!;
    const answer = await runCase(without("x11", needs), one);
    const escaped = one.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    expect(answer.skipped).toMatch(new RegExp(`^The x11 bench .+, so it is not shown here that the driver ${escaped}\\.$`));
    for (const need of needs) expect(answer.skipped).not.toContain(`cannot ${need}`);
  });
});

describe("a case that finds, once running, what its bench cannot arrange skips it in a sentence too (W4-119)", () => {
  // A driver with one of its optional parts taken away.
  const lacking = (driver: FakeDriver, ...parts: string[]): FakeDriver => {
    for (const part of parts) Object.defineProperty(driver, part, { value: undefined });
    return driver;
  };
  class KeepsNothing extends FakeDriver {
    override held(): undefined {
      return undefined;
    }
  }
  // The fake bench, named as the macOS one, with one thing a case stands on taken away.
  const crippled: ReadonlyArray<readonly [string, () => Promise<DriverBench>]> = [
    ["no applications known but by their pids", async () => {
      const bench = fakeBench();
      return { ...bench, name: "macos", apps: { in: { pid: bench.apps.in.pid }, out: { pid: bench.apps.out.pid } } };
    }],
    ["a driver that says it keeps no button past the call", async () => ({ ...fakeBench((screen) => new KeepsNothing(screen)), name: "macos" })],
    ["neither an oracle nor a driver saying where a window is", async () => {
      const { where: _none, ...rest } = fakeBench((screen) => lacking(new FakeDriver(screen), "windowStatus"));
      return { ...rest, name: "macos" };
    }],
    ["a driver that changes no windows", async () => ({ ...fakeBench((screen) => lacking(new FakeDriver(screen), "changeWindow")), name: "macos" })],
    ["no window manager's frame", async () => {
      const bench = fakeBench();
      return { ...bench, name: "macos", open: async (app, box, options = {}) => await bench.open(app, box, { ...options, decorated: false }) };
    }],
  ];

  it.each(crippled)("with %s, each case skipped says what the bench cannot arrange, and so what is not shown", async (_what, make) => {
    const skipped: string[] = [];
    for (const one of DRIVER_CASES) {
      // A case the crippled driver fails is another test's; only what is skipped is read here.
      const answer = await runCase(make, one).catch((error: unknown): { skipped?: string } => {
        if (error instanceof Mismatch) return {};
        throw error;
      });
      if (answer.skipped === undefined) continue;
      const escaped = one.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(answer.skipped, one.id).toMatch(new RegExp(`^The macos bench .+, so it is not shown here that the driver ${escaped}\\.$`));
      skipped.push(one.id);
    }
    expect(skipped.length).toBeGreaterThan(0);
  }, 60_000);

  it("rc-driver's variant: no fingerprint for the other application skips exclusion-by-fingerprint saying what is not shown", async () => {
    const one = DRIVER_CASES.find((each) => each.id === "exclusion-by-fingerprint")!;
    const make = async (): Promise<DriverBench> => {
      const bench = fakeBench();
      const { fingerprint: _none, ...out } = bench.apps.out;
      return { ...bench, name: "macos", apps: { ...bench.apps, out } };
    };
    const answer = await runCase(make, one);
    expect(answer.skipped).toBe("The macos bench cannot say what the other application's executable's contents are, so it is not shown here that the driver never reaches a program whose executable's contents are excluded, wherever it lies.");
  });

  it("every skip raised inside a case is made one way, so none can be raised in another form", () => {
    const source = readFileSync(fileURLToPath(new URL("../src/conformance.ts", import.meta.url)), "utf8");
    expect(source.match(/new BenchCannot\(/g)?.length).toBe(1);
  });
});

describe("a case a slow oracle cannot beat (W3A-91)", () => {
  it("release-explicit catches a release() that does nothing, however late the bench says what is down", async () => {
    const one = DRIVER_CASES.find((each) => each.id === "release-explicit")!;
    // What is down, read at once and answered 700 ms late, as xinput under load is: the batch's own end must not
    // let go before the case has seen what release() did.
    const slow = async () => {
      const bench = fakeBench((screen) => new BROKEN["release-explicit"]!(screen));
      return {
        ...bench,
        pressed: async () => {
          const now = await bench.pressed();
          await new Promise((done) => setTimeout(done, 700));
          return now;
        },
      };
    };
    const failed = await runCase(slow, one).then(() => undefined, (error: unknown) => error);
    expect(failed).toBeInstanceOf(Mismatch);
  }, 30_000);
});

describe("a fake that clicks correctly passes multi-click however busy its process (CI run 49389390153)", () => {
  it("its presses are one gesture while other work in the process takes 600 ms whenever it is let in", async () => {
    const one = DRIVER_CASES.find((each) => each.id === "multi-click")!;
    /*
     * Six broken fakes ran at a time in one process, and one's work held
     * another's double click apart past 250 ms. Here that work waits for the
     * click to give way after its first press: a fake that does not give way
     * between presses is not held apart by it.
     */
    class Busy extends FakeDriver {
      protected override down(button: number): void {
        super.down(button);
        queueMicrotask(() => {
          const until = Date.now() + 600;
          while (Date.now() < until);
        });
      }
    }
    const answer = await runCase(async () => fakeBench((screen) => new Busy(screen)), one);
    expect(answer.skipped).toBeUndefined();
  }, 20_000);
});

describe("a window still opening is read where it comes to rest (W4-109)", () => {
  // macOS animates a window into place as it opens: in the guest, the first read of the other
  // window was a pixel off its box, and the case said the window had changed.
  it.each(["window-scope", "window-sensitive"])("%s passes when the first read of each window is mid-animation", async (id) => {
    const one = DRIVER_CASES.find((each) => each.id === id)!;
    const opening = async (): Promise<DriverBench> => {
      const bench = fakeBench();
      const read = new Set<string>();
      return {
        ...bench,
        where: async (window) => {
          const status = await bench.driver.windowStatus!(window.id);
          if (status.state === "closed" || status.window === undefined) return undefined;
          const box = status.window.bounds;
          const first = !read.has(window.id);
          read.add(window.id);
          return { box: first ? { ...box, x: box.x + 1, width: box.width - 2 } : box, focused: status.focused };
        },
      };
    };
    const answer = await runCase(opening, one);
    expect(answer.skipped).toBeUndefined();
  }, 20_000);
});

describe("a broken fake that stays broken however its timers fall (W3B-87)", () => {
  it("a hold deaf to a stop does not hear one when its timers wake before its clock says they should", async () => {
    const Deaf = CAUGHT.find((Make) => new Make(undefined as never).name === "a hold deaf to a stop")!;
    const bench = fakeBench((screen) => new Deaf(screen));
    const window = await bench.open("in", { x: 100, y: 100, width: 400, height: 300 });
    await bench.focus(window);
    let over = false;
    const holding = bench.driver.run({ events: [{ type: "hold", keysyms: ["Control_L"], durationMs: 1_000 }, { type: "type", text: "after" }], guard: onlyIn(bench) }).finally(() => (over = true));
    while ((await bench.pressed()).keys.length === 0) await new Promise((done) => setTimeout(done, 5));
    // The clock stands still while the timers run on: each 10 ms wait ends before its clock says it should, as a
    // coarse or late clock makes it do under load (Linux's coarse monotonic clock; wave 3b's Linux leg at 0e69abf2).
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      await bench.stop!();
      await new Promise((done) => setTimeout(done, 200));
      expect({ over, down: (await bench.pressed()).keys }).toEqual({ over: false, down: ["Control_L"] });
    } finally {
      clock.mockRestore();
    }
    const outcomes = await holding;
    expect(outcomes.map((one) => one.status)).toEqual(["succeeded", "refused"]);
  }, 20_000);
});

describe("release-on-stop stops a hold once it has begun, not at a time (W3B-12)", () => {
  it("catches a hold deaf to a stop whose batch starts late, as on a loaded machine", async () => {
    const one = DRIVER_CASES.find((each) => each.id === "release-on-stop")!;
    const Deaf = CAUGHT.find((Make) => new Make(undefined as never).name === "a hold deaf to a stop")!;
    // The same deaf hold, its batch begun 600 ms after it was sent: a stop sent at a time from the start meets the
    // batch before its hold, is refused there, and the deaf driver passes (wave 3b's Linux leg).
    class LateDeaf extends Deaf {
      override run(batch: Parameters<FakeDriver["run"]>[0], signal?: AbortSignal): ReturnType<FakeDriver["run"]> {
        return new Promise((done) => setTimeout(done, 600)).then(() => super.run(batch, signal));
      }
    }
    const failed = await runCase(async () => fakeBench((screen) => new LateDeaf(screen)), one).then(() => undefined, (error: unknown) => error);
    expect(failed, "a hold deaf to a stop passed release-on-stop when its batch began late").toBeInstanceOf(Mismatch);
  }, 30_000);
});

describe("which side lost an event (W4-14, W4-91)", () => {
  /*
   * In the guest at load 17–19, `scroll` read two wheel presses of three and
   * `move` an intermediate motion: the bench read the window before the
   * window server had delivered the rest, so nothing was lost but the read
   * was early. A case reads until the window holds what was sent, and says
   * "lost, not late" only when it still does not two seconds on.
   */
  const late = (drop: "first-read" | "always") => async (): Promise<DriverBench> => {
    const bench = fakeBench();
    let reads = 0;
    return {
      ...bench,
      clear: async () => {
        reads = 0;
        await bench.clear();
      },
      received: async (window) => {
        const got = await bench.received(window);
        reads += 1;
        const hide = drop === "always" || reads === 1;
        const last = got.findLastIndex((one) => one.kind === "button-press" || one.kind === "motion");
        return hide && last >= 0 ? got.filter((_one, index) => index !== last) : got;
      },
    };
  };

  it.each(["scroll", "move"])("%s passes when the window's first read is early", async (id) => {
    const one = DRIVER_CASES.find((each) => each.id === id)!;
    expect((await runCase(late("first-read"), one)).skipped).toBeUndefined();
  }, 20_000);

  it.each(["scroll", "move"])("%s says lost, not late, when the event never comes", async (id) => {
    const one = DRIVER_CASES.find((each) => each.id === id)!;
    const failed = await runCase(late("always"), one).then(() => undefined, (error: unknown) => error);
    expect(failed).toBeInstanceOf(Mismatch);
    expect((failed as Error).message).toMatch(/lost, not late/);
  }, 20_000);

  it.each(["release-on-refusal", "focus-moves"])("%s says it was the driver's reading of the focus, when Yam never reads the window as holding the keyboard", async (id) => {
    const one = DRIVER_CASES.find((each) => each.id === id)!;
    const unseen = async (): Promise<DriverBench> => {
      const bench = fakeBench();
      const driver = bench.driver as FakeDriver;
      const status = driver.windowStatus.bind(driver);
      driver.windowStatus = async (id: string) => ({ ...(await status(id)), focused: false });
      return bench;
    };
    const failed = await runCase(unseen, one).then(() => undefined, (error: unknown) => error);
    expect(failed).toBeInstanceOf(Mismatch);
    expect((failed as Error).message).toMatch(/the bench gave .* the keyboard, and Yam's driver did not read it as focused/);
  }, 20_000);
});
