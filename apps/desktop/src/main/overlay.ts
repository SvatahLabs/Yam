/**
 * The mark on the screen while an agent drives it (PA-19, design §16.2;
 * CA-D05), without Electron.
 *
 * While an agent sends input to the screen, a click-through window over the
 * display names the agent and the stop chord. It is never in the agent's
 * screenshots: macOS and Windows keep a window out of capture when it asks
 * (`setContentProtection`); an X11 desktop cannot, and the window would be in
 * every frame the agent takes, over the application it reads. There Yam shows
 * no mark and says so, in Access, rather than one the agent sees.
 *
 * `index.ts` draws the window; what is here is when, with what words, and
 * where it is possible.
 */
import { STOP_CHORD_SHOWN } from "./residency.js";

/** How long the mark stays after the last batch of input: as long as the chip says "controlling" (design §16.2). */
export const OVERLAY_SHOWN_MS = 10_000;

export type OverlayHow = { readonly shown: true } | { readonly shown: false; readonly why: string };

/** Whether this desktop can show the mark and keep it out of screenshots. */
export function overlayHow(platform: NodeJS.Platform): OverlayHow {
  if (platform === "darwin" || platform === "win32") return { shown: true };
  return {
    shown: false,
    why: "On this desktop Yam cannot keep a mark on the screen out of an agent's screenshots, so it shows none while an agent works; Access and the tray say who is using the screen.",
  };
}

/**
 * The agent a batch of input comes from, by the name it is shown by: from the
 * event the broker sends before it runs, so the mark is up as it starts, and
 * the one after it, which keeps it up.
 */
export function overlayAgent(event: { readonly kind: string; readonly [key: string]: unknown }): string | undefined {
  if (event.kind !== "input.starting" && event.kind !== "input.dispatched") return undefined;
  const label = typeof event["by"] === "string" && event["by"] !== "" ? event["by"] : "An agent";
  return (label.split(" · ")[0] ?? label).replace(/\s*\((MCP|mcp)\)$/, "").trim() || "An agent";
}

/** What the mark says. */
export function overlayWords(agent: string): string {
  return `${agent} is using this screen. ${STOP_CHORD_SHOWN} stops it.`;
}

const escape = (text: string): string => text.replace(/[&<>"']/g, (one) => `&#${String(one.charCodeAt(0))};`);

/**
 * The mark's page: a border round the display and the words at its top, with
 * no script, so the window needs no preload and runs nothing.
 */
export function overlayPage(words: string): string {
  return [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'\">",
    "<style>html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:600 14px system-ui,sans-serif}",
    "body{box-sizing:border-box;border:4px solid #d9480f}",
    "p{position:absolute;top:0;left:50%;transform:translateX(-50%);margin:0;padding:6px 14px;background:#d9480f;color:#fff;border-radius:0 0 8px 8px}</style>",
    `</head><body><p>${escape(words)}</p></body></html>`,
  ].join("");
}
