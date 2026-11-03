/**
 * Details says what failed in words, the raw text behind a disclosure, wrapped
 * (W5-409): the status line's Details showed "/record/<id>/stop answered 404:
 * {"error":"no-session"}" alone, in a one-line box cut at the dialog's width
 * with a horizontal scrollbar (p2c+1's p2c6-bind-alone-details.png).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { DetailsButton, detailsSentence } from "../src/index.js";

afterEach(cleanup);

const RAW = '/record/rec-1/stop answered 404: {"error":"no-session"}';

describe("Details says what failed in words, the raw text behind a disclosure (W5-409)", () => {
  it("says a service's answer as a sentence", () => {
    expect(detailsSentence(RAW)).toBe("Yam's service did not find what was asked for: no session.");
    expect(detailsSentence('/project answered 500: {"message":"disk full"}')).toBe("Yam's service failed while doing it: disk full.");
    expect(detailsSentence("ENOENT: no such file")).toBe("This is what the system said, word for word.");
  });

  it("draws the sentence, and the raw text under a disclosure", () => {
    const view = render(<DetailsButton id="status-details" details={RAW} />);
    fireEvent.click(view.getByText("Details"));
    const dialog = view.baseElement.querySelector("#status-details-dialog")!;
    expect(dialog.textContent).toContain("Yam's service did not find what was asked for: no session.");
    const raw = dialog.querySelector("details");
    expect(raw?.querySelector("summary")?.textContent).toBe("What the system said, word for word");
    expect(raw?.querySelector("pre")?.textContent).toBe(RAW);
  });
});
