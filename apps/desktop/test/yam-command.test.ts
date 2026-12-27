/**
 * "Install the yam command" (N7, Yam 0.2.5; docs/spec/computer-control/release-0.2.5.md §1).
 *
 * The install with the home folder, the login shell and the file system faked:
 * a fresh install, the PATH line added once, a file Yam did not write left
 * alone, another yam first on the PATH said with `~`, the .deb's own command
 * found, and nothing said carrying the home folder's path.
 */
import { describe, expect, it } from "vitest";
import { PATH_LINE, YAM_COMMAND_MARK, commandScript, homely, installYamCommand, loginFile, type YamCommandEffects } from "../src/main/yam-command.js";

const HOME = "/Users/person";
const BUNDLED = { node: "/Applications/Yam.app/Contents/Resources/yam/node", cli: "/Applications/Yam.app/Contents/Resources/yam/dist/bin.js" };

/** A small file system, and a login shell whose PATH is `path` (folders, in order). */
function world(options: { files?: Record<string, string>; path?: string[]; shell?: string; links?: Record<string, string>; platform?: NodeJS.Platform; home?: string } = {}) {
  const files = new Map(Object.entries(options.files ?? {}));
  const home = options.home ?? HOME;
  const pathNow = (): string[] => {
    const base = [...(options.path ?? ["/usr/bin", "/bin"])];
    const profile = files.get(`${home}/.zprofile`) ?? files.get(`${home}/.bash_profile`) ?? files.get(`${home}/.profile`) ?? "";
    return profile.includes(PATH_LINE) ? [`${home}/.local/bin`, ...base] : base;
  };
  let asked = 0;
  const fx: YamCommandEffects = {
    home,
    platform: options.platform ?? "darwin",
    shell: options.shell ?? "/bin/zsh",
    exists: (path) => files.has(path),
    read: (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    write: (path, text) => void files.set(path, text),
    append: (path, text) => void files.set(path, (files.get(path) ?? "") + text),
    mkdirp: () => undefined,
    realpath: (path) => options.links?.[path] ?? path,
    loginFinds: () => {
      asked += 1;
      for (const folder of pathNow()) if (files.has(`${folder}/yam`)) return `${folder}/yam`;
      return undefined;
    },
  };
  return { fx, files, asked: () => asked };
}

const noHome = (said: string): void => {
  expect(said).not.toMatch(/\/Users\/|\/home\//);
};

// A macOS and Linux install: ~/.local/bin and a login shell's profile, at POSIX paths, joined by this system's separator.
describe.skipIf(process.platform === "win32")("Install the yam command (N7)", () => {
  it("writes ~/.local/bin/yam, which runs the bundled CLI, when that folder is already on the PATH", () => {
    const { fx, files } = world({ path: [`${HOME}/.local/bin`, "/usr/bin"] });
    const done = installYamCommand(BUNDLED, fx);
    expect(done.installed).toBe(true);
    expect(done.said).toBe("Installed the yam command in ~/.local/bin. Open a new terminal window, then run yam ui.");
    const script = files.get(`${HOME}/.local/bin/yam`)!;
    expect(script.split("\n")[0]).toBe("#!/bin/sh");
    expect(script).toContain(YAM_COMMAND_MARK);
    expect(script).toContain(`exec '${BUNDLED.node}' '${BUNDLED.cli}' "$@"`);
    expect(files.has(`${HOME}/.zprofile`)).toBe(false);
    noHome(done.said);
  });

  it("adds ~/.local/bin to ~/.zprofile when the login shell does not look there, and only once", () => {
    const { fx, files } = world({ files: { [`${HOME}/.zprofile`]: "eval \"$(/opt/homebrew/bin/brew shellenv)\"" } });
    const done = installYamCommand(BUNDLED, fx);
    expect(done.installed).toBe(true);
    expect(done.said).toBe("Installed the yam command in ~/.local/bin, and added that folder to your PATH in ~/.zprofile. Open a new terminal window, then run yam ui.");
    const profile = files.get(`${HOME}/.zprofile`)!;
    expect(profile.startsWith('eval "$(/opt/homebrew/bin/brew shellenv)"\n')).toBe(true);
    expect(profile.split(PATH_LINE).length).toBe(2);
    const again = installYamCommand(BUNDLED, fx);
    expect(again.installed).toBe(true);
    expect(again.said).toContain("already installed");
    expect(files.get(`${HOME}/.zprofile`)!.split(PATH_LINE).length).toBe(2);
    noHome(done.said);
  });

  it("replaces its own script when this Yam has moved", () => {
    const old = commandScript("/Users/person/Downloads/Yam.app/Contents/Resources/yam/node", "/Users/person/Downloads/Yam.app/Contents/Resources/yam/dist/bin.js");
    const { fx, files } = world({ path: [`${HOME}/.local/bin`, "/usr/bin"], files: { [`${HOME}/.local/bin/yam`]: old } });
    expect(installYamCommand(BUNDLED, fx).installed).toBe(true);
    expect(files.get(`${HOME}/.local/bin/yam`)).toContain(BUNDLED.cli);
  });

  it("leaves a yam in ~/.local/bin that Yam did not write", () => {
    const theirs = "#!/usr/bin/env node\n// npm's\n";
    const { fx, files } = world({ path: ["/usr/bin"], files: { [`${HOME}/.local/bin/yam`]: theirs } });
    const done = installYamCommand(BUNDLED, fx);
    expect(done.installed).toBe(false);
    expect(done.said).toBe("There is already a yam in ~/.local/bin that Yam did not write, so Yam left it. Remove it yourself if it is an old one, then press Install the yam command again.");
    expect(files.get(`${HOME}/.local/bin/yam`)).toBe(theirs);
    noHome(done.said);
  });

  it("says another yam first on the PATH, such as npm's, and removes nothing", () => {
    const npm = "#!/usr/bin/env node\nimport '@svatah/yam'\n";
    const { fx, files } = world({ path: ["/opt/homebrew/bin", `${HOME}/.local/bin`, "/usr/bin"], files: { "/opt/homebrew/bin/yam": npm } });
    const done = installYamCommand(BUNDLED, fx);
    expect(done.installed).toBe(false);
    expect(done.said).toContain("Another yam comes first on your PATH, in /opt/homebrew/bin");
    expect(done.said).toContain("npm uninstall -g @svatah/yam");
    expect(files.get("/opt/homebrew/bin/yam")).toBe(npm);
    // And one in the home folder is named with `~`.
    const home = world({ path: [`${HOME}/.npm-global/bin`, `${HOME}/.local/bin`], files: { [`${HOME}/.npm-global/bin/yam`]: npm } });
    const said = installYamCommand(BUNDLED, home.fx).said;
    expect(said).toContain("in ~/.npm-global/bin,");
    noHome(said);
  });

  it("finds the .deb's own command and writes nothing", () => {
    const deb = { node: "/usr/lib/yam/resources/yam/node", cli: "/usr/lib/yam/resources/yam/dist/bin.js" };
    const { fx, files } = world({
      platform: "linux",
      shell: "/bin/bash",
      home: "/home/person",
      path: ["/usr/bin"],
      files: { "/usr/bin/yam": "", "/usr/lib/yam/yam-command": "#!/bin/sh\n" },
      links: { "/usr/bin/yam": "/usr/lib/yam/yam-command" },
    });
    const done = installYamCommand(deb, fx);
    expect(done.installed).toBe(true);
    expect(done.said).toContain("already installed");
    expect([...files.keys()].some((one) => one.startsWith("/home/person/.local"))).toBe(false);
  });

  it("says the line to add for a shell it does not know", () => {
    const { fx } = world({ shell: "/opt/homebrew/bin/fish", path: ["/usr/bin"] });
    const done = installYamCommand(BUNDLED, fx);
    expect(done.installed).toBe(false);
    expect(done.copy).toBe(PATH_LINE);
    noHome(done.said);
  });

  it("says a development build has nothing to install", () => {
    const { fx } = world();
    expect(installYamCommand(undefined, fx)).toEqual({ installed: false, said: expect.stringContaining("development build") });
  });

  it("names each shell's login file, and the home folder as ~", () => {
    expect(loginFile("/bin/zsh", HOME, "darwin")).toBe(`${HOME}/.zprofile`);
    expect(loginFile("/bin/bash", HOME, "darwin")).toBe(`${HOME}/.bash_profile`);
    expect(loginFile("/bin/bash", "/home/p", "linux")).toBe("/home/p/.profile");
    expect(loginFile(undefined, HOME, "darwin")).toBe(`${HOME}/.zprofile`);
    expect(loginFile("/usr/bin/fish", HOME, "darwin")).toBeUndefined();
    expect(homely(`${HOME}/.local/bin`, HOME)).toBe("~/.local/bin");
    expect(homely("/opt/homebrew/bin", HOME)).toBe("/opt/homebrew/bin");
  });
});

/**
 * BN-1 (2026-12-23). On macOS the Node inside Yam.app starts only for Yam.app,
 * so the command a terminal runs names the Node Yam keeps outside the app, and
 * says what to do when that one is missing. A command written before this
 * names the app's own Node: it carries Yam's mark and this Yam's CLI, and it
 * is not this Yam's command any more, because macOS kills it at start.
 */
describe.skipIf(process.platform === "win32")("the yam command on macOS runs the Node kept outside the app (BN-1)", () => {
  const SECOND = `${HOME}/Library/Application Support/Yam/runtime/node`;
  const OUTSIDE = { node: SECOND, cli: BUNDLED.cli, outside: true };

  it("writes a script that runs the second Node and says \"Open Yam once\" when it is missing", () => {
    const { fx, files } = world({ path: [`${HOME}/.local/bin`, "/usr/bin"] });
    expect(installYamCommand(OUTSIDE, fx).installed).toBe(true);
    const script = files.get(`${HOME}/.local/bin/yam`)!;
    expect(script).toBe(commandScript(SECOND, BUNDLED.cli, true));
    expect(script).toContain("Open Yam once");
    expect(script).toContain(`exec '${SECOND}' '${BUNDLED.cli}' "$@"`);
    expect(script).not.toContain(BUNDLED.node);
  });

  it("replaces a command an earlier Yam wrote, which names the app's own Node, where it used to say it was already installed", () => {
    const old = commandScript(BUNDLED.node, BUNDLED.cli);
    const { fx, files } = world({ path: [`${HOME}/.local/bin`, "/usr/bin"], files: { [`${HOME}/.local/bin/yam`]: old } });
    const done = installYamCommand(OUTSIDE, fx);
    expect(done.installed).toBe(true);
    expect(done.said).toBe("Installed the yam command in ~/.local/bin. Open a new terminal window, then run yam ui.");
    expect(files.get(`${HOME}/.local/bin/yam`)).toBe(commandScript(SECOND, BUNDLED.cli, true));
  });

  it("says it is already installed once the command is the one this Yam writes", () => {
    const { fx, files } = world({ path: [`${HOME}/.local/bin`, "/usr/bin"], files: { [`${HOME}/.local/bin/yam`]: commandScript(SECOND, BUNDLED.cli, true) } });
    const before = files.get(`${HOME}/.local/bin/yam`);
    expect(installYamCommand(OUTSIDE, fx).said).toMatch(/already installed/);
    expect(files.get(`${HOME}/.local/bin/yam`)).toBe(before);
  });
});
