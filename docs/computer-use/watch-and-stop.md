# Watching and stopping

## Seeing it, and taking it back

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
  the tray's tooltip and menu say the same, where the desktop has a tray. It goes back to
  normal once no agent holds a handover or has acted recently, or after a stop.
- **The chip** on the top bar says it in words: *claude-code is using gedit*,
  *1 request waiting*, *Agents stopped*, with **Stop** beside it.
- **Access** lists who is connected, the requests, and what each agent is
  allowed under **Permissions**. **Take back** ends a grant. **What you just
  allowed** offers **Take it back**, and **Allowed, not sent yet** offers
  **Take back** for an act that has not run.

Your hands come first: while you use the keyboard or mouse, the chip says
*claude-code goes ahead in gedit once your hands are off*, and the act waits.

## Stopping every agent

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

## The stop keys on GNOME

**On GNOME** the stop keys may be held by GNOME's own shortcut. Access says
which, under **You**, **Stop every agent**: "with Stop on the chip: GNOME's own
shortcut for … holds Ctrl+Alt+Shift+Esc". Choose **Free the keys from GNOME**.
Then it says "The stop keys are Yam's again. To put GNOME's shortcut back,
run:" and the command that undoes it. Until then, the mark says "Stop on the
chip stops it." while Yam's window is on the screen, or "Open Yam and press
Stop to stop it." where no chip is on the screen, and every other way to stop
works.

Next: [What's refused, and why](refusals.md).
