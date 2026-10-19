/**
 * Access's tables fit their boxes (EX-03; the wave 2U verification, W2U-84;
 * the wave 3a verification, W3A-64).
 *
 * At 900×680, and at 1280×800 zoomed to 200 %, the permissions table was
 * wider than its box: a table scrolls sideways when its columns do not fit
 * (CA-X02), and this one's did not, so "Ask for it" — the way to ask the
 * system for a permission, on the path a person takes first — was drawn cut
 * at the box's edge, with no scroll bar on a Mac to say there was more. The
 * see pass counted a control in a box that scrolls as one a person can reach,
 * so it passed; the first case holds that table to its box.
 *
 * The four tables beside it, on the same screen at the same sizes, did not
 * fit either, and nothing looked (W3A-64): at 900×680 each agent's Stop was
 * 132 px past the Agents table's box, "Take back" 208 px past its own and
 * "Take it back" 80 px, and the requests' Risk was cut; at 1100×760 and
 * 1100×732 "Take back" was still 70 px past. Padding could not give back
 * 146 px. So the second case measures every table on Access, in every state,
 * at every size the pass draws — and with an agent whose name is as long as
 * an agent chooses to make it, since a name is what the Stop beside it says —
 * and holds each table to its box and every action in it inside the box.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "@playwright/test";
import { bridgeScript, buildRenderer, startHost, type SeeHost } from "./see/host.js";
import { open } from "./see/run.js";
import { FIRST_USE_SIZES, PERSON_REQUEST, SEE_NOW, SEE_SIZES, SEE_STATES, goTo, project, type SeeState } from "./see/states.js";

const STATES = ["access-one-request", "access-held-elsewhere", "access-linux"];
const SIZES = [
  { name: "900×680", width: 900, height: 680, scale: 1 },
  { name: "1280×800 at 200 %", width: 640, height: 400, scale: 2 },
  { name: "1100×760", width: 1100, height: 760, scale: 1 },
];

type Raw = Record<string, unknown>;

/*
 * An agent that calls itself by a long name, connected, with a permission and
 * a session shared with it: the name is what its Stop, its row and its
 * permission's row say, and a client chooses it (W2-13).
 */
const LONG_NAME = "Quarterly reconciliation assistant for the finance team (MCP)";
const status = PERSON_REQUEST.status as Raw;
const LONG_AGENT: SeeState = {
  name: "access-long-agent-name",
  kind: "long",
  screen: "access",
  responses: project({
    access: {
      ...PERSON_REQUEST,
      agents: {
        agents: [
          ...((PERSON_REQUEST.agents as Raw)["agents"] as Raw[]),
          { id: "p_finance", label: LONG_NAME, connected: true, transport: "http", verified: false, paired: false, holder: LONG_NAME, since: "2026-09-09T18:20:00.000Z", configuration: "cfg_finance" },
        ],
      },
      status: {
        ...status,
        grants: [
          ...(status["grants"] as Raw[]),
          { id: "g_ledger", principal: "p_finance", permission: "web.open", scope: ["https://ledger.example.com"], effect: "allow", lifetime: { kind: "disconnect" }, attendance: "attended", origin: "approval", createdBy: "You (Yam)", createdAt: "2026-09-09T18:42:00.000Z" },
        ],
        shares: [...(status["shares"] as Raw[]), { session: "s_20", agent: "p_finance", at: "2026-09-09T18:25:00.000Z" }],
      },
    },
  }),
  reach: async (page) => goTo(page, "access"),
};
const EVERY_ACCESS: readonly SeeState[] = [...SEE_STATES.filter((one) => one.screen === "access"), LONG_AGENT];
const EVERY_SIZE = [...SEE_SIZES, ...FIRST_USE_SIZES];

let renderer: ReturnType<typeof buildRenderer>;
let host: SeeHost;
let browser: Browser;
const cut: string[] = [];
const past: string[] = [];
let measured = 0;

/** Every table on Access: how much wider than its box it is, and every control drawn past the box's edge. */
async function tablesOf(page: Page): Promise<Array<{ table: string; wider: number; outside: string[] }>> {
  return await page.evaluate(() =>
    Array.from(document.querySelectorAll(".sv-access-sections .sv-table-wrap")).map((wrap) => {
      const edge = wrap.getBoundingClientRect();
      const outside = Array.from(wrap.querySelectorAll("button, a[href], input, select, summary, [role=button]"))
        .filter((one) => {
          const box = one.getBoundingClientRect();
          return box.width > 0 && (box.left < edge.left - 1 || box.right > edge.right + 1);
        })
        .map((one) => {
          const box = one.getBoundingClientRect();
          return `"${(one.textContent ?? "").trim()}" (${Math.round(Math.max(box.right - edge.right, edge.left - box.left))} px past)`;
        });
      return { table: wrap.querySelector("table")?.id ?? "a table", wider: wrap.scrollWidth - wrap.clientWidth, outside };
    }),
  );
}

beforeAll(async () => {
  renderer = buildRenderer();
  host = await startHost(renderer.dir);
  browser = await chromium.launch();
  for (const size of SIZES) {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: size.scale, reducedMotion: "reduce" });
    await context.addInitScript(bridgeScript());
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(SEE_NOW));
    for (const name of STATES) {
      const state = SEE_STATES.find((one) => one.name === name);
      if (state === undefined) throw new Error(`no see state ${name}`);
      await open(page, host, state, "light");
      const seen = await page.evaluate(() => {
        const table = document.querySelector("#access-os");
        const wrap = table?.closest(".sv-table-wrap") as HTMLElement | null | undefined;
        if (table === null || wrap === null || wrap === undefined) return { found: false, wider: 0, outside: [] as string[] };
        const edge = wrap.getBoundingClientRect();
        const outside = [...table.querySelectorAll("button")]
          .filter((one) => {
            const box = one.getBoundingClientRect();
            return box.left < edge.left - 1 || box.right > edge.right + 1;
          })
          .map((one) => (one.textContent ?? "").trim());
        return { found: true, wider: wrap.scrollWidth - wrap.clientWidth, outside };
      });
      if (!seen.found) cut.push(`${name} at ${size.name}: no permissions table`);
      if (seen.wider > 1) cut.push(`${name} at ${size.name}: the table is ${seen.wider} px wider than its box`);
      for (const one of seen.outside) cut.push(`${name} at ${size.name}: "${one}" is drawn past the box's edge`);
    }
    await context.close();
  }
  await Promise.all(
    EVERY_SIZE.map(async (size) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: "light", deviceScaleFactor: size.scale ?? 1, reducedMotion: "reduce" });
      await context.addInitScript(bridgeScript());
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEE_NOW));
      for (const state of EVERY_ACCESS) {
        await open(page, host, state, "light");
        for (const one of await tablesOf(page)) {
          measured += 1;
          if (one.wider > 1) past.push(`${state.name} at ${size.name}: ${one.table} is ${one.wider} px wider than its box`);
          for (const control of one.outside) past.push(`${state.name} at ${size.name}: ${one.table}'s ${control}`);
        }
      }
      await context.close();
    }),
  );
}, 900_000);

afterAll(async () => {
  await browser?.close();
  await host?.close();
  renderer?.remove();
});

describe("Access's tables (W2U-84, W3A-64)", () => {
  it("this computer's permissions fit their box at the first-use sizes, with every way to ask in it", () => {
    expect(cut).toEqual([]);
  });

  it("every table, in every state at every size, fits its box with every action in it: Stop, Take back, Take it back", () => {
    // Six tables with rows in the request's state alone, at each of the six sizes: or this measured nothing.
    expect(measured).toBeGreaterThan(36);
    expect(past).toEqual([]);
  });
});
