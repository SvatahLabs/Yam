/**
 * What a connection's principal changes about an operation, before the
 * dispatcher sees it (PA-02, PA-14, computer-control design §3.5, CA-F03).
 *
 * The decision point proper — grants, the catalogue's defaults, asking — is
 * CA-F04's. This is the part that follows from *who* is asking alone:
 *
 * - An agent acts under its own holder, whatever `holder` it sent. Two
 *   connections that call themselves "Claude Code" are two holders, because
 *   the name is derived from the principal, not taken from the argument.
 * - An agent cannot force a handoff. MCP never offered `force`; a shell the
 *   agent was given offered `yam surface control --take --force --holder "Yam
 *   desktop"`, which is the escalation PA-02's acceptance names.
 * - A program the broker starts for an agent carries `YAM_PRINCIPAL`, set after
 *   whatever environment the agent supplied, so whatever that program runs is
 *   still the agent (design §3.4 rule 1).
 *
 * A person and an unattributed client are unchanged: the person is who these
 * rules protect, and unattributed keeps today's behaviour for the fourteen
 * surface operations (D4).
 */
import type { BrokerOperation } from "./server.js";
import { refusedEnvelope, makeRequestId } from "./envelope.js";
import { PRINCIPAL_VARIABLE, type Connection } from "./principals.js";

export type GateResult =
  | { readonly refused: Record<string, unknown> }
  | { readonly args: Record<string, unknown> };

export function gate(connection: Connection, operation: BrokerOperation, args: Record<string, unknown>): GateResult {
  const principal = connection.principal;
  if (principal.kind !== "agent") return { args };

  const session = typeof args["session"] === "string" ? args["session"] : undefined;
  if (operation === "control" && args["force"] === true) {
    return {
      refused: refusedEnvelope(
        makeRequestId(),
        session,
        "PERMISSION_REQUIRED",
        "Only a person can take a target from whoever holds it. " +
          `This request came from ${principal.label}${principal.attributedFrom === undefined ? "" : `, through ${principal.attributedFrom}`}. ` +
          "Nothing was changed.",
        { kind: "grant", principal: principal.label },
      ),
    };
  }

  const next: Record<string, unknown> = { ...args, holder: connection.holder };
  /*
   * Only where something is started: a terminal, or a launch the caller
   * described. A desktop adapter given a `launch` it was not given before
   * could start a second copy of an application it was asked to join.
   */
  if (operation === "connect" && (args["adapter"] === "process" || args["launch"] !== undefined)) {
    const launch = (args["launch"] ?? {}) as Record<string, unknown>;
    const env = (launch["env"] ?? {}) as Record<string, unknown>;
    // The agent's own id, not this connection's: a shell an attributed command line opens is the agent's (W1A-03).
    next["launch"] = { ...launch, env: { ...env, [PRINCIPAL_VARIABLE]: principal.actingFor ?? principal.id } };
  }
  return { args: next };
}
