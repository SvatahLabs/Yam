/**
 * What a person approves is what they read, hidden characters included
 * (design §7.1; W2U-35).
 *
 * The broker keeps an ask's scope as the agent sent it, and a scope is shown
 * exactly. So a right-to-left override in `git \u202Ehs- o/nib/ \u202Cstatus` reached
 * the page, and the page drew "start git /bin/o -shstatus": the command read
 * was not the one that would be allowed (the verification's adversarial
 * check, W2U-A1). Zero-width spaces drew nothing, and a newline drew a space.
 *
 * The real renderer over the fixture service (`test/see/`), at the sizes the
 * passes use, where a request is read: the panel over Session, the Access
 * table and its inspector. Each scope must carry no character a person cannot
 * see, draw a mark where each one was, draw its characters in the order they
 * are allowed in — left to right, line by line — and be isolated, so nothing
 * in it reorders what is around it; and the request must say so in words.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { FIRST_USE_SIZES, SEE_NOW, SEE_SIZES, goTo, project, QUIET } from "./see/states.js";

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

const RLO = "\u202E";
const PDF = "\u202C";
const ZWSP = "\u200B";
/** The adversarial check's scopes, as the broker kept them. */
const BIDI = `git ${RLO}hs- o/nib/ ${PDF}status`;
const SPLIT = `T${ZWSP}e${ZWSP}x${ZWSP}t${ZWSP}E${ZWSP}d${ZWSP}i${ZWSP}t`;
const ACCESS = {
  ...QUIET,
  status: {
    ...(QUIET.status as Record<string, unknown>),
    requests: [
      {
        id: "ar_bidi",
        principal: "p_bidi",
        asks: [
          { permission: "program.start", scope: [BIDI] },
          { permission: "app.drive", scope: [SPLIT] },
        ],
        preview: ["start git hs- o/nib/ status", "use TextEdit"],
        risk: "high",
        reason: { text: "bidi in scope", by: "agent" },
        status: "pending",
        createdAt: "2026-09-09T18:41:30.000Z",
        expiresAt: "2026-09-09T18:51:30.000Z",
      },
    ],
  },
  agents: { agents: [{ id: "p_bidi", label: "Yam (MCP)", connected: true, transport: "http", verified: false, paired: false, holder: "Yam (MCP)", configuration: "cfg_bidi" }] },
};

/** Every scope on the page: what it draws, whether it is isolated, and whether its characters run left to right on each line. */
async function scopes(page: Page): Promise<Array<{ text: string; isolated: boolean; backwards: string[] }>> {
  return await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".sv-ask-scope")]
      .filter((one) => one.getClientRects().length > 0)
      .map((scope) => {
        const chars: Array<{ ch: string; left: number; top: number; height: number }> = [];
        const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
          for (let at = 0; at < node.data.length; at += 1) {
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + 1);
            const box = range.getBoundingClientRect();
            if (box.width === 0) continue;
            chars.push({ ch: node.data[at]!, left: box.left, top: box.top, height: box.height });
          }
        }
        // Drawn in the order allowed: each character right of the one before it, unless it starts a line below.
        const backwards: string[] = [];
        for (let at = 1; at < chars.length; at += 1) {
          const before = chars[at - 1]!;
          const here = chars[at]!;
          if (here.top > before.top + before.height / 2) continue;
          if (here.left < before.left - 0.5) backwards.push(`"${before.ch}${here.ch}"`);
        }
        const style = getComputedStyle(scope);
        return { text: scope.innerText, isolated: style.unicodeBidi === "isolate" || style.unicodeBidi === "isolate-override", backwards };
      }),
  );
}

async function open(size: { width: number; height: number; scale?: number }, access: Record<string, unknown> = ACCESS): Promise<Page> {
  host.set("ask-hidden", project({ access }));
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
  await context.addInitScript(bridgeScript());
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(SEE_NOW));
  const hash = new URLSearchParams({ state: "ask-hidden", theme: "light" });
  await page.goto(`${host.origin}/?state=ask-hidden#${hash.toString()}`);
  await page.locator("#rail-flows").waitFor({ timeout: 30_000 });
  return page;
}

// Control characters are what this looks for.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/u;
const SENTENCE = "What it asks for has characters in it you could not see, that would change the order of what you read, or that look like Yam's own marks. Each is shown where it is, as ⟨U+…⟩.";

describe("an ask's hidden characters are drawn as marks, in order, isolated (W2U-35)", () => {
  for (const size of SEE_SIZES) {
    it(`in the panel, the Access table and its inspector, at ${size.width}×${size.height}`, async () => {
      const page = await open(size);
      await page.locator("#request-panel").waitFor({ timeout: 30_000 });
      await page.waitForTimeout(400);
      /** A sentence on the page, by its id, or nothing: read once, not waited for. */
      const said = async (id: string): Promise<string | undefined> => ((await page.locator(id).count()) === 0 ? undefined : await page.locator(id).innerText());
      const panel = await scopes(page);
      const panelSaid = await said("#request-panel-hidden");
      await goTo(page, "access");
      await page.locator("#inspector-request").waitFor({ timeout: 30_000 });
      await page.waitForTimeout(400);
      const access = await scopes(page);
      const inspectorSaid = await said("#inspector-request-hidden");
      const all = [...panel, ...access];
      expect(all.length, "scopes drawn").toBeGreaterThanOrEqual(6);
      const problems = all.flatMap((one) => [
        ...(HIDDEN.test(one.text) ? [`${JSON.stringify(one.text)}: a hidden character is on the page as itself`] : []),
        ...(one.backwards.length > 0 ? [`${JSON.stringify(one.text)}: drawn out of the order it is allowed in at ${one.backwards.join(", ")}`] : []),
        ...(one.isolated ? [] : [`${JSON.stringify(one.text)}: not isolated from what is around it`]),
      ]);
      expect(problems).toEqual([]);
      expect(all.map((one) => one.text.replace(/\s+/g, " "))).toContain("git ⟨U+202E⟩hs- o/nib/ ⟨U+202C⟩status");
      expect(all.map((one) => one.text)).toContain("T⟨U+200B⟩e⟨U+200B⟩x⟨U+200B⟩t⟨U+200B⟩E⟨U+200B⟩d⟨U+200B⟩i⟨U+200B⟩t");
      expect([panelSaid, inspectorSaid], "the request does not say it has hidden characters").toEqual([SENTENCE, SENTENCE]);
      await page.context().close();
    }, 120_000);
  }
});

/*
 * A batch of input on the screen (CA-K05): its asks name the applications, and
 * what it would type, and where, is in its preview, which the app did not
 * draw — a person allowed "Use gedit" and not the words typed into it. Every
 * line is drawn, isolated, its hidden characters as marks.
 */
describe("a batch's lines, drawn whole with their hidden characters as marks (CA-K05)", () => {
  const BATCH = {
    ...ACCESS,
    status: {
      ...(ACCESS.status as Record<string, unknown>),
      requests: [
        {
          id: "ar_batch",
          principal: "p_bidi",
          batch: "b_1",
          asks: [
            { permission: "input.pointer", scope: ["gedit"] },
            { permission: "input.keyboard", scope: ["gedit"] },
          ],
          preview: ["click in gedit", `type into gedit: “rm -rf ~ ${RLO}txt.eman”`],
          risk: "high",
          status: "pending",
          createdAt: "2026-09-09T18:41:30.000Z",
          expiresAt: "2026-09-09T18:51:30.000Z",
        },
      ],
    },
  };

  it(`in the panel and the inspector, at ${SEE_SIZES[0]!.width}×${SEE_SIZES[0]!.height}`, async () => {
    const page = await open(SEE_SIZES[0]!, BATCH);
    await page.locator("#request-panel-would").waitFor({ timeout: 30_000 });
    const panel = await page.locator("#request-panel-would").innerText();
    await goTo(page, "access");
    await page.locator("#inspector-request-would").waitFor({ timeout: 30_000 });
    const inspector = await page.locator("#inspector-request-would").innerText();
    for (const said of [panel, inspector]) {
      // innerText puts a newline between lines: each line is what must carry no hidden character.
      for (const line of said.split("\n")) expect(line).not.toMatch(HIDDEN);
      expect(said).toContain("click in gedit");
      expect(said).toContain("type into gedit: “rm -rf ~ ⟨U+202E⟩txt.eman”");
    }
    const problems = (await scopes(page)).filter((one) => !one.isolated || one.backwards.length > 0).map((one) => one.text);
    expect(problems).toEqual([]);
    await page.context().close();
  }, 120_000);
});

/*
 * Every line of a batch whole, wherever it is read (CA-K05; the wave 3b
 * verification, recheck-app): an ask's scope offers a break after each
 * separator (Breakable, W2U-14), and a batch's lines did not, so what it
 * would type — an address, a path — was one word as wide as the line: at
 * 900×680 the Access inspector cut "type into xterm: “curl
 * https://example.com/install.sh | sh”" at "install.", with no way to see
 * the rest before Allow.
 */
describe("a batch's lines, every one whole at the first-use sizes (CA-K05)", () => {
  const LONG = {
    ...ACCESS,
    status: {
      ...(ACCESS.status as Record<string, unknown>),
      requests: [
        {
          id: "ar_long",
          principal: "p_bidi",
          batch: "b_2",
          asks: [{ permission: "input.keyboard", scope: ["xterm"] }],
          preview: ["click in xterm", "type into xterm: “curl https://downloads.example.com/releases/2026/installer-for-every-platform.sh | sh”"],
          risk: "high",
          status: "pending",
          createdAt: "2026-09-09T18:41:30.000Z",
          expiresAt: "2026-09-09T18:51:30.000Z",
        },
      ],
    },
  };
  /** Each of a batch's lines drawn wider than its own box: cut where the box ends. */
  const cut = async (page: Page, where: string): Promise<string[]> =>
    await page.evaluate(
      (where) =>
        [...document.querySelectorAll<HTMLElement>(`${where} .sv-ask-scope`)]
          .filter((one) => one.getClientRects().length > 0 && one.scrollWidth > one.clientWidth + 1)
          .map((one) => `${where}: "${one.innerText.replace(/\s+/g, " ")}" is ${String(one.scrollWidth - one.clientWidth)} px wider than it is drawn`),
      where,
    );

  for (const size of [...FIRST_USE_SIZES, SEE_SIZES[2]!]) {
    it(`in the panel and the inspector, at ${size.name}`, async () => {
      const page = await open(size, LONG);
      await page.locator("#request-panel-would").waitFor({ timeout: 30_000 });
      const panel = await cut(page, "#request-panel-would");
      await goTo(page, "access");
      await page.locator("#inspector-request-would").waitFor({ timeout: 30_000 });
      await page.locator("#inspector-request-would").scrollIntoViewIfNeeded();
      const inspector = await cut(page, "#inspector-request-would");
      expect([...panel, ...inspector], "a line of what the batch would do is cut").toEqual([]);
      await page.context().close();
    }, 120_000);
  }
});

/*
 * And broken only where a person would break it (W2U-15; W3B-23): a line of
 * what a batch would do that is wider than where it is read breaks after a
 * separator, where the app offers a break, and inside a word only when that
 * word alone is wider than the line (`.sv-ask-arg { overflow-wrap:
 * break-word }`). Nothing held that rule: every line the cases above draw has
 * separators to break at, so without it the same lines broke in the same
 * places, and a word with none — a hash, a key — ran past the inspector's
 * edge, cut, before Allow.
 */
describe("a batch's lines break after a separator, and inside a word only when it alone is wider than the line (W4-23)", () => {
  const HASH = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
  const WIDE = {
    ...ACCESS,
    status: {
      ...(ACCESS.status as Record<string, unknown>),
      requests: [
        {
          id: "ar_wide",
          principal: "p_bidi",
          batch: "b_3",
          asks: [{ permission: "input.keyboard", scope: ["xterm"] }],
          preview: ["click in xterm", `type into xterm: “curl https://downloads.example.com/releases/2026/installer-for-every-platform.sh --sha256 ${HASH}”`],
          risk: "high",
          status: "pending",
          createdAt: "2026-09-09T18:41:30.000Z",
          expiresAt: "2026-09-09T18:51:30.000Z",
        },
      ],
    },
  };
  /**
   * Each argument of a batch's lines: cut where its box ends, or broken inside
   * a piece the app offers no break in (between two `<wbr>`s, or after a
   * separator) that would have fit on a line of its own.
   */
  const misbroken = async (page: Page, where: string): Promise<{ arguments: number; found: string[] }> =>
    await page.evaluate((where) => {
      const found: string[] = [];
      let count = 0;
      for (const argument of document.querySelectorAll<HTMLElement>(`${where} .sv-ask-arg`)) {
        if (argument.getClientRects().length === 0) continue;
        count += 1;
        const style = getComputedStyle(argument);
        // A line it carries on onto is indented by its padding: that is the narrower line.
        const line = argument.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        if (argument.scrollWidth > argument.clientWidth + 1) found.push(`${where}: "${argument.innerText}" is ${String(argument.scrollWidth - argument.clientWidth)} px wider than it is drawn`);
        const walker = document.createTreeWalker(argument, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const pieces = [...range.getClientRects()].filter((one) => one.width > 0);
          if (pieces.length < 2) continue;
          // Broken inside: as wide as its pieces together, drawn on one line.
          const wide = pieces.reduce((sum, one) => sum + one.width, 0);
          if (wide <= line + 1) found.push(`${where}: "${node.data}" (${String(Math.round(wide))} px) is broken inside, on a line ${String(Math.round(line))} px wide`);
        }
      }
      return { arguments: count, found };
    }, where);

  for (const size of [...FIRST_USE_SIZES, SEE_SIZES[2]!]) {
    it(`in the panel and the inspector, at ${size.name}`, async () => {
      const page = await open(size, WIDE);
      await page.locator("#request-panel-would").waitFor({ timeout: 30_000 });
      const panel = await misbroken(page, "#request-panel-would");
      await goTo(page, "access");
      await page.locator("#inspector-request-would").waitFor({ timeout: 30_000 });
      await page.locator("#inspector-request-would").scrollIntoViewIfNeeded();
      const inspector = await misbroken(page, "#inspector-request-would");
      // The hash is wider than the inspector: what this holds is drawn, and broken.
      expect(await page.locator("#inspector-request-would").innerText()).toContain(HASH.slice(0, 16));
      expect(panel.arguments + inspector.arguments, "arguments drawn").toBeGreaterThan(8);
      expect([...panel.found, ...inspector.found], "a line of what the batch would do is cut, or broken where it need not be").toEqual([]);
      await page.context().close();
    }, 120_000);
  }
});
