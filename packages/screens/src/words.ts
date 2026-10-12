/**
 * A person's words (EX-04, CA-X01).
 *
 * The rules every string the app or the cockpit draws is held to: no adapter
 * named as a name, no permission identifier, no wave or task id, no process id,
 * no temporary or repository path, no request's or session's id as a label, no
 * timestamp in ISO form, no exception text, and none of the words the glossary
 * retired (CA-X06). `REQ-CLI-9` and `SF-20` held the
 * command line to this; the screens were never checked, and the Access screen
 * named a request `AR_45D98AD0EFC6DB0A91ED306C` with an expiry of
 * `2026-10-10T23:52:34.903Z` and a broker in `/var/folders/…`.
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
    id: "permission-id",
    what: "a permission identifier (program.start) instead of what it lets an agent do",
    inCommands: true,
    pattern: new RegExp(`\\b(${PERMISSION_IDS.map(escape).join("|")})\\b`),
  },
  {
    id: "task-id",
    what: "a wave, task or requirement id",
    inCommands: true,
    pattern: /\b(CA|REQ|SF|AX|EX|CX|PA|TV|LLD)-[A-Z]*\d+\b|\bW\d[A-Z]?-\d+\b|\bLLD §|\bT\d+\.\d+\b|\bwave \d\b/,
  },
  {
    id: "process-id",
    what: "a process id",
    inCommands: true,
    pattern: /\bpid\s*\d+|\b\d{3,7} · this one\b|\bprocess \d{3,}\b/i,
  },
  {
    id: "path",
    what: "a temporary, home or repository path",
    inCommands: true,
    pattern: /(^|[\s("'`=:])(\/var\/folders|\/private\/var|\/tmp\/|\/Users\/|\/home\/|~\/|[A-Z]:\\Users)|<home>|<repo>|Application Support\/|node_modules|ms-playwright|\.broker\b/,
  },
  {
    id: "id-as-label",
    what: "a request's, session's or grant's id where a name belongs",
    inCommands: true,
    pattern: /\b(ar|AR|s|g|p|a|req|snap|sess)_[A-Za-z0-9]{2,}\b/,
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
    pattern: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/,
  },
  {
    id: "exception",
    what: "exception text a person cannot act on",
    inCommands: true,
    pattern:
      /\b(browserType|page|locator|context|frame|elementHandle)\.[a-zA-Z]+:|Executable doesn't exist|\bat \S+ \(.*:\d+:\d+\)|\b(ENOENT|EACCES|EPERM|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EADDRINUSE|EPIPE)\b|\b(TypeError|ReferenceError|SyntaxError|RangeError)\b|\[object Object\]|\bundefined\b|\bNaN\b|\b(GET|POST|PUT|PATCH|DELETE) \/[a-z]/,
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
    id: "service-address",
    what: "the service's address as its status",
    inCommands: false,
    pattern: /\bservice\s+(127\.0\.0\.1|localhost|\[::1\]):\d+/,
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
