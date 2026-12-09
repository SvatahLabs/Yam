/**
 * Confirmations (PA-06, design §5.3; D10, the owner's answer of 2026-10-12;
 * CA-K05).
 *
 * What a configuration's flags grant of computer control (`--grant`), and what
 * `--allow-program` and `--allow-app` allow, is held as asking until a person
 * confirms that configuration once. Unconfirmed, with nobody to ask, it is
 * refused with a sentence that says what would change it; with a person view
 * live, it is a request rather than an act. Confirmed, it holds for the same
 * configuration — the same flags, directory and host — when the agent comes
 * back, and not for a changed one. A server started inside an agent's tree
 * grants nothing its parent lacks.
 *
 * Shown failing (k05/shown-failing.md): with `heldUntilConfirmed` answering
 * the grants as they are, the unconfirmed program starts and the unconfirmed
 * `--grant input.pointer=*` runs the click; with `--grant` left out of
 * `configurationOf`, a changed `--grant` keeps the confirmation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdView } from "./fixtures/hold-view.js";
import { LINUX_APPLICATIONS, MACOS_APPLICATIONS, SENSITIVE_APPLICATIONS, linuxApplication } from "@svatah/yam-contract";
import type { AgentSurface, InputPlan } from "@svatah/yam-surface";
import { accessBroker, callBroker, capPolicy, createAdapterFactory, generateToken, goodbyeBroker, openAccessEvents, startBroker, type ProcessFacts, type ProcessTable, type RunningBroker } from "../src/index.js";
import { askedName, sensitiveName, terminalName } from "../src/decide.js";

const reached: string[] = [];

function surface(kind: "display" | "native"): AgentSurface {
  return {
    kind,
    capabilities: () => ({}),
    open: async () => void reached.push("open"),
    openDisplay: async () => void reached.push("openDisplay"),
    displayName: () => ":99",
    close: async () => undefined,
    snapshot: async () => ({ ref: "s0", nodes: [], text: "", tokensEstimate: 0, hash: "h" }),
    act: async () => undefined,
    read: async () => undefined,
    check: async () => undefined,
    describe: async () => undefined,
    screenshot: async () => undefined,
    // gedit on the left of the screen; on the right a terminal, which is in the sensitive set (design §10.2).
    resolveInput: async (request: { events: Array<{ at?: { x: number } }> }): Promise<InputPlan> => ({
      frame: "f_1",
      display: ":99",
      applications: [
        { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200"] },
        { pid: 300, start: "t300", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["300@t300"] },
        // GNOME's terminal at the far right: its process name, as /proc/<pid>/comm gives it, is cut to 15 characters.
        { pid: 301, start: "t301", executable: "/usr/libexec/gnome-terminal-server", name: "gnome-terminal-", ancestors: ["301@t301"] },
        // And at the very edge a terminal started as Debian's `x-terminal-emulator`: its process is named for the link it was started by, cut to 15 characters.
        { pid: 302, start: "t302", executable: "/usr/bin/xterm", name: "x-terminal-emul", ancestors: ["302@t302"] },
        // Yam 0.2.13: past the edge, the ask set — GNOME's Settings by its process's cut name, and a password manager — which `*` still does not cover.
        { pid: 303, start: "t303", executable: "/usr/bin/gnome-control-center", name: "gnome-control-c", ancestors: ["303@t303"] },
        { pid: 304, start: "t304", executable: "/usr/bin/keepassxc", name: "keepassxc", ancestors: ["304@t304"] },
      ],
      events: [{ index: 0, type: "click", pointer: ((x) => (x < 640 ? 0 : x < 1100 ? 1 : x < 1250 ? 2 : x < 1300 ? 3 : x < 1400 ? 4 : 5))(request.events[0]?.at?.x ?? 0), needs: [] }],
    }),
    input: async () => {
      reached.push("input");
      return { outcomes: [{ index: 0, type: "click", status: "succeeded" as const }], verified: false as const };
    },
  } as unknown as AgentSurface;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid,
  parent,
  start: `t${pid}`,
  executable: "/usr/bin/node",
  command: ["node"],
  session: 10,
  group: pid,
  terminal: 34816,
  foreground: pid,
  stdinTerminal: true,
  stdoutTerminal: true,
  ...extra,
});
const off = { terminal: 0, stdinTerminal: false, stdoutTerminal: false };
const TREE = [
  proc(1, 0, { session: 1, terminal: 0 }),
  proc(10, 1, { executable: "/bin/bash" }),
  proc(30, 10, { group: 30, foreground: 30 }),
  proc(90, 1, { executable: "/usr/bin/an-agent-host", session: 90, ...off }),
  proc(100, 90, { session: 90, ...off }),
  proc(101, 90, { session: 90, ...off }),
  // Another server beside it, for a nested server's case once 101 has asked as often as a minute allows.
  proc(104, 90, { session: 90, ...off }),
];
const byPid = new Map(TREE.map((one) => [one.pid, one]));
const table: ProcessTable = { verifies: true, read: async (pid) => byPid.get(pid), ownsConnection: async (pid) => byPid.has(pid) };

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-confirmations-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    processTable: table,
    askWaitMs: 300,
    registeredAdapters: ["process", "display"],
    factory: createAdapterFactory(async (name: string) => surface(name === "display" ? "display" : "native"), () => ["process", "display"]),
  });
});
afterAll(async () => {
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});

let n = 0;
const person = () => ({ url: broker.url, token, instance: `person-${(n += 1)}`, hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } });
const agent = (launch: Record<string, unknown>, pid = 100) => ({
  url: broker.url,
  token,
  instance: `agent-${(n += 1)}`,
  hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "an agent" }, pid, launch },
});
type Answer = { status: string; sessionId?: string; error?: { code: string; message: string; next?: { kind: string; sentence?: string }; details?: { accessRequest?: { id: string } } } };

const FLAGS = { allowPrograms: ["bash"], grants: ["input.pointer=*", "screen.view=*"] };
const HELD = "This agent's configuration allows this, and a person has not confirmed that configuration yet. Nothing was done.";

/** The configuration a connected agent has, as a person's agent list says it. */
async function configurationOf(id: string): Promise<string> {
  const agents = (await accessBroker(person(), "GET", "/access/agents")).body as { agents: Array<{ id: string; configuration?: string }> };
  return agents.agents.find((one) => one.id === id)!.configuration!;
}

describe("a configuration's flags, held until a person confirms it (D10)", () => {
  it("refuses what an unconfirmed --allow-program allows, saying what would change it, and starts nothing", async () => {
    reached.length = 0;
    const address = agent(FLAGS);
    const answer = (await callBroker(address, "connect", { adapter: "process", app: "bash" })) as Answer;
    expect(answer.status, JSON.stringify(answer)).toBe("refused");
    expect(answer.error?.message).toBe(HELD);
    expect(answer.error?.next?.kind).toBe("tell-person");
    expect(answer.error?.next?.sentence).toMatch(/yam access confirm cfg_[0-9a-f]+/);
    expect(reached).toEqual([]);
    await goodbyeBroker(address);
  });

  it("makes an unconfirmed --grant input.pointer=* a request rather than input, with a person watching", async () => {
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    try {
      const address = agent(FLAGS);
      // screen.view=* is held too: opening the display session is asked about, and refused once the wait is over.
      const opened = (await callBroker(address, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("refused");
      expect(opened.error?.details?.accessRequest?.id).toMatch(/^ar_/);
      expect(reached).not.toContain("openDisplay");
      await goodbyeBroker(address);
    } finally {
      watch.abort();
    }
  });

  // The process adapter (a pty) is macOS's and Linux's: on Windows the broker refuses it before the policy answers.
  it.skipIf(process.platform === "win32")("holds a confirmation for the same configuration across a reconnect, and not for a changed one", async () => {
    const first = agent(FLAGS);
    const hello = (await callBroker(first, "sessions", {})) as unknown;
    expect(hello).toBeDefined();
    const id = (((await accessBroker(first, "GET", "/access")).body as { you: { id: string } }).you.id);
    const configuration = await configurationOf(id);
    const confirmed = await accessBroker(person(), "POST", "/access/confirmations", { configuration });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    reached.length = 0;
    expect(((await callBroker(first, "connect", { adapter: "process", app: "bash" })) as Answer).status).toBe("succeeded");
    await goodbyeBroker(first);
    // The same flags, directory and host: the same configuration, still confirmed.
    const again = agent(FLAGS);
    expect(((await callBroker(again, "connect", { adapter: "process", app: "bash" })) as Answer).status).toBe("succeeded");
    await goodbyeBroker(again);
    // A changed --grant is another configuration, and asked about again.
    const changed = agent({ ...FLAGS, grants: ["input.pointer=gedit"] });
    const answer = (await callBroker(changed, "connect", { adapter: "process", app: "bash" })) as Answer;
    expect(answer.status).toBe("refused");
    expect(answer.error?.message).toBe(HELD);
    await goodbyeBroker(changed);
  });

  /*
   * W3B-55, L17 (the look checker, wave 3b's verification): `yam access
   * grants` printed "allow input.pointer gedit disconnect (launch)" for what
   * the broker holds as *ask* until the configuration is confirmed. Every
   * grant, for a person, now reads a held flag as the decision point does.
   */
  it("lists an unconfirmed configuration's flags as asked about, and a confirmed one's as allowed (W3B-55, L17)", async () => {
    const address = agent({ grants: ["input.keyboard=gedit"] });
    const id = (((await accessBroker(address, "GET", "/access")).body as { you: { id: string } }).you.id);
    const listed = async () =>
      ((await accessBroker(person(), "GET", `/access/grants?agent=${id}`)).body as { grants: Array<{ principal: string; permission: string; effect: string; origin: string; reason?: string }> }).grants.filter(
        (one) => one.origin === "launch" && one.permission === "input.keyboard",
      );
    expect(await listed()).toEqual([expect.objectContaining({ effect: "ask", reason: "its configuration is not confirmed" })]);
    await accessBroker(person(), "POST", "/access/confirmations", { configuration: await configurationOf(id) });
    expect(await listed()).toEqual([expect.objectContaining({ effect: "allow" })]);
    await goodbyeBroker(address);
  });

  it("lets a confirmed --grant input.pointer=* run input with a person watching", async () => {
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    try {
      const address = agent(FLAGS);
      const id = (((await accessBroker(address, "GET", "/access")).body as { you: { id: string } }).you.id);
      await accessBroker(person(), "POST", "/access/confirmations", { configuration: await configurationOf(id) });
      const opened = (await callBroker(address, "connect", { display: ":99" })) as Answer;
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      reached.length = 0;
      const clicked = (await callBroker(address, "input", { session: opened.sessionId, events: [{ type: "click", at: { x: 1, y: 1 } }] })) as Answer;
      expect(clicked.status, JSON.stringify(clicked)).toBe("succeeded");
      expect(reached).toEqual(["input"]);
      await goodbyeBroker(address);
    } finally {
      watch.abort();
    }
  });

  it("lets a nested server grant nothing its parent lacks", () => {
    const parent = { allowPrograms: ["bash"], grants: ["input.pointer=gedit", "screen.view=*"] };
    expect(capPolicy({ grants: ["input.pointer=*", "input.keyboard=*", "screen.view=gedit,Yam"] }, parent).grants).toEqual(["screen.view=gedit"]);
    expect(capPolicy({ grants: ["input.pointer=gedit"] }, parent).grants).toEqual(["input.pointer=gedit"]);
  });

  /*
   * A parent's `*` never covers the sensitive set (design §4, §10.2), so it
   * cannot hand on a grant that names a terminal, a browser or a program that
   * runs code: the nested server would hold what its parent lacks. The wave 3b
   * verification (checker "policy") found that a nested hello from the
   * agent's own shell, declaring `--grant input.pointer=xterm` under a
   * confirmed `--grant input.pointer=*`, clicked an xterm on Xvfb, and through
   * `input.keyboard=xterm` typed into the person's own watch.
   */
  it("lets a nested server name nothing of the sensitive set its parent's '*' does not cover", () => {
    const star = { grants: ["input.pointer=*", "input.keyboard=*", "screen.view=*"] };
    // Yam 0.2.13 (spec §3.1, §7): the set a parent's `*` keeps back is the ask set — settings and password managers.
    expect(capPolicy({ grants: ["input.pointer=keepassxc", "input.keyboard=1Password", "screen.view=exe:/usr/bin/keepassxc", "input.keyboard=System Settings", "input.pointer=gedit"] }, star).grants).toEqual(["input.pointer=gedit"]);
    // A parent that names the password manager itself may hand that on.
    expect(capPolicy({ grants: ["input.pointer=keepassxc"] }, { grants: ["input.pointer=keepassxc"] }).grants).toEqual(["input.pointer=keepassxc"]);
  });

  // Yam 0.2.13 (spec §7: W3B-95's nested-server re-check narrowed): a parent's `*` hands on a terminal and a browser now.
  it("hands a nested server a terminal and a browser under its parent's '*' now (0.2.13)", () => {
    const star = { grants: ["input.pointer=*", "input.keyboard=*", "screen.view=*"] };
    const nested = ["input.pointer=xterm", "input.keyboard=Terminal", "screen.view=exe:/usr/bin/xterm", "input.keyboard=Chromium", "input.pointer=gedit"];
    expect(capPolicy({ grants: nested }, star).grants).toEqual(nested);
  });

  /*
   * By the name its process gives: a Linux process's name (/proc/<pid>/comm)
   * is its executable's file name cut to 15 characters, and an application is
   * covered by that name too. So `gnome-terminal-` is GNOME Terminal
   * (`gnome-terminal-server`), `google-chrome-s` is Chrome and
   * `gnome-control-c` is Settings, and a parent's `*` covers none of them.
   * Nor an interpreter, by its name or its path: Terminator is `python3.12`
   * running a script, and an application is covered by its executable's name
   * (found by the wave 3b verification's re-check of W3B-35, check-broker).
   */
  it("lets a nested server name no application of the sensitive set by its process's cut name under its parent's '*'", () => {
    const star = { grants: ["input.pointer=*", "input.keyboard=*", "screen.view=*"] };
    // Yam 0.2.13: Settings by its cut name (and the other desktops' settings) stays outside `*`; the terminal and the browser this case named are its twin below.
    expect(capPolicy({ grants: ["input.pointer=gnome-control-c", "input.keyboard=xfce4-settings-", "screen.view=gnome-control-c", "input.pointer=gedit"] }, star).grants).toEqual(["input.pointer=gedit"]);
    expect(capPolicy({ grants: ["screen.view=gnome-control-c"] }, { grants: ["screen.view=gnome-control-c"] }).grants).toEqual(["screen.view=gnome-control-c"]);
  });

  // Yam 0.2.13 (spec §3.1): a terminal and a browser by their cut names, and an interpreter by its name and path, are covered by `*` now, and handed on.
  it("hands a nested server a terminal, a browser and an interpreter by its process's cut name under its parent's '*' now (0.2.13)", () => {
    const star = { grants: ["input.pointer=*", "input.keyboard=*", "screen.view=*"] };
    expect(capPolicy({ grants: ["input.pointer=gnome-terminal-", "input.keyboard=google-chrome-s", "input.pointer=gedit"] }, star).grants).toEqual(["input.pointer=gnome-terminal-", "input.keyboard=google-chrome-s", "input.pointer=gedit"]);
    expect(capPolicy({ grants: ["input.pointer=python3.12", "input.keyboard=exe:/usr/bin/python3.12", "screen.view=perl"] }, star).grants).toEqual(["input.pointer=python3.12", "input.keyboard=exe:/usr/bin/python3.12", "screen.view=perl"]);
  });

  /*
   * And by what the distributions ship as their terminal (the wave 3b
   * verification's second re-check of W3B-35): Ptyxis is GNOME's terminal on
   * Fedora 41 and later and Ubuntu 25.10, QTerminal LXQt's (Lubuntu), and the
   * drop-down and other terminals a person installs were not in the table, so
   * `*` covered them, a nested server's `input.keyboard=ptyxis` was handed on
   * under it, and a confirmed `*` typed into them.
   */
  it("knows the terminals the distributions ship, and a parent's '*' hands them on (0.2.13)", () => {
    const shipped: Array<[string, string]> = [
      ["/usr/bin/ptyxis", "ptyxis"],
      ["/usr/libexec/ptyxis-agent", "ptyxis-agent"],
      ["/usr/bin/qterminal", "qterminal"],
      ["/usr/bin/yakuake", "yakuake"],
      ["/usr/bin/python3.12", "guake"],
      ["/usr/bin/tilda", "tilda"],
      ["/usr/bin/terminology", "terminology"],
      ["/usr/bin/sakura", "sakura"],
      ["/usr/bin/cool-retro-term", "cool-retro-term"],
      ["/usr/bin/deepin-terminal", "deepin-terminal"],
      ["/usr/bin/mlterm", "mlterm"],
      // COSMIC's terminal, Pop!_OS 24.04's default, and Black Box, Tabby, Hyper, Rio and Contour (the wave 3b verification's third re-check of W3B-35).
      ["/usr/bin/cosmic-term", "cosmic-term"],
      ["/usr/bin/blackbox-terminal", "blackbox-termin"],
      ["/app/bin/blackbox", "blackbox"],
      ["/opt/Tabby/tabby", "tabby"],
      ["/opt/Hyper/hyper", "hyper"],
      ["/usr/bin/rio", "rio"],
      ["/usr/bin/contour", "contour"],
    ];
    for (const [executable, name] of shipped) expect(linuxApplication({ executable, name }).category, name).toBe("terminals");
    const star = { grants: ["input.keyboard=*"] };
    // Yam 0.2.13 (spec §3.1, §7): a terminal is outside the ask set, so a parent's `*` hands each on now.
    expect(capPolicy({ grants: shipped.map(([, name]) => `input.keyboard=${name}`) }, star).grants).toEqual(shipped.map(([, name]) => `input.keyboard=${name}`));
    // What it still keeps back on Linux: settings and password managers, by their executables (the ask set).
    const asked = ["gnome-control-center", "systemsettings", "xfce4-settings-manager", "mate-control-center", "seahorse", "keepassxc", "bitwarden", "1password"];
    for (const name of asked) expect(askedName(name), name).toBe(true);
    expect(capPolicy({ grants: asked.map((name) => `input.keyboard=${name}`) }, star).grants).toEqual([]);
  });

  /*
   * And by the names Debian's alternatives give them (the wave 4
   * verification's re-check of W3B-35, rx11): a terminal started as
   * `x-terminal-emulator` — openbox's menu, i3's `i3-sensible-terminal`, and
   * every terminal whose package links the alternative to its executable —
   * has a process named `x-terminal-emul`, and a browser started as
   * `x-www-browser` one named so. Neither name was in the sensitive set, so a
   * parent's `*` handed on a nested server's grant naming it, and the grant
   * named the terminal: live on X11, xterm by that link answered to it.
   */
  it("knows a terminal and a browser by the names Debian's alternatives start them by, and a parent's '*' hands both on (0.2.13)", () => {
    for (const name of ["x-terminal-emul", "x-terminal-emulator"]) expect(linuxApplication({ executable: "/usr/bin/zutty", name }).category, name).toBe("terminals");
    for (const name of ["x-www-browser", "gnome-www-brows"]) expect(linuxApplication({ executable: "/usr/lib/an-unlisted-browser", name }).category, name).toBe("browsers");
    const star = { grants: ["input.pointer=*", "input.keyboard=*", "screen.view=*"] };
    const nested = ["input.pointer=x-terminal-emul", "input.keyboard=x-terminal-emulator", "screen.view=x-www-browser", "input.pointer=gnome-www-browser", "input.pointer=gnome-www-brows", "input.pointer=gedit"];
    // Yam 0.2.13 (spec §3.1, §7): terminals and browsers are outside the ask set, so a parent's `*` hands them on now; the ask set is held back above and below.
    expect(capPolicy({ grants: nested }, star).grants).toEqual(nested);
  });

  /*
   * And on macOS by every name a grant there may give an application: its
   * bundle identifier, with `bundle:` or without, and its executable, by name
   * or by `exe:` and its path (CA-D02). `terminalName` knew them, but
   * `sensitiveName`, which `capPolicy` and a refusal's words ask, read only
   * the sensitive examples, the Linux table and a bundle identifier's last
   * part: dev.warp.warp-stable, org.alacritty, com.microsoft.vscode, Cursor's
   * com.todesktop.230313mzl4w4u92 and com.jetbrains.* named nothing it knew,
   * so a parent's `*` handed a nested server's `input.keyboard` on them on
   * (the wave 4 verification's revert round of W4-40: W3B-35's class on
   * macOS). Every name either knows is held to both, and to `*`.
   */
  it("knows every terminal and program that runs code by each name a grant may give it, as it knows the sensitive set, and a parent's '*' hands on none of the ask set", () => {
    const named = (row: { readonly name: string; readonly bundles?: readonly string[]; readonly executables: readonly string[] }, home: (executable: string) => string): string[] => [
      row.name,
      ...(row.bundles ?? []).flatMap((bundle) => [bundle, `bundle:${bundle}`]),
      ...row.executables.flatMap((executable) => [executable, `exe:${home(executable)}`]),
    ];
    const mac = MACOS_APPLICATIONS.filter((row) => row.category !== undefined).map((row) => ({ category: row.category, names: named(row, (executable) => `/Applications/${row.name}.app/Contents/MacOS/${executable}`) }));
    const linux = LINUX_APPLICATIONS.filter((row) => row.category !== undefined).map((row) => ({ category: row.category, names: named(row, (executable) => `/usr/bin/${executable}`) }));
    const examples = SENSITIVE_APPLICATIONS.map((row) => ({ category: row.category, names: [...row.examples] }));
    const every = [...mac, ...linux, ...examples];
    const terminals = every.filter((row) => row.category === "terminals" || row.category === "runs code").flatMap((row) => row.names);
    const sensitive = every.flatMap((row) => row.names);
    // Yam 0.2.13 (spec §3.1): what a parent's `*` keeps back is the ask set — settings and password managers — by every name a grant may give them.
    const asked = every.filter((row) => row.category === "system settings" || row.category === "credentials").flatMap((row) => row.names);
    const star = { grants: ["input.pointer=*", "input.keyboard=*", "screen.view=*"] };
    expect({
      notTerminals: terminals.filter((name) => !terminalName(name)),
      notSensitive: sensitive.filter((name) => !sensitiveName(name)),
      notAsked: asked.filter((name) => !askedName(name)),
      handedOn: capPolicy({ grants: asked.flatMap((name) => [`input.keyboard=${name}`, `input.pointer=${name}`]) }, star).grants,
      appsHandedOn: capPolicy({ allowApps: asked }, { allowApps: ["*"] }).allowApps,
    }).toEqual({ notTerminals: [], notSensitive: [], notAsked: [], handedOn: [], appsHandedOn: [] });
    // Yam 0.2.13 (spec §7: W3B-95, W4-40 narrowed): every terminal and program that runs code, by each of its names, is handed on under a parent's `*` now.
    const coding = terminals.filter((name) => !askedName(name));
    expect(coding).toEqual(terminals);
    expect(capPolicy({ grants: coding.map((name) => `input.keyboard=${name}`) }, star).grants).toEqual(coding.map((name) => `input.keyboard=${name}`));
    expect(capPolicy({ allowApps: coding }, { allowApps: ["*"] }).allowApps).toEqual(coding);
    // What `*` does cover is still handed on.
    expect(capPolicy({ grants: ["input.keyboard=com.apple.textedit", "input.keyboard=bundle:com.apple.textedit", "input.keyboard=TextEdit"] }, star).grants).toEqual(["input.keyboard=com.apple.textedit", "input.keyboard=bundle:com.apple.textedit", "input.keyboard=TextEdit"]);
  });

  /*
   * A nested server's click under its parent's confirmed `*`, through the
   * broker. Yam 0.2.13 (spec §3.1, §7): `*` keeps back only the ask set, so
   * each refusal below is on Settings or a password manager, and each of the
   * terminals these cases refused before is clicked now (the twins after).
   */
  const nestedClick = async (named: string, pid: number, x: number): Promise<Answer> => {
    const star = { grants: ["input.pointer=*", "input.keyboard=*", "screen.view=*"] };
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    try {
      const parent = agent(star);
      const id = (((await accessBroker(parent, "GET", "/access")).body as { you: { id: string } }).you.id);
      await accessBroker(person(), "POST", "/access/confirmations", { configuration: await configurationOf(id) });
      const nested = agent({ grants: [`input.pointer=${named}`, "screen.view=*"] }, pid);
      try {
        const opened = (await callBroker(nested, "connect", { display: ":99" })) as Answer;
        expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
        reached.length = 0;
        return (await callBroker(nested, "input", { session: opened.sessionId, events: [{ type: "click", at: { x, y: 100 } }] })) as Answer;
      } finally {
        await goodbyeBroker(nested);
        await goodbyeBroker(parent);
      }
    } finally {
      watch.abort();
    }
  };

  it("refuses a nested server's click on a password manager named by its executable's path, under its parent's confirmed '*'", async () => {
    // Yam 0.2.13: this case named a terminal by the Debian alternative it was started by (`x-terminal-emul`); `*` covers that now (twin below).
    const clicked = await nestedClick("exe:/usr/bin/keepassxc", 104, 1450);
    expect(clicked.status, JSON.stringify(clicked)).not.toBe("succeeded");
    expect(reached).not.toContain("input");
  });

  it("refuses a nested server's click on Settings named by its process's cut name, under its parent's confirmed '*'", async () => {
    // Yam 0.2.13: this case was GNOME Terminal's `gnome-terminal-`; GNOME's Settings, `gnome-control-c`, is the ask set's cut name.
    const clicked = await nestedClick("gnome-control-c", 101, 1350);
    expect(clicked.status, JSON.stringify(clicked)).not.toBe("succeeded");
    expect(reached).not.toContain("input");
  });

  it("refuses a nested server's click on a password manager its parent's confirmed '*' does not cover, before anything reaches the display", async () => {
    // Started inside the parent's host (101 is beside the parent's server 100, under host 90): that agent, capped. Yam 0.2.13: xterm was this case's.
    const clicked = await nestedClick("keepassxc", 101, 1450);
    expect(clicked.status, JSON.stringify(clicked)).not.toBe("succeeded");
    expect(reached).not.toContain("input");
  });

  // Yam 0.2.13 (spec §3.1, §7: W3B-95 narrowed): a parent's confirmed `*` hands on a terminal, by its alternative's name, its cut name or its own, and the click lands.
  it("clicks a terminal named by its alternative, its cut name or its own, under its parent's confirmed '*' now (0.2.13)", async () => {
    for (const [named, pid, x] of [["x-terminal-emul", 104, 1260], ["gnome-terminal-", 101, 1200], ["xterm", 101, 900]] as const) {
      const clicked = await nestedClick(named, pid, x);
      expect(clicked.status, `${named}: ${JSON.stringify(clicked)}`).toBe("succeeded");
      expect(reached, named).toContain("input");
    }
  });
});

/*
 * What a person allows, asked about a held flag (D10; the wave 3b
 * verification's re-check of W3A-75, recheck-words). Unconfirmed, with a person
 * view live, what --allow-program allows is asked about like any other call —
 * and the person's Allow changed nothing: the held flag is an `ask` grant as
 * narrow as the approval, and of two grants as narrow, `ask` was ranked first,
 * so the call was refused "An agent may not start "bash" through this server.
 * The person who configures it allows programs with --allow-program…", which
 * it has, and told the agent "Nobody is at Yam to approve this", whoever had.
 */
describe("a person's answer to what a held flag allows (D10)", () => {
  // Once first: an hour's approval holds for the next connection of the same configuration.
  for (const until of ["once", "1h"] as const) {
    // The process adapter (a pty) is macOS's and Linux's: on Windows the broker refuses it before the policy answers.
    it.skipIf(process.platform === "win32")(`lets the program start once a person allows it (${until}), the configuration still unconfirmed`, async () => {
      const watch = new AbortController();
      holdView(await openAccessEvents(person(), watch.signal, "watch"));
      try {
        // A server of its own (101): the cases above asked for 100's as often as a minute allows.
        const address = agent({ allowPrograms: ["bash"] }, 101);
        reached.length = 0;
        const first = (await callBroker(address, "connect", { adapter: "process", app: "bash" })) as Answer;
        expect(first.status, JSON.stringify(first)).toBe("refused");
        const request = first.error?.details?.accessRequest?.id;
        expect(request, JSON.stringify(first)).toMatch(/^ar_/);
        expect((await accessBroker(person(), "POST", `/access/requests/${request!}/approve`, { until })).status).toBe(200);
        const again = (await callBroker(address, "connect", { adapter: "process", app: "bash" })) as Answer;
        expect(again.status, JSON.stringify(again)).toBe("succeeded");
        expect(reached).toContain("open");
        await goodbyeBroker(address);
      } finally {
        watch.abort();
      }
    });
  }

  /*
   * And what a person allowed every agent before it asked (W3B-30's re-check,
   * check-broker): a held flag is an allow waiting for a person, so it never
   * leaves an agent with less than it would have without it. With the
   * person's `program.start=*` for every agent, an agent with no flags started
   * bash, and one whose configuration said `--allow-program bash` was asked:
   * the held flag names bash, so it was narrower than the person's `*`, and
   * ranked first.
   */
  // The process adapter (a pty) is macOS's and Linux's: on Windows the broker refuses it before the policy answers.
  it.skipIf(process.platform === "win32")("lets the program start that a person allowed every agent, though a held flag names it", async () => {
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    const given = await accessBroker(person(), "POST", "/access/grants", { permission: "program.start", scope: ["*"], agent: "*", until: "1h" });
    expect(given.status, JSON.stringify(given.body)).toBe(200);
    try {
      // A host and a server of their own (93, 103): the cases above asked for theirs as often as a minute allows.
      byPid.set(93, proc(93, 1, { executable: "/usr/bin/a-third-agent-host", session: 93, ...off }));
      byPid.set(103, proc(103, 93, { session: 93, ...off }));
      for (const flags of [{}, { allowPrograms: ["bash"] }]) {
        const address = agent(flags, 103);
        reached.length = 0;
        const answer = (await callBroker(address, "connect", { adapter: "process", app: "bash" })) as Answer;
        expect(answer.status, `${JSON.stringify(flags)}: ${JSON.stringify(answer)}`).toBe("succeeded");
        await goodbyeBroker(address);
      }
    } finally {
      await accessBroker(person(), "DELETE", `/access/grants/${(given.body as { grant: { id: string } }).grant.id}`);
      watch.abort();
    }
  });

  it("lets the display open once a person allows what a held --grant screen.view=* asks for", async () => {
    const watch = new AbortController();
    holdView(await openAccessEvents(person(), watch.signal, "watch"));
    try {
      // A host and a server of its own (92, 102): unanswered, the program's cases above ask for theirs as often as a minute allows.
      byPid.set(92, proc(92, 1, { executable: "/usr/bin/another-agent-host", session: 92, ...off }));
      byPid.set(102, proc(102, 92, { session: 92, ...off }));
      const own = agent({ grants: ["screen.view=*"] }, 102);
      const address = { ...own, hello: { ...own.hello, client: { name: "an agent that looks" } } };
      const first = (await callBroker(address, "connect", { display: ":99" })) as Answer;
      const request = first.error?.details?.accessRequest?.id;
      expect(request, JSON.stringify(first)).toMatch(/^ar_/);
      expect((await accessBroker(person(), "POST", `/access/requests/${request!}/approve`, { until: "1h" })).status).toBe(200);
      const again = (await callBroker(address, "connect", { display: ":99" })) as Answer;
      expect(again.status, JSON.stringify(again)).toBe("succeeded");
      await goodbyeBroker(address);
    } finally {
      watch.abort();
    }
  });
});

/*
 * W3B-43 (the wave 3b verification, checker "policy", W2U-44's case II): a
 * confirmation that makes an agent able to drive Yam was recorded in the audit
 * and told to nobody, so the app's request panel kept a live-looking Allow —
 * which the broker already refused — until its next read of Access, ten
 * seconds later. A confirmation is broadcast to the person's views, with who
 * may drive Yam now, as the other access events are.
 */
describe("a confirmation, told to the person's views (W3B-43)", () => {
  it("broadcasts access.confirmed with the configuration and who may drive Yam now", async () => {
    const watch = new AbortController();
    const response = await openAccessEvents(person(), watch.signal, "watch");
    let said = "";
    const reader = response.body!.getReader();
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          said += new TextDecoder().decode(value);
        }
      } catch {
        // Ended by the test.
      }
    })();
    const address = agent({ grants: ["input.pointer=Yam"] }, 101);
    try {
      const id = (((await accessBroker(address, "GET", "/access")).body as { you: { id: string } }).you.id);
      const configuration = await configurationOf(id);
      expect((await accessBroker(person(), "POST", "/access/confirmations", { configuration })).status).toBe(200);
      const event = async (): Promise<Record<string, unknown> | undefined> => {
        for (const until = Date.now() + 3_000; Date.now() < until; await new Promise((done) => setTimeout(done, 20))) {
          const line = said.split("\n").find((one) => one.startsWith("data:") && one.includes('"access.confirmed"'));
          if (line !== undefined) return JSON.parse(line.slice("data:".length)) as Record<string, unknown>;
        }
        return undefined;
      };
      expect(await event()).toMatchObject({ kind: "access.confirmed", configuration, yamDrivers: ["an agent (MCP)"] });
    } finally {
      await goodbyeBroker(address);
      watch.abort();
    }
  });
});
