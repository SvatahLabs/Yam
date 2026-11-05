/**
 * Free the stop keys from GNOME, on the person's click in Yam's own window
 * (W5-1061; the owner, 2026-11-04: "Offer to free them").
 *
 * On GNOME Xorg, GNOME's default cycle-panels-backward holds
 * Ctrl+Alt+Shift+Esc, and Mutter takes the keys from Yam's grab after any
 * keyboard change (g8 proved it with X RECORD): the stop keys stopped nothing
 * after their first use. Access says so and offers a button; this is what the
 * button does, and nothing else reaches it — not at start, not from the tray,
 * not an agent, the service, the CLI or a link: one IPC handler, which answers
 * only the main window's own frame.
 *
 * It reads GNOME's shortcuts on the chord itself (the window sends nothing),
 * clears exactly those keys — keeping any other accelerator one holds — with
 * `gsettings set <schema> <key> "[…]"`, registers Yam's chord again and
 * reports it. The answer gives `gsettings reset <schema> <key>` to put each
 * back.
 */
import { readGnomeShortcuts, type GnomeShortcut, type Gsettings } from "./residency.js";

/** What freeing the keys did. */
export interface KeysFreed {
  readonly ok: boolean;
  /** Each GNOME setting cleared, as `<schema> <key>`. */
  readonly freed: readonly string[];
  /** How to put each back: `gsettings reset <schema> <key>`. */
  readonly undo: readonly string[];
  /** Whether Yam holds its chord again. */
  readonly registered: boolean;
  /** What went wrong, in words; gsettings' own when it failed. */
  readonly said?: string;
}

export interface FreeStopKeys {
  readonly platform: NodeJS.Platform;
  /** gsettings, with these arguments: injected, so no test runs it. */
  readonly run: Gsettings;
  /** Unregister Yam's chord and register it again: whether it is Yam's now. */
  readonly register: () => boolean;
  /** Report the chord again, as at start (residency.ts reportChord). */
  readonly report: (registered: boolean, gnome: readonly GnomeShortcut[]) => Promise<void>;
}

const nothing = (said: string): KeysFreed => ({ ok: false, freed: [], undo: [], registered: false, said });

/** GNOME's value for a shortcut with the chord taken out: `[]`, or the accelerators it keeps besides. */
const without = (one: GnomeShortcut): string => `[${one.rest.map((accelerator) => `'${accelerator}'`).join(", ")}]`;

export async function freeStopKeys(how: FreeStopKeys): Promise<KeysFreed> {
  if (how.platform !== "linux") return nothing("Only GNOME, on Linux, takes these keys from Yam; nothing was changed.");
  try {
    await how.run(["--version"]);
  } catch {
    return nothing("gsettings is not on this computer, so Yam cannot free the keys; nothing was changed.");
  }
  const found = await readGnomeShortcuts("linux", how.run);
  const freed: string[] = [];
  let failed: string | undefined;
  for (const one of found) {
    try {
      await how.run(["set", one.schema, one.key, without(one)]);
      freed.push(`${one.schema} ${one.key}`);
    } catch (error) {
      failed = `gsettings said: ${(error instanceof Error ? error.message : String(error)).trim()}`;
      break;
    }
  }
  const registered = how.register();
  const after = await readGnomeShortcuts("linux", how.run).catch(() => found);
  await how.report(registered, after).catch(() => undefined);
  const undo = freed.map((one) => `gsettings reset ${one}`);
  if (failed !== undefined) return { ok: false, freed, undo, registered, said: failed };
  if (!registered) return { ok: false, freed, undo, registered, said: "another program holds the keys now, so Yam could not take them again." };
  if (after.length > 0) return { ok: false, freed, undo, registered, said: `GNOME's shortcut is still on the keys (${after.map((one) => one.key).join(", ")}).` };
  return { ok: true, freed, undo, registered };
}

/** An IPC call's sender, as Electron gives it. */
export interface IpcAsk {
  readonly sender: unknown;
  readonly senderFrame?: unknown;
}

/**
 * Free the keys only for the main window's own top frame: any other window,
 * frame or page gets a refusal and nothing runs.
 */
export async function freeFromMainWindow(
  ask: IpcAsk,
  window: { readonly webContents: { readonly mainFrame?: unknown } } | undefined,
  free: () => Promise<KeysFreed>,
): Promise<KeysFreed> {
  const own = window?.webContents;
  if (own === undefined || ask.sender !== own || ask.senderFrame === undefined || ask.senderFrame !== own.mainFrame) {
    return nothing("Yam frees the keys only from Yam's own window; nothing was changed.");
  }
  return await free();
}
