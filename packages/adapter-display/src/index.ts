export { DisplaySurface, createDisplaySurface, DISPLAY_CAPABILITIES, CANNOT_TELL, HELD_IDLE_MS, PERSON_WORDS, PROGRAM_WORDS, SETTLE_GAP_MS, SETTLE_MAX_MS, type DisplaySurfaceOptions, type DriverFactory } from "./surface.js";
export { registerDisplayAdapter, DISPLAY_ADAPTER } from "./register.js";
export { displayReadiness, type DisplayReadinessOptions } from "./readiness.js";
export { NOT_ON_THIS_COMPUTER } from "./words.js";
export { PRODUCT, productName } from "./product.js";
export type { Box, RawImage, ProcessIdentity, WindowInfo, EmbeddedWindow, Monitor, DisplayPoint } from "./types.js";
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
export { MASK_COLOUR, MASKED_CELL_MIN, MASKED_REGIONS_MAX, countColour, frameMasked, maskImage, rectangles, type Masked, type MaskedRegion } from "./mask.js";
export { NOTHING, covers, isExcluded, matches, namesOf, revealable, type AppMatcher, type Exclusions, type GuardSet, type Refusal } from "./scope.js";
export { clocked, clockedAsync, clocking, setClockSink, tick, type ClockSink } from "./clocks.js";
export { CAPTURE_RETRIES, FrameRefused, sameTable, takeFrame, type FrameSource, type TakenFrame } from "./capture.js";
export { MODIFIER_KEYSYMS, KEYSYM_NAMES, KEY_ALIASES, STOP_CHORD_KEY, UnknownKey, chordKey, chordNeeds, keysymOf, modifierOf, parseChord, parseKeys, suggestionsFor, type Chord, type ModifierName } from "./keys.js";
export { ImageLook, OUTCOME_CODES, PHYSICAL_GRACE_MS, type Look, type PhysicalInput, type PhysicalWatch, type DisplayDriver, type DriverBatch, type DriverEvent, type DriverOutcome, type Expectation, type Held, type HitTest, type PointerButtonName, type Released, type StopChord } from "./driver.js";
export { EVENTS_PER_SECOND, EventRate, TYPING_DELAY_MS, planBatch, refusedOutcomes, resolveBatch, runInput, type PlanContext, type Refusal as ResolveRefusal, type ResolveContext, type Resolved } from "./resolve.js";
export { FakeDriver, FakeScreen, charOf, fakeBench, type FakeDriverOptions, type FakeWindow, type FakeWindowSpec, type OracleEvent } from "./drivers/fake.js";
export { BenchCannot, DRIVER_CASES, Mismatch, onlyIn, runCase, type BenchWindow, type BenchWindowOptions, type DriverBench, type DriverCase } from "./conformance.js";
export { HelperGone, PYTHON_CANDIDATES, WATCHDOG_MS, X11Driver, endHelpersStillHolding, findPython, releaseLeftPressed, x11Readiness, type X11DriverOptions, type X11Hello } from "./drivers/x11.js";
export { X11_HELPER } from "./drivers/x11-helper.js";
export { CAPTURE_CONFIRMED, MACOS_PRESSED, MACOS_WATCHDOG_MS, MacDriver, OSASCRIPT, captureConfirmed, forgetCaptureConfirmed, holderOf, isYamAppPath, macEndHelpersStillHolding, macReadiness, macReleaseLeftPressed, paintedShape, toPoints, type MacCaller, type MacDriverOptions, type MacSpawn, type RightHolder, type MacHello } from "./drivers/macos.js";
export { MACOS_HELPER } from "./drivers/macos-helper.js";
export {
  INTEGRITY,
  NO_POWERSHELL,
  WINDOWS_PRESSED,
  WINDOWS_WATCHDOG_MS,
  WindowsDriver,
  bgraToRgba,
  powershellArguments,
  windowsHelperEnvironment,
  windowsPowerShell,
  windowsReadiness,
  type WindowsDriverOptions,
  type WindowsHello,
  type WindowsSpawn,
} from "./drivers/windows.js";
export { CONSTRAINED_LANGUAGE, WINDOWS_HELPER, WINDOWS_HELPER_SOURCE, windowsBootstrap, windowsProgramLine } from "./drivers/windows-helper.js";
export { HELPER_START_MS } from "./drivers/helper-process.js";
