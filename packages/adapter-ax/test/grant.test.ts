/**
 * Who macOS is being asked to trust (native-feedback D6).
 *
 * The process tree is injected, so this asserts the rule — the *outermost*
 * application ancestor, not the nearest — without depending on what happens to
 * have started the test runner.
 */
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import {
  accessibilityGranted,
  isYamProgram,
  nameFor,
  requestAccessibility,
  responsibleProgram,
  screenRecordingGranted,
  type GrantRunner,
} from "../src/index.js";

/** A `ps -eo pid=,ppid=,comm=` listing, from `pid ppid command` triples. */
const psRunner = (rows: ReadonlyArray<[number, number, string]>): GrantRunner => ({
  run: (command) =>
    command === "ps"
      ? { status: 0, stdout: rows.map(([pid, ppid, comm]) => `${pid} ${ppid} ${comm}`).join("\n") }
      : { status: 1, stdout: "" },
});

describe("the program a macOS permission attaches to (native-feedback D6)", () => {
  it("names the terminal that started Yam, not Yam", async () => {
    const who = await responsibleProgram({
      pid: 500,
      platform: "darwin",
      runner: psRunner([
        [500, 400, "/opt/homebrew/bin/node"],
        [400, 300, "/bin/zsh"],
        [300, 1, "/Applications/iTerm.app/Contents/MacOS/iTerm2"],
      ]),
    });
    expect(who).toEqual({
      name: "iTerm",
      bundlePath: "/Applications/iTerm.app",
      isApplication: true,
    });
    expect(nameFor(who)).toBe("iTerm (`/Applications/iTerm.app`)");
  });

  it("names the MCP client, which is the case that surprises people", async () => {
    // `claude mcp add yam -- yam mcp` grants Claude, never yam.
    const who = await responsibleProgram({
      pid: 900,
      platform: "darwin",
      runner: psRunner([
        [900, 800, "/opt/homebrew/bin/node"],
        [800, 1, "/Applications/Claude.app/Contents/MacOS/Claude"],
      ]),
    });
    expect(who.name).toBe("Claude");
  });

  it("takes the outermost application, not the nearest one", async () => {
    /*
     * The finding this rule exists for: a Python harness's interpreter lives
     * inside a `Python.app` stub in a Homebrew cellar, so the *nearest*
     * ancestor bundle is a directory nobody can add to a settings pane. TCC
     * responsibility flows from the application the person actually launched.
     */
    const who = await responsibleProgram({
      pid: 100,
      platform: "darwin",
      runner: psRunner([
        [100, 90, "/opt/homebrew/bin/node"],
        [90, 80, "/opt/homebrew/Cellar/python@3.14/Frameworks/Python.framework/Versions/3.14/Resources/Python.app/Contents/MacOS/Python"],
        [80, 70, "/bin/zsh"],
        [70, 1, "/Applications/iTerm.app/Contents/MacOS/iTerm2"],
      ]),
    });
    expect(who.name).toBe("iTerm");
  });

  it("says plainly when no application owns the process", async () => {
    // ssh, cron, a CI runner: there is nothing for a grant to attach to, and
    // inventing a name would send someone to a settings pane with no such row.
    const who = await responsibleProgram({
      pid: 10,
      platform: "darwin",
      runner: psRunner([
        [10, 9, "/usr/local/bin/node"],
        [9, 1, "/usr/sbin/sshd"],
      ]),
    });
    expect(who.isApplication).toBe(false);
    expect(nameFor(who)).toBe("the program running Yam");
  });

  it("survives a process table it cannot read", async () => {
    const who = await responsibleProgram({
      platform: "darwin",
      runner: { run: () => ({ status: 1, stdout: "" }) },
    });
    expect(who.isApplication).toBe(false);
  });

  it("is a macOS question and answers so elsewhere", async () => {
    expect((await responsibleProgram({ platform: "win32" })).isApplication).toBe(false);
    expect(await accessibilityGranted({ platform: "win32" })).toBeUndefined();
    expect(await screenRecordingGranted({ platform: "linux" })).toBeUndefined();
  });
});

describe("asking TCC (native-feedback D6)", () => {
  const answering = (stdout: string, status = 0): GrantRunner => ({ run: () => ({ status, stdout }) });

  it("reads the permission out of the TCC call", async () => {
    expect(await accessibilityGranted({ platform: "darwin", runner: answering("true\n") })).toBe(true);
    expect(await screenRecordingGranted({ platform: "darwin", runner: answering("false\n") })).toBe(false);
  });

  it("calls osascript with the prompting option when it is asked to prompt", async () => {
    const scripts: string[] = [];
    const runner: GrantRunner = {
      run: (_command, args) => {
        scripts.push(args[args.length - 1] ?? "");
        return { status: 0, stdout: "true" };
      },
    };
    await requestAccessibility({ platform: "darwin", runner });
    expect(scripts[0]).toContain("AXIsProcessTrustedWithOptions");
    expect(scripts[0]).toContain("numberWithBool(true)");
  });

  it("checks without prompting when it is only asked the question", async () => {
    const scripts: string[] = [];
    const runner: GrantRunner = {
      run: (command, args) => {
        scripts.push(args[args.length - 1] ?? "");
        // Without the developer tools' Python, or when it cannot say, osascript.
        return command.endsWith("python3") ? { status: 1, stdout: "" } : { status: 0, stdout: "true" };
      },
    };
    expect(await accessibilityGranted({ platform: "darwin", runner })).toBe(true);
    const asked = scripts.filter((one) => one.includes("AXIsProcessTrusted"));
    expect(asked.length).toBeGreaterThan(0);
    for (const one of asked) expect(one).not.toContain("numberWithBool(true)");
    // YB-36: the quiet question takes no options at all.
    expect(asked.at(-1)).toContain("AXIsProcessTrusted()");
    expect(asked.at(-1)).not.toContain("AXIsProcessTrustedWithOptions");
  });

  it.runIf(process.platform === "darwin")("asks AXIsProcessTrusted through the developer tools' Python first (CA-U06)", async () => {
    const commands: string[] = [];
    const runner: GrantRunner = {
      run: (command) => {
        commands.push(command);
        // osascript's call ended with no status under the app's responsibility.
        return command.endsWith("python3") ? { status: 0, stdout: "false\n" } : { status: null, stdout: "" };
      },
    };
    const python = ["/Library/Developer/CommandLineTools/usr/bin/python3", "/Applications/Xcode.app/Contents/Developer/usr/bin/python3"].some((one) => existsSync(one));
    expect(await accessibilityGranted({ platform: "darwin", runner })).toBe(python ? false : undefined);
    if (python) expect(commands).toEqual([expect.stringMatching(/python3$/)]);
  });

  it("answers `undefined` when it could not ask, never `false`", async () => {
    /*
     * "Could not be asked" and "refused" send a reader to different places, and
     * reporting the first as the second is how a working host gets told to
     * change a setting that is already right.
     */
    expect(await accessibilityGranted({ platform: "darwin", runner: answering("", 1) })).toBeUndefined();
    expect(
      await screenRecordingGranted({ platform: "darwin", runner: answering("not a boolean") }),
    ).toBeUndefined();
  });
});

describe("who macOS holds responsible, asked of macOS (CA-U06)", () => {
  it.runIf(process.platform === "darwin")("names the application the kernel names, even for a process whose parents are gone", async () => {
    const runner = {
      run: (command: string) =>
        command.endsWith("python3")
          ? { status: 0, stdout: "4242\n/Applications/Yam.app/Contents/MacOS/Yam\n" }
          : { status: 0, stdout: "  77     1 /usr/local/bin/node\n" },
    };
    const who = await responsibleProgram({ runner, pid: 77, platform: "darwin" });
    expect(who).toMatchObject({ name: "Yam", bundlePath: "/Applications/Yam.app", isApplication: true });
    expect(isYamProgram(who)).toBe(true);
  });

  it.runIf(process.platform === "darwin")("names a responsible program that is no application, as a shell is", async () => {
    const runner = { run: (command: string) => (command.endsWith("python3") ? { status: 0, stdout: "501\n/bin/zsh\n" } : { status: 1, stdout: "" }) };
    const who = await responsibleProgram({ runner, pid: 77, platform: "darwin" });
    expect(who).toMatchObject({ name: "zsh", isApplication: false });
    expect(isYamProgram(who)).toBe(false);
    expect(isYamProgram({ name: "Yam Test", bundlePath: "/tmp/out-test/Yam Test.app", isApplication: true })).toBe(true);
    expect(isYamProgram({ name: "iTerm", bundlePath: "/Applications/iTerm.app", isApplication: true })).toBe(false);
  });
});
