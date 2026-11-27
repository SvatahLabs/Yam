/**
 * The Linux package's `yam` is the command line (N7, Yam 0.2.5;
 * docs/spec/computer-control/release-0.2.5.md §1).
 *
 * The script forge writes beside the executable, run under `sh` with a fake
 * app and a fake `node`: with arguments it is the CLI, alone on a desktop it
 * opens the app, alone without one it is the CLI again. And the .deb links
 * /usr/bin/yam to it, while the desktop entry names the app.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LINUX_COMMAND, linuxYamCommand } from "../build/yam-command.js";

const root = realpathSync(mkdtempSync(join(tmpdir(), "yam-linux-command-")));
const lib = join(root, "usr", "lib", "yam");
const bin = join(root, "usr", "bin");
mkdirSync(join(lib, "resources", "yam", "dist"), { recursive: true });
mkdirSync(bin, { recursive: true });
const opened = join(root, "opened");
// The app: leaves a mark that it ran, with its arguments.
writeFileSync(join(lib, "Yam"), `#!/bin/sh\necho "app $*" > '${opened}'\n`, { mode: 0o755 });
// The bundled node: says what it was given.
writeFileSync(join(lib, "resources", "yam", "node"), `#!/bin/sh\necho "node $*"\n`, { mode: 0o755 });
writeFileSync(join(lib, "resources", "yam", "dist", "bin.js"), "", "utf8");
writeFileSync(join(lib, LINUX_COMMAND), linuxYamCommand("Yam"), { mode: 0o755 });
chmodSync(join(lib, LINUX_COMMAND), 0o755);
// As the .deb lays it out: /usr/bin/yam → ../lib/yam/yam-command.
symlinkSync(join("..", "lib", "yam", LINUX_COMMAND), join(bin, "yam"));

afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = (args: string[], env: Record<string, string>): { status: number | null; stdout: string } => {
  const ran = spawnSync("/bin/sh", [join(bin, "yam"), ...args], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", ...env } });
  return { status: ran.status, stdout: ran.stdout.trim() };
};

const readlinkF = spawnSync("/bin/sh", ["-c", "readlink -f /"], { encoding: "utf8" }).status === 0;

describe("the .deb's yam (N7)", () => {
  it.skipIf(!readlinkF)("is the bundled command line when given a command, desktop or not", () => {
    const done = run(["access", "watch"], { DISPLAY: ":0" });
    expect(done.status).toBe(0);
    expect(done.stdout).toBe(`node ${join(lib, "resources", "yam", "dist", "bin.js")} access watch`);
    expect(existsSync(opened)).toBe(false);
  });

  it.skipIf(!readlinkF)("opens the app when run alone on a desktop, and returns at once", async () => {
    const done = run([], { WAYLAND_DISPLAY: "wayland-0" });
    expect(done.status).toBe(0);
    expect(done.stdout).toBe("Opening Yam.");
    for (let tries = 0; tries < 50 && !existsSync(opened); tries += 1) await new Promise((wait) => setTimeout(wait, 50));
    expect(readFileSync(opened, "utf8").trim()).toBe("app");
    rmSync(opened);
  });

  it.skipIf(!readlinkF)("is the command line, which says its help, when run alone with no desktop (ssh)", () => {
    const done = run([], {});
    expect(done.stdout).toBe(`node ${join(lib, "resources", "yam", "dist", "bin.js")}`);
    expect(existsSync(opened)).toBe(false);
  });

  it("is what the .deb links from /usr/bin, and the desktop entry still names the app", () => {
    const config = readFileSync(new URL("../forge.config.ts", import.meta.url), "utf8");
    const deb = config.slice(config.indexOf("new MakerDeb("), config.indexOf("new MakerDeb(") + 3_000);
    expect(deb).toMatch(/\n\s+bin: LINUX_COMMAND,/);
    expect(deb).toContain("...({ appExecutable: packaged } as object),");
    expect(config).toContain("writeFileSync(script, linuxYamCommand(packaged), { mode: 0o755 });");
    const entry = readFileSync(new URL("../build/linux.desktop.ejs", import.meta.url), "utf8");
    expect(entry).toContain("Exec=/usr/lib/<%= name %>/<%= appExecutable %> %U");
    expect(entry).not.toMatch(/Exec=<%= name %>/);
  });
});
