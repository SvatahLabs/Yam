// @vitest-environment jsdom
/**
 * YB-53 (the 0.2.2 guest UAT, T7): the Session card's "Hand over until it
 * disconnects" hands over in one step.
 *
 * It opened a "For how long" prompt, whose "disconnect" was only a
 * placeholder, and the typed answer ran the approve without the request:
 * "Choose a request to allow first.". A handover says how long itself, so
 * nothing asks; and a prompt an action does open keeps what the press gave it,
 * so its answer runs the action with all of it.
 *
 * Shown failing on f168e8aa: Hand over drew the prompt and sent nothing; the
 * answer to a prompt ran the action with the typed field alone.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { ACTIONS, actionById } from "@svatah/yam-screens";
import { CLICK_GUARD_MS } from "../src/renderer/shell/Access.js";
import { access, holdClock, mountShell, pending, settle, type Mounted } from "./shell-harness.js";

let undo: Array<() => void> = [];
afterEach(() => {
  for (const one of undo.reverse()) one();
  undo = [];
  vi.restoreAllMocks();
  cleanup();
});

async function found<E extends Element = HTMLElement>(shell: Mounted, selector: string): Promise<E> {
  return await waitFor(() => {
    const one = shell.container.ownerDocument.querySelector<E>(selector);
    expect(one, selector).not.toBeNull();
    return one!;
  });
}

/** The main window on Session with one request on its card, past the moment a just-drawn answer ignores a click. */
async function onSession(): Promise<Mounted> {
  const shell = await mountShell(access({ requests: [pending("ar_card")] }));
  const clock = holdClock();
  undo.push(() => clock.release());
  await found(shell, "#request-panel-more");
  clock.advance(CLICK_GUARD_MS + 50);
  return shell;
}

const approvals = (shell: Mounted): unknown[][] => shell.fake.calls.filter((one) => one.method === "postAccessRequestsByIdApprove").map((one) => one.args);

describe("Hand over on the Session card (YB-53)", () => {
  it("hands over at once, with no prompt for how long", async () => {
    const shell = await onSession();
    act(() => fireEvent.click(shell.container.querySelector("#request-panel-more")!));
    const hand = await found<HTMLButtonElement>(shell, "#request-panel-hand-over");
    act(() => fireEvent.click(hand));
    await settle(50);
    expect(shell.container.ownerDocument.querySelector("#sv-ask"), "it asked how long for a handover").toBeNull();
    await waitFor(() => expect(approvals(shell)).toEqual([["ar_card", { until: "disconnect", handover: true }]]));
    expect(shell.container.querySelector("#status-context")?.textContent ?? "").not.toContain("Choose a request to allow first");
  });

  it("is not offered for live view, which a handover never gives", async () => {
    const shell = await mountShell(access({ requests: [{ ...pending("ar_live"), asks: [{ permission: "screen.live", scope: ["Safari"] }], preview: ["see Safari live"] }] }));
    const more = await found(shell, "#request-panel-more");
    act(() => fireEvent.click(more));
    await found(shell, "#request-panel-allow-hour");
    expect(shell.container.querySelector("#request-panel-hand-over")).toBeNull();
  });

  it("keeps the request and the handover through a prompt an action opens, and runs with them and the answer", async () => {
    const approve = actionById("access.approve")!;
    const needs = approve.needs;
    // One more thing to ask, so the press goes through the prompt as Hand over did.
    Object.defineProperty(approve, "needs", { configurable: true, writable: true, value: [...(needs ?? []), { name: "note", label: "A note" }] });
    undo.push(() => Object.defineProperty(approve, "needs", { configurable: true, writable: true, value: needs }));
    const run = vi.spyOn(approve, "run").mockResolvedValue({ ok: true, message: "Allowed." });
    const shell = await onSession();
    act(() => fireEvent.click(shell.container.querySelector("#request-panel-more")!));
    act(() => fireEvent.click(shell.container.querySelector("#request-panel-hand-over")!));
    const ask = await found(shell, "#sv-ask");
    fireEvent.change(ask.querySelector("input")!, { target: { value: "for the notes" } });
    fireEvent.submit(ask.querySelector("form")!);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![1]).toMatchObject({ request: "ar_card", handover: true, note: "for the notes" });
  });
});

describe("a prompt keeps every answer so far (YB-53)", () => {
  it("runs Allow an agent to do something, asked four things, with all four", async () => {
    const grant = ACTIONS.find((one) => one.id === "access.grant")!;
    const run = vi.spyOn(grant, "run").mockResolvedValue({ ok: true, message: "Allowed." });
    vi.spyOn(grant, "availableWhen").mockReturnValue(true);
    const shell = await mountShell(access());
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });
    act(() => (shell.container.ownerDocument.querySelector<HTMLElement>("#palette-access-grant") ?? document.body).click());
    const answers = ["Claude Code", "app.drive", "TextEdit", "2h"];
    for (const answer of answers) {
      const ask = await found(shell, "#sv-ask");
      fireEvent.change(ask.querySelector("input")!, { target: { value: answer } });
      fireEvent.submit(ask.querySelector("form")!);
      await settle();
    }
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![1]).toMatchObject({ agent: "Claude Code", permission: "app.drive", scope: "TextEdit", until: "2h" });
    expect(shell.container.ownerDocument.querySelector("#sv-ask"), "it kept asking").toBeNull();
  });
});
