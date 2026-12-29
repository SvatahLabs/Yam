/**
 * The speed study's pipeline bench (2026-12-18): what each stage of
 * `takeFrame` costs on a real screenshot, with no display. Runs only with
 * YAM_BENCH=1; writes a JSON report to YAM_BENCH_OUT when it is set.
 *
 * The image is the wave-5 evidence screenshot (2940×1630, Retina pixels):
 * real UI, so deflate and the scaler see what a desktop gives them. It is
 * tiled to the size of this Mac's display (3456×2234) for macOS, and cropped
 * to 1920×1080 for an X server.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { crc32 as zlibCrc32, deflateSync } from "node:zlib";
import { decodePng, encodePng } from "../src/png.js";
import { toPoints } from "../src/drivers/macos.js";
import { maskImage } from "../src/mask.js";
import { scaleImage } from "../src/scale.js";
import { planFrame, DEFAULT_MAX_LONG_EDGE, DEFAULT_MAX_PIXELS } from "../src/frames.js";
import type { GuardSet } from "../src/scope.js";
import type { RawImage, WindowInfo } from "../src/types.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SOURCE = join(ROOT, "docs/spec/surface-first/evidence/wave-5/packaged-surfaces.png");
const RUNS = Number(process.env["YAM_BENCH_RUNS"] ?? 7);

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.floor(sorted.length / 2)]! * 10) / 10;
};
function time<T>(run: () => T): { ms: number; value: T } {
  const times: number[] = [];
  let value!: T;
  for (let i = 0; i < RUNS; i += 1) {
    const at = performance.now();
    value = run();
    times.push(performance.now() - at);
  }
  return { ms: median(times), value };
}

/** The image tiled (or cropped) to a size: real content at any size. */
function sized(image: RawImage, width: number, height: number): RawImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = y % image.height;
    for (let x = 0; x < width; x += image.width) {
      const span = Math.min(image.width, width - x);
      data.set(image.data.subarray(sy * image.width * 4, (sy * image.width + span) * 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

const owner = (pid: number, executable: string) => ({ pid, start: `t${String(pid)}`, executable });
/** A desktop's table: the agent's app, a mail window it may not see, Yam's own window, a menu bar. */
function table(width: number, height: number): WindowInfo[] {
  const w = (id: string, who: ReturnType<typeof owner>, x: number, y: number, ww: number, hh: number): WindowInfo => ({ id, owner: who, bounds: { x, y, width: ww, height: hh }, overrideRedirect: false, opaque: true, visible: true });
  return [
    w("1", owner(100, "/usr/bin/editor"), 0, 0, Math.round(width * 0.7), height),
    w("2", owner(200, "/usr/bin/mail"), Math.round(width * 0.55), Math.round(height * 0.2), Math.round(width * 0.4), Math.round(height * 0.5)),
    w("3", owner(300, "/opt/Yam/yam"), width - 420, height - 300, 400, 280),
  ];
}
const GUARD: GuardSet = { view: { executables: ["/usr/bin/editor"] }, pointer: {}, keyboard: {}, excluded: { executables: ["/opt/Yam/yam"] } };

/** The PNG as encodePng makes it, but deflate at a given level and CRC from node:zlib: what a faster encoder would cost. */
function pngAt(image: RawImage, level: number): Buffer {
  const { width, height, data } = image;
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const line = y * (stride + 1);
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = line + 1 + x * 3;
      raw[to] = data[from]!;
      raw[to + 1] = data[from + 1]!;
      raw[to + 2] = data[from + 2]!;
    }
  }
  const idat = deflateSync(raw, { level });
  // The chunk CRC with node:zlib's crc32 (Node 22.2+).
  zlibCrc32(idat);
  return idat;
}

describe.skipIf(process.env["YAM_BENCH"] !== "1")("the capture pipeline, stage by stage (speed study)", () => {
  it("times decode, points, mask, scale, encode and transport", () => {
    const source = decodePng(readFileSync(SOURCE));
    const report: Record<string, unknown> = { runs: RUNS, node: process.version, platform: process.platform, arch: process.arch, source: `${String(source.width)}x${String(source.height)}` };

    // ── macOS: a Retina PNG from screencapture, base64 through the helper's JSON ──
    const retina = sized(source, 3456, 2234);
    const retinaPng = encodePng(retina);
    const retinaB64 = retinaPng.toString("base64");
    const mac: Record<string, unknown> = { pixels: "3456x2234", pngBytes: retinaPng.length, base64Chars: retinaB64.length };
    mac["jsonParse"] = time(() => JSON.parse(JSON.stringify({ png: retinaB64 }))).ms;
    mac["base64Decode"] = time(() => Buffer.from(retinaB64, "base64")).ms;
    const decoded = time(() => decodePng(Buffer.from(retinaB64, "base64")));
    mac["decodePng"] = decoded.ms;
    const points = time(() => toPoints(decoded.value, 1728, 1117, 2));
    mac["toPoints"] = points.ms;
    const macTable = table(1728, 1117);
    const masked = time(() => maskImage(points.value, { x: 0, y: 0 }, macTable, GUARD));
    mac["mask"] = masked.ms;
    const plan = planFrame({ width: 1728, height: 1117 }, { maxLongEdge: DEFAULT_MAX_LONG_EDGE, maxPixels: DEFAULT_MAX_PIXELS });
    const scaled = time(() => scaleImage(masked.value.image, plan.scale, plan.width, plan.height));
    mac["scale"] = scaled.ms;
    mac["plan"] = `${String(plan.width)}x${String(plan.height)}`;
    const png = time(() => encodePng(scaled.value));
    mac["encodePng"] = png.ms;
    mac["framePngBytes"] = png.value.length;
    mac["frameBase64"] = time(() => png.value.toString("base64")).ms;
    report["macos"] = mac;

    // ── X11: raw RGBA, base64 through the helper's JSON ──
    const screen = sized(source, 1920, 1080);
    const rgbaB64 = Buffer.from(screen.data).toString("base64");
    const x11: Record<string, unknown> = { pixels: "1920x1080", base64Chars: rgbaB64.length };
    x11["jsonParse"] = time(() => JSON.parse(JSON.stringify({ rgba: rgbaB64 }))).ms;
    x11["base64Decode"] = time(() => new Uint8Array(Buffer.from(rgbaB64, "base64"))).ms;
    const xMasked = time(() => maskImage(screen, { x: 0, y: 0 }, table(1920, 1080), GUARD));
    x11["mask"] = xMasked.ms;
    const xPlan = planFrame({ width: 1920, height: 1080 }, { maxLongEdge: DEFAULT_MAX_LONG_EDGE, maxPixels: DEFAULT_MAX_PIXELS });
    const xScaled = time(() => scaleImage(xMasked.value.image, xPlan.scale, xPlan.width, xPlan.height));
    x11["scale"] = xScaled.ms;
    x11["plan"] = `${String(xPlan.width)}x${String(xPlan.height)}`;
    const xPng = time(() => encodePng(xScaled.value));
    x11["encodePng"] = xPng.ms;
    x11["framePngBytes"] = xPng.value.length;
    report["x11"] = x11;

    // ── Encoding: deflate levels, and smaller frames (the model's own sizes) ──
    const unmasked = scaleImage(points.value, plan.scale, plan.width, plan.height);
    const encoding: Record<string, unknown> = {};
    for (const level of [1, 3, 6, 9]) {
      const one = time(() => pngAt(unmasked, level));
      encoding[`deflate${String(level)}`] = { ms: one.ms, idatBytes: one.value.length };
    }
    const crcTable = new Uint32Array(256).map((_, n) => {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    // png.ts's own CRC, byte by byte in JS, as encodePng runs it over the IDAT.
    encoding["jsCrc32"] = time(() => {
      let c = 0xffffffff;
      for (let i = 0; i < png.value.length; i += 1) c = crcTable[(c ^ png.value[i]!) & 0xff]! ^ (c >>> 8);
      return c;
    }).ms;
    encoding["zlibCrc32"] = time(() => zlibCrc32(png.value)).ms;
    for (const [w, h] of [[1280, 827], [1024, 661]] as const) {
      const small = scaleImage(points.value, 1728 / w, w, h);
      const one = time(() => encodePng(small));
      encoding[`png${String(w)}`] = { ms: one.ms, bytes: one.value.length, scaleMs: time(() => scaleImage(points.value, 1728 / w, w, h)).ms };
    }
    report["encoding"] = encoding;

    const out = process.env["YAM_BENCH_OUT"];
    if (out !== undefined) {
      writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
      // The frame as the agent gets it, for the JPEG/WebP size comparison outside Node.
      writeFileSync(`${out}.frame.png`, encodePng(unmasked));
    }
    expect(png.value.length).toBeGreaterThan(0);
  }, 300_000);
});
