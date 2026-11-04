/**
 * @svatah/yam-adapter-playwright
 *
 * The default web adapter (REQ-ADP-1, LLD §7.1): `AgentSurface` implemented on
 * Playwright. It is consumed as an adapter, not as the core — nothing above the
 * surface imports this package except the CLI, which registers it, and
 * `@svatah/yam-playwright-test`, which hosts it (LLD §1).
 */
export {
  PlaywrightSurface,
  PLAYWRIGHT_CAPABILITIES,
  createPlaywrightSurface,
  launchPlan,
  pageDidNotOpen,
  translate,
  type BrowserName,
  type LaunchPlan,
  type PlaywrightAdapterOptions,
} from "./surface.js";

export { installBrowser, INSTALLABLE_BROWSERS, type BrowserInstall, type InstallableBrowser, type InstallRunner } from "./install.js";

export { registerPlaywrightAdapter, PLAYWRIGHT_ADAPTER_NAME } from "./register.js";

export {
  takeSnapshot,
  parseAiSnapshot,
  chooseMechanism,
  playwrightMechanismAvailable,
  ariaSnapshotText,
  RefSpace,
  DEFAULT_MAX_NODES,
  REGISTRY,
  type SnapshotMechanism,
  type SnapshotOptions,
} from "./snapshot.js";

// The structural hash of LLD §6.2 lives in `@svatah/yam-surface`, where both an
// adapter and `@svatah/yam-bindings` can reach it (LLD §1). Re-exported so an adapter
// implementer needs one import.
export { structuralHash, renderForHash, lengthBucket } from "@svatah/yam-surface";

export { locatorFor, coordsOf } from "./locate.js";
export { evaluatePredicate, type CheckContext } from "./predicates.js";
export { literalValue } from "./values.js";
export { walkDocument, describeElement, type RawNode, type RawDescription } from "./page-script.js";
export {
  callTool,
  declaredTools,
  declaresTool,
  type DeclaredTool,
  type ToolCall,
} from "./webmcp.js";
export { PICKER_SCRIPT, PICKED_ATTRIBUTE } from "./picker.js";
export { OBSERVER_SCRIPT, OBSERVED_ATTRIBUTE, OBSERVER_BINDING, type ScriptedAction } from "./observer.js";
// Points inside a page (computer-control CC-12, CA-K09): the viewport's frames, and its key names.
export { ViewportInput, PAGE_KEY_NAMES, PAGE_REFUSED_CHORDS, pageKeyOf, VIEWPORT_DISPLAY, VIEWPORT_FRAME_TTL_MS, WHEEL_STEP_CSS_PX } from "./viewport.js";
