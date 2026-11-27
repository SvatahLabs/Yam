# Yam 0.2.4: Set up's "Open the setting" under the person's own pause (N1)

Status: **specified 2026-11-27, before the code.** The 0.2.3 guest rerun (`~/setup-logs/guest-rebuild/uat-023/REPORT.md`)
found N1 on macOS 27. The owner said "Fix it first": N1 only, before the owner's sitting. N2–N8 stay open.

## What the person saw

Access → Set up → Screen Recording → "Open the setting" did nothing. There was no status line, no Recent line and no
audit entry, and System Settings did not open. The Accessibility row's button had worked minutes earlier.

## Root cause

The click never happened. Reproduced in a 0.2.3 guest (`uat-024/mac/dbg-21…26`):

1. Once Yam holds Accessibility and an agent's display session is open, the session helper watches the person's
   keyboard and mouse. The person's own press pauses agents.
2. Access then draws its pause sentence, `#access-person-paused` ("Paused while you use the keyboard or mouse…").
   Since W5-718 that sentence sat under Waiting, which put it **above Set up and the OS permissions table**.
3. The press on "Open the setting" brought the sentence in, so the button moved down by the sentence's height before
   the release (44 px at the guest's size, 62 px at 1100×732). Mouse-down and mouse-up landed on different elements,
   so the browser sent no `click`. The action never ran, so nothing was said or recorded.
4. About 3 s after the hand rested, the sentence went away and the button came back under the pointer, with its
   tooltip showing. That is the frame the UAT kept.

The Accessibility button worked at first because there was no session, and no Accessibility to watch the hand, yet.
It is W5-718's defect, a line that comes and goes with the hand over something a person presses, moved down one
section.

## 0.2.4

- The pause sentence is the **last thing on the Access screen**, after Set up, the OS table and the list of Yam
  copies. Nothing a person can press is below it, so its coming and going moves no control. The chip at the top
  still says the pause at once; when an act's row or a notice already says why things wait, the sentence is not drawn,
  as before (W5-740).
- Nothing else changes: the action, the broker route and what Recent and the audit record are as in 0.2.3.

## Test that would have caught it

`apps/desktop/test/access-pause-holds-still.test.ts`, "Set up's and the OS table's buttons hold still as the pause
comes and goes (N1)", in headless Chromium at 1100×732 and at 1280×800 at 200 %. It uses wave 4's macOS pause with
Screen Recording denied:

- Both "Open the setting" buttons (Set up's and the OS table's) are at the same place, measured from Waiting, with the
  pause and without it. On 0.2.3 Set up's moved 62 px.
- No button, link or field in the screen's column follows the pause sentence. On 0.2.3 eight did.

## Proof in a guest

A fresh macOS 27 copy with 0.2.4. The button opens System Settings at Privacy & Security → Screen & System Audio
Recording, and Recent and the audit say so. Proving the button does not need the grant itself, and the grant is not
asked for.
