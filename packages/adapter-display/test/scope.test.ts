/**
 * Who a window belongs to, by identity (design §10.2; W3A-10, the owner's
 * answer of 2026-10-13; CA-K05). The guard and the mask judge a window by
 * what its owner is, not where it lies: Yam is excluded by its executable's
 * fingerprint, so a copy at another path is still Yam, and by descent from
 * Yam's own processes, except what the broker started for a session; the
 * sensitive set is outside `*`; a grant's deny takes an application out
 * whatever else covers it.
 *
 * Shown failing: with `isExcluded`'s fingerprint line removed, "a copy of
 * Yam's executable at another path" fails (the copy is matched by `all`);
 * with the tree line removed, "a window a child of Yam made" fails; with
 * `matches` covering the sensitive set under `all`, "* does not cover a
 * terminal" fails.
 */
import { describe, expect, it } from "vitest";
import { covers, isExcluded, matches, namesOf, type GuardSet } from "../src/scope.js";
import type { ProcessIdentity, WindowInfo } from "../src/types.js";

const YAM = "0123456789abcdef0123456789abcdef";
const window = (owner: ProcessIdentity): WindowInfo => ({ id: "0x1", owner, bounds: { x: 0, y: 0, width: 10, height: 10 }, overrideRedirect: false, opaque: true, visible: true });

const yamApp: ProcessIdentity = { pid: 600, start: "s600", executable: "/opt/Yam/yam", name: "yam", fingerprint: YAM, ancestors: ["600@s600", "1@s1"] };
const everything: GuardSet = {
  view: { all: true },
  pointer: { all: true },
  keyboard: { all: true },
  excluded: { fingerprints: [YAM], trees: [{ pid: 600, start: "s600" }], treeExcept: [{ pid: 700, start: "s700" }] },
  sensitive: { names: ["xterm", "chromium"] },
};

describe("Yam, by identity (W3A-10)", () => {
  it("excludes Yam's own executable under *", () => {
    expect(covers(window(yamApp), everything.pointer, everything.excluded, everything.sensitive)).toBe("excluded");
  });

  it("excludes a copy of Yam's executable at another path, started by nobody of Yam's", () => {
    const copy: ProcessIdentity = { pid: 900, start: "s900", executable: "/tmp/not-yam/renamed", name: "renamed", fingerprint: YAM, ancestors: ["900@s900", "1@s1"] };
    expect(isExcluded(copy, everything.excluded)).toBe(true);
  });

  it("excludes a window a child of Yam made, whatever it runs", () => {
    const child: ProcessIdentity = { pid: 601, start: "s601", executable: "/usr/bin/xmessage", name: "xmessage", fingerprint: "ffff", ancestors: ["601@s601", "600@s600", "1@s1"] };
    expect(isExcluded(child, everything.excluded)).toBe(true);
  });

  it("does not exclude what the broker started for a session under Yam, nor a process whose pid was reused", () => {
    const browser: ProcessIdentity = { pid: 701, start: "s701", executable: "/usr/lib/chromium/chromium", name: "chromium", ancestors: ["701@s701", "700@s700", "650@s650", "600@s600", "1@s1"] };
    expect(isExcluded(browser, everything.excluded)).toBe(false);
    const reused: ProcessIdentity = { pid: 602, start: "s602", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["602@s602", "600@other", "1@s1"] };
    expect(isExcluded(reused, everything.excluded)).toBe(false);
  });
});

describe("the sensitive set and a grant's deny (design §10.2)", () => {
  it("* does not cover a terminal or a browser; naming one does", () => {
    const xterm: ProcessIdentity = { pid: 20, executable: "/usr/bin/xterm", name: "xterm" };
    expect(matches(xterm, { all: true }, everything.sensitive)).toBe(false);
    expect(matches(xterm, { all: true, names: ["xterm"] }, everything.sensitive)).toBe(true);
    expect(matches({ pid: 21, executable: "/usr/bin/gedit", name: "gedit" }, { all: true }, everything.sensitive)).toBe(true);
  });

  it("names an application by its executable's file name or its process name, never by a title", () => {
    const owner: ProcessIdentity = { pid: 30, executable: "/usr/libexec/gnome-terminal-server", name: "gnome-terminal-" };
    expect(matches(owner, { names: ["gnome-terminal-server"] })).toBe(true);
    expect(matches(owner, { executables: ["/usr/libexec/gnome-terminal-server"] })).toBe(true);
    expect(matches(owner, { names: ["terminal"] })).toBe(false);
  });

  it("takes out what a deny names, whatever else covers it", () => {
    const owner: ProcessIdentity = { pid: 40, executable: "/usr/bin/gedit", name: "gedit" };
    expect(matches(owner, { all: true, except: { names: ["gedit"] } })).toBe(false);
    expect(matches(owner, { names: ["gedit"], except: { executables: ["/usr/bin/gedit"] } })).toBe(false);
  });

  it("never drives what the rule names by file name: an authentication prompt", () => {
    const prompt: ProcessIdentity = { pid: 50, executable: "/usr/libexec/polkit-gnome-authentication-agent-1", name: "polkit-gnome-au" };
    expect(isExcluded(prompt, { names: ["polkit-gnome-authentication-agent-1"] })).toBe(true);
  });
});

describe("a Windows executable's file name (W5-40)", () => {
  it("is what follows its last backslash, so a scope or an exclusion by file name reaches it", () => {
    const consent: ProcessIdentity = { pid: 60, executable: "C:\\Windows\\System32\\consent.exe", start: "133000000000000000" };
    expect(namesOf(consent)).toEqual(["consent.exe"]);
    expect(isExcluded(consent, { names: ["consent.exe"] })).toBe(true);
    const editor: ProcessIdentity = { pid: 61, executable: "C:\\Program Files\\Editor\\Editor.exe" };
    expect(matches(editor, { names: ["editor.exe"] })).toBe(true);
    expect(namesOf({ pid: 62, executable: "\\\\?\\C:\\Tools\\tool.exe" })).toEqual(["tool.exe"]);
  });

  it("leaves a backslash in a POSIX file name alone: only a path shaped like Windows' is split on it", () => {
    expect(namesOf({ pid: 63, executable: "/opt/odd\\name" })).toEqual(["odd\\name"]);
  });
});
