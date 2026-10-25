# @svatah/yam-adapter-display

The `display` surface: the whole screen, as computer control drives it
(computer-control design §10–§13).

**Behind the broker's decision point.** A display connect, each `input` and
each screenshot is decided by the broker as a person allowed it, with
attendance and the audit (CA-K05), before anything is dispatched; MCP offers
the whole screen to an agent only under the computer profile (CA-K06;
docs/mcp.md). It runs on Linux under X11 and on macOS. Where each has been
validated, and how, is the support matrix's to say
(docs/reference/generated/support-matrix.md).

What is here is the parts a display session is made of, each proven by tests
that construct it:

- the surface and its readiness rows, registered on every platform so the
  doctor can say why it cannot run where it cannot;
- frames, scaling, masking and a PNG codec, in TypeScript, shared by every
  driver;
- the `DisplayDriver` interface, a fake driver, the conformance suite every
  driver must pass, and the fault-injection harness;
- the Linux X11 driver: a long-lived `python3 -I` helper over `libX11`,
  `libXtst` (and its `libXext`, for window shapes) and `libXRes`, started by
  absolute path, that checks every event under a server grab against every
  window the server would hand it to, types by keysym, holds the stop chord,
  and lets go of
  everything it pressed on every way a batch can end — and tells its owner
  each press first, so an owner that has to kill a hung helper can have a
  replacement let go: with a window manager running, Xvfb keeps a dead
  client's presses down;
- the macOS driver, the X11 driver's twin: one JXA helper,
  `/usr/bin/osascript -l JavaScript` started by absolute path with an
  environment of its own, over Quartz events, the window list and
  Accessibility, with the same protocol, queue, watchdog, release-only
  replacement and held button. It runs on the broker's Accessibility and
  Screen Recording permissions, and the broker refuses computer control
  unless the program macOS holds to them is Yam (docs/setup.md).

Its suite runs against an X server a run was given:
`node scripts/display-conformance.mjs --wm openbox|none` (docs/ci.md §5).

On X11 any program with access to the display can use XTEST without Yam. The
driver's guard keeps Yam from being the way in; it does not contain the
display, and nothing here says otherwise.

There is no Windows driver, and none for Wayland: there the adapter says it
cannot control the whole screen.
