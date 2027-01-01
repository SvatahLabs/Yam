/**
 * The preload bridge, as the renderer sees it.
 *
 * Four functions on `window.yam` and nothing else (LLD §13.6). Typed here rather
 * than imported from `../preload/index.js`, because the renderer must not import
 * from a module that imports `electron` — a bundler that followed that edge
 * would pull the main process's world into a browser.
 */
import type { StopWithoutService } from "./stop-without-service.js";

export interface ServiceInfo {
  readonly url: string;
  readonly token: string;
  readonly project: string;
  readonly adopted: boolean;
  /** True when this is the private surfaces workspace, not a chosen project. */
  readonly projectless?: boolean;
}

export interface Preferences {
  readonly theme: "system" | "light" | "dark";
  readonly window: { readonly width: number; readonly height: number };
  readonly recentProjects: readonly string[];
  /** Set up's progress (0.2.6): underway since an "Open the setting", and whether Try it has worked. Absent from an older main process. */
  readonly setup?: { readonly underway: boolean; readonly tried: boolean };
  /** Whether a request's notification reaches the person, as the system last said (W2-36). Read-only. */
  readonly notifications?: "on" | "off" | "unknown";
  /** What the system said when a notification failed, word for word, for Details. */
  readonly notificationReason?: string;
  /** The request the last approval link named, and how many have been opened (W4-63). Read-only: the main process's to say. */
  readonly linked?: { readonly request: string; readonly count: number };
  /** Whether Yam shows its mark on the screen while an agent works, and why not (W4-53). Read-only: the main process's to say. */
  readonly mark?: "on" | "off";
  readonly markReason?: string;
}

export interface AppBridge {
  openProject(directory: string): Promise<ServiceInfo>;
  serviceInfo(): Promise<ServiceInfo | null>;
  pickFile(kind: "directory" | "file"): Promise<string | null>;
  preferences(next?: Partial<Preferences>): Promise<Preferences>;
  /** Stop with Yam's service gone, as `yam stop` does (PA-08; W5-1000). */
  stopWithoutService: StopWithoutService;
  /** Free the stop keys from GNOME, on the person's click in Access (W5-1061). */
  freeStopKeys(): Promise<KeysFreed>;
  /** "Connect Claude Code" (D3). Optional: a window without it offers the line to copy. */
  connectClaudeCode?(): Promise<{ readonly connected: boolean; readonly said: string; readonly copy?: string }>;
  /** "Install the yam command" (N7, Yam 0.2.5). Optional: a window without it does not offer it. */
  installYamCommand?(): Promise<{ readonly installed: boolean; readonly said: string; readonly copy?: string }>;
  /** Whether Yam's broker runs under this app (D3). */
  setupStatus?(): Promise<{ readonly under: "yam" | "other" | "none"; readonly where?: string; readonly left?: boolean; readonly platform: string }>;
  /** Whether this Yam is not the installed copy (YB-07), once a run. Optional: a window without it says nothing. */
  copyWarning?(): Promise<{ readonly said: string; readonly here: string; readonly others: readonly string[] } | null>;
  /** The window came back to the front (D3). */
  onFront?(listener: () => void): () => void;
  onServiceLog(listener: (line: string) => void): () => void;
  /** A stop main wrote with the service gone — the stop keys, the tray's Stop — in main's words (W5-1063). */
  onStoppedOnDisk(listener: (said: string) => void): () => void;
  /** A resume main wrote with the service gone — the tray's "Let agents act again" — in main's words (W5-1202). */
  onResumedOnDisk(listener: (said: string) => void): () => void;
  /**
   * Each report main gives of its stop keys (W5-1131): at start, on GNOME's
   * change, after the free. Optional: a window without it keeps the service's.
   */
  onStopKeys?(listener: (report: { readonly keys: string; readonly registered: boolean; readonly reason?: string }) => void): () => void;
  /** The appearance to draw in, now and whenever the OS changes it (TV-18). */
  onTheme(listener: (theme: "light" | "dark") => void): () => void;
  /** A project the main process opened from `YAM_APP_PROJECT` (T8.1). */
  onServiceOpened(
    listener: (event: { connection?: ServiceInfo; error?: string }) => void,
  ): () => void;
}

/** What freeing the stop keys from GNOME did (main/free-stop-keys.ts). */
export interface KeysFreed {
  readonly ok: boolean;
  readonly freed: readonly string[];
  readonly undo: readonly string[];
  readonly registered: boolean;
  readonly said?: string;
}

declare global {
  interface Window {
    readonly yam: AppBridge;
  }
}

export function bridge(): AppBridge {
  if (typeof window === "undefined" || window.yam === undefined) {
    throw new Error(
      "The app bridge is missing. This build is meant to run inside Electron with the " +
        "preload script loaded (LLD §13.6).",
    );
  }
  return window.yam;
}
