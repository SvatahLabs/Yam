/**
 * "Install the yam command" (N7, Yam 0.2.5; docs/spec/computer-control/release-0.2.5.md §1).
 *
 * The owner, 2026-11-27: Access → Set up offers it beside "Connect Claude
 * Code". Nothing put `yam` on a Mac's PATH, and on Linux `/usr/bin/yam` was the
 * app, so `yam ui` and `yam access watch` brought the window to the front and
 * exited. The guest rig defined a shell function instead.
 *
 * It writes `~/.local/bin/yam`, a short script that runs the CLI bundled in this
 * Yam by its path, on the Node Yam keeps outside the app on macOS (BN-1) and the
 * bundled one elsewhere — no administrator password, and the place other installers
 * use — then asks the person's login shell which `yam` a new terminal finds.
 * When `~/.local/bin` is not on that PATH it adds one marked line to the
 * shell's login file. Another `yam` first on the PATH (npm's `@svatah/yam`) is
 * said, never removed. Nothing said carries the home folder's path: it is `~`.
 *
 * Every effect is injected, so the test runs it with the file system and the
 * shell faked.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { YAM_COMMAND_MARK, commandScript } from "@svatah/yam-service/outside";

/*
 * The script and its mark are the service package's (`@svatah/yam-service/outside`),
 * because `yam setup refresh` writes the same script after an update (BN-1).
 */
export { YAM_COMMAND_MARK, commandScript };

/** The line added to a login file, after its own comment line. */
export const PATH_LINE = 'export PATH="$HOME/.local/bin:$PATH"';
const PATH_COMMENT = "# Added by Yam's \"Install the yam command\", so a terminal finds yam.";

export interface Installed {
  /** True when a new terminal runs this Yam's command. */
  readonly installed: boolean;
  /** What to tell the person. */
  readonly said: string;
  /** A line to copy, when the person must do it themselves. */
  readonly copy?: string;
}

export interface YamCommandEffects {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** The person's login shell, `$SHELL`. */
  readonly shell: string | undefined;
  readonly exists: (path: string) => boolean;
  readonly read: (path: string) => string;
  readonly write: (path: string, text: string) => void;
  readonly append: (path: string, text: string) => void;
  readonly mkdirp: (path: string) => void;
  readonly realpath: (path: string) => string;
  /** `command -v yam` in a login shell: the path, or `undefined` when none is found. */
  readonly loginFinds: () => string | undefined;
}

/** A path as a person reads it: the home folder is `~`. */
export function homely(path: string, home: string): string {
  return path === home ? "~" : path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

/** The login file a shell reads, or `undefined` for one this does not know. */
export function loginFile(shell: string | undefined, home: string, platform: NodeJS.Platform): string | undefined {
  const name = basename(shell ?? (platform === "darwin" ? "/bin/zsh" : "/bin/bash"));
  if (name === "zsh") return join(home, ".zprofile");
  if (name === "bash") return join(home, platform === "darwin" ? ".bash_profile" : ".profile");
  if (name === "sh" || name === "dash") return join(home, ".profile");
  return undefined;
}

const ANOTHER = (where: string): string =>
  `Another yam comes first on your PATH, in ${where}, so a new terminal runs that one and not this Yam's.` +
  " If it is npm's (@svatah/yam), npm uninstall -g @svatah/yam removes it. Yam removed nothing.";

/**
 * Install or confirm the command. `node` and `cli` are the runtime the command
 * runs and the bundled CLI; `undefined` when this Yam has none (a development
 * build). On macOS `node` is the Node Yam keeps outside the app and `outside`
 * is true (BN-1): the one inside Yam.app starts only for Yam.app, so a command
 * that names it, as every one written before 0.2.15 does, is not this Yam's
 * command any more and is written again.
 */
export function installYamCommand(bundled: { readonly node: string; readonly cli: string; readonly outside?: boolean } | undefined, fx: YamCommandEffects): Installed {
  const ours = (found: string | undefined): boolean => {
    if (found === undefined) return false;
    try {
      const real = fx.realpath(found);
      // This Yam's own package command (the .deb's /usr/bin/yam → /usr/lib/yam/yam-command), or the script written here.
      if (bundled !== undefined && real === join(dirname(dirname(dirname(dirname(bundled.cli)))), "yam-command")) return true;
      const text = fx.read(real);
      return text.includes(YAM_COMMAND_MARK) && (bundled === undefined || (text.includes(bundled.cli) && text.includes(bundled.node)));
    } catch {
      return false;
    }
  };
  const before = fx.loginFinds();
  if (ours(before)) {
    return { installed: true, said: "The yam command is already installed: a new terminal runs this Yam's. Open a new terminal window, then run yam ui." };
  }
  if (bundled === undefined) {
    return { installed: false, said: "This Yam has no command line of its own to install: it is a development build. Use the workspace's yam instead." };
  }
  const bin = join(fx.home, ".local", "bin");
  const target = join(bin, "yam");
  if (fx.exists(target)) {
    let theirs = true;
    try {
      theirs = !fx.read(target).includes(YAM_COMMAND_MARK);
    } catch {
      theirs = true;
    }
    if (theirs) {
      return {
        installed: false,
        said: `There is already a yam in ${homely(bin, fx.home)} that Yam did not write, so Yam left it. Remove it yourself if it is an old one, then press Install the yam command again.`,
      };
    }
  }
  try {
    fx.mkdirp(bin);
    fx.write(target, commandScript(bundled.node, bundled.cli, bundled.outside === true));
  } catch (error) {
    return { installed: false, said: `Yam could not write the yam command in ${homely(bin, fx.home)}: ${error instanceof Error ? error.message : String(error)}` };
  }
  const found = fx.loginFinds();
  if (ours(found)) return { installed: true, said: `Installed the yam command in ${homely(bin, fx.home)}. Open a new terminal window, then run yam ui.` };
  if (found !== undefined) return { installed: false, said: ANOTHER(homely(dirname(found), fx.home)) };
  // Not on the login PATH: one marked line in the shell's login file, once.
  const file = loginFile(fx.shell, fx.home, fx.platform);
  if (file === undefined) {
    return {
      installed: false,
      said: `Installed the yam command in ${homely(bin, fx.home)}, but your shell does not look there. Add this line to your shell's login file, then open a new terminal window:`,
      copy: PATH_LINE,
    };
  }
  try {
    const had = fx.exists(file) ? fx.read(file) : "";
    if (!had.includes(PATH_LINE)) fx.append(file, `${had === "" || had.endsWith("\n") ? "" : "\n"}\n${PATH_COMMENT}\n${PATH_LINE}\n`);
  } catch (error) {
    return {
      installed: false,
      said: `Installed the yam command in ${homely(bin, fx.home)}, but Yam could not add it to ${homely(file, fx.home)} (${error instanceof Error ? error.message : String(error)}). Add this line there yourself:`,
      copy: PATH_LINE,
    };
  }
  const after = fx.loginFinds();
  if (ours(after)) {
    return { installed: true, said: `Installed the yam command in ${homely(bin, fx.home)}, and added that folder to your PATH in ${homely(file, fx.home)}. Open a new terminal window, then run yam ui.` };
  }
  if (after !== undefined) return { installed: false, said: ANOTHER(homely(dirname(after), fx.home)) };
  return {
    installed: false,
    said: `Installed the yam command in ${homely(bin, fx.home)} and added that folder to ${homely(file, fx.home)}, but your login shell still does not find it. Add this line to your shell's login file yourself:`,
    copy: PATH_LINE,
  };
}

/** `command -v yam` in the person's login shell, at most ten seconds. */
export function loginShellFinds(shell: string | undefined, platform: NodeJS.Platform): string | undefined {
  const program = shell !== undefined && shell !== "" ? shell : platform === "darwin" ? "/bin/zsh" : "/bin/sh";
  // Login and interactive, as a new terminal window is: a PATH set in ~/.zshrc counts.
  const ran = spawnSync(program, ["-l", "-i", "-c", "command -v yam"], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"], env: { HOME: homedir(), USER: process.env["USER"] ?? "", SHELL: program, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
  if (ran.status !== 0) return undefined;
  const line = (ran.stdout ?? "").trim().split("\n").pop()?.trim() ?? "";
  return line.startsWith("/") ? line : undefined;
}

/** The real effects. */
export function realEffects(): YamCommandEffects {
  const shell = process.env["SHELL"];
  return {
    home: homedir(),
    platform: process.platform,
    shell,
    exists: existsSync,
    read: (path) => readFileSync(path, "utf8"),
    write: (path, text) => {
      writeFileSync(path, text, { mode: 0o755 });
      chmodSync(path, 0o755);
    },
    append: (path, text) => appendFileSync(path, text),
    mkdirp: (path) => mkdirSync(path, { recursive: true }),
    realpath: realpathSync,
    loginFinds: () => loginShellFinds(shell, process.platform),
  };
}
