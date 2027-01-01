/**
 * What can be granted, to whom, and the operations that grant it (PA-03,
 * computer-control design §4, §5, §14.1).
 *
 * The permission catalogue is one table: every operation names the permissions
 * it needs, every view renders the `sentence` column, and nothing restates it.
 * It lives here, beside the operation catalogue, because the broker, the
 * transports and the views all have to agree on it, and this package is the
 * one they all depend on without depending on each other (PK-07).
 *
 * Data, not behaviour: the decision point that applies these tables is the
 * broker's (`@svatah/yam-surface-control`). An addition to the sensitive set or
 * the exclusions is a reviewed change to this file, not a setting.
 */
import { z } from "zod";

/* ── the catalogue ─────────────────────────────────────────────────────────── */

/** What a permission's scope names. */
export type PermissionScope =
  | "url"
  | "endpoint"
  | "origin"
  | "program"
  | "application"
  | "path"
  | "host"
  | "principal"
  | "project"
  | "display"
  | "none";

/** What an agent gets when nothing more specific says otherwise. */
export type PermissionDefault = "allow" | "ask" | "deny";

export interface PermissionDescriptor {
  readonly name: string;
  readonly scope: PermissionScope;
  /** The effect with no grant; `defaultRule` says where it is conditional. */
  readonly defaultForAgents: PermissionDefault;
  /** When the default depends on the target, in words (design §4). */
  readonly defaultRule?: string;
  readonly risk: "low" | "medium" | "high";
  /** The sentence every view shows. Second person, plain words, no ids. */
  readonly sentence: string;
  /** Uses the screen, the pointer, the keyboard or the clipboard (design §5.2). */
  readonly computerControl: boolean;
}

export const PERMISSIONS = [
  {
    name: "web.open",
    scope: "url",
    defaultForAgents: "allow",
    defaultRule: "allowed for http, https and about pages; refused for every other scheme",
    risk: "low",
    sentence: "Open and navigate pages at these addresses.",
    computerControl: false,
  },
  {
    name: "web.attach",
    scope: "endpoint",
    defaultForAgents: "allow",
    defaultRule: "allowed on loopback; refused elsewhere, and never for an endpoint a Yam process owns",
    risk: "medium",
    sentence: "Join a browser that is already running, with its signed-in sessions.",
    computerControl: false,
  },
  {
    name: "web.script",
    scope: "origin",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "Run its own script inside these pages, as you.",
    computerControl: false,
  },
  {
    name: "program.start",
    scope: "program",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "Start these programs as you. A program that runs other programs runs anything.",
    computerControl: false,
  },
  {
    name: "app.drive",
    scope: "application",
    defaultForAgents: "ask",
    risk: "medium",
    sentence: "Use these applications through their accessibility interface.",
    computerControl: false,
  },
  {
    name: "file.upload",
    scope: "path",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "Put files from these folders into a page.",
    computerControl: false,
  },
  {
    name: "http.request",
    scope: "host",
    defaultForAgents: "allow",
    defaultRule: "allowed, except link-local and cloud metadata addresses",
    risk: "medium",
    sentence: "Send HTTP requests to these hosts.",
    computerControl: false,
  },
  {
    name: "session.observe",
    scope: "principal",
    // Ask, not deny, since 0.2.13 (the owner, 2026-12-08: "Deny should be rare"): the harness answers.
    defaultForAgents: "ask",
    risk: "medium",
    sentence: "See sessions another agent or you opened.",
    computerControl: false,
  },
  {
    name: "project.run",
    scope: "project",
    defaultForAgents: "ask",
    defaultRule: "held by a server started with the project; asked otherwise",
    risk: "high",
    sentence: "Run, record and heal this project's flows, which runs its code.",
    computerControl: false,
  },
  {
    name: "project.edit",
    scope: "project",
    defaultForAgents: "ask",
    defaultRule: "as project.run",
    risk: "medium",
    sentence: "Change this project's flows and data.",
    computerControl: false,
  },
  {
    name: "screen.view",
    scope: "application",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "See these windows on your screen.",
    computerControl: true,
  },
  {
    /*
     * Live view, the first clip: what a person allows to be seen moving, for a
     * few seconds, one application at a time. Apart from `screen.view`, and
     * never in place of it: a clip shows only what both allow. Under a switch
     * of its own, which is off until the person's policy says `ask`
     * (`LIVE_VIEW_SWITCH`), and never in a handover, `*` or a whole display.
     */
    name: "screen.live",
    scope: "application",
    defaultForAgents: "ask",
    defaultRule: "only while live view is set to Ask, and only for applications named one by one",
    risk: "high",
    sentence: "See these applications live for a few seconds at a time.",
    computerControl: true,
  },
  {
    name: "input.pointer",
    scope: "application",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "Move and click your pointer in these applications.",
    computerControl: true,
  },
  {
    name: "input.keyboard",
    scope: "application",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "Type and press keys in these applications.",
    computerControl: true,
  },
  {
    name: "input.system",
    scope: "none",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "Press shortcuts your operating system keeps for itself, such as opening a launcher.",
    computerControl: true,
  },
  {
    name: "clipboard.read",
    scope: "none",
    defaultForAgents: "ask",
    risk: "high",
    sentence: "Read or paste what is on your clipboard.",
    computerControl: true,
  },
  {
    name: "clipboard.write",
    scope: "none",
    defaultForAgents: "ask",
    risk: "medium",
    sentence: "Copy into or replace what is on your clipboard.",
    computerControl: true,
  },
  {
    name: "window.manage",
    scope: "application",
    defaultForAgents: "ask",
    risk: "medium",
    sentence: "Move, resize, minimise and close these windows.",
    computerControl: true,
  },
] as const satisfies readonly PermissionDescriptor[];

export type Permission = (typeof PERMISSIONS)[number]["name"];
export const PERMISSION_NAMES: readonly Permission[] = PERMISSIONS.map((one) => one.name);
export const permissionSchema = z.enum(PERMISSION_NAMES as [Permission, ...Permission[]]);

export function permissionByName(name: string): PermissionDescriptor | undefined {
  return (PERMISSIONS as readonly PermissionDescriptor[]).find((one) => one.name === name);
}

/**
 * What a handover gives an agent (D2): every permission it uses on this
 * computer, with scope `*`, until it disconnects or a person stops it. The
 * owner's answer (2026-11-10): "Cover them too" — web pages and browsers,
 * file uploads, web requests and other sessions are in it, so one answer
 * covers the whole task. Not a project's permissions, which are a Yam
 * project's operations rather than this computer. A `*` never covers the
 * sensitive set or the hard exclusions (Yam's own windows and endpoints), and
 * the person's switches, denials and Stop still decide first.
 */
export const HANDOVER_PERMISSIONS: readonly Permission[] = [
  "screen.view",
  "input.pointer",
  "input.keyboard",
  "input.system",
  "clipboard.read",
  "clipboard.write",
  "window.manage",
  "app.drive",
  "program.start",
  "web.script",
  "web.open",
  "web.attach",
  "file.upload",
  "http.request",
  "session.observe",
];

/** What a handover lets an agent do, in a person's words, one line each (D2): the form and Yam's window say all of it. */
export const HANDOVER_WORDS: readonly string[] = [
  "see everything on your screen",
  "click, type and press the system keys in any application",
  "read and replace your clipboard",
  "move, resize and close windows",
  "drive applications through their accessibility interface",
  "start programs as you",
  "run its own script in web pages",
  "open any web page and join browsers it started",
  "put your files into pages and send web requests to any host",
  "see the sessions other agents and you opened",
];

/**
 * What a handover leaves as it was, and what it does not cover (D2, HM-06), in
 * words a person and an agent both read: the form, Yam's window and the answer.
 * It reaches the operating system's shell like any application (YB-31), and
 * since 0.2.13 terminals, browsers and programs that run code too: only the
 * ask set (System Settings and password managers) is still asked about.
 */
export const HANDOVER_KEEPS =
  "System Settings, password managers and joining your own browser are still asked about, one by one; Yam's own windows, the terminal Yam's views run in and anything switched off or on the never-allowed list stay out of reach; Stop ends the handover at once, and Yam records everything done under it.";

/**
 * A terminal as an agent and its harness read it (YB-25; the owner,
 * 2026-11-11): named, by what is in front and not by the agent's words. As "a
 * window not shared with you" the owner allowed typing into their own
 * terminal, under a handover that does not cover it.
 */
export function yourTerminal(name: string): string {
  return `your terminal (${name})`;
}

/**
 * What acting in a terminal means, said in the harness's first three lines and
 * in the request the agent reads (YB-25): why the terminal comes into it at
 * all, which the owner could not tell when a cmd+space meant for Spotlight
 * would have landed in iTerm2 (YB-30). Since 0.2.13 a handover covers a
 * terminal (the owner: "Narrow: settings + passwords"), so it no longer says
 * a handover does not.
 */
export const TERMINAL_NOTE = "Your terminal has the keyboard, so it would land there and run as commands, as you.";

/** What a refusal says in place of an application it may not name (design §7.3). */
export const WINDOW_YOU_MAY_NOT_USE = "a window you may not use";

/** The places a person says they are on, not in (W5-580, as the views say it since c55): the desktop, and the bars along its edges. */
const ON_PLACE = /^(the |your )?(desktop|top bar|menu bar|dock|panel|taskbar)\b/i;

/** Where something is done, in a person's words (W5-580): "on the desktop", "on the top bar", and "in" an application. */
export function placeOf(words: string): string {
  return `${ON_PLACE.test(words) ? "on" : "in"} ${words}`;
}

/**
 * A permission's sentence about one application (design §7.3; W4-20), where
 * the catalogue's says "these applications" or "these windows" of the list a
 * request shows beside it. A refusal has no list: with `*` only, a click on
 * Terminal was refused "…in these applications." and named nothing, while
 * the audit named Terminal. `application` is the name a refusal may say, or
 * `undefined` for one in the sensitive set or the exclusions, which is said
 * as a window you may not use, so refusals cannot be used to learn what else
 * is open. Nothing for a permission whose scope is not applications.
 */
export function applicationSentence(name: string, application: string | undefined): string | undefined {
  const app = application ?? WINDOW_YOU_MAY_NOT_USE;
  const windows = application === undefined ? WINDOW_YOU_MAY_NOT_USE : `the windows of ${application}`;
  switch (name) {
    case "screen.view":
      return `See ${windows} on your screen.`;
    case "screen.live":
      return `See ${app} live for a few seconds at a time.`;
    case "input.pointer":
      return `Move and click your pointer ${placeOf(app)}.`;
    case "input.keyboard":
      return `Type and press keys ${placeOf(app)}.`;
    case "window.manage":
      return `Move, resize, minimise and close ${windows}.`;
    default:
      return undefined;
  }
}

/**
 * What `*` means in an application scope, said in full wherever `*` is offered
 * (design §4). The sensitive categories are named, and so is what remains.
 */
export const WILDCARD_APPLICATION_SENTENCE =
  "Every application except System Settings and password managers, which need to be named one by one. " +
  "It includes terminals, where what is typed runs as commands, and browsers, where you may be signed in. " +
  "Any application that can save files or open addresses can still be used to change what runs on your computer.";

/* ── what no grant reaches, and what only a named grant reaches ────────────── */

/** Never driven, whatever is granted (design §10.2). Matched by process identity. */
export const HARD_EXCLUSIONS = [
  {
    platform: "all",
    never: [
      "Yam's own windows and processes",
      "a browser debugging endpoint a Yam process owns",
      "the terminal that hosts a live cockpit or `yam access watch`",
    ],
  },
  { platform: "darwin", never: ["SecurityAgent", "coreautha", "UserNotificationCenter", "loginwindow", "any window while Secure Event Input is on"] },
  { platform: "win32", never: ["consent.exe", "CredentialUIBroker.exe", "LogonUI.exe", "LockApp.exe", "the secure desktop"] },
  { platform: "linux", never: ["polkit authentication agents", "gcr-prompter", "screen lockers"] },
] as const;

/** Covered only by a grant that names the application; no wildcard reaches them. */
export const SENSITIVE_APPLICATIONS = [
  {
    category: "terminals",
    examples: [
      "Terminal", "iTerm2", "Warp", "Ghostty", "kitty", "Alacritty", "WezTerm", "Windows Terminal",
      "cmd.exe", "PowerShell", "GNOME Terminal", "Konsole", "xterm",
    ],
  },
  {
    category: "runs code",
    examples: [
      "Visual Studio Code", "Cursor", "JetBrains IDEs", "Xcode", "Zed", "Script Editor", "Automator",
      "Shortcuts", "PowerShell ISE", "Finder", "File Explorer", "Files", "Dolphin",
    ],
  },
  {
    category: "browsers",
    examples: [
      "Safari", "Chrome", "Google Chrome", "Edge", "Microsoft Edge", "Brave Browser", "Firefox", "Arc",
      // Each by the name macOS gives it, which the accessibility adapter connects by (W3B-95's third re-check).
      "Google Chrome Canary", "Google Chrome Beta", "Google Chrome Dev", "Microsoft Edge Beta", "Microsoft Edge Dev", "Microsoft Edge Canary",
      "Brave Browser Beta", "Brave Browser Nightly", "Firefox Developer Edition", "Firefox Nightly", "Safari Technology Preview", "Opera", "Opera GX",
      "Vivaldi", "Zen", "Zen Browser", "Orion", "DuckDuckGo", "Dia", "Comet", "ChatGPT Atlas", "LibreWolf", "Waterfox", "Tor Browser", "Floorp", "Thorium", "SigmaOS",
    ],
  },
  {
    category: "credentials",
    examples: ["1Password", "Bitwarden", "KeePassXC", "Dashlane", "LastPass", "Keychain Access", "Passwords"],
  },
  { category: "system settings", examples: ["System Settings", "Settings", "Control Panel"] },
  {
    category: "operating system shell",
    examples: ["Spotlight", "Alfred", "Raycast", "Dock", "Notification Center", "Start menu", "taskbar", "Windows Search", "Run", "GNOME Shell", "KRunner"],
  },
] as const;

/**
 * The ask set (Yam 0.2.13; the owner, 2026-12-08: "ask user for System
 * Settings/Passwords or anything which should user approved", and for the
 * set, "Narrow: settings + passwords"). These two categories of the table
 * above are what no `*`, no handover and no command-line program's default
 * covers: the person is asked, whoever asks, unless a grant names the
 * application. The other categories still name a window's kind and decide
 * which permission an act needs, but `*` covers them.
 */
export const ASKED_CATEGORIES = ["system settings", "credentials"] as const satisfies ReadonlyArray<(typeof SENSITIVE_APPLICATIONS)[number]["category"]>;

/**
 * The ask set in one sentence, as Access and `yam access controls` show it
 * (0.2.13): what the person is asked about, whoever asks.
 */
export const ASK_SET_SENTENCE =
  "Yam asks you before any agent or command-line program uses System Settings or a password manager. Everything else is left to the agent's own approvals, recorded here, and can be stopped at once.";

/** Whether a category of the table above is one the person is asked about (the ask set, 0.2.13). */
export function askedCategory(category: string | undefined): boolean {
  return category !== undefined && (ASKED_CATEGORIES as readonly string[]).includes(category);
}

/**
 * Applications outside `*` by name beside the two categories (0.2.13):
 * Notification Center, whose banners carry one-time codes and whose wait
 * keeps an act from landing on a banner that just appeared (W5-571; the
 * owner, 2026-11-03: "B and C"). A handover still names it (YB-31).
 */
export const ASKED_BY_NAME: readonly string[] = ["notification center", "com.apple.notificationcenterui", "notificationcenter"];

/** Whether an application, by any of its names, is one the ask set keeps outside `*` by name (0.2.13). */
export function askedByName(names: readonly string[]): boolean {
  return names.some((one) => ASKED_BY_NAME.includes(one.trim().toLowerCase().replace(/\.app$/, "")));
}

/**
 * The deny list's defaults (Yam 0.2.13; the owner: "Deny should be rare and
 * only for absolutely dangerous command - configurable by the user in Yam").
 * Each is refused for every agent and program until the person switches it
 * off on Access (`settings.denyDefaults.<id>: false` in the policy).
 */
export const DENY_DEFAULTS = [
  {
    id: "metadata",
    name: "Cloud metadata and link-local addresses",
    covers: "Web requests and pages to 169.254.0.0/16, fe80::/10, fd00:ec2::/64, metadata.google.internal and other cloud platform services.",
    why: "They hand this machine's cloud credentials to whoever asks, and no task on your computer needs them.",
  },
  {
    id: "schemes",
    name: "Pages that are not web pages",
    covers: "Opening anything but http, https and about: pages, such as file:, javascript: and data: addresses.",
    why: "A file: page reads any of your files into a page the program reads back; the others run outside any site's rules.",
  },
  {
    id: "remote-browsers",
    name: "Browsers on other machines",
    covers: "Joining a browser's debugging port anywhere but this computer.",
    why: "A debugging port has no password: joining one across the network is control of someone else's browser.",
  },
] as const;
export type DenyDefaultId = (typeof DENY_DEFAULTS)[number]["id"];
export const DENY_DEFAULT_IDS: readonly DenyDefaultId[] = DENY_DEFAULTS.map((one) => one.id);

/**
 * Programs known to be agents, by executable file name (Yam 0.2.13): what a
 * command-line program is named by when one of these is in its process
 * chain ("Codex (command line)"). A name shown, never an identity trusted.
 */
export const AGENT_PROGRAMS: ReadonlyArray<{ readonly name: string; readonly executables: readonly string[]; readonly bundles?: readonly string[] }> = [
  { name: "Codex", executables: ["codex", "codex-cli"], bundles: ["com.openai.codex"] },
  { name: "Claude Code", executables: ["claude"], bundles: ["com.anthropic.claudefordesktop"] },
  { name: "Cursor Agent", executables: ["cursor-agent"] },
  { name: "Gemini CLI", executables: ["gemini"] },
  { name: "Aider", executables: ["aider"] },
  { name: "Goose", executables: ["goose"] },
  { name: "OpenCode", executables: ["opencode"] },
  { name: "Amp", executables: ["amp"] },
  { name: "GitHub Copilot CLI", executables: ["copilot"] },
];

/* ── applications on Linux X11, by what the X server says owns a window ───── */

/**
 * How an application is known on Linux X11 (design §4, §10.2; CA-K05).
 *
 * The X server gives a window's owner as a process (the X Resource
 * extension), and the operating system gives that process's executable and
 * its name (`/proc/<pid>/exe`, `/proc/<pid>/comm`) — never a class or a title
 * a client writes on its own window. So an application is named on X11 by its
 * executable's file name, or by the name the system keeps for the process,
 * and a person's name for it ("Chrome", "GNOME Terminal") is this table's
 * row. `exe:<path>` names one executable by its real path.
 *
 * A row's `category`, when it has one, puts it in the sensitive set (§10.2):
 * covered only by a grant that names it. A row with `never` is a hard
 * exclusion on Linux: no grant covers it. Anything not in the table is an
 * ordinary application, named by its executable's file name, which `*`
 * covers, unless what it is puts it in the set: its desktop entry's
 * categories, the interpreter it runs under, or contents that match a row's
 * (§10.2). The table is the floor, and an addition here is a reviewed change.
 */
export interface LinuxApplication {
  /** What a person calls it: what a request and a refusal say. */
  readonly name: string;
  /** The executable file names and process names it runs as, lower case. */
  readonly executables: readonly string[];
  readonly category?: (typeof SENSITIVE_APPLICATIONS)[number]["category"];
  /** A hard exclusion: never driven, whatever is granted. */
  readonly never?: true;
  /**
   * A program known by the script an interpreter runs (YB-35): the
   * interpreters, by executable file name or process name, and the end of the
   * script's absolute path, as `/proc/<pid>/cmdline` gives it. A row with
   * these names no executable, so the interpreter's other scripts stay what
   * the interpreter is (a program that runs code).
   */
  readonly script?: { readonly interpreters: readonly string[]; readonly endsWith: string };
}

export const LINUX_APPLICATIONS: readonly LinuxApplication[] = [
  // Terminals.
  { name: "GNOME Terminal", executables: ["gnome-terminal", "gnome-terminal-server", "gnome-terminal.real"], category: "terminals" },
  { name: "Konsole", executables: ["konsole"], category: "terminals" },
  { name: "xterm", executables: ["xterm", "uxterm"], category: "terminals" },
  { name: "kitty", executables: ["kitty"], category: "terminals" },
  { name: "Alacritty", executables: ["alacritty"], category: "terminals" },
  { name: "WezTerm", executables: ["wezterm", "wezterm-gui"], category: "terminals" },
  { name: "Ghostty", executables: ["ghostty"], category: "terminals" },
  { name: "Warp", executables: ["warp", "warp-terminal"], category: "terminals" },
  { name: "Tilix", executables: ["tilix"], category: "terminals" },
  { name: "Terminator", executables: ["terminator"], category: "terminals" },
  { name: "rxvt", executables: ["rxvt", "urxvt", "urxvtd", "rxvt-unicode"], category: "terminals" },
  { name: "XFCE Terminal", executables: ["xfce4-terminal"], category: "terminals" },
  { name: "LXTerminal", executables: ["lxterminal"], category: "terminals" },
  { name: "MATE Terminal", executables: ["mate-terminal"], category: "terminals" },
  { name: "st", executables: ["st"], category: "terminals" },
  { name: "foot", executables: ["foot", "footclient"], category: "terminals" },
  { name: "Console", executables: ["kgx", "gnome-console"], category: "terminals" },
  // GNOME's terminal on Fedora 41 and later and Ubuntu 25.10, LXQt's (Lubuntu), and the drop-down and other terminals a person installs.
  { name: "Ptyxis", executables: ["ptyxis", "ptyxis-agent"], category: "terminals" },
  { name: "QTerminal", executables: ["qterminal"], category: "terminals" },
  { name: "Yakuake", executables: ["yakuake"], category: "terminals" },
  { name: "Guake", executables: ["guake"], category: "terminals" },
  { name: "Tilda", executables: ["tilda"], category: "terminals" },
  { name: "Terminology", executables: ["terminology"], category: "terminals" },
  { name: "Sakura", executables: ["sakura"], category: "terminals" },
  { name: "cool-retro-term", executables: ["cool-retro-term"], category: "terminals" },
  { name: "Deepin Terminal", executables: ["deepin-terminal"], category: "terminals" },
  { name: "mlterm", executables: ["mlterm"], category: "terminals" },
  // COSMIC's terminal (Pop!_OS 24.04's default), and Black Box, Tabby, Hyper, Rio and Contour (W3B-35's third re-check).
  { name: "COSMIC Terminal", executables: ["cosmic-term"], category: "terminals" },
  { name: "Black Box", executables: ["blackbox-terminal", "blackbox"], category: "terminals" },
  { name: "Tabby", executables: ["tabby"], category: "terminals" },
  { name: "Hyper", executables: ["hyper"], category: "terminals" },
  { name: "Rio", executables: ["rio"], category: "terminals" },
  { name: "Contour", executables: ["contour"], category: "terminals" },
  /*
   * Whatever terminal Debian's alternative names (openbox's menu and i3's
   * `i3-sensible-terminal` start it): a process started by a link is named
   * for the link, cut to 15 characters, whatever its executable (the wave 4
   * verification's re-check of W3B-35).
   */
  { name: "x-terminal-emulator", executables: ["x-terminal-emulator", "x-terminal-emul"], category: "terminals" },
  // Programs that run code: editors with terminals, IDEs, file managers that open programs.
  { name: "Visual Studio Code", executables: ["code", "code-oss", "codium", "vscodium"], category: "runs code" },
  { name: "Cursor", executables: ["cursor"], category: "runs code" },
  { name: "JetBrains IDEs", executables: ["idea", "pycharm", "webstorm", "goland", "clion", "rider", "phpstorm", "rubymine", "datagrip", "studio"], category: "runs code" },
  { name: "Zed", executables: ["zed", "zeditor"], category: "runs code" },
  { name: "Files", executables: ["nautilus"], category: "runs code" },
  { name: "Dolphin", executables: ["dolphin"], category: "runs code" },
  { name: "Thunar", executables: ["thunar"], category: "runs code" },
  { name: "Nemo", executables: ["nemo"], category: "runs code" },
  { name: "PCManFM", executables: ["pcmanfm", "pcmanfm-qt"], category: "runs code" },
  { name: "Caja", executables: ["caja"], category: "runs code" },
  // Browsers: an address bar opens local files and script addresses, and a drop puts a file into a page.
  { name: "Chrome", executables: ["chrome", "google-chrome", "google-chrome-stable"], category: "browsers" },
  { name: "Chromium", executables: ["chromium", "chromium-browser", "headless_shell", "chrome-headless-shell"], category: "browsers" },
  { name: "Firefox", executables: ["firefox", "firefox-esr", "firefox-bin"], category: "browsers" },
  // And whatever browser Debian's alternatives name, by the name its process gets from the link (the same re-check).
  { name: "x-www-browser", executables: ["x-www-browser", "gnome-www-browser", "gnome-www-brows"], category: "browsers" },
  { name: "Edge", executables: ["msedge", "microsoft-edge", "microsoft-edge-stable"], category: "browsers" },
  { name: "Brave", executables: ["brave", "brave-browser"], category: "browsers" },
  { name: "Epiphany", executables: ["epiphany", "epiphany-browser"], category: "browsers" },
  // Credentials.
  { name: "1Password", executables: ["1password"], category: "credentials" },
  { name: "Bitwarden", executables: ["bitwarden"], category: "credentials" },
  { name: "KeePassXC", executables: ["keepassxc"], category: "credentials" },
  { name: "Passwords and Keys", executables: ["seahorse"], category: "credentials" },
  // System settings.
  { name: "Settings", executables: ["gnome-control-center", "systemsettings", "systemsettings5", "xfce4-settings-manager", "mate-control-center"], category: "system settings" },
  // The operating system's shell.
  { name: "GNOME Shell", executables: ["gnome-shell"], category: "operating system shell" },
  /*
   * Ubuntu's desktop (YB-35; the owner, 2026-11-26, option A): the Desktop
   * Icons extension's full-screen window, drawn by `gjs` running its script.
   * By that script alone, never by `gjs`, which runs whatever it is handed.
   */
  {
    name: "Desktop Icons",
    executables: [],
    script: { interpreters: ["gjs", "gjs-console"], endsWith: "/gnome-shell/extensions/ding@rastersoft.com/app/ding.js" },
    category: "operating system shell",
  },
  { name: "KRunner", executables: ["krunner"], category: "operating system shell" },
  { name: "Plasma", executables: ["plasmashell"], category: "operating system shell" },
  { name: "rofi", executables: ["rofi"], category: "operating system shell" },
  { name: "dmenu", executables: ["dmenu"], category: "operating system shell" },
  // Never driven (§10.2): what asks for a password or locks the screen.
  {
    name: "an authentication prompt",
    executables: ["polkit-gnome-authentication-agent-1", "polkit-kde-authentication-agent-1", "polkit-mate-authentication-agent-1", "lxpolkit", "lxqt-policykit-agent", "xfce-polkit", "mate-polkit"],
    never: true,
  },
  { name: "a password prompt", executables: ["gcr-prompter", "gcr4-ssh-askpass", "ssh-askpass", "pinentry", "pinentry-gnome3", "pinentry-gtk-2", "pinentry-qt"], never: true },
  {
    name: "the screen lock",
    executables: ["gnome-screensaver", "xscreensaver", "xscreensaver-auth", "light-locker", "i3lock", "slock", "xsecurelock", "xlock", "kscreenlocker_greet", "cinnamon-screensaver", "mate-screensaver", "xfce4-screensaver"],
    never: true,
  },
];

const fileName = (path: string): string => {
  const parts = path.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] ?? "";
};

/** A full path shaped like Windows': a drive's (`C:\`, `C:/`), a share's or a device's (`\\server\…`, `\\?\…`). Linux's and macOS's begin with `/`. */
const WINDOWS_SHAPED = /^(?:[A-Za-z]:[\\/]|\\\\|\/\/[?.]\/)/;

/**
 * An executable's full path as the guard compares two of them (design §4,
 * §10.2, §12.4; W5-120): the exclusions, a grant's `exe:` and its denial, and
 * the sensitive set's executables against the path the operating system gives
 * a window's owner. Windows' file names are one file in any case, and each
 * source spells a path its own way — `QueryFullProcessImageName` as the
 * process was started by it, a person as they typed it, `Win32_Process` and
 * the identity index as they read it — so compared exactly, an exclusion, a
 * denial or the sensitive set written in other case missed the window, and
 * each failed open. On a path shaped like Windows' the key is the path with
 * the long-path and device prefixes off (`\\?\C:\…` is `C:\…`, `\\?\UNC\s\…`
 * is `\\s\…`), every `/` a `\`, a run of them one, and each character upper
 * case alone: the ordinal ignore-case comparison Windows' file systems make,
 * and the helper's (`StringComparison.OrdinalIgnoreCase`). Any other path is
 * its own key: Linux's file systems tell case apart, and macOS's paths are
 * compared as real paths (W5-121). A short name (`PROGRA~1`) is not expanded
 * here: that takes the file system.
 */
export function executableKey(path: string): string {
  if (!WINDOWS_SHAPED.test(path)) return path;
  let one = path.replace(/\//g, "\\");
  if (/^\\\\[?.]\\UNC\\/i.test(one)) one = `\\\\${one.slice(8)}`;
  else if (/^\\\\[?.]\\/.test(one)) one = one.slice(4);
  one = one.slice(0, 2) + one.slice(2).replace(/\\{2,}/g, "\\");
  let key = "";
  for (const char of one) {
    const upper = char.toUpperCase();
    key += upper.length === char.length ? upper : char;
  }
  return key;
}

/** Whether two executables' full paths are one file as the guard compares them (`executableKey`). */
export function sameExecutable(a: string, b: string): boolean {
  return a === b || executableKey(a) === executableKey(b);
}

/**
 * What a process is as an application on Linux X11: the names a scope may name
 * it by (its executable's file name, the system's name for the process, and a
 * person's name for it), the name a person reads, and whether it is in the
 * sensitive set or never driven. By the executable and the process name the
 * operating system gives — never by what a window calls itself.
 */
export function linuxApplication(owner: { readonly executable?: string; readonly name?: string; readonly script?: string }): {
  readonly name: string;
  readonly names: readonly string[];
  readonly category?: LinuxApplication["category"];
  readonly never?: true;
} {
  const file = owner.executable === undefined ? "" : fileName(owner.executable).toLowerCase();
  const comm = (owner.name ?? "").toLowerCase();
  const row = linuxScriptRow(owner) ?? LINUX_APPLICATIONS.find((one) => one.executables.includes(file) || (comm !== "" && one.executables.includes(comm)));
  const names = [...new Set([file, comm, ...(row === undefined ? [] : [row.name.toLowerCase()])].filter((one) => one !== ""))];
  return {
    name: row?.name ?? (file !== "" ? fileName(owner.executable!) : owner.name ?? "an application"),
    names,
    ...(row?.category === undefined ? {} : { category: row.category }),
    ...(row?.never === true ? { never: true as const } : {}),
  };
}

/**
 * The row a process is by the script it runs (YB-35): its interpreter, by
 * executable file name or process name, is one the row names, and its script
 * is an absolute path that ends as the row says. Nothing for any other.
 */
export function linuxScriptRow(owner: { readonly executable?: string; readonly name?: string; readonly script?: string }): LinuxApplication | undefined {
  const script = owner.script;
  if (script === undefined || !script.startsWith("/")) return undefined;
  const file = owner.executable === undefined ? "" : fileName(owner.executable).toLowerCase();
  const comm = (owner.name ?? "").toLowerCase();
  return LINUX_APPLICATIONS.find(
    (one) => one.script !== undefined && script.endsWith(one.script.endsWith) && (one.script.interpreters.includes(file) || (comm !== "" && one.script.interpreters.includes(comm))),
  );
}

/**
 * The name a process is known by beside its executable's and its process's,
 * lower case, by the script it runs (YB-35): `desktop icons` for GNOME's
 * desktop. What the driver's guard matches a scope against, as the X11
 * helper's `names_of` does (`LINUX_SCRIPT_NAMES` there).
 */
export function linuxScriptName(owner: { readonly executable?: string; readonly name?: string; readonly script?: string }): string | undefined {
  return linuxScriptRow(owner)?.name.toLowerCase();
}

/** Every executable name a person's name for an application stands for on Linux, lower case: what a scope entry matches. */
export function linuxNamesFor(entry: string): string[] {
  const wanted = entry.trim().toLowerCase();
  const row = LINUX_APPLICATIONS.find((one) => one.name.toLowerCase() === wanted || one.executables.includes(wanted));
  return [...new Set([wanted, ...(row === undefined ? [] : row.executables)])];
}

/** The executable names of the sensitive set on Linux, lower case: what `*` does not cover there. */
export const LINUX_SENSITIVE_EXECUTABLES: readonly string[] = LINUX_APPLICATIONS.filter((one) => one.category !== undefined).flatMap((one) => one.executables);

/**
 * The names of the sensitive set on Linux, lower case, as a guard set's
 * `sensitive` names them: the executables', and the name of each program
 * known by the script it runs (YB-35: `desktop icons`, which the driver gives
 * GNOME's desktop beside `gjs`), so that `*` never covers it by any name.
 */
export const LINUX_SENSITIVE_NAMES: readonly string[] = [
  ...LINUX_SENSITIVE_EXECUTABLES,
  ...LINUX_APPLICATIONS.filter((one) => one.category !== undefined && one.script !== undefined).map((one) => one.name.toLowerCase()),
];

/** The ask set's names on Linux, lower case (0.2.13): what `*` does not cover there. */
export const LINUX_ASKED_NAMES: readonly string[] = [
  ...LINUX_APPLICATIONS.filter((one) => askedCategory(one.category)).flatMap((one) => one.executables),
  ...LINUX_APPLICATIONS.filter((one) => askedCategory(one.category) && one.script !== undefined).map((one) => one.name.toLowerCase()),
];

/** The executable names never driven on Linux, lower case (§10.2's hard exclusions). */
export const LINUX_NEVER_EXECUTABLES: readonly string[] = LINUX_APPLICATIONS.filter((one) => one.never === true).flatMap((one) => one.executables);

/* ── applications on macOS, by what the kernel and LaunchServices say a process is ── */

/**
 * How an application is known on macOS (design §4, §10.2; CA-D02).
 *
 * The window server gives a window's owner as a process, and the operating
 * system gives that process's executable (its real path), the name the kernel
 * keeps for it, and the bundle identifier of the outermost `.app` it lies in
 * (`com.apple.TextEdit`), as the bundle's own `Info.plist` and LaunchServices
 * say it — never a window's title, which the application writes itself. So an
 * application is named on macOS by its executable's file name, its process
 * name or its bundle identifier, and a person's name for it ("Chrome",
 * "System Settings") is this table's row. `exe:<path>` names one executable
 * by its real path.
 *
 * A row's `category` puts it in the sensitive set, and `never` makes it a hard
 * exclusion, as on Linux. Anything not in the table is an ordinary
 * application, named by its executable's file name, its process name or its
 * bundle identifier, which `*` covers, unless what it is puts it in the set:
 * its own `Info.plist`, the interpreter it runs under, or contents that match
 * a row's (§10.2). The table is the floor, and an addition here is a reviewed
 * change. Yam is not in it: Yam is excluded by identity, wherever it lies.
 */
export interface MacApplication {
  /** What a person calls it: what a request and a refusal say. */
  readonly name: string;
  /** The bundle identifiers it runs under, lower case. */
  readonly bundles: readonly string[];
  /** The executable file names and process names it runs as, lower case. */
  readonly executables: readonly string[];
  readonly category?: (typeof SENSITIVE_APPLICATIONS)[number]["category"];
  /** A hard exclusion: never driven, whatever is granted. */
  readonly never?: true;
}

export const MACOS_APPLICATIONS: readonly MacApplication[] = [
  // Terminals.
  { name: "Terminal", bundles: ["com.apple.terminal"], executables: ["terminal"], category: "terminals" },
  { name: "iTerm2", bundles: ["com.googlecode.iterm2"], executables: ["iterm2"], category: "terminals" },
  { name: "Warp", bundles: ["dev.warp.warp-stable"], executables: ["warp"], category: "terminals" },
  { name: "Ghostty", bundles: ["com.mitchellh.ghostty"], executables: ["ghostty"], category: "terminals" },
  { name: "kitty", bundles: ["net.kovidgoyal.kitty"], executables: ["kitty"], category: "terminals" },
  { name: "Alacritty", bundles: ["org.alacritty"], executables: ["alacritty"], category: "terminals" },
  { name: "WezTerm", bundles: ["com.github.wez.wezterm"], executables: ["wezterm", "wezterm-gui"], category: "terminals" },
  // Programs that run code: editors with terminals, IDEs, script runners, and the file manager that opens programs.
  { name: "Visual Studio Code", bundles: ["com.microsoft.vscode", "com.microsoft.vscodeinsiders"], executables: ["code", "code - insiders"], category: "runs code" },
  { name: "Cursor", bundles: ["com.todesktop.230313mzl4w4u92"], executables: ["cursor"], category: "runs code" },
  {
    name: "JetBrains IDEs",
    bundles: [
      "com.jetbrains.intellij", "com.jetbrains.intellij.ce", "com.jetbrains.pycharm", "com.jetbrains.pycharm.ce", "com.jetbrains.webstorm",
      "com.jetbrains.goland", "com.jetbrains.clion", "com.jetbrains.rider", "com.jetbrains.phpstorm", "com.jetbrains.rubymine", "com.jetbrains.datagrip",
      "com.google.android.studio",
    ],
    executables: ["idea", "pycharm", "webstorm", "goland", "clion", "rider", "phpstorm", "rubymine", "datagrip", "studio"],
    category: "runs code",
  },
  { name: "Xcode", bundles: ["com.apple.dt.xcode"], executables: ["xcode"], category: "runs code" },
  { name: "Zed", bundles: ["dev.zed.zed"], executables: ["zed"], category: "runs code" },
  { name: "Script Editor", bundles: ["com.apple.scripteditor2"], executables: ["script editor"], category: "runs code" },
  { name: "Automator", bundles: ["com.apple.automator"], executables: ["automator"], category: "runs code" },
  { name: "Shortcuts", bundles: ["com.apple.shortcuts"], executables: ["shortcuts"], category: "runs code" },
  { name: "Finder", bundles: ["com.apple.finder"], executables: ["finder"], category: "runs code" },
  // Browsers, each by the name macOS gives it: an address bar opens local files and script addresses.
  { name: "Safari", bundles: ["com.apple.safari", "com.apple.safaritechnologypreview"], executables: ["safari", "safari technology preview"], category: "browsers" },
  {
    name: "Chrome",
    bundles: ["com.google.chrome", "com.google.chrome.canary", "com.google.chrome.beta", "com.google.chrome.dev"],
    executables: ["google chrome", "google chrome canary", "google chrome beta", "google chrome dev"],
    category: "browsers",
  },
  { name: "Chromium", bundles: ["org.chromium.chromium"], executables: ["chromium"], category: "browsers" },
  {
    name: "Edge",
    bundles: ["com.microsoft.edgemac", "com.microsoft.edgemac.beta", "com.microsoft.edgemac.dev", "com.microsoft.edgemac.canary"],
    executables: ["microsoft edge", "microsoft edge beta", "microsoft edge dev", "microsoft edge canary"],
    category: "browsers",
  },
  {
    name: "Brave",
    bundles: ["com.brave.browser", "com.brave.browser.beta", "com.brave.browser.nightly"],
    executables: ["brave browser", "brave browser beta", "brave browser nightly"],
    category: "browsers",
  },
  {
    name: "Firefox",
    bundles: ["org.mozilla.firefox", "org.mozilla.firefoxdeveloperedition", "org.mozilla.nightly"],
    executables: ["firefox"],
    category: "browsers",
  },
  { name: "Arc", bundles: ["company.thebrowser.browser"], executables: ["arc"], category: "browsers" },
  { name: "Opera", bundles: ["com.operasoftware.opera"], executables: ["opera", "opera gx"], category: "browsers" },
  { name: "Vivaldi", bundles: ["com.vivaldi.vivaldi"], executables: ["vivaldi"], category: "browsers" },
  { name: "DuckDuckGo", bundles: ["com.duckduckgo.macos.browser"], executables: ["duckduckgo"], category: "browsers" },
  // Named by process only where the bundle identifier is not one this table is sure of.
  { name: "Zen", bundles: [], executables: ["zen", "zen browser"], category: "browsers" },
  ...["Orion", "Dia", "Comet", "ChatGPT Atlas", "LibreWolf", "Waterfox", "Tor Browser", "Floorp", "Thorium", "SigmaOS"].map(
    (name): MacApplication => ({ name, bundles: [], executables: [name.toLowerCase()], category: "browsers" }),
  ),
  // Credentials.
  { name: "1Password", bundles: ["com.1password.1password", "com.agilebits.onepassword7"], executables: ["1password", "1password 7"], category: "credentials" },
  { name: "Bitwarden", bundles: ["com.bitwarden.desktop"], executables: ["bitwarden"], category: "credentials" },
  { name: "KeePassXC", bundles: ["org.keepassxc.keepassxc"], executables: ["keepassxc"], category: "credentials" },
  { name: "Dashlane", bundles: [], executables: ["dashlane"], category: "credentials" },
  { name: "LastPass", bundles: [], executables: ["lastpass"], category: "credentials" },
  { name: "Keychain Access", bundles: ["com.apple.keychainaccess"], executables: ["keychain access"], category: "credentials" },
  { name: "Passwords", bundles: ["com.apple.passwords"], executables: ["passwords"], category: "credentials" },
  // System settings.
  { name: "System Settings", bundles: ["com.apple.systempreferences"], executables: ["system settings", "system preferences"], category: "system settings" },
  // The operating system's shell.
  { name: "Spotlight", bundles: ["com.apple.spotlight"], executables: ["spotlight"], category: "operating system shell" },
  { name: "Alfred", bundles: ["com.runningwithcrayons.alfred"], executables: ["alfred"], category: "operating system shell" },
  { name: "Raycast", bundles: ["com.raycast.macos"], executables: ["raycast"], category: "operating system shell" },
  { name: "Dock", bundles: ["com.apple.dock"], executables: ["dock"], category: "operating system shell" },
  /*
   * Notification Center draws every banner and alert (W5-571; the owner,
   * 2026-11-03: "B and C"): what one shows (a message, a code) and what a
   * click or a reply there does is the sender's, so `*` neither shows nor
   * reaches it, and only a grant that names it does.
   */
  { name: "Notification Center", bundles: ["com.apple.notificationcenterui"], executables: ["notificationcenter"], category: "operating system shell" },
  // Never driven (§10.2): what asks for a password, authenticates, or stands at the login.
  { name: "an authentication prompt", bundles: ["com.apple.securityagent"], executables: ["securityagent"], never: true },
  { name: "a password prompt", bundles: [], executables: ["coreautha"], never: true },
  { name: "a system alert", bundles: ["com.apple.usernotificationcenter"], executables: ["usernotificationcenter"], never: true },
  { name: "the login window", bundles: ["com.apple.loginwindow"], executables: ["loginwindow"], never: true },
];

/**
 * What a process is as an application on macOS: the names a scope may name it
 * by (its executable's file name, the system's name for the process, its
 * bundle identifier, and a person's name for it), the name a person reads,
 * and whether it is in the sensitive set or never driven. By what the
 * operating system gives — never by what a window calls itself.
 */
export function macApplication(owner: { readonly executable?: string; readonly name?: string; readonly bundle?: string }): {
  readonly name: string;
  readonly names: readonly string[];
  readonly category?: MacApplication["category"];
  readonly never?: true;
} {
  const file = owner.executable === undefined ? "" : fileName(owner.executable).toLowerCase();
  const comm = (owner.name ?? "").toLowerCase();
  const bundle = (owner.bundle ?? "").toLowerCase();
  const row = MACOS_APPLICATIONS.find(
    (one) => (bundle !== "" && one.bundles.includes(bundle)) || (file !== "" && one.executables.includes(file)) || (comm !== "" && one.executables.includes(comm)),
  );
  const names = [...new Set([file, comm, bundle, ...(row === undefined ? [] : [row.name.toLowerCase()])].filter((one) => one !== ""))];
  return {
    name: row?.name ?? (owner.name !== undefined && owner.name !== "" ? owner.name : file !== "" ? fileName(owner.executable!) : owner.bundle ?? "an application"),
    names,
    ...(row?.category === undefined ? {} : { category: row.category }),
    ...(row?.never === true ? { never: true as const } : {}),
  };
}

/** Every name a person's name, a bundle identifier or an executable name stands for on macOS, lower case: what a scope entry matches. */
export function macNamesFor(entry: string): string[] {
  const wanted = entry.trim().toLowerCase();
  const row = MACOS_APPLICATIONS.find((one) => one.name.toLowerCase() === wanted || one.bundles.includes(wanted) || one.executables.includes(wanted));
  return [...new Set([wanted, ...(row === undefined ? [] : [...row.bundles, ...row.executables])])];
}

/** The bundle identifiers and executable names of the sensitive set on macOS, lower case: what `*` does not cover there. */
export const MACOS_SENSITIVE_NAMES: readonly string[] = MACOS_APPLICATIONS.filter((one) => one.category !== undefined).flatMap((one) => [...one.bundles, ...one.executables]);
/** The ask set's names on macOS (0.2.13): what `*` does not cover there, by bundle and executable. */
export const MACOS_ASKED_NAMES: readonly string[] = MACOS_APPLICATIONS.filter((one) => askedCategory(one.category) || askedByName([one.name])).flatMap((one) => [...one.bundles, ...one.executables]);

/** The bundle identifiers and executable names never driven on macOS, lower case (§10.2's hard exclusions). */
export const MACOS_NEVER_NAMES: readonly string[] = MACOS_APPLICATIONS.filter((one) => one.never === true).flatMap((one) => [...one.bundles, ...one.executables]);

/* ── applications on Windows, by what Windows says a process runs ─────────── */

/**
 * How an application is known on Windows (design §4, §10.2, §13.4; CA-D03,
 * W5-41).
 *
 * Windows gives a window's owner as a process (`GetWindowThreadProcessId`),
 * and the process's executable by its full path (`QueryFullProcessImageName`)
 * — never a class or a title a program writes on its own window. So an
 * application is named on Windows by its executable's file name
 * (`WindowsTerminal.exe`), and a scope may leave out the `.exe`; a person's
 * name for it ("Windows Terminal") is this table's row. `exe:<path>` names one
 * executable by its full path.
 *
 * A row's `category` puts it in the sensitive set, and `never` makes it a hard
 * exclusion, as on Linux and macOS. Anything not in the table is an ordinary
 * application, which `*` covers. The table is the floor, and an addition here
 * is a reviewed change. Until p4 runs it in the Windows guest it is from
 * Microsoft's documentation and each program's own, not from a process table
 * read on Windows (spikes/windows-helper.md).
 */
export interface WindowsApplication {
  /** What a person calls it: what a request and a refusal say. */
  readonly name: string;
  /** The executable file names it runs as, lower case, with `.exe`. */
  readonly executables: readonly string[];
  readonly category?: (typeof SENSITIVE_APPLICATIONS)[number]["category"];
  /** A hard exclusion: never driven, whatever is granted. */
  readonly never?: true;
}

export const WINDOWS_APPLICATIONS: readonly WindowsApplication[] = [
  // Terminals: the console host owns a classic console's window, OpenConsole a Windows Terminal's own.
  { name: "Windows Terminal", executables: ["windowsterminal.exe", "wt.exe", "openconsole.exe"], category: "terminals" },
  { name: "Console Window Host", executables: ["conhost.exe"], category: "terminals" },
  { name: "Command Prompt", executables: ["cmd.exe"], category: "terminals" },
  { name: "PowerShell", executables: ["powershell.exe", "pwsh.exe"], category: "terminals" },
  { name: "Windows Subsystem for Linux", executables: ["wsl.exe", "wslhost.exe", "bash.exe"], category: "terminals" },
  { name: "Git Bash", executables: ["mintty.exe", "git-bash.exe"], category: "terminals" },
  { name: "ConEmu", executables: ["conemu.exe", "conemu64.exe"], category: "terminals" },
  { name: "Alacritty", executables: ["alacritty.exe"], category: "terminals" },
  { name: "WezTerm", executables: ["wezterm.exe", "wezterm-gui.exe"], category: "terminals" },
  { name: "Warp", executables: ["warp.exe"], category: "terminals" },
  { name: "Tabby", executables: ["tabby.exe"], category: "terminals" },
  { name: "Hyper", executables: ["hyper.exe"], category: "terminals" },
  { name: "PuTTY", executables: ["putty.exe", "kitty_portable.exe"], category: "terminals" },
  { name: "MobaXterm", executables: ["mobaxterm.exe"], category: "terminals" },
  // Programs that run code: editors with terminals, IDEs, script hosts, the file manager.
  { name: "Visual Studio Code", executables: ["code.exe", "code - insiders.exe", "vscodium.exe"], category: "runs code" },
  { name: "Cursor", executables: ["cursor.exe"], category: "runs code" },
  { name: "Visual Studio", executables: ["devenv.exe"], category: "runs code" },
  {
    name: "JetBrains IDEs",
    executables: ["idea64.exe", "pycharm64.exe", "webstorm64.exe", "goland64.exe", "clion64.exe", "rider64.exe", "phpstorm64.exe", "rubymine64.exe", "datagrip64.exe", "studio64.exe"],
    category: "runs code",
  },
  { name: "Zed", executables: ["zed.exe"], category: "runs code" },
  { name: "PowerShell ISE", executables: ["powershell_ise.exe"], category: "runs code" },
  { name: "Windows Script Host", executables: ["wscript.exe", "cscript.exe", "mshta.exe"], category: "runs code" },
  // Explorer is the file manager, the taskbar and the Run dialog at once.
  { name: "File Explorer", executables: ["explorer.exe"], category: "runs code" },
  // Browsers: an address bar opens local files and script addresses, and a drop puts a file into a page.
  { name: "Chrome", executables: ["chrome.exe"], category: "browsers" },
  { name: "Edge", executables: ["msedge.exe"], category: "browsers" },
  { name: "Firefox", executables: ["firefox.exe"], category: "browsers" },
  { name: "Brave", executables: ["brave.exe"], category: "browsers" },
  { name: "Opera", executables: ["opera.exe"], category: "browsers" },
  { name: "Vivaldi", executables: ["vivaldi.exe"], category: "browsers" },
  { name: "Arc", executables: ["arc.exe"], category: "browsers" },
  { name: "Zen", executables: ["zen.exe"], category: "browsers" },
  { name: "LibreWolf", executables: ["librewolf.exe"], category: "browsers" },
  { name: "Waterfox", executables: ["waterfox.exe"], category: "browsers" },
  { name: "Floorp", executables: ["floorp.exe"], category: "browsers" },
  { name: "Thorium", executables: ["thorium.exe"], category: "browsers" },
  { name: "Internet Explorer", executables: ["iexplore.exe"], category: "browsers" },
  // Credentials.
  { name: "1Password", executables: ["1password.exe"], category: "credentials" },
  { name: "Bitwarden", executables: ["bitwarden.exe"], category: "credentials" },
  { name: "KeePassXC", executables: ["keepassxc.exe"], category: "credentials" },
  { name: "KeePass", executables: ["keepass.exe"], category: "credentials" },
  { name: "Dashlane", executables: ["dashlane.exe"], category: "credentials" },
  { name: "LastPass", executables: ["lastpass.exe"], category: "credentials" },
  // System settings.
  { name: "Settings", executables: ["systemsettings.exe"], category: "system settings" },
  { name: "Control Panel", executables: ["control.exe"], category: "system settings" },
  { name: "Microsoft Management Console", executables: ["mmc.exe"], category: "system settings" },
  { name: "Registry Editor", executables: ["regedit.exe"], category: "system settings" },
  { name: "Task Manager", executables: ["taskmgr.exe"], category: "system settings" },
  // The operating system's shell.
  { name: "Start menu", executables: ["startmenuexperiencehost.exe"], category: "operating system shell" },
  { name: "Windows Search", executables: ["searchhost.exe", "searchapp.exe", "searchui.exe"], category: "operating system shell" },
  { name: "Windows shell", executables: ["shellexperiencehost.exe", "shellhost.exe"], category: "operating system shell" },
  { name: "PowerToys Run", executables: ["powertoys.powerlauncher.exe"], category: "operating system shell" },
  // Never driven (§10.2): what asks for elevation or a password, and the sign-in and lock screens.
  { name: "a permission prompt", executables: ["consent.exe"], never: true },
  { name: "a password prompt", executables: ["credentialuibroker.exe", "pinentry.exe", "pinentry-w32.exe", "pinentry-qt.exe", "pinentry-basic.exe"], never: true },
  { name: "the sign-in screen", executables: ["logonui.exe"], never: true },
  { name: "the lock screen", executables: ["lockapp.exe"], never: true },
];

const withoutExe = (name: string): string => (name.toLowerCase().endsWith(".exe") ? name.slice(0, -4) : name);

/**
 * What a process is as an application on Windows: the names a scope may name
 * it by (its executable's file name, with and without `.exe`, and a person's
 * name for it), the name a person reads, and whether it is in the sensitive
 * set or never driven. By the executable Windows gives — never by what a
 * window calls itself.
 */
export function windowsApplication(owner: { readonly executable?: string; readonly name?: string }): {
  readonly name: string;
  readonly names: readonly string[];
  readonly category?: WindowsApplication["category"];
  readonly never?: true;
} {
  const file = owner.executable === undefined ? "" : fileName(owner.executable).toLowerCase();
  const comm = (owner.name ?? "").trim().toLowerCase();
  const exe = (one: string): string => (one === "" || one.endsWith(".exe") ? one : `${one}.exe`);
  const row = WINDOWS_APPLICATIONS.find(
    (one) => (file !== "" && one.executables.includes(file)) || (comm !== "" && (one.executables.includes(exe(comm)) || one.name.toLowerCase() === comm)),
  );
  const names = [...new Set([file, withoutExe(file), comm, exe(comm), withoutExe(comm), ...(row === undefined ? [] : [row.name.toLowerCase()])].filter((one) => one !== ""))];
  const shown = file !== "" ? withoutExe(fileName(owner.executable!)) : owner.name !== undefined && owner.name.trim() !== "" ? withoutExe(owner.name.trim()) : "an application";
  return {
    name: row?.name ?? shown,
    names,
    ...(row?.category === undefined ? {} : { category: row.category }),
    ...(row?.never === true ? { never: true as const } : {}),
  };
}

/** Every executable name a person's name for an application stands for on Windows, lower case, each with `.exe`: what a scope entry matches. */
export function windowsNamesFor(entry: string): string[] {
  const wanted = entry.trim().toLowerCase();
  const exe = wanted.endsWith(".exe") ? wanted : `${wanted}.exe`;
  const row = WINDOWS_APPLICATIONS.find((one) => one.name.toLowerCase() === wanted || one.executables.includes(exe));
  return [...new Set([wanted, exe, ...(row === undefined ? [] : row.executables)])];
}

/** The executable names of the sensitive set on Windows, lower case: what `*` does not cover there. */
export const WINDOWS_SENSITIVE_EXECUTABLES: readonly string[] = WINDOWS_APPLICATIONS.filter((one) => one.category !== undefined).flatMap((one) => one.executables);
/** The ask set's executables on Windows (0.2.13): what `*` does not cover there. */
export const WINDOWS_ASKED_EXECUTABLES: readonly string[] = WINDOWS_APPLICATIONS.filter((one) => askedCategory(one.category)).flatMap((one) => one.executables);

/** The executable names never driven on Windows, lower case (§10.2's hard exclusions). */
export const WINDOWS_NEVER_EXECUTABLES: readonly string[] = WINDOWS_APPLICATIONS.filter((one) => one.never === true).flatMap((one) => one.executables);

/** The platforms a display session runs on, as Node names them. */
export type DisplayPlatform = "darwin" | "linux" | "win32";

/**
 * Chords the operating system or window manager consumes, on each platform:
 * they need `input.system` there, and the display posts them where the
 * system acts on them, judged by no window (YB-29). On any other platform
 * each is an ordinary key, which goes to the window that has the keyboard and
 * is judged there. On macOS only Command-Space is the system's (Spotlight);
 * Command-R, Command alone, Control-Option-T and Option-F2 are an
 * application's keys, so a terminal in front gets them and is asked about as
 * a terminal (YB-25). `cmd` is `super`. On Linux, GNOME's overview, terminal
 * and run dialog; on Windows, Start and Run.
 */
export const OS_RESERVED_CHORDS_BY_PLATFORM = {
  darwin: ["cmd+space"],
  linux: ["super", "ctrl+alt+t", "alt+F2"],
  win32: ["super", "super+r"],
} as const satisfies Record<DisplayPlatform, readonly string[]>;

/** Every platform's reserved chords together (`OS_RESERVED_CHORDS_BY_PLATFORM`): what a page is never sent, whatever computer it runs on. */
export const OS_RESERVED_CHORDS = ["super", "super+r", "ctrl+alt+t", "cmd+space", "alt+F2"] as const;

/** The chords one platform's system keeps for itself; every platform's together where no platform is named. */
export function osReservedChords(platform?: string): readonly string[] {
  return platform === "darwin" || platform === "linux" || platform === "win32" ? OS_RESERVED_CHORDS_BY_PLATFORM[platform] : OS_RESERVED_CHORDS;
}

/**
 * Chords that read or write the clipboard (design §12.1): they need
 * `clipboard.read` or `clipboard.write` beside the keyboard. On X11 a middle
 * click pastes the primary selection, so it needs `clipboard.read` too.
 */
export const CLIPBOARD_CHORDS = {
  read: ["ctrl+v", "shift+Insert", "super+v", "ctrl+shift+v"],
  write: ["ctrl+c", "ctrl+x", "ctrl+Insert", "shift+Delete", "super+c", "super+x", "ctrl+shift+c"],
} as const;

/**
 * The stop chord (design §8): every agent stops when a person presses it. The
 * app registers it, and so does the display driver where the OS lets it
 * without another permission (`XGrabKey` on X11), so a stop works with the app
 * closed.
 */
export const STOP_CHORD = "ctrl+alt+shift+Escape";

/* ── principals, grants, requests ──────────────────────────────────────────── */

/** Who is asking (design §3.1). `id` is per connection and unguessable. */
export const principalSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["person", "agent", "unattributed"]),
  channel: z.enum(["app", "terminal"]).optional(),
  label: z.string(),
  transport: z.enum(["stdio", "http", "cli", "service"]),
  client: z.object({ name: z.string(), version: z.string().optional() }).optional(),
  process: z
    .object({
      pid: z.number().int(),
      executable: z.string(),
      parent: z.number().int(),
      session: z.number().int().optional(),
      verified: z.boolean(),
    })
    .optional(),
  host: z.object({ pid: z.number().int(), executable: z.string(), signer: z.string().optional() }).optional(),
  /**
   * A command-line program's run (Yam 0.2.13): the program it runs under, by
   * name, and that process's start time, which with `host` is the run. Its
   * commands share the run's principal id.
   */
  program: z.object({ name: z.string(), start: z.string() }).optional(),
  agent: z.string().optional(),
  attributedFrom: z.string().optional(),
  /** For an attributed connection: the agent connection whose grants it acts under. */
  actingFor: z.string().optional(),
  /**
   * For an agent: its configuration (design §5.3) — its server's flags, its
   * directory, and the programs that started it. What a reconnected copy of
   * the same agent shares, so quotas and timed approvals outlive a reconnect.
   */
  configuration: z.string().optional(),
});
export type Principal = z.infer<typeof principalSchema>;

export const grantLifetimeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), batch: z.string() }),
  z.object({ kind: z.literal("disconnect") }),
  z.object({ kind: z.literal("until"), until: z.string() }),
  z.object({ kind: z.literal("always") }),
]);

export const grantSchema = z.object({
  id: z.string().min(1),
  /** A paired agent, a connection, `unattributed`, or `agent:*`. */
  principal: z.string().min(1),
  permission: permissionSchema,
  scope: z.array(z.string()),
  effect: z.enum(["allow", "ask", "deny"]),
  lifetime: grantLifetimeSchema,
  attendance: z.union([
    z.literal("attended"),
    z.object({ unattended: z.object({ display: z.string(), until: z.string() }) }),
  ]),
  origin: z.enum(["policy", "approval", "launch", "default"]),
  createdBy: z.string(),
  createdAt: z.string(),
  reason: z.string().optional(),
  /** Made by a handover (D2): where the person handed over, which the audit records with every decision it makes. */
  handover: z.object({ via: z.enum(["harness", "yam", "command-line"]) }).optional(),
});
export type Grant = z.infer<typeof grantSchema>;

/** A grant as the broker lists it: with how many of its live clips it has given, where it gives any (Q35). */
export const listedGrantSchema = grantSchema.extend({ clips: z.object({ used: z.number().int().nonnegative(), of: z.number().int().positive() }).optional() });

export const accessRequestSchema = z.object({
  id: z.string().min(1),
  principal: z.string(),
  /**
   * The paired agent the asker is (PA-16), by its record: present only when it
   * presented that agent's credential. Its name is a label any client can
   * declare, so this — not the name — is what tells a person which agent asks
   * (design §7.1; W2-13).
   */
  agent: z.string().optional(),
  asks: z
    .array(
      z.object({
        permission: permissionSchema,
        /** What a grant made from it covers, and what the record keeps: an application's program (`gjs-console`), a display, a host. */
        scope: z.array(z.string()),
        /**
         * What a person calls the place it is on, where the scope is a
         * program's name they do not know (W5-481; W5-412): "the desktop" for
         * GNOME's desktop icons, whose program is `gjs-console`. The words a
         * view draws, alone: the scope stays what is granted and recorded.
         * Absent where the scope is what a person knows it by, and where one
         * ask covers windows a person calls differently.
         */
        said: z.string().optional(),
      }),
    )
    .min(1),
  batch: z.string().optional(),
  preview: z.array(z.string()),
  risk: z.enum(["low", "medium", "high"]),
  reason: z.object({ text: z.string(), by: z.literal("agent") }).optional(),
  status: z.enum(["pending", "approved", "denied", "expired", "cancelled"]),
  createdAt: z.string(),
  expiresAt: z.string(),
  /**
   * Where it was answered, when not in Yam (D6): in the harness of the agent
   * that asked, whose MCP server elicited the person's answer, with the
   * reason they gave for a no.
   */
  answer: z.object({ via: z.literal("harness"), reason: z.string().optional() }).optional(),
  /** It asks for a handover (D2): approving it hands the computer to the agent until it disconnects. */
  handover: z.literal(true).optional(),
  /**
   * Where the person is asked (D1): in the prompt of the harness that drives
   * the agent, by the client's name. Yam's window lists it without notifying
   * or coming forward, since that prompt is the person's one place.
   */
  askedIn: z.object({ harness: z.string() }).optional(),
});
export type AccessRequest = z.infer<typeof accessRequestSchema>;

/* ── what a refusal tells the caller to do next (design §7.3) ─────────────── */

export const NEXT_KINDS = ["screenshot", "wait-for-person", "tell-person", "wait-for-release", "do-not-retry"] as const;
export type NextKind = (typeof NEXT_KINDS)[number];

export const errorNextSchema = z.object({
  kind: z.enum(NEXT_KINDS),
  /** For `wait-for-person`: the request to ask about. */
  request: z.string().optional(),
  /** For `wait-for-person`: the tool or command that answers. */
  checkWith: z.string().optional(),
  /** For `tell-person`: a sentence the agent can repeat as it is. */
  sentence: z.string().optional(),
});
export type ErrorNext = z.infer<typeof errorNextSchema>;

/** Why a `PERMISSION_REQUIRED` refusal happened, so a view offers the right fix. */
export const PERMISSION_REFUSAL_KINDS = ["grant", "os", "excluded", "unattended", "off"] as const;

/* ── what a person keeps ahead of time: switches and known programs (D12) ── */

/**
 * The capabilities Access has a switch for (D12, the owner's decision of
 * 2026-10-14; design §5.4). Each is one or more permissions of the catalogue,
 * so a switch is read where every permission is decided, and nothing reaches
 * the computer around it.
 */
export const CAPABILITIES = ["screen", "pointer", "keyboard", "clipboard", "windows", "programs", "apps"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export const capabilitySchema = z.enum(CAPABILITIES);

/**
 * Which permissions each switch covers (design §5.4). Every permission that
 * reaches what is on the person's computer belongs to exactly one switch
 * (`screen.live` to one of its own, `LIVE_VIEW_SWITCH`, which is off until
 * the person turns it on), and
 * the rest — a page in a browser Yam starts, a file put into a page, a
 * request to a host, a project's flows — to none, because none of them reaches
 * the screen, the pointer, the keyboard, the clipboard or a program.
 *
 * - The keyboard is typing and the shortcuts the computer keeps for itself
 *   (`input.system`): a reserved chord is pressed on the keyboard, and a
 *   person who turned the keyboard off meant those too.
 * - Apps are an application driven through its accessibility interface
 *   (`app.drive`) and a browser that was already running (`web.attach`): both
 *   reach an application already open on the person's screen, with what it is
 *   signed in to, which is what a stop refuses besides computer control.
 */
export const CAPABILITY_PERMISSIONS: Readonly<Record<Capability, readonly Permission[]>> = {
  screen: ["screen.view"],
  pointer: ["input.pointer"],
  keyboard: ["input.keyboard", "input.system"],
  clipboard: ["clipboard.read", "clipboard.write"],
  windows: ["window.manage"],
  programs: ["program.start"],
  apps: ["app.drive", "web.attach"],
};

/**
 * Live view's own switch, and the one value that turns it on: `"liveView":
 * "ask"` in the person's policy. It is not one of `CAPABILITIES`, because
 * those mean *Ask* when nothing is written, and this one means *Off*: a file
 * that is missing or damaged, a missing key and any other value (`allowed`
 * among them) all leave live view off. Access, the cockpit and `yam access
 * controls` draw it beside the others as `LIVE_VIEW`.
 */
export const LIVE_VIEW_SWITCH = "ask" as const;
export type LiveViewSwitch = typeof LIVE_VIEW_SWITCH;

/** The most applications one request, or one clip, may name. */
export const LIVE_VIEW_APPLICATIONS = 5;

/** What live view's switch is called where a switch is named: in `yam access switch`, and in the broker's answer. */
export const LIVE_VIEW = "live-view" as const;

/** Every switch a person has on Access: the capabilities, and live view's own. */
export const ACCESS_SWITCHES = [...CAPABILITIES, LIVE_VIEW] as const;
export type AccessSwitchName = (typeof ACCESS_SWITCHES)[number];
export const accessSwitchSchema = z.enum(ACCESS_SWITCHES);

/** The switch a permission is under, or none. */
export function capabilityOf(permission: string): Capability | undefined {
  return CAPABILITIES.find((one) => (CAPABILITY_PERMISSIONS[one] as readonly string[]).includes(permission));
}

/** What each switch is called and covers, in a person's words: every view draws these and nothing restates them. */
export const CAPABILITY_WORDS: Readonly<Record<Capability, { readonly name: string; readonly covers: string }>> = {
  screen: { name: "The screen", covers: "See the windows on your screen." },
  pointer: { name: "The pointer", covers: "Move and click your pointer." },
  keyboard: { name: "The keyboard", covers: "Type, press keys, and press the shortcuts your computer keeps for itself." },
  clipboard: { name: "The clipboard", covers: "Read, paste or replace what is on your clipboard." },
  windows: { name: "Windows", covers: "Move, resize, minimise and close windows." },
  programs: { name: "Programs", covers: "Start programs as you." },
  apps: { name: "Apps", covers: "Use applications that are already open, and join a browser that is already running." },
};

/**
 * Live view's switch, in a person's words. The note says what an agent sees
 * while it watches and who keeps the pictures: a person reads it where they
 * turn the switch on, because the name alone does not say it.
 */
export const LIVE_VIEW_WORDS = {
  name: "Live view",
  covers: "Watch the applications you allow for a few seconds at a time, as a short run of pictures.",
  note:
    "It sees their windows whole, with the parts another window covers and windows on another desktop, and everything shown or typed in them while it watches. " +
    "Typing in a password field your Mac protects ends it; it cannot tell a password shown in clear, or a one-time code. " +
    "Yam keeps no picture. Your agent's own app keeps them, and may save each one as a file.",
  untestedOnIntel: "Live view has not been tested on Intel Macs.",
} as const;

/** What a switch is called and covers, live view's too. */
export function accessSwitchWords(name: AccessSwitchName): { readonly name: string; readonly covers: string } {
  return name === LIVE_VIEW ? LIVE_VIEW_WORDS : CAPABILITY_WORDS[name];
}

/** A switch: *Off* is a deny no grant overrides; *Ask* is the grants and the defaults as they are; *Allowed* lets the programs you allow use it without asking. */
export const SWITCH_STATES = ["off", "ask", "allowed"] as const;
export type SwitchState = (typeof SWITCH_STATES)[number];
export const switchStateSchema = z.enum(SWITCH_STATES);

/** The states a switch has. Live view is Off or Ask: nothing watches a person's windows unasked. */
export function accessSwitchStates(name: AccessSwitchName): readonly SwitchState[] {
  return name === LIVE_VIEW ? ["off", "ask"] : SWITCH_STATES;
}

/** What each state means, in a person's words. */
export const SWITCH_WORDS: Readonly<Record<SwitchState, { readonly label: string; readonly sentence: string }>> = {
  off: { label: "Off", sentence: "No agent may, whatever it was allowed." },
  ask: { label: "Ask", sentence: "Agents ask you first, unless you allowed them already." },
  allowed: { label: "Allowed", sentence: "Programs you set to Allow may, without asking; every other agent asks." },
};

/** A known program's setting: *Allow*, *Ask* (what anything unlisted gets) or *Deny*. */
export const KNOWN_EFFECTS = ["allow", "ask", "deny"] as const;
export type KnownEffect = (typeof KNOWN_EFFECTS)[number];
export const knownEffectSchema = z.enum(KNOWN_EFFECTS);

/**
 * Who a known program is (D12): an identity Yam verifies — a paired agent by
 * its record, or an executable by its real path (and, on macOS, its code
 * signature) — or a name an agent declares, which any agent can declare, so
 * a name may be *Ask* or *Deny* and never *Allow*.
 */
export const knownIdentitySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("agent"), agent: z.string().regex(/^a_[A-Za-z0-9_-]+$/) }),
  z.object({ kind: z.literal("executable"), path: z.string().min(1), signer: z.string().optional() }),
  z.object({ kind: z.literal("name"), name: z.string().min(1).max(200) }),
]);
export type KnownIdentity = z.infer<typeof knownIdentitySchema>;

export const knownProgramSchema = z.object({
  id: z.string().regex(/^k_[A-Za-z0-9_-]+$/),
  identity: knownIdentitySchema,
  /** What a person reads: the paired agent's name, the executable's file name, or the declared name. */
  label: z.string(),
  effect: knownEffectSchema,
  setBy: z.string(),
  setAt: z.string(),
});
export type KnownProgram = z.infer<typeof knownProgramSchema>;

/** Why a name an agent gives itself is never *Allow* (D12): the sentence Access and the command line say. */
export const NAME_NOT_ALLOWED =
  "A name is only what an agent calls itself, and any program can call itself that, so a name can be Ask or Deny but never Allow. Pair the agent, or name its program, to allow it.";

/*
 * Programs that run whatever code they are handed, by executable file name
 * (design §4: "a program that runs other programs runs anything"; §10.2's
 * "runs code"). Matched by name, as the sensitive set is on Linux (§10.2, T4).
 */

/**
 * Interpreters and the package runners that start them. A configuration's
 * chain skips them (§5.3): for an `npx` server the parent is `node`, which
 * names nothing.
 */
export const INTERPRETER_EXECUTABLE = /^(node|nodejs|npx|npm|pnpm|yarn|bun|deno|python\d*(\.\d+)?)(\.exe)?$/i;

/**
 * Shells, and the interpreters a configuration's chain keeps: each runs
 * whatever it is handed too — a JVM any jar, PyPy and GNOME's gjs any script,
 * and Fedora's node, which is `node-22` behind its link (W3B-41's re-check).
 * And the package runners an MCP server is started by — `uvx mcp-server-…` is
 * python under uvx, which the chain keeps — Python's free-threaded and
 * windowed builds, and `env` (W3B-41's second re-check).
 */
export const SHELL_EXECUTABLE =
  /^(sh|bash|dash|ash|zsh|ksh|mksh|oksh|csh|tcsh|fish|nu|elvish|xonsh|busybox|pwsh|powershell|cmd|ruby\d*(\.\d+)?|perl\d*(\.\d+)*|php\d*(\.\d+)?|lua(jit|\d+(\.\d+)?)?|tclsh\d*(\.\d+)?|wish\d*(\.\d+)?|osascript|rscript|java|javaw|pypy\d*(\.\d+)?|gjs|julia|dotnet|node-?\d+|uvx?|pipx|bunx|pnpx|tsx|ts-node|python\d*(\.\d+)?[tdw]|pythonw|env)(\.exe)?$/i;

/**
 * The dynamic loader run as a program (`ld-linux-x86-64.so.2 /usr/bin/node …`):
 * it runs whatever program it is handed, so it is never *Allow* either (the
 * wave 4 verification's re-check of W3B-41; an application was judged so
 * already, W3B-112). By the shape every C library gives its file, not by a
 * list of them: `ld.so`, `ld64.so.2`, and `ld-` with anything before `.so` —
 * glibc's `ld-linux-x86-64.so.2`, musl's `ld-musl-x86_64.so.1`, and glibc's
 * own file before 2.34, `ld-2.31.so`, which that link names and a real path
 * gives (the wave 4 verification's revert round of W4-31).
 */
export const LOADER_EXECUTABLE = /^ld(64|-[\w.-]+)?\.so(\.\d+)*$/i;

/** Whether an executable, by its path or its file name, runs whatever code it is handed: an interpreter, a shell or the dynamic loader. */
export function runsAnyCode(executable: string): boolean {
  const file = fileName(executable.trim());
  return INTERPRETER_EXECUTABLE.test(file) || SHELL_EXECUTABLE.test(file) || LOADER_EXECUTABLE.test(file);
}

/**
 * Why a program that runs whatever code it is handed is never *Allow* (D12):
 * as the program that started an agent's server, it names every agent and
 * script it runs, not one. The sentence Access and the command line say.
 */
export const RUNS_CODE_NOT_ALLOWED =
  "A shell or an interpreter runs whatever code it is handed, so allowing it would allow every agent and script it runs, not one. It can be Ask or Deny but never Allow. Pair the agent to allow it.";

/**
 * The one interpreter Yam's macOS screen helper runs on (CC-15). macOS holds
 * it to the permissions itself where no app holds the broker above it: a
 * broker a yam command started in a login with no app, such as over ssh
 * (W5-1311). The holder's path then is this one, and "osascript" is no
 * program a person knows: the words say it is Yam's own helper.
 */
export const MACOS_HELPER_INTERPRETER = "/usr/bin/osascript";

/** Yam's macOS screen helper, as a person reads it where macOS holds it to the permissions (W5-1311). */
export const MACOS_HELPER_WORDS = "Yam's own screen helper (osascript)";

/** Whether macOS holds Yam's own screen helper to the permissions: no app holds the broker (W5-1311). */
export function heldByTheHelper(holder: { readonly path?: string } | undefined): boolean {
  return holder?.path === MACOS_HELPER_INTERPRETER;
}

/**
 * The holder row where macOS holds Yam's own screen helper (W5-1311): the
 * doctor named "osascript", a program nobody started, and said its
 * permissions "would let every program it starts" drive, which is a
 * terminal's case, not this one. The doctor, `yam access os` and Access say
 * this sentence.
 */
export const HELD_BY_THE_HELPER =
  "No app holds this copy of Yam, so macOS holds Yam's own screen helper (osascript) to the permissions below, not Yam: allowed, they would let any script osascript runs point, type and see the screen, so Yam refuses computer control here.";
