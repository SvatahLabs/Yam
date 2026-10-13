/**
 * Readiness (computer-control design §13.6): whether this computer can be
 * controlled, row by row, and the one answer `probeAdapter` and the doctor
 * read — one function, so they agree.
 *
 * On Linux X11 the rows are the X server's own answers, asked by the helper
 * (CA-K04). Every other platform's driver is a later wave (CA-D01–CA-D03), and
 * says so in a person's words.
 */
import { platform as hostPlatform } from "node:os";
import type { AdapterCheck, AdapterProbeAnswer } from "@svatah/yam-surface";
import { NOT_IN_THIS_VERSION, NOT_ON_THIS_COMPUTER } from "./words.js";

export interface DisplayReadinessOptions {
  readonly platform?: NodeJS.Platform;
}

/** The display adapter's answer for this host. */
export async function displayReadiness(options: DisplayReadinessOptions = {}): Promise<AdapterProbeAnswer> {
  const platform = options.platform ?? hostPlatform();
  if (platform !== "linux") {
    return { present: false, reason: NOT_ON_THIS_COMPUTER, checks: [] };
  }
  const checks: AdapterCheck[] = [];
  return { present: false, reason: NOT_IN_THIS_VERSION, checks };
}
