/**
 * The page a recording starts from, opened, or said in a sentence (W5-405).
 *
 * `yam record` (capture) and `yam record --flow/--all` (binding) both open the
 * session and make the flow-start navigation (LLD §8, Draft 2.4) before
 * anything is recorded. Neither caught what that throws, so an application
 * that did not answer in time printed Playwright's TimeoutError with Node's
 * trace and the bundle's chunk names, where `yam run` says the same failure as
 * a failed step. What failed is the page; what to do is about the page.
 */
import type { CommandIo } from "@svatah/yam-bindings-cli";

/** The parts of a session this needs: what `createSurface` returns. */
interface Openable {
  readonly kind: string;
  open(options: { baseUrl?: string; storageState?: string }): Promise<unknown>;
  act(action: "navigate", target: undefined, args: { url: string }): Promise<unknown>;
  close(): Promise<unknown>;
}

/** The first line of what went wrong: Playwright's message, without its call log. */
function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (message.split("\n").find((line) => line.trim() !== "") ?? message).trim().replace(/\.$/, "");
}

/**
 * Opens the session at `baseUrl` and navigates there; true when it did.
 * Otherwise the session is closed, the sentence is said, and it is false.
 */
export async function openThePage(
  surface: Openable,
  app: { readonly baseUrl?: string; readonly storageState?: string },
  io: CommandIo,
  nothing: "bound" | "recorded",
): Promise<boolean> {
  try {
    await surface.open({
      ...(app.baseUrl === undefined ? {} : { baseUrl: app.baseUrl }),
      ...(app.storageState === undefined ? {} : { storageState: app.storageState }),
    });
    if (app.baseUrl !== undefined && surface.kind === "web") {
      await surface.act("navigate", undefined, { url: app.baseUrl });
    }
    return true;
  } catch (error) {
    await surface.close().catch(() => undefined);
    const where = app.baseUrl === undefined ? "The application" : `The page at ${app.baseUrl}`;
    io.err(
      `${where} did not open, so nothing was ${nothing}. ${firstLine(error)}.\n` +
        `  Check that the application answers there (app.baseUrl in yam.config.yaml), then record again.`,
    );
    return false;
  }
}
