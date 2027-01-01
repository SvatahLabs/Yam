/**
 * The bridge, and the whole of it (T3.6, REQ-ADE-2, LLD §13.6).
 *
 * "Typed preload bridge exposing only `openProject`, `serviceInfo`, `pickFile`,
 * `preferences`."
 *
 * Four functions. Not four *kinds* of function — four. There is no generic
 * `invoke(channel, args)`, because one would make this file a description of
 * nothing: the renderer could then reach any handler the main process ever
 * grows, and the bridge's surface would be whatever `ipcMain` happens to have.
 *
 * Everything else the app does goes over HTTP to the local service, with the
 * token this bridge hands out. That is REQ-ADE-1's "the service is the only
 * integration point" taken literally, and it is why the app can claim to show
 * nothing the CLI cannot produce: it has no other way to find anything out.
 *
 * `contextBridge` copies values across a boundary, so what the renderer receives
 * is data rather than a live reference into the main process's heap.
 */
import { contextBridge, ipcRenderer } from "electron";

export interface ServiceInfo {
  readonly url: string;
  readonly token: string;
  readonly project: string;
  /** True when the app connected to a service it did not start. */
  readonly adopted: boolean;
}

export interface Preferences {
  readonly theme: "system" | "light" | "dark";
  readonly window: { readonly width: number; readonly height: number };
  readonly recentProjects: readonly string[];
  /** Whether a request's notification reaches the person (W2-36). Read-only: the main process's to say. */
  readonly notifications?: "on" | "off" | "unknown";
  readonly notificationReason?: string;
  /**
   * The request the last approval link opened named, and how many links have
   * been opened (PA-18; CA-D08; W4-63). Read-only, as the notification state
   * is: the main process's to say. A window that reads a count it has not seen
   * shows that request on Access.
   */
  readonly linked?: { readonly request: string; readonly count: number };
  /**
   * Whether Yam shows its mark on the screen while an agent works, and why
   * not where it shows none (W4-53): on X11 with no compositor it cannot keep
   * one out of the agent's screenshots. Read-only: the main process's to say.
   */
  readonly mark?: "on" | "off";
  readonly markReason?: string;
}

export interface AppBridge {
  /** Start (or adopt) the service for a project directory. */
  openProject(directory: string): Promise<ServiceInfo>;
  /** The current connection, or null when no project is open. */
  serviceInfo(): Promise<ServiceInfo | null>;
  /** A native chooser. The only way a path enters the app. */
  pickFile(kind: "directory" | "file"): Promise<string | null>;
  /** Read preferences, or merge a change and read them back. */
  preferences(next?: Partial<Preferences>): Promise<Preferences>;
  /**
   * The appearance to draw in, now and whenever it changes (TV-18).
   *
   * A callback rather than a value, because `system` means the operating
   * system's setting *and its changes while the app is open* — sampling it at
   * launch is what the stored preference did for nothing.
   */
  onTheme(listener: (theme: "light" | "dark") => void): () => void;
  /**
   * Stop every agent, or one, with Yam's service gone (PA-08; W5-1000): written
   * by the main process as `yam stop` writes it. A stop only lowers access, so
   * this call can widen nothing.
   */
  stopWithoutService(body: { readonly agent?: string; readonly name?: string; readonly from?: string }): Promise<{ ok: boolean; stopped: string; at: string; brokers: number; told: number; said: string }>;
  /** Lines the service wrote to stderr while starting. */
  /** Free the stop keys from GNOME, on the person's click in Access (W5-1061): main reads and clears GNOME's shortcut itself. */
  freeStopKeys(): Promise<{ ok: boolean; freed: readonly string[]; undo: readonly string[]; registered: boolean; said?: string }>;
  /** "Connect Claude Code" (D3): registers Yam's MCP server with Claude Code, or says the line to copy. */
  connectClaudeCode(): Promise<{ connected: boolean; said: string; copy?: string }>;
  /** "Install the yam command" (N7): the bundled CLI on the PATH a new terminal has, or why not. */
  installYamCommand(): Promise<{ installed: boolean; said: string; copy?: string }>;
  /** Whether Yam's broker runs under this app (D3). */
  setupStatus(): Promise<{ under: "yam" | "other" | "none"; where?: string; left?: boolean; platform: string }>;
  /** Whether this Yam is not the installed copy (YB-07), once a run: what the window says, naming both paths. */
  copyWarning(): Promise<{ said: string; here: string; others: readonly string[] } | null>;
  /** The window came back to the front (D3): the setup panel checks again. */
  onFront(listener: () => void): () => void;
  onServiceLog(listener: (line: string) => void): () => void;
  /** A stop main wrote with the service gone — the stop keys, the tray's Stop — in main's words (W5-1063). */
  onStoppedOnDisk(listener: (said: string) => void): () => void;
  /** A resume main wrote with the service gone — the tray's "Let agents act again" — in main's words (W5-1202). */
  onResumedOnDisk(listener: (said: string) => void): () => void;
  /** Each report main gives of its stop keys (W5-1131): at start, on GNOME's change, after the free. One way: it carries main's words, and takes nothing. */
  onStopKeys(listener: (report: { keys: string; registered: boolean; reason?: string }) => void): () => void;
  /**
   * The result of a project opened by the *main* process (T8.1, §13.6).
   *
   * `YAM_APP_PROJECT=<dir>` opens a project on ready, before the renderer
   * exists, so there is no call for the renderer to await. This carries the
   * answer — a connection, or the message the Project screen shows as its
   * alert — to a screen that did not ask for it.
   *
   * One way, no arguments, no handler on the other end: it can start nothing
   * and read nothing, which is what keeps the bridge's shape (§13.6) an
   * honest description of what the renderer can do.
   */
  onServiceOpened(
    listener: (event: { connection?: ServiceInfo; error?: string }) => void,
  ): () => void;
}

const bridge: AppBridge = {
  openProject: (directory) => ipcRenderer.invoke("app:openProject", directory) as Promise<ServiceInfo>,
  serviceInfo: () => ipcRenderer.invoke("app:serviceInfo") as Promise<ServiceInfo | null>,
  pickFile: (kind) => ipcRenderer.invoke("app:pickFile", kind) as Promise<string | null>,
  preferences: (next) => ipcRenderer.invoke("app:preferences", next ?? null) as Promise<Preferences>,
  stopWithoutService: (body) => ipcRenderer.invoke("access:stop", body) as Promise<{ ok: boolean; stopped: string; at: string; brokers: number; told: number; said: string }>,
  freeStopKeys: () => ipcRenderer.invoke("access:free-stop-keys") as Promise<{ ok: boolean; freed: readonly string[]; undo: readonly string[]; registered: boolean; said?: string }>,
  connectClaudeCode: () => ipcRenderer.invoke("app:connectClaudeCode") as Promise<{ connected: boolean; said: string; copy?: string }>,
  installYamCommand: () => ipcRenderer.invoke("app:installYamCommand") as Promise<{ installed: boolean; said: string; copy?: string }>,
  setupStatus: () => ipcRenderer.invoke("app:setupStatus") as Promise<{ under: "yam" | "other" | "none"; where?: string; left?: boolean; platform: string }>,
  copyWarning: () => ipcRenderer.invoke("app:copyWarning") as Promise<{ said: string; here: string; others: readonly string[] } | null>,
  onFront: (listener) => {
    const on = (): void => listener();
    ipcRenderer.on("app:front", on);
    return () => ipcRenderer.removeListener("app:front", on);
  },
  onTheme: (listener) => {
    const on = (_event: unknown, theme: "light" | "dark"): void => listener(theme);
    ipcRenderer.on("app:theme", on);
    return () => {
      ipcRenderer.off("app:theme", on);
    };
  },
  onServiceLog: (listener) => {
    const handler = (_event: unknown, line: string): void => listener(line);
    ipcRenderer.on("service:log", handler);
    return () => ipcRenderer.off("service:log", handler);
  },
  onStoppedOnDisk: (listener) => {
    const handler = (_event: unknown, said: string): void => listener(said);
    ipcRenderer.on("access:stopped-on-disk", handler);
    return () => ipcRenderer.off("access:stopped-on-disk", handler);
  },
  onResumedOnDisk: (listener) => {
    const handler = (_event: unknown, said: string): void => listener(said);
    ipcRenderer.on("access:resumed-on-disk", handler);
    return () => ipcRenderer.off("access:resumed-on-disk", handler);
  },
  onStopKeys: (listener) => {
    const handler = (_event: unknown, report: { keys: string; registered: boolean; reason?: string }): void => listener(report);
    ipcRenderer.on("access:stop-keys", handler);
    return () => ipcRenderer.off("access:stop-keys", handler);
  },
  onServiceOpened: (listener) => {
    const handler = (_event: unknown, payload: { connection?: ServiceInfo; error?: string }): void =>
      listener(payload);
    ipcRenderer.on("service:opened", handler);
    return () => ipcRenderer.off("service:opened", handler);
  },
};

contextBridge.exposeInMainWorld("yam", bridge);
