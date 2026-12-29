/**
 * Pixels four bytes at a time. The masking, scaling and point code reads
 * every pixel of a display, so a loop over 32-bit words rather than bytes is
 * where its time goes. Every constant is made from its bytes, so the code is
 * the same on either byte order.
 */

/** One pixel's four bytes as the word a `Uint32Array` over the image reads. */
export function wordOf(red: number, green: number, blue: number, alpha: number): number {
  return new Uint32Array(new Uint8Array([red, green, blue, alpha]).buffer)[0]!;
}

/** The alpha byte, all set: a word or-ed with it is opaque. */
export const OPAQUE = wordOf(0, 0, 0, 255);

/** An image's pixels as words: the same memory where it is aligned, a copy where it is not. To read, never to write. */
export function wordsOf(data: Uint8Array): Uint32Array {
  const aligned = data.byteOffset % 4 === 0 ? data : new Uint8Array(data);
  return new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength >> 2);
}
