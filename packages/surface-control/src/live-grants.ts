/**
 * How many live clips each lasting permission has given (live view).
 *
 * A person who allows live view for longer than once allows thirty clips.
 * After those the permission is spent, whatever was left of its time, and the
 * agent's next clip is asked about as if it had none.
 *
 * A permission is counted by what it says, not by its id: whose it is, what it
 * covers and until when. So neither a restart nor the same permission written
 * again in the policy file starts the count anew; only a person's own new
 * answer does (`renew`). The counts are kept beside the policy, since a
 * permission given for good outlives the broker. One given until the agent
 * disconnects ends with the broker, and is counted here alone; what a
 * configuration's flags allow comes back with each connection, so it is
 * counted for the configuration, and kept.
 */
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LIVE_CLIP_LIMITS, type Grant } from "@svatah/yam-contract";
import { z } from "zod";
import { readPlainFile } from "./plain-file.js";

/** A permission, with the configuration of the agent it is used by: what a launch grant is counted for. */
export interface CountedGrant {
  readonly grant: Grant;
  readonly configuration?: string;
}

/** Which clip of its permission one was, as the record says it. */
export interface ClipOfGrant {
  readonly grant: string;
  readonly clip: number;
  readonly of: number;
}

const countsSchema = z.object({
  schemaVersion: z.literal(1),
  /** The file could not be read once, so a permission it does not name may have been spent: it counts as spent. */
  lost: z.literal(true).optional(),
  counts: z.array(z.object({ grant: z.string(), clips: z.number().int().nonnegative(), until: z.string().optional() })),
});
type Counts = z.infer<typeof countsSchema>;

export function liveCountsPath(stateDir: string): string {
  return join(stateDir, "access", "live-clips.json");
}

/** Whether a permission gives clips that are counted: live view, allowed, for longer than once. */
export const givesClips = (grant: Grant): boolean => grant.permission === "screen.live" && grant.effect === "allow" && grant.lifetime.kind !== "once";

export class LiveGrants {
  private readonly here = new Map<string, number>();

  constructor(private readonly on: { readonly stateDir: string; readonly now?: () => number }) {}

  /** The clips a permission has given; all of them where that cannot be known. */
  used(one: CountedGrant): number {
    const key = keyOf(one);
    if (!keptOnDisk(one.grant)) return this.here.get(key) ?? 0;
    const kept = this.read();
    return kept.counts.find((each) => each.grant === key)?.clips ?? (kept.lost === true ? LIVE_CLIP_LIMITS.perGrant : 0);
  }

  /** Whether a permission has given every clip it had. */
  spent(one: CountedGrant): boolean {
    return givesClips(one.grant) && this.used(one) >= LIVE_CLIP_LIMITS.perGrant;
  }

  /**
   * Count one clip for each of these, together or not at all: "spent" when one
   * had none left, as when another call took its last. It throws where the
   * count cannot be kept, and then there is no clip.
   */
  take(all: readonly CountedGrant[]): readonly ClipOfGrant[] | "spent" {
    const each = [...new Map(all.filter((one) => givesClips(one.grant)).map((one) => [keyOf(one), one] as const)).entries()];
    const taken = each.map(([key, one]) => ({ key, one, clip: this.used(one) + 1 }));
    if (taken.some((one) => one.clip > LIVE_CLIP_LIMITS.perGrant)) return "spent";
    this.set(taken.map(({ key, one, clip }) => ({ key, grant: one.grant, clips: clip })));
    return taken.map(({ one, clip }) => ({ grant: one.grant.id, clip, of: LIVE_CLIP_LIMITS.perGrant }));
  }

  /**
   * A person allowed these just now: each starts from none, whatever the same
   * permission had given before. Where the disk refuses it the old count
   * stands, so the person is asked sooner and never later.
   */
  renew(all: readonly CountedGrant[]): void {
    for (const one of all.filter((each) => givesClips(each.grant))) {
      try {
        this.set([{ key: keyOf(one), grant: one.grant, clips: 0 }]);
      } catch {
        // As above.
      }
    }
  }

  private set(all: ReadonlyArray<{ readonly key: string; readonly grant: Grant; readonly clips: number }>): void {
    const disk = all.filter((one) => keptOnDisk(one.grant));
    if (disk.length > 0) {
      const before = this.read();
      const now = (this.on.now ?? Date.now)();
      const changed = new Set(disk.map((one) => one.key));
      this.write({
        ...before,
        counts: [
          // One whose time is over is held by nobody any more.
          ...before.counts.filter((one) => !changed.has(one.grant) && (one.until === undefined || Date.parse(one.until) > now)),
          ...disk.map(({ key, grant, clips }) => ({ grant: key, clips, ...(grant.lifetime.kind === "until" ? { until: grant.lifetime.until } : {}) })),
        ],
      });
    }
    // After the disk, which may refuse: together or not at all.
    for (const one of all) if (!keptOnDisk(one.grant)) this.here.set(one.key, one.clips);
  }

  private read(): Counts {
    try {
      return countsSchema.parse(JSON.parse(readPlainFile(liveCountsPath(this.on.stateDir))));
    } catch (error) {
      const missing = (error as { code?: unknown }).code === "ENOENT";
      return { schemaVersion: 1, ...(missing ? {} : { lost: true as const }), counts: [] };
    }
  }

  /** Whole and owner-only, as the policy is written. */
  private write(counts: Counts): void {
    const path = liveCountsPath(this.on.stateDir);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(dirname(path), 0o700);
    const temporary = `${path}.${String(process.pid)}.${String(Date.now())}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify(counts, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      renameSync(temporary, path);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }
}

/** Kept past the broker: what the policy holds, a time, and what a configuration allows at each connection. */
const keptOnDisk = (grant: Grant): boolean => grant.lifetime.kind !== "disconnect" || grant.origin === "launch";

function keyOf({ grant, configuration }: CountedGrant): string {
  const whose = grant.origin === "launch" ? (configuration ?? grant.principal) : grant.principal;
  const life = grant.lifetime.kind === "until" ? `until ${grant.lifetime.until}` : grant.lifetime.kind;
  return JSON.stringify([whose, [...new Set(grant.scope.map((one) => one.trim().toLowerCase()))].sort(), life]);
}
