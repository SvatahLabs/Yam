// @vitest-environment jsdom
/**
 * The window's Access, folded from loads and the broker's events (PA-10;
 * CA-U03; W2-51).
 *
 * The chip and the request panel are drawn from one Access state, loaded on
 * start, after every access answer, on some events and every fifteen seconds,
 * and folded with each access event as it arrives. Loads overlap, and nothing
 * kept the newest: a load that set out before a request arrived could come
 * back after it and put the older state back — the request gone from the
 * window until the next load, up to fifteen seconds later, with nothing to
 * bring it back sooner (a request's arrival starts no load). Under load the
 * wave 2 verification's desktop e2e met it as a request panel, its live region
 * or a just-allowed receipt that was not there, in a different case each run.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { fakeService, screenById, type AccessState } from "@svatah/yam-screens";
import { useAccess } from "../src/renderer/shell/access-state.js";

afterEach(cleanup);

const you = { kind: "person", label: "You (Yam)", channel: "app" };
const pending = { asks: [{ permission: "program.start", scope: ["uptime"] }], preview: ["start uptime"], risk: "high", status: "pending", expiresAt: "2026-12-09T18:59:00.000Z" };
const status = (requests: unknown[]): Record<string, unknown> => ({ you, stopped: false, views: { app: true }, brokers: [], holds: [], shares: [], recent: [], yamDrivers: [], grants: [], requests });
const loaded = async (requests: unknown[]): Promise<AccessState> =>
  (await screenById("access").load(fakeService({ access: { status: status(requests), agents: { agents: [] }, os: { rows: [] } } }), {})) as AccessState;

/** A load the test answers when it chooses. */
function deferred(): { promise: Promise<AccessState>; answer: (state: AccessState) => void } {
  let answer: (state: AccessState) => void = () => undefined;
  const promise = new Promise<AccessState>((done) => (answer = done));
  return { promise, answer };
}

describe("the window's Access keeps what is newest (W2-51)", () => {
  it("does not put back a state older than a request that arrived while it loaded", async () => {
    const before = await loaded([]);
    const loads: Array<ReturnType<typeof deferred>> = [];
    const load = (): Promise<AccessState> => {
      const one = deferred();
      loads.push(one);
      return one.promise;
    };
    const { result } = renderHook(() => useAccess(load));
    await act(async () => loads[0]!.answer(before));
    expect(result.current.access?.requests).toEqual([]);

    // A load sets out — after an answer, say — and before it comes back, a request arrives.
    act(() => void result.current.reload());
    act(() => result.current.apply({ kind: "access.requested", request: { ...pending, id: "ar_new", principal: "p_one" } }));
    expect(result.current.access?.requests.map((one) => one.id)).toEqual(["ar_new"]);
    // The load comes back with what was true when it set out.
    await act(async () => loads[1]!.answer(before));
    expect(result.current.access?.requests.map((one) => one.id), "an older load put the request out of sight").toEqual(["ar_new"]);
    // And the window reads again at once, for what the event could not say.
    expect(loads, "no load set out after the event").toHaveLength(3);
    const after = await loaded([{ ...pending, id: "ar_new", principal: "p_one" }]);
    await act(async () => loads[2]!.answer(after));
    expect(result.current.access?.requests.map((one) => one.id)).toEqual(["ar_new"]);
  });

  it("keeps the answer of the newest load when two come back out of order", async () => {
    const none = await loaded([]);
    const one = await loaded([{ ...pending, id: "ar_one", principal: "p_one" }]);
    const loads: Array<ReturnType<typeof deferred>> = [];
    const load = (): Promise<AccessState> => {
      const next = deferred();
      loads.push(next);
      return next.promise;
    };
    const { result } = renderHook(() => useAccess(load));
    await act(async () => loads[0]!.answer(none));
    act(() => void result.current.reload());
    act(() => void result.current.reload());
    await act(async () => loads[2]!.answer(one));
    await act(async () => loads[1]!.answer(none));
    expect(result.current.access?.requests.map((row) => row.id), "the older load's answer replaced the newer one's").toEqual(["ar_one"]);
  });
});
