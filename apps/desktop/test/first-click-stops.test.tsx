// @vitest-environment jsdom
/**
 * Stop every agent acts on the first click, even with Yam in the background
 * (release-0.2.2.md §2; the owner, 2026-11-26, (g); IA-2 of the 2026-11-10
 * UAT, where it took two clicks on macOS).
 *
 * The main window takes the first click on macOS (`acceptFirstMouse`), and
 * the renderer lets the click that brings the window forward act on Stop
 * every agent alone: anywhere else that click is swallowed whole — its press,
 * its release, its click — so nothing is answered, chosen or focused by it. A
 * press brings the window forward when the window does not have the focus, or
 * came forward (got it back after losing it) less than 500 ms before and no
 * press since has. A window that opens with the focus takes its first click.
 *
 * jsdom has no window server: a window in the background is
 * `document.hasFocus()` false, and the window coming forward is its `blur` then `focus`
 * events. Shown failing on b9dfa979: there is no rule, so the click in the
 * background answered the request; the window takes no first click.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { ACTIVATING_MS, FIRST_CLICK_ACTS, guardFirstClick, onMacOS } from "../src/renderer/first-click.js";
import { CLICK_GUARD_MS } from "../src/renderer/shell/Access.js";
import { access, allows, holdClock, mountShell, pending, type Mounted } from "./shell-harness.js";

const HERE = dirname(fileURLToPath(import.meta.url));

let undo: Array<() => void> = [];
afterEach(() => {
  for (const one of undo.reverse()) one();
  undo = [];
  cleanup();
});

/** Whether the window has the focus, as the window server would say. */
function focus(has: boolean): void {
  const before = Object.getOwnPropertyDescriptor(document, "hasFocus");
  Object.defineProperty(document, "hasFocus", { configurable: true, value: () => has });
  undo.push(() => (before === undefined ? delete (document as { hasFocus?: unknown }).hasFocus : Object.defineProperty(document, "hasFocus", before)));
}

/** The window coming forward from the background: it loses the focus, then gets it. */
function comeForward(): void {
  act(() => {
    window.dispatchEvent(new FocusEvent("blur"));
    window.dispatchEvent(new FocusEvent("focus"));
  });
}

/** One click as a pointer makes it: its press, its release, and the click. */
function click(target: Element): void {
  act(() => {
    fireEvent.pointerDown(target, { button: 0 });
    fireEvent.mouseDown(target, { button: 0 });
    fireEvent.pointerUp(target, { button: 0 });
    fireEvent.mouseUp(target, { button: 0 });
    fireEvent.click(target, { button: 0 });
  });
}

describe("the rule (release-0.2.2.md §2)", () => {
  /** Two controls, one marked to act on the first click (with something inside it), and what reached each. */
  function page(now: () => number) {
    document.body.innerHTML = `<button id="answer">Allow</button><button id="stop" data-first-click="${FIRST_CLICK_ACTS}"><span id="stop-words">Stop every agent</span></button>`;
    const reached: string[] = [];
    for (const id of ["answer", "stop"]) {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) document.getElementById(id)!.addEventListener(type, () => reached.push(`${id}:${type}`));
    }
    undo.push(guardFirstClick(window, now));
    return reached;
  }

  it("swallows the whole click that brings the window forward, and its press's default, anywhere but a marked control", () => {
    focus(false);
    const reached = page(() => 0);
    const pressed = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    document.getElementById("answer")!.dispatchEvent(pressed);
    expect(pressed.defaultPrevented, "the press would focus what it is on").toBe(true);
    click(document.getElementById("answer")!);
    expect(reached).toEqual([]);
  });

  it("lets it through, every part of it, to a marked control, and to what is inside one", () => {
    focus(false);
    const reached = page(() => 0);
    click(document.getElementById("stop-words")!);
    expect(reached).toEqual(["stop:pointerdown", "stop:mousedown", "stop:pointerup", "stop:mouseup", "stop:click"]);
  });

  it("counts a press as the one that brought the window forward within 500 ms of the focus, once: a second click acts", () => {
    let now = 1_000;
    focus(true);
    const reached = page(() => now);
    comeForward();
    now += ACTIVATING_MS - 1;
    click(document.getElementById("answer")!);
    expect(reached, "the click that brought the window forward").toEqual([]);
    now += 10;
    click(document.getElementById("answer")!);
    expect(reached, "the next click").toEqual(["answer:pointerdown", "answer:mousedown", "answer:pointerup", "answer:mouseup", "answer:click"]);
  });

  it("leaves every click alone in a window that has had the focus a while", () => {
    let now = 1_000;
    focus(true);
    const reached = page(() => now);
    comeForward();
    now += ACTIVATING_MS;
    click(document.getElementById("answer")!);
    expect(reached).toHaveLength(5);
  });

  it("lets the first click act in a window that opened with the focus, whose focus came at once: it was never in the background", () => {
    // As Chromium opens a page: the window's focus at load, with no loss of it before. A clock that stands still (a test's) is no different.
    focus(true);
    const reached = page(() => 1_000);
    act(() => void window.dispatchEvent(new FocusEvent("focus")));
    click(document.getElementById("answer")!);
    expect(reached).toHaveLength(5);
  });

  it("counts the press that found the window in the background as the one, when the focus follows it: the next click acts", () => {
    let now = 1_000;
    focus(true);
    const reached = page(() => now);
    act(() => void window.dispatchEvent(new FocusEvent("blur")));
    focus(false);
    click(document.getElementById("answer")!);
    expect(reached, "the click that brought the window forward").toEqual([]);
    // The window server gives the focus after the press.
    focus(true);
    now += 20;
    act(() => void window.dispatchEvent(new FocusEvent("focus")));
    now += 100;
    click(document.getElementById("answer")!);
    expect(reached, "the next click, within 500 ms").toHaveLength(5);
  });

  it("is macOS's alone, by what Chromium says of the platform", () => {
    expect(onMacOS({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.2 Chrome/138 Electron/37 Safari/537.36" })).toBe(true);
    expect(onMacOS({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138 Electron/37 Safari/537.36" })).toBe(false);
    expect(onMacOS({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138 Electron/37 Safari/537.36" })).toBe(false);
  });
});

describe("Yam's window in the background (release-0.2.2.md §2)", () => {
  async function inBackground(): Promise<{ shell: Mounted; clock: ReturnType<typeof holdClock> }> {
    const shell = await mountShell(access({ requests: [pending("ar_background")] }));
    const clock = holdClock();
    undo.push(() => clock.release());
    // Past the time an answer drawn just now ignores a click (W2U-*), so the click is judged by the rule alone.
    clock.advance(CLICK_GUARD_MS + 50);
    undo.push(guardFirstClick(window, () => Date.now()));
    return { shell, clock };
  }

  it("stops every agent on the first click on Stop", async () => {
    const { shell } = await inBackground();
    const stop = await waitFor(() => shell.container.querySelector<HTMLElement>("#access-chip-stop")!);
    expect(stop.getAttribute("data-first-click")).toBe(FIRST_CLICK_ACTS);
    focus(false);
    click(stop);
    await waitFor(() => expect(shell.called()).toContain("postAccessStop"));
  });

  it("answers nothing with the click that brings it forward on Allow, and the next click answers", async () => {
    const { shell, clock } = await inBackground();
    const allow = await waitFor(() => {
      const one = allows(shell.container)[0];
      expect(one).toBeDefined();
      return one!;
    });
    focus(false);
    click(allow);
    await act(async () => await new Promise((done) => setTimeout(done, 30)));
    expect(shell.approved()).toEqual([]);
    expect(document.activeElement).not.toBe(allow);
    // The window has come forward; a moment later, the person clicks again.
    focus(true);
    act(() => void window.dispatchEvent(new FocusEvent("focus")));
    clock.advance(ACTIVATING_MS + 100);
    click(allows(shell.container)[0]!);
    await waitFor(() => expect(shell.approved()).toEqual(["ar_background"]));
  });

  it("marks every Stop every agent in the bar to act on the first click, and nothing else in it", async () => {
    const { shell } = await inBackground();
    act(() => void fireEvent.click(shell.container.querySelector("#access-chip-open")!));
    const bar = await waitFor(() => shell.container.querySelector<HTMLElement>("#action-access-stop")!);
    expect(bar.getAttribute("data-first-click")).toBe(FIRST_CLICK_ACTS);
    const marked = [...shell.container.querySelectorAll(`[data-first-click="${FIRST_CLICK_ACTS}"]`)].map((one) => one.id);
    expect(new Set(marked)).toEqual(new Set(["access-chip-stop", "action-access-stop"]));
  });
});

describe("the main window takes the first click (release-0.2.2.md §2)", () => {
  const main = readFileSync(join(HERE, "../src/main/index.ts"), "utf8");
  const options = (opening: string): string => {
    const from = main.indexOf(opening);
    expect(from, opening).toBeGreaterThan(-1);
    return main.slice(from, main.indexOf("webPreferences", from));
  };

  it("on the main window, and not on the small one", () => {
    expect(options("const created = new BrowserWindow({")).toMatch(/\n\s+acceptFirstMouse: true,\n/);
    expect(options("small = new BrowserWindow({")).not.toMatch(/acceptFirstMouse/);
  });

  it("with the renderer's rule installed on macOS, in the main window alone", () => {
    const entry = readFileSync(join(HERE, "../src/renderer/main.tsx"), "utf8");
    expect(entry).toMatch(/if \(onMacOS\(\) && new URLSearchParams\(window\.location\.search\)\.get\("small"\) !== "1"\) guardFirstClick\(\);/);
  });
});
