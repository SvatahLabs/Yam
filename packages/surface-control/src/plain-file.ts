/**
 * A file of Yam's state, read only when it is a plain file (W2U-38).
 *
 * Opening a named pipe to read waits until something opens it to write, which
 * may be never, and a device can be read without end. Any process of the
 * account can put either where Yam keeps its state and its registry of
 * brokers — an agent's shell is one — and a named pipe called `<pid>.json` in
 * the registry held every stop before it wrote anything: `yam stop` never
 * finished, and the service, whose stop route is the app's chord, tray and
 * chip, waited with it. So what a stop reads is looked at before it is
 * opened, and opened only when it is a plain file — not a named pipe, a
 * socket, a device, a directory or a symbolic link, none of which Yam writes
 * there — in a way that cannot wait, and looked at again once open, in case
 * something else was put in its place in between.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, type Stats } from "node:fs";

/** Why a path is not a plain file, as the sentence that names it says; nothing when it is one. */
function notAFile(stat: Stats): string | undefined {
  if (stat.isFile()) return undefined;
  if (stat.isFIFO()) return "it is a named pipe, not a file";
  if (stat.isSymbolicLink()) return "it is a symbolic link, not a file";
  if (stat.isDirectory()) return "it is a directory, not a file";
  if (stat.isSocket()) return "it is a socket, not a file";
  if (stat.isCharacterDevice() || stat.isBlockDevice()) return "it is a device, not a file";
  return "it is not a file";
}

/** A plain file's text; for anything else, an error that says what it is, and nothing opened that could wait. */
export function readPlainFile(path: string): string {
  return readPlainBytes(path).toString("utf8");
}

/** A plain file's bytes, read as `readPlainFile` reads its text. */
export function readPlainBytes(path: string): Buffer {
  const before = notAFile(lstatSync(path));
  if (before !== undefined) throw new Error(before);
  // Windows defines none of these flags — `|` reads each as 0 — and has none of what they guard against.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW | constants.O_NOCTTY);
  try {
    const opened = notAFile(fstatSync(fd));
    if (opened !== undefined) throw new Error(opened);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
