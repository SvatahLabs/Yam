/**
 * The driver knows GNOME's desktop by the script `gjs` runs (YB-35; the
 * owner, 2026-11-26, option A; release-0.2.2.md §1.1).
 *
 * Under a handover on Ubuntu 24.04.5 GNOME (X11), every screenshot was masked
 * whole: the desktop is the Desktop Icons extension's full-screen window,
 * `gjs-console` by its executable and `gjs` by its process name, which the
 * handover's shell names did not name and `*` does not cover. The owner now
 * has the name `desktop icons` too, by the script it runs, and only by that
 * script: in the TypeScript guard (`namesOf`, `matches`, the mask) and in the
 * X11 helper's Python (`script_of`, `names_of`, `matches`), run here in
 * python3 as the helper has them, under a stand-in for /proc.
 *
 * Shown failing on b9dfa979: `namesOf` gave the desktop no `desktop icons`,
 * the mask withheld the desktop whole under the handover's names, and the
 * helper has no `script_of`.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { GuardSet } from "../src/scope.js";
import { maskImage } from "../src/mask.js";
import { matches, namesOf } from "../src/scope.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";
import { findPython } from "../src/drivers/x11.js";
import type { ProcessIdentity, WindowInfo } from "../src/types.js";

const DING_SCRIPT = "/usr/share/gnome-shell/extensions/ding@rastersoft.com/app/ding.js";
const DING: ProcessIdentity = { pid: 400, start: "t400", executable: "/usr/bin/gjs-console", name: "gjs", script: DING_SCRIPT };
const OTHER_GJS: ProcessIdentity = { pid: 500, start: "t500", executable: "/usr/bin/gjs-console", name: "gjs", script: "/home/person/tools/ding.js" };
const GEDIT: ProcessIdentity = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit" };
/** What `*` never covers, as the decision point hands it: the floor's names, and `gjs-console` by its identity on the guest. */
const SENSITIVE = { names: ["xterm", "gnome-shell", "desktop icons"], executables: ["/usr/bin/gjs-console"] };
/** A handover's view: `*`, and the shell's names by name (YB-31), now with the desktop's. */
const HANDED = { all: true, names: ["gnome-shell", "desktop icons"] };

describe("the owner's names, in the TypeScript guard (YB-35)", () => {
  it("gives the desktop the name `desktop icons` beside its executable's and its process's", () => {
    expect(namesOf(DING)).toEqual(["gjs-console", "gjs", "desktop icons"]);
  });

  it("gives that name for that script alone, run by gjs alone, by its absolute path", () => {
    expect(namesOf(OTHER_GJS)).toEqual(["gjs-console", "gjs"]);
    expect(namesOf({ ...DING, script: "app/ding.js" })).toEqual(["gjs-console", "gjs"]);
    expect(namesOf({ ...DING, executable: "/usr/bin/python3", name: "python3" })).toEqual(["python3", "python3"]);
  });

  it("lets a handover's name reach the desktop, while `*` reaches neither it nor another gjs script", () => {
    expect(matches(DING, HANDED, SENSITIVE)).toBe(true);
    expect(matches(OTHER_GJS, HANDED, SENSITIVE)).toBe(false);
    expect(matches(DING, { all: true }, SENSITIVE)).toBe(false);
    // Without the executable judged by identity, the desktop's own name keeps `*` off it.
    expect(matches(DING, { all: true }, { names: SENSITIVE.names })).toBe(false);
  });

  it("shows the desktop through a screenshot's mask under the handover's names, and still masks another gjs script's window", () => {
    const width = 40;
    const height = 20;
    const image = { width, height, data: new Uint8Array(width * height * 4).fill(200) };
    const window = (id: string, owner: ProcessIdentity, x: number, w: number): WindowInfo => ({ id, owner, bounds: { x, y: 0, width: w, height }, overrideRedirect: false, opaque: true, visible: true });
    // The desktop under everything, full screen; gedit and another gjs script's window over its right half.
    const windows = [window("0x1", DING, 0, width), window("0x2", GEDIT, 20, 10), window("0x3", OTHER_GJS, 30, 10)];
    const guard: Pick<GuardSet, "view" | "excluded" | "sensitive"> = { view: { ...HANDED, names: [...HANDED.names, "gedit"] }, excluded: {}, sensitive: SENSITIVE };
    const masked = maskImage(image, { x: 0, y: 0 }, windows, guard);
    // The desktop's 20 columns and gedit's 10 are shown; the other script's 10 are not.
    expect(masked.revealed).toBe(30 * height);
    expect(masked.masked.map((one) => one.box)).toEqual([{ x: 30, y: 0, width: 10, height }]);
  });
});

/** One top-level definition of the X11 helper, as it is in the program: from its first line to the next top-level one. */
function definition(head: string): string {
  const from = X11_HELPER.indexOf(`\n${head}`);
  if (from < 0) throw new Error(`the helper has no ${head}`);
  const rest = X11_HELPER.slice(from + 1);
  const end = /\n(?=[A-Za-z_#@])/.exec(rest.slice(1));
  return end === null ? rest : rest.slice(0, end.index + 1);
}

/** Runs the helper's own definitions in python3 with /proc read from `proc`, and prints what `body` gives as JSON. */
function helper(proc: Record<number, { cmdline: string[]; cwd?: string }>, body: string): unknown {
  const python = findPython();
  if (python === undefined) throw new Error("python3 is needed for the X11 helper's case");
  const program = String.raw`
import io, json, os, builtins
PROC = json.loads(${JSON.stringify(JSON.stringify(proc))})
_open, _readlink = builtins.open, os.readlink
def open(path, mode="r", *rest, **named):
    parts = path.split("/")
    if path.startswith("/proc/") and parts[3] == "cmdline":
        one = PROC.get(parts[2])
        if one is None:
            raise OSError("no such process")
        return io.BytesIO("\0".join(one["cmdline"]).encode() + b"\0")
    return _open(path, mode, *rest, **named)
def readlink(path):
    parts = path.split("/")
    if path.startswith("/proc/") and parts[3] == "cwd" and PROC.get(parts[2], {}).get("cwd"):
        return PROC[parts[2]]["cwd"]
    if path.startswith("/proc/"):
        raise OSError("no such process")
    return _readlink(path)
os.readlink = readlink
${definition("LINUX_SCRIPT_NAMES = ")}
${definition("SCRIPT_INTERPRETERS = ")}
${definition("GJS_VALUED = ")}
${definition("GJS_COMMAND = ")}
${definition("def script_of")}
${definition("def script_name")}
${definition("def names_of")}
${definition("def named")}
${definition("def matches")}
print(json.dumps(${body}))
`;
  const out = spawnSync(python, ["-c", program], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(out.stderr);
  return JSON.parse(out.stdout) as unknown;
}

// The X11 helper is a Linux program, run here by a python3 at a POSIX path: there is none on Windows.
describe.skipIf(process.platform === "win32")("the owner's names, in the X11 helper (YB-35)", () => {
  it("reads the script gjs runs from its command line: past options and their values, made absolute against its folder, and none for a command", () => {
    const proc = {
      // As Ubuntu 24.04 starts the extension.
      1: { cmdline: ["gjs", DING_SCRIPT, "-E", "-P", "/usr/share/gnome-shell/extensions/ding@rastersoft.com"] },
      2: { cmdline: ["/usr/bin/gjs-console", "-m", "-I", "/opt/lib", DING_SCRIPT] },
      3: { cmdline: ["gjs", "app/ding.js"], cwd: "/usr/share/gnome-shell/extensions/ding@rastersoft.com" },
      4: { cmdline: ["gjs", "-c", "print(1)"] },
      5: { cmdline: ["gjs", "/home/person/../person/x.js"] },
      6: { cmdline: ["gjs"] },
    };
    expect(helper(proc, "[script_of(pid) for pid in (1, 2, 3, 4, 5, 6, 7)]")).toEqual([DING_SCRIPT, DING_SCRIPT, DING_SCRIPT, null, "/home/person/x.js", null, null]);
  });

  it("names the desktop `desktop icons` by that script, run by gjs, and no other", () => {
    const owners = [DING, OTHER_GJS, { ...DING, executable: "/usr/bin/xterm", name: "xterm" }, { ...DING, script: "app/ding.js" }];
    expect(helper({}, `[names_of(one) for one in ${JSON.stringify(owners)}]`)).toEqual([["gjs-console", "gjs", "desktop icons"], ["gjs-console", "gjs"], ["xterm", "xterm"], ["gjs-console", "gjs"]]);
  });

  it("lets a handover's name reach the desktop, while `*` reaches neither it nor another gjs script", () => {
    const sensitive = { names: ["gjs-console", "desktop icons"] };
    const body = `[matches(${JSON.stringify(DING)}, ${JSON.stringify(HANDED)}, ${JSON.stringify(sensitive)}), matches(${JSON.stringify(OTHER_GJS)}, ${JSON.stringify(HANDED)}, ${JSON.stringify(sensitive)}), matches(${JSON.stringify(DING)}, {"all": True}, ${JSON.stringify(sensitive)})]`;
    expect(helper({}, body.replace(/true/g, "True"))).toEqual([true, false, false]);
  });
});
