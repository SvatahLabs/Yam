/**
 * `yam bindings verify` against a page that is down, and one that is up (W5-1005).
 *
 * With the base URL down, verify printed nothing for 295 s, then said every one
 * of 30 bindings "the page's shape has drifted from the one it was recorded on"
 * and exited 1: the navigation's connection refusal was dropped, and each
 * binding was looked for on the browser's error page. A person was told their
 * page had changed when it was not running.
 *
 * These open a headless Chromium (nothing is drawn on the display) against a
 * port the OS hands out: closed for the first, served by this file for the second.
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT, main, type CommandIo } from "../src/index.js";
import { VERIFY_PAGE_WAIT_MS } from "../src/commands/bindings.js";

function capture(): CommandIo & { lines: Array<{ at: number; text: string }>; all(): string } {
  const lines: Array<{ at: number; text: string }> = [];
  const push = (text: string) => lines.push({ at: Date.now(), text });
  return { lines, out: push, err: push, all: () => lines.map((l) => l.text).join("\n") };
}

function binding(id: string, pattern: string, testid: string): string {
  return `entries:
  - candidates:
      - attribute: "data-testid"
        by: "testid"
        score: 0.98
        value: "${testid}"
    context:
      hash: "${"a".repeat(64)}"
      pattern: "${pattern}"
      platform: "web"
    fingerprint:
      attrs:
        id: "${testid}"
      box: [16, 120, 348, 34]
      index: 0
      neighbours:
        after: []
        before: []
      rolePath: ["main", "form"]
      tag: "input"
      text: ""
    provenance:
      at: "2026-09-02T10:00:00.000Z"
      model: "human"
      promptVersion: "picker"
      tokensIn: 0
      tokensOut: 0
    recordedAt: "2026-09-02T10:00:00.000Z"
    verified: false
id: "${id}"
phrases: []
schemaVersion: "1.0.0"
`;
}

/** A port the OS handed out and nothing listens on any more. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

let dir: string;
let server: Server | undefined;

function writeStore(base: string, ids: string[]): string {
  const store = join(dir, "bindings");
  mkdirSync(join(store, "login"), { recursive: true });
  for (const id of ids) {
    const name = id.split(".")[1]!;
    writeFileSync(join(store, "login", `${name}.yaml`), binding(id, `${base}/login`, name), "utf8");
  }
  return store;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "yam-verify-"));
});
afterEach(async () => {
  if (server !== undefined) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

describe("bindings verify, the page down (W5-1005)", () => {
  it("says once, within seconds, that the page did not open and nothing was checked", async () => {
    const base = `http://127.0.0.1:${await closedPort()}`;
    // Twelve, so the time a binding takes on an error page (about 1.5 s here,
    // 10 s on g7's guest) adds up past the bound below.
    const ids = Array.from({ length: 12 }, (_, n) => `login.field-${n + 1}`);
    const store = writeStore(base, ids);
    const io = capture();

    const started = Date.now();
    const code = await main(["bindings", "verify", "--dir", store, "--base-url", base], io);
    const took = Date.now() - started;

    expect(code).toBe(EXIT.failed);
    const said = io.all();
    expect(said).toContain(`The page at ${base}/login did not open, so none of the 12 bindings was checked.`);
    expect(said).toContain("then run `yam bindings verify` again");
    // Why, in words, once: not Playwright's call log (W5-1004).
    expect(said).toContain("  Nothing is listening there (the connection was refused).");
    expect(said).not.toMatch(/Call log|page\.goto/);
    // Not one binding is said to have drifted: nothing was looked at.
    expect(said).not.toMatch(/drifted|FAIL|resolved\./);
    // The browser starts in a second or two; twelve bindings looked for on an
    // error page took about 20 s here.
    expect(took).toBeLessThan(10_000);
  }, 120_000);
});

describe("bindings verify, the page up (W5-1005)", () => {
  it("says what it checks and where, before the result, and resolves", async () => {
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        '<!doctype html><title>Sign in</title><main><form><input id="username" data-testid="username"></form></main>',
      );
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const store = writeStore(base, ["login.username"]);
    const io = capture();

    const code = await main(["bindings", "verify", "--dir", store, "--base-url", base], io);

    const texts = io.lines.map((l) => l.text);
    expect(texts[0]).toBe(`Checking 1 binding at ${base}.`);
    const where = texts.findIndex((t) => t.includes(`On ${base.replace("http://", "")}/login`));
    const result = texts.findIndex((t) => /ok\s+login\.username/.test(t));
    expect(where).toBeGreaterThan(0);
    expect(result).toBeGreaterThan(where);
    expect(io.all()).toContain("1 of 1 resolved.");
    expect(code).toBe(EXIT.ok);
  }, 120_000);
});

describe("bindings verify, drifted bindings with the page up (W5-1070)", () => {
  /** A sign-in page whose inputs are `present` at once and `late` after `lateMs`, as a page's own script adds them. */
  const page = async (present: string[], late: string[] = [], lateMs = 1_200): Promise<string> => {
    const inputs = present.map((one) => `<input data-testid="${one}">`).join("");
    const later = late.map((one) => `<input data-testid="${one}">`).join("");
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><title>Sign in</title><main><form id="f">${inputs}</form></main><script>setTimeout(() => { document.getElementById("f").insertAdjacentHTML("beforeend", ${JSON.stringify(later)}); }, ${lateMs});</script>`);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  };

  it("says thirty drifted bindings within seconds: one stated wait for the page, then a quick look for each", async () => {
    const base = await page(["username"]);
    const ids = Array.from({ length: 30 }, (_, n) => `login.gone-${n + 1}`);
    const store = writeStore(base, ids);
    const io = capture();

    const started = Date.now();
    const code = await main(["bindings", "verify", "--dir", store, "--base-url", base], io);
    const took = Date.now() - started;

    expect(code).toBe(EXIT.failed);
    expect(io.lines.filter((one) => /FAIL\s+login\.gone-/.test(one.text))).toHaveLength(30);
    // About 1.75 s a binding before (each candidate looked for until just short of its 2 s): 30 took over 50 s.
    // Now the browser's start, the page's one wait of 2 s, and thirty quick looks.
    expect(took, `30 drifted bindings took ${took} ms`).toBeLessThan(15_000);
  }, 180_000);

  it("does not call a binding drifted that appears within the page's wait", async () => {
    const base = await page([], ["late"]);
    const store = writeStore(base, ["login.late", "login.gone"]);
    const io = capture();

    const code = await main(["bindings", "verify", "--dir", store, "--base-url", base], io);

    const texts = io.lines.map((one) => one.text);
    expect(texts.some((one) => /ok\s+login\.late/.test(one)), texts.join("\n")).toBe(true);
    expect(texts.some((one) => /FAIL\s+login\.gone/.test(one))).toBe(true);
    expect(code).toBe(EXIT.failed);
  }, 120_000);
});

/*
 * L1070-1 (g9 on GNOME): the fixtures' 30 bindings, all drifted, took 19.7 s
 * with the page up, against 4 s on this Mac for c115's 30 on one page. The
 * fixtures' bindings are on six pages, and in id order (app., booking., …,
 * schedule.) the pages interleave: verify opened a page, and began its wait
 * again, each time the next binding's page was not the last one's — nine
 * pages said, nine waits of 2 s. Each page is now opened, said and waited on
 * once, however its bindings' ids interleave with another page's.
 */
describe("bindings verify, drifted bindings on pages that interleave in id order (L1070-1)", () => {
  /** Any path answers with a page on which no binding's element is. */
  const anyPage = async (): Promise<string> => {
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><title>Shop</title><main><form><input data-testid="other"></form></main>`);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  };
  /** Bindings in the folders named, on the page named: `[folder, page, count]`. */
  const writeSpread = (base: string, groups: Array<[string, string, number]>): string => {
    const store = join(dir, "bindings");
    for (const [folder, path, count] of groups) {
      mkdirSync(join(store, folder), { recursive: true });
      for (let n = 1; n <= count; n += 1) writeFileSync(join(store, folder, `gone-${n}.yaml`), binding(`${folder}.gone-${n}`, `${base}${path}`, `gone-${n}`), "utf8");
    }
    return store;
  };

  it("opens and waits on each page once: three pages, six runs of ids", async () => {
    const base = await anyPage();
    const store = writeSpread(base, [["app", "/dashboard", 5], ["booking", "/booking", 5], ["home", "/dashboard", 5], ["login", "/login", 5], ["nav", "/booking", 5], ["schedule", "/login", 5]]);
    const io = capture();

    const started = Date.now();
    const code = await main(["bindings", "verify", "--dir", store, "--base-url", base], io);
    const took = Date.now() - started;

    expect(code).toBe(EXIT.failed);
    const texts = io.lines.map((one) => one.text);
    expect(texts.filter((one) => /FAIL\s+\w+\.gone-/.test(one)), texts.join("\n")).toHaveLength(30);
    // Each page said once, and each binding under its own page.
    const pages = texts.filter((one) => /^\s+On /.test(one));
    expect(pages, texts.join("\n")).toEqual([`  On 127.0.0.1:${new URL(base).port}/dashboard:`, `  On 127.0.0.1:${new URL(base).port}/booking:`, `  On 127.0.0.1:${new URL(base).port}/login:`]);
    const under = (page: string): string[] => texts.slice(texts.indexOf(page) + 1).filter((one, n, all) => all.slice(0, n + 1).every((two) => !/^\s+On /.test(two))).map((one) => one.trim().split(/\s+/)[1]!);
    expect(under(pages[0]!).every((id) => /^(app|home)\./.test(id))).toBe(true);
    // Six waits of 2 s, one a run of ids, were 12 s before anything else; three are 6 s.
    expect(took, `30 drifted bindings on 3 pages took ${took} ms`).toBeLessThan(6 * VERIFY_PAGE_WAIT_MS);
  }, 180_000);
});
