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
