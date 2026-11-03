// @vitest-environment jsdom
/**
 * Data offers no Save it cannot do, and says why (W5-194; TV-08).
 *
 * "Save data" was Data's primary button, enabled whenever Data had loaded, and
 * pressing it always answered "Nothing to save.": nothing on the screen edits
 * a value. The inspector said "What is edited here is the *name* of the
 * variable", and nothing is edited there either. Now the action is unavailable
 * with its reason, which the palette gives on its greyed row and the screen
 * says beside the key a person chose. The bar draws no button, as it draws
 * none on any bar where nothing can run (AX-05).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, settle, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const REASON = "Nothing here is edited yet: values change in data.yaml itself.";
const row = (label: string): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>(`button.sv-palette-row[aria-label="${label}"]`);

async function onData(): Promise<Mounted> {
  const shell = await mountShell(access());
  fireEvent.click(shell.container.querySelector("#rail-data")!);
  await waitFor(() => expect(shell.container.querySelector("#data-table")).not.toBeNull());
  await settle(60);
  return shell;
}

describe("Save data on Data (W5-194)", () => {
  it("is not offered on the bar, where pressing it could only say \"Nothing to save.\"", async () => {
    const shell = await onData();
    const save = shell.container.querySelector<HTMLButtonElement>('[data-toolbar-action="data.save"]');
    expect(save === null || save.disabled, "an enabled Save data").toBe(true);
    if (save !== null) expect(save.getAttribute("title")).toBe(REASON);
    expect(shell.called()).not.toContain("putData");
  });

  it("is greyed in the palette, with its reason", async () => {
    const shell = await onData();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    await waitFor(() => expect(row("Save data")).not.toBeNull());
    expect(row("Save data")!.disabled).toBe(true);
    expect(row("Save data")!.querySelector(".sv-palette-detail")?.textContent?.trim()).toBe(REASON);
    expect(row("Save data")!.getAttribute("aria-description")).toBe(REASON);
    void shell;
  });

  it("says the reason beside the chosen key, and no longer says the name is edited here", async () => {
    const shell = await onData();
    const inspector = (): string => shell.container.querySelector("#inspector")?.textContent ?? "";
    expect(inspector()).toContain(REASON);
    const secret = [...shell.container.querySelectorAll<HTMLElement>("#data-table tr")].find((one) => (one.textContent ?? "").includes("user.password"));
    expect(secret, "the fixture has the secret user.password").toBeDefined();
    fireEvent.click(secret!);
    await waitFor(() => expect(inspector()).toContain("YAM_SAMPLE_PASSWORD"));
    expect(inspector()).toContain(REASON);
    expect(inspector()).not.toMatch(/edited here/);
  });
});
