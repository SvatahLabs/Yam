/**
 * Choosing a project's folder, without Electron (LLD §13.6).
 *
 * The picker opens on a folder a person may not have made yet, so it offers to
 * make one (`createDirectory` is macOS's; Windows and Linux folder pickers have
 * the button already). A folder chosen there that is not a project yet becomes
 * one: `index.ts` runs `yam init --yes` on it before it opens, where the
 * project would otherwise open on "That folder is not a Yam project".
 */
import { join } from "node:path";

export type PickedKind = "directory" | "file";

/** The open dialog's options for a project's folder or for a file. */
export function pickOptions(kind: PickedKind): { title: string; properties: Array<"openDirectory" | "createDirectory" | "openFile"> } {
  return kind === "directory"
    ? { title: "Open a Yam project", properties: ["openDirectory", "createDirectory"] }
    : { title: "Choose a file", properties: ["openFile"] };
}

/**
 * Whether a chosen folder needs `yam init`: it has no `yam.config.yaml`.
 *
 * Only a folder chosen in the picker; a recent project that lost its
 * configuration is not made again behind the person's back.
 */
export const needsInit = (directory: string, exists: (path: string) => boolean): boolean =>
  !exists(join(directory, "yam.config.yaml"));

/** `yam init`'s arguments for a chosen folder: ask nothing, take the defaults. */
export const initArguments = (cli: string, directory: string): string[] => [cli, "init", directory, "--yes"];
