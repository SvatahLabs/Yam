// @vitest-environment jsdom
/**
 * Every key the app's keys sheet lists does what the sheet says (W5-192;
 * TV-02, TV-07, LLD §13.7).
 *
 * The app's key map declared ⌘B (Compile and lint, on Flows) and ⇧R (Resume
 * from the failing step, on Run), and nothing bound either: the shell's letter
 * keys take one character, and its modifier keys were ⌘K, ⌘↵ and ⌘⇧A. Nothing
 * drew the map then, so nobody was told about a dead key. The keys sheet
 * (W5-191) draws it, so a dead key in the map is now a key the window
 * promises and does not keep.
 *
 * The cockpit closed the same class the same way (`packages/tui/test/keys-reach.test.tsx`):
 * a key is spent by the code that consumes it, not by the table that describes
 * it, so each key is pressed into the real window, on its screen, and what it
 * names must happen. An action's `run` is spied rather than its effect
 * observed, and its availability forced, because the question is whether the
 * keystroke arrives: an unreachable key and an unavailable action are the same
 * silence otherwise.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { ACTIONS, SCREEN_IDS, type ScreenId } from "@svatah/yam-screens";
import { APP_KEYS, keysFor, type AppKey } from "../src/renderer/shell/keys.js";
import { goTo, press } from "./keys-harness.js";
import { access, mountShell, pending, settle, type Mounted } from "./shell-harness.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * What must be in front for a key to have something to act on, as a person
 * would have it: Flows' ⌘S saves the open flow once it is edited (K6), so
 * something is typed into the editor first.
 */
async function before(shell: Mounted, binding: AppKey): Promise<void> {
  if (binding.action !== "flows.save") return;
  const edit = await waitFor(() => {
    const found = shell.container.querySelector<HTMLElement>("#flows-edit");
    expect(found, "Flows offers Edit on the open flow").not.toBeNull();
    return found!;
  });
  fireEvent.click(edit);
  const editor = await waitFor(() => {
    const found = shell.container.querySelector<HTMLTextAreaElement>("#flows-editor-text");
    expect(found, "Flows draws the open flow's editor").not.toBeNull();
    return found!;
  });
  fireEvent.change(editor, { target: { value: `${editor.value}\n` } });
  await settle();
}

/**
 * Press one key on one screen and answer whether the action it names ran.
 */
async function reaches(screen: ScreenId, binding: AppKey): Promise<boolean> {
  const action = ACTIONS.find((one) => one.id === binding.action);
  if (action === undefined) throw new Error(`${screen} lists ${binding.key} for ${binding.action}, which is not an action`);
  const shell = await mountShell(access());
  // Run and Runs fetch the failure's screenshot, which the fake does not answer (heal-shown-run.test.tsx).
  Object.assign(shell.fake, { screenshot: async () => new Blob([]) });
  if (screen !== "session") await goTo(shell, screen);
  await before(shell, binding);
  const spy = vi.spyOn(action, "run").mockResolvedValue({ ok: true, message: "" });
  vi.spyOn(action, "availableWhen").mockReturnValue(true);
  // A key two of the screen's actions share runs the one that can run (T15): the others cannot, here.
  for (const other of keysFor(screen)) {
    if (other.key !== binding.key || other.action === binding.action) continue;
    const rival = ACTIONS.find((one) => one.id === other.action);
    if (rival !== undefined) vi.spyOn(rival, "availableWhen").mockReturnValue(false);
  }
  press(shell, binding.key);
  await settle();
  // An action that asks for something first is followed to its end, as a person answers it.
  for (let asked = 0; asked < (action.needs ?? []).length; asked += 1) {
    const field = shell.container.ownerDocument.querySelector<HTMLInputElement>("#sv-ask input");
    if (field === null) break;
    fireEvent.change(field, { target: { value: "example" } });
    fireEvent.submit(field.form!);
    await settle();
  }
  return spy.mock.calls.length > 0;
}

/**
 * The keys found dead when this test was written, each said to fail: one that
 * starts working fails here until it is taken off, so the list only shrinks.
 * W5-192: ⌘B and ⇧R, which no handler binds. W5-193: S stopping a recording on
 * Session, where S ran Refresh, the first S in the map, whatever could run; ↵
 * on Runs and Agents, a Go to that Enter on a row never reached; ⌘S on Data,
 * which has nothing to edit.
 */
const DEAD = new Set(["session S capture.stop", "flows ⌘B flows.compile", "runs ↵ go.run", "run ⇧R run.resume", "agents ↵ go.run", "data ⌘S data.save"]);

describe("every key a screen lists does what it says (W5-192)", () => {
  for (const screen of SCREEN_IDS) {
    for (const binding of keysFor(screen)) {
      const dead = DEAD.has(`${screen} ${binding.key} ${binding.action}`);
      (dead ? it.fails : it)(`${screen}: ${binding.key} ${binding.label} (${binding.action})${dead ? ", known dead" : ""}`, async () => {
        expect(await reaches(screen, binding), `${binding.key} on ${screen} did not run ${binding.action}`).toBe(true);
      });
    }
  }
});

/**
 * The app's own keys, on every screen: each has its check here, so a key added
 * to the sheet with no check fails, as one with no handler does.
 */
const CHECKS: Readonly<Record<string, (shell: Mounted, pressIt: () => void) => Promise<void>>> = {
  "palette.open": async (shell, pressIt) => {
    pressIt();
    await waitFor(() => expect(shell.container.ownerDocument.querySelector("#command-palette"), "the palette opens").not.toBeNull());
  },
  "keys.open": async (shell, pressIt) => {
    pressIt();
    await waitFor(() => expect(shell.container.ownerDocument.querySelector("#keys-sheet"), "the keys sheet opens").not.toBeNull());
  },
  "request.focus": async (shell, pressIt) => {
    pressIt();
    await waitFor(() => expect(shell.container.ownerDocument.activeElement?.closest("#request-panel"), "focus moves to the waiting request").not.toBeNull());
  },
  "access.stop": async (shell, pressIt) => {
    pressIt();
    await waitFor(() => expect(shell.called(), "every agent is stopped").toContain("postAccessStop"));
  },
  "overlay.close": async (shell, pressIt) => {
    press(shell, "?");
    await waitFor(() => expect(shell.container.ownerDocument.querySelector("#keys-sheet"), "the keys sheet opens").not.toBeNull());
    pressIt();
    await waitFor(() => expect(shell.container.ownerDocument.querySelector("#keys-sheet"), "Esc closes it").toBeNull());
  },
};

describe("every key the window lists for every screen does what it says (W5-191)", () => {
  for (const binding of APP_KEYS) {
    it(`${binding.key} ${binding.label} (${binding.action})`, async () => {
      const check = CHECKS[binding.action];
      expect(check, `no check for ${binding.action}: add one when the sheet lists a key`).toBeDefined();
      const shell = await mountShell(access({ requests: [pending("ar_keys")] }));
      shell.fire({ kind: "access.requested", request: pending("ar_keys") });
      await settle();
      await check!(shell, () => press(shell, binding.key));
    });
  }
});
