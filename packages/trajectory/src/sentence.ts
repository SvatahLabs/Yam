/**
 * A surface call, as a sentence (T5.5, REQ-BEH-4, LLD §13.4).
 *
 * "Map `act` kinds to IR actions; the intent becomes the sentence after
 * normalisation through the synonym vocabulary; targets get element ids from
 * `describe`."
 *
 * ## What the intent is for, and what it is not
 *
 * The intent is what the agent *said*: "go to the sign-in page". The call is
 * what it *did*: `act("click", <the Sign in link>)`. Those are not the same
 * claim, and only the second is a fact about the application. So the sentence is
 * built from the call — the verb from the action, the noun phrase from
 * `describe` — and the intent is kept verbatim as a comment above the step.
 *
 * Taking the intent as the sentence directly is the reading that fails: "go to
 * the sign-in page" normalises to `Go to "the sign-in page"`, which compiles to
 * a *navigation to a URL that does not exist*, from a call that was a click.
 * A proposal that plausible and that wrong is worse than one that says `//
 * review:`. What the vocabulary normalisation is for is the *verb*: the sentence
 * uses the canonical word for the action the call performed — `Click`, `Type … 
 * into`, `Remember the value of … as` — whichever synonym the agent reached for.
 * That is `sentenceForAct` and its two siblings below.
 *
 * ## The noun phrase
 *
 * From `describe`, in this order: the accessible name and the role
 * ("the Sign in link"), then the name alone, then a test id, then the tag and
 * the index. The first is what a person would write, and the rest are the
 * honest fallbacks for an element that has nothing to be called.
 */
import { REDACTED_VALUE, pageChordOf, type ElementDescription } from "@svatah/yam-schema";
import type { TrajectoryLine } from "./capture.js";

/** A step drafted from one or more calls. */
export interface DraftStep {
  /** The sentence, when one could be built. */
  readonly sentence?: string;
  /** The agent's own words, kept above the step. */
  readonly intent: string;
  /** Why no sentence could be built, for the `// review:` comment. */
  readonly why?: string;
  /** The element the step addresses, when it addresses one. */
  readonly element?: { readonly phrase: string; readonly describe: ElementDescription };
  /** The line numbers of the trajectory this came from, for the notes. */
  readonly seq: readonly number[];
  /** The URL the calls were made on, for the binding's context pattern. */
  readonly url?: string;
  /** The page's structural hash at the time, for the binding's context. */
  readonly snapshotHash?: string;
  /** The `secret` input a withheld value became, which the story must declare. */
  readonly secretInput?: string;
  /**
   * A step of its own, never folded into the one before (CC-21). One `input`
   * call is up to fifty events under one intent, or none: grouping them by
   * intent would keep the last and drop a click on a button for the click
   * on a canvas after it.
   */
  readonly alone?: boolean;
  /**
   * Where a binding for the element applies, when it is not a web page: a
   * display session's application (CC-21). Absent: the URL's path, on the web.
   */
  readonly context?: { readonly platform: "desktop"; readonly pattern: string; readonly page: string };
}

/**
 * The role words that read naturally after a noun phrase.
 *
 * "the Sign in link" and "the username field" are what a person writes;
 * "the Sign in generic" is not, so a role that has no word here contributes
 * nothing and the name stands alone.
 */
const ROLE_NOUN: Record<string, string> = {
  link: "link",
  button: "button",
  textbox: "field",
  searchbox: "field",
  combobox: "select",
  listbox: "select",
  checkbox: "checkbox",
  radio: "radio",
  tab: "tab",
  menuitem: "menu item",
  option: "option",
  heading: "heading",
  img: "image",
  table: "table",
  dialog: "dialog",
  alert: "alert",
  link_button: "button",
};

/** `the Sign in link`, `the username field`, `the booking-result element`. */
export function phraseFor(describe: ElementDescription): string {
  const noun = ROLE_NOUN[describe.role];
  const name = (describe.name ?? "").trim();

  if (name !== "") {
    return noun === undefined ? `the ${name}` : `the ${name} ${noun}`;
  }

  const testId =
    describe.attrs["data-testid"] ?? describe.attrs["data-test"] ?? describe.attrs["data-qa"];
  if (testId !== undefined && testId !== "") {
    return `the ${testId.replace(/[-_]+/g, " ")} ${noun ?? "element"}`;
  }

  const text = describe.text.trim().split(/\s+/).slice(0, 5).join(" ");
  if (text !== "") return noun === undefined ? `the ${text}` : `the ${text} ${noun}`;

  // Nothing to call it by. The index keeps two of them apart, and the reviewer
  // is going to rename it anyway — which is what a proposal is for.
  return `the ${describe.tag} ${describe.index + 1}`;
}

/** A capture name for a `read`: `usernameFieldValue`, from the phrase and kind. */
export function captureNameFor(phrase: string, kind: string): string {
  const words = phrase
    .replace(/^the\s+/i, "")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "");
  const camel = words
    .map((word, index) =>
      index === 0
        ? word.toLowerCase()
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join("");
  const suffix = kind === "text" ? "Text" : kind.charAt(0).toUpperCase() + kind.slice(1);
  return camel === "" ? `captured${suffix}` : `${camel}${suffix}`;
}

/**
 * The input a withheld secret becomes: `the Password field` → `passwordField`.
 *
 * From the phrase, so the same field typed into twice is one input, and a
 * reviewer reads which value the run will ask for.
 */
export function secretInputNameFor(phrase: string): string {
  const name = captureNameFor(phrase, "text").replace(/Text$/, "");
  return name === "captured" || !/^[A-Za-z]/.test(name) ? "secret" : name;
}

/** The literal, quoted and escaped, as the grammar wants it. */
function quoted(value: unknown): string {
  return `"${String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * The canonical sentence for one action (LLD §13.4's "map `act` kinds to IR
 * actions", read backwards).
 *
 * One template per action, using the vocabulary's canonical verb rather than
 * whichever synonym the intent happened to use — which is the normalisation the
 * spec asks for, applied where it is meaningful.
 *
 * An action with no template returns `undefined` and its step becomes a
 * `// review:` comment. That is not a gap to be filled in later: `evaluate` and
 * `screenshot` have sentences and no useful *intent-driven* form, and an action
 * a proposal cannot phrase is one a person should write themselves.
 */
export function sentenceForAct(
  action: string,
  args: Record<string, unknown>,
  phrase: string | undefined,
): string | undefined {
  const at = phrase ?? "";
  switch (action) {
    case "click":
      return phrase === undefined ? undefined : `Click ${at}`;
    case "doubleClick":
      return phrase === undefined ? undefined : `Double-click ${at}`;
    case "rightClick":
      return phrase === undefined ? undefined : `Right-click ${at}`;
    case "hover":
      return phrase === undefined ? undefined : `Hover over ${at}`;
    case "type":
      if (phrase === undefined) return undefined;
      /*
       * A withheld value is not typed as the placeholder (SF-15): the story asks
       * for it as a `secret` input, and the proposal never held it.
       */
      return args["value"] === REDACTED_VALUE
        ? `Type {input.${secretInputNameFor(phrase)}} into ${at}`
        : `Type ${quoted(args["value"])} into ${at}`;
    case "clear":
      return phrase === undefined ? undefined : `Clear ${at}`;
    case "submit":
      return phrase === undefined ? undefined : `Submit ${at}`;
    case "selectOption":
      return phrase === undefined ? undefined : `Select ${quoted(args["value"])} in ${at}`;
    case "setChecked":
      return phrase === undefined
        ? undefined
        : `${args["checked"] === false ? "Uncheck" : "Check"} ${at}`;
    case "scrollIntoView":
      return phrase === undefined ? undefined : `Scroll ${at} into view`;
    case "scrollToTop":
      return "Scroll to the top of the page";
    case "scrollToBottom":
      return "Scroll to the bottom of the page";
    case "press":
      // The grammar's pattern 11 (docs/flow-language.md): `Press "Enter"`, `Press "Tab" in the username field`.
      return phrase === undefined ? `Press ${quoted(args["key"])}` : `Press ${quoted(args["key"])} in ${at}`;
    case "navigate":
      return args["url"] === undefined ? undefined : `Open ${quoted(args["url"])}`;
    case "back":
      return "Go back";
    case "forward":
      return "Go forward";
    case "refresh":
      return "Refresh the page";
    case "sleep":
      return args["ms"] === undefined
        ? undefined
        : `Wait ${Math.round(Number(args["ms"]) / 1000)} seconds`;
    default:
      return undefined;
  }
}

/** `Remember the value of the username field as usernameFieldValue`. */
export function sentenceForRead(
  kind: string,
  phrase: string | undefined,
  name: string,
): string | undefined {
  if (kind === "url") return undefined;
  if (kind === "title") return undefined;
  if (phrase === undefined) return undefined;
  const noun = kind === "value" ? "value" : kind === "attribute" ? undefined : "text";
  return noun === undefined ? undefined : `Remember the ${noun} of ${phrase} as ${name}`;
}

/** `The sign in button should be visible`, and the page and URL forms. */
export function sentenceForCheck(
  predicate: Record<string, unknown>,
  subject: string,
  phrase: string | undefined,
): string | undefined {
  const kind = String(predicate["kind"] ?? "");
  const negate = predicate["negate"] === true;
  const value = (predicate["value"] as { value?: unknown } | undefined)?.value ?? predicate["value"];

  const STATES = new Set([
    "visible",
    "hidden",
    "enabled",
    "disabled",
    "checked",
    "unchecked",
    "selected",
    "present",
    "absent",
  ]);

  if (subject === "page") {
    if (kind === "title") return `The page title should be ${quoted(value)}`;
    if (kind === "titleContains") return `The page title should contain ${quoted(value)}`;
    if (kind === "url") return `The URL should be ${quoted(value)}`;
    if (kind === "urlContains") return `The URL should contain ${quoted(value)}`;
    return undefined;
  }

  if (phrase === undefined) return undefined;
  const should = negate ? "should not be" : "should be";
  if (STATES.has(kind)) return `${capitalise(phrase)} ${should} ${kind}`;
  if (kind === "text") return `${capitalise(phrase)} should say ${quoted(value)}`;
  if (kind === "textContains") return `${capitalise(phrase)} should contain ${quoted(value)}`;
  if (kind === "value") return `${capitalise(phrase)} should have the value ${quoted(value)}`;
  return undefined;
}

/** `the sign in button` → `The sign in button`, so a sentence starts as one. */
function capitalise(phrase: string): string {
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

/**
 * Turn one trajectory line into a drafted step.
 *
 * `snapshot` calls are not steps. An agent taking a snapshot is *looking*, and a
 * replay does not need to be told to look — the resolver takes whatever
 * snapshots it needs. Recording them as steps would put a `screenshot` in the
 * flow for every glance the agent took.
 */
/** What a call with no intent is called while it waits for a person (SF-12). */
export const NO_INTENT = "(no intent recorded)";

export function draftFor(line: TrajectoryLine): DraftStep | undefined {
  if (line.call === "snapshot") return undefined;

  const base = {
    /*
     * A call nobody narrated still becomes a step, labelled rather than
     * dropped (Draft 2.25, SF-12). Direct control does not owe the compiler a
     * sentence; what it owes a person is an honest line saying so, which
     * `compile` turns into a `// review:` comment.
     */
    intent: line.intent ?? NO_INTENT,
    seq: [line.seq],
    ...(line.url === undefined ? {} : { url: line.url }),
    ...(line.snapshotHash === undefined ? {} : { snapshotHash: line.snapshotHash }),
    ...(line.describe === undefined
      ? {}
      : { element: { phrase: phraseFor(line.describe), describe: line.describe } }),
  } as const;

  if (line.call === "input") return draftForInput(line, base);

  /*
   * A call that threw is a step nobody should replay. It is kept as a comment
   * with the error, because a trajectory records what happened (LLD §13.4) and
   * the thing that went wrong is often the interesting part of an exploration.
   */
  if (line.error !== undefined) {
    return { ...base, why: `the call failed: ${line.error}` };
  }

  const args = (line.args ?? {}) as Record<string, unknown>;
  const phrase = base.element?.phrase;

  /*
   * A withheld value the step cannot ask for as an input (SF-15).
   *
   * The whole typed value becomes `{input.<name>}` below. Anything else that
   * carries the placeholder — a secret inside a longer value, a URL with a token
   * in it, the value a check compared a password field against — would compile
   * to a step that types or expects the placeholder itself, so it is left for a
   * person to write.
   */
  const secretTyped =
    line.call === "act" &&
    args["action"] === "type" &&
    ((args["args"] ?? {}) as Record<string, unknown>)["value"] === REDACTED_VALUE;
  if (!secretTyped && JSON.stringify(args).includes(REDACTED_VALUE)) {
    return {
      ...base,
      why: "part of this step was withheld as a secret; write it with a `secret` input",
    };
  }

  if (line.call === "act") {
    const action = String(args["action"] ?? "");
    const actArgs = (args["args"] ?? {}) as Record<string, unknown>;
    const sentence = sentenceForAct(action, actArgs, phrase);
    if (sentence === undefined) return { ...base, why: `no sentence pattern for act("${action}")` };
    return action === "type" && actArgs["value"] === REDACTED_VALUE && phrase !== undefined
      ? { ...base, sentence, secretInput: secretInputNameFor(phrase) }
      : { ...base, sentence };
  }

  if (line.call === "read") {
    const kind = String(args["kind"] ?? "text");
    const name = captureNameFor(phrase ?? "captured", kind);
    const sentence = sentenceForRead(kind, phrase, name);
    return sentence === undefined
      ? { ...base, why: `no sentence pattern for read("${kind}")` }
      : { ...base, sentence };
  }

  const predicate = (args["predicate"] ?? {}) as Record<string, unknown>;
  const sentence = sentenceForCheck(predicate, String(args["subject"] ?? "ref"), phrase);
  return sentence === undefined
    ? { ...base, why: `no sentence pattern for check(${String(predicate["kind"] ?? "?")})` }
    : { ...base, sentence };
}

/** What a pixel action is called in the line a person writes in its place. */
const INPUT_WORDS: Readonly<Record<string, string>> = {
  click: "a click",
  down: "a button pressed",
  up: "a button released",
  move: "a pointer move",
  drag: "a drag",
  scroll: "a scroll",
  type: "typing",
  key: "a key",
  keyDown: "a key pressed",
  keyUp: "a key released",
  hold: "a key held",
  wait: "a wait",
};

/** What a pixel action on an element is, as `act` would have done it. */
function actionOfPointer(args: Record<string, unknown>): string | undefined {
  const type = args["type"];
  const button = args["button"] ?? "left";
  const count = args["count"] ?? 1;
  const modifiers = args["modifiers"];
  // A click with keys held is a different gesture, and no sentence says it yet.
  if (Array.isArray(modifiers) && modifiers.length > 0) return undefined;
  if (type === "move") return "hover";
  if (type !== "click") return undefined;
  if (button === "right" && count === 1) return "rightClick";
  if (button !== "left") return undefined;
  return count === 1 ? "click" : count === 2 ? "doubleClick" : undefined;
}

/**
 * The element hit-testing found, as a description a binding is made from
 * (CC-21). From its role, name and description alone: no box — the broker
 * kept no point, and an element's geometry would be a coordinate by another
 * name (CC-13) — so the fingerprint's box is empty, and the binding is
 * `verified: false` like every proposal's until a run confirms it.
 */
function describeHit(element: { role: string; name?: string; description?: string }): ElementDescription {
  return {
    ref: "hit-test",
    role: element.role,
    ...(element.name === undefined ? {} : { name: element.name }),
    tag: element.role,
    attrs: element.description === undefined || element.description === "" ? {} : { description: element.description },
    text: element.name ?? "",
    neighbours: { before: [], after: [] },
    rolePath: [element.role],
    box: [0, 0, 0, 0],
    index: 0,
    states: [],
  };
}

function hitElementOf(value: unknown): { role: string; name?: string; description?: string } | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { role, name, description } = value as Record<string, unknown>;
  if (typeof role !== "string" || role === "") return undefined;
  return {
    role,
    ...(typeof name === "string" && name !== "" ? { name } : {}),
    ...(typeof description === "string" ? { description } : {}),
  };
}

/**
 * An event on a display session, as a step (computer-control CC-13, CC-21,
 * design §15).
 *
 * The broker records what the event was and never where it was: no point
 * reaches a trajectory, and a flow never replays one. So a pointer event on
 * an element hit-testing found is re-grounded the way `act` is — the sentence
 * for that element's role and name ("Click the Save button") and a binding
 * built from its description, unverified — and one on a region nothing
 * labels is an unbound line, a `// review:` comment saying it was a pixel
 * action on an unlabelled region, for a person to write by what it was for.
 * A named key or a shortcut becomes the sentence `act`'s `press` makes;
 * typed text and the keys that type characters, which the broker withholds,
 * and everything else, a line to write.
 */
function draftForInput(
  line: TrajectoryLine,
  base: Omit<DraftStep, "sentence" | "why">,
): DraftStep | undefined {
  const args = (line.args ?? {}) as Record<string, unknown>;
  const type = String(args["type"] ?? "");
  const what = INPUT_WORDS[type] ?? "an input event";
  const application = typeof args["application"] === "string" && args["application"] !== "" ? args["application"] : undefined;
  const where = application === undefined ? "" : ` in ${application}`;
  const element = hitElementOf(args["element"]);
  const describe = element === undefined ? undefined : describeHit(element);
  const phrase = describe === undefined ? undefined : phraseFor(describe);
  // An event in a page has its URL and no application: its binding is the web's, by the URL's path, as `act`'s is.
  const inPage = application === undefined && line.url !== undefined;
  const step: Omit<DraftStep, "sentence" | "why"> = {
    ...base,
    alone: true,
    ...(describe === undefined || phrase === undefined
      ? {}
      : {
          element: { phrase, describe },
          ...(inPage
            ? {}
            : {
                context: {
                  platform: "desktop",
                  pattern: application ?? "*",
                  page: application === undefined ? "screen" : application.replace(/[^A-Za-z0-9]+/g, " ").trim() || "screen",
                },
              }),
        }),
  };
  if (line.error !== undefined) return { ...step, why: `${what}${where} that failed: ${line.error}` };

  if (type === "wait") {
    // A pause between events is pacing; a wait of a second or more is a step.
    const ms = Number(args["durationMs"] ?? 0);
    return ms < 1000 ? undefined : { ...step, sentence: sentenceForAct("sleep", { ms }, undefined)! };
  }
  if (type === "key") {
    const keys = args["keys"];
    /*
     * A key that types a character is withheld as typed text is, declared
     * secret or not (PA-13): nothing says what it went into, and a secret
     * pressed key by key would be in the flow in order.
     */
    if (keys === REDACTED_VALUE || typeof keys !== "string") {
      return { ...step, why: `a key that types a character${where} was withheld, as typed text is; write it with an input, a \`secret\` one for a password` };
    }
    /*
     * One Press step says one key or shortcut. A run of them in one event —
     * `ctrl+a Delete`, or a key repeated — would be one literal the replaying
     * adapter cannot press, so it is a line to write, a step for each.
     */
    const repeat = Number(args["repeat"] ?? 1);
    if (keys.trim().includes(" ") || repeat > 1) {
      const said = repeat > 1 ? `${quoted(keys)} pressed ${String(repeat)} times` : `keys ${quoted(keys)}`;
      return { ...step, why: `${said}${where}: one Press step says one key or shortcut; write a Press step for each` };
    }
    if (!inPage) return { ...step, sentence: sentenceForAct("press", { key: keys.trim() }, undefined)! };
    /*
     * A key pressed in a page was written by the name the agent sent, an X
     * keysym or an alias (`Return`, `BackSpace`, `ctrl+s`), which a web
     * replay's keyboard does not know (W3B-64). It is written by the name a
     * page's keyboard presses for it, as the viewport pressed it; a key a
     * page's keyboard has not (`F13`, a media key) is a line to write, not a
     * step its replay would refuse.
     */
    const pageKey = pageChordOf(keys);
    if (pageKey === undefined) {
      return { ...step, why: `the key ${quoted(keys.trim())}: a page's keyboard has no such key, so a web replay could not press it; write this step by what it was for` };
    }
    return { ...step, sentence: sentenceForAct("press", { key: pageKey }, undefined)! };
  }
  if (type === "type") {
    return { ...step, why: `typing${where}: what was typed was withheld (SF-15) and nothing says what it went into; write it with an input` };
  }
  if (!["click", "move", "down", "up", "drag", "scroll"].includes(type)) {
    return { ...step, why: `${what}${where}: no sentence says this by element; write this step by what it was for` };
  }
  if (phrase === undefined) {
    return {
      ...base,
      alone: true,
      why: `a pixel action on an unlabelled region${where} (${what}): nothing named what was there, so there is no binding; write this step by what it was for`,
    };
  }
  const action = actionOfPointer(args);
  const sentence = action === undefined ? undefined : sentenceForAct(action, {}, phrase);
  return sentence === undefined
    ? { ...step, why: `${what} on ${phrase}: no sentence says this gesture yet; write this step by what it was for` }
    : { ...step, sentence };
}
