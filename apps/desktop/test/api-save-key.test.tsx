// @vitest-environment jsdom
/**
 * The key API's Save request shows saves the request (W5-190; K7, LLD §13.7).
 *
 * The button prints its accelerator beside its name — ⌘S on a Mac, Ctrl+S on
 * Linux and Windows (W3B-44) — and nothing bound it: the shell's own keys
 * take ⌘K, ⌘↵ and ⌘⇧A, and only Flows bound ⌘S, for its editor. On API the
 * key did nothing at all. It saves what is in the form, as the button does,
 * and works from inside a field, where a person editing a header is.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const saves = (shell: Mounted): unknown[][] => shell.fake.calls.filter((one) => /^putApi/.test(one.method)).map((one) => one.args);

async function onApi(): Promise<Mounted> {
  const shell = await mountShell(access());
  fireEvent.click(shell.container.querySelector("#rail-api")!);
  await waitFor(() => {
    const save = shell.container.querySelector<HTMLButtonElement>('[data-toolbar-action="api.save"]');
    expect(save, "API draws Save request").not.toBeNull();
    expect(save!.disabled, "Save request is offered").toBe(false);
  });
  return shell;
}

describe("API's Save request on its key (W5-190)", () => {
  for (const [system, key] of [
    ["macOS", { metaKey: true }],
    ["Linux and Windows", { ctrlKey: true }],
  ] as const) {
    it(`saves the request on ${system}'s key, as the button does`, async () => {
      const shell = await onApi();
      fireEvent.click(shell.container.querySelector('[data-toolbar-action="api.save"]')!);
      await settle();
      const byButton = saves(shell);
      expect(byButton, "the button saves").toHaveLength(1);

      fireEvent.keyDown(window, { key: "s", ...key });
      await settle();
      expect(saves(shell), "the key saves the same request").toEqual([...byButton, byButton[0]]);
    });
  }

  it("saves from inside one of the form's fields", async () => {
    const shell = await onApi();
    const field = shell.container.querySelector<HTMLInputElement>("#workspace input");
    expect(field, "API's form has a field").not.toBeNull();
    field!.focus();
    fireEvent.keyDown(field!, { key: "s", ctrlKey: true });
    await settle();
    expect(saves(shell)).toHaveLength(1);
  });
});
