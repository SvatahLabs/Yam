# How Yam keeps you in charge

Yam lets an AI agent see your screen, move the pointer and type. Yam decides
every one of those acts, not the agent. This page is the whole promise on one
screen; the pages after it say how each part works.

**You are asked first.** The first time an agent wants an application, you
answer: in the agent's own app (Claude Code's prompt, for one) or in Yam's
window. You see what it would do, every character it would type but a declared
secret, and the agent's reason, labelled as the agent's words.
[What you'll be asked](what-you-are-asked.md)

**One answer can hand over a task.** Choose **Hand over** and the agent uses
the computer until it disconnects, with no more questions. Your switches, your
never-allowed list and **Stop** still hold. System Settings, password managers
and joining your own browser are still asked about one by one.

**The same rules for programs on the command line.** A program that runs `yam`
in a shell, such as Codex, is named by the program it runs under ("Codex
(command line)"). It is asked about System Settings and password managers like
an agent, and everything else it does is allowed, recorded and shown in Access:
each application it used, each website it reached, and a Stop and a Deny for
it under **Programs on the command line**.

**One stop, for every agent.** Control-Option-Shift-Escape on macOS,
Ctrl+Alt+Shift+Esc on Linux, **Stop every agent** in the menu bar or in Yam, or
`yam stop` in a terminal. It works even when Yam's service is gone, and lasts
until you let agents act again. [Watching and stopping](watch-and-stop.md)

**You can see it.** While an agent acts, a mark on the screen names it and the
stop keys, and the menu bar or tray says who is using the computer. While you
use the keyboard or mouse, the agent waits.

**An audit only you can read.** Every request, answer and act is written to a
log on your computer: `yam access log`. Typed text is kept only as its length
unless you opt in.

**No tool lets an agent grant itself anything.** No MCP tool allows, denies,
stops or resumes anything, for the agent or another. A shell the agent started
counts as that agent. *Always*, your settings and the switches are answered only
in Yam.

**Nothing runs while nobody can see it.** The screen, the pointer and the keys
work only while a person view is open: Yam's window, the cockpit (`yam` in a
terminal) or `yam access watch`, or while the agent's own app can ask you.

**Some things are never reached.** Yam's own windows, unless you name Yam
yourself, and never the window where you answer.
[What's refused, and why](refusals.md)

## Start

1. [Install the Yam app](install.md)
2. [Connect your agent](connect.md)
3. [What you'll be asked, in order](what-you-are-asked.md)
4. [Watching and stopping](watch-and-stop.md)
5. [What's refused, and why](refusals.md)
6. [Troubleshooting](troubleshooting.md)

For the agent's side of the same rules, see the [Agent guide](../agents/guide.md).
