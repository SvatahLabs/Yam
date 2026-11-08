/**
 * Agents and tools, API, Data, Import, Settings (T10.2,
 * LLD §13.7).
 *
 * The six screens the `Agents` artboard and the four full artboards added in
 * this phase (`Api`, `Data`, `Import`) describe. Everything on them
 * is a service answer or a project file: `GET /tools`, `GET /api`,
 * `POST /api/request`, `GET /data`, `POST /surface/:session/*`, `POST /migrate`,
 * `GET /project`.
 *
 * The import's preview is about a *session* rather than a file, so it loads its
 * static half and fills the rest from what an action answered. The surface
 * explorer that used to live here was replaced by the Surfaces action inspector
 * in T15.
 */
import { Sources, dotted, plural } from "../load.js";
import { adapterWords } from "../connect.js";
import { actionsForScreen } from "../registry.js";
import type { Pill, Screen, ScreenParams, ScreenStateBase } from "../types.js";
import type {
  ApiRequestResponse,
  DataResponse,
  ProjectResponse,
  ToolsResponse,
} from "../shapes.js";

const PILL: Readonly<Record<string, Pill>> = {
  passed: { tone: "pass", label: "passed" },
  failed: { tone: "fail", label: "failed" },
  aborted: { tone: "abort", label: "aborted" },
  healed: { tone: "healed", label: "healed" },
  running: { tone: "info", label: "running" },
};
const NEUTRAL: Pill = { tone: "neutral", label: "—" };

/* ────────────────────────────────────────────────────────────────────────────
 * agents — the tool server and its invocations (the `Agents` artboard)
 *
 * Who is connected moved to Access (D3, 2026-10-05; CA-U02): Access lists who is
 * connected and what they may do, and this screen keeps what is exposed as
 * tools and what was called.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface AgentsState extends ScreenStateBase {
  readonly screen: "agents";
  readonly tools: ReadonlyArray<{
    name: string;
    story: string;
    idempotent: boolean;
    inputs: readonly string[];
    selected: boolean;
  }>;
  /**
   * Stories the tool server would **not** expose, and why (REQ-AUTO-8).
   *
   * A non-idempotent story exposed as a tool is a lint warning, and the screen
   * that lists what an agent can call has to say what it deliberately cannot.
   */
  readonly refused: ReadonlyArray<{ story: string; reason: string }>;
  readonly invocations: ReadonlyArray<{
    at: string;
    tool: string;
    invoker: string;
    runId?: string;
    status: Pill;
  }>;
  readonly selected?: string;
}

const agentsScreen: Screen<AgentsState> = {
  id: "agents",
  title: "Agents and tools",
  actions: actionsForScreen("agents"),
  async load(service, params: ScreenParams = {}): Promise<AgentsState> {
    const sources = new Sources();
    const tools = await sources.optional<ToolsResponse>("GET /tools", () => service.getTools(), {});
    const exposed = tools.tools?.tools ?? [];
    const selected = params.selected ?? exposed[0]?.name;
    return {
      ...sources.base(
        "agents",
        "Agents and tools",
        // What agents can call and what they called, not a tool server's words (W5-1265): "0 exposed · 0 refused · 0 invocations".
        dotted(
          plural(exposed.length, "tool"),
          `${(tools.tools?.refused ?? []).length} refused`,
          plural((tools.invocations ?? []).length, "call"),
        ),
        "`yam tool serve` offers them to agents, over MCP",
      ),
      screen: "agents",
      tools: exposed.map((one) => ({
        name: one.name ?? "",
        story: one.story ?? one.name ?? "",
        idempotent: one.idempotent === true,
        inputs: Object.keys(one.inputs ?? {}),
        selected: one.name === selected,
      })),
      refused: (tools.tools?.refused ?? []).map((one) => ({
        story: one.story ?? "",
        reason: one.reason ?? "",
      })),
      invocations: (tools.invocations ?? []).map((one) => ({
        at: one.at ?? "",
        tool: one.tool ?? "",
        invoker: dotted(one.invoker?.kind, one.invoker?.id),
        ...(one.runId === undefined ? {} : { runId: one.runId }),
        status: PILL[one.status ?? ""] ?? NEUTRAL,
      })),
      ...(selected === undefined ? {} : { selected }),
    };
  },
};

/* ────────────────────────────────────────────────────────────────────────────
 * api — the named requests and one response (the `Api` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export interface ApiRequestRow {
  readonly name: string;
  readonly method: string;
  readonly url: string;
  readonly selected: boolean;
}

/** What `POST /api/request` answered, when one has been sent on this screen. */
export interface ApiResponseView {
  readonly status: number;
  readonly statusPill: Pill;
  readonly durationMs?: number;
  readonly bytes?: number;
  readonly headers: ReadonlyArray<{ key: string; value: string }>;
  /** The body, pretty-printed when it is JSON and left alone when it is not. */
  readonly body: string;
  /** The JSON paths a `Remember … as name` step could capture (REQ-LANG-8). */
  readonly paths: readonly string[];
}

export interface ApiState extends ScreenStateBase {
  readonly screen: "api";
  readonly requests: readonly ApiRequestRow[];
  readonly selected?: string;
  /** The selected request in full: what the editor shows. */
  readonly request?: {
    readonly name: string;
    readonly method: string;
    readonly url: string;
    readonly headers: ReadonlyArray<{ key: string; value: string }>;
    readonly body?: string;
    readonly file?: string;
  };
  readonly response?: ApiResponseView;
}

/** A response object → what the screen shows of it. */
export function apiResponseView(value: unknown): ApiResponseView | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as Record<string, unknown>;
  const status = typeof one["status"] === "number" ? one["status"] : 0;
  if (status === 0) return undefined;
  const body = one["body"];
  const text =
    typeof body === "string"
      ? body
      : body === undefined
        ? ""
        : JSON.stringify(body, null, 2);
  const headers = one["headers"];
  return {
    status,
    statusPill:
      status < 300
        ? { tone: "pass", label: String(status) }
        : status < 400
          ? { tone: "info", label: String(status) }
          : { tone: "fail", label: String(status) },
    ...(typeof one["durationMs"] === "number" ? { durationMs: one["durationMs"] } : {}),
    bytes: text.length,
    headers:
      typeof headers === "object" && headers !== null
        ? Object.entries(headers as Record<string, unknown>).map(([key, header]) => ({
            key,
            value: String(header),
          }))
        : [],
    body: text,
    /*
     * The top-level keys only. A picker that walked the whole document would be
     * a picker with an opinion about how deep is useful; `$.active` is what the
     * artboard shows and what a `Remember the response as activeCount` step
     * captures.
     */
    paths:
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? Object.keys(body as Record<string, unknown>).map((key) => `$.${key}`)
        : [],
  };
}

const apiScreen: Screen<ApiState> = {
  id: "api",
  title: "API",
  actions: actionsForScreen("api"),
  async load(service, params: ScreenParams = {}): Promise<ApiState> {
    const sources = new Sources();
    const requests = await sources.optional<ApiRequestResponse[]>(
      "GET /api",
      () => service.getApi(),
      [],
    );
    const selected = params.selected ?? requests[0]?.name;
    const chosen = requests.find((one) => one.name === selected);
    return {
      ...sources.base(
        "api",
        "API",
        dotted(plural(requests.length, "named request"), "api/*.yaml"),
        selected ?? "`yam run` calls them from a flow",
      ),
      screen: "api",
      requests: requests.map((one) => ({
        name: one.name ?? "",
        method: (one.method ?? "GET").toUpperCase(),
        url: one.url ?? "",
        selected: one.name === selected,
      })),
      ...(selected === undefined ? {} : { selected }),
      ...(chosen === undefined
        ? {}
        : {
            request: {
              name: chosen.name ?? "",
              method: (chosen.method ?? "GET").toUpperCase(),
              url: chosen.url ?? "",
              headers: Object.entries(chosen.headers ?? {}).map(([key, value]) => ({
                key,
                value: String(value),
              })),
              ...(chosen.body === undefined
                ? {}
                : {
                    body:
                      typeof chosen.body === "string"
                        ? chosen.body
                        : JSON.stringify(chosen.body, null, 2),
                  }),
              file: `api/${(chosen.name ?? "").replace(/\s+/g, "-")}.yaml`,
            },
          }),
    };
  },
};

/* ────────────────────────────────────────────────────────────────────────────
 * data — data.yaml, with the secrets named and never shown (the `Data` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export interface DataRow {
  readonly path: string;
  /** The value, or — for a secret — the variable it is read from. */
  readonly value: string;
  readonly secret: boolean;
  /** `${YAM_SAMPLE_PASSWORD}` → the name, when the value is an indirection. */
  readonly reads?: string;
  readonly kind: Pill;
  readonly selected: boolean;
}

export interface DataState extends ScreenStateBase {
  readonly screen: "data";
  readonly rows: readonly DataRow[];
  readonly selected?: string;
  readonly secrets: number;
  /** How many secrets name a variable this machine does not have set. */
  readonly unset: number;
}


const dataScreen: Screen<DataState> = {
  id: "data",
  title: "Data",
  actions: actionsForScreen("data"),
  async load(service, params: ScreenParams = {}): Promise<DataState> {
    const sources = new Sources();
    const data = await sources.optional<DataResponse>("GET /data", () => service.getData(), {});
    const secrets = new Set(data.secrets ?? []);
    const rows: DataRow[] = [];
    const walk = (tree: Record<string, unknown>, prefix: string): void => {
      for (const [key, value] of Object.entries(tree)) {
        const path = prefix === "" ? key : `${prefix}.${key}`;
        if (typeof value === "object" && value !== null && !Array.isArray(value)) {
          walk(value as Record<string, unknown>, path);
          continue;
        }
        const secret = secrets.has(path);
        /*
         * A secret's *value* is never shown and never stored (REQ-NFR-6): the
         * service redacts it on read, so what arrives is `«redacted»` and there
         * is nothing here to leak. What the screen shows instead is the *name*
         * of the variable it is read from and whether the service could read it
         * — both of which the service computed and sent as `secretSources`,
         * because the loaded project has every indirection already resolved and
         * a screen that inferred the name from a redacted value would be a
         * screen guessing.
         */
        const source = data.secretSources?.[path];
        rows.push({
          path,
          value: String(value),
          secret,
          ...(source?.reads === undefined ? {} : { reads: source.reads }),
          kind: secret
            ? source?.set === true
              ? { tone: "pass", label: "secret · set" }
              : { tone: "abort", label: "secret · unset" }
            : { tone: "neutral", label: "string" },
          selected: false,
        });
      }
    };
    walk(data.values ?? {}, "");

    const selected = params.selected ?? rows[0]?.path;
    const withSelection = rows.map((one) => ({ ...one, selected: one.path === selected }));
    const unset = rows.filter((one) => one.kind.label === "secret · unset").length;

    return {
      ...sources.base(
        "data",
        "Data",
        dotted(
          plural(rows.length, "value"),
          // In words, as the Data artboard says it; none to redact is not said (W5-214).
          secrets.size === 0 ? undefined : `${plural(secrets.size, "secret")}, redacted`,
          unset === 0 ? undefined : `${unset} unset`,
        ),
        "data.yaml",
      ),
      screen: "data",
      rows: withSelection,
      ...(selected === undefined ? {} : { selected }),
      secrets: secrets.size,
      unset,
    };
  },
};

/* ────────────────────────────────────────────────────────────────────────────
 * import — a prototype database, previewed then written (the `Import` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export interface ImportState extends ScreenStateBase {
  readonly screen: "import";
  /** The project this would write into — the one the service was opened on. */
  readonly root?: string;
  /** The electron-db directory somebody chose. */
  readonly source?: string;
  /** What the last import produced, when one has run in this window. */
  readonly result?: {
    readonly rows: ReadonlyArray<{ from: string; becomes: string; count: number; state: Pill }>;
    readonly notes: ReadonlyArray<{ where: string; text: string; needsDecision: boolean }>;
    readonly review?: string;
  };
}

/** `POST /migrate`'s answer → the rows the screen shows. */
export function importResultView(value: unknown): ImportState["result"] {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as Record<string, unknown>;
  const files = one["files"];
  const review = one["review"];
  const notes = Array.isArray(review) ? review : [];
  return {
    rows: [
      {
        from: "flows",
        becomes: "flows/*.flow",
        count: Number(one["stories"] ?? (Array.isArray(files) ? files.length : 0)),
        state: { tone: "pass", label: "new" },
      },
      {
        from: "project.locatorFile",
        becomes: "bindings/**/*.yaml",
        count: Number(one["bindings"] ?? 0),
        state: { tone: "abort", label: "unverified" },
      },
      {
        from: "apirequests",
        becomes: "api/*.yaml",
        count: Number(one["apis"] ?? 0),
        state: { tone: "pass", label: "new" },
      },
      {
        from: "results, images",
        becomes: "—",
        count: 0,
        state: { tone: "skip", label: "not imported" },
      },
    ],
    notes: notes.map((note) => {
      const row = (typeof note === "object" && note !== null ? note : {}) as Record<string, unknown>;
      return {
        where: String(row["where"] ?? row["file"] ?? ""),
        text: String(row["note"] ?? row["message"] ?? String(note)),
        needsDecision: row["unmapped"] === true || row["severity"] === "warning",
      };
    }),
    ...(typeof one["reviewPath"] === "string" ? { review: one["reviewPath"] } : {}),
  };
}

const importScreen: Screen<ImportState> = {
  id: "import",
  title: "Import prototype database",
  actions: actionsForScreen("import"),
  async load(service, params: ScreenParams = {}): Promise<ImportState> {
    const sources = new Sources();
    const project = await sources.get<ProjectResponse>("GET /project", () => service.getProject(), {});
    return {
      ...sources.base(
        "import",
        "Import prototype database",
        "Reads a Yam prototype's electron-db into the open project",
        // The project by its folder's name: the path is a hover away on the screen (EX-04).
        project.root === undefined ? "" : `Imports into ${folderOf(project.root)}, the open project, and nowhere else.`,
      ),
      screen: "import",
      ...(project.root === undefined ? {} : { root: project.root }),
      ...(typeof params.source === "string" ? { source: params.source } : {}),
    };
  },
};

/* ────────────────────────────────────────────────────────────────────────────
 * settings — what this project and this service are
 * ──────────────────────────────────────────────────────────────────────────── */

export interface SettingsState extends ScreenStateBase {
  readonly screen: "settings";
  /**
   * `whole`: a value drawn short (a folder's name), whose whole (its path) is a
   * hover and a Copy away (EX-04). `yours`: the project's configuration as it
   * is written in yam.config.yaml — the person's own words, which the words
   * check leaves alone, as it does a flow's text or a data value: the address
   * their application runs at is theirs to see, whatever port it was given.
   */
  readonly rows: ReadonlyArray<{ group: string; label: string; value: string; whole?: string; yours?: true }>;
  /** The project's own diagnostics, which is what a settings screen is *for*. */
  readonly diagnostics: ReadonlyArray<{ severity: Pill; code: string; message: string }>;
}

/** A folder by its name, the last part of its path: a path is a hover away, not a label (EX-04). */
export const folderOf = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

const settingsScreen: Screen<SettingsState> = {
  id: "settings",
  title: "Settings",
  actions: actionsForScreen("settings"),
  async load(service): Promise<SettingsState> {
    const sources = new Sources();
    const project = await sources.get<ProjectResponse>("GET /project", () => service.getProject(), {});
    const config = project.config ?? {};
    return {
      ...sources.base(
        "settings",
        "Settings",
        dotted(config.project, config.environment, config.adapter === undefined ? undefined : adapterWords(config.adapter)),
        /*
         * The file these values are in, not the directory (`AX-16`).
         *
         * This was the project root on its own — a path, which says where you
         * are and not what this screen is about. Settings produces nothing; what
         * it shows is `yam.config.yaml`, and naming the file is how a screen
         * that is a *place* says where its work goes. A sentence, so it begins
         * as one: the status line draws it as it is written (W2U-16).
         */
        project.root === undefined
          ? "This project's settings, from yam.config.yaml"
          : `This project's settings, from yam.config.yaml in ${folderOf(project.root)}`,
      ),
      screen: "settings",
      rows: [
        { group: "Project", label: "Name", value: config.project ?? "", yours: true },
        { group: "Project", label: "Folder", value: project.root === undefined ? "" : folderOf(project.root), ...(project.root === undefined ? {} : { whole: project.root }) },
        { group: "Project", label: "Environment", value: config.environment ?? "test", yours: true },
        { group: "Project", label: "Flows", value: config.flows?.dir ?? "flows", yours: true },
        { group: "Project", label: "Bindings", value: config.bindings?.dir ?? "bindings", yours: true },
        { group: "Run", label: "Connect using", value: adapterWords(config.adapter ?? "playwright") },
        { group: "Run", label: "Base URL", value: config.app?.baseUrl ?? "", yours: true },
        { group: "Run", label: "Workers", value: String(config.run?.workers ?? 1), yours: true },
        { group: "Run", label: "Headless", value: String(config.run?.headless ?? true), yours: true },
        { group: "Run", label: "Output", value: config.run?.outputDir ?? "runs", yours: true },
        {
          group: "Service",
          label: "Model credential",
          value: project.gateway?.credential === true ? "available" : "none",
        },
        {
          group: "Service",
          label: "Custom steps",
          value: plural((project.customSteps ?? []).length, "definition"),
        },
      ],
      diagnostics: (project.diagnostics ?? []).map((one) => ({
        severity:
          one.severity === "error"
            ? { tone: "fail", label: "error" }
            : { tone: "abort", label: "warning" },
        code: one.code ?? "",
        /*
         * The file once — the check's own words often begin with it — and a
         * line only where there is one: line 0 is the whole file (W2U-81).
         */
        message: dotted(
          one.file !== undefined && (one.message ?? "").startsWith(one.file) ? undefined : one.file,
          one.line === undefined || one.line < 1 ? undefined : `line ${one.line}`,
          one.message,
        ),
      })),
    };
  },
};

export const SECONDARY_SCREENS = [
  agentsScreen,
  apiScreen,
  dataScreen,
  importScreen,
  settingsScreen,
] as const satisfies readonly Screen[];
