# Troubleshooting

| You see | What to do |
|---|---|
| "Yam cannot control the whole screen on this kind of computer yet." | A computer that is not a Mac, Linux or Windows. On Linux, log in to GNOME on Xorg. |
| "macOS holds iTerm to the permissions for the screen, not Yam, so I cannot point, type or look." | Open the Yam app. In its window, with no session open, Access offers to bring the service under Yam. Then grant Yam in `yam access os`. See [below](#the-service-was-started-by-a-terminal). |
| "GNOME's own shortcut takes these keys, so they may not stop agents; the other ways to stop still work." | Choose **Free the keys from GNOME** on Access, or run the command it gives. See [the stop keys on GNOME](watch-and-stop.md#the-stop-keys-on-gnome). |
| "The display changed since that screenshot was taken. Take a new screenshot and point into it." | Nothing: the agent takes a new screenshot. |
| *Agents stopped* on the chip | A stop is in force. **Let agents act again**, or `yam access resume`. |
| *Not answering* on the chip, and "Yam's service is running and has not answered" at the bottom of the window | Wait, or press **Ask it again**. If it still does not answer, run `yam access status` in a terminal of your own: it names the process that does not answer and how to end it, and Yam then starts a new one. Stop still stops every agent meanwhile. |
| On a Mac, `Killed: 9` from `yam`, or Claude Code shows the `yam` server as failed, after updating to 0.2.15 or later | The command or the entry still names the Node.js inside Yam.app, which macOS now starts only for Yam.app itself. Open the updated Yam once: it moves both onto the Node.js it keeps outside the app. Then open a new terminal window or start a new agent session. If Claude Code's entry still fails, choose **Connect Claude Code** again. See [Connect your agent](connect.md). |
| "the Node that Yam keeps for the command line is missing", or "Yam's MCP server did not start: the Node that Yam keeps for other programs is missing" | Open Yam once: it puts that Node.js back in `~/Library/Application Support/Yam/runtime`. Then run the command again, or start a new agent session. |
| The agent's app gave up before you answered | The request still waits in Yam for up to ten minutes: answer it there, or ask the agent to try again. |

`yam surface doctor` checks every adapter and says who holds what. The
[CLI reference](../reference/generated/cli.md) has every `yam access` command.

## The service was started by a terminal

If the part of Yam that drives the screen was started by a terminal, Yam
refuses computer control there, because macOS holds that terminal, not Yam, to
the Accessibility and Screen Recording permissions. The doctor says so:

> Computer control runs in the broker … started, and macOS holds iTerm to its
> permissions, not Yam, so Yam refuses computer control there.

The Yam app owns that part of Yam, its background service. While the app is
running, a terminal or an agent never starts one of its own: it waits for the
app's, for about 15 seconds. When the app is installed and not running, a
terminal or an agent on macOS opens it by its path and waits for it: the Yam
that holds the `yam` it runs (Claude Code's entry runs the one inside
`Yam.app`), else the path Yam was last opened from. Only with no Yam app on the
computer does the first terminal or agent start the service under itself. When
Yam opens and finds one a terminal or an agent started, it takes it over,
without asking, if no session is open on it.

To move one by hand, run `yam access adopt-broker` in your own terminal with no
session open, or choose **Move the broker under Yam** on Access. It ends the one
running and says what happens next: Yam, when it is running, starts the next
one under itself; when it is installed and not running, the command opens it;
with no Yam app, the next terminal or agent starts one under itself.

When two builds of Yam disagree, the message names both by their paths. A
running app's service is never stopped by a terminal or an agent.
