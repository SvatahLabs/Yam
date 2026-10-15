/**
 * A person view a test opens, held and read until the test ends it (W3B-16).
 *
 * A view is live while its stream's connection is open (`PersonViews`). The
 * tests opened one and kept only its abort controller: the response, unread
 * and unreferenced, is the HTTP client's to collect, and collecting it closes
 * the connection — the likely reason D12's controls case found nobody
 * watching on its fifth input, in the Linux leg's workspace-wide run only.
 * Kept here, and read, the stream lives exactly as long as the test wants it.
 */
const held = new Set<ReadableStreamDefaultReader<Uint8Array>>();

export function holdView(response: Response): void {
  const reader = response.body?.getReader();
  if (reader === undefined) return;
  held.add(reader);
  void (async () => {
    try {
      for (;;) if ((await reader.read()).done) return;
    } catch {
      // Ended by the test's abort.
    } finally {
      held.delete(reader);
    }
  })();
}
