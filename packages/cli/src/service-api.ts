/**
 * The CLI functions the local service is given (T5.7, T5.8, LLD §13.5).
 *
 * "Every handler calls the same functions the CLI calls; no logic lives in the
 * service. The functions are injected through a `ServiceApi` interface so the
 * service imports only `@svatah/yam-schema`."
 *
 * Phase 3 injected four. Phase 5's app screens need five more — record with a
 * reviewer, bindings verify, heal, a surface session, and the tool list — and
 * every one of them is here rather than in the service for the reason the rule
 * exists: an app that recorded through its own code and a person who recorded
 * through `yam record` would be doing two different things, and the store
 * would be the place they disagreed.
 *
 * Each function below opens a browser, calls the same package the command does,
 * and shapes the answer. Nothing here decides anything a command line cannot.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { BindingsStore, resolve as resolveBinding } from "@svatah/yam-bindings";
import {
  clearRegrounder,
  heal as healJob,
  readRunFailures,
  type HealResult,
} from "@svatah/yam-healer";
import { record, type GroundingProposal, type ReviewDecision } from "@svatah/yam-recorder";
import { createSurface, type AgentSurface } from "@svatah/yam-surface";
import { toolsFor as deriveTools } from "@svatah/yam-tool";
import {
  compileTrajectory,
  readTrajectory,
  trajectoryLineSchema,
  writeProposal,
} from "@svatah/yam-trajectory";
import type { Config } from "@svatah/yam-schema";
import { registerAllAdapters } from "./adapters.js";
import { compileProject } from "./project.js";
import type { loadProject } from "./project.js";
import { gatewayForRecording } from "./gateway-for.js";
import { loadBindings, projectRunners } from "./commands/run.js";
import { flowFileFor } from "./commands/capture.js";
import { registerRuntimeReplayer } from "./replayer.js";

type Loaded = Awaited<ReturnType<typeof loadProject>>;

/** A session opened the way `yam run` and `yam record` open one. */
async function open(
  loaded: Loaded,
  options: { headed?: boolean; adapter?: string } = {},
): Promise<{ surface: AgentSurface; config: Config }> {
  registerAllAdapters();
  const config: Config = {
    ...loaded.config,
    // Checked against the registry by the caller before we get here.
    ...(options.adapter === undefined ? {} : { adapter: options.adapter as Config["adapter"] }),
    run: { ...loaded.config.run, headless: options.headed !== true },
  };
  const surface = await createSurface(config);
  try {
    await surface.open({
      ...(config.app.baseUrl === undefined ? {} : { baseUrl: config.app.baseUrl }),
      ...(config.app.storageState === undefined ? {} : { storageState: config.app.storageState }),
    });
    // The flow-start navigation the executor and the recorder both perform
    // (LLD §8, Draft 2.4): a session is not a page.
    if (config.app.baseUrl !== undefined && surface.kind === "web") {
      await surface.act("navigate", undefined, { url: config.app.baseUrl });
    }
  } catch (error) {
    /*
     * A session that failed to start is closed here, because no caller holds
     * it (W5-970). A bind whose base URL did not answer launched its browser,
     * failed the navigation and dropped the surface: the browser ran for as
     * long as the service did, one more for every bind that failed.
     */
    await surface.close().catch(() => undefined);
    throw error;
  }
  return { surface, config };
}

/* ── capture: a flow from what a person does (REQ-REC-13, Draft 2.23) ─────── */

/**
 * The service's `POST /capture`, through the same `captureIntoProject` the
 * command line uses (LLD §13.5).
 *
 * Headed always: a person cannot drive a browser they cannot see, and this
 * session exists to be driven. An adapter that cannot watch a person is
 * refused here rather than reported as an empty flow.
 */
export async function serviceCapture(
  loaded: Loaded,
  options: {
    name?: string;
    onStep?: (sentence: string) => void;
    log?: (message: string) => void;
    signal?: AbortSignal;
  },
): Promise<unknown> {
  const { captureIntoProject } = await import("./commands/capture.js");
  const store = loadBindings(loaded);
  const { surface, config } = await open(loaded, { headed: true });
  try {
    if (surface.observe === undefined || surface.capabilities().observe !== true) {
      throw new Error(
        `The ${config.adapter} adapter cannot watch what a person does, so it cannot record a ` +
          "flow from you. Write the flow and bind its targets instead.",
      );
    }
    return await captureIntoProject({
      loaded,
      store,
      surface,
      config,
      name: options.name ?? `Recorded ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
      ...(options.log === undefined ? {} : { log: options.log }),
    });
  } finally {
    await surface.close().catch(() => undefined);
  }
}

/* ── record with review (REQ-ADE-4) ───────────────────────────────────────── */

export async function serviceRecord(
  loaded: Loaded,
  options: {
    stories?: readonly string[];
    flows?: readonly string[];
    rebind?: boolean;
    headed?: boolean;
    gateway?: string;
    inputs?: Record<string, unknown>;
    onStep?: (step: unknown) => void;
    /** A line about what the session is doing, for the stream (Draft 2.21). */
    log?: (message: string) => void;
    review?: (proposal: unknown) => Promise<unknown>;
    onSurface?: (surface: unknown) => void;
    signal?: AbortSignal;
  },
): Promise<unknown> {
  const compiled = compileProject(loaded, { stable: true });
  const store = loadBindings(loaded);
  /*
   * The same gateway the command line chooses, by the same rule: `--gateway
   * fake` is the eval's committed answers, `anthropic` needs a credential, and
   * the default is whichever of those is available. A recorder in the app and a
   * recorder at a terminal must be grounding against the same thing.
   */
  const gateway = gatewayForRecording(
    { command: [], options: options.gateway === undefined ? {} : { gateway: options.gateway }, rest: [] },
    loaded,
    { out: () => undefined, err: () => undefined },
  );
  if (gateway === undefined) {
    throw new Error(
      "Recording needs a model. Set ANTHROPIC_API_KEY, or ask for the fake gateway — which " +
        "answers from evals/grounding/cases and is a fixture, not a model.",
    );
  }

  // A person cannot click in a headless browser: the human gateway is headed.
  const { surface, config } = await open(loaded, {
    ...(gateway.name === "human" ? { headed: true } : options.headed === undefined ? {} : { headed: options.headed }),
  });
  try {
    // Inside the try, so that nothing between the open and the record can
    // leave the browser running (W5-970).
    options.onSurface?.(surface);

    const screenshotDir = resolve(loaded.root, ".yam", "record");
    mkdirSync(screenshotDir, { recursive: true });
    let shot = 0;

    const { api, custom } = projectRunners(loaded, {
      ...(config.app.baseUrl === undefined ? {} : { baseUrl: config.app.baseUrl }),
      cwd: loaded.root,
    });

    return await record({
      plan: compiled.plan,
      surface,
      store,
      gateway,
      ...(options.rebind === undefined ? {} : { rebind: options.rebind }),
      ...(options.flows === undefined ? {} : { flows: options.flows }),
      ...(options.stories === undefined ? {} : { stories: options.stories }),
      ...(options.inputs === undefined ? {} : { inputs: options.inputs }),
      data: loaded.project.data.values,
      secrets: loaded.project.data.secrets,
      api,
      custom,
      stepTimeoutMs: config.run.stepTimeoutMs,
      candidateTimeoutMs: config.run.candidateTimeoutMs,
      grounding: {
        maxSnapshotTokens: config.record.maxSnapshotTokens,
        visionFallback: config.record.visionFallback,
        environment: config.environment,
        testIdAttributes: config.bindings.testIdAttributes,
        ...(config.bindings.ignoreAttributes === undefined
          ? {}
          : { ignoreAttributes: config.bindings.ignoreAttributes }),
        ...(config.bindings.matchHost === undefined ? {} : { matchHost: config.bindings.matchHost }),
        screenshotPath: () => join(screenshotDir, `vision-${(shot += 1)}.png`),
        readScreenshot: async (path) => {
          const { readFile } = await import("node:fs/promises");
          return { mediaType: "image/png", base64: (await readFile(path)).toString("base64") };
        },
      },
      ...(options.onStep === undefined ? {} : { onStep: options.onStep }),
      ...(options.log === undefined ? {} : { log: options.log }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.review === undefined
        ? {}
        : {
            review: async (proposal: GroundingProposal): Promise<ReviewDecision> => {
              /*
               * Stopping is a rejection, not a separate path. A session whose
               * browser is about to close must not sit waiting for a decision no
               * one will make.
               */
              if (options.signal?.aborted === true) {
                return { accept: false, why: "the session was stopped" };
              }
              return (await options.review!(proposal)) as ReviewDecision;
            },
          }),
    });
  } finally {
    await surface.close().catch(() => undefined);
  }
}

/* ── bindings verify (REQ-ADE-5) ──────────────────────────────────────────── */

/**
 * Dry-resolve the store, one binding at a time.
 *
 * The same `resolve` a run uses, against a live page — which is what makes the
 * bindings browser's status mean something rather than being a re-reading of the
 * YAML. `yam bindings verify` does exactly this from a command line.
 */
export async function serviceVerifyBindings(
  loaded: Loaded,
  options: { id?: string; headed?: boolean } = {},
): Promise<unknown> {
  const store = BindingsStore.load(resolve(loaded.root, loaded.config.bindings.dir));
  const ids = options.id === undefined ? store.ids() : [options.id];

  const { surface, config } = await open(loaded, {
    ...(options.headed === undefined ? {} : { headed: options.headed }),
  });

  try {
    const results = [];
    for (const id of ids) {
      const file = store.get(id);
      try {
        const resolution = await resolveBinding(id, surface, store, {
          candidateTimeoutMs: config.run.candidateTimeoutMs,
        });
        results.push({
          id,
          status: "resolved" as const,
          by: resolution.by,
          candidateIndex: resolution.candidateIndex,
          phrases: file?.phrases ?? [],
          entries: file?.entries.length ?? 0,
        });
      } catch (error) {
        results.push({
          id,
          status: "unresolved" as const,
          message: error instanceof Error ? error.message.split("\n")[0] : String(error),
          phrases: file?.phrases ?? [],
          entries: file?.entries.length ?? 0,
        });
      }
    }
    return {
      at: new Date().toISOString(),
      resolved: results.filter((one) => one.status === "resolved").length,
      unresolved: results.filter((one) => one.status === "unresolved").length,
      results,
    };
  } finally {
    await surface.close().catch(() => undefined);
  }
}

/* ── heal review (REQ-ADE-5) ──────────────────────────────────────────────── */

/**
 * Heal a run, streaming each proposal as it is decided.
 *
 * The same job `yam heal --run` runs, with the same runtime replayer
 * registered (LLD §10) and the same `--input` bargain: a story with a signature
 * cannot replay without its inputs, and a run records only their names.
 */
export async function serviceHeal(
  loaded: Loaded,
  options: {
    runId: string;
    useModel?: boolean;
    apply?: boolean;
    inputs?: Record<string, unknown>;
    onProposal?: (proposal: unknown) => void;
    /** A stop (W2-05): no failure is begun after it, and no repair is written. */
    signal?: AbortSignal;
  },
): Promise<unknown> {
  registerAllAdapters();
  const bindingsDir = resolve(loaded.root, loaded.config.bindings.dir);
  const store = BindingsStore.load(bindingsDir);
  const runDir = join(loaded.root, loaded.config.run.outputDir, options.runId);

  if (!existsSync(runDir)) {
    throw new Error(`There is no run "${options.runId}" in ${loaded.config.run.outputDir}/.`);
  }

  // Relocalization only unless the project says otherwise, which is the same
  // default `heal.useModel: false` gives a command line.
  if (options.useModel !== true) clearRegrounder();

  registerRuntimeReplayer({
    root: loaded.root,
    // The plan in hand, rather than one read off disk: healing must not leave a
    // compile artifact behind for a reason the command does not explain.
    plan: compileProject(loaded, { stable: true }).plan,
    data: loaded.project.data.values,
    secrets: loaded.project.data.secrets,
    stepTimeoutMs: loaded.config.run.stepTimeoutMs,
    ...(options.inputs === undefined ? {} : { inputs: options.inputs }),
    resolve: async (target, surface) => {
      const resolution = await resolveBinding(target.ref, surface, store, {
        candidateTimeoutMs: loaded.config.run.candidateTimeoutMs,
        phrase: target.phrase,
      });
      return {
        ref: resolution.ref,
        candidateIndex: resolution.candidateIndex,
        by: resolution.by,
      };
    },
  });

  const before = new Map(store.ids().map((id) => [id, JSON.stringify(store.get(id))]));

  const report = await healJob({
    bindingsDir,
    inputs: readRunFailures(runDir),
    ...(options.inputs === undefined ? {} : { storyInputs: options.inputs }),
    ...(options.apply === undefined ? {} : { apply: options.apply }),
    testIdAttributes: loaded.config.bindings.testIdAttributes,
    open: async () => (await open(loaded)).surface,
    onProgress: () => undefined,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });

  /*
   * One event per result, with the before and after of the binding it touched
   * (REQ-ADE-5: "a proposed diff with before and after candidates").
   *
   * The *after* comes from the report rather than from the directory, because a
   * proposal is by definition not written: with `apply: false` the file on disk
   * is still the broken one, and re-reading it would show a reviewer the same
   * thing twice. `report.changed` is what the store would hold.
   *
   * Emitted after the job rather than during it: `heal()` reports its results as
   * a whole, and a proposal the job then superseded would be a state the store
   * never had.
   */
  const changed = (report as { changed: Record<string, unknown> }).changed;
  for (const one of (report as { results: readonly HealResult[] }).results) {
    options.onProposal?.({
      ...one,
      before: JSON.parse(before.get(one.id) ?? "null") as unknown,
      after: changed[one.id] ?? null,
    });
  }

  return report;
}

/* ── the surface explorer (REQ-ADE-8) ─────────────────────────────────────── */


/** Compile a captured trajectory into `proposals/<date>/` (T5.5). */
export async function serviceCompileTrajectory(
  loaded: Loaded,
  options: { path?: string; lines?: readonly unknown[]; name?: string; into?: "proposals" | "flows" },
): Promise<unknown> {
  /*
   * A trajectory on disk, or a sequence read from a live session (T17, SF-19).
   *
   * "Save as automation" promotes what a session did without anyone having
   * written a file first, so the lines arrive inline. They are parsed against
   * the published schema exactly as a file's are — a caller cannot talk the
   * compiler into a shape it does not accept — and what comes out is a proposal
   * whose bindings are unverified, like every other proposal's.
   */
  const lines =
    options.lines !== undefined
      ? options.lines.map((one) => trajectoryLineSchema.parse(one))
      : readTrajectory(resolve(loaded.root, options.path ?? ""));
  const compiled = compileTrajectory(lines, {
    ...(options.path === undefined ? {} : { sourceTrajectory: options.path }),
    ...(options.name === undefined ? {} : { storyName: options.name }),
    ...(options.into === "flows" ? { recorded: true } : {}),
  });
  if (options.into === "flows") return recordingIntoProject(loaded, compiled);
  const { dir, files } = writeProposal(join(loaded.root, "proposals"), compiled);
  return {
    dir,
    files,
    steps: compiled.steps,
    review: compiled.review,
    flow: compiled.proposal.flow,
  };
}

/**
 * A person's recording in Do, into the project as a capture is (owner's UAT,
 * 2026-10-18).
 *
 * A trajectory goes to `proposals/` because an agent made it and nobody has
 * looked at it (T5.5). Do's Record is the person's own: the app holds the
 * target for the whole recording, so every step in it is one they took, and
 * `yam record` writes what a person did straight into `flows/` and the store.
 * This does the same: the flow under a name no other flow has, and each
 * binding merged into the store by `put`, which replaces an entry recorded in
 * the same place rather than overwriting the element's file.
 */
function recordingIntoProject(loaded: Loaded, compiled: ReturnType<typeof compileTrajectory>): unknown {
  const flowsDir = resolve(loaded.root, loaded.config.flows.dir);
  mkdirSync(flowsDir, { recursive: true });
  const file = flowFileFor(flowsDir, compiled.proposal.name);
  writeFileSync(join(flowsDir, file), compiled.proposal.flow, "utf8");
  const store = loadBindings(loaded);
  for (const binding of compiled.proposal.bindings) {
    for (const entry of binding.entries) store.put(binding.id, entry);
    for (const phrase of binding.phrases) store.addPhrase(binding.id, phrase);
  }
  const saved = store.save();
  const portable = (one: string): string => one.split(sep).join("/");
  return {
    file: portable(join(loaded.config.flows.dir, file)),
    written: saved.written.map((one) => portable(relative(loaded.root, one))),
    steps: compiled.steps,
    review: compiled.review,
    flow: compiled.proposal.flow,
  };
}

/* ── the tool panel (REQ-ADE-8) ───────────────────────────────────────────── */

/** The tools a project would expose, and the reasons for the ones it would not. */
export async function serviceToolsFor(
  loaded: Loaded,
  options: { expose?: string } = {},
): Promise<unknown> {
  const compiled = compileProject(loaded, { stable: true });
  const { tools, exposure } = deriveTools({
    plan: compiled.plan,
    config: loaded.config,
    ...(options.expose === undefined ? {} : { expose: options.expose }),
  });
  return { tools, refused: exposure.refused };
}

/* ── T6.6: the prototype database import (REQ-ADE-9, LLD §13.5) ───────────── */

/**
 * `POST /migrate`, which is `yam migrate <dest> --from-prototype <src>`.
 *
 * The same two steps the command line takes, in the same order and through the
 * same functions: extract the prototype's database back into the v2 files it
 * kept in columns, then convert them. The app's button and the command line must
 * produce the same directory, and the way to be sure of that is for there to be
 * one implementation.
 */
export async function serviceMigrateFromPrototype(
  loaded: Loaded,
  options: { source: string; project?: string },
): Promise<unknown> {
  const { extractPrototypeProject, migrate, renderReviewReport } = await import("@svatah/yam-migrate");
  const destination = loaded.root;

  const extracted = extractPrototypeProject({
    source: options.source,
    destination,
    ...(options.project === undefined ? {} : { project: options.project }),
  });
  const result = migrate({ source: destination, destination });
  for (const one of extracted.intermediates) rmSync(join(destination, one), { force: true });

  const files = [...new Set([...extracted.files, ...result.files])]
    .filter((one) => !extracted.intermediates.includes(one))
    .sort();
  const review = renderReviewReport({
    source: options.source,
    destination,
    files,
    notes: [...extracted.notes, ...result.notes],
    unmapped: result.unmapped,
    stories: result.stories,
  });
  writeFileSync(join(destination, "migration-review.md"), review, "utf8");

  return {
    project: extracted.project,
    files: [...files, "migration-review.md"].sort(),
    stories: result.stories,
    unmapped: result.unmapped,
    notes: [...extracted.notes, ...result.notes],
    review: "migration-review.md",
  };
}
