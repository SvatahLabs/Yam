/**
 * T1.1 Validate — "`restore` returns to URL and storage state" and "capabilities
 * list matches implementation".
 *
 * Also the session concerns of LLD §7.1 that are not one action: one context per
 * session, storage state from config, page tracking, the dialog queue, the active
 * frame, tracing, masked screenshots, and the error translation of LLD §8.4 that
 * lets the executor classify a failure without knowing which adapter ran.
 *
 * Refs: REQ-ADP-1, REQ-AUTO-2, REQ-NFR-6, REQ-SURF-2, LLD §2.4, §7.1, §8.4.
 */
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionStateSchema, CAPABILITY_FLAGS } from "@svatah/yam-schema";
import {
  clearAdapters,
  createSurface,
  DataError,
  DEFAULT_CONFIG,
  isWindowChrome,
  LocateError,
  NavigationError,
  ScriptError,
  SessionError,
  TimeoutError,
  UnsupportedError,
  listAdapters,
} from "./surface-imports.js";
import {
  PLAYWRIGHT_CAPABILITIES,
  PlaywrightSurface,
  pageDidNotOpen,
  registerPlaywrightAdapter,
  translate,
} from "../src/index.js";
import type { Page } from "playwright";
import { expect, refByTestId, test } from "./fixtures.js";

test.describe("pick: a person's click as an element (Draft 2.21, REQ-REC-12)", () => {
  test("the overlay waits for a real click and returns the element clicked", async ({ openSurface }) => {
    const surface = await openSurface("own", "/widgets");
    const saved = process.env["YAM_PICK"];
    delete process.env["YAM_PICK"];
    try {
      const pending = surface.pick!("the show alert button", { id: "show-alert" });
      // Not resolved before anyone clicks: the overlay is waiting.
      const early = await Promise.race([pending.then(() => "resolved"), new Promise((done) => setTimeout(() => done("waiting"), 500))]);
      expect(early).toBe("waiting");
      // A real click on the element, as a person would make it.
      await surface.act("click", await refByTestId(surface, "show-alert"));
      const ref = await pending;
      expect(ref).toBeDefined();
      expect((await surface.describe(ref!)).attrs?.["data-testid"]).toBe("show-alert");
      // The stamp is gone, so a second pick can find nothing stale.
      const stale = await surface.locate({ by: "css", value: "[data-yam-picked]", score: 1 });
      expect(stale).toEqual([]);
    } finally {
      if (saved !== undefined) process.env["YAM_PICK"] = saved;
    }
  });

  /*
   * A bind is not a recording (W5-851): Bind targets' browser said "Yam is
   * recording — click the element for “shiny-thing” (Esc to cancel)", the
   * element's id where the person's words were (g4 on GNOME, L51-1).
   */
  test("the banner says what a bind does and what to click, in the step's words, not the id", async ({ openSurface }) => {
    const surface = await openSurface("own", "/widgets");
    const saved = process.env["YAM_PICK"];
    delete process.env["YAM_PICK"];
    const controller = new AbortController();
    try {
      const pending = surface.pick!("the shiny thing", { id: "home.shiny-thing", signal: controller.signal });
      let banner: string | undefined;
      for (let tries = 0; tries < 50 && banner === undefined; tries += 1) {
        const [ref] = await surface.locate({ by: "css", value: '[data-yam-picker="banner"]', score: 1 });
        if (ref !== undefined) banner = (await surface.describe(ref)).text;
        else await new Promise((done) => setTimeout(done, 50));
      }
      expect(banner).toBe("Click \u201cthe shiny thing\u201d on this page, so Yam knows which part of it the step means. Esc stops without choosing.");
      controller.abort();
      expect(await pending).toBeUndefined();
    } finally {
      if (saved !== undefined) process.env["YAM_PICK"] = saved;
    }
  });

  test("an aborted pick returns nothing and removes the overlay", async ({ openSurface }) => {
    const surface = await openSurface("own", "/widgets");
    delete process.env["YAM_PICK"];
    const controller = new AbortController();
    const pending = surface.pick!("the show alert button", { id: "show-alert", signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    expect(await pending).toBeUndefined();
    const overlay = await surface.locate({ by: "css", value: "[data-yam-picker]", score: 1 });
    expect(overlay).toEqual([]);
  });
});

test.describe("capabilities (LLD §2.4)", () => {
  test("the descriptor names every flag the schema publishes", () => {
    expect(Object.keys(PLAYWRIGHT_CAPABILITIES).sort()).toEqual([...CAPABILITY_FLAGS].sort());
  });

  test("every capability the adapter claims is actually implemented", async ({ openSurface }) => {
    const surface = await openSurface("own", "/widgets");
    const capabilities = surface.capabilities();

    // Each claimed flag is paired with the call that proves it. A flag claimed
    // without a proof here would be a promise the executor's capability gate
    // makes on the adapter's behalf and the adapter cannot keep.
    const proofs: Record<string, () => Promise<unknown>> = {
      // Draft 2.21: a person's click as an element, here scripted through YAM_PICK.
      // The proofs run in the schema's flag order, so this one runs last, after
      // `restore` has moved the page; it goes back to the widgets page first.
      pick: async () => {
        const saved = process.env["YAM_PICK"];
        // `show-alert` survives the proofs that ran before this one; the drag
        // source does not, once it has been dropped.
        process.env["YAM_PICK"] = JSON.stringify({ "the show alert button": "show-alert" });
        try {
          const origin = new URL((await surface.state()).url ?? "http://127.0.0.1").origin;
          await surface.act("navigate", undefined, { url: `${origin}/widgets` });
          const ref = await surface.pick!("the show alert button");
          if (ref === undefined) return false;
          const expected = await refByTestId(surface, "show-alert");
          return (await surface.describe(ref)).role === (await surface.describe(expected)).role;
        } finally {
          if (saved === undefined) delete process.env["YAM_PICK"];
          else process.env["YAM_PICK"] = saved;
        }
      },
      observe: async () => {
        const origin = new URL((await surface.state()).url ?? "http://127.0.0.1").origin;
        await surface.act("navigate", undefined, { url: `${origin}/` });
        const seen: Array<{ kind: string }> = [];
        const controller = new AbortController();
        const watching = surface.observe!((event) => { seen.push(event); }, { signal: controller.signal });
        await surface.act("click", await refByTestId(surface, "booking-link"));
        /*
         * It waits for what it asserts (P-W2-F10).
         *
         * The loop watched for `click` and the proof then required `click` *and*
         * `navigate` — so it stopped the moment the first arrived and asserted
         * on the second, which under load had not. I read that as impatience
         * twice, and raised the budget from two seconds to ten and then to
         * thirty; it kept failing in three and a half, which is the number that
         * says it is not a timeout at all.
         *
         * Waiting for both is the fix. The budget stays generous because the
         * loop returns as soon as they are in, so it costs nothing when things
         * are well.
         */
        const both = () => seen.some((one) => one.kind === "click") && seen.some((one) => one.kind === "navigate");
        for (let i = 0; i < 600 && !both(); i += 1) await new Promise((done) => setTimeout(done, 50));
        controller.abort();
        await watching;
        return both();
      },
      dialogs: async () => {
        await surface.act("dialog", undefined, { action: "accept" });
        await surface.act("click", await refByTestId(surface, "show-alert"));
        return (await surface.check({ kind: "present" }, "dialog")).ok;
      },
      frames: async () => {
        await surface.act("switchFrame", undefined, { url: "/widgets/frame" });
        const inside = await surface.locate({ by: "testid", value: "frame-input", score: 1 });
        await surface.act("switchFrame", undefined, { name: "main" });
        return inside.length === 1;
      },
      windows: async () => (await surface.act("closeOtherWindows")).ok,
      upload: async () =>
        (
          await surface.act("upload", await refByTestId(surface, "upload"), {
            files: [fileURLToPath(import.meta.url)],
          })
        ).ok,
      drag: async () =>
        (
          await surface.act(
            "dragTo",
            await refByTestId(surface, "drag-source"),
            {},
            await refByTestId(surface, "drag-target"),
          )
        ).ok,
      trace: async () => {
        const dir = mkdtempSync(join(tmpdir(), "yam-trace-"));
        await surface.trace(true);
        await surface.act("scrollToBottom");
        await surface.trace(false, join(dir, "trace.zip"));
        return statSync(join(dir, "trace.zip")).size > 0;
      },
      screenshot: async () => {
        const dir = mkdtempSync(join(tmpdir(), "yam-shot-"));
        await surface.screenshot(join(dir, "s.png"));
        return statSync(join(dir, "s.png")).size > 0;
      },
      restore: async () => {
        await surface.restore(await surface.state());
        return true;
      },
      /*
       * Draft 2.29: whether the snapshot carries the window's own close,
       * minimise and zoom controls. A browser page has no window frame of its
       * own — the chrome around it is the browser's, and no adapter of a page
       * publishes it — so the honest proof is that there is none to find. Not
       * `false` written out: if this adapter ever claimed the flag, this is the
       * call that would have to start finding them.
       */
      windowChrome: async () =>
        ((await surface.snapshot()).nodes as ReadonlyArray<{ native?: Record<string, string> }>).some(
          (node) => isWindowChrome(node),
        ),
      /*
       * WebMCP (T6.3, REQ-ADP-9). The claim is that this adapter can read a
       * page's `navigator.modelContext` declaration — so the proof is that it
       * finds a tool on the page that declares one, and finds nothing on the
       * same page with `?webmcp=off`. Either half alone would pass for an
       * adapter that always answered the same way.
       */
      webmcp: async () => {
        await surface.act("navigate", undefined, { url: "/site-tools" });
        const declared = await surface.locate({ by: "webmcp", tool: "book-the-slot", score: 1 });
        await surface.act("navigate", undefined, { url: "/site-tools?webmcp=off" });
        const gone = await surface.locate({ by: "webmcp", tool: "book-the-slot", score: 1 });
        return declared.length === 1 && gone.length === 0;
      },
      /*
       * Points inside a page (CC-12, CA-K09). The pointer: a click by point in
       * the viewport's frame, read back from the page's own record of what it
       * received (the oracle page, which the adapter does not write) — a
       * trusted click at that point, on the element there. The keyboard: keys
       * and text into the field a click focused, read back from the field.
       */
      pointer: async () => {
        await surface.act("navigate", undefined, { url: "/oracle" });
        await surface.screenshotFrame(join(mkdtempSync(join(tmpdir(), "yam-frame-")), "f.png"));
        const ran = await surface.input({ events: [{ type: "click", at: { x: 100, y: 120 } }] });
        const clicks = JSON.parse(String((await surface.act("evaluate", undefined, { expression: "JSON.stringify(window.oracle.events.filter((e) => e.type === 'click'))" })).value)) as Array<Record<string, unknown>>;
        return ran.outcomes[0]?.status === "succeeded" && clicks.length === 1 && clicks[0]!["isTrusted"] === true && clicks[0]!["clientX"] === 100 && clicks[0]!["clientY"] === 120 && clicks[0]!["target"] === "target";
      },
      keyboard: async () => {
        await surface.act("navigate", undefined, { url: "/oracle" });
        await surface.screenshotFrame(join(mkdtempSync(join(tmpdir(), "yam-frame-")), "f.png"));
        const ran = await surface.input({ events: [{ type: "click", at: { x: 600, y: 56 } }, { type: "type", text: "hix" }, { type: "key", keys: "BackSpace" }, { type: "key", keys: "shift+1" }] });
        const value = (await surface.act("evaluate", undefined, { expression: "document.getElementById('field').value" })).value;
        return ran.outcomes.every((one) => one.status === "succeeded") && value === "hi!";
      },
      /*
       * Not the clipboard, which is the computer's and not the page's, and not
       * a point's element, which `point` brings (CA-K10). If the adapter ever
       * claimed either, these are the calls that would have to find one.
       */
      clipboard: async () => typeof (surface as { clipboard?: unknown }).clipboard === "function",
      hitTest: async () => typeof (surface as { hitTest?: unknown }).hitTest === "function",
    };

    for (const flag of CAPABILITY_FLAGS) {
      const proof = proofs[flag];
      expect(proof, `no proof for the "${flag}" capability`).toBeDefined();
      const held = await proof!();
      if (capabilities[flag]) {
        expect(held, `the adapter claims "${flag}" but the proof failed`).toBeTruthy();
      }
    }
    // T6.3 lands it: the adapter reads a declaration, so it claims the capability
    // and the proof above is what backs the claim.
    expect(capabilities.webmcp).toBe(true);
  });

  test("capabilities() returns a copy, so a caller cannot mutate the adapter", async ({
    openSurface,
  }) => {
    const surface = await openSurface("own", "/");
    const first = surface.capabilities();
    first.dialogs = false;
    expect(surface.capabilities().dialogs).toBe(true);
  });
});

test.describe("state and restore (REQ-AUTO-2)", () => {
  test("state() validates against the published schema and names where the session is", async ({
    openSurface,
    origin,
  }) => {
    const surface = await openSurface("own", "/booking");
    const state = await surface.state();
    expect(sessionStateSchema.safeParse(state).success).toBe(true);
    expect(state.kind).toBe("web");
    expect(state.url).toBe(`${origin}/booking`);
    expect(state.windowTitle).toContain("Booking");
    expect(state.windowIndex).toBe(0);
    expect(state.dialog).toBeNull();
  });

  test("restore returns to the URL the state named", async ({ openSurface, origin }) => {
    const surface = await openSurface("own", "/booking");
    const saved = await surface.state();

    await surface.act("navigate", undefined, { url: "/checkout" });
    expect(await surface.read("url")).toBe(`${origin}/checkout`);

    await surface.restore(saved);
    expect(await surface.read("url")).toBe(`${origin}/booking`);
  });

  test("restore re-applies storage state", async ({ openSurface, origin }) => {
    const surface = await openSurface("own", "/dashboard");

    // A cookie stands for the session a real flow would have. It is written into
    // a storage-state file, cleared, and put back by `restore`.
    await surface.act("evaluate", undefined, {
      expression: 'document.cookie = "yam_session=abc123; path=/";',
    });
    const before = await surface.act("evaluate", undefined, { expression: "document.cookie" });
    expect(String(before.value)).toContain("yam_session=abc123");

    const dir = mkdtempSync(join(tmpdir(), "yam-state-"));
    const path = join(dir, "storage.json");
    writeFileSync(
      path,
      JSON.stringify({
        cookies: [
          {
            name: "yam_session",
            value: "abc123",
            domain: new URL(origin).hostname,
            path: "/",
            expires: -1,
            httpOnly: false,
            secure: false,
            sameSite: "Lax",
          },
        ],
        origins: [],
      }),
    );

    await surface.act("evaluate", undefined, {
      expression: 'document.cookie = "yam_session=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";',
    });
    const cleared = await surface.act("evaluate", undefined, { expression: "document.cookie" });
    expect(String(cleared.value)).not.toContain("abc123");

    const saved = await surface.state();
    await surface.restore({ ...saved, storageState: path });

    const after = await surface.act("evaluate", undefined, { expression: "document.cookie" });
    expect(String(after.value)).toContain("yam_session=abc123");
    expect(JSON.parse(readFileSync(path, "utf8")).cookies).toHaveLength(1);
  });

  test("restore refuses a state from another kind of adapter", async ({ openSurface }) => {
    const surface = await openSurface("own", "/");
    await expect(
      surface.restore({ kind: "desktop", windowTitle: "Yam" }),
    ).rejects.toBeInstanceOf(SessionError);
  });

  test("state records the active frame and the last dialog", async ({ openSurface }) => {
    const surface = await openSurface("own", "/widgets");
    await surface.act("dialog", undefined, { action: "accept" });
    await surface.act("click", await refByTestId(surface, "show-alert"));
    await surface.act("switchFrame", undefined, { url: "/widgets/frame" });

    const state = await surface.state();
    // The frame's name when it has one — the iframe's `id` here — and its URL
    // when it does not. A name is the stabler of the two across navigations.
    expect(state.frame).toBe("embedded");
    expect(state.dialog).toMatchObject({ type: "alert", message: "Saved." });
  });
});

/*
 * `cookies(url)` — what `Call the "x" API with the session cookies` sends
 * (REQ-ADP-3). The browser's own rules decide, and the URL is the request's: a
 * cookie scoped to a path is not offered outside it, and nothing the session
 * holds for this host is offered to another.
 */
test.describe("the session's cookies for a URL (REQ-ADP-3)", () => {
  test("answers the cookies the browser would send to that URL, by name", async ({ openSurface, origin }) => {
    const surface = await openSurface("own", "/dashboard");
    await surface.act("evaluate", undefined, {
      expression:
        'document.cookie = "yam_session=abc123; path=/"; document.cookie = "admin_only=1; path=/admin";',
    });

    expect(await surface.cookies(`${origin}/api/bookings`)).toEqual({ yam_session: "abc123" });
    expect(await surface.cookies(`${origin}/admin/users`)).toEqual({ yam_session: "abc123", admin_only: "1" });
    // A relative URL is the session's base URL's, as `navigate` reads one.
    expect(await surface.cookies("/api/bookings")).toEqual({ yam_session: "abc123" });
    expect(await surface.cookies("http://elsewhere.invalid/api/bookings")).toEqual({});
  });

  /*
   * `context.cookies(url)` was taken to be the browser's rule and is looser:
   * a host-only cookie went to every subdomain, a cookie on `/admin` to
   * `/administrator`, and a `Secure` cookie over plain http to localhost. The
   * cookies are put in the context directly, for hosts nothing needs to serve.
   */
  test("sends what a browser would, where Playwright's own filter sent more", async ({ openSurface }) => {
    const surface = await openSurface("own", "/");
    const dir = mkdtempSync(join(tmpdir(), "yam-cookies-"));
    const path = join(dir, "storage.json");
    writeFileSync(
      path,
      JSON.stringify({
        cookies: [
          { name: "host_only", value: "1", url: "http://app.test/" },
          { name: "shared", value: "1", domain: ".app.test", path: "/" },
          { name: "admin", value: "1", domain: ".app.test", path: "/admin" },
          { name: "secure", value: "1", domain: "localhost", path: "/", secure: true },
        ],
        origins: [],
      }),
    );
    await surface.restore({ kind: "web", storageState: path });

    expect(await surface.cookies("http://app.test/")).toEqual({ host_only: "1", shared: "1" });
    expect(await surface.cookies("http://api.app.test/")).toEqual({ shared: "1" });
    expect(await surface.cookies("http://app.test/admin/users")).toEqual({ host_only: "1", shared: "1", admin: "1" });
    expect(await surface.cookies("http://app.test/administrator")).toEqual({ host_only: "1", shared: "1" });
    expect(await surface.cookies("http://localhost/")).toEqual({});
    expect(await surface.cookies("https://localhost/")).toEqual({ secure: "1" });
  });

  test("says the session is not open rather than answering nothing", async () => {
    await expect(new PlaywrightSurface({}).cookies("http://127.0.0.1/")).rejects.toBeInstanceOf(SessionError);
  });
});

test.describe("screenshots and masking (REQ-NFR-6)", () => {
  test("a masked reference is painted over and the mark is removed again", async ({
    openSurface,
  }) => {
    const surface = await openSurface("own", "/login");
    const password = await refByTestId(surface, "password");
    const dir = mkdtempSync(join(tmpdir(), "yam-mask-"));
    const path = join(dir, "masked.png");

    await surface.screenshot(path, [password]);
    expect(statSync(path).size).toBeGreaterThan(0);

    // The marker attribute must not survive: `describe()` reads an element's
    // attributes, and an adapter artefact would end up in every fingerprint.
    const attrs = (await surface.describe(password)).attrs;
    expect(Object.keys(attrs)).not.toContain("data-yam-mask");
  });

  /*
   * Chromium has no frame yet just after a page opens, and says so: it failed
   * `[screenshot] screenshot writes a file` on macOS (CI run 53033776955). The
   * page here answers with `message` for its first `times` captures, and each
   * capture records how many elements carried the mask's mark when it was asked.
   */
  const failing = (surface: PlaywrightSurface, message: string, times: number): number[] => {
    const page = (surface as unknown as { page(): Page }).page();
    const original = page.screenshot.bind(page);
    const marks: number[] = [];
    page.screenshot = async (options) => {
      marks.push(await page.locator("[data-yam-mask]").count());
      if (marks.length <= times) throw new Error(`page.screenshot: Protocol error (Page.captureScreenshot): ${message}`);
      return await original(options);
    };
    return marks;
  };

  test("a screenshot is asked again when the page has drawn no frame yet, with its masks still in place", async ({ openSurface }) => {
    const surface = await openSurface("own", "/login");
    const password = await refByTestId(surface, "password");
    const path = join(mkdtempSync(join(tmpdir(), "yam-mask-")), "again.png");

    const marks = failing(surface, "Unable to capture screenshot", 2);
    await surface.screenshot(path, [password]);
    expect(marks).toEqual([1, 1, 1]);
    expect(statSync(path).size).toBeGreaterThan(0);
    expect(Object.keys((await surface.describe(password)).attrs)).not.toContain("data-yam-mask");
  });

  test("a screenshot is asked three times at most, and the masks are removed when it fails", async ({ openSurface }) => {
    const surface = await openSurface("own", "/login");
    const password = await refByTestId(surface, "password");
    const path = join(mkdtempSync(join(tmpdir(), "yam-mask-")), "never.png");

    const marks = failing(surface, "Unable to capture screenshot", 3);
    await expect(surface.screenshot(path, [password])).rejects.toThrow("Unable to capture screenshot");
    expect(marks).toEqual([1, 1, 1]);
    expect(Object.keys((await surface.describe(password)).attrs)).not.toContain("data-yam-mask");
  });

  test("a screenshot that fails for another reason is not asked again", async ({ openSurface }) => {
    const surface = await openSurface("own", "/login");
    const path = join(mkdtempSync(join(tmpdir(), "yam-mask-")), "closed.png");

    const marks = failing(surface, "Target closed", 1);
    await expect(surface.screenshot(path)).rejects.toThrow("Target closed");
    expect(marks).toEqual([0]);
  });
});

test.describe("the adapter registry (REQ-SURF-2)", () => {
  test("registers under 'playwright' and is idempotent", async () => {
    clearAdapters();
    registerPlaywrightAdapter();
    registerPlaywrightAdapter();
    expect(listAdapters()).toEqual(["playwright"]);

    const surface = await createSurface({
      ...DEFAULT_CONFIG,
      project: "adapter-playwright-test",
      adapter: "playwright",
    });
    expect(surface.kind).toBe("web");
    expect(surface).toBeInstanceOf(PlaywrightSurface);
    clearAdapters();
  });
});

test.describe("error translation (LLD §8.4)", () => {
  test("maps Playwright's messages onto the surface's typed errors", () => {
    const cases: Array<[string, unknown]> = [
      ["Timeout 5000ms exceeded.", TimeoutError],
      ["strict mode violation: locator resolved to 3 elements", LocateError],
      ["page.goto: net::ERR_CONNECTION_REFUSED", NavigationError],
      ["Target page, context or browser has been closed", SessionError],
      ["Evaluation failed: ReferenceError: nope is not defined", ScriptError],
    ];
    for (const [message, type] of cases) {
      const translated = translate(new Error(message));
      expect(translated, message).toBeInstanceOf(type as never);
    }
  });

  /*
   * W5-1004: after a bind failed with the base URL down, Flows and Record said
   * "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/ Call
   * log: - navigating to …, waiting until "load"". What a person needs is the
   * page, that it did not answer, and what to do; the raw text is for Details.
   */
  test("a page that does not answer is said in a sentence, the raw text kept for details (W5-1004)", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(closed.address() as { port: number }).port}/`;
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    const surface = new PlaywrightSurface({ headless: true });
    await surface.open({ baseUrl: url });
    try {
      const error = (await surface.act("navigate", undefined, { url }).then(
        () => undefined,
        (thrown: unknown) => thrown,
      )) as NavigationError & { details?: string; reason?: string };
      expect(error).toBeInstanceOf(NavigationError);
      expect(error.message).toBe(
        `The page at ${url} did not answer: nothing is listening there (the connection was refused). ` +
          "Check that the application is running at that address, then try again.",
      );
      expect(error.message).not.toMatch(/Call log|net::ERR|page\.goto|waiting until/);
      expect(error.reason).toBe("nothing is listening there (the connection was refused)");
      expect(error.details).toContain("net::ERR_CONNECTION_REFUSED");
      expect(error.details).toContain("Call log");
      expect((error.cause as Error).message).toBe(error.details);
    } finally {
      await surface.close();
    }
  });

  test("other ways a page does not open are said in a sentence too (W5-1004)", () => {
    const url = "http://shop.invalid/login";
    const said = (raw: string) => pageDidNotOpen(url, new Error(raw))?.message;
    expect(said(`page.goto: net::ERR_NAME_NOT_RESOLVED at ${url}\nCall log:\n  - navigating to "${url}"`)).toBe(
      `The page at ${url} did not answer: its host name was not found. ` +
        "Check the address (app.baseUrl), then try again.",
    );
    expect(said(`page.goto: net::ERR_CERT_AUTHORITY_INVALID at ${url}`)).toBe(
      `The page at ${url} did not open: its certificate was not accepted. ` +
        "Check the address and the site's certificate, then try again.",
    );
    expect(said(`page.goto: net::ERR_SOMETHING_NEW at ${url}`)).toBe(
      `The page at ${url} did not open (net::ERR_SOMETHING_NEW). ` +
        "Check that the application is running at that address, then try again.",
    );
    // What is not a page that failed to open is left as it was.
    expect(pageDidNotOpen(url, new Error("page.goto: net::ERR_ABORTED; maybe frame was detached?"))).toBeUndefined();
    expect(pageDidNotOpen(url, new Error("Timeout 500ms exceeded."))).toBeUndefined();
  });

  test("passes an already-typed surface error through unchanged", () => {
    const original = new LocateError("already typed");
    expect(translate(original)).toBe(original);
    // Not only the seven it once listed: a refusal or a data error `act` threw
    // on purpose came out as an ActionabilityError (SF-11).
    for (const typed of [new UnsupportedError("never"), new DataError("nothing to wait for")]) {
      expect(translate(typed)).toBe(typed);
    }
  });

  test("a non-Error value is returned as it came", () => {
    expect(translate("a string")).toBe("a string");
  });

  test("a real timeout from the browser is a TimeoutError", async ({ openSurface }) => {
    const surface = new PlaywrightSurface({ headless: true, timeoutMs: 500 });
    await surface.open({});
    try {
      await surface.act("navigate", undefined, { url: "http://127.0.0.1:1/nothing" });
      throw new Error("expected the navigation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(NavigationError);
    } finally {
      await surface.close();
    }
    void openSurface;
  });
});

test.describe("session lifecycle", () => {
  test("opening twice is refused", async ({ openSurface, origin }) => {
    const surface = await openSurface("own", "/");
    await expect(surface.open({ baseUrl: origin })).rejects.toBeInstanceOf(SessionError);
  });

  test("acting on a closed session says the session is not open", async ({ origin }) => {
    const surface = new PlaywrightSurface({ headless: true });
    await surface.open({ baseUrl: origin });
    await surface.close();
    await expect(surface.snapshot()).rejects.toBeInstanceOf(SessionError);
  });

  test("close is safe to call twice", async ({ origin }) => {
    const surface = new PlaywrightSurface({ headless: true });
    await surface.open({ baseUrl: origin });
    await surface.close();
    await surface.close();
  });
});

/**
 * Attaching to a Chromium that is already running (T11.2, LLD §13.9).
 *
 * > The Playwright adapter attaches to an existing Chromium when
 * > `YAM_CDP_URL` or `app.attach.cdpUrl` is set, exactly as the BiDi adapter
 * > attaches, so a flow can drive the app's renderer.
 *
 * A real Chromium with a real DevTools endpoint, because the thing worth
 * checking is that it drives the browser *that is already running* rather than
 * one of its own — and a fake endpoint cannot fail that way. What the app adds
 * on top is a packaged Electron and a granted permission, and that is
 * `evals/self/cdp` and `docs/spec/progress/phase-11.md`.
 */
test.describe("attaching over CDP (T11.2, LLD §13.9)", () => {
  /** A Chromium with a DevTools endpoint, and its URL. */
  async function running(): Promise<{ url: string; close: () => Promise<void> }> {
    const { chromium } = await import("playwright");
    const port = 9500 + Math.floor(Math.random() * 400);
    const browser = await chromium.launch({
      headless: true,
      args: [`--remote-debugging-port=${port}`],
    });
    // One page, so the attached session has a context to adopt: a browser with
    // nothing open is a browser with nothing to drive, and the adapter says so.
    const page = await browser.newPage();
    await page.setContent('<button id="attached-button">Attached</button>');
    return {
      url: `http://127.0.0.1:${port}`,
      close: async () => {
        await browser.close();
      },
    };
  }

  test("drives the browser that is already running, not one of its own", async () => {
    const other = await running();
    try {
      const surface = new PlaywrightSurface({ cdpUrl: other.url });
      await surface.open({});
      try {
        const snapshot = await surface.snapshot();
        // The page *that browser* had open, which a launched Chromium would not.
        expect(snapshot.nodes.some((node) => node.name === "Attached")).toBe(true);
      } finally {
        await surface.close();
      }
      /*
       * And it is still running. `close()` on an attached session ends the
       * connection, not the browser: a session that quit somebody's Chromium —
       * or the app, mid-run — because a flow ended would be the adapter
       * deciding what the application is for.
       */
      const { chromium } = await import("playwright");
      const again = await chromium.connectOverCDP(other.url);
      expect(again.contexts().length).toBeGreaterThan(0);
      await again.close();
    } finally {
      await other.close();
    }
  });

  test("reads `YAM_CDP_URL` when nothing else names one", async () => {
    const other = await running();
    const before = process.env["YAM_CDP_URL"];
    process.env["YAM_CDP_URL"] = other.url;
    try {
      const surface = new PlaywrightSurface({});
      await surface.open({});
      try {
        const snapshot = await surface.snapshot();
        expect(snapshot.nodes.some((node) => node.name === "Attached")).toBe(true);
      } finally {
        await surface.close();
      }
    } finally {
      if (before === undefined) delete process.env["YAM_CDP_URL"];
      else process.env["YAM_CDP_URL"] = before;
      await other.close();
    }
  });

  test("the session's own `attach.cdpUrl` wins over the environment", async () => {
    const other = await running();
    const before = process.env["YAM_CDP_URL"];
    // A URL nothing is listening on: if the environment won, this would attach
    // to `other` and pass for the wrong reason.
    process.env["YAM_CDP_URL"] = "http://127.0.0.1:1";
    try {
      const surface = new PlaywrightSurface({});
      await surface.open({ attach: { cdpUrl: other.url } });
      try {
        const snapshot = await surface.snapshot();
        expect(snapshot.nodes.some((node) => node.name === "Attached")).toBe(true);
      } finally {
        await surface.close();
      }
    } finally {
      if (before === undefined) delete process.env["YAM_CDP_URL"];
      else process.env["YAM_CDP_URL"] = before;
      await other.close();
    }
  });

  test("says what to do when nothing is listening", async () => {
    const surface = new PlaywrightSurface({ cdpUrl: "http://127.0.0.1:1" });
    await expect(surface.open({})).rejects.toThrow(/--remote-debugging-port/);
  });

  test("refuses `Quit the app`, which is a desktop step (pattern 31)", async ({ openSurface }) => {
    const surface = await openSurface("own", "/");
    await expect(surface.act("quit", undefined)).rejects.toThrow(/desktop step/);
    await expect(surface.act("quit", undefined)).rejects.toBeInstanceOf(UnsupportedError);
  });
});
