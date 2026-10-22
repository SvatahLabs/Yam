/**
 * The X11 helper's program as python3's `-c` argument (design §13.2).
 *
 * Linux limits one argument to 128 KiB (MAX_ARG_STRLEN), and the helper's
 * program is larger: spawn failed with E2BIG. So it goes as a short bootstrap
 * that inflates the program, deflated and in base64, and runs it. No file is
 * written, as the design asks; `-I` and the configuration argument are as
 * before, and `sys.argv` stays `['-c', config]`.
 *
 * A short script, a fake helper's mode name in the driver's tests, goes as it
 * is: only a program too long to read at a glance is wrapped.
 */
import { deflateSync } from "node:zlib";

/** Scripts at most this long go as they are. */
export const WRAP_OVER = 4_096;

const wrapped = new Map<string, string>();

/** The `-c` argument that runs this program: a bootstrap that inflates it, or the script itself when it is short. */
export function helperProgram(script: string): string {
  if (script.length <= WRAP_OVER) return script;
  let program = wrapped.get(script);
  if (program === undefined) {
    const packed = deflateSync(Buffer.from(script, "utf8"), { level: 9 }).toString("base64");
    program = `import zlib,base64;exec(compile(zlib.decompress(base64.b64decode("${packed}")),"<yam x11 helper>","exec"))`;
    wrapped.set(script, program);
  }
  return program;
}
