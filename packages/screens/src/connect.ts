/**
 * What a person connects to, in their words (CA-X03, EX-04; the glossary).
 *
 * The connect form asked for a "URL" and an "Adapter" — `playwright`, `ax`,
 * `appium`, `process`, `http` — and its button said "Connect surface". Nobody
 * arrives wanting a surface or an adapter: they want a page, an app on their
 * computer, an API or a program. So the form offers those four in words, and
 * picks the adapter for them; the adapter is still choosable, behind
 * *Advanced*, as **Connect using**, named in words too. The words are here, in
 * the model, so the app and the cockpit say the same thing.
 */

import { addressLabel } from "./address.js";

/** The four things the form offers, in the order a new person meets them. */
export type ConnectKind = "page" | "app" | "api" | "program";

export interface ConnectKindWords {
  readonly id: ConnectKind;
  /** The choice, as a person reads it. */
  readonly label: string;
  /** The field's label for this kind. */
  readonly field: string;
  readonly placeholder: string;
  /** One line: what Yam will do with it. */
  readonly explain: string;
  /** The adapters that can do it, the first ready one chosen for the person. */
  readonly adapters: readonly string[];
}

export const CONNECT_KINDS: readonly ConnectKindWords[] = [
  {
    id: "page",
    label: "A page",
    field: "Address of the page",
    placeholder: "https://example.com",
    explain: "Yam opens it in a browser and works in it.",
    adapters: ["playwright", "bidi"],
  },
  {
    id: "app",
    label: "An app on this computer",
    field: "Name of the app",
    placeholder: "TextEdit",
    explain: "An app that is already open. Yam uses it through the computer's accessibility features.",
    adapters: ["ax", "atspi", "uia"],
  },
  {
    id: "api",
    label: "An API",
    field: "Address of the API",
    placeholder: "https://api.example.com",
    explain: "Yam sends it requests and reads the answers.",
    adapters: ["http"],
  },
  {
    id: "program",
    label: "A program",
    field: "Program to run",
    placeholder: "python3",
    explain: "Yam starts it in a terminal of its own and reads what it prints.",
    adapters: ["process"],
  },
];

/** Each adapter in words: what "Connect using" offers and a list names (EX-04). */
export const ADAPTER_WORDS: Readonly<Record<string, string>> = {
  playwright: "Browser",
  bidi: "A browser that is already running",
  ax: "This Mac's accessibility features",
  atspi: "This computer's accessibility features (Linux)",
  uia: "This computer's accessibility features (Windows)",
  appium: "Phone or emulator",
  http: "Web API",
  process: "Program in a terminal",
  display: "The whole screen",
};

/** An adapter's name in words, or a plain fallback for one this build does not know. */
export function adapterWords(adapter: string): string {
  return ADAPTER_WORDS[adapter] ?? "Another way to connect";
}

/** What a session is, by its surface's kind and adapter: "Page", "App", "API", "Program", "Phone". */
export function sessionKindWord(kind: string, adapter: string): string {
  if (adapter === "appium") return "Phone or emulator";
  if (adapter === "display" || kind === "display") return "Screen";
  if (adapter === "process" || kind === "process" || kind === "terminal") return "Program";
  if (adapter === "http" || kind === "http") return "API";
  if (kind === "native" || adapter === "ax" || adapter === "atspi" || adapter === "uia") return "App";
  return "Page";
}

/**
 * A session named by what it is: "Page · shop.example.com/pay". The label is
 * what the broker kept (an address without its query, an app's name); an old
 * broker keeps none, and the session is then "Page 1", by its place in the list.
 *
 * Drawn as a label (W2U-54): the broker drops an address's credentials and
 * query itself (W1B-32), and this does not count on it — a broker that kept
 * them, or a label from anywhere else, still names the session by its host and
 * path alone, in the list, the inspector and the cockpit.
 */
export function sessionName(row: { readonly kind: string; readonly adapter: string; readonly label?: string }, at: number): string {
  const word = sessionKindWord(row.kind, row.adapter);
  if (row.label === undefined || row.label === "") return `${word} ${at + 1}`;
  return `${word} · ${addressLabel(row.label)}`;
}

/**
 * Why a kind cannot be connected to here (W5-1006): the reason of its first
 * way, in the kind's own order, that is not ready. Taken in the broker's order
 * instead, 'A page' with the browser Yam drives not installed said bidi's
 * "Needs a browser started with remote control turned on.", beside a panel
 * that said the browser was not installed: a person was pointed at the wrong
 * fix. Its own way is Yam's browser, and its reason is that one's.
 */
export function kindNotReadyWords(
  kind: { readonly adapters: readonly string[] },
  rows: ReadonlyArray<{ readonly adapter: string; readonly available: boolean; readonly registered: boolean; readonly platform: readonly string[]; readonly reason?: string }>,
  platform?: string,
): string {
  for (const adapter of kind.adapters) {
    const row = rows.find((one) => one.adapter === adapter);
    if (row !== undefined && !row.available) return notReadyWords(row, platform);
  }
  return "Not ready on this computer.";
}

/**
 * Why an adapter is not ready here, in a person's words (EX-04). The broker's
 * reason names buses, platforms and variables ("AT-SPI is Linux's
 * accessibility bus; this host is darwin."); what a person needs is whether it
 * can work on this computer at all, and if so what it needs.
 */
export function notReadyWords(row: { readonly adapter: string; readonly registered: boolean; readonly platform: readonly string[]; readonly reason?: string }, platform?: string): string {
  if (!row.registered) return "Not part of this copy of Yam.";
  if (platform !== undefined && row.platform.length > 0 && !row.platform.includes(platform)) return "Not on this kind of computer.";
  if (/darwin|win32|linux|this host is/i.test(row.reason ?? "")) return "Not on this kind of computer.";
  switch (row.adapter) {
    case "bidi":
      return "Needs a browser started with remote control turned on.";
    case "appium":
      return "Needs the tool that drives phones and emulators to be running.";
    case "playwright":
      return "Needs the browser Yam drives, which is not installed.";
    case "ax":
      return "Needs permission to use this Mac's accessibility features.";
    /*
     * The whole screen (CA-K05): on a computer Yam has no driver for, it says
     * so; on Linux, what is missing is the X server's or this computer's —
     * readiness rows name extensions and libraries, which are not a person's
     * words — so the line says where to see which. On macOS (CA-D02) it is
     * the program macOS holds to the permissions, or one of them.
     */
    case "display":
      if (/this kind of computer/i.test(row.reason ?? "")) return "Not on this kind of computer yet.";
      if (/macOS holds .* not Yam/i.test(row.reason ?? "")) return "Only from the Yam app: open it, and use the whole screen from there.";
      if (/Accessibility|Screen Recording/i.test(row.reason ?? "")) return "Needs the Yam app to have Accessibility and Screen Recording: yam surface doctor says which.";
      return "Needs something this computer does not have yet: yam surface doctor says what.";
    default:
      return "Needs something this computer does not have yet.";
  }
}

/**
 * The connect action's arguments for a kind (CA-X03): the adapter the person
 * chose under *Advanced*, or the first of the kind's adapters that is ready.
 */
export function connectArgs(
  kind: ConnectKind,
  value: string,
  ready: readonly string[],
  chosen?: string,
): { url?: string; app?: string; adapter?: string } {
  const words = CONNECT_KINDS.find((one) => one.id === kind) ?? CONNECT_KINDS[0]!;
  const adapter = chosen !== undefined && chosen !== "" ? chosen : words.adapters.find((one) => ready.includes(one));
  const target = value.trim();
  switch (kind) {
    case "page":
    case "api":
      // An address typed without its scheme is a web address, as the cockpit already reads one.
      return { url: /^[a-z][a-z0-9+.-]*:\/\//i.test(target) || target === "" ? target : `https://${target}`, ...(adapter === undefined ? {} : { adapter }) };
    default:
      return { app: target, ...(adapter === undefined ? {} : { adapter }) };
  }
}
