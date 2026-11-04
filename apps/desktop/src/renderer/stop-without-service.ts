/**
 * The window's Stop with Yam's service gone (PA-08, design §8; W5-1000).
 *
 * Access's Stop every agent, each agent's Stop, the chip's Stop, the palette's
 * row and the window's own stop keys go through the service's stop route. With
 * the service gone they were greyed, while Access said "Stopping every agent
 * still works, without that check." Every trigger writes the stop to disk and
 * signals the driver helpers directly (PA-08), so here a stop the service
 * cannot take goes to the main process, which writes it as `yam stop` does.
 * A service that answers, even to refuse, is not passed over.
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

/** A fetch that never reached the service: what a stopped service is to the window. */
const unreached = (error: unknown): boolean => error instanceof TypeError;

/** The client, with its stop going to the main process when the service is gone or does not answer. */
export function stoppingWithoutService(client: ServiceClient, gone: () => boolean, stop: StopWithoutService): ServiceClient {
  const wrapped = Object.create(client) as ServiceClient;
  wrapped.postAccessStop = async (body?: unknown) => {
    const asked = (typeof body === "object" && body !== null ? body : {}) as { agent?: string; from?: string };
    if (!gone()) {
      try {
        return await client.postAccessStop(body as Parameters<ServiceClient["postAccessStop"]>[0]);
      } catch (error) {
        if (!unreached(error)) throw error;
      }
    }
    const done = await stop({ ...(asked.agent === undefined ? {} : { agent: asked.agent }), ...(asked.from === undefined ? {} : { from: asked.from }) });
    if (!done.ok) throw new Error(done.said);
    return done as unknown as Awaited<ReturnType<ServiceClient["postAccessStop"]>>;
  };
  return wrapped;
}
