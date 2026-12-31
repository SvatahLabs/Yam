/**
 * What the main process does about access (PA-07, PA-08, PA-09,
 * computer-control design §8, §16.2; CA-U04), without a window.
 *
 * The rules are decided here and wired in `main/index.ts`, which the last case
 * reads: a rule nobody calls is a rule that does nothing.
 */
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { brokerStateDir, readStop, registryDir } from "@svatah/yam-surface-control";
import {
  STOP_CHORD,
  attendedControlLive,
  followEvents,
  keepFollowing,
  hasTray,
  notificationFor,
  notificationToShow,
  onLastWindowClosed,
  onlyTheMarkLeft,
  diskFollower,
  gnomeShortcutsOnChord,
  readGnomeShortcuts,
  reportChord,
  resumeEveryAgent,
  stopChordShown,
  stopEveryAgent,
  trayMenu,
  watchGnomeShortcuts,
  GNOME_SHORTCUT_SCHEMAS,
  type GnomeShortcut,
  type GsettingsMonitor,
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

  /*
   * W5-1135 (g9, GNOME at scale 2): a batch that only types into gedit,
   * allowed in Yam's window, says first what Yam does itself (W5-1106's
   * give-back), and the title put that line after "wants to": GNOME's banner
   * read "Unpaired claude-code wants to Yam" (cut from "… wants to Yam puts
   * the keyboard back in gedit, then types, and 1 more").
   */
  it("names what the agent wants in the title, and what Yam does itself in the body (W5-1135)", () => {
    const said = notificationFor({
      kind: "access.requested",
      label: "claude-code (MCP)",
      request: { status: "pending", preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “g9 app typed”"], asks: [{ permission: "input.keyboard", scope: ["gedit"] }] },
    });
    expect(said).toEqual({
      title: "Unpaired claude-code wants to type into gedit: “g9 app typed”",
      body: "Nothing is allowed until you answer in Yam. Yam puts the keyboard back in gedit, then types. Not paired: claude-code is the name it gives itself.",
    });
  });

  /*
   * W5-1306 / W5-1318 (wave 5's verification, GNOME): a request into a
   * terminal puts the terminal's risk first, as the request says it (design
   * §7.1), and the title took that sentence as the action: "vga wants to xterm
   * runs commands as you: allowing it allows everyth…". What the app allows is
   * the body's; the title says what the agent would do.
   */
  it("says in the title what the agent would do, and a terminal's risk in the body (W5-1306)", () => {
    const said = notificationFor({
      kind: "access.requested",
      label: "vga",
      request: {
        status: "pending",
        agent: "a_zD9f1Uuo3fxm",
        preview: ["xterm runs commands as you: allowing it allows everything you can do.", "Yam puts the keyboard back in xterm, then types", "type into xterm: “vga1”"],
        asks: [{ permission: "input.keyboard", scope: ["xterm"] }],
      },
    });
    expect(said).toEqual({
      title: "vga wants to type into xterm: “vga1”",
      body: "Nothing is allowed until you answer in Yam. xterm runs commands as you: allowing it allows everything you can do. Yam puts the keyboard back in xterm, then types.",
    });
  });

  it("says a request arrived, and nothing for one already answered", () => {
    expect(notificationFor({ kind: "access.requested", request: { status: "pending", preview: ["use TextEdit"] } })?.title).toContain("use TextEdit");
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
    expect(plain).toEqual({ title: "Unpaired cursor wants to start git status", body: "Nothing is allowed until you answer in Yam. Not paired: cursor is the name it gives itself." });
  });

  it("says a batch's line without what it cannot show, and that it left them out (CA-K05)", () => {
    const said = notificationFor({
      kind: "access.requested",
      label: "cursor (MCP)",
      request: { status: "pending", preview: [`type into xterm: “ls\nrm -rf ~ ${String.fromCodePoint(0x202e)}txt”`], asks: [{ permission: "input.keyboard", scope: ["xterm"] }] },
    });
    expect(said?.title).toBe("Unpaired cursor wants to type into xterm: “lsrm -rf ~ txt”");
    expect(said?.body).toContain("characters this notification cannot show");
  });

  it("names the agent and what it wants, marks a name it only gives itself, and says how many more (W2-36)", () => {
    const paired = notificationFor({ kind: "access.requested", label: "Claude Code (MCP) · ~/proj", request: { status: "pending", agent: "a_claude", preview: ["start npm run build"] } });
    expect(paired).toEqual({ title: "Claude Code wants to start npm run build", body: "Nothing is allowed until you answer in Yam." });
    const unpaired = notificationFor({ kind: "access.requested", label: "cursor (MCP)", request: { status: "pending", preview: ["use Terminal", "open https://x.example", "put files from ~/.ssh into a page"] } });
    expect(unpaired?.title).toBe("Unpaired cursor wants to use Terminal, and 2 more");
    expect(unpaired?.body).toContain("Not paired: cursor is the name it gives itself.");
    // It said "An agent is asking" whoever asked.
    expect(paired?.title).not.toBe("An agent is asking");
  });
});

/*
 * W5-426 (p1d+1 on GNOME): GNOME's banner draws a notification's title and the
 * first line of its body, and cut "… Open Yam to answer; nothing is allowed
 * unti…": who asked and what it wants were in the body, ahead of the part
 * that was cut. And while a Yam window is in front, the request is already on
 * it: a banner then only covers it.
 */
describe("the notification says what matters in what GNOME shows, and is not sent over Yam in front (W5-426)", () => {
  const event = { kind: "access.requested", label: "Claude Code (MCP)", request: { status: "pending", agent: "a_claude", preview: ["click in gedit", "type into gedit: “ok”"] } };
  it("names who and what in the title, and says nothing is allowed in the body's first line", () => {
    const said = notificationFor(event)!;
    expect(said.title).toBe("Claude Code wants to click in gedit, and 1 more");
    // GNOME's banner draws about one line of the body: the whole sentence is in its first 50 characters.
    expect(said.body.slice(0, 50)).toContain("Nothing is allowed until you answer in Yam.");
  });
  it("is not sent while a Yam window has the focus, and is sent otherwise", () => {
    expect(notificationToShow(event, { focused: true })).toBeUndefined();
    expect(notificationToShow(event, { focused: false })).toEqual(notificationFor(event));
  });
});

describe("the calls go to the service as the app (design §3.3)", () => {
  it("stops through the service's stop route with this launch's secret, and reports the chord", async () => {
    /*
     * The stop is written first, before the service is told (W5-1044): into a
     * state and a registry of this test's own, never the account's.
     */
    const root = mkdtempSync(join(tmpdir(), "yam-residency-stop-"));
    const saved = { state: process.env["YAM_BROKER_STATE_DIR"], registry: process.env["YAM_TEST_REGISTRY"] };
    process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
    process.env["YAM_TEST_REGISTRY"] = "1";
    onTestFinished(() => {
      rmSync(root, { recursive: true, force: true });
      for (const [name, value] of [["YAM_BROKER_STATE_DIR", saved.state], ["YAM_TEST_REGISTRY", saved.registry]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    expect(brokerStateDir().startsWith(`${root}${sep}`)).toBe(true);
    expect(registryDir().startsWith(`${root}${sep}`)).toBe(true);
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
    // And when the app wrote it (W5-1020): the service keeps that time, so "Let agents act again", which names it, is not refused.
    const keys = JSON.parse(String(seen[0]!.init?.body)) as Record<string, unknown>;
    expect(keys).toEqual({ from: "keys", written: expect.any(String) as unknown });
    expect(Date.parse(String(keys["written"]))).not.toBeNaN();
    await stopEveryAgent(door, "tray", fake);
    expect(JSON.parse(String(seen[2]!.init?.body))).toEqual({ from: "tray", written: readStop(join(root, "own")).at });
    expect(readStop(join(root, "own"))).toMatchObject({ global: true, by: "You (Yam's tray)" });
  });

  /*
   * W5-1061 (design §8): on GNOME on X11 the stop keys stopped nothing after the
   * keyboard changed hands. GNOME's own hidden shortcut "Switch directly to
   * previous system control" (cycle-panels-backward) is Ctrl+Alt+Shift+Esc;
   * mutter grabs it again whenever another keyboard is used, and the newer grab
   * takes the keys from the app's. The app said the keys were set up.
   */
  it("says the stop keys are GNOME's too when a GNOME shortcut uses them (W5-1061)", async () => {
    const listing = [
      "org.gnome.desktop.wm.keybindings cycle-panels ['<Control><Alt>Escape']",
      "org.gnome.desktop.wm.keybindings cycle-panels-backward ['<Shift><Control><Alt>Escape']",
      "org.gnome.desktop.wm.keybindings cycle-windows-backward ['<Shift><Alt>Escape']",
      "org.gnome.shell.keybindings other ['<Primary><Alt><Shift>escape', '<Super>x']",
      "org.gnome.shell.keybindings none @as []",
    ].join("\n");
    expect(gnomeShortcutsOnChord(listing)).toEqual([
      { schema: "org.gnome.desktop.wm.keybindings", key: "cycle-panels-backward", rest: [] },
      { schema: "org.gnome.shell.keybindings", key: "other", rest: ["<Super>x"] },
    ]);
    const asked: string[][] = [];
    const found = await readGnomeShortcuts("linux", async (args) => {
      asked.push(args);
      return args[1] === "org.gnome.desktop.wm.keybindings" ? listing.split("\n").slice(0, 3).join("\n") : "";
    });
    expect(asked.every((args) => args[0] === "list-recursively")).toBe(true);
    expect(found).toEqual([{ schema: "org.gnome.desktop.wm.keybindings", key: "cycle-panels-backward", rest: [] }]);
    expect(await readGnomeShortcuts("darwin", async () => listing)).toEqual([]);
    expect(await readGnomeShortcuts("linux", async () => { throw new Error("no gsettings"); })).toEqual([]);
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const fake = async (url: string, init?: RequestInit): Promise<Response> => {
      seen.push({ url, ...(init === undefined ? {} : { init }) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    await reportChord(door, true, fake, "linux", found);
    const body = JSON.parse(String(seen[0]!.init?.body)) as { registered: boolean; reason: string };
    expect(body.registered).toBe(false);
    expect(body.reason).toMatch(/^GNOME.s own shortcut takes these keys/);
    expect(body.reason).toContain("the other ways to stop still work");
    expect(body.reason).toContain(`gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"`);
    await reportChord(door, true, fake, "linux", [{ schema: "org.gnome.shell.keybindings", key: "other", rest: ["<Super>x"] }]);
    expect(JSON.parse(String(seen[1]!.init?.body)).reason).toContain(`gsettings set org.gnome.shell.keybindings other "['<Super>x']"`);
    await reportChord(door, true, fake, "linux", []);
    const plain = JSON.parse(String(seen[2]!.init?.body)) as Record<string, unknown>;
    expect(plain).toMatchObject({ registered: true });
    expect(plain).not.toHaveProperty("reason");
  });

  /*
   * W5-392: the tray's resume posted `{}` to the service and read nothing of
   * the answer, then drew the menu again. The service now names the stop on
   * disk as the resume reaches it, so a stop the person makes after choosing
   * to resume stays (W5-390); the tray says so, in W5-390's words, on its
   * first line while agents stay stopped, and says nothing once they may act.
   */
  it("resumes through the service's resume route, and says why agents stay stopped when they do (W5-392)", async () => {
    const STOPPED_AGAIN = "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.";
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    let answer: Response = new Response(JSON.stringify({ status: "failed", error: { code: "STALE_REFERENCE", message: STOPPED_AGAIN } }), { status: 409 });
    const fake = async (url: string, init?: RequestInit): Promise<Response> => {
      seen.push({ url, ...(init === undefined ? {} : { init }) });
      return answer;
    };
    const refused = await resumeEveryAgent(door, fake);
    expect(refused).toEqual({ ok: false, said: STOPPED_AGAIN });
    expect(seen.map((one) => [one.init?.method, one.url])).toEqual([["POST", "http://127.0.0.1:9/access/resume"]]);
    expect((seen[0]!.init?.headers as Record<string, string>)["x-yam-app"]).toBe("s3cret");
    const stopped = { you: { kind: "person" }, stop: { global: true } };
    expect(trayMenu(stopped, refused.said)[0]).toEqual({ id: "state", label: STOPPED_AGAIN, enabled: false });
    expect(trayMenu(stopped, refused.said).find((one) => one.id === "resume")?.enabled).toBe(true);
    // Once agents may act, the menu says what holds, not what the resume once answered.
    expect(trayMenu({ you: { kind: "person" }, stop: { global: false } }, refused.said)[0]!.label).toBe("No request waiting");
    answer = new Response(JSON.stringify({ ok: true, stop: { global: false, agents: [] } }), { status: 200 });
    expect(await resumeEveryAgent(door, fake)).toEqual({ ok: true });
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

  /*
   * Read once, a stream that dropped left the main process deaf until Yam was
   * opened again: no sign for a live clip, so every clip was refused, no
   * notification of a request and no mark on the screen (found in a macOS guest,
   * 2026-12-30).
   */
  describe("and keeps following it", () => {
    const says = (kind: string, then: "end" | "drop" | "stay", signal?: AbortSignal): Response =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`event: ${kind}\ndata: {"kind":"${kind}"}\n\n`));
            if (then === "end") controller.close();
            if (then === "stay") signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
          },
          pull(controller) {
            // As undici does with a body silent for five minutes.
            if (then === "drop") controller.error(new TypeError("terminated"));
          },
        }),
      );
    it("opens it again when it ends, drops or cannot be opened, and says each time that it is open again", async () => {
      const stop = new AbortController();
      const tries: Array<() => Response> = [
        () => says("one", "end"),
        () => says("two", "drop"),
        () => {
          throw new TypeError("fetch failed");
        },
        () => new Response("no", { status: 503 }),
        () => says("three", "stay", stop.signal),
      ];
      const got: string[] = [];
      let again = 0;
      const over = keepFollowing(() => door, (event) => got.push(event.kind), stop.signal, { waitMs: 5, onAgain: () => (again += 1), fetchImpl: async () => tries.shift()!() });
      await vi.waitFor(() => expect(got).toEqual(["one", "two", "three"]), { timeout: 3_000 });
      expect(again, "open again twice: after the end and after the drop").toBe(2);
      stop.abort();
      await over;
      expect(tries).toEqual([]);
    });
    it("asks for the door each time, since a service opened again has another, and lets go when told", async () => {
      const stop = new AbortController();
      const urls: string[] = [];
      const doors = [undefined, { ...door, url: "http://127.0.0.1:1" }, { ...door, url: "http://127.0.0.1:2" }];
      const over = keepFollowing(() => (doors.length > 1 ? doors.shift() : doors[0]), () => undefined, stop.signal, {
        waitMs: 5,
        fetchImpl: async (url) => {
          urls.push(String(url));
          return says("one", "end");
        },
      });
      await vi.waitFor(() => expect(urls.slice(0, 2)).toEqual(["http://127.0.0.1:1/events/sse", "http://127.0.0.1:2/events/sse"]), { timeout: 3_000 });
      stop.abort();
      await over;
      const opened = urls.length;
      await new Promise((done) => setTimeout(done, 50));
      expect(urls).toHaveLength(opened);
    });
  });
});

/*
 * W5-1062 (PA-08): with Yam's service gone the tray read the stop on disk only
 * when something else refreshed it. A resume made from a terminal left it at
 * "Agents are stopped", its Stop greyed, while the agent acted again.
 */
describe("the tray follows the stop on disk while the service is gone (W5-1062)", () => {
  it("tells of each change it reads, and nothing once stopped", () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    let stopped = true;
    const changes: number[] = [];
    const follower = diskFollower(() => stopped, () => changes.push(Date.now()), 500);
    follower.start(true);
    follower.start(true);
    vi.advanceTimersByTime(1_000);
    expect(changes).toHaveLength(0);
    stopped = false;
    vi.advanceTimersByTime(500);
    expect(changes).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    expect(changes).toHaveLength(1);
    follower.stop();
    stopped = true;
    vi.advanceTimersByTime(2_000);
    expect(changes).toHaveLength(1);
  });
  it("is started by the tray's refresh when there is no service, and stopped when there is", () => {
    const main = readFileSync(join(process.cwd(), "src", "main", "index.ts"), "utf8");
    const refresh = main.slice(main.indexOf("async function refreshTray"), main.indexOf("async function refreshTray") + 900);
    expect(refresh).toMatch(/if \(answered === undefined\) trayDisk\.start\(disk\.stop\.global\);\s*else trayDisk\.stop\(\);/);
  });
});

describe("GNOME's shortcuts read again when their settings change (W5-1131)", () => {
  /*
   * g9 (GNOME Xorg, e47ae9b7): after the person ran the undo Yam's words give
   * (`gsettings reset org.gnome.desktop.wm.keybindings cycle-panels-backward`),
   * mutter held the keys again and the next press reached mutter, not Yam, while
   * the mark still said "Ctrl+Alt+Shift+Esc stops it.": main read GNOME's
   * shortcuts only at start and after its own button.
   */
  const WM = "org.gnome.desktop.wm.keybindings";
  const held = `${WM} cycle-panels-backward ['<Shift><Control><Alt>Escape']`;
  const freed = `${WM} cycle-panels-backward @as []`;
  const watching = () => {
    const lines = new Map<string, () => void>();
    const monitor: GsettingsMonitor = (schema, onLine) => {
      lines.set(schema, onLine);
      return { stop: () => lines.delete(schema) };
    };
    return { lines, monitor };
  };

  it("says GNOME holds the keys again once `gsettings reset` puts its shortcut back", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { lines, monitor } = watching();
    let listing = freed;
    const seen: GnomeShortcut[][] = [];
    const watch = watchGnomeShortcuts("linux", monitor, async (args) => (args[1] === WM ? listing : ""), (gnome) => seen.push(gnome));
    expect([...lines.keys()]).toEqual([...GNOME_SHORTCUT_SCHEMAS]);

    listing = held;
    lines.get(WM)!();
    lines.get(WM)!();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen).toEqual([[{ schema: WM, key: "cycle-panels-backward", rest: [] }]]);

    listing = freed;
    lines.get(WM)!();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen.at(-1)).toEqual([]);

    watch.stop();
    expect(lines.size).toBe(0);
  });

  it("watches nothing where GNOME is not", () => {
    const { lines, monitor } = watching();
    watchGnomeShortcuts("darwin", monitor, async () => held, () => undefined).stop();
    expect(lines.size).toBe(0);
  });

  it("is started with the chord and stopped at quit, and says the keys as it finds them", () => {
    const main = readFileSync(join(process.cwd(), "src", "main", "index.ts"), "utf8");
    const start = main.slice(main.indexOf("function startAccess"), main.indexOf("function startAccess") + 2_500);
    expect(start).toMatch(/watchGnomeShortcuts\(process\.platform, gsettingsMonitor, gsettings,/);
    // Through tellChord, which gives the service and the window the same report (W5-1131's renderer half).
    expect(start).toMatch(/tellChord\(now, gnome\)/);
    const telling = main.slice(main.indexOf("function tellChord"), main.indexOf("function tellChord") + 900);
    expect(telling).toMatch(/keysYams = registered && gnome\.length === 0/);
    expect(telling).toMatch(/reportChord\(reached, registered, fetch, process\.platform, gnome\)/);
    const quit = main.slice(main.indexOf('app.on("will-quit", () => {'), main.indexOf('app.on("will-quit", () => {') + 300);
    expect(quit).toContain("gnomeWatch?.stop()");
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
    expect(main).toMatch(/reportChord\(reached, registered\b/);
    // Beside GNOME's own shortcuts on the same keys, read first (W5-1061).
    expect(main).toMatch(/readGnomeShortcuts\(process\.platform, gsettings\)[\s\S]{0,200}tellChord\(registered, gnome\)/);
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
  /*
   * W5-392: the tray's resume, like its stop, runs on Node's event loop, so a
   * stop keys' press after it reaches the service after it — the service
   * names the stop on disk as the resume reaches it — and its answer is what
   * the menu says next.
   */
  it("runs the tray's resume on Node's event loop through resumeEveryAgent, and the menu says its answer (W5-392)", () => {
    expect(main).toContain('onNodeLoop(() => void resumeAll())');
    const resumeAll = main.slice(main.indexOf("async function resumeAll"), main.indexOf("function showMainWindow"));
    expect(resumeAll).toContain("await resumeEveryAgent(door(), fetch, runYam)");
    expect(resumeAll).toContain("traySaid = ");
    expect(main).toContain("trayMenu(status, traySaid)");
    expect(main).not.toContain('"/access/resume", {}');
  });
  it("runs the chord's and the tray's stop on Node's event loop, not in Chromium's callback (W3B-83)", () => {
    expect(main).toMatch(/function onNodeLoop\(work: \(\) => void\): void \{\n\s*setImmediate\(work\);\n\}/);
    expect(main).toMatch(/globalShortcut\.register\(STOP_CHORD, \(\) => onNodeLoop\(\(\) => void stopAll\("chord"\)\)\)/);
    expect(main).toContain('onNodeLoop(() => void stopAll("tray"))');
    // And nowhere straight from such a callback.
    expect(main.match(/stopAll\("(chord|tray)"\)/g)?.length).toBe(2);
  });
});

/*
 * W5-1411 (the wave 5 re-verify, rg): the mark is a window that is hidden,
 * never closed, so once an agent had worked, closing Yam's window left it the
 * only one: Electron never said every window was gone, and the app stayed
 * with a grant live, no small window and no tray on GNOME.
 */
describe("closing Yam's window with only the mark left is closing the last window (W5-1411)", () => {
  const win = (destroyed = false): { isDestroyed(): boolean } => ({ isDestroyed: () => destroyed });
  it("counts the mark, shown or hidden, as no window of a person's", () => {
    const mark = win();
    expect(onlyTheMarkLeft([mark], mark)).toBe(true);
    expect(onlyTheMarkLeft([mark, win(true)], mark)).toBe(true);
    expect(onlyTheMarkLeft([mark, win()], mark), "the small window, or Yam's own, is still open").toBe(false);
    // With no mark, Electron says so itself, and this says nothing twice.
    expect(onlyTheMarkLeft([], undefined)).toBe(false);
    expect(onlyTheMarkLeft([], mark)).toBe(false);
  });
  it("is asked when Yam's window or the small one closes, and goes the way the last window does", () => {
    const main = readFileSync(join(process.cwd(), "src", "main", "index.ts"), "utf8");
    expect(main).toMatch(/function afterAWindowClosed\(\): void \{\n\s*if \(onlyTheMarkLeft\(BrowserWindow\.getAllWindows\(\), overlay\)\)/);
    expect(main).toMatch(/small\.on\("closed", \(\) => \{\n\s*small = undefined;\n\s*afterAWindowClosed\(\);/);
    expect(main).toMatch(/window_\.on\("closed", \(\) => \{[\s\S]{0,300}afterAWindowClosed\(\);/);
    const handler = main.slice(main.indexOf('app.on("window-all-closed"'), main.indexOf('app.on("will-quit"'));
    expect(handler).toContain("lastWindowGone()");
    // And on macOS, the Dock brings Yam's window back while only the mark is left.
    expect(main).toMatch(/if \(left\.length === 0 \|\| onlyTheMarkLeft\(left, overlay\)\) createWindow\(\);/);
  });
});

/*
 * W5-1410 (the wave 5 re-verify, rg): with Yam's window closed and the app
 * staying for a live grant, GNOME's colour scheme changing raised Electron's
 * "Object has been destroyed" dialog: `window_` still named the closed window.
 */
describe("nothing is sent to Yam's window once it has closed (W5-1410)", () => {
  const main = readFileSync(join(process.cwd(), "src", "main", "index.ts"), "utf8");
  it("forgets the window when it closes", () => {
    expect(main).toMatch(/window_\.on\("closed", \(\) => \{\n\s*debug\("window\.closed"\);\n\s*if \(window_ === created\) window_ = undefined;/);
  });
  it("follows the theme into a window that is still there, and only there", () => {
    const theme = main.slice(main.indexOf("function announceTheme(): void {"), main.indexOf('nativeTheme.on("updated"'));
    expect(theme).toMatch(/if \(window_ === undefined \|\| window_\.isDestroyed\(\)\) return;/);
  });
});
