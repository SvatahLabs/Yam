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
import { deflateSync, inflateSync } from "node:zlib";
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

function crc32(...parts: Buffer[]): number {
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

/** Encode raw RGBA as a PNG. */
export function encodePng(image: RawImage): Buffer {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new RangeError("A PNG needs a whole, positive size.");
  if (data.length !== width * height * 4) throw new RangeError(`${String(width)}×${String(height)} RGBA is ${String(width * height * 4)} bytes; this is ${String(data.length)}.`);
  let opaque = true;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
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
      for (let x = 0; x < width; x += 1) {
        const from = (y * width + x) * 4;
        const to = line + 1 + x * 3;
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
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode a PNG to raw RGBA, or refuse it and say why. */
export function decodePng(png: Uint8Array): RawImage {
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
    raw = inflateSync(Buffer.concat(idat));
  } catch (error) {
    throw new UnsupportedPng(`its image data does not decompress (${error instanceof Error ? error.message : String(error)})`);
  }
  if (raw.length !== (stride + 1) * height) throw new UnsupportedPng(`its image data is ${String(raw.length)} bytes, not the ${String((stride + 1) * height)} its size needs`);
  const lines = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let i = 0; i < stride; i += 1) {
      const x = raw[from + i]!;
      const a = i >= channels ? lines[to + i - channels]! : 0;
      const b = y > 0 ? lines[to - stride + i]! : 0;
      const c = y > 0 && i >= channels ? lines[to - stride + i - channels]! : 0;
      let value: number;
      switch (filter) {
        case 0:
          value = x;
          break;
        case 1:
          value = x + a;
          break;
        case 2:
          value = x + b;
          break;
        case 3:
          value = x + ((a + b) >> 1);
          break;
        case 4:
          value = x + paeth(a, b, c);
          break;
        default:
          throw new UnsupportedPng(`line ${String(y)} uses filter type ${String(filter)}`);
      }
      lines[to + i] = value & 0xff;
    }
  }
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
      case 4:
        out[o] = out[o + 1] = out[o + 2] = lines[at]!;
        out[o + 3] = lines[at + 1]!;
        break;
      default:
        out[o] = lines[at]!;
        out[o + 1] = lines[at + 1]!;
        out[o + 2] = lines[at + 2]!;
        out[o + 3] = lines[at + 3]!;
    }
  }
  return { width, height, data: out };
}
