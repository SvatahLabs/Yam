# Yam — Low-Level Design

Status: Draft 2.25 · Date: 2026-09-07
Companion documents: [requirements.md](requirements.md) · [hld.md](hld.md) · [tasks.md](tasks.md) · [surface-first spec](surface-first/README.md)

Section numbers are referenced from tasks as `LLD §n`. Types are TypeScript with Zod in mind; JSON Schemas in `packages/schema` are generated from them. Draft 2 restructures Draft 1 around the three layers; §17 lists the changes.

---

## 1. Workspace and build

- pnpm workspace, TypeScript 5.x, ESM, Node 22 LTS, strict mode, `tsup` builds, `vitest` unit tests, Playwright Test for adapter and host tests.
- Import boundaries enforced by eslint `import/no-restricted-paths`:
  - `runtime`, `bindings`, `healer` (relocalize path), `adapter-*`, `surface`, `playwright-test`, `workflow`, `tool` must not import `gateway`, `recorder`, `compiler`, or `trajectory`.
  - `bindings`, `healer`, `playwright-test`, `bindings-cli` must not import `spec`, `steps`, `compiler`, or `runtime` (module (a) independence, REQ-PKG-1); `cli` may depend on `bindings-cli` and mounts its commands under `yam`.
  - Nothing above `surface` may import an `adapter-*` package directly except `cli` (registration) and `playwright-test` (Playwright adapter only).
  - The lint must resolve TypeScript sources for relative imports (an `eslint-import-resolver-typescript` or equivalent) and must also cover dynamic `import()` expressions; and a repository test must assert that no package's `package.json` declares a forbidden package under `dependencies`, `devDependencies`, `peerDependencies`, or `optionalDependencies`. With pnpm's strict isolation, the dependency-graph test is the guard that holds at run time; the lint is the guard that names the rule.
- Every package exports from `src/index.ts`. One version for all packages; `schemaVersion` is separate and bumped on any contract change.

Dependency graph (arrows = depends on):

```
schema ◄── surface ◄── adapter-playwright | adapter-http | adapter-bidi | adapter-appium | adapter-uia | adapter-ax
bindings ─► surface, schema
healer ─► bindings, surface, schema, [runtime via the Replayer plugin, gateway via the Regrounder plugin, see §10]
runtime ─► bindings, surface, schema
playwright-test ─► bindings, adapter-playwright, healer, surface, schema        (module (a); never runtime)
bindings-cli ─► bindings, healer, conformance, adapter-playwright, surface, schema   (module (a))
host-playwright ─► runtime, playwright-test, adapter-playwright, schema           (module (b))
spec ─► schema ; steps ─► schema, surface ; compiler ─► spec, steps, schema, [gateway]
gateway ─► schema ; recorder ─► gateway, bindings, runtime, surface, schema
workflow ─► runtime ; tool ─► workflow, schema ; trajectory ─► compiler, recorder
cli ─► everything ; conformance ─► surface, runtime, schema ; migrate ─► spec, bindings
```

---

## 2. Agent surface (package `surface`)

### 2.1 Interface

```ts
interface AgentSurface {
  readonly kind: "web" | "mobile" | "desktop" | "http" | "process";   // `process` is a terminal (T22, SF-22)
  capabilities(): Capabilities;                       // which optional features exist
  open(session: SessionInit): Promise<void>;          // storageState | appPath | processName | baseUrl
  close(): Promise<void>;

  snapshot(opts?: { root?: Ref; maxNodes?: number; interactiveOnly?: boolean }): Promise<Snapshot>;
  act(action: SurfaceAction, ref?: Ref, args?: ActArgs, ref2?: Ref): Promise<ActResult>;
  read(kind: "text" | "value" | "attribute" | "title" | "url" | "result", ref?: Ref, name?: string): Promise<unknown>;
  check(predicate: Predicate, subject: "ref" | "page" | "dialog", ref?: Ref): Promise<CheckResult>;

  locate(c: Candidate): Promise<Ref[]>;               // candidate → refs (0, 1, or many); used by resolver
  describe(ref: Ref): Promise<ElementDescription>;    // for synthesis and fingerprint
  screenshot(path: string, mask?: Ref[]): Promise<void>;
  state(): Promise<SessionState>;                     // url/window/frame/dialog; restorable subset for checkpoints
  restore(state: SessionState): Promise<void>;
  trace?(start: boolean, path?: string): Promise<void>;
  request?(req: ApiRequest, opts: { withSessionCookies: boolean }): Promise<ApiResponse>;  // http-capable adapters
  pick?(phrase: string, opts?: { id?: string; timeoutMs?: number; signal?: AbortSignal }): Promise<Ref | undefined>;  // Draft 2.21: highlight the phrase, wait for a person's click, return the element; undefined on Escape, timeout or abort
}
```

### 2.2 Snapshot shape (normalised across adapters)

```ts
interface Snapshot { ref: Ref; nodes: SnapshotNode[]; text: string; tokensEstimate: number; hash: string; }
interface SnapshotNode {
  ref: Ref;                     // stable within the snapshot; adapters map to native handles
  role: string;                 // ARIA role vocabulary; adapters map UIA ControlType / AX role / Appium class onto it
  name?: string; value?: string; description?: string;
  states: Array<"disabled" | "checked" | "unchecked" | "selected" | "expanded" | "collapsed" | "focused" | "required" | "hidden" | "readonly">;
  box?: [number, number, number, number];
  depth: number; parent?: Ref;
  native?: Record<string, string>;   // adapter-specific extras (automationId, resource-id, testid), never used above surface except by synthesis
}
type Ref = string;               // "r12" style; opaque above the surface
```

`text` is the YAML-like rendering used in prompts (same layout as Playwright's ARIA snapshot with `[ref=…]` annotations). `hash` is the structural hash defined in §6.2.

### 2.3 Surface actions and predicates

`SurfaceAction` is the IR `Action` set minus `api`, `custom`, and `expect` (those are executor concerns). `Predicate` is the IR predicate set (§3.2). Adapters throw typed errors: `LocateError`, `ActionabilityError`, `TimeoutError`, `DialogError`, `NavigationError`, `ScriptError`, `SessionError`; the executor maps them to failure classes (§8.4).

### 2.4 Registry and capabilities

`registerAdapter(name, factory)`; `createSurface(config)` picks by `config.adapter` (`playwright|bidi|appium|uia|ax|http` and, from Draft 2.16, `process`. `Capabilities` lists optional features: `dialogs`, `frames`, `windows`, `upload`, `drag`, `trace`, `webmcp`, `screenshot`, `restore`, and from Draft 2.21 `pick` — the adapter can put an overlay over the application and take a person's click as an element. The Playwright adapter has it; the others answer `false` until they do. The executor refuses a plan whose actions need a missing capability at start, not mid-run.

- The DOM walker is one package (Draft 2.30). `@svatah/yam-page-script` holds `walkDocument`, `describeElement`, `locateInPage` and `actionabilityOf` — each serialised to its source and evaluated in the page. `adapter-bidi` evaluates them through `script.callFunction`; `adapter-appium` through `executeScript` when the session is in a webview context, where `getPageSource()` answers with HTML and the native page-source walker cannot read it. `adapter-playwright` does not: it snapshots through Playwright's own ARIA snapshot, which is the independence REQ-ADP-4 measures.

- `windowChrome` (Draft 2.29). Whether the snapshot carries the window's own close, minimise and zoom controls. `ax` publishes them as subroles of the window and `uia` as the window element's `WindowPattern`; `atspi` answers `false`, because on Linux the decorations belong to the window manager's process and are in no application's tree, and a bare `Xvfb` has no window manager to own them. Every non-desktop adapter answers `false`: a page has no window chrome. §16's desktop conformance asks for the three controls only of an adapter that says it has them — the check exists so a tree read cannot silently shrink to the application's content, and on a platform that never publishes them it would be asking the adapter to invent one.

- The `process` kind (Draft 2.16). A fifth surface kind beside `web`, `desktop`, `mobile`, and `http`: a session is a spawned command in a pseudo-terminal, or an attached one. `snapshot()` is the terminal screen as rows (`t<n>` references, each row an element with its text), plus the process state (running, exit code) and, under a configured root, the files the session may read (`f<path>` references). `act`: `type` and `press` send keystrokes to the terminal, `run` starts a command, `signal` sends one. `read`: `screen`, `stdout`, `stderr`, `exit`, `file`. `check`: text and pattern predicates over the screen and the streams, `exitCode`, `exists` and `contains` over a file. Capabilities: `pty`, `files`, `signals`. The adapter (`adapter-process`) uses a pseudo-terminal library under a permissive licence and falls back to a plain pipe for a command that needs no terminal, saying which in `capabilities()`. It never reads outside its root and never prints a secret it was handed as an input.

### 2.5 Surface message schemas

`surface.snapshot.schema.json`, `surface.act.schema.json`, `surface.check.schema.json` are generated so foreign adapters and the MCP raw-surface tools share one wire shape (REQ-SURF-1).

---

## 3. Schemas (package `schema`)

### 3.1 Value references

```ts
type ValueRef =
  | { kind: "literal"; value: string }
  | { kind: "var"; story?: string; name: string }
  | { kind: "data"; path: string; secret?: boolean }
  | { kind: "input"; name: string }
  | { kind: "template"; parts: ValueRef[] };
```

### 3.2 Step IR

```ts
type Action =
  | "navigate" | "back" | "forward" | "refresh"
  | "click" | "doubleClick" | "rightClick" | "hover" | "hoverAndClick" | "pressAndHold" | "release" | "dragTo"
  | "type" | "clear" | "press" | "keyDown" | "keyUp" | "submit" | "upload"
  | "selectOption" | "deselectOption" | "deselectAll" | "setChecked"
  | "scrollIntoView" | "scrollToTop" | "scrollToBottom"
  | "sleep" | "waitFor"
  | "switchWindow" | "closeOtherWindows" | "switchFrame"
  | "dialog"
  | "read" | "expect" | "evaluate" | "screenshot"
  | "api" | "custom" | "invoke";            // invoke = call another story as a function (workflow behavior)

interface TargetRef { ref: string; phrase: string; status: "bound" | "unbound" | "ambiguous"; scope?: "page" | "dialog" | "frame" | "desktop" | "window"; }

type Predicate =
  | { kind: "visible" | "hidden" | "enabled" | "disabled" | "checked" | "unchecked" | "selected" | "present" | "absent" | "multiSelect"; negate?: boolean }
  | { kind: "text" | "textContains" | "value" | "title" | "titleContains" | "url" | "urlContains" | "tag"; value: ValueRef; negate?: boolean }
  | { kind: "attribute" | "css"; name: string; value: ValueRef; negate?: boolean }
  | { kind: "location" | "size" | "box"; numbers: number[] }
  | { kind: "expr"; left: ValueRef; op: "eq" | "ne" | "gt" | "lt" | "matches"; right: ValueRef };   // for guards over scope values

interface Step {
  id: string; storyName: string; line: number; text: string;
  action: Action;
  target?: TargetRef; target2?: TargetRef;
  args?: Record<string, ValueRef | number | string | boolean>;
                                             // Draft 2.8: `dialog` args are `{ action: "accept" | "dismiss"; text?: ValueRef }` and every adapter reads `action`;
                                             // an adapter that defaults a missing `action` to accept is a defect. Pattern 21's four forms each have a golden entry and a run against the sample dialogs page.
                                             // Draft 2.9: a `dialog` step ARMS the answer for the next dialog the page opens; it is written before the step that opens one. `docs/flow-language.md` pattern 21 says so
                                             // with examples in that order. Lint: `W_DIALOG_UNARMED` when a step that can open a dialog (click, press, submit, navigate) follows a story's first
                                             // dialog-producing step with no `dialog` step before it in that story, and `W_DIALOG_NEVER_OPENED` when a `dialog` step is the last step or no later step can open one.
                                             // Executor: a dialog answered with no armed policy writes an audit line `kind:"dialog", armed:false, answer:"accept"` so the default is never silent.
  guard?: { subject: "target" | "page" | "dialog" | "scope"; predicate: Predicate; mode: "onlyIf" | "unless";
            target?: TargetRef };          // Draft 2.7: a `target` guard about another element; the recorder grounds it and the resolver resolves it before evaluation. A `target` guard with no element anywhere is E_GUARD_NO_TARGET.
  expect?: { subject: "target" | "page" | "dialog" | "scope"; predicate: Predicate };
                                             // Draft 2.17: subject also `set` with `set: { quantifier: "every" | "none" | "exactlyOne" | "unique"; noun: string }`, the scope being the step's target; a set excludes window chrome and a select's own options; an empty set fails; `absent` and `hidden` take a resolver failure as their answer.
  capture?: { name: string; from: "text" | "value" | "attribute" | "title" | "result" | "response" | "output" | "url"; attribute?: string; jsonPath?: string };
  custom?: { id: string; params: Record<string, ValueRef>; targets?: Record<string, TargetRef> };   // action === "custom"; `target` placeholders land in `targets`, never in `params`
  invoke?: { story: string; inputs: Record<string, ValueRef> };      // action === "invoke"
  sideEffect?: boolean;                                              // set by lint heuristics or declared in custom step
  timeoutMs: number;
  origin: { tier: 0 | 1 | 2 | 3; rule?: string; confidence: number; provenance?: Provenance };
}

interface Signature { inputs: Record<string, { type: "string" | "number" | "boolean" | "json" | "secret"; default?: unknown; description?: string }>;
                      outputs: Record<string, { type: "string" | "number" | "boolean" | "json"; description?: string }>; }

interface Story { name: string; kind: "story" | "scenario"; file: string; meta: StoryMeta; signature?: Signature; steps: Step[]; }
interface StoryMeta { enabled: boolean; dataProvider?: string; filePath?: string; onFailure: "stop" | "continue" | { compensate: string }; idempotent?: boolean; tags: string[]; }
interface Plan { schemaVersion: string; generatedAt: string; project: string; stories: Story[]; compositions: Record<string,string[]>;
                 runs: Record<string, string[]>; targets: Record<string, { phrases: string[] }>; apis: string[]; customSteps: string[]; hash: string; }
```

### 3.3 Bindings

```ts
interface Candidate {
  by: "role" | "label" | "placeholder" | "testid" | "text" | "altText" | "title" | "css" | "xpath" | "id" | "name"
    | "accessibilityId" | "resourceId"                         // mobile
    | "automationId" | "controlPath"                            // desktop (UIA/AX): controlPath = "Window[name]/Pane[2]/Button[name]"
    | "webmcp"                                                  // { tool: string; paramMap: Record<string,string> }
    | "coords";
  role?: string; name?: string; exact?: boolean; value?: string; attribute?: string; nth?: number;
  tool?: string; paramMap?: Record<string, string>;
  score: number;
}
interface Fingerprint { tag: string; attrs: Record<string,string>; text: string; neighbours: { before: string[]; after: string[] };
                        rolePath: string[]; box: [number,number,number,number]; index: number; }
interface BindingEntry { context: { pattern: string; hash: string; viewport?: [number,number]; platform: "web" | "mobile" | "desktop" };
                         candidates: Candidate[]; fingerprint: Fingerprint; recordedAt: string; provenance: Provenance; verified: boolean;
                         previous?: { fingerprint: Fingerprint; provenance: Provenance }[]; }
interface BindingFile { schemaVersion: string; id: string; phrases: string[]; entries: BindingEntry[]; }
```

### 3.4 Results, audit, checkpoints

```ts
type FailureClass = "locator" | "timeout" | "assertion" | "guard" | "data" | "navigation" | "dialog" | "script" | "infrastructure" | "unknown";
interface StepResult { runId: string; behavior: "test" | "workflow" | "tool"; flow: string; story: string; stepId: string; line: number; text: string;
                       status: "passed" | "failed" | "skipped" | "healed" | "aborted"; startedAt: string; endedAt: string; durationMs: number;
                       matched?: { ref: string; candidateIndex: number; by: Candidate["by"] }; captured?: Record<string, unknown>;
                       failure?: { class: FailureClass; message: string; candidatesTried?: Candidate[]; screenshot?: string; stack?: string; policyApplied?: StoryMeta["onFailure"]; session?: SessionState /* the surface state at failure, so a healer can restore it without a plan */ }; }
interface Summary { runId: string; behavior: string; planHash: string; bindingsHash: string; configHash: string; invoker: Invoker; startedAt: string; endedAt: string;
                    flows: Record<string, { status: "passed" | "failed" | "healed" | "aborted"; passed: number; failed: number; skipped: number; trace?: string }>;
                    outputs?: Record<string, unknown>; totals: { passed: number; failed: number; skipped: number; healed: number; aborted: number }; exitCode: number; }
interface Invoker { kind: "user" | "ci" | "agent"; id: string; via: "cli" | "mcp" | "host" }
interface AuditLine { runId: string; at: string; seq: number; kind: "run" | "story" | "surface" | "input" | "output" | "policy";
                      story?: string; stepId?: string; call?: { method: string; action?: string; ref?: string; args?: unknown /*redacted*/ };
                      outcome?: "ok" | "error"; error?: string; durationMs?: number; detail?: unknown /*redacted*/; }
interface Checkpoint { runId: string; flow: string; story: string; stepId: string; at: string; planHash: string; bindingsHash: string;
                       scope: { data: never /*not stored*/; inputs: Record<string, unknown>; captures: Record<string, Record<string, unknown>> };
                       session: SessionState; }
```

### 3.5 Provenance and config

```ts
interface Provenance { model: string; digest?: string; promptVersion: string; at: string; tokensIn: number; tokensOut: number; cacheRead?: number; costUsd?: number; }
interface Config {
  schemaVersion: string; project: string;
  environment: "test" | "staging" | "production"; allowSideEffects?: boolean;
  adapter: "playwright" | "bidi" | "appium" | "uia" | "ax" | "http";
  app: { baseUrl?: string; storageState?: string; appPath?: string; processName?: string };
  flows: { dir: string; include?: string[]; exclude?: string[] }; steps: { dir: string };
  bindings: { dir: string; testIdAttributes: string[]; ignoreAttributes?: string[]; matchHost?: boolean };   // ignoreAttributes default ["data-yam-eval"]; matchHost false → urlPattern is path-only
  data: { file: string }; api: { dir: string };
  run: { workers: number; browser?: "chromium" | "firefox" | "webkit"; headless: boolean; viewport?: [number,number]; stepTimeoutMs: number; candidateTimeoutMs: number;
         expectTimeoutMs: number;   // T00: how long an expectation is re-asked before it fails; 0 asks once. A guard is never re-asked.
         screenshots: "onFailure" | "always" | "never"; trace: boolean; outputDir: string; checkpoints: boolean; audit: boolean };
  compile: { tier2?: { provider: "ollama" | "llamacpp"; endpoint: string; model: string; digest?: string }; tier3?: { provider: "anthropic"; model: string; promptVersion: string }; confidenceThreshold: number };
  record: { model: string; maxSnapshotTokens: number; visionFallback: boolean };
  heal: { onFail: boolean; relocalizeThreshold: number; margin: number; useModel: boolean };
  tool?: { expose: string[]; requireIdempotent: boolean };
  mobile?: { appium: string; capabilities: Record<string, unknown> };
  prices?: Record<string, { in: number; out: number; cacheRead?: number }>; macros?: Record<string, string>;
}
```

---

## 4. Flow language (package `spec`)

### 4.1 File grammar

```
File     := (Blank | Comment | Block)*
Block    := Header NEWLINE SigLine* (StepLine | GuardLine | Comment)* (Blank | EOF)
Header   := Kind Meta? ':' Name          Kind := 'story' | 'scenario' | 'compose' | 'test' | 'run'
Meta     := '(' KV (',' KV)* ')'         keys: enabled, dataProvider, filePath, continueOnFailure, onFailure, idempotent, tags
SigLine  := ('inputs:' | 'outputs:') (Param (',' Param)*)      Param := Name ':' Type ('=' Default)?
GuardLine:= ('Only if' | 'Unless') Predicate                    applies to the next StepLine
StepLine := ('Only if' Predicate ',' | 'Unless' Predicate ',')? Sentence
Comment  := ('//' | '#') any
```

`onFailure` values: `stop`, `continue`, `compensate:<story name>`. `continueOnFailure=true` is an alias of `onFailure=continue`.

Run-block semantics (Draft 2.4): a `compose:` block's lines are story names; a `test:` or `run:` block's lines are story or composition names. A run block with no lines runs the story or composition of its own name, and when none exists it is `E_TEST_EMPTY`. A flow with no run block runs its `scenario` blocks in file order and its `story` blocks not at all (the legacy `addScenarioEntry` / `addStoryEntry` semantics).

### 4.2 Sentence patterns (Tier 1)

Draft 2.16 additions to the pattern table: `Type` accepts a multi-line value (a quoted string may span lines; each line is typed with Enter between) — Draft 2.15's rule, stated here where the grammar lives. Patterns 34 to 38 belong to the `process` kind: 34 `Run "<command>"` (starts the session's command, or a further one in an open session); 35 `Type "<text>" into the terminal` and `Press <key> in the terminal`; 36 `The terminal should show "<text>"` / `should match /<pattern>/`, with `Wait for the terminal to show "<text>"` as the pattern 19 form; 37 `The command should exit with <code>`; 38 `The file "<path>" should exist` / `should contain "<text>"`, over the session's root. Each has two examples in `docs/flow-language.md` and golden entries.
Draft 2.17 additions: pattern 32 gains `Exactly one <noun> …` and `… should be unique`; pattern 24 gains a two-element form (`The <a> should be to the left of the <b>`, `… on the same row as …`); pattern 22's captures compare (`{a} should equal {b}`); `app.attach.serviceLock` reads the lock file the app writes and exposes `{app.serviceUrl}` and `{app.serviceToken}` so `Wait for the "<name>" API` can address the application's own service. Desktop `textContains` walks the subtree as the web adapter's does.

Patterns 1–26 are unchanged from Draft 1 and listed in `docs/flow-language.md`. Additions:

| # | Pattern | IR |
|---|---|---|
| 27 | `Run the "Story name" story [with a={x}, b="y"] [and remember <output> as name]` | `invoke` |
| 28 | `Only if <predicate>, <sentence>` / `Unless <predicate>, <sentence>` / standalone guard line | `guard` on the step |
| 29 | Scope predicates for guards: `{name} is "x"`, `{name} is not empty`, `{name} is greater than 3`, `{name} matches "regex"` | `expr` predicate |
| 30 | `Use the "tool name" site tool [with a={x}]` | `act` with a `webmcp` candidate preference (P2) |

Assertion aliases (Draft 2.6). The `should` forms of `docs/flow-language.md` patterns 23 and 24 are canonical. The grammar must also accept, for the same predicates and lowering to the same IR: the `Expect <subject> to …` forms of patterns 16–20 (`Expect the sign in button to be visible`, `Expect the page title to contain "…"`, `Expect the URL to contain "…"`) and the `Verify | Check that | Assert that | Ensure | Make sure | Confirm` prefixes of pattern 26 (`Verify the sign in button is visible`), for target, page-title, and URL subjects. Every alias has a golden entry.

### 4.3 Target dictionary and synonym vocabulary

Unchanged from Draft 1 (§2.3, §2.4 there): normalisation rules, element id generation, ambiguity as `W_AMBIGUOUS_TARGET`, `actions.yaml` ported from `ActionSynonyms.java`.

The dictionary's binding entries come from parsed binding files, through the same loader `BindingsStore` uses, never from scanning YAML text (Draft 2.5). A file the store accepts contributes exactly the phrases it declares, whatever their quoting, style, or indentation; a binding file that declares no phrases is a lint warning `W_BINDING_NO_PHRASES`.

---

## 5. Custom typed steps (package `steps`, Tier 0)

```ts
import { defineStep, t } from "@svatah/yam-flow";
export default defineStep(
  "Transfer {amount:number} from {from:target} to {to:target}",
  { sideEffect: true, description: "Moves funds between two accounts" },
  async ({ surface, resolve, args, scope, expect }) => {
     const from = await resolve(args.from); const to = await resolve(args.to);
     await surface.act("click", from); await surface.act("type", to, { value: String(args.amount) });
     await expect(to, { kind: "value", value: { kind: "literal", value: String(args.amount) } });
  });
```

- Template placeholders: `{name:string|number|boolean|target|value}`; `target` placeholders become `TargetRef`s that the recorder grounds like any other; `value` accepts quoted literals and variable references.
- Matching: templates compile to regexes with typed captures; matched before Tier 1; a sentence matching both a template and a grammar pattern is `E_STEP_AMBIGUOUS` (REQ-LANG-16).
- IR: `action: "custom"`, `custom.id` = file path plus export name, `custom.params` holds the `string|number|boolean|value` placeholders as ValueRefs, `custom.targets` holds the `target` placeholders as TargetRefs (so the recorder grounds them and the resolver resolves them exactly like `step.target`), `sideEffect` from the definition. A `target` placeholder must never be encoded as a literal in `params`.
- Execution: the executor loads `steps/` at start (module (b) only) and calls the handler with a `StepContext` that exposes only the surface, resolver, scope, expectation helper, and audit; direct adapter access is not exposed.
- Provenance: none (human-authored); lint records `W_CUSTOM` for visibility.

---

## 6. Bindings store, resolver, relocalization (package `bindings`)

### 6.1 Layout and IO

Unchanged from Draft 1: `bindings/<app>/<page>/<element>.yaml`, canonical YAML, dictionary, hash.

### 6.2 Context hash

Computed from the surface snapshot rather than the DOM so it is adapter-neutral: take the nearest ancestor with a landmark, `form`, `dialog`, or `window` role (fallback `main`, then root); render its subtree with names replaced by length buckets (`0, 1-8, 9-32, 33+`); sha256.

### 6.3 Resolver

```
resolve(target, surface, entries, opts):
  entry = entries matching (platform, pattern) first, else first
  if surface.capabilities().webmcp and entry has a webmcp candidate and the tool is currently declared → return { webmcp }
  for c in entry.candidates: refs = surface.locate(c) within candidateTimeoutMs
     if refs.length == 1 → return { ref, candidateIndex, by }
     if refs.length > 1 and c.nth != null → return refs[c.nth]
  throw LocatorError({ id, tried: candidates, state: await surface.state(), contextDrift: hash(snapshot) != entry.context.hash })
```

### 6.4 Relocalization (no model)

Unchanged scoring from Draft 1 (`0.30·attrJaccard + 0.25·textSim + 0.20·neighbourSim + 0.15·rolePathSim + 0.10·boxProximity`, threshold `heal.relocalizeThreshold` default 0.72, margin `heal.margin` default 0.10), operating on `surface.describe()` output so it works on any adapter.

### 6.5 Public API for plain host tests (module (a))

```ts
// in a Playwright test
import { test } from "@svatah/yam-playwright-test";
test("login", async ({ page, bind }) => {
  await page.goto("/login");
  await (await bind("login.username-field", "the username field")).fill("user");   // phrase optional after first record
  await (await bind("login.sign-in-button")).click();
});
```

- `bind(id, phrase?)` returns a Playwright `Locator`. Run mode (`YAM_MODE=run`, default): resolver over the store; no model; failure raises `LocatorError` with candidates tried and writes a healer-consumable result line.
- Record mode (`YAM_MODE=record`): if the id is unbound in the current context, calls the recorder's `ground()` (module (b) plugin, §9.2) if installed; otherwise opens an interactive picker in headed mode (click the element) and synthesises the binding with `provenance.model: "human"`. Module (a) alone therefore records without any model.
- Heal mode (`YAM_MODE=heal`): on `LocatorError`, runs relocalization inline, re-tries once, marks the test annotation `healed`, and stages a diff.

---

## 7. Adapters

### 7.1 Playwright adapter (`adapter-playwright`)

- One `BrowserContext` per session; `storageState` from config; page tracking for `switchWindow`; dialog queue; active frame; tracing to `traces/<flow>.zip`.
- A headed launch is a window a person uses (the bind's You pick, `yam record`, `yam run --headed`; W5-918): Chromium is started maximized (`--start-maximized`), so the window manager fits it to the screen's work area at any scale, and the context has no viewport, so the page fills the window (a `run.viewport` the project names is kept). It is launched without `CHROME_DESKTOP`, which Electron sets for the app and the service passes on, so on Linux its windows are named as Chromium's and not grouped with Yam's. The page is brought to the front as it opens and again on its first page, which also gives the page the keys rather than the address bar. A headless launch is unchanged: Playwright's 1280x720 viewport.
- `snapshot()`: Playwright's ref-producing ARIA snapshot (the mechanism Playwright MCP uses) isolated in `snapshot.ts`; fallback to `locator("body").ariaSnapshot()` plus own refs assigned in document order over interactive elements. `native` carries `data-testid`-style attributes for synthesis.
- `locate(c)`: candidate → locator table (Draft 1 §7.3) plus `webmcp` (returns a synthetic ref when the tool is declared via `navigator.modelContext`).
- Action mapping: Draft 1 §7.5 unchanged. `restore(state)`: `goto(url)`, re-apply storage state.

### 7.2 HTTP adapter (`adapter-http`)

Unchanged from Draft 1 §7.6: `ApiRequest` YAML mirrors the Java builder; templating; response object; JSON-path capture; `withSessionCookies` pulls cookies from a paired web session through the executor.

### 7.3 BiDi adapter (`adapter-bidi`)

- Thin WebDriver BiDi client (WebSocket, `session.new`, `browsingContext.*`, `script.*`, `input.*`, `network.*` as needed) against stock Chrome, Edge, Firefox.
- Actionability: implemented in the adapter: wait for `visible && enabled && stable(box unchanged over two frames)` before `act`, with the configured timeout.
- `snapshot()`: injected script computing roles and names from the DOM (a port of the accessible-name algorithm used by the Playwright fallback) and assigning refs; same shape as §2.2.
- Purpose: independence proof; passes the conformance suite (§14). Not the default.
- Attach semantics (Draft 2.6): when `YAM_BIDI_URL` names a driver-hosted session endpoint (`…/session/<id>`, as chromedriver and msedgedriver expose after a classic session is created with `webSocketUrl`), the adapter must not send `session.new`; it learns the browser from `session.status` and drives the existing session. When the URL names a bare BiDi server (Firefox's remote agent, `…/session`), it creates the session. Both shapes are tested against recorded exchanges, and the independence script runs the stock-Chrome attach whenever a chromedriver is present, recording the browser used.

### 7.4 Appium adapter (`adapter-appium`)

WebdriverIO client; webview contexts use web candidate kinds; native contexts use `accessibilityId`, `resourceId`, `xpath`; `snapshot()` converts page source (`class` → role map, `content-desc`/`text` → name, `bounds` → box).

### 7.5 Desktop adapters (`adapter-uia`, `adapter-ax`)

- UIA: Node binding over the UI Automation COM API (or a wrapped driver with the same surface); `ControlType` → role map; `AutomationId` → `automationId` candidate; `controlPath` built from ancestor chain with names and sibling indices; `act` via UIA patterns (Invoke, Value, Toggle, Selection, Scroll) with a mouse/keyboard fallback at the element's box centre.
- AX: `AXUIElement` via a small native module or a bridge over the OS's own client of the same API (Draft 2.8, below); `AXRole` → role map; `AXIdentifier`, then `AXDOMIdentifier`, then `aria-label` → `automationId` (Draft 2.8, the DOM `id` added because the conformance target is an Electron application whose controls carry ids and no `AXIdentifier`); actions via `AXPress`, `AXSetValue`, keyboard events; documents the accessibility permission prompt and provides a `yam surface doctor` check that performs an assistive-access call, never a process listing.
- Both: `state()` returns the focused window and title; `restore` activates the window; screenshots via OS APIs; masks by box. Where the OS writes the screenshot in another process and the adapter cannot paint over a box (macOS `screencapture`), the adapter scopes the capture to the window's box and the executor skips the screenshot of any step that injects a secret (Draft 2.8).
- Bridges and their budget (Draft 2.8). A bridge over `osascript` (System Events) or PowerShell (`UIAutomationClient`) is a permitted implementation of this section; a native module is not required. What is required is that one `snapshot()` reads the window in a bounded number of process invocations with **bulk attribute reads** (`entire contents` plus `properties` per element, or the platform's equivalent), never one call per attribute, and that the app's project screen with every tab present, at least 400 nodes, snapshots within the surface's default deadline of 10 s on the CI runner class named in the conformance report. The desktop conformance report records nodes read, wall time, and milliseconds per node. A deadline exceeded after `doctor` reported `granted` is reported as a bridge timeout with those numbers, never as a permission prompt.
- The budget is measured, not extrapolated (Draft 2.9). The number that satisfies this section is a snapshot of the app's project screen with a project open, taken by the gate and written into the report; a per-node cost measured on any other tree is not evidence, because a Chromium tree's containers and leaves cost differently. Reads that walk container by container do not meet the budget on that screen (measured: 51–55 ms per node, about 25 s for 488 nodes); a conforming bridge reads the whole window through `AXUIElementCopyAttributeValue` in one process (Draft 2.10: a JXA script over the Objective-C bridge qualifies, and is what ships; the Apple-event form `properties of every UI element of entire contents` is refused by System Events with `-1700` and is struck). The cost line counts accessibility calls, not Apple events. The bridge honours the caller's deadline; a script deadline shorter than the caller's is a defect. A conformance case with no checks is reported as skipped, not failed; a healing case is run only at the variant it is about.
- Load and instances (Draft 2.10). The budget is wall-clock: measured 1.6 ms per node at load average seven and 29.6 ms per node beside a full test run on the same machine. The cost line therefore records the one-minute load average and the CPU count beside nodes, wall time and ms per node; a read that exceeds the deadline is retried once by the gate, and the report says it was. When several processes share the target's name, the bridge addresses the one that owns a window; the gate does not launch the next variant until no process of the previous launch remains. A CI leg that runs the desktop gate runs nothing else on that runner. `yam surface doctor --adapter ax` also reports `ax/session`: whether any process in the login session owns an on-screen window; when only `loginwindow` does, the display is locked or the session has no WindowServer, and the gate names that as the cause of its exit 2 rather than a launch failure (Draft 2.12).
- Electron targets (including the app): Chromium exposes the renderer's accessibility tree through UIA and AX only when accessibility support is enabled; the app calls `app.setAccessibilitySupportEnabled(true)` when launched with `YAM_A11Y=1` (or always in development builds). Web content nodes then appear with ARIA roles, which map one to one onto the surface role vocabulary. `automationId` is populated from `id` attributes on Windows and from `aria-label` or `AXIdentifier` on macOS; `controlPath` starts at the top-level window title.

---

## 8. Runtime executor (package `runtime`)

The executor receives the resolver, the custom-step runner, and the API runner as injected collaborators; `runtime` imports neither `steps` nor `adapter-http` (LLD §1). The CLI wires them, and a foreign runtime supplies its own or refuses plans that need them with a clear diagnostic. At flow start the executor opens the session at the flow's base URL with the configured storage state before the first story runs.

### 8.1 Orchestration

```
run(config, plan, bindings, data, opts: { behavior, flows?, stories?, inputs?, invoker, resume? }):
  runId = ulid(); write summary skeleton; audit(kind:"run", invoker, inputs redacted)
  order = expandCompositions(plan)               // identical to ExecutionController.executeFlow
  pool(config.run.workers).map(flows, runFlow)
  summary; exit code (non-zero on failed | healed | aborted)
runFlow(flow):
  surface = createSurface(config); await surface.open(session)
  scope = new Scope(data)
  if resume: load checkpoint; verify hashes; scope.restore; surface.restore(session); start from stepId
  for story in order[flow]: runStory(story)
  surface.close()
runStory(story, inputs?):
  validate inputs against story.signature; scope.enterStory(story, inputs)
  for step in story.steps:
     if flowState.stopped → record skipped; continue
     r = runStep(step)
     if r.failed → applyPolicy(story.meta.onFailure)
  outputs = scope.collectOutputs(story.signature); audit(kind:"output")
```

### 8.2 Step execution

```
runStep(step):
  args = scope.resolve(step.args)
  if step.guard: g = evalPredicate(step.guard); if (mode=onlyIf && !g) || (mode=unless && g) → status "skipped" with reason "guard"; return   // never acts
  target = step.target ? resolver.resolve(step.target, surface, bindings.entries(step.target.ref)) : undefined
  switch step.action:
     "read"    → v = surface.read(...); scope.capture(name, v)
     "expect"  → r = surface.check(...); fail(assertion) if !r.ok
     "api"     → resp = http.request(...); capture jsonPath
     "custom"  → steps.invoke(step.custom, ctx)
     "invoke"  → sub = runStory(plan.story(step.invoke.story), resolvedInputs); capture outputs
     default   → surface.act(step.action, target.ref, args, target2?.ref)
  checkpoint(step) if config.run.checkpoints
  audit(kind:"surface", …) for every surface call (wrapped proxy)
```

### 8.3 Policies

`applyPolicy(onFailure)`: `stop` → flow stopped, remaining `skipped`; `continue` → story stopped, next story runs; `{compensate}` → run the named story with the current scope, then stop the flow. The compensating story's steps are recorded with their own statuses (`passed`, `failed`, `skipped`), never `aborted`; the failing step carries `policyApplied`; the flow's and the run's status is `aborted` (Draft 2.7). Every applied policy writes an audit line `kind:"policy"` and sets `failure.policyApplied` on the failing step. Status of steps skipped due to a guard is `skipped` with `failure.class: "guard"` only when the guard itself errored (for example an unresolved reference); a clean guard skip has no failure.

### 8.4 Failure classification

`LocateError`→`locator`, `TimeoutError`→`timeout`, `CheckError`→`assertion`, guard evaluation error→`guard`, `DataError`/type validation→`data`, `NavigationError`→`navigation`, `DialogError`→`dialog`, `ScriptError`→`script`, `SessionError`/process crash→`infrastructure`, else `unknown`.

### 8.5 Scope

`Scope { data (readonly), inputs (per story), captures (per story) }`; `{name}` → current story captures, then inputs; `{Story.name}` → that story's captures; `{data.path}`; `{input.name}`. Captures never overwrite (`E_VAR_REDEFINED` at compile; `DataError` at run if a custom step attempts it).

### 8.6 Results, audit, checkpoints

`results.jsonl` per flow merged in order; `audit.jsonl` with monotonically increasing `seq`; `checkpoints/<stepId>.json` written atomically; `summary.json` at the end with `outputs` for workflow and tool behaviors.

---

## 9. Playwright Test host (package `host-playwright`, module (b))

### 9.1 Generated specs

`yam host generate` (also run implicitly by `yam run --host playwright`) writes `.yam/specs/<flow>.spec.ts`:

```ts
import { test } from "@svatah/yam-host-playwright";
test.describe("simple.flow", () => {
  test("Validate login", async ({ yam }) => { await yam.runStory("Validate login"); });
  test("Validate logout", async ({ yam }) => { await yam.runStory("Validate logout"); });
});
```

- The `yam` fixture (worker-scoped) creates its own browser context from the worker-scoped `browser` (Playwright's test-scoped `context` is torn down between stories), creates the Playwright adapter over it, loads plan and bindings, and owns the scope for the flow so captures cross stories inside the same worker. `test.describe.configure({ mode: "serial" })` keeps story order; flows map to Playwright projects or files for sharding.
- Failures surface as Playwright assertions with the Yam failure class in the message and `test.info().annotations`; results are additionally written in the Yam schema by a reporter (`@svatah/yam-playwright-test/reporter`).
- Retries: disabled by default; enabled only if the flow's policy is `continue` or the story is `idempotent`.

### 9.2 `bind()` fixture

Provided by `@svatah/yam-playwright-test` (module (a), §6.5); the host re-exports it so a flow project imports one package. The two fixtures share the adapter and store. Model grounding for `bind()` record mode is registered by `@svatah/yam` (`installModelGrounding()`), never by the host, which stays model-free (§1, REQ-RUN-1); a flow project's Playwright config imports it from the CLI package.

---

## 10. Model gateway (package `gateway`) and healer plugin interface

Gateway unchanged from Draft 1 §5 (Anthropic and local backends, schema-constrained output, caching, redaction, provenance, cost).

Because `healer` is part of module (a) and must not depend on `gateway`, the model re-grounding step is a plugin: `healer` defines `interface Regrounder { ground(step, surface): Promise<BindingEntry | null> }`; module (b) registers the recorder's implementation at CLI start; module (a) alone runs relocalization only and reports the rest as unrepaired.

The same pattern covers replay. `healer` defines `interface Replayer { toFailure(input: { runDir?: string; bindFailure?: BindFailure }, surface: AgentSurface): Promise<"reached" | "unreachable"> }`. Module (a)'s default restores the session state recorded with the failure (URL, storage state) and returns `unreachable` when the page needs a login that state does not carry. Module (b) registers a runtime-backed implementation that replays the story to the failing step. `healer` therefore never imports `runtime`.

Both implementations must first put the session where the flow starts, exactly as the executor does: open at the flow's base URL with the configured storage state, then replay the prefix of steps before the failing one. A failure at a story's first step is `reached` only after that navigation, never on a blank page. A run's failure record carries the session state at failure (`failure.session`, §3.4), so the session-state default can restore it from a run directory without a plan. `reached` must be verified by comparing the live URL path with the recorded one before relocalization runs.

Replay of a story prefix needs the story's inputs (Draft 2.6). `yam heal --run` accepts `--input name=value` exactly as `run` does and reads `YAM_INPUT_<NAME>`; a run's `summary.json` records the names of the inputs it received, never their values, so an `unreachable` caused by a missing input names it. Secrets are never recorded; the caller supplies them again.

---

## 11. Recorder (package `recorder`)

Session loop and report unchanged from Draft 1 §9. Grounding (§9.2 there) now takes `surface.snapshot()` text with refs, so it is adapter-neutral; `describe(ref)` feeds synthesis. Additional responsibilities:

- Implements `Regrounder` for the healer and the `bind()` record mode.
- Refuses to run when `config.environment === "production"` unless `--force-production` (REQ-AUTO-7).
- For `custom` steps with `target` placeholders, grounds those targets exactly like grammar steps.
- **The human gateway (Draft 2.21, REQ-REC-12).** A `Gateway` whose `ask` is never called: when the session's gateway is `human`, the per-target step skips `ground()` and calls `surface.pick(phrase)` on the driven, headed session — the adapter's overlay names the phrase, the person clicks, the reference comes back — then `entryFor(surface, ref)` synthesises the binding with provenance `{ model: "human", promptVersion: "pick" }` and the same verification every other entry gets. The review hook still fires, with the click as the decision, so the app and the cockpit show it for confirmation or re-pick; Escape is a rejection that stops the session as a reviewer's rejection does. `pick` on an adapter without the capability is refused before the session opens, naming the adapter. The rule for the default: `--gateway` when given; else `anthropic` when a credential is in the environment; else `human` when stdout is a terminal, `CI` is unset and a display exists (`DISPLAY` or `WAYLAND_DISPLAY` on Linux, always on macOS and Windows); else refused, naming `--gateway fake` and the credential, as before.

---

## 12. Healer (package `healer`)

Algorithm unchanged from Draft 1 §10 with three changes: the model step goes through the `Regrounder` plugin (§10); the replay to the failing point goes through the `Replayer` plugin (§10), which in module (a) restores the recorded session state and in module (b) replays the story through the runtime; and input comes either from a Yam run directory or from the `bind()` failure lines written by host tests (`.yam/bind-failures.jsonl`), so module (a) users heal without flows.

---

## 13. Behaviors

### 13.1 Test

Plan run with expectations; web through the Playwright Test host (§9), other adapters through the standalone runtime. Exit code semantics as §8.1.

### 13.2 Workflow (package `workflow`)

`runWorkflow(storyName, inputs, opts)`: builds a one-story run with `behavior: "workflow"`, validates inputs, enables checkpoints and audit, applies policies, returns `{ outputs, summary, runId }`. CLI: `yam workflow run "Book a slot" --input date=2026-09-03 --input user={data.user}` prints outputs as JSON. `--resume <runId> --from <stepId>` supported.

### 13.3 Tool (package `tool`)

`yam tool serve --expose "Book a slot,Cancel booking"`: an MCP server whose tools are derived from story signatures (`inputSchema` from `inputs`, description from meta or the first comment line). Each call runs `runWorkflow` with `invoker: { kind: "agent", id: <mcp client id>, via: "mcp" }`, returns `outputs` plus `runId`, and never touches a model. Refuses to expose non-idempotent stories when `tool.requireIdempotent` (default true in `production`).

### 13.4 Trajectory compile (package `trajectory`, P2)

**`yam explore` (Draft 2.21, REQ-AGT-5).** One verb over the two halves: it serves the MCP surface on stdio exactly as `@svatah/yam-mcp` does, with the trajectory written to `.yam/explore/<id>/trajectory.jsonl`, and when the client disconnects it compiles the trajectory as `trajectory compile` would and writes the proposal under `proposals/<date>/`, printing the directory and the review notes. An agent host configures `yam explore <project>` as an MCP server command; `--name` names the proposed story. An empty trajectory writes no proposal and says so. `yam explore --trajectory <path.jsonl>` compiles an existing one, for a session recorded by an MCP server or the app's Session screen.

- Capture: the MCP raw-surface tools (`surface.snapshot|act|read|check`) require an `intent` string per call; the CLI writes `trajectory.jsonl` lines `{ seq, at, intent, call, args?, ref?, describe?, result?, error?, snapshotHash?, url? }` (Draft 2.7; `describe` is read at the moment of the call, `url` is what a proposal's binding context is addressed to). A proposal's binding context carries the hash of the whole page as it was, which is broader than a recorded binding's landmark hash and is expected to drift sooner.
- Compile: group calls into steps by intent; map `act` kinds to IR actions; the intent becomes the sentence after normalisation through the synonym vocabulary; targets get element ids from `describe`; candidates and fingerprints are synthesised at capture time (no model); a story draft, plan fragment, and `verified: false` bindings go to `proposals/<date>/`. A Tier 1 compile of the draft must succeed or the step is emitted as a comment with `// review:`.

---

### 13.5 Local service (package `service`)

`yam serve --project <dir> --port <p> [--token <t>]` starts a Fastify server bound to `127.0.0.1` with a bearer token printed on stdout (the app reads it from the child process). Every handler calls the same functions the CLI calls; no logic lives in the service. The functions are injected through a `ServiceApi` interface so the service imports only `@svatah/yam-schema` (the CLI mounts the service, so an import the other way would be a cycle). `POST /run` validates the supplied inputs against the signatures of the stories the run invokes directly and answers 400 with the missing names before anything starts; `GET /project` includes each story's signature so a client can prompt for inputs.

| Method and path | Purpose | Body / response |
|---|---|---|
| `GET /project` | Config, flows list, stories, compositions, run blocks, API names | `ProjectSummary` |
| `GET /flows/:file` · `PUT /flows/:file` | Read and write a flow file | text |
| `POST /compile` | Compile and lint | `{ plan: PlanRef, errors, warnings }` |
| `GET /plan` | The compiled plan exactly as `yam compile` writes it (steps, tiers, confidence, unbound targets), for the app's Plan screen | `Plan` |
| `POST /record` | Start a recording session | `{ stories?, rebind?, headed?, gateway?: "anthropic" \| "fake" }` → `{ sessionId }`; events on the stream. 409 while a session is open. A pending `record.decision` expires after `record.decisionDeadlineMs` (default 10 minutes), after which the session stops with a report (Draft 2.7) |
| `POST /capture` | Record a flow from what a person does | `{ name? }` → `{ sessionId }`; `capture.started`, a `capture.step` per sentence, `capture.finished` with the flow file and what it bound. The flow is written when the session ends, so `POST /capture/:id/stop` is how one finishes. 409 while any recording session is open — this and `POST /record` share the project's one browser (Draft 2.23, REQ-REC-13) |
| `POST /capture/:id/stop` | End a capture, writing the flow and its bindings | `→ { ok: true }`; `capture.finished` follows |
| `POST /run` | Start a run | `{ behavior, flows?, stories?, inputs?, host?, workers? }` → `{ runId }`; events on the stream |
| `POST /runs/:id/stop` | Stop a run or session | |
| `GET /runs` · `GET /runs/:id` · `GET /runs/:id/results` · `GET /runs/:id/audit` | Summaries, results, audit | schema objects |
| `GET /runs/:id/screenshots/:name` · `GET /runs/:id/trace/:flow` | Artifacts | binary |
| `GET /bindings` · `GET /bindings/:id` · `POST /bindings/verify` | Store read and dry-resolve | `BindingFile` |
| `POST /heal` | Start healing for a run | `{ runId, useModel? }` → `{ healId }`; diff and report on completion |
| `POST /migrate` | Import a prototype database into the open project | `{ from: <electron-db dir>, project?: <name> }` → `{ stories, files, review }`; writes only under the directory the service was opened on, so the confinement rule holds (Draft 2.8) |
| `POST /api/request` | API client: execute an `ApiRequest` ad hoc | `ApiResponse` |
| `GET /api` · `PUT /api/:name` | Named requests | `ApiRequest` |
| `GET /data` · `PUT /data` | `data.yaml` with secrets redacted on read | |
| `POST /surface/:sessionId/snapshot|act|read|check` | Raw surface for the app's picker and for agents | surface wire schemas |
| `GET /events` (WebSocket) or `GET /events/sse` | Stream: `step.result`, `record.decision`, `record.candidates`, `heal.proposal`, `run.summary`, `log` | JSON lines |

The service publishes an OpenAPI description at `GET /openapi.json`, from which the app's typed client is generated; the event stream's message types are the schema package's `ServiceEvent` union.

Prototype database import (`yam migrate --from-prototype <path>`, P2) maps the prototype's electron-db records: `project` → `yam.config.yaml` (name, browser, threadCount → workers, url → baseUrl, takeStepScreenshot → screenshots), `flows` → `flows/<filename>` then v2→v3 migration, `project.locatorFile` JSON → `.locator` → seed bindings, `config.dataFile` JSON → `data.yaml`, `apirequests` → `api/<name>.yaml`. Results and images are not imported.

### 13.6 app client structure (separate repository)

- Electron current LTS, Electron Forge with the Vite plus TypeScript template; `main/` (window, service process lifecycle, project chooser, accessibility flag), `preload/` (typed bridge exposing only `openProject`, `serviceInfo`, `pickFile`, `preferences`, `stopWithoutService`), `renderer/` (React; a generated service client; screens listed below). The renderer never has Node access; every capability comes from the service or the bridge. The built main and preload bundles are CommonJS because a sandboxed preload has no ES module loader; sources stay ESM-syntax TypeScript and the renderer is a browser ES module. Electron Forge under pnpm requires `public-hoist-pattern[]=*electron*` in `.npmrc`; no wider hoisting is permitted, and the app pins `vite` to a major whose dependency tree is permissively licensed (REQ-PKG-3).
- Service lifecycle: on project open, locate the bundled CLI (or a configured one), spawn `yam serve --project <dir> --port 0`, read port and token from stdout, health-check `GET /project`, and stop it on project close or app quit. If a service is already running for the directory (lock file with port and token), connect instead.
- The service's runtime (Draft 2.9). The app never runs the CLI with its own binary: the `RunAsNode` fuse is off in a packaged build, so `process.execPath` there is an application, not an interpreter, and the spawn produces a second app that prints no handshake. The runtime is resolved, in order, from `YAM_NODE`, then a `node` on `PATH` of the supported major or newer, then a Node binary shipped beside the CLI under `resources/` when the packager includes one (it does since 2026-11-10: `scripts/stage-app-cli.mjs` stages the build's Node as `resources/yam/node`, which Connect Claude Code and the agent's MCP configuration name, so they need no Node on the machine); a packaged app that finds none renders the Project screen's alert naming the three places it looked and opens nothing. `yam surface doctor` and the app's own smoke check report which runtime was chosen. The smoke check (`YAM_APP_SMOKE`) and `scripts/app-smoke.mjs` run against the **packaged** application when one exists under `apps/desktop/out/`, and against the unpackaged build otherwise, and say which.
- Opening a project without a dialog (Draft 2.9). `YAM_APP_PROJECT=<dir>` opens that project on ready through the same `openProject` the Recent list uses; the desktop conformance gate passes the fixtures project this way, so its cases read a project screen rather than the welcome screen.
- Draft 2.10 absorptions. The preload bridge has a one-way `onServiceOpened` beside `onServiceLog`, because a project opened before the renderer exists has no caller to answer; it starts nothing and reads nothing. The fifth call, `stopWithoutService` (ipc `access:stop`; computer-control W5-1000, W5-1044), is the window's stop: it takes an agent's name and which of the window's ways it was, and only stops, since a stop only lowers access (computer-control design §5.3). The main process writes the stop into every broker's state first, as `yam stop` does, then tells the service under a limit, so the window's Stop works with the service gone or not answering. The packaged app carries a `pnpm deploy` of the CLI under `Resources/yam`, outside the asar, and a Node runtime is never shipped by default. On macOS a GUI application forked from a process outside the user's Aqua session gets no window, so the gate and the smoke check launch the packaged app through LaunchServices (`open -n --env …`). The app's Project screen names every button (LLD §16: names where the tree is thin); an unnamed interactive control in the app is a defect the desktop suite's snapshot case reports.
- Screens and the endpoints and events they render: Project (`GET /project`, `init`); Flow editor (`GET/PUT /flows/:file`, `POST /compile` for inline lint, custom step list from `GET /project`); Plan (`POST /compile` result per story: step, tier, confidence, target status); Run (`POST /run`, `step.result` and `run.summary` events, screenshots by URL, `GET /runs/:id/audit`); Results (`GET /runs`); API client (`POST /api/request`, `GET/PUT /api/:name`); Data (`GET/PUT /data`); Record (`POST /capture`, `capture.step` and `capture.finished` events: the Record button records a flow from what the person does, the screen lists the sentences as they are written, and Stop ends the session; binding a flow that exists is the same screen's **Bind targets**, `POST /record`, `record.decision` and `record.candidates` events, `POST /surface/:session/snapshot` for re-pick; the screen offers the gateway, `anthropic` when the service reports a credential and `fake` for the committed answers, sends it in `POST /record`, labels a fake-gateway session as such, and renders `record.failed` as an alert whose advice is written for the screen, never a CLI flag (Draft 2.7)); Bindings (`GET /bindings`, `POST /bindings/verify`); Heal review (`POST /heal`, `heal.proposal` event, apply through `PUT` of the diff); Surface explorer (`POST /surface/:session/*` with `intent`); Tool panel (`tool serve` control and audit lines).
- Accessibility for the desktop adapters: `app.setAccessibilitySupportEnabled(true)` when launched with `YAM_A11Y=1` or in development builds; every interactive control has a role and an accessible name; screen containers carry landmark roles so `controlPath` candidates are short and stable.
- Storage: preferences (theme, recent projects, window state) in the app's user-data directory; nothing else.

### 13.7 Builder surfaces: one screen model, two renderers (Draft 2.11)

The app and the terminal cockpit `yam ui` are two renderers of one headless **screen model**, and both are views over the local service (§13.5) and nothing else. The approved mockups are under `docs/spec/design/` and are the visual reference; this section is the contract.

- **Persona.** Builders: anyone, human or agent, who wants to deterministically automate a surface. There is no separate agent UI. Every screen's state is available as JSON through the service and the SDK (§13.8), every interactive control has a stable accessible name and an id, and `yam ui --json` streams the audit pane to stdout for an agent instead of drawing it.
- **Screen model** (`@svatah/yam-screens`, no DOM, no terminal). A screen is `{ id, title, load(service): State, actions: Action[], keys: Binding[] }`; an `Action` is `{ id, label, run(service, args), availableWhen(state), cli?: string }` and the same list is what the command palette shows, what the SDK exposes as `actions`, and what the CLI has a command for; the repository check asserts the three agree by id. Screens: `flows` (list, editor with lint, plan), `record` (session and decisions), `runs` (list and evidence), `run` (one run, live), `heal` (proposals), `bindings`, `agents` (tool server, invocations, trajectories), `api`, `data`, `explorer`, `import`, `settings`. State is derived from service responses and files only; the review rule of §13.6 stands: no screen holds logic the CLI lacks.
- **Information architecture** (app). Primary navigation: **Surfaces** (default), **Automations**, **Activity**, **Settings**. Surfaces shows available targets, connected sessions and the connect action; a person can connect to a known URL and inspect its controls without visiting Automations or opening a project. Automations holds flows, recording, binding repair, tool publishing and project selection. Activity shows recent surface operations and automation runs. Top bar: project crumb (when a project is open), command palette field, environment and service chips. Centre: the selected screen. Right: a contextual inspector. Status bar: context on the left, keys on the right. Supersedes the Flows-first rail of Draft 2.11 (Draft 2.25, SF-02, SF-16).
- **Command palette.** `⌘K` (`^K` in the terminal) over the action list, grouped Actions then Go to, each row showing the action's key and, for CLI-backed actions, the CLI command. Conventional keys throughout: arrows, Enter, Esc, Tab between panes, single-letter accelerators shown on buttons (`R` record, `H` heal, `A` accept, `P` re-pick, `X` reject, `V` verify), `⌘↵` for the primary action.
- **`yam ui`** (`@svatah/yam-tui`, Ink). Full authoring cockpit: four numbered panes (tree, main, inspector, audit), `1–4` focus a pane, `Tab` cycles, `j/k` move, the same actions and keys as the app, the same palette. It opens or adopts a service exactly as the app does. `--json` prints screen state and audit lines as JSON and draws nothing. No tmux dependency; it runs in any terminal.
- **Design system** (`@svatah/yam-ui-tokens` and `@svatah/yam-ui`, React on Radix primitives, MIT). Dark-first with a light theme, IBM Plex Sans and IBM Plex Mono (OFL), one lavender accent for chrome and focus, five status colours (pass, fail, skip, healed, abort/warn/unverified, plus running/info) that never appear without a word or glyph beside them, 14 px text, 32 px controls, 6 px radii, 9 px row padding (the owner's visual refresh of computer-control wave 2U, 2026-10-11; it was 13, 28, 4 and 7), and section headings in sentence case. Tokens are the seed in `docs/spec/design/base.css`. Monospace is for what the runtime wrote; sans for what the app wrote.
- **Accessibility contract.** Every button, link, tab, field, and row action has a visible label that is its accessible name, and an id in the `automationId` form the desktop adapters read; the desktop snapshot case fails on an unnamed interactive control (§7.5). Status is never colour alone.
- **Screens are tested through the model.** A screen's tests drive the model against the fake service; each renderer has one test per screen that mounts the model and asserts the accessible names and ids the mockup names. The app remains the desktop conformance target (§16).
- Draft 2.12 rules from the Phase 9 verification. The fake service's fixtures are a recording taken against a **copy** of the fixtures project in a temporary directory, never the committed one, so the check does not depend on what else ran there. State carries **timestamps**, never a relative time as text; "20 s ago" is the renderer's, so two loads of one state are equal. The cockpit sizes its panes to the terminal and collapses the inspector below 120 columns rather than clipping it; a capture records the size it was taken at. The app's audit pane renders the call detail the model carries (`locate · booking.book-now-button · testid #0 · ok`), and a toolbar never wraps its buttons: a long title truncates. The sheet's accessibility audit implements every axe-core rule the sheet has ever failed, `landmark-unique` included, and CI fetches axe-core at test time, outside the dependency tree, to run beside it; a rule axe reports and the audit does not is a defect in the audit. `yam ui --capture <ms>` is the product's own flag. `heal.run` belongs to the Run screen and the Flows toolbar shows Record and Run. `POST /runs/:id/stop` cancels a run between steps and the Run screen's Stop action calls it (Phase 10).

### 13.8 SDK and generated clients (Draft 2.11)

- `@svatah/yam-sdk` (TypeScript): a typed client generated from the service's OpenAPI description at build time, plus `subscribe()` over the SSE and WebSocket streams with typed events, plus `actions` (the screen model's action list, runnable out of process). Nothing in it is hand-written that the description already states; a drift between the two fails the build.
- Generated clients for Python (`svatah-yam` on PyPI) and Java (`com.svatah.yam:svatah-yam`) from the same description, with the event stream, published from the same pipeline as the tarballs and versioned with them. They are conformance artifacts of REQ-STD-1's message schemas as much as clients.
- Auth is the bearer token the service prints; the SDK reads `YAM_SERVICE_URL` and `YAM_SERVICE_TOKEN` or a lock file, and never a model credential.

### 13.9 Yam verifies Yam: the self-verification suite and the parity gate (Draft 2.14)

Everything above the surface is verified by Yam's own flows, and the tools a verifier used until now become the second side of a parity gate rather than the only oracle.

- **`evals/self/`** is a Yam project: flows over the Playwright adapter against `apps/sample-web`, over the AX and UIA adapters against the packaged app, over the HTTP adapter against the local service, and over the SDK against `yam ui --json`. Its bindings for the app are seeded from `automationId`s with no model and no recording, and its data holds no secret that is not `${ENV}`.
- **The check catalogue** `evals/self/checks.yaml` lists every check with an id, a sentence, and two implementations: `yam` names a story in the self project; `external` names the independent implementation (a Playwright case over CDP, an osascript probe, a generated-client smoke, a pseudo-terminal capture). Each side answers `pass`, `fail`, or `unreachable` with evidence; `unreachable` says why (no adapter, no grant, no host).
- **`yam eval self [--report reports/self-parity.md]`** runs both sides of every check and compares verdicts per check: agreement (both pass or both fail the same way), disagreement (one passes, the other fails), one-sided (one side unreachable). The report publishes agreement over the checks both sides reach, each side's coverage, wall time per side, and every disagreement and one-sided check by id. **The gate passes only at 100 percent agreement**; a disagreement means one oracle is wrong and is a finding that names both pieces of evidence. One-sided checks are the surfaced shortcomings: every one names the adapter or step Yam lacks, and the list is expected to shrink phase by phase.
- **What stays external on purpose**: the ground-truth keys of the healing eval, axe-core on the component sheet, and the tree-agreement oracle, which reads the app's renderer tree over CDP and compares roles, names, and ids with the AX or UIA snapshot of the same screen. Those three sit below the surface and are what keeps the gate from grading its own homework.
- **Language and adapters gain what the self suite needs.** Desktop adapters take `app.launch` (the executable or bundle, arguments, environment) and `app.quit` (a graceful route, then a signal) in configuration; the session opens by launching when no process of that name owns a window and closes by quitting; the language gains `Quit the app` (pattern 31, `action: "quit"`), which ends the session through the graceful route and fails if the process survives it. The Playwright adapter attaches to an existing Chromium when `YAM_CDP_URL` or `app.attach.cdpUrl` is set, exactly as the BiDi adapter attaches, so a flow can drive the app's renderer. The recorder grounds desktop trees through the same `snapshot()` and the fake gateway gains a desktop case set. Screenshots on macOS remain subject to the Screen Recording grant and are reported as `unreachable` without it, never as a failure.
- **The verification contract changes.** From Phase 11 on, a phase's evidence is `yam eval self` green with its report, plus whatever the report lists as one-sided. The adversarial verifier runs the same command, reads the disagreements and the one-sided list, and probes only what neither side reaches.
- The verification library (Draft 2.16). The catalogue schema, the source runners (a Yam run's results, a Playwright JSON report, a vitest JSON report, a script's exit code and output), the comparison, and the report are `@svatah/yam-verify`, published with the release; `yam eval self --catalogue <file>` runs any project's catalogue, so a third party gates their own application two-sidedly with the same rules. The `process` kind moves the checks that were outside every surface onto Yam's side: the generated-client smoke, the artboard audit, the desktop gate script, the import's filesystem assertion, and the two cockpit checks become flows that run a command and assert on its screen, its exit code, and its files. The ceiling becomes 45 of 48; the three oracles of REQ-SELF-3 stay outside.
- Draft 2.15 rules from the Phase 11 verification. The self project's optional directories (`steps/`, `api/`) are tracked with a placeholder and every script that copies the project tolerates a missing optional directory. The catalogue names an external case by its ancestor titles and its title, and the runner matches on those rather than on a joined string; the catalogue test asserts every external name against the names its source reports. The gate writes its reports outside the tree unless `--update`, as `app:shoot` does. The one-sided list's three gaps are closed by the language: pattern 32, an assertion over a set with a quantifier and a scope (`Every button on this screen should have an id`, `No text on this screen should contain {data.card.number}`, `The rows of the headers table should be …`); pattern 33, `Resize the window to <w> by <h>` with `app.launch.size` as the initial size, performed through the window's size attribute; pattern 19 extended to `Wait for the "<name>" API to answer <json-path> <predicate>` over a service response; `Type` accepts a multi-line value; pattern 11 accepts a chord with no target, sent to the window. The HTTP and SDK sides of the self suite are written, not catalogued. A verifier's Phase 10 finding that the app launched without a window is withdrawn: a locked display makes the accessibility API answer every application's window list with the application element, and the check for "unlocked" must read the lock state.

## 14. Conformance suites (package `conformance`)

- Surface suite: for each sample app page, a script of surface calls with expected snapshot invariants (roles present, names, states), expected `act` effects (URL change, value change, dialog appears), and error types. Runs against any adapter via `yam surface conform --adapter <name>`.
- Runtime suite: plans plus bindings plus expected `results.jsonl` (status and matched `by`) generated by the TS runtime on the sample app; a foreign runtime passes when statuses and matched candidates are identical. Draft 2.8: the committed fixture is a *projection* of the TS runtime's results (run-specific fields stripped) and is documented as such; a foreign runtime writes full `results.jsonl` and `summary.json`, the suite validates both against `stepResultSchema` and `summarySchema` before it compares, and a runtime whose artifacts do not validate is not conformant whatever the comparison says. The features a runtime implements are stated in its README; every action or predicate outside that set fails the step by name.
- Desktop suite (Draft 2.8): a second case list with the same `ConformanceCase` shape, runner, and report, selected by the surface's `kind`; its cases are the five app flows of §16, the snapshot shape, and a refusal of web-only calls. The web suite's cases begin with `navigate`, which a desktop adapter refuses by design, so the two lists do not merge.

---

## 15. CLI and MCP (package `cli`)

Base URL and storage state precedence (Draft 2.5), applied identically by every command that opens a session (`run`, `record`, `heal`, `bindings verify`, `surface conform`, `eval`, `repl`): the `--base-url` / `--storage-state` flag, then the `YAM_BASE_URL` / `YAM_STORAGE_STATE` environment variable, then `config.app`. A command that opens a session and ignores any of the three is a defect.

| Command | Options | Exit |
|---|---|---|
| `compile`, `lint` | `--stable`, `--tier2`, `--tier3`, `--allow-model-drift` | 0 / 2 errors / 3 model unavailable |
| `record` | `--story`, `--flow`, `--rebind`, `--headed`, `--force-production` | 0 / 4 grounding failed / 5 expectation failed / 10 refused (environment) |
| `run` | `--behavior test|workflow`, `--host playwright|none`, `--flow`, `--story`, `--workers`, `--headed`, `--dry-resolve`, `--heal-on-fail`, `--resume`, `--from`, `--input k=v` | 0 / 1 failed / 6 healed / 11 aborted / 12 hash mismatch on resume |
| `heal` | `--run <id>`, `--from-bind-failures`, `--apply`, `--no-model` | 0 / 7 some unrepaired |
| `bindings` | `list`, `show <id>`, `verify` (dry-resolve all, each result said as it comes; a page that does not open stops it and is said once, with nothing checked: W5-1005), `prune` | 0 / 1 |
| `workflow run <story>` | `--input`, `--resume`, `--from` | as `run` |
| `tool serve` | `--expose`, `--stdio|--http` | daemon |
| `surface` | `snapshot`, `act`, `read`, `check`, `conform --adapter`, `doctor [--adapter]` | 0 / 1; `doctor` exits 1 when the host is not ready for the adapter (Draft 2.8) |
| `eval finetune corpus`, `eval finetune export` | `--out` | 0; the corpus is `evals/compiler/refused.jsonl` plus the golden `tier: 2` entries and migration review notes as excluded or candidate sources; the export reads the corpus only, takes no git ref, excludes the golden set and says how many (Draft 2.10, replacing the merged-flows export of Draft 2.8 that produced the withdrawn fine-tune) |
| `surface doctor` severities | | `ok`, `skip`, `warn` (advisory, exit unchanged: Screen Recording for screenshots, the app's Node runtime when not asked to launch), `FAIL` (exit 1) (Draft 2.10) |
| `scripts/desktop-conformance.mjs --adapter ax\|uia` | `--report` (resolved against the current directory), `--project` | 0 conformant / 1 not / 2 host not ready; polls for the app window up to 60 s (Draft 2.8) |
| `host generate` | `--out` | 0 |
| `trajectory compile <trajectory.jsonl> [dir]` | `--name`, `--out`, `--app` | 0; writes only under `proposals/` (Draft 2.7) |
| `eval self` | `--report`, `--only <check-id>`, `--side yam|external` | 0 at 100 percent agreement / 1 on any disagreement; writes `reports/self-parity.md` (Draft 2.14) |
| `migrate <src> <dest>` | `--keep-original` | 0 / 8 unmapped |
| `repl`, `eval`, `init`, `doctor` | | |

### 15.1 The front door (Draft 2.20)

The functions behind every verb are unchanged; this section is how they are arranged and what they say. It is implemented in `cli` (the default, `check`, help, diagnostics) and `tui` (the workspace).

**The project state.** `projectState(dir)` reads what exists and derives five facts, each cheap enough to compute on every invocation:

| Fact | Derived from |
|---|---|
| `project` | `yam.config.yaml` found by walking up from `dir`; absent means "no project here" |
| `flows` | the reader over `flows/`: file count, story count, read errors |
| `unbound` | target phrases in the flows whose element id has no binding in the store, by the dictionary's own lookup (§4.3) |
| `plan` | `current` when `.yam/plan.json` exists and its recorded input hash equals the hash of the flows, `data.yaml`, `api/` and the config; else `stale` or `missing` |
| `lastRun` | `.yam/last-run` (the run id `run` writes on start, and `heal` reads) resolved to its `summary.json`: verdict, when, how many steps |

**The next verb** is a pure function of the state, in this order: no project → `init`; read errors → `check`; a proposal waiting under `proposals/` → "review proposals/<newest>", with `yam check` after it (Draft 2.21: a proposal waits until its directory is moved or removed); no flows → "write a flow" with the reference's link; plan missing or stale → `check`; unbound targets → `record`; last run failed with a locator failure → `heal`; last run failed otherwise → `run` with the failing step named; no run yet → `run`; else "green; `yam run` to replay". `yam` prints the state in four lines and the verb on the fifth; `yam --json` prints the state object with `next`. Exit 0 in every case: reporting a state is not a failure.

**The top-level help** is this text, and a test compares it verbatim:

```
yam — describe a behaviour once, bind it to the real application, replay it without a model

  yam init [dir]      start a project here
  yam explore         let an agent drive the application; its exploration becomes a proposal
  yam check           read, lint and compile the flows; writes .yam/plan.json
  yam record          record what you do in the real application as a flow; --flow binds a written one
  yam run             replay the plan; the exit code is the verdict
  yam heal            repair the bindings the interface moved, from the last run
  yam ui              the terminal cockpit (--tmux for the workspace)
  yam serve           the local service, for Yam.app and other clients

  yam <command> --help   options and exit codes of one command
  yam help <topic>       flows · bindings · exit-codes · session · adapters · agents

More, one level down: yam setup · bindings · workflow · tool · eval · surface · migrate · repl · trajectory · host
```

**Per-command help** (`yam <command> --help`, exit 0): a one-line synopsis, the command's own options with one line each and the session group referred to as "session options: see `yam help session`", and the command's exit codes. `yam <noun>` alone lists that noun's verbs the same way. The usage-and-exit-64 path remains only for a command that does not exist, and it prints the top-level help.

**`check`.** `yam check` is `lint` then `compile` with one report: errors, warnings, then the plan line ("plan written: 22 steps, tier 1 22, tier 2 0"). It records the input hash in the plan. `run`, `record` and `heal` call the same function when `plan` is `stale` or `missing` and print one line, "plan was stale; checked", before proceeding; `--no-check` skips it for the person who knows.

**The diagnostics catalogue.** Each row is a condition the CLI detects, the sentence it prints, and the verb it names. A test produces every row.

| Condition | Says | Names |
|---|---|---|
| no `yam.config.yaml` up the tree | "No Yam project here." | `yam init` |
| `flows/` empty | "The project has no flows yet." | the flow language reference |
| a target with no binding, at run | "No binding for `the username field` (login.username-field)." | `yam record --all` |
| the plan is stale and `--no-check` | "The plan is older than the flows." | `yam check` |
| a `secret` read from an unset variable, at run | "`user.password` reads `$YAM_INPUT_PASSWORD`, which is not set." | `export YAM_INPUT_PASSWORD=…` |
| Playwright's browser missing | "No Chromium for Playwright." | `npx playwright install chromium` |
| the desktop adapter's host not ready | the doctor's own line | `yam surface doctor --adapter ax` |
| `--gateway human` with no display, or under CI (Draft 2.21) | "Recording as a person needs a display and a terminal." | `--gateway fake`, or a credential |
| `--gateway human` on an adapter without `pick` (Draft 2.21) | "The `<adapter>` adapter cannot take a click." | `--gateway anthropic`, or a person's re-pick after a model's proposal |
| `--resume` with a moved plan or store | "The plan or the bindings changed since the checkpoint." | `yam run` without `--resume` |
| a story not idempotent against production | "`Book a slot` is not marked idempotent and this is production." | `--allow-side-effects`, or `idempotent` in the flow |

Every row appears in `--json` as `{ code, message, next }`. The `run` report prints the reason under the `✗` line, indented, in the same words.

**`heal` on the last run.** `.yam/last-run` holds the run id; `yam heal` with no `--run` and no `--from-bind-failures` reads it and says which run it is healing. A missing file is a diagnostic naming `yam run`.

**The session context** is one option group with one precedence: the config's `app`, then `YAM_BASE_URL`, `YAM_STORAGE_STATE` and `YAM_INPUT_<NAME>`, then the flag (the Draft 2.5 rule, unchanged). `yam help session` is the one place it is written; per-command help refers to it.

**Help topics** are markdown files shipped in `cli`'s `dist/help/` and printed through a plain renderer: `flows` (the six block kinds and ten example sentences), `bindings` (what a binding file is and the three modes), `exit-codes` (the executor's full table, generated from the `EXIT` constant so it cannot drift), `session`, `adapters` (the names `yam.config.yaml` accepts and what each needs on the host), `agents` (`tool serve`, `mcp`, the audit line).

**No internal vocabulary.** The user-facing strings of `cli` are what `yam help`, every `--help`, `init` and the diagnostics catalogue print; a repo check runs them and asserts none contains `module (a)`, `module (b)`, `LLD §`, `REQ-`, `Draft`, `T\d+\.\d+` or `P\d+-F\d+`. Source comments are not user-facing and keep their references.

**The tmux workspace** (`yam ui --tmux`, alias `yam workspace`). If `tmux` is on `PATH`: start or attach the service (`yam serve --port 0`, handshake read), export `YAM_SERVICE_URL` into the session's environment and hand `YAM_SERVICE_TOKEN` only to the cockpit and the audit tail, from an owner-only file, so the shell never holds it (computer-control `PA-20`), then `tmux new-session -d -s yam-<project>` with the cockpit in the left pane (`yam ui`), a shell in the project directory top right, `yam runs tail` bottom right (the audit lines of the current run as they arrive, over the event stream), and, when `$EDITOR` is set, the editor on the cockpit's open flow in a fourth pane; then `tmux attach`. Detaching leaves the service running until the last pane exits; `yam ui --tmux` again attaches. Without `tmux`: the cockpit alone, and one line saying the workspace needs tmux. The cockpit's status line shows the project, the run and the service address so the panes read as one. The layout is a small script in `tui`, run through `tmux`'s command line and nothing else, so Phase 15's process adapter can drive the same session as its first target.

MCP server (`@svatah/yam-mcp`, its own installable since PK-02): default profile foregrounds raw surface tools (`surface_connect`, `surface_snapshot`, `surface_act`, `surface_read`, `surface_check`, `surface_close`, each with an optional `intent` for metadata — Draft 2.25, SF-12); automation profile adds operation tools (`compile`, `lint`, `record`, `run`, `heal`, `bindings`, `results`, `workflow`). The `yam explore` trajectory mode requires intent per call to compile into a proposal; direct control does not. Supersedes the intent-required schema of Draft 2.24.

---

## 16. Sample applications, evals, tests

- `apps/sample-web`: as Draft 1 §13 with variants 1..20, plus a WebMCP-declaring page (P2) and a page with a canvas-only control for the vision fallback.
- Desktop conformance target (P2): the Yam app itself, built from its repository in CI on Windows and macOS runners and launched with `YAM_A11Y=1`. The desktop conformance flows are: create a project, open a flow, run it, open the result, use the API client. No separate sample desktop app is built.
- Desktop healing cases (Draft 2.8, T6.1's "healing variant subset" made concrete): the app gains `YAM_A11Y_VARIANT=1|2`, where variant 1 renames one screen tab and one button on the Project screen and variant 2 moves the Record screen's gateway control into a different panel; a binding recorded at variant 0 must relocalize on both through the desktop adapter with the same weights and threshold as the web healing eval, and the desktop conformance report records the outcome per case.
  *Changed 2026-12-09 (Yam 0.2.14):* variant 2 moves Record's **ways in** ("Record a new flow" and "Bind targets of …", `record-bind-flow`, which the case tracks) out from under the session panel and into its head (`record-session-head`), in a group of their own ("Ways in"), not the gateway. Since Record lost its tabs (224d3c00) every way into it starts a session, and a running session draws no gateway, so at variant 0 `app.heal.moved-panel` had nothing to record. Bind targets' Stop, the owner's first choice, is gone as soon as a bind ends, which on the gate's fixtures project (every target bound) is at once; the ways in are what Record shows from then on. The group puts the button one level deeper, the only move the atspi adapter can see (its role path names every ancestor "group" and it has no control path). The gateway stays where variant 0 has it.
- Evals: `compiler/golden.jsonl` (≥300), `grounding/cases` (≥150), `healing/variants.json` (≥20), `conformance/` (surface and runtime). `yam eval <suite> --report <path>` writes a Markdown report that the release workflow attaches to release notes (REQ-PKG-4).
- Healing eval ground truth (Draft 2.3). `apps/sample-web` stamps every interactive element with `data-yam-eval="<stable key>"`, identical across all variants. The eval reads that key outside the surface (a page script, never `describe()`), records it per binding at variant 0, and after relocalization compares the key of the proposed element with the recorded one. Outcomes: `recovered` only when the keys match and a re-synthesised candidate resolves uniquely; `wrong-element` when the keys differ; `not-found`, `ambiguous` as before. `bindings.ignoreAttributes` (config, default `["data-yam-eval"]`) removes the attribute from synthesis, fingerprints, and `native` so it can never help relocalization. The published percentage is over bindings that lost at least one candidate; the count that stopped resolving entirely is reported alongside, and both populations (with and without test-id attributes) are reported. A proposal whose key matches but which cannot be re-synthesised into a unique candidate is `unverified`, counted separately and never as a recovery.
- Timing assertions (REQ-COMP-2, REQ-NFR-4) run isolated from the browser suites or use a budget of at least three times the requirement; a timing test that fails only under parallel load is a defect in the test, not in the code.
- Grounding eval cases (Draft 2.5): only elements that carry a ground-truth key and appear in the surface snapshot are cases. Elements without a key, or outside the snapshot (for example `<datalist>` options, which belong to the vision fallback), are listed in `evals/grounding/fixture-answers.jsonl` for the fake gateway and excluded from the accuracy denominator; the report publishes the exclusion count and reason.
- Compiler eval configuration (Draft 2.6): `yam eval compiler` reads `compile.tier2` and `compile.tier3` from the golden project's own committed `yam.config.yaml` (`evals/compiler/project/`), which pins the local model and its digest; `--project` may override it. A tier that is requested but not configured is reported as `not measured` and excluded from the threshold, never scored 0/N.
- Run artifacts (`results.jsonl`, `summary.json`, `audit.jsonl`, screenshots, traces) are committed only under `evals/conformance/` and `reports/`. Every project directory ignores `runs/`, `.yam/`, and any absolute-path echo such as `var/`; a repository check enforces it.
- Unit and integration tests per package as Draft 1 §14, plus: surface conformance for every adapter; `bind()` record, run, and heal modes; host-generated specs run under Playwright Test with sharding; policy matrix (`stop`, `continue`, `compensate`); checkpoint and resume with hash mismatch; audit redaction; tool server end to end over MCP; trajectory compile of a captured session.
- The verification contract (Draft 2.8) is `pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint` from a clean checkout with no credential, on the current and the previous Node LTS; a red `typecheck` in any package fails the contract.

---

## 17. Changes from Draft 1

- Draft 2.7 (after Phase 5 verification): `Step.guard.target` (§3.2); compensating-story steps keep their own statuses (§8.3); `yam trajectory compile` in the command table (§15); the trajectory line shape and the proposal context hash (§13.4); `POST /record` gateway, 409, and decision deadline (§13.5); the app Record screen chooses the gateway and renders failures (§13.6).
- Draft 2.25 (surface-first mission, owner decision of 2026-09-07): `packages/surface-control` added as a shared operation dispatcher with session lifecycle and an operation catalogue generating CLI, MCP and service schemas — no compiler, recorder, gateway or service imports (§1, HLD §12); desktop navigation becomes Surfaces (default), Automations, Activity, Settings — Surfaces shows targets and sessions with no project required (§13.7); MCP default profile foregrounds raw surface tools with optional intent, automation tools enabled by profile (§15); intent is optional for direct control and never fabricated (SF-12); trajectory mode still requires intent. Superseded assertions: the Flows-first rail of §13.7 Draft 2.11; the intent-required MCP schema of §15 Draft 2.24; the project-required surface dispatch of §13.5.
- Draft 2.24 (the cockpit's keys and the workspace's size): the Flows screen binds `R` to `capture.start` and `b` to `record.start`, which Draft 2.23's split left pointing at one action under the other's name (§13.7); the cockpit reads a `^x` terminal binding, so the Data screen's `^s` save is reachable rather than declared and dead; `yam workspace` creates its session at the terminal's size and gives the cockpit 60 percent of the horizontal split, because tmux's default 80×24 left the cockpit pane at 40 columns, under its own 60-column minimum, with the inspector collapsed (§15.1). A screen's key table is checked against the action registry, which is what nothing did.
- Draft 2.24 (the MCP operations): the MCP server's operation tools are `yam_compile`, `yam_lint`, `yam_run`, `yam_record`, `yam_heal`, `yam_bindings`, `yam_results` (§13.4, §15). `yam_record` and `yam_heal` call `serviceRecord` and `serviceHeal`, the same entry points the local service calls, so an agent's binding and the app's are one implementation; `yam_record` takes `gateway: anthropic | fake` and never `human`, because an MCP session has nobody to click, and `yam_heal` defaults to `apply: false`. A test asserts the published list exactly and against the table in `docs/mcp.md`, the drift having gone unnoticed since Phase 4.
- Draft 2.23 (record is capture): the service gains `POST /capture` and `POST /capture/:id/stop` (§13.5), sharing one session slot with `POST /record` because both open the project's browser, and four `capture.*` events (§13.8); `ServiceApi.capture` runs through the same `captureIntoProject` the command line uses; the app's **Record** button captures (`capture.start`, key R) and **Bind targets** (`record.start`, key B) binds a flow that exists, both landing on the Record screen, which lists the sentences while a capture runs and says where the flow was written (§13.6, §13.7); the cockpit shows the same. Also: the surface contract gains the optional `observe(handler, {signal})` and the `observe` capability (§2.1, §2.4; eleven flags); an `ObservedEvent` is click, type (with `secret`), select, check, press, navigate (with `typed` when the adapter knows) or closed. The Playwright adapter's in-page observer (`packages/adapter-playwright/src/observer.ts`) stamps the element and calls an exposed binding; a click on a link or submit button, and a form's submit, are cancelled, the observations in flight awaited, and re-dispatched marked to pass, so the element is bound on the page it was on; the adapter also holds a document request while observations are pending. `YAM_OBSERVE` (a JSON array of actions) is the scripted person. The recorder's `capture()` (`packages/recorder/src/capture.ts`) turns events into sentences — `Click the sign in button`, `Type "…" into the username field`, `Type {input.password} into the password field` with `inputs: password: secret`, `Select`, `Check`/`Uncheck`, `Press`, `Go to` for a navigation the person typed — binds each element once through `entryFor` (provenance `human`/`capture`), ends with `The URL should contain`, and renders the flow file. `yam record` without `--flow`, `--all`, `--story`, `--rebind`, `--gateway` or `--force-production` is capture (`packages/cli/src/commands/capture.ts`): headed, asks the story's name at a terminal, Enter ends it, writes `flows/<story>.flow` and saves the store; without a person at a terminal it refuses naming `--flow` (`cannot-drive`); an adapter without `observe` is refused (`cannot-observe`). The front door names `yam record --all` for unbound targets; §15.1's record line and the catalogue row changed accordingly.
- Draft 2.22 (endpoints): the config gains `endpoints: { <name>: { baseUrl, storageState?, environment? } }` and `endpoint` (the default name) (§3.5); `loadConfig` applies the endpoint `YAM_ENDPOINT` or `endpoint` names to `app.baseUrl`, `app.storageState` and `environment` before any command sees the config, and refuses an unknown name naming the known ones; `--endpoint <name>` on every command sets `YAM_ENDPOINT` before dispatch (§15); `yam init` asks for the local endpoint and the remote ones, or takes `--name`, `--adapter`, `--url`, `--endpoint name=url[@kind]` and `--yes`; its first story is `Go to "/"` and a URL check (§15.1); the front door prints an `app` line with the base URL, the environment kind, the endpoint in use and the others. The example `init` writes carries a marker line; `yam record` names a stopped step's story as the example when it is one, and names a 4xx/5xx navigation as a page the application does not have (`packages/cli/src/scaffold.ts`); `init --force` retires the pre-2.22 example it wrote (`flows/sign-in.flow` under the old header); the human-gateway preamble says record performs the flow as written.
- Draft 2.21 (the human gateway and explore): `pick?` on the surface and the `pick` capability (§2.1, §2.4); the human gateway and the default rule (§11); `yam explore` (§13.4); the proposal on the front door, `explore` in the help text, two catalogue rows (§15.1).
- Draft 2.20 (the front door): §15.1 — the project state and the next verb, the one-screen help, per-command help, `check` and plan staleness, the diagnostics catalogue, `heal` on the last run, the session context group, the help topics, the no-internal-vocabulary check, and the tmux workspace; Phase 15's process adapter takes the workspace as its first target.
- Draft 2.19 (the desktop client is Yam): the client of §13.6 is `apps/desktop`, product name `Yam`, bundle id `com.svatah.yam`; the desktop adapters address the process `Yam` (§7.5); `YAM_APP_*` replaces `YAM_ADE_*`; `yam migrate --from-prototype` (§13.5, §15).
- Draft 2.18 (Yam): the umbrella package `@svatah/yam` carries the `yam` bin (§15); every other package is `@svatah/yam-<name>` and the import boundaries of §1 hold under the new names; project files are `yam.config.yaml` and `.yam/`, the environment prefix is `YAM_`, the schema `$id`s are under `https://yam.svatah.com/schema/` (§3); `legacy/` leaves and the migrate inputs are `evals/migrate/source/` (§16); Phase 13's packages of Draft 2.16 are now Phase 14's.
- Draft 2.17 (after Phase 12 verification): `capture.from` gains `url`, pattern 32's IR is the `set` subject, the set and resolver-failure rules (§3.2); the remaining one-sided sentences and `app.attach.serviceLock` (§4.2, Phase 13); the HTTP adapter registered as a surface (§2.4); Phase 13's packages marked planned in HLD §12 until they exist.
- Draft 2.16 (process and terminal, owner decision of 2026-09-06): the `process` surface kind and `adapter-process` (§2.4); patterns 34–38 and the multi-line `Type` in the pattern table (§4.2); `@svatah/yam-verify` and `yam eval self --catalogue` for third parties, and the six outside-surface checks moved to Yam's side (§13.9); Phase 13 added after the release.
- Draft 2.15 (after Phase 11 verification): tracked placeholders for the self project's optional directories, catalogue matching by ancestor titles and title, gate reports outside the tree, patterns 32 and 33 and the extensions to 19, 11 and `Type`, the HTTP and SDK self flows written (§13.9, §4.2); the Phase 10 windowless-launch finding withdrawn as a locked-display artefact (§7.5).
- Draft 2.14 (Yam verifies Yam, owner decision of 2026-09-05): the self-verification suite `evals/self`, the check catalogue, `yam eval self` and the two-sided parity gate at 100 percent agreement, the three oracles kept external, `app.launch`/`app.quit` and `Quit the app` (pattern 31), the Playwright adapter's CDP attach, desktop grounding (§13.9, §4.2, §7.1, §7.5); the verification contract becomes the gate plus its one-sided list.
- Draft 2.13 (after Phase 10 verification): app window-lifecycle debug log and a graceful quit route for the gate, the id rule exempts standard window chrome, default row selection, toolbar title budget, one-line selects, `availableWhen` on buttons, no secret-derived facts, screenshots outside the tree, a distinct bundle name for the test build, the flow editor and API request editing (§13.7); a timed-out probe is "could not tell" (§7.5).
- Draft 2.12 (after Phase 9 verification): fixtures recorded against a temporary copy, timestamps not relative text in state, cockpit panes sized to the terminal, audit detail and toolbar rules in the app, the accessibility audit covers every axe rule with axe run beside it in CI, `--capture`, `heal.run` on the Run screen, `POST /runs/:id/stop` (§13.7); the `ax/session` doctor check (§7.5).
- Draft 2.11 (builder surfaces, after the owner's design review): one headless screen model rendered by the app and by `yam ui`, the sidebar-workspace-inspector architecture, the command palette with action parity across palette, TUI, SDK and CLI, the design system on Radix with the approved tokens, the accessibility contract, `--json` for agents (§13.7); `@svatah/yam-sdk` generated from the OpenAPI description with Python and Java clients (§13.8); the approved mockups under `docs/spec/design/`.
- Draft 2.10 (after Phase 8 verification): the AX window read is an in-process `AXUIElementCopyAttributeValue` helper and the Apple-event form is struck; the cost line records accessibility calls, load average and CPU count; the gate retries a deadline once, waits for the previous instance to exit, and the bridge addresses the process that owns a window (§7.5); `onServiceOpened`, the CLI deploy under `Resources/yam`, launch through LaunchServices, named controls on the Project screen (§13.6); `eval finetune corpus` and the corpus-only export, `surface doctor` severities (§15).
- Draft 2.9 (after Phase 7 verification): the app never runs the CLI with its own binary, resolves a Node runtime and says which, opens `YAM_APP_PROJECT` on ready, and its smoke check runs against the packaged application (§13.6); the §7.5 budget is satisfied only by a measured snapshot of the project screen, whole-window reads or a native helper, the caller's deadline honoured, empty cases skipped and healing cases run at their own variant (§7.5); `dialog` steps arm the next dialog, with `W_DIALOG_UNARMED`, `W_DIALOG_NEVER_OPENED`, and an audit line for an unarmed default (§3.2, §4.2).
- Draft 2.8 (after Phase 6 verification): `dialog` args are `{ action, text? }` and adapters read `action` (§3.2); desktop bridges over `osascript`/PowerShell permitted with bulk reads and a 400-node, 10 s budget, `automationId` from `AXDOMIdentifier`, scoped screenshots (§7.5); `POST /migrate` into the open project (§13.5); the runtime suite validates a foreign runtime's artifacts against the schemas, the fixture is a projection, the desktop suite is a second case list (§14); `surface doctor`, `eval finetune export`, and the desktop gate script in the command table (§15); desktop healing cases through app variants (§16); `pnpm -r typecheck` joins the verification contract (§16).
- Draft 2.6 (after Phase 4 verification): assertion aliases for the `Expect … to …` and `Verify / Check that / Assert that` forms (§4.2); story inputs for heal replay (§10); the compiler eval reads a committed golden-project config and reports unconfigured tiers as not measured (§16); BiDi attach must not create a second session on a driver-hosted endpoint (§7.3).
- Draft 2.5 (after Phase 3 verification): the target dictionary is built from parsed binding files and `W_BINDING_NO_PHRASES` (§4.3); base URL and storage state precedence for every session-opening command (§15); `bind()` model grounding registered by the CLI (§9.2); `GET /plan` (§13.5); CommonJS app bundles, the Electron hoist pattern, and the Vite pin (§13.6); grounding-case exclusions and the run-artifact hygiene rule (§16).
- Draft 2.4 (after Phase 2 verification): run-block semantics (§4.1); `failure.session` on step results (§3.4); executor collaborators injected and flow-start navigation stated (§8); host context from the worker-scoped browser (§9.1); both replayers perform the flow-start navigation and verify the page (§10); service `ServiceApi` injection, input validation on `/run`, signatures on `/project` (§13.5); `unverified` eval outcome and the timing-test rule (§16).
- Draft 2.3 (after Phase 1 verification): `runtime` stays in module (b); `Replayer` plugin in the healer (§10, §12); `playwright-test` is module (a) `bind()` only, the flow host moves to `host-playwright` (§1, §9); `bindings-cli` package for module (a) commands (§1); `bind()` import path corrected (§6.5); healing eval must verify recovery against a ground-truth key and report both populations (§16); `bindings.ignoreAttributes` config.
- Draft 2.2 (after Phase 0 verification): `Step.custom.targets` for Tier 0 `target` placeholders (§3.2, §5); import boundaries must resolve TypeScript sources, cover dynamic imports, and be backed by a package.json dependency-graph test (§1).
- `Driver` replaced by the published `AgentSurface` (§2) with normalised snapshots, `locate`, `describe`, `state`/`restore`, capabilities, and wire schemas.
- Packages regrouped by layer and by module (a)/(b)/(c); import boundaries extended for module (a) independence.
- IR gains `guard`, `custom`, `invoke`, `sideEffect`; `Story` gains `signature` and `meta.onFailure`/`idempotent`; `TargetRef.scope` gains `desktop`/`window`; `Candidate.by` gains `accessibilityId`, `resourceId`, `automationId`, `controlPath`, `webmcp`; `StepResult.status` gains `aborted`; `FailureClass` gains `guard`; new `AuditLine`, `Checkpoint`, `Invoker`, `Signature`.
- Tier 0 custom typed steps (§5).
- `bind()` API and record/run/heal modes for plain Playwright tests (§6.5), healer plugin interface (§10), bind-failure input to the healer (§12).
- Playwright Test host (§9).
- Policies, guards, checkpoints, resume, audit in the executor (§8).
- Workflow, tool, and trajectory behaviors (§13); BiDi, Appium, desktop adapters (§7); conformance suites (§14); CLI additions (§15).
- Draft 2.1: local service (§13.5) with OpenAPI description; new app client structure (§13.6) built to the vision with the prototype as blueprint; prototype database import at P2; Electron accessibility note (§7.5); the app replaces the sample desktop app (§16).
