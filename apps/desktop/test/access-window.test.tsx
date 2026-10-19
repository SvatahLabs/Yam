// @vitest-environment jsdom
/**
 * A request in the whole window: what a person — or an agent that can click
 * in Yam — can do with it (computer-control design §7.1, §10.2, §16.2; CA-U03).
 *
 * The request panel holds to four things, and the wave 2U verification broke
 * each of them in `Access.tsx` without failing a unit test (W2U-46): only the
 * packaged e2e, which a clean checkout's `pnpm -r test` skips, guarded three
 * of them, and nothing guarded "never defaults to Allow" or the "per request"
 * half of the click guard. So each is a case here, through the whole window —
 * the request arrives as the broker's event, as it does in the app:
 *
 *   * a request never takes focus;
 *   * it never defaults to Allow: no answer is the primary or focused, and
 *     Enter answers nothing;
 *   * a click is no answer for 750 ms after it appears — per request, so a
 *     request that takes another's place is guarded afresh;
 *   * while an agent may drive Yam, every Allow is inert and says to answer
 *     from a terminal, and lowering access (Deny) is not.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, allows, holdClock, mountShell, mountSmall, pending, settle, type Mounted } from "./shell-harness.js";
import { CLICK_GUARD_MS } from "../src/renderer/shell/Access.js";

let clock: ReturnType<typeof holdClock> | undefined;
afterEach(() => {
  clock?.release();
  clock = undefined;
  cleanup();
});

/**
 * A request arrives, as the broker's event and in what it answers from then on, and is drawn above the screen.
 * `extra` is put on the request as the broker would: a waiting call's hash, for one Allow once answers (W2U-11).
 */
async function arrive(shell: Mounted, id: string, program = "uptime", extra: Record<string, unknown> = {}): Promise<HTMLElement> {
  shell.responses.access = access({ ...(shell.responses.access.status as object), requests: [{ ...pending(id, program), ...extra }] });
  shell.fire({ kind: "access.requested", request: { ...pending(id, program), ...extra } });
  return await waitFor(() => {
    const panel = shell.container.querySelector<HTMLElement>("#request-panel");
    expect(panel?.textContent ?? "").toContain(program);
    return panel!;
  });
}

/** The broker says a request was answered, and answers without it from then on. */
function decided(shell: Mounted, id: string, waiting: Record<string, unknown>[] = []): void {
  shell.responses.access = access({ ...(shell.responses.access.status as object), requests: waiting });
  shell.fire({ kind: "access.decided", request: { id, principal: "p_one", status: "denied" }, by: "You (terminal)" });
}

const press = (shell: Mounted, id: string): void => act(() => shell.container.querySelector<HTMLButtonElement>(`#${id}`)!.click());

/** An element, once the window draws it. */
async function found<E extends Element = HTMLElement>(shell: Mounted, selector: string): Promise<E> {
  return await waitFor(() => {
    const one = shell.container.querySelector<E>(selector);
    expect(one, `${selector} is not drawn`).not.toBeNull();
    return one!;
  });
}

describe("a request takes no focus (design §16.2)", () => {
  it("leaves focus in the field a person is typing in, and takes none in a window where nothing has it", async () => {
    const shell = await mountShell(access());
    const field = await waitFor(() => {
      const found = shell.container.querySelector<HTMLInputElement>("#surfaces-url");
      expect(found).not.toBeNull();
      return found!;
    });
    field.focus();
    fireEvent.change(field, { target: { value: "https://exa" } });
    await arrive(shell, "ar_typing");
    await settle(50);
    expect(document.activeElement?.id, "the request took focus from the field a person was typing in").toBe("surfaces-url");

    (document.activeElement as HTMLElement).blur();
    decided(shell, "ar_typing");
    await waitFor(() => expect(shell.container.querySelector("#request-panel")).toBeNull());
    await arrive(shell, "ar_idle", "hostname");
    await settle(50);
    expect(document.activeElement?.closest("#request-panel"), "a request took focus in a window where nothing had it").toBeNull();
  });

  /*
   * The small window too (design §8, W2U-73): where the desktop has no tray, it
   * is where a person answers while an agent uses the screen, and its panel is
   * its own (`small`). Nothing held it to these rules: a small window that put
   * focus on its first Allow as a request arrived passed every test (the wave
   * 3a verification of W2U-46).
   */
  it("takes none in the small window either", async () => {
    const small = await mountSmall(access());
    await arrive(small, "ar_small_idle", "hostname");
    await settle(50);
    expect(document.activeElement?.closest("#request-panel"), "a request took focus in the small window").toBeNull();
  });
});

describe("a request never defaults to Allow (design §7.2, §16.2)", () => {
  it("draws no answer as the primary one or one to focus, on Session and on Access", async () => {
    const shell = await mountShell(access());
    const panel = await arrive(shell, "ar_look");
    expect(panel.querySelectorAll(".sv-btn-primary, [autofocus]").length, "an answer is drawn as the one to press").toBe(0);
    expect(panel.querySelector("form"), "the panel is a form, which Enter submits").toBeNull();
    // The same answers, in the Access screen's inspector.
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    const inspector = await waitFor(() => {
      const found = shell.container.querySelector<HTMLElement>("#inspector-request");
      expect(found?.querySelector("#inspector-request-deny") ?? null).not.toBeNull();
      return found!;
    });
    expect(inspector.querySelectorAll(".sv-btn-primary, [autofocus]").length, "an answer is drawn as the one to press on Access").toBe(0);
  });

  it("draws no answer as the primary one or one to focus in the small window (W2U-73)", async () => {
    const small = await mountSmall(access());
    const panel = await arrive(small, "ar_small_look");
    expect(panel.querySelectorAll(".sv-btn-primary, [autofocus]").length, "an answer is drawn as the one to press in the small window").toBe(0);
    expect(panel.querySelector("form"), "the small window's panel is a form, which Enter submits").toBeNull();
  });

  it("answers nothing to Enter, wherever it is pressed, as the request arrives and after the guard", async () => {
    const shell = await mountShell(access());
    clock = holdClock();
    const field = shell.container.querySelector<HTMLInputElement>("#surfaces-url")!;
    const panel = await arrive(shell, "ar_enter");
    const enter = (): void => {
      for (const target of [document.body, field, panel]) {
        fireEvent.keyDown(target, { key: "Enter", code: "Enter" });
        fireEvent.keyUp(target, { key: "Enter", code: "Enter" });
      }
    };
    enter();
    clock.advance(800);
    enter();
    await settle(50);
    expect(shell.approved(), "Enter allowed the request").toEqual([]);
  });
});

describe("⌘⇧A moves focus to the waiting request, never to one of its answers (design §16.2)", () => {
  /*
   * ⌘⇧A focused the panel's first enabled button, which is Allow until it
   * disconnects: ⌘⇧A, then Enter once the guard had lapsed, allowed — a
   * keyboard path whose first answer is Allow, a default to Allow by another
   * name. And on Access, where the request is in the inspector, and in the
   * small window, the key moved focus nowhere (W2U-45).
   */
  const chord = (): void => void fireEvent.keyDown(window, { key: "A", code: "KeyA", metaKey: true, shiftKey: true });
  /** What Enter on the focused element does, once the guard has lapsed: on a button, a press. */
  const enter = (): void => {
    const focused = document.activeElement as HTMLElement;
    fireEvent.keyDown(focused, { key: "Enter", code: "Enter" });
    act(() => focused.click());
  };
  const checked = async (shell: Mounted, where: string): Promise<void> => {
    const focused = document.activeElement as HTMLElement | null;
    clock!.advance(800);
    enter();
    await settle();
    expect(shell.approved(), `⌘⇧A, then Enter, allowed the request (focus was on "${focused?.textContent ?? ""}")`).toEqual([]);
    expect(focused?.closest(where) ?? null, `⌘⇧A did not move focus to the request (${where})`).not.toBeNull();
    expect(focused?.closest("button") ?? null, `⌘⇧A moved focus to an answer: "${focused?.textContent ?? ""}"`).toBeNull();
  };

  it("on Session: the docked request itself (W2U-45)", async () => {
    const shell = await mountShell(access());
    clock = holdClock();
    await arrive(shell, "ar_key");
    chord();
    await checked(shell, "#request-panel");
  });

  it("on Access: the request in the inspector (W2U-45)", async () => {
    const shell = await mountShell(access({ requests: [pending("ar_on_access")] }));
    clock = holdClock();
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await found(shell, "#inspector-request-allow-disconnect");
    chord();
    await checked(shell, "#inspector-request");
  });

  it("in the small window: its request (W2U-45)", async () => {
    const small = await mountSmall(access({ requests: [pending("ar_small")] }));
    clock = holdClock();
    await found(small, "#request-panel");
    chord();
    await checked(small, "#request-panel");
  });
});

describe("a click is no answer for 750 ms after a request appears, per request (design §16.2)", () => {
  it("ignores a click at once, takes one after, and guards the next request afresh", async () => {
    const shell = await mountShell(access());
    clock = holdClock();
    await arrive(shell, "ar_first");
    clock.advance(40);
    press(shell, "request-panel-allow-disconnect");
    await settle();
    expect(shell.approved(), "a click 40 ms after the request appeared was taken").toEqual([]);
    clock.advance(800);
    press(shell, "request-panel-allow-disconnect");
    await waitFor(() => expect(shell.approved()).toEqual(["ar_first"]));

    // It is answered and goes; a while later, the next one arrives in the same place.
    decided(shell, "ar_first");
    await waitFor(() => expect(shell.container.querySelector("#request-panel")).toBeNull());
    clock.advance(5_000);
    await arrive(shell, "ar_next", "hostname");
    clock.advance(40);
    press(shell, "request-panel-allow-disconnect");
    await settle();
    expect(shell.approved(), "the next request: a click 40 ms after it appeared was taken").toEqual(["ar_first"]);
    clock.advance(800);
    press(shell, "request-panel-allow-disconnect");
    await waitFor(() => expect(shell.approved()).toEqual(["ar_first", "ar_next"]));
  });

  it("guards a request that takes the place of the one answered before it", async () => {
    const shell = await mountShell(access());
    clock = holdClock();
    await arrive(shell, "ar_front");
    // A second request waits behind the first, long enough for the first's guard to lapse.
    shell.responses.access = access({ ...(shell.responses.access.status as object), requests: [pending("ar_front"), pending("ar_behind", "whoami")] });
    shell.fire({ kind: "access.requested", request: pending("ar_behind", "whoami") });
    await waitFor(() => expect(shell.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 2 requests waiting"));
    clock.advance(900);
    // The first is answered from a terminal: the second moves into its place, under the pointer.
    decided(shell, "ar_front", [pending("ar_behind", "whoami")]);
    await waitFor(() => expect(shell.container.querySelector("#request-panel")?.textContent ?? "").toContain("whoami"));
    clock.advance(40);
    press(shell, "request-panel-allow-disconnect");
    await settle();
    expect(shell.approved(), "a click as the next request moved into the panel was taken").toEqual([]);
  });

  /*
   * On Access the docked panel is not drawn: the inspector holds the waiting
   * request, with the same answers and, until W2U-43, no guard — "read, not
   * arrived at". But a request arrives there too, and the next one takes the
   * place of one answered: a double click on an Allow, 24 ms apart, allowed
   * request A and then request B, which nobody had read.
   */
  /*
   * W3A-53: a request is known by its copy and its id, and the person's
   * status lists another copy's request of the same id as a request of its
   * own. The guard knew a request by its id: the other copy's, taking the
   * place of the one answered, was the same request to it, and a click as it
   * moved in was taken as an answer to it, never read.
   */
  it("guards another copy's request of the same id that takes the place of the one answered (W3A-53)", async () => {
    const copy = "http://127.0.0.1:2";
    const theirs = { ...pending("ar_twin", "whoami"), elsewhere: true, broker: copy };
    const shell = await mountShell(access({ requests: [pending("ar_twin"), theirs] }));
    clock = holdClock();
    await waitFor(() => expect(shell.container.querySelector("#access-chip")?.getAttribute("aria-label")).toBe("Access: 2 requests waiting"));
    clock.advance(900);
    // This copy's is answered from a terminal: the other copy's, of the same id, moves into its place, under the pointer.
    decided(shell, "ar_twin", [theirs]);
    await waitFor(() => expect(shell.container.querySelector("#request-panel")?.textContent ?? "").toContain("whoami"));
    clock.advance(40);
    press(shell, "request-panel-allow-disconnect");
    await settle();
    expect(shell.approved(), "a click as another copy's request of the same id moved into the panel was taken").toEqual([]);
    // Read, it is answered — at its copy.
    clock.advance(CLICK_GUARD_MS);
    press(shell, "request-panel-allow-disconnect");
    await waitFor(() => expect(shell.approved()).toEqual(["ar_twin"]));
    expect(shell.fake.calls.find((one) => one.method === "postAccessRequestsByIdApprove")?.args[1]).toMatchObject({ broker: copy });
  });

  it("guards the Access screen's answers too: a double click answers the request it was meant for, not the next (W2U-43)", async () => {
    const shell = await mountShell(access({ requests: [pending("ar_a", "hostname"), pending("ar_b", "uptime")] }));
    clock = holdClock();
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await waitFor(() => expect(shell.container.querySelector("#inspector-request")?.textContent ?? "").toContain("hostname"));
    clock.advance(900);
    // A is allowed and the broker decides it: from then on it answers with B alone.
    shell.responses.access = access({ requests: [pending("ar_b", "uptime")] });
    press(shell, "inspector-request-allow-disconnect");
    await waitFor(() => expect(shell.approved()).toEqual(["ar_a"]));
    shell.fire({ kind: "access.decided", request: { id: "ar_a", principal: "p_one", status: "approved" }, by: "You (Yam)" });
    // B takes A's place, under the pointer; the second click of the double click lands on it.
    await waitFor(() => expect(shell.container.querySelector("#inspector-request")?.textContent ?? "").toContain("uptime"));
    clock.advance(24);
    press(shell, "inspector-request-allow-disconnect");
    await settle();
    expect(shell.approved(), "the second click of a double click allowed the request that took the first one's place").toEqual(["ar_a"]);
  });

  it("guards a request that arrives in the Access screen's inspector (W2U-43)", async () => {
    const shell = await mountShell(access());
    clock = holdClock();
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await found(shell, "#access-requests");
    clock.advance(5_000);
    shell.responses.access = access({ requests: [pending("ar_new")] });
    shell.fire({ kind: "access.requested", request: pending("ar_new") });
    await found(shell, "#inspector-request-allow-disconnect");
    press(shell, "inspector-request-allow-disconnect");
    await settle();
    expect(shell.approved(), "a click as the request appeared in the inspector was taken").toEqual([]);
    clock.advance(800);
    press(shell, "inspector-request-allow-disconnect");
    await waitFor(() => expect(shell.approved()).toEqual(["ar_new"]));
  });

  /*
   * A request is its copy of Yam's and its id there (W2U-10): two copies can
   * give one id. The guard was kept by the id alone, so when the request on
   * this copy was answered and the one with the same id on another copy took
   * its place under the pointer, it was not guarded afresh, and the second
   * click of a double click, 24 ms later, allowed it unread. Found by the
   * wave 3a re-check of W2U-43.
   */
  it("guards afresh a request with the same id on another copy of Yam that takes the place of one answered (W2U-43, W2U-10)", async () => {
    const other = { ...pending("ar_same", "uptime"), broker: "http://127.0.0.1:59999" };
    const shell = await mountShell(access({ requests: [pending("ar_same", "hostname"), other] }));
    clock = holdClock();
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await waitFor(() => expect(shell.container.querySelector("#inspector-request")?.textContent ?? "").toContain("hostname"));
    clock.advance(900);
    shell.responses.access = access({ requests: [other] });
    press(shell, "inspector-request-allow-disconnect");
    await waitFor(() => expect(shell.approved()).toEqual(["ar_same"]));
    shell.fire({ kind: "access.decided", request: { id: "ar_same", principal: "p_one", status: "approved" }, by: "You (Yam)" });
    await waitFor(() => expect(shell.container.querySelector("#inspector-request")?.textContent ?? "").toContain("uptime"));
    clock.advance(24);
    press(shell, "inspector-request-allow-disconnect");
    await settle();
    expect(shell.approved(), "the second click of a double click allowed the other copy's request, which took the first one's place").toEqual(["ar_same"]);
  });
});

describe("while an agent may drive Yam, what raises access is inert (design §10.2)", () => {
  it("disables every Allow, on Session and on Access, leaves Deny live, and says to answer from a terminal", async () => {
    const shell = await mountShell(access({ yamDrivers: ["driver (MCP)"] }));
    clock = holdClock();
    // A waiting call's request, so every Allow is drawn — Allow once too (W2U-11) — and each must be inert.
    const panel = await arrive(shell, "ar_inert", "uptime", { batch: "sha256:5f1c" });
    fireEvent.click(panel.querySelector("#request-panel-more")!);
    const checked = (where: HTMLElement, prefix: string): void => {
      const allow = allows(where);
      expect(allow.length, `${prefix}: no Allow drawn`).toBeGreaterThanOrEqual(3);
      for (const one of allow) expect(one.disabled, `${prefix}: "${one.textContent ?? ""}" is live`).toBe(true);
      expect(where.querySelector<HTMLButtonElement>(`#${prefix}-deny`)?.disabled, `${prefix}: Deny is inert`).toBe(false);
      expect(where.querySelector<HTMLButtonElement>(`#${prefix}-deny-always`)?.disabled, `${prefix}: Deny always is inert`).toBe(false);
      const inert = where.querySelector(`#${prefix}-inert`)?.textContent ?? "";
      expect(inert).toContain("from a terminal");
      expect(inert).toContain("yam access watch");
    };
    checked(panel, "request-panel");
    clock.advance(800);
    for (const one of allows(panel)) act(() => one.click());
    await settle();
    expect(shell.approved(), "an inert Allow allowed").toEqual([]);

    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    const inspector = await waitFor(() => {
      const found = shell.container.querySelector<HTMLElement>("#inspector-request");
      expect(found?.querySelector("#inspector-request-more") ?? null).not.toBeNull();
      return found!;
    });
    fireEvent.click(inspector.querySelector("#inspector-request-more")!);
    checked(inspector, "inspector-request");
  });

  /*
   * Pairing hands out a credential (CA-U07), and a paired agent's requests
   * carry no "not paired" mark and are offered Allow always. The registry
   * counts it as raising access; but Session's button was never disabled, and
   * the shell's runAction asked nothing before running an action, so with an
   * agent able to drive Yam the pairing was sent and the credential drawn on
   * Session — an agent could mint itself a paired identity (W2U-44).
   */
  it("makes Pair an agent inert, says why, and points to a terminal (W2U-44)", async () => {
    const shell = await mountShell(access({ yamDrivers: ["driver (MCP)"] }));
    fireEvent.click(await found(shell, "#inspector-agent-summary"));
    const pair = await found<HTMLButtonElement>(shell, "#action-access-pair");
    expect(pair.disabled, "Pair an agent is live while an agent may drive Yam").toBe(true);
    expect(pair.title).toContain("can use Yam right now");
    const why = shell.container.querySelector("#agent-pair-inert")?.textContent ?? "";
    expect(why).toContain("can use Yam right now");
    expect(why).toContain("yam access agents --pair");
    act(() => pair.click());
    await settle();
    expect(shell.container.querySelector("#sv-ask"), "it asked for a name to pair").toBeNull();
    expect(shell.called(), "the pairing was sent").not.toContain("postAccessAgents");
  });

  it("refuses what may not run whatever asked for it: a name given after an agent came to drive Yam pairs nothing (W2U-44)", async () => {
    const shell = await mountShell(access());
    fireEvent.click(await found(shell, "#inspector-agent-summary"));
    act(() => shell.container.querySelector<HTMLButtonElement>("#action-access-pair")!.click());
    const ask = await found(shell, "#sv-ask");
    // While the name is asked for, an agent connects whose server's flags name Yam: from now on it may drive this window.
    shell.responses.access = access({ yamDrivers: ["driver (MCP)"] });
    const loads = (): number => shell.called().filter((one) => one === "getAccess").length;
    const before = loads();
    shell.fire({ kind: "agent.connected", agent: { id: "p_driver", label: "driver (MCP)", transport: "stdio" } });
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
    await settle(50);
    fireEvent.change(ask.querySelector("input")!, { target: { value: "minted by a driver" } });
    fireEvent.click(ask.querySelector("#sv-ask-submit")!);
    await settle(50);
    expect(shell.called(), "the pairing was sent").not.toContain("postAccessAgents");
    expect(shell.container.querySelector("#status-context")?.textContent ?? "").toContain("can use Yam right now");
  });
});

/*
 * W3A-23: the palette's Allow the request asks for how long, and offered once
 * for every request, which the broker refuses for one asked ahead (W2U-11).
 */
describe("the palette's Allow asks for how long with once only where it applies (W3A-23)", () => {
  const ask = async (extra: Record<string, unknown>): Promise<string> => {
    const shell = await mountShell(access({ requests: [{ ...pending("ar_pal", "uptime"), ...extra }] }));
    fireEvent.click(shell.container.querySelector("#access-chip-open")!);
    await found(shell, "#inspector-request-deny");
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });
    act(() => (shell.container.ownerDocument.querySelector<HTMLElement>("#palette-access-approve") ?? document.body).click());
    const asking = await found(shell, "#sv-ask");
    const said = asking.textContent ?? "";
    cleanup();
    return said;
  };

  it("leaves once out for a request asked ahead, and offers it for one a waiting call made", async () => {
    const ahead = await ask({});
    expect(ahead).toContain("For how long:");
    expect(ahead, "the palette's prompt offers once for a request asked ahead").not.toMatch(/once/);
    expect(await ask({ batch: "sha256:5f1c" })).toMatch(/For how long: once/);
  });
});

