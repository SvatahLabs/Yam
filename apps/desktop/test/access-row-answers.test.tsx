// @vitest-environment jsdom
/**
 * A request is answered where it is shown (W5-151; design §7.1, §7.2).
 *
 * p2's macOS guest drew Access with a request waiting (access-app-pending):
 * the "Waiting for you" card said who asks, what it wants and its risk, and
 * offered no answer. Allow and Deny were only in the inspector, below its fold
 * in a small window, so a person looking at the request had nothing to press.
 *
 * Each row now answers. Deny lowers, so it is the row's own button and acts at
 * once, after the same guard as every answer (W2U-43). Allow stays behind the
 * rule that what a person allows is what they read (design §7.1; W3A-20): the
 * row's "Read and allow" chooses the request and opens it in the inspector,
 * focus on the request itself and its answers in sight, and allows nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState, type FakeResponses, type ScreenParams } from "@svatah/yam-screens";
import { AccessInspector, AccessScreen, CLICK_GUARD_MS } from "../src/renderer/shell/Access.js";
import { access, pending } from "./shell-harness.js";

/*
 * jsdom lays nothing out and has no scrollIntoView; each test records what
 * was scrolled into sight instead.
 */
let scrolled: string[] = [];
beforeEach(() => {
  scrolled = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    scrolled.push(this.id);
  });
});
afterEach(() => {
  cleanup();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

const load = async (answers: FakeResponses["access"]): Promise<AccessState> => (await screenById("access").load(fakeService({ access: answers }), {})) as AccessState;
const actions = actionsForScreen("access");

/** Access as the window draws it: the screen and its inspector, one set of params between them, and the chosen request loaded from them, as the shell keeps them. */
function Both(props: { readonly state: AccessState; readonly onAction: (id: string, args?: Readonly<Record<string, unknown>>) => void; readonly chosen?: (params: ScreenParams) => void }): React.JSX.Element {
  const [params, setParams] = useState<ScreenParams>({});
  const onParams = (next: ScreenParams): void => {
    props.chosen?.(next);
    setParams(next);
  };
  const state = { ...props.state, ...(params.selected === undefined ? {} : { selected: params.selected }) };
  return (
    <>
      <main>
        <AccessScreen state={state} params={params} actions={actions} onAction={props.onAction} onParams={onParams} />
      </main>
      <aside id="inspector">
        <AccessInspector state={state} params={params} actions={actions} onAction={props.onAction} onParams={onParams} />
      </aside>
    </>
  );
}

/** The clock held, so the arrival guard can be passed on purpose. */
function heldClock(): { pass: () => void; release: () => void } {
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  return { pass: () => (now += CLICK_GUARD_MS + 1), release: () => (Date.now = real) };
}

describe("a request waiting is answered from its row (W5-151)", () => {
  it("offers Deny and Read and allow in each row of Waiting for you, and no Allow there", async () => {
    const state = await load(access({ requests: [pending("ar_one", "uptime"), pending("ar_two", "whoami")] }));
    const { container } = render(<Both state={state} onAction={() => undefined} />);
    const rows = [...container.querySelectorAll("#access-requests tbody tr")];
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const labels = [...row.querySelectorAll("button")].map((one) => one.textContent ?? "");
      expect(labels, row.textContent ?? "").toEqual(["Read and allow", "Deny"]);
    }
    expect(container.querySelector("#access-requests-deny-ar-one")).not.toBeNull();
    expect(container.querySelector("#access-requests-read-ar-two")).not.toBeNull();
  });

  it("denies that request once from its row, after the arrival guard, and takes no click within it", async () => {
    const state = await load(access({ requests: [pending("ar_one", "uptime"), pending("ar_two", "whoami")] }));
    const answered: Array<[string, unknown]> = [];
    const clock = heldClock();
    try {
      const { container } = render(<Both state={state} onAction={(id, args) => answered.push([id, args])} />);
      fireEvent.click(container.querySelector("#access-requests-deny-ar-two")!);
      expect(answered).toEqual([]);
      clock.pass();
      fireEvent.click(container.querySelector("#access-requests-deny-ar-two")!);
    } finally {
      clock.release();
    }
    expect(answered).toEqual([["access.deny", { request: "ar_two", for: "once" }]]);
  });

  it("Read and allow chooses the request, puts focus on it in the inspector with its answers in sight, and allows nothing", async () => {
    const state = await load(access({ requests: [pending("ar_one", "uptime"), pending("ar_two", "whoami")] }));
    const answered: string[] = [];
    const chosen: ScreenParams[] = [];
    const clock = heldClock();
    try {
      const { container } = render(<Both state={state} onAction={(id) => answered.push(id)} chosen={(params) => chosen.push(params)} />);
      clock.pass();
      act(() => {
        fireEvent.click(container.querySelector("#access-requests-read-ar-two")!);
      });
      expect(chosen.at(-1)).toMatchObject({ selected: "ar_two" });
      expect(container.querySelector("#inspector-request-body")?.textContent).toContain("whoami");
      // Focus is on the request, never on one of its answers (W2U-45), and the answers are scrolled into sight.
      expect(document.activeElement?.id).toBe("inspector-request-body");
      expect(scrolled).toContain("inspector-request-answers");
      // Nothing was allowed or denied: Allow is pressed in the inspector, once what it asks has been read.
      expect(answered).toEqual([]);
      expect(container.querySelector("#inspector-request-allow-disconnect")).not.toBeNull();
    } finally {
      clock.release();
    }
  });

  it("answers a request on another copy of Yam by its copy, from its row", async () => {
    const copy = "http://127.0.0.1:2";
    const answers = access({ requests: [{ ...pending("ar_there", "uptime"), elsewhere: true, broker: copy }] });
    const state = await load(answers);
    const answered: Array<[string, unknown]> = [];
    const clock = heldClock();
    try {
      const { container } = render(<Both state={state} onAction={(id, args) => answered.push([id, args])} />);
      clock.pass();
      fireEvent.click(container.querySelector("#access-requests [id^=access-requests-deny-ar-there]")!);
    } finally {
      clock.release();
    }
    expect(answered).toEqual([["access.deny", { request: "ar_there", broker: copy, for: "once" }]]);
  });
});
