/**
 * What the main process does about access (PA-07, PA-08, PA-09,
 * computer-control design §8, §16.2; CA-U04), without a window.
 *
 * The rules are decided here and wired in `main/index.ts`, which the last case
 * reads: a rule nobody calls is a rule that does nothing.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  STOP_CHORD,
  attendedControlLive,
  followEvents,
  hasTray,
  notificationFor,
  onLastWindowClosed,
  reportChord,
  stopChordShown,
  stopEveryAgent,
  trayMenu,
} from "../src/main/residency.js";
import { stopKeysShown } from "@svatah/yam-screens";

const NOW = Date.parse("2026-10-10T16:00:00Z");
const grant = (permission: string, extra: Record<string, unknown> = {}) => ({ permission, effect: "allow", attendance: "attended", lifetime: { kind: "disconnect" }, ...extra });
const door = { url: "http://127.0.0.1:9", token: "t0k", secret: "s3cret" };

describe("residency (PA-09, design §8)", () => {
  it("stays on Linux and Windows while an attended computer-control grant is live, and quits when none is", () => {
    for (const platform of ["linux", "win32"] as const) {
      expect(onLastWindowClosed(platform, { grants: [grant("screen.view")] }, NOW)).toBe("stay");
      expect(onLastWindowClosed(platform, { grants: [grant("input.keyboard")] }, NOW)).toBe("stay");
      expect(onLastWindowClosed(platform, { grants: [] }, NOW)).toBe("quit");
      expect(onLastWindowClosed(platform, undefined, NOW)).toBe("quit");
      // Not computer control, not attended, not allowed, or over: no reason to stay.
      expect(onLastWindowClosed(platform, { grants: [grant("program.start")] }, NOW)).toBe("quit");
      expect(onLastWindowClosed(platform, { grants: [grant("screen.view", { attendance: { unattended: { display: ":99", until: "2026-10-10T18:00:00Z" } } })] }, NOW)).toBe("quit");
      expect(onLastWindowClosed(platform, { grants: [grant("screen.view", { effect: "deny" })] }, NOW)).toBe("quit");
      expect(onLastWindowClosed(platform, { grants: [grant("screen.view", { lifetime: { kind: "until", until: "2026-10-10T15:00:00Z" } })] }, NOW)).toBe("quit");
    }
    // macOS keeps an app with no window, as it always did.
    expect(onLastWindowClosed("darwin", { grants: [] }, NOW)).toBe("stay");
    expect(attendedControlLive({ grants: [grant("window.manage")] }, NOW)).toBe(true);
  });

  it("stays in a tray where there is one, and in a small window on stock GNOME", () => {
    expect(hasTray("darwin", {})).toBe(true);
    expect(hasTray("win32", {})).toBe(true);
    expect(hasTray("linux", { XDG_CURRENT_DESKTOP: "KDE" })).toBe(true);
    expect(hasTray("linux", { XDG_CURRENT_DESKTOP: "GNOME" })).toBe(false);
    expect(hasTray("linux", { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" })).toBe(true);
    expect(hasTray("darwin", { YAM_APP_SMALL_WINDOW: "1" })).toBe(false);
  });
});

describe("the tray and notifications (design §16.2)", () => {
  it("offers Stop while agents run and Resume once stopped, to a person", () => {
    const running = trayMenu({ you: { kind: "person" }, stop: { global: false }, requests: [{ status: "pending" }] });
    expect(running.map((one) => [one.id, one.enabled])).toEqual([["state", false], ["open", true], ["stop", true], ["resume", false], ["quit", true]]);
    expect(running[0]!.label).toBe("1 request waiting");
    expect(running.find((one) => one.id === "stop")?.accelerator).toBe(STOP_CHORD);
    const stopped = trayMenu({ you: { kind: "person" }, stop: { global: true } });
    expect(stopped.find((one) => one.id === "stop")?.enabled).toBe(false);
    expect(stopped.find((one) => one.id === "resume")?.enabled).toBe(true);
  });

  it("says a request arrived, and nothing for one already answered", () => {
    expect(notificationFor({ kind: "access.requested", request: { status: "pending", preview: ["use TextEdit"] } })?.body).toContain("use TextEdit");
    expect(notificationFor({ kind: "access.requested", request: { status: "approved" } })).toBeUndefined();
    expect(notificationFor({ kind: "access.decided", request: { status: "approved" } })).toBeUndefined();
  });

  /*
   * W3A-22 (W2U-35 incomplete): the notification says what is asked in the
   * broker's preview, which is cleaned of control and direction characters,
   * so a scope that had them was shown as something it was not — "start git
   * hs- o/nib/ status" — with nothing to say characters had been taken out,
   * as yam access watch did before W2U-35.
   */
  it("says when what is asked has characters it cannot show, and nothing more when it has none (W3A-22)", () => {
    const hidden = notificationFor({
      kind: "access.requested",
      label: "cursor (MCP)",
      request: { status: "pending", preview: ["start git hs- o/nib/ status"], asks: [{ permission: "program.start", scope: [`git ${String.fromCodePoint(0x202e)}hs- o/nib/ ${String.fromCodePoint(0x202c)}status`] }] },
    });
    expect(hidden?.body).toContain("characters this notification cannot show");
    const plain = notificationFor({ kind: "access.requested", label: "cursor (MCP)", request: { status: "pending", preview: ["start git status"], asks: [{ permission: "program.start", scope: ["git status"] }] } });
    expect(plain?.body).toBe("It wants to start git status. Open Yam to answer; nothing is allowed until you do.");
  });

  it("says a batch's line without what it cannot show, and that it left them out (CA-K05)", () => {
    const said = notificationFor({
      kind: "access.requested",
      label: "cursor (MCP)",
      request: { status: "pending", preview: [`type into xterm: “ls\nrm -rf ~ ${String.fromCodePoint(0x202e)}txt”`], asks: [{ permission: "input.keyboard", scope: ["xterm"] }] },
    });
    expect(said?.body).toContain("It wants to type into xterm: “lsrm -rf ~ txt”.");
    expect(said?.body).toContain("characters this notification cannot show");
  });

  it("names the agent and what it wants, marks a name it only gives itself, and says how many more (W2-36)", () => {
    const paired = notificationFor({ kind: "access.requested", label: "Claude Code (MCP) · ~/proj", request: { status: "pending", agent: "a_claude", preview: ["start npm run build"] } });
    expect(paired).toEqual({ title: "Claude Code asks you", body: "It wants to start npm run build. Open Yam to answer; nothing is allowed until you do." });
    const unpaired = notificationFor({ kind: "access.requested", label: "cursor (MCP)", request: { status: "pending", preview: ["use Terminal", "open https://x.example", "put files from ~/.ssh into a page"] } });
    expect(unpaired?.title).toBe("cursor asks you (not paired: this is the name it gives itself)");
    expect(unpaired?.body).toContain("use Terminal, and 2 more");
    // It said "An agent is asking" whoever asked.
    expect(paired?.title).not.toBe("An agent is asking");
  });
});

describe("the calls go to the service as the app (design §3.3)", () => {
  it("stops through the service's stop route with this launch's secret, and reports the chord", async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const fake = async (url: string, init?: RequestInit): Promise<Response> => {
      seen.push({ url, ...(init === undefined ? {} : { init }) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    expect((await stopEveryAgent(door, "keys", fake)).ok).toBe(true);
    await reportChord(door, false, fake);
    expect(seen.map((one) => [one.init?.method, one.url])).toEqual([["POST", "http://127.0.0.1:9/access/stop"], ["POST", "http://127.0.0.1:9/access/chord"]]);
    for (const one of seen) expect((one.init?.headers as Record<string, string>)["x-yam-app"]).toBe("s3cret");
    expect(JSON.parse(String(seen[1]!.init?.body))).toMatchObject({ registered: false });
    // Which of the app's ways stopped them, for the stop to record (W5-200): the chord's keys, then the tray.
    expect(JSON.parse(String(seen[0]!.init?.body))).toEqual({ from: "keys" });
    await stopEveryAgent(door, "tray", fake);
    expect(JSON.parse(String(seen[2]!.init?.body))).toEqual({ from: "tray" });
  });

  it("names the stop keys as every view names them (W5-152, W5-205)", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) expect(stopChordShown(platform)).toBe(stopKeysShown(platform));
  });

  it("follows the service's event stream", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const text = ': open\n\nevent: access.requested\ndata: {"kind":"access.requested","request":{"id":"ar_1"}}\n\nevent: agent.left\ndata: {"kind":"agent.left","agent":"p_1"}\n\n';
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    });
    const got: string[] = [];
    await followEvents(door, (event) => got.push(event.kind), new AbortController().signal, async () => new Response(stream));
    expect(got).toEqual(["access.requested", "agent.left"]);
  });
});

describe("the main process uses them (CA-U04)", () => {
  const main = readFileSync(join(process.cwd(), "src", "main", "index.ts"), "utf8");
  it("decides the last window by residency, not by platform alone", () => {
    const handler = main.slice(main.indexOf('app.on("window-all-closed"'), main.indexOf('app.on("will-quit"'));
    expect(handler).toContain("onLastWindowClosed(process.platform");
    expect(handler).not.toMatch(/if \(process\.platform !== "darwin"\) app\.quit\(\);/);
  });
  it("registers the chord for the desktop and reports whether it could", () => {
    expect(main).toMatch(/globalShortcut\.register\(STOP_CHORD/);
    expect(main).toMatch(/reportChord\(reached, registered\)/);
    expect(main).toContain("globalShortcut.unregisterAll()");
  });
  /*
   * W3B-83 (design §8: every way of stopping within 200 ms). The chord and the
   * tray call `stopAll` from a callback Chromium dispatches, outside Node's
   * event loop, and the request it starts there waited until that loop woke
   * for something else: in step 7's harness (the packaged Linux app on Xvfb)
   * the stop reached the service 96–482 ms after the chord, and 3–16 ms once
   * the callback handed the work to `setImmediate`. Electron's `net.fetch`
   * waited as long. Where the work runs is a matter of this source, so it is
   * read here; the timing is the harness's (fix-stopfast/w3b83-*.txt).
   */
  it("runs the chord's and the tray's stop on Node's event loop, not in Chromium's callback (W3B-83)", () => {
    expect(main).toMatch(/function onNodeLoop\(work: \(\) => void\): void \{\n\s*setImmediate\(work\);\n\}/);
    expect(main).toMatch(/globalShortcut\.register\(STOP_CHORD, \(\) => onNodeLoop\(\(\) => void stopAll\("chord"\)\)\)/);
    expect(main).toContain('onNodeLoop(() => void stopAll("tray"))');
    // And nowhere straight from such a callback.
    expect(main.match(/stopAll\("(chord|tray)"\)/g)?.length).toBe(2);
  });
});
