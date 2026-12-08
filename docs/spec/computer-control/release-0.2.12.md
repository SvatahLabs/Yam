# Yam 0.2.12: the documentation leads with computer use, for people and for agents

Status: **specified 2026-12-08, before the docs.** The owner, 2026-12-08, after the review of how the documentation is
oriented (`.handovers/2026-12-08-docs-orientation-review.md`, local only): "Computer use first" on every front door;
the full restructure before the push, as 0.2.12; the status label **Beta**; the portal (yam.svatah.com) in its own
session after the tag. 0.2.12 is documentation only: no app, CLI, server or runtime behaviour changes. Nothing is
pushed, tagged or published by this work.

## 0. Why

Yam's biggest stance is that an agent can use the whole computer while the person stays in charge: asked first, one
handover, one stop for every agent, an audit only the person reads, and no tool that lets an agent grant itself
anything. In 0.2.11 that is one 422-line getting-started page, five clicks from the front door. The README and the docs
index still open with September's story (drive a surface, replay with no model), user pages carry specification ids
that mean nothing to a reader, and nothing is written for the agent that uses Yam: what it must do, and must never do,
is spread across the MCP server's instructions, a page written for the person, and generated references.

## 1. The README's first screen

- Heading line: **Let your agent use your computer, and stay in charge.** Then one paragraph: Yam lets an AI agent
  (Claude Code, or any MCP client) see the screen, move the pointer and type, on macOS and Ubuntu; Yam decides every
  act, not the agent. Status **Beta**.
- **The safety model, in about four lines**: you are asked first (in the agent's own prompt, or in Yam); one answer can
  hand over a task until the agent disconnects; one stop (Control-Option-Shift-Escape, or `yam stop`) stops every
  agent; an audit only you can read; no tool lets an agent allow, stop or resume anything, for itself or another.
- **Two install steps**: (1) the Mac app with `install-yam-macos.sh` (one Terminal line), or the `.deb` on Ubuntu;
  (2) Connect Claude Code (Access → Set up in Yam, or `yam setup claude-code`). A link to the computer-use pages.
- **The second door** follows: "Drive and replay any surface": today's surface tools, bindings, flows and replay with
  no model, unchanged in substance.
- **Status** says Beta, and keeps the install, signing and Windows facts it has now.

## 2. `docs/README.md`, by reader

The portal behind yam.svatah.com builds the site's sidebar from this page's `##` sections, so the sections are the navigation:

1. **For people: let an agent use your computer** (first): How Yam keeps you in charge, then the pages of §3 in order.
2. **For agents**: the Agent guide (§4), the MCP tool reference (generated, §4), `llms.txt` (§5), and Yam MCP for the
   people who wire it up (`mcp.md`, `concepts/yam-mcp.md`).
3. **Drive and replay any surface**: setup, install-and-first-control, features, examples, first flow, one plan three
   ways, the Playwright quick start, and the guides.
4. **Concepts**, **Reference** (written and generated), **Project** (as now).

The page opens with one paragraph that says what Yam is in the computer-use-first order, and **Beta**. The link checks
of `tools/repo-checks/test/docs.test.ts` (every relative link resolves; the index reaches every kind of page) keep
holding.

## 3. Computer use, in short pages

`docs/getting-started/computer-control.md` is split into `docs/computer-use/`:

| Page | From the 0.2.11 page |
|---|---|
| `in-charge.md`: How Yam keeps you in charge (one screen) | "What computer control is", and the promises across §3–§6 |
| `install.md`: Install the Yam app | "Install the Yam app", "The `yam` command" |
| `connect.md`: Connect your agent | §1 (Connect Claude Code, copy configuration, pairing, by hand) |
| `what-you-are-asked.md`: What you'll be asked, in order | §2 (macOS and Ubuntu permissions) and §3 (Claude Code's prompt, Yam's prompts), opening with the order as a numbered list |
| `watch-and-stop.md`: Watching and stopping | §4 and §5 |
| `refusals.md`: What's refused, and why | §6 and the log |
| `troubleshooting.md`: Troubleshooting | "If something is wrong", and the service started by a terminal (from §2) |

Every fact moves; none is rewritten into a different claim. `docs/getting-started/computer-control.md` stays as the
short entry page for the topic ("Let an agent use your computer"): who it is for, the platforms, the steps in order
with links, and its `## Install the Yam app` section in brief, so the anchor `#install-the-yam-app` keeps working for
links outside the repository (the 0.2.11 release notes, the site). Every link inside the repository to a moved section
points at its new page: the README, `scripts/release-notes.mjs` (the release body's "More:" link goes to
`docs/computer-use/install.md`), `docs/setup.md`, `docs/guides/use-the-app.md`,
`docs/getting-started/install-and-first-control.md`. The install script, the CLI's help and the app link to no
documentation page (checked 2026-12-08), so nothing there changes. `apps/desktop/test/getting-started-says-the-window.test.ts`
reads the pages that now hold the quoted words.

## 4. The Agent guide, and the MCP tool reference

- **`docs/agents/guide.md`**: one page an agent reads before it uses Yam. It covers: the three profiles (`surface`,
  `computer`, `automation`) and their tools; the access protocol (`access_request` once with `handover: true` and the
  reason, at the start of a task; `access_status` for what it may do); the refusal envelope (`error.code`, `message`,
  `retryable`, `next`, `details`); every `next.kind` (`screenshot`, `wait-for-person`, `tell-person`,
  `wait-for-release`, `do-not-retry`) and what to do with it; why a `PERMISSION_REQUIRED` refusal happened
  (`details.kind`: `grant`, `os`, `excluded`, `unattended`, `off`); every error code; the stop (`ACCESS_STOPPED`); and
  what never to do: answer for the person, retry a `do-not-retry`, rephrase a `tell-person` sentence, act outside
  what was handed over, type into a sensitive application without its own answer.
- **`docs/reference/generated/mcp-tools.md`**, generated by `scripts/docs.mjs` from the built server: for each profile,
  the tools it offers (from `tools/list`), with each tool's title, description and inputs. It is checked by
  `pnpm docs:check` like every generated page.
- **The check** (`tools/repo-checks/test/agent-guide.test.ts`): the guide names every `NEXT_KINDS` value, every
  `PERMISSION_REFUSAL_KINDS` value and every `ERROR_CODES` value from `@svatah/yam-contract`; its profile tables list
  exactly the tools the built server offers for each profile; and the server's instructions text links to the guide.
- **The MCP server's instructions** end with one more sentence: the guide's address on GitHub. That changes the
  instructions text, not a tool or a behaviour.

## 5. `llms.txt` and `llms-full.txt`

- `scripts/llms.mjs` writes `llms.txt` and `llms-full.txt` at the repository root, from the docs, in the
  [llms.txt](https://llmstxt.org) shape: `llms.txt` is the title, a one-paragraph summary, and the sections of
  `docs/README.md` as link lists (each link to the file on GitHub at `main`: a Markdown or text file raw, so an agent
  reads it as written; a folder on GitHub), the Project section as `## Optional`; `llms-full.txt` is the Agent guide, then
  the MCP tool reference, then the computer-use pages, each under its own heading with its source path.
- They are committed, so the portal can serve them as they are. `node scripts/llms.mjs --check` exits 1 when either is
  stale; `pnpm llms:build` and `pnpm llms:check` run it; the gate's `docs` step runs it after `docs:check`
  (`pnpm docs:check` is extended rather than a new gate step); a repo-checks test runs the check too.

## 6. No specification ids in user pages

- Across `docs/` except `docs/spec/`, and in `README.md`: no requirement ids (`REQ-…`), design sections (`LLD §`,
  `HLD §`, `design §`), drafts (`Draft 2.18`), task ids (`T7.6`), finding ids (`W2U-53`, `W5-1549`, `SF-20`, `CA-K06`,
  `PA-14`, `YB-56`, `P8-F3` and the like).
- The hand-written pages are edited: an id that is the only content of a parenthesis goes; one that a sentence leans
  on is replaced by the words it stood for.
- The generated pages take their words from doc comments, the OpenAPI description and the CLI's help. The generator
  drops ids from what it writes (a parenthesis that holds only ids and section references goes; an id inside a longer
  parenthesis goes with its separator), so the code's comments keep their ids for the people who work on Yam.
- **The check** (`tools/repo-checks/test/no-spec-ids.test.ts`) reads every page in scope and fails on any id, with the
  page and the line. A short allow-list holds what looks like an id and is not (`SHA-256`, `UTF-8`, `ISO-8601`,
  `X11`-style names have no hyphen and are not matched). `CHANGELOG.md` is out of scope: its older sections are the
  record of each guest check.

## 7. Version, CHANGELOG, gate

- Lockstep bump to **0.2.12** (every workspace `package.json` that carries 0.2.11, the generated reference's version
  lines).
- `CHANGELOG.md` gets a `## [0.2.12] — 2026-12-08` section: documentation only; what moved where; Beta; the Agent guide
  and `llms*.txt`; the checks. The release notes are read from it (`scripts/release-notes.mjs`), so it is written for a
  reader of the release page. v0.2.12 is the first tag published since 0.2.0 (v0.2.11 was never pushed), and the
  release page shows only its own section, so the "Since 0.2.0, in short" summary moves from 0.2.11's section to
  0.2.12's, which opens with it; 0.2.11's section keeps its own lists and says where the summary went.
- The gate once on the head (`gate.sh`, output under `~/setup-logs/release-0.2.12-docs/gate/`). Never
  `shell.spec.ts` or `record-in-do.spec.ts` on this Mac's display.

## 8. Not in 0.2.12

- The portal (hero copy, Downloads for the Mac zip and both `.deb`s, docs re-synced at the tag, serving `llms.txt`):
  the portal's own repository, after the tag.
- Screenshots of each prompt in the computer-use pages: the pages quote the words; pictures need a sitting on a
  released build.
- An `AGENTS.md` for contributors' agents: a different reader (someone working on Yam's code).
