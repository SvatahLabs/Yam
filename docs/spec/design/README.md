# Builder surfaces — design source (Draft 2.11)

The approved mockups for the app redesign, the `yam ui` terminal cockpit, and the design system beneath both. Reviewed and approved by the owner on 2026-09-05 on the design canvas: https://claude.ai/code/artifact/62b56432-b5c4-4226-9c37-444f6fa134f8

- `base.css` — the tokens, type ramp, and component styles every artboard shares. This is the seed of `@svatah/yam-ui-tokens`.
- `artboards/*.html` — one file per screen: Main (Flows), RecordReview, Run, Results, HealReview, Bindings, Agents, Palette, TUI, Tokens, Secondary. `@@TOPBAR`, `@@SIDEBAR`, `@@STATUS` are expanded by `build.mjs`.
- `artboards/Access*.html` and `artboards/TUI-Access.html` — **proposals** (TV-20), drawn before the screens exist (computer-control CA-U01, 2026-10-10): the Access screen at 1440×1000 and 1280×800, the chip's five states, the request panel over Session, the tray menu and the small window for a desktop without a tray, the cockpit's Access screen at 120×40 and 80×24, and the first-use path (computer-control design §16.5). Each says it is a proposal on its face; once a screen is built, its board gives way to the built screen's screenshot or golden frame.
- `canvas.json` — the layout and the notes that were on the canvas.

Every value in the mockups is real project data (the fixtures project, the `comp` run, the fake-gateway decision, the WebMCP binding, the healed schedule link). The implementer builds to LLD §13.7 and §13.8, using these files as the visual reference; where a mockup and the LLD disagree, the LLD wins and the disagreement is recorded as a deviation.

## Reading them as designs

`pnpm artboards` renders every artboard with `base.css` and `build.mjs`'s macros
expanded, and asks the browser the four questions the Phase 10 verification's F4
was: a toolbar is one row with nothing past its end, its title keeps twelve
characters where it is cut at all, an inspector's contents are inside the
inspector, and nothing is past the edge of the 1440 px frame. Those are the same
rules `apps/desktop/test/shell.spec.ts` measures on the built application, so a
design that fails them is a design the build cannot be held to. It also asks
whether a board is drawn by its own stylesheet: wherever a board declares a
property and `base.css` declares it too, the board's must apply (W2-22: the chip
board named its top bars `bar`, which is `base.css`'s progress bar, and every chip
came out a 42 px block), and whether a cockpit board's region titles are drawn
whole (W2-23: `TUI-Access.html` hid what overflowed its regions, and cut every
title on its border in half).

`pnpm artboards --shoot <dir>` writes a PNG of each one beside the answers.
