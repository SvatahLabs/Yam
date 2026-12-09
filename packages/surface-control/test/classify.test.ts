/**
 * The sensitive set by identity (design §10.2, T4; W3B-112).
 *
 * A name list cannot be complete, so an application is also judged by what
 * the system says it is: its desktop entry's categories on Linux, its
 * bundle's `Info.plist` on macOS, the interpreter a script names, and its
 * contents when it is a copy of one already known. Every place read here is a
 * temporary directory the test names, so nothing of the host is consulted, and
 * the name lists stay the floor: identity only adds to them.
 */
import { afterAll, describe, expect, it } from "vitest";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linuxApplication, macApplication, type Grant, type Principal } from "@svatah/yam-contract";
import type { InputPlan } from "@svatah/yam-surface";
import { IdentityClassifier, bundlesOf, execWords, parseBinaryPlist, parsePlistXml } from "../src/classify.js";
import { YamIdentity, batchPreview, guardFor, judgeApplications, type GuardContext } from "../src/index.js";

const root = mkdtempSync(join(tmpdir(), "yam-classify-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const desktop = join(root, "applications");
const bin = join(root, "bin");
mkdirSync(join(desktop, "kde"), { recursive: true });
mkdirSync(bin, { recursive: true });

const file = (path: string, body: string | Buffer, mode = 0o755): string => {
  writeFileSync(path, body);
  chmodSync(path, mode);
  return path;
};
const elf = (tag: string): Buffer => Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), Buffer.from(`${tag}\n`.repeat(64))]);

// A terminal no row of the name lists knows, described by its desktop entry.
const myterm = file(join(bin, "myterm"), elf("myterm"));
file(join(desktop, "myterm.desktop"), "[Desktop Entry]\nType=Application\nName=My Term\nExec=env FOO=1 myterm --login %U\nCategories=System;TerminalEmulator;\n", 0o644);
// A browser by an absolute, quoted path, in a subdirectory.
const surfer = file(join(bin, "web surfer"), elf("surfer"));
file(join(desktop, "kde", "surfer.desktop"), `[Desktop Action new]\nExec=/bin/false\n\n[Desktop Entry]\nExec="${surfer}" %u\nCategories=Network;WebBrowser;\n`, 0o644);
// An editor by its TryExec, and a settings panel.
const editor = file(join(bin, "edit-it"), elf("edit"));
file(join(desktop, "edit.desktop"), "[Desktop Entry]\nTryExec=edit-it\nExec=/usr/bin/flatpak run org.example.Edit\nCategories=Development;TextEditor;\n", 0o644);
// An ordinary application, with an entry that says so.
const plain = file(join(bin, "notes"), elf("notes"));
file(join(desktop, "notes.desktop"), "[Desktop Entry]\nExec=notes\nCategories=Office;\n", 0o644);
// The floor's xterm where the system keeps it, and a copy of it under a name no list has.
file(join(bin, "xterm"), elf("the real xterm"));
const copied = join(root, "copied");
mkdirSync(copied);
copyFileSync(join(bin, "xterm"), join(copied, "calculator"));
const calculator = join(copied, "calculator");
// The ask set by identity (Yam 0.2.13): a settings panel no list names, by its desktop entry, and a copy of the floor's KeePassXC under another name.
const panel = file(join(bin, "tweak-panel"), elf("panel"));
file(join(desktop, "tweak-panel.desktop"), "[Desktop Entry]\nExec=tweak-panel\nCategories=GTK;Settings;\n", 0o644);
file(join(bin, "keepassxc"), elf("the real keepassxc"));
copyFileSync(join(bin, "keepassxc"), join(copied, "vault"));
const vault = join(copied, "vault");
// A script that runs Python, and one whose interpreter runs nothing it is handed.
const script = file(join(root, "tool"), "#!/usr/bin/python3\nprint('hi')\n");
const awkish = file(join(root, "report"), "#!/usr/bin/true\n");

const linux = (): IdentityClassifier => new IdentityClassifier({ desktopDirs: [desktop], pathDirs: [bin], appDirs: [] });

describe("the sensitive set by identity on Linux (W3B-112)", () => {
  // Linux's identity reads desktop entries and executables at POSIX paths on this host's disk: a Windows host has neither (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("puts a terminal its desktop entry calls one in the sensitive set, though no list names it", () => {
    expect(linuxApplication({ executable: myterm }).category).toBeUndefined();
    expect(linux().categoryOf({ executable: myterm }, "linux")).toBe("terminals");
  });

  // Linux's identity reads desktop entries and executables at POSIX paths on this host's disk: a Windows host has neither (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("reads Categories for browsers, editors and the rest, by Exec or TryExec", () => {
    const classifier = linux();
    expect(classifier.categoryOf({ executable: surfer }, "linux")).toBe("browsers");
    expect(classifier.categoryOf({ executable: editor }, "linux")).toBe("runs code");
    expect(classifier.categoryOf({ executable: plain }, "linux")).toBeUndefined();
  });

  // Linux's identity reads desktop entries and executables at POSIX paths on this host's disk: a Windows host has neither (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("knows a copy of the floor's terminal by its contents, whatever it is called", () => {
    expect(linuxApplication({ executable: calculator }).category).toBeUndefined();
    expect(linux().categoryOf({ executable: calculator }, "linux")).toBe("terminals");
  });

  // Linux's identity reads desktop entries and executables at POSIX paths on this host's disk: a Windows host has neither (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("calls a script that names an interpreter, an interpreter, and the loader run as a program, programs that run code", () => {
    const classifier = linux();
    expect(classifier.categoryOf({ executable: script }, "linux")).toBe("runs code");
    expect(classifier.categoryOf({ executable: awkish }, "linux")).toBeUndefined();
    expect(classifier.categoryOf({ executable: "/usr/bin/python3.12" }, "linux")).toBe("runs code");
    expect(classifier.categoryOf({ executable: "/lib64/ld-linux-x86-64.so.2" }, "linux")).toBe("runs code");
    // An ordinary dynamic program names a loader too, and is not one.
    expect(classifier.categoryOf({ executable: plain }, "linux")).toBeUndefined();
  });

  it("splits Exec as the specification quotes it", () => {
    expect(execWords(String.raw`"/opt/My App/run" --x "a \"b\"" %U`)).toEqual(["/opt/My App/run", "--x", 'a "b"', "%U"]);
  });
});

/** A bundle at `<root>/<name>.app`, its executable and its `Info.plist` in XML, which is read here on any host. */
function bundle(name: string, plist: string): string {
  const macos = join(root, "mac", `${name}.app`, "Contents", "MacOS");
  mkdirSync(macos, { recursive: true });
  writeFileSync(join(macos, "..", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${plist}</dict></plist>\n`);
  return file(join(macos, name), elf(name));
}

describe("the sensitive set by identity on macOS (W3B-112)", () => {
  const mac = (): IdentityClassifier => new IdentityClassifier({ appDirs: [] });
  const browser = bundle(
    "Surf",
    "<key>CFBundleIdentifier</key><string>com.example.surf</string><key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>Web</string><key>CFBundleURLSchemes</key><array><string>http</string><string>https</string></array></dict></array>",
  );
  const shell = bundle(
    "Shelly",
    "<key>CFBundleIdentifier</key><string>com.example.shelly</string><key>CFBundleDocumentTypes</key><array><dict><key>LSItemContentTypes</key><array><string>public.unix-executable</string></array></dict></array>",
  );
  const iterm = bundle("Renamed", "<key>CFBundleIdentifier</key><string>com.googlecode.iterm2</string>");
  const tools = bundle("Tools", "<key>CFBundleIdentifier</key><string>com.example.tools</string><key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>");
  const notes = bundle("Notes Plus", "<key>CFBundleIdentifier</key><string>com.example.notes</string><key>CFBundleURLTypes</key><array><dict><key>CFBundleURLSchemes</key><array><string>notesplus</string></array></dict></array><key>Flag</key><true/><key>When</key><date>2026-10-22T00:00:00Z</date>");

  // macOS's identity finds a bundle by the POSIX path its executable lies at on this host's disk: a Windows host writes none (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("calls a handler for web addresses a browser, and a bundle that opens executables a terminal", () => {
    expect(macApplication({ executable: browser, bundle: "com.example.surf" }).category).toBeUndefined();
    expect(mac().categoryOf({ executable: browser }, "darwin")).toBe("browsers");
    expect(mac().categoryOf({ executable: shell }, "darwin")).toBe("terminals");
  });

  // macOS's identity finds a bundle by the POSIX path its executable lies at on this host's disk: a Windows host writes none (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("knows a renamed bundle by its identifier, and developer tools as programs that run code", () => {
    expect(mac().categoryOf({ executable: iterm }, "darwin")).toBe("terminals");
    expect(mac().categoryOf({ executable: tools }, "darwin")).toBe("runs code");
  });

  it("leaves an ordinary bundle ordinary", () => {
    expect(mac().categoryOf({ executable: notes }, "darwin")).toBeUndefined();
    expect(parsePlistXml("<plist><dict><key>A &amp; B</key><array><integer>3</integer><false/></array></dict></plist>")).toEqual({ "A & B": [3, false] });
  });

  // Python's plistlib wrote it, as Xcode writes a bundle's: a UTF-16 name, an 8-byte integer, a negative one and a nested array.
  const BINARY =
    "YnBsaXN0MDDYAQIDBAUGBwgJCgsMERITFFNCaWdfEBJDRkJ1bmRsZUlkZW50aWZpZXJcQ0ZCdW5kbGVOYW1lVERvY3NfEBlMU0FwcGxpY2F0aW9uQ2F0ZWdvcnlUeXBlU05lZ1NPZmZST24TAAABAAAAAABfEBBjb20uZXhhbXBsZS50ZXJtagBUAOkAcgBtAGkAbgBhAGwAICcTog0Q0Q4PXxAQQ0ZCdW5kbGVUeXBlUm9sZVVTaGVsbF8QFHh4eHh4eHh4eHh4eHh4eHh4eHh4XxAjcHVibGljLmFwcC1jYXRlZ29yeS5kZXZlbG9wZXItdG9vbHMT//////////0ICQAIABkAHQAyAD8ARABgAGQAaABrAHQAhwCcAJ8AogC1ALsA0gD4AQEBAgAAAAAAAAIBAAAAAAAAABUAAAAAAAAAAAAAAAAAAAED";

  // macOS's identity finds a bundle by the POSIX path its executable lies at on this host's disk: a Windows host writes none (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("reads a binary Info.plist itself, with no child to wait on (PA-08)", () => {
    expect(parseBinaryPlist(Buffer.from(BINARY, "base64"))).toEqual({
      Big: 2 ** 40,
      CFBundleIdentifier: "com.example.term",
      CFBundleName: "Términal ✓",
      Docs: [{ CFBundleTypeRole: "Shell" }, "x".repeat(20)],
      LSApplicationCategoryType: "public.app-category.developer-tools",
      Neg: -3,
      Off: false,
      On: true,
    });
    const binary = bundle("Binary Tools", "");
    writeFileSync(join(binary, "..", "..", "Info.plist"), Buffer.from(BINARY, "base64"));
    expect(mac().categoryOf({ executable: binary }, "darwin")).toBe("runs code");
    // Cut short, or pointing past its end: thrown, so the bundle is read as saying nothing.
    const whole = Buffer.from(BINARY, "base64");
    expect(() => parseBinaryPlist(whole.subarray(0, whole.length - 40))).toThrow();
    const wild = Buffer.from(whole);
    wild.writeBigUInt64BE(BigInt(wild.length), wild.length - 8);
    expect(() => parseBinaryPlist(wild)).toThrow();
  });

  it("walks every bundle an executable lies in, innermost first", () => {
    expect(bundlesOf("/Applications/A.app/Contents/Frameworks/B.app/Contents/MacOS/B")).toEqual(["/Applications/A.app/Contents/Frameworks/B.app", "/Applications/A.app"]);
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
  createdAt: "2026-10-22T00:00:00Z",
};
const plan = (...executables: string[]): InputPlan => ({
  display: "primary",
  applications: executables.map((executable, index) => ({ pid: 700 + index, start: "t1", executable, name: executable.split("/").pop()!, ancestors: [`${String(700 + index)}@t1`] })),
  events: executables.map((_, index) => ({ index, type: "click", pointer: index, needs: [] })),
});

describe("the decision point and the guard set judge by identity, over the floor (W3B-112)", () => {
  const classifier = linux();
  const classify = (owner: { readonly executable?: string }, platform: NodeJS.Platform) => classifier.categoryOf(owner, platform);
  const none = () => undefined;

  // Linux's identity reads desktop entries and executables at POSIX paths on this host's disk: a Windows host has neither (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("asks about a renamed terminal by name, and says what it allows", () => {
    const apps = judgeApplications(plan(myterm, plain), new YamIdentity(join(root, "state"), () => []), [], "linux", classify);
    expect(apps[0]).toMatchObject({ name: "myterm", sensitive: "terminals" });
    expect(apps[1]?.sensitive).toBeUndefined();
    expect(batchPreview(plan(myterm), apps.slice(0, 1), [])[0]).toBe("myterm runs commands as you: allowing it allows everything you can do.");
  });

  it("keeps the floor whatever identity says", () => {
    const [gnome, keepass] = judgeApplications(plan("/usr/bin/gnome-terminal-server", "/usr/bin/keepassxc"), new YamIdentity(join(root, "state"), () => []), [], "linux", none);
    expect(gnome?.sensitive).toBe("terminals");
    expect(keepass?.sensitive).toBe("credentials");
    // Yam 0.2.13: the guard's sensitive list is the ask set (settings and passwords), from the floor alone.
    const names = guardFor({ ...context(() => []), classify: none }).sensitive?.names;
    expect(names).toContain("keepassxc");
    expect(names).toContain("gnome-control-center");
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` covers terminals, so the floor's terminals are not in the guard's sensitive list, though still judged terminals.
  it("leaves the floor's terminals out of the guard's sensitive list since 0.2.13", () => {
    expect(guardFor({ ...context(() => []), classify: none }).sensitive?.names).not.toContain("gnome-terminal");
    expect(guardFor({ ...context(() => []), classify: none }).sensitive?.names).not.toContain("xterm");
  });

  // Linux's identity reads desktop entries and executables at POSIX paths on this host's disk: a Windows host has neither (classify-windows.test.ts covers its own).
  it.skipIf(process.platform === "win32")("keeps `*` off a running renamed settings panel or password manager in the driver's guard set, by its real path", () => {
    expect(classifier.categoryOf({ executable: panel }, "linux")).toBe("system settings");
    expect(classifier.categoryOf({ executable: vault }, "linux")).toBe("credentials");
    const set = guardFor({ ...context(() => [panel, plain, vault]), classify });
    expect(set.view.all).toBe(true);
    expect(set.sensitive?.executables).toEqual(expect.arrayContaining([panel, vault]));
    expect(set.sensitive?.executables).not.toContain(plain);
    expect(guardFor({ ...context(() => [panel]), classify: none }).sensitive?.executables).toBeUndefined();
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): a running renamed terminal is covered by `*` now, so the guard set names it nowhere.
  it("lets `*` reach a running renamed terminal since 0.2.13: not in the driver's sensitive set", () => {
    const set = guardFor({ ...context(() => [myterm, plain, calculator]), classify });
    expect(set.view.all).toBe(true);
    expect(set.sensitive?.executables ?? []).not.toContain(myterm);
    expect(set.sensitive?.executables ?? []).not.toContain(calculator);
  });
});

function context(running: () => readonly string[]): GuardContext {
  return {
    principal: agent,
    grants: [grantAll],
    personViewLive: true,
    display: "primary",
    now: Date.parse("2026-10-22T01:00:00Z"),
    yam: new YamIdentity(join(root, "state-guard"), running),
    except: [],
    platform: "linux",
  };
}
