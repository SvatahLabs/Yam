/**
 * Readiness (computer-control design §13.6): whether this computer can be
 * controlled, row by row, and the one answer `probeAdapter` and the doctor
 * read — one function, so they agree.
 *
 * On Linux X11 the rows are the X server's own answers, asked by the helper
 * (CA-K04): the display, XTEST, the X Resource extension and python3. On
 * macOS they are the helper's (CA-D02): the permissions, the program macOS
 * holds to them, Secure Event Input. On Windows they are its helper's
 * (CA-D03): PowerShell's language mode, the integrity level and what is above
 * it, the session, the input desktop and DPI awareness. Elsewhere the one row
 * says so in a person's words. A display session opens as a person's
 * grants allow (CA-K05); the rows say what this computer has, whether or not
 * one is open.
 */
import { platform as hostPlatform } from "node:os";
import type { AdapterProbeAnswer } from "@svatah/yam-surface";
import { macReadiness } from "./drivers/macos.js";
import { windowsReadiness, type WindowsDriverOptions } from "./drivers/windows.js";
import { x11Readiness } from "./drivers/x11.js";
import { NOT_ON_THIS_COMPUTER } from "./words.js";

export interface DisplayReadinessOptions {
  readonly platform?: NodeJS.Platform;
  /** The X display to ask; the process's `DISPLAY` when absent. */
  readonly display?: string;
  /** Where to look for python3; the fixed system list when absent. */
  readonly python?: readonly string[];
  /** macOS: the broker state, where it notes a screenshot taken without macOS asking. */
  readonly stateDir?: string;
  /** Windows: tests' stand-in for `powershell.exe`, and the environment `SystemRoot` is read from. */
  readonly windows?: Pick<WindowsDriverOptions, "powershell" | "env" | "spawn" | "exists">;
}

/** The display adapter's answer for this host. */
export async function displayReadiness(options: DisplayReadinessOptions = {}): Promise<AdapterProbeAnswer> {
  const platform = options.platform ?? hostPlatform();
  if (platform === "darwin") return await macReadiness(options.stateDir === undefined ? {} : { stateDir: options.stateDir });
  if (platform === "win32") return await windowsReadiness(options.windows ?? {});
  if (platform !== "linux") {
    return { present: false, reason: NOT_ON_THIS_COMPUTER, checks: [] };
  }
  return await x11Readiness({ ...(options.display === undefined ? {} : { display: options.display }), ...(options.python === undefined ? {} : { python: options.python }) });
}
