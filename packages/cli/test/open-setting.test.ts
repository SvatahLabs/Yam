/**
 * Opening an OS permission's setting (PA-12, CA-U06).
 *
 * The broker names the setting; the service opens it for the app — never the
 * renderer — and only an address that is a system setting. Here the service's
 * route, with the broker's answer and the opener stood in for, and the opener
 * itself with the spawn stood in for.
 */
import { describe, expect, it } from "vitest";
import { accessRoutes } from "../src/access-routes.js";
import { openSetting } from "../src/open-setting.js";

const BROKER = async () => ({ url: "http://127.0.0.1:1", token: "t" });

function routeWith(answer: { status: number; body: unknown }) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const opened: unknown[] = [];
  const route = accessRoutes(BROKER, {
    call: (async (_address: unknown, method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body });
      return answer;
    }) as never,
    open: (url) => {
      opened.push(url);
      return true;
    },
  }).find((one) => one.name === "os-request")!;
  return { route, calls, opened };
}

describe("opening an OS permission's setting (CA-U06)", () => {
  it("the service opens the setting the broker names, for the app", async () => {
    const { route, calls, opened } = routeWith({ status: 200, body: { ok: true, permission: "Screen Recording", settings: "x-apple.systempreferences:s" } });
    const answer = await route.run({ permission: "Screen Recording", open: true }, { person: true });
    expect(calls).toEqual([{ method: "POST", path: "/access/os/Screen%20Recording", body: { open: true } }]);
    expect(opened).toEqual(["x-apple.systempreferences:s"]);
    expect((answer.body as { opened?: boolean }).opened).toBe(true);
  });

  it("opens nothing when the broker refuses, or when the call is an ask", async () => {
    const refused = routeWith({ status: 403, body: { status: "refused" } });
    expect((await refused.route.run({ permission: "Screen Recording", open: true }, { person: false })).status).toBe(403);
    expect(refused.opened).toEqual([]);
    const ask = routeWith({ status: 200, body: { ok: true, permission: "Screen Recording", state: "granted" } });
    await ask.route.run({ permission: "Screen Recording" }, { person: true });
    expect(ask.opened).toEqual([]);
  });

  it("opens only a system-settings address, with the platform's opener", () => {
    const ran: Array<[string, string[]]> = [];
    const run = (command: string, args: string[]) => void ran.push([command, args]);
    expect(openSetting("https://example.com/", "darwin", run)).toBe(false);
    expect(openSetting("file:///etc/passwd", "linux", run)).toBe(false);
    expect(openSetting(undefined, "darwin", run)).toBe(false);
    expect(ran).toEqual([]);
    expect(openSetting("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility", "darwin", run)).toBe(true);
    expect(openSetting("ms-settings:privacy", "win32", run)).toBe(true);
    expect(ran).toEqual([
      ["open", ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"]],
      ["cmd", ["/c", "start", "", "ms-settings:privacy"]],
    ]);
  });
});
