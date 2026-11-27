/**
 * The authoring loop's four screens (T10.1, LLD §13.7).
 *
 * > `record` (session, decisions, re-pick through the snapshot, deadline),
 * > `runs` (list, filters, evidence inspector), `heal` (proposals, before and
 * > after, scores, apply), `bindings` (table, resolver order, verify, prune).
 *
 * Phase 9 modelled these four thinly — enough for T9.1's "every screen loads
 * against the fake service" — and rendered neither. This file is what the
 * `Results`, `Bindings`, `RecordReview` and `HealReview` artboards actually
 * show, and it is the only place that decides what any of it means: the app and
 * `yam ui` draw these rows differently and agree about every word in them.
 *
 * ## The two that have no `GET`
 *
 * `record` and `heal` are about a *session*, not a file. There is no
 * `GET /record` and inventing one would put state in the service the CLI cannot
 * produce (§13.5's rule, read from the other side). So they load their static
 * half — what could be recorded, which runs are worth healing — and fill the
 * rest from `record.decision`, `record.candidates` and `heal.proposal` on the
 * event stream, through `applyRecordEvent` and `applyHealEvent` below. The
 * renderers subscribe; neither of them decides what an event means.
 */
import { openFrom } from "./open-recording.js";
import { failureWords } from "../failures.js";
import { Sources, dotted, plural } from "../load.js";
import type { ScreenService } from "../service.js";
import { actionsForScreen } from "../registry.js";
import type { ServiceEventLike } from "../service.js";
import type { Pill, Screen, ScreenParams, ScreenStateBase } from "../types.js";
import { parseBinding } from "../bindings.js";
import { inputsSentence, missingInputOfMessage } from "./inputs-words.js";

/**
 * The day something was recorded, in words ("2 September 2026"), not an ISO
 * timestamp (EX-04). A day, in UTC, so every renderer and every machine draws
 * the same thing; the exact moment is in the binding's file.
 */
function onDay(at: string | undefined): string | undefined {
  if (at === undefined) return undefined;
  const then = new Date(at);
  if (!Number.isFinite(then.getTime())) return at;
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
import type {
  BindingFileResponse,
  BindingListRow,
  ProjectResponse,
  StepResultResponse,
  SummaryResponse,
} from "../shapes.js";

const PILL: Readonly<Record<string, Pill>> = {
  passed: { tone: "pass", label: "passed" },
  failed: { tone: "fail", label: "failed" },
  skipped: { tone: "skip", label: "skipped" },
  aborted: { tone: "abort", label: "aborted" },
  healed: { tone: "healed", label: "healed" },
  stopped: { tone: "abort", label: "stopped" },
  running: { tone: "info", label: "running" },
};
const NEUTRAL: Pill = { tone: "neutral", label: "not run" };

/** How a summary's outcome reads, in one place (T10.4 added `stopped`). */
export function outcomeOf(summary: SummaryResponse): Pill {
  if (summary.stopped === true) return PILL["stopped"]!;
  if (summary.endedAt === undefined) return PILL["running"]!;
  if (Object.values(summary.flows ?? {}).some((one) => one.status === "aborted")) {
    return PILL["aborted"]!;
  }
  if ((summary.totals?.failed ?? 0) > 0) return PILL["failed"]!;
  if ((summary.totals?.healed ?? 0) > 0) return PILL["healed"]!;
  return PILL["passed"]!;
}

/* ────────────────────────────────────────────────────────────────────────────
 * runs — the list, its filters and its evidence (the `Results` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

export interface RunsRow {
  readonly runId: string;
  readonly status: Pill;
  readonly behavior: string;
  readonly invoker: string;
  /** What the run was about: the flow, or the stories a `--story` run named. */
  readonly subject: string;
  /** When it ended, as an instant. The renderers say "4 min ago" (P9-F4). */
  readonly at: string;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly durationMs?: number;
  readonly exitCode?: number;
  readonly selected: boolean;
}

/** What the inspector shows about the selected run (the artboard's right column). */
export interface RunsInspector {
  readonly runId: string;
  readonly status: Pill;
  readonly behavior: string;
  readonly invoker: string;
  readonly startedAt: string;
  readonly durationMs?: number;
  readonly exitCode?: number;
  readonly planHash?: string;
  readonly bindingsHash?: string;
  /** The failing step, when there is one: the evidence a reader opens a run for. */
  readonly failure?: {
    readonly stepId: string;
    readonly text: string;
    readonly failureClass: Pill;
    readonly message: string;
    /** What went wrong in a person's words where the failure catalogue knows it (EX-04, W2U-57); the message word for word is `details`. */
    readonly sentence: string;
    readonly details: string;
    readonly screenshot?: string;
  };
  /** `results.jsonl`, `audit.jsonl`, and how many screenshots the run wrote. */
  readonly artifacts: readonly string[];
}

/** The filter chips the artboard shows. `all` is not a filter. */
export interface RunsFilters {
  readonly behavior: string;
  readonly invoker: string;
  readonly status: string;
}

export interface RunsState extends ScreenStateBase {
  readonly screen: "runs";
  readonly rows: readonly RunsRow[];
  readonly runId?: string;
  readonly filters: RunsFilters;
  /** Every value each chip could take, from the runs themselves. */
  readonly choices: Readonly<Record<keyof RunsFilters, readonly string[]>>;
  readonly inspector?: RunsInspector;
  /** How many runs there are before the filters, so a chip can say what it hid. */
  readonly total: number;
}

/** What a run was about, when the summary's `flows` key does not say. */
function subjectOf(summary: SummaryResponse, results: readonly StepResultResponse[]): string {
  const keys = Object.keys(summary.flows ?? {}).filter((one) => one !== "(selected)");
  if (keys.length > 0) return keys.map((one) => one.split("/").pop() ?? one).join(", ");
  /*
   * `yam run --story <name>` writes one `(selected)` entry, so the flow key
   * says nothing. The stories the results name are what the run was about, and
   * that is what the `Results` artboard's second column shows.
   */
  const stories = [...new Set(results.map((one) => one.story ?? "").filter((one) => one !== ""))];
  return stories.length === 0 ? "—" : stories.join(" · ");
}

const runsScreen: Screen<RunsState> = {
  id: "runs",
  title: "Runs",
  actions: actionsForScreen("runs"),
  async load(service, params: ScreenParams = {}): Promise<RunsState> {
    const sources = new Sources();
    const summaries = await sources.optional<SummaryResponse[]>(
      "GET /runs",
      () => service.getRuns(),
      [],
    );

    const filters: RunsFilters = {
      behavior: typeof params.behavior === "string" ? params.behavior : "all",
      invoker: typeof params.invoker === "string" ? params.invoker : "all",
      status: typeof params.status === "string" ? params.status : "all",
    };

    /*
     * The filters are applied to the *summaries*, before anything is read per
     * run. A screen that filtered rows it had already paid to build would be a
     * screen that reads thirty results files to show three.
     */
    const matching = summaries.filter(
      (one) =>
        (filters.behavior === "all" || (one.behavior ?? "test") === filters.behavior) &&
        (filters.invoker === "all" || (one.invoker?.kind ?? "") === filters.invoker) &&
        (filters.status === "all" || outcomeOf(one).label === filters.status),
    );

    const selected = params.runId ?? matching[0]?.runId;

    /*
     * One run's results, for the inspector. Not every run's: the list shows
     * what the summaries say, and the evidence belongs to the run a reader
     * chose (the `Results` artboard's right column).
     */
    const chosen = matching.find((one) => one.runId === selected);
    const results =
      selected === undefined
        ? []
        : await sources.optional<StepResultResponse[]>(
            `GET /runs/${selected}/results`,
            () => service.getRunsByIdResults(selected),
            [],
          );

    const rows: RunsRow[] = matching.map((summary) => ({
      runId: summary.runId ?? "",
      status: outcomeOf(summary),
      behavior: summary.behavior ?? "test",
      invoker: dotted(summary.invoker?.kind, summary.invoker?.id, summary.invoker?.via),
      subject: subjectOf(summary, summary.runId === selected ? results : []),
      at: summary.endedAt ?? summary.startedAt ?? "",
      passed: summary.totals?.passed ?? 0,
      failed: summary.totals?.failed ?? 0,
      skipped: summary.totals?.skipped ?? 0,
      ...(summary.startedAt === undefined || summary.endedAt === undefined
        ? {}
        : { durationMs: Date.parse(summary.endedAt) - Date.parse(summary.startedAt) }),
      ...(summary.exitCode === undefined ? {} : { exitCode: summary.exitCode }),
      selected: summary.runId === selected,
    }));

    const failing = results.find((one) => one.status === "failed");
    const words = failing?.failure?.message === undefined ? undefined : failureWords(failing.failure.message);
    const inspector: RunsInspector | undefined =
      chosen === undefined
        ? undefined
        : {
            runId: chosen.runId ?? "",
            status: outcomeOf(chosen),
            behavior: chosen.behavior ?? "test",
            invoker: dotted(chosen.invoker?.kind, chosen.invoker?.id, chosen.invoker?.via),
            startedAt: chosen.startedAt ?? "",
            ...(chosen.startedAt === undefined || chosen.endedAt === undefined
              ? {}
              : { durationMs: Date.parse(chosen.endedAt) - Date.parse(chosen.startedAt) }),
            ...(chosen.exitCode === undefined ? {} : { exitCode: chosen.exitCode }),
            // Eight characters, as the artboards write a hash.
            ...(chosen.planHash === undefined ? {} : { planHash: chosen.planHash.slice(0, 8) }),
            ...(chosen.bindingsHash === undefined
              ? {}
              : { bindingsHash: chosen.bindingsHash.slice(0, 8) }),
            ...(failing === undefined
              ? {}
              : {
                  failure: {
                    stepId: failing.stepId ?? "",
                    text: failing.text ?? "",
                    failureClass: {
                      tone: "fail" as const,
                      label: failing.failure?.class ?? "unknown",
                    },
                    message: failing.failure?.message?.split("\n")[0] ?? "",
                    // The catalogue's sentence for a failure it knows (a runner's timeout); the message as it is otherwise.
                    sentence: words === undefined || words.kind === "unknown" ? (failing.failure?.message?.split("\n")[0] ?? "") : words.sentence,
                    details: words?.details ?? "",
                    ...(failing.failure?.screenshot === undefined
                      ? {}
                      : { screenshot: failing.failure.screenshot.split("/").pop()! }),
                  },
                }),
            artifacts: [
              `${plural(results.length, "result")} · results.jsonl`,
              "audit.jsonl",
              plural(
                results.filter((one) => one.failure?.screenshot !== undefined).length,
                "screenshot",
              ),
            ],
          };

    const choices = {
      behavior: ["all", ...new Set(summaries.map((one) => one.behavior ?? "test"))],
      invoker: ["all", ...new Set(summaries.map((one) => one.invoker?.kind ?? "user"))],
      status: ["all", ...new Set(summaries.map((one) => outcomeOf(one).label))],
    };

    return {
      ...sources.base(
        "runs",
        "Runs",
        rows.length === 0
          ? summaries.length === 0
            ? "No runs yet"
            : `no run matches these filters (${plural(summaries.length, "run")} in all)`
          : dotted(
              plural(rows.length, "run"),
              rows.length === summaries.length ? undefined : `of ${summaries.length}`,
            ),
        selected ?? "`yam run` writes one",
      ),
      screen: "runs",
      rows,
      ...(selected === undefined ? {} : { runId: selected }),
      filters,
      choices,
      ...(inspector === undefined ? {} : { inspector }),
      total: summaries.length,
    };
  },
};

/* ────────────────────────────────────────────────────────────────────────────
 * bindings — the store, its resolver order and its verification
 * ──────────────────────────────────────────────────────────────────────────── */

export interface BindingCandidate {
  readonly by: string;
  readonly value: string;
  readonly score?: number;
}

export interface BindingRow {
  readonly elementId: string;
  readonly phrase?: string;
  /** The context's URL or window pattern: the artboard's `page` column. */
  readonly page?: string;
  readonly contexts: number;
  readonly verified: Pill;
  readonly candidates: number;
  readonly topCandidate?: string;
  /** Where the binding came from: `fake:grounding-cases`, `seed · migrate`. */
  readonly provenance?: string;
  readonly file?: string;
  readonly selected: boolean;
}

/** What the inspector shows about the selected binding (the `Bindings` artboard). */
export interface BindingInspector {
  readonly elementId: string;
  readonly file?: string;
  readonly phrases: readonly string[];
  readonly context?: string;
  readonly platform?: string;
  readonly verified: Pill;
  readonly candidates: readonly BindingCandidate[];
  /** Tag, attributes, own text and neighbours: REQ-REC-4's fingerprint. */
  readonly fingerprint: ReadonlyArray<{ key: string; value: string }>;
  readonly provenance: ReadonlyArray<{ key: string; value: string }>;
}

export interface BindingsState extends ScreenStateBase {
  readonly screen: "bindings";
  readonly rows: readonly BindingRow[];
  readonly bindingId?: string;
  readonly unverified: number;
  readonly inspector?: BindingInspector;
  /** What the last `bindings.verify` answered, when one has run here. */
  readonly verified?: unknown;
}

/** A candidate as one phrase: `testid "pay"`, `role button "Pay"`. */
const candidateText = (one: NonNullable<
  NonNullable<BindingFileResponse["entries"]>[number]["candidates"]
>[number]): string =>
  dotted(
    one.by,
    one.value === undefined ? undefined : `"${one.value}"`,
    one.role,
    one.name === undefined ? undefined : `"${one.name}"`,
  );

/** The fingerprint's fields, as the artboard's three rows. */
function fingerprintRows(
  fingerprint: Record<string, unknown> | undefined,
): Array<{ key: string; value: string }> {
  if (fingerprint === undefined) return [];
  const attrs = fingerprint["attrs"];
  const neighbours = fingerprint["neighbours"] as
    | { before?: string[]; after?: string[] }
    | undefined;
  const rolePath = fingerprint["rolePath"];
  return [
    { key: "Tag", value: String(fingerprint["tag"] ?? "—") },
    {
      key: "Attrs",
      value:
        typeof attrs === "object" && attrs !== null
          ? Object.entries(attrs as Record<string, unknown>)
              .map(([key, value]) => `${key}=${String(value)}`)
              .join(" · ")
          : "—",
    },
    { key: "Text", value: String(fingerprint["text"] ?? "—") },
    {
      key: "Neighbours",
      value:
        [...(neighbours?.before ?? []), ...(neighbours?.after ?? [])].join(" · ") || "—",
    },
    { key: "Role path", value: Array.isArray(rolePath) ? rolePath.join(" › ") : "—" },
    { key: "Sibling index", value: String(fingerprint["index"] ?? "—") },
  ];
}

const bindingsScreen: Screen<BindingsState> = {
  id: "bindings",
  title: "Bindings",
  actions: actionsForScreen("bindings"),
  async load(service, params: ScreenParams = {}): Promise<BindingsState> {
    const sources = new Sources();
    const list = await sources.optional<BindingListRow[]>(
      "GET /bindings",
      () => service.getBindings(),
      [],
    );

    /*
     * Every file, because this screen *is* the store.
     *
     * `GET /bindings` answers ids and paths; the candidates, the contexts and
     * the verification are in each file's YAML. The `Bindings` artboard shows a
     * table of all of them, so all of them are read — which is thirty small
     * requests against a loopback service for the fixtures project, and the
     * honest cost of a screen that shows the store rather than a summary of it.
     */
    const files = new Map<string, BindingFileResponse | undefined>();
    const rows: BindingRow[] = [];
    for (const row of list) {
      if (row.id === undefined) continue;
      const file = parseBinding(
        await sources.optional<string>(
          `GET /bindings/${row.id}`,
          () => service.getBindingsById(row.id!),
          "",
        ),
      );
      files.set(row.id, file);
      const entries = file?.entries ?? [];
      const entry = entries[0];
      const verified = entries.length > 0 && entries.every((one) => one.verified === true);
      const top = entry?.candidates?.[0];
      rows.push({
        elementId: row.id,
        ...(file?.phrases?.[0] === undefined ? {} : { phrase: file.phrases[0] }),
        ...(entry?.context?.pattern === undefined ? {} : { page: entry.context.pattern }),
        contexts: entries.length,
        verified: verified
          ? { tone: "pass", label: "verified" }
          : { tone: "abort", label: "unverified" },
        candidates: entry?.candidates?.length ?? 0,
        ...(top === undefined ? {} : { topCandidate: `${top.by ?? ""} #0`.trim() }),
        ...(entry?.provenance?.model === undefined
          ? {}
          : {
              provenance: dotted(entry.provenance.model, entry.provenance.promptVersion),
            }),
        ...(row.file === undefined ? {} : { file: row.file }),
        selected: false,
      });
    }

    const selected = params.bindingId ?? rows[0]?.elementId;
    const withSelection = rows.map((row) => ({ ...row, selected: row.elementId === selected }));
    const unverified = rows.filter((one) => one.verified.label === "unverified").length;

    const chosen = selected === undefined ? undefined : files.get(selected);
    const entry = chosen?.entries?.[0];
    const chosenRow = rows.find((one) => one.elementId === selected);
    const inspector: BindingInspector | undefined =
      chosen === undefined || selected === undefined
        ? undefined
        : {
            elementId: chosen.id ?? selected,
            ...(chosenRow?.file === undefined ? {} : { file: chosenRow.file }),
            phrases: chosen.phrases ?? [],
            ...(entry?.context === undefined
              ? {}
              : {
                  context: dotted(entry.context.pattern, entry.context.hash?.slice(0, 8)),
                  ...(entry.context.platform === undefined
                    ? {}
                    : { platform: entry.context.platform }),
                }),
            verified:
              entry?.verified === true
                ? { tone: "pass", label: "verified" }
                : { tone: "abort", label: "unverified" },
            candidates: (entry?.candidates ?? []).map((one) => ({
              by: one.by ?? "",
              value: candidateText(one).replace(/^[a-z]+ · /, ""),
              ...(one.score === undefined ? {} : { score: one.score }),
            })),
            fingerprint: fingerprintRows(entry?.fingerprint),
            provenance: [
              { key: "Grounded by", value: entry?.provenance?.model ?? "—" },
              { key: "Prompt", value: entry?.provenance?.promptVersion ?? "—" },
              { key: "Recorded", value: onDay(entry?.recordedAt ?? entry?.provenance?.at) ?? "—" },
              {
                key: "Cost",
                value:
                  entry?.provenance?.costUsd === undefined
                    ? "—"
                    : `${entry.provenance.tokensIn ?? 0} in · ${entry.provenance.tokensOut ?? 0} out · $${entry.provenance.costUsd}`,
              },
            ],
          };

    return {
      ...sources.base(
        "bindings",
        "Bindings",
        dotted(plural(rows.length, "element"), `${unverified} unverified`),
        selected ?? "",
      ),
      screen: "bindings",
      rows: withSelection,
      ...(selected === undefined ? {} : { bindingId: selected }),
      unverified,
      ...(inspector === undefined ? {} : { inspector }),
    };
  },
};

/* ────────────────────────────────────────────────────────────────────────────
 * record — the session and its decisions (the `RecordReview` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

/** One grounding waiting on a reviewer (REQ-ADE-4, the `record.decision` event). */
export interface RecordDecision {
  readonly target: string;
  readonly phrase?: string;
  readonly step?: string;
  /** The snapshot excerpt the model was shown, as lines the screen highlights. */
  readonly snapshot: readonly string[];
  /** Which line of `snapshot` the model chose. */
  readonly chose?: number;
  readonly ref?: string;
  readonly candidates: readonly BindingCandidate[];
  readonly fingerprint: ReadonlyArray<{ key: string; value: string }>;
  /** Model, prompt version, tokens and cost (REQ-AGT-3). */
  readonly provenance: ReadonlyArray<{ key: string; value: string }>;
  /** When the session stops waiting (`record.decisionDeadlineMs`, Draft 2.7). */
  readonly expiresAt?: string;
}

/**
 * What the **record** mode of Session is about (TV-M04).
 *
 * `RecordView` while Record was a screen; a view now, because Draft 2.27 made
 * it a mode and Draft 2.28 removed the id.
 */
export interface RecordView {
  readonly sessionId?: string;
  /**
   * The gateways this service can actually reach (REQ-ADE-4, Draft 2.7).
   *
   * `anthropic` only when `GET /project` reports a credential — the screen
   * offers what it can do rather than an option that fails on submit — and
   * `fake` always, labelled as the committed answers it is.
   */
  readonly gateways: ReadonlyArray<{ id: string; label: string; available: boolean }>;
  readonly gateway: string;
  readonly flows: readonly string[];
  /** The flow the Record button would record. */
  readonly file?: string;
  /** The grounding waiting on a reviewer, when one is. */
  readonly decision?: RecordDecision;
  /** Every decision this session has settled, newest last. */
  readonly decisions: ReadonlyArray<{ target: string; outcome: Pill; by?: string }>;
  /** The steps the session has performed, as `record.step` reports them. */
  readonly steps: ReadonlyArray<{ text: string; status: Pill }>;
  /**
   * Whether this session is a capture — a person driving, a flow being written
   * — rather than a flow being bound (REQ-REC-13, Draft 2.23).
   *
   * The two are one screen because they are one session: a browser is open and
   * something is being written. What differs is who decides, so the screen asks
   * for a decision in one and shows the sentences in the other.
   */
  readonly capturing: boolean;
  /** The sentences a capture has written, in order (`capture.step`). */
  readonly sentences: readonly string[];
  /**
   * A bind a person stopped before it finished (W5-820): nothing was written.
   * Record's bar said "Binding finished" over "Binding targets stopped before
   * every step passed, so nothing was written."
   */
  readonly stopped?: boolean;
  /**
   * The page a capture records on, as a person says it (W5-550): the
   * project's base URL without its scheme, "127.0.0.1:4173", which the
   * capture's browser opens. Session said "Nothing is connected yet" while a
   * capture recorded, and nothing said where.
   */
  readonly page?: string;
  /** Where a finished capture put the flow, and what it bound. */
  readonly captured?: {
    readonly file: string;
    readonly story: string;
    readonly steps: number;
    readonly bound: number;
    readonly unbound: readonly string[];
  };
  /** A session that ended badly: the alert the artboard shows (Draft 2.7). */
  /** `of`: which session failed, a bind or a capture (W5-1079), for what the header says. */
  /**
   * `details`: the adapter's own text, when the service sent it (W5-1107):
   * Playwright's "page.goto: net::ERR_CONNECTION_REFUSED … Call log: …", for
   * Record's Details and never the panel, which says `message` and `advice`.
   */
  readonly failure?: { message: string; advice: string; fromFlows?: string; of?: "bind" | "capture"; details?: string };
  /**
   * Whether this session has ended: finished, stopped or failed (W5-336).
   *
   * An ended session gives way to the next one Record hears of, so `yam
   * record` begun at a terminal after Bind targets is drawn; a running one
   * does not, so Record follows one session at a time.
   */
  readonly ended?: boolean;
  /**
   * What the session did, said once it ended (W5-406): "Binding targets
   * finished: it bound 2 targets." The service's words, from the end's event
   * or, when the window was elsewhere as it ended, from `GET /project`'s
   * `recording.ended`.
   */
  readonly endedSaid?: string;
  /**
   * Whether a project is open, for a recording to be written into (W2U-91).
   *
   * The service's own answer, `configured`: a folder with no config file is
   * not a project, whatever its name. A service that does not say — an older
   * one, or one that did not answer — is read as having one, because "could
   * not ask" is not "there is none", and a Record that refused on a missing
   * answer would refuse in every project.
   */
  readonly projectOpen: boolean;
}

/** `{ by, value, score }` off whatever shape a candidate arrived in. */
function candidatesOf(value: unknown): BindingCandidate[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((one): one is Record<string, unknown> => typeof one === "object" && one !== null)
    .map((one) => ({
      by: String(one["by"] ?? ""),
      value: dotted(
        typeof one["value"] === "string" ? `"${one["value"]}"` : undefined,
        typeof one["role"] === "string" ? one["role"] : undefined,
        typeof one["name"] === "string" ? `"${one["name"]}"` : undefined,
      ),
      ...(typeof one["score"] === "number" ? { score: one["score"] } : {}),
    }));
}

/** `{ key, value }` rows off an object, for the inspector's grids. */
function rowsOf(value: unknown, keys: readonly string[]): Array<{ key: string; value: string }> {
  const one = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return keys.map((key) => ({
    key: key[0]!.toUpperCase() + key.slice(1),
    value: one[key] === undefined || one[key] === null ? "—" : String(one[key]),
  }));
}

/** The view, plus the provenance the loader collected for it. */
export type RecordLoad = RecordView & Omit<ScreenStateBase, "screen">;

/**
 * Whether `GET /project`'s answer is a project (W2U-91, CX-03).
 *
 * `configured` is the service's word for it: a folder with no config file
 * still loads, named after itself, so `config.project` alone is always there
 * from a real service and could never say no — which is how the cockpit's
 * strip never marked anything shut, and how the app's private workspace read
 * as a project to Record. An answer with no configuration at all is not one
 * either. The caller decides what an answer that never came means; this is
 * only asked of one that did.
 */
export function isProject(answer: unknown): boolean {
  const project = (typeof answer === "object" && answer !== null ? answer : {}) as ProjectResponse;
  return project.configured !== false && typeof project.config?.project === "string";
}

/* The fallback a failed `GET /project` answers with, told apart from an answer by identity. */
const UNANSWERED: ProjectResponse = Object.freeze({}) as ProjectResponse;

/**
 * Load the **record** mode's half of a Session (TV-M04).
 *
 * The capture semantics are `REQ-REC-13`'s and unchanged: what moved is where
 * the result is drawn.
 */
export async function loadRecord(
  service: ScreenService,
  params: ScreenParams = {},
): Promise<RecordLoad> {
    const sources = new Sources();
    const project = await sources.get<ProjectResponse>("GET /project", () => service.getProject(), UNANSWERED);
    const credential = project.gateway?.credential === true;
    const display = project.gateway?.display === true;
    const file = params.file ?? project.flows?.[0];
    const ended = params.sessionId === undefined ? undefined : endedFrom(project, params.sessionId, file);
    /*
     * A recording open in the service, however it started, is this screen's
     * (W5-563): a capture begun over the API was "recording · 0" on Session
     * only once its events arrived, and no Stop was offered for it anywhere.
     * Named by the screen's parameters, the named one is; otherwise the open one.
     */
    const open = params.sessionId === undefined ? openFrom(project) : undefined;
    const sessionId = params.sessionId ?? open?.sessionId;
    /* Its steps so far, the service's count (W5-713): a load began at zero, so Record said "No step yet" over Session's "1 step". */
    const sofar = (open ?? (params.sessionId === undefined ? undefined : openFrom(project, params.sessionId)))?.steps ?? [];
    const capturing = params.capturing === true || open?.kind === "capture";
    return {
      ...sources.envelope(
        /*
         * "Session", not "Record review" (`EX-06`, `B4`).
         *
         * Draft 2.27 merged Surfaces and Record into one screen with modes, and
         * this title stayed behind — so the cockpit drew a pane called "Record
         * review" for a screen nobody could navigate to by that name.
         */
        "Session",
        sessionId === undefined
          ? dotted("No session", file === undefined ? undefined : `would bind ${file.split("/").pop()}`)
          : capturing
            ? `recording what you do · session ${sessionId}`
            : `session ${sessionId}`,
        credential ? "a model credential is available" : "no model credential on this service",
      ),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(ended ?? {}),
      gateways: [
        {
          id: "human",
          /*
           * As short as the others (W2U-82): a chosen gateway is drawn whole in
           * the bar, and "human — you click each element in the browser that
           * opens" was cut at 1100 pixels on the machine most people record on,
           * one with a display and no credential, where it is the default.
           * Record says the rest under the bar once it is chosen.
           */
          // Led by who chooses, as the cockpit says it (W5-901): the service's id, "human", meant nothing to a person.
          label: display ? "You, in the browser — you click each element" : "You, in the browser — no display on the service's machine",
          available: display,
        },
        {
          id: "anthropic",
          label: credential
            ? "Claude, a model — the service's credential"
            : "Claude, a model — no credential on this service",
          available: credential,
        },
        {
          id: "fake",
          /*
           * No repository path in a user-facing string (T20, SF-20).
           *
           * This said "committed answers from evals/grounding/cases" — a
           * directory inside Yam's own checkout, which means nothing to
           * somebody running the installed package and is exactly the kind of
           * path SF-20 keeps out of what a user reads.
           */
          label: "A stand-in for tests — committed answers, no model",
          available: true,
        },
      ],
      gateway:
        typeof params.gateway === "string"
          ? params.gateway
          : credential
            ? "anthropic"
            : display
              ? "human"
              : "fake",
      flows: project.flows ?? [],
      ...(file === undefined ? {} : { file }),
      decisions: [],
      steps: [],
      capturing: capturing && ended === undefined,
      sentences: capturing && ended === undefined ? sofar : [],
      ...(pageOf(project.config?.app?.baseUrl) === undefined ? {} : { page: pageOf(project.config?.app?.baseUrl)! }),
      // A service that did not answer is not one that said there is none.
      projectOpen: project === UNANSWERED || isProject(project),
    };
}

/** An address as a person reads it (W5-550): no scheme, no lone trailing slash. */
function pageOf(url: unknown): string | undefined {
  if (typeof url !== "string" || url.trim() === "") return undefined;
  try {
    const one = new URL(url);
    return `${one.host}${one.pathname === "/" ? "" : one.pathname}`;
  } catch {
    return url.trim();
  }
}

/** The adapter's own advice, at the end of its sentence (W5-1004): "Check that …, then try again." */
const OWN_ADVICE = /\s*(Check (?:that|the) [^.]*?), then try again\.\s*$/;

/**
 * What failed, for a header or a title, when a session failed and nobody
 * stopped it (W5-1004; W5-1079): "Recording stopped" stood over a bind that
 * recorded nothing and that nobody stopped, in the app and then the cockpit.
 * From how the service said it ended, else from whether it recorded what the
 * person did. The app's Record says it in the same words.
 */
export function failedWhat(record: Pick<RecordView, "failure" | "stopped" | "endedSaid" | "sentences" | "captured">): string | undefined {
  if (record.failure === undefined || record.stopped === true) return undefined;
  const capture =
    record.failure.of !== undefined
      ? record.failure.of === "capture"
      : record.endedSaid === undefined
        ? record.sentences.length > 0 || record.captured !== undefined
        : record.endedSaid.startsWith("Recording");
  return capture ? "Recording failed" : "Binding targets failed";
}

/**
 * What Record says when a session failed: written for the screen, never a CLI flag (REQ-ADE-4, Draft 2.7).
 *
 * The button that is there, said once (W5-1004). Record draws the ways in again under its red panel, and the
 * advice said "press Bind targets on Flows again" beside a "Bind targets of g5-shop.flow" button. It names that
 * button now ("Record a new flow" after a recording). And it says once what to check: the adapter's sentence ends
 * with its own advice ("Check that the application is running at that address, then try again."), and the panel
 * said it again in its own words. That one is taken off the message and said here, ending with the button. That
 * nothing was written is said once too: where how the session ended says so (W5-932), not again here.
 * `fromFlows` is the same advice for a Record that draws no ways in (the cockpit's), which are on Flows.
 */
function failedAdvice(
  kind: "bind" | "capture",
  message: string,
  options: { readonly file?: string | undefined; readonly said?: string | undefined } = {},
): { readonly message: string; readonly advice: string; readonly fromFlows: string; readonly of: "bind" | "capture" } {
  /*
   * A story run without an input it needs (YB-24): the runtime's words end with
   * CLI advice out of context here ("Pass it with --input…"), and the advice
   * below would add "Check that the application is running…", which has
   * nothing to do with it. Said as Flows says it: the command line binds it.
   */
  const needs = kind === "bind" ? missingInputOfMessage(message) : undefined;
  if (needs !== undefined) {
    const sentence = inputsSentence([needs], { verb: "record", ...(options.file === undefined ? {} : { file: options.file }) });
    const after = /nothing was written|no target was saved/i.test(options.said ?? "") ? "Bind its targets from the command line." : "No target was saved.";
    return { message: sentence, advice: after, fromFlows: after, of: kind };
  }
  const own = OWN_ADVICE.exec(message);
  const why = own === null ? message : message.slice(0, own.index).trimEnd();
  const check = own?.[1] ?? "Check that the application is running at the project's base URL";
  // "the bindings store" was the code's word (W5-1079): a person knows the targets the bind would have saved.
  const written = kind === "capture" ? "Nothing was written. " : "No target was saved. ";
  const name = options.file?.split("/").pop();
  const here = kind === "capture" ? "Record a new flow" : name === undefined || name === "" ? "Bind targets" : `Bind targets of ${name}`;
  const there = kind === "capture" ? "Record on Flows" : "Bind targets on Flows";
  return {
    message: why === "" ? message : why,
    advice: `${/nothing was written/i.test(options.said ?? "") ? "" : written}${check}, then press ${here}.`,
    fromFlows: `${written}${check}, then press ${there} again.`,
    of: kind,
  };
}

/**
 * The session Record was opened on, when it is no longer open (W5-406).
 *
 * The record half was built from the screen's parameters alone, so a session
 * that ended before Record loaded — Bind targets that failed at once, while
 * the window was still on Flows and folded the end into nothing — was drawn
 * running, with Stop offered, and Stop answered a 404. `GET /project` says
 * which session is open and how the last ones ended. A service that says
 * nothing of recordings (an older one, or no answer) is read as the session
 * running: "could not ask" is not "it ended".
 */
function endedFrom(
  project: ProjectResponse,
  sessionId: string,
  file?: string,
): Pick<RecordView, "ended" | "endedSaid" | "failure" | "stopped"> | undefined {
  const recording = (project as { recording?: { open?: unknown; ended?: unknown } }).recording;
  if (recording === undefined || !Array.isArray(recording.open) || !Array.isArray(recording.ended)) return undefined;
  const named = (one: unknown): boolean => (one as { sessionId?: unknown } | null)?.sessionId === sessionId;
  if (recording.open.some(named)) return undefined;
  const one = recording.ended.find(named) as
    | { kind?: unknown; outcome?: unknown; said?: unknown; message?: unknown; stopped?: unknown }
    | undefined;
  // One it has no word of — a service started again since, or an end long ago — is left as it was: a stop says so in words.
  if (one === undefined) return undefined;
  return {
    ended: true,
    ...(one.stopped === true ? { stopped: true } : {}),
    ...(typeof one.said === "string" ? { endedSaid: one.said } : {}),
    ...(one.outcome === "failed"
      ? {
          failure: failedAdvice(
            one.kind === "capture" ? "capture" : "bind",
            typeof one.message === "string" ? one.message : "The recording session stopped.",
            { file, ...(typeof one.said === "string" ? { said: one.said } : {}) },
          ),
        }
      : {}),
  };
}

/**
 * The session Record follows, gone with its service (W5-700), as an event to fold.
 *
 * A service that is killed sends no `record.failed`: p2d's L51-2 killed
 * `yam serve` during Bind targets, and Record kept "Binding targets", the bar
 * "Binding the targets in the project's flows." and Stop. All the window hears
 * is its event stream ending, so it asks `GET /project` then, and this reads
 * the answer: `project` is undefined when nothing answered. A service that
 * still has the session open, or that says nothing of recordings, leaves it
 * running; one that ended it while the stream was down says how; and none, or
 * one started since that has no word of it, lost it.
 */
export function recordGone(project: unknown, record: RecordView): ServiceEventLike | undefined {
  const sessionId = record.sessionId;
  if (sessionId === undefined || record.ended === true) return undefined;
  if (project === undefined) return { kind: "record.gone", sessionId, answered: false };
  const recording = (project as { recording?: { open?: unknown; ended?: unknown } } | null)?.recording;
  if (recording === undefined || !Array.isArray(recording.open) || !Array.isArray(recording.ended)) return undefined;
  const named = (one: unknown): boolean => (one as { sessionId?: unknown } | null)?.sessionId === sessionId;
  if (recording.open.some(named)) return undefined;
  const ended: unknown = recording.ended.find(named);
  return { kind: "record.gone", sessionId, answered: true, ...(ended === undefined ? {} : { ended }) };
}

/** The events a session sends while it runs: the ones that can be the next session's first (W5-336). */
const SESSION_GOING: ReadonlySet<string> = new Set(["capture.started", "capture.step", "record.started", "record.decision", "record.step"]);

/**
 * Fold one event into the Record screen's state (LLD §13.5's stream).
 *
 * The renderers subscribe once and call this; neither of them decides what a
 * `record.decision` means. A screen that had built the decision itself would be
 * a screen that could disagree with the other renderer about what the model
 * chose.
 */
export function applyRecordEvent<T extends RecordView>(given: T, event: ServiceEventLike): T {
  let state = given;
  if (event["sessionId"] !== undefined && event["sessionId"] !== state.sessionId) {
    // A session id we do not have yet is this session starting.
    if (state.sessionId !== undefined) {
      /*
       * Or the next session, once this one has ended (W5-336). After Bind
       * targets finished, a capture begun at a terminal named another session
       * and every one of its events was dropped: Record stayed on Bind
       * targets' session. A running session keeps Record, and an end that
       * names another session is that session's, not a start.
       */
      if (state.ended !== true || !SESSION_GOING.has(event.kind)) return state;
      state = {
        ...state,
        sessionId: String(event["sessionId"]),
        capturing: false,
        sentences: [],
        steps: [],
        decisions: [],
        decision: undefined,
        captured: undefined,
        failure: undefined,
        ended: false,
        endedSaid: undefined,
        stopped: undefined,
      };
    }
  }

  /*
   * A bind begun while this screen was open (W5-717): Session in Do said
   * "Nothing connected yet" while Bind targets waited for the person's click,
   * since nothing folded its start. It is this screen's session from here, as
   * a capture's start is.
   */
  if (event.kind === "record.started" && typeof event["sessionId"] === "string") {
    if (state.sessionId === event["sessionId"] && state.ended !== true) return state;
    return {
      ...state,
      sessionId: event["sessionId"],
      capturing: false,
      captured: undefined,
      failure: undefined,
      ended: false,
      endedSaid: undefined,
      stopped: undefined,
    };
  }

  if (event.kind === "record.decision") {
    const proposal = (event["proposal"] ?? event["decision"] ?? {}) as Record<string, unknown>;
    const snapshot = proposal["snapshot"];
    return {
      ...state,
      ...(typeof event["sessionId"] === "string" ? { sessionId: event["sessionId"] } : {}),
      decision: {
        target: String(proposal["target"] ?? proposal["id"] ?? ""),
        ...(typeof proposal["phrase"] === "string" ? { phrase: proposal["phrase"] } : {}),
        ...(typeof proposal["step"] === "string" ? { step: proposal["step"] } : {}),
        snapshot:
          typeof snapshot === "string"
            ? snapshot.split("\n")
            : Array.isArray(snapshot)
              ? snapshot.map((one) => String(one))
              : [],
        ...(typeof proposal["chose"] === "number" ? { chose: proposal["chose"] } : {}),
        ...(typeof proposal["ref"] === "string" ? { ref: proposal["ref"] } : {}),
        candidates: candidatesOf(proposal["candidates"]),
        fingerprint: rowsOf(proposal["fingerprint"], ["tag", "text", "attrs", "index"]),
        provenance: rowsOf(proposal["provenance"], [
          "model",
          "promptVersion",
          "tokensIn",
          "tokensOut",
          "costUsd",
        ]),
        ...(typeof proposal["expiresAt"] === "string"
          ? { expiresAt: proposal["expiresAt"] }
          : {}),
      },
    };
  }

  if (event.kind === "record.candidates") {
    if (state.decision === undefined) return state;
    return {
      ...state,
      decision: { ...state.decision, candidates: candidatesOf(event["candidates"]) },
    };
  }

  if (event.kind === "record.decided") {
    const outcome = String(event["outcome"] ?? "accepted");
    return {
      ...state,
      ...(state.decision === undefined
        ? {}
        : {
            decisions: [
              ...state.decisions,
              {
                target: state.decision.target,
                outcome:
                  outcome === "accepted"
                    ? { tone: "pass" as const, label: "accepted" }
                    : outcome === "repicked"
                      ? { tone: "healed" as const, label: "re-picked" }
                      : { tone: "fail" as const, label: "rejected" },
                ...(typeof event["ref"] === "string" ? { by: event["ref"] } : {}),
              },
            ],
          }),
      decision: undefined,
    };
  }

  /* ── capture: a person driving, a flow being written (Draft 2.23) ──────── */

  if (event.kind === "capture.started") {
    return {
      ...state,
      capturing: true,
      sentences: [],
      captured: undefined,
      failure: undefined,
      ended: false,
      endedSaid: undefined,
      ...(typeof event["sessionId"] === "string" ? { sessionId: event["sessionId"] } : {}),
    };
  }

  if (event.kind === "capture.step") {
    const sentence = String(event["sentence"] ?? "");
    const at = event["at"];
    /*
     * Where the service numbers it (W5-713), in its place: a step the load
     * already read is not counted again, so every window has one count.
     */
    if (typeof at === "number" && Number.isInteger(at) && at >= 0 && at < state.sentences.length) {
      const sentences = [...state.sentences];
      sentences[at] = sentence;
      return { ...state, capturing: true, sentences };
    }
    return { ...state, capturing: true, sentences: [...state.sentences, sentence] };
  }

  if (event.kind === "capture.finished") {
    const captured = (event["captured"] ?? {}) as Record<string, unknown>;
    const steps = captured["steps"];
    const unbound = captured["unbound"];
    return {
      ...state,
      capturing: false,
      ended: true,
      ...(typeof event["said"] === "string" ? { endedSaid: event["said"] } : {}),
      sentences: Array.isArray(steps) ? steps.map((one) => String(one)) : state.sentences,
      captured: {
        file: String(captured["file"] ?? ""),
        story: String(captured["story"] ?? ""),
        steps: Array.isArray(steps) ? steps.length : state.sentences.length,
        bound: Array.isArray(captured["bound"]) ? captured["bound"].length : 0,
        unbound: Array.isArray(unbound) ? unbound.map((one) => String(one)) : [],
      },
    };
  }

  if (event.kind === "capture.failed") {
    return {
      ...state,
      capturing: false,
      ended: true,
      ...(typeof event["said"] === "string" ? { endedSaid: event["said"] } : {}),
      failure: failedAdvice("capture", String(event["message"] ?? "The recording stopped."), {
        file: state.file,
        said: typeof event["said"] === "string" ? event["said"] : undefined,
      }),
    };
  }

  if (event.kind === "record.step") {
    const step = (event["step"] ?? {}) as Record<string, unknown>;
    return {
      ...state,
      steps: [
        ...state.steps,
        {
          text: String(step["text"] ?? ""),
          status: PILL[String(step["status"] ?? "passed")] ?? NEUTRAL,
        },
      ],
    };
  }

  if (event.kind === "record.failed") {
    return {
      ...state,
      decision: undefined,
      ended: true,
      ...(typeof event["said"] === "string" ? { endedSaid: event["said"] } : {}),
      /*
       * Advice written for the screen, never a CLI flag (REQ-ADE-4,
       * Draft 2.7). Whoever is looking at this pressed a button; telling them
       * to pass `--rebind` is telling them to leave. The service's own advice,
       * when it gives one, is said as it is.
       */
      failure: {
        ...(typeof event["advice"] === "string"
          ? { message: String(event["message"] ?? "The recording session stopped."), advice: event["advice"] }
          : failedAdvice("bind", String(event["message"] ?? "The recording session stopped."), {
              file: state.file,
              said: typeof event["said"] === "string" ? event["said"] : undefined,
            })),
        // The adapter's own text, for Details (W5-1107): it was dropped here.
        ...(typeof event["details"] === "string" && event["details"] !== "" ? { details: event["details"] } : {}),
      },
    };
  }

  /*
   * The session gone with its service (W5-700): how it ended, when the
   * service that answered says; otherwise lost, in the service's own words for
   * a session that failed, and why.
   */
  if (event.kind === "record.gone") {
    if (state.ended === true || state.sessionId === undefined) return state;
    const known = event["ended"] === undefined ? undefined : endedFrom({ recording: { open: [], ended: [event["ended"]] } } as never, state.sessionId, state.file);
    if (known !== undefined) return { ...state, capturing: false, decision: undefined, ...known };
    const capture = state.capturing;
    /*
     * Bind targets where it is (W5-931): on Record, under this, and in the
     * palette, not on Flows. And the remedy the window offers in its foot and
     * the cockpit as its own (`yam ui`), not "Quit Yam and open it again".
     */
    const again = capture ? "start recording" : "press Bind targets";
    return {
      ...state,
      capturing: false,
      decision: undefined,
      ended: true,
      // That nothing was written, said here once (W5-932): the advice said it again, and the foot a third time.
      endedSaid: capture ? "Recording failed, so nothing was written." : "Binding targets failed, so nothing was written.",
      failure: {
        message: capture ? "Yam's service stopped while it was recording what you do." : "Yam's service stopped while it was binding the targets.",
        advice:
          event["answered"] === true
            ? `Yam's service has started again since, and that session went with the one before; ${again} again.`
            : `Once Yam's service is started again, ${again} again.`,
      },
    };
  }

  if (event.kind === "record.stopped" || event.kind === "record.finished") {
    // Stopped before it finished (W5-820): the recorder writes nothing then.
    const stopped = event.kind === "record.stopped" || (event["report"] as { complete?: unknown } | undefined)?.complete === false;
    return {
      ...state,
      decision: undefined,
      ended: true,
      ...(stopped ? { stopped: true } : {}),
      ...(typeof event["said"] === "string" ? { endedSaid: event["said"] } : {}),
    };
  }

  return state;
}

/* ────────────────────────────────────────────────────────────────────────────
 * heal — the proposals (the `HealReview` artboard)
 * ──────────────────────────────────────────────────────────────────────────── */

/** One repair the healer proposes: before, after, and why (REQ-HEAL-2). */
export interface HealProposal {
  readonly elementId: string;
  readonly phrase?: string;
  readonly method: string;
  /** The candidate list as it is, and as the healer would write it. */
  readonly before: readonly BindingCandidate[];
  readonly after: readonly BindingCandidate[];
  /** The relocalization scores the decision turned on (REQ-HEAL-1). */
  readonly scores: ReadonlyArray<{ key: string; value: number }>;
  readonly confidence?: number;
  /** Whether the repair was re-verified by re-running the story (REQ-HEAL-3). */
  readonly verified?: Pill;
  readonly applied: boolean;
}

export interface HealState extends ScreenStateBase {
  readonly screen: "heal";
  readonly runId?: string;
  /** Runs with a failure worth healing: what the screen offers to heal. */
  readonly candidates: ReadonlyArray<{
    runId: string;
    failed: number;
    at: string;
    subject: string;
    selected: boolean;
  }>;
  /** Proposals arrive on `heal.proposal`; there is no route that lists them. */
  readonly proposal?: HealProposal;
  readonly proposals: readonly HealProposal[];
  /** What the healer said when it finished: repaired, unrepaired, and why. */
  readonly report?: { repaired: number; unrepaired: number; message: string };
}

const healScreen: Screen<HealState> = {
  id: "heal",
  title: "Heal review",
  actions: actionsForScreen("heal"),
  async load(service, params: ScreenParams = {}): Promise<HealState> {
    const sources = new Sources();
    const summaries = await sources.optional<SummaryResponse[]>(
      "GET /runs",
      () => service.getRuns(),
      [],
    );
    const worth = summaries.filter((one) => (one.totals?.failed ?? 0) > 0);
    const runId = params.runId ?? worth[0]?.runId;
    const candidates = worth.map((one) => ({
      runId: one.runId ?? "",
      failed: one.totals?.failed ?? 0,
      at: one.endedAt ?? "",
      /*
       * What the run was, or nothing (W5-606): Heal reads no results, so a run
       * begun with `yam run --story` names no flow here, and its row read
       * "— · 12 h ago". Runs' table keeps its dash, in a column of its own.
       */
      subject: subjectOf(one, []) === "—" ? "" : subjectOf(one, []),
      selected: one.runId === runId,
    }));
    return {
      ...sources.base(
        "heal",
        "Heal review",
        candidates.length === 0
          ? "No run has a failure to heal"
          : `${plural(candidates.length, "run")} with a failure`,
        runId ?? "`yam heal --run <id>` does the same thing",
      ),
      screen: "heal",
      ...(runId === undefined ? {} : { runId }),
      candidates,
      proposals: [],
    };
  },
};

/** One proposal off a `heal.proposal` event, whatever else came with it. */
function proposalOf(value: unknown): HealProposal | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const one = value as Record<string, unknown>;
  const elementId = one["id"] ?? one["elementId"];
  if (typeof elementId !== "string") return undefined;
  const scores = one["scores"];
  return {
    elementId,
    ...(typeof one["phrase"] === "string" ? { phrase: one["phrase"] } : {}),
    method: String(one["method"] ?? "relocalize"),
    before: candidatesOf(one["before"]),
    after: candidatesOf(one["after"]),
    scores:
      typeof scores === "object" && scores !== null
        ? Object.entries(scores as Record<string, unknown>)
            .filter(([, score]) => typeof score === "number")
            .map(([key, score]) => ({ key, value: score as number }))
        : [],
    ...(typeof one["confidence"] === "number" ? { confidence: one["confidence"] } : {}),
    ...(one["verified"] === undefined
      ? {}
      : {
          verified:
            one["verified"] === true
              ? // Under the column's "Re-ran" (W5-600): "re-ran green" and "did not verify" were the test runner's words.
                { tone: "pass" as const, label: "passed" }
              : { tone: "fail" as const, label: "failed" },
        }),
    applied: one["applied"] === true,
  };
}

/**
 * What a heal found, as a person says it (W5-600): a proposal is not a repair
 * until it is applied, and "still failing" said nothing of what failed.
 */
function healSaid(repaired: number, unrepaired: number, applied: boolean): string {
  if (repaired === 0 && unrepaired === 0) return "Nothing to repair: no step of this run failed to find its control.";
  if (repaired === 0) return `Yam found no repair for ${plural(unrepaired, "binding")}.`;
  if (applied) {
    const saved = `Yam repaired ${plural(repaired, "binding")} and saved ${repaired === 1 ? "it" : "them"}`;
    return unrepaired === 0 ? `${saved}.` : `${saved}, and found no repair for ${String(unrepaired)}.`;
  }
  const found = `Yam found a repair for ${plural(repaired, "binding")}${unrepaired === 0 ? "" : ` and none for ${String(unrepaired)}`}`;
  return `${found}. Nothing is written until you apply a proposal.`;
}

/** Fold one event into the Heal screen's state (LLD §13.5's stream). */
export function applyHealEvent(state: HealState, event: ServiceEventLike): HealState {
  if (event.kind === "heal.proposal") {
    const proposal = proposalOf(event["proposal"] ?? event);
    if (proposal === undefined) return state;
    return {
      ...state,
      proposal,
      proposals: [...state.proposals.filter((one) => one.elementId !== proposal.elementId), proposal],
    };
  }

  if (event.kind === "heal.applied") {
    const elementId = event["id"] ?? event["elementId"];
    if (typeof elementId !== "string") return state;
    const applied = (one: HealProposal): HealProposal =>
      one.elementId === elementId ? { ...one, applied: true } : one;
    return {
      ...state,
      ...(state.proposal === undefined ? {} : { proposal: applied(state.proposal) }),
      proposals: state.proposals.map(applied),
    };
  }

  if (event.kind === "heal.summary" || event.kind === "heal.finished") {
    /*
     * The healer's counts are in `heal.finished`'s report (W5-600): read off
     * the event itself, where they never are, every heal ended "0 bindings
     * repaired, 0 still failing." under the proposals it had just listed. A
     * binding re-grounded is one repaired.
     */
    const report = (typeof event["report"] === "object" && event["report"] !== null ? event["report"] : {}) as Record<string, unknown>;
    const totals = (typeof report["totals"] === "object" && report["totals"] !== null ? report["totals"] : event) as Record<string, unknown>;
    const repaired = Number(totals["repaired"] ?? 0) + Number(totals["regrounded"] ?? 0);
    const unrepaired = Number(totals["unrepaired"] ?? 0);
    return {
      ...state,
      report: {
        repaired,
        unrepaired,
        message: String(event["message"] ?? healSaid(repaired, unrepaired, report["applied"] === true)),
      },
    };
  }

  return state;
}

export const AUTHORING_SCREENS = [
  runsScreen,
  bindingsScreen,
  healScreen,
] as const satisfies readonly Screen[];
