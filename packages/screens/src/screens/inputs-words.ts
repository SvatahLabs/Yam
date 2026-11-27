/**
 * A flow whose stories need inputs runs from the command line (YB-24, option
 * C; the owner, 2026-11-26, (j); release-0.2.2.md §3).
 *
 * A story with a signature declares inputs, and one with no default must be
 * given. Yam's window has no way to give one yet (an inputs form is later).
 * Run refused with the service's API words ("Every story's signature is in GET
 * /project"); Bind targets failed with the runtime's CLI advice ("Pass it with
 * --input, or give it a default in the signature"), and Record added "Check
 * that the application is running…", which had nothing to do with it. Now
 * each says, in one sentence a person can act on, which story needs which
 * inputs, that the window cannot give them yet, and the command that can.
 */
import type { ProjectResponse } from "../shapes.js";

/** One story's inputs that have no default: what must be given for it to run. */
export interface NeededInputs {
  readonly story: string;
  readonly names: readonly string[];
}

/** The inputs each story of a file needs and has no default for, in the file's order: none for a story that needs none. */
export function neededInputs(stories: ProjectResponse["stories"], file: string): NeededInputs[] {
  const out: NeededInputs[] = [];
  for (const story of stories ?? []) {
    if (story.file !== file || story.name === undefined || story.name === "") continue;
    const names = Object.entries(story.signature?.inputs ?? {})
      .filter(([, declared]) => declared === null || typeof declared !== "object" || !("default" in declared))
      .map(([name]) => name);
    if (names.length > 0) out.push({ story: story.name, names });
  }
  return out;
}

/** What the sentence's command does: run the file or one story, or bind the file's targets. */
export interface InputsCommand {
  readonly verb: "run" | "record";
  /** The flow file, project-relative, as `yam run --flow` and `yam record --flow` take it. */
  readonly file?: string;
  /** One story, for `yam run --story`, where the run is of one story. */
  readonly story?: string;
}

const quoted = (name: string): string => `“${name}”`;
const listed = (names: readonly string[]): string => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** A word a shell keeps whole: a story name with a space in it is quoted. */
const shellWord = (word: string): string => (/^[\w./@:-]+$/.test(word) ? word : `"${word.replace(/(["\\$`])/g, "\\$1")}"`);

/**
 * The sentence: who needs what, that Yam's window cannot give it yet, and the
 * command that can, with an `--input` for each.
 *
 * “Sign in” needs inputs that Yam's window cannot give yet: username, password.
 * Run it from the command line, with --input for each: yam run --flow
 * flows/login.flow --input username=… --input password=…
 */
export function inputsSentence(needs: readonly NeededInputs[], command: InputsCommand): string {
  const names = [...new Set(needs.flatMap((one) => one.names))];
  const stories = [...new Set(needs.map((one) => one.story))];
  const one = names.length === 1;
  const who = stories.length === 0 ? "This flow" : listed(stories.map(quoted));
  const need = `${who} ${stories.length > 1 ? "need" : "needs"} ${one ? "an input" : "inputs"} that Yam's window cannot give yet: ${names.join(", ")}.`;
  const what = command.verb === "record" ? `Bind ${stories.length > 1 ? "their" : "its"} targets` : `Run ${stories.length > 1 ? "them" : "it"}`;
  const target = command.story !== undefined ? `--story ${shellWord(command.story)}` : command.file !== undefined ? `--flow ${shellWord(command.file)}` : stories.length === 1 ? `--story ${shellWord(stories[0]!)}` : "";
  const line = ["yam", command.verb, target, ...names.map((name) => `--input ${name}=…`)].filter((word) => word !== "").join(" ");
  return `${need} ${what} from the command line, with --input${one ? "" : " for each"}: ${line}`;
}

/** The inputs a refused run names (`POST /run`'s 400 `missing-inputs`), or nothing for any other failure. */
export function missingInputsOf(cause: unknown): NeededInputs[] | undefined {
  const error = cause as { status?: unknown; body?: unknown; code?: unknown } | null;
  if (error === null || typeof error !== "object") return undefined;
  let body: unknown = error.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      return undefined;
    }
  }
  const said = body as { error?: unknown; missing?: unknown } | null;
  if (said === null || typeof said !== "object" || said.error !== "missing-inputs" || !Array.isArray(said.missing)) return undefined;
  const byStory = new Map<string, string[]>();
  for (const one of said.missing as Array<{ story?: unknown; name?: unknown }>) {
    if (typeof one?.story !== "string" || typeof one.name !== "string") continue;
    byStory.set(one.story, [...(byStory.get(one.story) ?? []), one.name]);
  }
  return byStory.size === 0 ? undefined : [...byStory].map(([story, names]) => ({ story, names }));
}

/** The runtime's words for a story run without an input it needs (`scope.ts`): the story and the input, or nothing. */
const RUNTIME_MISSING = /^"([^"]+)" needs an input "([^"]+)" and none was supplied\./;

/** The input a failed session's message says was not given, or nothing for any other message. */
export function missingInputOfMessage(message: string): NeededInputs | undefined {
  const found = RUNTIME_MISSING.exec(message.trim());
  return found === null ? undefined : { story: found[1]!, names: [found[2]!] };
}
