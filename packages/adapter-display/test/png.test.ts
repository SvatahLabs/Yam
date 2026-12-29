/**
 * The PNG codec on node:zlib (CA-K02): `decode(encode(x))` is `x`; every
 * filter and every 8-bit colour type reads; what it cannot read it refuses,
 * saying why. An external decoder reading what it writes is the Linux leg's
 * (ImageMagick in the container, verification step 6).
 */
import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import * as zlib from "node:zlib";
import { UnsupportedPng, decodeAlpha, decodePng, encodePng, tableCrc32 } from "../src/png.js";
import type { RawImage } from "../src/types.js";

function image(width: number, height: number, alpha: boolean, seed = 1): RawImage {
  let state = seed;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    data[i] = i % 4 === 3 && !alpha ? 255 : state >>> 24;
  }
  return { width, height, data };
}

/** A PNG built here byte by byte, so the reader is checked against something it did not write. */
function handmade(width: number, height: number, colour: number, channels: number, lines: number[][], extra: Array<[string, Buffer]> = [], depth = 8, interlace = 0): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth;
  ihdr[9] = colour;
  ihdr[12] = interlace;
  void channels;
  const raw = Buffer.from(lines.flat());
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    ...extra.map(([type, data]) => chunk(type, data)),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The filters undone as the PNG specification writes them, a byte at a time: what the decoder was before 2026-12-28. */
function unfiltered(lines: number[][], channels: number): number[][] {
  const done: number[][] = [];
  for (const [y, line] of lines.entries()) {
    const [filter, ...bytes] = line;
    const out: number[] = [];
    for (const [i, x] of bytes.entries()) {
      const a = out[i - channels] ?? 0;
      const b = done[y - 1]?.[i] ?? 0;
      const c = done[y - 1]?.[i - channels] ?? 0;
      const p = a + b - c;
      const near = [a, b, c].reduce((best, one) => (Math.abs(p - one) < Math.abs(p - best) ? one : best));
      out.push((x + [0, a, b, (a + b) >> 1, near][filter!]!) & 0xff);
    }
    done.push(out);
  }
  return done;
}

describe("the PNG codec (CA-K02)", () => {
  it("decodes what it encodes, opaque (RGB) and with alpha (RGBA)", () => {
    for (const alpha of [false, true]) {
      const before = image(37, 23, alpha, alpha ? 9 : 4);
      const png = encodePng(before);
      expect(png[25], "colour type").toBe(alpha ? 6 : 2);
      const after = decodePng(png);
      expect([after.width, after.height]).toEqual([37, 23]);
      expect(Buffer.from(after.data).equals(Buffer.from(before.data))).toBe(true);
    }
  });

  it("reads each of the five filters", () => {
    // One RGB line of three pixels under every filter, and its expected pixels.
    const prev = [10, 20, 30, 40, 50, 60, 70, 80, 90];
    const line = [5, 6, 7, 8, 9, 10, 11, 12, 13];
    const expected: Record<number, number[]> = {
      0: line,
      1: [5, 6, 7, 13, 15, 17, 24, 27, 30],
      2: line.map((v, i) => (v + prev[i]!) & 0xff),
    };
    for (const filter of [0, 1, 2]) {
      const png = handmade(3, 2, 2, 3, [[0, ...prev], [filter, ...line]]);
      const got = decodePng(png);
      const second = [...got.data.subarray(12, 24)].filter((_, i) => i % 4 !== 3);
      expect(second, `filter ${String(filter)}`).toEqual(expected[filter]);
    }
    // Average and Paeth: checked by a round trip through lines the reader must undo.
    for (const filter of [3, 4]) {
      const png = handmade(3, 2, 2, 3, [[0, ...prev], [filter, ...line]]);
      expect(() => decodePng(png), `filter ${String(filter)}`).not.toThrow();
    }
  });

  /*
   * Each filter has a loop of its own, with the first line and a line's first
   * pixel apart: all five, on the first line and below it, in every order,
   * against the filters written out plainly above.
   */
  it.each([
    [0, 1],
    [2, 3],
    [4, 2],
    [6, 4],
  ])("undoes every filter, on the first line and after every other, for colour type %i", (colour, channels) => {
    let state = 77 + colour;
    const byte = (): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return state >>> 24;
    };
    for (const width of [1, 2, 9]) {
      for (let first = 0; first < 5; first += 1) {
        const order = [first, ...Array.from({ length: 25 }, (_, i) => [Math.floor(i / 5), i % 5]).flat()];
        const lines = order.map((filter) => [filter, ...Array.from({ length: width * channels }, byte)]);
        const png = handmade(width, lines.length, colour, channels, lines);
        const samples = unfiltered(lines, channels).flat();
        const expected: number[] = [];
        for (let at = 0; at < samples.length; at += channels) {
          const [one, two, three, four] = samples.slice(at, at + channels) as [number, number, number, number];
          expected.push(...(colour === 0 ? [one, one, one, 255] : colour === 2 ? [one, two, three, 255] : colour === 4 ? [one, one, one, two] : [one, two, three, four]));
        }
        const got = decodePng(png);
        expect(Buffer.from(got.data).equals(Buffer.from(expected)), `width ${String(width)}, first filter ${String(first)}`).toBe(true);
        const alone = decodeAlpha(png);
        expect([alone.width, alone.height]).toEqual([got.width, got.height]);
        expect([...alone.alpha]).toEqual(expected.filter((_, i) => i % 4 === 3));
      }
    }
  });

  it("reads the alpha alone, and refuses what the whole decode refuses", () => {
    const plte = Buffer.from([255, 0, 0, 0, 255, 0]);
    expect([...decodeAlpha(handmade(2, 1, 3, 1, [[0, 0, 1]], [["PLTE", plte], ["tRNS", Buffer.from([255, 9])]])).alpha]).toEqual([255, 9]);
    expect(() => decodeAlpha(handmade(1, 1, 6, 4, [[7, 1, 2, 3, 4]]))).toThrow(/filter type 7/);
    expect(() => decodeAlpha(Buffer.from("not a png at all"))).toThrow(UnsupportedPng);
  });

  it("answers plain bytes, not a Buffer, from every colour type", () => {
    for (const alpha of [false, true]) expect(Buffer.isBuffer(decodePng(encodePng(image(3, 2, alpha))).data)).toBe(false);
  });

  it("has the same checksum in JavaScript, for a Node without its own, as Node's", () => {
    const parts = [Buffer.from("IDAT", "ascii"), Buffer.from(image(9, 9, true).data)];
    const native = (zlib as { crc32?: (data: Uint8Array) => number }).crc32;
    expect(tableCrc32(Buffer.from("123456789"))).toBe(0xcbf43926);
    if (native !== undefined) expect(tableCrc32(...parts)).toBe(native(Buffer.concat(parts)));
  });

  it("reads grey, grey with alpha, and a palette with transparency", () => {
    expect([...decodePng(handmade(2, 1, 0, 1, [[0, 7, 250]])).data]).toEqual([7, 7, 7, 255, 250, 250, 250, 255]);
    expect([...decodePng(handmade(1, 1, 4, 2, [[0, 99, 128]])).data]).toEqual([99, 99, 99, 128]);
    const plte = Buffer.from([255, 0, 0, 0, 255, 0]);
    const trns = Buffer.from([255, 0]);
    expect([...decodePng(handmade(2, 1, 3, 1, [[0, 0, 1]], [["PLTE", plte], ["tRNS", trns]])).data]).toEqual([255, 0, 0, 255, 0, 255, 0, 0]);
  });

  /*
   * A colour key on grey and RGB (W3A-15): a tRNS chunk there names the one
   * sample value that is transparent. The decoder read the chunk and used it
   * only for a palette, so a keyed pixel came back opaque where ImageMagick
   * reads it transparent (the verification's masking checker).
   */
  it("reads a grey and an RGB colour key as transparent, and refuses a key of the wrong length", () => {
    // Grey 8-bit, key 0x0040: the second pixel is the key.
    const grey = decodePng(handmade(2, 1, 0, 1, [[0, 0x20, 0x40]], [["tRNS", Buffer.from([0x00, 0x40])]]));
    expect([...grey.data]).toEqual([0x20, 0x20, 0x20, 255, 0x40, 0x40, 0x40, 0]);
    // RGB 8-bit, key (10, 20, 30): the first pixel is the key, the second differs in blue only.
    const rgb = decodePng(handmade(2, 1, 2, 3, [[0, 10, 20, 30, 10, 20, 31]], [["tRNS", Buffer.from([0, 10, 0, 20, 0, 30])]]));
    expect([...rgb.data]).toEqual([10, 20, 30, 0, 10, 20, 31, 255]);
    expect(() => decodePng(handmade(1, 1, 2, 3, [[0, 1, 2, 3]], [["tRNS", Buffer.from([0, 1])]]))).toThrow(/transparency/);
  });

  it("refuses what it cannot read, and says why", () => {
    const cases: Array<[Buffer, RegExp]> = [
      [Buffer.from("not a png at all"), /signature/],
      [handmade(1, 1, 2, 3, [[0, 0, 0, 0, 0, 0, 0]], [], 16), /16-bit/],
      [handmade(1, 1, 2, 3, [[0, 1, 2, 3]], [], 8, 1), /interlaced/],
      [handmade(1, 1, 3, 1, [[0, 0]]), /palette/],
      [handmade(1, 1, 2, 3, [[7, 1, 2, 3]]), /filter type 7/],
      [handmade(2, 1, 2, 3, [[0, 1, 2, 3]]), /bytes/],
    ];
    for (const [png, why] of cases) {
      expect(() => decodePng(png)).toThrow(UnsupportedPng);
      expect(() => decodePng(png)).toThrow(why);
    }
    const good = encodePng(image(2, 2, false));
    const corrupt = Buffer.from(good);
    corrupt[30] = corrupt[30]! ^ 0xff;
    expect(() => decodePng(corrupt)).toThrow(/checksum/);
    expect(() => decodePng(good.subarray(0, good.length - 12))).toThrow(/no end/);
  });

  it("refuses to encode a buffer that is not its size", () => {
    expect(() => encodePng({ width: 2, height: 2, data: new Uint8Array(15) })).toThrow(RangeError);
  });
});
