/**
 * The desktop conformance suite: the Yam app (T6.1, T6.2, LLD §14, §16,
 * REQ-ADE-6, REQ-SURF-3).
 *
 * > Desktop conformance target (P2): the Yam app itself, built from its
 * > repository in CI on Windows and macOS runners and launched with
 * > `YAM_A11Y=1`. The desktop conformance flows are: create a project, open a
 * > flow, run it, open the result, use the API client. No separate sample
 * > desktop app is built.
 *
 * Five cases, one per flow, plus one that establishes the snapshot shape a
 * desktop adapter must produce at all.
 *
 * ## Why this is a second suite and not more cases in the first
 *
 * The web suite navigates: every case begins `act("navigate", …, { url })`. A
 * desktop application has no URL and no address bar — LLD §7.5's adapters throw
 * `NavigationError` for the whole family, deliberately — so a web case cannot
 * run against one, and a suite that skipped every case it could not run would
 * report a conformant adapter that had done nothing.
 *
 * What both suites share is the *contract*: the same `ConformanceCase` shape,
 * the same runner, the same report. An adapter is conformant against the suite
 * for the platform it drives.
 *
 * ## What "the same shape whether the source is ARIA, UIA or AX" means here
 *
 * REQ-SURF-4. These cases assert on roles from the ARIA vocabulary — `tab`,
 * `button`, `combobox`, `textbox` — against an application whose tree arrives as
 * UIA `ControlType`s on Windows and `AXRole`s on macOS. A case that passes on
 * both is the evidence for that requirement; a case that had to ask about
 * `AXButton` would be evidence against it.
 */
import { isInteractiveRole, isWindowChrome } from "@svatah/yam-surface";
import type { CaseContext, ConformanceCase, DesktopHealing, HealCandidate } from "./types.js";

/**
 * A relocalization candidate as few characters as it takes: role, name, total,
 * and — when asked — the five scores as attrs, text, neighbours, rolePath and box.
 * The report cuts an `actual` at 160 characters.
 */
const brief = (candidate: HealCandidate | undefined, scores = false): string => {
  if (candidate === undefined) return "none";
  const { attrs, text, neighbours, rolePath, box } = candidate.scores;
  const parts = [attrs, text, neighbours, rolePath, box].map((one) => one.toFixed(2)).join(" ");
  return `${candidate.role} "${candidate.name ?? ""}" ${candidate.total.toFixed(3)}${scores ? ` [a t n r b: ${parts}]` : ""}`;
};

interface Node {
  readonly ref: string;
  readonly role: string;
  readonly name?: string;
  readonly value?: string;
  readonly states: readonly string[];
  readonly box?: readonly number[];
  /** The node above this one, so a case can ask what is *inside* an element (T12.3). */
  readonly parent?: string;
  readonly native?: Readonly<Record<string, string>>;
}

/**
 * The left rail of LLD §13.7's information architecture (T10.3).
 *
 * > Left rail: Flows, Runs, Bindings, Agents and tools; Resources: API, Data;
 * > bottom: Import prototype database, Settings.
 *
 * Eight rows, not eleven tabs. T10.3 deleted the tabs with the screens they
 * reached; the four screens that are not on the rail — `run`, `record`, `heal`,
 * `explorer` — are reached *from* another screen, which is what
 * `openFromPalette` below is for.
 */
const RAIL = [
  ["rail-flows", "Flows"],
  ["rail-runs", "Runs"],
  ["rail-bindings", "Bindings"],
  ["rail-agents", "Agents and tools"],
  ["rail-api", "API"],
  ["rail-data", "Data"],
  ["rail-import", "Import prototype database"],
  ["rail-settings", "Settings"],
] as const;

/**
 * Press a rail item, and answer with the snapshot that follows.
 *
 * By `automationId`, not by name: the id is what survives a rename, and variant
 * 1 renames one of these deliberately (the healing cases below). A case that
 * addressed the rail by its labels would fail at variant 1 for the reason the
 * variant exists, which would make the healing case unmeasurable.
 */
async function openScreen(
  context: Parameters<ConformanceCase["run"]>[0],
  railId: string,
  content?: string,
): Promise<readonly Node[]> {
  const before = (await context.surface.snapshot()).nodes as readonly Node[];
  const item = before.find((node) => node.native?.["automationId"] === railId);
  context.check(`the rail has "${railId}"`, item !== undefined, {
    expected: `a control whose automationId is "${railId}"`,
    actual: before
      .filter((node) => node.role === "button")
      .map((node) => node.native?.["automationId"] ?? node.name)
      .slice(0, 20),
  });
  if (item === undefined) return before;
  await context.surface.act("click", item.ref);
  if (content !== undefined) await until(context, content);
  return await settled(context, railId);
}

/**
 * Wait for an id only the screen that was opened has (T11.1, LLD §16).
 *
 * `settled` alone was fooled on the Windows runner. Pressing the Bindings rail
 * row switched the toolbar at once, but the workspace went on showing the API
 * screen it had been on while Bindings loaded — about fourteen seconds there —
 * and three reads of that mixture were identical, so the tree "stopped
 * changing" on the wrong screen and `app.inspector` found no candidate table
 * that arrived four seconds later. The trace is run 34814225072's.
 *
 * A screen's own content is what says it arrived, so the cases that read one
 * name it. Polled, not slept, and bounded: a screen that never shows it is
 * reported by the case's own check, which says what was missing.
 */
async function until(
  context: Parameters<ConformanceCase["run"]>[0],
  id: string,
  timeoutMs = 60_000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const nodes = (await context.surface.snapshot()).nodes as readonly Node[];
    if (nodes.some((node) => node.native?.["automationId"] === id)) return true;
    if (Date.now() >= deadline) return false;
    // A live read takes seconds; a recorded one takes none, and must not spin.
    await new Promise((done) => setTimeout(done, 250));
  }
}

/**
 * Snapshot once the screen has finished arriving (T11.1).
 *
 * A rail click is a request the app answers with a `load()` over five or six
 * endpoints, and a snapshot taken the instant after it is a snapshot of the
 * screen that was there before — or of half the one that is coming. The live
 * gate found `app.inspector` missing `inspector-candidate-table` on a Bindings
 * screen that had it a second later, intermittently, which is the worst way for
 * a check to be wrong: it fails on a slow machine and passes on a fast one, and
 * says nothing about either.
 *
 * "Finished arriving" is *the tree has stopped changing*: two consecutive reads
 * with the same node count and the same set of ids. That needs no knowledge of
 * which screen is coming, which is what keeps this in the suite rather than in
 * a table of per-screen selectors.
 */
async function settled(
  context: Parameters<ConformanceCase["run"]>[0],
  what: string,
): Promise<readonly Node[]> {
  const shape = (nodes: readonly Node[]): string =>
    `${nodes.length}:${nodes
      .map((one) => one.native?.["automationId"] ?? "")
      .filter((one) => one !== "")
      .join(",")}`;

  let nodes = (await context.surface.snapshot()).nodes as readonly Node[];
  let before = shape(nodes);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const again = (await context.surface.snapshot()).nodes as readonly Node[];
    const now = shape(again);
    nodes = again;
    if (now === before) return nodes;
    before = now;
  }
  context.check(`the ${what} screen stopped changing`, false, {
    expected: "two consecutive reads of the same tree",
    actual: `still changing after 20 reads (${nodes.length} nodes)`,
  });
  return nodes;
}

/**
 * The palette's tree once it has finished arriving, after its opener was pressed.
 *
 * Not the first read after the press. The palette draws its rows, then orders
 * them for the screen in view, and a row's place in the tree is how `atspi`
 * addresses it (an index path from the window down): the Linux gate read the
 * palette at once, pressed `palette-go-flows` by the path that read gave it,
 * and the bus answered `IndexError` because the rows had moved under it. Polled
 * for the row the caller is about to press, then read until the tree stops
 * changing, as a rail screen is (`settled`).
 */
async function paletteSettled(
  context: Parameters<ConformanceCase["run"]>[0],
  row: string,
): Promise<readonly Node[]> {
  await until(context, row, 15_000);
  return await settled(context, "palette");
}

/**
 * Open a screen the rail does not carry, through the command palette.
 *
 * `run`, `record`, `heal` and `explorer` are reached from another screen — a run
 * from starting one, a decision from a recording session — and the palette's
 * `Go to` group is the one place every screen has a row (LLD §13.7). This is the
 * suite driving the application the way LLD §13.7 says a person does, rather
 * than the app growing a rail row so that a test could click it.
 */
async function openFromPalette(
  context: Parameters<ConformanceCase["run"]>[0],
  screen: string,
): Promise<readonly Node[]> {
  const before = (await context.surface.snapshot()).nodes as readonly Node[];
  const opener = before.find(
    (node) => node.native?.["automationId"] === "open-command-palette",
  );
  context.check("the top bar offers the command palette", opener !== undefined, {
    expected: 'a control whose automationId is "open-command-palette"',
  });
  if (opener === undefined) return before;

  await context.surface.act("click", opener.ref);
  const open = await paletteSettled(context, `palette-go-${screen}`);
  /*
   * By id, not by name. A palette row's accessible name is its whole contents —
   * the area, the label and the CLI command — so a search for "Go to Run"
   * matches the `<span>` inside the button rather than the button, and clicking
   * a span does nothing at all.
   */
  const rowId = `palette-go-${screen}`;
  const row = open.find((node) => node.native?.["automationId"] === rowId);
  context.check(`the palette has a "${rowId}" row`, row !== undefined, {
    expected: `a control whose automationId is "${rowId}"`,
    actual: open
      .map((node) => node.native?.["automationId"])
      .filter((one) => one?.startsWith("palette-go-") === true),
  });
  if (row === undefined) return open;

  await context.surface.act("click", row.ref);
  return await settled(context, screen);
}

/**
 * The rows the command palette offers here, without running one.
 *
 * Every toolbar action is a palette row by construction (`actionsForScreen` is
 * both lists), which is what makes a button the toolbar has shed still
 * reachable. Opened, read, and closed by choosing the `Go to` row of the screen
 * in view (`here`), so the screen is left as it was found.
 *
 * Not closed with Escape. The `atspi` gate on run 48127700207 pressed Escape
 * here and the palette stayed open with its field reading as a query and no row
 * left under it; Radix keeps the rest of the window `aria-hidden` while the
 * dialog is open, so every case after `app.run` found no rail at all and
 * failed, eight of them. A key is the adapter's to synthesise and this case is
 * not about keys: a `Go to` row is a control the palette itself offers, chosen
 * the way every other control in this suite is, on every adapter.
 */
async function paletteRows(
  context: Parameters<ConformanceCase["run"]>[0],
  here: string,
): Promise<ReadonlySet<string>> {
  const before = (await context.surface.snapshot()).nodes as readonly Node[];
  const opener = before.find(
    (node) => node.native?.["automationId"] === "open-command-palette",
  );
  context.check("the top bar offers the command palette", opener !== undefined, {
    expected: 'a control whose automationId is "open-command-palette"',
  });
  if (opener === undefined) return new Set();

  await context.surface.act("click", opener.ref);
  const open = await paletteSettled(context, `palette-go-${here}`);
  const rows = new Set(
    open
      .map((node) => node.native?.["automationId"])
      .filter((one): one is string => one?.startsWith("palette-") === true),
  );
  const back = `palette-go-${here}`;
  const row = open.find((node) => node.native?.["automationId"] === back);
  context.check(`the palette has a "${back}" row to close it on`, row !== undefined, {
    expected: `a control whose automationId is "${back}"`,
    actual: [...rows].filter((one) => one.startsWith("palette-go-")),
  });
  if (row !== undefined) await context.surface.act("click", row.ref);
  await settled(context, "palette's");
  return rows;
}

/**
 * Open Session's record view, the way a person reaches it now (224d3c00,
 * 30770e4d).
 *
 * Record is not a tab any more. Draft 2.27 made Record, Say and Do modes of
 * Session, and this went there by the rail's Session row and the
 * `session-mode-record` tab. The owner's UAT on 2026-10-18 took the strip away
 * ("Record was a tab that watched nothing; it is Do's button now", 224d3c00):
 * with one mode left Session draws no tabs, and the record view is what Flows'
 * Bind targets opens (30770e4d). That is the route the app's own
 * `shell.spec.ts` takes (`goToMode("record")`): choose a flow, then Bind
 * targets — on the bar, or in the palette where a narrow bar has shed it.
 *
 * The flow is the one `startARun` runs: Bind targets with nothing chosen binds
 * every flow, and is not offered while any of them needs a typed input.
 */
async function openRecordView(
  context: Parameters<ConformanceCase["run"]>[0],
): Promise<readonly Node[]> {
  const flows = await chooseFlow(context, ONE_FLOW);
  if (flows === undefined) return (await context.surface.snapshot()).nodes as readonly Node[];

  const bind = flows.find((node) => node.native?.["automationId"] === "action-record-start");
  if (bind !== undefined) {
    await context.surface.act("click", bind.ref);
  } else {
    const opener = flows.find((node) => node.native?.["automationId"] === "open-command-palette");
    context.check("the top bar offers the command palette", opener !== undefined, {
      expected: 'a control whose automationId is "open-command-palette"',
    });
    if (opener === undefined) return flows;
    await context.surface.act("click", opener.ref);
    const open = await paletteSettled(context, "palette-record-start");
    const row = open.find((node) => node.native?.["automationId"] === "palette-record-start");
    context.check("Bind targets is offered, on the Flows bar or in the palette", row !== undefined, {
      expected: 'a control whose automationId is "action-record-start", or the palette row "palette-record-start"',
      actual: open
        .map((node) => node.native?.["automationId"])
        .filter((one) => one?.startsWith("palette-") === true)
        .slice(0, 20),
    });
    if (row === undefined) return open;
    await context.surface.act("click", row.ref);
  }

  const arrived = await until(context, "record-session");
  context.check("Bind targets opened Session's record view", arrived, {
    expected: 'a control whose automationId is "record-session", within 60 s',
  });
  return await settled(context, "record view");
}

/**
 * Everything under `root`, by reference chain (T12.3).
 *
 * By `parent`, not by `depth` and position: a snapshot is a flat list with a
 * depth per node (LLD §2.2) and it is **not** in tree order — the desktop
 * adapters walk breadth-first, so every node at depth 12 precedes every node at
 * depth 13. A "contents are the deeper nodes that follow it" reading is wrong on
 * that shape, and wrong quietly: it returns an empty subtree and the case says
 * the row is blank. `parent` is what the adapters' own `snapshot({ root })` uses
 * and is what tree structure means here.
 */
function inside(nodes: readonly Node[], root: Node): Node[] {
  const kept = new Set<string>([root.ref]);
  const out: Node[] = [];
  for (const node of nodes) {
    if (node.ref === root.ref) continue;
    if (node.parent !== undefined && kept.has(node.parent)) {
      kept.add(node.ref);
      out.push(node);
    }
  }
  return out;
}

/**
 * Characters that draw nothing and only say where a line may break: the soft
 * hyphen, the zero-width space and joiners, the word joiner and the BOM.
 */
const INVISIBLE_BREAKS = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu;

/** Everything `node` and its descendants say. */
function subtreeText(nodes: readonly Node[], node: Node): string {
  return [node, ...inside(nodes, node)]
    .map((one) => `${one.name ?? ""} ${one.value ?? ""}`)
    .join(" ")
    .replace(INVISIBLE_BREAKS, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether `text`, read off a subtree, says `wanted` — a file name, an address,
 * an id: a value with no spaces of its own.
 *
 * Compared with the spaces taken out (W2U-14, 83c35c3c). The app offers a line
 * break after each separator of such a value — `<wbr>` in `Breakable`, which
 * draws nothing and which a person reads as one word — and Chromium publishes
 * each piece as a text node of its own. `subtreeText` joins nodes with a space,
 * so `guards-and-compensation.flow` arrived on `ax` and `uia` as
 * "guards- and- compensation. flow" (run 48127700207), and the gate said the
 * flow list did not offer a flow that was on the screen. What the window says
 * is right; the joining is the suite's, so the suite undoes it.
 */
function says(text: string, wanted: string): boolean {
  const squeeze = (one: string): string => one.replace(INVISIBLE_BREAKS, "").replace(/\s+/g, "");
  return squeeze(text).includes(squeeze(wanted));
}

/**
 * The one flow the cases that need a flow chosen choose.
 *
 * Run, and Bind targets, with nothing selected act on *every* flow the project
 * has, and two of the fixtures' stories take a typed input with no default. The
 * service answers that honestly and the status bar says so:
 *
 *   /run answered 400: {"error":"missing-inputs","missing":[…]}
 *
 * which is correct behaviour and not a run. `guards-and-compensation.flow`
 * needs nothing.
 */
const ONE_FLOW = "guards-and-compensation.flow";

/**
 * Open Flows and choose `wanted` in its list; the screen after, or `undefined`
 * (checked) when the list does not offer it.
 */
async function chooseFlow(
  context: Parameters<ConformanceCase["run"]>[0],
  wanted: string,
): Promise<readonly Node[] | undefined> {
  const flows = await openScreen(context, "rail-flows", "flows-list");
  /*
   * By what the row *says*, not by its own name: a table row's accessible name
   * is empty on macOS and the file name is on a cell inside it. Reading the
   * subtree is what a person does when they look at a row.
   */
  const row = flows.find((node) => node.role === "row" && says(subtreeText(flows, node), wanted));
  context.check(`the flow list offers ${wanted}`, row !== undefined, {
    expected: `a row whose cells say ${wanted}`,
    actual: flows
      .filter((node) => node.role === "row")
      .map((node) => subtreeText(flows, node).slice(0, 60))
      .slice(0, 12),
  });
  if (row === undefined) return undefined;
  await context.surface.act("click", row.ref);
  const after = await settled(context, "rail-flows");
  /*
   * Chosen, or clicked again where a person clicks (runs 48237113257 and
   * 48275306992). The row says it is chosen (`aria-selected`, the "selected"
   * state). On Windows a row is a `DataItem` offering `Invoke`, so the uia
   * adapter invoked it — Chromium's default action, not a click — and the app's
   * handler never ran: nothing was chosen, Run opened nothing and Bind targets
   * stayed disabled. So the click goes again to something inside the row that
   * offers no pattern, where the uia adapter can only use the mouse, which the
   * row's own click handler hears: the file name's text where the tree has one
   * (ax, atspi), else the cell that says the name (uia shows cells, no text).
   */
  const again = after.find((node) => node.role === "row" && says(subtreeText(after, node), wanted));
  if (again === undefined || again.states?.includes("selected") === true) return after;
  const within = inside(after, again);
  const name =
    within.find((node) => node.role === "text" && (node.name ?? "").trim() !== "") ??
    within.find((node) => node.role === "cell" && says(subtreeText(after, node), wanted));
  if (name === undefined) return after;
  /*
   * Where the adapter cannot click a cell (run 48305670342: atspi's cells offer
   * only clickAncestor and showContextMenu, and ax's AXPress on one is refused),
   * the first click is the one that chose: those rows choose on a click and do
   * not say "selected". A refused second click changed nothing, so the list as
   * it was after the first one stands.
   */
  try {
    await context.surface.act("click", name.ref);
  } catch (error) {
    if (REFUSED_CLICK.has((error as Error).name)) return after;
    throw error;
  }
  return await settled(context, "rail-flows");
}

/** The errors an adapter answers with when the element it was given takes no click: nothing was done. */
const REFUSED_CLICK = new Set(["UnsupportedError", "AxBridgeError"]);

/**
 * Press Run on the Flows screen and wait for the Run screen (T12.3, K6).
 *
 * The gesture a person makes, so that the branch of `app.result` that reads a
 * table with rows in it is the branch the live gate takes. It is best effort in
 * one direction only: a Run button that is not there, or a Run screen that
 * never arrives, is *checked* — the point is a run — but the run's own verdict
 * is not, because the flow drives `apps/sample-web` and a red run fills the
 * Runs screen exactly as a green one does.
 */
async function startARun(context: Parameters<ConformanceCase["run"]>[0]): Promise<void> {
  /*
   * One flow, chosen first — the same thing the app's own Playwright case does,
   * and for the same reason (`ONE_FLOW`).
   */
  const flows = await chooseFlow(context, ONE_FLOW);
  if (flows === undefined) return;

  const run = flows.find((node) => node.native?.["automationId"] === "action-run-flow");
  context.check("the Flows screen has a Run button", run !== undefined, {
    expected: 'a control whose automationId is "action-run-flow"',
    actual: flows.map((node) => node.native?.["automationId"]).filter(Boolean).slice(0, 20),
  });
  if (run === undefined) return;

  await context.surface.act("click", run.ref);

  /*
   * Polled until the Run screen's steps pane is there, not slept (LLD §16's
   * timing rule): a run is a compile, a browser launch and a story, and how
   * long that takes is a property of the machine.
   */
  const deadline = Date.now() + 180_000;
  let arrived = false;
  while (!arrived && Date.now() < deadline) {
    const now = (await context.surface.snapshot()).nodes as readonly Node[];
    arrived = now.some((node) => node.native?.["automationId"] === "run-steps");
  }
  context.check("pressing Run opened the Run screen", arrived, {
    expected: 'a control whose automationId is "run-steps", within 180 s',
  });
}

export const DESKTOP_CASES: readonly ConformanceCase[] = [
  {
    id: "app.snapshot",
    page: "Yam",
    description:
      "The window's snapshot is the normalised shape of LLD §2.2, in the ARIA role vocabulary.",
    async run({ surface, check, equals }) {
      const snapshot = await surface.snapshot();
      const nodes = snapshot.nodes as readonly Node[];

      check("the snapshot has nodes", nodes.length > 0, {
        expected: "> 0",
        actual: nodes.length,
      });
      check(
        "every node has a reference, a role and a states array",
        nodes.every(
          (node) =>
            typeof node.ref === "string" &&
            node.ref !== "" &&
            typeof node.role === "string" &&
            Array.isArray(node.states),
        ),
        { expected: "ref, role, states on every node", actual: nodes[0] },
      );
      /*
       * The requirement this case exists for (REQ-SURF-4): the roles are ARIA
       * roles, on a tree that arrived as `ControlType`s or `AXRole`s.
       */
      check("the root is a window", nodes[0]?.role === "window", {
        expected: "window",
        actual: nodes[0]?.role,
      });
      check("no node reports a native role as its role", !nodes.some((node) => /^AX|^UIA_/.test(node.role)), {
        expected: "ARIA roles only",
        actual: nodes.filter((node) => /^AX|^UIA_/.test(node.role)).map((node) => node.role),
      });
      check(
        "every interactive node has a box, so a pointer fallback has somewhere to click",
        nodes
          .filter((node) => ["button", "tab", "combobox", "textbox", "link"].includes(node.role))
          .every((node) => Array.isArray(node.box) && node.box.length === 4),
        { expected: "[x, y, width, height] on every control" },
      );
      /*
       * Every interactive control is named (P8-F3, LLD §13.7's accessibility
       * contract, §7.5).
       *
       * > Every button, link, tab, field, and row action has a visible label
       * > that is its accessible name, and an id in the `automationId` form the
       * > desktop adapters read; the desktop snapshot case fails on an unnamed
       * > interactive control.
       *
       * The Phase 8 verification found three unnamed `AXButton`s on the app's
       * Project screen and this suite said nothing, because no case asked. A
       * control with no name cannot be addressed by a flow sentence ("Click the
       * … button"), cannot be bound by a `role`+`name` candidate, and is
       * unreachable with a screen reader — three separate failures of the same
       * omission.
       */
      const unnamed = nodes.filter(
        (node) => isInteractiveRole(node.role) && (node.name ?? "").trim() === "",
      );
      check("every interactive control has an accessible name", unnamed.length === 0, {
        expected: "0 unnamed buttons, links, tabs, fields or menu items",
        actual: unnamed.map((node) => `${node.role} ${node.ref}`).slice(0, 20),
      });

      /*
       * And the *id* half of §13.7's contract, which T10.3 turns on (P8-F3).
       *
       * > every button, link, tab, field, and row action has a visible label
       * > that is its accessible name, **and an id in the `automationId` form
       * > the desktop adapters read**
       *
       * Phase 9 left this out with a reason: the eleven legacy screens were
       * still in the application and several of their controls were named and
       * not identified, so the check would have failed the live gate on screens
       * that phase was not allowed to rebuild. T10.3 deleted them. Every control
       * in the app now comes from `@svatah/yam-ui`, which refuses one without both.
       *
       * Chromium publishes an element's `id` as `AXDOMIdentifier` on macOS and
       * as `AutomationId` on Windows, and `automationIdOf` in each adapter reads
       * it; a control with a name and no id is one a rewording breaks
       * permanently, because the name is the only thing a binding could have
       * matched on.
       */
      /*
       * Standard window chrome is exempt (P10-F2).
       *
       * The window's close, minimise and zoom buttons are the *window
       * manager's*, not the application's: macOS creates them, names them by
       * subrole (P8-F3's table), and gives an application no way to put an
       * `AXIdentifier` or a DOM `id` on them. Without this the rule fails on
       * every macOS window that has ever existed, which is a rule about the
       * platform rather than about the app — and a live gate that can never go
       * green teaches a reader to ignore it.
       *
       * The exemption is a closed list of controls the platform owns
       * (`isWindowChrome`), read from the adapter's `native` bag. Not a name
       * pattern: a button the *application* labelled "Close" is the
       * application's, and it still has to carry an id.
       */
      const unidentified = nodes.filter(
        (node) =>
          isInteractiveRole(node.role) &&
          !isWindowChrome(node) &&
          (node.native?.["automationId"] ?? "").trim() === "",
      );
      check("every interactive control has an automationId", unidentified.length === 0, {
        expected: "0 controls with a name and no id, window chrome aside",
        actual: unidentified.map((node) => `${node.role} "${node.name ?? ""}"`).slice(0, 20),
      });

      /*
       * And the exemption is *used*, not merely available: a window without its
       * own three buttons in the snapshot is a snapshot that stopped reading
       * the window frame, which is how a tree read could silently shrink and
       * still pass everything above.
       */
      const chrome = nodes.filter((node) => isWindowChrome(node));
      /*
       * Or the window itself carries them, as UI Automation's Window pattern.
       *
       * UIA can publish a window's close, minimise and maximise two ways: as
       * caption buttons under a title bar, or as the window element's own
       * `WindowPattern`. Chromium's frame on Windows publishes only the second.
       * The Windows runner's trace looked three ways and found no button: the
       * walk from the window reaches `RootView` and no title bar, the raw
       * view's children are `Intermediate D3D Window` and `RootView`, and
       * hit-testing at each caption button's place answers the window. What a
       * UIA client can use there is the pattern, so the pattern is what counts.
       * An adapter that reports no patterns (AX) still needs the three buttons.
       */
      const root = nodes[0];
      /*
       * Only of an adapter that says it publishes them (Draft 2.29).
       *
       * On Linux the decorations belong to the window manager's process and are
       * in no application's accessibility tree — under any desktop, and on the
       * bare `Xvfb` the gate runs on there is no window manager to own them at
       * all. Asking `atspi` for three buttons is asking it to invent one, so
       * the adapter declares `windowChrome` and this is skipped where it is
       * false. It still bites on `ax` and `uia`, which is where a tree read
       * that quietly stopped at the application's content would show up.
       */
      if (surface.capabilities().windowChrome) {
        const windowPattern =
          chrome.length >= 3 || root === undefined
            ? false
            : String((await surface.describe(root.ref)).attrs["patterns"] ?? "")
                .split(",")
                .includes("Window");
        check("the window's own controls are in the snapshot", chrome.length >= 3 || windowPattern, {
          expected: ">= 3 window-chrome controls (close, minimise, zoom), or a window that is their Window pattern",
          actual: chrome.map((node) => `${node.role} "${node.name ?? ""}"`).slice(0, 8),
        });
      }

      equals("the snapshot hash is a hash", /^[0-9a-f]{16,}$/.test(snapshot.hash), true);
      check("the snapshot renders text with references", snapshot.text.includes("[ref="), {
        expected: "[ref=…] annotations in Snapshot.text",
        actual: snapshot.text.slice(0, 120),
      });
    },
  },

  {
    id: "app.project",
    page: "Yam",
    description:
      "Flow 1: a project is open, and every rail item of LLD §13.7 is addressable by its id.",
    async run(context) {
      const { check, equals } = context;
      const nodes = (await context.surface.snapshot()).nodes as readonly Node[];

      /*
       * "Create a project" (LLD §16) is read as "the window has one open". The
       * app opens one through a *native* file chooser, which is another
       * application's window and outside this adapter's session — so the flow
       * the suite drives is what a person sees after that.
       */
      const ids = new Set(
        nodes.map((node) => node.native?.["automationId"]).filter((one) => one !== undefined),
      );
      equals(
        "all eight rail items are addressable",
        RAIL.filter(([id]) => ids.has(id)).length,
        RAIL.length,
      );
      check(
        "the rail rows carry their labels as their names",
        RAIL.every(([id, label]) => {
          const found = nodes.find((node) => node.native?.["automationId"] === id);
          /*
           * `rail-flows` is the one variant 1 renames, so it is checked by id
           * and not by name — which is exactly the property the healing case
           * measures.
           */
          return found !== undefined && (id === "rail-flows" || found.name === label);
        }),
        {
          expected: "every rail row named as LLD §13.7's rail names it",
          actual: RAIL.map(([id]) => nodes.find((n) => n.native?.["automationId"] === id)?.name),
        },
      );
      /*
       * The gate opens `evals/fixtures`, whose config names the project
       * `yam-fixtures`. Until Draft 2.18 this looked for the product name
       * anywhere in the tree, which the fixture flow `svatah.flow` satisfied by
       * accident; until T14 it looked only in the crumb. T14 made the crumb
       * section then screen and put the project on the top bar's
       * `open-project` button, as "Project: <directory>". The trees the adapters'
       * replay tests serve were recorded before T14 and name it in the crumb, so
       * both count — the claim is that the window names the project, not where.
       */
      const project = nodes.find((node) => node.native?.["automationId"] === "open-project");
      check(
        "the open project is named in the window",
        /^Project: (yam-)?fixtures$/.test(project?.name ?? "") ||
          nodes.some((node) => {
            const text = node.name ?? node.value ?? "";
            return text === "fixtures" || text.includes("yam-fixtures");
          }),
        {
          expected: 'the top bar\'s "open-project" button naming the project, "Project: fixtures", or the crumb',
          actual: project?.name,
        },
      );
      check(
        "the eleven tabs are gone (T10.3)",
        !nodes.some((node) => node.role === "tab" && node.name === "Flow editor"),
        { expected: "no legacy screen tab", actual: nodes.filter((n) => n.role === "tab").map((n) => n.name) },
      );
    },
  },

  {
    id: "app.flow",
    page: "Yam",
    description: "Flow 2: a flow file opens in the editor, with its plan and its lint beside it.",
    async run(context) {
      const { check } = context;
      const nodes = await openScreen(context, "rail-flows", "flows-list");

      check(
        "the flow list is addressable",
        nodes.some((node) => node.native?.["automationId"] === "flows-list"),
        { expected: 'a control whose automationId is "flows-list"' },
      );
      check(
        "the editor, the plan and the history are tabs",
        ["editor", "plan", "history"].every((one) =>
          nodes.some((node) => node.role === "tab" && node.native?.["automationId"] === one),
        ),
        {
          expected: "three tabs: editor, plan, history",
          actual: nodes.filter((node) => node.role === "tab").map((node) => node.name),
        },
      );
      check(
        "the flow's own lines are in the window",
        nodes.some((node) => (node.name ?? node.value ?? "").includes(".flow")),
        { expected: "a flow file name somewhere on the screen" },
      );
    },
  },

  {
    id: "app.run",
    page: "Yam",
    description: "Flow 3: the Flows toolbar offers Record and Run, and the Run screen renders.",
    async run(context) {
      const { check } = context;
      const flows = await openScreen(context, "rail-flows", "flows-list");

      /*
       * Draft 2.12 §13.7: "the Flows toolbar shows Record and Run". Both by
       * their `automationId`, which is what a binding survives a rewording on.
       *
       * On the bar, or in the palette. A toolbar that no longer fits sheds its
       * secondary buttons right to left (T10, `Toolbar` in `parts.tsx`), and a
       * shed button is hidden, so it is not in the tree at all; every toolbar
       * action is a palette row by construction, and that is where the app
       * sends it. On the macOS runner's window the bar shed "Bind targets"
       * (`record.start`, its last action), and this reported Record missing.
       */
      const wanted = ["action-record-start", "action-run-flow"];
      const onBar = new Set(
        wanted.filter((id) => flows.some((node) => node.native?.["automationId"] === id)),
      );
      const rows = onBar.size === wanted.length ? new Set<string>() : await paletteRows(context, "flows");
      for (const id of wanted) {
        const row = `palette-${id.slice("action-".length)}`;
        check(`the toolbar offers "${id}"`, onBar.has(id) || rows.has(row), {
          expected: `a control whose automationId is "${id}", or, shed from a bar that is full, the palette row "${row}"`,
          actual: flows
            .filter((node) => node.role === "button")
            .map((node) => node.native?.["automationId"] ?? node.name)
            .slice(0, 20),
        });
      }

      // And the Run screen itself, through the palette: it is not on the rail,
      // because a run is reached from starting one.
      const run = await openFromPalette(context, "run");
      check(
        "the Run screen carries the stories of the run it is showing",
        run.some((node) => node.native?.["automationId"] === "run-stories"),
        {
          expected: 'a control whose automationId is "run-stories"',
          actual: run.map((node) => node.native?.["automationId"]).filter((one) => one !== undefined).slice(0, 20),
        },
      );
    },
  },

  {
    id: "app.result",
    page: "Yam",
    description:
      "Flow 4: the gate makes a run through the Run screen, then the Runs screen lists it.",
    async run(context) {
      const { check } = context;

      /*
       * A run is *made* before the table is read (T12.3, K6).
       *
       * Until Draft 2.15 this case accepted "either the runs are listed, or the
       * screen says there are none", and on a clean checkout it always took the
       * second branch: `evals/fixtures/runs` is ignored by git. So the branch
       * that matters — a table with rows in it, each with a status — was never
       * exercised by the live gate, and a Runs screen that had stopped
       * rendering rows would have passed.
       *
       * So the gate presses Run on the Flows screen, the way a person does, and
       * waits for the Run screen to arrive. The run's own *verdict* is not
       * asserted and must not be: the fixtures flow drives `apps/sample-web`,
       * which the gate starts but a host may still refuse a port to, and a red
       * run fills this screen exactly as a green one does. What is asserted is
       * that a row appeared and that it says what happened.
       */
      await startARun(context);

      const nodes = await openScreen(context, "rail-runs", "runs-table");

      check(
        "the runs table is addressable",
        nodes.some((node) => node.native?.["automationId"] === "runs-table"),
        { expected: 'a control whose automationId is "runs-table"' },
      );
      /*
       * The three filter chips the `Results` artboard draws, each a real control
       * with a name that says what it filters and what it is set to (T10.1).
       */
      for (const id of ["runs-filter-behavior", "runs-filter-invoker", "runs-filter-status"]) {
        check(
          `the ${id} chip is addressable`,
          nodes.some((node) => node.native?.["automationId"] === id),
          { expected: `a control whose automationId is "${id}"` },
        );
      }
      /*
       * `name ?? value`, because a static text's string is its `AXValue` on
       * macOS and its `Name` on Windows, and this case has to pass on both. A
       * project with runs shows them; one without says so, and says what writes
       * one — the empty state is a state, not a failure (T8.2).
       */
      const table = nodes.find((node) => node.native?.["automationId"] === "runs-table");
      const contents = table === undefined ? [] : inside(nodes, table);

      /*
       * A table with a run in it, and the run says what happened to it
       * (T12.3's Validate).
       *
       * A *row* that carries a status, rather than "the table's text contains
       * one somewhere": a header cell says `STATUS` and would satisfy the
       * looser reading on a table with no runs at all, which is the branch this
       * case exists to stop taking. The vocabulary is `results.schema.json`'s
       * and any of it will do — whether that run passed is the sample
       * application's business, not this suite's.
       */
      const STATUS = /\b(passed|failed|healed|aborted|stopped|running)\b/i;
      const runs = contents
        .filter((node) => node.role === "row")
        .filter((node) => STATUS.test(subtreeText(nodes, node)));
      check("the runs table lists at least one run, and it says what happened", runs.length > 0, {
        expected: "a row whose cells carry a status from the results schema",
        actual: contents
          .filter((node) => node.role === "row")
          .map((node) => subtreeText(nodes, node).slice(0, 80))
          .slice(0, 8),
      });
    },
  },

  {
    id: "app.api-client",
    page: "Yam",
    description: "Flow 5: the API screen's request list and its headers are addressable.",
    async run(context) {
      const { check } = context;
      const nodes = await openScreen(context, "rail-api", "api-requests");

      check(
        "the named requests are addressable",
        nodes.some((node) => node.native?.["automationId"] === "api-requests"),
        { expected: 'a control whose automationId is "api-requests"' },
      );
      check(
        "the request's headers are on the screen",
        nodes.some((node) => node.native?.["automationId"] === "api-headers"),
        {
          expected: 'a control whose automationId is "api-headers"',
          actual: nodes.map((node) => node.native?.["automationId"]).filter((one) => one !== undefined).slice(0, 20),
        },
      );
      check(
        "Send is offered, with the accelerator the model gives it",
        nodes.some((node) => node.native?.["automationId"] === "action-api-send"),
        { expected: 'a control whose automationId is "action-api-send"' },
      );
    },
  },

  {
    id: "app.inspector",
    page: "Yam",
    description:
      "T10.3: the right inspector is a list of landmarks, which is what makes controlPath short.",
    async run(context) {
      const { check } = context;
      const nodes = await openScreen(context, "rail-bindings", "inspector-candidate-table");

      /*
       * LLD §13.6: "screen containers carry landmark roles so `controlPath`
       * candidates are short and stable". The inspector is the densest of them
       * — a stack of `<section aria-labelledby>` — and it is where a desktop
       * binding's ancestry is most likely to be long if they are missing.
       */
      check(
        "the inspector is on the screen and named",
        nodes.some((node) => node.name === "Inspector"),
        {
          expected: 'a container named "Inspector"',
          actual: nodes.map((node) => node.name).filter((one) => one !== undefined).slice(0, 24),
        },
      );
      check(
        "a binding's resolver order is addressable",
        nodes.some((node) => node.native?.["automationId"] === "inspector-candidate-table"),
        {
          expected: 'a control whose automationId is "inspector-candidate-table"',
          actual: nodes.map((node) => node.native?.["automationId"]).filter((one) => one !== undefined).slice(0, 24),
        },
      );
    },
  },

  {
    id: "app.no-navigation",
    page: "Yam",
    description: "A desktop adapter refuses the web-only calls rather than pretending.",
    async run({ surface, throws }) {
      /*
       * The boundary REQ-SURF-5 draws, from the other side. A desktop adapter
       * that answered `navigate` with a silent no-op would let a plan compiled
       * for the web "pass" against an application it never touched.
       */
      /*
       * `UnsupportedError` since the refusal became its own class (SF-11); a
       * `NavigationError` is still conformant, so an adapter written against
       * the earlier contract does not start failing a suite it passed.
       */
      await throws(
        "navigate is refused as unsupported",
        () => surface.act("navigate", undefined, { url: "https://example.test" }),
        ["UnsupportedError", "NavigationError"],
      );
      await throws(
        "read('url') is refused as unsupported",
        () => surface.read("url"),
        ["UnsupportedError", "NavigationError"],
      );
    },
  },
];


/* ────────────────────────────────────────────────────────────────────────────
 * The desktop healing cases (Draft 2.8 LLD §16, T7.1)
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * > the app gains `YAM_A11Y_VARIANT=1|2`, where variant 1 renames one screen
 * > tab and one button on the Project screen and variant 2 moves the Record
 * > screen's gateway control into a different panel; a binding recorded at
 * > variant 0 must relocalize on both through the desktop adapter with the same
 * > weights and threshold as the web healing eval, and the desktop conformance
 * > report records the outcome per case.
 *
 * This is T6.1's "healing variant subset (renamed control, moved panel)", which
 * Phase 6 shipped without and without a deviation (Phase 6 verification, F3).
 *
 * ## Each case runs at two variants and is *measured* at one (Draft 2.9 §7.5)
 *
 * A healing case cannot be one pass: the binding has to exist *before* the
 * interface changes. So each case declares `variants: [0, N]` and does one of
 * two things depending on which window it is looking at.
 *
 * - At **variant 0** it finds the control by its `automationId`, fingerprints
 *   it, and remembers the fingerprint and the ground-truth key. It reports
 *   `skipped`: nothing about the adapter has been established, and Phase 7
 *   reported these as failed cases at a variant where the relocalization they
 *   are about had not happened yet (P7-F4). A recording it could not make is
 *   still a failed check, so a silent no-op cannot pass for a skip.
 * - At **variant N** it recalls that fingerprint, relocalizes against the
 *   changed window, and checks that what came back is the same element — by the
 *   key, never by the name or the position, either of which is the thing the
 *   variant broke. This is the pass the report counts.
 *
 * `scripts/desktop-conformance.mjs` is what launches the app three times and
 * carries the recorded state between the passes.
 *
 * ## Why the key cannot help
 *
 * The ground truth is the control's `automationId`, which is the desktop
 * equivalent of `apps/sample-web`'s `data-yam-eval` (LLD §16). The web
 * healing eval keeps its key out of synthesis and fingerprints through
 * `bindings.ignoreAttributes` so that the eval cannot find the answer in the
 * answer key, and the injected healer does the same here. The case reads the
 * key through `describe()`, which does not apply that exclusion; the scorer
 * never sees it.
 */

/** The one control each case tracks, by the `automationId` that survives both variants. */
interface Subject {
  readonly key: string;
  readonly role: string;
  /**
   * How to reach the screen before looking (T10.3).
   *
   * A rail item's `automationId`, `palette:<label>` for a screen the rail
   * does not carry, or `session:record` for the view Flows' Bind targets
   * opens. By id and never by name, because variant 1's whole purpose is to
   * change a name — a case that navigated by one would fail at variant 1 for
   * the reason the variant exists.
   */
  readonly screen: string;
  /** What the control was called at variant 0, so a rename can be shown to bite. */
  readonly nameAtZero: string;
}

const byKey = (nodes: readonly Node[], key: string): Node | undefined =>
  nodes.find((node) => node.native?.["automationId"] === key);

/**
 * Record at variant 0, relocalize at the variant under test.
 *
 * One body for both cases, because the difference between them is *what
 * changed*, not what the case does about it — and a second copy of this would
 * be a second place for the check to drift.
 */
async function healingCase(
  context: CaseContext,
  id: string,
  subjects: readonly Subject[],
  variant: number,
): Promise<void> {
  const { check, equals } = context;
  let baselines = 0;
  const healing: DesktopHealing | undefined = context.healing;
  if (healing === undefined) {
    check(
      "a relocalizer was injected, so the healing case can run at all",
      false,
      {
        expected: "`yam surface conform --heal-state <path>`, which supplies the healer",
        actual: "no healer was injected",
      },
    );
    return;
  }

  for (const subject of subjects) {
    /*
     * The subject's own screen, at every variant, always (P10-F2).
     *
     * T10.3 had this look first and navigate only if the subject was not on the
     * window, because a rail item is on every screen and pressing a rail row
     * for nothing is waste. It cost the live gate its healing case. The
     * variant-0 pass runs after `app.inspector`, which leaves the app on the
     * Bindings screen, and the variant-1 pass runs alone on the Flows screen —
     * so the fingerprint was recorded through one ancestry
     * (`…/document/group/group/navigation/button`) and matched against another
     * (`…/document/group/navigation/button`), and `rolePathSim` fell below 1
     * for a reason that has nothing to do with the rename the case measures.
     *
     * With `text` at 0 by construction — the variant renames the control — the
     * most a proposal can score is 0.75 against a threshold of 0.72, so a
     * quarter of a point of role-path similarity is the whole margin. A
     * measurement whose before and after are taken on different screens is not
     * measuring the variant.
     *
     * The cost is one rail click per pass, which is a no-op when the screen is
     * already open and a no-op again in `packages/cli/test/desktop-healing.test.ts`,
     * where one recorded tree answers every read.
     *
     * A **palette** route is still taken only when the subject is not already
     * here, and that is not a compromise: opening the palette is a modal
     * detour, and the fixtures the replay test serves are single screens with
     * no palette in them at all. The screen a palette subject lives on is
     * reached the same way at both variants either way, because the subject is
     * on exactly one screen and the pass has to go there to find it.
     */
    const viaPalette = subject.screen.startsWith("palette:");
    // Session's record view is a detour of the same kind: a flow, then Bind targets.
    const viaRecord = subject.screen === "session:record";
    const here =
      viaPalette || viaRecord ? ((await context.surface.snapshot()).nodes as readonly Node[]) : undefined;
    const nodes =
      here !== undefined && byKey(here, subject.key) !== undefined
        ? here
        : viaPalette
          ? await openFromPalette(context, subject.screen.slice("palette:".length))
          : viaRecord
            ? await openRecordView(context)
            : await openScreen(context, subject.screen);
    const live = byKey(nodes, subject.key);

    if (healing.variant === 0) {
      /*
       * Record, and report nothing (Draft 2.9 §7.5, P7-F4).
       *
       * "A healing case is run only at the variant it is about." The variant-0
       * pass is not the case: it is the *before* the case needs, and a binding
       * that could not be recorded is a failure of the recording, not of
       * relocalization. Phase 7 scored these as cases at variant 0 and reported
       * them failed at a variant where the thing they measure had not happened
       * yet. A recording that cannot be made still fails — with a check — so a
       * silent no-op cannot masquerade as a skip.
       */
      if (live === undefined) {
        check(`"${subject.key}" is on the ${subject.screen} screen at variant 0`, false, {
          expected: `a ${subject.role} whose automationId is "${subject.key}"`,
          actual: nodes.filter((n) => n.role === subject.role).map((n) => n.name),
        });
        continue;
      }
      if (live.name !== subject.nameAtZero) {
        check(`"${subject.key}" is named "${subject.nameAtZero}" at variant 0`, false, {
          expected: subject.nameAtZero,
          actual: live.name,
        });
        continue;
      }
      const fingerprint = await healing.fingerprint(context.surface, live.ref);
      const described = await context.surface.describe(live.ref);
      healing.remember(`${id}:${subject.key}`, {
        fingerprint,
        key: subject.key,
        rolePath: described.rolePath,
        ...(typeof described.native?.["controlPath"] === "string"
          ? { controlPath: described.native["controlPath"] }
          : {}),
      });
      baselines += 1;
      continue;
    }

    const recorded = healing.recall(`${id}:${subject.key}`);
    if (recorded === undefined) {
      check(`a binding for "${subject.key}" was recorded at variant 0`, false, {
        expected: "a fingerprint carried over from the variant-0 pass",
        actual: "nothing was recorded — run the variant-0 pass first",
      });
      continue;
    }

    /*
     * The variant has to actually break something, or the case proves nothing.
     * A rename breaks the name; a move breaks the ancestry. Both are asserted
     * before the relocalization is, so a variant that silently stopped changing
     * the interface fails here rather than passing everywhere.
     */
    const renamed = live !== undefined && live.name !== subject.nameAtZero;
    /*
     * "Moved" is a change to where the control is *addressed from* — its
     * `controlPath`, which is the desktop candidate kind (LLD §7.5) — or to its
     * ancestor roles. The role path alone is too coarse for the app T10.3 left:
     * the toolbar and the session panel are both groups inside the workspace,
     * so a control moved between them kept an identical `rolePath` and the case
     * reported that nothing had changed when the whole tree around it had.
     */
    const described = live === undefined ? undefined : await context.surface.describe(live.ref);
    const moved =
      described !== undefined &&
      (JSON.stringify(described.rolePath) !== JSON.stringify(recorded.rolePath) ||
        described.native?.["controlPath"] !== recorded.controlPath);
    check(`variant ${variant} changed "${subject.key}"`, renamed || moved, {
      expected: "a different name, or a different place in the tree",
      actual: { name: live?.name, renamed, moved },
    });

    const healed = await healing.relocalize(context.surface, recorded.fingerprint, subject.role);
    /*
     * With the ranking when it fails. "ambiguous" alone says the healer refused
     * and not what it could not tell apart — which is the whole of what a person
     * reading the report needs to go and fix it.
     *
     * As one short line: the report cuts an `actual` at 160 characters, and the
     * ranking as JSON was cut off at the runner-up, the half that says why.
     */
    check(`"${subject.key}" relocalizes at variant ${variant}`, healed.outcome === "relocalized", {
      expected: "relocalized",
      actual:
        healed.outcome === "relocalized"
          ? healed.outcome
          : [
              `${healed.outcome}${healed.margin === undefined ? "" : ` by ${healed.margin.toFixed(3)}`}`,
              healed.runnerUp === undefined
                ? `best ${brief(healed.best, true)}`
                : `runner-up ${brief(healed.runnerUp, true)} behind ${brief(healed.best)}`,
            ].join("; "),
    });
    if (healed.outcome !== "relocalized" || healed.ref === undefined) continue;

    /*
     * The recovery is verified against the ground-truth key, never against the
     * proposal's own confidence — LLD §16's rule for the web healing eval, and
     * the difference between "something scored highly" and "it is the right
     * element".
     */
    const proposed = await context.surface.describe(healed.ref);
    equals(
      `the element it proposed is the one that was recorded ("${subject.key}")`,
      proposed.native?.["automationId"],
      recorded.key,
    );
  }

  if (healing.variant === 0 && baselines === subjects.length) {
    context.skip(
      `recorded ${baselines} binding(s) at variant 0; this case is measured at variant ${variant}`,
    );
  }
}

export const DESKTOP_HEALING_CASES: readonly ConformanceCase[] = [
  {
    id: "app.heal.renamed-control",
    page: "Yam",
    description:
      "LLD §16 variant 1: a rail item is renamed, and a binding recorded at variant 0 " +
      "relocalizes onto it.",
    variants: [0, 1],
    async run(context) {
      await healingCase(
        context,
        "app.heal.renamed-control",
        [
          /*
           * The rail item and the welcome screen's button, which is where
           * `project-open` lives now (T10.3). Both keep their ids and lose
           * their names at variant 1, which is the whole of what this measures.
           */
          { key: "rail-flows", role: "button", screen: "rail-flows", nameAtZero: "Flows" },
        ],
        1,
      );
    },
  },
  {
    id: "app.heal.moved-panel",
    page: "Yam",
    description:
      "LLD §16 variant 2: the record view's ways in move into the session panel's head, and a " +
      "binding recorded at variant 0 relocalizes onto its Bind targets button.",
    variants: [0, 2],
    async run(context) {
      /*
       * "Bind targets of …", not the gateway (2026-12-09). Variant 2 moved the
       * gateway chooser, which Record draws only with no session running; since
       * Record lost its tabs (224d3c00) every way in starts one, so at variant 0
       * the case had nothing to record. Bind targets' Stop was tried next: on
       * this project every target is bound, so a bind ends at once and its
       * Stop with it. Once it has ended Record shows the ways in again, and
       * variant 2 moves their row into the session panel's head.
       */
      await healingCase(
        context,
        "app.heal.moved-panel",
        [
          {
            key: "record-bind-flow",
            role: "button",
            screen: "session:record",
            nameAtZero: `Bind targets of ${ONE_FLOW}`,
          },
        ],
        2,
      );
    },
  },
];
