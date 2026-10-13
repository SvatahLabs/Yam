# @svatah/yam-adapter-display

The `display` surface: the whole screen, as computer control drives it
(computer-control design §10–§13).

**Not reachable in this version.** No one — an agent, a script, or a person on
any channel — may open a display session: the broker refuses a display
connect, any `input` and a display screenshot before anything is dispatched,
and `open` refuses as well. Wave 3b puts the display behind the broker's
decision point, with attendance and the audit (CA-K05), and MCP offers it after
that (CA-K06).

What is here is the parts a display session is made of, each proven by tests
that construct it:

- the surface and its readiness rows, registered on every platform so the
  doctor can say why it cannot run where it cannot;
- frames, scaling, masking and a PNG codec, in TypeScript, shared by every
  driver;
- the `DisplayDriver` interface, a fake driver, the conformance suite every
  driver must pass, and the fault-injection harness;
- the Linux X11 driver: a long-lived `python3 -I` helper over `libX11`,
  `libXtst` and `libXRes`, started by absolute path.

On X11 any program with access to the display can use XTEST without Yam. The
driver's guard keeps Yam from being the way in; it does not contain the
display, and nothing here says otherwise.

macOS and Windows drivers are a later wave. On those computers the adapter says
it cannot control the whole screen there yet.
