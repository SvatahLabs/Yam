# Let an agent use your computer

This page is for a person on a Mac, or on Linux under X11 (GNOME on Xorg), who
has Yam installed and an MCP agent such as Claude Code, and wants that agent to
use the computer safely. If Yam is not installed yet, start with
[Install Yam and control something](install-and-first-control.md).

**Windows** is not shipped: its driver is built, but it has not been run on a
real Windows computer yet, so do not rely on it there. **Wayland** is not
either, and Yam does not yet tell a Wayland session apart from X11: pick
*GNOME on Xorg* at the login screen. The
[support matrix](../reference/generated/support-matrix.md) says what has been run.

## Install the Yam app

Computer control needs the Yam app, from a
[GitHub release](https://github.com/SvatahLabs/Yam/releases).

**On a Mac** (macOS 13 or newer, Apple silicon or Intel), run this in Terminal:

```bash
curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash
```

Yam has no Apple Developer ID, so the script signs Yam on your Mac instead:

1. It downloads the app for your Mac and checks it against the release's
   `SHA256SUMS`. A download that does not match stops it, and nothing changes.
2. The first time, it makes **Yam Local Signing**, a code-signing certificate
   kept in your login keychain. Its private key cannot be exported, and it is
   trusted for code signing by you only. **macOS asks for your password** to
   trust it, and may ask once more when the key is first used: choose
   **Always Allow**.
3. It signs Yam with that certificate, checks the signature, removes the
   download's quarantine mark from Yam (and nothing else), and moves Yam to
   /Applications. A Yam already there goes to the Trash as `Yam <version>.app`.

To update, run the same command again. It signs the new Yam with the same
certificate, so macOS keeps the Accessibility and Screen Recording permissions
you gave Yam. When the updated Yam first opens, macOS asks once to let it use
"Yam Safe Storage" in your keychain: type your login password and choose
Always Allow. If you delete Yam Local Signing from your keychain, the next
install makes a new one, and macOS asks for both permissions again.

You can download the script and the zip first, with your browser, and run
`bash ~/Downloads/install-yam-macos.sh ~/Downloads/Yam-darwin-arm64-<version>.zip`
(`x64` on an Intel Mac). It checks the zip against the `SHA256SUMS` beside it,
or the release's. If your browser unpacked the zip for you, run the script
without a zip and it downloads one itself.

The checksum catches a broken or swapped download. It does not prove who made
the release, since `SHA256SUMS` comes from the same place as the zip. The app
signed this way opens on the Mac that signed it, and nowhere else.

**On Ubuntu**, download `SHA256SUMS` and the `.deb` for your machine from the
release into one folder: `yam_<version>_amd64.deb` on an Intel or AMD
computer, `yam_<version>_arm64.deb` on an ARM one (Ubuntu on Apple silicon, or
an ARM server). Then check and install; `dpkg --print-architecture` picks the
right one:

```bash
sha256sum --check --ignore-missing SHA256SUMS
sudo apt install ./yam_*_$(dpkg --print-architecture).deb
```

## What computer control is

An agent sees your screen, moves the pointer and types, through Yam. Yam
decides every one of those acts, not the agent: each application is asked of
you first, and you can take it back or stop every agent at any moment. What
happens is written to a log only you can read.

What it never does without you:

- An agent cannot allow, deny, stop or resume anything, for itself or another.
  No MCP tool does it, and a shell an agent started counts as that agent.
- Nothing runs while nobody can see it. The screen, the pointer and the keys
  work only while a person view is open: the app, the cockpit or
  `yam access watch`, or while the agent's own app can ask you (below).
- You answer where you work. When the agent needs a permission, its own app
  (Claude Code, for one) asks you, and Yam asks you too if it is open. That
  answer is yours: the agent's app may allow once or until the agent
  disconnects, or deny. *Always*, your settings and the switches are answered
  only in Yam.
- Yam's own windows are not driven unless you name Yam yourself, and the
  window where you answer never is.
- What it would type is shown to you, every character but a declared secret,
  before you allow it.

## 1. Connect an agent with the computer profile

In the app, open **Session**, then **Connect an agent** in the inspector.

1. Turn on **It may ask to use this computer** ("Screen, pointer and keys, one
   application at a time, each asked of you first.").
2. Choose **Pair an agent** to give it a name of its own. A paired agent keeps
   what you allow across restarts, and only a paired agent can be allowed
   always. Unpaired, "an agent is known by the name its client gives, which
   any client can give."
3. Choose **Copy configuration** and put it in your agent's settings.

Before pairing, the configuration from Yam.app looks like this:

```json
{
  "mcpServers": {
    "yam": {
      "command": "/opt/homebrew/bin/node",
      "args": [
        "/Applications/Yam.app/Contents/Resources/yam/dist/bin.js",
        "mcp",
        "--profile",
        "computer"
      ]
    }
  }
}
```

It starts the MCP server inside Yam.app with the Node.js Yam.app ships beside
it, so the server is the app's own version and your computer needs no Node.js. The paths differ from computer to computer:
copy the configuration from the panel, which fills in the right ones, rather
than typing this one. **Test the connection** starts the same command. Where
Yam has no Node.js of its own beside it, a workspace build, the command uses
the Node.js that runs Yam; where it has no server of its own, the panel copies
`npx -y @svatah/yam-mcp --profile computer` instead.

For Claude Code, one click: open **Access** in Yam and choose **Connect Claude
Code** under **Set up**. Yam registers its own server for every project, with
the same Node.js and the same server the configuration above starts, by their
paths, so Claude Code needs no `node` of its own and the entry keeps working
when you upgrade yours:

```bash
claude mcp remove --scope user yam 2>/dev/null; claude mcp add-json --scope user yam '{"type":"stdio","command":"/Applications/Yam.app/Contents/Resources/yam/node","args":["/Applications/Yam.app/Contents/Resources/yam/dist/bin.js","mcp","--profile","computer"]}'
```

When Yam cannot find the `claude` command, it shows that line for you to copy
into your own terminal instead. From a terminal, without the app's window,
`yam setup claude-code` does the same. Connecting again replaces Yam's earlier
entry, so choose it again after you move Yam.app. The panel also says
whether computer control runs inside Yam, and what to do when it does not;
lists each macOS permission still missing and what it is for, with **Open the
setting** for its pane. On a Mac, its last step is **Try it**, which brings
macOS's two first-use questions now, one at a time; choose **Allow** for each.
It says **Set up is done** when nothing is in the way, and on a Mac once Try it
has worked. It checks again when you come back to Yam, and if macOS quits and
reopens Yam while you grant a permission, Yam opens on Set up again.

Or register the server Yam ships by hand, in one line:

```bash
claude mcp add yam -- yam mcp --profile computer
```

With Yam.app installed, `yam mcp` runs the server the app carries, the one the
configuration above starts, so the server and Yam are the same version. A `yam`
installed from npm (`npm i -g @svatah/yam`) does not carry the server, and
there `yam mcp` says it is not installed. Install it beside the CLI with
`npm i -g @svatah/yam-mcp`, or register
`npx -y @svatah/yam-mcp --profile computer` instead of
`yam mcp --profile computer`. If the server and Yam ever differ, the
server says so in its first answer: update the one that is behind.

### The `yam` command

The commands on this page, such as `yam access watch` and `yam ui`, come with
Yam. To run them in a terminal, press **Install the yam command** in Access →
Set up, beside Connect Claude Code.

- It writes `~/.local/bin/yam`, a short script that runs the command line
  inside this Yam. That folder needs no administrator password.
- When a new terminal would not look in `~/.local/bin`, it adds one line to
  your shell's login file (`~/.zprofile` for zsh, the Mac's default), and says
  so: `export PATH="$HOME/.local/bin:$PATH"`. Open a new terminal window
  afterwards.
- It never replaces a `yam` it did not write. When another `yam` comes first on
  your PATH, such as one from `npm i -g @svatah/yam`, it says where that one
  is. `npm uninstall -g @svatah/yam` removes the npm one.
- After you move Yam.app, press it again.

On Linux, the `.deb` installs `yam` as the command line. Run alone on the
desktop, `yam` opens the app, and the Yam icon opens it too. Run alone over
`ssh`, it shows the command line's help.

To pair from a terminal of your own instead: `yam access agents --pair <name>`.
**Test the connection** checks that Yam answers and the server starts.

## 2. The OS permissions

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

If the part of Yam that drives the screen was started by a terminal, Yam
refuses computer control there. The doctor says so:

> Computer control runs in the broker … started, and macOS holds iTerm to its
> permissions, not Yam, so Yam refuses computer control there.

The Yam app owns that part of Yam, its background service. While the app is
running, a terminal or an agent never starts one of its own: it waits for the
app's, for about 15 seconds. When the app is installed and not running, a
terminal or an agent on macOS opens it by its path and waits for it: the Yam
that holds the `yam` it runs (Claude Code's entry runs the one inside
`Yam.app`), else the path Yam was last opened from. Only with no Yam app on the computer does the first terminal
or agent start the service under itself. When Yam opens and finds one a
terminal or an agent started, it takes it over, without asking, if no session
is open on it.

To move one by hand, run `yam access adopt-broker` in your own terminal with no
session open, or choose **Move the broker under Yam** on Access. It ends the one
running and says what happens next: Yam, when it is running, starts the next
one under itself; when it is installed and not running, the command opens it;
with no Yam app, the next terminal or agent starts one under itself.

When two builds of Yam disagree, the message names both by their paths. A
running app's service is never stopped by a terminal or an agent.

**On Linux under X11** there is nothing to grant. The X server lets the
programs of your session point and type through its XTEST extension; Yam needs
that and the X Resource extension, which Xorg serves. Yam's own decisions are
the only gate, so they are the ones below.

## 3. The first request

When the agent first wants an application, you are asked, once, in the
agent's own app.

**In the agent's app.** Claude Code, and any client that can show a form,
shows a short form: what the agent would do, the risk, and the agent's reason
in its own words. Pick one:

- **Hand over** — let the agent use this computer until it disconnects: see
  the screen, move the pointer, type, use the clipboard, manage windows, drive
  applications, start programs, open web pages and join running browsers,
  upload files, send web requests and see other sessions, with no further
  questions. An agent can
  also ask for this up front, before its first step;
- **Allow once** — this call only;
- **Allow until it disconnects (this ask only)** — this and the same ask
  again, for this session;
- **Deny** — with a reason if you like ("not the terminal"). The agent is
  told `The person said no in claude-code's prompt: "not the terminal".
  Nothing was done.` and does not try again. (`claude-code` is the name
  Claude Code introduces itself by; a paired agent is called by the name you
  gave it.)

A handover keeps your switches, your denials and **Stop**. It reaches the
system's own controls, such as Spotlight and the Dock, like any application,
but terminals, browsers, password managers, System Settings and programs that
run code are still asked about; Yam's own windows and anything you have
switched off or denied stay out of reach, and **Stop** ends the handover. **Let agents act again** after a stop
does not hand the computer back: an agent that still needs it asks you
again, and you answer that new question.

Closing the form answers nothing; the request waits in Yam. The agent's call
waits up to ten minutes for you. If your agent's app gives up sooner, ask the
agent to try again, or answer in Yam.

The agent's app is trusted as you, and so is its auto mode, if you turned one
on: what it allows, Yam does. It can never allow *always*, deny for good, or
change your settings. Every answer it gives is in `yam access log`, marked as
answered in the agent's app.

**In Yam.** A request being asked in the agent's app does not notify you or
bring Yam forward: it is listed in Yam as *Being asked in claude-code's
prompt*, and you can answer it there instead; the first answer counts. A
request from an agent that cannot show a form is asked in Yam. It appears:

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

## 4. Seeing it, and taking it back

- **The mark.** While an agent sends input, a mark over the display says who:
  *"claude-code is using this screen. Control-Option-Shift-Escape stops it."*
  (Ctrl+Alt+Shift+Esc on Linux). It is kept out of the agent's screenshots. On
  an X desktop with no compositor Yam shows none, and Access and the tray say
  who is using the screen instead.
- **The menu bar or tray.** While an agent holds a handover, or has sent
  input in the last ten seconds, Yam's icon says so without coming forward:
  on macOS *● claude-code* beside the icon in the menu bar. Pointing at the
  icon says *claude-code is using this computer. To stop it:
  Control-Option-Shift-Escape*, and the first line of its menu is
  **Stop every agent (Control-Option-Shift-Escape)**. On Windows and Linux
  the tray's tooltip and menu say the same, where the desktop has a tray.
  It goes back to normal once no agent holds a handover or has acted
  recently, or after a stop.
- **The chip** on the top bar says it in words: *claude-code is using gedit*,
  *1 request waiting*, *Agents stopped*, with **Stop** beside it.
- **Access** lists who is connected, the requests, and what each agent is
  allowed under **Permissions**. **Take back** ends a grant. **What you just
  allowed** offers **Take it back**, and **Allowed, not sent yet** offers
  **Take back** for an act that has not run.

Your hands come first: while you use the keyboard or mouse, the chip says
*claude-code goes ahead in gedit once your hands are off*, and the act waits.

## 5. Stopping everything

Every one of these stops every agent on your account at once:

- the stop keys: **Control-Option-Shift-Escape** on macOS,
  **Ctrl+Alt+Shift+Esc** on Linux;
- **Stop every agent** in the menu-bar or tray menu;
- **Stop every agent** on Access, and the chip's **Stop**;
- `^x` in the cockpit and in `yam access watch`;
- from a terminal:

```bash
yam stop
```

The stop is written to disk before any broker is asked, so a busy Yam cannot
delay it, and it works with Yam's service gone. A stop also ends every
handover. It lasts until you choose **Let agents act again** (the chip, the
tray, Access) or run the command below; that lets agents use what you still
allow them, but does not bring a handover back. An agent that still needs
the computer asks you again, and you answer that new question:

```bash
yam access resume
```

**On GNOME** the stop keys may be held by GNOME's own shortcut. Access says
which, under **You**, **Stop every agent**: "with Stop on the chip: GNOME's own
shortcut for … holds Ctrl+Alt+Shift+Esc". Choose **Free the keys from GNOME**.
Then it says "The stop keys are Yam's again. To put GNOME's shortcut back,
run:" and the command that undoes it. Until then, the mark says "Stop on the
chip stops it." while Yam's window is on the screen, or "Open Yam and press
Stop to stop it." where no chip is on the screen, and every other way to stop
works.

## 6. What is refused, and why

Every refusal says who refused and why: your settings ("A person refused
this: …"), a switch on Access, a configuration you have not confirmed yet, you
in the agent's app (with your reason), or nobody to ask ("This needs a
person's permission: drive gedit", and how to answer).

- **Terminals and other sensitive applications**, unless you allow them by
  name. A grant for every application does not cover them. Their request says
  first what allowing means: "Terminal runs commands as you: allowing it
  allows everything you can do." The same goes for programs that run code,
  browsers, password managers, system settings and the OS shell.
- **Yam's own windows**: "That would reach a window no agent may use." And
  the program where you answer: "That would reach the program where a person
  answers Yam's requests."
- **A stale click.** An agent points into a screenshot. If the screen moved on,
  Yam refuses: "A different window is at that point than in the screenshot.
  Take a new screenshot and point into it." Screenshots expire after ten
  minutes.
- **Another program's input.** While another program sends keys or clicks, the
  agent waits until the keyboard and mouse are left alone.
- **Anything after a stop**, until you let agents act again.

Every request, answer and act is in the log. It records typed text only as its
length unless you opt in.

```bash
yam access log            # what was asked, decided and done
yam access log --verify   # says where the chain breaks, if it does
```

## If something is wrong

| You see | What to do |
|---|---|
| "Yam cannot control the whole screen on this kind of computer yet." | A computer that is not a Mac, Linux or Windows. On Linux, log in to GNOME on Xorg. |
| "macOS holds iTerm to the permissions for the screen, not Yam, so I cannot point, type or look." | Open the Yam app. In its window, with no session open, Access offers to bring the service under Yam. Then grant Yam in `yam access os`. |
| "GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work." | Choose **Free the keys from GNOME** on Access, or run the command it gives. |
| "The display changed since that screenshot was taken. Take a new screenshot and point into it." | Nothing: the agent takes a new screenshot. |
| *Agents stopped* on the chip | A stop is in force. **Let agents act again**, or `yam access resume`. |
| *Not answering* on the chip, and "Yam's service is running and has not answered" at the bottom of the window | Wait, or press **Ask it again**. If it still does not answer, run `yam access status` in a terminal of your own: it names the process that does not answer and how to end it, and Yam then starts a new one. Stop still stops every agent meanwhile. |

`yam surface doctor` checks every adapter and says who holds what. The
[CLI reference](../reference/generated/cli.md) has every `yam access` command.
