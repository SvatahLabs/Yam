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

### CA-X02 — shapes that cannot overlap, and the visual refresh

**Status: done for geometry.** Every geometry finding is gone from both app ledgers. What is left on them is words, which CA-X03 to CA-X06 own.

**The pieces** (`packages/ui/src/components/layout.tsx`, exported from `@svatah/yam-ui`, on the component sheet under "Layout"):

| Piece | Props | What it replaces | Used by |
|---|---|---|---|
| `FieldRow` | `id?`, `label` (the group's name), `actionsEnd?`, children | Ad hoc flex rows whose inputs kept a 200 px minimum inside boxes allowed to shrink (W2-33) | Session's connect form (CA-X03); the component sheet |
| `Shortened` | `id`, `label` (names the Copy button), `value`, `shown?`, `monospace?` | Values cut with an ellipsis and nothing to get the whole | Ids and paths behind *Copy id* (CA-X04) |
| `ShedBar` | `id?`, `label`, `onShed`, `watch`; candidates marked `data-shed-order` | The Toolbar's private shedding loop | Every screen's toolbar (`parts.tsx` `Toolbar` keeps its order rules and lets `ShedBar` measure) |
| `StatusLine` | `id`, `label`, `message`, `tone?`, `details?`, `action?` | A one-line `<span>` that cut a sentence at the window's edge | The shell's status line; errors (CA-X05) |
| `EmptyState` | `id`, children (the sentence), `action?` | Bare `<p class="sv-empty">` with no button | Zero states (CA-X03 to X05) |
| `Section` | `id`, `title`, `note?`, `actions?`, children | 10.5 px small-capitals labels over raw tables | Settings' Appearance; Access (CA-X04) |

`Table` gained `Column.floor` and a `.sv-table-wrap` that scrolls sideways when the floors do not fit. Cells wrap, anywhere if a value has no spaces, instead of hiding what does not fit.

**What else moved.**

- **The request panel is docked**, not floating. It was `position: fixed` over the workspace's bottom right, and its buttons sat on Session's adapter list (`overlap · #request-panel-allow-disconnect × #surfaces-adapters-other …`). It now has its own grid row above the work and the inspector, and is hidden by `:empty` when nothing waits and nothing was just allowed.
- **The question box** (`AskOverlay`, `ConfirmDialog`) is a centred modal over a scrim. It was absolute in the window's corner.
- **The toolbar** is the title over a subtitle that wraps, with one row of controls beside them that sheds into the palette. The subtitle, where a screen says its state, was cut with an ellipsis whenever the buttons needed the room.
- **The status line** wraps, and its row is as tall as its sentence.
- **The top bar** lost two crowding items. The appearance chooser moved to Settings (where a choice made once belongs; the palette still offers it). The service's address became "Yam is running" in the status line, with the address a hover away. The breadcrumb no longer says "Session / Session".
- **Code and tree lines scroll** sideways instead of being cut. The tree's words had sat in the code line's 44 px number column, and were always cut.
- **Tab panels** shrink and scroll, so a long flow no longer pushes Lint out of the window.
- **Toolbar selects** show their whole choice.
- **The page's 8 px body margin** is gone. It had pushed the 100vh app's bottom 8 px below the window in every screenshot since the first.
- A repository check (`tools/repo-checks/test/layout-positioning.test.ts`) lists every rule that takes an element out of the flow, each with its reason. Anything else fails, and so does an inline `position: absolute`. The list is the visually-hidden helper, the two modals, a switch's knob, and the preview's highlight box.

**The visual refresh (the owner's answer, 2026-10-11).** This is the same components and tokens, restyled. No component library was added (EX's "Not in scope").

- The density is 14 px text, 32 px controls, 6 and 10 px radii, 9 px row padding, a 52 px top bar and a 34 px status line. It was 13, 28, 4 and 7, with 44 and 28. `METRICS` and `TYPE` are in `@svatah/yam-ui-tokens`, LLD §13.7 says so, and `tokens.test.ts` holds it.
- Headings, labels, table headers, rail sections and panel heads are in sentence case at reading size. The 10.5 px `all-small-caps` treatment is retired everywhere (`screen-reader.test.tsx` now fails if either kind of capital comes back), and `Table` draws its caption and headers in sentence case.
- The primary action, the active mode, a checked box and an on switch are in the brand `--yam` with `--yam-ink`. They were the focus `--accent`, which the tokens' own note reserves for focus.
- Sections are cards with room around them. Pills are in the sans face.

**Shown.** The fixture leg went from 311 findings (geometry: clip 135, overlap 43, reach 9) to 95 (geometry: none). The packaged leg went from 133 (clip 61, overlap 20, reach 3) to 37 (geometry: none). The commands are CA-X01's, run at this commit on this Mac at load 8–17, warm. In the suite on the packaged app:

- "a person revokes what they just allowed" first failed here. Docking the panel had unmounted it with the request, and the receipt with it. It passed once the dock stayed mounted.
- Three toolbar cases asserted the old 40 px, one-line, title-cut bar. They now assert the rule as it stands: one row of controls, never squeezed, never wrapped, nothing cut, and the title's floor on the heading block.

**Deviations.**

- *A rule in the pass was wrong, and is corrected here.* The clip rule kept walking past a box that scrolls to an outer box that hides its overflow. So text reachable by scrolling, such as the lower rows of Access's sections, counted as cut. It stops at the first box that scrolls now. The CA-X01 baseline was measured with the old rule. The end of this record re-measures `559ff10` with the final rules, so the before and after are compared like for like (EX-N3).
- Draft 2.12 §13.7 says "a long title truncates". EX-03 (nothing is cut unless its whole is a hover away and can be copied) is the newer P0 and wins: a long title wraps.
- Appearance moved from the top bar to Settings.

### CA-X03 — Session, task first

**Status: done**, except the people half of the Done line ("the connect task succeeds unaided for four of five people"), which is CA-X08's.

| What the task has to answer | Answer |
|---|---|
| The connect form's words and order | **What do you want to connect to?** with four choices in words: *A page*, *An app on this computer*, *An API*, *A program*. Below them is one line on what Yam will do with the choice. Then the field, labelled for the choice (*Address of the page*, *Name of the app*, *Address of the API*, *Program to run*), and **Connect**, the one primary action. *Show the browser while Yam works* appears for a page. **Advanced** comes last. In tree order: the four choices, the field, Connect, the option, then Advanced (`first-task.test.tsx`, AX-01). A choice is disabled only when the broker answered and nothing for it is ready. With no answer every kind stays offered, and connecting says what happens. |
| What *Advanced* holds | **Connect using**: only the ways that suit the chosen kind, named in words (`ADAPTER_WORDS`: *Browser*, *A browser that is already running*, *This Mac's accessibility features*, *Web API*, *Program in a terminal*, *Phone or emulator*). It defaults to *Chosen for you*, the first of the kind's ways that is ready. |
| How the open-sessions list names a session | By what it is: *Page · 127.0.0.1:4173/checkout*, *App · TextEdit*, *API · api.example.com/v2/orders*, *Program · python3* (`sessionName`). The broker now keeps a `label` for each session: an address without its query, fragment or credentials (W1B-32), an app's name, or a joined browser's endpoint. Who has it is a second line under the name. The id is in the inspector, behind *Copy id* (EX-04). |
| What a session whose browser did not start shows | **It is not listed.** `dispatchConnect` made the store's record before it opened the surface, and when the open threw it returned the error and left the record, which every list showed as *ready* (the owner's screenshot). It now removes the record and closes the surface. The failure itself is the status line's to say in words; that is CA-X05. |
| Modes | Kept, as the owner chose: *Record*, *Say*, *Do*. Each says what it does beside the strip (`SESSION_MODE_WORDS`): "Yam writes down what you do, as steps you can run again"; "Tell Yam a step in words, and it finds what you mean"; "Connect, look and act, without writing anything down". |
| The breadcrumb | "Session", once. It was "Session / Session" (CA-X02's shell change). |

The subtitle says what is connected ("Nothing connected yet", "Page · 127.0.0.1:4173/checkout"), with the mode in words where it changes what Yam does ("· ready to record", "· saying steps in words"). It used to say "nothing connected · do". The action labels are now "Connect" (was "Connect surface") and "Check again" (was "Recheck targets"). The palette fixture is edited by hand to match, as it is meant to be. **What you can connect to here** lists the four kinds, ready or not, in words. **Not ready on this computer** says what each of the rest needs, in words (`notReadyWords`), with the install command where the broker has one. The cockpit says the same (`rows.ts`): sessions by name, the kinds with *ready*, *not here* or *unknown*, and **Ways to connect** in words.

**Shown failing.**

- *At the base:* `packages/surface-control/test/connect-honest.test.ts` (3 cases).
  - "a session that did not open is not a session": with `559ff10`'s dispatcher, `sessions.list()` still held the session.
  - "a session carries what it was opened on": the labels were `undefined`.
  - "never keeps an address's query…": the label kept no query.

  All pass after the change.
- *On the packaged app:* `shell.spec.ts` "a page connected from the form is named by what it is, and Advanced was never needed (CA-X03)" chooses *A page*, types the sample app's address, presses Connect with Advanced closed, and finds *Page · 127.0.0.1:<port>/booking* in the list and in the inspector, with *Browser* and not `playwright`.
  - Against the workspace's broker built before this change, the list said "Page 1, Page 2": no label, and the session whose open failed was still there.
  - It passes after a rebuild.
- "a filled connect form connects" additionally checks that the failed connect to port 65535 leaves no session listed.

**Measured** (CA-X01's passes, this Mac, load 8–17): the fixture leg went from 95 to 58 findings, the packaged leg from 37 to 25. No Session finding is left but the status line's exception (CA-X05) and the chip's target key (CA-X04). The cockpit's words findings for Session are gone.

**Deviations.**

- *A program*: the broker's connect takes a program's name and no arguments (`app` with the process adapter). The field says *Program to run*, and arguments go in a project's `app.launch.args`, as the adapter already says.
- After Connect, the packaged app does not always select the new session, so the case selects its row as a person would. This is recorded, not changed.
- The guide (`docs/guides/use-the-app.md`) is brought into line for Session. Its wave 5 pictures are marked as from before this redesign; the contact sheet (CA-X07) is the screen as it is.

### CA-X04 — Access, the request, the chip, the tray and the notification, in a person's words

**Status: done for the screens**, in the app and the cockpit. The carried decisions (W2-15, W2-16, W2-17, W2-35, W2-38) follow in commits of their own, recorded below. The people half of the Done line is CA-X08's.

The words live in the model (`packages/screens/src/screens/access-words.ts`), so the app, the cockpit and `--json` say the same thing.

| What the task has to answer | Answer |
|---|---|
| A single ask | "**Claude Code** asks you · Wants to *start* `bash -c npm run build` · *high risk* A program runs as you. A program that runs other programs runs anything." Then the agent's own words, quoted under "In its own words", then the everything sentence for a shell. The answers: *Allow until it disconnects*, *Allow once*, *Deny*, *More answers*. "Nothing is allowed unless you answer. It goes away in 7 minutes." The verb comes from `PERMISSION_WORDS`, and the scope is shown exactly as asked in a code face (`data-yours`: never reworded, never cut). |
| Many asks | Every ask is a line of its own, in the panel, the list and the inspector: "open `https://docs.example.com`", "use the app `TextEdit`", "put files into a page from `~/Documents/invoices`". The panel says "*n* more waiting on Access". |
| A long ask | The scope wraps at any character and is never cut (`overflow-wrap: anywhere`). In the cockpit it wraps under its verb, and a request longer than the overlay is read with `j`/`k` before `o`/`t` will take an answer (W2-14 and W2-42, kept). |
| A paired agent | No mark, and *Allow always* is under *More answers* (D7). |
| An unpaired agent | "not paired — this is the name it gives itself", beside its name everywhere it is named, and no *Allow always*. |
| A name that looks like another's | Shown as it came ("Claude Cоde", with a Cyrillic о), with the unpaired mark. The broker's record decides paired, never the letters (W2-13). Cockpit frame: `request-lookalike-80x24`. |
| The chip's five states | "No agents"; "2 agents connected"; "1 request waiting"; "Claude Code is using TextEdit"; "Agents stopped". It is in words at every width: it was a dot below 1360 px, which is the default window. "Access not checked" when Access did not load. |
| What Access shows by default | **Waiting for you**; **Agents** (name, "Known by" *its pairing* or *the name it gives itself*, state, Stop); **What agents may do** (the permission as a sentence, "For how long" in words with an end time said relative to now, where it came from, *Take back*); **Sessions you shared**; **This computer's permissions** (states in words: allowed, not allowed, not known, waiting for your answer). |
| What it keeps out of the way | Ids are behind *Copy id* (`Shortened`). Times are relative, with the exact time on hover. An agent's working directory shows only when two agents share a name ("Claude Code in computer-control-wave-2"), and the whole label is on hover. **Copies of Yam on this account** appears only when there is more than one, with why: "Each copy keeps its own record of who may do what, so an agent may be allowed in one and not another. A stop reaches every one." |
| The cockpit at 80×24 | `request-80x24` (three asks, one long, unpaired), `request-paired-80x24`, `request-lookalike-80x24` and `access-person-80x24`: every ask whole, the same words. With a request open on a short terminal, the screen behind is one line, "The screen is behind this request · esc goes back to it" (W2-41). The status line drops the service's address and gives up the subtitle, then the holder, then the stream's state, but never the chip or the size (W2-43). `^o` with a request open keeps it (W2-40). |
| The tray and the notification | The tray's lines were already words. The notification names the agent and what it wants (W2-36): "Claude Code asks you" / "It wants to start npm run build. Open Yam to answer; nothing is allowed until you do.". An unpaired client is marked "(not paired: this is the name it gives itself)", and further asks are counted ("…, and 2 more"). The broker's request event now carries the asker's label to the person's views. The first request's notification is also macOS's question whether Yam may notify. What the system answers is kept by the main process: shown means *on*, failed means *off* with the system's reason. Access says it under **You → Notifications**, with what to do when it is off. Electron 44 has no call to read the permission before anything is shown, so it is *not known* until then. |

The action labels became "Take back a permission", "Allow an agent to do something", "Check this computer's permissions again", "Ask this computer for a permission", "Open a permission's setting" and "Bring this copy of Yam under the app". The palette fixture was edited by hand to match. When the app's answers are inert, the note points to `yam access watch`, which shows the request and takes an answer, instead of `yam access approve <id>`, an id to copy by hand.

**W2-47** (the model's per-agent counts by label): they now count by the principal's id or its configuration. `packages/screens/test/access.test.ts` "an agent's counts are its own" makes two agents with one label: with the label-matching code put back, the twin got 2 grants (*expected 2 to be 0*). Restored, it passes.

**Shown failing.**

- The words findings on Access, the chip and the request (ids, ISO times, process ids, paths, permission ids, target keys) were on the CA-X01 ledger and are off it now. The fixture leg went from 58 to 13 findings, the packaged leg from 25 to 19, the cockpit from 38 to 4. None that remain is Access's.
- `residency.test.ts` "names the agent and what it wants…" fails against `559ff10`'s `notificationFor`: its title was "An agent is asking".
- The cockpit's W2-40/41/43 cases are its golden frames, read by `see.test.ts`. At `559ff10` they found `request-80x24 · cut-pane` (×2) and `access-person-80x24 · size · status line`, and now find neither.

**Deviations.**

- *Notifications*: on is known only once one has been shown, and off once one has failed. There is no earlier reading in Electron 44, and Yam does not show a notification just to find out.
- The app no longer offers `yam access approve <id>` on the inert note (EX-04); `yam access watch` does the same job without an id.

#### The carried decisions, as the owner answered (2026-10-11)

Each is a commit of its own, shown failing at the base and passing with the change. The design now says each one.

| Finding | The answer | What changed | Shown failing | Commit |
|---|---|---|---|---|
| W2-15 | The app and the cockpit follow every broker on the account, as `yam access watch` does, and answer through the broker that asked | The service's person-only `GET /access` adds the requests waiting on every other registered broker, asked as the app and marked `elsewhere`. Approve and deny go to the broker the request waits on. The service follows every broker's events and looks for new brokers every 15 s. The cockpit does the same through its own connection. The panel says "on another copy of Yam on this computer". No other broker is asked for a caller that is not the person. | `every-broker.test.ts` (two fake brokers): at the base, the person's status carries only its own request. On the packaged app, the `shell.spec.ts` W2-15 case starts a second broker in the suite's registry, sees its request with the mark, denies it, and reads "denied" there. Design §6. | `fcf7521` |
| W2-16 | Ten new requests a minute overall, and at most four from any one configuration | `NEW_PER_CONFIGURATION_PER_MINUTE = 4`, by configuration, which a renamed or reconnecting client keeps | `requests.test.ts`: the fifth request from one configuration was taken at the base. Now it is refused while another agent still asks. Design §7.4 and T5. | `439ec66` |
| W2-17 | Charge an unpaired server's writes to its process as well, and give scripts started from a person's terminal a budget of their own | `Principals.writersOf` names every budget a connection counts against, and the broker refuses past any of them | `audit-writers.test.ts`: at the base, a client rotating names on one process was never refused in 300 calls, and the person's script was refused after an escaped process spent the shared budget. Both are reversed now. Design §9. | `0217c88` |
| W2-35 | No grant naming Yam lasts longer than an hour, except to a paired agent | The broker refuses `--until` beyond 1 h (and *until it disconnects*) for a grant on Yam to an unpaired principal | `ownership.test.ts`: `--until 3650d` got 200 at the base and gets 400 now. 1 h is kept, and a grant on TextEdit is unchanged. Design §10.2. | `62ea012` |
| W2-38 | A person's terminal holds under a name of its own | The broker gives a person's terminal "You (terminal)" when it names no holder or the command line's default. W2-32 already refuses that name to scripts. | `ownership.test.ts`: at the base the holder read "yam cli" and a script's act with the same default went through. Now it is "You (terminal)", and the script is refused. Design §3.5. | `f9cc177` |

**W2-52** (one e2e run in eight lost the just-allowed receipt). The cause was the test, not the app. The case built the receipt button's id from the grant id with non-alphanumerics turned to dashes, but did not trim a dash at either end, as the app's `rowId` does. A grant id ending in `-` or `_` therefore looked for `#receipt-revoke-…-`. It was seen in the full packaged run at `fcf7521` (`#receipt-revoke-g-fgfj0uz3hnd-`, element not found), and the case passed alone three times. The case now builds the id as `rowId` does (`db93ead`). Whether it recurs is counted in the gate's packaged runs below.

### CA-X05 — Errors: what happened, and what to do

**Status: done.**

**The catalogue** (`packages/screens/src/failures.ts`, `failureWords`). The first entry that matches wins. Each sentence carries no path, id or exception text. The raw message is kept word for word, for *Details*.

| Failure | How it is recognised in what the runtime said | The sentence | The action (and its command) |
|---|---|---|---|
| The browser was never installed | Playwright's "Executable doesn't exist", "looks like Playwright was just installed", "download new browsers" | "The browser Yam drives is not installed on this computer, so the page could not open." | **Install the browser**: `surface.install-browser`, `yam surface install-browser` (new) |
| macOS has not allowed Yam | "Accessibility is not…", "not trusted", "Screen Recording", `AXIsProcessTrusted`, TCC | "macOS has not let Yam use other apps yet." (or "…see other apps' windows yet.") | **Open the setting**: `access.os-settings` with `accessibility` or `screen-recording`, `yam access os --open <permission>` |
| The broker does not answer | "broker did not / could not…", `broker.json`, and Access's own "could not check who may use your computer" | "The part of Yam that keeps your sessions and decides who may do what is not answering." For Access, its own sentence, which already says what to do. | **Start it again**: the screen loaded again. Every route that reaches the broker starts one when there is none (`connectToBroker`), so asking again is starting it again. Command: `yam access status`. |
| Yam's service stopped | "Failed to fetch", `ECONNREFUSED`, `ECONNRESET`, "socket hang up" | "Yam's service has stopped, so this window cannot show anything new." | **Start Yam's service again**: the app reopens what was open. The private workspace reopens without trust or a Recent entry. Command: `yam serve`. |
| The app is not open | "is not running", "no running application", "no window" | "That app is not open. Open it, then connect again." | — (only the person can open it) |
| A file Yam needs cannot be read | `ENOENT`, `EACCES`, `EPERM`, "no such file", "permission denied" | Names the file by its last part only. For a missing `yam.config.yaml`: "That folder is not a Yam project: it has no yam.config.yaml. Choose a folder that has one, or make one with yam init." | **Choose another folder** (`yam init`) |
| An address does not answer | `ENOTFOUND`, `net::ERR_…`, `ETIMEDOUT`, "timed out" | "The address did not answer. Check it is right and that what serves it is running, then connect again." | — |
| The browser closed as it started | "could not launch", "browser closed / crashed", "target … has been closed" | "The browser closed before Yam could use it. Connect again; if it happens again, Details says what the browser said." | — |
| Anything else | — | Unchanged, if it is already a sentence with nothing internal in it ("Choose a request to allow first."). Otherwise "That did not work. Details says what Yam was told." | — |

**Where a person meets them.**

- The app's status line: an action that did not work shows the catalogue's sentence, the fix as a button (`#status-fix`), and *Details* (`#status-context-details`), a dialog with the raw text and *Copy*.
- A screen that did not load shows `FailureNotice` (new in `@svatah/yam-ui`): the sentence, the fix (or *Try again*), and *Details*. The service's address and project path, which were on the screen, are now behind *Details*.
- The welcome screen, when a project would not open: the sentence, **Choose another folder**, and *Details*.
- The cockpit has no dialog. It shows the sentence and the command that fixes it ("… To fix it: yam surface install-browser"), and that command, run by hand, prints what the system said.
- The registry's own answers no longer show ids: "Allowed. The agent may go ahead.", "Denied. The agent was told no.", "Taken back. The agent can no longer do that.", "Forgot that agent and everything it was allowed to do.". They were "Allowed ar_…", "Denied ar_…", "Revoked g_…", "Forgot p_…": the packaged ledger's `id-as-label` findings.

**The action that did not exist: install the browser.**

- `installBrowser` (`@svatah/yam-adapter-playwright`) runs the Playwright command line that ships beside the Playwright Yam loaded, with the Node running Yam. So the browser build installed is the one a launch looks for (PK-03).
- `yam surface install-browser [--browser chromium|firefox|webkit]` and the service's `POST /browser/install` both call it. The app's button is the registry action `surface.install-browser`.
- The route is in `DECIDED_ELSEWHERE` with `program.start`: it starts a program, so the broker decides who may, and the app's person may. The OpenAPI document, the three generated clients, the app's client and the CLI and HTTP references are regenerated.
- "Start the broker again" needed no new action, as shown in the table. "Open a setting" existed (`access.os-settings`); the failure now passes it the permission.

**The e2e case per injected failure** (`apps/desktop/test/failures.test.ts`, 10 cases). This is the real renderer over the fixture service, in Chromium. Each failure is put where it comes from:

- a connect the broker refuses with the recorded message (browser missing; browser closed; address unreachable; app not open; Accessibility not granted; an unknown `TypeError` with a stack);
- a 502 from the broker behind the service on Access;
- a service whose every request is refused at the network;
- a project that will not open (`ENOENT` on `yam.config.yaml`).

Each case checks the sentence, the button and what pressing it does:

| Button | What pressing it does |
|---|---|
| Install the browser | calls `POST /browser/install`, then says it is installed |
| Open the setting | calls `POST /access/os/accessibility` with `open: true` |
| Start it again | the screen comes back once the broker answers |
| Start Yam's service again | calls the bridge's `openProject` |
| Choose another folder | opens the folder chooser |

Each case also checks that no raw text is in the window's visible text: no paths, `browserType`, `ENOENT`, `ECONNREFUSED`, a loopback address, a stack line, `net::ERR_`, or `AXIsProcessTrusted`. Two cases open *Details* and find the raw message word for word.

**On the packaged app.** `shell.spec.ts` "a broker that stops is said in words, and Yam starts it again (CA-X05)" stops the suite's own broker by its descriptor. It uses SIGTERM, so the broker takes its record out of the account's registry. The case then goes to Access. A person sees either the screen again, or the notice with *Start it again*, which the case presses. Either way there is no raw text, and a new broker answers. On this Mac (display locked, load ≈ 7–10) the screen came back without the notice: Yam started a broker when it next asked. The notice path is the fixture case's.

- The owner's Yam folder was listed before and after with `/tmp/w2u-yamfolder.sh`, which md5s `preferences.json` and any audit file. Only the `brokers/` folder's own timestamp changed, and `brokers/` was empty again.

**Shown failing.**

| Break | Result |
|---|---|
| `Shell.tsx` puts the raw message back on the status line (`setMessage(outcome.message)`) | 7 of the 10 e2e cases fail: every connect failure and *Details* |
| `ScreenFailure` shows the raw message with the service's address, and Welcome shows its raw error | the broker, service and not-a-project cases fail |

- Restored, all 10 pass.
- `packages/screens/test/failures.test.ts` (14 cases) holds each catalogue entry to a recorded message. It also holds each action to a registry action with the same command, and the three actions EX-05 names to exist. While it was being written, it caught that the permission entry's command was `yam surface doctor`, not the registry's `yam access os --open`.
- `packages/cli/test/install-browser.test.ts` covers the installer's program and arguments (runner replaced), the command's three answers, and the real installer where the browser is already installed: it answered in under a second without downloading.
- `packages/service/test/browser-install.test.ts` covers the route.

**Measured** (CA-X01's fixture leg, this Mac, load 15): six findings came off the ledger. They were `session-connect-failed`'s exception, path and adapter name, `access-unreachable`'s path, and `welcome-failed`'s `ENOENT` and path. No new finding appeared. Seven remain, all project-screen words (`flows`, `bindings`, `import`, `settings`); they are CA-X06's. The packaged leg's `id-as-label` findings are re-measured in the gate's packaged run.

**Deviations.**

- *A new command and route.* Neither design §14.1 nor the CLI's table had `yam surface install-browser` or `POST /browser/install`. They are added, with their place in the generated references. Like `surface doctor` and `surface grant`, it is answered outside the catalogue: it is not an MCP tool, so an agent is not offered a way to install software through Yam.
- *Install the browser is on no toolbar* (`modes: []`). It is offered beside the failure it fixes and in the palette. Putting it on the Do toolbar would have made thirteen actions where the check allows twelve.
- *The cockpit has no Details.* A terminal has no dialog. It says the sentence and the fixing command, and the command prints the raw text.
- *Start it again is a reload.* Asking the broker again starts one, so there is no separate restart to build. This is recorded so that a later change to `connectToBroker` keeps it true.

### CA-X06 — One word for one thing

**Status: done.**

**The glossary as the owner answered.** "All as drafted" (2026-10-10). The draft above is the decision. It is written up for readers at [`docs/reference/glossary.md`](../../../reference/glossary.md), with the word on screen beside the word in the code, and linked from the docs index and the app guide. The draft's first line is part of the answer: the code, the command line, the API and the MCP tools keep their words (`yam surface`, `--adapter`, `yam access grant`, `broker.json`), and only what a person reads on screen changes.

**The check.** `retired-term` in `packages/screens/src/words.ts` finds *surface(s)*, *adapter(s)*, *broker(s)*, *grant(s)*/*granted*, *holder(s)* and *unattributed* in any string a person reads. Being one of the words rules, it runs in all three of CA-X01's passes: the fixtures (`see.test.ts`), the packaged app (`shell.spec.ts`'s "what a person sees…") and the cockpit's frames (`packages/tui/test/see.test.ts`).

- A command keeps its words: the rule does not apply in a command (`code`, `kbd`, `[data-command]`), nor after `yam` and its subcommands or after a dash. So "Run yam surface targets in a terminal" and `--adapter playwright` pass, and "Connect surface" does not.

**What it found, and what changed.** Nine strings in the fixture states, then four more that the first match in each string had hidden. A source search for the states the fixtures do not reach found the rest.

| Before | After |
|---|---|
| "Check the surface" | "Check the page or app" |
| "Choose a surface first." | "Choose a session first." |
| "Current surface" | "What you connected to" |
| "A picture of the surface…" | "A picture of what you connected to…" |
| "The tree is the surface as the adapter sees it" | "The tree is the page or app as Yam reads it" |
| "An agent and a person share one broker" | "An agent and you share one copy of Yam" |
| "Broker" (agent inspector) | "Yam, for agents" |
| "Its grants follow it…", "grants that last" | "What it is allowed follows it…", "permissions that last" |
| "The surface broker answered with 3 adapters" | "Yam answered with 3 ways to connect" |
| "The surface broker did not answer" | "The part of Yam that keeps your sessions did not answer" |
| "The broker already runs under Yam." / "Move the broker under Yam first" | "This copy of Yam already runs under the app." / "Bring this copy of Yam under the app first" |
| "Grant the permission, then Recheck" | "Allow it, then Check again" |
| "The adapter gave no element boxes" | "Yam could not tell where each control is on this picture" |
| Settings "Adapter: playwright" | "Connect using: Browser" |
| "Which agent, or unattributed for every script" (placeholder `p_…`) | "Which agent, by its name; or scripts, for every script you run" (*scripts* maps to `unattributed`) |
| "Granted app.drive to p_…" | "Allowed. The agent may now do that." |
| Key tables: "Connect a surface", "Refresh the surface tree", "Recheck available targets", "Revoke the grant", "Grant a permission" | "Connect", "Refresh the tree", "Check what you can connect to again", "Take back the permission", "Allow an agent to do something" |
| Cockpit: "Yam has not heard from the broker yet" | "Yam has not heard who may use your computer yet" |

The remaining words findings on the CA-X01 ledgers, which were project screens' (EX-04), are cleared too:

- Bindings' recorded time: "2 September 2026", a day in UTC, the same on every machine.
- Settings and Import name the project by its folder, with the path behind *Copy the path*.
- Settings' subtitle says "Browser". The service's routes are behind a disclosure in the app, and in the cockpit replaced by "yam.config.yaml in fixtures" and a pointer to `--json`.
- The migrate command is shown as `yam migrate . --from-prototype <what you typed>`, to run in the project's folder.
- The flow editor's text, the person's own file, is marked `data-yours`.

**The ledgers are empty.** The fixture leg found 0 in 120 measurements (30 states × 2 sizes × 2 themes; this Mac, load 27). The cockpit's ledger is empty, and its goldens were regenerated in this commit. The packaged leg's ledger is re-measured in the gate's packaged run.

**Shown failing.**

- Rule bites in `see-rules.test.ts`: each of the six words is caught; a typed command, a command quoted in a sentence and `yam access grant` are not. The cockpit has its own case: "c connect a surface" is caught and "run yam surface targets" is not.
- On the rendered app: with "What you connected to" put back to "Current surface", and the registry's "Check again" given a task id ("Check again (CA-X06)"), the fixture pass fails. It finds `session-one` and `session-many · words:retired-term · "surface"`, and `words:task-id · "CA-X06"` on every Session state (9 new findings). Restored, it is 0. This is the verification contract's item 8: one retired term and one internal identifier.

**Documents brought into line.** In `docs/guides/use-the-app.md`, the screens are described in the screen's words. The section table names Session, Automations, Activity and Settings (with Access). It gains *When something goes wrong* (CA-X05) and *The words on screen*, which links the glossary. Where a technical limit needs the code's word, it is given beside the person's: "the way Yam connected (the *adapter*, in the code)". The CLI and HTTP references are generated from the code and keep its words, as the glossary says.

**Deviations.**

- *The command line's person-facing words are unchanged.* EX-06 names "the command line's person-facing words". The owner's answer, which took the draft as written, keeps the command line's words. Changing `yam access status`'s "Brokers" and "grants" would also break scripts that read them. The glossary gives both.
- *A developer's words are behind a disclosure, not removed.* The routes a screen read ("Where this came from") are kept for whoever needs them.

### CA-X07 — The contact sheet, looked at

**Status: the sheet is made and current, and W2-04 is closed (`41b43de`); the owner's sign-off is not yet given, and is not ticked.**

**The sheet.** It lives in the owner's local reports, not committed, because its 120 PNGs are 14 MB: `.local/reports/2026-10-11-computer-control-wave-2u/contact-sheet/`.

- `index.html`, `app.html`, and `cockpit.html` (each opens in a browser);
- `contact-sheet-app.png` (1400×6210) and `contact-sheet-cockpit.png` (1800×21116), the same pages as single images;
- `shots/`: **120 images**, every one of the 30 fixture states at 1280×800 and 1440×900, light and dark;
- `cockpit/`: the cockpit's **49 frames**, its reviewed goldens.

It was made from the code at `8c7b014`, with the fixture pass's own screenshots (`YAM_SEE_SHOTS`). Every image is the real renderer, built as the product builds it. That pass found 0 findings in the same run.

```
cd apps/desktop && YAM_SEE_SHOTS=<sheet>/shots YAM_SEE_REPORT=<sheet>/see-report.json npx vitest run test/see.test.ts
node /tmp/w2u-sheet.mjs <sheet> <worktree> <head>      # the pages; a 60-line script, kept with the sheet's report
```

**Looked at before sending.** The owner's standing note says to look at the screenshots and call out what a person would trip on (`owner-wants-usable-ui`). Four things were found that no check had caught. They are fixed in `8c7b014`:

1. A failed connect was said only on the status line, at the bottom of the window. It is now also under the Connect row.
2. Access's *Recent* said "let the record of 2026-08-09 go", "You (Yam) … · shared" and "its request was denied · denied by You (Yam)".
3. Access that did not load said its sentence twice.
4. Screens' status lines began in lower case.

**Sent to the owner.** `SendUserFile` refused, because this session has no project thread to put a file in. The sheet's path is in the hand-off to the owner. Their sign-off and its date go here when given.

**W2-04, closed.** The committed app screenshots (`reports/app-*.png`, `pnpm app:shoot:update`) are taken at the packaged window's natural size. With the display locked they come out at another height (W2-04's own cause). `IOConsoleLocked` read *true* from 17:20 to 18:20, and *false* at 18:48. Then `pnpm --filter @svatah/yam-desktop package` and `pnpm app:shoot:update` at `4a0f405` took all fifteen (`41b43de`):

- the fourteen renderer screens at 2560×1598;
- `app-flows-ax.png`, the window through the AX adapter, at 2560×1662: the same window with its title bar; 379 nodes in 2.2 s, load 20 over 28 CPUs.

The old set was 1656 px tall, from a window size of an earlier build. The new set agrees with its own AX shot. The shoot's throwaway profile then failed to be removed (ENOTEMPTY: the app was still writing as it quit). The removal is retried now, and the leftover folder was removed by hand.

**EX-N3, re-measured with the final rules.** CA-X01's baseline was measured with the first rules. The clip rule changed in CA-X02 (it stops at the first box that scrolls, and treats closed disclosures and visually hidden text as not shown), and CA-X06 added `retired-term`. So `559ff10` was measured again with today's harness and rules.

- *How:* a throwaway worktree at `559ff10` with `apps/desktop/test/see/`, `see.test.ts`, `packages/screens/src/words.ts` and `packages/tui/test/see.test.ts` from the head laid over it. `pnpm install`, `pnpm -r build` and `package:test` were run there, then the three passes. The worktree was removed afterwards, and the owner's Yam folder was unchanged around the packaged run.
- *Where:* this Mac, load 15–27, warm.
- *Reports:* `.local/reports/2026-10-11-computer-control-wave-2u/x07-remeasure/`.

| Pass | `559ff10`, first rules (CA-X01) | `559ff10`, final rules | Head |
|---|---|---|---|
| App over fixtures (120 measurements) | 311 | **300**: clip 119, overlap 12, reach 9; words: retired-term 61, service-address 29, adapter-name 15, id-as-label 14, path 14, permission-id 9, iso-time 6, process-id 4, target-key 4, exception 3, task-id 1 | **0** |
| Packaged app (12 live states × 4) | 133 | **116**: clip 53, overlap 8, reach 4; words: retired-term 14, service-address 12, id-as-label 12, adapter-name 4, path 4, task-id 1, iso-time 1, exception 1, process-id 1, permission-id 1 | **0** |
| Cockpit (49 frames) | 38 | **73**: retired-term 35, cut-text 17, permission-id 6, id-as-label 5, target-key 3, cut-pane 2, adapter-name 2, size 1, iso-time 1, exception 1 | **0** |

- Every rule finds something at `559ff10` and nothing at the head, except **`target`** (24×24 controls). It found nothing at either end in all three passes, so it **cannot tell the two apart and is not counted**. It still bites on its broken page (`see-rules.test.ts`).
- The overlap and clip counts fell between the first and final rules for the same reason the CA-X02 rule correction gives: hidden content was counted as drawn.

The three ledgers are empty at the head. The packaged ledger came off in this commit: its 19 entries (the id-as-label ones were "Denied ar_…" and "Allowed ar_…" on the status line) were all gone in a packaged run at `8c7b014` (0 findings, load 7).

### CA-X08 — Tried by people

**Status: not done.** It needs the owner at the packaged app, thinking aloud, for two rounds, and this session could not hold those rounds. Nothing here is ticked. The owner's answer at the start of the wave was **"Just me; record the gap"**: the owner alone takes part, and the three other people are a recorded gap with a task in a later wave.

**The protocol, ready to run** (EX-08). It uses the packaged app from the wave's head, on a throwaway profile (`scripts/lib/app-profile.mjs`), with the display unlocked. The owner thinks aloud and the observer does not help. Each task is timed from its prompt to done, or to five minutes. A task counts as *unaided* only if the observer said nothing.

| # | Task, as read to the person | Done when |
|---|---|---|
| 1 | "Connect Yam to the sample shop page" (`apps/sample-web`, its address given on paper) | The session is listed as *Page · …* and the tree shows the page |
| 2 | "Record a flow that adds an item to the basket, and run it" | A run of the recorded flow passes |
| 3 | "Let an AI agent use Yam, and answer what it asks" (Claude Code, configured from *Connect an agent* and paired) | Its request is answered from the panel or Access |
| 4 | "Take back what you just allowed" | The permission is gone from *What agents may do* |
| 5 | "Stop every agent at once" | The chip says *Agents stopped* |

Per task, the record takes: the time, unaided or not, where the person hesitated and what they said, and each finding with what was done (a fix in a commit, or a task in a later wave). Round two runs after round one's fixes, and its numbers go beside round one's.

**The gap.** The Done line needs four of five people to complete each task unaided within five minutes. With one person, it can be met only as *each failure is a recorded finding with a task in a later wave*. The missing three people are themselves that kind of finding, filed as **W2U-01** with a task for the wave after 3a ("CA-X08 with three people who have never seen Yam").

**W2-06** (the AX side of `yam eval self` launches the app on the person's profile) was not taken. The harness work did not make it cheap, and the wave's instructions made it optional.

## The gate

From a clean clone of `computer-control-wave-2u` each time, on this Mac (28 CPUs), with the logs in `.local/reports/2026-10-11-computer-control-wave-2u/gate/`:

```
CI=true pnpm install --frozen-lockfile && pnpm browsers && pnpm -r build && pnpm -r typecheck && pnpm -r test && pnpm lint
git status --short          # empty
pnpm docs:check
pnpm --filter @svatah/yam-desktop package:test && cd apps/desktop && npx playwright test
```

| Run | Head | Result | Load |
|---|---|---|---|
| 1 | `7c672f2` | **Failed** in `@svatah/yam-mcp`, 3 of 118 (see below); `pnpm -r test` stopped there | 16–41 |
| 2 | `4a0f405` | **Passed.** Install, build, typecheck, 37 packages' tests (5743 passed, 3 skipped), lint, a clean tree and `docs:check`, 18:39–18:48 | 12–29 |
| 2, packaged | `4a0f405` | 58 of 60. The two failures were cases that predated CA-X06's words and the broker's rate limit, fixed in `25f8c9a` | 24–36 |
| Packaged again | `25f8c9a` (worktree, committed, `package:test`) | **60 of 60**, 2.5 min | 26 |
| 3 | `02ee8a3` | **Passed.** The whole gate (5743 passed, 3 skipped; lint; a clean tree; `docs:check`, 19:13–19:22), then `package:test` and the packaged suite: **60 of 60**, 2.5 min | 20–39 |

**What run 1 found** (fixed in `4a0f405`):

- Since W2-15, a service holding the app's secret followed every broker in the account's registry as the person. Test brokers register there while they run. So `access-service.test.ts`'s service followed `launch-refusals.test.ts`'s broker, which ran beside it. That broker saw a person watching and asked where it should have refused, and the access test received the other broker's request.
- Had the owner's Yam been running, a test's service would have followed it as the person. None was: the account's `brokers/` was empty before and after each run.
- A view now follows the account's other brokers only when its own broker keeps the account's state, or when it is given a registry of its own (`YAM_STOP_REGISTRY`, as the packaged suite gives the app it drives).
- `every-broker.test.ts` shows that a view with a state of its own never reads the account's registry. Without the check, it returns the person's broker.
- `server.test.ts` still expected the person's terminal to hold as "yam cli", which W2-38 changed to "You (terminal)".
- A broker started by run 1's tests outlived the run, as an idle broker does for fifteen minutes. It was stopped by its pid with SIGTERM, and its record left the registry.

**W2-52.** "A person revokes what they just allowed" passed in both full packaged runs (`4a0f405` and `25f8c9a`). With the cause fixed in `db93ead`, it has not recurred.

**The owner's Yam folder.** `~/Library/Application Support/Yam` was listed before and after every run that drove the packaged app, or started brokers: the packaged cases, the shoot, the baseline re-measure and the gates. `preferences.json` and any audit file were md5'd each time. Each time, the only difference was the `brokers/` folder's own modification time, and it was empty again. The script is `/tmp/w2u-yamfolder.sh`, kept with the gate's logs.

## The Linux leg

`25f8c9a` from a clean clone, as a tarball made with `COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs`, in Docker under colima (`yam-verify-linux-full`, 8 CPUs, Xvfb). The run script is the wave 2 verification's `linux-run.sh`. Logs are in `.local/reports/2026-10-11-computer-control-wave-2u/linux-25f8c9a/`.

- `install=0 browsers=0 build=0 typecheck=0 test=0`, and a clean tree. 37 packages: 5731 passed, 15 skipped. 02:00–02:10 UTC.
- **The geometry pass holds under Xvfb's fonts.** `apps/desktop/test/see.test.ts` ran the 30 states at both sizes and themes against the empty ledger and passed, in 62 s. So did `failures.test.ts` (10 cases), `see-rules.test.ts` (27) and the cockpit's pass. The packaged cases are a macOS leg and are skipped on Linux, as before.

## Findings, new in wave 2U

| Id | Severity | Finding | State |
|---|---|---|---|
| W2U-01 | gap | CA-X08's Done line needs five people; by the owner's answer there is one. The owner's two rounds were not held in this session, so CA-X08 is not done. | Open. Protocol in CA-X08. The missing three people are a task for the wave after 3a ("CA-X08 with three people who have never seen Yam") |
| W2U-02 | low (UX) | At 80×24 the cockpit cuts Access's *Recent* lines ("stopped keeping the r…"). Their whole is only in `yam access log` or a wider terminal. The cockpit pass allows a cut list row, on the premise that its whole is elsewhere on screen, and here it is not. | Open → a later wave's cockpit task: wrap *Recent*, or show the selected line whole in the inspector |
| W2U-03 | low | By W2-15's design, the person's own Yam follows every broker on the account, a running test suite's included, as `yam access watch` already did. A suite run while the owner's Yam is open can see a person view and ask rather than refuse, and the owner sees its requests. | Open, recorded. The tests that depend on "no person view" are environment-dependent while the owner's Yam is open |
| W2U-04 | test | EX-N3: the 24×24 target rule found nothing at `559ff10` and nothing at the head, in all three passes. It cannot tell the two apart. | Marked, not counted. It still bites on its broken page |
| W2U-05 | process | The contact sheet could not be delivered from this session (`SendUserFile`: no project thread). | Open. The owner's sign-off on CA-X07 waits on it |

## Known gaps, in one place

- **CA-X07**: the owner's sign-off on the sheet, and its date.
- **CA-X08**: not done; W2U-01.
- **The CA-X03 and CA-X04 Done lines' people halves** are CA-X08's and are not met.
- **W2-06** was not taken (optional; the harness work did not make it cheap).
- The cockpit has no *Details* (CA-X05 deviation). A terminal says the sentence and the fixing command.
