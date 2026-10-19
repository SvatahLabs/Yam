/**
 * An executable's fingerprint: what it is, not where it lies (computer-control
 * design §10.2; W3A-10, the owner's answer of 2026-10-13).
 *
 * Yam is known by identity, and a copy of its executable at another path is
 * Yam. The fingerprint is the SHA-256 of the file's size and its first and
 * last mebibyte — a packaged Electron executable is about 170 MB, and the
 * guard reads it under the X server's grab, so the whole of it is not read.
 * A byte-for-byte copy has the same fingerprint wherever it lies; a file
 * changed in its first or last mebibyte, or in its size, is another
 * program. The X11 helper computes the same thing in Python
 * (`fingerprint()` in `x11-helper.ts`), so the broker and the guard agree.
 */
import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

/** How much of each end of a file the fingerprint reads. */
export const FINGERPRINT_SPAN = 1 << 20;

/** The fingerprint of the file at `path`, or nothing when it cannot be read. */
export function executableFingerprint(path: string): string | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const hash = createHash("sha256").update(`yam-executable-v1\n${String(size)}\n`);
    const head = Buffer.alloc(Math.min(FINGERPRINT_SPAN, size));
    readSync(fd, head, 0, head.length, 0);
    hash.update(head);
    if (size > FINGERPRINT_SPAN) {
      const from = Math.max(FINGERPRINT_SPAN, size - FINGERPRINT_SPAN);
      const tail = Buffer.alloc(size - from);
      readSync(fd, tail, 0, tail.length, from);
      hash.update(tail);
    }
    return hash.digest("hex").slice(0, 32);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
