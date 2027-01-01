/**
 * The X11 helper (computer-control design §13.2; CA-K04), as the program it is.
 *
 * Python 3 with ctypes over libX11, libXtst, libXRes and libXext (SHAPE;
 * libXtst's own dependency): no native module,
 * nothing compiled on install (the bridge rule, packages/adapter-uia/src/
 * bridge.ts). It imports only Python's standard library. It is run as
 * `<absolute python3> -I -c <this> <config>` and speaks JSON lines: one
 * request per line in, one answer per line out, heartbeats while it works.
 *
 * What it does, and where each rule of the design lives below:
 *
 * - The window table: `XQueryTree` on the root in stacking order, so
 *   override-redirect windows are in it; the application inside a reparenting
 *   window manager's frame found by ICCCM's `WM_STATE` — a frame being a
 *   top-level the window manager made (the client, or the process, of the
 *   window EWMH's `_NET_SUPPORTING_WM_CHECK` names); owners from
 *   `XResQueryClientIds` — the
 *   pid the X server knows, never `_NET_WM_PID` or `WM_CLASS`, which a client
 *   writes itself — then the process's executable and start from /proc. What
 *   the server cannot attribute has no owner. A window's box includes its
 *   border, which is its own (W3A-11). A shaped window (SHAPE) reports its
 *   bounding rectangles, or, when they cannot be read, is never revealed. And
 *   every viewable window inside a top-level that another client made — any
 *   client may make a child of any window — is reported with its box and its
 *   owner, for the mask to judge by its own application: a window's client is
 *   told by its resource base (the id's client bits, under the mask the X
 *   Resource extension's client list gives), as the server tells them.
 * - The guard (§12.4): every event is checked and injected inside one
 *   `XGrabServer`, so no other client changes the window tree between them.
 *   A pointer event is judged by every window the server will hand it to:
 *   from the root down to the deepest window under the point, as
 *   `XTranslateCoordinates` finds them — through borders, child windows and
 *   bounding and input shapes, as the server's own hit-test does — each by
 *   the client that made it, since an event is carried up from the deepest to
 *   its ancestors (W3A-11). A window manager's frame and decorations above the
 *   application's window are the manager's: a point on them is refused as the
 *   frame. A key event is judged by the focus window and the windows it is
 *   inside, and, when the pointer is inside the focus window, by the windows
 *   under the pointer there, which the server gives the key to first; when the
 *   focus is PointerRoot, by the windows under the pointer. Another client's
 *   active pointer or keyboard grab — tested by trying our own, which answers
 *   AlreadyGrabbed — is refused, because the event would go to whoever holds
 *   it and the server will not say who.
 * - Typing, keysym by keysym, with a spare keycode remapped for a character
 *   the layout lacks and restored after; a character no keycode can carry is
 *   refused before the first one is typed.
 * - The stop chord: `XGrabKey` of Ctrl+Alt+Shift+Escape with every
 *   combination of Caps Lock and Num Lock, registration reported. On it:
 *   abandon the batch, release, write the stop file, signal the other
 *   helpers — before anything else (§8).
 * - Never stuck: the pressed set is released when a batch ends, fails, is
 *   refused or cancelled, on `release`, on SIGUSR2, on a stop file, and when
 *   standard input closes (the owner is gone). It checks for all of them
 *   between events and at least every 10 ms during a wait or a hold, and
 *   beats every 250 ms — in a batch, and while it reads the window table — so
 *   its owner can tell slow from hung. It tells its
 *   owner each press before injecting it, so an owner that has to kill it
 *   knows what to have a replacement let go of: an X server keeps a dead
 *   client's XTEST presses while any other client is connected (W3A-29).
 * - Capture: `XGetImage` of the root under the grab, beside the table read
 *   under the same grab; 24- and 32-bit TrueColor only, anything else
 *   refused, never garbled.
 *
 * On X11 any program with access to the display can use XTEST itself,
 * without Yam. This keeps Yam from being the way in; it does not contain the
 * display.
 */
export const X11_HELPER = String.raw`
import ctypes, hashlib, json, os, re, select, signal, stat, sys, time, base64, unicodedata

CONFIG = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
STATE = CONFIG.get("state")
# Who the helper acts for — the agent's connection, its configuration, its paired record — so a stop naming any of them
# stops it (design §8); the broker names them all.
PRINCIPALS = CONFIG.get("principals") or ([CONFIG["principal"]] if CONFIG.get("principal") else [])
# The stop registry, as yam stop reads it: the chord stops every broker state it names, not only this helper's (design
# §8; W3B-69). Read by the helper itself, so the chord holds with every broker hung.
REGISTRY = CONFIG.get("registry")
LINGER = float(CONFIG.get("lingerMs", 0)) / 1000.0
MAX_EVENTS = 50
MAX_HOLD_MS = 10000

out = sys.stdout
def say(obj):
    try:
        out.write(json.dumps(obj, separators=(",", ":")) + "\n")
        out.flush()
    except (BrokenPipeError, OSError):
        pass  # the owner is gone; what matters now is letting go

def lib(name):
    try:
        return ctypes.CDLL(name)
    except OSError:
        return None

x11 = lib("libX11.so.6")
xtst = lib("libXtst.so.6")
xres = lib("libXRes.so.1")
xext = lib("libXext.so.6")
xrandr = lib("libXrandr.so.2")  # RandR 1.5 monitors: more than one on one screen (CA-D07); optional
if x11 is None:
    say({"hello": True, "ok": False, "error": "no-libx11", "message": "The X11 client library (libX11.so.6) is not on this computer."})
    sys.exit(2)

c_ulong, c_int, c_uint, c_char_p, c_void_p, POINTER, byref = ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_char_p, ctypes.c_void_p, ctypes.POINTER, ctypes.byref
Window = c_ulong
Atom = c_ulong
KeySym = c_ulong

def proto(f, res, *args):
    f.restype = res
    f.argtypes = list(args)
    return f

proto(x11.XOpenDisplay, c_void_p, c_char_p)
proto(x11.XCloseDisplay, c_int, c_void_p)
proto(x11.XDefaultRootWindow, Window, c_void_p)
proto(x11.XDisplayWidth, c_int, c_void_p, c_int)
proto(x11.XDisplayHeight, c_int, c_void_p, c_int)
proto(x11.XDefaultDepth, c_int, c_void_p, c_int)
proto(x11.XConnectionNumber, c_int, c_void_p)
proto(x11.XFlush, c_int, c_void_p)
proto(x11.XSync, c_int, c_void_p, c_int)
proto(x11.XPending, c_int, c_void_p)
proto(x11.XGrabServer, c_int, c_void_p)
proto(x11.XUngrabServer, c_int, c_void_p)
proto(x11.XQueryTree, c_int, c_void_p, Window, POINTER(Window), POINTER(Window), POINTER(POINTER(Window)), POINTER(c_uint))
proto(x11.XFree, c_int, c_void_p)
proto(x11.XInternAtom, Atom, c_void_p, c_char_p, c_int)
proto(x11.XGetWindowProperty, c_int, c_void_p, Window, Atom, ctypes.c_long, ctypes.c_long, c_int, Atom, POINTER(Atom), POINTER(c_int), POINTER(c_ulong), POINTER(c_ulong), POINTER(POINTER(ctypes.c_ubyte)))
proto(x11.XTranslateCoordinates, c_int, c_void_p, Window, Window, c_int, c_int, POINTER(c_int), POINTER(c_int), POINTER(Window))
proto(x11.XQueryPointer, c_int, c_void_p, Window, POINTER(Window), POINTER(Window), POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_uint))
proto(x11.XGetInputFocus, c_int, c_void_p, POINTER(Window), POINTER(c_int))
proto(x11.XGrabPointer, c_int, c_void_p, Window, c_int, c_uint, c_int, c_int, Window, c_ulong, c_ulong)
proto(x11.XUngrabPointer, c_int, c_void_p, c_ulong)
proto(x11.XGrabKeyboard, c_int, c_void_p, Window, c_int, c_int, c_int, c_ulong)
proto(x11.XUngrabKeyboard, c_int, c_void_p, c_ulong)
proto(x11.XGrabKey, c_int, c_void_p, c_int, c_uint, Window, c_int, c_int, c_int)
proto(x11.XUngrabKey, c_int, c_void_p, c_int, c_uint, Window)
proto(x11.XGrabButton, c_int, c_void_p, c_uint, c_uint, Window, c_int, c_uint, c_int, c_int, Window, c_ulong)
proto(x11.XUngrabButton, c_int, c_void_p, c_uint, c_uint, Window)
proto(x11.XkbKeycodeToKeysym, KeySym, c_void_p, ctypes.c_ubyte, c_int, c_int)
proto(x11.XKeysymToString, c_char_p, KeySym)
proto(x11.XStringToKeysym, KeySym, c_char_p)
proto(x11.XKeysymToKeycode, ctypes.c_ubyte, c_void_p, KeySym)
proto(x11.XDisplayKeycodes, c_int, c_void_p, POINTER(c_int), POINTER(c_int))
proto(x11.XGetKeyboardMapping, POINTER(KeySym), c_void_p, ctypes.c_ubyte, c_int, POINTER(c_int))
proto(x11.XChangeKeyboardMapping, c_int, c_void_p, c_int, c_int, POINTER(KeySym), c_int)
proto(x11.XConvertCase, None, KeySym, POINTER(KeySym), POINTER(KeySym))
proto(x11.XSelectInput, c_int, c_void_p, Window, ctypes.c_long)

class XWindowAttributes(ctypes.Structure):
    _fields_ = [("x", c_int), ("y", c_int), ("width", c_int), ("height", c_int), ("border_width", c_int), ("depth", c_int),
                ("visual", c_void_p), ("root", Window), ("class_", c_int), ("bit_gravity", c_int), ("win_gravity", c_int),
                ("backing_store", c_int), ("backing_planes", c_ulong), ("backing_pixel", c_ulong), ("save_under", c_int),
                ("colormap", c_ulong), ("map_installed", c_int), ("map_state", c_int), ("all_event_masks", ctypes.c_long),
                ("your_event_mask", ctypes.c_long), ("do_not_propagate_mask", ctypes.c_long), ("override_redirect", c_int), ("screen", c_void_p)]
proto(x11.XGetWindowAttributes, c_int, c_void_p, Window, POINTER(XWindowAttributes))

class XImage(ctypes.Structure):
    _fields_ = [("width", c_int), ("height", c_int), ("xoffset", c_int), ("format", c_int), ("data", c_void_p),
                ("byte_order", c_int), ("bitmap_unit", c_int), ("bitmap_bit_order", c_int), ("bitmap_pad", c_int),
                ("depth", c_int), ("bytes_per_line", c_int), ("bits_per_pixel", c_int),
                ("red_mask", c_ulong), ("green_mask", c_ulong), ("blue_mask", c_ulong)]
proto(x11.XGetImage, POINTER(XImage), c_void_p, Window, c_int, c_int, c_uint, c_uint, c_ulong, c_int)

class XKeyEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", Window),
                ("root", Window), ("subwindow", Window), ("time", c_ulong), ("x", c_int), ("y", c_int), ("x_root", c_int),
                ("y_root", c_int), ("state", c_uint), ("keycode", c_uint), ("same_screen", c_int)]
class XEvent(ctypes.Union):
    _fields_ = [("type", c_int), ("xkey", XKeyEvent), ("pad", ctypes.c_long * 24)]
proto(x11.XNextEvent, c_int, c_void_p, POINTER(XEvent))

class XErrorEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("display", c_void_p), ("resourceid", c_ulong), ("serial", c_ulong),
                ("error_code", ctypes.c_ubyte), ("request_code", ctypes.c_ubyte), ("minor_code", ctypes.c_ubyte)]
ERRORS = []
ERROR_HANDLER = ctypes.CFUNCTYPE(c_int, c_void_p, POINTER(XErrorEvent))(lambda d, e: ERRORS.append(e.contents.error_code) or 0)
proto(x11.XSetErrorHandler, c_void_p, c_void_p)
x11.XSetErrorHandler(ctypes.cast(ERROR_HANDLER, c_void_p))
IO_HANDLER = ctypes.CFUNCTYPE(c_int, c_void_p)(lambda d: os._exit(3))
proto(x11.XSetIOErrorHandler, c_void_p, c_void_p)
x11.XSetIOErrorHandler(ctypes.cast(IO_HANDLER, c_void_p))

display_name = CONFIG.get("display") or os.environ.get("DISPLAY")
dpy = x11.XOpenDisplay(display_name.encode() if display_name else None)
if not dpy:
    say({"hello": True, "ok": False, "error": "no-display", "message": "There is no X display to reach (DISPLAY is " + (display_name if display_name else "not set") + ")."})
    sys.exit(2)
root = x11.XDefaultRootWindow(dpy)

def still_running(pid, start):
    """Whether the helper a note names still runs: that pid, with that start, and not ended. A helper that has ended
    and that its owner has not reaped yet — a broker whose own loop is blocked, after yam stop ended its stopped helper
    — is a zombie with the same pid and start, and its X connection is already closed: what it noted is let go of here,
    as for any helper that is gone (W3A-31; the wave 3b verification)."""
    try:
        with open("/proc/%d/stat" % pid, "rb") as f:
            text = f.read().decode("utf-8", "replace")
        fields = text[text.rindex(")") + 2:].split()
        return fields[0] not in ("Z", "X") and fields[19] == start
    except (OSError, ValueError, IndexError):
        return False

def release_noted():
    """What a helper noted pressed and left down when it died with its owner (W3A-30), on this display: let go of here,
    as any client of the server may, and the note removed. A note whose helper still runs is its owner's to deal with."""
    if not CONFIG.get("state"):
        return []
    folder = os.path.join(CONFIG["state"], "x11-pressed")
    try:
        names = os.listdir(folder)
    except OSError:
        return []
    released = []
    for one in names:
        if not one.endswith(".json"):
            continue
        path = os.path.join(folder, one)
        try:
            if not stat.S_ISREG(os.lstat(path).st_mode):
                continue  # not a note any helper wrote: never opened (W2U-38)
            with open(path) as f:
                left = json.load(f)
        except (OSError, ValueError):
            continue
        pid = left.get("pid") if isinstance(left, dict) else None
        if not isinstance(pid, int) or pid == os.getpid():
            continue
        if pid > 0 and still_running(pid, left.get("start")):
            continue
        if left.get("display") != display_name:
            continue
        origins = dict((str(one.get("button")), one.get("origin")) for one in (left.get("drags") or []) if isinstance(one, dict))
        # In the order each went down, as a stopped drag lets go (W3B-68): the last pressed first let a button pressed on
        # the drop zone go there while the first's drag was under way, a drop.
        for b in left.get("buttons") or []:
            back_to(origins.get(str(b)))
            xtst.XTestFakeButtonEvent(dpy, int(b), 0, 0)
        for kc in reversed(left.get("keys") or []):
            xtst.XTestFakeKeyEvent(dpy, int(kc), 0, 0)
        x11.XSync(dpy, 0)
        try:
            os.unlink(path)
        except OSError:
            pass
        released.append({"pid": pid, "keys": left.get("keys") or [], "buttons": left.get("buttons") or [], "names": left.get("names") or []})
    return released

if xtst is not None:
    proto(xtst.XTestFakeButtonEvent, c_int, c_void_p, c_uint, c_int, c_ulong)
    proto(xtst.XTestFakeKeyEvent, c_int, c_void_p, c_uint, c_int, c_ulong)
    proto(xtst.XTestFakeMotionEvent, c_int, c_void_p, c_int, c_int, c_int, c_ulong)

def back_to(origin):
    """Where a button that was dragged went down, before it is let go of there by whoever lets go for a helper that is
    gone: let go where the pointer had got to, a hung helper's drag dropped onto the window under it (W3B-68's
    residual; CA-K11, whose held button waits between calls with the pointer anywhere)."""
    if not (isinstance(origin, (list, tuple)) and len(origin) == 2 and all(isinstance(v, int) for v in origin)):
        return
    xtst.XTestFakeMotionEvent(dpy, -1, origin[0], origin[1], 0)
    x11.XSync(dpy, 0)

if CONFIG.get("releaseOnly") is not None and xtst is not None:
    # A replacement, started only to let go of what a hung or dead helper held (design §8).
    held = CONFIG["releaseOnly"]
    origins = held.get("origins") or {}
    # In the order each went down, as a stopped drag lets go (W3B-68): the last pressed first let a button pressed on the
    # drop zone go there while the first's drag was under way, and Chromium dropped (found by wave 4's verification).
    for b in held.get("buttons") or []:
        back_to(origins.get(str(b)))
        xtst.XTestFakeButtonEvent(dpy, int(b), 0, 0)
    for kc in reversed(held.get("keys") or []):
        xtst.XTestFakeKeyEvent(dpy, int(kc), 0, 0)
    x11.XSync(dpy, 0)
    if CONFIG.get("note"):
        try:
            os.unlink(CONFIG["note"])  # the dead helper's own note of the same presses, now let go of (W3A-30)
        except OSError:
            pass
    say({"hello": True, "ok": True, "releasedOnly": held})
    sys.exit(0)

if CONFIG.get("releaseLeft") and xtst is not None:
    # Started only to let go of what helpers that died with their owner noted pressed (W3A-30): by the broker as it
    # starts, and by yam stop.
    say({"hello": True, "ok": True, "releasedLeft": release_noted()})
    sys.exit(0)

have_xtest = False
xtest_version = None
if xtst is not None:
    proto(xtst.XTestQueryExtension, c_int, c_void_p, POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_int))
    a, b, maj, mnr = c_int(), c_int(), c_int(), c_int()
    if xtst.XTestQueryExtension(dpy, byref(a), byref(b), byref(maj), byref(mnr)):
        have_xtest = True
        xtest_version = "%d.%d" % (maj.value, mnr.value)
        proto(xtst.XTestFakeMotionEvent, c_int, c_void_p, c_int, c_int, c_int, c_ulong)
        proto(xtst.XTestFakeButtonEvent, c_int, c_void_p, c_uint, c_int, c_ulong)
        proto(xtst.XTestFakeKeyEvent, c_int, c_void_p, c_uint, c_int, c_ulong)

class XResClientIdSpec(ctypes.Structure):
    _fields_ = [("client", c_ulong), ("mask", c_uint)]
class XResClientIdValue(ctypes.Structure):
    _fields_ = [("spec", XResClientIdSpec), ("length", ctypes.c_long), ("value", c_void_p)]
class XResClient(ctypes.Structure):
    _fields_ = [("resource_base", c_ulong), ("resource_mask", c_ulong)]
proto(x11.XQueryExtension, c_int, c_void_p, c_char_p, POINTER(c_int), POINTER(c_int), POINTER(c_int))
_o, _e, _r = c_int(), c_int(), c_int()
server_xres = bool(x11.XQueryExtension(dpy, b"X-Resource", byref(_o), byref(_e), byref(_r)))
# Whether the server has XTEST, read through libX11: a server that has it, where libXtst is not installed, needs the library,
# not another server (W5-64).
server_xtest = bool(x11.XQueryExtension(dpy, b"XTEST", byref(_o), byref(_e), byref(_r)))
NO_XTEST = ("The XTEST client library (libXtst.so.6) is not installed, so Yam cannot point or type here. Install it from your "
            "system's packages: on Debian and Ubuntu it is libxtst6. Nothing was sent." if xtst is None and server_xtest
            else "This X server has no XTEST extension, so Yam cannot point or type here. Nothing was sent.")
have_xres = False
RESOURCE_MASK = None  # the bits of an id that its client chose; the rest say which client it is
if xres is not None and server_xres:
    proto(xres.XResQueryVersion, c_int, c_void_p, POINTER(c_int), POINTER(c_int))
    proto(xres.XResQueryClientIds, c_int, c_void_p, ctypes.c_long, POINTER(XResClientIdSpec), POINTER(ctypes.c_long), POINTER(POINTER(XResClientIdValue)))
    proto(xres.XResClientIdsDestroy, None, ctypes.c_long, POINTER(XResClientIdValue))
    proto(xres.XResGetClientPid, c_int, POINTER(XResClientIdValue))
    proto(xres.XResQueryClients, c_int, c_void_p, POINTER(c_int), POINTER(POINTER(XResClient)))
    vmaj, vmin = c_int(), c_int()
    if xres.XResQueryVersion(dpy, byref(vmaj), byref(vmin)) and (vmaj.value, vmin.value) >= (1, 2):
        have_xres = True
        _n, _clients = c_int(), POINTER(XResClient)()
        if xres.XResQueryClients(dpy, byref(_n), byref(_clients)) and _n.value > 0:
            RESOURCE_MASK = _clients[0].resource_mask
        if _clients:
            x11.XFree(_clients)

class XRRMonitorInfo(ctypes.Structure):
    _fields_ = [("name", Atom), ("primary", c_int), ("automatic", c_int), ("noutput", c_int), ("x", c_int), ("y", c_int),
                ("width", c_int), ("height", c_int), ("mwidth", c_int), ("mheight", c_int), ("outputs", c_void_p)]
server_randr = bool(x11.XQueryExtension(dpy, b"RANDR", byref(_o), byref(_e), byref(_r)))
have_monitors = False
if xrandr is not None and server_randr and hasattr(xrandr, "XRRGetMonitors"):
    proto(xrandr.XRRGetMonitors, POINTER(XRRMonitorInfo), c_void_p, Window, c_int, POINTER(c_int))
    proto(xrandr.XRRFreeMonitors, None, POINTER(XRRMonitorInfo))
    proto(x11.XGetAtomName, c_void_p, c_void_p, Atom)
    have_monitors = True

class XRectangle(ctypes.Structure):
    _fields_ = [("x", ctypes.c_short), ("y", ctypes.c_short), ("width", ctypes.c_ushort), ("height", ctypes.c_ushort)]
server_shape = bool(x11.XQueryExtension(dpy, b"SHAPE", byref(_o), byref(_e), byref(_r)))
have_shape = False
if xext is not None and server_shape:
    proto(xext.XShapeQueryExtension, c_int, c_void_p, POINTER(c_int), POINTER(c_int))
    proto(xext.XShapeQueryExtents, c_int, c_void_p, Window, POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_uint), POINTER(c_uint),
          POINTER(c_int), POINTER(c_int), POINTER(c_int), POINTER(c_uint), POINTER(c_uint))
    proto(xext.XShapeGetRectangles, POINTER(XRectangle), c_void_p, Window, c_int, POINTER(c_int), POINTER(c_int))
    _sev, _ser = c_int(), c_int()
    have_shape = bool(xext.XShapeQueryExtension(dpy, byref(_sev), byref(_ser)))

# ── a table's requests sent together (W3A-90) ─────────────────────────────
# Xlib waits for each reply before it sends the next request, and a table is several requests a window: 3,500 windows,
# or 50 under openbox (3,900 of the server's windows), took 0.5 to 2 s in round trips. XCB sends a batch and then reads
# the replies. It runs on Xlib's own connection, so a capture's grab holds for it too; without the XCB libraries each
# request is asked on its own, as before.
xcb = lib("libxcb.so.1")
x11xcb = lib("libX11-xcb.so.1")
xcbshape = lib("libxcb-shape.so.0")
u8, u16, u32, i16 = ctypes.c_uint8, ctypes.c_uint16, ctypes.c_uint32, ctypes.c_int16
class Cookie(ctypes.Structure):
    _fields_ = [("sequence", c_uint)]
class TreeReply(ctypes.Structure):
    _fields_ = [("response_type", u8), ("pad0", u8), ("sequence", u16), ("length", u32), ("root", u32), ("parent", u32),
                ("children_len", u16), ("pad1", u8 * 14)]
class AttrsReply(ctypes.Structure):
    _fields_ = [("response_type", u8), ("backing_store", u8), ("sequence", u16), ("length", u32), ("visual", u32), ("class_", u16),
                ("bit_gravity", u8), ("win_gravity", u8), ("backing_planes", u32), ("backing_pixel", u32), ("save_under", u8),
                ("map_is_installed", u8), ("map_state", u8), ("override_redirect", u8), ("colormap", u32), ("all_event_masks", u32),
                ("your_event_mask", u32), ("do_not_propagate_mask", u16), ("pad0", u8 * 2)]
class GeometryReply(ctypes.Structure):
    _fields_ = [("response_type", u8), ("depth", u8), ("sequence", u16), ("length", u32), ("root", u32), ("x", i16), ("y", i16),
                ("width", u16), ("height", u16), ("border_width", u16), ("pad0", u8 * 2)]
class PropertyReply(ctypes.Structure):
    _fields_ = [("response_type", u8), ("format", u8), ("sequence", u16), ("length", u32), ("type", u32), ("bytes_after", u32),
                ("value_len", u32), ("pad0", u8 * 12)]
class TranslateReply(ctypes.Structure):
    _fields_ = [("response_type", u8), ("same_screen", u8), ("sequence", u16), ("length", u32), ("child", u32), ("dst_x", i16), ("dst_y", i16)]
class ExtentsReply(ctypes.Structure):
    _fields_ = [("response_type", u8), ("pad0", u8), ("sequence", u16), ("length", u32), ("bounding_shaped", u8), ("clip_shaped", u8),
                ("pad1", u8 * 2), ("bx", i16), ("by", i16), ("bw", u16), ("bh", u16), ("cx", i16), ("cy", i16), ("cw", u16), ("ch", u16)]
class RectanglesReply(ctypes.Structure):
    _fields_ = [("response_type", u8), ("ordering", u8), ("sequence", u16), ("length", u32), ("rectangles_len", u32), ("pad0", u8 * 20)]
XCB = None
if xcb is not None and x11xcb is not None and os.environ.get("YAM_X11_ONE_BY_ONE") != "1":
    try:
        libc = ctypes.CDLL(None)
        proto(libc.free, None, c_void_p)
        proto(x11xcb.XGetXCBConnection, c_void_p, c_void_p)
        for _name, _args in (("query_tree", [u32]), ("get_window_attributes", [u32]), ("get_geometry", [u32]),
                             ("get_property", [u8, u32, u32, u32, u32, u32]), ("translate_coordinates", [u32, u32, i16, i16])):
            proto(getattr(xcb, "xcb_" + _name), Cookie, c_void_p, *_args)
        for _name, _reply in (("query_tree", TreeReply), ("get_window_attributes", AttrsReply), ("get_geometry", GeometryReply),
                              ("get_property", PropertyReply), ("translate_coordinates", TranslateReply)):
            proto(getattr(xcb, "xcb_%s_reply" % _name), POINTER(_reply), c_void_p, Cookie, POINTER(c_void_p))
        proto(xcb.xcb_query_tree_children, POINTER(u32), POINTER(TreeReply))
        proto(xcb.xcb_get_property_value, c_void_p, POINTER(PropertyReply))
        if xcbshape is not None:
            proto(xcbshape.xcb_shape_query_extents, Cookie, c_void_p, u32)
            proto(xcbshape.xcb_shape_query_extents_reply, POINTER(ExtentsReply), c_void_p, Cookie, POINTER(c_void_p))
            proto(xcbshape.xcb_shape_get_rectangles, Cookie, c_void_p, u32, u8)
            proto(xcbshape.xcb_shape_get_rectangles_reply, POINTER(RectanglesReply), c_void_p, Cookie, POINTER(c_void_p))
            proto(xcbshape.xcb_shape_get_rectangles_rectangles, POINTER(XRectangle), POINTER(RectanglesReply))
        XCB = x11xcb.XGetXCBConnection(dpy) or None
    except (AttributeError, OSError):
        XCB = None

def pipelined(send, read, items):
    """Each item's request sent, then every reply read in turn: a pointer to it, or None where the server answered with an
    error (a window gone). The caller frees them (free_all) once it has read them."""
    x11.XFlush(dpy)
    cookies = [send(item) for item in items]
    replies = []
    for cookie in cookies:
        error = c_void_p()
        reply = read(XCB, cookie, byref(error))
        if error.value:
            libc.free(error)
        replies.append(reply if reply else None)
    return replies

def free_all(replies):
    for reply in replies:
        if reply:
            libc.free(ctypes.cast(reply, c_void_p))

class Attrs:
    """A window's attributes and geometry, as Xlib's XWindowAttributes gives the walk them."""
    __slots__ = ("x", "y", "width", "height", "border_width", "depth", "class_", "map_state", "override_redirect")

def many_children(windows):
    """children() of each window: its children bottom first and its parent, or ([], 0)."""
    if XCB is None:
        return [children(window) for window in windows]
    replies = pipelined(lambda w: xcb.xcb_query_tree(XCB, w), xcb.xcb_query_tree_reply, windows)
    try:
        out = []
        for reply in replies:
            if reply is None:
                out.append(([], 0))
                continue
            n = reply.contents.children_len
            kids = xcb.xcb_query_tree_children(reply)
            out.append(([kids[i] for i in range(n)], reply.contents.parent))
        return out
    finally:
        free_all(replies)

def many_attributes(windows):
    """attributes() of each window, or None where it is gone."""
    if XCB is None:
        return [attributes(window) for window in windows]
    both = pipelined(lambda w: xcb.xcb_get_window_attributes(XCB, w), xcb.xcb_get_window_attributes_reply, windows)
    sizes = pipelined(lambda w: xcb.xcb_get_geometry(XCB, w), xcb.xcb_get_geometry_reply, windows)
    try:
        out = []
        for a, g in zip(both, sizes):
            if a is None or g is None:
                out.append(None)
                continue
            one, a, g = Attrs(), a.contents, g.contents
            one.x, one.y, one.width, one.height, one.border_width, one.depth = g.x, g.y, g.width, g.height, g.border_width, g.depth
            one.class_, one.map_state, one.override_redirect = a.class_, a.map_state, a.override_redirect
            out.append(one)
        return out
    finally:
        free_all(both)
        free_all(sizes)

def many_props(asks):
    """prop() for each (window, atom, kind, length)."""
    if XCB is None:
        return [prop(window, name_atom, kind, length) for window, name_atom, kind, length in asks]
    replies = pipelined(lambda ask: xcb.xcb_get_property(XCB, 0, ask[0], ask[1], ask[2], 0, ask[3]), xcb.xcb_get_property_reply, asks)
    try:
        out = []
        for reply in replies:
            # As Xlib's: nothing for no such property; an empty value for one of another type than asked.
            if reply is None or reply.contents.type == 0:
                out.append(None)
                continue
            fmt, n = reply.contents.format, reply.contents.value_len
            data = xcb.xcb_get_property_value(reply)
            if fmt == 32:
                values = ctypes.cast(data, POINTER(u32))
                out.append([values[i] for i in range(n)])
            elif fmt == 8:
                out.append(ctypes.string_at(data, n) if n else b"")
            else:
                out.append(None)
        return out
    finally:
        free_all(replies)

def many_absolute(windows):
    """absolute() of each window: its inside corner on the root, (0, 0) where it is gone, as Xlib leaves it."""
    if XCB is None:
        return [absolute(window) for window in windows]
    replies = pipelined(lambda w: xcb.xcb_translate_coordinates(XCB, w, root, 0, 0), xcb.xcb_translate_coordinates_reply, windows)
    try:
        return [(r.contents.dst_x, r.contents.dst_y) if r is not None else (0, 0) for r in replies]
    finally:
        free_all(replies)

def many_shapes(asks):
    """bounding_shape() of each (window, ox, oy)."""
    if XCB is None or xcbshape is None or not server_shape:
        return [bounding_shape(window, ox, oy) for window, ox, oy in asks]
    extents = pipelined(lambda ask: xcbshape.xcb_shape_query_extents(XCB, ask[0]), xcbshape.xcb_shape_query_extents_reply, asks)
    # Each reply's flag is copied out before the replies are freed: glibc's free writes its tcache key over the byte
    # bounding_shaped is read from, so a read after free_all saw a shaped window as a plain one, whenever that key's low
    # byte was 0 (a helper in 256), and the frame showed what lay under the window's hole.
    try:
        flags = [None if e is None else bool(e.contents.bounding_shaped) for e in extents]
    finally:
        free_all(extents)
    shaped = [ask for ask, flag in zip(asks, flags) if flag]
    rects = pipelined(lambda ask: xcbshape.xcb_shape_get_rectangles(XCB, ask[0], 0), xcbshape.xcb_shape_get_rectangles_reply, shaped)  # ShapeBounding
    try:
        parts = {}
        for (window, ox, oy), reply in zip(shaped, rects):
            if reply is None:
                parts[window] = False
                continue
            n, r = reply.contents.rectangles_len, xcbshape.xcb_shape_get_rectangles_rectangles(reply)
            parts[window] = [{"x": ox + r[i].x, "y": oy + r[i].y, "width": r[i].width, "height": r[i].height} for i in range(n)]
        return [False if flag is None else parts.get(window) if flag else None for (window, _ox, _oy), flag in zip(asks, flags)]
    finally:
        free_all(rects)

def many_input_shapes(asks):
    """input_shape() of each (window, ox, oy)."""
    if XCB is None or xcbshape is None or not server_shape or not have_shape:
        return [input_shape(window, ox, oy) for window, ox, oy in asks]
    rects = pipelined(lambda ask: xcbshape.xcb_shape_get_rectangles(XCB, ask[0], 2), xcbshape.xcb_shape_get_rectangles_reply, asks)  # ShapeInput
    try:
        out = []
        for (window, ox, oy), reply in zip(asks, rects):
            if reply is None:
                out.append(None)
                continue
            n, r = reply.contents.rectangles_len, xcbshape.xcb_shape_get_rectangles_rectangles(reply)
            out.append([{"x": ox + r[i].x, "y": oy + r[i].y, "width": r[i].width, "height": r[i].height} for i in range(n)])
        return out
    finally:
        free_all(rects)

def atom(name):
    return x11.XInternAtom(dpy, name.encode(), 0)
A_WM_STATE = atom("WM_STATE")
A_TRANSIENT = atom("WM_TRANSIENT_FOR")
A_WINDOW_TYPE = atom("_NET_WM_WINDOW_TYPE")
A_TYPE_DESKTOP = atom("_NET_WM_WINDOW_TYPE_DESKTOP")
A_OPACITY = atom("_NET_WM_WINDOW_OPACITY")
A_OPAQUE_REGION = atom("_NET_WM_OPAQUE_REGION")
A_NET_NAME = atom("_NET_WM_NAME")
A_UTF8 = atom("UTF8_STRING")
A_WM_NAME = atom("WM_NAME")
A_SUPPORTING = atom("_NET_SUPPORTING_WM_CHECK")
AnyPropertyType = 0

def prop(window, name_atom, kind=AnyPropertyType, length=1024):
    actual, fmt, nitems, after, data = Atom(), c_int(), c_ulong(), c_ulong(), POINTER(ctypes.c_ubyte)()
    ERRORS.clear()
    status = x11.XGetWindowProperty(dpy, window, name_atom, 0, length, 0, kind, byref(actual), byref(fmt), byref(nitems), byref(after), byref(data))
    if status != 0 or actual.value == 0 or not data:
        if data:
            x11.XFree(data)
        return None
    try:
        if fmt.value == 32:
            # Xlib hands 32-bit items back as C longs, sign-extended on a 64-bit machine: 0x80000000 came back
            # as 0xFFFFFFFF80000000, and a half-transparent window read as opaque. Each item is 32 bits.
            values = ctypes.cast(data, POINTER(c_ulong))
            return [values[i] & 0xFFFFFFFF for i in range(nitems.value)]
        if fmt.value == 8:
            return bytes(ctypes.cast(data, POINTER(ctypes.c_ubyte * nitems.value)).contents)
        return None
    finally:
        x11.XFree(data)

def children(window):
    r, p, kids, n = Window(), Window(), POINTER(Window)(), c_uint()
    ERRORS.clear()
    if not x11.XQueryTree(dpy, window, byref(r), byref(p), byref(kids), byref(n)):
        return [], 0
    try:
        return [kids[i] for i in range(n.value)], p.value
    finally:
        if kids:
            x11.XFree(kids)

def attributes(window):
    attrs = XWindowAttributes()
    ERRORS.clear()
    if not x11.XGetWindowAttributes(dpy, window, byref(attrs)):
        return None
    return attrs

def absolute(window):
    x, y, child = c_int(), c_int(), Window()
    x11.XTranslateCoordinates(dpy, window, root, 0, 0, byref(x), byref(y), byref(child))
    return x.value, y.value

def client_of(window, depth=0):
    # ICCCM: the application's window is the one carrying WM_STATE, set by a window manager.
    if prop(window, A_WM_STATE) is not None:
        return window
    if depth > 3:
        return None
    for kid in children(window)[0]:
        found = client_of(kid, depth + 1)
        if found is not None:
            return found
    return None

def pid_of(window):
    if not have_xres:
        return None
    spec = XResClientIdSpec(window, 2)  # XRES_CLIENT_ID_PID_MASK
    count, values = ctypes.c_long(), POINTER(XResClientIdValue)()
    ERRORS.clear()
    if xres.XResQueryClientIds(dpy, 1, byref(spec), byref(count), byref(values)) != 0:
        return None
    try:
        for i in range(count.value):
            pid = xres.XResGetClientPid(byref(values[i]))
            if pid > 0:
                return pid
        return None
    finally:
        xres.XResClientIdsDestroy(count, values)

def process_start(pid):
    try:
        with open("/proc/%d/stat" % pid, "rb") as f:
            text = f.read().decode("utf-8", "replace")
        return text[text.rindex(")") + 2:].split()[19]
    except (OSError, ValueError, IndexError):
        return None

FINGERPRINTS = {}
SPAN = 1 << 20

def fingerprint(pid):
    """The executable's fingerprint, by contents (W3A-10): the SHA-256 of its size and its first and last mebibyte, as
    executableFingerprint in @svatah/yam-surface computes it. Read through /proc/<pid>/exe, so it is the file the process
    runs, wherever it lies; kept per file, so each executable is read once."""
    try:
        fd = os.open("/proc/%d/exe" % pid, os.O_RDONLY)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        key = (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns)
        if key in FINGERPRINTS:
            return FINGERPRINTS[key]
        h = hashlib.sha256(("yam-executable-v1\n%d\n" % st.st_size).encode())
        h.update(os.pread(fd, min(SPAN, st.st_size), 0))
        if st.st_size > SPAN:
            begin = max(SPAN, st.st_size - SPAN)
            h.update(os.pread(fd, st.st_size - begin, begin))
        value = h.hexdigest()[:32]
        if len(FINGERPRINTS) > 512:
            FINGERPRINTS.clear()
        FINGERPRINTS[key] = value
        return value
    except OSError:
        return None
    finally:
        os.close(fd)

def ancestry_of(pid):
    """Every process a process descends from, as pid@start, itself first: what the app and the broker started is
    theirs (CA-K05). Read from /proc, never from what a process says of itself."""
    chain = []
    while isinstance(pid, int) and pid > 0 and len(chain) < 64:
        try:
            with open("/proc/%d/stat" % pid, "rb") as f:
                text = f.read().decode("utf-8", "replace")
            rest = text[text.rindex(")") + 2:].split()
            chain.append("%d@%s" % (pid, rest[19]))
            pid = int(rest[1])
        except (OSError, ValueError, IndexError):
            break
    return chain

# The programs known by the script an interpreter runs (YB-35), as the contract's LINUX_APPLICATIONS rows with a script
# say them: the interpreters, by executable file name or process name; the end of the script's absolute path; the name a
# scope names it by. GNOME's desktop is gjs running the Desktop Icons extension; every other gjs stays what gjs is.
LINUX_SCRIPT_NAMES = [(("gjs", "gjs-console"), "/gnome-shell/extensions/ding@rastersoft.com/app/ding.js", "desktop icons")]
SCRIPT_INTERPRETERS = set(one for row in LINUX_SCRIPT_NAMES for one in row[0])
# gjs's options that take the next argument as theirs, and the one that runs a command instead of a script.
GJS_VALUED = ("-I", "--include-path", "--coverage-prefix", "--coverage-output")
GJS_COMMAND = ("-c", "--command")

def script_of(pid):
    """The script an interpreter runs (YB-35): its first argument that is not an option or an option's value, made
    absolute against the process's own folder, as /proc/<pid>/cmdline says. None for a command or no script."""
    try:
        with open("/proc/%d/cmdline" % pid, "rb") as f:
            raw = f.read(16384)
    except OSError:
        return None
    args = [one.decode("utf-8", "replace") for one in raw.split(b"\0")]
    skip = False
    for arg in args[1:]:
        if skip:
            skip = False
            continue
        if arg in GJS_COMMAND:
            return None
        if arg in GJS_VALUED:
            skip = True
            continue
        if arg.startswith("-") or arg == "":
            continue
        if not arg.startswith("/"):
            try:
                arg = os.path.join(os.readlink("/proc/%d/cwd" % pid), arg)
            except OSError:
                return None
        return os.path.normpath(arg)
    return None

def script_name(owner):
    """The name the script a process runs gives it, lower case, or None (YB-35): the contract's linuxScriptName."""
    script = owner.get("script")
    if not script or not script.startswith("/"):
        return None
    runs = (os.path.basename(owner.get("executable") or "").lower(), (owner.get("name") or "").lower())
    for interpreters, ends, name in LINUX_SCRIPT_NAMES:
        if script.endswith(ends) and any(one in interpreters for one in runs if one):
            return name
    return None

def identity(pid):
    if pid is None:
        return None
    one = {"pid": pid}
    try:
        one["executable"] = os.readlink("/proc/%d/exe" % pid)
    except OSError:
        pass
    start = process_start(pid)
    if start is not None:
        one["start"] = start
    try:
        with open("/proc/%d/comm" % pid) as f:
            one["name"] = f.read().strip()
    except OSError:
        pass
    if os.path.basename(one.get("executable") or "").lower() in SCRIPT_INTERPRETERS or (one.get("name") or "").lower() in SCRIPT_INTERPRETERS:
        script = script_of(pid)
        if script is not None:
            one["script"] = script
    print_ = fingerprint(pid)
    if print_ is not None:
        one["fingerprint"] = print_
    chain = ancestry_of(pid)
    if chain:
        one["ancestors"] = chain
    return one

def opaque(window, attrs, asked=None):
    if attrs.depth == 32:
        return False
    value = (asked or ONE_BY_ONE).prop(window, A_OPACITY)
    return not (value and value[0] < 0xFFFFFFFF)

def opaque_parts(top, attrs, client, cattrs, box, asked=None):
    """Where a window that may blend is drawn opaque, in root coordinates and clipped to its box; None when it says
    nothing (W3A-93). Under a compositor GTK's windows are depth 32, for their shadows and round corners, and say where
    their body is opaque by _NET_WM_OPAQUE_REGION (EWMH); in a frame, the application's own window counts as well when
    it is not depth 32 and asks for no opacity. A window with _NET_WM_WINDOW_OPACITY below full says nothing here. On
    X11 any client may read every pixel of the screen, so believing what a window says of itself shows the agent
    nothing another program could not already read."""
    ask = asked or ONE_BY_ONE
    windows = [(top, attrs, attrs.x + attrs.border_width, attrs.y + attrs.border_width)]
    if client != top:
        inner = outer(client, cattrs, ask)
        windows.append((client, cattrs, inner["x"] + cattrs.border_width, inner["y"] + cattrs.border_width))
    parts = []
    for window, wattrs, ox, oy in windows:
        level = ask.prop(window, A_OPACITY)
        if level and level[0] < 0xFFFFFFFF:
            return None
        if window == client and client != top and wattrs.depth != 32:
            parts.append({"x": ox, "y": oy, "width": wattrs.width, "height": wattrs.height})
            continue
        region = ask.prop(window, A_OPAQUE_REGION)
        if isinstance(region, list):
            for i in range(0, len(region) - 3, 4):
                x, y, w, h = [v - 0x100000000 if v >= 0x80000000 else v for v in region[i:i + 4]]
                if w > 0 and h > 0:
                    parts.append({"x": ox + x, "y": oy + y, "width": w, "height": h})
    kept = [part for part in (clip(one, box) for one in parts) if part is not None]
    return kept or None

def title(window, asked=None):
    ask = asked or ONE_BY_ONE
    raw = ask.prop(window, A_NET_NAME, A_UTF8) or ask.prop(window, A_WM_NAME)
    if isinstance(raw, bytes):
        return raw.decode("utf-8", "replace")
    return None

def hexid(window):
    return "0x%x" % window

def base_of(window):
    # The client that made a window, as the server tells clients apart: the id's client bits, its resource base.
    # Without the mask, the window itself, which matches nothing but itself, so every other window counts as another's.
    return window & ~RESOURCE_MASK if RESOURCE_MASK else window

class Owners:
    """Each window's owner by the client that made it, asked of the server once per client in one table or one check."""
    def __init__(self):
        self.known = {}
    def of(self, window):
        key = base_of(window)
        if key not in self.known:
            self.known[key] = identity(pid_of(window))
        return self.known[key]

def wm_client(owners):
    """The window manager, as the window EWMH's _NET_SUPPORTING_WM_CHECK names on the root, which must name itself: its
    client's resource base and its process. None without one."""
    named = prop(root, A_SUPPORTING)
    if not named:
        return None
    again = prop(named[0], A_SUPPORTING)
    if not again or again[0] != named[0]:
        return None
    return {"base": base_of(named[0]), "owner": owners.of(named[0])}

def by_wm(window, wm, owners):
    # Made by the window manager: its client, or another connection of its process (by pid and start, as the server says),
    # or a process the manager started itself, on a window that is no application's (no WM_STATE): GNOME's mutter 44 and
    # later has its frames made and drawn by mutter-x11-frames, its own child, so every framed window was read as that
    # program's and masked and refused whole (W5-81). An application the shell launched is its child too, but its windows
    # carry WM_STATE; its menus do not, and a frame with no application's window in it is judged as itself, as before.
    if wm is None:
        return False
    if base_of(window) == wm["base"]:
        return True
    mine, theirs = owners.of(window), wm["owner"]
    if mine is None or theirs is None:
        return False
    if mine["pid"] == theirs["pid"] and mine.get("start") == theirs.get("start"):
        return True
    chain = mine.get("ancestors") or []
    return len(chain) > 1 and chain[1] == "%d@%s" % (theirs["pid"], theirs.get("start")) and prop(window, A_WM_STATE) is None

def walk(top, wm, visible, owners, asked=None):
    """One walk of a top-level's windows (W3A-11): the application's window, and the viewable windows inside the top-level
    that a client made other than the one whose part they are in, outermost first, with their attributes. In a window
    manager's frame — a top-level the manager made — the application's window is the one of another client
    carrying WM_STATE (ICCCM); the rest of the frame is the manager's, and everything inside the application's window the
    application's. Any client may make a child of any window: one another client made is walked in turn, against its own
    client, so a third's inside it is found too. WM_STATE is read only on a window another client made, so a frame's own
    windows cost one request each. For a window not on the screen, only the application's window is looked for."""
    ask = asked or ONE_BY_ONE
    client = None if by_wm(top, wm, owners) else top
    if client is not None and not visible:
        return client, []
    foreign = []
    pending = [(top, base_of(top))]
    while pending:
        beat()  # a frame is dozens of windows, and each a request: slow while the window manager is busy, not hung
        window, home = pending.pop()
        for kid in ask.children(window)[0]:
            if base_of(kid) == home:
                pending.append((kid, home))
            elif client is None and ask.prop(kid, A_WM_STATE) is not None:
                client = kid
                if not visible:
                    return client, foreign
                pending.append((kid, base_of(kid)))
            elif visible:
                attrs = ask.attributes(kid)
                if attrs is None or attrs.map_state != 2 or attrs.class_ == 2:
                    continue  # not on the screen; or InputOnly, which has no pixels and only InputOnly children
                foreign.append((kid, attrs))
                pending.append((kid, base_of(kid)))
    return (client or top), foreign

def outer(window, attrs, asked=None):
    """A window's box on the screen, its border included: the border is the window's own, drawn and hit as part of it."""
    x, y = (asked or ONE_BY_ONE).absolute(window)  # its inside corner
    bw = attrs.border_width
    return {"x": x - bw, "y": y - bw, "width": attrs.width + 2 * bw, "height": attrs.height + 2 * bw}

def clip(box, to):
    x0, y0 = max(box["x"], to["x"]), max(box["y"], to["y"])
    x1, y1 = min(box["x"] + box["width"], to["x"] + to["width"]), min(box["y"] + box["height"], to["y"] + to["height"])
    if x1 <= x0 or y1 <= y0:
        return None
    return {"x": x0, "y": y0, "width": x1 - x0, "height": y1 - y0}

def minus(parts, cuts):
    """What of the rectangles in parts none of the rectangles in cuts covers, as rectangles."""
    for cut in cuts:
        kept = []
        for part in parts:
            met = clip(part, cut)
            if met is None:
                kept.append(part)
                continue
            px1, py1, mx1, my1 = part["x"] + part["width"], part["y"] + part["height"], met["x"] + met["width"], met["y"] + met["height"]
            if met["y"] > part["y"]:
                kept.append({"x": part["x"], "y": part["y"], "width": part["width"], "height": met["y"] - part["y"]})
            if my1 < py1:
                kept.append({"x": part["x"], "y": my1, "width": part["width"], "height": py1 - my1})
            if met["x"] > part["x"]:
                kept.append({"x": part["x"], "y": met["y"], "width": met["x"] - part["x"], "height": met["height"]})
            if mx1 < px1:
                kept.append({"x": mx1, "y": met["y"], "width": px1 - mx1, "height": met["height"]})
        parts = kept
    return parts

def framed_shape(shape, box, client, cattrs, ask):
    """A framed window's shape on the screen: the frame's, less the holes in the application's own window (W5-416). A
    window manager that composites does not shape its frame to the window inside it (mutter leaves it a rectangle) and
    draws that window clipped by its own bounding shape, so what shows through a hole there is what is under the frame,
    not the frame's: claimed by the frame, it was revealed as the in-scope application's. False when the application's
    shape cannot be read, as for a frame's."""
    x, y = ask.absolute(client)
    own = ask.bounding_shape(client, x, y)
    if own is None or shape is False:
        return shape
    if own is False:
        return False
    holes = minus([outer(client, cattrs, ask)], own)
    return minus(shape if shape is not None else [box], holes) if holes else shape

def bounding_shape(window, ox, oy):
    """A shaped window's bounding rectangles on the screen ((ox, oy) is its inside corner there): None when it is a
    plain rectangle, False when it is shaped, or may be, and they cannot be read."""
    if not server_shape:
        return None
    if not have_shape:
        return False
    shaped, ints, sizes = c_int(), [c_int() for _ in range(5)], [c_uint() for _ in range(4)]
    ERRORS.clear()
    ok = xext.XShapeQueryExtents(dpy, window, byref(shaped), byref(ints[0]), byref(ints[1]), byref(sizes[0]), byref(sizes[1]),
                                 byref(ints[2]), byref(ints[3]), byref(ints[4]), byref(sizes[2]), byref(sizes[3]))
    if not ok or ERRORS:
        return False
    if not shaped.value:
        return None
    count, ordering = c_int(), c_int()
    ERRORS.clear()
    rects = xext.XShapeGetRectangles(dpy, window, 0, byref(count), byref(ordering))  # ShapeBounding
    try:
        if ERRORS:
            return False
        return [{"x": ox + rects[i].x, "y": oy + rects[i].y, "width": rects[i].width, "height": rects[i].height} for i in range(count.value)]
    finally:
        if rects:
            x11.XFree(rects)

def input_shape(window, ox, oy):
    """Where a window takes pointer input, on the screen ((ox, oy) is its inside corner there): SHAPE's input region,
    which the server answers for any window — its whole box with its border where none was set, nothing at all for a
    click-through display. None when it cannot be read: the window is then taken to take input wherever it is drawn,
    as before W4-35, and is never looked through."""
    if not server_shape or not have_shape:
        return None
    count, ordering = c_int(), c_int()
    ERRORS.clear()
    rects = xext.XShapeGetRectangles(dpy, window, 2, byref(count), byref(ordering))  # ShapeInput
    try:
        if ERRORS:
            return None
        return [{"x": ox + rects[i].x, "y": oy + rects[i].y, "width": rects[i].width, "height": rects[i].height} for i in range(count.value)]
    finally:
        if rects:
            x11.XFree(rects)

def input_parts(inputs, box):
    """A row's inputShape (W4-35): the input region's parts inside the box, or None where it takes input over the whole
    box. The server's rectangles do not overlap, so their area says whether they cover it."""
    if inputs is None:
        return None
    parts = [part for part in (clip(one, box) for one in inputs) if part is not None]
    if sum(part["width"] * part["height"] for part in parts) >= box["width"] * box["height"]:
        return None
    return parts

def embedded_of(foreign, box, owners, asked=None):
    """The windows another client made inside a top-level, as the design's EmbeddedWindow: each box with its border,
    clipped to the top-level, and its owner. One of depth 32 may blend with what is under it."""
    found = []
    for window, attrs in foreign:
        part = clip(outer(window, attrs, asked), box)
        if part is None:
            continue
        one = {"id": hexid(window), "box": part, "opaque": attrs.depth != 32}
        owner = owners.of(window)
        if owner is not None:
            one["owner"] = owner
        found.append(one)
    return found

def row_of(top, attrs, wm, owners, with_titles=False, asked=None, walked=None, cattrs=None):
    """One top-level window as the design's WindowInfo; None when its application's window is gone. A batched table
    passes what it asked beforehand, its walk, and the application's window's attributes."""
    ask = asked or ONE_BY_ONE
    visible = attrs.map_state == 2
    client, foreign = walked or walk(top, wm, visible, owners, ask)
    if cattrs is None:
        cattrs = attrs if client == top else ask.attributes(client)
    if cattrs is None:
        return None
    box = {"x": attrs.x, "y": attrs.y, "width": attrs.width + 2 * attrs.border_width, "height": attrs.height + 2 * attrs.border_width}
    row = {
        "id": hexid(client),
        # Border included: without a frame, a window's border is outside its inside box and is its own (W3A-11).
        "bounds": box if client == top else outer(client, cattrs, ask),
        "overrideRedirect": bool(attrs.override_redirect),
        "opaque": opaque(top, attrs, ask) and (client == top or opaque(client, cattrs, ask)),
        "visible": visible,
    }
    if client != top:
        row["frameId"] = hexid(top)
        row["frameBounds"] = box
    owner = owners.of(client)
    if owner is not None:
        row["owner"] = owner
    transient = ask.prop(client, A_TRANSIENT)
    if transient:
        row["transientFor"] = hexid(transient[0])
    # The desktop itself (EWMH's _NET_WM_WINDOW_TYPE_DESKTOP): what a person calls it, for the words alone (W5-412).
    # The client writes it, so it is never evidence of who the window is or what may reach it (design §10.2).
    if A_TYPE_DESKTOP in (ask.prop(client, A_WINDOW_TYPE, A_ATOM) or []):
        row["desktop"] = True
    if with_titles:
        t = title(client, ask)
        if t is not None:
            row["title"] = t
    if visible:
        shape = ask.bounding_shape(top, attrs.x + attrs.border_width, attrs.y + attrs.border_width)
        if client != top:
            shape = framed_shape(shape, box, client, cattrs, ask)
        if shape is False:
            row["opaque"] = False  # shaped, and its shape cannot be read: never revealed
        elif shape is not None:
            row["shape"] = [part for part in (clip(one, box) for one in shape) if part is not None]
        # Where it takes no pointer input — another program's click-through display — the server hands a point on to what
        # is below it, and so does the frame's table; its pixels stay masked by its shape (W4-35; design §11.3, §11.4).
        inputs = input_parts(ask.input_shape(top, attrs.x + attrs.border_width, attrs.y + attrs.border_width), box)
        if inputs is not None:
            row["inputShape"] = inputs
        embedded = embedded_of(foreign, box, owners, ask)
        if embedded:
            row["embedded"] = embedded
        if not row["opaque"] and shape is not False:
            parts = opaque_parts(top, attrs, client, cattrs, box, ask)
            if parts:
                row["opaqueParts"] = parts
    return row

def table_one_by_one(with_titles=False):
    """The top-level windows, bottom first, as the design's WindowInfo: each request asked on its own."""
    owners = Owners()
    wm = wm_client(owners)
    rows = []
    for top in children(root)[0]:
        beat()
        attrs = attributes(top)
        if attrs is None or attrs.class_ == 2 or attrs.width <= 0 or attrs.height <= 0:
            continue
        row = row_of(top, attrs, wm, owners, with_titles)
        if row is not None:
            rows.append(row)
    return leave_out_marks(rows)

class Asked:
    """What a table asks of the server, asked beforehand in batches (W3A-90): the walk and row_of read it from here, and
    anything not asked beforehand is asked on its own, so the table is the same either way."""
    def __init__(self):
        self.kids, self.attrs, self.props, self.corners, self.shapes, self.inputs = {}, {}, {}, {}, {}, {}
    def children(self, window):
        return self.kids[window] if window in self.kids else children(window)
    def attributes(self, window):
        return self.attrs[window] if window in self.attrs else attributes(window)
    def prop(self, window, name_atom, kind=AnyPropertyType):
        key = (window, name_atom, kind)
        return self.props[key] if key in self.props else prop(window, name_atom, kind)
    def absolute(self, window):
        return self.corners[window] if window in self.corners else absolute(window)
    def bounding_shape(self, window, ox, oy):
        key = (window, ox, oy)
        return self.shapes[key] if key in self.shapes else bounding_shape(window, ox, oy)
    def input_shape(self, window, ox, oy):
        key = (window, ox, oy)
        return self.inputs[key] if key in self.inputs else input_shape(window, ox, oy)
    def ask_children(self, windows):
        windows = [w for w in dict.fromkeys(windows) if w not in self.kids]
        self.kids.update(zip(windows, many_children(windows)))
    def ask_attributes(self, windows):
        windows = [w for w in dict.fromkeys(windows) if w not in self.attrs]
        self.attrs.update(zip(windows, many_attributes(windows)))
    def ask_props(self, asks):
        asks = [a for a in dict.fromkeys(asks) if a not in self.props]
        self.props.update(zip(asks, many_props([(w, a, kind, 1024) for w, a, kind in asks])))
    def ask_absolute(self, windows):
        windows = [w for w in dict.fromkeys(windows) if w not in self.corners]
        self.corners.update(zip(windows, many_absolute(windows)))
    def ask_shapes(self, asks):
        asks = [a for a in dict.fromkeys(asks) if a not in self.shapes]
        self.shapes.update(zip(asks, many_shapes(asks)))
    def ask_input_shapes(self, asks):
        asks = [a for a in dict.fromkeys(asks) if a not in self.inputs]
        self.inputs.update(zip(asks, many_input_shapes(asks)))

class OneByOne:
    """Each request asked on its own, when it is needed."""
    children, attributes, absolute, bounding_shape, input_shape = staticmethod(children), staticmethod(attributes), staticmethod(absolute), staticmethod(bounding_shape), staticmethod(input_shape)
    @staticmethod
    def prop(window, name_atom, kind=AnyPropertyType):
        return prop(window, name_atom, kind)
ONE_BY_ONE = OneByOne()

def ask_walks(asked, tops, wm, owners):
    """Every window the walks of these top-levels ((top, attrs) each) may read, asked level by level across them all:
    each level's children together, then WM_STATE and the attributes of the windows another client made in it. A
    superset of what walk() reads, which then reads it from asked."""
    level = []
    for top, attrs in tops:
        visible = attrs.map_state == 2
        seeking = by_wm(top, wm, owners)
        if seeking or visible:
            level.append((top, base_of(top), seeking, visible))
    while level:
        beat()
        asked.ask_children([window for window, _home, _seeking, _visible in level])
        others = [(kid, seeking, visible) for window, home, seeking, visible in level for kid in asked.kids[window][0] if base_of(kid) != home]
        asked.ask_props([(kid, A_WM_STATE, AnyPropertyType) for kid, seeking, _visible in others if seeking])
        asked.ask_attributes([kid for kid, _seeking, visible in others if visible])
        below = []
        for window, home, seeking, visible in level:
            for kid in asked.kids[window][0]:
                if base_of(kid) == home:
                    below.append((kid, home, seeking, visible))
                    continue
                client = seeking and asked.props[(kid, A_WM_STATE, AnyPropertyType)] is not None
                if not visible:
                    continue  # a walk of a window not on the screen ends at its application's window
                attrs = asked.attrs[kid]
                if client or (attrs is not None and attrs.map_state == 2 and attrs.class_ != 2):
                    # Under the application's window, WM_STATE is looked for only while none was found before it in
                    # the walk's order, which this order is not: asked anyway, it costs one request.
                    below.append((kid, base_of(kid), seeking, visible))
        level = below

def table(with_titles=False, one_by_one=False):
    """The top-level windows, bottom first, as the design's WindowInfo. The server's requests are sent in batches, a
    level of every walk at a time, then each piece of every row (W3A-90); one_by_one asks each on its own, as before."""
    if one_by_one or XCB is None:
        return table_one_by_one(with_titles)
    owners = Owners()
    wm = wm_client(owners)
    asked = Asked()
    listed = children(root)[0]
    asked.ask_attributes(listed)
    tops = [(top, asked.attrs[top]) for top in listed]
    tops = [(top, attrs) for top, attrs in tops if not (attrs is None or attrs.class_ == 2 or attrs.width <= 0 or attrs.height <= 0)]
    ask_walks(asked, tops, wm, owners)
    walked = [(top, attrs, walk(top, wm, attrs.map_state == 2, owners, asked)) for top, attrs in tops]
    asked.ask_attributes([client for top, _attrs, (client, _foreign) in walked if client != top])
    clients = [(top, attrs, client, foreign, attrs if client == top else asked.attrs[client]) for top, attrs, (client, foreign) in walked]
    clients = [one for one in clients if one[4] is not None]
    asked.ask_absolute([client for top, _a, client, _f, _c in clients if client != top] +
                       [window for top, attrs, _c, foreign, _ca in clients if attrs.map_state == 2 for window, _wa in foreign])
    asks = []
    for top, attrs, client, _f, cattrs in clients:
        asks.append((client, A_TRANSIENT, AnyPropertyType))
        asks.append((client, A_WINDOW_TYPE, A_ATOM))
        if attrs.depth != 32:
            asks.append((top, A_OPACITY, AnyPropertyType))
        if client != top and cattrs.depth != 32:
            asks.append((client, A_OPACITY, AnyPropertyType))
        if with_titles:
            asks += [(client, A_NET_NAME, A_UTF8), (client, A_WM_NAME, AnyPropertyType)]
    asked.ask_props(asks)
    asked.ask_shapes([(top, attrs.x + attrs.border_width, attrs.y + attrs.border_width) for top, attrs, _c, _f, _ca in clients if attrs.map_state == 2]
                     + [(client, *asked.absolute(client)) for top, attrs, client, _f, _ca in clients if attrs.map_state == 2 and client != top])
    asked.ask_input_shapes([(top, attrs.x + attrs.border_width, attrs.y + attrs.border_width) for top, attrs, _c, _f, _ca in clients if attrs.map_state == 2])
    rows = []
    for top, attrs, client, foreign, cattrs in clients:
        beat()
        row = row_of(top, attrs, wm, owners, with_titles, asked, (client, foreign), cattrs)
        if row is not None:
            rows.append(row)
    return leave_out_marks(rows)

def under(x, y):
    """The windows a pointer event at (x, y) reaches, the root's child first and the one it is delivered to last, as the
    server finds them: XTranslateCoordinates descends as the server's own hit-test does, through borders, children, and
    bounding and input shapes. None when the server cannot say."""
    return descend(x, y, [], root)

def descend(x, y, found, into):
    tx, ty, kid = c_int(), c_int(), Window()
    while True:
        ERRORS.clear()
        if not x11.XTranslateCoordinates(dpy, root, into, x, y, byref(tx), byref(ty), byref(kid)) or ERRORS:
            return None
        if not kid.value:
            return found
        found.append(kid.value)
        into = kid.value

def under_past(x, y, past):
    """As under(), with the top-levels that past() answers true for looked through (W3A-33): a drag's source draws its drag
    image, an override-redirect window of its own, under the pointer, and the drop goes to what is under that. The
    top-level looked into is the topmost other viewable one whose box, border included, and input shape hold the point
    (W5-860: Yam's own mark, and an on-screen display, take no input, and the server's hit-test and the source's go past
    them); inside it the server's own hit-test goes on, shapes included."""
    chain = under(x, y)
    if not chain or not past(chain[0]):
        return chain
    tx, ty, kid = c_int(), c_int(), Window()
    for top in reversed(children(root)[0]):
        if past(top):
            continue
        a = attributes(top)
        if a is None or a.map_state != 2:
            continue
        b = a.border_width
        ERRORS.clear()
        if not x11.XTranslateCoordinates(dpy, root, top, x, y, byref(tx), byref(ty), byref(kid)) or ERRORS:
            return None
        if -b <= tx.value < a.width + b and -b <= ty.value < a.height + b and takes_input_at(top, x - tx.value, y - ty.value, x, y):
            return descend(x, y, [top], top)
    return []

def takes_input_at(window, ox, oy, x, y):
    """Whether a window takes pointer input at (x, y) on the screen, (ox, oy) being its inside corner there: its input
    shape holds the point. True when the shape cannot be read, as input_shape() takes it."""
    parts = input_shape(window, ox, oy)
    return parts is None or any(p["x"] <= x < p["x"] + p["width"] and p["y"] <= y < p["y"] + p["height"] for p in parts)

def drag_image_of(window, owners):
    """What a drag that starts in a window may draw: an override-redirect top-level made by the same client, or by
    another connection of the same process (W3A-33)."""
    base, owner = base_of(window), owners.of(window)
    def mine(top):
        a = attributes(top)
        if a is None or not a.override_redirect:
            return False
        if base_of(top) == base:
            return True
        theirs = owners.of(top)
        return owner is not None and theirs is not None and theirs["pid"] == owner["pid"] and theirs.get("start") == owner.get("start")
    return mine

def ancestry(window):
    """A window and the windows it is inside, up to the root's child, that one first; None when it is gone."""
    up = []
    current = window
    while current != root:
        up.append(current)
        _, parent = children(current)
        if not parent:
            return None
        current = parent
    up.reverse()
    return up

def reached(chain, wm, owners):
    """What a guard judges on a chain of windows, the root's child first (design §12.4; W3A-11): the application's window
    and every window below it — an event goes to the deepest and is carried up to the others — and any window in a window
    manager's frame that the manager did not make. Answers those windows, the application's window, and whether the chain
    ends on the manager's frame or decorations rather than in the application."""
    top = chain[0]
    if not by_wm(top, wm, owners):
        return list(chain), top, False
    # In the manager's frame, the application's window is the first on the chain another client made that carries WM_STATE.
    for k in range(1, len(chain)):
        if not by_wm(chain[k], wm, owners) and prop(chain[k], A_WM_STATE) is not None:
            return chain[k:] + [w for w in chain[1:k] if not by_wm(w, wm, owners)], chain[k], False
    client = client_of(top)
    if client is None or client == top:
        return list(chain), top, False  # the manager's own window, not a frame: judged by its client like any other
    return [w for w in chain[1:] if not by_wm(w, wm, owners)], client, True

def brief(window, owners):
    """Any window as a WindowInfo: its box with its border, and its owner."""
    attrs = attributes(window)
    one = {"id": hexid(window), "bounds": outer(window, attrs) if attrs is not None else {"x": 0, "y": 0, "width": 0, "height": 0},
           "overrideRedirect": bool(attrs is not None and attrs.override_redirect), "opaque": True, "visible": bool(attrs is not None and attrs.map_state == 2)}
    owner = owners.of(window)
    if owner is not None:
        one["owner"] = owner
    return one

def pointer_now():
    r, c, rx, ry, wx, wy, m = Window(), Window(), c_int(), c_int(), c_int(), c_int(), c_uint()
    x11.XQueryPointer(dpy, root, byref(r), byref(c), byref(rx), byref(ry), byref(wx), byref(wy), byref(m))
    return rx.value, ry.value, m.value

# ── the guard ──────────────────────────────────────────────────────────────

class Refused(Exception):
    def __init__(self, code, reason, **extra):
        Exception.__init__(self, reason)
        self.code, self.reason, self.extra = code, reason, extra

WHY = {
    "unattributable": ("UNATTRIBUTABLE", "Yam cannot tell which application that window belongs to, so it sent nothing to it."),
    "excluded": ("EXCLUDED", "That window belongs to an application no agent may use."),
    "out-of-scope": ("OUT_OF_SCOPE", "That window belongs to an application you were not allowed to use."),
}

def names_of(owner):
    """The names a scope may name a process by: its executable's file name, its process name, and the name the script it
    runs gives it (YB-35), lower case."""
    out = []
    if owner.get("executable"):
        out.append(os.path.basename(owner["executable"]).lower())
    if owner.get("name"):
        out.append(owner["name"].lower())
    by_script = script_name(owner)
    if by_script is not None:
        out.append(by_script)
    return out

def named(owner, matcher):
    if not matcher:
        return False
    if owner.get("executable") is not None and owner.get("executable") in (matcher.get("executables") or []):
        return True
    wanted = matcher.get("names") or []
    return any(one in wanted for one in names_of(owner))

def matches(owner, matcher, sensitive=None):
    if owner is None:
        return False
    if named(owner, matcher.get("except")):
        return False
    if owner["pid"] in (matcher.get("pids") or []) or named(owner, matcher):
        return True
    # * never covers the sensitive set (design §10.2): only a grant that names the application does.
    return bool(matcher.get("all")) and not named(owner, sensitive)

def within(chain, roots):
    for r in roots or []:
        for one in chain or []:
            if one == "%d@%s" % (r["pid"], r.get("start")) or (r.get("start") is None and one.startswith("%d@" % r["pid"])):
                return True
    return False

def excluded(owner, rule):
    """No grant covers it (design §10.2), by identity (W3A-10): a pid or an executable the rule names, a file name never
    driven, an executable that is one of Yam's by its contents wherever it lies, or a process descended from one of
    Yam's other than one the broker started for a session."""
    if owner is None:
        return False
    if owner["pid"] in (rule.get("pids") or []):
        return True
    if owner.get("executable") is not None and owner.get("executable") in (rule.get("executables") or []):
        return True
    if any(one in (rule.get("names") or []) for one in names_of(owner)):
        return True
    if owner.get("fingerprint") is not None and owner.get("fingerprint") in (rule.get("fingerprints") or []):
        return True
    return within(owner.get("ancestors"), rule.get("trees")) and not within(owner.get("ancestors"), rule.get("treeExcept"))

def covers(row, matcher, rule, sensitive=None):
    if row is None or row.get("owner") is None:
        return "unattributable"
    if excluded(row["owner"], rule):
        return "excluded"
    if not matches(row["owner"], matcher, sensitive):
        return "out-of-scope"
    return None

AlreadyGrabbed, GrabSuccess = 1, 0

# What an agent is told of a grab (W3A-02): the system does not say which program holds one, so a menu the application in
# scope opened is refused as any other program's grab would be, and it is said so.
HELD_POINTER = ("Something has taken the pointer for itself, often an open menu, and the system does not say which program "
                "holds it, so Yam cannot tell where a click would go. Nothing was sent. A menu that takes the pointer cannot be "
                "used this way, even the application's own: choose another way through the application, or ask the person "
                "to close it.")

# Said when the pointer is still held soon after the helper's own press or release (W3B-65). Most often that is the
# application that received it, finishing with the pointer (Chromium, after a drag or a click) — but a menu that press
# opened holds it too, for as long as it is open, and a wait does not help then. The server does not say which, so the
# sentence names both and what to do for each (found re-checking W3B-65: "send it again" after a context menu, twice).
HELD_POINTER_AFTER = ("Something still holds the pointer, soon after this batch's last press or release, and the system does "
                      "not say which program, so Yam cannot tell where this would go. Nothing was sent. Most likely it is "
                      "either the application that received that press or release, still finishing with the pointer: wait "
                      "a moment (about 300 ms) and send this again; or a menu it opened, which cannot be used this way, even "
                      "the application's own: choose another way through the application, or ask the person to close it.")
LAST_BUTTON = [0.0]  # when the helper last pressed or released a button
BUTTONS_DOWN_MASK = 0x1F00  # Button1Mask to Button5Mask in a pointer query's mask: a button down, whoever's
# How long, after its own press or release, the helper waits for another client's grab to end before a pointer event.
# Chromium lets go when its UI thread reads the release: 10-19 ms in every wait measured (idle, and with the X server's
# machine at load 7.7 and 34.7 on 8 cores, and through the whole X11 suite; over 400 waits), but once in a whole-suite
# run the pointer was still held past half a second, by a program the server does not name (re-checking W3B-65). The
# wait costs time only while a grab is held — a menu stays open however long it waits, and is refused either way — and
# a stop lands every 10 ms of it, so the bound is generous: two seconds.
SETTLE_S = 2.0

def settle_pointer():
    """An application often holds the pointer for a moment after a press or release (Chromium's after a drag or a click):
    before a pointer event soon after the helper's own, wait for it to let go, up to SETTLE_S after that press or
    release (W3B-65). Outside any server grab of ours, as the application cannot let go while one is held."""
    if PRESSED_BUTTONS:
        return
    until = LAST_BUTTON[0] + SETTLE_S
    while time.time() < until and grab_held("pointer"):
        pause(10)

def grab_held(kind):
    # Another client's active grab answers ours AlreadyGrabbed (or frozen); ours, if it takes, is let go at once.
    if kind == "pointer":
        got = x11.XGrabPointer(dpy, root, 0, 0, 1, 1, 0, 0, 0)
        if got == GrabSuccess:
            x11.XUngrabPointer(dpy, 0)
            return False
        return True
    got = x11.XGrabKeyboard(dpy, root, 0, 1, 1, 0)
    if got == GrabSuccess:
        x11.XUngrabKeyboard(dpy, 0)
        return False
    return True

# A pointer event's point under the desktop's own layer (W5-866), as the fake says it: no "look again", which cannot help.
OVER_THE_WINDOWS = "A notification, or another part of the desktop's own that is shown over every window, is over that point, and a click there would land on it. Nothing was sent. Wait for it to go, or ask the person to close it."

# What stops the keys held for a pointer event — its modifiers — said of the window that has the keyboard (W3A-44).
HELD_FOR = {
    "unattributable": "The keys held for that %s would go to the window that has the keyboard, and Yam cannot tell which application it belongs to. Nothing was sent.",
    "excluded": "The keys held for that %s would go to the window that has the keyboard, which belongs to an application no agent may use. Nothing was sent.",
    "out-of-scope": "The keys held for that %s would go to the window that has the keyboard, which belongs to an application you were not allowed to use. Nothing was sent.",
}

def judge(windows, owners, matcher, rule, typed=None, carrying=None, sensitive=None):
    """Refuses the event unless the scope covers the application of every one of these windows: the deepest first, where
    the event lands."""
    extra = {} if typed is None else {"typed": typed}
    for window in reversed(windows):
        why = covers({"owner": owners.of(window)}, matcher, rule, sensitive)
        if why is not None:
            if carrying is not None:
                raise Refused(WHY[why][0], HELD_FOR[why] % carrying)
            # With nothing typed yet, nothing is said of characters typed (W4-139, as W4-121 on macOS).
            reason = WHY[why][1] + " Typed %d %s first." % (typed, "character" if typed == 1 else "characters") if typed else WHY[why][1]
            raise Refused(WHY[why][0], reason, **extra)

def check_pointer(x, y, guard, expect, past=None):
    if not PRESSED_BUTTONS and grab_held("pointer"):
        raise Refused("HELD_BY_ANOTHER_PROGRAM", HELD_POINTER_AFTER if time.time() - LAST_BUTTON[0] < SETTLE_S + 0.5 else HELD_POINTER)
    chain = under(x, y) if past is None else under_past(x, y, past)
    if chain is None:
        raise Refused("UNATTRIBUTABLE", "Yam cannot tell which window is at that point, so it sent nothing there.")
    # The desktop's own layer over the point (W5-866): the root's child the server's hit test reaches is one QueryTree
    # does not list, the Composite overlay window, where GNOME Shell draws a notification's banner, its menus and its top
    # bar. No frame's table can have it, the old one or a new one, so the frame's check below would send the agent to look
    # again for ever. What is there and what helps, in the owner's words for a notification over the point (W5-571).
    if chain and chain[0] not in children(root)[0]:
        raise Refused("CONTROL_BUSY", OVER_THE_WINDOWS, details={"kind": "notification"})
    owners = Owners()
    windows, app, on_frame = reached(chain, wm_client(owners), owners) if chain else ([], None, False)
    # What the frame recorded there, before whose the point now is (CC-08): a window that moved over the point is stale
    # whoever's it is, so the agent is told to look again, not that the application its frame showed there is out of bounds.
    if expect is not None:
        if expect.get("window") is not None:
            differs = (hexid(app) if app is not None else "root") != expect["window"]
        else:
            was = expect.get("owner")
            now = owners.of(app) if app is not None else None
            differs = (was is None) != (now is None) or (was is not None and (was["pid"] != now["pid"] or was.get("start", now.get("start")) != now.get("start")))
        if differs:
            raise Refused("STALE_REFERENCE", "Something else is at that point than in the screenshot. Take a new screenshot and point into it. Nothing was sent.", next={"kind": "screenshot"}, details={"kind": "frame"})
    if not chain:
        raise Refused("OUT_OF_SCOPE", "There is no application window there. Nothing was sent.")
    judge(windows, owners, guard.get("pointer") or {}, guard.get("excluded") or {}, sensitive=guard.get("sensitive"))
    if on_frame:
        raise Refused("WINDOW_FRAME", "That point is on a window's frame, which the window manager draws. Nothing was sent.")
    return app

def key_target(at=None):
    """Where a key would go and what a guard judges there (design §12.4; W3A-11): the windows, and the one the server
    gives the key to. With a focus window: it and the windows it is inside, up to its application's window, and, when the
    pointer is inside it, the windows under the pointer below it — the server gives the key to the deepest of those first.
    With the focus PointerRoot, None or the root: the windows under the pointer, as for a pointer event. None when nothing
    would take it; False when the server cannot say."""
    focus, revert = Window(), c_int()
    x11.XGetInputFocus(dpy, byref(focus), byref(revert))
    # Where the pointer will be when the key is pressed: here, or where a pointer event is about to put it.
    px, py = at if at is not None else pointer_now()[:2]
    below = under(px, py)
    if below is None:
        return False
    owners = Owners()
    wm = wm_client(owners)
    if focus.value in (0, 1, root):
        if not below:
            return None
        windows, _, on_frame = reached(below, wm, owners)
        # A key over a window manager's frame goes to the manager's window: judged by its client like any other.
        return (windows + [below[-1]] if on_frame else windows), below[-1]
    up = ancestry(focus.value)
    if not up:
        return False
    windows, _, on_frame = reached(up, wm, owners)
    if on_frame:
        windows = windows + [focus.value]
    if focus.value in below:
        inside = below[below.index(focus.value) + 1:]
        return windows + inside, (inside[-1] if inside else focus.value)
    return windows, focus.value

# The shell's process the request says holds the keyboard (YB-35): GNOME Shell while its overview is open, as the Shell
# says on the session bus, which the driver reads before it asks. {"pid", "start"}, or None.
SHELL_HOLDS = [None]

class OneOwner:
    """Owners for one process: what judge() asks of every window it is given."""
    def __init__(self, owner):
        self.owner = owner
    def of(self, window):
        return self.owner

def shell_holding():
    """The shell's process, as identity() reads it, when the request named one and it is still that process (its pid
    and its start, YB-35); None otherwise. Only asked while another program holds the keyboard."""
    named = SHELL_HOLDS[0]
    if not isinstance(named, dict) or not isinstance(named.get("pid"), int) or named.get("start") is None:
        return None
    owner = identity(named["pid"])
    if owner is None or owner.get("start") != named.get("start"):
        return None
    return owner

def check_keys(guard, typed=None, at=None, carrying=None):
    """Where a key would go, judged (design §12.4). For the keys held for a pointer event (carrying names it), with the
    pointer where that event is about to put it, and refusals that say it is the keyboard that is in the way (W3A-44).
    While the shell's overview holds the keyboard (YB-35), the key goes to the shell, and is judged by the shell's
    process, whatever window X's input focus names."""
    extra = {} if typed is None else {"typed": typed}
    if grab_held("keyboard"):
        shell = shell_holding()
        if shell is not None:
            judge([None], OneOwner(shell), guard.get("keyboard") or {}, guard.get("excluded") or {}, typed, carrying, guard.get("sensitive"))
            return None
        if carrying is not None:
            raise Refused("HELD_BY_ANOTHER_PROGRAM", "Another program is holding the keyboard, so Yam cannot tell where the keys held for that %s would go. Nothing was sent." % carrying)
        raise Refused("HELD_BY_ANOTHER_PROGRAM", "Another program is holding the keyboard, so Yam cannot tell where a key would go.", **extra)
    target = key_target(at)
    if not target:
        if carrying is not None:
            reason = ("No application window has the keyboard, so the keys held for that %s would reach none Yam can check. Nothing was sent." if target is None
                      else "Yam cannot tell which window has the keyboard, so it pressed nothing for that %s. Nothing was sent.") % carrying
            raise Refused("OUT_OF_SCOPE" if target is None else "UNATTRIBUTABLE", reason)
        reason = "No application window has the keyboard." if target is None else "Yam cannot tell which window has the keyboard."
        if typed:
            reason += " Typed %d %s first." % (typed, "character" if typed == 1 else "characters")
        raise Refused("OUT_OF_SCOPE" if target is None else "UNATTRIBUTABLE", reason, **extra)
    windows, receiver = target
    judge(windows, Owners(), guard.get("keyboard") or {}, guard.get("excluded") or {}, typed, carrying, guard.get("sensitive"))
    return receiver

# ── passive grabs (W3A-37) ─────────────────────────────────────────────────
# A program can claim a key or button combination on a window with a passive grab — a window manager's bindings,
# another program's global shortcut — and the server then gives that press to the program, not to the window the
# guard judged. The server will not list passive grabs, but it refuses a grab that clashes with another client's
# (BadAccess; AlreadyGrabbed for XInput 2), and core and XInput 2 grabs do not clash with each other, so the guard
# tries both, for the press's exact combination, on every window the press passes through, under its server grab,
# and lets go of any it gets at once. Never the stop chord's own combination: the helper's own grab would be
# replaced by the try and then taken away.

class XIEventMask(ctypes.Structure):
    _fields_ = [("deviceid", c_int), ("mask_len", c_int), ("mask", POINTER(ctypes.c_ubyte))]
class XIGrabModifiers(ctypes.Structure):
    _fields_ = [("modifiers", c_int), ("status", c_int)]
xi = lib("libXi.so.6")
if xi is not None:
    proto(xi.XIGrabKeycode, c_int, c_void_p, c_int, c_int, Window, c_int, c_int, c_int, POINTER(XIEventMask), c_int, POINTER(XIGrabModifiers))
    proto(xi.XIUngrabKeycode, c_int, c_void_p, c_int, c_int, Window, c_int, POINTER(XIGrabModifiers))
    proto(xi.XIGrabButton, c_int, c_void_p, c_int, c_int, Window, c_ulong, c_int, c_int, c_int, POINTER(XIEventMask), c_int, POINTER(XIGrabModifiers))
    proto(xi.XIUngrabButton, c_int, c_void_p, c_int, c_int, Window, c_int, POINTER(XIGrabModifiers))
XI_ALL_MASTERS = 1
BAD_ACCESS = 10
NOT_LOCKS = 1 | 4 | 8 | 32 | 64 | 128  # Shift, Control, Mod1, Mod3, Mod4, Mod5: every modifier but Caps Lock and Num Lock
MOD_NAMES = [(4, "Ctrl"), (8, "Alt"), (1, "Shift"), (64, "Super"), (32, "Mod3"), (128, "Mod5")]

def tried(windows, mods, key=None, button=None, kinds=("core", "xi2")):
    """Whether another client holds a passive grab of this press on one of these windows: it, with exactly these
    modifiers or with any. Tried by taking the same grab, core then XInput 2 (or only the kinds named)."""
    for w in windows:
        if "core" in kinds:
            ERRORS.clear()
            if key is not None:
                x11.XGrabKey(dpy, key, mods, w, 0, 1, 1)
            else:
                x11.XGrabButton(dpy, button, mods, w, 0, (1 << 2) | (1 << 3), 1, 1, 0, 0)
            x11.XSync(dpy, 0)
            if BAD_ACCESS in ERRORS:
                return True
            if not ERRORS:
                if key is not None:
                    x11.XUngrabKey(dpy, key, mods, w)
                else:
                    x11.XUngrabButton(dpy, button, mods, w)
        if xi is not None and "xi2" in kinds:
            raw = (ctypes.c_ubyte * 4)()
            for bit in ((2, 3) if key is not None else (4, 5)):
                raw[bit >> 3] |= 1 << (bit & 7)
            mask = XIEventMask(XI_ALL_MASTERS, 4, ctypes.cast(raw, POINTER(ctypes.c_ubyte)))
            m = (XIGrabModifiers * 1)(XIGrabModifiers(mods, 0))
            ERRORS.clear()
            if key is not None:
                failed = xi.XIGrabKeycode(dpy, XI_ALL_MASTERS, key, w, 1, 1, 0, byref(mask), 1, m)
            else:
                failed = xi.XIGrabButton(dpy, XI_ALL_MASTERS, button, w, 0, 1, 1, 0, byref(mask), 1, m)
            x11.XSync(dpy, 0)
            if failed:
                return True
            if not ERRORS:
                if key is not None:
                    xi.XIUngrabKeycode(dpy, XI_ALL_MASTERS, key, w, 1, m)
                else:
                    xi.XIUngrabButton(dpy, XI_ALL_MASTERS, button, w, 1, m)
        x11.XSync(dpy, 0)
    return False

def combination(mods, key=None, button=None):
    """A press as a person names it: "Ctrl+Shift+Q", "the key F12", "Alt with button 1"."""
    held = [name for bit, name in MOD_NAMES if mods & bit]
    if key is not None:
        name = x11.XKeysymToString(x11.XkbKeycodeToKeysym(dpy, key, 0, 0))
        what = name.decode() if name else "key %d" % key
        what = what.upper() if len(what) == 1 else what
        return "+".join(held + [what]) if held else "the key " + what
    return "%s with button %d" % ("+".join(held), button) if held else "button %d" % button

def path_to_keys(at=None):
    """The windows a key press passes through, the root first: down to the focus, and below it to the window under
    the pointer when the pointer is in the focus — where a passive key grab takes it (with the focus PointerRoot,
    every window under the pointer)."""
    focus, revert = Window(), c_int()
    x11.XGetInputFocus(dpy, byref(focus), byref(revert))
    px, py = at if at is not None else pointer_now()[:2]
    below = under(px, py) or []
    if focus.value in (0, 1, root):
        return [root] + below
    path = [root] + (ancestry(focus.value) or [])
    if focus.value in below:
        path += below[below.index(focus.value) + 1:]
    return path

MOD_BIT_OF = {}
def mod_bit(kc):
    if not MOD_BIT_OF:
        for name, bit in MODS.items():
            MOD_BIT_OF[x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(name.encode()))] = bit
    return MOD_BIT_OF.get(kc, 0)

def check_claimed_keys(codes, at=None, carrying=None, typed=None):
    """Refuses before anything is sent when another program has claimed one of these key presses, made in order, with
    the modifiers held at each (W3A-37). Not while the shell's overview holds the keyboard (YB-35): its active grab takes
    every key, so no passive claim can."""
    extra = {} if typed is None else {"typed": typed}
    if grab_held("keyboard") and shell_holding() is not None:
        return
    path = path_to_keys(at)
    state = pointer_now()[2] & 0xff
    for kc in codes:
        stop = kc == ESCAPE_KC and (state & ~(2 | 16)) == CHORD_MASK
        if not stop and tried(path, state, key=kc):
            what = combination(state, key=kc)
            if carrying is not None:
                reason = "Another program has claimed %s for itself, so it would take that key of the %s and the application would not. Nothing was sent." % (what, carrying)
            else:
                reason = "Another program has claimed %s for itself, so it would get that key and the application would not. Nothing was sent." % what
                if typed:
                    reason = reason[: -len("Nothing was sent.")] + "Typed %d %s first." % (typed, "character" if typed == 1 else "characters")
            raise Refused("HELD_BY_ANOTHER_PROGRAM", reason, **extra)
        state |= mod_bit(kc)

def check_claimed_button(x, y, button, codes, carrying):
    """Refuses before anything is sent when another program has claimed this button with the modifiers that will be
    held — those already down and these keys' — on a window from the root to the one under the point (W3A-37). A
    press with no modifier held is not tried: window managers give every window a passive grab of the plain buttons to
    raise and focus it on a click, and pass the click on. Nor is a grab of this button with any modifier, of one kind
    (core or XInput 2), on a window below the root, which is how mutter does the same: it holds button 1 with any
    modifier, in XInput 2, on every window it frames, focused or not, and gives each press back (W5-410). Such a grab is
    told from a binding by trying every modifier but the locks at once, which no one binds. The other kind is still
    tried there; of the same kind, no other client can hold a binding on that window, and the window manager's own is
    not seen."""
    state = pointer_now()[2] & 0xff
    for kc in codes:
        state |= mod_bit(kc)
    if not state & NOT_LOCKS:
        return
    for w in [root] + (under(x, y) or []):
        kinds = [k for k in ("core", "xi2") if w == root or not tried([w], NOT_LOCKS, button=button, kinds=(k,))]
        if kinds and tried([w], state, button=button, kinds=kinds):
            raise Refused("HELD_BY_ANOTHER_PROGRAM", "Another program has claimed %s for itself there, so it would take that %s and the application would not. Nothing was sent." % (combination(state, button=button), carrying))

# ── keys ───────────────────────────────────────────────────────────────────

MIN_KC, MAX_KC = c_int(), c_int()
x11.XDisplayKeycodes(dpy, byref(MIN_KC), byref(MAX_KC))

def keymap():
    per = c_int()
    count = MAX_KC.value - MIN_KC.value + 1
    syms = x11.XGetKeyboardMapping(dpy, MIN_KC.value, count, byref(per))
    table_ = {}
    spare = []
    try:
        for i in range(count):
            row = [syms[i * per.value + j] for j in range(per.value)]
            kc = MIN_KC.value + i
            if all(s == 0 for s in row):
                spare.append(kc)
            for j, s in enumerate(row[:2]):
                if s and (s not in table_ or table_[s][1] > j):
                    table_[s] = (kc, j)
    finally:
        x11.XFree(syms)
    return table_, spare, per.value

def keysym_named(name):
    if len(name) == 1:
        return char_keysym(name)
    sym = x11.XStringToKeysym(name.encode())
    return sym or None

def describe_char(ch):
    """A character as a person reads it in a sentence (W3A-81): itself and its code point and name when it is visible,
    its code point and name when it is not, and what it is when it has no name — never Python's repr."""
    o = ord(ch)
    if 0xd800 <= o <= 0xdfff:
        return "U+%04X (half of a surrogate pair)" % o
    name = unicodedata.name(ch, "")
    category = unicodedata.category(ch)
    if not name:
        return "U+%04X (%s)" % (o, "a control character" if category == "Cc" else "a character with no name")
    if category[0] in "LNPS":
        return '"%s" (U+%04X %s)' % (ch, o, name)
    return "U+%04X %s" % (o, name)

def plain(value):
    """A name a caller sent, printed as it is: a string in double quotes, anything else by its JSON."""
    return '"%s"' % value if isinstance(value, str) else json.dumps(value)

def char_keysym(ch):
    """The keysym that types a character, or None when no keysym can: a control character other than
    tab and newline (the Unicode keysyms start at U+0100, and Latin-1's are 0x20-0x7e and 0xa0-0xff), or
    half of a surrogate pair. Pressed through a spare keycode, those came out as a key that means nothing."""
    o = ord(ch)
    if ch == "\n":
        return 0xff0d
    if ch == "\t":
        return 0xff09
    if 0x20 <= o <= 0x7e or 0xa0 <= o <= 0xff:
        return o
    if o < 0x20 or 0x7f <= o <= 0x9f or 0xd800 <= o <= 0xdfff:
        return None
    return 0x01000000 + o

SHIFT_L = x11.XStringToKeysym(b"Shift_L")
MODS = {"Shift_L": 1, "Shift_R": 1, "Control_L": 4, "Control_R": 4, "Alt_L": 8, "Alt_R": 8, "Meta_L": 8, "Meta_R": 8, "Super_L": 64, "Super_R": 64}
HELD_MASK = 1 | 4 | 8 | 64 | 128  # Shift, Control, Mod1, Mod4, Mod5 — not Lock or NumLock

PRESSED_KEYS = []      # keycodes, in order
PRESSED_BUTTONS = []   # button numbers
# The drags under way, one a button, in the order they went down: the button, where it went down, whether the pointer
# has moved since, and the batch's guard — so a drag stopped after its button went down, whether one drag event or a
# batch's own down, moves and up, goes back there, presses Escape and lets go there rather than dropping where the
# pointer is (design §12.1; W3B-68). Each button its own: with one drag kept, a left drag begun with the middle already
# down on the drop zone went back to the middle's origin and was let go there, a drop (found re-checking W3B-68).
DRAGS = []
# A button a batch left down for the next call (CA-K11; W3B-07): how long it may wait with no request before it is let
# go of, at its origin; None while nothing is held across calls. The clock is the helper's own as well as the broker's,
# so it holds with the broker's loop blocked (W3A-31 taught that for the watchdog).
HOLD = {"idle": None}
LAST_REQUEST = [time.time()]
LET_GO = []  # buttons a stopped drag let go of at its origin, reported with the next release_all
REMAPPED = {}          # keycode -> original keysyms row

# The owner's mirror of the pressed set (design §8): every press is told to the
# owner before it is injected, and every release after, so a helper that hangs
# or dies leaves its owner knowing what to let go of. An X server keeps a dead
# client's XTEST presses down while any other client is connected (W3A-29).
#
# And on disk (W3A-30): what is down is noted beside the keymap note before each press, so if this helper and its owner
# die together — an out-of-memory kill, a crash of the process group — whoever comes next lets go of it: the next helper
# as it starts, the broker as it starts, or yam stop, each through a helper of its own (release_noted above).
def key_name(kc):
    try:
        sym = x11.XkbKeycodeToKeysym(dpy, kc, 0, 0)
        name = x11.XKeysymToString(sym) if sym else None
        return name.decode() if name else "key %d" % kc
    except Exception:
        return "key %d" % kc

def pressed_note():
    return os.path.join(STATE, "x11-pressed", "%d.json" % os.getpid()) if STATE else None

MY_START = process_start(os.getpid())

def note_pressed():
    note = pressed_note()
    if note is None:
        return
    try:
        if not PRESSED_KEYS and not PRESSED_BUTTONS:
            try:
                os.unlink(note)
            except FileNotFoundError:
                pass
            return
        os.makedirs(os.path.dirname(note), mode=0o700, exist_ok=True)
        # The buttons in the order they went down, for whoever lets go for this helper to keep it (W3B-68).
        keys, buttons = sorted(set(PRESSED_KEYS)), list(dict.fromkeys(PRESSED_BUTTONS))
        body = {"pid": os.getpid(), "start": MY_START, "display": display_name, "keys": keys, "buttons": buttons,
                "names": [key_name(kc) for kc in keys] + ["button %d" % b for b in buttons],
                # Where each button went down, so whoever lets go for this helper does it there (W3B-68's residual).
                "drags": [{"button": one["button"], "origin": list(one["origin"])} for one in DRAGS if one["button"] in buttons]}
        temporary = note + ".tmp"
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps(body))
        os.replace(temporary, note)
    except OSError:
        pass  # a state that cannot hold the note: the owner's mirror still knows

def fake_key(kc, down):
    if down:
        say({"p": "k%d" % kc, "n": key_name(kc)})
        PRESSED_KEYS.append(kc)
        note_pressed()
        xtst.XTestFakeKeyEvent(dpy, kc, 1, 0)
        return
    xtst.XTestFakeKeyEvent(dpy, kc, 0, 0)
    if kc in PRESSED_KEYS:
        PRESSED_KEYS.remove(kc)
        if kc not in PRESSED_KEYS:
            say({"r": "k%d" % kc})
        note_pressed()

def fake_button(button, down):
    LAST_BUTTON[0] = time.time()
    if down:
        say({"p": "b%d" % button, "n": "button %d" % button})
        PRESSED_BUTTONS.append(button)
        LET_GO_AT_START.discard(button)  # pressed again here: its up is this helper's own (W4-49)
        note_pressed()
        xtst.XTestFakeButtonEvent(dpy, button, 1, 0)
        return
    xtst.XTestFakeButtonEvent(dpy, button, 0, 0)
    DRAGS[:] = [one for one in DRAGS if one["button"] != button]
    if button in PRESSED_BUTTONS:
        PRESSED_BUTTONS.remove(button)
        if button not in PRESSED_BUTTONS:
            say({"r": "b%d" % button})
        note_pressed()

def release_all(keep=()):
    """Let go of everything pressed, but the buttons in keep: a held button a batch leaves down for the next call
    (CA-K11), which stays in the pressed set, the note and the owner's mirror."""
    keys = list(PRESSED_KEYS)
    buttons = [b for b in PRESSED_BUTTONS if b not in keep]
    let_go = [b for b in LET_GO if b not in buttons]
    del LET_GO[:]
    for b in reversed(buttons):
        xtst.XTestFakeButtonEvent(dpy, b, 0, 0)
    for kc in reversed(keys):
        xtst.XTestFakeKeyEvent(dpy, kc, 0, 0)
    del PRESSED_KEYS[:]
    PRESSED_BUTTONS[:] = [b for b in PRESSED_BUTTONS if b in keep]
    DRAGS[:] = [one for one in DRAGS if one["button"] in keep]
    if not PRESSED_BUTTONS:
        HOLD["idle"] = None
    x11.XSync(dpy, 0)
    note_pressed()
    if (keys or buttons) and not keep:
        say({"r": "*"})
    elif keys or buttons:
        for kc in set(keys):
            say({"r": "k%d" % kc})
        for b in set(buttons):
            say({"r": "b%d" % b})
    restore_keymap()
    return {"keys": [str(k) for k in keys], "buttons": [str(b) for b in let_go + buttons]}

def remap_note():
    return os.path.join(STATE, "x11-keymap.json") if STATE else None

def remap(kc, sym, per):
    # Noted before it is made, so a helper killed before it puts the key back leaves the next one able to (design §12.3).
    note = remap_note()
    if note is not None:
        os.makedirs(os.path.dirname(note), mode=0o700, exist_ok=True)
        fd = os.open(note, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps({"display": display_name, "keycode": kc, "keysym": sym, "per": per}))
    arr = (KeySym * per)(*([sym, sym] + [0] * (per - 2)))
    x11.XChangeKeyboardMapping(dpy, kc, per, arr, 1)
    x11.XSync(dpy, 0)

def restore_keymap():
    if not REMAPPED:
        return
    for kc, row in list(REMAPPED.items()):
        arr = (KeySym * len(row))(*row)
        x11.XChangeKeyboardMapping(dpy, kc, len(row), arr, 1)
    REMAPPED.clear()
    x11.XSync(dpy, 0)
    note = remap_note()
    if note is not None:
        try:
            os.unlink(note)
        except OSError:
            pass

def restore_left_behind():
    """A remap a killed helper left: put it back if the key still carries what it was given, and say so."""
    note = remap_note()
    if note is None:
        return None
    try:
        with open(note) as f:
            left = json.load(f)
    except (OSError, ValueError):
        return None
    restored = False
    if left.get("display") == display_name:
        per = c_int()
        syms = x11.XGetKeyboardMapping(dpy, int(left["keycode"]), 1, byref(per))
        try:
            row = [syms[i] for i in range(per.value)]
        finally:
            x11.XFree(syms)
        if any(s == left["keysym"] for s in row) and all(s in (0, left["keysym"]) for s in row):
            arr = (KeySym * per.value)(*([0] * per.value))
            x11.XChangeKeyboardMapping(dpy, int(left["keycode"]), per.value, arr, 1)
            x11.XSync(dpy, 0)
            restored = True
    try:
        os.unlink(note)
    except OSError:
        pass
    return {"keycode": left.get("keycode"), "keysym": left.get("keysym"), "restored": restored}

def keycode_for(sym, state=None):
    """(keycode, needs shift, remapped) for a keysym, or None."""
    km, spare, per = state or keymap()
    if sym in km:
        kc, index = km[sym]
        return kc, index == 1, False, per
    return None

# ── stop: the file, the signal, the chord ───────────────────────────────────

STOP = {"why": None}
def on_usr2(signum, frame):
    STOP["why"] = "signal"
signal.signal(signal.SIGUSR2, on_usr2)
wake_r, wake_w = os.pipe()
os.set_blocking(wake_w, False)
signal.set_wakeup_fd(wake_w)

# Whether the batch running, or the last one, is the person's, as the broker says with it (design §8: a stop stops
# agents, never the person; W3B-84). The stop file then does not refuse it; a signal still stops what runs as it lands.
BATCH_PERSON = [False]

def stop_path(state=None):
    state = STATE if state is None else state
    return os.path.join(state, "access", "stop.json") if state else None

def stopped_by_file():
    if BATCH_PERSON[0]:
        return False
    path = stop_path()
    if path is None:
        return False
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return False
    except OSError:
        return True
    if not stat.S_ISREG(st.st_mode):
        return True
    try:
        with open(path) as f:
            state = json.load(f)
    except (OSError, ValueError):
        return True  # a stop this build cannot read is a stop, for everyone
    if state.get("schemaVersion") != 1:
        return True
    if state.get("global"):
        return True
    return any(one in (state.get("agents") or []) for one in PRINCIPALS)

def write_stop(by, state=None):
    """Widen the stop on disk as writeStop does: never narrow it."""
    path = stop_path(state)
    if path is None:
        return False
    folder = os.path.dirname(path)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    os.chmod(folder, 0o700)
    was = {}
    try:
        st = os.lstat(path)
        if stat.S_ISREG(st.st_mode):
            with open(path) as f:
                was = json.load(f)
            if was.get("schemaVersion") != 1:
                was = {}
    except (OSError, ValueError):
        was = {}
    state = {"schemaVersion": 1, "global": True, "agents": [a for a in (was.get("agents") or []) if isinstance(a, str)], "by": by,
             "at": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + ".%03dZ" % int((time.time() % 1) * 1000)}
    if isinstance(was.get("configurations"), dict):
        state["configurations"] = was["configurations"]
    tmp = "%s.%d.%d.tmp" % (path, os.getpid(), int(time.time() * 1000))
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(json.dumps(state) + "\n")
    os.rename(tmp, path)
    return True

def signal_helpers(state=None):
    state = STATE if state is None else state
    if not state:
        return []
    folder = os.path.join(state, "helpers")
    signalled = []
    try:
        names = os.listdir(folder)
    except OSError:
        return []
    for name in names:
        if not name.endswith(".json"):
            continue
        path = os.path.join(folder, name)
        try:
            st = os.lstat(path)
            if not stat.S_ISREG(st.st_mode):
                os.unlink(path)
                continue
            with open(path) as f:
                record = json.load(f)
        except (OSError, ValueError):
            try:
                os.unlink(path)
            except OSError:
                pass
            continue
        pid, start = record.get("pid"), record.get("start")
        if pid == os.getpid():
            continue
        if not isinstance(pid, int) or pid <= 0 or not isinstance(start, str) or process_start(pid) != start:
            try:
                os.unlink(path)
            except OSError:
                pass
            continue
        try:
            os.kill(pid, signal.SIGUSR2)
            signalled.append(pid)
        except OSError:
            pass
    return signalled

def plain_json(path):
    """A file's JSON, opened only if it is a plain file: never a pipe a stop could hang on (W2U-38)."""
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_NOFOLLOW", 0))
    with os.fdopen(fd) as f:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise OSError("not a plain file")
        return json.load(f)

def yam_clients():
    """The X clients of the other Yam helpers on this display (W4-51), as their records in this state's helpers' folder
    and in every registered state's say: a record counts only while its pid is the process that registered, by its
    start (W2U-64), and only for this display. Read here, asked of no broker."""
    found = set()
    for state in [STATE] + registered_states():
        if not state:
            continue
        folder = os.path.join(state, "helpers")
        try:
            names = os.listdir(folder)
        except OSError:
            continue
        for name in names:
            if not name.endswith(".json"):
                continue
            try:
                record = plain_json(os.path.join(folder, name))
            except (OSError, ValueError):
                continue
            pid, xclient = record.get("pid"), record.get("xclient")
            if not isinstance(xclient, int) or isinstance(xclient, bool) or record.get("display") != display_name:
                continue
            if isinstance(pid, int) and pid > 0 and isinstance(record.get("start"), str) and process_start(pid) == record.get("start"):
                found.add(xclient)
    return found

def registered_states():
    """Every broker state the stop registry names whose broker is still running, as yam stop finds them (design §8;
    W3B-69): read here, asked of no broker. A record that cannot be read is passed over; the registry is never changed."""
    if not REGISTRY:
        return []
    try:
        names = sorted(os.listdir(REGISTRY))
    except OSError:
        return []
    states = []
    for name in names:
        if not name.endswith(".json"):
            continue
        try:
            entry = plain_json(os.path.join(REGISTRY, name))
        except (OSError, ValueError):
            continue
        pid = entry.get("pid") if isinstance(entry, dict) else None
        state = entry.get("stateDir") if isinstance(entry, dict) else None
        if not isinstance(pid, int) or pid <= 0 or not isinstance(state, str) or not state:
            continue
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            continue  # a broker that is gone: its state is stopped by nobody, as yam stop leaves it
        except OSError:
            pass
        if state not in states:
            states.append(state)
    return states

ESCAPE_KC = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(b"Escape"))
CHORD_MASK = 4 | 8 | 1  # Control, Mod1 (Alt), Shift
LOCKS = [0, 2, 16, 2 | 16]  # none, Caps Lock, Num Lock (Mod2), both
CHORD = {"registered": False, "reason": None}

def grab_stop():
    ERRORS.clear()
    for extra in LOCKS:
        x11.XGrabKey(dpy, ESCAPE_KC, CHORD_MASK | extra, root, 0, 1, 1)
    x11.XSync(dpy, 0)
    if ERRORS:
        for extra in LOCKS:
            x11.XUngrabKey(dpy, ESCAPE_KC, CHORD_MASK | extra, root)
        x11.XSync(dpy, 0)
        CHORD["registered"], CHORD["reason"] = False, "Another program already uses Ctrl+Alt+Shift+Esc, so Yam's screen helper could not take it. If that program is the Yam app, the keys still stop agents; otherwise stop them from Yam or with yam stop."
    else:
        CHORD["registered"], CHORD["reason"] = True, None
    note_chord()
    return dict(CHORD)

def note_chord():
    """The chord's registration, in this helper's record (W3B-84 F6): what a view reads to say who holds the keys, and
    whether they stop agents, rather than blaming another program for Yam's own helper."""
    if RECORD is None:
        return
    try:
        record = plain_json(RECORD)
        record["chord"] = {"registered": CHORD["registered"], "reason": CHORD["reason"]} if CHORD["reason"] else {"registered": CHORD["registered"]}
        tmp = "%s.%d.tmp" % (RECORD, int(time.time() * 1000))
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(json.dumps(record) + "\n")
        os.rename(tmp, RECORD)
    except (OSError, ValueError):
        pass  # a record that cannot be rewritten still signals; only the note of the chord is lost

# ── a person's hand (CC-16; CA-D04) ─────────────────────────────────────────
# XInput 2 raw events whose source is not an XTEST device are a person's: XTEST is how this helper, and any other
# client, injects. A raw event reaches the root's selector even while another client holds a grab (XI 2.1). A person's
# hand stops a batch before its next event, letting go of everything it pressed, and refuses a batch for the grace
# period after it; idle, it lets go of a button held across calls (CA-K11). All of it here in the helper, so it holds
# with the broker's loop blocked (design §8). Which key or button is never said, only its kind.
PERSON_REASON = "Someone is using this computer's keyboard or mouse, so Yam stopped. Nothing more was sent; try again when they have stopped for 3 seconds."
PHYSICAL_GRACE_S = 3.0  # PHYSICAL_GRACE_MS in driver.ts
PHYSICAL_EVERY_S = 0.1  # the owner hears of a person's hand at most this often
XI_RAW_KEY_PRESS, XI_RAW_BUTTON_PRESS, XI_RAW_MOTION = 13, 15, 17
GENERIC_EVENT = 35
XI_ALL_DEVICES_ID, XI_ALL_MASTER_DEVICES_ID = 0, 1
XI_MASTER_POINTER, XI_MASTER_KEYBOARD, XI_SLAVE_POINTER, XI_SLAVE_KEYBOARD = 1, 2, 3, 4
PHYSICAL = {"watching": False, "opcode": None, "xtest": set(), "masters": set(), "last": 0.0, "said": 0.0, "seen": False, "by": "person"}
# The injection-free stand-in for a person's hand (CA-D04): Xvfb has no device a person moves, and anything a test
# injects goes through XTEST, which is exactly what is not a person. So a test shows the pause path by asking for one
# physical event of a kind here, which acts as one would. Only with YAM_TEST_PHYSICAL=1 in the helper's own environment,
# which the broker never sets; without it the op does not exist.
TEST_PHYSICAL = os.environ.get("YAM_TEST_PHYSICAL") == "1"

class XGenericEventCookie(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p),
                ("extension", c_int), ("evtype", c_int), ("cookie", c_uint), ("data", c_void_p)]
class XIValuatorState(ctypes.Structure):
    _fields_ = [("mask_len", c_int), ("mask", POINTER(ctypes.c_ubyte)), ("values", POINTER(ctypes.c_double))]
class XIRawEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p),
                ("extension", c_int), ("evtype", c_int), ("time", c_ulong), ("deviceid", c_int), ("sourceid", c_int),
                ("detail", c_int), ("flags", c_int), ("valuators", XIValuatorState), ("raw_values", POINTER(ctypes.c_double))]
class XIDeviceInfo(ctypes.Structure):
    _fields_ = [("deviceid", c_int), ("name", c_char_p), ("use", c_int), ("attachment", c_int), ("enabled", c_int),
                ("num_classes", c_int), ("classes", c_void_p)]
proto(x11.XGetEventData, c_int, c_void_p, POINTER(XGenericEventCookie))
proto(x11.XFreeEventData, None, c_void_p, POINTER(XGenericEventCookie))
if xi is not None:
    proto(xi.XIQueryVersion, c_int, c_void_p, POINTER(c_int), POINTER(c_int))
    proto(xi.XIQueryDevice, POINTER(XIDeviceInfo), c_void_p, c_int, POINTER(c_int))
    proto(xi.XIFreeDeviceInfo, None, POINTER(XIDeviceInfo))
    proto(xi.XISelectEvents, c_int, c_void_p, Window, POINTER(XIEventMask), c_int)

def physical_kind(evtype, detail):
    """What a person did, by kind only: buttons 4 to 7 are a wheel's (scroll). Never which key or button."""
    if evtype == XI_RAW_KEY_PRESS:
        return "key"
    if evtype == XI_RAW_BUTTON_PRESS:
        return "scroll" if 4 <= detail <= 7 else "button"
    if evtype == XI_RAW_MOTION:
        return "motion"
    return None

def on_physical(kind, now=None, by="person"):
    """One event of a person's hand, or of another program's XTEST input (by "another-program", W4-51): the grace
    period starts again, a running batch stops at its next checkpoint, and the owner hears of it, at most every
    PHYSICAL_EVERY_S. Whichever came last is the one a refusal names."""
    now = time.time() if now is None else now
    PHYSICAL["last"] = now
    PHYSICAL["seen"] = True
    PHYSICAL["by"] = by
    if now - PHYSICAL["said"] >= PHYSICAL_EVERY_S:
        PHYSICAL["said"] = now
        told = {"event": "physical", "kind": kind, "at": int(now * 1000)}
        if by != "person":
            told["by"] = by
        say(told)

def busy_reason():
    """What a batch stopped or refused for a pause is told: the person, or another program — never a person for a
    program's input (W4-51)."""
    return PROGRAM_REASON if PHYSICAL["by"] == "another-program" else PERSON_REASON

def on_raw(evtype, sourceid, detail, now=None):
    """A raw event: a person's when its source is neither an XTEST device (injected, ours or another client's) nor a
    master (no device of its own). Answers its kind, or None when it is not a person's."""
    if sourceid in PHYSICAL["xtest"] or sourceid in PHYSICAL["masters"]:
        return None
    kind = physical_kind(evtype, detail)
    if kind is not None:
        on_physical(kind, now)
    return kind

def person_busy(now=None):
    """A person's hand since the batch began, or within the grace period: no agent event may be sent."""
    now = time.time() if now is None else now
    return PHYSICAL["seen"] or (PHYSICAL["last"] > 0 and now - PHYSICAL["last"] < PHYSICAL_GRACE_S)

def test_hook(request):
    """The injection-free stand-in (see TEST_PHYSICAL): an answer when the op is allowed here, None when it is not."""
    if not TEST_PHYSICAL or request.get("op") != "physicalForTest":
        return None
    kind = request.get("kind")
    if kind not in ("key", "button", "motion", "scroll"):
        return {"id": request.get("id"), "ok": False, "error": "invalid", "message": "A physical event is a key, a button, a motion or a scroll."}
    on_physical(kind)
    return {"id": request.get("id"), "ok": True}

def devices_verdict(devices):
    """Whether a person's hand can be told apart, from the server's devices ((id, name, use) each): (watching, reason,
    the XTEST devices, the masters). Xvfb's own keyboard and mouse are slaves nothing feeds."""
    xtest = set(d for d, name, use in devices if "XTEST" in name)
    masters = set(d for d, name, use in devices if use in (XI_MASTER_POINTER, XI_MASTER_KEYBOARD))
    slaves = [name for d, name, use in devices if use in (XI_SLAVE_POINTER, XI_SLAVE_KEYBOARD) and "XTEST" not in name]
    fed = [name for name in slaves if not name.startswith("Xvfb ")]
    if not fed and slaves:
        return False, "This screen is a virtual one, with no keyboard or mouse of its own.", xtest, masters
    if not fed:
        return False, "This screen has no keyboard or mouse of its own.", xtest, masters
    return True, None, xtest, masters

def list_devices():
    count = c_int()
    info = xi.XIQueryDevice(dpy, XI_ALL_DEVICES_ID, byref(count))
    if not info:
        return []
    try:
        return [(info[i].deviceid, (info[i].name or b"").decode("utf-8", "replace"), info[i].use) for i in range(count.value)]
    finally:
        xi.XIFreeDeviceInfo(info)

# A person's hand from just before the watch began (W5-1304): a session opens at an agent's first call, and raw events
# are heard only once they are selected, so a move a moment before the batch could come before the watch and go
# unheard. The X server keeps, for each device, the time since its last event whoever was listening: SYNC's system
# counters "DEVICEIDLETIME <id>". They are read once, as the watch begins, for the person's devices only.
class XSyncValue(ctypes.Structure):
    _fields_ = [("hi", c_int), ("lo", c_uint)]
class XSyncSystemCounter(ctypes.Structure):
    _fields_ = [("name", c_char_p), ("counter", c_ulong), ("resolution", XSyncValue)]
SYNC_LIB = xext is not None and all(hasattr(xext, name) for name in ("XSyncQueryExtension", "XSyncInitialize", "XSyncListSystemCounters", "XSyncQueryCounter", "XSyncFreeSystemCounterList"))
if SYNC_LIB:
    proto(xext.XSyncQueryExtension, c_int, c_void_p, POINTER(c_int), POINTER(c_int))
    proto(xext.XSyncInitialize, c_int, c_void_p, POINTER(c_int), POINTER(c_int))
    proto(xext.XSyncListSystemCounters, POINTER(XSyncSystemCounter), c_void_p, POINTER(c_int))
    proto(xext.XSyncQueryCounter, c_int, c_void_p, c_ulong, POINTER(XSyncValue))
    proto(xext.XSyncFreeSystemCounterList, None, POINTER(XSyncSystemCounter))

def device_idle(devices):
    """Each device's idle time in ms, by id, from the server's DEVICEIDLETIME counters: {} where SYNC or the counters
    are not there."""
    if not SYNC_LIB or dpy is None:
        return {}
    event_base, error_base, major, minor = c_int(), c_int(), c_int(), c_int()
    if not xext.XSyncQueryExtension(dpy, byref(event_base), byref(error_base)) or not xext.XSyncInitialize(dpy, byref(major), byref(minor)):
        return {}
    wanted = set(d for d, name, use in devices)
    count = c_int()
    listed = xext.XSyncListSystemCounters(dpy, byref(count))
    if not listed:
        return {}
    idle = {}
    try:
        for i in range(count.value):
            name = (listed[i].name or b"").decode("ascii", "replace").split()
            if len(name) != 2 or name[0] != "DEVICEIDLETIME" or not name[1].isdigit() or int(name[1]) not in wanted:
                continue
            value = XSyncValue()
            if xext.XSyncQueryCounter(dpy, listed[i].counter, byref(value)):
                idle[int(name[1])] = ((value.hi & 0xFFFFFFFF) << 32) | value.lo
    finally:
        xext.XSyncFreeSystemCounterList(listed)
    return idle

# How far apart one read of the counters says devices a single server-wide reset touched: a read takes a few ms (W5-1400).
SAME_RESET_MS = 50

def heard_before(idle, devices, now=None):
    """The person's device used last, if within the grace period, as if its event had been heard then: the grace runs
    from it and the owner hears of it. Never an XTEST device or a master; the kind is the device's (a keyboard's is a
    key, a pointer's a motion), never which key."""
    now = time.time() if now is None else now
    last = None
    for d, name, use in devices:
        if use not in (XI_SLAVE_POINTER, XI_SLAVE_KEYBOARD) or d in PHYSICAL["xtest"] or d in PHYSICAL["masters"] or d not in idle:
            continue
        if last is None or idle[d] < last[0]:
            last = (idle[d], use)
    # A screen-saver reset (XResetScreenSaver, as xset s reset and video players send it) sets every device's counter at once, the
    # XTEST pair with the person's; a hand moves one device and its master, never the XTEST devices (W5-1400).
    if last is not None and len(idle) > 2 and any(d in idle for d in PHYSICAL["xtest"]) and all(abs(v - last[0]) <= SAME_RESET_MS for v in idle.values()):
        return
    if last is not None and last[0] < PHYSICAL_GRACE_S * 1000:
        on_physical("key" if last[1] == XI_SLAVE_KEYBOARD else "motion", now - last[0] / 1000.0)

def watch_physical():
    """Start hearing a person's hand (CA-D04): raw key presses, button presses and motion from every master's devices,
    selected on the root. Answers whether a person's input can be told from injected input here, and why not; and, in
    the same answer, whether another program's XTEST input can be told from the helper's own (W4-51), and why not —
    said once, here, for the session."""
    programs, why = watch_programs()
    told = {"programs": True} if programs else {"programs": False, "programsReason": why}
    def no(reason):
        return dict({"ok": True, "watching": False, "reason": reason}, **told)
    if PHYSICAL["watching"]:
        return dict({"ok": True, "watching": True}, **told)
    if xi is None:
        return no("A library Yam needs to hear the keyboard and mouse is not installed. Install it from your system's packages: on Debian and Ubuntu it is libxi6.")
    opcode, first_event, first_error = c_int(), c_int(), c_int()
    if not x11.XQueryExtension(dpy, b"XInputExtension", byref(opcode), byref(first_event), byref(first_error)):
        return no("This screen does not tell other programs when its keyboard and mouse are used.")
    major, minor = c_int(2), c_int(2)
    ERRORS.clear()
    if xi.XIQueryVersion(dpy, byref(major), byref(minor)) != 0 or (major.value, minor.value) < (2, 1):
        return no("This screen is too old to tell Yam about the keyboard and mouse while another program holds them.")
    devices = list_devices()
    watching, reason, xtest, masters = devices_verdict(devices)
    if not watching:
        return no(reason)
    bits = (ctypes.c_ubyte * 4)()
    for evtype in (XI_RAW_KEY_PRESS, XI_RAW_BUTTON_PRESS, XI_RAW_MOTION):
        bits[evtype >> 3] |= 1 << (evtype & 7)
    mask = XIEventMask(XI_ALL_MASTER_DEVICES_ID, 4, ctypes.cast(bits, POINTER(ctypes.c_ubyte)))
    ERRORS.clear()
    xi.XISelectEvents(dpy, root, byref(mask), 1)
    x11.XSync(dpy, 0)
    if ERRORS:
        return no("This screen refused to tell Yam when its keyboard and mouse are used.")
    PHYSICAL.update(watching=True, opcode=opcode.value, xtest=xtest, masters=masters)
    heard_before(device_idle(devices), devices)  # read once it hears raw events, so nothing falls between (W5-1304)
    return dict({"ok": True, "watching": True}, **told)

def on_generic(event):
    """An XInput 2 event the pump read: a raw event's source and kind, its data freed."""
    cookie = ctypes.cast(byref(event), POINTER(XGenericEventCookie)).contents
    if cookie.extension != PHYSICAL["opcode"] or not x11.XGetEventData(dpy, byref(cookie)):
        return
    try:
        if cookie.evtype in (XI_RAW_KEY_PRESS, XI_RAW_BUTTON_PRESS, XI_RAW_MOTION) and cookie.data:
            raw = ctypes.cast(cookie.data, POINTER(XIRawEvent)).contents
            on_raw(raw.evtype, raw.sourceid, raw.detail)
    finally:
        x11.XFreeEventData(dpy, byref(cookie))

# Another program's XTEST input (W4-51; the owner, 2026-10-25). XTEST is how this helper injects and how any other client
# can, so XInput 2 hears both from the same XTEST device and cannot tell them apart. X RECORD can: it names the client
# each XTEST FakeInput request came from, by the client's resource base. A request from a client that is neither this
# helper nor another Yam helper on this display (its record in the helpers' folders names its client) pauses an agent
# exactly as a person's hand does, and is named "another program", never a person. Recorded on a connection of its own
# and read on the helper's own loop, so it holds with the broker's loop blocked (design §8). Where RECORD cannot be read
# the watch's answer says so, once; where the helper's own client cannot be told, nothing is recorded, so Yam's own
# input never pauses Yam.
PROGRAM_REASON = "Another program is sending keys or clicks to this computer, so Yam stopped. Nothing more was sent; try again when it has stopped for 3 seconds."
X_FAKE_INPUT = 2  # X_XTestFakeInput: XTEST's minor opcode for an injected event
RECORD_FROM_CLIENT, RECORD_ALL_CLIENTS = 1, 3
KEY_PRESS, KEY_RELEASE, BUTTON_PRESS, BUTTON_RELEASE, MOTION_NOTIFY = 2, 3, 4, 5, 6
YAM_EVERY_S = 1.0  # which clients are Yam's is read again for one client at most this often
XREC = {"display": None, "context": None, "opcode": None, "own": None, "known": {}, "callback": None}

class XRecordRange8(ctypes.Structure):
    _fields_ = [("first", ctypes.c_ubyte), ("last", ctypes.c_ubyte)]
class XRecordRange16(ctypes.Structure):
    _fields_ = [("first", ctypes.c_ushort), ("last", ctypes.c_ushort)]
class XRecordExtRange(ctypes.Structure):
    _fields_ = [("ext_major", XRecordRange8), ("ext_minor", XRecordRange16)]
class XRecordRange(ctypes.Structure):
    _fields_ = [("core_requests", XRecordRange8), ("core_replies", XRecordRange8), ("ext_requests", XRecordExtRange),
                ("ext_replies", XRecordExtRange), ("delivered_events", XRecordRange8), ("device_events", XRecordRange8),
                ("errors", XRecordRange8), ("client_started", c_int), ("client_died", c_int)]
class XRecordInterceptData(ctypes.Structure):
    _fields_ = [("id_base", c_ulong), ("server_time", c_ulong), ("client_seq", c_ulong), ("category", c_int),
                ("client_swapped", c_int), ("data", POINTER(ctypes.c_ubyte)), ("data_len", c_ulong)]
RECORD_PROC = ctypes.CFUNCTYPE(None, c_void_p, POINTER(XRecordInterceptData))
RECORD_LIB = xtst is not None and all(hasattr(xtst, name) for name in ("XRecordCreateContext", "XRecordEnableContextAsync", "XRecordIdBaseMask"))
if RECORD_LIB:
    proto(xtst.XRecordQueryVersion, c_int, c_void_p, POINTER(c_int), POINTER(c_int))
    proto(xtst.XRecordIdBaseMask, c_ulong, c_void_p)
    proto(xtst.XRecordAllocRange, POINTER(XRecordRange))
    proto(xtst.XRecordCreateContext, c_ulong, c_void_p, c_int, POINTER(c_ulong), c_int, POINTER(POINTER(XRecordRange)), c_int)
    proto(xtst.XRecordEnableContextAsync, c_int, c_void_p, c_ulong, RECORD_PROC, c_void_p)
    proto(xtst.XRecordProcessReplies, None, c_void_p)
    proto(xtst.XRecordFreeData, None, POINTER(XRecordInterceptData))
    proto(x11.XCreatePixmap, c_ulong, c_void_p, Window, c_uint, c_uint, c_uint)
    proto(x11.XFreePixmap, c_int, c_void_p, c_ulong)

def program_kind(data):
    """What an XTEST FakeInput request does, by kind only, from its first bytes (opcode, minor, length, type, detail);
    None for any other request. Never which key or button."""
    if len(data) < 6 or data[0] != XREC["opcode"] or data[1] != X_FAKE_INPUT:
        return None
    kind, detail = data[4], data[5]
    if kind in (BUTTON_PRESS, BUTTON_RELEASE):
        return "scroll" if 4 <= detail <= 7 else "button"
    if kind == MOTION_NOTIFY:
        return "motion"
    return "key"  # a key, or an XInput device's event XTEST injects: input all the same

def ours(id_base, now):
    """Whether a client is this helper, or another Yam helper on this display: Yam's own input never pauses Yam. The
    helpers' records are read for one client at most every YAM_EVERY_S, so a burst does not read them per request."""
    if id_base == XREC["own"]:
        return True
    known = XREC["known"].get(id_base)
    if known is None or now - known[1] >= YAM_EVERY_S:
        known = (id_base in yam_clients(), now)
        XREC["known"][id_base] = known
    return known[0]

def on_intercept(id_base, category, data, now=None):
    """One request X RECORD saw. Another program's XTEST input pauses an agent as a person's hand does, named another
    program (W4-51). Answers its kind, or None when it is Yam's own, not input, or the helper's own client is unknown."""
    if category != RECORD_FROM_CLIENT or XREC["own"] is None:
        return None
    kind = program_kind(data)
    now = time.time() if now is None else now
    if kind is None or ours(id_base, now):
        return None
    on_physical(kind, now, "another-program")
    return kind

def on_record(closure, recorded):
    """X RECORD's callback, from XRecordProcessReplies on the helper's own loop: the request's first bytes, then freed."""
    try:
        one = recorded.contents
        if one.data and one.data_len > 0:
            on_intercept(one.id_base, one.category, bytes(bytearray(one.data[0:min(8, one.data_len * 4)])))
    except Exception:
        pass  # one record that cannot be read is passed over; the next is read
    finally:
        xtst.XRecordFreeData(recorded)

def own_id_base():
    """This helper's own client, as X RECORD names it: the resource base of a pixmap it makes, by RECORD's own mask.
    None when it cannot be told."""
    if not RECORD_LIB or not dpy:
        return None
    pixmap = x11.XCreatePixmap(dpy, root, 1, 1, x11.XDefaultDepth(dpy, 0))
    if not pixmap:
        return None
    try:
        return pixmap & xtst.XRecordIdBaseMask(dpy)
    finally:
        x11.XFreePixmap(dpy, pixmap)

def watch_programs():
    """Start recording every client's XTEST FakeInput requests on a connection of its own (W4-51). Answers (True, None),
    or (False, why) in a person's words."""
    if XREC["context"] is not None:
        return True, None
    if not RECORD_LIB:
        return False, "A library Yam needs to tell another program's keys and clicks from its own is not installed. Install it from your system's packages: on Debian and Ubuntu it is libxtst6."
    opcode, first_event, first_error = c_int(), c_int(), c_int()
    major, minor = c_int(1), c_int(13)
    blind = "This screen does not say which program sent its keys and clicks, so Yam cannot tell another program's from its own."
    if not x11.XQueryExtension(dpy, b"XTEST", byref(opcode), byref(first_event), byref(first_error)):
        return False, blind
    if not x11.XQueryExtension(dpy, b"RECORD", byref(c_int()), byref(c_int()), byref(c_int())) or not xtst.XRecordQueryVersion(dpy, byref(major), byref(minor)):
        return False, blind
    if XREC["own"] is None:
        XREC["own"] = own_id_base()
    if XREC["own"] is None:
        return False, "Yam could not tell its own connection to this screen, so it cannot tell another program's keys and clicks from its own."
    data = x11.XOpenDisplay(display_name.encode() if display_name else None)
    if not data:
        return False, blind
    ranges = xtst.XRecordAllocRange()
    if not ranges:
        x11.XCloseDisplay(data)
        return False, blind
    ranges.contents.ext_requests.ext_major.first = ranges.contents.ext_requests.ext_major.last = opcode.value
    ranges.contents.ext_requests.ext_minor.first = ranges.contents.ext_requests.ext_minor.last = X_FAKE_INPUT
    clients = (c_ulong * 1)(RECORD_ALL_CLIENTS)
    ERRORS.clear()
    context = xtst.XRecordCreateContext(dpy, 0, clients, 1, (POINTER(XRecordRange) * 1)(ranges), 1)
    x11.XFree(ranges)
    x11.XSync(dpy, 0)
    callback = RECORD_PROC(on_record)
    if not context or ERRORS or not xtst.XRecordEnableContextAsync(data, context, callback, None):
        x11.XCloseDisplay(data)
        return False, "This screen refused to say which program sent its keys and clicks, so Yam cannot tell another program's from its own."
    XREC.update(display=data, context=context, opcode=opcode.value, callback=callback)
    return True, None

def record_pending():
    """What X RECORD has recorded since, each through on_record: called on every turn of the helper's loop and at each
    checkpoint of a batch, so another program's input stops a batch before its next event."""
    if XREC["display"] is not None:
        xtst.XRecordProcessReplies(XREC["display"])

def record_fd():
    return x11.XConnectionNumber(XREC["display"]) if XREC["display"] is not None else None
# ── end of a person's hand ──────────────────────────────────────────────────

def chord_pressed():
    pressed = False
    while x11.XPending(dpy) > 0:
        event = XEvent()
        x11.XNextEvent(dpy, byref(event))
        if event.type == 2 and event.xkey.keycode == ESCAPE_KC and (event.xkey.state & CHORD_MASK) == CHORD_MASK:
            pressed = True
        elif event.type == GENERIC_EVENT and PHYSICAL["opcode"] is not None:
            on_generic(event)  # a person's hand (CC-16)
        elif event.type in (SELECTION_REQUEST, SELECTION_CLEAR, SELECTION_NOTIFY):
            on_x_event(ctypes.cast(byref(event), POINTER(XAnyEvent)).contents)  # the clipboard (CA-D06)
    return pressed

def on_chord():
    # Without waiting for anything else (design §8): let go, write the stop, tell the others. A drag goes back first and
    # lets go at its origin (§12.1); no Escape of the helper's own, as the person's chord holds Escape (W3B-68).
    let_go_of_drag(escape=False)
    released = release_all()
    # Named as every view names them on Linux (W5-222; screens' stopKeysShown), so the record reads as they do.
    by = "The stop keys (Ctrl+Alt+Shift+Esc)"
    wrote = write_stop(by)
    others = signal_helpers()
    # Then every other state the registry names, each written and its helpers signalled, as yam stop does (W3B-69):
    # with two brokers the chord stopped only its own. One that will not take the stop stops none of the rest (W1B-11).
    own = os.path.realpath(STATE) if STATE else None
    states = []
    for state in registered_states():
        if os.path.realpath(state) == own:
            continue
        try:
            if write_stop(by, state):
                states.append(state)
        except (OSError, ValueError):
            pass
        others += signal_helpers(state)
    say({"event": "stop-chord", "wrote": wrote, "states": states, "signalled": others, "released": released, "at": time.time()})

# ── standard input, read between events ─────────────────────────────────────

STDIN = sys.stdin.fileno()
os.set_blocking(STDIN, False)
BUFFER = [b""]
QUEUE = []
CLOSED = [False]
CONTROL = {"cancel": False}
# Runs cancelled by id, kept until each ends: a cancel can arrive before its run begins (W3A-86).
CANCELLED = set()
RUNNING = [None]

def pump(timeout=0.0):
    """Read what is waiting on standard input and the X connection; act on control lines at once."""
    fds = [STDIN, wake_r, x11.XConnectionNumber(dpy)] if not CLOSED[0] else [wake_r, x11.XConnectionNumber(dpy)]
    if record_fd() is not None:
        fds.append(record_fd())  # another program's XTEST input (W4-51)
    try:
        ready, _, _ = select.select(fds, [], [], timeout)
    except InterruptedError:
        ready = []
    if wake_r in ready:
        try:
            os.read(wake_r, 64)
        except OSError:
            pass
    if STDIN in ready and not CLOSED[0]:
        try:
            chunk = os.read(STDIN, 65536)
        except BlockingIOError:
            chunk = None
        if chunk == b"":
            CLOSED[0] = True
        elif chunk:
            BUFFER[0] += chunk
            while b"\n" in BUFFER[0]:
                line, BUFFER[0] = BUFFER[0].split(b"\n", 1)
                if not line.strip():
                    continue
                try:
                    request = json.loads(line)
                except ValueError:
                    say({"ok": False, "error": "not-json", "message": "That line is not JSON."})
                    continue
                if not isinstance(request, dict):
                    say({"ok": False, "error": "not-a-request", "message": "A request is a JSON object."})
                    continue
                if request.get("op") == "touch":
                    LAST_REQUEST[0] = time.time()  # the holder's call: what the held button's idle bound counts (CA-K11, W4-06)
                    say({"id": request.get("id"), "ok": True})
                elif request.get("op") == "cancel":
                    if isinstance(request.get("run"), int):
                        CANCELLED.add(request["run"])
                    else:
                        CONTROL["cancel"] = True  # names no run: the one running now
                    say({"id": request.get("id"), "ok": True})
                elif request.get("op") == "release":
                    let_go_of_drag()  # a held button after a move goes back first, and lets go there (design §12.1)
                    say({"id": request.get("id"), "ok": True, "released": release_all()})
                else:
                    # The injection-free stand-in for a person's hand, there only with YAM_TEST_PHYSICAL=1 (CA-D04): read
                    # here, as a cancel is, so it lands in a running batch; without the variable it is queued, unknown.
                    hooked = test_hook(request)
                    if hooked is not None:
                        say(hooked)
                    else:
                        QUEUE.append(request)
    record_pending()  # another program's XTEST input, before the next event (W4-51)
    if x11.XPending(dpy) > 0 and chord_pressed():
        STOP["why"] = "chord"
        on_chord()

LAST_BEAT = [0.0]
def beat():
    now = time.time()
    if now - LAST_BEAT[0] >= 0.25:
        LAST_BEAT[0] = now
        say({"beat": now})

class Abandon(Exception):
    def __init__(self, code, reason, **extra):
        Exception.__init__(self, reason)
        self.code, self.reason, self.extra = code, reason, extra

def checkpoint():
    """Between events and every 10 ms of a wait: a stop, a cancellation, the owner gone."""
    pump(0)
    beat()
    if CLOSED[0]:
        raise Abandon("DRIVER_FAILED", "Its owner went away. Everything it held was released.")
    if STOP["why"] is not None or stopped_by_file():
        STOP["why"] = STOP["why"] or "file"
        raise Abandon("ACCESS_STOPPED", "Agents were stopped by a person. Nothing more was sent.")
    if CONTROL["cancel"] or (RUNNING[0] is not None and RUNNING[0] in CANCELLED):
        raise Abandon("CANCELLED", "Cancelled. Nothing more was sent.")
    if person_busy():
        raise Abandon("CONTROL_BUSY", busy_reason())  # a person's hand, or another program's input (W4-51): before the batch's first event, or its next (CC-16)

def pause(ms):
    until = time.time() + ms / 1000.0
    while True:
        checkpoint()
        left = until - time.time()
        if left <= 0:
            return
        pump(min(0.01, left))

# ── the clipboard and windows (CA-D06) ─────────────────────────────────────

class XSelectionRequestEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("owner", Window),
                ("requestor", Window), ("selection", Atom), ("target", Atom), ("property", Atom), ("time", c_ulong)]
class XSelectionEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("requestor", Window),
                ("selection", Atom), ("target", Atom), ("property", Atom), ("time", c_ulong)]
class XSelectionClearEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", Window),
                ("selection", Atom), ("time", c_ulong)]
class XClientMessageEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", Window),
                ("message_type", Atom), ("format", c_int), ("l", ctypes.c_long * 5)]
class XPropertyEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", Window),
                ("atom", Atom), ("time", c_ulong), ("state", c_int)]
class XAnyEvent(ctypes.Union):
    _fields_ = [("type", c_int), ("xselectionrequest", XSelectionRequestEvent), ("xselection", XSelectionEvent),
                ("xselectionclear", XSelectionClearEvent), ("xclient", XClientMessageEvent), ("xproperty", XPropertyEvent),
                ("pad", ctypes.c_long * 24)]

proto(x11.XCreateWindow, Window, c_void_p, Window, c_int, c_int, c_uint, c_uint, c_uint, c_int, c_uint, c_void_p, c_ulong, c_void_p)
proto(x11.XSetSelectionOwner, c_int, c_void_p, Atom, Window, c_ulong)
proto(x11.XGetSelectionOwner, Window, c_void_p, Atom)
proto(x11.XConvertSelection, c_int, c_void_p, Atom, Atom, Atom, Window, c_ulong)
proto(x11.XChangeProperty, c_int, c_void_p, Window, Atom, Atom, c_int, c_int, c_void_p, c_int)
proto(x11.XCheckTypedWindowEvent, c_int, c_void_p, Window, c_int, c_void_p)
proto(x11.XDeleteProperty, c_int, c_void_p, Window, Atom)
proto(x11.XSendEvent, c_int, c_void_p, Window, c_int, ctypes.c_long, c_void_p)
proto(x11.XMoveWindow, c_int, c_void_p, Window, c_int, c_int)
proto(x11.XResizeWindow, c_int, c_void_p, Window, c_uint, c_uint)
proto(x11.XRaiseWindow, c_int, c_void_p, Window)
proto(x11.XMapWindow, c_int, c_void_p, Window)
proto(x11.XSetInputFocus, c_int, c_void_p, Window, c_int, c_ulong)
proto(x11.XIconifyWindow, c_int, c_void_p, Window, c_int)
proto(x11.XMaxRequestSize, ctypes.c_long, c_void_p)
proto(x11.XExtendedMaxRequestSize, ctypes.c_long, c_void_p)

A_CLIPBOARD = atom("CLIPBOARD")
A_TARGETS = atom("TARGETS")
A_TEXT = atom("TEXT")
A_STRING = 31  # XA_STRING
A_ATOM = 4  # XA_ATOM
A_INCR = atom("INCR")
A_YAM_CLIP = atom("_YAM_CLIPBOARD")
A_NET_ACTIVE = atom("_NET_ACTIVE_WINDOW")
A_YAM_TIME = atom("_YAM_TIME")
PROPERTY_NOTIFY = 28
A_NET_STATE = atom("_NET_WM_STATE")
A_MAX_V = atom("_NET_WM_STATE_MAXIMIZED_VERT")
A_MAX_H = atom("_NET_WM_STATE_MAXIMIZED_HORZ")
A_HIDDEN = atom("_NET_WM_STATE_HIDDEN")
A_MOVERESIZE = atom("_NET_MOVERESIZE_WINDOW")
A_NET_CLOSE = atom("_NET_CLOSE_WINDOW")
A_PROTOCOLS = atom("WM_PROTOCOLS")
A_DELETE = atom("WM_DELETE_WINDOW")
A_NORMAL_HINTS = atom("WM_NORMAL_HINTS")
SELECTION_REQUEST, SELECTION_CLEAR, SELECTION_NOTIFY = 30, 29, 31
CLIENT_MESSAGE = 33
# SubstructureNotifyMask | SubstructureRedirectMask: how a request reaches the window manager (EWMH).
TO_WM = (1 << 19) | (1 << 20)

# What the helper holds on the clipboard (design §14.1; CC-10). CLIPBOARD only, never PRIMARY: PRIMARY is what a person
# last selected with the mouse and pastes with a middle click, and the operation is "the clipboard", the one a person
# copies to and pastes from with keys. X keeps no copy itself: the text lives in the program that owns the selection,
# here this helper, and is handed to whoever asks until another client takes the selection or the helper ends. A desktop
# that keeps the clipboard takes a copy then: on GNOME, mutter owns CLIPBOARD after the helper ends (W5-1412).
CLIP = {"window": None, "text": None, "taken": 0}
NOTIFIED = []  # SelectionNotify events for the helper's own reads, as the pump meets them
KEPT = ("Until another program copies something. While this screen session is open, Yam's helper holds the text and "
        "hands it to any program that pastes; when it closes, a desktop that keeps the clipboard, as GNOME does, "
        "keeps a copy.")

def clip_window():
    """The helper's own window for the clipboard: InputOnly and never mapped, so no window table lists it and no point
    reaches it; made the first time the clipboard is used, so a helper that never uses it is as it was."""
    if CLIP["window"] is None:
        CLIP["window"] = x11.XCreateWindow(dpy, root, -10, -10, 1, 1, 0, 0, 2, None, 0, None)  # InputOnly, CopyFromParent
        x11.XSelectInput(dpy, CLIP["window"], 1 << 22)  # PropertyChangeMask
        x11.XSync(dpy, 0)
    return CLIP["window"]

def owns_clipboard():
    return CLIP["window"] is not None and CLIP["text"] is not None and x11.XGetSelectionOwner(dpy, A_CLIPBOARD) == CLIP["window"]

def on_x_event(event):
    """An X event the pump read that is not the stop chord: a paste asking for the helper's text, the clipboard taken by
    another program, or the answer to the helper's own read."""
    if event.type == SELECTION_REQUEST:
        serve_selection(event.xselectionrequest)
    elif event.type == SELECTION_CLEAR:
        if event.xselectionclear.selection == A_CLIPBOARD and event.xselectionclear.window == CLIP["window"]:
            CLIP["text"] = None  # another program copied: what the helper held is no longer on the clipboard
    elif event.type == SELECTION_NOTIFY:
        one = event.xselection
        NOTIFIED.append((one.requestor, one.selection, one.target, one.property))

def serve_selection(request):
    """Hand the clipboard's text to a program that pastes (ICCCM §2.2): TARGETS, UTF8_STRING, TEXT and STRING; any other
    target is refused with no property, as the convention says."""
    reply = XAnyEvent()
    reply.xselection.type = SELECTION_NOTIFY
    reply.xselection.requestor = request.requestor
    reply.xselection.selection = request.selection
    reply.xselection.target = request.target
    reply.xselection.time = request.time
    reply.xselection.property = 0
    prop_atom = request.property or request.target  # an obsolete client names no property: the target is used
    text = CLIP["text"]
    if request.selection == A_CLIPBOARD and request.owner == CLIP["window"] and text is not None:
        ERRORS.clear()
        if request.target == A_TARGETS:
            atoms = (c_ulong * 4)(A_TARGETS, A_UTF8, A_TEXT, A_STRING)
            x11.XChangeProperty(dpy, request.requestor, prop_atom, A_ATOM, 32, 0, ctypes.cast(atoms, c_void_p), 4)
            reply.xselection.property = prop_atom
        elif request.target in (A_UTF8, A_TEXT, A_STRING):
            data = text.encode("utf-8") if request.target != A_STRING else text.encode("latin-1", "replace")
            kind = A_STRING if request.target == A_STRING else A_UTF8
            x11.XChangeProperty(dpy, request.requestor, prop_atom, kind, 8, 0, ctypes.c_char_p(data), len(data))
            reply.xselection.property = prop_atom
        x11.XSync(dpy, 0)
        if ERRORS:
            reply.xselection.property = 0  # the requestor went away, or would not take it
    x11.XSendEvent(dpy, request.requestor, 0, 0, ctypes.cast(byref(reply), c_void_p))
    x11.XFlush(dpy)

def largest_property():
    """The most bytes one property change may carry, with room for the request's own header."""
    words = x11.XExtendedMaxRequestSize(dpy) or x11.XMaxRequestSize(dpy)
    return words * 4 - 64

def clipboard_write(text):
    if not isinstance(text, str):
        return {"ok": False, "error": "bad-request", "message": "A write needs the text."}
    if len(text.encode("utf-8")) > largest_property():
        return {"ok": False, "error": "too-large", "message": "That text is larger than this X server takes in one piece. Nothing was copied."}
    window = clip_window()
    CLIP["text"] = text
    x11.XSetSelectionOwner(dpy, A_CLIPBOARD, window, 0)
    x11.XSync(dpy, 0)
    if x11.XGetSelectionOwner(dpy, A_CLIPBOARD) != window:
        CLIP["text"] = None
        return {"ok": False, "error": "not-taken", "message": "The X server did not let Yam's helper hold the clipboard. Nothing was copied."}
    CLIP["taken"] = time.time()
    return {"ok": True, "kept": KEPT}

def read_whole(window, prop_atom):
    """A property in one piece, deleted once read: (type, bytes), or None when there is none."""
    actual, fmt, nitems, after, data = Atom(), c_int(), c_ulong(), c_ulong(), POINTER(ctypes.c_ubyte)()
    ERRORS.clear()
    status = x11.XGetWindowProperty(dpy, window, prop_atom, 0, 1 << 22, 1, AnyPropertyType, byref(actual), byref(fmt), byref(nitems), byref(after), byref(data))
    if status != 0 or actual.value == 0 or not data:
        if data:
            x11.XFree(data)
        return None
    try:
        size = nitems.value * (fmt.value // 8 if fmt.value != 32 else ctypes.sizeof(c_ulong))
        return actual.value, bytes(ctypes.cast(data, POINTER(ctypes.c_ubyte * size)).contents) if size else b""
    finally:
        x11.XFree(data)

def convert(window, target, until):
    """Ask the clipboard's owner for its text as target, and wait for the answer: the property's type and bytes, None
    when the owner has no such form, or False when it did not answer in time."""
    NOTIFIED[:] = []
    x11.XDeleteProperty(dpy, window, A_YAM_CLIP)
    x11.XConvertSelection(dpy, A_CLIPBOARD, target, A_YAM_CLIP, window, 0)
    x11.XFlush(dpy)
    while time.time() < until:
        pump(0.01)
        for (requestor, selection, got, prop_atom) in NOTIFIED:
            if requestor == window and selection == A_CLIPBOARD and got == target:
                NOTIFIED[:] = []
                if not prop_atom:
                    return None
                return read_whole(window, prop_atom) or (target, b"")
    return False

def clipboard_read(own_only=False):
    owner_window = x11.XGetSelectionOwner(dpy, A_CLIPBOARD)
    if not owner_window:
        return {"ok": True}  # nobody holds the clipboard: it is empty
    if owns_clipboard():
        return {"ok": True, "text": CLIP["text"], "owner": identity(os.getpid())}
    if own_only:
        # A write's read-back (W4-75): another program holds it, and is not asked for its text (no SelectionRequest).
        return {"ok": True, "elsewhere": True}
    owner = Owners().of(owner_window)
    window = clip_window()
    until = time.time() + 1.0
    got = convert(window, A_UTF8, until)
    if got is None:
        got = convert(window, A_STRING, until)
    if got is False:
        return {"ok": False, "error": "no-answer", "message": "The program that holds the clipboard did not hand over its text within a second."}
    answer = {"ok": True}
    if owner is not None:
        answer["owner"] = owner
    if got is None:
        return answer  # it holds something, but nothing that is text
    kind, data = got
    if kind == A_INCR:
        # Sent in pieces (ICCCM's INCR): large text, which this helper does not gather yet.
        return {"ok": False, "error": "in-pieces", "message": "The program that holds the clipboard sends its text in pieces, because it is large, and Yam does not read it that way yet."}
    answer["text"] = data.decode("latin-1") if kind == A_STRING else data.decode("utf-8", "replace")
    return answer

def top_of(window):
    up = ancestry(window)
    return up[0] if up else None

def window_row(window, with_titles=False):
    """The window as the window table has it (WindowInfo), when it is an application's window the table names."""
    top = top_of(window)
    attrs = attributes(top) if top is not None else None
    if attrs is None:
        return None
    owners = Owners()
    row = row_of(top, attrs, wm_client(owners), owners, with_titles)
    return row if row is not None and row["id"] == hexid(window) else None

def window_status(window):
    """A window's bounds and state now (CA-D06), what a change is read back from: closed when it is gone; minimised by
    ICCCM's WM_STATE (Iconic) or EWMH's hidden state; maximised when EWMH says both ways; focused by EWMH's active
    window where a window manager runs, else by the X server's own input focus."""
    if attributes(window) is None or top_of(window) is None:
        return {"ok": True, "state": "closed", "focused": False}
    row = window_row(window, True)
    states = prop(window, A_NET_STATE) or []
    wm_state = prop(window, A_WM_STATE)
    state = "normal"
    if (wm_state and wm_state[0] == 3) or A_HIDDEN in states:
        state = "minimized"
    elif A_MAX_V in states and A_MAX_H in states:
        state = "maximized"
    if wm_client(Owners()) is not None:
        active = prop(root, A_NET_ACTIVE)
        focused = bool(active) and active[0] == window
    else:
        focus, revert = Window(), c_int()
        x11.XGetInputFocus(dpy, byref(focus), byref(revert))
        chain = ancestry(focus.value) if focus.value not in (0, 1) else None
        focused = bool(chain) and window in chain
    answer = {"ok": True, "state": state, "focused": focused}
    if row is not None:
        answer["window"] = row
    return answer

def to_wm(window, message, values):
    """A request to the window manager about a window (EWMH): a client message to the root, with source indication 2,
    a tool acting for a person, where the message has one."""
    event = XAnyEvent()
    event.xclient.type = CLIENT_MESSAGE
    event.xclient.window = window
    event.xclient.message_type = message
    event.xclient.format = 32
    for i, value in enumerate(values):
        event.xclient.l[i] = value
    x11.XSendEvent(dpy, root, 0, TO_WM, ctypes.cast(byref(event), c_void_p))

def allowed_size(width, height, hints):
    """The size a window manager gives a window asked to be width x height (ICCCM 4.1.2.3; W4-72): no smaller than the
    smallest and no larger than the largest its application's WM_NORMAL_HINTS give, each only where its flag says it is
    set (PMinSize 16, PMaxSize 32; a largest of 0 is none). A fixed-size dialog's are the same, and it keeps its size.
    With no smallest, the base size stands in for it where one is set (PBaseSize 256), as ICCCM says (W4-116)."""
    if not hints or len(hints) < 9:
        return width, height
    flags = hints[0]
    if flags & 16:
        width, height = max(width, hints[5]), max(height, hints[6])
    elif flags & 256 and len(hints) >= 17:
        width, height = max(width, hints[15]), max(height, hints[16])
    if flags & 32:
        width = min(width, hints[7]) if hints[7] > 0 else width
        height = min(height, hints[8]) if hints[8] > 0 else height
    return width, height

def politely_closable(window):
    return A_DELETE in (prop(window, A_PROTOCOLS) or [])

NO_WM = ("There is no window manager on this screen, and minimising, maximising and restoring a window are what a window "
         "manager does. Nothing was sent.")
NO_CLOSE = ("That window does not offer to be closed (it does not take WM_DELETE_WINDOW), and Yam does not force a "
            "program off the screen. Nothing was sent.")

TIME = {"window": None}

def time_window():
    """The helper's own window for the server's time (W5-1106): InputOnly and never mapped, so no window table lists it
    and no point reaches it; made the first time the keyboard is given back."""
    if TIME["window"] is None:
        TIME["window"] = x11.XCreateWindow(dpy, root, -10, -10, 1, 1, 0, 0, 2, None, 0, None)  # InputOnly, CopyFromParent
        x11.XSelectInput(dpy, TIME["window"], 1 << 22)  # PropertyChangeMask
        x11.XSync(dpy, 0)
    return TIME["window"]

def server_time():
    """The X server's time now (ICCCM 2.1): nothing appended to a property of the helper's own window, whose
    PropertyNotify carries the time. CurrentTime (0) when none comes within 200 ms."""
    window = time_window()
    x11.XChangeProperty(dpy, window, A_YAM_TIME, A_YAM_TIME, 8, 2, None, 0)  # PropModeAppend, nothing appended
    x11.XSync(dpy, 0)
    event = XAnyEvent()
    for _ in range(20):
        if x11.XCheckTypedWindowEvent(dpy, window, PROPERTY_NOTIFY, byref(event)):
            return event.xproperty.time
        time.sleep(0.01)
    return 0

def shell_window():
    """The window the keys go to while the shell's overview holds the keyboard (YB-35): the window manager's own, which
    _NET_SUPPORTING_WM_CHECK names, when its process is the shell's the request named. Marked so, since it is never a
    window the keyboard is given back to. None otherwise."""
    shell = shell_holding()
    named = prop(root, A_SUPPORTING)
    if shell is None or not named:
        return None
    owners = Owners()
    owner = owners.of(named[0])
    if owner is None or owner.get("pid") != shell.get("pid") or owner.get("start") != shell.get("start"):
        return None
    one = brief(named[0], owners)
    one["shellHolds"] = True
    return one

def focused_row(window):
    """The window the server gives a key to, as a WindowInfo, and, where it is one inside an application's window (GTK's
    1x1 focus window inside gedit's), that application's window as the window list names it (W5-1132): the window the
    keyboard is given back to (W5-1106), and read back by."""
    owners = Owners()
    one = brief(window, owners)
    up = ancestry(window)
    if up:
        application = reached(up, wm_client(owners), owners)[1]
        if application is not None and application != window:
            one["application"] = hexid(application)
    return one

def give_keyboard(request):
    """The keyboard given back to one window an agent asked to type into (W5-1106; the owner, 2026-11-04: "Give the
    keyboard back"), after the person answered Yam in its own window, which took it. With a window manager,
    _NET_ACTIVE_WINDOW from a tool acting for a person, with the server's time now; without one, the window raised and
    given the input focus at that time. Its owner is checked against the guard's windows, which name its application
    alone. Nothing is typed; whether it took is read back by the caller."""
    try:
        window = int(str(request.get("window")), 16)
    except ValueError:
        return {"ok": True, "sent": False, "code": "INVALID_ARGUMENT", "reason": "That is not a window id. Nothing was sent."}
    guard = request.get("guard") or {}
    when = server_time()
    with Grabbed():
        attrs = attributes(window)
        if attrs is None or top_of(window) is None:
            return {"ok": True, "sent": False, "code": "STALE_REFERENCE", "reason": "That window is not there any more. Nothing was sent."}
        row = window_row(window)
        if row is None:
            return {"ok": True, "sent": False, "code": "OUT_OF_SCOPE", "reason": "That id is part of a window, not an application's window as the window list names it. Nothing was sent."}
        refused = covers(row, guard.get("windows") or {}, guard.get("excluded") or {}, guard.get("sensitive"))
        if refused is not None:
            code, reason = WHY[refused]
            return {"ok": True, "sent": False, "code": code, "reason": reason + " Nothing was sent."}
        if wm_client(Owners()) is not None:
            to_wm(window, A_NET_ACTIVE, [2, when, 0])
        elif attrs.map_state != 2:
            return {"ok": True, "sent": False, "code": "NOT_TAKEN", "reason": "That window is not shown, so it cannot have the keyboard. Nothing was sent."}
        else:
            x11.XRaiseWindow(dpy, window)
            x11.XSetInputFocus(dpy, window, 2, when)  # RevertToParent, at the server's time
        x11.XSync(dpy, 0)
    return {"ok": True, "sent": True}

def change_window(request):
    """One change to a window (CA-D06), its owner checked against the guard set's windows inside one XGrabServer, as an
    event is (§12.4), and sent: through the window manager where one runs (EWMH), directly where X lets any client do it
    when none does — a move, a resize kept to the window's size hints, the keyboard, a polite close — and refused in
    words for what only a window manager does. Whether it took is read back by the caller (window_status); nothing is
    verified here."""
    try:
        window = int(str(request.get("window")), 16)
    except ValueError:
        return {"ok": True, "sent": False, "code": "INVALID_ARGUMENT", "reason": "That is not a window id. Nothing was sent."}
    change = request.get("change") or {}
    action = change.get("action")
    guard = request.get("guard") or {}
    with Grabbed():
        attrs = attributes(window)
        if attrs is None or top_of(window) is None:
            return {"ok": True, "sent": False, "code": "STALE_REFERENCE", "reason": "That window is not there any more. Nothing was sent."}
        row = window_row(window)
        if row is None:
            return {"ok": True, "sent": False, "code": "OUT_OF_SCOPE", "reason": "That id is part of a window, not an application's window as the window list names it. Nothing was sent."}
        refused = covers(row, guard.get("windows") or {}, guard.get("excluded") or {}, guard.get("sensitive"))
        if refused is not None:
            code, reason = WHY[refused]
            return {"ok": True, "sent": False, "code": code, "reason": reason + " Nothing was changed."}
        if row.get("overrideRedirect"):
            return {"ok": True, "sent": False, "code": "OUT_OF_SCOPE", "reason": "That is a menu or a pop-up, which is not moved or closed as a window is. Nothing was sent."}
        wm = wm_client(Owners()) is not None
        bw = attrs.border_width
        ERRORS.clear()
        if action == "close":
            if not politely_closable(window):
                return {"ok": True, "sent": False, "code": "CANNOT_CLOSE", "reason": NO_CLOSE}
            if wm:
                to_wm(window, A_NET_CLOSE, [0, 2])
            else:
                event = XAnyEvent()
                event.xclient.type = CLIENT_MESSAGE
                event.xclient.window = window
                event.xclient.message_type = A_PROTOCOLS
                event.xclient.format = 32
                event.xclient.l[0], event.xclient.l[1] = A_DELETE, 0
                x11.XSendEvent(dpy, window, 0, 0, ctypes.cast(byref(event), c_void_p))
        elif action == "focus":
            if wm:
                to_wm(window, A_NET_ACTIVE, [2, 0, 0])
            elif attrs.map_state != 2:
                return {"ok": True, "sent": False, "code": "NOT_TAKEN", "reason": "That window is not shown, so it cannot have the keyboard. Nothing was sent."}
            else:
                x11.XRaiseWindow(dpy, window)
                x11.XSetInputFocus(dpy, window, 2, 0)  # RevertToParent, CurrentTime
        elif action == "move":
            x, y = int(change["to"]["x"]), int(change["to"]["y"])
            if wm:
                # StaticGravity: the application's own window lands at x, y, wherever the manager's frame goes.
                to_wm(window, A_MOVERESIZE, [10 | (1 << 8) | (1 << 9) | (2 << 12), x, y, 0, 0])
            else:
                x11.XMoveWindow(dpy, window, x, y)
        elif action == "resize":
            # The size asked for is the box the window table reports, its border included (W3A-11).
            w, h = int(change["size"]["width"]) - 2 * bw, int(change["size"]["height"]) - 2 * bw
            if w <= 0 or h <= 0:
                return {"ok": True, "sent": False, "code": "INVALID_ARGUMENT", "reason": "That size leaves nothing inside the window's border. Nothing was sent."}
            if wm:
                to_wm(window, A_MOVERESIZE, [10 | (1 << 10) | (1 << 11) | (2 << 12), 0, 0, w, h])
            else:
                # With none, the X server gives any window any size a client asks, whatever its application allows;
                # the helper keeps to its size hints as a window manager would (W4-72), and the caller's read-back
                # refuses a size the window did not take, with the size it has.
                w, h = allowed_size(w, h, prop(window, A_NORMAL_HINTS))
                x11.XResizeWindow(dpy, window, w, h)
        elif action in ("minimize", "maximize", "restore"):
            if not wm:
                return {"ok": True, "sent": False, "code": "NO_WINDOW_MANAGER", "reason": NO_WM}
            if action == "minimize":
                x11.XIconifyWindow(dpy, window, 0)
            elif action == "maximize":
                to_wm(window, A_NET_STATE, [1, A_MAX_V, A_MAX_H, 2, 0])
            else:
                to_wm(window, A_NET_STATE, [0, A_MAX_V, A_MAX_H, 2, 0])
                wm_state = prop(window, A_WM_STATE)
                if (wm_state and wm_state[0] == 3) or A_HIDDEN in (prop(window, A_NET_STATE) or []):
                    # Out of the minimised state: a map request the manager answers by showing it, and activation.
                    x11.XMapWindow(dpy, window)
                    to_wm(window, A_NET_ACTIVE, [2, 0, 0])
        else:
            return {"ok": True, "sent": False, "code": "INVALID_ARGUMENT", "reason": "There is no window action called %s. Nothing was sent." % plain(action)}
        x11.XSync(dpy, 0)
        if ERRORS:
            return {"ok": True, "sent": False, "code": "DRIVER_FAILED", "reason": "The X server refused the change (error %d). Nothing changed that Yam can tell." % ERRORS[0]}
    return {"ok": True, "sent": True}


# ── running a batch ────────────────────────────────────────────────────────

BUTTONS = {"left": 1, "middle": 2, "right": 3}
NAMES = {1: "left", 2: "middle", 3: "right"}
SCROLL = {"up": 4, "down": 5, "left": 6, "right": 7}

class Grabbed:
    def __enter__(self):
        x11.XGrabServer(dpy)
        return self
    def __exit__(self, *rest):
        x11.XSync(dpy, 0)
        x11.XUngrabServer(dpy)
        x11.XFlush(dpy)
        return False

def screen_size():
    return x11.XDisplayWidth(dpy, 0), x11.XDisplayHeight(dpy, 0)

def monitors_now():
    """The monitors on this screen (design §13.1; CA-D07): RandR 1.5's, the primary first as "primary", the rest by
    their names; one, the whole screen, where RandR lists fewer than two. An X root's origin is never negative.
    The first keeps its own name as "alias" beside "primary" (W5-62): with no primary flag it is the one nearest
    the top left, and xrandr lists it under its name."""
    w, h = screen_size()
    depth = x11.XDefaultDepth(dpy, 0)
    whole = [{"id": "primary", "name": "Screen 0", "bounds": {"x": 0, "y": 0, "width": w, "height": h}, "scaleFactor": 1, "depth": depth}]
    if not have_monitors:
        return whole
    n = c_int(0)
    got = xrandr.XRRGetMonitors(dpy, root, 1, byref(n))
    if not got:
        return whole
    try:
        rows = []
        for i in range(n.value):
            m = got[i]
            if m.width <= 0 or m.height <= 0:
                continue
            raw = x11.XGetAtomName(dpy, m.name) if m.name else None
            name = ctypes.string_at(raw).decode("utf-8", "replace") if raw else "Monitor %d" % i
            if raw:
                x11.XFree(raw)
            rows.append((not m.primary, m.y, m.x, name, {"x": m.x, "y": m.y, "width": m.width, "height": m.height}))
    finally:
        xrandr.XRRFreeMonitors(got)
    if len(rows) < 2:
        return whole
    rows.sort(key=lambda one: one[:3])
    out, taken = [], set(["primary"])
    for index, (_, _, _, name, bounds) in enumerate(rows):
        own = re.sub(r"[^a-z0-9._-]+", "-", name.lower()).strip("-")
        ident = "primary" if index == 0 else own or "monitor-%d" % index
        while index > 0 and ident in taken:
            ident += "-%d" % index
        taken.add(ident)
        row = {"id": ident, "name": name, "bounds": bounds, "scaleFactor": 1, "depth": depth}
        if index == 0 and own and own != "primary":
            row["alias"] = own
            taken.add(own)
        out.append(row)
    return out

def monitor_called(listed, wanted):
    """The monitor a display name names: "primary" the first, else an id, or the first one's own name (W5-62)."""
    if wanted == "primary":
        return listed[0] if listed else None
    return next((one for one in listed if wanted in (one["id"], one.get("alias"))), None)

def on_screen(p):
    w, h = screen_size()
    return isinstance(p.get("x"), int) and isinstance(p.get("y"), int) and 0 <= p["x"] < w and 0 <= p["y"] < h

def point_or_current(p):
    if p is None:
        x, y, _ = pointer_now()
        return x, y, False
    if not on_screen(p):
        raise Refused("OFF_DISPLAY", "(%s, %s) is not on the display. Nothing was sent." % (p.get("x"), p.get("y")))
    return p["x"], p["y"], True

def move_to(x, y):
    for one in DRAGS:
        if (x, y) != one["origin"]:
            one["moved"] = True
    xtst.XTestFakeMotionEvent(dpy, -1, x, y, 0)

def drag_began(button, x, y, guard, moved=False):
    """Noted before the button goes down: where it did is where every bound lets go of it (design §12.1), in the
    owner's mirror and on disk too, for a replacement or the next helper to let go there (W3B-68's residual)."""
    if not any(one["button"] == button for one in DRAGS):
        DRAGS.append({"button": button, "origin": (x, y), "moved": moved, "guard": guard})
        say({"d": "b%d" % button, "o": [x, y]})

def let_go_of_drag(escape=True):
    """A drag stopped or refused after its button went down drops nothing (design §12.1, CC-05): back to where the button
    went down, then Escape — only where the keys would reach an application in scope; with the keyboard following the
    pointer it would go to the window the drag was refused for (W3A-36) — and the release there. A press that never
    moved is no drag: it is let go of where it is, in its turn. With more than one button down, each is let go
    of at its own origin in the order it went down, Escape before the first release: the last pressed first let a middle
    button pressed on the drop zone go there while the left's drag was under way, and Chromium dropped (found by the
    third round of wave 3b's re-checks). Whether the pointer left the origin is the server's word as well as the
    helper's own moves: held across calls, the person's mouse or another client may have moved it, and the release
    went where they left it, a drop (CA-K11; W4-03)."""
    drags = [one for one in DRAGS if one["button"] in PRESSED_BUTTONS]
    del DRAGS[:]
    escaped = False
    for held in drags:
        fx, fy = held["origin"]
        if not held["moved"] and tuple(pointer_now()[:2]) == (fx, fy):
            # Never left its origin: let go of here and now, before another's way back moves the pointer (W4-05).
            fake_button(held["button"], False)
            LET_GO.append(held["button"])
            continue
        move_to(fx, fy)
        x11.XSync(dpy, 0)
        with Grabbed():
            if escape and not escaped:
                escaped = True
                try:
                    check_keys(held["guard"])
                    fake_key(ESCAPE_KC, True)
                    fake_key(ESCAPE_KC, False)
                except Refused:
                    pass  # the keyboard is out of scope, or held by a program: no Escape, only the release at the origin
            fake_button(held["button"], False)
        LET_GO.append(held["button"])

def press_named(names, guard):
    state = keymap()
    codes = []
    for name in names:
        sym = keysym_named(name)
        found = None if sym is None else keycode_for(sym, state)
        if found is None:
            raise Refused("CANNOT_TYPE", "This keyboard has no key for %s. Nothing was sent." % (describe_char(name) if len(name) == 1 else plain(name)))
        kc, shift, _, _ = found
        if shift and name not in MODS:
            codes.append(x11.XKeysymToKeycode(dpy, SHIFT_L))
        codes.append(kc)
    return codes

# How long the helper waits for the X server to have processed one of its own button events, or a drag's move, before
# the next (W5-1413). A window manager's synchronous button grab — mutter's, on GNOME — freezes the pointer from a press
# until the manager lets the queue go, 10-120 ms in the GNOME guest at load 1: until then the release is not processed
# (the server's pointer still shows the button down, and the grab is held), a drag's moves pile up and the server keeps
# only the last, and the window gets nothing yet. Without the wait, a double click's second press met that grab and was
# refused as another program's, a drag reached its window with no move between the press and the release, and an
# outcome came back before the window had its click. Bounded, so that a grab that never ends costs no more than this
# before the helper carries on as it did; and with a timed-out wait, a drag's later moves do not wait again.
LAND_S = 0.5

def landed(button=None, down=None, at=None, before=None):
    """Waits, outside any server grab of ours, until the server shows a button event of ours processed (the button's bit
    in the pointer's mask as it was sent; buttons 1 to 5 have one) or a move processed (the pointer at the point, or at
    least away from where it was before it). True if it was within LAND_S."""
    bit = (1 << (7 + button)) if button is not None and 1 <= button <= 5 else 0
    until = time.time() + LAND_S
    while True:
        x, y, mask = pointer_now()
        if (not bit or bool(mask & bit) == down) and (at is None or (x, y) == at or (before is not None and (x, y) != before)):
            return True
        if time.time() >= until:
            return False
        pause(2)

def click(button, count, mods, guard, x, y, expect, moved):
    for n in range(count):
        if n > 0:
            pause(30)
        try:
            with Grabbed():
                check_pointer(x, y, guard, expect)
                fake_button(button, True)
        except Refused as refused:
            if n == 0:
                raise
            # Some of a double or triple click were sent (W5-1413): the agent is told how many, not that nothing was.
            raise Refused(refused.code, refused.reason.replace("Nothing was sent.", "%d of the %d clicks had been sent; nothing after them was." % (n, count)), **refused.extra)
        landed(button, True)
        with Grabbed():
            check_pointer(x, y, guard, None)
            fake_button(button, False)
        landed(button, False)

def type_text(index, text, guard, delay_ms):
    chars = list(text)
    unproducible = [c for c in chars if char_keysym(c) is None]
    if unproducible:
        # Refused, not replaced (design §12.3): before the first character is sent.
        raise Refused("CANNOT_TYPE", "No key can type %s, so none of the text was typed." % describe_char(unproducible[0]), typed=0)
    state = keymap()
    km, spare, per = state
    missing = [c for c in chars if char_keysym(c) not in km]
    if missing and not spare:
        raise Refused("CANNOT_TYPE", "This keyboard cannot type %s, and has no spare key to type it with, so none of the text was typed." % describe_char(missing[0]), typed=0)
    _, _, mask = pointer_now()
    mine = 0
    for kc in PRESSED_KEYS:
        for name, bit in MODS.items():
            if x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(name.encode())) == kc:
                mine |= bit
    held = (mask & HELD_MASK) & ~mine
    if held:
        raise Refused("KEY_HELD", "Someone is holding a modifier key, which would change what is typed. Nothing was typed.", typed=0, details={"held": "others"})
    caps = bool(mask & 2)
    shift_kc = x11.XKeysymToKeycode(dpy, SHIFT_L)
    typed = 0
    try:
        for n, ch in enumerate(chars):
            checkpoint()
            sym = char_keysym(ch)
            with Grabbed():
                check_keys(guard, n)
                if sym in km:
                    kc, index_ = km[sym]
                    shift = index_ == 1
                    if caps:
                        lower, upper = KeySym(), KeySym()
                        x11.XConvertCase(sym, byref(lower), byref(upper))
                        if lower.value != upper.value:
                            shift = not shift
                else:
                    kc = spare[0]
                    if kc not in REMAPPED:
                        REMAPPED[kc] = [0] * per
                    remap(kc, sym, per)
                    shift = False
            if kc in REMAPPED:
                # The receiving client reads the new keymap from MappingNotify, queued before the key.
                pause(20)
            with Grabbed():
                check_keys(guard, n)
                check_claimed_keys(([shift_kc] if shift else []) + [kc], typed=n)
                if shift:
                    fake_key(shift_kc, True)
                fake_key(kc, True)
                fake_key(kc, False)
                if shift:
                    fake_key(shift_kc, False)
            typed = n + 1
            if kc in REMAPPED:
                pause(20)
                restore_keymap()
                km, spare, per = keymap()
            if delay_ms:
                pause(delay_ms)
    except Abandon as gone:
        # A stop or a cancellation read between characters says how much of the text went (YB-34), as a refusal does.
        gone.extra.setdefault("typed", typed)
        raise
    return len(chars)

# How long a drag stays at its drop zone before the release, as nudges (W5-417): six of 40 ms, about 280 ms in all,
# enough for a page busy for 120 ms as the drag comes in to answer.
DROP_NUDGES = 6
DROP_NUDGE_MS = 40

def drag(event, guard):
    fx, fy, _ = point_or_current(event["from"])
    tx, ty, _ = point_or_current(event["to"])
    mods = press_named(event.get("modifiers") or [], guard) if event.get("modifiers") else []
    with Grabbed():
        source = check_pointer(fx, fy, guard, event.get("expect"))
        if mods:
            check_keys(guard, at=(fx, fy), carrying="drag")  # before anything moves (W3A-44)
            check_claimed_keys(mods, at=(fx, fy), carrying="drag")
        check_claimed_button(fx, fy, 1, mods, "drag")
        move_to(fx, fy)
    # The drop goes to what is under the source's own drag image, not to the image (W3A-33).
    image = drag_image_of(source, Owners())
    if mods:
        with Grabbed():
            check_keys(guard)
            for kc in mods:
                fake_key(kc, True)
    with Grabbed():
        check_pointer(fx, fy, guard, None)
        drag_began(1, fx, fy, guard, moved=True)  # a drag event is a drag from its press
        fake_button(1, True)
    steps = 8
    try:
        waits = landed(1, True)
        for step in range(1, steps + 1):
            pause(15)
            before = pointer_now()[:2]
            to = (round(fx + (tx - fx) * step / steps), round(fy + (ty - fy) * step / steps))
            move_to(*to)
            x11.XFlush(dpy)
            # Each move processed before the next (W5-1413): under a window manager's freeze the server keeps only the last.
            if waits:
                waits = landed(at=to, before=before)
        # At the drop zone, a wait before the release, with the pointer nudged a pixel and back (W5-417). A drag-and-drop
        # source drops on its release only once the drop zone has answered a position since the drag entered it
        # (XDND's XdndStatus; Chromium answers its own windows in-process): let go 15 ms after the last move, and on
        # GNOME's desktop 2 drags of 3 ended with no drop while the outcome said succeeded. A move to where the pointer
        # already is makes no event, so each nudge is a new position for the source to send, and its answer to come back.
        for nudge in range(DROP_NUDGES):
            pause(DROP_NUDGE_MS)
            move_to(tx + (1 if nudge % 2 == 0 else 0), ty)
            x11.XFlush(dpy)
        pause(DROP_NUDGE_MS)
        with Grabbed():
            check_pointer(tx, ty, guard, event.get("expectEnd"), image)
            fake_button(1, False)
        landed(1, False)
    except (Refused, Abandon):
        let_go_of_drag()  # a refusal never becomes a drop (design §12.1)
        raise
    for kc in reversed(mods):
        fake_key(kc, False)

def check_system_keys():
    """Before a chord the computer keeps for itself (input.system, YB-29). XTEST injects where a person's keyboard does,
    so the server gives the press to whoever claimed it, the window manager, as it would a person's: neither the window
    with the keyboard nor that claim, which is the system acting on it, refuses it. A keyboard another program holds
    would get it in the system's place, and that refuses it."""
    # The shell's own overview holding it (YB-35) is the system: a second super closes the overview.
    if grab_held("keyboard") and shell_holding() is None:
        raise Refused("HELD_BY_ANOTHER_PROGRAM", "Another program is holding the keyboard, so it would get keys the system keeps for itself, and the system would not. Nothing was sent.")

def press_chord(chord, guard, system):
    """One chord of a key event, pressed together and let go of: judged by the window with the keyboard and the claims on
    it, or, for one the batch marks as the computer's own, sent to the system (check_system_keys)."""
    codes = press_named(chord, guard)
    checkpoint()
    with Grabbed():
        if system:
            check_system_keys()
        else:
            check_keys(guard)
            check_claimed_keys(codes)
        for kc in codes:
            fake_key(kc, True)
        for kc in reversed(codes):
            fake_key(kc, False)

def run_event(index, event, guard, delay_ms):
    kind = event.get("type")
    ok = {"index": index, "type": kind, "status": "succeeded"}
    if kind in ("move", "click", "down", "up", "scroll", "drag"):
        settle_pointer()
    if kind == "move":
        x, y, _ = point_or_current(event.get("at"))
        before = pointer_now()[:2] if PRESSED_BUTTONS else None
        with Grabbed():
            check_pointer(x, y, guard, event.get("expect"))
            move_to(x, y)
        if before is not None:
            landed(at=(x, y), before=before)  # a drag across calls' move, processed before the next (W5-1413)
        return ok
    if kind == "up" and BUTTONS.get(event.get("button")) in LET_GO_AT_START and BUTTONS.get(event.get("button")) not in PRESSED_BUTTONS:
        # Down until this helper started and let go of it for a helper that was gone, where it went down (design §8): the
        # agent is told so, never "not down", of a button that was down until this call or one just before it (W4-49).
        LET_GO_AT_START.discard(BUTTONS.get(event.get("button")))
        raise Refused("NOT_HELD", "The %s mouse button stayed down after Yam's screen helper stopped answering, and was let go of "
                      "where it went down when a new helper started, so nothing was dropped. Nothing was sent." % plain(event.get("button")))
    if kind == "up" and BUTTONS.get(event.get("button")) not in PRESSED_BUTTONS:
        # Nothing to let go of: a release of a button nobody pressed here could be a person's, or a drop (CA-K11).
        raise Refused("NOT_HELD", "The %s mouse button is not down, so there was nothing to let go of. Nothing was sent." % plain(event.get("button")))
    if kind in ("click", "down", "up", "scroll"):
        x, y, moved = point_or_current(event.get("at"))
        mods = press_named(event.get("modifiers") or [], guard) if event.get("modifiers") else []
        # Where the event and the keys held for it would go, both judged before anything is sent (W3A-44).
        word = {"click": "click", "scroll": "scroll", "down": "press", "up": "release"}[kind]
        with Grabbed():
            if moved:
                check_pointer(x, y, guard, event.get("expect"))
            if mods:
                check_keys(guard, at=(x, y), carrying=word)
                check_claimed_keys(mods, at=(x, y), carrying=word)
            if kind != "up":
                # A button another program has claimed with these modifiers would go to it (W3A-37).
                buttons = [BUTTONS[event["button"]]] if kind in ("click", "down") else [SCROLL[event["direction"]]]
                for b in buttons:
                    check_claimed_button(x, y, b, mods, word)
            if moved:
                move_to(x, y)
        if mods:
            with Grabbed():
                check_keys(guard)
                for kc in mods:
                    fake_key(kc, True)
        if kind == "click":
            click(BUTTONS[event["button"]], int(event.get("count", 1)), mods, guard, x, y, event.get("expect") if not moved else None, moved)
        elif kind == "down":
            with Grabbed():
                check_pointer(x, y, guard, None)
                drag_began(BUTTONS[event["button"]], x, y, guard)
                fake_button(BUTTONS[event["button"]], True)
            landed(BUTTONS[event["button"]], True)
        elif kind == "up":
            with Grabbed():
                check_pointer(x, y, guard, None)
                fake_button(BUTTONS[event["button"]], False)
            landed(BUTTONS[event["button"]], False)
        else:
            for n in range(int(event["amount"])):
                if n:
                    pause(15)
                with Grabbed():
                    check_pointer(x, y, guard, None)
                    fake_button(SCROLL[event["direction"]], True)
                    fake_button(SCROLL[event["direction"]], False)
        for kc in reversed(mods):
            with Grabbed():
                fake_key(kc, False)
        ok["application"] = application_name_at(x, y)
        return ok
    if kind == "drag":
        drag(event, guard)
        return ok
    if kind == "type":
        typed = type_text(index, event["text"], guard, delay_ms)
        ok["typed"] = typed
        return ok
    if kind == "key":
        system = event.get("system") if isinstance(event.get("system"), list) else []
        for _ in range(int(event.get("repeat", 1))):
            for n, chord in enumerate(event["chords"]):
                press_chord(chord, guard, n < len(system) and system[n] is True)
        return ok
    if kind == "keyDown":
        codes = press_named([event["keysym"]], guard)
        with Grabbed():
            if event.get("system") is True:
                check_system_keys()
            else:
                check_keys(guard)
                check_claimed_keys(codes)
            for kc in codes:
                fake_key(kc, True)
        return ok
    if kind == "keyUp":
        codes = press_named([event["keysym"]], guard)
        with Grabbed():
            for kc in reversed(codes):
                if kc in PRESSED_KEYS:
                    fake_key(kc, False)
        return ok
    if kind == "hold":
        codes = press_named(event["keysyms"], guard)
        with Grabbed():
            if event.get("system") is True:
                check_system_keys()
            else:
                check_keys(guard)
                check_claimed_keys(codes)
            for kc in codes:
                fake_key(kc, True)
        pause(min(int(event["durationMs"]), MAX_HOLD_MS))
        with Grabbed():
            for kc in reversed(codes):
                fake_key(kc, False)
        return ok
    if kind == "wait":
        pause(min(int(event["durationMs"]), MAX_HOLD_MS))
        return ok
    raise Refused("INVALID_ARGUMENT", ("There is no event called %s. Nothing was sent." % plain(kind)) if kind is not None else "That event has no type. Nothing was sent.")

def application_name_at(x, y):
    chain = under(x, y)
    if not chain:
        return ""
    owners = Owners()
    _, app, _ = reached(chain, wm_client(owners), owners)
    return (owners.of(app) or {}).get("name") or ""

def run_batch(request):
    events = request.get("events")
    guard = request.get("guard") or {}
    delay = int(request.get("typingDelayMs") or 8)
    if not isinstance(events, list) or not events or len(events) > MAX_EVENTS:
        return {"ok": False, "error": "invalid", "message": "A batch is one to %d events." % MAX_EVENTS}
    CONTROL["cancel"] = False  # an unnamed cancel is for the batch it lands in; a named one waits for its run
    RUNNING[0] = request.get("id")
    SHELL_HOLDS[0] = request.get("shell")  # the shell's process holding the keyboard as the batch was sent (YB-35)
    PHYSICAL["seen"] = False  # a person's hand from now on stops this batch; before it, the grace period judges (CC-16)
    BATCH_PERSON[0] = request.get("person") is True
    if STOP["why"] is not None and not stopped_by_file():
        STOP["why"] = None  # a signal stops the batch it lands in; the file says whether agents are still stopped
    outcomes = []
    failed = None
    # What an earlier call left down (CA-K11): while it is, only a move, a wait or its release may come.
    carried = [one["button"] for one in DRAGS if one["button"] in PRESSED_BUTTONS] if HOLD["idle"] is not None else []
    for index, event in enumerate(events):
        kind = event.get("type") if isinstance(event, dict) else None
        if failed is not None:
            outcomes.append({"index": index, "type": kind or "?", "status": "not-run"})
            continue
        try:
            say({"e": index})  # which event is running, so an owner that has to end it can say how far it got
            checkpoint()
            if not have_xtest:
                raise Refused("DRIVER_FAILED", NO_XTEST)
            still = [b for b in carried if b in PRESSED_BUTTONS]
            if still and kind not in ("move", "up", "wait"):
                raise Refused("BUTTON_HELD", "The %s mouse button is held down from your last call, so only moving the pointer, waiting or letting go of the button can come next. Yam let go of it where it was pressed, so nothing was dropped." % NAMES[still[0]])
            outcomes.append(run_event(index, event, guard, delay))
        except Refused as refusal:
            failed = dict({"index": index, "type": kind, "status": "refused", "code": refusal.code, "reason": refusal.reason}, **refusal.extra)
            outcomes.append(failed)
        except Abandon as gone:
            failed = dict({"index": index, "type": kind, "status": "refused" if gone.code in ("ACCESS_STOPPED", "CONTROL_BUSY") else "failed", "code": gone.code, "reason": gone.reason}, **gone.extra)
            outcomes.append(failed)
        except Exception as error:  # an answer for every event, never a dead pipe
            failed = {"index": index, "type": kind, "status": "failed", "code": "DRIVER_FAILED", "reason": "The display helper could not do that (%s)." % type(error).__name__}
            outcomes.append(failed)
    # This run's cancellation, and any for runs before it, are spent; one for a later run waits for it.
    done = RUNNING[0]
    if isinstance(done, int):
        CANCELLED.difference_update([one for one in CANCELLED if one <= done])
    RUNNING[0] = None
    if failed is not None:
        let_go_of_drag()  # a batch's own drag, abandoned or refused with its button down, drops nothing (W3B-68)
    # A button its down pressed and nothing let go of stays down for the next call, when the batch asks (CA-K11).
    hold = request.get("hold") if isinstance(request.get("hold"), dict) else None
    keep = [one["button"] for one in DRAGS if one["button"] in PRESSED_BUTTONS] if failed is None and hold is not None else []
    if len(keep) > 1:
        keep = []  # one button is held across calls; with more down, none is, each let go of at its origin (W4-05)
    if not keep:
        let_go_of_drag()  # not kept, a button still down goes back to its origin first, carried in or its own (W4-04)
    released = release_all(keep)
    if keep:
        HOLD["idle"] = max(0.05, float(hold.get("idleMs") or 10000) / 1000.0)
    LAST_REQUEST[0] = time.time()  # the idle bound runs from the end of the call
    held = [{"button": NAMES[one["button"]], "origin": {"x": one["origin"][0], "y": one["origin"][1]}} for one in DRAGS if one["button"] in keep]
    return {"ok": True, "outcomes": outcomes, "released": released, "held": held}

# ── Yam's mark (PA-19; CA-D05) ─────────────────────────────────────────────
# While an agent drives the screen, the Yam app puts a click-through window over the display naming the agent and the stop
# chord (design §16.2). An X server keeps no window out of a capture, so where a compositor runs (an owner of the
# _NET_WM_CM_S<screen> selection) the mark is left out of the window table, so masking and hit-testing never take it for
# a window, and hidden for the length of each capture. Without a compositor the app shows none, and a window that looks
# like one is listed, and masked, as any other.
#
# A mark is a window whose owner, as the X server knows it (never _NET_WM_PID, which a client writes itself), runs an
# executable named as the Yam app is (Yam, Yam Test), that is titled as the app titles it, and that takes no input: an
# empty input shape, or Electron's one pixel. The title is the app's word for it and is not trusted alone. Another
# program that passes all three is hidden from the capture with it, which shows the agent less, never more.
#
# Hidden by _NET_WM_WINDOW_OPACITY 0 on its top-level, which only the compositor reads: unmapping would tell the app and
# the window manager, which may restack it or move the keyboard, and would change the table between its two reads. Put
# back by deleting the property, as Yam never sets it otherwise: two helpers capturing at once cannot then restore each
# other's zero. Shown hidden by the pixels: the root's rows along the mark's top no longer match the mark's own opaque
# pixels, within MARK_WAIT_S, and again in the frame taken under the grab. Otherwise the frame is refused, not masked:
# the mark covers the display, and a frame masked there is black.
MARK_TITLE = "Yam mark"
MARK_EXECUTABLE = re.compile(r"(?i)^yam(?:[-_ ]test)?$")
MARK_WAIT_S = 0.2
MARK_ROWS = 4
proto(x11.XDefaultScreen, c_int, c_void_p)
A_COMPOSITOR = atom("_NET_WM_CM_S%d" % x11.XDefaultScreen(dpy))
MARKS = []  # the marks the last table left out, as rows
NO_COMPOSITOR = ("This X server has no compositing manager, so Yam cannot keep a mark on the screen out of an agent's "
                 "screenshots, and shows none while an agent works; Access and the tray say who is using the screen.")
MARK_SHOWN = "Yam's mark on the screen could not be hidden from this screenshot in time, so it took none. Try again."

def compositing():
    return bool(x11.XGetSelectionOwner(dpy, A_COMPOSITOR))

def mark_owner(owner):
    executable = (owner or {}).get("executable")
    return isinstance(executable, str) and MARK_EXECUTABLE.match(os.path.basename(executable)) is not None

def takes_no_input(window):
    """Its input shape is empty, or one pixel, as Electron leaves a window that ignores the mouse. False when it cannot be read."""
    if not have_shape:
        return False
    count, ordering = c_int(), c_int()
    ERRORS.clear()
    rects = xext.XShapeGetRectangles(dpy, window, 2, byref(count), byref(ordering))  # ShapeInput
    try:
        if ERRORS:
            return False
        return sum(rects[i].width * rects[i].height for i in range(count.value)) <= 1
    finally:
        if rects:
            x11.XFree(rects)

def is_mark(row):
    if not row.get("visible") or not mark_owner(row.get("owner")):
        return False
    window = int(row["id"], 16)
    return title(window) == MARK_TITLE and takes_no_input(window)

def leave_out_marks(rows):
    """The table without Yam's marks, where a compositor runs; MARKS says which were left out."""
    del MARKS[:]
    if not rows or not compositing():
        return rows
    kept = []
    for row in rows:
        (MARKS if is_mark(row) else kept).append(row)
    return kept

def mark_top(row):
    return int(row.get("frameId") or row["id"], 16)

def set_hidden(marks, hidden):
    for row in marks:
        ERRORS.clear()
        if hidden:
            zero = c_ulong(0)
            x11.XChangeProperty(dpy, mark_top(row), A_OPACITY, 6, 32, 0, byref(zero), 1)  # CARDINAL, PropModeReplace
        else:
            x11.XDeleteProperty(dpy, mark_top(row), A_OPACITY)
    x11.XSync(dpy, 0)

def strip(window, x, y, w, h):
    """Rows of a window's pixels, 32 bits each: (bytes, byte order, depth), or None."""
    image = x11.XGetImage(dpy, window, x, y, w, h, 0xFFFFFFFF, 2)
    if not image:
        return None
    try:
        im = image.contents
        if im.bits_per_pixel != 32:
            return None
        packed = b"".join(ctypes.string_at(im.data + r * im.bytes_per_line, w * 4) for r in range(h))
        return packed, im.byte_order, im.depth
    finally:
        x11.XFree(ctypes.c_void_p(im.data))
        x11.XFree(image)

def still_showing(own, seen, byte_order, alpha):
    """Whether the screen's pixels still show the mark: more than a quarter of its own opaque pixels (all of them without
    an alpha channel) are there as they are in it. None when it has no opaque pixel there to tell by."""
    colour = slice(0, 3) if byte_order == 0 else slice(1, 4)
    at = 3 if byte_order == 0 else 0
    opaque = shown = 0
    for i in range(0, min(len(own), len(seen)) - 3, 4):
        if alpha and own[i + at] != 0xFF:
            continue
        opaque += 1
        if own[i:i + 4][colour] == seen[i:i + 4][colour]:
            shown += 1
    return None if opaque == 0 else shown * 4 > opaque

def mark_samples(marks):
    """For each mark, where to look and what it looks like there: its top rows on the screen, and its own pixels there."""
    sw, sh = screen_size()
    samples = []
    for row in marks:
        window = int(row["id"], 16)
        attrs = attributes(window)
        if attrs is None:
            return None
        ax, ay = absolute(window)
        x0, x1, y0 = max(0, ax), min(sw, ax + attrs.width), max(0, ay)
        rows = min(MARK_ROWS, sh - y0, ay + attrs.height - y0)
        if x1 <= x0 or rows <= 0:
            continue
        own = strip(window, x0 - ax, y0 - ay, x1 - x0, rows)
        if own is None:
            return None
        samples.append(((x0, y0, x1 - x0, rows), own))
    return samples

def marks_hidden(samples):
    for (x, y, w, h), (own, order, depth) in samples:
        seen = strip(root, x, y, w, h)
        if seen is None or seen[1] != order or still_showing(own, seen[0], order, depth == 32) is not False:
            return False
    return True

def wait_hidden(samples):
    deadline = time.time() + MARK_WAIT_S
    while True:
        if marks_hidden(samples):
            return True
        if time.time() >= deadline:
            return False
        time.sleep(0.01)

def mark_how():
    return {"ok": True, "shown": True} if compositing() else {"ok": True, "shown": False, "why": NO_COMPOSITOR}
# ── end of Yam's mark

def rectangle_of(wanted):
    """One monitor's rectangle, its top-left at the monitor's origin (CA-D07); the whole screen where there is only one.
    None when no monitor is called that."""
    listed = monitors_now()
    monitor = monitor_called(listed, wanted) if isinstance(wanted, str) else listed[0]
    if monitor is None:
        return None
    if monitor is listed[0] and len(listed) == 1:
        return (0, 0) + tuple(screen_size())
    b = monitor["bounds"]
    return b["x"], b["y"], b["width"], b["height"]

def no_monitor(wanted):
    return {"ok": False, "error": "no-monitor", "message": "There is no display called %s here." % wanted}

def unreadable(im):
    """The answer for an image whose pixels Yam cannot read, or None for one it can."""
    rgb = (im.red_mask, im.green_mask, im.blue_mask)
    if im.bits_per_pixel != 32 or im.depth not in (24, 32) or rgb != (0xFF0000, 0xFF00, 0xFF):
        return {"ok": False, "error": "depth", "message": "This display's colour depth (%d-bit) is not one Yam can read, so it took no screenshot." % im.depth}
    return None

# ── One look (design §12.5)
# Whether the screen has stopped changing: a checksum of one monitor, and no pixels. It is of the bytes ImageLook
# (driver.ts) would sum in the same capture, every 97th of R, G, B, A, so what counts as the same screen is what it was
# when a look was a whole capture. Nothing of a look is shown, masked or resolved against, so it lists no window and
# holds no grab, and it leaves Yam's mark on the screen: the mark is a still picture, and hiding it would make it blink.
LOOK_STEP = 97

def seen_in(im, w, h):
    order = (2, 1, 0) if im.byte_order == 0 else (1, 2, 3)  # where R, G and B are: B, G, R, X or X, R, G, B
    if im.bytes_per_line == w * 4:
        raw = (ctypes.c_char * (w * 4 * h)).from_address(im.data)
    else:
        raw = b"".join(ctypes.string_at(im.data + r * im.bytes_per_line, w * 4) for r in range(h))
    sums = hashlib.sha256()
    for channel in range(3):  # the fourth is A, always 255 in a capture
        sums.update(raw[LOOK_STEP * channel // 4 * 4 + order[channel]::LOOK_STEP * 4])
    return "%dx%d:%s" % (w, h, sums.hexdigest())

def look(request):
    rectangle = rectangle_of(request.get("monitor"))
    if rectangle is None:
        return no_monitor(request.get("monitor"))
    sx, sy, w, h = rectangle
    began = time.monotonic()
    image = x11.XGetImage(dpy, root, sx, sy, w, h, 0xFFFFFFFF, 2)
    got = time.monotonic()
    if not image:
        return {"ok": False, "error": "capture", "message": "The X server did not give an image of the screen."}
    im = image.contents
    try:
        refused = unreadable(im)
        if refused is not None:
            return refused
        seen = seen_in(im, w, h)
        return {"ok": True, "seen": seen, "clocks": {"getimage": round((got - began) * 1000, 2), "sum": round((time.monotonic() - got) * 1000, 2)}}
    finally:
        x11.XFree(ctypes.c_void_p(im.data))
        x11.XFree(image)
# ── end of the look

def capture(request):
    rectangle = rectangle_of(request.get("monitor"))
    if rectangle is None:
        return no_monitor(request.get("monitor"))
    sx, sy, w, h = rectangle
    # Yam's marks, where a compositor runs, hidden for the length of the capture and put back on every path (CA-D05).
    marks = []
    if compositing():
        table()  # which marks there are: it leaves them out, and names them in MARKS
        marks = MARKS[:]
    samples = mark_samples(marks) if marks else []
    if samples is None:
        return {"ok": False, "error": "mark", "message": MARK_SHOWN}
    if marks:
        set_hidden(marks, True)
    try:
        return grab_frame(sx, sy, w, h, marks, samples)
    finally:
        if marks:
            set_hidden(marks, False)

def grab_frame(sx, sy, w, h, marks, samples):
    if marks and not wait_hidden(samples):
        return {"ok": False, "error": "mark", "message": MARK_SHOWN}
    clocks = {}
    began = time.monotonic()
    with Grabbed():
        rows = table()
        listed = time.monotonic()
        image = x11.XGetImage(dpy, root, sx, sy, w, h, 0xFFFFFFFF, 2)
        got = time.monotonic()
        clocks["table"] = round((listed - began) * 1000, 2)
        clocks["getimage"] = round((got - listed) * 1000, 2)
        # Checked again in what the frame is taken from: the compositor cannot draw while the server is held.
        hidden = [row["id"] for row in marks]
        clean = all(row["id"] in hidden for row in MARKS) and (not marks or marks_hidden(samples))
    if not image:
        return {"ok": False, "error": "capture", "message": "The X server did not give an image of the screen."}
    try:
        if not clean:
            return {"ok": False, "error": "mark", "message": MARK_SHOWN}
        im = image.contents
        refused = unreadable(im)
        if refused is not None:
            return refused
        converting = time.monotonic()
        raw = ctypes.string_at(im.data, im.bytes_per_line * im.height)
        rgba = bytearray(w * h * 4)
        stride = im.bytes_per_line
        for row_ in range(h):
            line = raw[row_ * stride: row_ * stride + w * 4]
            o = row_ * w * 4
            if im.byte_order == 0:  # LSBFirst: B, G, R, X
                rgba[o:o + w * 4:4] = line[2::4]
                rgba[o + 1:o + w * 4:4] = line[1::4]
                rgba[o + 2:o + w * 4:4] = line[0::4]
            else:  # MSBFirst: X, R, G, B
                rgba[o:o + w * 4:4] = line[1::4]
                rgba[o + 1:o + w * 4:4] = line[2::4]
                rgba[o + 2:o + w * 4:4] = line[3::4]
        rgba[3::4] = b"\xff" * (w * h)
        encoding = time.monotonic()
        clocks["convert"] = round((encoding - converting) * 1000, 2)
        text = base64.b64encode(bytes(rgba)).decode()
        clocks["base64"] = round((time.monotonic() - encoding) * 1000, 2)
        return {"ok": True, "width": w, "height": h, "depth": im.depth, "windows": rows, "rgba": text, "clocks": clocks}
    finally:
        x11.XFree(ctypes.c_void_p(im.data))
        x11.XFree(image)

def hello():
    return {
        "hello": True, "ok": True, "pid": os.getpid(), "start": process_start(os.getpid()),
        "display": display_name, "xtest": have_xtest, "xtestVersion": xtest_version,
        "xtestServer": server_xtest, "xtestLibrary": xtst is not None,
        "xresServer": server_xres, "xresLibrary": xres is not None, "xres": have_xres,
        "shapeServer": server_shape, "shape": have_shape,
        "python": sys.version.split()[0], "isolated": bool(sys.flags.isolated), "executable": sys.executable,
        "screen": {"width": screen_size()[0], "height": screen_size()[1], "depth": x11.XDefaultDepth(dpy, 0)},
        "keymapLeftBehind": LEFT_BEHIND,
        "pressedLeftBehind": PRESSED_LEFT,
    }

def register():
    if STATE is None:
        return None
    folder = os.path.join(STATE, "helpers")
    os.makedirs(folder, mode=0o700, exist_ok=True)
    os.chmod(folder, 0o700)
    path = os.path.join(folder, "%d.json" % os.getpid())
    record = {"pid": os.getpid(), "kind": "x11", "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "start": process_start(os.getpid())}
    # Its own X client and display, so another Yam helper's X RECORD does not take its input for another program's (W4-51).
    record.update({"display": display_name, "xclient": XREC["own"]})
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(json.dumps(record) + "\n")
    return path

XREC["own"] = own_id_base()
RECORD = register()
LEFT_BEHIND = restore_left_behind()
# What a helper that died with its owner left down on this display (W3A-30): let go of before anything else.
PRESSED_LEFT = release_noted() if have_xtest else []
# The buttons among them, until each is pressed again here or an up of it is told what became of it (W4-49), and those
# a replacement its owner started let go of for the helper before this one, whose note it removed, as the owner says
# (W4-115).
LET_GO_AT_START = set(int(b) for one in PRESSED_LEFT for b in (one.get("buttons") or []) if isinstance(b, int))
LET_GO_AT_START.update(b for b in (CONFIG.get("letGoBefore") or []) if isinstance(b, int) and not isinstance(b, bool))

def finish(code=0):
    let_go_of_drag()  # a button held across calls after a move: let go of at its origin, not dropped (CA-K11)
    release_all()
    if LINGER > 0:
        say({"event": "released-on-close", "at": time.time()})
        time.sleep(LINGER)
    if RECORD is not None:
        try:
            os.unlink(RECORD)
        except OSError:
            pass
    os._exit(code)

def answer(request):
    op = request.get("op")
    rid = request.get("id")
    try:
        if op == "hello":
            result = hello()
        elif op == "run":
            result = run_batch(request)
        elif op == "windows":
            result = {"ok": True, "windows": table(bool(request.get("titles")), bool(request.get("oneByOne")))}
        elif op == "monitors":
            result = {"ok": True, "monitors": monitors_now()}
        elif op == "look":
            result = look(request)
        elif op == "capture":
            result = capture(request)
        elif op == "markHow":
            result = mark_how()
        elif op == "pointer":
            x, y, mask = pointer_now()
            result = {"ok": True, "x": x, "y": y, "mask": mask}
        elif op == "pointerHeld":
            # Asked as a batch is planned (W5-1418), as check_pointer judges it, after the same wait for an application to let go.
            settle_pointer()
            # A button down that is not this helper's (W5-1484): the grab the probe meets is that press's own, another
            # agent's drag across calls, which the broker refuses CONTROL_BUSY naming its holder, or a person's hand, which
            # the send refuses as theirs. Not a menu's, so not said here: said, it refused another agent's click before the
            # broker could name the agent holding the button.
            pressed = not PRESSED_BUTTONS and pointer_now()[2] & BUTTONS_DOWN_MASK
            held = not PRESSED_BUTTONS and not pressed and grab_held("pointer")
            # The probe's own grab let go now: nothing else this request sends would flush its ungrab, and the helper would hold the pointer.
            x11.XSync(dpy, 0)
            result = {"ok": True, "held": (HELD_POINTER_AFTER if time.time() - LAST_BUTTON[0] < SETTLE_S + 0.5 else HELD_POINTER) if held else None}
        elif op == "focused":
            SHELL_HOLDS[0] = request.get("shell")
            shell = shell_window() if grab_held("keyboard") else None
            if shell is not None:
                result = {"ok": True, "window": shell}
            else:
                target = key_target()
                result = {"ok": True, "window": focused_row(target[1]) if target else None}
        elif op == "keyboardHeld":
            result = {"ok": True, "held": bool(grab_held("keyboard"))}
        elif op == "identity":
            result = {"ok": True, "owner": identity(int(request["pid"]))}
        elif op == "hitTest":
            chain = under(int(request["x"]), int(request["y"]))
            if not chain:
                result = {"ok": True, "window": None, "decoration": False}
            else:
                owners = Owners()
                wm = wm_client(owners)
                windows, app, on_frame = reached(chain, wm, owners)
                # What answers for the point: the deepest window another client made, if one is there; else the application's row.
                other = next((w for w in reversed(windows) if base_of(w) != base_of(app)), None)
                attrs = attributes(chain[0])
                window = brief(other, owners) if other is not None else (row_of(chain[0], attrs, wm, owners) if attrs is not None else None)
                result = {"ok": True, "window": window, "decoration": on_frame}
        elif op == "grabStop":
            result = dict(grab_stop(), ok=True)
        elif op == "watchPhysical":
            result = watch_physical()
        elif op == "clipboard":
            result = clipboard_write(request.get("text")) if request.get("action") == "write" else clipboard_read(request.get("own") is True)
        elif op == "windowStatus":
            result = window_status(int(str(request.get("window")), 16))
        elif op == "changeWindow":
            result = change_window(request)
        elif op == "giveKeyboard":
            result = give_keyboard(request)
        else:
            result = {"ok": False, "error": "unknown-op", "message": "There is no operation called %s." % plain(op)}
    except Exception as error:
        result = {"ok": False, "error": "failed", "message": "%s: %s" % (type(error).__name__, error)}
    result["id"] = rid
    say(result)

say(hello())
while True:
    pump(0.25 if not QUEUE else 0)
    if STOP["why"] == "signal":
        # Idle: only a button held across calls should be down (CA-K11), and whatever is goes now (design §8).
        let_go_of_drag()
        say({"event": "stopped", "by": "signal", "released": release_all(), "at": time.time()})
        STOP["why"] = None
    elif STOP["why"] == "chord":
        STOP["why"] = None
    if HOLD["idle"] is not None and not QUEUE:
        # The held button's bounds that are the helper's to keep (CA-K11): no call for the idle time, and a stop written
        # to the file — each kept here as well as by the broker, so they hold with the broker's loop blocked.
        why = None
        if not PRESSED_BUTTONS:
            HOLD["idle"] = None
        elif PHYSICAL["seen"]:
            why = PHYSICAL["by"]  # a person's hand, or another program's input, while a button is held across calls lets go of it (CC-16; CA-K11; W4-51)
        elif time.time() - LAST_REQUEST[0] >= HOLD["idle"]:
            why = "idle"
        elif stopped_by_file():
            why = "stop"
        if why is not None:
            let_go_of_drag()
            say({"event": "let-go", "why": why, "released": release_all(), "at": time.time()})
    if QUEUE:
        answer(QUEUE.pop(0))
        continue
    if CLOSED[0]:
        finish(0)
`;
