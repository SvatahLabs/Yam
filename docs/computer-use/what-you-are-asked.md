# What you'll be asked, in order

Every question below is one you answer yourself. No agent can answer any of
them for you.

**On a Mac:**

1. **Installing**: the install script asks you, in Terminal, to choose a
   passphrase for Yam's signing keychain (three times in all), and macOS asks
   for your login password to trust **Yam Local Signing**. **At every update**
   the script asks for that passphrase once. It is asked for nowhere else.
   [Install the Yam app](install.md)
2. **Set up → Try it**: macOS's two first-use questions, for **Accessibility**
   and **Screen Recording**, one at a time. Choose **Allow** for each.
3. **The agent's first request**: in the agent's own app (Claude Code's
   prompt), or in Yam's window. Choose **Hand over**, **Allow once**, **Allow
   until it disconnects**, or **Deny**.
4. **Now and then, from macOS**: "Yam is requesting to bypass the system
   private window picker and directly access your screen and audio." Choose
   **Allow**.
5. **A sensitive application**, such as a terminal or a browser: asked on its
   own, even during a handover.
6. **After an update**: macOS asks once to let Yam use "Yam Safe Storage" in
   your keychain. Type your login password and choose Always Allow.

**On Ubuntu:** `apt` asks for your password to install the `.deb`. The desktop
asks nothing else: steps 3 and 5 are the only questions, and they are Yam's.

## The OS permissions

**On macOS**, computer control needs **Accessibility** (pointing and typing)
and **Screen Recording** (seeing the screen). macOS gives them to a program,
and the program must be **the Yam app**, not your terminal or your editor.

Open Yam from the Dock, the Finder or Spotlight. Its Access screen lists them
under **System permissions**, with **Ask for it** and **Open the setting**. The
same rows, from a terminal:

```bash
yam access os
```

Even with Screen Recording on, macOS itself sometimes asks again, the first
time an agent looks at the screen after a while: "Yam is requesting to bypass
the system private window picker and directly access your screen and audio."
The question is macOS's, not Yam's, and no answer in your agent's prompt
replaces it. Choose **Allow** to let the handover you gave go on. Until you
answer it, the agent's screenshots still work.

If macOS holds a terminal to these permissions instead of Yam, see
[Troubleshooting](troubleshooting.md#the-service-was-started-by-a-terminal).

**On Linux under X11** there is nothing to grant. The X server lets the
programs of your session point and type through its XTEST extension; Yam needs
that and the X Resource extension, which Xorg serves. Yam's own decisions are
the only gate, so they are the ones below.

## The agent's first request, in its own app

When the agent first wants an application, you are asked, once, in the
agent's own app. Claude Code, and any client that can show a form, shows a
short form: what the agent would do, the risk, and the agent's reason in its
own words. Pick one:

- **Hand over**: let the agent use this computer until it disconnects: see the
  screen, move the pointer, type, use the clipboard, manage windows, drive
  applications, start programs, open web pages and join running browsers,
  upload files, send web requests and see other sessions, with no further
  questions. An agent can also ask for this up front, before its first step.
- **Allow once**: this call only.
- **Allow until it disconnects (this ask only)**: this and the same ask again,
  for this session.
- **Deny**, with a reason if you like ("not the terminal"). The agent is told
  `The person said no in claude-code's prompt: "not the terminal". Nothing was
  done.` and does not try again. (`claude-code` is the name Claude Code
  introduces itself by; a paired agent is called by the name you gave it.)

A handover keeps your switches, your never-allowed list and **Stop**. It
reaches terminals, code editors, browsers it started and the system's own
controls, such as Spotlight and the Dock, like any application, but System
Settings, password managers and joining your own browser are still asked about;
Yam's own windows and anything you have switched off or never allow stay out of
reach, and **Stop** ends the handover.
**Let agents act again** after a stop does not hand the computer back: an agent
that still needs it asks you again, and you answer that new question.

Closing the form answers nothing; the request waits in Yam. The agent's call
waits up to ten minutes for you. If your agent's app gives up sooner, ask the
agent to try again, or answer in Yam.

The agent's app is trusted as you, and so is its auto mode, if you turned one
on: what it allows, Yam does. It can never allow *always*, deny for good, or
change your settings. Every answer it gives is in `yam access log`, marked as
answered in the agent's app.

## In Yam

A request being asked in the agent's app does not notify you or bring Yam
forward: it is listed in Yam as *Being asked in claude-code's prompt*, and you
can answer it there instead; the first answer counts. A request from an agent
that cannot show a form is asked in Yam. It appears:

- in the app, as a panel over whatever screen you are on, Session included,
  and in the requests on **Access** (**Read and allow**);
- in the cockpit, `yam`;
- in `yam access watch`, in a terminal of your own.

A terminal in a remote login, such as an `ssh` session to this computer, is
never taken for you, since a program that can log in over ssh could answer
there: answer in Yam's window, or in a terminal on this computer itself.

It names the agent, each application, and what the agent would do, under
**It would**: for example *type into gedit: "…"*, with every character. The
agent's reason is labelled as the agent's words. When answering takes the
keyboard into Yam's window, it adds **Yam puts the keyboard back in gedit
first.**: Yam returns the keyboard to that window before it types.

**Allow** waits until you have read the whole request (**Show the rest**).
The answers:

| In the app | In `yam access watch` | What it means |
|---|---|---|
| **Allow once** | `o` | exactly this batch, once (only for a request a waiting call made) |
| **Allow until it disconnects** | `t` | what it asks, until the agent disconnects |
| **Allow for an hour** (under **More answers**) | `yam access approve <id> --until 1h` | for a time |
| **Allow always** (paired agents only) | `A` | until you take it back |
| **Deny** | `n` | not this time |
| **Deny always** | `N` | for good |

The cockpit prints its keys on the request's last row (`o once`, `t until it
disconnects`, `n deny`). From a script of your own:
`yam access approve <request> --until once|disconnect|2h` and
`yam access deny <request> [--always]`.

Next: [Watching and stopping](watch-and-stop.md).
