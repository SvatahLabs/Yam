// @vitest-environment jsdom
/**
 * Back to Set up while it is underway (0.2.6 fix 2; docs/spec/computer-control/release-0.2.6.md §2).
 *
 * On the 0.2.5 Mac guest, granting Screen Recording ended in macOS's Quit &
 * Reopen, and the new window opened on Session, away from Try it (uat-025
 * m-16). Yam's preferences say Set up is underway from the person's first
 * "Open the setting" until it is done; a window opened in between opens on
 * Access, with Set up scrolled into view.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle } from "./shell-harness.js";

const scrolled: string[] = [];
const before = Element.prototype.scrollIntoView;
afterEach(() => {
  cleanup();
  scrolled.length = 0;
  Element.prototype.scrollIntoView = before;
});
const watchScrolls = (): void => {
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.id);
  };
};

describe("the window opens on Set up while Set up is underway (0.2.6 fix 2)", () => {
  it("opens on Access with Set up in view when the preferences say underway", async () => {
    watchScrolls();
    const one = await mountShell(access(), { setup: { underway: true, tried: false } });
    await waitFor(() => expect(one.container.querySelector("#access-setup-section")).not.toBeNull());
    await waitFor(() => expect(scrolled).toContain("access-setup-section"));
  });

  it("opens on Session as before when Set up is not underway", async () => {
    watchScrolls();
    const one = await mountShell(access(), { setup: { underway: false, tried: true } });
    await settle(60);
    expect(one.container.querySelector("#access-setup-section")).toBeNull();
    expect(scrolled).not.toContain("access-setup-section");
  });

  it("opens on Session when the preferences say nothing of Set up (an older main process)", async () => {
    const one = await mountShell(access());
    await settle(60);
    expect(one.container.querySelector("#access-setup-section")).toBeNull();
  });

  it("does not scroll to Set up when the person goes to Access by the rail", async () => {
    watchScrolls();
    const one = await mountShell(access(), { setup: { underway: false, tried: false } });
    fireEvent.click(one.container.querySelector("#rail-access")!);
    await waitFor(() => expect(one.container.querySelector("#access-setup-section")).not.toBeNull());
    await settle(30);
    expect(scrolled).not.toContain("access-setup-section");
  });
});
