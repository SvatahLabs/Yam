# Yam: computer control, and the access that governs it

Status: **proposed and reviewed; not implemented.** Written 2026-10-04 from the owner's request: set Yam up, assess what it can do, specify what it needs to control a computer — keyboard, pointer, screen — while serving MCP *when access is granted*, and specify how permissions and access control become central and visible in Yam's own interface. Nothing here is a claim about the current release.

- [Assessment](assessment.md): the setup as run, what Yam does today (driven through MCP, not read), what it cannot do, every access mechanism and where it is enforced, and ten defects found on the way.
- [Requirements](requirements.md): the mission, `CC-01`–`CC-20` for computer control, `PA-01`–`PA-20` for permissions and access, budgets, ten acceptance scenarios, and the changes to existing specifications.
- [Design](design.md): one decision point in the broker, principals bound to connections, the capability catalogue, grants, asking, stopping, the audit, the `screen` surface, frames and coordinates, input and its guard, the platform drivers, the MCP `computer` profile, promotion without coordinates, the Access screen, the threat model, and the decisions left to the owner.
- [Tasks](tasks.md): five waves, thirty-eight tasks, each with its requirements, a *done* that a verifier can re-run, and its dependencies.
- [Wave 1 implementation prompt](wave-1-implementation.md): the prompt that starts the first implementation session, and the contract that verifies it.
- [Review](review.md): three independent reviews of this specification against the code — security, architecture and feasibility, product and experience — what each found, and what changed.
- [Spike: XTEST input on Linux](spikes/x11-xtest.md): the evidence behind the first platform choice.

## Why this exists

Yam already gives an agent hands through accessibility trees: references, not coordinates, on web pages, desktop applications, phones, terminals and APIs. Two things stop it from being the way an agent uses a whole computer.

**Not everything has a tree.** A canvas, a game, a remote desktop, a PDF, a chart, Calculator's own result display (the audit's `D5`), a drag from one application to another, a global shortcut — none of these is reachable by reference, and today Yam offers nothing else: no operation takes a point, nothing synthesises a pointer on Linux, nothing reads the clipboard, and keys go to whatever has focus.

**Access control is a set of flags in one front end.** What an agent may start or drive is four command-line flags checked inside the MCP server. The broker that every client shares checks nothing, a holder is whatever string the caller sends, nothing persists, nothing is shown in the app, nothing can be revoked, and nothing can be stopped. That was proportionate for launching a browser. It is not for a capability that can type into any window on the screen.

So the order is fixed: the decision point, the identity and the views come first; the first pointer moves in wave 3.

## The boundary, in one sentence each

| Rule | Where it is held |
|---|---|
| The broker decides; a transport may only ask earlier. | PA-01, design §1, §5 |
| A principal is a connection, not an argument. | PA-02, design §3 |
| What may be granted is one catalogue; what is granted is one file the person owns. | PA-03–PA-05, design §4–§6 |
| Consent comes from the person's view, never from the agent's channel. | PA-07, PA-18, design §7 |
| One action stops everything, and nothing is left pressed. | PA-08, CC-05, design §8 |
| An event reaches a window only if that window's application is granted, checked next to the injection. | CC-06, CC-07, design §12.4 |
| A point belongs to the frame it was read from. | CC-08, design §11 |
| A capture shows only what the grant covers. | CC-09, design §11.4 |
| Pixels are an input method, never a binding; replay never has a coordinate. | CC-13, design §15 |
| Yam adds no model. | CC-19 |

## Not in scope, and why

- **A model inside Yam.** HLD §8 rejects vision-only computer use, and this keeps it rejected: the agent brings the model; Yam is deterministic hands with a person's permission attached.
- **Remote or multi-user control.** The broker stays loopback-only and per-user (`REQ-ADE-7`). Controlling another machine is that machine's Yam.
- **Containing malware.** Every process running as the user can read what the broker reads. Identity here stops an agent that was *talked into* something; it does not stop code the user already runs. The design states this where it matters.
- **Replacing the accessibility path.** References stay the primary way to act. Computer control is for what has no tree, and for the agents that already speak in pixels.
