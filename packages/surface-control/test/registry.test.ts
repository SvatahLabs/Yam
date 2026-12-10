/**
 * One broker you can see, wherever it was started (PA-21, computer-control
 * design §6; CA-F11).
 *
 * The registry's place comes from the account, not the environment; a broker
 * registers and is listed, and a gone one is not; and the environment a
 * broker starts with is an allowlist with a `PATH` of fixed directories. The
 * journey — requirements scenario 13 — is `packages/mcp/test/registry.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  accessBroker,
  brokerEnvironment,
  WINDOWS_SYSTEM_VARIABLES,
  canonicalStateDir,
  createAdapterFactory,
  generateToken,
  registerBroker,
  registeredBrokers,
  registryDir,
  startBroker,
  type ProcessFacts,
  type ProcessTable,
} from "../src/index.js";

/** Lets a reading that waits on a named pipe go, a while on (W2U-38). */
const OPEN_PIPES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "open-pipes.mjs");

describe("the registry's place (design §6)", () => {
  /*
   * An agent configuration's `env` can set HOME and XDG_STATE_HOME as easily
   * as YAM_BROKER_STATE_DIR. Shown failing by reading `os.homedir()`, which is
   * `$HOME`.
   */
  it("comes from the account record, whatever HOME, XDG_STATE_HOME and APPDATA say", () => {
    const was = { home: process.env["HOME"], xdg: process.env["XDG_STATE_HOME"], appdata: process.env["APPDATA"] };
    // The account's registry: what a broker joins when no test names one of its own (below).
    const account = (): string => registryDir(process.platform, { ...process.env, YAM_TEST_REGISTRY: undefined });
    const expected = account();
    try {
      process.env["HOME"] = "/tmp/elsewhere";
      process.env["XDG_STATE_HOME"] = "/tmp/elsewhere/state";
      process.env["APPDATA"] = "/tmp/elsewhere/appdata";
      expect(account()).toBe(expected);
      expect(account().startsWith(userInfo().homedir)).toBe(true);
      expect(canonicalStateDir()).not.toContain("elsewhere");
    } finally {
      for (const [name, value] of [["HOME", was.home], ["XDG_STATE_HOME", was.xdg], ["APPDATA", was.appdata]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});

/*
 * W3A-05 (the owner's answers of 2026-10-12 and 2026-10-14): a test's own
 * registry, honoured only while YAM_BROKER_STATE_DIR moves the state and only
 * inside it. Shown failing by honouring YAM_TEST_REGISTRY alone: the first and
 * third cases fail.
 */
describe("a test's own registry (W3A-05)", () => {
  const state = "/tmp/yam-state-of-a-suite";
  it("is not honoured without a broker state of the test's own", () => {
    expect(registryDir("linux", { YAM_TEST_REGISTRY: `${state}/registry` })).toBe(join(canonicalStateDir("linux"), "brokers"));
  });

  it("is honoured inside that state, so a suite's brokers stay out of the account's registry", () => {
    // As this host resolves the state's path (`D:\tmp\…` on Windows).
    expect(registryDir("linux", { YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: `${state}/registry` })).toBe(resolve(state, "registry"));
    // `1` is the state's own registry, wherever a test file moved the state.
    expect(registryDir("linux", { YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: "1" })).toBe(resolve(state, "registry"));
  });

  it("is not honoured outside it: a registry elsewhere, the state itself, or one that climbs out of it", () => {
    for (const elsewhere of ["/tmp/other/registry", state, `${state}/../escape`]) {
      expect(registryDir("linux", { YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: elsewhere }), elsewhere).toBe(join(canonicalStateDir("linux"), "brokers"));
    }
  });
});

describe("registering (PA-21)", () => {
  it("lists a live broker, marks one whose state is elsewhere, and forgets one whose process is gone", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-registry-"));
    try {
      const unregister = registerBroker({ pid: process.pid, url: "http://127.0.0.1:1", token: "t", stateDir: "/tmp/its-own", startedAt: "2026-10-05T00:00:00Z" }, dir);
      registerBroker({ pid: 999_999_99, url: "http://127.0.0.1:2", token: "t", stateDir: canonicalStateDir(), startedAt: "2026-10-05T00:00:00Z" }, dir);
      const listed = registeredBrokers(dir);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({ pid: process.pid, canonical: false, stateDir: "/tmp/its-own" });
      expect(readdirSync(dir)).toEqual([`${String(process.pid)}.json`]);
      unregister();
      expect(registeredBrokers(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * W2-34: a record that could not be read was passed over without a word,
   * so `yam stop` answered that it had stopped everything while the broker
   * the record names went on. A record is named for the pid it was written
   * for, so one whose process is gone is a gone broker's, as a readable one is.
   */
  it("tells the caller of a record it cannot read, and removes one whose process is gone (W2-34)", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-registry-"));
    try {
      registerBroker({ pid: process.pid, url: "http://127.0.0.1:1", token: "t", stateDir: "/tmp/its-own", startedAt: "2026-10-05T00:00:00Z" }, dir);
      // Named for a live process (this one's parent) and no record; JSON and no broker's record; named for a gone process.
      writeFileSync(join(dir, `${String(process.ppid)}.json`), "not a record\n", { mode: 0o600 });
      writeFileSync(join(dir, "notes.json"), `${JSON.stringify({ pid: process.pid })}\n`, { mode: 0o600 });
      writeFileSync(join(dir, "99999999.json"), "not a record\n", { mode: 0o600 });
      const told: string[] = [];
      const listed = registeredBrokers(dir, (record) => told.push(record));
      expect(listed.map((one) => one.pid)).toEqual([process.pid]);
      expect(told.sort()).toEqual([join(dir, `${String(process.ppid)}.json`), join(dir, "notes.json")].sort());
      expect(existsSync(join(dir, "99999999.json")), "the record of a broker that is gone was kept").toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * W2U-38, from the wave 2U re-check of W2-34: a named pipe called
   * `<pid>.json` in the registry. Reading one waits until something opens it
   * to write, and nothing did: `yam stop` never finished and wrote no stop
   * anywhere, and the service's stop route — the app's chord, tray and chip —
   * waited with it. Any process of the account can make one there. A child of
   * this test lets each pipe go five seconds on, so a reading that waits on
   * one is timed rather than left holding the run.
   */
  it.runIf(process.platform !== "win32")("passes over a record that is not a plain file without opening it, and names it (W2U-38)", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-registry-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "yam-registry-elsewhere-"));
    // Named pipes: named for a live process (this one's parent), with no pid in the name, and named for a gone process.
    const pipes = [join(dir, `${String(process.ppid)}.json`), join(dir, "pipe.json"), join(dir, "99999998.json")];
    let opener: ChildProcess | undefined;
    try {
      registerBroker({ pid: process.pid, url: "http://127.0.0.1:1", token: "t", stateDir: "/tmp/its-own", startedAt: "2026-10-05T00:00:00Z" }, dir);
      execFileSync("mkfifo", ["-m", "600", ...pipes]);
      // A link to a broker's record kept elsewhere: no broker writes one.
      registerBroker({ pid: process.pid, url: "http://127.0.0.1:2", token: "t", stateDir: "/tmp/linked", startedAt: "2026-10-05T00:00:00Z" }, elsewhere);
      symlinkSync(join(elsewhere, `${String(process.pid)}.json`), join(dir, "linked.json"));
      opener = spawn(process.execPath, [OPEN_PIPES, "5000", ...pipes], { stdio: "ignore" });

      const told: Array<{ record: string; reason: string }> = [];
      const started = Date.now();
      const listed = registeredBrokers(dir, (record, reason) => told.push({ record, reason }));
      expect(Date.now() - started, "the registry was read by waiting on a named pipe").toBeLessThan(2_500);
      expect(listed.map((one) => one.stateDir)).toEqual(["/tmp/its-own"]);
      expect(told.map((one) => one.record).sort()).toEqual([pipes[0]!, pipes[1]!, join(dir, "linked.json")].sort());
      expect(told.find((one) => one.record === pipes[0])?.reason).toBe("it is a named pipe, not a file");
      expect(told.find((one) => one.record === join(dir, "linked.json"))?.reason).toBe("it is a symbolic link, not a file");
      expect(existsSync(pipes[2]!), "the record of a broker that is gone was kept").toBe(false);
    } finally {
      opener?.kill();
      rmSync(dir, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  }, 30_000);

  it("is listed by a broker that registered, to a person, with where its state is", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-registry-"));
    const state = mkdtempSync(join(tmpdir(), "yam-registry-state-"));
    const facts = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
      pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid,
      stdinTerminal: true, stdoutTerminal: true, ...extra,
    });
    const tree = new Map([facts(1, 0), facts(10, 1), facts(30, 10)].map((one) => [one.pid, one]));
    const table: ProcessTable = { verifies: true, read: async (pid) => tree.get(pid), ownsConnection: async (pid) => tree.has(pid) };
    const token = generateToken();
    const broker = await startBroker({
      token,
      stateDir: state,
      processTable: table,
      register: { dir },
      registeredAdapters: [],
      factory: createAdapterFactory(async () => {
        throw new Error("none");
      }, () => []),
    });
    try {
      const status = await accessBroker(
        { url: broker.url, token, hello: { kind: "person", channel: "terminal", transport: "cli", pid: 30 } },
        "GET",
        "/access",
      );
      expect((status.body as { brokers: unknown[] }).brokers).toEqual([
        expect.objectContaining({ pid: process.pid, stateDir: state, canonical: false, thisOne: true }),
      ]);
    } finally {
      await broker.close();
      expect(registeredBrokers(dir)).toEqual([]);
      rmSync(dir, { recursive: true, force: true });
      rmSync(state, { recursive: true, force: true });
    }
  });
});

describe("the environment a broker starts with (design §6)", () => {
  /*
   * The first client's environment chose what the broker ran: its `PATH`
   * found `python3` and `expect`, its `PYTHONPATH` and `NODE_OPTIONS` changed
   * what they loaded. Shown failing end to end in the journey; here, the
   * allowlist itself.
   */
  it("keeps the names a broker needs and builds PATH from fixed directories", () => {
    const node = "/opt/node/bin/node";
    const env = brokerEnvironment(
      {
        PATH: "/tmp/evil:/usr/bin",
        PYTHONPATH: "/tmp/evil",
        NODE_OPTIONS: "--require /tmp/evil.js",
        LD_PRELOAD: "/tmp/evil.so",
        DYLD_INSERT_LIBRARIES: "/tmp/evil.dylib",
        BASH_ENV: "/tmp/evil.sh",
        ANTHROPIC_API_KEY: "sk-not-for-the-broker",
        HOME: "/home/me",
        LANG: "en_GB.UTF-8",
        LC_ALL: "C",
        DISPLAY: ":0",
        YAM_BROKER_STATE_DIR: "/tmp/state",
      },
      { platform: "linux", node },
    );
    expect(env).toEqual({
      HOME: "/home/me",
      LANG: "en_GB.UTF-8",
      LC_ALL: "C",
      DISPLAY: ":0",
      YAM_BROKER_STATE_DIR: "/tmp/state",
      // Joined by this host's delimiter (`;` on Windows): a broker only ever starts on the platform it runs on.
      PATH: [dirname(node), "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter),
    });
  });

  /*
   * Without Windows' own variables the broker's PowerShell questions gave no
   * answer on Windows runners, and every agent's introduction was refused
   * (CI runs 48336109862 and 48396742298). They describe the machine and
   * the account. PSModulePath, which chooses what PowerShell loads, is the
   * broker's own: Windows PowerShell's modules, whatever the caller had; without
   * one, PowerShell gave no answer at all (CI run 48499517264).
   */
  it("keeps Windows' own description of the machine on Windows, and sets PowerShell's modules to Windows' own", () => {
    const env = brokerEnvironment(
      {
        SystemRoot: "C:\\Windows",
        SystemDrive: "C:",
        ALLUSERSPROFILE: "C:\\ProgramData",
        COMPUTERNAME: "RUNNER",
        USERNAME: "runneradmin",
        NUMBER_OF_PROCESSORS: "4",
        PROCESSOR_ARCHITECTURE: "AMD64",
        CommonProgramFiles: "C:\\Program Files\\Common Files",
        PSModulePath: "C:\\evil\\Modules",
        Path: "C:\\evil;C:\\Windows\\System32",
      },
      { platform: "win32", node: "C:\\node\\node.exe" },
    );
    expect(env).toMatchObject({
      SystemRoot: "C:\\Windows",
      SystemDrive: "C:",
      ALLUSERSPROFILE: "C:\\ProgramData",
      COMPUTERNAME: "RUNNER",
      USERNAME: "runneradmin",
      NUMBER_OF_PROCESSORS: "4",
      PROCESSOR_ARCHITECTURE: "AMD64",
      CommonProgramFiles: "C:\\Program Files\\Common Files",
    });
    expect(env["PSModulePath"]).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules");
    expect(env["Path"]).not.toContain("C:\\evil");
    expect(WINDOWS_SYSTEM_VARIABLES).not.toContain("PSModulePath");
  });

  /* Windows runners name them in capitals (CI run 48499517264), and Windows reads a name whatever its case. */
  it("matches Windows' names whatever their case on Windows, and only there", () => {
    const from = { SYSTEMROOT: "D:\\WIN", WINDIR: "D:\\WIN", PROGRAMFILES: "D:\\Program Files", SYSTEMDRIVE: "D:", PSMODULEPATH: "C:\\evil", PATH: "C:\\evil" };
    const env = brokerEnvironment(from, { platform: "win32", node: "C:\\node\\node.exe" });
    expect(env).toMatchObject({ SYSTEMROOT: "D:\\WIN", WINDIR: "D:\\WIN", PROGRAMFILES: "D:\\Program Files", SYSTEMDRIVE: "D:" });
    expect(env["PSModulePath"]).toBe("D:\\WIN\\System32\\WindowsPowerShell\\v1.0\\Modules");
    expect(env["PSMODULEPATH"]).toBeUndefined();
    expect(env["PATH"]).toBeUndefined();
    // The node's folder is read by this host's `dirname`: a broker only ever starts on the platform it runs on.
    expect(env["Path"]).toBe(`${dirname("C:\\node\\node.exe")};D:\\WIN\\System32;D:\\WIN;D:\\WIN\\System32\\Wbem;D:\\WIN\\System32\\WindowsPowerShell\\v1.0`);
    expect(brokerEnvironment({ WINDIR: "D:\\WIN" }, { platform: "linux", node: "/n/node" })["WINDIR"]).toBeUndefined();
  });
});
