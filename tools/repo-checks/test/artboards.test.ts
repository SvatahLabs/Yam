/**
 * The artboards fit their frames (T11.1, P10-F4, LLD §13.7).
 *
 * The Phase 10 verification approved the four new artboards "with two changes",
 * and both were things a person had to *look at a picture* to see: the Explorer
 * toolbar wrapped its title and its buttons onto two lines, and the Data
 * inspector's "Read by" table ran past the inspector's right edge. Neither is
 * visible in the HTML; both are one question to a browser.
 *
 * So the reading is a command now — `pnpm artboards` — and this is the check
 * that keeps it green. The rules are the ones the *build* is held to in
 * `apps/desktop/test/shell.spec.ts`: a toolbar is one row with nothing past its end
 * and a title that keeps twelve characters, an inspector's contents are inside
 * the inspector, and nothing is past the edge of the 1440 px frame.
 *
 * Every rule is shown to bite, against an artboard written to break exactly one
 * of them — an audit that answers "fine" to a good design and "fine" to a bad
 * one has said nothing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pairAgent, pairedConfiguration } from "@svatah/yam-surface-control";
import { fromRoot, REPO_ROOT } from "../src/repo.js";

const AUDIT = fromRoot("scripts/audit-artboards.mjs");
const ARTBOARDS = fromRoot("docs/spec/design/artboards");

/** Run the audit over one directory of artboards and hand back what it said. */
function audit(directory?: string): { status: number; output: string } {
  const ran = spawnSync(
    process.execPath,
    [AUDIT, ...(directory === undefined ? [] : ["--artboards", directory])],
    { encoding: "utf8", cwd: REPO_ROOT, timeout: 300_000 },
  );
  return { status: ran.status ?? 1, output: `${ran.stdout ?? ""}${ran.stderr ?? ""}` };
}

/** A terminal board written to break exactly one of the new rules (TV-T17). */
const TERMINAL_BOARD = (broken: "past" | "short" | "none"): string => `
<div class="tui-board">
<style>
.term { width: 60ch; height: 200px; background:#0f1216; color:#e3e8ee;
        font-size:12.5px; line-height:18px; position:relative; overflow:visible; }
.r { padding:0 1ch; white-space:pre; }
</style>
<div class="term">
  <div class="sbar">yam 60x11</div>
  ${
    broken === "past"
      ? '<div class="r" style="position:absolute;left:200ch;width:20ch">past the edge</div>'
      : ""
  }
  ${
    broken === "short"
      ? '<div class="r">one row and then nothing</div>'
      : Array.from({ length: 10 }, (_, at) => `<div class="r">row ${at}</div>`).join("")
  }
</div>
</div>`;

/** A terminal board with one region, its title on the border as the cockpit boards draw it (W2-23). */
const REGION_BOARD = (clipped: boolean): string => `
<div class="tui-board">
<style>
.term { width: 60ch; height: 200px; background:#0f1216; color:#e3e8ee;
        font-size:12.5px; line-height:18px; position:relative; overflow:hidden; }
.r { padding:0 1ch; white-space:pre; }
.reg { border:1px solid #2d3830; margin:9px 1px 2px; padding:3px 0; position:relative;${clipped ? " overflow:hidden;" : ""} }
.reg .ttl { position:absolute; top:-9px; left:2ch; background:#0f1216; padding:0 1ch; font-size:11px; }
</style>
<div class="term">
  <div class="sbar">yam 60x11</div>
  <div class="reg"><span class="ttl">1 Region</span>
    ${Array.from({ length: 8 }, (_, at) => `<div class="r">row ${at}</div>`).join("")}
  </div>
</div>
</div>`;

const made: string[] = [];
const scratch = (): string => {
  const one = mkdtempSync(join(tmpdir(), "yam-artboards-"));
  made.push(one);
  return one;
};
afterEach(() => {
  while (made.length > 0) rmSync(made.pop()!, { recursive: true, force: true });
});

/** One artboard with a workspace, a toolbar and an inspector, and nothing wrong. */
const SOUND = `<div class="app">
@@TOPBAR(Test)
@@SIDEBAR(flows)
<section class="workspace">
  <div class="toolbar"><h1>A sound artboard</h1><span class="sub">nothing is out of place</span><div class="spacer"></div>
    <button class="btn">One</button><button class="btn primary">Two</button>
  </div>
  <div class="main"><aside class="list" aria-label="List"><div class="group">a row</div></aside></div>
</section>
<aside class="inspector" aria-label="Inspector"><h2>Inspector</h2><p style="padding:0 16px">A sentence.</p></aside>
@@STATUS(<span>ok</span>)
</div>
`;

const write = (directory: string, name: string, body: string): void =>
  writeFileSync(join(directory, name), body, "utf8");

describe("the committed artboards fit their frames (P10-F4)", () => {
  it("has the audit and the artboards to run it over", () => {
    expect(existsSync(AUDIT), "scripts/audit-artboards.mjs is missing").toBe(true);
    expect(existsSync(ARTBOARDS), "docs/spec/design/artboards is missing").toBe(true);
  });

  it("passes on every artboard, and says how many it read", () => {
    const ran = audit();
    // Playwright's browser is not installed: say so rather than pass silently.
    if (ran.status === 2) {
      expect(ran.output).toContain("pnpm browsers");
      return;
    }
    expect(ran.status, ran.output).toBe(0);
    expect(ran.output).toMatch(/\d+ artboard\(s\) fit their frames\./);
    // The two the Phase 10 verification named, by name.
    expect(ran.output).toContain("ok    Explorer.html");
    expect(ran.output).toContain("ok    Data.html");
  }, 300_000);
});

describe("every rule the audit has bites (P10-F4)", () => {
  const skipUnlessBrowser = (ran: { status: number; output: string }): boolean => {
    if (ran.status !== 2) return false;
    process.stderr.write("Playwright's browser is not installed; run `pnpm browsers`.\n");
    return true;
  };

  it("a sound artboard passes, which is what makes the rest mean something", () => {
    const directory = scratch();
    write(directory, "Sound.html", SOUND);
    const ran = audit(directory);
    if (skipUnlessBrowser(ran)) return;
    expect(ran.status, ran.output).toBe(0);
  }, 300_000);

  it("catches a toolbar that wraps (the Explorer finding)", () => {
    const directory = scratch();
    write(
      directory,
      "Wrapped.html",
      SOUND.replace(
        '<div class="toolbar">',
        '<div class="toolbar" style="flex-wrap: wrap; height: auto">',
      ).replace(
        "<button class=\"btn\">One</button>",
        "<button class=\"btn\">A button with a very long label indeed</button>".repeat(6),
      ),
    );
    const ran = audit(directory);
    if (skipUnlessBrowser(ran)) return;
    expect(ran.status, ran.output).toBe(1);
    expect(ran.output).toMatch(/toolbar is \d+px tall, so it has wrapped/);
  }, 300_000);

  it("catches a title cut below twelve characters (Draft 2.13)", () => {
    const directory = scratch();
    write(
      directory,
      "Squeezed.html",
      SOUND.replace(
        "<h1>A sound artboard</h1>",
        '<h1 style="min-width:0;max-width:18px">A title far too long for eighteen pixels</h1>',
      ),
    );
    const ran = audit(directory);
    if (skipUnlessBrowser(ran)) return;
    expect(ran.status, ran.output).toBe(1);
    expect(ran.output).toMatch(/is cut to \d+ characters/);
  }, 300_000);

  it("catches an inspector whose contents run past its edge (the Data finding)", () => {
    const directory = scratch();
    write(
      directory,
      "Spilled.html",
      SOUND.replace(
        "<p style=\"padding:0 16px\">A sentence.</p>",
        '<p style="width:900px;white-space:nowrap">A line far too wide for a 360px inspector</p>',
      ),
    );
    const ran = audit(directory);
    if (skipUnlessBrowser(ran)) return;
    expect(ran.status, ran.output).toBe(1);
    expect(ran.output).toContain("past the inspector's edge");
  }, 300_000);

  it("catches anything at all past the frame's right edge", () => {
    const directory = scratch();
    write(
      directory,
      "Overhanging.html",
      SOUND.replace(
        '<div class="group">a row</div>',
        '<div class="group" style="position:relative;left:1600px;width:200px">out of the frame</div>',
      ),
    );
    const ran = audit(directory);
    if (skipUnlessBrowser(ran)) return;
    expect(ran.status, ran.output).toBe(1);
    expect(ran.output).toContain("past the right edge of the artboard");
  }, 300_000);

  it("catches a board drawn by base.css instead of by its own rules (the chip finding, W2-22)", () => {
    /*
     * `Access-Chip.html` named its top bars `bar`, which is base.css's progress
     * bar: `.bar > span` outranked the board's `.acc-chip`, and every chip was a
     * green block with nothing past any edge.
     */
    const directory = scratch();
    write(
      directory,
      "Collided.html",
      `<div style="width:600px">
<style>
.bar { display:flex; align-items:center; height:44px; }
.acc-chip { display:inline-flex; height:24px; background:var(--bg2); }
</style>
<div class="bar"><span class="acc-chip">no agents</span></div>
</div>`,
    );
    const ran = audit(directory);
    if (skipUnlessBrowser(ran)) return;
    expect(ran.status, ran.output).toBe(1);
    expect(ran.output).toContain(`base.css's ".bar > span" overrides the board's ".acc-chip"`);
  }, 300_000);
});


describe("the terminal boards are measured too (TV-T17)", () => {
  it("passes a terminal board that fills its frame", () => {
    const dir = scratch();
    writeFileSync(join(dir, "Terminal.html"), TERMINAL_BOARD("none"));
    const ran = audit(dir);
    expect(ran.status, ran.output).toBe(0);
  });

  it("catches something drawn past the right edge of a terminal", () => {
    /*
     * `.app` is the 1440 px application frame and the cockpit's boards have
     * none, so every rule this file had passed them by saying nothing.
     */
    const dir = scratch();
    writeFileSync(join(dir, "Terminal.html"), TERMINAL_BOARD("past"));
    const ran = audit(dir);
    expect(ran.status).toBe(1);
    expect(ran.output).toContain("past the right edge of its terminal");
  });

  it("catches a terminal board that leaves half its rows black", () => {
    /*
     * Which is the defect this whole specification is about, drawn: a cockpit as
     * tall as its content with the rest of the screen empty.
     */
    const dir = scratch();
    writeFileSync(join(dir, "Terminal.html"), TERMINAL_BOARD("short"));
    const ran = audit(dir);
    expect(ran.status).toBe(1);
    expect(ran.output).toContain("unused");
  });

  it("passes a region whose title sits whole on its border", () => {
    const dir = scratch();
    writeFileSync(join(dir, "Region.html"), REGION_BOARD(false));
    const ran = audit(dir);
    expect(ran.status, ran.output).toBe(0);
  });

  it("catches a region that cuts its own title in half (W2-23)", () => {
    /*
     * `TUI-Access.html` hid what overflowed its regions, and a title drawn on
     * the border is half outside one: every title on the board was cut.
     */
    const dir = scratch();
    writeFileSync(join(dir, "Region.html"), REGION_BOARD(true));
    const ran = audit(dir);
    expect(ran.status).toBe(1);
    expect(ran.output).toContain(`the region title "1 Region" is cut`);
  });
});

/**
 * The cockpit's Access board draws Access at both sizes CA-U01 names (W2-23).
 *
 * Its 80×24 frame drew Session with the request overlay, so "the cockpit's
 * Access screen at 80×24" had no board, and nothing said so: the audit asks
 * whether a board fits its frame, not what it draws. A frame says what it
 * draws where the cockpit says it, on the rail, whose current entry (`on`) is
 * the screen on show; `t80` and `t120` are the frames' columns.
 */
describe("the cockpit's Access board draws Access (CA-U01, W2-23)", () => {
  it("at 80 columns and at 120", () => {
    const board = readFileSync(join(ARTBOARDS, "TUI-Access.html"), "utf8");
    const frames = board.split('<div class="term ').slice(1).map((frame) => {
      const columns = /^t(\d+)\b/.exec(frame)?.[1] ?? "no width";
      const rail = /<div class="rail"[^>]*>([\s\S]*?)<\/div>/.exec(frame)?.[1] ?? "";
      const current = (rail.split(/<span class="on"[^>]*>/)[1] ?? "")
        .replace(/<[^>]+>/g, "")
        .trim()
        .split(/\s{2,}/)[0];
      return `${columns} columns: ${current === undefined || current === "" ? "no screen marked current" : current}`;
    });
    for (const columns of ["80", "120"]) {
      expect(
        frames.some((one) => one.startsWith(`${columns} columns:`) && /\bAccess\b/.test(one)),
        `no frame of ${columns} columns draws Access; the frames draw ${JSON.stringify(frames)}`,
      ).toBe(true);
    }
  });
});

/**
 * The first-use board shows the configuration pairing gives (CA-U01, CA-U07).
 *
 * Its sample carried the credential as `YAM_AGENT`, which no MCP server reads:
 * the server reads `YAM_AGENT_KEY`, and what it holds is the credential pairing
 * answers once, not the record's `a_…` id. Copied from the board, that
 * configuration would have started a server that introduces itself as nobody.
 * So the sample is read as the JSON it is and held to what pairing gives.
 * The board shows a person's own configuration, so it is held to what pairing
 * gives an unmoved broker: this suite moves its own (W3B-26 adds the move).
 */
describe("the first-use board shows the configuration pairing gives (CA-U01)", () => {
  it("names the server, its arguments and the credential's variable as pairing does", () => {
    type Server = { command: string; args: string[]; env: Record<string, string> };
    const board = readFileSync(join(ARTBOARDS, "Access-First-Use.html"), "utf8");
    const sample = /<div class="code">([\s\S]*?)<\/div>/.exec(board)?.[1];
    expect(sample, "Access-First-Use.html has no configuration sample").toBeDefined();
    const shown = (JSON.parse(`{${sample!}}`) as { yam: Server }).yam;

    const made = pairAgent(scratch(), { name: "Claude Code", profile: "computer", by: "repo-checks" });
    const given = (pairedConfiguration(made.credential, "computer", {}) as { mcpServers: { yam: Server } }).mcpServers.yam;

    expect(shown.command).toBe(given.command);
    expect(shown.args).toEqual(given.args);
    expect(Object.keys(shown.env), "the variable the credential travels in").toEqual(Object.keys(given.env));
    for (const [name, value] of Object.entries(shown.env)) {
      expect(
        given.env[name]?.startsWith(value.replace(/…$/, "")),
        `${name} shows "${value}", which is not how a credential pairing makes begins`,
      ).toBe(true);
    }
  });
});
