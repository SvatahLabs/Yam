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
    defaultForAgents: "deny",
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
    sentence: "Read or paste what you last copied.",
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
 * What `*` means in an application scope, said in full wherever `*` is offered
 * (design §4). The sensitive categories are named, and so is what remains.
 */
export const WILDCARD_APPLICATION_SENTENCE =
  "Every application except terminals, programs that run code, browsers, password managers, " +
  "system settings and your operating system's own shell, which need to be named one by one. " +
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
  { platform: "win32", never: ["consent.exe", "CredentialUIBroker.exe", "LogonUI.exe", "the secure desktop"] },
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
  { category: "browsers", examples: ["Safari", "Chrome", "Edge", "Firefox", "Arc"] },
  {
    category: "credentials",
    examples: ["1Password", "Bitwarden", "KeePassXC", "Dashlane", "LastPass", "Keychain Access", "Passwords"],
  },
  { category: "system settings", examples: ["System Settings", "Settings", "Control Panel"] },
  {
    category: "operating system shell",
    examples: ["Spotlight", "Alfred", "Raycast", "Dock", "Start menu", "taskbar", "Windows Search", "Run", "GNOME Shell", "KRunner"],
  },
] as const;

/** Chords the operating system or window manager consumes; they need `input.system`. */
export const OS_RESERVED_CHORDS = ["super", "super+r", "ctrl+alt+t", "cmd+space", "alt+F2"] as const;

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
});
export type Grant = z.infer<typeof grantSchema>;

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
  asks: z.array(z.object({ permission: permissionSchema, scope: z.array(z.string()) })).min(1),
  batch: z.string().optional(),
  preview: z.array(z.string()),
  risk: z.enum(["low", "medium", "high"]),
  reason: z.object({ text: z.string(), by: z.literal("agent") }).optional(),
  status: z.enum(["pending", "approved", "denied", "expired", "cancelled"]),
  createdAt: z.string(),
  expiresAt: z.string(),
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
export const PERMISSION_REFUSAL_KINDS = ["grant", "os", "excluded", "unattended"] as const;
