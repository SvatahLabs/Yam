/**
 * `yam bindings list|show <id>|verify|prune` (LLD §15, T1.6).
 *
 * The store is files in a repository, so most of what a person needs is `git`
 * and an editor. These four are what `git` cannot do: say what the store holds
 * without opening twenty files, dry-resolve every binding against a live
 * application, and remove the ones nothing uses any more.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import {
  BindingsStore,
  Dictionary,
  tryResolve,
  type LocatorError,
} from "@svatah/yam-bindings";
import { createSurface, listAdapters } from "@svatah/yam-surface";
import { DEFAULT_CONFIG, type Config } from "@svatah/yam-schema";
import { registerAllAdapters } from "../adapters.js";
import { boolOption, stringOption, type ParsedArgs } from "../args.js";
import { EXIT, type ExitCode } from "../exit-codes.js";
import { sessionTarget } from "../session.js";
import type { CommandIo } from "./surface.js";

export async function bindingsCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  const sub = args.command[1] ?? "list";
  const dir = stringOption(args, "dir") ?? process.env["YAM_BINDINGS"] ?? "bindings";
  const json = boolOption(args, "json");

  let store: BindingsStore;
  try {
    store = BindingsStore.load(dir);
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return EXIT.failed;
  }

  switch (sub) {
    case "list":
      return list(store, dir, io, json);
    case "show":
      return show(store, args, io, json);
    case "verify":
      return await verify(store, args, io, json);
    case "prune":
      return prune(store, args, io, json);
    default:
      io.err(`Unknown "bindings" subcommand "${sub}". Try list, show, verify or prune.`);
      return EXIT.usage;
  }
}

/* ── list ─────────────────────────────────────────────────────────────────── */

function list(store: BindingsStore, dir: string, io: CommandIo, json: boolean): ExitCode {
  const ids = store.ids();
  const rows = ids.map((id) => {
    const file = store.get(id)!;
    return {
      id,
      entries: file.entries.length,
      phrases: file.phrases,
      candidates: file.entries[0]?.candidates.length ?? 0,
      verified: file.entries.every((e) => e.verified),
      provenance: [...new Set(file.entries.map((e) => e.provenance.model))],
    };
  });

  if (json) {
    io.out(JSON.stringify({ dir, hash: store.hash(), bindings: rows }, null, 2));
    return EXIT.ok;
  }

  if (rows.length === 0) {
    io.out(`No bindings in ${dir}. Record some with YAM_MODE=record.`);
    return EXIT.ok;
  }

  const width = Math.max(...rows.map((r) => r.id.length));
  io.out(`${rows.length} binding${rows.length === 1 ? "" : "s"} in ${dir} (hash ${store.hash().slice(0, 12)})\n`);
  for (const row of rows) {
    io.out(
      `  ${row.id.padEnd(width)}  ${row.entries} context${row.entries === 1 ? " " : "s"}` +
        `  ${String(row.candidates).padStart(2)} candidates` +
        `  ${row.verified ? "verified  " : "unverified"}` +
        `  ${row.provenance.join(", ")}` +
        `${row.phrases.length > 0 ? `  — ${row.phrases.join("; ")}` : ""}`,
    );
  }

  const ambiguous = Dictionary.fromStore(store).ambiguous();
  if (ambiguous.length > 0) {
    io.out("\n  Phrases that mean more than one element (W_AMBIGUOUS_TARGET):");
    for (const one of ambiguous) io.out(`    "${one.phrase}" → ${one.ids.join(", ")}`);
  }
  return EXIT.ok;
}

/* ── show ─────────────────────────────────────────────────────────────────── */

function show(store: BindingsStore, args: ParsedArgs, io: CommandIo, json: boolean): ExitCode {
  const id = args.command[2] ?? args.rest[0];
  if (id === undefined) {
    io.err("`bindings show` needs an element id, for example `login.username-field`.");
    return EXIT.usage;
  }
  if (!store.has(id)) {
    const near = store.ids().filter((known) => known.includes(id) || id.includes(known));
    io.err(
      `No bindings for "${id}".${near.length > 0 ? ` Did you mean ${near.join(", ")}?` : ""}`,
    );
    return EXIT.failed;
  }

  if (json) {
    io.out(JSON.stringify(store.get(id), null, 2));
    return EXIT.ok;
  }
  // The canonical YAML is what is on disk, and it is meant to be read.
  io.out(store.render(id));
  return EXIT.ok;
}

/* ── verify ───────────────────────────────────────────────────────────────── */

/** How long verify waits, once on each page, for what a binding names to appear (W5-1070). */
export const VERIFY_PAGE_WAIT_MS = 2_000;
/** How often it looks again inside that wait. */
const VERIFY_LOOK_MS = 100;

/**
 * Dry-resolve every binding against a live application.
 *
 * This is the check a pull request wants: not "does the file parse" but "does
 * every binding still find its element". It acts on nothing — resolution is a
 * query — so it is safe against an environment a test run would not be.
 */
async function verify(
  store: BindingsStore,
  args: ParsedArgs,
  io: CommandIo,
  json: boolean,
): Promise<ExitCode> {
  const adapter = stringOption(args, "adapter") ?? "playwright";
  const only = stringOption(args, "id");

  // Flag, then environment, then `config.app`, then the sample app's port
  // (LLD §15, Draft 2.5). `verify` is a session-opening command like any other.
  const target = sessionTarget(args, {
    root: stringOption(args, "project") ?? ".",
    fallbackBaseUrl: "http://127.0.0.1:4173",
  });
  const baseUrl = target.baseUrl!;

  registerAllAdapters();
  if (!listAdapters().includes(adapter)) {
    io.err(`No adapter registered under "${adapter}". Registered: ${listAdapters().join(", ")}.`);
    return EXIT.usage;
  }

  const ids = only === undefined ? store.ids() : [only];
  if (ids.length === 0) {
    io.out("Nothing to verify.");
    return EXIT.ok;
  }

  const config: Config = {
    ...DEFAULT_CONFIG,
    project: "bindings-verify",
    adapter: adapter as Config["adapter"],
    app: { ...target },
    /*
     * Each candidate looked for once, at once (W5-1070): the adapter's own
     * retry kept a candidate that matched nothing until just short of 2 s, so
     * a drifted binding of four or five candidates took about 9 s and thirty
     * ran past 250 s. The page's wait is verify's own, once a page, below.
     */
    run: { ...DEFAULT_CONFIG.run, headless: !boolOption(args, "headed"), candidateTimeoutMs: 1 },
  };

  const results: Array<{ id: string; ok: boolean; by?: string; detail?: string }> = [];
  const width = Math.max(...ids.map((id) => id.length));
  const line = (result: (typeof results)[number]): string =>
    `  ${result.ok ? "ok  " : "FAIL"}  ${result.id.padEnd(width)}  ` +
    `${result.ok ? `resolved by ${result.by}` : result.detail}`;
  /*
   * Each result is said as it comes, under the page it was checked on (W5-1005).
   * They were all said at the end, so a store of thirty bindings on a slow page
   * was minutes of nothing. JSON is one document, said at the end.
   */
  const say = (text: string): void => {
    if (!json) io.out(text);
  };
  const record = (result: (typeof results)[number]): void => {
    results.push(result);
    say(line(result));
  };
  say(`Checking ${ids.length} binding${ids.length === 1 ? "" : "s"} at ${baseUrl}.`);

  const surface = await createSurface(config);
  await surface.open({ ...target });

  // The page that did not open, if one did not: then nothing is checked (W5-1005).
  let unopened: { url: string; reason: string } | undefined;
  try {
    let page: string | undefined;
    // Until when the page's one wait runs (W5-1070): what a binding names may appear a moment after the page opens.
    let waitUntil = 0;
    /*
     * Each binding is checked on the page it was recorded against; a binding
     * recorded on /checkout cannot be resolved from /login, and reporting that
     * as a failure would be noise rather than news.
     *
     * Each page once, in the order its first binding comes (L1070-1): the
     * bindings were checked in id order, and a page was opened, and its wait
     * begun, each time the next binding's page was not the last one's. The
     * fixtures' 30 bindings are on six pages that interleave in id order (app.,
     * booking., …, schedule.), so verify said nine pages and waited 2 s on
     * each: 19.7 s on GNOME for 30 drifted bindings, 18.5 s on this Mac.
     */
    const planned = ids.map((id) => {
      const entry = store.entryFor(id, {});
      return { id, entry, url: entry === undefined ? undefined : absoluteUrl(entry.context.pattern, baseUrl) };
    });
    const pages = [...new Set(planned.flatMap((one) => (one.url === undefined ? [] : [one.url])))];
    const byPage = [...planned.filter((one) => one.url === undefined), ...pages.flatMap((url) => planned.filter((one) => one.url === url))];
    for (const { id, entry, url } of byPage) {
      if (entry === undefined || url === undefined) {
        record({ id, ok: false, detail: "no entry" });
        continue;
      }
      if (url !== page) {
        try {
          await surface.act("navigate", undefined, { url });
        } catch (error) {
          /*
           * A page that did not open at all stops the check (W5-1005).
           *
           * This was `.catch(() => undefined)`, so with the application down
           * every binding was looked for on the browser's error page, and each
           * was said to have drifted: thirty of thirty, after 295 s of
           * silence, about a page that was not running. A page that answered
           * with a status (a 404 for a path that needs an id) did open, and its
           * bindings are still looked for, as they were.
           */
          if (!answered(error)) {
            // The adapter's why, in words, where it has one (W5-1004); its first line otherwise.
            const why = (error as { reason?: unknown }).reason;
            const reason = typeof why === "string" && why !== "" ? why : firstLine(error);
            unopened = { url, reason: `${reason.charAt(0).toUpperCase()}${reason.slice(1)}` };
            break;
          }
        }
        page = url;
        waitUntil = Date.now() + VERIFY_PAGE_WAIT_MS;
        say(`  On ${shownPage(url)}:`);
      }

      /*
       * One stated wait a page, then a quick look (W5-1070). A binding not
       * there at once is looked for again every VERIFY_LOOK_MS until the
       * page's wait ends, VERIFY_PAGE_WAIT_MS after it opened: one that is
       * merely slow to appear is found then, not called drifted. The wait is
       * the page's, not each binding's: the first binding not found spends
       * it, and every one after it on that page is looked for once.
       */
      let attempt = await tryResolve(id, surface, store, {});
      while (!attempt.ok && Date.now() < waitUntil) {
        await new Promise((wake) => setTimeout(wake, VERIFY_LOOK_MS));
        attempt = await tryResolve(id, surface, store, {});
      }
      // Not found: once more, with what the page's shape says of it.
      if (!attempt.ok) attempt = await tryResolve(id, surface, store, { reportDrift: true });
      if (attempt.ok) {
        record({ id, ok: true, by: attempt.resolution.by });
      } else {
        const error = attempt.error as LocatorError;
        record({
          id,
          ok: false,
          detail: error.detail.contextDrift
            ? "the page's shape has drifted from the one it was recorded on"
            : `${error.detail.tried.length} candidates tried, none matched exactly one`,
        });
      }
    }
  } finally {
    await surface.close().catch(() => undefined);
  }

  // JSON keeps the store's id order, as before L1070-1; the text says each result under its page as it comes.
  const inIdOrder = (): typeof results => [...results].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (unopened !== undefined) {
    const nothing = ids.length === 1 ? "its binding was not" : `none of the ${ids.length} bindings was`;
    if (json) {
      io.out(
        JSON.stringify(
          { baseUrl, adapter, opened: false, page: unopened.url, reason: unopened.reason, results: inIdOrder() },
          null,
          2,
        ),
      );
    } else {
      io.err(
        `The page at ${unopened.url} did not open, so ${nothing} checked.\n` +
          `  ${unopened.reason}.\n` +
          "  Start the application there (app.baseUrl in yam.config.yaml, or --base-url), " +
          "then run `yam bindings verify` again.",
      );
    }
    return EXIT.failed;
  }

  const failed = results.filter((r) => !r.ok);

  if (json) {
    io.out(JSON.stringify({ baseUrl, adapter, results: inIdOrder() }, null, 2));
  } else {
    io.out(`\n  ${results.length - failed.length} of ${results.length} resolved.`);
  }

  return failed.length === 0 ? EXIT.ok : EXIT.failed;
}

/** A stored pattern as the URL verify opens: a path is the base URL's, a full URL its own. */
function absoluteUrl(pattern: string, baseUrl: string): string {
  return /^[a-z][a-z0-9+.-]*:/i.test(pattern) ? pattern : new URL(pattern, baseUrl).toString();
}

/** An address as a person reads it: no scheme, no lone trailing slash. */
function shownPage(url: string): string {
  try {
    const one = new URL(url);
    return `${one.host}${one.pathname === "/" ? "" : one.pathname}`;
  } catch {
    return url;
  }
}

/** Whether a failed navigation still reached a server: it answered with a status. */
function answered(error: unknown): boolean {
  return error instanceof Error && /\breturned \d{3}\.$/.test(error.message.split("\n")[0]!);
}

/** The first line of what went wrong, without Playwright's call log or a closing stop. */
function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (message.split("\n").find((one) => one.trim() !== "") ?? message).trim().replace(/\.$/, "");
}

/* ── prune ────────────────────────────────────────────────────────────────── */

/**
 * Remove bindings nothing refers to.
 *
 * "Nothing refers to" means no `bind("<id>")` call and no flow step naming the
 * element, across the paths given with `--used-in` (default: the working
 * directory). Dry by default: deleting a binding because a grep missed a
 * dynamically-built id would be a bad way to find out.
 */
function prune(store: BindingsStore, args: ParsedArgs, io: CommandIo, json: boolean): ExitCode {
  const apply = boolOption(args, "apply");
  const roots = (stringOption(args, "used-in") ?? "tests,src,flows,e2e").split(",").map((s) => s.trim());

  const haystack = collectSources(roots);
  const unused = store.ids().filter((id) => !haystack.includes(id));

  if (json) {
    io.out(JSON.stringify({ searched: roots, unused, applied: apply }, null, 2));
  } else if (unused.length === 0) {
    io.out(`Every binding is referenced from ${roots.join(", ")}.`);
  } else {
    io.out(`${unused.length} binding${unused.length === 1 ? "" : "s"} referenced from nowhere in ${roots.join(", ")}:\n`);
    for (const id of unused) io.out(`  ${id}`);
    io.out(
      apply
        ? "\n  Removed."
        : "\n  Nothing removed. Re-run with --apply to delete them, after checking that no id is built at run time.",
    );
  }

  if (apply && unused.length > 0) {
    for (const id of unused) store.remove(id);
    store.save();
  }
  return EXIT.ok;
}

/** Every source file under the given roots, concatenated. */
function collectSources(roots: readonly string[]): string {
  const parts: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 8 || !existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path, depth + 1);
      else if (/\.(ts|tsx|js|mjs|cjs|jsx|flow)$/.test(entry.name)) {
        parts.push(readFileSync(path, "utf8"));
      }
    }
  };
  for (const root of roots) walk(root, 0);
  return parts.join("\n");
}
