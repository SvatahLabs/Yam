/**
 * The sensitive set by what an application is, not only by what it is called
 * (design §10.2, T4; W3B-112, the owner's answer of 2026-10-18).
 *
 * The contract's name lists (`LINUX_APPLICATIONS`, `MACOS_APPLICATIONS`) were
 * re-checked round after round, and each round found more terminals,
 * browsers, interpreters and package runners missing (W3B-35, 41, 95): a name
 * list cannot be complete, and a terminal copied under a name no row lists was
 * an ordinary application, which `*` covers. So an application is also judged
 * by its identity, as the system describes it — files only, never what a
 * window says of itself, and nothing that drives the computer:
 *
 * - **What it runs.** An executable that runs whatever code it is handed — a
 *   shell, an interpreter, a package runner (`runsAnyCode`), or the dynamic
 *   loader run as a program — and a script whose `#!` line names one, run
 *   code. An ELF executable is not read for its loader: every dynamic program
 *   names one, and that does not make it an interpreter.
 * - **On Linux**, the desktop entries the system and the account keep
 *   (`applications/*.desktop` under the XDG data directories, Flatpak's and
 *   Snap's exports): an entry whose `TryExec` or `Exec` resolves — by its
 *   absolute path or along a fixed search path, never the broker's own — to
 *   the executable says what it is by its `Categories`: `TerminalEmulator` a
 *   terminal, `WebBrowser` a browser, `IDE`, `Development` with `TextEditor`
 *   and `FileManager` programs that run code, `Settings` and
 *   `DesktopSettings` system settings.
 * - **On macOS** (with CA-D02's guard set), the bundles the executable lies in
 *   (`*.app/Contents/…`), by their own `Info.plist`: a bundle identifier a
 *   short list knows; a handler for `http` or `https` addresses, which is what
 *   makes a browser one; a bundle that opens shell scripts and executables,
 *   which is what makes a terminal one; and the developer tools category.
 * - **On Windows** (W5-45), the executable's own version resource
 *   (`VS_VERSIONINFO`), Windows' `Info.plist`, read here from the file: an
 *   `OriginalFilename` or `InternalName` the floor lists (`Cmd.Exe.MUI` and
 *   `cmd` are `cmd.exe`) is in the floor's category, and one that names a
 *   shell or an interpreter runs code. Anyone can write a version resource,
 *   and that is why it only adds: a forged one makes its own program need a
 *   grant that names it, and takes nothing from anything else.
 * - **A copy**: an executable whose contents are those of one the floor or a
 *   desktop entry puts in the sensitive set — the same fingerprint as Yam's
 *   own copies are caught by (W3A-10) — wherever it lies and whatever it is
 *   called. On Windows, the floor's executables where Windows keeps them
 *   (`%SystemRoot%`, `System32`, `SysWOW64`, and their `WindowsPowerShell`).
 *
 * The name lists stay the floor: identity only adds to the sensitive set,
 * never takes from it, and what it adds is covered only by a grant that names
 * the application, as the floor is. A verdict is kept per executable while its
 * path, size, inode and modification time are the same, and the desktop
 * entries and the floor's copies are looked over at most once a minute, each
 * file and each listing bounded.
 */
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { join, win32 } from "node:path";
import {
  LINUX_SENSITIVE_EXECUTABLES,
  MACOS_SENSITIVE_NAMES,
  WINDOWS_SENSITIVE_EXECUTABLES,
  linuxApplication,
  macApplication,
  runsAnyCode,
  windowsApplication,
  type SENSITIVE_APPLICATIONS,
} from "@svatah/yam-contract";
import { executableFingerprint } from "@svatah/yam-surface";
import { readPlainBytes, readPlainFile } from "./plain-file.js";

/** A category of the sensitive set (design §10.2). */
export type SensitiveCategory = (typeof SENSITIVE_APPLICATIONS)[number]["category"];

/** Where identity is read from; each defaults to the system's own places. Tests name temporary ones. */
export interface IdentityOptions {
  /** Linux: directories of desktop entries (`…/applications`), each read one level deep. */
  readonly desktopDirs?: readonly string[];
  /** Linux: where a bare command in a desktop entry, and the floor's executables, are looked for. */
  readonly pathDirs?: readonly string[];
  /** macOS: where the floor's bundles are looked for, so that a copy of one is known by its contents. */
  readonly appDirs?: readonly string[];
  /** How a bundle's `Info.plist` is read; by default its XML or its binary form, read here. */
  readonly readPlist?: (path: string) => unknown;
  /** Windows: where the floor's executables are looked for, so that a copy of one is known by its contents. */
  readonly windowsDirs?: readonly string[];
  readonly now?: () => number;
}

/** A fixed search path: never the broker's environment, which says nothing about what an executable is. */
const LINUX_PATH = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin", "/usr/games", "/snap/bin"];

function linuxDesktopDirs(): string[] {
  const data = (process.env.XDG_DATA_DIRS ?? "").split(":").filter((one) => one.startsWith("/"));
  return [
    "/usr/share/applications",
    "/usr/local/share/applications",
    ...data.map((one) => join(one, "applications")),
    join(homedir(), ".local", "share", "applications"),
    "/var/lib/flatpak/exports/share/applications",
    "/var/lib/snapd/desktop/applications",
  ];
}

/**
 * Windows' own folders, where the floor's executables that run from anywhere
 * are kept (`cmd.exe`, `powershell.exe`, `conhost.exe`, `explorer.exe`, the
 * script hosts): from `SystemRoot` only when it is a drive's folder, so the
 * environment cannot point the look at a share or a relative path.
 */
export function windowsSystemFolders(env: NodeJS.ProcessEnv = process.env): string[] {
  const root = env["SystemRoot"] ?? env["SYSTEMROOT"] ?? env["windir"] ?? env["WINDIR"];
  if (root === undefined || !/^[A-Za-z]:\\[^\\/:*?"<>|]+(?:\\[^\\/:*?"<>|]+)*\\?$/.test(root)) return [];
  if (root.split("\\").some((part) => part === "." || part === "..")) return [];
  const at = root.replace(/\\$/, "");
  return [at, win32.join(at, "System32"), win32.join(at, "System32", "WindowsPowerShell", "v1.0"), win32.join(at, "SysWOW64"), win32.join(at, "SysWOW64", "WindowsPowerShell", "v1.0")];
}

const MAC_APP_DIRS = (): string[] => ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", "/System/Library/CoreServices", join(homedir(), "Applications")];

/** Bundle identifiers known per category; `*` at the end matches any ending. Identity adds to the floor's own. */
const BUNDLE_CATEGORIES: ReadonlyArray<readonly [string, SensitiveCategory]> = [
  ["com.apple.terminal", "terminals"],
  ["com.googlecode.iterm2", "terminals"],
  ["dev.warp.warp*", "terminals"],
  ["com.mitchellh.ghostty", "terminals"],
  ["net.kovidgoyal.kitty", "terminals"],
  ["org.alacritty", "terminals"],
  ["io.alacritty", "terminals"],
  ["com.github.wez.wezterm", "terminals"],
  ["co.zeit.hyper", "terminals"],
  ["com.microsoft.vscode*", "runs code"],
  ["com.vscodium*", "runs code"],
  ["com.todesktop.230313mzl4w4u92", "runs code"],
  ["dev.zed.zed*", "runs code"],
  ["com.apple.dt.xcode", "runs code"],
  ["com.apple.scripteditor2", "runs code"],
  ["com.apple.automator", "runs code"],
  ["com.apple.shortcuts", "runs code"],
  ["com.apple.finder", "runs code"],
  ["com.jetbrains.*", "runs code"],
  ["com.sublimetext.*", "runs code"],
  ["com.panic.nova", "runs code"],
  ["com.apple.safari*", "browsers"],
  ["com.google.chrome*", "browsers"],
  ["org.chromium.chromium", "browsers"],
  ["com.microsoft.edgemac*", "browsers"],
  ["com.brave.browser*", "browsers"],
  ["org.mozilla.firefox*", "browsers"],
  ["org.mozilla.nightly", "browsers"],
  ["company.thebrowser.browser", "browsers"],
  ["com.operasoftware.opera*", "browsers"],
  ["com.vivaldi.vivaldi", "browsers"],
  ["com.1password.*", "credentials"],
  ["com.agilebits.onepassword*", "credentials"],
  ["com.bitwarden.desktop", "credentials"],
  ["org.keepassxc.keepassxc", "credentials"],
  ["com.apple.keychainaccess", "credentials"],
  ["com.apple.passwords", "credentials"],
  ["com.apple.systempreferences", "system settings"],
  ["com.apple.spotlight", "operating system shell"],
  ["com.runningwithcrayons.alfred*", "operating system shell"],
  ["com.raycast.macos", "operating system shell"],
  ["com.apple.dock", "operating system shell"],
  ["com.apple.notificationcenterui", "operating system shell"],
];

/** What a bundle identifier says, by the list. */
export function bundleCategory(id: string): SensitiveCategory | undefined {
  const wanted = id.trim().toLowerCase();
  return BUNDLE_CATEGORIES.find(([pattern]) => (pattern.endsWith("*") ? wanted.startsWith(pattern.slice(0, -1)) : wanted === pattern))?.[1];
}

/** What a desktop entry's `Categories` say, strongest first. */
export function desktopCategory(categories: readonly string[]): SensitiveCategory | undefined {
  const has = (one: string): boolean => categories.includes(one);
  if (has("TerminalEmulator") || categories.some((one) => /^X-.*Terminal/i.test(one))) return "terminals";
  if (has("IDE") || (has("Development") && has("TextEditor")) || has("FileManager")) return "runs code";
  if (has("WebBrowser")) return "browsers";
  if (has("Settings") || has("DesktopSettings")) return "system settings";
  return undefined;
}

/** What a bundle's own `Info.plist` says it is. */
export function plistCategory(plist: unknown): SensitiveCategory | undefined {
  if (plist === null || typeof plist !== "object" || Array.isArray(plist)) return undefined;
  const info = plist as Record<string, unknown>;
  const id = typeof info.CFBundleIdentifier === "string" ? bundleCategory(info.CFBundleIdentifier) : undefined;
  if (id !== undefined) return id;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const strings = (value: unknown): string[] => list(value).filter((one): one is string => typeof one === "string").map((one) => one.toLowerCase());
  const field = (item: unknown, key: string): unknown => (item !== null && typeof item === "object" ? (item as Record<string, unknown>)[key] : undefined);
  // A bundle that opens shell scripts and executables is a terminal, whatever it is called.
  if (list(info.CFBundleDocumentTypes).some((type) => strings(field(type, "LSItemContentTypes")).some((one) => one === "public.unix-executable" || one === "com.apple.terminal.shell-script")))
    return "terminals";
  // A handler for web addresses is a browser.
  if (list(info.CFBundleURLTypes).some((type) => strings(field(type, "CFBundleURLSchemes")).some((one) => one === "http" || one === "https"))) return "browsers";
  if (info.LSApplicationCategoryType === "public.app-category.developer-tools") return "runs code";
  return undefined;
}

const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** Whether a name or path runs whatever code it is handed: an interpreter, a shell or the dynamic loader run as a program. */
function runsCode(path: string): boolean {
  return runsAnyCode(path);
}

/** The first bytes of a plain file, opened so that nothing can make the read wait. */
function head(path: string, bytes: number): Buffer | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW | constants.O_NOCTTY);
    if (!fstatSync(fd).isFile()) return undefined;
    const buffer = Buffer.alloc(bytes);
    return buffer.subarray(0, readSync(fd, buffer, 0, bytes, 0));
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The interpreter a script's `#!` line names, by its first word: what `env` would run is a second word, and `env` runs code itself. */
export function shebangInterpreter(path: string): string | undefined {
  const first = head(path, 256);
  if (first === undefined || first[0] !== 0x23 || first[1] !== 0x21) return undefined;
  const line = first.subarray(2).toString("latin1").split("\n")[0]!.trim();
  return line.split(/\s+/)[0] || undefined;
}

/** A desktop entry's `Exec`, split into words as the specification quotes them. */
export function execWords(exec: string): string[] {
  const words: string[] = [];
  let word = "";
  let quoted = false;
  let started = false;
  for (let at = 0; at < exec.length; at++) {
    const char = exec[at]!;
    if (quoted) {
      if (char === "\\" && at + 1 < exec.length) word += exec[++at];
      else if (char === '"') quoted = false;
      else word += char;
    } else if (char === '"') {
      quoted = true;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else {
      word += char;
      started = true;
    }
  }
  if (started) words.push(word);
  return words;
}

/** The command an `Exec` runs: past `env`, its options and its assignments. */
function execCommand(exec: string): string | undefined {
  const words = execWords(exec);
  let at = 0;
  if (words[at] !== undefined && fileName(words[at]!) === "env") {
    at++;
    while (words[at] !== undefined && (words[at]!.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[at]!))) at++;
  }
  return words[at];
}

/** A desktop entry's `[Desktop Entry]` group: what it runs, and its categories. */
export function parseDesktopEntry(text: string): { exec?: string; tryExec?: string; categories: string[] } {
  let inEntry = false;
  const out: { exec?: string; tryExec?: string; categories: string[] } = { categories: [] };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inEntry = line === "[Desktop Entry]";
      continue;
    }
    if (!inEntry || line.startsWith("#")) continue;
    const equals = line.indexOf("=");
    if (equals < 0) continue;
    const key = line.slice(0, equals).trim();
    const value = line.slice(equals + 1).trim();
    if (key === "Exec") out.exec = value;
    else if (key === "TryExec") out.tryExec = value;
    else if (key === "Categories") out.categories = value.split(";").map((one) => one.trim()).filter((one) => one !== "");
  }
  return out;
}

/**
 * An XML property list's value: dictionaries, arrays, strings and the rest,
 * enough for what `Info.plist` says. Nothing it does not know is guessed at.
 */
export function parsePlistXml(xml: string): unknown {
  const text = xml.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<!DOCTYPE[\s\S]*?>/gi, "");
  const tokens = [...text.matchAll(/<(\/?)([A-Za-z]+)(?:\s+[^<>]*?)?\s*(\/?)>|([^<]+)/g)];
  let at = 0;
  const unescape = (one: string): string =>
    one.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, name: string) =>
      name === "lt" ? "<" : name === "gt" ? ">" : name === "amp" ? "&" : name === "quot" ? '"' : name === "apos" ? "'" : String.fromCodePoint(name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)),
    );
  const skipText = (): void => {
    while (at < tokens.length && tokens[at]![4] !== undefined && tokens[at]![4]!.trim() === "") at++;
  };
  const textUntil = (tag: string): string => {
    let out = "";
    while (at < tokens.length && !(tokens[at]![1] === "/" && tokens[at]![2] === tag)) out += tokens[at++]![4] ?? "";
    at++;
    return unescape(out);
  };
  const value = (depth: number): unknown => {
    if (depth > 32) throw new Error("too deep");
    skipText();
    const token = tokens[at++];
    if (token === undefined || token[1] === "/") throw new Error("no value");
    const tag = token[2]!;
    if (token[3] === "/") return tag === "true" ? true : tag === "false" ? false : tag === "string" ? "" : tag === "dict" ? {} : tag === "array" ? [] : null;
    switch (tag) {
      case "plist": {
        const inner = value(depth + 1);
        return inner;
      }
      case "dict": {
        const out: Record<string, unknown> = {};
        for (;;) {
          skipText();
          const next = tokens[at];
          if (next === undefined) throw new Error("open dict");
          if (next[1] === "/" && next[2] === "dict") {
            at++;
            return out;
          }
          if (next[2] !== "key") throw new Error("no key");
          at++;
          const key = textUntil("key");
          out[key] = value(depth + 1);
        }
      }
      case "array": {
        const out: unknown[] = [];
        for (;;) {
          skipText();
          const next = tokens[at];
          if (next === undefined) throw new Error("open array");
          if (next[1] === "/" && next[2] === "array") {
            at++;
            return out;
          }
          out.push(value(depth + 1));
        }
      }
      case "string":
        return textUntil("string");
      case "integer":
      case "real":
        return Number(textUntil(tag));
      case "true":
      case "false":
        textUntil(tag);
        return tag === "true";
      default:
        // `date`, `data` and anything else: kept as the text it holds.
        return textUntil(tag);
    }
  };
  return value(0);
}

/** A plain file of at most `limit` bytes, by its real path; nothing for anything else. */
function smallPlainFile(path: string, limit: number): string | undefined {
  try {
    const real = realpathSync(path);
    const stat = lstatSync(real);
    if (!stat.isFile() || stat.size > limit) return undefined;
    return readPlainFile(real);
  } catch {
    return undefined;
  }
}

/** A plain file's bytes, as `smallPlainFile` reads its text. */
function smallPlainBytes(path: string, limit: number): Buffer | undefined {
  try {
    const real = realpathSync(path);
    const stat = lstatSync(real);
    if (!stat.isFile() || stat.size > limit) return undefined;
    return readPlainBytes(real);
  } catch {
    return undefined;
  }
}

/**
 * A binary property list (`bplist00`), read here: the broker never waits on a
 * child (PA-08), and `/usr/bin/plutil` was one, run for every bundle whose
 * `Info.plist` is binary. Objects are read by reference from the offset
 * table, at most 32 deep, at most `limit` of them; a date is its seconds, data
 * its length. Throws on anything malformed.
 */
export function parseBinaryPlist(bytes: Buffer, limit = 65_536): unknown {
  if (bytes.length < 40 || bytes.toString("latin1", 0, 8) !== "bplist00") throw new Error("not a binary plist");
  const trailer = bytes.length - 32;
  const offsetSize = bytes[trailer + 6]!;
  const refSize = bytes[trailer + 7]!;
  const count = Number(bytes.readBigUInt64BE(trailer + 8));
  const top = Number(bytes.readBigUInt64BE(trailer + 16));
  const table = Number(bytes.readBigUInt64BE(trailer + 24));
  if (offsetSize < 1 || offsetSize > 8 || refSize < 1 || refSize > 8 || count > limit || top >= count || table + count * offsetSize > trailer) throw new Error("bad trailer");
  const uint = (at: number, size: number): number => {
    if (at + size > trailer) throw new Error("past the end");
    let out = 0;
    for (let n = 0; n < size; n++) out = out * 256 + bytes[at + n]!;
    return out;
  };
  // A count in a marker's low nibble, or, at 0xF, an integer object after it.
  const length = (at: number): [number, number] => {
    const nibble = bytes[at]! & 0x0f;
    if (nibble !== 0x0f) return [nibble, at + 1];
    const marker = bytes[at + 1]!;
    if (marker >> 4 !== 0x1) throw new Error("bad length");
    const size = 1 << (marker & 0x0f);
    return [uint(at + 2, size), at + 2 + size];
  };
  const object = (ref: number, depth: number): unknown => {
    if (ref >= count || depth > 32) throw new Error("bad reference");
    const at = uint(table + ref * offsetSize, offsetSize);
    if (at < 8 || at >= table) throw new Error("bad offset");
    const marker = bytes[at]!;
    switch (marker >> 4) {
      case 0x0:
        if (marker === 0x08) return false;
        if (marker === 0x09) return true;
        return null;
      case 0x1: {
        const size = 1 << (marker & 0x0f);
        if (size > 8) throw new Error("bad integer");
        if (at + 1 + size > trailer) throw new Error("past the end");
        return size === 8 ? Number(bytes.readBigInt64BE(at + 1)) : uint(at + 1, size);
      }
      case 0x2: {
        const size = 1 << (marker & 0x0f);
        if (at + 1 + size > trailer) throw new Error("past the end");
        if (size === 4) return bytes.readFloatBE(at + 1);
        if (size === 8) return bytes.readDoubleBE(at + 1);
        throw new Error("bad real");
      }
      case 0x3:
        if (at + 9 > trailer) throw new Error("past the end");
        return bytes.readDoubleBE(at + 1);
      case 0x4:
        return length(at)[0];
      case 0x5: {
        const [n, from] = length(at);
        if (from + n > trailer) throw new Error("past the end");
        return bytes.toString("latin1", from, from + n);
      }
      case 0x6: {
        const [n, from] = length(at);
        if (from + 2 * n > trailer) throw new Error("past the end");
        return Buffer.from(bytes.subarray(from, from + 2 * n)).swap16().toString("utf16le");
      }
      case 0x8:
        return uint(at + 1, (marker & 0x0f) + 1);
      case 0xa: {
        const [n, from] = length(at);
        if (n > count) throw new Error("bad array");
        return Array.from({ length: n }, (_, i) => object(uint(from + i * refSize, refSize), depth + 1));
      }
      case 0xd: {
        const [n, from] = length(at);
        if (n > count) throw new Error("bad dict");
        const out: Record<string, unknown> = {};
        for (let i = 0; i < n; i++) {
          const key = object(uint(from + i * refSize, refSize), depth + 1);
          if (typeof key !== "string") throw new Error("bad key");
          out[key] = object(uint(from + (n + i) * refSize, refSize), depth + 1);
        }
        return out;
      }
      default:
        throw new Error("bad marker");
    }
  };
  return object(top, 0);
}

/** A bundle's `Info.plist`: XML or binary, read here (PA-08). */
function readPlistFile(path: string): unknown {
  const bytes = smallPlainBytes(path, 1024 * 1024);
  if (bytes === undefined) return undefined;
  if (bytes.toString("latin1", 0, 8) === "bplist00") return parseBinaryPlist(bytes);
  const start = bytes.toString("utf8").trimStart();
  if (start.startsWith("<")) return parsePlistXml(start);
  if (start.startsWith("{")) return JSON.parse(start) as unknown;
  return undefined;
}

/** RT_VERSION, the resource type of a Windows executable's version resource. */
const RT_VERSION = 16;

/**
 * A Windows executable's version resources, by its PE headers (W5-45): the
 * resource table's section, then RT_VERSION's first names and their first
 * languages — four resources at most, each at most 64 KiB, which is all a
 * `VS_VERSIONINFO`'s 16-bit length can say. `undefined` when the file is not
 * a Windows executable; none when it has no version resource. Every read is
 * inside the file, and one that is not throws.
 */
function versionResources(read: (offset: number, length: number) => Buffer): Buffer[] | undefined {
  const dos = read(0, 64);
  if (dos.readUInt16LE(0) !== 0x5a4d) return undefined;
  const pe = dos.readUInt32LE(0x3c);
  const coff = read(pe, 24);
  if (coff.readUInt32LE(0) !== 0x00004550) return undefined;
  const sections = coff.readUInt16LE(6);
  const optionalSize = coff.readUInt16LE(20);
  if (sections === 0 || sections > 96 || optionalSize < 2) return undefined;
  const optional = read(pe + 24, optionalSize);
  // The data directories follow PE32+'s optional header at 112, PE32's at 96; the resource table is the third.
  const magic = optional.readUInt16LE(0);
  const directories = magic === 0x20b ? 112 : magic === 0x10b ? 96 : undefined;
  if (directories === undefined || optionalSize < directories + 24) return undefined;
  if (optional.readUInt32LE(directories - 4) < 3) return [];
  const resources = optional.readUInt32LE(directories + 16);
  if (resources === 0) return [];
  const table = read(pe + 24 + optionalSize, sections * 40);
  const offsetOf = (rva: number, length: number): number => {
    for (let at = 0; at < table.length; at += 40) {
      const address = table.readUInt32LE(at + 12);
      if (rva >= address && rva + length <= address + table.readUInt32LE(at + 16)) return table.readUInt32LE(at + 20) + (rva - address);
    }
    throw new Error("no section holds it");
  };
  const base = offsetOf(resources, 16);
  const directory = (offset: number): Array<{ readonly id?: number; readonly to: number; readonly sub: boolean }> => {
    const head = read(base + offset, 16);
    const body = read(base + offset + 16, Math.min(head.readUInt16LE(12) + head.readUInt16LE(14), 256) * 8);
    const out: Array<{ readonly id?: number; readonly to: number; readonly sub: boolean }> = [];
    for (let at = 0; at < body.length; at += 8) {
      const name = body.readUInt32LE(at);
      const to = body.readUInt32LE(at + 4);
      out.push({ ...(name >= 0x80000000 ? {} : { id: name & 0xffff }), to: to & 0x7fffffff, sub: to >= 0x80000000 });
    }
    return out;
  };
  const version = directory(0).find((one) => one.id === RT_VERSION && one.sub);
  if (version === undefined) return [];
  const out: Buffer[] = [];
  for (const name of directory(version.to).filter((one) => one.sub).slice(0, 4)) {
    for (const language of directory(name.to).filter((one) => !one.sub).slice(0, 4)) {
      if (out.length >= 4) return out;
      const entry = read(base + language.to, 16);
      const size = entry.readUInt32LE(4);
      if (size > 0 && size <= 0x10000) out.push(read(offsetOf(entry.readUInt32LE(0), size), size));
    }
  }
  return out;
}

/**
 * What a `VS_VERSIONINFO` says a file was built as: each `OriginalFilename`
 * ("Original name of the file … whether a file has been renamed by a user",
 * Microsoft's *VERSIONINFO resource*) and `InternalName` in its string
 * tables, in the order written. Blocks nest by their own lengths, each on a
 * 32-bit boundary; a value is read up to its terminating zero, whatever its
 * length field says, since compilers count it in bytes or in characters.
 */
export function parseVersionInfo(bytes: Buffer): string[] {
  interface Block {
    readonly key: string;
    readonly end: number;
    readonly valueAt: number;
    readonly childrenAt: number;
  }
  const align = (at: number): number => (at + 3) & ~3;
  const block = (at: number, limit: number): Block | undefined => {
    if (at + 6 > limit) return undefined;
    const length = bytes.readUInt16LE(at);
    const end = at + length;
    if (length < 6 || end > limit) return undefined;
    let keyEnd = at + 6;
    while (keyEnd + 2 <= end && bytes.readUInt16LE(keyEnd) !== 0) keyEnd += 2;
    const valueAt = align(keyEnd + 2);
    const valueBytes = bytes.readUInt16LE(at + 2) * (bytes.readUInt16LE(at + 4) === 1 ? 2 : 1);
    return { key: bytes.toString("utf16le", at + 6, keyEnd), end, valueAt, childrenAt: align(valueAt + valueBytes) };
  };
  const children = (of: Block): Block[] => {
    const out: Block[] = [];
    for (let at = of.childrenAt; out.length < 256; ) {
      const one = block(at, of.end);
      if (one === undefined) break;
      out.push(one);
      at = align(one.end);
    }
    return out;
  };
  const root = block(0, bytes.length);
  if (root === undefined || root.key !== "VS_VERSION_INFO") return [];
  const names: string[] = [];
  for (const info of children(root).filter((one) => one.key === "StringFileInfo")) {
    for (const table of children(info)) {
      for (const string of children(table)) {
        if (string.key !== "OriginalFilename" && string.key !== "InternalName") continue;
        let stop = string.valueAt;
        while (stop + 2 <= string.end && bytes.readUInt16LE(stop) !== 0) stop += 2;
        const value = stop > string.valueAt ? bytes.toString("utf16le", string.valueAt, stop).trim() : "";
        if (value !== "") names.push(value);
      }
    }
  }
  return names;
}

/**
 * The names a Windows executable's version resources say it was built as
 * (W5-45), read here from the file as a bundle's `Info.plist` is: opened so
 * that nothing can make the read wait, a few small reads inside the file.
 * `undefined` when it is not a Windows executable or cannot be read.
 */
export function readVersionNames(path: string): string[] | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW | constants.O_NOCTTY);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return undefined;
    const file = fd;
    const read = (offset: number, length: number): Buffer => {
      if (!Number.isSafeInteger(offset) || offset < 0 || offset + length > stat.size) throw new Error("outside the file");
      const out = Buffer.alloc(length);
      if (readSync(file, out, 0, length, offset) !== length) throw new Error("read short");
      return out;
    };
    return versionResources(read)?.flatMap((one) => parseVersionInfo(one));
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * What the names a version resource gives say (W5-45): a name the floor
 * lists, with Windows' `.MUI` taken off and `.exe` put on where it is left
 * out (`Cmd.Exe.MUI` and `cmd` are both `cmd.exe`), is in the floor's
 * category; a shell or an interpreter runs code. Only a category: a name the
 * floor never drives (`consent.exe`) adds nothing here.
 */
export function versionCategory(names: readonly string[]): SensitiveCategory | undefined {
  for (const raw of names) {
    let name = (raw.trim().split(/[\\/]/).pop() ?? "").toLowerCase();
    if (name.endsWith(".mui")) name = name.slice(0, -4);
    if (name === "") continue;
    const executable = name.endsWith(".exe") ? name : `${name}.exe`;
    const category = windowsApplication({ executable }).category;
    if (category !== undefined) return category;
    if (runsCode(executable)) return "runs code";
  }
  return undefined;
}

interface Known {
  readonly path: string;
  readonly category: SensitiveCategory;
  print?: string | null;
}

interface Index {
  readonly at: number;
  /** Linux: executables a desktop entry describes, by real path. */
  readonly byPath: Map<string, SensitiveCategory>;
  /** Executables known to be sensitive, by size: a copy of one has its contents. */
  readonly bySize: Map<number, Known[]>;
}

const INDEX_EVERY_MS = 60_000;
const MAX_ENTRIES = 4_000;
const MAX_VERDICTS = 8_192;

/** The sensitive set by identity: one per broker, its caches its own. */
export class IdentityClassifier {
  private readonly verdicts = new Map<string, SensitiveCategory | null>();
  private readonly plists = new Map<string, unknown>();
  private readonly indexes = new Map<string, Index>();

  constructor(private readonly options: IdentityOptions = {}) {}

  /**
   * The category of the sensitive set an application is in by what it is, if
   * any. Never throws. Only a full path is read: `/…`, or on Windows a
   * drive's (`C:\…`) — never a share's (`\\server\…`), whose read could
   * wait on the network.
   */
  categoryOf(owner: { readonly executable?: string }, platform: NodeJS.Platform = process.platform): SensitiveCategory | undefined {
    const executable = owner.executable;
    if (executable === undefined || !(executable.startsWith("/") || (platform === "win32" && /^[A-Za-z]:\\/.test(executable)))) return undefined;
    if (runsCode(executable)) return "runs code";
    let real: string;
    let stat: Stats;
    try {
      real = realpathSync(executable);
      stat = statSync(real);
    } catch {
      return undefined;
    }
    if (!stat.isFile()) return undefined;
    if (runsCode(real)) return "runs code";
    const index = this.index(platform);
    const key = `${platform}\0${real}\0${String(stat.size)}\0${String(stat.ino)}\0${String(stat.mtimeMs)}`;
    const kept = this.verdicts.get(key);
    if (kept !== undefined) return kept ?? undefined;
    let verdict: SensitiveCategory | undefined;
    try {
      verdict = this.judge(real, stat, platform, index);
    } catch {
      verdict = undefined;
    }
    if (this.verdicts.size >= MAX_VERDICTS) this.verdicts.clear();
    this.verdicts.set(key, verdict ?? null);
    return verdict;
  }

  private judge(real: string, stat: Stats, platform: NodeJS.Platform, index: Index): SensitiveCategory | undefined {
    const interpreter = shebangInterpreter(real);
    if (interpreter !== undefined && runsCode(interpreter)) return "runs code";
    const described = index.byPath.get(real);
    if (described !== undefined) return described;
    if (platform === "darwin") {
      for (const bundle of bundlesOf(real)) {
        const category = plistCategory(this.plist(join(bundle, "Contents", "Info.plist")));
        if (category !== undefined) return category;
      }
    }
    if (platform === "win32") {
      const category = versionCategory(readVersionNames(real) ?? []);
      if (category !== undefined) return category;
    }
    // A copy of one known to be sensitive, by its contents.
    const same = index.bySize.get(stat.size) ?? [];
    if (same.length === 0) return undefined;
    const print = executableFingerprint(real);
    if (print === undefined) return undefined;
    for (const known of same) {
      if (known.print === undefined) known.print = executableFingerprint(known.path) ?? null;
      if (known.print === print) return known.category;
    }
    return undefined;
  }

  private plist(path: string): unknown {
    let key: string;
    try {
      const stat = statSync(path);
      key = `${path}\0${String(stat.size)}\0${String(stat.mtimeMs)}`;
    } catch {
      return undefined;
    }
    if (this.plists.has(key)) return this.plists.get(key);
    let value: unknown;
    try {
      value = (this.options.readPlist ?? readPlistFile)(path);
    } catch {
      value = undefined;
    }
    if (this.plists.size >= 1_024) this.plists.clear();
    this.plists.set(key, value);
    return value;
  }

  private index(platform: NodeJS.Platform): Index {
    const now = (this.options.now ?? Date.now)();
    const kept = this.indexes.get(platform);
    if (kept !== undefined && now - kept.at < INDEX_EVERY_MS) return kept;
    const index: Index = { at: now, byPath: new Map(), bySize: new Map() };
    const add = (path: string, category: SensitiveCategory, described: boolean): void => {
      let real: string;
      let size: number;
      try {
        real = realpathSync(path);
        const stat = statSync(real);
        if (!stat.isFile()) return;
        size = stat.size;
      } catch {
        return;
      }
      /*
       * An interpreter a desktop entry runs is judged as one already, and its
       * fingerprint would put every copy of it in that category. Windows has
       * no desktop entries: the floor's own `cmd.exe` and `powershell.exe`
       * are the copies to know there, in the floor's category (W5-45).
       */
      if (runsCode(real) && platform !== "win32") return;
      if (described && !index.byPath.has(real)) index.byPath.set(real, category);
      const same = index.bySize.get(size) ?? [];
      if (!same.some((one) => one.path === real)) same.push({ path: real, category });
      index.bySize.set(size, same);
    };
    try {
      if (platform === "darwin") this.indexMac(add);
      else if (platform === "win32") this.indexWindows(add);
      else this.indexLinux(add);
    } catch {
      // What was read is kept.
    }
    this.indexes.set(platform, index);
    // What the index says has changed: every verdict is made again.
    this.verdicts.clear();
    return index;
  }

  private indexLinux(add: (path: string, category: SensitiveCategory, described: boolean) => void): void {
    const pathDirs = this.options.pathDirs ?? LINUX_PATH;
    const resolve = (word: string | undefined): string | undefined => {
      if (word === undefined || word === "") return undefined;
      if (word.startsWith("/")) return word;
      if (word.includes("/")) return undefined;
      for (const dir of pathDirs) {
        const candidate = join(dir, word);
        if (existsSync(candidate)) return candidate;
      }
      return undefined;
    };
    let seen = 0;
    for (const file of desktopFiles(this.options.desktopDirs ?? linuxDesktopDirs())) {
      if (++seen > MAX_ENTRIES) break;
      const text = smallPlainFile(file, 64 * 1024);
      if (text === undefined) continue;
      const entry = parseDesktopEntry(text);
      const category = desktopCategory(entry.categories);
      if (category === undefined) continue;
      for (const word of [entry.tryExec, entry.exec === undefined ? undefined : execCommand(entry.exec)]) {
        const path = resolve(word);
        if (path !== undefined) add(path, category, true);
      }
    }
    // The floor's executables where the system keeps them: a copy of one under another name is still one.
    for (const name of LINUX_SENSITIVE_EXECUTABLES) {
      const category = linuxApplication({ executable: name }).category;
      if (category === undefined) continue;
      for (const dir of pathDirs) {
        const candidate = join(dir, name);
        if (existsSync(candidate)) add(candidate, category, false);
      }
    }
  }

  /** Windows (W5-45): the floor's executables where Windows keeps them, so that a copy under another name is known by its contents. */
  private indexWindows(add: (path: string, category: SensitiveCategory, described: boolean) => void): void {
    for (const dir of this.options.windowsDirs ?? windowsSystemFolders()) {
      for (const name of WINDOWS_SENSITIVE_EXECUTABLES) {
        const category = windowsApplication({ executable: name }).category;
        const candidate = join(dir, name);
        if (category !== undefined && existsSync(candidate)) add(candidate, category, false);
      }
    }
  }

  private indexMac(add: (path: string, category: SensitiveCategory, described: boolean) => void): void {
    const floor = new Set(MACOS_SENSITIVE_NAMES);
    let seen = 0;
    for (const dir of this.options.appDirs ?? MAC_APP_DIRS()) {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith(".app")) continue;
        if (++seen > MAX_ENTRIES) return;
        const executable = name.slice(0, -4);
        if (!floor.has(executable.toLowerCase())) continue;
        const category = macApplication({ executable }).category;
        if (category !== undefined) add(join(dir, name, "Contents", "MacOS", executable), category, false);
      }
    }
  }
}

/** The `.desktop` files in each directory and its subdirectories one level down, bounded. */
function desktopFiles(dirs: readonly string[]): string[] {
  const out: string[] = [];
  const list = (dir: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= MAX_ENTRIES) return;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth === 0) list(path, 1);
      } else if (entry.name.endsWith(".desktop")) out.push(path);
    }
  };
  for (const dir of new Set(dirs)) list(dir, 0);
  return out;
}

/** The bundles an executable lies in, innermost first: each `*.app` its path passes through, at most four. */
export function bundlesOf(executable: string): string[] {
  const parts = executable.split("/");
  const out: string[] = [];
  for (let at = parts.length - 2; at > 0 && out.length < 4; at--) {
    if (parts[at]!.endsWith(".app") && parts[at + 1] === "Contents") out.push(parts.slice(0, at + 1).join("/"));
  }
  return out;
}

/** The broker's own. */
export const identityClassifier = new IdentityClassifier();

/** The category of the sensitive set an application is in by what it is, if any (W3B-112): what the name lists, the floor, do not say. */
export function categoryByIdentity(owner: { readonly executable?: string }, platform: NodeJS.Platform = process.platform): SensitiveCategory | undefined {
  return identityClassifier.categoryOf(owner, platform);
}
