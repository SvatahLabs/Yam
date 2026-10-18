/**
 * What the main process says in its own windows and dialogs, without Electron
 * (W2U-62, EX-04, EX-06).
 *
 * The renderer's words go through the fixture pass and the packaged pass. A
 * window's title and a native dialog are drawn by the operating system, and no
 * pass reads them, so they are here, where `test/main-words.test.ts` holds them
 * to the same words check; `index.ts` draws them.
 */

/**
 * The small window, where the desktop has no tray (design §8). It shows Access,
 * and is named as the rail and the title bar name it: it was "Yam · access".
 */
export const SMALL_WINDOW_TITLE = "Yam · Access";

/** The project's own files, as the dialog lists them: what would run, shown as it is. */
export const listedCode = (code: readonly string[]): string => `${code.slice(0, 3).join(", ")}${code.length > 3 ? ", …" : ""}`;

/** A folder's own name, whichever separator its path was written with. */
const folderName = (root: string): string => root.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || root;

/**
 * Ask before a project's own code runs (SF-15): the question, what it is about,
 * and the two answers. The project by its folder's name, as the app's top bar
 * names it: the person chose that folder a moment ago, and its whole path —
 * "/Users/…/checkout" — was a path in a sentence (EX-04).
 */
export function trustQuestion(root: string, code: readonly string[]): { message: string; detail: string; buttons: [string, string] } {
  return {
    message: "Run this project's code?",
    detail:
      `The project “${folderName(root)}” has code under steps/ (${listedCode(code)}). ` +
      "Opening a project runs that code as you. Trust it only if you trust where the project came from; " +
      "if you do not, it opens without its custom steps.",
    buttons: ["Open without running it", "Trust and open"],
  };
}

/**
 * A folder the person chose that Yam could not make a project of (`yam init`):
 * the folder by its name, as the trust question names it, and what the command
 * line said.
 */
export function initFailure(root: string, said: string): { message: string; detail: string } {
  return {
    message: "Yam could not start a project here",
    detail: `Yam tried to make “${folderName(root)}” a project and could not.${said === "" ? "" : ` ${said}`}`,
  };
}
