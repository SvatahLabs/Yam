/**
 * The capture helper as the broker sees it (live view, the first clip, "The
 * protocol"): a process it starts with pipes and one line, whose answer is held
 * to what was asked. The helper here is a stand-in, a script Node runs; nothing
 * in this file starts the real one or looks at a screen.
 */
import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureHelperPath, checkedClip, helperSource, type CaptureOutcome, type CaptureRequest } from "../src/index.js";

const folder = mkdtempSync(join(tmpdir(), "yam-capture-source-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const ASKED: CaptureRequest = { display: 1, windows: [{ id: 7, pid: 200 }], seconds: 1, fps: 4, frames: 4, longEdge: 1280, maxPixels: 12_300_000, mark: { id: 900, pid: 600 } };
const FRAME = { t: 0, width: 640, height: 400, windows: [{ id: 7, pid: 200, x: 0, y: 0, width: 640, height: 400 }], jpeg: "/9j/AAAA" };
const STARTED = JSON.stringify({ format: 2, kind: "started", at: 1, width: 640, height: 400, scale: 2 });
const clip = (extra: Record<string, unknown> = {}): string => JSON.stringify({ format: 2, kind: "clip", reason: "time", changed: true, frames: [FRAME], ...extra });

/** What Windows gives a program started with an empty environment all the same (libuv puts these back). */
const WINDOWS_OWN = ["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"];
/** The names a stand-in was given, without those its system adds by itself. */
const given = (names: string[]): string[] => (process.platform === "win32" ? names.filter((one) => !WINDOWS_OWN.includes(one.toUpperCase())) : names);

let n = 0;
/** A stand-in helper: it reads its line into a file, then does what `body` says with `say(text)`. */
function helper(body: string): { args: string[]; line: () => string; env: () => string; closed: string } {
  const file = join(folder, `helper-${String((n += 1))}.mjs`);
  writeFileSync(
    file,
    `import { writeFileSync } from "node:fs";
const say = (text) => process.stdout.write(text + "\\n");
let read = "";
process.stdin.on("data", (part) => {
  const first = !read.includes("\\n");
  read += part;
  if (!first || !read.includes("\\n")) return;
  writeFileSync(${JSON.stringify(`${file}.line`)}, read);
  writeFileSync(${JSON.stringify(`${file}.env`)}, JSON.stringify({ argv: process.argv.slice(2), env: Object.keys(process.env).filter((one) => !one.startsWith("__CF")) }));
  ${body}
});
process.stdin.on("end", () => { writeFileSync(${JSON.stringify(`${file}.closed`)}, "yes"); process.exit(0); });
`,
  );
  return { args: [file], line: () => readFileSync(`${file}.line`, "utf8"), env: () => readFileSync(`${file}.env`, "utf8"), closed: `${file}.closed` };
}
const take = async (body: string, options: Record<string, unknown> = {}): Promise<CaptureOutcome> =>
  await helperSource({ path: process.execPath, args: helper(body).args, ...options }).start(ASKED).done;
const say = (...lines: string[]): string => lines.map((one) => `say(${JSON.stringify(one)});`).join("");

describe("the helper as a source", () => {
  it("is given one line, no argument and no environment, and gives the whole clip", async () => {
    const stand = helper(say(STARTED, clip()));
    const outcome = await helperSource({ path: process.execPath, args: stand.args }).start(ASKED).done;
    expect(outcome).toEqual({ kind: "clip", reason: "time", changed: true, frames: [FRAME] });
    expect(stand.line().split("\n")).toHaveLength(2);
    expect(JSON.parse(stand.line())).toEqual({ format: 2, ...ASKED });
    const seen = JSON.parse(stand.env()) as { argv: string[]; env: string[] };
    expect({ argv: seen.argv, env: given(seen.env) }).toEqual({ argv: [], env: [] });
  });
  it("closes the helper's input at once when the clip is closed, and gives no frame", async () => {
    const stand = helper(say(STARTED));
    const capture = helperSource({ path: process.execPath, args: stand.args }).start(ASKED);
    await expect.poll(() => existsSync(`${stand.args[0]!}.line`)).toBe(true);
    capture.close();
    expect((await capture.done).kind).toBe("error");
    await expect.poll(() => existsSync(stand.closed)).toBe(true);
  });
  it("ends a helper that does not go when its input closes", async () => {
    const file = join(folder, "stays.mjs");
    writeFileSync(file, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(join(folder, "pid"))}, String(process.pid)); setInterval(() => {}, 1000);`);
    const capture = helperSource({ path: process.execPath, args: [file], exitMs: 100 }).start(ASKED);
    await expect.poll(() => existsSync(join(folder, "pid")) && readFileSync(join(folder, "pid"), "utf8") !== "").toBe(true);
    capture.close();
    expect((await capture.done).kind).toBe("error");
    const pid = Number(readFileSync(join(folder, "pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });
  it("passes on that the clip ended, and an error with its stage", async () => {
    expect(await take(say(STARTED, '{"format":2,"kind":"ended","reason":"locked"}'))).toEqual({ kind: "ended", reason: "locked" });
    expect(await take(say(STARTED, '{"format":2,"kind":"ended","reason":"mark"}'))).toEqual({ kind: "ended", reason: "mark" });
    expect(await take(say('{"format":2,"kind":"error","stage":"permission","message":"declined"}'))).toEqual({ kind: "error", stage: "permission", message: "declined" });
  });
  it("gives no frame for what it cannot read, and for what came out of order", async () => {
    for (const [what, body] of Object.entries({
      "no JSON": say(STARTED, "{not json"),
      "a kind it does not know": say(STARTED, '{"format":2,"kind":"frame"}'),
      "a field it does not know": say(STARTED, clip({ extra: 1 })),
      "another format": say(STARTED, clip({ format: 1 })),
      "a clip before it started": say(clip()),
      "a reason it does not know": say(STARTED, '{"format":2,"kind":"ended","reason":"because"}'),
    })) {
      expect(await take(body), what).toMatchObject({ kind: "error", stage: "answer" });
    }
  });
  it("gives no frame for a line longer than a clip may be", async () => {
    expect(await take(`${say(STARTED)} process.stdout.write("x".repeat(5000));`, { lineBytes: 4_000 })).toMatchObject({ kind: "error", stage: "answer" });
  });
  it("gives no frame when the helper ends, or says nothing in time", async () => {
    expect(await take(`${say(STARTED)} setTimeout(() => process.exit(0), 20);`)).toMatchObject({ kind: "error", stage: "exit" });
    expect(await take(say(STARTED), { graceMs: -800 })).toMatchObject({ kind: "error", stage: "time" });
  });
  it("is not there without a helper", async () => {
    const source = helperSource({ path: join(folder, "none") });
    expect(source.unavailable()).toMatch(/needs the Yam app/);
    expect((await source.start(ASKED).done).kind).toBe("error");
    expect(helperSource({ path: undefined }).unavailable()).toMatch(/needs the Yam app/);
  });
  it("is found from the app's own Node alone", () => {
    expect(captureHelperPath("/Applications/Yam.app/Contents/Resources/yam/node")).toBe("/Applications/Yam.app/Contents/Helpers/yam-capture");
    expect(captureHelperPath("/tmp/Yam Test.app/Contents/Resources/yam/node")).toBe("/tmp/Yam Test.app/Contents/Helpers/yam-capture");
    for (const other of ["/opt/homebrew/bin/node", "/Applications/Other.app/Contents/Resources/yam/node", "/Applications/Yam.app/Contents/Resources/yam/node-second", "/Applications/Yam.app/Contents/MacOS/Yam"]) {
      expect(captureHelperPath(other), other).toBeUndefined();
    }
  });
});

describe("a clip held to what was asked", () => {
  const given = (extra: Record<string, unknown>): CaptureOutcome => ({ kind: "clip", reason: "time", changed: false, frames: [FRAME], ...extra }) as CaptureOutcome;
  it("passes one that is", () => expect(checkedClip(ASKED, given({})).kind).toBe("clip"));
  it("is an error, with no frame, when it is not", () => {
    const wrong: Record<string, unknown[]> = {
      "more frames": Array.from({ length: 5 }, () => FRAME),
      "no frame": [],
      "a larger frame": [{ ...FRAME, width: 1281 }],
      "another window": [{ ...FRAME, windows: [{ ...FRAME.windows[0], id: 8 }] }],
      "the same window of another process": [{ ...FRAME, windows: [{ ...FRAME.windows[0], pid: 201 }] }],
      "no JPEG": [{ ...FRAME, jpeg: "iVBORw0KGgo=" }],
      "out of order": [{ ...FRAME, t: 5 }, FRAME],
      "a field unread": [{ ...FRAME, width: "640" }],
    };
    for (const [what, frames] of Object.entries(wrong)) {
      const outcome = checkedClip(ASKED, given({ frames }));
      expect(outcome, what).toMatchObject({ kind: "error", stage: "answer" });
      expect(JSON.stringify(outcome), what).not.toContain("/9j/");
    }
    expect(checkedClip({ ...ASKED, maxPixels: 100 }, given({})).kind).toBe("error");
  });
});
