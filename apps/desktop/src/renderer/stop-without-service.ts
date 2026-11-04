/**
 * The window's Stop with Yam's service gone (PA-08, design §8; W5-1000).
 *
 * Access's Stop every agent, each agent's Stop, the chip's Stop, the palette's
 * row and the window's own stop keys go through the service's stop route. With
 * the service gone they were greyed, while Access said "Stopping every agent
 * still works, without that check." Every trigger writes the stop to disk and
 * signals the driver helpers directly (PA-08), so here every stop goes to the
 * main process, which writes it as `yam stop` does before it tells anyone.
 */
import type { ServiceClient } from "./client.js";

/** What the main process answers a stop it wrote itself. */
export interface StopAnswer {
  readonly ok: boolean;
  readonly stopped: string;
  readonly at: string;
  readonly brokers: number;
  readonly told: number;
  /** What the stop did, in `yam stop`'s words or fewer. */
  readonly said: string;
}

export type StopWithoutService = (body: { readonly agent?: string; readonly from?: string }) => Promise<StopAnswer>;

/**
 * The client, with its stop going to the main process every time (W5-1044):
 * the main process writes the stop first, then tells the service under a
 * limit. The window asked the service itself while it was up, so a service
 * that was up but did not answer held the window's Stop with no limit.
 */
export function stoppingWithoutService(client: ServiceClient, stop: StopWithoutService): ServiceClient {
  const wrapped = Object.create(client) as ServiceClient;
  wrapped.postAccessStop = async (body?: unknown) => {
    const asked = (typeof body === "object" && body !== null ? body : {}) as { agent?: string; from?: string };
    const done = await stop({ ...(asked.agent === undefined ? {} : { agent: asked.agent }), ...(asked.from === undefined ? {} : { from: asked.from }) });
    if (!done.ok) throw new Error(done.said);
    return done as unknown as Awaited<ReturnType<ServiceClient["postAccessStop"]>>;
  };
  return wrapped;
}
