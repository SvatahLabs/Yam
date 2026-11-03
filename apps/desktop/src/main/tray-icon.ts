/**
 * The tray's icon (design §8, §16.2; CA-U04; W5-53), without Electron.
 *
 * On macOS it is a template image, a black dot the menu bar tints to suit
 * itself. Linux and Windows draw an icon as it is, and their panels are dark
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
 * (`packages/ui/brand/README.md`); and it is the dot macOS shows, so the tray
 * is one thing on every system.
 */
import { crc32, deflateSync } from "node:zlib";

/** A black dot the menu bar tints (macOS template image). */
export const TRAY_TEMPLATE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAlklEQVR42u2WwQ3AIAhFnccpug9TsIVTOBwLWA56tFEKhTT+5F2Myf+JgKR0dCTTxQCDHehnpspMYYhpE6jfydrm+GA6A7XMq8B8UD3NX4dABXPxc2RF88FWYRaDAGUnABkEoJ0h04xYGlZgGAC+rn5RN7gHcH8C9yJ0b8MQg8h9FLt/RiG+4xALSYiVLMRSGmItP/qnbhUcnwi1kKuMAAAAAElFTkSuQmCC";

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

/** The tray's icon on this platform: a PNG data URL, at 16 px once loaded, and whether the system tints it. */
export function trayIcon(platform: NodeJS.Platform): { readonly dataUrl: string; readonly template: boolean } {
  if (platform === "darwin") return { dataUrl: TRAY_TEMPLATE, template: true };
  return { dataUrl: pngDataUrl(SIZE, SIZE, ringedDot()), template: false };
}
