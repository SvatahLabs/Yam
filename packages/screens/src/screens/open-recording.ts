/**
 * The recording the service has open (`GET /project`'s `recording.open`,
 * W5-406), if any: one at a time across Record and Bind targets
 * (REQ-REC-13). Read by Session's load, which draws it with its Stop, and by
 * Bind targets, which names it when the service refuses a second (W5-563).
 */
export function openFrom(
  project: unknown,
  sessionId?: string,
): { readonly sessionId: string; readonly kind: "capture" | "record"; readonly steps?: readonly string[] } | undefined {
  const recording = (project as { recording?: { open?: unknown } } | null | undefined)?.recording;
  if (recording === undefined || !Array.isArray(recording.open)) return undefined;
  const one = recording.open.find((row) => {
    const id = (row as { sessionId?: unknown } | null)?.sessionId;
    return typeof id === "string" && (sessionId === undefined || id === sessionId);
  }) as { sessionId: string; kind?: unknown; steps?: unknown } | undefined;
  if (one === undefined) return undefined;
  // A capture's steps so far (W5-713): the count every window reads, where each began at zero.
  const steps = Array.isArray(one.steps) ? one.steps.map((step) => String(step)) : undefined;
  return { sessionId: one.sessionId, kind: one.kind === "capture" ? "capture" : "record", ...(steps === undefined ? {} : { steps }) };
}
