# Security

## How Yam is designed

This is how the project is built to handle credentials, secrets and the
network. It is a description, not a guarantee: Yam is provided as is, under the
[Apache License 2.0](../../LICENSE).

- **Credentials stay out of the repository.** The publish script reads a token
  from the environment of one child process, or uses the workflow's OIDC
  identity, and writes nothing to disk. Model credentials are environment
  variables read by the gateway, which does not log them.
- **Secrets are redacted from artifacts.** An input declared `secret` is read
  from `YAM_INPUT_<NAME>`, redacted in results, audit, summary and the model's
  prompt, and not written to a run directory or a binding.
- **Replay does not reach the network beyond the target application.** The
  runtime cannot import the model gateway, and `pnpm privacy:check` runs a
  command with every outbound connection refused and fails if one was
  attempted.
- **The local service binds to `127.0.0.1`**, behind a bearer token printed once
  on stdout, and writes under the project directory it was opened on.
- **Agents are audited.** A `yam tool serve` call records the agent as the
  invoker, and a story that is not idempotent is not listed to an agent in
  production. A surface call over `@svatah/yam-mcp` is written to the trajectory
  when it carries an intent.
- **An agent acts as itself.** Over MCP its holder is the name its client gave,
  marked ` (MCP)`; it cannot name another holder, force a handoff, or close a
  session somebody else holds.
- **A paired agent keeps its name; an unpaired one is the name it gives.** A
  person pairs an agent (`yam access agents --pair`, or *Pair an agent* in Yam),
  and its configuration carries a credential of its own, which the policy keeps
  only as a hash. What a person decides for a paired agent — *always* among it,
  which nothing else can be given — follows the credential, not the client's
  name. An unpaired client, over HTTP especially, is told apart only by the name
  it declares, so two of them that give one name share what was decided for it;
  a request from one is marked not paired beside that name, which may be a
  paired agent's, and is offered no *always*.
  The credential is a file of yours like the policy: a program running as you
  can read it from the agent's configuration.
- **An agent uses its own sessions.** It acts on, reads and screenshots the
  sessions it opened and the ones you share with it (`yam access share`, until
  you take one back with `yam access unshare`), and no other; it lists only
  those. Two sessions on one running application are
  one target, so a hold on one holds both. Sessions close after thirty minutes
  unused or eight hours in all, and a hold lapses after two hours, unless your
  policy file says otherwise.
- **An agent with a shell is still that agent.** Every client introduces itself
  to the broker, which reads who it is from the operating system rather than
  from what it says — on macOS the executable's real path, not the name a
  process gives itself, and where its input and output really point. A program
  Yam started for an agent, anything its host starts beside the MCP server (the
  host's own shell tool), anything left in the job your shell made for that
  host, and anything in a session they created is that agent. Only the app, and
  a terminal in the foreground that no agent started, are you; on Windows only
  the app. A process that leaves its session and its job and has a terminal
  of its own escapes this, and that takes no special program: on macOS one
  line of the system's own tools, typed in an agent's shell, is enough. Giving
  an agent a shell gives it that.
- **An agent starts and drives only what a person allowed.** An agent starts
  no program unless its server's `--allow-program` names it, drives no running
  application unless `--allow-app` names it, opens `http`, `https` and `about:`
  pages (and `file:` with `--allow-file-urls`), uploads no local file without
  `--allow-upload`, joins browsers on loopback only, runs no script of its own
  in a page, and runs or changes only the project its server was started on. A
  program it starts gets a shell's environment, and no variable that would make
  it another program. The broker decides all of this, whichever client asks —
  MCP, a shell the agent runs, or a raw call. See
  [Yam and MCP](../mcp.md#what-an-agent-may-start).
- **An agent never drives Yam unless a person names it.** No wildcard covers
  Yam, whatever name its window answers to: the broker checks the process an
  application name means, and the owner of a debugging port, against Yam's own.
  A packaged Yam refuses `--remote-debugging-port` and the inspector switches
  unless a person turned on the developer setting. The accessibility adapters
  send keys and clicks only when the application being driven is in front.
- **One action stops every agent.** `yam stop`, `^x` in `yam access watch`,
  Stop in Yam's top bar or its tray (a small window on a desktop with no tray),
  the chord Ctrl+Alt+Shift+Esc (⌃⌥⇧⎋) from anywhere on the desktop while Yam is
  running — the Access screen says if another application took it — or
  `SIGUSR2` to the broker. The trigger writes the stop to disk itself before
  it tells the broker, and the broker reads it on every call, so a busy broker
  cannot delay it. `SIGUSR2` too: the broker works on a thread of its own, and
  the thread of its process that takes the signal does nothing else, so it
  writes the stop and signals the helpers while the broker is busy. The stop
  survives a restart, and only you resume. A stop file that
  cannot be read stops everyone. While a grant lets an agent use your screen
  with you watching, Yam stays running when you close its last window, so that
  someone still is.
- **What agents did is kept, and you can check it.** Every decision and every
  agent operation goes into an owner-only, hash-chained log that
  `yam access log --verify` checks: it finds an edited, removed, moved or
  cut-off entry. It cannot find a log and its head rewritten together by a
  program running as you. Typed text and printable keys are kept as their
  length only.
- **No broker is out of reach.** Every broker registers where your account,
  not an environment variable, says, so one started with another state
  directory is still listed, watched and stopped. A broker starts with a fixed
  `PATH` and only the environment it needs.
- **Policy is the person's file.** The broker reads grants from an owner-only
  file and refuses one that another account could read or write. What only a
  person may do — approve, grant, resume, write policy — is refused to an agent
  and to an unattributed process.
- **Your files are any program's that runs as you.** The policy, the developer
  setting, the trust store and the broker's descriptor are ordinary files owned
  by your account. Owner-only keeps other accounts out; it does not keep out a
  program running as you, and an agent's shell is one. Such a program can grant
  itself anything by editing the policy, and nothing in Yam can tell. This is
  why giving an agent a shell, a terminal or an interpreter is giving it
  everything you can do, and why Yam says so where that is given.
- **Secrets typed through a session are withheld.** A value typed into a
  password field, or declared in `secrets`, is not written to a trajectory or a
  proposal, and a web page's password field reads back as `[REDACTED]`.
- **A project's code runs only where it is trusted.** Its code is the files
  under its steps directory, a Playwright config at its root, and a program its
  config launches. Steps are loaded, and a run that would start the others
  begins, only once `yam trust` (or `yam init`, or the desktop's prompt) has said
  so, or under `CI=true`/`CI=1` or `YAM_TRUST_PROJECT=1`. The MCP server counts
  none of the environment — not `CI`, which agent hosts set, and not
  `YAM_TRUST_PROJECT`, `YAM_TRUST_STORE` or `XDG_STATE_HOME`, which an agent
  configuration's `env` could set — only `yam trust` and the desktop's prompt.
- **Tokens stay with the processes that need them.** The broker, the HTTP MCP
  transport and the service compare bearer tokens in constant time; the app's
  service lock file is owner-only; and `yam ui --tmux` hands the service token
  to the cockpit and the events pane, not to the workspace's shell.
- **Screenshots are written only where the broker chooses**: an owner-only
  store in its state directory. `yam surface screenshot --path` copies from it.
- **The HTTP adapter keeps each host's cookies to that host**, and refuses
  link-local and cloud metadata addresses unless `YAM_HTTP_ALLOW_LINK_LOCAL=1`.

## Reporting a vulnerability

See [SECURITY.md](../../SECURITY.md). Reports are handled on a best-effort
basis.
