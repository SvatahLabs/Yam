// @vitest-environment jsdom
/**
 * Record's Details shows the adapter's own text the service passes on, never
 * the panel's words (W5-1107's renderer half).
 *
 * Since c104 a page that did not answer fails with a sentence ("The page at …
 * did not answer: nothing is listening there …") and keeps Playwright's text
 * ("page.goto: net::ERR_CONNECTION_REFUSED … Call log: …") as `details`; since
 * c111 the service's `record.failed` and GET /project's ended row carry that
 * `details`. Record read only the message: the sentence is in a person's words,
 * so Details was not drawn at all, and Playwright's text was nowhere in the
 * window (c106's note, R/c111/c109-c110-note.md).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionsForScreen, fakeService, screenById, type FakeResponses, type SessionState } from "@svatah/yam-screens";
import { RecordScreen, type DrawnRecordLoad } from "../src/renderer/shell/Record.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "..", "..", "..", "packages", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;

afterEach(cleanup);

/** The adapter's sentence for a page that did not answer (c104, NavigationError). */
const REFUSED =
  "The page at http://127.0.0.1:4199/ did not answer: nothing is listening there (the connection was refused). Check that the application is running at that address, then try again.";
/** Playwright's own text, the error's `details` (c104), passed on by the service (c111). */
const PLAYWRIGHT = 'page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/\nCall log:\n  - navigating to "http://127.0.0.1:4199/", waiting until "load"';
const ADVICE = "Check the project's base URL, then press Bind targets of checkout.flow.md again.";

async function failed(failure: { message: string; advice: string; details?: string }): Promise<HTMLElement> {
  // Record is Session's record mode (W5-217): its state is the session's `record`.
  const session = (await screenById("session").load(fakeService(FIXTURES), { mode: "record" })) as SessionState;
  const state = { ...session.record, screen: "session", title: session.title, subtitle: session.subtitle, status: session.status, sources: session.sources, projectOpen: true, capturing: false, ended: true, endedSaid: "Binding targets failed, so nothing was written.", failure } as DrawnRecordLoad;
  return render(<RecordScreen state={state} params={{ mode: "record" }} actions={actionsForScreen("session")} onAction={() => undefined} onParams={() => undefined} />).container;
}

const outside = (root: HTMLElement): string => {
  const panel = root.querySelector("#record-failed")?.cloneNode(true) as HTMLElement | undefined;
  panel?.querySelector("details")?.remove();
  return panel?.textContent?.replace(/\s+/g, " ").trim() ?? "";
};

describe("Record's Details after a failed bind (W5-1107)", () => {
  it("shows the service's details behind a closed Details when the message is a person's sentence", async () => {
    const root = await failed({ message: REFUSED, advice: ADVICE, details: PLAYWRIGHT });
    const details = root.querySelector<HTMLDetailsElement>("#record-failed-details");
    expect(details, "the service passed on Playwright's text and Record drew no Details").not.toBeNull();
    expect(details!.open).toBe(false);
    expect(details!.querySelector("pre")?.textContent).toBe(PLAYWRIGHT);
    expect(outside(root)).toContain("did not answer: nothing is listening there (the connection was refused).");
    expect(outside(root)).not.toContain("net::ERR_");
    expect(outside(root)).not.toContain("Call log");
  });

  it("shows the service's details, not the message, when both are Playwright's", async () => {
    const message = "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4199/";
    const root = await failed({ message, advice: ADVICE, details: PLAYWRIGHT });
    expect(root.querySelector("#record-failed-details pre")?.textContent).toBe(PLAYWRIGHT);
    expect(outside(root)).toContain("The page at http://127.0.0.1:4199/ did not answer.");
  });

  it("never shows the panel's words as Details", async () => {
    const root = await failed({ message: REFUSED, advice: ADVICE, details: REFUSED });
    expect(root.querySelector("#record-failed-details"), "Details repeated the panel's sentence").toBeNull();
    const none = await failed({ message: REFUSED, advice: ADVICE });
    expect(none.querySelector("#record-failed-details")).toBeNull();
  });
});
