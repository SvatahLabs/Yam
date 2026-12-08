/**
 * The sensitive set by identity on Windows (design §10.2, T4; W5-45; W3B-112,
 * the owner's answer of 2026-10-18).
 *
 * On Linux and macOS an application is also in the sensitive set by what the
 * files the system keeps say it is — a desktop entry, a bundle's
 * `Info.plist`, a copy's contents — never by what a window says of itself. On
 * Windows nothing of that was read: a renamed copy of `cmd.exe` was an
 * ordinary application, which `*` covers. Windows' `Info.plist` is the
 * executable's version resource (`VS_VERSIONINFO`): `OriginalFilename`, which
 * Microsoft documents as the name a renamed file was built under, and
 * `InternalName`. Anyone can write one; identity only adds to the set, so a
 * forged one only makes its own program need a grant that names it.
 *
 * Every executable here is a minimal Windows executable written by the test —
 * DOS header, PE headers, one `.rsrc` section — in a temporary directory, and
 * the platform is chosen, so this runs on any host and asks Windows nothing.
 */
import { afterAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowsApplication, type Grant, type Principal } from "@svatah/yam-contract";
import type { InputPlan } from "@svatah/yam-surface";
import { IdentityClassifier, parseVersionInfo, readVersionNames, versionCategory, windowsSystemFolders } from "../src/classify.js";
import { WINDOWS_RUNNING_QUERY, parseWindowsExecutables } from "../src/process-table.js";
import { YamIdentity, guardFor, judgeApplications, type GuardContext } from "../src/index.js";

const root = mkdtempSync(join(tmpdir(), "yam-classify-windows-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const utf16 = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");
const pad4 = (bytes: Buffer): Buffer => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);

/** One block of a version resource: its length, its value's length and type, its key, then its value and its children, each on a 32-bit boundary. */
function versionBlock(key: string, value: Buffer | string | undefined, children: Buffer[] = []): Buffer {
  const text = typeof value === "string";
  const valueBytes = value === undefined ? Buffer.alloc(0) : typeof value === "string" ? utf16(value) : value;
  const head = Buffer.alloc(6);
  head.writeUInt16LE(typeof value === "string" ? value.length + 1 : valueBytes.length, 2);
  head.writeUInt16LE(text || value === undefined ? 1 : 0, 4);
  let body = Buffer.concat([pad4(Buffer.concat([head, utf16(key)])), valueBytes]);
  for (const child of children) body = Buffer.concat([pad4(body), child]);
  body.writeUInt16LE(body.length, 0);
  return body;
}

/** A `VS_VERSIONINFO` as a resource compiler writes one: the fixed part, one string table, and the translation. */
function versionInfo(strings: Record<string, string>, table = "040904b0"): Buffer {
  const fixed = Buffer.alloc(52);
  fixed.writeUInt32LE(0xfeef04bd, 0);
  fixed.writeUInt32LE(0x00010000, 4);
  return versionBlock("VS_VERSION_INFO", fixed, [
    versionBlock(
      "StringFileInfo",
      undefined,
      [versionBlock(table, undefined, Object.entries(strings).map(([key, value]) => versionBlock(key, value)))],
    ),
    versionBlock("VarFileInfo", undefined, [versionBlock("Translation", Buffer.from([0x09, 0x04, 0xb0, 0x04]))]),
  ]);
}

/**
 * A Windows executable as far as its resources: the DOS header, PE32+ (or
 * PE32) headers, one `.rsrc` section holding an icon directory and, when
 * given, RT_VERSION → 1 → 0x409 → the version resource; then a tag, so that
 * two files are two programs.
 */
function portableExecutable(version: Buffer | undefined, tag: string, pe32 = false): Buffer {
  const RVA = 0x1000;
  const RAW = 0x400;
  const SUB = 0x80000000;
  const directory = (entries: Array<[number, number]>): Buffer => {
    const out = Buffer.alloc(16 + 8 * entries.length);
    out.writeUInt16LE(entries.length, 14);
    entries.forEach(([id, to], index) => {
      out.writeUInt32LE(id, 16 + 8 * index);
      out.writeUInt32LE(to >>> 0, 20 + 8 * index);
    });
    return out;
  };
  // The root (an icon type, then RT_VERSION), the icons' empty directory, the name's, the language's, the data entry, the data.
  const parts =
    version === undefined
      ? [directory([[3, (SUB | 24) >>> 0]]), directory([])]
      : [directory([[3, (SUB | 32) >>> 0], [16, (SUB | 48) >>> 0]]), directory([]), directory([[1, (SUB | 72) >>> 0]]), directory([[0x409, 96]]), Buffer.alloc(16), version];
  if (version !== undefined) {
    parts[4]!.writeUInt32LE(RVA + 112, 0);
    parts[4]!.writeUInt32LE(version.length, 4);
  }
  const rsrc = Buffer.concat(parts);
  const raw = Buffer.concat([rsrc, Buffer.alloc((0x200 - (rsrc.length % 0x200)) % 0x200)]);
  const headers = Buffer.alloc(RAW);
  const pe = 0x80;
  const optionalSize = pe32 ? 224 : 240;
  headers.write("MZ", 0, "latin1");
  headers.writeUInt32LE(pe, 0x3c);
  headers.write("PE\0\0", pe, "latin1");
  headers.writeUInt16LE(0xaa64, pe + 4);
  headers.writeUInt16LE(1, pe + 6);
  headers.writeUInt16LE(optionalSize, pe + 20);
  headers.writeUInt16LE(0x22, pe + 22);
  const optional = pe + 24;
  headers.writeUInt16LE(pe32 ? 0x10b : 0x20b, optional);
  const directories = optional + (pe32 ? 96 : 112);
  headers.writeUInt32LE(16, directories - 4);
  headers.writeUInt32LE(RVA, directories + 16);
  headers.writeUInt32LE(rsrc.length, directories + 20);
  const section = optional + optionalSize;
  headers.write(".rsrc", section, "latin1");
  headers.writeUInt32LE(rsrc.length, section + 8);
  headers.writeUInt32LE(RVA, section + 12);
  headers.writeUInt32LE(raw.length, section + 16);
  headers.writeUInt32LE(RAW, section + 20);
  return Buffer.concat([headers, raw, Buffer.from(`${tag}\n`.repeat(32))]);
}

const write = (path: string, bytes: Buffer): string => {
  writeFileSync(path, bytes);
  return path;
};

// What FileVersionInfo shows for System32's own: the original names, `.MUI` and all.
const CMD = { CompanyName: "Microsoft Corporation", FileDescription: "Windows Command Processor", InternalName: "cmd", OriginalFilename: "Cmd.Exe.MUI" };
const POWERSHELL = { CompanyName: "Microsoft Corporation", FileDescription: "Windows PowerShell", InternalName: "POWERSHELL", OriginalFilename: "PowerShell.EXE.MUI" };

const user = join(root, "Users", "me", "Downloads");
const system32 = join(root, "Windows", "System32");
mkdirSync(user, { recursive: true });
mkdirSync(system32, { recursive: true });

// Renamed copies that say what they were built as.
const notCmd = write(join(user, "notcmd.exe"), portableExecutable(versionInfo(CMD), "cmd"));
const notPowerShell = write(join(user, "helper.exe"), portableExecutable(versionInfo(POWERSHELL), "powershell", true));
const notPython = write(join(user, "tool.exe"), portableExecutable(versionInfo({ InternalName: "Python Console", OriginalFilename: "python.exe" }), "python"));
// The floor's cmd.exe where Windows keeps it, saying nothing of itself, and a byte-for-byte copy under another name.
write(join(system32, "cmd.exe"), portableExecutable(undefined, "the real cmd"));
const calc = join(user, "calc.exe");
copyFileSync(join(system32, "cmd.exe"), calc);
// The ask set by identity (Yam 0.2.13): a renamed KeePassXC that says what it was built as, and a copy of the floor's control.exe under another name.
const notVault = write(join(user, "vault.exe"), portableExecutable(versionInfo({ InternalName: "KeePassXC", OriginalFilename: "KeePassXC.exe" }), "keepassxc"));
write(join(system32, "control.exe"), portableExecutable(undefined, "the real control"));
const panel = join(user, "panel.exe");
copyFileSync(join(system32, "control.exe"), panel);
// An ordinary program that says so, a file that is no executable, and executables cut short or pointing past their end.
const notes = write(join(user, "notes.exe"), portableExecutable(versionInfo({ InternalName: "notes", OriginalFilename: "notes.exe" }), "notes"));
const text = write(join(user, "readme.exe"), Buffer.from("MZ is not enough\n".repeat(64)));
const whole = portableExecutable(versionInfo(CMD), "short");
const short = write(join(user, "short.exe"), whole.subarray(0, 0x400 + 100));
const wild = Buffer.from(whole);
wild.writeUInt32LE(0x7fff0000, 0x400 + 96);
const pastTheEnd = write(join(user, "wild.exe"), wild);

const windows = (): IdentityClassifier => new IdentityClassifier({ windowsDirs: [system32] });

describe("an executable's version resource, read by the broker from the file (W5-45)", () => {
  it("reads OriginalFilename and InternalName from every string table, and nothing else", () => {
    expect(parseVersionInfo(versionInfo(CMD))).toEqual(["cmd", "Cmd.Exe.MUI"]);
    expect(readVersionNames(notCmd)).toEqual(["cmd", "Cmd.Exe.MUI"]);
    // PE32 as well as PE32+.
    expect(readVersionNames(notPowerShell)).toEqual(["POWERSHELL", "PowerShell.EXE.MUI"]);
  });

  it("says nothing of a file that is no executable, has no version resource, or is cut short or points past its end", () => {
    expect(readVersionNames(text)).toBeUndefined();
    expect(readVersionNames(join(system32, "cmd.exe"))).toEqual([]);
    expect(readVersionNames(short)).toBeUndefined();
    expect(readVersionNames(pastTheEnd)).toBeUndefined();
    expect(readVersionNames(join(user, "missing.exe"))).toBeUndefined();
    expect(parseVersionInfo(Buffer.from("VS_VERSION_INFO"))).toEqual([]);
  });

  it("puts a name the floor lists, with Windows' .MUI off and .exe where it is left out, in the floor's category", () => {
    expect(versionCategory(["Cmd.Exe.MUI"])).toBe("terminals");
    expect(versionCategory(["cmd"])).toBe("terminals");
    expect(versionCategory(["POWERSHELL"])).toBe("terminals");
    expect(versionCategory(["msedge.exe"])).toBe("browsers");
    // A shell or an interpreter the floor does not list runs code.
    expect(versionCategory(["Python Console", "python.exe"])).toBe("runs code");
    expect(versionCategory(["python3.12"])).toBe("runs code");
    expect(versionCategory(["notes", "notes.exe"])).toBeUndefined();
    // Identity only adds to the sensitive set: a never-driven name is no category.
    expect(versionCategory(["consent.exe"])).toBeUndefined();
  });
});

describe("the sensitive set by identity on Windows (W5-45)", () => {
  it("calls a renamed copy of cmd.exe and of powershell.exe a terminal, though no row names either", () => {
    expect(windowsApplication({ executable: notCmd }).category).toBeUndefined();
    expect(windows().categoryOf({ executable: notCmd }, "win32")).toBe("terminals");
    expect(windows().categoryOf({ executable: notPowerShell }, "win32")).toBe("terminals");
    expect(windows().categoryOf({ executable: notPython }, "win32")).toBe("runs code");
  });

  it("knows a copy of the floor's cmd.exe where Windows keeps it by its contents, though it says nothing of itself", () => {
    expect(windowsApplication({ executable: calc }).category).toBeUndefined();
    expect(windows().categoryOf({ executable: calc }, "win32")).toBe("terminals");
  });

  it("leaves an ordinary program ordinary, and reads nothing on a share or that is not there", () => {
    const classifier = windows();
    expect(classifier.categoryOf({ executable: notes }, "win32")).toBeUndefined();
    expect(classifier.categoryOf({ executable: text }, "win32")).toBeUndefined();
    expect(classifier.categoryOf({ executable: short }, "win32")).toBeUndefined();
    expect(classifier.categoryOf({ executable: "\\\\server\\share\\notcmd.exe" }, "win32")).toBeUndefined();
    expect(classifier.categoryOf({ executable: "C:\\Users\\me\\Downloads\\gone.exe" }, "win32")).toBeUndefined();
  });

  it("looks for the floor's copies in Windows' own folders, from a SystemRoot that is a drive's folder", () => {
    expect(windowsSystemFolders({ SystemRoot: "C:\\Windows" })).toEqual([
      "C:\\Windows",
      "C:\\Windows\\System32",
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0",
      "C:\\Windows\\SysWOW64",
      "C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0",
    ]);
    expect(windowsSystemFolders({ SystemRoot: "Windows" })).toEqual([]);
    expect(windowsSystemFolders({ SystemRoot: "\\\\server\\share" })).toEqual([]);
    expect(windowsSystemFolders({})).toEqual([]);
  });
});

const agent: Principal = { id: "agent-1", kind: "agent", label: "an agent", transport: "stdio" };
const grantAll: Grant = {
  id: "g-all",
  principal: agent.id,
  permission: "screen.view",
  scope: ["*"],
  effect: "allow",
  lifetime: { kind: "always" },
  attendance: "attended",
  origin: "approval",
  createdBy: "person",
  createdAt: "2026-10-30T00:00:00Z",
};
const plan = (...executables: string[]): InputPlan => ({
  display: "primary",
  applications: executables.map((executable, index) => ({ pid: 700 + index, start: "t1", executable, name: executable.split("/").pop()!, ancestors: [`${String(700 + index)}@t1`] })),
  events: executables.map((_, index) => ({ index, type: "click", pointer: index, needs: [] })),
});
const context = (running: () => readonly string[], classify: GuardContext["classify"]): GuardContext => ({
  principal: agent,
  grants: [grantAll],
  personViewLive: true,
  display: "primary",
  now: Date.parse("2026-10-30T01:00:00Z"),
  yam: new YamIdentity(join(root, "state-guard"), running),
  except: [],
  platform: "win32",
  ...(classify === undefined ? {} : { classify }),
});

describe("the decision point and the guard set on Windows judge by identity, over the floor (W5-45)", () => {
  const classifier = windows();
  const classify = (owner: { readonly executable?: string }, platform: NodeJS.Platform) => classifier.categoryOf(owner, platform);

  it("asks about a renamed copy of cmd.exe by its own name, as a terminal", () => {
    const apps = judgeApplications(plan(notCmd, notes), new YamIdentity(join(root, "state"), () => []), [], "win32", classify);
    expect(apps[0]).toMatchObject({ name: "notcmd", sensitive: "terminals" });
    expect(apps[1]?.sensitive).toBeUndefined();
  });

  it("keeps `*` off a running renamed copy of a password manager or settings in the driver's guard set, by its path", () => {
    expect(classifier.categoryOf({ executable: notVault }, "win32")).toBe("credentials");
    expect(classifier.categoryOf({ executable: panel }, "win32")).toBe("system settings");
    const set = guardFor(context(() => [notVault, panel, notes], classify));
    expect(set.view.all).toBe(true);
    // Yam 0.2.13: the guard's sensitive list is the ask set (settings and passwords).
    expect(set.sensitive?.names).toContain("keepassxc.exe");
    expect(set.sensitive?.names).toContain("control.exe");
    expect(set.sensitive?.executables).toEqual(expect.arrayContaining([notVault, panel]));
    expect(set.sensitive?.executables).not.toContain(notes);
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` covers terminals, so cmd.exe and its renamed copies are not in the guard's sensitive set, though still judged terminals.
  it("lets `*` reach cmd.exe and a running renamed copy of it since 0.2.13", () => {
    const set = guardFor(context(() => [notCmd, calc, notes], classify));
    expect(set.view.all).toBe(true);
    expect(set.sensitive?.names ?? []).not.toContain("cmd.exe");
    expect(set.sensitive?.executables ?? []).not.toContain(notCmd);
    expect(set.sensitive?.executables ?? []).not.toContain(calc);
    expect(classifier.categoryOf({ executable: notCmd }, "win32")).toBe("terminals");
  });
});

describe("what runs on Windows, for the guard set (W5-45)", () => {
  it("asks Win32_Process for each process's executable, through Windows PowerShell", () => {
    expect(WINDOWS_RUNNING_QUERY).toContain("Get-CimInstance -ClassName Win32_Process -Property ExecutablePath");
    expect(WINDOWS_RUNNING_QUERY).toContain("$_.ExecutablePath");
    expect(WINDOWS_RUNNING_QUERY).not.toMatch(/pwsh|Invoke-Expression|iex /i);
  });

  it("keeps each full path once, and nothing that is not one", () => {
    const out = "C:\\Windows\\System32\\cmd.exe\r\n\r\nC:\\Users\\me\\Downloads\\notcmd.exe\r\n\\\\server\\share\\tool.exe\r\nC:\\Windows\\System32\\cmd.exe\r\nWARNING: something\r\nnotepad.exe\r\n";
    expect(parseWindowsExecutables(out)).toEqual(["C:\\Windows\\System32\\cmd.exe", "C:\\Users\\me\\Downloads\\notcmd.exe", "\\\\server\\share\\tool.exe"]);
  });
});
