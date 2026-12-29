/**
 * PNG, on `node:zlib` (computer-control design §11; CA-K02).
 *
 * The display adapter masks and scales raw pixels and writes the result as a
 * PNG; it reads PNGs back in its tests and its verifier's. No dependency: a
 * PNG is a signature, chunks with a CRC, and zlib-compressed scanlines with a
 * filter byte each.
 *
 * Not shared with the Appium adapter's (`packages/adapter-appium/src/mask.ts`):
 * that one rewrites a device's PNG in place to paint boxes and exports only
 * that, and one adapter importing another would tie their releases together
 * and pull the Appium adapter's peers into every install of this one. Both
 * refuse what they cannot read rather than guessing.
 *
 * What it writes: 8-bit RGB (colour type 2) when every pixel is opaque, 8-bit
 * RGBA (type 6) otherwise, not interlaced, filter 0 on every line. What it
 * reads: 8-bit grey, RGB, palette, grey with alpha and RGBA, not interlaced,
 * every filter, with palette transparency and a grey or RGB colour key
 * (W3A-15). It refuses 1-, 2-, 4- and 16-bit
 * samples, interlacing, a bad CRC, a missing chunk and trailing garbage in
 * the image data — each with what was wrong.
 */
import * as zlib from "node:zlib";
import { OPAQUE, wordsOf } from "./pixels.js";
import type { RawImage } from "./types.js";

export class UnsupportedPng extends Error {
  constructor(why: string) {
    super(`This PNG cannot be read here: ${why}.`);
    this.name = "UnsupportedPng";
  }
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** Node's own CRC, where it has one (22.2 and later): the package runs on 22.0. */
const nativeCrc32: ((data: Uint8Array, value?: number) => number) | undefined = (zlib as { crc32?: (data: Uint8Array, value?: number) => number }).crc32;

function crc32(...parts: Buffer[]): number {
  return nativeCrc32 === undefined ? tableCrc32(...parts) : parts.reduce((value, part) => nativeCrc32(part, value), 0);
}

/** The same sum in JavaScript, for a Node without its own. */
export function tableCrc32(...parts: Buffer[]): number {
  let c = 0xffffffff;
  for (const part of parts) for (let i = 0; i < part.length; i += 1) c = CRC_TABLE[(c ^ part[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(head.subarray(4), data), 0);
  return Buffer.concat([head, data, tail]);
}

/**
 * How hard the image data is compressed. A frame is written once, read once
 * and deleted, so the time to make it counts and its last few bytes do not:
 * on a real screenshot level 3 took 16.6 ms and 244 kB, zlib's default of 6
 * took 38.2 ms and 223 kB (the speed study, 2026-12-18). The pixels are the
 * same at any level.
 */
export const DEFLATE_LEVEL = 3;

/** Encode raw RGBA as a PNG. */
export function encodePng(image: RawImage): Buffer {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new RangeError("A PNG needs a whole, positive size.");
  if (data.length !== width * height * 4) throw new RangeError(`${String(width)}×${String(height)} RGBA is ${String(width * height * 4)} bytes; this is ${String(data.length)}.`);
  const words = wordsOf(data);
  const alpha = OPAQUE | 0;
  let opaque = true;
  for (let p = 0; p < words.length; p += 1) {
    if ((words[p]! & alpha) !== alpha) {
      opaque = false;
      break;
    }
  }
  const channels = opaque ? 3 : 4;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const line = y * (stride + 1);
    raw[line] = 0;
    if (opaque) {
      const end = line + 1 + stride;
      for (let from = y * width * 4, to = line + 1; to < end; from += 4, to += 3) {
        raw[to] = data[from]!;
        raw[to + 1] = data[from + 1]!;
        raw[to + 2] = data[from + 2]!;
      }
    } else {
      raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), line + 1);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = opaque ? 2 : 6; // colour type
  header[10] = 0; // compression
  header[11] = 0; // filter method
  header[12] = 0; // no interlace
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw, { level: DEFLATE_LEVEL })), chunk("IEND", Buffer.alloc(0))]);
}

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** A PNG read as far as its filtered lines: everything about it checked but the filter bytes. */
interface FilteredPng {
  readonly width: number;
  readonly height: number;
  readonly colour: number;
  readonly channels: number;
  /** Each line: its filter byte, then `width * channels` bytes. */
  readonly raw: Buffer;
  readonly palette: Buffer | undefined;
  readonly transparency: Buffer | undefined;
}

/** The most `inflateSync` is given to write into at once, whatever size a header claims. */
const INFLATE_CHUNK_MAX = 64 * 1024 * 1024;

/**
 * Undo the filters of the bytes `first`, `first + step`, … of every line. At
 * 8 bits a sample a filter reads only the same channel of the pixel to the
 * left, above, and above left, so one channel can be undone without the rest:
 * `step` 1 is every byte, `step` = `channels` one channel, packed.
 *
 * One loop for each filter, with a line's first pixel and the first line
 * (nothing to the left; nothing above) taken apart: this runs over every byte
 * of a display, and deciding the filter at each byte was most of a decode.
 */
function unfilter(png: FilteredPng, only?: number): Uint8Array {
  const { raw, height, width, channels } = png;
  const lineIn = width * channels + 1;
  const step = only === undefined ? 1 : channels;
  const first = only ?? 0;
  /** How far back the pixel to the left is, in what is written. */
  const left = only === undefined ? channels : 1;
  const stride = only === undefined ? width * channels : width;
  const lines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * lineIn]!;
    let from = y * lineIn + 1 + first;
    let to = y * stride;
    const start = to + left;
    const end = to + stride;
    // A Uint8Array keeps the low eight bits of what is put in it, which is the sum PNG means.
    if (filter === 0 || (filter === 2 && y === 0)) {
      if (step === 1) lines.set(raw.subarray(from, from + stride), to);
      else for (; to < end; to += 1, from += step) lines[to] = raw[from]!;
    } else if (filter === 1 || (filter === 4 && y === 0)) {
      // Paeth with nothing above is the byte to the left.
      for (; to < start; to += 1, from += step) lines[to] = raw[from]!;
      for (; to < end; to += 1, from += step) lines[to] = raw[from]! + lines[to - left]!;
    } else if (filter === 2) {
      for (; to < end; to += 1, from += step) lines[to] = raw[from]! + lines[to - stride]!;
    } else if (filter === 3 && y === 0) {
      for (; to < start; to += 1, from += step) lines[to] = raw[from]!;
      for (; to < end; to += 1, from += step) lines[to] = raw[from]! + (lines[to - left]! >> 1);
    } else if (filter === 3) {
      for (; to < start; to += 1, from += step) lines[to] = raw[from]! + (lines[to - stride]! >> 1);
      for (; to < end; to += 1, from += step) lines[to] = raw[from]! + ((lines[to - left]! + lines[to - stride]!) >> 1);
    } else if (filter === 4) {
      // Paeth with nothing to the left is the byte above.
      for (; to < start; to += 1, from += step) lines[to] = raw[from]! + lines[to - stride]!;
      for (; to < end; to += 1, from += step) {
        const a = lines[to - left]!;
        const b = lines[to - stride]!;
        const c = lines[to - stride - left]!;
        const toA = b - c;
        const toB = a - c;
        const toC = toA + toB;
        const pa = toA < 0 ? -toA : toA;
        const pb = toB < 0 ? -toB : toB;
        const pc = toC < 0 ? -toC : toC;
        lines[to] = raw[from]! + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
    } else throw new UnsupportedPng(`line ${String(y)} uses filter type ${String(filter)}`);
  }
  return lines;
}

/** Read a PNG as far as its filtered lines, or refuse it and say why. */
function readPng(png: Uint8Array): FilteredPng {
  const buffer = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  if (buffer.length < SIGNATURE.length || !buffer.subarray(0, 8).equals(SIGNATURE)) throw new UnsupportedPng("it does not start with the PNG signature");
  let offset = 8;
  let header: Buffer | undefined;
  let palette: Buffer | undefined;
  let transparency: Buffer | undefined;
  const idat: Buffer[] = [];
  let ended = false;
  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) throw new UnsupportedPng("a chunk is cut short");
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    if (offset + 12 + length > buffer.length) throw new UnsupportedPng(`the ${type} chunk is cut short`);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    const crc = buffer.readUInt32BE(offset + 8 + length);
    if (crc !== crc32(buffer.subarray(offset + 4, offset + 8), data)) throw new UnsupportedPng(`the ${type} chunk's checksum is wrong`);
    if (header === undefined && type !== "IHDR") throw new UnsupportedPng("its first chunk is not IHDR");
    if (type === "IHDR") header = data;
    else if (type === "PLTE") palette = data;
    else if (type === "tRNS") transparency = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") {
      ended = true;
      break;
    }
    offset += 12 + length;
  }
  if (header === undefined || header.length !== 13) throw new UnsupportedPng("it has no header");
  if (!ended) throw new UnsupportedPng("it has no end");
  if (idat.length === 0) throw new UnsupportedPng("it has no image data");
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const depth = header[8]!;
  const colour = header[9]!;
  if (width === 0 || height === 0 || width * height > 100_000_000) throw new UnsupportedPng(`its size, ${String(width)}×${String(height)}, is not one this reads`);
  if (header[10] !== 0 || header[11] !== 0) throw new UnsupportedPng("it uses a compression or filter method PNG does not define");
  if (header[12] !== 0) throw new UnsupportedPng("it is interlaced");
  if (depth !== 8) throw new UnsupportedPng(`its samples are ${String(depth)}-bit, and this reads 8-bit only`);
  const channels = CHANNELS[colour];
  if (channels === undefined) throw new UnsupportedPng(`colour type ${String(colour)} is not a PNG colour type`);
  if (colour === 3 && (palette === undefined || palette.length % 3 !== 0)) throw new UnsupportedPng("it uses a palette and has none");
  const stride = width * channels;
  let raw: Buffer;
  try {
    // Into one buffer of the size it needs: by zlib's default it comes in 16 kB pieces, joined at the end.
    raw = zlib.inflateSync(idat.length === 1 ? idat[0]! : Buffer.concat(idat), { chunkSize: Math.min(INFLATE_CHUNK_MAX, (stride + 1) * height + 64) });
  } catch (error) {
    throw new UnsupportedPng(`its image data does not decompress (${error instanceof Error ? error.message : String(error)})`);
  }
  if (raw.length !== (stride + 1) * height) throw new UnsupportedPng(`its image data is ${String(raw.length)} bytes, not the ${String((stride + 1) * height)} its size needs`);
  return { width, height, colour, channels, raw, palette, transparency };
}

/** Decode a PNG to raw RGBA, or refuse it and say why. */
export function decodePng(png: Uint8Array): RawImage {
  const read = readPng(png);
  const { width, height, colour, channels, palette, transparency } = read;
  const lines = unfilter(read);
  // RGBA as it is, which is what macOS's screencapture writes.
  if (colour === 6) return { width, height, data: lines };
  /*
   * A colour key on grey and RGB (W3A-15): tRNS names the one sample value that
   * is transparent, as 16-bit values whose low byte is the 8-bit sample. It was
   * read and used only for a palette, so a keyed pixel came back opaque.
   */
  let greyKey: number | undefined;
  let rgbKey: readonly [number, number, number] | undefined;
  if (transparency !== undefined && colour === 0) {
    if (transparency.length !== 2) throw new UnsupportedPng("its transparency for grey is not one two-byte value");
    greyKey = transparency.readUInt16BE(0);
  }
  if (transparency !== undefined && colour === 2) {
    if (transparency.length !== 6) throw new UnsupportedPng("its transparency for RGB is not three two-byte values");
    rgbKey = [transparency.readUInt16BE(0), transparency.readUInt16BE(2), transparency.readUInt16BE(4)];
  }
  const out = new Uint8Array(width * height * 4);
  if (colour === 2 && rgbKey === undefined) {
    for (let at = 0, o = 0; o < out.length; at += 3, o += 4) {
      out[o] = lines[at]!;
      out[o + 1] = lines[at + 1]!;
      out[o + 2] = lines[at + 2]!;
      out[o + 3] = 255;
    }
    return { width, height, data: out };
  }
  for (let p = 0; p < width * height; p += 1) {
    const at = p * channels;
    const o = p * 4;
    switch (colour) {
      case 0:
        out[o] = out[o + 1] = out[o + 2] = lines[at]!;
        out[o + 3] = greyKey !== undefined && lines[at] === greyKey ? 0 : 255;
        break;
      case 2:
        out[o] = lines[at]!;
        out[o + 1] = lines[at + 1]!;
        out[o + 2] = lines[at + 2]!;
        out[o + 3] = rgbKey !== undefined && lines[at] === rgbKey[0] && lines[at + 1] === rgbKey[1] && lines[at + 2] === rgbKey[2] ? 0 : 255;
        break;
      case 3: {
        const index = lines[at]!;
        if (index * 3 + 2 >= palette!.length) throw new UnsupportedPng(`a pixel names palette entry ${String(index)}, which is not there`);
        out[o] = palette![index * 3]!;
        out[o + 1] = palette![index * 3 + 1]!;
        out[o + 2] = palette![index * 3 + 2]!;
        out[o + 3] = transparency !== undefined && index < transparency.length ? transparency[index]! : 255;
        break;
      }
      default: // grey with alpha: 6 is answered above, and no other is let in
        out[o] = out[o + 1] = out[o + 2] = lines[at]!;
        out[o + 3] = lines[at + 1]!;
    }
  }
  return { width, height, data: out };
}

/**
 * A PNG's alpha alone, one byte a pixel, as `decodePng` would read it, or
 * refused as it would be. For RGBA — a window captured alone — only that
 * channel is undone, a quarter of the work.
 */
export function decodeAlpha(png: Uint8Array): { readonly width: number; readonly height: number; readonly alpha: Uint8Array } {
  const read = readPng(png);
  const { width, height, colour } = read;
  if (colour === 4 || colour === 6) return { width, height, alpha: unfilter(read, colour === 6 ? 3 : 1) };
  const { data } = decodePng(png);
  const alpha = new Uint8Array(width * height);
  for (let p = 0; p < alpha.length; p += 1) alpha[p] = data[p * 4 + 3]!;
  return { width, height, alpha };
}

/** The chunks a PNG's pixels are read from; the rest (its colour profile, when it was made) says nothing of them. */
const PIXEL_CHUNKS: ReadonlySet<string> = new Set(["IHDR", "PLTE", "tRNS", "IDAT"]);

/**
 * What a PNG's pixels are read from, as bytes, without reading them: two PNGs
 * with the same are the same image. The same image can still differ here.
 */
export function pixelChunks(png: Uint8Array): Buffer {
  const buffer = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  if (buffer.length < SIGNATURE.length || !buffer.subarray(0, 8).equals(SIGNATURE)) throw new UnsupportedPng("it does not start with the PNG signature");
  const parts: Buffer[] = [];
  for (let offset = 8; offset < buffer.length; ) {
    if (offset + 12 > buffer.length) throw new UnsupportedPng("a chunk is cut short");
    const end = offset + 12 + buffer.readUInt32BE(offset);
    if (end > buffer.length) throw new UnsupportedPng("a chunk is cut short");
    if (PIXEL_CHUNKS.has(buffer.toString("ascii", offset + 4, offset + 8))) parts.push(buffer.subarray(offset, end));
    offset = end;
  }
  return Buffer.concat(parts);
}
