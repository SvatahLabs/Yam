# Glossary: the words on screen and the words in the code

One word for one thing (EX-06). The screens — the desktop app and the
terminal cockpit, `yam ui` — use the word a person would use. The command line,
the HTTP API, the MCP tools, the configuration and the code keep the word they
already use, because people type it and programs depend on it. This page has
both, so a person who reads one can find the other.

The owner chose these words on 2026-10-10 (computer-control wave 2U).
`packages/screens/src/words.ts` holds the screens to them: a check fails when a
retired word is drawn anywhere a person reads it. A command a person may type,
shown on screen, keeps its own words (`yam surface targets`, `--adapter`).

| On screen | In the code, the command line and the API | What it is |
|---|---|---|
| **what you connect to**: *a page*, *an app*, *an API*, *a program*. The button is **Connect** | surface (`yam surface …`, `surface_*` tools, `SurfaceKind`) | The thing Yam drives |
| **Connect using**, under **Advanced**: *Browser*, *A browser that is already running*, *This Mac's accessibility features*, *Web API*, *Program in a terminal*, *Phone or emulator*. Chosen for you unless you choose | adapter (`--adapter playwright`, `bidi`, `ax`, `uia`, `atspi`, `http`, `process`, `appium`) | How Yam reaches it |
| **session** (*Page · shop.example.com/pay*, *App · TextEdit*) | session (`--session <id>`) | An open connection, named by what it is. Its id is behind *Copy id* |
| **Record**, **Say**, **Do** | mode (`record`, `say`, `do`) | The three ways of working on Session, each with a line saying what it does |
| Not shown when there is one. When there are more: **Copies of Yam on this account**, and why it matters | broker (`yam surface broker`, `broker.json`, the account's `brokers/` registry) | The process that keeps your sessions and decides what agents may do |
| **Yam is running** (its address a hover away) | service (`yam serve`) | The background service the app and the cockpit read |
| **yam**, in a terminal (*run yam ui in a terminal of your own*) | the CLI (`@svatah/yam`), the command line | Yam's command, typed in a terminal |
| **permission**; the verb is **Allow** (*Allow an agent to do something*, *Take back*) | grant (`yam access grant`, `--until`, `POST /access/grants`) | Something a person allowed an agent to do |
| A sentence: *start a program*, *use the app*, *open*, *put files into a page from* | permission ids (`program.start`, `app.drive`, `web.open`, `file.upload` …) | What an agent asks to do |
| **share**, **Stop sharing** | share (`yam access share`) | Handing a session to an agent |
| **pair**, **Paired**, *not paired — this is the name it gives itself*; *not paired — it uses the name of an agent you paired* when that name is, or looks like, a paired agent's | pair (`yam access pair`), principal, configuration | Giving an agent a lasting identity |
| **In use by** (*In use by you, in a terminal*; *Claude Code controls*) | holder (`--holder`, `control --take`); a person's terminal holds as `You (terminal)` | Who has a page or app right now |
| **an unnamed program** (the process a hover away); for a grant, **scripts** (*every script you run*) | unattributed (`--agent unattributed`) | A caller Yam cannot attribute to an agent |
| **Request from** *Claude Code* | request (`ar_…`, `yam access approve <request>`) | An agent asking for a permission. The id is behind *Copy id* |
| The agent's name; **in** *its folder* when two agents share a name | principal, label (`Claude Code (MCP) · ~/…`) | Who is asking |
| Relative: *in 9 minutes*, *2 minutes ago* (the exact time a hover away); a day in words where a day is what matters | ISO timestamps (`2026-10-10T23:52:34Z`) | A time |
| *Requests also show in: Yam* (only the places that are open) | views (`app`, `cockpit`, `watch`) | Where requests are shown |
| **Stop every agent**, **Let agents act again** | stop (`yam stop`), resume | Stopping every agent at once |
| A sentence and a button, with **Details** | the raw error (`ENOENT …`, `browserType.launch: …`) | What went wrong, and what to do. The raw text is behind Details |

Words kept as they are, because they are already a person's: *session*,
*Record*, *Say*, *Do*, *share*, *pair*, *stop*, *flow*, *run*, *binding*.
