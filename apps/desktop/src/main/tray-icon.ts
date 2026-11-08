/**
 * The tray's icon (design §8, §16.2; CA-U04; W5-53), without Electron.
 *
 * On macOS it is a template image the menu bar tints to suit itself: Yam's
 * own mark, the brand kit's small drawing (`packages/ui/brand/yam-black-small.svg`:
 * leaf, stem and tuber), at 32 px for the menu bar's 16 pt at 2x. It was a
 * plain dot, and among a menu bar's other dots a person could not tell which
 * was Yam's without opening each (W5-1024). Linux and Windows draw an icon as it is, and their panels are dark
 * or light at the person's choice: the black dot was drawn on Ubuntu's black
 * top bar, (0,0,0) on (19,19,19), about 1.1:1 where WCAG 1.4.11 asks 3:1, and
 * the tray's menu — "Stop every agent", "Open Access" — had nowhere a person
 * could see to click.
 *
 * Off macOS the icon is the same dot in Yam's leaf green, `#406e4a`, inside a
 * white ring. The green reaches 3:1 on a black panel (3.1:1 on `#131313`) and
 * on a light one (5.3:1 on `#f2f2f2`); the ring reaches it on every panel
 * darker than mid-grey, where the green alone would not. So the dot's shape
 * reads on a panel of any shade, without knowing which the person chose. It
 * is a dot, not the mark, because the mark does not hold at 16 px with a ring
 * round it, and the brand kit allows the mark no outline
 * (`packages/ui/brand/README.md`). macOS draws the mark bare, as the kit asks,
 * and tints it itself.
 */
import { crc32, deflateSync } from "node:zlib";


/** Yam's leaf green, the mark's on a light background (`packages/ui/brand/yam-color-light-small.svg`). */
const GREEN = [0x40, 0x6e, 0x4a] as const;
const WHITE = [0xff, 0xff, 0xff] as const;

/** The tray's size, in pixels. */
const SIZE = 16;

/** Each pixel is sampled on a 4×4 grid, so the dot's edge is smooth. */
const GRID = 4;

/**
 * The dot off macOS: a green disc of 9 px inside a white ring 2 px wide, 13 px
 * across in all, on a 16 px square — as large as the template's dot.
 */
function ringedDot(): Uint8Array {
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  const centre = SIZE / 2;
  const outer = 6.5;
  const inner = 4.5;
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let sy = 0; sy < GRID; sy += 1) {
        for (let sx = 0; sx < GRID; sx += 1) {
          const distance = Math.hypot(x + (sx + 0.5) / GRID - centre, y + (sy + 0.5) / GRID - centre);
          if (distance > outer) continue;
          const colour = distance <= inner ? GREEN : WHITE;
          for (let c = 0; c < 3; c += 1) sum[c]! += colour[c]!;
          covered += 1;
        }
      }
      const at = (y * SIZE + x) * 4;
      if (covered === 0) continue;
      for (let c = 0; c < 3; c += 1) rgba[at + c] = Math.round(sum[c]! / covered);
      rgba[at + 3] = Math.round((covered / (GRID * GRID)) * 255);
    }
  }
  return rgba;
}

/** RGBA pixels as a PNG data URL: 8-bit, not interlaced, every row unfiltered. */
function pngDataUrl(width: number, height: number, rgba: Uint8Array): string {
  const chunk = (type: string, body: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    const typed = Buffer.concat([Buffer.from(type, "ascii"), body]);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(typed));
    return Buffer.concat([length, typed, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

/**
 * Yam's small mark, as `packages/ui/brand/yam-black-small.svg` draws it on its
 * 48-unit square: the leaf and the tuber filled, the stem stroked with round
 * ends. The tray-icon test holds these to the file, path for path.
 */
export const YAM_MARK = {
  fills: [
    "M30 10C26 3 18 5 20 12C22 17 28 19 32 23C35 17 42 14 41 8C40 3 32 3 30 10Z",
    "M23 28C28 29 29 34 24 39C20 44 12 46 8 42C5 39 9 34 14 31C18 28 20 27 23 28Z",
  ],
  stem: { d: "M32 22C32 30 23 23 23 30", width: 2.8 },
} as const;

/** The macOS template's size, in pixels: the menu bar's 16 pt at 2x. */
const MARK_SIZE = 32;

type Point = readonly [number, number];

/** An SVG path of absolute M, C and Z, as polylines: each cubic in 24 straight pieces. */
function polylines(d: string): Point[][] {
  const tokens = d.match(/[MCZ]|-?\d*\.?\d+/g) ?? [];
  const lines: Point[][] = [];
  let line: Point[] = [];
  let at = 0;
  const number = (): number => Number(tokens[at++]);
  while (at < tokens.length) {
    const command = tokens[at++];
    if (command === "M") {
      if (line.length > 0) lines.push(line);
      line = [[number(), number()]];
    } else if (command === "C") {
      const from = line.at(-1)!;
      const [c1, c2, to]: Point[] = [[number(), number()], [number(), number()], [number(), number()]];
      for (let step = 1; step <= 24; step += 1) {
        const t = step / 24;
        const u = 1 - t;
        const along = (k: 0 | 1): number => u * u * u * from[k] + 3 * u * u * t * c1![k] + 3 * u * t * t * c2![k] + t * t * t * to![k];
        line.push([along(0), along(1)]);
      }
    } else if (command === "Z") {
      line.push(line[0]!);
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

/** Whether a point is inside a closed polyline, by the non-zero rule SVG fills with. */
function inside(point: Point, polygon: readonly Point[]): boolean {
  let winding = 0;
  const [x, y] = point;
  for (let i = 0; i + 1 < polygon.length; i += 1) {
    const [x1, y1] = polygon[i]!;
    const [x2, y2] = polygon[i + 1]!;
    const side = (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1);
    if (y1 <= y && y2 > y && side > 0) winding += 1;
    else if (y1 > y && y2 <= y && side < 0) winding -= 1;
  }
  return winding !== 0;
}

/** How far a point is from a polyline. */
function distance(point: Point, line: readonly Point[]): number {
  let nearest = Infinity;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [ax, ay] = line[i]!;
    const [bx, by] = line[i + 1]!;
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - ax) * (bx - ax) + (point[1] - ay) * (by - ay)) / length));
    nearest = Math.min(nearest, Math.hypot(point[0] - (ax + t * (bx - ax)), point[1] - (ay + t * (by - ay))));
  }
  return nearest;
}

/** The mark in black, its edges smoothed on the 4×4 grid: a template image, whose alpha alone macOS reads. */
function markTemplate(): Uint8Array {
  const rgba = new Uint8Array(MARK_SIZE * MARK_SIZE * 4);
  const fills = YAM_MARK.fills.flatMap((d) => polylines(d));
  const stem = polylines(YAM_MARK.stem.d);
  const scale = 48 / MARK_SIZE;
  for (let y = 0; y < MARK_SIZE; y += 1) {
    for (let x = 0; x < MARK_SIZE; x += 1) {
      let covered = 0;
      for (let sy = 0; sy < GRID; sy += 1) {
        for (let sx = 0; sx < GRID; sx += 1) {
          const point: Point = [(x + (sx + 0.5) / GRID) * scale, (y + (sy + 0.5) / GRID) * scale];
          if (fills.some((one) => inside(point, one)) || stem.some((one) => distance(point, one) <= YAM_MARK.stem.width / 2)) covered += 1;
        }
      }
      rgba[(y * MARK_SIZE + x) * 4 + 3] = Math.round((covered / (GRID * GRID)) * 255);
    }
  }
  return rgba;
}

/** macOS's template image: Yam's mark in black, 32 px, for 16 pt at 2x (W5-1024). */
export const TRAY_TEMPLATE = pngDataUrl(MARK_SIZE, MARK_SIZE, markTemplate());

/**
 * The tray's icon on this platform: a PNG data URL, whether the system tints
 * it, and the scale its pixels are drawn at (2 on macOS: 32 px for 16 pt; 1
 * elsewhere: 16 px).
 */
export function trayIcon(platform: NodeJS.Platform): { readonly dataUrl: string; readonly template: boolean; readonly scaleFactor: number } {
  if (platform === "darwin") return { dataUrl: TRAY_TEMPLATE, template: true, scaleFactor: 2 };
  return { dataUrl: pngDataUrl(SIZE, SIZE, ringedDot()), template: false, scaleFactor: 1 };
}
