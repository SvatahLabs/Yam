/**
 * One look on X11 (design §12.5), without an X server.
 *
 * The settle after a batch asks only whether the screen has stopped changing.
 * The helper answers that with a sum and no pixels. Its own section for it
 * runs here in python3 under a stand-in for libX11, and is held to what a look
 * was before it: an `ImageLook` of the whole capture of the same pixels. Then
 * the driver, against a fake helper. On a real X server, with a compositor and
 * Yam's mark, it is `test/x11/look.test.ts`.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ImageLook } from "../src/driver.js";
import { findPython, X11Driver } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

const START = "# ── One look (design §12.5)";
const END = "# ── end of the look";

function section(): string {
  const from = X11_HELPER.indexOf(START);
  const to = X11_HELPER.indexOf(END);
  if (from < 0 || to < from) throw new Error("the helper has no section for one look");
  return X11_HELPER.slice(from, to);
}

/** What the section needs from the rest of the helper: an X server that gives the image a scenario made, and counts what is freed. */
const PRELUDE = String.raw`
import base64, ctypes, hashlib, json, sys, time
class Im(ctypes.Structure):
    _fields_ = [("byte_order", ctypes.c_int), ("bytes_per_line", ctypes.c_int), ("height", ctypes.c_int), ("data", ctypes.c_void_p)]
GIVEN, FREED, TAKEN = [None], [], []
class X11(object):
    def XGetImage(self, d, r, x, y, w, h, planes, form):
        TAKEN.append([x, y, w, h])
        return GIVEN[0]
    def XFree(self, p):
        FREED.append(1)
x11, dpy, root = X11(), None, 0
REFUSED = [None]
def unreadable(im):
    return REFUSED[0]
SIZE = [0, 0]
def rectangle_of(wanted):
    return (0, 0, SIZE[0], SIZE[1]) if wanted == "primary" else None
def no_monitor(wanted):
    return {"ok": False, "error": "no-monitor"}
def give(raw, w, h, order, stride):
    """An XImage of these R, G, B, A bytes, laid out as a server of this byte order and row length sends it."""
    rows = []
    for y in range(h):
        row = raw[y * w * 4:(y + 1) * w * 4]
        out = bytearray(stride)
        at = (2, 1, 0) if order == 0 else (1, 2, 3)
        for c in range(3):
            out[at[c]:w * 4:4] = row[c::4]
        out[3 if order == 0 else 0:w * 4:4] = b"\x5a" * w  # the unused byte, which a server may leave as anything
        rows.append(bytes(out))
    data = ctypes.create_string_buffer(b"".join(rows), stride * h)
    im = Im(order, stride, h, ctypes.cast(data, ctypes.c_void_p))
    KEPT.append(data)
    SIZE[:] = [w, h]
    GIVEN[0] = ctypes.pointer(im)
KEPT = []
`;

const python = findPython();
const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function scenario(body: string, input = ""): unknown {
  const run = spawnSync(python!, ["-I", "-c", `${PRELUDE}\n${section()}\n${body}`], { encoding: "utf8", input, env: { PATH: "/usr/bin:/bin" } });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1)!);
}

const W = 53;
const H = 31;
/** A picture with a pattern of its own, opaque, as a capture's is. */
function picture(change?: (data: Uint8Array) => void): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let at = 0; at < data.length; at += 1) data[at] = at % 4 === 3 ? 255 : (at * 7 + (at >> 5)) & 0xff;
  change?.(data);
  return data;
}

describe.skipIf(python === undefined)("the X11 helper's look", () => {
  const looksAt = (pictures: readonly Uint8Array[], layout: { order: 0 | 1; stride: number }): string[] =>
    scenario(
      String.raw`
told = json.loads(sys.stdin.read())
seen = []
for one in told["pictures"]:
    give(base64.b64decode(one), told["w"], told["h"], told["order"], told["stride"])
    answer = look({"monitor": "primary"})
    assert answer["ok"] and sorted(answer) == ["clocks", "ok", "seen"], answer
    seen.append(answer["seen"])
print(json.dumps(seen))`,
      JSON.stringify({ w: W, h: H, ...layout, pictures: pictures.map((one) => Buffer.from(one).toString("base64")) }),
    ) as string[];

  for (const [name, layout] of [
    ["blue first, rows end to end", { order: 0, stride: W * 4 }],
    ["blue first, rows with padding", { order: 0, stride: W * 4 + 12 }],
    ["red first, rows end to end", { order: 1, stride: W * 4 }],
    ["red first, rows with padding", { order: 1, stride: W * 4 + 12 }],
  ] as const) {
    /*
     * One byte of the picture changed, in turn for 400 bytes in a row: the
     * helper says "the same" for exactly the ones a whole capture's look did.
     * 400 is past one turn of the step (97) through R, G, B and A (388).
     */
    it(`calls the same screens the same as a look at the whole capture did (${name})`, () => {
      const changed = Array.from({ length: 400 }, (_, at) => at + 1200).filter((at) => at % 4 !== 3);
      const pictures = [picture(), picture(), ...changed.map((at) => picture((data) => (data[at] = data[at]! ^ 0x80)))];
      const asBefore = pictures.map((data) => new ImageLook(() => ({ width: W, height: H, data })));
      const seen = looksAt(pictures, layout);
      const same = seen.map((one) => one === seen[0]);
      expect(same).toEqual(asBefore.map((one) => one.sameAs(asBefore[0]!)));
      // Both kinds are there: a change the step falls on in each of R, G and B, and many it does not.
      const noticed = changed.filter((_, index) => !same[index + 2]);
      expect(new Set(noticed.map((at) => at % 4))).toEqual(new Set([0, 1, 2]));
      expect(noticed.every((at) => at % 97 === 0)).toBe(true);
      expect(same[1]).toBe(true);
    });
  }

  it("tells a screen of another size from one of the same bytes", () => {
    const got = scenario(String.raw`
raw = b"\x10\x20\x30\xff" * 800
give(raw, 40, 20, 0, 160)
one = look({"monitor": "primary"})["seen"]
give(raw, 20, 40, 0, 80)
print(json.dumps([one, look({"monitor": "primary"})["seen"]]))`) as string[];
    expect(got[0]).not.toBe(got[1]);
  });

  it("lets go of the image on every way out, and says why when there is none to read", () => {
    const got = scenario(String.raw`
give(b"\x10\x20\x30\xff" * 800, 40, 20, 0, 160)
look({"monitor": "primary"})
read = len(FREED)
REFUSED[0] = {"ok": False, "error": "depth"}
refused = look({"monitor": "primary"})
freed = len(FREED)
GIVEN[0] = None
nothing = look({"monitor": "primary"})
print(json.dumps({"read": read, "refused": refused, "freed": freed, "nothing": nothing, "after": len(FREED), "other": look({"monitor": "HDMI-9"}), "taken": len(TAKEN)}))`);
    expect(got).toEqual({
      read: 2,
      refused: { ok: false, error: "depth" },
      freed: 4,
      nothing: { ok: false, error: "capture", message: "The X server did not give an image of the screen." },
      after: 4,
      other: { ok: false, error: "no-monitor" },
      taken: 3, // none for a monitor that is not there
    });
  });
});

/** A fake helper: answers a look as the file beside it says, and notes each request. */
const FAKE = String.raw`
const fs = require("node:fs");
const folder = process.argv[4];
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
say({ hello: true, ok: true, pid: process.pid });
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() === "") continue;
    const request = JSON.parse(line);
    fs.appendFileSync(folder + "/asked", JSON.stringify({ op: request.op, monitor: request.monitor }) + "\n");
    say({ id: request.id, ...JSON.parse(fs.readFileSync(folder + "/look.json", "utf8")) });
  }
});
process.stdin.on("end", () => process.exit(0));
`;

describe.skipIf(process.platform === "win32")("the X11 driver's look", () => {
  it("asks the helper for a look and no capture, and compares what it saw", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-x11-look-"));
    dirs.push(dir);
    writeFileSync(join(dir, "python3"), `#!${process.execPath}\n${FAKE}`);
    chmodSync(join(dir, "python3"), 0o755);
    appendFileSync(join(dir, "asked"), "");
    const answer = (one: object): void => writeFileSync(join(dir, "look.json"), JSON.stringify(one));
    const driver = new X11Driver({ display: ":99", python: [join(dir, "python3")], script: dir });
    try {
      answer({ ok: true, seen: "40x20:aa" });
      const first = await driver.look("primary");
      expect((await driver.look("primary")).sameAs(first)).toBe(true);
      answer({ ok: true, seen: "40x20:ab" });
      expect((await driver.look("primary")).sameAs(first)).toBe(false);
      // A look of another kind is never the same: the settle then looks again.
      expect(first.sameAs(new ImageLook(() => ({ width: 40, height: 20, data: new Uint8Array(3200) })))).toBe(false);
      answer({ ok: false, error: "capture", message: "The X server did not give an image of the screen." });
      await expect(driver.look("primary")).rejects.toThrow("did not give an image");
      const asked = readFileSync(join(dir, "asked"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { op: string; monitor?: string }).filter((one) => one.op !== "shutdown");
      expect(asked).toEqual(Array.from({ length: 4 }, () => ({ op: "look", monitor: "primary" })));
    } finally {
      await driver.close?.();
    }
  });
});
