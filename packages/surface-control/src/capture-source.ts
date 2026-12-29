/**
 * Where a live clip's frames come from: an interface the broker uses, and the
 * one source behind it in the app, its compiled capture helper
 * (docs/spec/computer-control/live-view-first-clip.md, "The protocol").
 *
 * The broker starts the helper with nothing but pipes and writes it one line:
 * the display, the windows it may show and the limits. The helper answers in
 * lines of JSON — that it started, then the whole clip, that the clip ended,
 * or an error — and closing its input ends the clip at once with no frame. So
 * the broker never holds a frame of a clip that was cut short.
 *
 * What a source says is checked, whatever the source is (`checkedClip`): more
 * frames than asked, a frame larger than asked, a window nobody asked for or a
 * picture that is no JPEG is an error, and no frame of it is used.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { z } from "zod";
import { LIVE_CLIP_LIMITS } from "@svatah/yam-contract";

/** The one line the helper is given, less its `format`. */
export interface CaptureRequest {
  readonly display: number;
  readonly windows: ReadonlyArray<{ readonly id: number; readonly pid: number }>;
  readonly seconds: number;
  readonly fps: number;
  readonly frames: number;
  readonly longEdge: number;
  readonly maxPixels: number;
  /** The window of the sign that says who is watching: the helper takes nothing while it is not on the display, uncovered. */
  readonly mark: { readonly id: number; readonly pid: number };
}

const ENDED_REASONS = ["secure-input", "locked", "display", "mark", "window", "stream", "stopped"] as const;
export type CaptureEnded = (typeof ENDED_REASONS)[number];

const whole = z.number().int();
const size = whole.positive();
const frameSchema = z
  .object({
    t: z.number().nonnegative(),
    width: size,
    height: size,
    windows: z.array(z.object({ id: whole.nonnegative(), pid: whole.positive(), x: z.number(), y: z.number(), width: z.number(), height: z.number() }).strict()).max(LIVE_CLIP_LIMITS.windows),
    jpeg: z.string().min(4),
  })
  .strict();
const startedSchema = z.object({ format: z.literal(2), kind: z.literal("started"), at: z.number(), width: size, height: size, scale: z.number().positive() }).strict();
const lastSchema = z.discriminatedUnion("kind", [
  z.object({ format: z.literal(2), kind: z.literal("clip"), reason: z.enum(["time", "full"]), changed: z.boolean(), frames: z.array(frameSchema) }).strict(),
  z.object({ format: z.literal(2), kind: z.literal("ended"), reason: z.enum(ENDED_REASONS) }).strict(),
  z.object({ format: z.literal(2), kind: z.literal("error"), stage: z.string().max(200), message: z.string().max(2_000) }).strict(),
]);

export type CaptureFrame = z.infer<typeof frameSchema>;
export type CaptureOutcome =
  | { readonly kind: "clip"; readonly reason: "time" | "full"; readonly changed: boolean; readonly frames: readonly CaptureFrame[] }
  | { readonly kind: "ended"; readonly reason: CaptureEnded }
  | { readonly kind: "error"; readonly stage: string; readonly message: string };

/** One clip being taken. `done` never rejects; `close` ends it at once, and may be called twice. */
export interface Capture {
  readonly done: Promise<CaptureOutcome>;
  close(): void;
}

export interface CaptureSource {
  /** Why no clip can be taken here, in plain words; nothing when one can. */
  unavailable(): string | undefined;
  start(request: CaptureRequest): Capture;
}

const error = (stage: string, message: string): CaptureOutcome => ({ kind: "error", stage, message });

/** A JPEG in base64: its first three bytes, and nothing that is not base64. */
const JPEG = /^\/9j\/[A-Za-z0-9+/]*={0,2}$/;

/** An outcome held to what was asked: a clip that is not what was asked is an error, with none of its frames. */
export function checkedClip(request: CaptureRequest, outcome: CaptureOutcome): CaptureOutcome {
  if (outcome.kind !== "clip") return outcome;
  const wrong = (what: string): CaptureOutcome => error("answer", `The capture helper sent ${what}.`);
  const frames = z.array(frameSchema).safeParse(outcome.frames);
  if (!frames.success) return wrong("a frame Yam cannot read");
  if (frames.data.length > request.frames) return wrong("more frames than Yam asked for");
  if (frames.data.length === 0) return wrong("a clip with no frame in it");
  const asked = new Set(request.windows.map((one) => `${String(one.id)}@${String(one.pid)}`));
  let pixels = 0;
  let last = 0;
  for (const frame of frames.data) {
    if (Math.max(frame.width, frame.height) > request.longEdge) return wrong("a frame larger than Yam asked for");
    if (frame.windows.some((one) => !asked.has(`${String(one.id)}@${String(one.pid)}`))) return wrong("a window Yam did not ask for");
    if (!JPEG.test(frame.jpeg)) return wrong("a frame that is not a picture");
    if (frame.t < last) return wrong("its frames out of order");
    last = frame.t;
    pixels += frame.width * frame.height;
  }
  if (pixels > request.maxPixels) return wrong("a clip larger than Yam asked for");
  return { kind: "clip", reason: outcome.reason, changed: outcome.changed, frames: frames.data };
}

/** The Node the app runs its broker on, in the app or its test build. */
const APP_NODE = /^(.*\/(?:Yam|Yam[-_ ]Test)\.app)\/Contents\/Resources\/yam\/node$/;

/**
 * Where the capture helper is for a broker running on `execPath`: in the same
 * application bundle, or nowhere. Read from the broker's own executable, and
 * never from an argument, an environment variable or `PATH`. A broker of an
 * npm install runs on another Node, and has no helper.
 */
export function captureHelperPath(execPath: string = process.execPath): string | undefined {
  const app = APP_NODE.exec(execPath)?.[1];
  return app === undefined ? undefined : `${app}/Contents/Helpers/yam-capture`;
}

/**
 * The longest line the helper may send, in bytes. A clip is one line: twelve
 * frames of at most 12.3 million pixels in all, as JPEG in base64.
 */
export const CAPTURE_LINE_BYTES = 32 * 1024 * 1024;
/** How long past a clip's own seconds the helper may take: its own limit is 10 s, and this is one more. */
const CAPTURE_GRACE_MS = 11_000;
/** How long the helper has to go once its input is closed, by the protocol; then it is ended. */
const CAPTURE_EXIT_MS = 1_500;

export interface HelperOptions {
  /** The helper's path; the app's own by default. */
  readonly path?: string | undefined;
  /** What to start it with, for a test's stand-in: a script run by Node. The app's helper takes no argument. */
  readonly args?: readonly string[];
  readonly lineBytes?: number;
  readonly graceMs?: number;
  readonly exitMs?: number;
}

/** The app's capture helper as a source: one process for each clip, started with pipes and an empty environment. */
export function helperSource(options: HelperOptions = {}): CaptureSource {
  const path = "path" in options ? options.path : captureHelperPath();
  return {
    unavailable: () =>
      path === undefined || !existsSync(path) ? "Live view needs the Yam app: the part of it that takes the pictures is not on this computer." : undefined,
    start: (request) => startHelper(path, request, options),
  };
}

function startHelper(path: string | undefined, request: CaptureRequest, options: HelperOptions): Capture {
  if (path === undefined) return { done: Promise.resolve(error("start", "The capture helper is not on this computer.")), close: () => undefined };
  const lineBytes = options.lineBytes ?? CAPTURE_LINE_BYTES;
  const child = spawn(path, [...(options.args ?? [])], { env: {}, stdio: ["pipe", "pipe", "ignore"] });
  let settle: (outcome: CaptureOutcome) => void = () => undefined;
  const done = new Promise<CaptureOutcome>((resolve) => (settle = resolve));
  let over = false;
  let ending: NodeJS.Timeout | undefined;
  /** Its input closed, which ends the clip; and the process ended, if it does not go. */
  const close = (): void => {
    if (ending !== undefined) return;
    child.stdin.end();
    ending = setTimeout(() => child.kill("SIGKILL"), options.exitMs ?? CAPTURE_EXIT_MS);
    ending.unref();
  };
  const finish = (outcome: CaptureOutcome): void => {
    if (over) return;
    over = true;
    clearTimeout(deadline);
    parts = [];
    close();
    settle(outcome);
  };
  const deadline = setTimeout(() => finish(error("time", "The capture helper took too long.")), request.seconds * 1_000 + (options.graceMs ?? CAPTURE_GRACE_MS));
  deadline.unref();

  let parts: Buffer[] = [];
  let held = 0;
  let started = false;
  const line = (text: string): void => {
    let said: unknown;
    try {
      said = JSON.parse(text);
    } catch {
      return finish(error("answer", "The capture helper sent something Yam cannot read."));
    }
    if (!started) {
      if (startedSchema.safeParse(said).success) {
        started = true;
        return;
      }
      // It may end or fail before it starts; it cannot give a clip.
      const early = lastSchema.safeParse(said);
      return finish(early.success && early.data.kind !== "clip" ? plain(early.data) : error("answer", "The capture helper sent something Yam cannot read."));
    }
    const last = lastSchema.safeParse(said);
    finish(last.success ? plain(last.data) : error("answer", "The capture helper sent something Yam cannot read."));
  };
  child.stdout.on("data", (chunk: Buffer) => {
    let rest = chunk;
    while (!over && rest.length > 0) {
      const at = rest.indexOf(0x0a);
      const part = at === -1 ? rest : rest.subarray(0, at);
      held += part.length;
      if (held > lineBytes) return finish(error("answer", "The capture helper sent more than a clip may be."));
      parts.push(part);
      if (at === -1) return;
      const text = Buffer.concat(parts).toString("utf8");
      parts = [];
      held = 0;
      rest = rest.subarray(at + 1);
      line(text);
    }
  });
  child.on("error", () => finish(error("start", "The capture helper did not start.")));
  child.on("close", () => {
    clearTimeout(ending);
    finish(error("exit", "The capture helper ended before the clip did."));
  });
  // A helper that went before it read its line: said by its exit.
  child.stdin.on("error", () => undefined);
  child.stdin.write(`${JSON.stringify({ format: 2, ...request })}\n`);
  return { done, close };
}

/** A line's outcome without the protocol's own field. */
function plain(line: z.infer<typeof lastSchema>): CaptureOutcome {
  const { format: _format, ...outcome } = line;
  return outcome;
}
