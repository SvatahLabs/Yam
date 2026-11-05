// @vitest-environment jsdom
/**
 * Session's header after a failed bind says screens' words, and only screens'
 * (W5-1079, R/c109/c110-note.md).
 *
 * W5-1004's renderer half had Record.tsx keep its own `failedWhat`, and
 * Session.tsx replace the subtitle "Recording stopped" with it, because the
 * model said "Recording stopped" for a bind that failed. Since c109 the model
 * says it (screens' `failedWhat`, which also reads the failure's `of`), and the
 * cockpit says the same; two rules for one header can only drift apart. The
 * app now draws the model's subtitle as it is.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionsForScreen, failedWhat, fakeService, screenById, type FakeResponses, type SessionState } from "@svatah/yam-screens";
import * as Record from "../src/renderer/shell/Record.js";
import { SessionScreen } from "../src/renderer/shell/Session.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "..", "..", "..", "packages", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

afterEach(cleanup);

const header = (root: HTMLElement): string => root.querySelector(".sv-toolbar-sub")?.textContent?.trim() ?? "";

async function failed(subtitle: string, failure: NonNullable<SessionState["record"]["failure"]>): Promise<HTMLElement> {
  const session = (await screenById("session").load(fakeService(FIXTURES), { mode: "record" })) as SessionState;
  const state = { ...session, subtitle, record: { ...session.record, capturing: false, ended: true, failure } } as SessionState;
  return render(<SessionScreen state={state} params={{ mode: "record" }} actions={actionsForScreen("session")} onAction={() => undefined} onParams={() => undefined} />).container;
}

describe("Session's header after a failed session is screens' (W5-1079)", () => {
  it("Record has no rule of its own for what failed", () => {
    expect(Record, "Record.tsx keeps a failedWhat beside screens'").not.toHaveProperty("failedWhat");
  });

  it("draws the model's subtitle as it is, with no word of the app's over it", async () => {
    const failure = { message: "The page did not answer.", advice: "Check the base URL.", of: "bind" as const };
    const root = await failed("Recording stopped", failure);
    expect(header(root), "the app put its own words over the model's subtitle").toBe("Recording stopped");
  });

  it("says what screens says for a bind and for a recording that failed", async () => {
    for (const of of ["bind", "capture"] as const) {
      const failure = { message: "The page did not answer.", advice: "Check the base URL.", of };
      const session = (await screenById("session").load(fakeService(FIXTURES), { mode: "record" })) as SessionState;
      const said = failedWhat({ ...session.record, failure, stopped: false });
      expect(said).toBe(of === "bind" ? "Binding targets failed" : "Recording failed");
      const root = await failed(said!, failure);
      expect(header(root)).toBe(said);
      cleanup();
    }
  });
});
