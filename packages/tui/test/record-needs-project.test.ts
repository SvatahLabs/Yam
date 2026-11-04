/**
 * Record says it needs a project before a person starts, and how to get one
 * (W2U-91), in the cockpit as in the app.
 *
 * The owner, in the app, with no project open: Do connected a page, Record
 * offered itself, and its pane sent them to Flows "with a project open" with
 * nothing that opened or made one. The cockpit's Record pane said "press c to
 * connect something to watch, then ^s to start capturing" — `c` connects only
 * in Do, `^s` starts nothing on Session, and neither is a project. A terminal
 * has no Open button; what it has is the command that makes one, here, and
 * the cockpit to start again in it.
 */
import { describe, expect, it } from "vitest";
import { NEEDS_PROJECT, fakeService, screenById, type SessionState } from "@svatah/yam-screens";
import { paneModel, type PaneContent } from "../src/rows.js";

const NO_PROJECT = { root: "/somewhere/workspace", config: { project: "workspace" }, configured: false, flows: [], stories: [] };
const A_PROJECT = { ...NO_PROJECT, configured: true, flows: ["flows/sign-in.flow"] };

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
/* Nothing connected, as the cockpit opens. */
const SURFACE = { targets: ok({ adapters: [], targets: [] }), sessions: ok({ sessions: [] }) };

async function panes(project: unknown, mode: string): Promise<Record<string, PaneContent>> {
  const state = (await screenById("session").load(fakeService({ project, surface: SURFACE }), { mode })) as SessionState;
  expect(state.error, "the state did not load, so its panes say that instead").toBeUndefined();
  return paneModel(state, Date.parse("2026-10-14T12:00:00Z"), { mode }) as unknown as Record<string, PaneContent>;
}

/** Every word a pane draws with nothing in it: its title, its zero state, its footer. */
const words = (pane: PaneContent): string =>
  [pane.title, pane.empty ?? "", ...(pane.lines ?? []).flatMap((line) => line.cells.map((cell) => cell.text)), pane.footer?.text ?? ""].join(" ");

describe("the cockpit's Record and Say, with no project here (W2U-91)", () => {
  for (const mode of ["record", "say"] as const) {
    it(`${mode} says it needs a project, and the command that makes one`, async () => {
      const main = (await panes(NO_PROJECT, mode))["main"]!;
      expect(main.title).toContain("needs a project");
      const said = words(main);
      expect(said).toContain(NEEDS_PROJECT[mode].replace(/\.$/, ""));
      expect(said).toContain("yam init");
      expect(said).toContain("yam ui");
    });
  }

  it("names no key that cannot start a recording", async () => {
    for (const project of [NO_PROJECT, A_PROJECT]) {
      const main = (await panes(project, "record"))["main"]!;
      expect(words(main)).not.toContain("^s");
      expect(words(main)).not.toContain("press c");
    }
  });

  it("with a project, says where a recording is started: in Do (owner's UAT, 2026-10-18)", async () => {
    const main = (await panes(A_PROJECT, "record"))["main"]!;
    expect(main.title).not.toContain("needs a project");
    expect(words(main)).toContain("back to connect and act, where R records");
    // "Do" is a word the cockpit never shows a person (W5-333).
    expect(words(main)).not.toContain("back to Do");
  });
});

/*
 * W5-837: on GNOME the cockpit's Record said "a gateway is chosen once a
 * project is open" and "a recording begun in Yam.app" (g4,
 * g4r-1-cockpit-record-s-w714.png): a gateway is the cockpit's word, and
 * Yam.app is what the app is called on a Mac only.
 */
describe("the cockpit's Record in words a person on any system knows (W5-837)", () => {
  for (const project of [NO_PROJECT, A_PROJECT]) {
    it(`${project.configured ? "with" : "without"} a project: no gateway, no Yam.app`, async () => {
      const all = await panes(project, "record");
      for (const [id, pane] of Object.entries(all)) {
        const said = [pane.empty ?? "", ...(pane.lines ?? []).flatMap((line) => line.cells.map((cell) => cell.text))].join(" ");
        expect(said, id).not.toMatch(/gateway|Yam\.app/i);
      }
    });
  }
});

/*
 * W5-883 (c77): Record's first pane was titled "Gateway", the cockpit's
 * word. It holds who chooses the element each step means (you, or a
 * model) and the project's flows: it is named for that.
 */
describe("Record's first pane is named for what it shows (W5-883)", () => {
  it("who chooses each element, not a gateway", async () => {
    const tree = (await panes(A_PROJECT, "record"))["tree"]!;
    expect(tree.title).toBe("Who chooses each element");
    expect(tree.title).not.toMatch(/gateway/i);
  });
});
