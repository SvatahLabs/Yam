// @vitest-environment jsdom
/**
 * A person's palette shows a person's words, and the key if there is one (W5-937).
 *
 * g5's frame: the palette's row for Bind targets read "record … yam record
 * --flow <file> B": the command line took the row, and the person's words
 * were cut to "…". The command is for a terminal (the cockpit and `yam
 * help` say it there); in the window the row is the action's words, its
 * area and its key.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

const row = (label: string): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`button.sv-palette-row[aria-label="${label}"]`);
const words = (label: string): string => (row(label)?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("the palette in the window (W5-937)", () => {
  it("shows no command line in any row; Bind targets reads as its words and its key", async () => {
    const shell = await mountShell(access());
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(row("Bind targets")).not.toBeNull());
    expect(document.querySelectorAll(".sv-palette-cli").length).toBe(0);
    const all = [...document.querySelectorAll("button.sv-palette-row")].map((one) => (one.textContent ?? "").replace(/\s+/g, " "));
    // A reason may name a command in a sentence ("It runs from a terminal, as yam tool serve."); a row is not a command line, flags and placeholders.
    expect(all.filter((one) => /--[a-z]|<[a-z]+>/.test(one))).toEqual([]);
    expect(words("Bind targets")).toContain("Bind targets");
    expect(words("Bind targets")).not.toContain("--flow");
  });
});
