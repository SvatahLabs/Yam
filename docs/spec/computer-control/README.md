# Yam: computer control, and the access that governs it

Status: **reviewed and revised; waves 1a, 1b, 2, 2U and 3a implemented and verified — 2U, making it usable, inserted by the owner on 2026-10-10, with the owner's sign-off on its contact sheet and its rounds with people still to come, before wave 3b; wave 3b next.** Written 2026-10-04 from the owner's request: set Yam up, assess what it can do, specify what it needs to control a computer — keyboard, pointer, screen — while serving MCP *when access is granted*, and specify how permissions and access control become central and visible in Yam's own interface. Nothing here is a claim about the current release.

- [Assessment](assessment.md): the setup as run, what Yam does today (driven through MCP, not read), what it cannot do, every access mechanism and where it is enforced, and sixteen defects found on the way.
- [Requirements](requirements.md): the mission, `CC-01`–`CC-21` for computer control, `PA-01`–`PA-21` for permissions and access, budgets, thirteen acceptance scenarios, and the changes to existing specifications.
- [Design](design.md): one decision point in the broker; a person who is proven rather than assumed; the permission catalogue, grants, asking, stopping and the audit; the `display` surface, frames and coordinates, input and its guard, the platform drivers; the MCP `computer` profile; promotion without coordinates; the Access screen; the threat model; and eleven decisions left to the owner.
- [Tasks](tasks.md): eight waves, fifty-one tasks, each with its requirements, a *done* that a verifier can re-run, and its dependencies.
- [Wave 1 implementation prompts](wave-1-implementation.md): the prompts that start waves 1a and 1b, and the contracts that verify them.
- [Wave 2 implementation prompt](wave-2-implementation.md): the prompt that starts wave 2, the findings it carries from wave 1b, and the contract that verifies it.
- [Wave 2U implementation prompt](wave-2u-implementation.md): the prompt that starts wave 2U, *make it usable*, the findings it carries from wave 2, and the contract that verifies it.
- [Wave 3a implementation prompt](wave-3a-implementation.md): the prompt that starts wave 3a, *computer control on Linux X11: the parts*, the findings it carries from waves 2 and 2U, and the contract that verifies it.
- [Wave 3b implementation prompt](wave-3b-implementation.md): the prompt that starts wave 3b, *computer control in the broker and over MCP*, the findings it carries from waves 2U and 3a, and the contract that verifies it.
- Progress: [wave 1a](progress/wave-1a.md), [wave 1b](progress/wave-1b.md), [wave 1b's verification](progress/wave-1b-verification.md), [wave 2](progress/wave-2.md), [wave 2's verification](progress/wave-2-verification.md), [wave 2U](progress/wave-2u.md), [wave 2U's verification](progress/wave-2u-verification.md), [wave 3a](progress/wave-3a.md) and [wave 3a's verification](progress/wave-3a-verification.md): what was built, how each claim was shown, and what verification found.
- [Yam 0.2.2](release-0.2.2.md): the owner's decisions of 2026-11-26 — YB-35 (the GNOME desktop and the overview under a handover), Stop every agent on the first click, a flow with inputs runs from the command line — and the four left as they are.
- [Yam 0.2.3](release-0.2.3.md): the eight blockers of the 0.2.2 guest UAT — YB-50 (a closed Yam opens on Linux), YB-51 (answers follow the agent), YB-52 (start a program with windows on Linux), YB-53 (Hand over on the Session card), YB-54 (the Ubuntu desktop under a handover), YB-56 (a late answer is kept), YB-57 (no stray key gives access), YB-62 (clicks and keys on the Mac) — and YB-36.
- [Review](review.md): three independent reviews of the first draft against the code — security, architecture and feasibility, product and experience — and the author's own pass; every finding, whether it was accepted, and what changed.
- [Spike: XTEST input on Linux](spikes/x11-xtest.md): the evidence behind the first platform choice.

## Why this exists

Yam already gives an agent hands through accessibility trees: references, not coordinates, on web pages, desktop applications, phones, terminals and APIs. Two things stop it from being the way an agent uses a whole computer.

**Not everything has a tree.** A canvas, a game, a remote desktop, a PDF, a chart, Calculator's own result display (the native audit's `D5`), a drag from one application to another, a global shortcut — none of these is reachable by reference, and today Yam offers nothing else: no operation takes a point, nothing synthesises a pointer on Linux, nothing reads the clipboard, and keys go to whatever has focus.

**Access control is a set of flags in one front end.** What an agent may start or drive is four command-line flags checked inside the MCP server. The broker that every client shares checks nothing, a holder is whatever string the caller sends, nothing persists, nothing is shown in the app, nothing can be revoked, and nothing can be stopped. That was proportionate for launching a browser. It is not for a capability that can type into any window on the screen.

So the order is fixed: the decision point, the identity and the views come first; the first pointer moves in wave 3a.

Computer control uses **the person's own pointer and keyboard**. While an agent drives them, the person cannot also use them; the design makes that visible, attended by default, and stoppable from anywhere.

## The boundary, in one sentence each

| Rule | Where it is held |
|---|---|
| The broker decides; a transport may only ask earlier. | PA-01, design §1, §5 |
| The person is proven, never assumed; what Yam cannot attribute is never the person. | PA-02, design §3 |
| What may be granted is one catalogue; what is granted is one file the person owns. | PA-03–PA-05, design §4–§6 |
| Consent comes from a person view, or, since 2026-11-09, from the harness driving the agent, for its own requests, once or for its session (the owner's reversal). | PA-07, PA-18, design §7 |
| Nothing runs unseen unless a person said so, for a display and a time; a harness that can ask counts as the person present (2026-11-09). | PA-09, design §5.2, §8 |
| One action stops everything, without the broker's help, and nothing is left pressed. | PA-08, CC-05, design §8 |
| An event reaches a window only if the process that owns it is granted, checked next to the injection. | CC-06, CC-07, design §12.4 |
| A point belongs to the frame it was read from. | CC-08, design §11 |
| A screenshot reveals only what the grant covers. | CC-09, design §11.4 |
| Pixels are an input method, never a binding; replay never has a coordinate. | CC-13, design §15 |
| Yam adds no model. | CC-19 |

## Not in scope, and why

- **A model inside Yam.** HLD §8 rejects vision-only computer use, and this keeps it rejected: the agent brings the model; Yam is deterministic hands with a person's permission attached.
- **Remote or multi-user control.** The broker stays loopback-only and per-user (`REQ-ADE-7`). Controlling another machine is that machine's Yam.
- **Containing a program written to escape.** Every process running as the user can read what the broker reads. Identity here stops an agent that was *talked into* something — through its tools, its commands, its host's own shell, Yam's windows — from raising its own access. It does not stop a process that escapes its parent and has a terminal of its own — on macOS one line of the system's own tools in a shell, no program needed (design §3.4) — or a shell that injects input without Yam. A grant of a shell is a grant of everything, and the Access screen says so.
- **Replacing the accessibility path.** References stay the primary way to act. Computer control is for what has no tree, and for the agents that already speak in pixels.
