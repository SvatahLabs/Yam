/**
 * Every event Yam writes into its record of who may do what has words on Access → Recent (W2U-61).
 *
 * Recent drew "You something happened that Yam has no words for" for five
 * things Yam itself writes — the setting a person opened with *Open the
 * setting*, an agent paired, renamed or forgotten, and the broker moved under
 * the app — and "had its request answered" for a request nobody answered,
 * which ran out of time. The words are the screens' (`access.ts`), the events
 * the broker's (`packages/surface-control`), and nothing held one to the
 * other: a new event got the fallback.
 *
 * So the events are read from where the broker writes them — every
 * `record("access", { event: … })`, and the requests' own two kinds — less the
 * ones the broker keeps out of Recent, and each goes through the Access
 * screen's model as the broker would list it, with every status a request can
 * end in (the contract's). None may fall back, and every line passes the words
 * check.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyAccessEvent, fakeService, screenById, wordsFindings, type AccessState } from "@svatah/yam-screens";
import { fromRoot } from "../src/repo.js";

const BROKER = fromRoot("packages/surface-control/src");
const read = (file: string): string => readFileSync(join(BROKER, file), "utf8");
const broker = readdirSync(BROKER)
  .filter((file) => file.endsWith(".ts"))
  .map(read)
  .join("\n");

/** What the broker records about access, by the name it writes. */
const WRITTEN = [...new Set([...broker.matchAll(/record\("access",\s*\{\s*event:\s*"([a-z][\w.-]+)"/g)].map((one) => one[1]!))];
/** A request's own events, recorded under the kind the queue gives them. */
const REQUESTS = [...(/readonly kind: ((?:"[a-z.]+"(?: \| )?)+);/.exec(read("requests.ts"))?.[1] ?? "").matchAll(/"([a-z.]+)"/g)].map((one) => one[1]!);
/** The ones the broker leaves out of Recent. */
const QUIET = [...(/const quiet = new Set\(\[([^\]]*)\]\)/.exec(read("server.ts"))?.[1] ?? "").matchAll(/"([a-z.]+)"/g)].map((one) => one[1]!);
/** Every status a request can end in. */
const STATUSES = [...(/status: z\.enum\(\[([^\]]*)\]\),\s*createdAt/.exec(readFileSync(fromRoot("packages/contract/src/access.ts"), "utf8"))?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((one) => one[1]!);

const PERSON = { you: { kind: "person", label: "You (Yam)", channel: "app", decides: true }, requests: [], grants: [] };
const AGENTS = { agents: [{ id: "p_cursor", label: "cursor (MCP)", connected: true, transport: "http", paired: true, agent: "a_cursor", configuration: "cfg_cursor" }] };

/**
 * The fields the broker writes with each event (`server.ts`, `requests.ts`). An
 * event this does not know is listed with none, and must still have words.
 */
const ASKS = [{ permission: "web.open", scope: ["https://docs.example.com"] }];
const DETAILS: Readonly<Record<string, Record<string, unknown>>> = {
  "access.requested": { request: "ar_1", agent: "p_cursor", status: "pending", asks: ASKS },
  "access.decided": { request: "ar_1", agent: "p_cursor", status: "approved", asks: ASKS, by: "You (Yam)" },
  "access.granted": { grant: "g_1", permission: "web.open", scope: ["https://docs.example.com"], principal: "p_cursor" },
  "access.revoked": { grant: "g_1" },
  "access.denied-always": { request: "ar_1", grants: ["g_2"] },
  "access.shared": { session: "s_19", agent: "p_cursor" },
  "access.unshared": { session: "s_19", agent: "p_cursor" },
  "access.stopped": { global: true, stoppedAgents: 0, by: "You (Yam)", revoked: [] },
  "access.resumed": {},
  "access.confirmed": { configuration: "cfg_cursor" },
  "access.view-refused": { agent: "p_cursor", operation: "input", application: "GNOME Terminal", since: "2026-09-09T18:40:00.000Z", count: 2 },
  "agent.paired": { agent: "a_cursor", name: "cursor" },
  "agent.renamed": { agent: "a_cursor" },
  "agent.forgotten": { agent: "a_cursor" },
  "os.setting-opened": { permission: "Accessibility" },
  "os.requested": { permission: "Accessibility", granted: true },
  "broker.adopted": { by: "You (Yam)" },
  "audit.limited": { writer: "p_cursor", until: "2026-09-09T19:40:00.000Z", perHourBytes: 1, perDayBytes: 1 },
  "access.switched": { capability: "screen", state: "off", name: "The screen" },
  "access.known": { known: "k_1", effect: "allow", identity: "agent", label: "cursor" },
  "access.known-forgotten": { known: "k_1", label: "cursor" },
};

/** What one event's line says, as Access → Recent reads it from the broker's record. */
async function lineFor(event: string, detail: Record<string, unknown> = {}): Promise<AccessState["recent"][number]> {
  const entry = { at: "2026-09-09T18:40:00.000Z", kind: "access", who: "You (Yam)", detail: { event, ...(DETAILS[event] ?? {}), ...detail } };
  const state = (await screenById("access").load(fakeService({ access: { status: { ...PERSON, recent: [entry] }, agents: AGENTS } }), {})) as AccessState;
  expect(state.recent, event).toHaveLength(1);
  return state.recent[0]!;
}

const FALLBACK = /no words for/;
const said = (line: AccessState["recent"][number]): string => [line.agent, line.summary, line.outcome].filter((one) => one !== "").join(" · ");

describe("Access → Recent has words for what Yam writes (W2U-61)", () => {
  it("reads the events from the broker, or it is checking nothing", () => {
    expect(WRITTEN.length, "no record(\"access\", …) was found").toBeGreaterThan(10);
    expect(REQUESTS).toEqual(["access.requested", "access.decided"]);
    expect(QUIET.length).toBeGreaterThan(0);
    expect(STATUSES).toContain("expired");
  });

  it("says every one of them in words, never the fallback, and passes the words check", async () => {
    const shown = [...new Set([...WRITTEN, ...REQUESTS])].filter((event) => !QUIET.includes(event));
    const lines = await Promise.all(shown.map(async (event) => [event, said(await lineFor(event))] as const));
    expect(lines.filter(([, line]) => FALLBACK.test(line)).map(([event, line]) => `${event}: ${line}`)).toEqual([]);
    expect(lines.flatMap(([event, line]) => wordsFindings(line).map((one) => `${event}: ${one.rule} "${one.match}" in "${line}"`))).toEqual([]);
  });

  it("says how each request ended, and one that ran out of time was not answered", async () => {
    const ended = await Promise.all(STATUSES.filter((status) => status !== "pending").map(async (status) => [status, await lineFor("access.decided", { status })] as const));
    const summaries = ended.map(([, line]) => line.summary);
    expect(new Set(summaries).size, summaries.join(" | ")).toBe(summaries.length);
    // Neither one that ran out of time nor one withdrawn was answered, and the line may not say it was.
    for (const [status, line] of ended) {
      if (status === "approved" || status === "denied") continue;
      expect(said(line), status).not.toMatch(/\b(had its request|request was|was) answered\b/);
    }
  });

  it("says the same as it happens as when it is read back (EX-06)", async () => {
    const state = (await screenById("access").load(fakeService({ access: { status: { ...PERSON, recent: [] }, agents: AGENTS } }), {})) as AccessState;
    for (const status of STATUSES.filter((one) => one !== "pending")) {
      // The live event carries the request with what it asked, as the broker broadcasts it (server.ts), so both say it (W5-917).
      const live = applyAccessEvent(state, { kind: "access.decided", at: "2026-09-09T18:40:00.000Z", by: "You (Yam)", request: { id: "ar_1", principal: "p_cursor", status, asks: ASKS } }).recent.at(-1)!;
      const read = await lineFor("access.decided", { status, agent: "p_cursor" });
      expect({ summary: live.summary, outcome: live.outcome }, status).toEqual({ summary: read.summary, outcome: read.outcome });
    }
  });
});
