/**
 * The windows a live clip may show, as the display adapter lists them (live
 * view, the first clip): those the guard set's `view` covers on the one
 * display the session holds, front-most first, with the process that owns
 * each. A window whose owner is known only by its pid is none of them: `*`
 * covers it for a screenshot, and live view shows only what is known.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DisplayGuardSet } from "@svatah/yam-surface";
import type { Monitor } from "../src/types.js";
import { createDisplaySurface } from "../src/index.js";
import { FakeDriver, FakeScreen } from "../src/drivers/fake.js";

const dirs: string[] = [];
afterEach(() => {
  for (const one of dirs.splice(0)) rmSync(one, { recursive: true, force: true });
});
const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-live-windows-"));
  dirs.push(dir);
  return dir;
};
const monitor = (id: string, x: number, alias?: string): Monitor => ({ id, ...(alias === undefined ? {} : { alias }), name: id, bounds: { x, y: 0, width: 1280, height: 800 }, scaleFactor: 1, primary: id === "primary" }) as Monitor;
const EDITOR = { pid: 10, start: "t10", executable: "/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit" };
const NOTES = { pid: 20, start: "t20", executable: "/Applications/Notes.app/Contents/MacOS/Notes", name: "Notes" };
const everything: DisplayGuardSet = { view: { all: true }, pointer: { all: true }, keyboard: { all: true }, excluded: {} } as DisplayGuardSet;
const at = (x: number) => ({ x, y: 0, width: 600, height: 400 });

function desk(platform: NodeJS.Platform = "darwin") {
  const screen = new FakeScreen([monitor("primary", 0, "1"), monitor("2", 1280)]);
  const open = (owner: Record<string, unknown>, x: number): number => Number(screen.open({ owner: owner as never, bounds: at(x), colour: [1, 2, 3], title: "a window" }));
  const ids = { notes: open(NOTES, 0), editor: open(EDITOR, 300), other: open(EDITOR, 1280), nameless: open({ pid: 30, start: "t30" }, 100) };
  return { ids, surface: createDisplaySurface({ platform, env: platform === "linux" ? { DISPLAY: ":0" } : {}, driver: () => new FakeDriver(screen) }) };
}

describe("the windows a live clip may show", () => {
  it("are those on the session's own display, front-most first, by the window system's numbers", async () => {
    const { ids, surface } = desk();
    await surface.openDisplay({ id: "primary", stateDir: stateDir() });
    const listed = await surface.liveWindows(everything);
    expect(listed?.display).toBe(1);
    expect(listed?.windows.map((one) => [one.id, one.owner.pid])).toEqual([[ids.editor, 10], [ids.notes, 20]]);
    await surface.close();
  });
  it("are never one whose owner is known only by its pid, though the guard set covers everything", async () => {
    const { ids, surface } = desk();
    await surface.openDisplay({ id: "primary", stateDir: stateDir() });
    expect((await surface.liveWindows(everything))?.windows.map((one) => one.id)).not.toContain(ids.nameless);
    await surface.close();
  });
  it("are those `view` covers alone", async () => {
    const { ids, surface } = desk();
    await surface.openDisplay({ id: "primary", stateDir: stateDir() });
    expect((await surface.liveWindows({ ...everything, view: { names: ["notes"] } } as DisplayGuardSet))?.windows.map((one) => one.id)).toEqual([ids.notes]);
    await surface.close();
  });
  it("are those of the second display for a session that holds it", async () => {
    const { ids, surface } = desk();
    await surface.openDisplay({ id: "primary", monitor: "2", stateDir: stateDir() });
    expect(await surface.liveWindows(everything)).toMatchObject({ display: 2, windows: [{ id: ids.other }] });
    await surface.close();
  });
  it("are none anywhere but macOS", async () => {
    const { surface } = desk("linux");
    await surface.openDisplay({ id: "primary", stateDir: stateDir() });
    expect(await surface.liveWindows(everything)).toBeUndefined();
    await surface.close();
  });
});
