// @vitest-environment jsdom
/**
 * One agent's two batches on one app read apart in Access's Waiting for you
 * (W5-65). Both ask "move and click your pointer in xterm" and "type and
 * press keys in xterm"; what tells them apart is what each would do, which
 * the inspector says under "It would" and the row did not.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { access, mountShell } from "./shell-harness.js";

const UI_CSS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "packages", "ui", "ui.css");

afterEach(cleanup);

const FIRST = {
  id: "ar_paste",
  principal: "p_cursor",
  batch: "sha256:aa01",
  asks: [
    { permission: "input.pointer", scope: ["xterm"] },
    { permission: "input.keyboard", scope: ["xterm"] },
  ],
  preview: ["click in xterm", "paste what is on your clipboard"],
  risk: "high",
  reason: { text: "finish the form", by: "agent" },
  status: "pending",
  expiresAt: "2099-09-09T18:59:00.000Z",
};
const SECOND = { ...FIRST, id: "ar_type", batch: "sha256:bb02", preview: ["click in xterm", "type into xterm: “y”"] };

describe("Access's rows for one agent's two batches (W5-65)", () => {
  it("each says what it would do, so the two rows do not read the same", async () => {
    const shell = await mountShell(access({ requests: [FIRST, SECOND] }));
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await waitFor(() => expect(shell.container.querySelectorAll("#access-requests tbody tr").length).toBe(2));
    const rows = [...shell.container.querySelectorAll("#access-requests tbody tr")].map((row) => (row.textContent ?? "").replace(/\s+/g, " "));
    expect(rows[0]).toContain("It would click in xterm; paste what is on your clipboard");
    expect(rows[1]).toContain("It would click in xterm; type into xterm: “y”");
    expect(rows[0]).not.toBe(rows[1]);
  });
});

/*
 * What a request would do is a sentence (W5-337): "It would click in xterm;
 * paste what you last copied" was drawn as code chips, in monospace on a grey
 * box, in the row and in the inspector. A program's name under "Wants to" is
 * a name the agent gave, and keeps its chip.
 */
describe("Access draws what a request would do as words, not code (W5-337)", () => {
  it("in its rows and its inspector; a program's name keeps its chip", async () => {
    const shell = await mountShell(access({ requests: [FIRST, SECOND] }));
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await waitFor(() => expect(shell.container.querySelector("#inspector-request-would")).not.toBeNull());
    const would = [...shell.container.querySelectorAll(".sv-request-would-row .sv-ask-scope, #inspector-request-would .sv-ask-scope")];
    expect(would.length).toBe(6);
    for (const one of would) expect(one.classList.contains("sv-ask-words"), one.textContent ?? "").toBe(true);
    const names = [...shell.container.querySelectorAll("#access-requests .sv-ask-scope")].filter((one) => one.closest(".sv-request-would-row") === null);
    expect(names.map((one) => one.textContent)).toContain("xterm");
    for (const one of names) expect(one.classList.contains("sv-ask-words"), one.textContent ?? "").toBe(false);
  });

  it("draws those words in the text's own font, with no box around them", () => {
    const rule = /\.sv-ask-scope\.sv-ask-words\s*\{([^}]*)\}/.exec(readFileSync(UI_CSS, "utf8"))?.[1] ?? "";
    expect(rule).toMatch(/font-family:\s*inherit/);
    expect(rule).toMatch(/font-size:\s*inherit/);
    expect(rule).toMatch(/background:\s*none/);
  });
});
