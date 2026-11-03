/**
 * The recording the service has open (`GET /project`'s `recording.open`,
 * W5-406), if any: one at a time across Record and Bind targets
 * (REQ-REC-13). Read by Session's load, which draws it with its Stop, and by
 * Bind targets, which names it when the service refuses a second (W5-563).
 */
export function openFrom(project: unknown): { readonly sessionId: string; readonly kind: "capture" | "record" } | undefined {
  const recording = (project as { recording?: { open?: unknown } } | null | undefined)?.recording;
  if (recording === undefined || !Array.isArray(recording.open)) return undefined;
  const one = recording.open.find((row) => typeof (row as { sessionId?: unknown } | null)?.sessionId === "string") as
    | { sessionId: string; kind?: unknown }
    | undefined;
  return one === undefined ? undefined : { sessionId: one.sessionId, kind: one.kind === "capture" ? "capture" : "record" };
}
