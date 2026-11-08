/**
 * The tray's icon is seen on the panel it sits on (W5-53; design §16.2,
 * CA-U04; WCAG 1.4.11).
 *
 * g1b's Ubuntu guest drew the tray icon as macOS's template image, a black
 * dot, on GNOME's black top bar: (0,0,0) on (19,19,19), about 1.1:1 where
 * WCAG 1.4.11 asks 3:1 (R/g1b/shots/proof1-60s-topbar-crop.png). Its menu
 * holds "Stop every agent" and "Open Access", and a person could not see
 * where to click. macOS tints a template image to its menu bar; Linux and
 * Windows draw it as it is.
 *
 * The icon's pixels are decoded here, with node:zlib and no Electron, and
 * composed over each panel as the tray composes them. A pixel is seen when it
 * reaches 3:1 against the panel; the icon is seen when such pixels surround
 * its centre in every direction, at least three sixteenths of its width out —
 * a shape a person can find, not a speck.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { TRAY_TEMPLATE, YAM_MARK, trayIcon } from "../src/main/tray-icon.js";

interface Decoded {
  readonly width: number;
  readonly height: number;
  /** RGBA, 8 bits each, row by row. */
  readonly rgba: Uint8Array;
}

/** A PNG data URL's pixels: 8-bit RGBA, not interlaced, which is what the tray's icons are. */
function decodePng(dataUrl: string): Decoded {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  expect(bytes.subarray(0, 8).toString("hex"), "not a PNG").toBe("89504e470d0a1a0a");
  let at = 8;
  let width = 0;
  let height = 0;
  const data: Buffer[] = [];
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("ascii", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      expect([body[8], body[9], body[12]], "bit depth, colour type, interlace").toEqual([8, 6, 0]);
    }
    if (type === "IDAT") data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * 4;
  const rgba = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? rgba[y * stride + x - 4]! : 0;
      const up = y > 0 ? rgba[(y - 1) * stride + x]! : 0;
      const corner = x >= 4 && y > 0 ? rgba[(y - 1) * stride + x - 4]! : 0;
      const guess = left + up - corner;
      const nearest =
        Math.abs(guess - left) <= Math.abs(guess - up) && Math.abs(guess - left) <= Math.abs(guess - corner)
          ? left
          : Math.abs(guess - up) <= Math.abs(guess - corner)
            ? up
            : corner;
      const add = [0, left, up, (left + up) >> 1, nearest][filter];
      expect(add, `row ${String(y)}'s filter ${String(filter)}`).toBeDefined();
      rgba[y * stride + x] = (raw[y * (stride + 1) + 1 + x]! + add!) & 0xff;
    }
  }
  return { width, height, rgba };
}

const channel = (value: number): number => {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: readonly number[]): number => 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);
/** WCAG's contrast ratio between two colours. */
const contrast = (one: readonly number[], other: readonly number[]): number => {
  const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (lighter! + 0.05) / (darker! + 0.05);
};

/** Whether the pixel at (x, y), composed over the panel, reaches 3:1 against it. */
function seenAt(icon: Decoded, x: number, y: number, panel: readonly number[]): boolean {
  const at = (y * icon.width + x) * 4;
  const alpha = icon.rgba[at + 3]! / 255;
  if (alpha === 0) return false;
  const composed = [0, 1, 2].map((c) => icon.rgba[at + c]! * alpha + panel[c]! * (1 - alpha));
  return contrast(composed, panel) >= 3;
}

/** The directions, of 72, in which no seen pixel lies at least three sixteenths of the icon's width from its centre. */
function unseenDirections(icon: Decoded, panel: readonly number[]): number[] {
  const centre = icon.width / 2;
  const unseen: number[] = [];
  for (let step = 0; step < 72; step += 1) {
    const angle = (step / 72) * 2 * Math.PI;
    let met = false;
    for (let r = (icon.width * 3) / 16; r < centre && !met; r += 0.25) {
      const x = Math.floor(centre + r * Math.cos(angle));
      const y = Math.floor(centre + r * Math.sin(angle));
      met = seenAt(icon, x, y, panel);
    }
    if (!met) unseen.push(step * 5);
  }
  return unseen;
}

const PANELS = {
  "Ubuntu's top bar, #131313 (g1b's frame)": [0x13, 0x13, 0x13],
  "a light panel, #f2f2f2": [0xf2, 0xf2, 0xf2],
  "a grey panel between them, #808080": [0x80, 0x80, 0x80],
} as const;

describe("the tray's icon is seen on the panel it sits on (W5-53, WCAG 1.4.11)", () => {
  it("is a test that the black template fails: macOS's, drawn as it is, is not seen on Ubuntu's top bar", () => {
    const dot = decodePng(TRAY_TEMPLATE);
    expect(unseenDirections(dot, PANELS["Ubuntu's top bar, #131313 (g1b's frame)"])).toHaveLength(72);
  });

  for (const platform of ["linux", "win32"] as const) {
    it(`on ${platform}, is seen all round on a dark panel, a light one and a grey one`, () => {
      const icon = decodePng(trayIcon(platform).dataUrl);
      for (const [panel, rgb] of Object.entries(PANELS)) {
        const unseen = unseenDirections(icon, rgb);
        expect(unseen.length, `on ${panel}, nothing reaches 3:1 in these directions (degrees): ${unseen.slice(0, 8).join(", ")}…`).toBe(0);
      }
    });

    it(`on ${platform}, is drawn as it is, at the tray's 16 px`, () => {
      const icon = trayIcon(platform);
      expect(icon.template).toBe(false);
      const decoded = decodePng(icon.dataUrl);
      expect([decoded.width, decoded.height]).toEqual([16, 16]);
    });
  }

  it("on macOS, keeps the template image the menu bar tints", () => {
    expect(trayIcon("darwin")).toMatchObject({ dataUrl: TRAY_TEMPLATE, template: true });
  });

  /*
   * On macOS the menu-bar item was a plain white dot among identical dots
   * (W5-1024; p2e's tray frames): a person could not tell which was Yam's
   * without opening each. It is Yam's own mark now, the brand kit's small
   * drawing (leaf, stem and tuber), still a template image so macOS tints it,
   * drawn at 32 px for the menu bar's 16 pt at 2x.
   */
  describe("on macOS, is Yam's mark, not a plain dot (W5-1024)", () => {
    const icon = trayIcon("darwin");
    const decoded = decodePng(icon.dataUrl);
    const alphaAt = (x: number, y: number): number => decoded.rgba[(y * decoded.width + x) * 4 + 3]!;
    /** A point of the brand's 48-unit drawing, in the icon's pixels. */
    const px = (unit: number): number => Math.floor((unit * decoded.width) / 48);

    it("is a 32 px template at scale 2, 16 pt in the menu bar, black where it is drawn", () => {
      expect(icon.template).toBe(true);
      expect(icon.scaleFactor).toBe(2);
      expect([decoded.width, decoded.height]).toEqual([32, 32]);
      for (let at = 0; at < decoded.rgba.length; at += 4) expect([decoded.rgba[at], decoded.rgba[at + 1], decoded.rgba[at + 2]]).toEqual([0, 0, 0]);
    });

    it("draws the leaf, the stem and the tuber where the mark has them, and leaves the rest clear", () => {
      // The leaf's middle (34, 10), the stem (27.5, 26.5), the tuber's middle (15, 37): drawn.
      expect(alphaAt(px(34), px(10))).toBe(255);
      expect(alphaAt(px(27.5), px(26.5))).toBeGreaterThan(128);
      expect(alphaAt(px(15), px(37))).toBe(255);
      // Below the leaf and right of the tuber (40, 40), above the tuber on the left (8, 14): clear, where a dot would be drawn.
      expect(alphaAt(px(40), px(40))).toBe(0);
      expect(alphaAt(px(8), px(14))).toBe(0);
    });

    it("is not a disc: its ink fills well under the π/4 of its bounds a disc does", () => {
      let [left, top, right, bottom, ink] = [decoded.width, decoded.height, -1, -1, 0];
      for (let y = 0; y < decoded.height; y += 1) {
        for (let x = 0; x < decoded.width; x += 1) {
          const alpha = alphaAt(x, y);
          if (alpha === 0) continue;
          ink += alpha / 255;
          [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
        }
      }
      const bounds = (right - left + 1) * (bottom - top + 1);
      expect(ink / bounds).toBeLessThan(0.55);
      // And it is as large as the menu bar's other items: most of the 16 pt square.
      expect(Math.min(right - left + 1, bottom - top + 1)).toBeGreaterThanOrEqual(24);
    });

    it("draws the brand kit's own small mark, path for path", () => {
      const svg = readFileSync(join(process.cwd(), "..", "..", "packages", "ui", "brand", "yam-black-small.svg"), "utf8");
      const paths = [...svg.matchAll(/ d="([^"]+)"/g)].map((one) => one[1]);
      expect(paths).toEqual([...YAM_MARK.fills.slice(0, 1), YAM_MARK.stem.d, ...YAM_MARK.fills.slice(1)]);
      expect(svg).toContain(`stroke-width="${String(YAM_MARK.stem.width)}"`);
    });
  });

  it("is the icon the main process gives its Tray", () => {
    const main = readFileSync(join(process.cwd(), "src", "main", "index.ts"), "utf8");
    expect(main).toContain("trayIcon(process.platform)");
    expect(main).not.toContain("data:image/png");
  });
});
