// @vitest-environment jsdom
/**
 * Ctrl+K, "Access", Return goes to Access; it never answers a request (W5-1329).
 *
 * vg on GNOME (continuation 4, L6-D1-access.png): with vga's request waiting,
 * Ctrl+K, "Access" and Return opened "For how long: until it disconnects, or a
 * time such as 2h" over the request card. The palette matched "Access" in
 * every Access action's area as well as in Go to Access's name, drew the
 * Actions group first, and Allow the request — which can run while a request
 * waits — was the row drawn chosen. A row whose own name holds the words comes
 * before one that holds them only in its area or its command.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, pending } from "./shell-harness.js";

afterEach(cleanup);

const field = (): HTMLInputElement => document.querySelector<HTMLInputElement>("#command-palette-query")!;
const drawnSelected = (): string[] => Array.from(document.querySelectorAll<HTMLElement>('.sv-palette-row[aria-selected="true"]')).map((one) => one.getAttribute("aria-label") ?? "");

describe("the palette's Return on a screen's name goes to it (W5-1329)", () => {
  for (const typed of ["Access", "access", "Acc"]) {
    it(`with a request waiting, Ctrl+K, "${typed}", Return opens Access and answers nothing`, async () => {
      const shell = await mountShell(access({ requests: [pending("ar_waiting")] }));
      // Where vg was: on Session, the request's card drawn.
      await waitFor(() => expect(document.querySelector("#request-panel")).not.toBeNull());
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      await waitFor(() => expect(document.querySelector("#command-palette-query")).not.toBeNull());
      for (let at = 1; at <= typed.length; at++) fireEvent.change(field(), { target: { value: typed.slice(0, at) } });
      expect(drawnSelected()).toEqual(["Go to Access"]);
      const from = shell.called().length;
      fireEvent.keyDown(field(), { key: "Enter" });
      await waitFor(() => expect(document.querySelector("#command-palette")).toBeNull());
      // No chooser for how long, and nothing sent for the request.
      expect(document.body.textContent ?? "").not.toContain("For how long");
      expect(shell.approved()).toEqual([]);
      expect(shell.called().slice(from).filter((one) => /Approve|Deny/i.test(one))).toEqual([]);
      await waitFor(() => expect(document.querySelector("#rail-access")?.getAttribute("aria-current")).toBe("page"));
    });
  }
});
