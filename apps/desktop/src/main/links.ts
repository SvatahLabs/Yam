/**
 * Yam's own links (PA-18, design §7.5; CA-D08), without Electron.
 *
 * An MCP client that can show a link is shown `yam://access/requests/<id>`
 * for a request waiting on the person. Opening it brings Yam forward, where
 * the person answers in Access: the link names a request and nothing else,
 * so it never answers one. Only that shape is read: any other path, a user,
 * a port, a query or a fragment, and the link is ignored, so nothing a page
 * or a program adds to it reaches the app.
 */
const REQUEST_ID = /^ar_[0-9a-f]{8,64}$/;

/** The request a link names, or undefined for anything that is not exactly `yam://access/requests/<id>`. */
export function requestOfLink(link: string): string | undefined {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return undefined;
  }
  if (url.protocol !== "yam:" || url.host !== "access" || url.username !== "" || url.password !== "" || url.port !== "" || url.search !== "" || url.hash !== "") return undefined;
  const [, first, id, ...rest] = url.pathname.split("/");
  return first === "requests" && id !== undefined && rest.length === 0 && REQUEST_ID.test(id) ? id : undefined;
}

/** A link among a program's arguments, as Linux starts the app for one. */
export function linkInArguments(argv: readonly string[]): string | undefined {
  return argv.find((one) => one.startsWith("yam://"));
}

/** What `oneCopy` needs of Electron's app: its profile's lock, a later copy's arguments, and a way out. */
export type OneCopyApp = {
  /** `app.requestSingleInstanceLock()`: true for the first copy on this profile. */
  readonly lock: () => boolean;
  /** `second-instance`: the arguments a later copy on this profile was started with. */
  readonly onSecond: (listener: (argv: readonly string[]) => void) => void;
  /** `app.exit`: at once, with nothing opened. */
  readonly exit: (code: number) => void;
};

/**
 * One copy of Yam on its profile (W4-84). On Linux the desktop opens an
 * approval link by starting the app again with the link as an argument (the
 * package declares `x-scheme-handler/yam`): with no lock, that was a second copy with a window
 * of its own beside the one the person had open, which never heard of the
 * link. The lock is per profile (Electron's user-data directory), so a run on
 * a profile of its own is a first copy. A later copy hands its arguments to
 * the first and quits before it opens anything; the first opens a link among
 * them, and comes forward either way, as an app started again does. True for
 * the copy that goes on.
 */
export function oneCopy(app: OneCopyApp, then: { readonly open: (link: string) => void; readonly show: () => void }): boolean {
  if (!app.lock()) {
    app.exit(0);
    return false;
  }
  app.onSecond((argv) => {
    const link = linkInArguments(argv);
    if (link !== undefined) then.open(link);
    then.show();
  });
  return true;
}
