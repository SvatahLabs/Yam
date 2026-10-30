# The experience: the app, the cockpit, and one brand

Status: **implemented** — 25 of 26 tasks done and one partly, on 2026-09-12; the **EX-03 to EX-08** (layout, words, errors, looked at, tried by people) were added on 2026-10-10 at the owner's word and are planned as the computer-control spec's [wave 2U](../computer-control/tasks.md#wave-2u--make-it-usable); they are not implemented.
record of building it is [progress/wave-1.md](progress/wave-1.md) and the
walkthrough is a command now (`evals/self/yam-on-yam/app-walk.mjs`). Written from
a walkthrough of 2026-09-11 in
which Yam drove the packaged Yam through the MCP tools with no project open —
`surface_connect --app Yam --adapter ax`, then `surface_snapshot` and
`surface_act` — and read every finding out of the application's own
accessibility tree. The evidence is in [the walkthrough](walkthrough.md); its
blockers are numbered `B1`–`B21` and every requirement cites the ones it closes.
The [prototype](../design/prototype) is the shape being specified, and it is
walkable.

Requirement ids: `EX-` for what is new and shared, `AX-` for the app, `CX-` for
the cockpit. Nothing is renumbered: five requirements written as `AX-*` turned
out to bind both renderers and are listed under *Shared* with their original ids.

## Why this exists

The screen model was built so two renderers could not disagree, and it succeeded:
34 interactive controls on the app's first screen, none unnamed. What nothing
asked was whether the *arrangement* matches what a person arrived to do. It does
not, and the walkthrough found three reasons:

1. **The room is arranged for the furniture.** The toolbar precedes the only task
   a new person can perform; the mode strip, which changes what the toolbar
   *means*, comes after it; the inspector offers an agent's MCP configuration
   before a first connection exists.
2. **Doors are drawn that do not open.** Seven of nine rail destinations, three of
   four toolbar buttons, four of five adapters and one of three modes are present
   and unusable, each discovered by trying it.
3. **The app says what it is, not what to do.** *"A sentence is grounded against
   the session already open and appended to the flow"* is true, and is not an
   instruction.

None is a defect of the model. All are consequences of a view laid out by its
component tree.

## What "usable" is taken to mean

A general word is not checkable, so it is four properties:

| Property | Means | Checked as |
|---|---|---|
| **Reachable** | Everything offered can be done from here | No enabled-looking control refuses |
| **Ordered** | Reading order matches the order of doing | Tree order of the first task's controls |
| **Honest** | What cannot be done is not offered as if it could | Blocked states declared before the click |
| **Instructive** | A dead end names the next keystroke | Zero states end in an action |

## Shared: one brand, one appearance

`EX-01` and `EX-02` are new. The five below them were written as `AX-*` when this
document covered the app alone and **keep those ids** — they turned out to bind
both renderers, which is a change of scope and not of identity. §0 of
[requirements.md](../requirements.md) says ids do not renumber, and re-lettering
them to `EX-*` was the first draft of this file doing exactly that while claiming
it had not.

| ID | Priority | Requirement and acceptance condition |
|---|---|---|
| EX-01 | P0 | **One palette across the product.** The app, the cockpit and the website are drawn from one set of values. Today they are two: `@svatah/yam-ui-tokens` is lavender on blue-grey (`#b8a1ff` on `#0f1216`) and the site is green on warm paper (`#7cc9ae`/`#357862` on `#111613`/`#fafbf9`). The site's values win, because a product's own site is its brand. A check fails when a token in `ui-tokens` disagrees with the site's stylesheet. |
| EX-02 | P0 | **Light, dark and system, everywhere.** `prefers-color-scheme` is the default and an explicit choice overrides it, in the app and in the terminal — a person who has chosen gets their choice, one who has not follows the machine. The cockpit reads the same preference and renders it at the depth the terminal admits to (`TV-05`). |
| AX-08 | P1 | **Visual styling is never an accessible name.** Capitals are `text-transform`; a name never begins mid-sentence because its subject is a sibling node. Closes `B3`, `B12`. |
| AX-11 | P1 | **A state means something.** `collapsed` is reported only for roles that can expand. This is the adapter, not the view: `packages/adapter-ax/src/tree.ts` passes Chromium's `AXExpanded=0` through for every control, so a screen reader says "collapsed" on every button in the window. Closes `B11`. |
| AX-13 | P2 | **One sentence, once.** No sentence appears twice on a screen, and none promises a capability the field beneath it does not take. Closes `B18`. |
| AX-14 | P1 | **A name that no longer exists is a defect.** A repository check fails when a rendered string names a screen the model does not have. `tools/repo-checks/test/screen-ids.test.ts` does the locator half; the prose half does not exist. Closes `B4`. |
| AX-15 | P2 | **An ambiguous target says so.** When more than one process answers to a name, the adapter reports the ambiguity rather than reporting that the application has gone. Closes `B21`. |

## The app

| ID | Priority | Requirement and acceptance condition |
|---|---|---|
| AX-01 | P0 | **The first task is first.** On a window with nothing connected, the controls that perform the only available task appear before any other interactive control in the accessibility tree, the navigation excepted. Closes `B9`, `B10`. |
| AX-02 | P0 | **No mode is empty.** Every way of working offers at least one enabled control that does that work. Say takes a sentence in the app, as `i` takes one in the cockpit. Closes `B5`. |
| AX-03 | P0 | **No reachable state is a trap.** From any state reachable without a project there is an enabled control that leaves it, and disconnecting is available wherever a session is open. Closes `B6`, `B7`. |
| AX-04 | P0 | **A closed door is drawn closed.** A destination that needs a project says so on the navigation, before it is clicked, and the app offers one invitation to open a project rather than seven identical walls. Closes `B2`. |
| AX-05 | P1 | **The toolbar shows what can be done.** An unavailable control is not drawn ahead of available ones, and a bar whose controls are all unavailable is not drawn. Closes `B8`. |
| AX-06 | P1 | **Adapters are a status, not a catalogue.** What is ready is named; what needs installing is behind one disclosure with the single command each needs. Closes `B19`, and stops `B20` being first on the screen. |
| AX-07 | P1 | **The screen tells you what to do, somewhere on it.** Not every sentence is an instruction — *"an unverified binding is never used without saying so"* is a guarantee and rewriting it would be worse — but a screen with no sentence naming an action is a screen that only describes itself. |
| AX-09 | P1 | **The outline nests.** Headings carry levels saying which section is inside which; a heading that is not drawn is not published. Closes `B13`, `B14`. |
| AX-10 | P1 | **Structure is not built before it has content.** An empty table is not published as a table; a pane with nothing in it publishes its zero state and no scaffolding. Closes `B15`. |
| AX-12 | P2 | **Recents are the person's.** The app's own scratch workspaces are not offered where projects a person made are. Closes `B1`. |
| AX-16 | P1 | **A screen says where its work goes.** It names a place the product has or the artifact its work produces. There is no journey diagram: a stepper across the top is what you print when the screens are not producing one, and it lies on every screen that is a place rather than a step. |
| AX-17 | P0 | **The window is used, at every size.** Responsive is two properties, not one: nothing is unreachable when the window is small **and** the space is used when it is large. The main region's width grows with the window; measured at 1920, 1440, 1100, 760 and 420. |
| AX-18 | P1 | **Every feature the product has is reachable from the app.** Observing, handing a target to an agent and taking it back, healing, and a run's report each have a screen. The walkthrough's narrative had none of them. |

## The cockpit

| ID | Priority | Requirement and acceptance condition |
|---|---|---|
| CX-01 | P0 | **The same four properties.** Reachable, ordered, honest, instructive, checked in a pseudo-terminal the way the app's are checked in its accessibility tree. `TV-02` already requires every action be reachable; this adds that a key which can only ever refuse is not reachability. |
| CX-02 | P0 | **The cockpit is on the brand.** `chrome()` renders `EX-01`'s palette, at 24-bit, 256 and monochrome. Today it renders `ui-tokens`' lavender, which is a second opinion about the product's colour. |
| CX-03 | P1 | **Where you are is on the screen.** The rail strip stays: a terminal has no window chrome to carry it, which is the argument that does *not* apply to the app. |
| CX-04 | P1 | **The zero states instruct.** Each names the key that changes it, as `AX-07` requires of the app. |
| CX-05 | P2 | **The two renderers agree about modes.** Which mode an action belongs to is the model's, read by both; `tools/repo-checks/test/action-modes.test.ts` holds them to it. |

## Layout, words and errors (owner, 2026-10-10)

Added after wave 2 of the computer-control work, when the owner looked at the
app and said what this document's four properties had not caught: *"The Yam UI
is not at all user friendly. The UX is confusing, the buttons overlap. The
computer use UX also suffers from these issues."* Every check above reads the
accessibility tree: whether a control exists, is named, is in order and does
what it says. None looks at what a person sees. The screenshots wave 2's
verification took show it plainly:

- On Session, the address field runs under the *Adapter* menu at the default
  window size, and has in every committed screenshot since September.
- The status line printed a raw exception with a cache path in it
  (`Could not launch chromium: browserType.launch: Executable doesn't exist at
  /Users/…/ms-playwright/chromium-1248/…`), cut off at the window's edge.
- The Access screen names a request `AR_45D98AD0EFC6DB0A91ED306C`, an expiry
  `2026-10-10T23:52:34.903Z`, a broker `67187 · this one` in
  `/var/folders/k8/c2g_8tx51kg…`, and a permission `program.start`; it says
  "Yam, 0 cockpit, 0 watch".
- The breadcrumb reads *Session / Session*; the header says *nothing connected ·
  do*; two sessions show *ready* while the browser they need never started.
- The cockpit cut its own zero states mid-word (*"Choo…"*), and its request
  overlay showed one ask of three.

So "usable" gains three properties, each checked on the packaged application
and the cockpit as `EX-N1` requires, and two practices.

| Property | Means | Checked as |
|---|---|---|
| **Legible** | What is drawn can be read: nothing overlaps, nothing is cut | The geometry of every control and its text, at two sizes and both themes |
| **Plain** | What is said is in a person's words | Every rendered string against the vocabulary list |
| **Recoverable** | A failure says what happened and what to do | Each failure a person can meet, injected, and what the screen then says |

| ID | Priority | Requirement and acceptance condition |
|---|---|---|
| EX-03 | P0 | **Nothing overlaps and nothing is cut.** At 1280×800 and 1440×900, in light and dark, on every screen and in every state the screen fixtures produce (empty, one item, many, long names, an error, a request waiting, stopped, a view that is not a person's): no interactive control's box overlaps another's or another's label; no label, heading, button, tab or status text is clipped by its box; nothing a person needs lies outside a scroll they can reach; every target is at least 24×24 CSS pixels (WCAG 2.2, 2.5.8). A value may be shortened only where the whole of it is a hover or a focus away and can be copied. A geometry pass over the packaged app's DOM, in the gate, fails on any of these and names the screen, the state and the two elements. |
| EX-04 | P0 | **A person's words.** No rendered string carries internal vocabulary: adapter names as names (`playwright`, `ax`, `appium`, `process`, `http`), permission identifiers (`program.start`), wave or task ids, process ids, temporary or repository paths, a request's or a session's id as its label, timestamps in ISO form, or exception text (`browserType.launch`, a stack frame). Identifiers sit behind *Copy id*; times read relative ("in 9 minutes") with the exact time a hover away; an agent is named by what the person called it, or the name it gives itself marked as such. Everything rendered goes through the words check, template literals included. Extends `REQ-CLI-9` and `SF-20` from the command line to every screen. |
| EX-05 | P0 | **An error says what happened and what to do.** Every failure a person can meet maps to a sentence and an action — a button where one exists (*Install the browser Yam drives*, *Start Yam's broker again*, *Open the setting*) — with the raw message behind *Details*. The e2e injects each one (the browser missing, the broker unreachable, the service gone, a permission refused, a file unreadable) and checks the sentence, the action, and that no raw text is shown. A state that is not true is not shown: a session whose browser never started is not *ready*. |
| EX-06 | P1 | **One word for one thing.** A glossary names each concept once across the app, the cockpit, the command line's person-facing words and the documentation, with the word a person sees and the word the code uses. A check fails on a retired term in rendered text. Renaming a concept a person sees is the owner's decision. |
| EX-07 | P0 | **Looked at, every wave.** The contact sheet — every screen in every state at both sizes and both themes, from the code as committed — is regenerated in the same commit as the change that alters it, and a person reads it and signs it off in the wave's record. A baseline nobody looked at is not a baseline (computer-control W2-04). |
| EX-08 | P0 | **Tried by people.** The owner, thinking aloud, does the first-use path (computer-control design §16.5) and the core tasks — connect a page, record and run a flow, pair an agent and answer its request, take a grant back, stop everything — on the packaged app, in their own user-acceptance test (UAT). The "at least three other people" first written here, and computer-control CA-X10's three sessions, fold into that UAT (the owner, 2026-10-25: "Drop/reduce people review requirement to just my UAT."), held in computer-control's wave 6 on Linux, on macOS and on Windows. Each failure, hesitation over ten seconds or wrong turn is a finding with a task. A second round after the fixes measures the change. This is formative; computer-control CA-V05 holds the UAT and adds the evaluation with a real model. |

## Non-functional

| ID | Priority | Requirement |
|---|---|---|
| EX-N1 | P0 | Every requirement above is checked by driving the packaged application and the cockpit through Yam's own public interfaces — `evals/self/yam-on-yam` and the pseudo-terminal suite — not by reading source. A usability rule only a person can see is one that regresses silently. |
| EX-N2 | P1 | The walkthrough is re-runnable and its output comparable between runs, so a change can be shown to have improved something rather than asserted to have. |
| EX-N3 | P1 | A check that passes on the design it replaces measures nothing. Every rule here is run against the previous artefact as well as the new one, and a rule that cannot tell them apart is marked as such rather than counted. |

## Not in scope

**New artwork or a new component library.** Every requirement is about
arrangement, honesty, wording and palette, and each is satisfiable inside the
existing design system.

**Teaching Yam.** Onboarding, tours and sample projects are a different problem.
This is about not obstructing somebody who already knows what they want.

**The website.** It is the source of the palette and is not changed by this.
