/**
 * Live view, the first clip: one tool, `surface_live_clip`, that shows an
 * agent a few seconds of the applications a person allowed.
 *
 * It is a descriptor **beside** `OPERATIONS`, not in it, as the access
 * operations are. Every operation in that list has a CLI subcommand, a
 * service route and an SDK method, and a clip has none of them: only a
 * connected agent may ask for one, and its pictures go into that agent's
 * answer and nowhere else.
 */
import { z } from "zod";
import { LIVE_VIEW_APPLICATIONS, type Permission } from "./access.js";

/** What one clip may be, at most, and what it is when the agent names nothing. */
export const LIVE_CLIP_LIMITS = {
  seconds: 10,
  defaultSeconds: 3,
  fps: 5,
  frames: 12,
  minLongEdge: 64,
  maxLongEdge: 1280,
  /** Pixels in all the frames of a clip together. */
  maxPixels: 12_300_000,
  /** Windows a clip follows: the front-most ones. */
  windows: 64,
  /** Clips an agent may ask for in any sixty seconds, whatever became of them. */
  perMinute: 6,
  /** Clips one permission gives before the person is asked again, unless it was for one clip only (Q35). */
  perGrant: 30,
} as const;

export const liveClipInputSchema = z.object({
  session: z.string().min(1),
  /** The applications to see, each named as `screen.view` names them. One to five; never `*` and never a display. */
  applications: z.array(z.string().trim().min(1).max(500)).min(1).max(LIVE_VIEW_APPLICATIONS),
  /** How long, in seconds: 3 by default. More than 10 is given as 10. */
  seconds: z.number().positive().finite().optional(),
  /** Frames a second. As many as fill the clip by default. More than 5 is given as 5. */
  fps: z.number().positive().finite().optional(),
  /** The longest edge of each frame, in pixels: 1280 by default, which is also the most. */
  maxLongEdge: z.number().int().min(LIVE_CLIP_LIMITS.minLongEdge).optional(),
  intent: z.string().optional(),
});
export type LiveClipInput = z.infer<typeof liveClipInputSchema>;

/** A clip as the broker answers it: the frames are in the answer, and in no file. */
export const liveClipSchema = z.object({
  /** Why it ended: its time was up, or it held as many frames as it may. */
  reason: z.enum(["time", "full"]),
  /** Whether anything in it changed after the first frame. */
  changed: z.boolean(),
  /** How much time it covers, in milliseconds: from its start to its end, without the wait before it. */
  ranMs: z.number().nonnegative(),
  /** What was given, after the limits. */
  given: z.object({ seconds: z.number(), fps: z.number(), maxLongEdge: z.number() }),
  /** Which of the agent's own numbers were lowered to a limit. */
  lowered: z.array(z.enum(["seconds", "fps", "maxLongEdge"])),
  /** The applications whose windows it shows, as a person knows them. */
  applications: z.array(z.string()),
  /** Applications the agent asked for that had no window it could show. */
  notShown: z.array(z.string()),
  frames: z.array(
    z.object({
      /** Milliseconds since the clip started. */
      t: z.number().nonnegative(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      /** The picture, a JPEG in base64. */
      jpeg: z.string(),
    }),
  ),
});
export type LiveClip = z.infer<typeof liveClipSchema>;

/** The `result` of the broker's envelope, when a clip is given. */
export const liveClipResultSchema = z.object({ clip: liveClipSchema });

/** The operation, as the broker, the MCP server and the fingerprint read it. */
export const LIVE_CLIP_OPERATION = {
  name: "live_clip",
  description:
    "See applications live: a clip of a few seconds, as pictures in order. Name one to five applications; never * or a display. " +
    "It works on a display session on macOS, and only when the person has turned live view on and allows each application. " +
    "One clip at a time, six a minute. Windows that open during a clip are not in it.",
  mutation: false,
  requiresSession: true,
  mcp: {
    toolName: "surface_live_clip",
    profile: "computer",
    annotations: { title: "See applications live for a few seconds", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  permissions: ["screen.live", "screen.view"] as readonly Permission[],
  inputSchema: liveClipInputSchema,
  resultSchema: liveClipResultSchema,
} as const;
