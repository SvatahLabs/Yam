# Yam 0.2.6: six fixes to Set up, before the owner's sitting

Status: **specified 2026-11-27, before the code.** The owner, on the six Set up problems the 0.2.5 Mac and Ubuntu guests
showed (`~/setup-logs/guest-rebuild/uat-025/REPORT.md`, frames `mac/m-08`…`m-37`): "Fix them first".

| Fix | What the person saw | 0.2.6 |
| --- | --- | --- |
| 1 | "Install the yam command" drawn as plain text beside the "Connect Claude Code" button | A button like Connect Claude Code |
| 2 | After macOS's Quit & Reopen (the Screen Recording grant), Yam came back on Session | Yam comes back on Access, at Set up, while Set up is not finished |
| 3 | Try it's two macOS prompts came at once, one stacked on the other | One after the other: the second comes only once the first is answered |
| 4 | On Ubuntu, Set up said "the macOS permissions it needs are Yam's" (N6) | Set up names macOS only on a Mac |
| 5 | "You are set: nothing else is in the way…" above Try it, then "Set up is done" under it (`m-37`) | Until Try it has worked on a Mac, Set up says Try it is left. One line says it is done, after Try it works. |
| 6 | Recent: "You moved this copy of Yam under the app", for something the person did not do | Recent says what changed and who did it: Yam, when it takes computer control over as it opens |

N4, N5, N8, N9 and N10 stay open. N6 is closed by fix 4.

## 1. "Install the yam command" is a button

**Seen** (`mac/m-05`, `m-37`; Ubuntu `l-…`): the `ghost` variant draws a button with no border and no fill, so beside
"Connect Claude Code" it reads as a label.

**0.2.6:** `#access-install-yam-command` uses the same variant as `#access-connect-claude-code` (`sv-btn-default`). The
label, help and behaviour are unchanged.

**Test:** `apps/desktop/test/setup-panel.test.tsx`: both buttons carry the same class.

## 2. Back to Set up after macOS's Quit & Reopen

**Seen** (`mac/m-14`…`m-16`): granting Screen Recording ends with macOS's "Quit & Reopen". The new Yam opened on
Session, its default first screen, and the person had to find Access, then Set up, again to press Try it.

**0.2.6:**
- Yam's preferences (`preferences.json` in its user-data directory, read and written by the main process) keep Set up's
  progress: `setup: { underway: boolean, tried: boolean }`. Both are false by default. A missing or malformed value
  reads as the default, as every preference does.
- `underway` becomes true when the person presses a Set up row's "Open the setting". It becomes false when Set up is
  done (§5): nothing is missing and, on a Mac, Try it has worked.
- When the window opens and `underway` is true, it opens on Access, with Set up scrolled into view. Otherwise it
  opens on Session, as before. An approval link still takes the window to its request.
- This covers Quit & Reopen and any other way Yam is quit and opened mid-Set up. It changes nothing for a person who
  never pressed "Open the setting", and nothing on a computer where Set up is done.
- The window still says nothing on Linux, where Set up has no "Open the setting".
- Set up looks at where the broker runs as it opens, when Yam comes to the front, and, until the broker runs under
  Yam, again every two seconds. The reopened window opens before its service has taken the broker over: on the first
  0.2.6 guest (`uat-026/mac/m-11`, `m-13`), Set up said "Computer control is not running yet" under Recent's "Yam
  took over computer control as it opened", and gave no done line after Try it worked, until Yam came to the front
  again. The same holds once an agent's first connect starts the broker.

**Tests:**
- `apps/desktop/test/service-lifecycle.test.ts`: `normalise` keeps `setup`, and defaults it when absent or malformed.
- `apps/desktop/test/setup-panel.test.tsx`: "Open the setting" stores `underway: true`, and Set up done stores
  `underway: false`.
- `apps/desktop/test/setup-reopen.test.tsx`: the shell opens on Access, with Set up scrolled into view, when the stored
  `underway` is true. It opens on Session when `underway` is false or absent, and a visit by the rail does not scroll.
- `apps/desktop/test/setup-panel.test.tsx`: Set up mounted before the broker runs under Yam says so as soon as it does,
  gives the done line, and then stops looking.

## 3. Try it's two prompts, one after the other

**Seen** (`mac/m-18`…`m-20`): one press brought "Yam wants access to control System Events" in front of "Yam is
requesting to bypass the system private window picker". Try it took the picture first. The picker-bypass prompt does
not hold up the capture, so the System Events connect ran at once, while the first prompt was still up.

**0.2.6:** Try it reaches System Events **first**, then takes the picture.
- macOS holds an Apple event to System Events until the person answers its prompt. So the connect waits for that
  answer, and only then does the picture bring the picker-bypass prompt.
- The `ax` connect alone does not wait for that answer. It brings the application forward on a best-effort basis, and
  goes on when System Events is silent or refuses (YB-28). On the first 0.2.6 guest, Try it said "Yam reached System
  Events and saw the screen." with macOS's question still on screen (`uat-026/mac/m-17`). So Try it's `ax` step also
  acts: `switchWindow` sends the same Apple event, and fails when it is not answered in time or answered Don't Allow.
- If the System Events step fails, including when its wait runs out with the prompt still up, Try it stops there. It
  says why and offers "Try it again", and it never brings the second prompt over the first.
- The note above the button: "macOS may ask twice, one question at a time: first to let Yam control System Events,
  then to let Yam see the screen directly. Each time, choose Allow; neither needs a password."
- When both work, the answer is "Yam reached System Events and saw the screen." The sentence that Set up is done is
  §5's, said once.
- Failure messages keep their 0.2.5 words: "Yam could not reach System Events: …" and "Yam could not see the screen: …".
- What follows "could not reach System Events:" is in a person's words (`uat-026/mac/m-32`). The bridge said an
  unanswered question as "did not answer within 10000 ms … an unanswered Accessibility permission prompt … run `yam
  surface doctor`": milliseconds, the wrong permission, and a command nobody in Set up has a terminal for.
  - Not answered in time: "macOS's question was not answered in time. Choose Allow on it, then press Try it again."
  - Answered Don't Allow (`-1743`): "macOS was told not to allow it. Switch on System Events for Yam in System
    Settings → Privacy & Security → Automation, then press Try it again."
  - Anything else keeps the bridge's words.

**Test:** `packages/screens/test/access-try-it.test.ts`:
- the order is the `ax` connect, its `switchWindow` act, its close, then the `display` connect, the screenshot and its
  close;
- a failed `ax` connect, or a failed or unanswered `switchWindow`, means no `display` connect;
- an unanswered or refused `switchWindow` is said in the words above, with no "ms", "Accessibility" or `yam surface
  doctor`;
- a failed screenshot still closes its session.

## 4. Set up names macOS only on a Mac (N6)

**Seen** (Ubuntu, 0.2.2 to 0.2.5): "Computer control runs inside Yam, so the macOS permissions it needs are Yam's."

**0.2.6:** `setupStatus` words its broker sentence for the platform.

| Where the broker runs | macOS | Linux and Windows |
| --- | --- | --- |
| Under Yam | Computer control runs inside Yam, so the macOS permissions it needs are Yam's. | Computer control runs inside Yam. |
| Started by another program | …so macOS checks that program's permissions instead of Yam's. End the agent's session there, then quit and reopen Yam: Yam takes it over. | Computer control was started by X, not Yam. End the agent's session there, then quit and reopen Yam: Yam takes it over. |
| Not running | Unchanged on both | Unchanged on both |

**Test:** `apps/desktop/test/setup-panel.test.tsx`, `setupStatus` on `linux`: no sentence contains "macOS".

## 5. One line says Set up is done, and only when it is

**Seen** (`mac/m-37`): "You are set: nothing else is in the way of an agent using this computer." sat above the Try it
step before Try it was pressed. After it, "…Set up is done." came under the button, so the panel said it was done
twice, and the first time before it was.

**0.2.6:** `#access-setup-ready` is Set up's one line on where it stands.
- **Done**: the broker runs under Yam, nothing is missing, and on a Mac Try it has worked (now, or before, as kept in
  `setup.tried`). The line says "Set up is done: nothing else is in the way of an agent using this computer."
- **Only Try it is left** (a Mac, nothing missing, Try it not yet worked): "One step is left: press Try it, below."
  After a failed try the button reads "Try it again", and so does the line: "One step is left: press Try it again,
  below." (`uat-026/mac/m-32`).
- **Permissions are still missing**: no line. The missing rows say what is left, as before.
- `#access-setup-try-said` keeps Try it's own answer ("Yam reached System Events and saw the screen.", or what failed).
- `setup.tried` becomes true when Try it works, and false whenever Set up shows a permission missing again, as after a
  reset of macOS's privacy settings. Then the next Set up needs Try it again.
- On Linux and Windows there is no Try it. The line is "Set up is done…" once the broker runs under Yam, as "You are
  set…" was.

**Test:** `apps/desktop/test/setup-panel.test.tsx`:
- on darwin with nothing missing and no Try, the line says one step is left, and "done" is said nowhere;
- after Try it works, the line says done, and "done" is said exactly once in the panel;
- a stored `tried: true` gives the done line at once;
- a missing permission stores `tried: false`;
- after a failed Try the line says "press Try it again", as the button does.

## 6. Recent says who moved computer control, and where

**Seen** (`mac/m-37`): "You moved this copy of Yam under the app", 22 minutes earlier. The person had pressed
nothing. The reopened Yam's service found the broker the old Yam had started and took it over, as it does at every
start (D3, CA-U06). It does that through the same route the person's "Move the broker under Yam" uses, so the audit
named the person, and the words "this copy of Yam" and "under the app" said nothing a person could follow.

**0.2.6:**
- `POST /access/broker/adopt` takes an optional `startup: true`, which only the app's own takeover at start sends.
  The broker records it in the audit's `broker.adopted` detail. The contract, OpenAPI document, clients and the
  generated reference are regenerated from it.
- Recent's line for `broker.adopted`:
  - with `startup`: **Yam** "took over computer control as it opened";
  - without it (the person's button, or `yam access adopt-broker`): **You** "moved computer control into the Yam app".
- Older audit lines without `startup` read as the person's, as before; only the words change.

**Tests:**
- `packages/screens/test/access.test.ts`: both lines' words, and who each names.
- `packages/surface-control/test/adopt-startup.test.ts`, against a real broker: an adopt with `startup: true` records
  `startup: true`, and one without records none.
- The app's takeover (`adoptAsTheApp` in `packages/cli/src/commands/surface-control.ts`, used only at the app
  service's start) sends `startup: true`. Its seam-driven tests do not reach the request body, so the Mac guest's
  Recent line after the reopen is the proof.

## Proof in guests (`~/setup-logs/guest-rebuild/uat-026/REPORT.md`)

Each fix has a frame, checked by eye for overlap and wording, not only by a test:
- Mac, a fresh clone of `yam-m27-base` with 0.2.6:
  - fix 1: Set up's two buttons;
  - fix 2: the reopened window on Access, at Set up;
  - fix 3: one prompt at a time;
  - fix 5: "One step is left…" before Try it, then one "Set up is done…" after it;
  - fix 6: Recent's line after the reopen.
- Ubuntu, a fresh clone with the 0.2.6 `.deb`: fix 4's sentence, and fixes 1 and 5's "Set up is done…".

## Version

0.2.6, lockstep PATCH (memory `yam-minor-version-per-delivered-build`), on `claude/yam-025-41c741` at e89246cd (0.2.5).
