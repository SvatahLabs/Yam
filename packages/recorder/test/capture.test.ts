/**
 * Draft 2.23 (REQ-REC-13) — the words a capture writes: the phrase for an
 * element, the input name for a secret, the page segment, and the flow file.
 */
import { describe, expect, it } from "vitest";
import type { ElementDescription } from "@svatah/yam-schema";
import { inputNameFor, pathOf, phraseFor, renderCapturedFlow, segmentOf } from "../src/capture.js";

const element = (over: Partial<ElementDescription>): ElementDescription => ({
  ref: "r1",
  role: "button",
  tag: "button",
  attrs: {},
  text: "",
  neighbours: { before: [], after: [] },
  rolePath: [],
  box: [0, 0, 10, 10],
  index: 0,
  states: [],
  ...over,
});

describe("the phrase for an element", () => {
  it("is the accessible name and the role's noun, as a person says it", () => {
    expect(phraseFor(element({ role: "button", name: "Sign In" }))).toBe("the sign in button");
    expect(phraseFor(element({ role: "textbox", tag: "input", name: "Username" }))).toBe("the username field");
    expect(phraseFor(element({ role: "link", name: "Book a slot" }))).toBe("the book a slot link");
    expect(phraseFor(element({ role: "combobox", tag: "select", name: "Slot times" }))).toBe("the slot times select");
    expect(phraseFor(element({ role: "checkbox", tag: "input", name: "Remember me" }))).toBe("the remember me checkbox");
  });
  it("does not say the noun twice, falls back through placeholder, text and test id, and caps the length", () => {
    expect(phraseFor(element({ role: "button", name: "New change button" }))).toBe("the new change button");
    expect(phraseFor(element({ role: "textbox", tag: "input", attrs: { placeholder: "Search…" } }))).toBe("the search field");
    expect(phraseFor(element({ role: "button", text: "Pay" }))).toBe("the pay button");
    expect(phraseFor(element({ role: "button", attrs: { "data-testid": "book-now-sticky" } }))).toBe("the book now sticky button");
    expect(phraseFor(element({ role: "button" }))).toBe("the button");
    expect(phraseFor(element({ role: "button", name: "one two three four five six seven eight" }))).toBe("the one two three four five six button");
  });
  /*
   * A role a person would not say is not a name (W5-850): a click on a plain
   * <p> reading "Send" was "Click the send generic", bound as
   * home.send-generic (g4's record on GNOME, R/g4/out/rec2).
   */
  it("says no role a person would not say: the element's text alone, or what the element is", () => {
    for (const role of ["generic", "none", "presentation"]) {
      expect(phraseFor(element({ role, tag: "p", text: "Send" })), role).toBe("the send");
      expect(phraseFor(element({ role, tag: "span", attrs: { "aria-label": "Close" } })), role).toBe("the close");
    }
    expect(phraseFor(element({ role: "generic", tag: "p" }))).toBe("the paragraph");
    expect(phraseFor(element({ role: "generic", tag: "li" }))).toBe("the item");
    expect(phraseFor(element({ role: "generic", tag: "div" }))).toBe("the area");
    expect(phraseFor(element({ role: "none", tag: "custom-thing" }))).toBe("the area");
    // A role a person does say is said as before, and one of its own reads as its words.
    expect(phraseFor(element({ role: "heading", tag: "h2", text: "Plans" }))).toBe("the plans heading");
    expect(phraseFor(element({ role: "dialog", tag: "div", name: "Settings" }))).toBe("the settings dialog");
  });
  /*
   * W5-1008: a click on blank page during `yam record` was "Click the g4 shopg4
   * shopyour name send", bound home.g4-shopg4-shopyour-name-send: the body's
   * whole text, its text nodes run together (g7, R/g7/out/r1). A container is
   * named by what it is, or where it is, never by everything in it.
   */
  it("names a container of many words by its landmark, or the page, not by its text", () => {
    const all = "G4 shopG4 shopYour nameSend";
    expect(phraseFor(element({ role: "generic", tag: "body", text: all }))).toBe("the page");
    expect(phraseFor(element({ role: "document", tag: "html", text: all }))).toBe("the page");
    expect(phraseFor(element({ role: "main", tag: "main", text: all }))).toBe("the main area");
    expect(phraseFor(element({ role: "form", tag: "form", text: all, rolePath: ["main"] }))).toBe("the form");
    expect(phraseFor(element({ role: "navigation", tag: "nav", text: "Home Shop Basket Account Help" }))).toBe("the navigation");
    // A large div is named by the nearest landmark it is in, else the page.
    expect(phraseFor(element({ role: "generic", tag: "div", text: all, rolePath: ["main", "form"] }))).toBe("the form");
    expect(phraseFor(element({ role: "generic", tag: "div", text: all, rolePath: ["banner"] }))).toBe("the header");
    expect(phraseFor(element({ role: "generic", tag: "section", text: "one two three four five six seven" }))).toBe("the page");
    // A container's own name is still its name.
    expect(phraseFor(element({ role: "region", tag: "section", name: "Basket", text: all }))).toBe("the basket region");
    expect(phraseFor(element({ role: "generic", tag: "div", text: all, attrs: { "aria-label": "Order summary" } }))).toBe(
      "the order summary",
    );
    // A paragraph of many words is still its words, capped.
    expect(phraseFor(element({ role: "paragraph", tag: "p", text: "Read the terms and conditions of sale before you pay" }))).toBe(
      "the read the terms and conditions of paragraph",
    );
  });

  it("keeps the space between text nodes that ran together", () => {
    expect(phraseFor(element({ role: "generic", tag: "div", text: "Your nameSend" }))).toBe("the your name send");
    expect(phraseFor(element({ role: "button", text: "BuyNow" }))).toBe("the buy now button");
  });
});

describe("names and segments", () => {
  it("makes an input name from a phrase and a segment from a URL", () => {
    expect(inputNameFor("the password field")).toBe("password");
    expect(inputNameFor("the card number field")).toBe("card_number");
    expect(inputNameFor("the 2fa code field")).toBe("value_2fa_code");
    expect(segmentOf("http://localhost:3000/")).toBe("home");
    expect(segmentOf("http://localhost:3000/login?next=/x")).toBe("login");
    expect(segmentOf("http://localhost:3000/Schedule-Build/42")).toBe("schedule-build");
    expect(segmentOf(undefined)).toBe("home");
    expect(pathOf("http://localhost:3000/login?next=/x")).toBe("/login?next=/x");
    expect(pathOf("http://localhost:3000")).toBe("/");
  });
});

describe("the flow file", () => {
  it("is a story with the sentences, its inputs, and a test block", () => {
    const text = renderCapturedFlow(
      { story: "Sign in", steps: ['Go to "/login"', 'Type "someone@example.com" into the username field', "Type {input.password} into the password field", "Click the sign in button", 'The URL should contain "/dashboard"'], inputs: { password: "secret" } },
      { baseUrl: "http://localhost:3000", at: new Date("2026-09-07T12:00:00Z") },
    );
    expect(text).toBe(
      [
        "// Recorded by a person on 2026-09-07 at http://localhost:3000.",
        "// Each sentence is what was done; edit it freely. Bindings live under bindings/.",
        "",
        "story: Sign in",
        "inputs: password: secret",
        '  Go to "/login"',
        '  Type "someone@example.com" into the username field',
        "  Type {input.password} into the password field",
        "  Click the sign in button",
        '  The URL should contain "/dashboard"',
        "",
        "test: Sign in",
        "",
      ].join("\n"),
    );
  });
});
