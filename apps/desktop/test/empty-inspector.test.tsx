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
import { afterEach, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type DataState } from "@svatah/yam-screens";
import { DataInspector } from "../src/renderer/shell/Secondary.js";

afterEach(cleanup);

it("Data with no key to choose says \"Nothing selected\", not \"Inspector\"", async () => {
  const state = (await screenById("data").load(fakeService({ data: { values: {}, secrets: [] } } as never), {})) as DataState;
  expect(state.rows).toEqual([]);
  const { container } = render(<DataInspector state={state} params={{}} actions={actionsForScreen("data")} onAction={() => undefined} onParams={() => undefined} />);
  expect(container.querySelector("#inspector-empty-heading")?.textContent?.trim()).toBe("Nothing selected");
});
