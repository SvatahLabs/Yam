# Wave 2U — progress record

The evidence the [wave 2U prompt](../wave-2u-implementation.md) asks for, in [wave 2's](wave-2.md) format: per task, its status and commit, the commands that demonstrate each item, what they showed, how "shown failing" was done, deviations and known gaps.

**Where it was done.** This Mac: an Apple M3 Ultra (28 cores), macOS 26.6.2, Node 22 through mise, pnpm 10.30.2. Branch `computer-control-wave-2u`, cut from `computer-experiment` at `559ff10` on 2026-10-11. Local only: nothing pushed, merged, tagged or published, and `computer-experiment` was not moved.

## The owner's answers

Asked once, at the start, on 2026-10-11, each with a recommendation. The glossary below was drafted before asking.

| Question | Recommended | Answer (date) | Where it is done |
|---|---|---|---|
| Visual direction | Keep the palette and components; fix layout, structure and words | **Also a visual refresh** (2026-10-11), against the recommendation. Read with EX-01 (one palette, the site's) and "Not in scope" (no new component library): the refresh restyles the existing `@svatah/yam-ui` pieces and tokens; it adds no library | |
| The glossary and renames | The draft below | **All as drafted** (2026-10-11) | |
| People for CA-X08, and when | The owner and at least three others | **The owner alone; record the gap** (2026-10-11): no one else is available. The three other people are a recorded gap with a task in a later wave | |
| W2-15: a request raised on another broker | The app and the cockpit follow every broker on the account, as `yam access watch` does, and answer through the broker that asked | **As recommended** (2026-10-11) | |
| W2-16: one agent's requests crowd out another's | Keep ten new requests a minute overall; cap any one configuration at four of them | **As recommended** (2026-10-11) | |
| W2-17: rotating names gets fresh writer budgets; unattributed callers share one | Also charge an unpaired server's writes to its process; give scripts started from a person's terminal a budget of their own | **As recommended** (2026-10-11) | |
| W2-35: a grant naming Yam for scripts may last ten years | No grant naming Yam lasts longer than an hour, unless it is to a paired agent | **As recommended** (2026-10-11) | |
| W2-38: the person's terminal and every script share the holder `yam cli` | The person's terminal holds under a name of its own, "You (terminal)" | **As recommended** (2026-10-11) | |
| Driving the packaged app on this Mac's screen | Yes, while the display is unlocked (unlocked at 2026-10-11 start: `IOConsoleLocked` false) | **Yes** (2026-10-11), while the display is unlocked | |

## Glossary draft (CA-X06), for the owner

The word the code and the command line use stays as it is: only the words a person sees on screen change, and only where the owner says so. "Keep" means the word is kept and explained where it first appears.

| Concept | Code word | Seen today | Proposed word a person sees | Why |
|---|---|---|---|---|
| The thing Yam drives: a page, an application, an API, a program | surface | "Connect surface", "connect a new surface" | **what you connect to**, named by its kind: *a page*, *an app*, *an API*, *a program*. The button is **Connect** | Nobody arrives wanting a "surface"; they want a page or an app |
| How Yam reaches it | adapter | "Adapter", `playwright, http, ax, appium, process` | Chosen for the person; under **Advanced** as **Connect using**, with words: *Browser*, *This Mac's accessibility*, *Phone or emulator*, *Web API*, *Program* | Adapter names are internal vocabulary (EX-04) |
| An open connection | session | "Session", "No session is open" | **Keep: session** | Familiar; breadcrumb stops repeating it |
| The ways of working | Record / Say / Do | "Record Say Do", "nothing connected · do" | **Keep the three**, each with one line: *Record: Yam writes down what you do*, *Say: tell Yam a step in words*, *Do: act without writing anything down* | Short and already in the docs; they need explaining, not renaming |
| The process that decides what agents may do | broker | "Brokers · a stop reaches every one", "67187 · this one" | Not shown when there is one. When there are several: **Yam running for** *<project or folder>*, with the path a hover away | A person needs to know a stop reaches every copy, not what a broker is |
| The background service | service | "service 127.0.0.1:61561" | **Yam is running** (address under *Details*) | An address is not a status |
| A permission a person gave | grant | "0 grants", "Grant a permission" | **permission**; the verb is **Allow** (*Allow an agent to…*) | "Grant" as a noun is jargon |
| A permission identifier | `program.start`, `app.drive` … | "asked: program.start npm run build" | A sentence: *start a program*, *use an app* | EX-04 |
| Handing a session to an agent | share | "No session is shared" | **Keep: share** (*Share with an agent*, *Stop sharing*) | Plain already |
| Giving an agent a lasting identity | pair | "http · unpaired · verified" | **Keep: pair** (*Paired*, *Not paired — it named itself*) | Familiar from Bluetooth; the mark is what matters (W2-13) |
| Who holds a target | holder | "held by yam cli" | **In use by** (*In use by you, in a terminal*) | "Holder" is a lock term |
| A caller Yam cannot attribute | unattributed | "Unattributed command line · pid …" | **An unnamed program** (pid under *Details*) | EX-04 |
| A request | request (`AR_…` id) | "Request AR_45D98AD0…" | **Request from** *<agent>*; id behind *Copy id* | EX-04 |
| Who asked | principal / agent label | "Claude Code (MCP) · ~/Workspace/…/control-wave-2" | The agent's name, **in** *<folder name>* when two share a name; the full path a hover away | Paths are noise unless they tell agents apart |
| A time | ISO timestamp | "2026-10-10T23:52:34.903Z" | Relative: *in 9 minutes*, *2 minutes ago*; exact time a hover away | EX-04 |
| Watching views | cockpit / watch | "Yam, 0 cockpit, 0 watch" | *Requests also show in: Yam* (only the places that are open) | Counts of zero are noise |
| Stopping every agent | stop | "Stop every agent", "Let agents act again" | **Keep** | Plain already |

## The wave 2U tasks

### CA-X01 — measure what a person sees

**Status: done.** Three passes, each in the gate, each held to a ledger of what the app as wave 2 left it does wrong. A finding not on its ledger fails as new. A ledger line no longer seen fails until it is taken off. So each ledger only shrinks, and at the wave's head all three are empty.

**What each pass reads, and where it runs.**

| Pass | What it drives | Where it is | In the gate |
|---|---|---|---|
| The app over fixtures | The real renderer, built by the product's Vite configuration (`surfaces-harness.vite.config.mjs`, which `renderer-bundle.test.ts` keeps identical), in Chromium. A fake service answers from recorded fixtures: `fakeService` behind HTTP, routed by the generated client's own `ENDPOINTS`, on the page's own loopback origin, so the CSP and the fetches are the packaged app's. The bridge is stubbed as `surfaces-dogfood.mjs` stubs it. The clock is fixed at 2026-09-09T18:45Z. | `apps/desktop/test/see.test.ts`, `test/see/` (`host.ts`, `states.ts`, `run.ts`, `findings.ts`, `measure.mjs`), ledger `test/see/ledger.json` | `pnpm -r test`, with no packaged build |
| The packaged app | The packaged "Yam Test" app, over CDP on a throwaway profile, against a live service and broker, as `shell.spec.ts` drives it. 11 screens plus a request waiting over Session, at both sizes (`Emulation.setDeviceMetricsOverride`) and both themes (`emulateMedia`). | `apps/desktop/test/shell.spec.ts` "what a person sees on the packaged app…", ledger `test/see/ledger-packaged.json` | `pnpm -r test` whenever a packaged build exists |
| The cockpit | The golden frames at 80×24 and 120×40, which `golden.test.tsx` renders from the app and fails on any difference: 33 frames. | `packages/tui/test/see.test.ts`, ledger `test/see-ledger.json` | `pnpm -r test` |

**The rules.**

- Geometry, in the page (`measure.mjs`):
  - *overlap*: two controls' boxes cross; a control crosses text that is not its own; text crosses text; or a click at a control's middle lands on another element. A modal covers by intent.
  - *clip*: text cut by a box that hides its overflow, an ellipsis or a line clamp. A shortened value is allowed when its whole is a `title` away and a `[data-copy]` control is beside it.
  - *reach*: a control inside a box that hides its overflow and cannot scroll, or outside the window with nothing to scroll to it.
  - *target*: under 24×24 with its 24 px circle meeting another control (WCAG 2.2, 2.5.8). Inline links in a sentence are exempt.
- Words: `@svatah/yam-screens` `words.ts`, applied to every drawn string (text nodes, an element's joined text, `aria-label`, `placeholder`; not `title`, which is where exact values live). The rules:
  - adapter names;
  - permission identifiers (the contract's list, held equal by `tools/repo-checks/test/words-permissions.test.ts`);
  - wave, task and requirement ids;
  - process ids;
  - temporary, home and repository paths;
  - ids as labels;
  - target keys;
  - ISO times;
  - exception text;
  - the service's address as a status.

  Commands (`code`, `kbd`) keep their command words. The person's own content and an ask's scope (`data-yours`) are theirs.
- Cockpit: *overflow* (wider or taller than the terminal), *size* (the status line ends with the terminal's size, T10.4, W2-43), *cut-pane* (a pane drawn as its top border alone, W2-41), *cut-text* (an ellipsis in the status line or inside a request), and the same words check. The fixtures' scopes, file text and project folder are exempt.

**The states the fixtures produce** (`states.ts`; 30, each at 1280×800 and 1440×900, light and dark = 120 measurements):

| EX-03's state | States |
|---|---|
| empty | `session-empty`, `access-quiet`, `flows-empty`, `runs-empty`, `bindings-empty`, `api-empty`, `import` |
| one item | `session-one`, `runs`, `heal`, `api`, `settings` |
| many | `session-many`, `access-many-requests`, `flows`, `bindings`, `agents`, `data` |
| long names | `session-requests-many` (an ask longer than any window; a label carrying a working directory; a lookalike name) |
| an error | `session-connect-failed` (the browser this build drives is missing: the broker's own text), `access-unreachable` (the broker refuses connections), `run` (a failed step), `welcome-failed` (the project did not open) |
| a request waiting | `session-request`, `access-one-request` |
| stopped | `session-stopped`, `access-stopped` |
| a view that is not a person's | `access-not-a-person` |
| modes | `session-record`, `session-say` |

The packaged leg's states are live: `session`, `session-record`, `flows`, `runs`, `bindings`, `agents`, `api`, `data`, `import`, `settings`, `access`, and `session-request` (an agent introduced to the suite's broker asks; the panel is read after its guard, then denied).

**On the app as wave 2 left it** (`computer-experiment` `559ff10`, this Mac, load 5–27, warm). The reports are in `.local/reports/2026-10-11-computer-control-wave-2u/x01-baseline/`, with a screenshot of every state.

| Pass | Findings | By rule |
|---|---|---|
| App over fixtures | 311 | clip 135, overlap 43, reach 9; words: adapter-name 40, service-address 29, id-as-label 14, path 14, permission-id 9, iso-time 6, process-id 4, target-key 4, exception 3, task-id 1 |
| Packaged app | 133 | clip 61, overlap 20, reach 3; words: adapter-name 14, id-as-label 12, service-address 12, path 6, iso-time 1, process-id 1, permission-id 1, exception 1, task-id 1 |
| Cockpit | 38 | cut-text 17, cut-pane 2, size 1; words: permission-id 6, id-as-label 5, target-key 3, adapter-name 2, iso-time 1, exception 1 |

The Done line's three, named:

- **Session's address field under *Adapter*:** `session-empty · overlap · #surfaces-url × #surfaces-adapter`, in every Session state and on the packaged app (`packaged:session · overlap · #surfaces-url × #surfaces-adapter`).
- **The Access screen's ids, paths and timestamps:**
  - `access-one-request · words:id-as-label · "ar_7f3c"` (the inspector's "Request ar_7f3c");
  - `words:iso-time` (the expiry, `2026-09-09T18:51:30.000Z`; a grant "until 2026-09-09T20:00:00.000Z");
  - `words:process-id · "4121 · this one"`;
  - `words:path` (the brokers' `<home>/Library/Application Support/yam`, `/tmp/agent-state`, and an agent labelled with `~/Workspace/…`);
  - `words:permission-id` (`app.drive TextEdit`).
- **The status line's exception:** `session-connect-failed · words:exception · "browserType.launch:"` and `words:path · "/Users/"` on `#status-context`. The same text also overlaps the inspector (`overlap · #inspector-agent dt "Checked" × #status-context`).

The packaged pass found one thing the fixtures do not produce. After a request is denied, the status line says "Denied ar_77062db5…" on every screen until something replaces it.

**How "shown failing" was done.** In two ways:

- *On today's app.* The ledgers are exactly what each pass finds at `559ff10`, as listed above.
- *Per rule, on a broken page.* `apps/desktop/test/see-rules.test.ts` covers every geometry rule with a page broken in one way: the address field under the menu, a control under a panel, text over text, a cut label, an ellipsis, a shortened value with and without its copy control, a control past a non-scrolling box and the same inside a scrolling one, small targets with and without room. Every words rule has a sentence that breaks it. A clean page and a person's sentence pass: 25 cases. `packages/tui/test/see.test.ts` "each cockpit rule bites" has six frames.

Commands:

```
cd apps/desktop && npx vitest run test/see.test.ts test/see-rules.test.ts     # 26 passed, ~65 s at load 5–27
YAM_SEE_REPORT=<file> YAM_SEE_SHOTS=<dir> npx vitest run test/see.test.ts       # the report and a screenshot per state
pnpm --filter @svatah/yam-desktop package:test && cd apps/desktop && npx playwright test test/shell.spec.ts -g "what a person sees"   # 1 passed, 46 s
cd packages/tui && npx vitest run test/see.test.ts                              # 7 passed
cd tools/repo-checks && npx vitest run test/words-permissions.test.ts test/self-catalogue.test.ts
```

**Is the pass stable?**

- Fixtures: two runs gave the same 311 keys.
- Packaged: a live app's ids, ports, process ids and temporary names change on every run. Keys normalise them (`stableKey`), and two runs then gave the same 134 keys.
- The packaged agent gets a run-unique name, because three denials of one name in five minutes make the broker stop asking.

**Deviations.**

- The Done line says the geometry pass runs "over the packaged app's DOM … on every screen and every state the screen fixtures produce". The fixture states run in the built renderer in Chromium, which is the same bundle the packaged app loads, because a fake service cannot be put behind the packaged app's real service. The packaged app gets its own pass over the states a live service and broker produce (EX-N1). Both are in the gate.
- `shell.spec.ts` loads the measurement with `import()`: `apps/desktop` is compiled to CommonJS by Playwright, and the screens package is ES modules only.
