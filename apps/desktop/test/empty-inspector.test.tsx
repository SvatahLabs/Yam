// @vitest-environment jsdom
/**
 * An empty inspector says what it is (W5-254; AX-09).
 *
 * The inspector is `<aside aria-label="Inspector">`, and Data's empty section
 * was headed "Inspector" too: two landmarks with one name, and a heading that
 * said where it was rather than what it held. Session's says "Nothing
 * selected" since AX-09; Data's says it now, and the record view's (checked in
 * design-layout.test.ts, which reaches it) says "Nothing to decide yet".
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type DataState } from "@svatah/yam-screens";
import { AgentsInspector, ApiInspector, DataInspector } from "../src/renderer/shell/Secondary.js";
import { BindingsInspector } from "../src/renderer/shell/Bindings.js";
import { FlowsInspector } from "../src/renderer/shell/Flows.js";
import { HealInspector } from "../src/renderer/shell/Heal.js";
import { RunInspector } from "../src/renderer/shell/Run.js";
import { RunsInspector } from "../src/renderer/shell/Runs.js";

afterEach(cleanup);

it("Data with no key to choose says \"Nothing selected\", not \"Inspector\"", async () => {
  const state = (await screenById("data").load(fakeService({ data: { values: {}, secrets: [] } } as never), {})) as DataState;
  expect(state.rows).toEqual([]);
  const { container } = render(<DataInspector state={state} params={{}} actions={actionsForScreen("data")} onAction={() => undefined} onParams={() => undefined} />);
  expect(container.querySelector("#inspector-empty-heading")?.textContent?.trim()).toBe("Nothing selected");
});

/*
 * And every other empty inspector (W5-281; W5-254's rest). Bindings, Flows,
 * Heal, Run, Runs, Agents and API still headed theirs "Inspector", inside
 * `<aside aria-label="Inspector">`, so a screen reader said it twice (AX-09).
 * Each says "Nothing selected" now, with a sentence that says how to choose
 * something, or, where there is nothing to choose yet, what will be here.
 */
describe("every empty inspector says what is true (W5-281)", () => {
  const shared = { params: {}, actions: [], onAction: () => undefined, onParams: () => undefined } as const;
  const one = [{}] as const;
  const cases: ReadonlyArray<readonly [string, () => React.JSX.Element, string]> = [
    ["Bindings", () => <BindingsInspector state={{ rows: one } as never} {...shared} />, "Choose an element to see the order its candidates are tried in."],
    ["Bindings with none", () => <BindingsInspector state={{ rows: [] } as never} {...shared} />, "An element shows here with the order its candidates are tried in, once one is bound."],
    ["Flows", () => <FlowsInspector state={{ files: one } as never} onAction={() => undefined} />, "Choose a step to see its binding, its tier and its last run."],
    ["Flows with none", () => <FlowsInspector state={{ files: [] } as never} onAction={() => undefined} />, "A step shows here with its binding, its tier and its last run, once there is a flow."],
    ["Heal", () => <HealInspector state={{ proposals: one } as never} {...shared} />, "Choose a proposal to see the candidates as they are and as the healer would write them. Nothing is written to the store until you apply one."],
    ["Heal with none", () => <HealInspector state={{ proposals: [] } as never} {...shared} />, "A proposal shows the candidates as they are and as the healer would write them. Nothing is written to the store until you apply one."],
    ["Run", () => <RunInspector state={{ steps: one } as never} {...shared} />, "Choose a step to see its evidence."],
    ["Runs", () => <RunsInspector state={{ rows: one } as never} {...shared} />, "Choose a run to see what it did and what it wrote."],
    ["Runs with none", () => <RunsInspector state={{ rows: [] } as never} {...shared} />, "A run shows here with what it did and what it wrote, once there is one."],
    ["Agents", () => <AgentsInspector state={{ tools: [{ name: "t", selected: false }], refused: [] } as never} {...shared} />, "Choose a tool to see the story behind it and the inputs its schema derives from."],
    ["Agents with none", () => <AgentsInspector state={{ tools: [], refused: [] } as never} {...shared} />, "A tool shows here with the story behind it and the inputs its schema derives from, once there is one."],
    ["API", () => <ApiInspector state={{ requests: one } as never} {...shared} />, "Choose a named request to see where it lives and what it sends."],
    ["API with none", () => <ApiInspector state={{ requests: [] } as never} {...shared} />, "A named request shows here, with where it lives and what it sends, once there is one."],
  ];
  it.each(cases)("%s", (_screen, draw, sentence) => {
    const { container } = render(draw());
    expect(container.querySelector("#inspector-empty-heading")?.textContent?.trim()).toBe("Nothing selected");
    expect(container.querySelector("#inspector-empty .sv-empty")?.textContent?.replace(/\s+/g, " ").trim()).toBe(sentence);
  });

  it("no screen's section is headed Inspector, the region's own name", () => {
    const shell = join(dirname(fileURLToPath(import.meta.url)), "../src/renderer/shell");
    const named = readdirSync(shell)
      .filter((file) => file.endsWith(".tsx"))
      .filter((file) => /title="Inspector"/.test(readFileSync(join(shell, file), "utf8")));
    expect(named).toEqual([]);
  });
});
