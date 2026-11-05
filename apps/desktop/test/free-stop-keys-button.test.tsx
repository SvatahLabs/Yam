// @vitest-environment jsdom
/**
 * Access's offer to free the stop keys from GNOME (W5-1061; the owner,
 * 2026-11-04): a button on the stop keys' row while GNOME's shortcut holds
 * them, which asks main only when the person clicks it, then the words after:
 * the keys are Yam's again and the command that puts GNOME's shortcut back,
 * or what went wrong.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { actionsForScreen, fakeService, screenById, type AccessState } from "@svatah/yam-screens";
import { AccessInspector } from "../src/renderer/shell/Access.js";
import { access, settle } from "./shell-harness.js";

afterEach(cleanup);

const KEYS = "Ctrl+Alt+Shift+Esc";
const GNOME = { keys: KEYS, registered: false, reason: `GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work. To free them, run: gsettings set org.gnome.desktop.wm.keybindings cycle-panels-backward "[]"` };
const RESET = "gsettings reset org.gnome.desktop.wm.keybindings cycle-panels-backward";
const shared = { params: {}, actions: actionsForScreen("access"), onAction: () => undefined, onParams: () => undefined } as const;

async function held(): Promise<AccessState> {
  const state = (await screenById("access").load(fakeService({ access: access({}) }), {})) as AccessState;
  return { ...state, stop: { ...state.stop, chord: GNOME } };
}

function bridgeAnswering(answer: unknown): { asked: number } {
  const seen = { asked: 0 };
  Object.defineProperty(window, "yam", { configurable: true, value: { freeStopKeys: async () => (seen.asked++, answer) } });
  return seen;
}

describe("Access's offer to free the stop keys (W5-1061)", () => {
  it("asks main only on the click, then says the keys are Yam's and how to put GNOME's shortcut back", async () => {
    const seen = bridgeAnswering({ ok: true, freed: ["org.gnome.desktop.wm.keybindings cycle-panels-backward"], undo: [RESET], registered: true });
    const view = render(<AccessInspector state={await held()} {...shared} />);
    await settle();
    const button = view.container.querySelector<HTMLButtonElement>("#access-stop-keys-free");
    expect(button?.textContent).toBe("Free the keys from GNOME");
    expect(seen.asked).toBe(0);
    await act(async () => button!.click());
    await settle();
    expect(seen.asked).toBe(1);
    const row = view.container.querySelector("#access-stop-keys")!;
    expect(row.querySelector("#access-stop-keys-after")?.textContent).toContain("The stop keys are Yam's again. To put GNOME's shortcut back, run:");
    expect(row.querySelector("code#access-stop-keys-undo")?.textContent).toBe(RESET);
    expect(row.querySelector("#access-stop-keys-line")?.textContent).toBe(`with ${KEYS}, from anywhere`);
    expect(row.querySelector("#access-stop-keys-free")).toBeNull();
  });

  it("says what gsettings said when it failed", async () => {
    bridgeAnswering({ ok: false, freed: [], undo: [], registered: false, said: "gsettings said: No such key" });
    const view = render(<AccessInspector state={await held()} {...shared} />);
    await act(async () => view.container.querySelector<HTMLButtonElement>("#access-stop-keys-free")!.click());
    await settle();
    expect(view.container.querySelector("#access-stop-keys-after")?.textContent).toBe("Yam could not free the keys: gsettings said: No such key");
  });

  /*
   * W5-1131 (g9 k1, s2): after the person's undo (`gsettings reset …`) GNOME
   * held the keys again and main said so, but the row kept the button's
   * answer: "The stop keys are Yam's again", and no button.
   */
  it("follows main's report after the undo: the reason and the button come back", async () => {
    let report: ((chord: unknown) => void) | undefined;
    Object.defineProperty(window, "yam", {
      configurable: true,
      value: {
        freeStopKeys: async () => (report?.({ keys: KEYS, registered: true }), { ok: true, freed: ["org.gnome.desktop.wm.keybindings cycle-panels-backward"], undo: [RESET], registered: true }),
        onStopKeys: (listener: (chord: unknown) => void) => ((report = listener), () => (report = undefined)),
      },
    });
    const view = render(<AccessInspector state={await held()} {...shared} />);
    await settle();
    await act(async () => view.container.querySelector<HTMLButtonElement>("#access-stop-keys-free")!.click());
    await settle();
    expect(view.container.querySelector("#access-stop-keys-after")?.textContent).toContain("The stop keys are Yam's again.");
    await act(async () => report!(GNOME));
    const row = view.container.querySelector("#access-stop-keys")!;
    expect(row.textContent).not.toContain("Yam's again");
    expect(row.textContent).toContain(`GNOME's own shortcut for "cycle panels backward" holds ${KEYS}`);
    expect(row.querySelector("#access-stop-keys-free")?.textContent).toBe("Free the keys from GNOME");
  });

  it("and after Access reloads with the service's report that GNOME holds them again", async () => {
    bridgeAnswering({ ok: true, freed: ["org.gnome.desktop.wm.keybindings cycle-panels-backward"], undo: [RESET], registered: true });
    const state = await held();
    const view = render(<AccessInspector state={state} {...shared} />);
    await act(async () => view.container.querySelector<HTMLButtonElement>("#access-stop-keys-free")!.click());
    await settle();
    view.rerender(<AccessInspector state={{ ...state, stop: { ...state.stop, chord: { keys: KEYS, registered: true } } }} {...shared} />);
    expect(view.container.querySelector("#access-stop-keys-after")?.textContent).toContain("The stop keys are Yam's again.");
    view.rerender(<AccessInspector state={{ ...state, stop: { ...state.stop, chord: { ...GNOME } } }} {...shared} />);
    expect(view.container.querySelector("#access-stop-keys")?.textContent).not.toContain("Yam's again");
    expect(view.container.querySelector("#access-stop-keys-free")).not.toBeNull();
  });

  it("offers nothing while the keys are Yam's", async () => {
    bridgeAnswering({ ok: true });
    const state = await held();
    const yams = { ...state, stop: { ...state.stop, chord: { keys: KEYS, registered: true } } };
    const view = render(<AccessInspector state={yams} {...shared} />);
    expect(view.container.querySelector("#access-stop-keys-free")).toBeNull();
  });
});
