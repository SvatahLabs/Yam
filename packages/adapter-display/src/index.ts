export { DisplaySurface, createDisplaySurface, DISPLAY_CAPABILITIES } from "./surface.js";
export { registerDisplayAdapter, DISPLAY_ADAPTER } from "./register.js";
export { displayReadiness, type DisplayReadinessOptions } from "./readiness.js";
export { NOT_IN_THIS_VERSION, NOT_ON_THIS_COMPUTER } from "./words.js";
export type { Box, RawImage, ProcessIdentity, WindowInfo, Monitor, DisplayPoint } from "./types.js";
export {
  FRAME_TTL_MS,
  DEFAULT_MAX_LONG_EDGE,
  DEFAULT_MAX_PIXELS,
  FrameStore,
  planFrame,
  toDisplay,
  toFrame,
  inFrame,
  onMonitor,
  displayConfiguration,
  windowAt,
  applicationOf,
  staleness,
  frameId,
  makeFrame,
  type FramePlan,
  type FrameRecord,
  type Stale,
} from "./frames.js";
export { scaleImage, cropImage } from "./scale.js";
export { encodePng, decodePng, UnsupportedPng } from "./png.js";
export { MASK_COLOUR, maskImage, countColour, type Masked, type MaskedRegion } from "./mask.js";
export { NOTHING, covers, isExcluded, matches, revealable, type AppMatcher, type Exclusions, type GuardSet, type Refusal } from "./scope.js";
export { CAPTURE_RETRIES, FrameRefused, sameTable, takeFrame, type FrameSource, type TakenFrame } from "./capture.js";
