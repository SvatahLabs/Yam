/**
 * `yam serve` (REQ-ADE-1, LLD §13.5, §15).
 *
 * ```
 * yam serve [dir] [--port 0] [--token <t>]
 * ```
 *
 * Prints the port and the token on stdout, once, in a line the app parses when
 * it spawns this as a child process. The token is generated per process and is
 * not written anywhere: a token in a file is a token that outlives the process
 * that needed it.
 */
import { readFileSync } from "node:fs";
import { personCanPick } from "../gateway-for.js";
import { createService } from "@svatah/yam-service";
import { credentialInEnvironment } from "@svatah/yam-gateway";
import { HttpSurface } from "@svatah/yam-adapter-http";
import { installBrowser, type InstallableBrowser } from "@svatah/yam-adapter-playwright";
import { apiRequestSchema } from "@svatah/yam-schema";
import { numberOption, stringOption, type ParsedArgs } from "@svatah/yam-bindings-cli";
import { compileProject, loadProject } from "../project.js";
import {
  serviceCompileTrajectory,
  serviceHeal,
  serviceMigrateFromPrototype,
  serviceRecord,
  serviceCapture,
  serviceToolsFor,
  serviceVerifyBindings,
} from "../service-api.js";
import { surfaceRoutes } from "../surface-routes.js";
import { accessRoutes, subscribeAccess } from "../access-routes.js";
import { connectToBroker, watchForLeftBroker } from "./surface-control.js";
import { DECIDED_ELSEWHERE, decideBroker, readClients } from "@svatah/yam-surface-control";
import { runProject } from "./run.js";
import { newRunId } from "@svatah/yam-runtime";
import { EXIT, type ExitCode } from "@svatah/yam-bindings-cli";
import type { CommandIo } from "@svatah/yam-bindings-cli";

/**
 * The app's API client, through the adapter a run uses (LLD §13.5).
 *
 * The service cannot import `adapter-http` — it imports only `@svatah/yam-schema` —
 * so this arrives the same way its other functions do. Sharing the adapter is
 * the point: an app with its own HTTP client would have its own idea of a
 * header, a redirect and a cookie, and "the API client agrees with the run"
 * would be a coincidence rather than a fact.
 *
 * The request is parsed against the published schema before anything is sent, so
 * a renderer cannot talk the service into an arbitrary fetch.
 */
async function apiRequest(
  loaded: Awaited<ReturnType<typeof loadProject>>,
  request: unknown,
  options: { withSessionCookies?: boolean } = {},
): Promise<unknown> {
  const parsed = apiRequestSchema.parse(request);
  const http = new HttpSurface({
    ...(loaded.config.app.baseUrl === undefined ? {} : { baseUrl: loaded.config.app.baseUrl }),
    cwd: loaded.root,
  });
  return await http.request(parsed, {
    withSessionCookies: options.withSessionCookies === true,
    scope: { read: () => undefined },
  });
}

/**
 * The app's per-launch secret, read from the pipe the app handed this process
 * (design §3.3). `YAM_APP_SECRET_FD` names the descriptor, never the secret:
 * the secret is in no argument, no environment and no file. Absent when a
 * person or a script started `yam serve`, which then has no person channel.
 */
export function readAppSecret(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const fd = Number(env["YAM_APP_SECRET_FD"]);
  if (!Number.isInteger(fd) || fd < 3) return undefined;
  try {
    const secret = readFileSync(fd, "utf8").trim();
    return secret.length >= 32 ? secret : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The broker's answer for a service route that runs outside it (design §4,
 * T15): the routes `DECIDED_ELSEWHERE` lists, asked as the app's person when
 * the request came from the app's renderer and as the service otherwise.
 */
export async function decideServiceRoute(
  route: string,
  project: string,
  caller: { readonly person: boolean },
): Promise<Record<string, unknown> | undefined> {
  const listed = DECIDED_ELSEWHERE.find((one) => one.where === "service" && one.operation === route);
  if (listed === undefined) return undefined;
  const broker = await connectToBroker({ out: () => undefined, err: () => undefined });
  const address = {
    ...broker,
    hello: caller.person
      ? ({ kind: "person", channel: "app", transport: "service" } as const)
      : ({ kind: "unattributed", transport: "service" } as const),
  };
  for (const permission of listed.permissions) {
    const answer = await decideBroker(address, permission, project);
    if (answer.effect !== "allow") {
      return {
        schemaVersion: "1.0",
        status: "refused",
        error: { code: answer.code ?? "PERMISSION_REQUIRED", message: answer.reason, retryable: false, ...(answer.next === undefined ? {} : { next: answer.next }) },
      };
    }
  }
  return undefined;
}

export async function serveCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  const project = args.command[1] ?? ".";
  const appSecret = readAppSecret();

  /*
   * The service is *given* the CLI's functions rather than importing them
   * (LLD §13.5: "every handler calls the same functions the CLI calls"). That is
   * what makes the dependency point one way — `cli ─► service` — and it makes
   * the rule stronger than a lint could: a handler has no way to reach the
   * compiler or the executor, only these four.
   *
   * The first draft had the service import `@svatah/yam`, which made the
   * workspace graph cyclic and gave pnpm an arbitrary build order; a clean clone
   * failed with the service's type build running before the CLI had types.
   */
  const service = await createService({
    project,
    /*
     * Nine functions since T5.7 and T5.8, and every one of them the CLI's own.
     *
     * The app's record review, bindings browser, heal review, surface explorer
     * and tool panel need capabilities a command line already has; injecting
     * them here rather than letting the service reach for them is what keeps
     * "an agent and a person get the same artifact" true (LLD §13.5).
     */
    api: {
      loadProject,
      compileProject,
      runProject,
      newRunId,
      apiRequest,
      /*
       * The same question `gatewayForRecording` asks before it defaults to
       * `anthropic` (REQ-ADE-4, Draft 2.7), so the Record screen offers what
       * the recorder would actually pick. One implementation, or the screen
       * and the session come to disagree about whether there is a model.
       */
      hasModelCredential: credentialInEnvironment,
      // Draft 2.21: whether a person at this machine can click in a headed browser.
      hasDisplay: () => personCanPick(process.env, true),
      record: serviceRecord,
      capture: serviceCapture,
      verifyBindings: serviceVerifyBindings,
      heal: serviceHeal,
      /*
       * The surface operations, from the catalogue (T12). The service registers
       * whatever is in this list; it knows nothing about any single operation.
       */
      // Who is connected over MCP, read here so the service imports no broker code.
      agentClients: () => readClients(),
      decideRoute: decideServiceRoute,
      surfaceOperations: surfaceRoutes(async () =>
        await connectToBroker({ out: () => undefined, err: () => undefined }),
      ),
      // The access operations and the broker's events (CA-F09), from the catalogue, as the surface routes are.
      accessOperations: accessRoutes(async () => await connectToBroker({ out: () => undefined, err: () => undefined })),
      subscribeAccess: subscribeAccess(async () => await connectToBroker({ out: () => undefined, err: () => undefined }), appSecret !== undefined),
      compileTrajectory: serviceCompileTrajectory,
      toolsFor: serviceToolsFor,
      migrateFromPrototype: serviceMigrateFromPrototype,
      installBrowser: async (browser: string) => await installBrowser(browser as InstallableBrowser),
    } as never,
    ...(appSecret === undefined ? {} : { appSecret }),
    ...(numberOption(args, "port") === undefined ? {} : { port: numberOption(args, "port")! }),
    ...(stringOption(args, "token") === undefined ? {} : { token: stringOption(args, "token")! }),
  });

  // One line, parsed by the app's spawn handshake (LLD §13.6).
  io.out(`yam serve listening url=${service.url} token=${service.token}`);
  io.err(
    `Serving ${project} on ${service.url}\n` +
      "  Bound to 127.0.0.1. Every route but /health and /openapi.json needs the token above.\n" +
      "  Ctrl-C to stop.",
  );

  const stopLooking = watchForLeftBroker({ out: () => undefined, err: () => undefined });
  await new Promise<void>((resolve) => {
    const stop = (): void => {
      stopLooking();
      void service.close().then(resolve);
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });

  return EXIT.ok;
}
