/**
 * A person's words (EX-04, CA-X01).
 *
 * The rules every string the app or the cockpit draws is held to: no adapter
 * named as a name, no permission identifier, no wave or task id, no process id,
 * no temporary or repository path, no request's or session's id as a label, no
 * timestamp in ISO form, no exception text, no service address, no backtick a
 * document would have turned into a command, no developer's name for a part of
 * Yam (W3A-89), and none of the words the glossary retired (CA-X06).
 * `REQ-CLI-9` and `SF-20` held the command line to this; the screens were never
 * checked, and the Access screen
 * named a request `AR_45D98AD0EFC6DB0A91ED306C` with an expiry of
 * `2026-10-10T23:52:34.903Z` and a broker in `/var/folders/…`.
 *
 * Each rule catches what it says it catches (W2U-17): the task-id rule let
 * "REQ-AUTO-8" through, nothing caught `yam run` drawn with its backticks, and
 * the CA-X01 check found addresses, ids, paths, times and errors the rules'
 * spellings missed. `apps/desktop/test/see-rules.test.ts` holds each of them.
 *
 * What is exempt, and why:
 * - a command a person may type (`code`): `yam access approve` names the
 *   command, and every action keeps its command (REQ-ADE-10) — the vocabulary
 *   rules (adapter names) do not apply inside one, the identifier rules do;
 * - the person's own content and what an agent asks for (`yours`): a flow's
 *   text, a data value, a page's tree, the scope of an ask — which say what
 *   the person wrote, what the page is, or exactly what would be allowed, and
 *   must be shown as they are (design §7.1);
 * - a `title`: never collected, because it is where the exact time, the path
 *   or the whole of a shortened value is meant to be — a hover away.
 */

/** A rule, the reason it exists, and what it finds in a string. */
export interface WordsRule {
  readonly id: string;
  /** What a person would have seen, said once for the report. */
  readonly what: string;
  /** Applies inside a command a person may type. */
  readonly inCommands: boolean;
  readonly pattern: RegExp;
}

/** The permission identifiers the broker uses (contract `PERMISSIONS`); `repo-checks` keeps the two lists equal. */
export const PERMISSION_IDS = [
  "web.open",
  "web.attach",
  "web.script",
  "program.start",
  "app.drive",
  "file.upload",
  "http.request",
  "session.observe",
  "project.run",
  "project.edit",
  "screen.view",
  "screen.live",
  "input.pointer",
  "input.keyboard",
  "input.system",
  "clipboard.read",
  "clipboard.write",
  "window.manage",
] as const;

export type PermissionId = (typeof PERMISSION_IDS)[number];

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const WORDS_RULES: readonly WordsRule[] = [
  {
    id: "adapter-name",
    what: "an adapter named as a name (playwright, ax, appium, process, http…)",
    inCommands: false,
    // Three read as words, so they are caught only as bare, lower-case names, never inside an address.
    pattern: /\b([Pp]laywright|[Aa]ppium|AT-SPI|at-?spi|uia|UIA|[Bb]i[Dd]i)\b|(?<![\w./:-])(ax|http|process)(?![\w./:…-])/,
  },
  {
    /*
     * X11's own names (W3A-08). Wave 3a draws X11's readiness rows in a person's
     * words — The screen, Mouse and keys, App windows, Screen helper — and keeps
     * the extensions' names to the doctor's own lines; its contract puts "XTEST"
     * and "the X Resource extension" into a row and expects the passes to fail,
     * and no rule knew them. W3A-80 added what that still let through: X11's
     * error names and "X Error of failed request", the calls the helper makes
     * (XTestFakeKeyEvent, XKeysymToKeycode, XQueryTree), the root window's
     * _NET_ properties, PointerRoot, XFixes, RANDR, xdotool, the modifiers'
     * own names (Mod4, Super_L), the X server and DISPLAY.
     */
    id: "x11-term",
    what: "a name from inside X11 (XTEST, the X Resource extension, Xvfb, a keysym)",
    inCommands: false,
    pattern: /\b(XTEST|XTest\w*|X Resource|XRes\w*|libX\w*|XInput\w*|XI2|Xvfb|Xlib|XGrab\w+|X(?:Keysym|Query|Get|Send|Open|Close|Sync|Flush|Map|Unmap|Raise|Warp|Translate|Change|Create|Destroy|Free|Intern|Set)[A-Z]\w*|XFixes|X?RandR|RANDR|PointerRoot|xdotool|Mod[1-5]|(?:Super|Hyper|Meta|Alt|Control|Shift)_[LR]|X server|X Error|Bad(?:Access|Alloc|Atom|Colormap|Cursor|Drawable|Font|GC|IDChoice|Implementation|Length|Match|Name|Pixmap|Request|Value|Window)|DISPLAY|keysyms?|keycodes?|MappingNotify|WM_CLASS|WM_STATE|WM_TRANSIENT_FOR|EWMH|ICCCM|override-redirect)\b|(?<![\w])_NET_\w+/,
  },
  {
    /*
     * macOS's own names (wave 4's verification): its contract puts
     * kTCCServiceAccessibility, then CGDirectDisplayID, into a state's string
     * and expects the passes to fail, and no rule knew them. The privacy
     * database and its services, Core Graphics' and the accessibility API's
     * calls and attributes, AppKit's classes and the HID calls the helper
     * makes. A person reads Accessibility, Screen Recording, Input Monitoring.
     * And the rest the helper calls (W4-113): an accessibility element's calls
     * (AXUIElement…, which the attributes' shape missed at its two capitals),
     * the system's constants (kAX…, kCG…, kIOHID…, kTIS…), Core Foundation's
     * calls, ScreenCaptureKit and its classes (SCShareableContent), the text
     * input sources' calls (TISCopy…), and CoreGraphics and
     * ApplicationServices by name; not Foundation or Carbon, which are words.
     */
    id: "macos-term",
    what: "a name from inside macOS (kTCCServiceAccessibility, CGDirectDisplayID, AXIsProcessTrusted)",
    inCommands: false,
    pattern:
      /\bk(?:TCC|AX|CG|IOHID|TIS)\w*|\bTCC\b|\bC[FG](?:[A-Z][a-z]+){2,}\w*|\bAX(?:[A-Z]+[a-z]+)+\w*|\b(?:SC|TIS)(?:[A-Z][a-z]+)+\w*|\bNS(?:[A-Z][a-z]+)+\b|\bSecureEventInput\b|\bIOHID\w*|\b(?:ScreenCaptureKit|CoreGraphics|ApplicationServices)\b/,
  },
  {
    /*
     * Wayland's own names (W5-1262): contract step 9 puts the portal, its
     * service and interfaces, PipeWire, D-Bus, the compositor's name,
     * XWayland and the portal's restore token into a drawn string and expects
     * the passes to fail, and no rule knew one. A person reads Wayland,
     * GNOME and the screen-sharing dialog.
     */
    id: "wayland-term",
    what: "a name from inside Wayland and its desktop (the portal, PipeWire, D-Bus, mutter, XWayland)",
    inCommands: false,
    pattern: /\b(?:xdg-desktop-portal[\w-]*|portals?|ScreenCast|RemoteDesktop|PipeWire|pipewire|D-Bus|dbus|[Mm]utter|GNOME Shell|X[Ww]ayland|restore[ -]tokens?)\b|\borg\.freedesktop\.[\w.]+/,
  },
  {
    /*
     * An adapter's or a package's own name (W3A-08): "adapter-display" in a
     * sentence passed, because the retired-term rule leaves a word joined to
     * another by a dash alone, and adapter-name lists names, not packages. A
     * package a command in the sentence installs or runs ("starts `npx -y
     * @svatah/yam-mcp`") is the command's, as `yam …` is for retired-term.
     */
    id: "package-name",
    what: "an adapter's or a package's own name (adapter-display, @svatah/yam-ui)",
    inCommands: false,
    pattern: /(?<!\b(?:npx|npm|pnpm|yarn|bunx)(?: [\w=-]+)* )@svatah\/[\w-]+|\badapter-(?:display|playwright|bidi|ax|atspi|uia|appium|http|process)\b/,
  },
  {
    id: "permission-id",
    what: "a permission identifier (program.start) instead of what it lets an agent do",
    inCommands: true,
    pattern: new RegExp(`\\b(${PERMISSION_IDS.map(escape).join("|")})\\b`),
  },
  {
    id: "task-id",
    what: "a wave, task or requirement id",
    inCommands: true,
    // REQ-AUTO-8 and REQ-NFR-6 have a part between the letters and the number (W2U-17).
    pattern: /\b(CA|REQ|SF|AX|EX|CX|PA|TV|LLD)-(?:[A-Z]+-)?[A-Z]*\d+\b|\bW\d[A-Z]?-\d+\b|\bLLD §|\bT\d+\.\d+\b|\bwave \d\b/,
  },
  {
    id: "process-id",
    what: "a process id",
    inCommands: true,
    pattern: /\bpid\s*[:#=]?\s*\d+|\b\d{3,7} · this one\b|\bprocess \d{3,}\b/i,
  },
  {
    id: "path",
    what: "a temporary, home, repository or installation path",
    inCommands: true,
    pattern: /(^|[\s("'`=:])(\/var\/folders|\/private\/var|\/tmp\/|\/Users\/|\/home\/|\/opt\/|\/Applications\/|~\/|[A-Z]:\\Users)|<home>|<repo>|Application Support\/|node_modules|ms-playwright|\.broker\b/,
  },
  {
    id: "id-as-label",
    what: "a request's, session's or grant's id where a name belongs",
    inCommands: true,
    /*
     * The prefixes Yam's ids have; a short one (`snap_1`); any short prefix with
     * a digit in what follows (`ses_1a2b3c`); and an id with no prefix at all
     * where a name belongs, after the word for what it names (`Request
     * 45d98ad0…`, `session 1a2b3c4d5e6f`). A hash on its own is not one of these.
     */
    pattern:
      /\b(ar|AR|s|g|p|a|req|snap|sess)_[A-Za-z0-9]{2,}\b|\bsnap_\d+\b|\b[a-z]{1,5}_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{4,}\b|\b([Rr]equest|[Ss]ession|[Gg]rant|[Ss]napshot|[Aa]gent|[Pp]rincipal)\s+(?=[0-9a-fA-F]*\d)(?=[0-9a-fA-F]*[a-fA-F])[0-9a-fA-F]{6,}\b/,
  },
  {
    id: "target-key",
    what: "a target's key (app:TextEdit) instead of its name",
    inCommands: true,
    pattern: /\b(app|device|endpoint|window):[^\s,·)]+/,
  },
  {
    id: "iso-time",
    what: "a timestamp in ISO form instead of a relative time",
    inCommands: true,
    // With its T, or with the space a log writes there (W2U-17).
    pattern: /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/,
  },
  {
    id: "exception",
    what: "exception text a person cannot act on",
    inCommands: true,
    pattern:
      /\b(browserType|page|locator|context|frame|elementHandle)\.[a-zA-Z]+:|Executable doesn't exist|\bat \S+ \(.*:\d+:\d+\)|\b(ENOENT|EACCES|EPERM|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EADDRINUSE|EPIPE|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|ENOSPC|EEXIST|EISDIR|ENOTDIR|EMFILE|EBUSY)\b|\b(TypeError|ReferenceError|SyntaxError|RangeError)\b|\bCannot (read|set) propert(y|ies) of\b|\bis not a function\b|\[object Object\]|\bundefined\b|\bNaN\b|\b(GET|POST|PUT|PATCH|DELETE) \/[a-z]/,
  },
  {
    /*
     * A command a document would have set as code, drawn with the backticks
     * that mark it (W2U-17): "No runs yet. `yam run` writes one." on Runs, "run
     * `yam init`" in the cockpit. The app draws a command as one — `<code>`, or
     * `data-command` — and the cockpit draws it plain; a backtick a person can
     * see is markup that was never read. Inside a command it is the shell's.
     */
    id: "backtick",
    what: "a backtick drawn as text: a command marked for a document, shown with its marks",
    inCommands: false,
    pattern: /`/,
  },
  {
    /*
     * The glossary (CA-X06, EX-06, the owner's answer of 2026-10-10): one word
     * for one thing, and these six are the code's words, not a person's. A page
     * or an app, not a surface; *Connect using*, not an adapter; *copies of
     * Yam*, not brokers; a *permission* and *Allow*, not a grant; *In use by*,
     * not a holder; *an unnamed program*, not unattributed. A command keeps its
     * words (`yam surface targets`, `--adapter`), so a word inside one — after
     * `yam` and its subcommands, or after a dash — is not this.
     */
    id: "retired-term",
    what: "a word the glossary retired (surface, adapter, broker, grant, holder, unattributed)",
    inCommands: false,
    pattern: /(?<!\byam(?: [\w-]+)* )(?<![-\w/.])(surfaces?|adapters?|brokers?|grants?|granted|holders?|unattributed)(?![\w-])/i,
  },
  {
    /*
     * A developer's name for a part of Yam (W3A-89): the window a project did
     * not open in said everything it shows is "a file the CLI also reads or
     * writes". A person types yam in a terminal; the glossary says so.
     * A tool server's words too (W5-1265): Agents and tools said "0 exposed ·
     * 0 refused · 0 invocations" and "Each invocation is a deterministic run
     * with an audit record." A person reads which stories agents can call and
     * what they called. A command keeps its flag (`--expose`).
     */
    id: "developer-word",
    what: "a developer's name for a part of Yam (the CLI), or a tool server's (exposed, invocation, deterministic)",
    inCommands: false,
    pattern: /\bCLI\b|(?<![-\w])([Ee]xposed|[Ii]nvocations?|[Dd]eterministic)(?![\w-])/,
  },
  {
    id: "service-address",
    what: "the service's address as its status",
    inCommands: false,
    /*
     * Named as the service's, said to be what Yam runs at, or on its own: the
     * cockpit's status line drew "http://127.0.0.1:55702" with no word beside
     * it (W2U-17). A loopback address alone, with a port the system handed out
     * and no path, is the service's; a page a person opened has its own port
     * and its path, and is theirs to see.
     */
    pattern:
      /\bservice\s+(127\.0\.0\.1|localhost|\[::1\]):\d+|\b(running|serving|listening)\s+(at|on)\s+(https?:\/\/)?(127\.0\.0\.1|localhost|\[::1\]):\d+|(?<![\w/.:@-])(https?:\/\/)?(127\.0\.0\.1|localhost|\[::1\]):[3-6]\d{4}\/?(?![\w/.:?#%-])/,
  },
];

/** One finding: which rule, the words that matched, and the string they were in. */
export interface WordsFinding {
  readonly rule: string;
  readonly match: string;
  readonly text: string;
}

/**
 * Every rule a string breaks. `code` marks a command a person may type, which
 * keeps its command words; `yours` marks the person's own content, which is
 * not checked at all.
 */
export function wordsFindings(text: string, where: { code?: boolean; yours?: boolean } = {}, rules: readonly WordsRule[] = WORDS_RULES): WordsFinding[] {
  if (where.yours === true) return [];
  const findings: WordsFinding[] = [];
  for (const rule of rules) {
    if (where.code === true && !rule.inCommands) continue;
    const found = rule.pattern.exec(text);
    if (found !== null) findings.push({ rule: rule.id, match: found[0].trim(), text });
  }
  return findings;
}

/**
 * Every rule a sentence the model wrote breaks as it is drawn (W2U-17).
 *
 * The model marks a command a person may type as a document does, `yam run`,
 * and a renderer draws the mark as a command: the app as `<code>` (the words
 * check reads it as one), the cockpit as plain words. So what is between two
 * marks is held to the command rules, the rest of the sentence to every rule,
 * and a mark with no partner is a backtick drawn — which is how a sentence the
 * model wrote is checked without a renderer.
 */
export function drawnFindings(text: string, rules: readonly WordsRule[] = WORDS_RULES): WordsFinding[] {
  const parts = text.split(/`([^`\n]+)`/g);
  const prose = parts.filter((_, at) => at % 2 === 0).join(" … ");
  const commands = parts.filter((_, at) => at % 2 === 1);
  return [
    ...wordsFindings(prose, {}, rules).map((one) => ({ ...one, text })),
    ...commands.flatMap((command) => wordsFindings(command, { code: true }, rules).map((one) => ({ ...one, text }))),
  ];
}
