/**
 * Each rule of the geometry pass and the words check bites (CA-X01, EX-N3).
 *
 * A check that passes on a broken page measures nothing. Each case below is a
 * page broken in exactly one way, and the rule that should name it does; the
 * clean page beside them is named by none. The ledger test (`see.test.ts`)
 * says what the app does wrong; these say the rules can tell.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { wordsFindings } from "@svatah/yam-screens";
import { measure } from "./see/measure.mjs";
import type { Seen } from "./see/measure.d.mts";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const STYLE = `<style>body{margin:0;font:14px/1.4 sans-serif} button{font:inherit;padding:6px 10px}</style>`;
async function rulesOn(html: string): Promise<string[]> {
  await page.setContent(`<!doctype html><html><head>${STYLE}</head><body>${html}</body></html>`);
  const seen = (await page.evaluate(measure, { tolerance: 1 })) as Seen;
  return [...new Set(seen.violations.map((one) => one.rule))].sort();
}

describe("the geometry pass", () => {
  it("names nothing on a clean page", async () => {
    expect(
      await rulesOn(`<main style="display:flex;gap:12px;flex-wrap:wrap;padding:16px">
        <label>Address <input id="a" style="width:200px"></label>
        <button id="b">Connect</button>
        <p style="width:300px">A sentence that wraps inside its box and is cut by nothing at all.</p>
      </main>`),
    ).toEqual([]);
  });

  it("overlap: an input that runs under the menu beside it (Session's address field, W2-33)", async () => {
    expect(
      await rulesOn(`<div style="display:flex;width:300px">
        <div style="flex:1 1 auto;min-width:0"><input id="url" style="min-width:200px"></div>
        <select id="adapter" style="width:200px"><option>Automatic</option></select>
      </div>`),
    ).toContain("overlap");
  });

  it("overlap: a control under a panel that takes its click", async () => {
    expect(
      await rulesOn(`<button id="under" style="margin:40px">Allow</button>
        <div style="position:fixed;left:0;top:0;width:300px;height:200px;background:#fff"><p>A panel</p></div>`),
    ).toContain("overlap");
  });

  /*
   * A control showing 1 px at the bottom of a box that scrolls, over the status
   * line: the hit test rounds its middle into the line below (W2U-67). It is
   * scrolled out of view, not drawn under anything.
   */
  it("overlap: not a 1 px sliver of a control at a scroll edge (W2U-67)", async () => {
    expect(
      await rulesOn(`<main id="sections" style="height:200px;overflow:auto"><div style="height:199px"></div><button id="copy">Copy id</button><div style="height:300px"></div></main>
        <footer id="status" style="height:40px">Who may use your sessions, and how to take it back.</footer>`),
    ).toEqual([]);
  });

  it("overlap: text drawn over text", async () => {
    expect(
      await rulesOn(`<div style="position:relative;height:40px">
        <span style="position:absolute;left:0;top:0">Could not launch the browser</span>
        <span style="position:absolute;left:20px;top:2px">Checked</span>
      </div>`),
    ).toContain("overlap");
  });

  /*
   * W3B-24: where the app is a page that scrolls, the top bar and a docked
   * request are pinned, and what scrolls under them is covered by intent, as
   * under a modal. A band across the whole of what it covers hides it; one
   * across only some of it still crosses it.
   */
  const scrolledUnder = (width: string): string => `<div style="height:2000px">
      <header style="position:sticky;top:0;height:60px;width:${width};background:#fff;z-index:2"><button>Stop</button> <span>Project: fixtures</span></header>
      <div style="height:400px"></div>
      <p id="under">Yam could not reach this desktop's accessibility service.</p>
    </div>`;
  it("overlap: not what scrolls under a band pinned across it (W3B-24)", async () => {
    await page.setContent(`<!doctype html><html><head>${STYLE}</head><body>${scrolledUnder("100%")}</body></html>`);
    await page.evaluate(() => window.scrollTo(0, document.getElementById("under")!.offsetTop - 30));
    const seen = (await page.evaluate(measure, { tolerance: 1 })) as Seen;
    expect(seen.violations.filter((one) => one.rule === "overlap")).toEqual([]);
  });
  it("overlap: still what a pinned band covers only some of (W3B-24)", async () => {
    await page.setContent(`<!doctype html><html><head>${STYLE}</head><body>${scrolledUnder("200px")}</body></html>`);
    await page.evaluate(() => window.scrollTo(0, document.getElementById("under")!.offsetTop - 30));
    const seen = (await page.evaluate(measure, { tolerance: 1 })) as Seen;
    expect(seen.violations.map((one) => one.rule)).toContain("overlap");
  });

  it("clip: a label cut by a box that hides its overflow", async () => {
    expect(await rulesOn(`<div id="cell" style="width:80px;overflow:hidden;white-space:nowrap">Revoke what it may do for Claude Code</div>`)).toContain("clip");
  });

  it("clip: an ellipsis is a cut too", async () => {
    expect(await rulesOn(`<div id="cell" style="width:80px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">a long agent name here</div>`)).toContain("clip");
  });

  it("clip: a shortened value is allowed when its whole is a hover away and it can be copied", async () => {
    expect(
      await rulesOn(`<div><span id="v" title="~/Workspace/a/very/long/folder/name" style="display:inline-block;width:80px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">~/Workspace/a/very/long/folder/name</span>
        <button data-copy style="margin-left:8px">Copy</button></div>`),
    ).toEqual([]);
  });

  it("clip: shortened with a title but nothing to copy it with is still a cut", async () => {
    expect(
      await rulesOn(`<span id="v" title="~/Workspace/a/very/long/folder/name" style="display:inline-block;width:80px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">~/Workspace/a/very/long/folder/name</span>`),
    ).toContain("clip");
  });

  /* A field's placeholder is drawn by the field, not by a node (W2U-20): Import's said "The prototype's databas". */
  it("clip: a placeholder wider than its field (W2U-20)", async () => {
    expect(await rulesOn(`<label>Prototype database <input id="source" placeholder="The prototype's database folder" style="width:120px"></label>`)).toContain("clip");
  });

  it("clip: a placeholder its field has room for, or one a value has replaced, is not cut", async () => {
    expect(
      await rulesOn(`<label>Prototype database <input id="source" placeholder="The prototype's database folder" style="width:320px"></label>
        <label>Address <input id="url" placeholder="https://example.com/a/long/address/of/a/page" value="https://x.dev" style="width:120px"></label>`),
    ).toEqual([]);
  });

  it("reach: a control outside a box that hides its overflow and cannot scroll", async () => {
    expect(
      await rulesOn(`<div style="width:200px;height:60px;overflow:hidden"><div style="height:200px"></div><button id="lost">Stop every agent</button></div>`),
    ).toContain("reach");
  });

  it("reach: the same control inside a box that scrolls is reachable", async () => {
    expect(
      await rulesOn(`<div style="width:200px;height:60px;overflow:auto"><div style="height:200px"></div><button id="found">Stop every agent</button></div>`),
    ).toEqual([]);
  });

  /*
   * A box styled to scroll is not a box that brings everything into view
   * (W2U-66). These are the independent check's: a table in its sideways
   * scroller (so its other axis is `auto` too) inside a section cut to its
   * header row, and a list styled to scroll that is 20 px high and wholly
   * below what its parent shows.
   */
  const TABLE = `<div class="wrap" style="overflow-x:auto"><table style="border-collapse:collapse"><thead><tr><th style="height:30px">Agent</th><th></th></tr></thead>
    <tbody><tr><td style="height:40px">Claude Code</td><td><button id="stop-claude">Stop Claude Code</button></td></tr>
    <tr><td style="height:40px">cursor</td><td><button id="stop-cursor">Stop cursor</button></td></tr></tbody></table></div>`;

  it("reach: a table's Stop buttons in a section cut to its header row (W2U-66)", async () => {
    expect(await rulesOn(`<section style="width:400px"><h2>Agents</h2><div id="body" style="max-height:40px;overflow:hidden">${TABLE}</div></section>`)).toContain("reach");
  });

  it("reach: the same table in a section that scrolls is reachable", async () => {
    expect(await rulesOn(`<section style="width:400px"><h2>Agents</h2><div id="body" style="max-height:80px;overflow-y:auto">${TABLE}</div></section>`)).toEqual([]);
  });

  it("reach: a control in a list that scrolls, itself below what its parent shows (W2U-66)", async () => {
    expect(
      await rulesOn(`<div id="work" style="width:300px;height:120px;overflow:hidden;display:flex;flex-direction:column">
        <div style="flex:none;height:140px">What do you want to connect to?</div>
        <div id="discovery" style="flex:none;height:20px;overflow-y:auto"><button id="check">Check again</button><div style="height:200px"></div></div>
      </div>`),
    ).toContain("reach");
  });

  it("clip: a box that scrolls down still cuts a line too wide for it (W2U-66)", async () => {
    expect(
      await rulesOn(`<div id="work" style="width:120px;height:60px;overflow-x:hidden;overflow-y:auto;white-space:nowrap">Revoke what it may do for Claude Code<div style="height:200px"></div></div>`),
    ).toContain("clip");
  });

  it("reach: a control past the side of a box that scrolls only down (W2U-66)", async () => {
    expect(
      await rulesOn(`<div style="width:160px;height:60px;overflow-x:hidden;overflow-y:auto"><div style="display:flex;width:400px"><span style="flex:none;width:200px">What to connect to</span><button id="lost">Connect</button></div><div style="height:200px"></div></div>`),
    ).toContain("reach");
  });

  /*
   * Past the edge of a box that scrolls sideways is out of sight (W2U-85; the
   * wave 3a verification, W3A-68). A Mac draws no scroll bar until a person is
   * already scrolling, so nothing says there is more: the pass counted a
   * control or a sentence there as one a scroll brings into view, and Access's
   * Stop 132 px past its table's box, Flows' lint cut at the right and the API
   * screen's header values 51 px past theirs all passed.
   */
  const SIDEWAYS = `<section style="width:260px"><div id="wrap" style="overflow-x:auto"><table style="border-collapse:collapse"><tbody>
    <tr><td style="min-width:180px">Claude Code</td><td><button id="stop-claude" style="white-space:nowrap">Stop Claude Code</button></td></tr></tbody></table></div></section>`;

  it("reach: a table's Stop past the edge of the box that scrolls it sideways (W2U-85)", async () => {
    expect(await rulesOn(SIDEWAYS)).toContain("reach");
  });

  it("clip: a sentence past the edge of a box that scrolls sideways (W2U-85)", async () => {
    expect(
      await rulesOn(`<div id="lint" style="width:220px;overflow-x:auto"><p style="width:420px;margin:0">user.password reads a value that is not set, and running will need it.</p></div>`),
    ).toContain("clip");
  });

  it("reach and clip: not what is inside the edge of a box that scrolls sideways", async () => {
    expect(
      await rulesOn(`<div id="wrap" style="width:300px;overflow-x:auto"><p style="margin:0">Claude Code</p><button id="stop">Stop</button><div style="width:600px;height:1px"></div></div>`),
    ).toEqual([]);
  });

  it("in-view: a request's answer scrolled out of its panel (W2U-13)", async () => {
    expect(
      await rulesOn(`<div id="panel" style="width:300px;height:90px;overflow:auto"><p style="height:200px;margin:0">Claude Code wants to start bash -c npm run build</p><button id="allow" data-in-view="true">Allow once</button></div>`),
    ).toContain("in-view");
  });

  it("in-view: the same answer kept under the part that scrolls is seen whole", async () => {
    expect(
      await rulesOn(`<div id="panel" style="width:300px;height:120px;display:flex;flex-direction:column"><div style="flex:1 1 auto;min-height:0;overflow:auto"><p style="height:200px;margin:0">Claude Code wants to start bash -c npm run build</p></div><button id="allow" data-in-view="true" style="flex:none">Allow once</button></div>`),
    ).toEqual([]);
  });

  /*
   * A short word drawn across two lines (W2U-14): what the tables did with
   * `overflow-wrap: anywhere` once a column was squeezed — "Scor/e", "0.9/8".
   */
  it("broken-word: a column squeezed until its words break (W2U-14)", async () => {
    expect(
      await rulesOn(`<table style="width:30px;border-collapse:collapse"><tr><th style="overflow-wrap:anywhere;padding:0 4px">Score</th></tr><tr><td style="overflow-wrap:anywhere;padding:0 4px">0.98</td></tr></table>`),
    ).toContain("broken-word");
  });

  it("broken-word: not an address broken where its punctuation lets it, nor a token too long to keep whole", async () => {
    expect(
      await rulesOn(`<div style="width:110px;overflow-wrap:break-word">127.0.0.1:4173/<wbr>checkout</div>
        <div style="width:110px;overflow-wrap:anywhere">c32f8769e1d04b6a9f3e2b7a</div>`),
    ).toEqual([]);
  });

  /*
   * An agent's argument wider than its line on its own must break, and is
   * drawn carrying on, indented under its first line (W2U-15): that is not a
   * broken word. The same break with no indent reads as a new argument, and
   * is one.
   */
  const ARGUMENT = (indent: string): string =>
    `<p style="width:60px;margin:0;font:13px/1.5 monospace"><span class="sv-ask-scope" style="display:inline-block;max-width:100%"><span class="sv-ask-arg" style="display:inline-block;max-width:100%;box-sizing:border-box;overflow-wrap:break-word;${indent}">abcdefghijklmn</span></span></p>`;
  it("broken-word: not an agent's argument too wide for its line, carried on indented (W2U-15)", async () => {
    expect(await rulesOn(ARGUMENT("padding-left:2ch;text-indent:-2ch"))).not.toContain("broken-word");
  });

  it("broken-word: an agent's argument that carries on where a new one would start (W2U-15)", async () => {
    expect(await rulesOn(ARGUMENT(""))).toContain("broken-word");
  });

  /*
   * A sentence that fell into a narrow column of a wide box (W2U-19): Record's
   * Decisions, an item of a list whose items are three-column grids. The
   * column was 62 px; it is given in `ch` (7.5ch, 61 px in Menlo), so no two
   * words fit in it in whatever mono face the system has: in Windows' Consolas
   * "has been" fits in 62 px.
   */
  it("word-per-line: a sentence in the narrow first column of a wide grid (W2U-19)", async () => {
    expect(
      await rulesOn(`<ol style="width:600px;padding:0;margin:0;list-style:none;font:13.5px/20px monospace"><li id="none" style="display:grid;grid-template-columns:7.5ch 58px minmax(0,1fr)">Nothing has been decided yet.</li></ol>`),
    ).toContain("word-per-line");
  });

  it("word-per-line: not the same sentence as a line of its own, nor lines a block draws as written", async () => {
    expect(
      await rulesOn(`<ol style="width:600px;padding:0;margin:0;list-style:none"><li id="none" style="display:block">Nothing has been decided yet.</li></ol>
        <pre id="tree">WebArea
heading
textbox
button</pre>`),
    ).toEqual([]);
  });

  /* A part's heading drawn bigger than the screen's title (W2U-21): an `h2` at the browser's own size. */
  it("heading: a heading larger than the screen's title (W2U-21)", async () => {
    expect(await rulesOn(`<main><h1 id="title" style="font-size:16px">Session</h1><section><h2 id="part">What you can connect to here</h2></section></main>`)).toContain("heading");
  });

  it("heading: not a part's heading drawn smaller than the title", async () => {
    expect(await rulesOn(`<main><h1 id="title" style="font-size:16px">Session</h1><section><h2 id="part" style="font-size:13px">What you can connect to here</h2></section></main>`)).toEqual([]);
  });

  /* A disabled primary in the dark theme (W2U-25): the brand's mint at half opacity over the page. */
  it("disabled: a disabled button whose fill stands out as an enabled one's does (W2U-25)", async () => {
    expect(
      await rulesOn(`<div style="background:#111613;padding:20px"><button id="say" disabled style="background:#7cc9ae;border:1px solid #7cc9ae;color:#0c211a;opacity:.5">Say it</button>
        <button id="heal" style="background:#1e2821;border:1px solid #3b483f;color:#e3e9e2">Heal from bind failures</button></div>`),
    ).toContain("disabled");
  });

  it("disabled: not one drawn faint, as a disabled control is", async () => {
    expect(
      await rulesOn(`<div style="background:#111613;padding:20px"><button id="say" disabled style="background:#1e2821;border:1px solid #3b483f;color:#c2cdc4;opacity:.5">Say it</button>
        <button id="heal" style="background:#7cc9ae;border:1px solid #7cc9ae;color:#0c211a">Heal from bind failures</button></div>`),
    ).toEqual([]);
  });

  /* W3A-89: Runs drew a caption, "Runs", over its table under the title "Runs". */
  it("repeat: a table's caption that says what the screen's title says (W3A-89)", async () => {
    const table = (caption: string): string =>
      `<main><h1 id="toolbar-title">Runs</h1><table id="runs" style="width:400px"><caption>${caption}</caption><thead><tr><th>Run</th></tr></thead><tbody><tr><td>comp</td></tr></tbody></table></main>`;
    expect(await rulesOn(table("Runs"))).toEqual(["repeat"]);
    expect(await rulesOn(table("Runs that failed today"))).toEqual([]);
    expect(await rulesOn(table(`<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Runs</span>`))).toEqual([]);
  });

  /* W3A-89: on Linux no permission is given to a program, and "Given to" said "—" on every row. */
  it("empty-column: a column whose every row says — (W3A-89)", async () => {
    const table = (given: string[]): string =>
      `<table id="os"><thead><tr><th>Permission</th><th>Given to</th></tr></thead><tbody>${given.map((one, at) => `<tr><td>Row ${at}</td><td>${one}</td></tr>`).join("")}</tbody></table>`;
    expect(await rulesOn(table(["—", "—", "—"]))).toEqual(["empty-column"]);
    expect(await rulesOn(table(["Yam", "—", "—"]))).toEqual([]);
  });

  /* W3A-89: "Given to" drawn "Given / to" at 1280. */
  it("word-per-line: a column's header of two words, a word to a line (W3A-89)", async () => {
    expect(await rulesOn(`<table id="os" style="width:120px;table-layout:fixed"><thead><tr><th style="width:40px">Given to</th><th>Permission</th></tr></thead><tbody><tr><td>—</td><td>A</td></tr></tbody></table>`)).toEqual(["word-per-line"]);
    expect(await rulesOn(`<table id="os"><thead><tr><th>Given to</th><th>Permission</th></tr></thead><tbody><tr><td>—</td><td>A</td></tr></tbody></table>`)).toEqual([]);
  });

  /* W3A-89: the window a project did not open in, with "Open a project…" and its alert's "Choose another folder" both primary. */
  it("primary: two primary actions in sight (W3A-89)", async () => {
    expect(await rulesOn(`<main style="padding:20px"><button id="open" class="sv-btn sv-btn-primary">Open a project…</button> <button id="choose" class="sv-btn sv-btn-primary">Choose another folder</button></main>`)).toEqual(["primary"]);
    expect(await rulesOn(`<main style="padding:20px"><button id="open" class="sv-btn sv-btn-default">Open a project…</button> <button id="choose" class="sv-btn sv-btn-primary">Choose another folder</button></main>`)).toEqual([]);
  });

  it("target: two 16 px buttons side by side", async () => {
    expect(
      await rulesOn(`<div style="padding:20px"><button id="x" style="width:16px;height:16px;padding:0">×</button><button id="y" style="width:16px;height:16px;padding:0">+</button></div>`),
    ).toContain("target");
  });

  it("target: one 16 px button with room around it is allowed (the spacing exception)", async () => {
    expect(await rulesOn(`<div style="padding:40px"><button id="x" style="width:16px;height:16px;padding:0">×</button></div>`)).toEqual([]);
  });
});

describe("the words check", () => {
  const rules = (text: string, where: { code?: boolean; yours?: boolean } = {}): string[] => wordsFindings(text, where).map((one) => one.rule);

  it("names nothing in a person's sentence", () => {
    expect(rules("Claude Code wants to start npm run build. Allow it once, or until it disconnects.")).toEqual([]);
    expect(rules("Expires in 9 minutes")).toEqual([]);
    expect(rules("Open http://127.0.0.1:4173/checkout")).toEqual([]);
  });
  it("adapter-name", () => expect(rules("playwright, http, ax, appium, process — enter a target above")).toContain("adapter-name"));
  it("permission-id", () => expect(rules("asked: program.start npm run build")).toContain("permission-id"));
  it("task-id", () => expect(rules("OS permissions are listed here from wave 2 (CA-U06)")).toContain("task-id"));
  it("process-id", () => expect(rules("67187 · this one")).toContain("process-id"));
  it("path", () => expect(rules("/var/folders/k8/c2g_8tx51kg/T/yam-shots-8CPg9d/.broker")).toContain("path"));
  it("id-as-label", () => expect(rules("Request AR_45D98AD0EFC6DB0A91ED306C")).toContain("id-as-label"));
  it("target-key", () => expect(rules("Claude Code controlling app:TextEdit")).toContain("target-key"));
  it("iso-time", () => expect(rules("Expires 2026-10-10T23:52:34.903Z")).toContain("iso-time"));
  it("exception", () => expect(rules("Could not launch chromium: browserType.launch: Executable doesn't exist at …")).toContain("exception"));
  it("service-address", () => expect(rules("service 127.0.0.1:61561")).toContain("service-address"));
  // W3A-89: the window a project did not open in said "a file the CLI also reads or writes".
  it("developer-word", () => {
    expect(rules("Everything this window shows is a file the CLI also reads or writes.")).toContain("developer-word");
    expect(rules("run yam ui in a terminal of your own")).toEqual([]);
  });
  // W5-1265: vw's words probe found Agents and tools' "0 exposed · 0 refused · 0 invocations" and "Each invocation is a deterministic run with an audit record." let through.
  it("developer-word: a tool server's words (W5-1265)", () => {
    for (const said of ["0 exposed · 0 refused · 0 invocations", "Each invocation is a deterministic run with an audit record.", "Every exposed story is safe to repeat.", "Open the invocation's run"]) {
      expect(rules(said), said).toContain("developer-word");
    }
    expect(rules("run yam tool serve --expose to choose them")).toEqual([]);
    expect(rules("yam tool serve --expose", { code: true })).toEqual([]);
  });
  it("retired-term: each word the glossary retired (CA-X06)", () => {
    for (const said of ["Connect surface", "Adapter", "Brokers · a stop reaches every one", "0 grants", "held by yam cli, the holder", "Unattributed command line"]) {
      expect(rules(said), said).toContain("retired-term");
    }
  });
  it("retired-term: but not inside a command, typed or quoted in a sentence", () => {
    expect(rules("yam surface targets --adapter playwright", { code: true })).toEqual([]);
    expect(rules("Run yam surface targets in a terminal to see why.")).toEqual([]);
    expect(rules("Run yam access grant to allow one.")).toEqual([]);
  });
  it("a command keeps its command words, not its identifiers", () => {
    expect(rules("yam surface connect --adapter playwright", { code: true })).toEqual([]);
    expect(rules("yam access approve ar_7f3c", { code: true })).toContain("id-as-label");
  });
  it("the person's own content is theirs", () => {
    expect(rules("/Users/someone/.ssh", { yours: true })).toEqual([]);
  });
  /*
   * X11's own names, and an adapter's or a package's, are a developer's words
   * (EX-04; the wave 3a verification, W3A-08). Wave 3a draws X11's readiness
   * rows as The screen, Mouse and keys, App windows and Screen helper, and
   * keeps the extensions' names to the doctor; its contract puts "XTEST", "X
   * Resource extension" and an adapter id into those strings and expects the
   * passes to fail, and no rule knew any of them.
   */
  it("x11-term: a name from inside X11 (W3A-08)", () => {
    for (const said of ["moving the pointer through XTEST", "telling which app owns a window through the X Resource extension", "XResQueryClientIds did not answer", "No libXRes.so.1 on this computer.", "the Xvfb on :99", "a keysym this keyboard has no key for", "keycode 8 was remapped", "XGrabKey failed", "its WM_CLASS says Firefox", "_NET_WM_PID 4121", "an override-redirect window"]) {
      expect(rules(said), said).toContain("x11-term");
    }
  });
  /*
   * What W3A-08's rule still let through (W3A-80, the wave 3a verification's
   * re-check of W2U-56, W2U-57 and W2U-65): X11's error names and the text
   * Xlib prints with them, the calls the helper makes, the root window's
   * properties, the focus's and the modifiers' own names, and the server and
   * the variable that name it. None is drawn in 3a; the readiness lines keep
   * them to the doctor, and a person reads "The screen".
   */
  it("x11-term: what W3A-08's rule still missed (W3A-80)", () => {
    for (const said of ["BadWindow (invalid Window parameter).", "X Error of failed request: BadAccess (attempt to access private resource denied).", "BadMatch", "XTestFakeKeyEvent failed", "XKeysymToKeycode gave 0", "XQueryTree did not answer", "_NET_ACTIVE_WINDOW is not set", "the focus is PointerRoot", "XFixes is missing", "RANDR reports two outputs", "xdotool moved it", "Mod4 is held", "Super_L is still down", "the X server went away", "DISPLAY is ':99'"]) {
      expect(rules(said), said).toContain("x11-term");
    }
    for (const said of ["Display settings", "the display", "Bad request", "Press Super to open the launcher", "a mod key", "an XPath selector", "Xcode", "Server stopped"]) {
      expect(rules(said), said).toEqual([]);
    }
  });
  it("x11-term: not the words a person reads instead, nor a command", () => {
    for (const said of ["The screen", "Mouse, keys", "App windows", "Screen helper", "moving the pointer and typing on this display", "telling which app owns a window", "running the small program that points, types and takes screenshots", "No application window has the keyboard.", "Another program already uses Ctrl+Alt+Shift+Escape, so it does not stop agents here."]) {
      expect(rules(said), said).toEqual([]);
    }
    expect(rules("xdpyinfo -queryExtensions | grep XTEST", { code: true })).toEqual([]);
  });
  /*
   * macOS's own names (W4-xx): wave 4's contract puts a macOS internal name —
   * kTCCServiceAccessibility, then CGDirectDisplayID — into one of its states'
   * strings and expects the passes to fail, and no rule knew any of them: the
   * app's pass and the cockpit's drew both and found nothing. A person reads
   * Accessibility, Screen Recording, the main display.
   */
  /*
   * Wayland's own names (W5-1262): contract step 9 puts each into a drawn
   * string and expects the words pass to fail, and no rule knew one of them.
   * A person reads "the screen-sharing dialog", "GNOME", "Wayland".
   */
  it("wayland-term: a name from inside Wayland and its desktop (W5-1262)", () => {
    for (const said of [
      "the portal did not answer",
      "the ScreenCast portal",
      "xdg-desktop-portal is not running",
      "PipeWire gave no frame",
      "pipewire stopped",
      "D-Bus said no",
      "no dbus session",
      "org.freedesktop.portal.RemoteDesktop refused",
      "mutter refused it",
      "Mutter's keyboard",
      "GNOME Shell crashed",
      "XWayland windows",
      "the restore token was lost",
    ]) {
      expect(rules(said), said).toContain("wayland-term");
    }
    for (const said of ["Wayland", "GNOME", "the screen-sharing dialog", "a GNOME Terminal", "Ubuntu on Xorg", "important", "a shell", "a restore point"]) {
      expect(rules(said).filter((one) => one === "wayland-term"), said).toEqual([]);
    }
  });
  it("macos-term: a name from inside macOS (W4-39's mutation)", () => {
    for (const said of [
      "pointing and typing, as kTCCServiceAccessibility allows",
      "Yam cannot watch CGDirectDisplayID 1 for a person's hand",
      "CGEventPost was refused",
      "CGPreflightListenEventAccess said no",
      "AXIsProcessTrusted is false",
      "its AXRole is AXButton",
      "NSEvent's monitor did not start",
      "the TCC database says no",
      "SecureEventInput is on",
      "IOHIDCheckAccess denied it",
    ]) {
      expect(rules(said), said).toContain("macos-term");
    }
    for (const said of ["Accessibility", "Screen Recording", "Input Monitoring", "Typing", "Computer control", "the main display", "Display 2", "A password field has asked macOS to keep every key from other programs (Secure Event Input)", "AX-17", "CGI scripts", "NSFW"]) {
      expect(rules(said).filter((one) => one === "macos-term"), said).toEqual([]);
    }
  });
  /*
   * The rest of what the macOS helper calls (the revert round, re-checking
   * W4-39): the accessibility API's element calls, its constants and Core
   * Graphics', ScreenCaptureKit and its classes, the HID constants and the
   * text input sources' calls. Each passed, though no person reads any.
   */
  it("macos-term: the accessibility API's element calls, the system's constants, ScreenCaptureKit and its classes (W4-113)", () => {
    for (const said of [
      "AXUIElementCopyAttributeValue failed",
      "AXUIElement for the window",
      "AXUIElementCreateSystemWide",
      "kAXErrorAPIDisabled",
      "kAXTrustedCheckOptionPrompt",
      "kCGWindowOwnerName",
      "kCGEventSourceStateHIDSystemState",
      "SCShareableContent has no display",
      "SCStreamConfiguration",
      "ScreenCaptureKit refused",
      "kIOHIDRequestTypeListenEvent",
      "TISCopyCurrentKeyboardInputSource",
      "TISGetInputSourceProperty",
      "kTISPropertyUnicodeKeyLayoutData",
      "CFArrayGetValueAtIndex",
      "the CoreGraphics call",
      "ApplicationServices is missing",
    ]) {
      expect(rules(said), said).toContain("macos-term");
    }
    for (const said of [
      "Screen Recording",
      "screen capture",
      "Screen Capture",
      "the keyboard's input source",
      "SCSI",
      "SCUBA gear",
      "TIS",
      "kHz",
      "kWh",
      "kCal",
      "AXA",
      "AXE",
      "CFO",
      "CFL bulbs",
      "Core Graphics",
      "Application Services",
      "Carbon copy",
      "Foundation",
      "the app's kit",
    ]) {
      expect(rules(said).filter((one) => one === "macos-term"), said).toEqual([]);
    }
  });
  it("package-name: an adapter's or a package's own name (W3A-08)", () => {
    for (const said of ["The whole screen (adapter-display)", "@svatah/yam-adapter-display is not installed", "from @svatah/yam-screens"]) {
      expect(rules(said), said).toContain("package-name");
    }
    expect(rules("Project: yam-fixtures")).toEqual([]);
    // A package a command in the sentence runs is the command's.
    expect(rules("No MCP handshake has been tried. Test the connection starts npx -y @svatah/yam-mcp as a client would.")).toEqual([]);
    expect(rules("Install it with npm install -g @svatah/yam.")).toEqual([]);
  });

  /*
   * W2U-17: what the rules said they caught and did not. Each string was on a
   * screen at ff45ec6, or is one the CA-X01 check showed the rules let through
   * (its x01 item 5): the passes were clean because the rules were blind.
   */
  describe("what the rules missed (W2U-17)", () => {
    it("task-id: a requirement id with a part between its letters and its number", () => {
      for (const said of ["Every exposed story is idempotent (REQ-AUTO-8).", "never reaches a prompt, the audit, a result, a trace or a screenshot (REQ-NFR-6)", "REQ-ADE-10"]) {
        expect(rules(said), said).toContain("task-id");
      }
    });
    it("backtick: a command marked for a document and drawn with its marks", () => {
      for (const said of ["No runs yet. `yam run` writes one.", "no flow files · run `yam init` to write one"]) expect(rules(said), said).toContain("backtick");
      expect(rules("No runs yet. yam run writes one.")).toEqual([]);
    });
    it("service-address: the service's address without the word service", () => {
      for (const said of ["Yam is running at 127.0.0.1:61561", "http://127.0.0.1:55702"]) expect(rules(said), said).toContain("service-address");
      // A page a person connected to is theirs to see, with its address.
      expect(rules("Page · 127.0.0.1:4173/checkout")).toEqual([]);
      expect(rules("Connected to http://localhost:5173")).toEqual([]);
    });
    it("id-as-label: an id with no prefix the rule knew, or a short one", () => {
      for (const said of ["Request 45d98ad0efc6db0a91ed306c", "session 1a2b3c4d5e6f", "ses_1a2b3c", "belongs to snapshot snap_1"]) {
        expect(rules(said), said).toContain("id-as-label");
      }
      expect(rules("Run comp · 7 steps · 9.29 s")).toEqual([]);
    });
    it("process-id: a process id written with a colon", () => expect(rules("pid: 4121")).toContain("process-id"));
    it("path: where a program or an app is installed", () => {
      for (const said of ["/opt/homebrew/bin/node", "/Applications/Yam Test.app/Contents/Resources/app.asar"]) expect(rules(said), said).toContain("path");
    });
    it("iso-time: a timestamp with a space where its T was", () => expect(rules("Expires 2026-10-10 23:52:34")).toContain("iso-time"));
    it("exception: an error's code, and what a program throws", () => {
      for (const said of ["Error: connect EHOSTUNREACH 10.0.0.7:443", "getaddrinfo ENOTFOUND example.com", "Cannot read properties of null (reading 'name')"]) {
        expect(rules(said), said).toContain("exception");
      }
    });
  });
});
