/**
 * The desktop cases' routes through the app as it is now (run 48127700207).
 *
 * The live gate needs a packaged app and a desktop; these run the same cases
 * against a small stand-in that behaves the way the CI runners saw the app
 * behave:
 *
 * - file names arrive split at their separators, because `Breakable` offers a
 *   `<wbr>` after each one and Chromium publishes each piece as its own text
 *   node (W2U-14) — `ax` and `uia` read "guards- and- compensation. flow";
 * - the command palette, once open, hides the rest of the window (Radix keeps
 *   it `aria-hidden`), and a pressed Escape is typed into its field instead of
 *   closing it, which is what the `atspi` runner did;
 * - Session draws no mode tabs, and the record view is what Flows' Bind targets
 *   opens (224d3c00, 30770e4d) — from the palette when the bar has shed it.
 */
import { describe, expect, it } from "vitest";
import { UnsupportedError, type ActArgs, type ActResult, type ElementDescription, type Ref, type SurfaceAction } from "@svatah/yam-surface";
import {
  DESKTOP_CASES,
  DESKTOP_HEALING_CASES,
  runSurfaceConformance,
  type ConformanceReport,
  type DesktopHealing,
  type RecordedElement,
} from "../src/index.js";
import { BrokenAdapter } from "./broken-adapter.js";

interface FakeNode {
  ref: string;
  role: string;
  name?: string;
  states: string[];
  parent?: string;
  native?: Record<string, string>;
}

type Screen = "flows" | "run" | "runs" | "record";

/** The stand-in: one screen at a time, a palette over it, and the clicks that move between them. */
class FakeYam extends BrokenAdapter {
  screen: Screen = "flows";
  palette = false;
  query = "";
  chosen: string | undefined;
  ran = false;
  readonly pressed: string[] = [];
  private nodes: FakeNode[] = [];
  private readonly rowFiles = new Map<string, string>();

  constructor(private readonly options: { waysInAtZero: boolean; variant: number; rowSelectsWithoutClick?: boolean; cellsOnly?: boolean; quietSelection?: boolean; cellsRefuseClick?: boolean }) {
    super({});
  }

  private tree(): FakeNode[] {
    let next = 0;
    const out: FakeNode[] = [];
    const add = (role: string, name: string | undefined, id?: string, parent?: string, states: string[] = []): string => {
      const ref = `e${next++}`;
      out.push({
        ref,
        role,
        ...(name === undefined ? {} : { name }),
        states,
        ...(parent === undefined ? {} : { parent }),
        ...(id === undefined ? {} : { native: { automationId: id } }),
      });
      return ref;
    };
    const root = add("window", "Yam");
    if (this.palette) {
      // Modal: the rest of the window is hidden while it is open.
      const dialog = add("dialog", "Command palette", "command-palette", root);
      add("combobox", "Search or run a command", "command-palette-query", dialog);
      const rows = add("listbox", "Commands", "command-palette-rows", dialog);
      if (this.query === "") {
        for (const id of ["record-start", "run-flow", "go-flows", "go-run", "go-runs", "go-session"]) {
          add("option", id, `palette-${id}`, rows);
        }
      }
      return out;
    }
    const rail = add("navigation", "Rail", undefined, root);
    for (const [id, label] of [
      ["rail-flows", "Flows"],
      ["rail-runs", "Runs"],
      ["rail-session", "Session"],
    ] as const) {
      add("button", label, id, rail);
    }
    add("button", "Command palette", "open-command-palette", root);
    const main = add("group", "Workspace", undefined, root);
    if (this.screen === "flows") {
      // A bar narrow enough to have shed Bind targets into the palette; Run is its primary and stays.
      add("button", "Run", "action-run-flow", main);
      const list = add("table", "Flows", "flows-list", main);
      for (const file of ["booking-compensation.flow", "guards-and-compensation.flow"]) {
        const row = add("row", "", undefined, list, this.chosen === file && this.options.quietSelection !== true ? ["selected"] : []);
        this.rowFiles.set(row, file);
        if (this.options.cellsOnly === true) {
          // What uia showed (run 48275306992): cells with names, no text inside, the break marks as spaces.
          add("cell", `${file.split(/(?<=[-.])/u).join(" ")} 3 stories`, undefined, row);
          add("cell", "not run", undefined, row);
          continue;
        }
        const cell = add("cell", "", undefined, row);
        // What `<wbr>` after each separator makes of a name in the tree.
        for (const piece of file.split(/(?<=[-.])/u)) add("text", piece, undefined, cell);
        add("cell", "3 stories", undefined, row);
      }
    } else if (this.screen === "run") {
      add("list", "Steps", "run-steps", main);
      add("list", "Stories", "run-stories", main);
    } else if (this.screen === "runs") {
      const table = add("table", "Runs", "runs-table", main);
      for (const id of ["runs-filter-behavior", "runs-filter-invoker", "runs-filter-status"]) add("button", id, id, main);
      if (this.ran) {
        const row = add("row", "", undefined, table);
        add("cell", "guards-and-compensation.flow", undefined, row);
        add("cell", "passed", undefined, row);
      }
    } else {
      // The ways in, once the bind has ended: under the session panel at variant 0, in its head at variant 2.
      const session = add("group", "The session", "record-session", main);
      const bind = "Bind targets of guards-and-compensation.flow";
      if (this.options.variant === 2) {
        const head = add("group", "", "record-session-head", session);
        add("text", "The session", undefined, head);
        const ways = add("group", "Ways in", undefined, head);
        add("button", "Record a new flow", "record-new-flow", ways);
        add("button", bind, "record-bind-flow", ways);
      } else if (this.options.waysInAtZero) {
        const start = add("group", "", "record-start", session);
        add("button", "Record a new flow", "record-new-flow", start);
        add("button", bind, "record-bind-flow", start);
      }
    }
    return out;
  }

  override async snapshot(): Promise<never> {
    this.nodes = this.tree();
    return {
      nodes: this.nodes,
      hash: "a60918dcb7c34118",
      text: this.nodes.map((one) => `${one.role} "${one.name ?? ""}" [ref=${one.ref}]`).join("\n"),
    } as never;
  }

  override async act(action: SurfaceAction, ref?: Ref, args: ActArgs = {}): Promise<ActResult> {
    if (action === "press") {
      const key = String(args["key"] ?? "");
      this.pressed.push(key);
      // What the atspi runner did with Escape: typed it into the field.
      if (this.palette) this.query += key;
      return { ok: true } as ActResult;
    }
    const id = this.nodes.find((one) => one.ref === ref)?.native?.["automationId"];
    /*
     * What uia did on Windows (run 48237113257): a row offers SelectionItem, so
     * the click selected it in the tree and the app heard nothing. A click on
     * its text is the mouse's, which the row's handler hears.
     */
    const clicked = this.nodes.find((one) => one.ref === ref);
    if (clicked?.role === "cell" && this.options.cellsRefuseClick === true) {
      // What atspi said (run 48305670342): a cell offers clickAncestor and showContextMenu, no click.
      throw new UnsupportedError(`"${clicked.name ?? ""}" declares no action for click. It offers: clickAncestor, showContextMenu.`, { adapter: "fake" });
    }
    const inRow =
      clicked?.role === "text"
        ? this.nodes.find((cell) => cell.ref === clicked.parent)?.parent
        : clicked?.role === "cell"
          ? clicked.parent
          : undefined;
    const rowRef = clicked?.role === "row" ? (this.options.rowSelectsWithoutClick === true ? undefined : clicked.ref) : inRow;
    const row = this.nodes.find((one) => one.ref === rowRef && one.role === "row");
    if (clicked?.role === "row" && row === undefined) return { ok: true } as ActResult;
    if (row !== undefined) {
      this.chosen = this.rowFiles.get(row.ref);
      return { ok: true } as ActResult;
    }
    const go = (screen: Screen): void => {
      this.palette = false;
      this.query = "";
      this.screen = screen;
    };
    switch (id) {
      case "rail-flows":
        go("flows");
        break;
      case "rail-runs":
        go("runs");
        break;
      case "open-command-palette":
        this.palette = true;
        break;
      case "palette-go-flows":
        this.chosen = undefined;
        go("flows");
        break;
      case "palette-go-run":
        go("run");
        break;
      case "action-run-flow":
      case "palette-run-flow":
        if (this.chosen === "guards-and-compensation.flow") this.ran = true;
        go("run");
        break;
      case "palette-record-start":
        if (this.chosen === "guards-and-compensation.flow") go("record");
        break;
      default:
        break;
    }
    return { ok: true } as ActResult;
  }

  /** The ref of the node with this id in the last snapshot. */
  refOf(id: string): Ref {
    return this.nodes.find((one) => one.native?.automationId === id)?.ref as Ref;
  }

  override async describe(ref: Ref): Promise<ElementDescription> {
    const node = this.nodes.find((one) => one.ref === ref);
    return {
      ref,
      role: node?.role ?? "generic",
      ...(node?.name === undefined ? {} : { name: node.name }),
      tag: node?.role ?? "generic",
      attrs: {},
      text: node?.name ?? "",
      neighbours: { before: [], after: [] },
      rolePath: ["window", "group", this.options.variant === 2 ? "group" : "toolbar"],
      box: [0, 0, 10, 10],
      index: 0,
      states: [],
      native: { ...(node?.native ?? {}) },
    } as ElementDescription;
  }
}

async function runCases(
  surface: FakeYam,
  ids: readonly string[],
  healing?: DesktopHealing,
): Promise<ConformanceReport> {
  return await runSurfaceConformance({
    adapter: "fake-desktop",
    baseUrl: "",
    cases: [...DESKTOP_CASES, ...DESKTOP_HEALING_CASES].filter((one) => ids.includes(one.id)),
    openSurface: async () => surface,
    ...(healing === undefined ? {} : { healing }),
  });
}

const failures = (report: ConformanceReport): string[] =>
  report.cases.flatMap((one) => one.checks.filter((check) => !check.ok).map((check) => `${one.id}: ${check.description}`));

describe("the desktop cases on the app as it is now (run 48127700207)", () => {
  it("app.run reads the palette and closes it on a Go to row, never with a key", async () => {
    const app = new FakeYam({ waysInAtZero: false, variant: 0 });
    const report = await runCases(app, ["app.run"]);
    expect(failures(report)).toEqual([]);
    expect(report.cases[0]!.status).toBe("passed");
    expect(app.pressed).toEqual([]);
  });

  it("app.result chooses the flow by clicking its name when a click on the row chose nothing, as uia did", async () => {
    const app = new FakeYam({ waysInAtZero: false, variant: 0, rowSelectsWithoutClick: true });
    const report = await runCases(app, ["app.result"]);
    expect(failures(report)).toEqual([]);
    expect(app.ran).toBe(true);
  });

  it("app.result clicks the cell that says the name when the row has no text inside, as uia showed it (run 48275306992)", async () => {
    const app = new FakeYam({ waysInAtZero: false, variant: 0, rowSelectsWithoutClick: true, cellsOnly: true });
    const report = await runCases(app, ["app.result"]);
    expect(failures(report)).toEqual([]);
    expect(app.ran).toBe(true);
  });

  it("app.result keeps the row its first click chose when the adapter cannot click a cell, as atspi and ax did (run 48305670342)", async () => {
    const app = new FakeYam({ waysInAtZero: false, variant: 0, cellsOnly: true, quietSelection: true, cellsRefuseClick: true });
    const report = await runCases(app, ["app.result"]);
    expect(failures(report)).toEqual([]);
    expect(app.ran).toBe(true);
  });

  it("app.result finds a file name the tree carries split at its separators, runs it, and reads the run", async () => {
    const app = new FakeYam({ waysInAtZero: false, variant: 0 });
    const report = await runCases(app, ["app.result"]);
    expect(failures(report)).toEqual([]);
    expect(app.ran).toBe(true);
  });

  it("app.heal.moved-panel reaches the record view through Bind targets and records its Bind targets button", async () => {
    const state: Record<string, RecordedElement> = {};
    const healing: DesktopHealing = {
      variant: 0,
      fingerprint: async () => ({}) as never,
      relocalize: async () => ({ outcome: "not-found" }),
      recall: (id) => state[id],
      remember: (id, value) => {
        state[id] = value;
      },
    };
    const app = new FakeYam({ waysInAtZero: true, variant: 0 });
    const report = await runCases(app, ["app.heal.moved-panel"], healing);
    expect(failures(report)).toEqual([]);
    expect(report.cases[0]!.status).toBe("skipped");
    expect(Object.keys(state)).toEqual(["app.heal.moved-panel:record-bind-flow"]);
    expect(app.screen).toBe("record");
  });

  it("app.heal.moved-panel finds Bind targets moved into the session panel at variant 2 and checks the proposal by its id", async () => {
    const state: Record<string, RecordedElement> = {};
    const pass = (variant: number, relocalize: DesktopHealing["relocalize"]): DesktopHealing => ({
      variant,
      fingerprint: async () => ({}) as never,
      relocalize,
      recall: (id) => state[id],
      remember: (id, value) => {
        state[id] = value;
      },
    });
    await runCases(new FakeYam({ waysInAtZero: true, variant: 0 }), ["app.heal.moved-panel"], pass(0, async () => ({ outcome: "not-found" })));
    const moved = new FakeYam({ waysInAtZero: true, variant: 2 });
    const report = await runCases(
      moved,
      ["app.heal.moved-panel"],
      pass(2, async () => ({ outcome: "relocalized", ref: moved.refOf("record-bind-flow") })),
    );
    expect(failures(report)).toEqual([]);
    expect(report.cases[0]!.status).toBe("passed");
  });

  it("app.heal.moved-panel says Bind targets is missing when the record view has none at variant 0", async () => {
    const healing: DesktopHealing = {
      variant: 0,
      fingerprint: async () => ({}) as never,
      relocalize: async () => ({ outcome: "not-found" }),
      recall: () => undefined,
      remember: () => undefined,
    };
    const app = new FakeYam({ waysInAtZero: false, variant: 0 });
    const report = await runCases(app, ["app.heal.moved-panel"], healing);
    expect(app.screen).toBe("record");
    expect(failures(report)).toEqual([
      'app.heal.moved-panel: "record-bind-flow" is on the session:record screen at variant 0',
    ]);
  });
});
