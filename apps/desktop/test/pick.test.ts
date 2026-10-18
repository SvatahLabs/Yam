/**
 * Choosing a project's folder (`src/main/pick.ts`): the picker offers to make a
 * new folder, and a chosen folder that is not a project yet is made one with
 * `yam init --yes` before it opens.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { initArguments, needsInit, pickOptions } from "../src/main/pick.js";

const main = readFileSync(join(import.meta.dirname, "..", "src", "main", "index.ts"), "utf8");

describe("choosing a project's folder", () => {
  it("lets the person make a new folder in the project picker, and not in the file picker", () => {
    expect(pickOptions("directory").properties).toEqual(["openDirectory", "createDirectory"]);
    expect(pickOptions("file").properties).toEqual(["openFile"]);
    expect(pickOptions("directory").title).toBe("Open a Yam project");
  });

  it("starts a project only in a folder without yam.config.yaml", () => {
    const has = (files: string[]) => (path: string) => files.includes(path);
    expect(needsInit("/p/new", has([]))).toBe(true);
    expect(needsInit("/p/old", has([join("/p/old", "yam.config.yaml")]))).toBe(false);
  });

  it("starts it asking nothing, and never over a project (no --force)", () => {
    expect(initArguments("/app/yam/dist/bin.js", "/p/new")).toEqual(["/app/yam/dist/bin.js", "init", "/p/new", "--yes"]);
  });

  it("is what index.ts does with a folder chosen in the picker, and only there", () => {
    expect(main).toContain("pickOptions(picked)");
    expect(main).toMatch(/picked === "directory" && chosen !== null\) await initIfNeeded\(chosen\)/);
    // A recent project is opened as it is: app:openProject never starts one.
    const open = main.slice(main.indexOf('ipcMain.handle("app:openProject"'), main.indexOf('ipcMain.handle("app:serviceInfo"'));
    expect(open).not.toContain("initIfNeeded");
  });
});
