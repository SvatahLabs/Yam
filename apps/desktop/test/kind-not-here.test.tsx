// @vitest-environment jsdom
/**
 * A kind Session cannot connect to says why, where it says "not here" (W5-89).
 *
 * The packaged Linux build drew "A page — not here" in the list of what can be
 * connected to, with the kind's own sentence beside it, and greyed "A page"
 * among the kinds with "Not ready on this computer" as its tooltip. The reason
 * was the broker's, and it was on the screen only inside the closed
 * "Not ready on this computer (N)" disclosure further down, worded for an
 * adapter rather than for the kind a person had chosen. Session's default kind
 * is "A page", so the first thing a person read was a refusal with no reason.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionsForScreen, fakeService, notReadyWords, screenById, type FakeResponses, type SessionState } from "@svatah/yam-screens";
import { SessionScreen } from "../src/renderer/shell/Session.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const FIXTURES = JSON.parse(readFileSync(join(ROOT, "packages", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

afterEach(cleanup);

/** Session with every way to reach a page not ready, for the broker's reason. */
async function noPage(): Promise<SessionState> {
  const state = (await screenById("session").load(fakeService(FIXTURES), { mode: "do" })) as SessionState;
  const groups = state.surface.groups.map((group) => ({
    ...group,
    adapters: group.adapters.map((one) =>
      one.adapter === "playwright" || one.adapter === "bidi"
        ? { ...one, registered: true, available: false, platform: [], reason: `${one.adapter} is not ready`, install: undefined }
        : one,
    ),
  }));
  const has = groups.some((group) => group.adapters.some((one) => one.adapter === "playwright"));
  const page = has
    ? groups
    : [
        ...groups,
        {
          family: "web",
          targets: [],
          adapters: [{ adapter: "playwright", family: "web", registered: true, available: false, platform: [], reason: "playwright is not ready", prerequisites: [] }],
        },
      ];
  return { ...state, surface: { ...state.surface, discovery: "ready", groups: page } } as SessionState;
}

function draw(state: SessionState): HTMLElement {
  return render(<SessionScreen state={state} params={{ mode: "do" }} actions={actionsForScreen("session")} onAction={() => undefined} onParams={() => undefined} />).container;
}

describe("a kind that is not here says why (W5-89)", () => {
  const why = notReadyWords({ adapter: "playwright", registered: true, platform: [], reason: "playwright is not ready" });

  it("says the reason on the kind's line, not only its sentence", async () => {
    const container = draw(await noPage());
    const line = container.querySelector("#surfaces-ready-page");
    expect(line, "the list lost A page's line").not.toBeNull();
    expect(line?.textContent).toContain("not here");
    expect(line?.textContent, "A page is not here, and its line does not say why").toContain(why);
  });

  it("says the reason on the greyed kind, and under the kinds when it is the one chosen", async () => {
    const container = draw(await noPage());
    const kind = container.querySelector<HTMLButtonElement>("#connect-kind-page");
    expect(kind?.disabled).toBe(true);
    expect(kind?.title, "the greyed kind's tooltip gives no reason").toContain(why);
    expect(container.querySelector("#connect-kind-explain")?.textContent, "the chosen kind is not here, and the line under the kinds does not say why").toContain(why);
  });
});
