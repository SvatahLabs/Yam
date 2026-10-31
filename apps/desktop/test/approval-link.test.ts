/**
 * Yam's approval link (PA-18; CA-D08): only `yam://access/requests/<id>` is
 * read, and it names a request, never an answer.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { linkInArguments, oneCopy, requestOfLink, type OneCopyApp } from "../src/main/links.js";

const main = readFileSync(join(import.meta.dirname, "..", "src", "main", "index.ts"), "utf8");

describe("the approval link (CA-D08)", () => {
  it("reads the request a link names", () => {
    expect(requestOfLink("yam://access/requests/ar_0123abcd")).toBe("ar_0123abcd");
  });

  it("ignores anything else, and anything added to it", () => {
    for (const link of [
      "yam://access/requests/ar_0123abcd?approve=1",
      "yam://access/requests/ar_0123abcd#approve",
      "yam://access/requests/ar_0123abcd/approve",
      "yam://someone@access/requests/ar_0123abcd",
      "yam://access:1/requests/ar_0123abcd",
      "yam://access/requests/AR_0123ABCD",
      "yam://access/requests/ar_01",
      "yam://access/requests/",
      "yam://elsewhere/requests/ar_0123abcd",
      "https://access/requests/ar_0123abcd",
      "not a link",
    ]) expect(requestOfLink(link), link).toBeUndefined();
  });

  it("finds a link among the arguments Linux starts the app with", () => {
    expect(linkInArguments(["/opt/Yam/yam", "--no-sandbox", "yam://access/requests/ar_0123abcd"])).toBe("yam://access/requests/ar_0123abcd");
    expect(linkInArguments(["/opt/Yam/yam"])).toBeUndefined();
  });
});

/*
 * An approval link while the app runs, on Linux (W4-84): the desktop starts
 * the app again with the link as an argument, and with no lock on its profile
 * that was a second copy of Yam, with a window of its own, while the one the
 * person had open never heard of the link. macOS hands the running app
 * `open-url` (W4-63).
 */
describe("a second copy of the app hands what it was started with to the first, and quits (W4-84)", () => {
  /** An app as Electron gives it, with the lock taken or not, recording what is asked of it. */
  const fake = (locked: boolean, packaged = true): { app: OneCopyApp; exits: number[]; locks: () => number; second: () => ((argv: readonly string[]) => void) | undefined } => {
    const exits: number[] = [];
    let listener: ((argv: readonly string[]) => void) | undefined;
    let locks = 0;
    return {
      app: {
        packaged,
        lock: () => {
          locks += 1;
          return locked;
        },
        onSecond: (one) => (listener = one),
        exit: (code) => exits.push(code),
      },
      exits,
      locks: () => locks,
      second: () => listener,
    };
  };

  it("the first copy opens a link a second was started with, and comes forward", () => {
    const { app, exits, second } = fake(true);
    const opened: string[] = [];
    let shown = 0;
    expect(oneCopy(app, { open: (link) => opened.push(link), show: () => (shown += 1) })).toBe(true);
    expect(exits).toEqual([]);
    second()?.(["/opt/Yam/yam", "--no-sandbox", "--enable-crash-reporter", "yam://access/requests/ar_0123abcd"]);
    expect(opened).toEqual(["yam://access/requests/ar_0123abcd"]);
    expect(shown).toBe(1);
    // Started again with no link, as from the launcher: the one copy comes forward, and opens nothing.
    second()?.(["/opt/Yam/yam"]);
    expect(opened).toHaveLength(1);
    expect(shown).toBe(2);
  });

  it("a second copy quits before it opens anything", () => {
    const { app, exits, second } = fake(false);
    let called = 0;
    expect(oneCopy(app, { open: () => (called += 1), show: () => (called += 1) })).toBe(false);
    expect(exits).toEqual([0]);
    expect(second()).toBeUndefined();
    expect(called).toBe(0);
  });

  /*
   * The owner, 2026-10-30 (FIRST 4c): the lock stays in the packaged app
   * only. A run from source is named "Yam", as the person's own app is, so it
   * shares that profile: with the lock it would hand itself to the person's
   * app and quit. It takes no lock, listens for no later copy, and goes on.
   */
  it("a run from source takes no lock, listens for no later copy, and goes on, whatever another holds (W4-84)", () => {
    for (const locked of [true, false]) {
      const { app, exits, locks, second } = fake(locked, false);
      let called = 0;
      expect(oneCopy(app, { open: () => (called += 1), show: () => (called += 1) })).toBe(true);
      expect(locks()).toBe(0);
      expect(exits).toEqual([]);
      expect(second()).toBeUndefined();
      expect(called).toBe(0);
    }
  });

  it("is how the app starts, before it is ready, and the second copy goes no further", () => {
    expect(main).toMatch(/oneCopy\(\s*\{\s*packaged: app\.isPackaged,\s*lock: \(\) => app\.requestSingleInstanceLock\(\)/);
    expect(main).toContain('app.on("second-instance"');
    expect(main).toContain("open: openLink");
    // Before whenReady: a second copy opens no window, no log and no service.
    expect(main.indexOf("oneCopy(")).toBeLessThan(main.indexOf("void app.whenReady()"));
    expect(main).toMatch(/void app\.whenReady\(\)\.then\(\(\) => \{\s*if \(!firstCopy\) return;/);
  });
});
