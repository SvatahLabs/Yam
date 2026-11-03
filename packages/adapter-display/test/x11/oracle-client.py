"""An X client that records what its windows receive (CA-K04's oracle).

One process is one application, as the X server tells them apart: its
windows' owner is this process's pid (X Resource extension). It imports
nothing of the display helper's — it is the other side of the wire, written
apart, so what it logs is what the server delivered, not what the helper
said it sent.

JSON lines on stdin, one answer each on stdout. It keeps reading X events
between commands, so it can react inside the event stream: move the focus
after N key presses, raise another window on a button press.
"""
import ctypes, json, os, select, sys, time

x11 = ctypes.CDLL("libX11.so.6")
xtst = ctypes.CDLL("libXtst.so.6")
xext = ctypes.CDLL("libXext.so.6")
c_ulong, c_int, c_uint, c_long, c_void_p, POINTER, byref = ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_long, ctypes.c_void_p, ctypes.POINTER, ctypes.byref

def proto(f, res, *args):
    f.restype, f.argtypes = res, list(args)

proto(x11.XOpenDisplay, c_void_p, ctypes.c_char_p)
proto(x11.XDefaultRootWindow, c_ulong, c_void_p)
proto(x11.XCreateSimpleWindow, c_ulong, c_void_p, c_ulong, c_int, c_int, c_uint, c_uint, c_uint, c_ulong, c_ulong)
proto(x11.XSelectInput, c_int, c_void_p, c_ulong, c_long)
proto(x11.XMapRaised, c_int, c_void_p, c_ulong)
proto(x11.XRaiseWindow, c_int, c_void_p, c_ulong)
proto(x11.XMoveResizeWindow, c_int, c_void_p, c_ulong, c_int, c_int, c_uint, c_uint)
proto(x11.XDestroyWindow, c_int, c_void_p, c_ulong)
proto(x11.XSetInputFocus, c_int, c_void_p, c_ulong, c_int, c_ulong)
proto(x11.XSync, c_int, c_void_p, c_int)
proto(x11.XFlush, c_int, c_void_p)
proto(x11.XPending, c_int, c_void_p)
proto(x11.XConnectionNumber, c_int, c_void_p)
proto(x11.XInternAtom, c_ulong, c_void_p, ctypes.c_char_p, c_int)
proto(x11.XChangeProperty, c_int, c_void_p, c_ulong, c_ulong, c_ulong, c_int, c_int, c_void_p, c_int)
proto(x11.XTranslateCoordinates, c_int, c_void_p, c_ulong, c_ulong, c_int, c_int, POINTER(c_int), POINTER(c_int), POINTER(c_ulong))
proto(x11.XGrabKeyboard, c_int, c_void_p, c_ulong, c_int, c_int, c_int, c_ulong)
proto(x11.XUngrabKeyboard, c_int, c_void_p, c_ulong)
proto(x11.XGrabPointer, c_int, c_void_p, c_ulong, c_int, c_uint, c_int, c_int, c_ulong, c_ulong, c_ulong)
proto(x11.XUngrabPointer, c_int, c_void_p, c_ulong)
proto(x11.XKeysymToString, ctypes.c_char_p, c_ulong)
proto(x11.XStringToKeysym, c_ulong, ctypes.c_char_p)
proto(x11.XKeysymToKeycode, ctypes.c_ubyte, c_void_p, c_ulong)
proto(xtst.XTestFakeKeyEvent, c_int, c_void_p, c_uint, c_int, c_ulong)
proto(x11.XSetWindowBackground, c_int, c_void_p, c_ulong, c_ulong)
proto(x11.XClearWindow, c_int, c_void_p, c_ulong)
proto(x11.XMapWindow, c_int, c_void_p, c_ulong)
proto(x11.XUnmapWindow, c_int, c_void_p, c_ulong)
proto(x11.XGrabKey, c_int, c_void_p, c_int, c_uint, c_ulong, c_int, c_int, c_int)
proto(x11.XUngrabKey, c_int, c_void_p, c_int, c_uint, c_ulong)
proto(x11.XSetWindowBorder, c_int, c_void_p, c_ulong, c_ulong)
proto(x11.XQueryTree, c_int, c_void_p, c_ulong, POINTER(c_ulong), POINTER(c_ulong), POINTER(POINTER(c_ulong)), POINTER(c_uint))
proto(x11.XFree, c_int, c_void_p)

class XWindowAttributes(ctypes.Structure):
    _fields_ = [("x", c_int), ("y", c_int), ("width", c_int), ("height", c_int), ("border_width", c_int), ("depth", c_int),
                ("visual", c_void_p), ("root", c_ulong), ("class_", c_int), ("bit_gravity", c_int), ("win_gravity", c_int),
                ("backing_store", c_int), ("backing_planes", c_ulong), ("backing_pixel", c_ulong), ("save_under", c_int),
                ("colormap", c_ulong), ("map_installed", c_int), ("map_state", c_int), ("all_event_masks", c_long),
                ("your_event_mask", c_long), ("do_not_propagate_mask", c_long), ("override_redirect", c_int), ("screen", c_void_p)]
proto(x11.XGetWindowAttributes, c_int, c_void_p, c_ulong, POINTER(XWindowAttributes))
proto(x11.XGetInputFocus, c_int, c_void_p, POINTER(c_ulong), POINTER(c_int))
proto(xtst.XTestFakeMotionEvent, c_int, c_void_p, c_int, c_int, c_int, c_ulong)

class XRectangle(ctypes.Structure):
    _fields_ = [("x", ctypes.c_short), ("y", ctypes.c_short), ("width", ctypes.c_ushort), ("height", ctypes.c_ushort)]
proto(xext.XShapeCombineRectangles, None, c_void_p, c_ulong, c_int, c_int, c_int, POINTER(XRectangle), c_int, c_int, c_int)

class XSetWindowAttributes(ctypes.Structure):
    _fields_ = [("background_pixmap", c_ulong), ("background_pixel", c_ulong), ("border_pixmap", c_ulong), ("border_pixel", c_ulong),
                ("bit_gravity", c_int), ("win_gravity", c_int), ("backing_store", c_int), ("backing_planes", c_ulong),
                ("backing_pixel", c_ulong), ("save_under", c_int), ("event_mask", c_long), ("do_not_propagate_mask", c_long),
                ("override_redirect", c_int), ("colormap", c_ulong), ("cursor", c_ulong)]
proto(x11.XChangeWindowAttributes, c_int, c_void_p, c_ulong, c_ulong, POINTER(XSetWindowAttributes))
proto(x11.XCreateWindow, c_ulong, c_void_p, c_ulong, c_int, c_int, c_uint, c_uint, c_uint, c_int, c_uint, c_void_p, c_ulong, POINTER(XSetWindowAttributes))
FLICKER = {"id": None, "next": 0.0, "mapped": True, "every": 0.005}

class XAnyEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong)]
class XKeyEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong),
                ("root", c_ulong), ("subwindow", c_ulong), ("time", c_ulong), ("x", c_int), ("y", c_int), ("x_root", c_int),
                ("y_root", c_int), ("state", c_uint), ("keycode", c_uint), ("same_screen", c_int)]
class XButtonEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong),
                ("root", c_ulong), ("subwindow", c_ulong), ("time", c_ulong), ("x", c_int), ("y", c_int), ("x_root", c_int),
                ("y_root", c_int), ("state", c_uint), ("button", c_uint), ("same_screen", c_int)]
class XMappingEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong),
                ("request", c_int), ("first_keycode", c_int), ("count", c_int)]
class XPropertyEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong),
                ("atom", c_ulong), ("time", c_ulong), ("state", c_int)]
class XEvent(ctypes.Union):
    _fields_ = [("type", c_int), ("xany", XAnyEvent), ("xkey", XKeyEvent), ("xbutton", XButtonEvent), ("xmapping", XMappingEvent), ("xproperty", XPropertyEvent), ("pad", c_long * 24)]
proto(x11.XNextEvent, c_int, c_void_p, POINTER(XEvent))
proto(x11.XLookupString, c_int, POINTER(XKeyEvent), ctypes.c_char_p, c_int, POINTER(c_ulong), c_void_p)
proto(x11.XRefreshKeyboardMapping, c_int, POINTER(XMappingEvent))

KeyPress, KeyRelease, ButtonPress, ButtonRelease, MotionNotify, MapNotify, MappingNotify = 2, 3, 4, 5, 6, 19, 34
MASK = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 6) | (1 << 17)  # keys, buttons, motion, structure

dpy = x11.XOpenDisplay(None)
if not dpy:
    print(json.dumps({"ready": False, "error": "no display"}), flush=True)
    sys.exit(2)
root = x11.XDefaultRootWindow(dpy)

class XClientMessageEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong),
                ("message_type", c_ulong), ("format", c_int), ("l", c_long * 5), ("pad", c_long * 12)]
proto(x11.XSendEvent, c_int, c_void_p, c_ulong, c_int, c_long, c_void_p)

def restack_above(window):
    """Ask the window manager, as a pager would (EWMH _NET_RESTACK_WINDOW, source 2), to put `window` on top. mutter
    ignores a client's own XRaiseWindow when another application has the focus (its focus-stealing prevention), so
    a window "another client raises" stayed under the focused one there (W5-413); a pager's request it honours. With
    no window manager nobody selects SubstructureRedirect on the root and the message goes nowhere."""
    event = XClientMessageEvent(33, 0, 1, dpy, window, x11.XInternAtom(dpy, b"_NET_RESTACK_WINDOW", 0), 32)
    event.l[0], event.l[1], event.l[2] = 2, 0, 0  # a pager; no sibling; Above
    x11.XSendEvent(dpy, root, 0, (1 << 19) | (1 << 20), byref(event))  # SubstructureNotify | SubstructureRedirect

# What the X server refuses is said, not fatal (W5-180). Xlib's default handler ends the process on any error, so
# a refused request left the bench waiting on an oracle that had gone, and the test said only "did not answer".
# During a command the refusal is that command's answer; outside one (an armed focus, the flicker), it ends the
# oracle as before, now with the server's words on stderr.
class XErrorEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("display", c_void_p), ("resourceid", c_ulong), ("serial", c_ulong),
                ("error_code", ctypes.c_ubyte), ("request_code", ctypes.c_ubyte), ("minor_code", ctypes.c_ubyte)]
X_ERROR_HANDLER = ctypes.CFUNCTYPE(c_int, c_void_p, POINTER(XErrorEvent))
proto(x11.XSetErrorHandler, c_void_p, X_ERROR_HANDLER)
proto(x11.XGetErrorText, c_int, c_void_p, c_int, ctypes.c_char_p, c_int)
X_ERRORS = []
REQUESTS = {1: "CreateWindow", 2: "ChangeWindowAttributes", 3: "GetWindowAttributes", 4: "DestroyWindow", 8: "MapWindow",
            10: "UnmapWindow", 12: "ConfigureWindow", 18: "ChangeProperty", 42: "SetInputFocus", 43: "GetInputFocus"}

def x_error(_display, event):
    e = event.contents
    X_ERRORS.append((e.error_code, e.request_code, e.resourceid))
    return 0

X_ERROR_HOLD = X_ERROR_HANDLER(x_error)  # kept, so the callback outlives this line
x11.XSetErrorHandler(X_ERROR_HOLD)

def x_errors_said():
    said = []
    for code, request, resource in X_ERRORS:
        text = ctypes.create_string_buffer(128)
        x11.XGetErrorText(dpy, code, text, 128)
        said.append("the X server refused %s on 0x%x: %s" % (REQUESTS.get(request, "request %d" % request), resource, text.value.decode(errors="replace")))
    del X_ERRORS[:]
    return "; ".join(said)

LOG = {}
STAMP = {"window": None, "times": []}  # a hidden window whose property changes read the server's clock
ARMED = {"focus": None, "raise": None}

def atom(name):
    return x11.XInternAtom(dpy, name.encode(), 0)

def char_of(sym):
    if sym == 0xff0d:
        return "\n"
    if sym == 0xff09:
        return "\t"
    if 0x20 <= sym <= 0x7e or 0xa0 <= sym <= 0xff:
        return chr(sym)
    if sym & 0xff000000 == 0x01000000:
        return chr(sym & 0x00ffffff)
    return None

def mods(state):
    names = []
    for bit, name in ((1, "shift"), (4, "ctrl"), (8, "alt"), (64, "super")):
        if state & bit:
            names.append(name)
    return names

def box_of(window, w, h):
    x, y, child = c_int(), c_int(), c_ulong()
    x11.XTranslateCoordinates(dpy, window, root, 0, 0, byref(x), byref(y), byref(child))
    return [x.value, y.value, w, h]

def drain():
    while x11.XPending(dpy) > 0:
        event = XEvent()
        x11.XNextEvent(dpy, byref(event))
        kind = event.type
        if kind == MappingNotify:
            x11.XRefreshKeyboardMapping(byref(event.xmapping))
            continue
        if kind == 28 and event.xany.window == STAMP["window"]:  # PropertyNotify
            STAMP["times"].append(event.xproperty.time)
            continue
        window = event.xany.window
        if window not in LOG:
            continue
        if kind in (KeyPress, KeyRelease):
            k = event.xkey
            sym = c_ulong()
            buf = ctypes.create_string_buffer(32)
            x11.XLookupString(byref(k), buf, 32, byref(sym), None)
            name = x11.XKeysymToString(sym.value)
            entry = {"kind": "key-press" if kind == KeyPress else "key-release", "x": k.x_root, "y": k.y_root,
                     "keysym": name.decode() if name else hex(sym.value), "modifiers": mods(k.state), "at": k.time}
            if kind == KeyPress and char_of(sym.value) is not None:
                entry["char"] = char_of(sym.value)
            LOG[window].append(entry)
            armed = ARMED["focus"]
            if kind == KeyPress and armed and armed[0] == window:
                armed[1] -= 1
                if armed[1] == 0:
                    x11.XSetInputFocus(dpy, armed[2], 2, 0)
                    x11.XSync(dpy, 0)
                    ARMED["focus"] = None
        elif kind in (ButtonPress, ButtonRelease):
            b = event.xbutton
            LOG[window].append({"kind": "button-press" if kind == ButtonPress else "button-release", "x": b.x_root, "y": b.y_root,
                                "button": b.button, "modifiers": mods(b.state), "at": b.time})
            armed = ARMED["raise"]
            if kind == ButtonPress and armed and armed[0] == window:
                x11.XRaiseWindow(dpy, armed[1])
                restack_above(armed[1])
                x11.XSync(dpy, 0)
                ARMED["raise"] = None
        elif kind == MotionNotify:
            b = event.xbutton
            LOG[window].append({"kind": "motion", "x": b.x_root, "y": b.y_root, "modifiers": mods(b.state), "at": b.time})

def wait_mapped(window, timeout=3.0):
    until = time.time() + timeout
    while time.time() < until:
        while x11.XPending(dpy) > 0:
            event = XEvent()
            x11.XNextEvent(dpy, byref(event))
            if event.type == MapNotify and event.xany.window == window:
                return True
            if event.type == MappingNotify:
                x11.XRefreshKeyboardMapping(byref(event.xmapping))
        time.sleep(0.005)
    return False

def wait_viewable(window, seconds):
    """Until the window is shown (IsViewable): under a window manager a map is the manager's to make, and a focus on a
    window not yet shown is refused BadMatch (W5-180). Events that come meanwhile are logged as the main loop logs them."""
    attrs = XWindowAttributes()
    until = time.time() + seconds
    while True:
        if x11.XGetWindowAttributes(dpy, window, byref(attrs)) and attrs.map_state == 2:
            return None
        if time.time() >= until:
            return attrs.map_state
        drain()
        time.sleep(0.005)

def handle(cmd):
    op = cmd.get("op")
    if op == "open":
        x, y, w, h = cmd["box"]
        colour = int(cmd.get("colour", 0x3366aa))
        # A child of another window, any client's, when "parent" names one: X lets any client do that.
        parent = int(cmd["parent"], 16) if cmd.get("parent") else root
        border = cmd.get("border") or {}
        if cmd.get("inputOnly"):
            # An InputOnly window: no pixels at all, yet it takes the input over its box.
            window = x11.XCreateWindow(dpy, parent, x, y, w, h, 0, 0, 2, None, 0, byref(XSetWindowAttributes()))  # InputOnly, CopyFromParent
        else:
            window = x11.XCreateSimpleWindow(dpy, parent, x, y, w, h, int(border.get("width", 0)), int(border.get("colour", 0)), colour)
        # "events": false selects no input, so what it is sent goes on to its parent (only its mapping is watched).
        x11.XSelectInput(dpy, window, MASK if cmd.get("events", True) else (1 << 17))
        if cmd.get("wmState"):
            # What a window manager writes on a window it manages (ICCCM): NormalState, no icon window. Any client may write it.
            state = (c_long * 2)(1, 0)
            x11.XChangeProperty(dpy, window, atom("WM_STATE"), atom("WM_STATE"), 32, 0, ctypes.cast(state, c_void_p), 2)
        if cmd.get("shapeHole"):
            # Its bounding shape: the box less the hole (SHAPE), set before it is mapped, so a window manager frames it shaped.
            hx, hy, hw, hh = cmd["shapeHole"]
            parts = [(0, 0, w, hy), (0, hy + hh, w, h - hy - hh), (0, hy, hx, hh), (hx + hw, hy, w - hx - hw, hh)]
            parts = [p for p in parts if p[2] > 0 and p[3] > 0]
            rects = (XRectangle * len(parts))(*[XRectangle(*p) for p in parts])
            xext.XShapeCombineRectangles(dpy, window, 0, 0, 0, rects, len(parts), 0, 0)  # ShapeBounding, ShapeSet, Unsorted
        if cmd.get("inputShapeEmpty"):
            # No input shape at all (SHAPE's input region, set empty), as an on-screen display makes itself: drawn, and
            # every point on it handed to what is below (W4-35).
            xext.XShapeCombineRectangles(dpy, window, 2, 0, 0, None, 0, 0, 0)  # ShapeInput, ShapeSet, no rectangles
        if cmd.get("overrideRedirect"):
            attrs = XSetWindowAttributes()
            attrs.override_redirect = 1
            x11.XChangeWindowAttributes(dpy, window, 1 << 9, byref(attrs))  # CWOverrideRedirect
        if cmd.get("opacity") is not None:
            value = (c_long * 1)(int(cmd["opacity"]))
            x11.XChangeProperty(dpy, window, atom("_NET_WM_WINDOW_OPACITY"), atom("CARDINAL"), 32, 0, ctypes.cast(value, c_void_p), 1)
        # Where it asked to be, so a window manager places it there (ICCCM: USPosition, USSize).
        hints = (c_long * 18)(1 | 2, x, y, w, h)
        if cmd.get("fixed"):
            # A size its application fixes (PMinSize | PMaxSize, smallest = largest), as a dialog does.
            hints[0] |= 16 | 32
            hints[5], hints[6], hints[7], hints[8] = w, h, w, h
        x11.XChangeProperty(dpy, window, atom("WM_NORMAL_HINTS"), atom("WM_SIZE_HINTS"), 32, 0, ctypes.cast(hints, c_void_p), 18)
        claims = cmd.get("claims") or {}
        cls = (claims.get("class") or ("oracle-%d" % os.getpid())).encode()
        wm_class = cls + b"\0" + cls + b"\0"
        x11.XChangeProperty(dpy, window, atom("WM_CLASS"), atom("STRING"), 8, 0, ctypes.c_char_p(wm_class), len(wm_class))
        pid = (c_long * 1)(int(claims.get("pid") or os.getpid()))
        x11.XChangeProperty(dpy, window, atom("_NET_WM_PID"), atom("CARDINAL"), 32, 0, ctypes.cast(pid, c_void_p), 1)
        title = cmd.get("title", "oracle").encode()
        x11.XChangeProperty(dpy, window, atom("WM_NAME"), atom("STRING"), 8, 0, ctypes.c_char_p(title), len(title))
        if cmd.get("desktop"):
            # The desktop itself, as GNOME's desktop icons say of their window (W5-412).
            kind = (c_long * 1)(atom("_NET_WM_WINDOW_TYPE_DESKTOP"))
            x11.XChangeProperty(dpy, window, atom("_NET_WM_WINDOW_TYPE"), atom("ATOM"), 32, 0, ctypes.cast(kind, c_void_p), 1)
        LOG[window] = []
        if cmd.get("mapped", True) is False:
            x11.XSync(dpy, 0)
            return {"id": "0x%x" % window, "box": [x, y, w, h]}
        x11.XMapRaised(dpy, window)
        x11.XSync(dpy, 0)
        wait_mapped(window) if not cmd.get("overrideRedirect") or parent != root else time.sleep(0.05)
        time.sleep(0.05)
        x11.XSync(dpy, 0)
        drain()
        LOG[window] = []
        # The border the server keeps, which a window manager may have set to 0 (mutter does, on every top-level).
        kept = XWindowAttributes()
        x11.XGetWindowAttributes(dpy, window, byref(kept))
        return {"id": "0x%x" % window, "box": box_of(window, w, h), "border": kept.border_width}
    if op == "move":
        window = int(cmd["id"], 16)
        x, y, w, h = cmd["box"]
        x11.XMoveResizeWindow(dpy, window, x, y, w, h)
        x11.XSync(dpy, 0)
        time.sleep(0.05)
        drain()
        return {"box": box_of(window, w, h)}
    if op == "recolour":
        window = int(cmd["id"], 16)
        x11.XSetWindowBackground(dpy, window, int(cmd["colour"]))
        if cmd.get("border") is not None:
            x11.XSetWindowBorder(dpy, window, int(cmd["border"]))
        x11.XClearWindow(dpy, window)
        x11.XSync(dpy, 0)
        time.sleep(0.05)
        return {}
    if op == "map":
        window = int(cmd["id"], 16)
        (x11.XMapRaised if cmd.get("up", True) else x11.XUnmapWindow)(dpy, window)
        x11.XSync(dpy, 0)
        if cmd.get("up", True):
            # Mapped means viewable: under a window manager the map is its to make, after a MapRequest.
            wait_mapped(window)
        return {}
    if op == "flicker":
        FLICKER["id"] = int(cmd["id"], 16) if cmd.get("id") else None
        FLICKER["every"] = float(cmd.get("everyMs", 5)) / 1000.0
        return {}
    if op == "grabChord":
        kc = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(b"Escape"))
        for extra in (0, 2, 16, 18):
            if cmd.get("on", True):
                x11.XGrabKey(dpy, kc, 4 | 8 | 1 | extra, root, 0, 1, 1)
            else:
                x11.XUngrabKey(dpy, kc, 4 | 8 | 1 | extra, root)
        x11.XSync(dpy, 0)
        return {}
    if op == "chord":
        # Press the keys as a person would, read the server's clock just after, then let go.
        if STAMP["window"] is None:
            STAMP["window"] = x11.XCreateSimpleWindow(dpy, root, 0, 0, 1, 1, 0, 0, 0)
            x11.XSelectInput(dpy, STAMP["window"], 1 << 22)  # PropertyChangeMask
            x11.XSync(dpy, 0)
        codes = [x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(name.encode())) for name in cmd["keys"]]
        for kc in codes:
            xtst.XTestFakeKeyEvent(dpy, kc, 1, 0)
        x11.XSync(dpy, 0)
        STAMP["times"] = []
        x11.XChangeProperty(dpy, STAMP["window"], atom("YAM_STAMP"), atom("STRING"), 8, 0, ctypes.c_char_p(b"t"), 1)
        x11.XSync(dpy, 0)
        until = time.time() + 2
        while not STAMP["times"] and time.time() < until:
            drain()
            time.sleep(0.001)
        time.sleep(float(cmd.get("holdMs", 50)) / 1000.0)
        for kc in reversed(codes):
            xtst.XTestFakeKeyEvent(dpy, kc, 0, 0)
        x11.XSync(dpy, 0)
        return {"serverTime": STAMP["times"][0] if STAMP["times"] else None}
    if op == "tap":
        kc = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(cmd["keysym"].encode()))
        xtst.XTestFakeKeyEvent(dpy, kc, 1, 0)
        xtst.XTestFakeKeyEvent(dpy, kc, 0, 0)
        x11.XSync(dpy, 0)
        return {}
    if op == "raise":
        x11.XRaiseWindow(dpy, int(cmd["id"], 16))
        restack_above(int(cmd["id"], 16))
        x11.XSync(dpy, 0)
        time.sleep(0.05)
        return {}
    if op == "close":
        window = int(cmd["id"], 16)
        x11.XDestroyWindow(dpy, window)
        x11.XSync(dpy, 0)
        LOG.pop(window, None)
        return {}
    if op == "focus":
        target = 1 if cmd["id"] == "pointer-root" else int(cmd["id"], 16)
        if target != 1:
            within = int(cmd.get("within", 5000))
            state = wait_viewable(target, within / 1000.0)
            if state is not None:
                raise RuntimeError("0x%x is not shown (%s) after %d ms, so it cannot take the focus" % (target, {0: "unmapped", 1: "its parent is not shown"}.get(state, "map state %d" % state), within))
        x11.XSetInputFocus(dpy, target, 2 if target != 1 else 1, 0)
        x11.XSync(dpy, 0)
        return {}
    if op == "focusAfterKeys":
        ARMED["focus"] = [int(cmd["from"], 16), int(cmd["count"]), int(cmd["to"], 16)]
        return {}
    if op == "raiseOnPress":
        ARMED["raise"] = [int(cmd["from"], 16), int(cmd["to"], 16)]
        return {}
    if op == "grab":
        window = int(cmd["id"], 16)
        if cmd["kind"] == "keyboard":
            got = x11.XGrabKeyboard(dpy, window, 0, 1, 1, 0)
        else:
            got = x11.XGrabPointer(dpy, window, 0, (1 << 2) | (1 << 3) | (1 << 6), 1, 1, 0, 0, 0)
        x11.XSync(dpy, 0)
        return {"status": got}
    if op == "ungrab":
        if cmd["kind"] == "keyboard":
            x11.XUngrabKeyboard(dpy, 0)
        else:
            x11.XUngrabPointer(dpy, 0)
        x11.XSync(dpy, 0)
        return {}
    if op == "holdKey":
        kc = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(cmd["keysym"].encode()))
        xtst.XTestFakeKeyEvent(dpy, kc, 1 if cmd.get("down", True) else 0, 0)
        x11.XSync(dpy, 0)
        return {"keycode": kc}
    if op == "log":
        drain()
        return {"events": [dict(e, window=cmd["id"]) for e in LOG.get(int(cmd["id"], 16), [])]}
    if op == "clear":
        drain()
        for key in LOG:
            LOG[key] = []
        return {}
    if op == "pointer":
        # A person moves the pointer: this client's own XTEST motion, not the helper's.
        xtst.XTestFakeMotionEvent(dpy, -1, int(cmd["x"]), int(cmd["y"]), 0)
        x11.XSync(dpy, 0)
        return {}
    if op == "frame":
        # The root's child that holds the window — a window manager's frame — and its box, border included; null when it is the window.
        window = int(cmd["id"], 16)
        top = window
        while True:
            r, parent, kids, n = c_ulong(), c_ulong(), POINTER(c_ulong)(), c_uint()
            if not x11.XQueryTree(dpy, top, byref(r), byref(parent), byref(kids), byref(n)):
                return {"frame": None}
            if kids:
                x11.XFree(kids)
            if parent.value in (0, root):
                break
            top = parent.value
        if top == window:
            return {"frame": None}
        x, y, child = c_int(), c_int(), c_ulong()
        x11.XTranslateCoordinates(dpy, top, root, 0, 0, byref(x), byref(y), byref(child))
        geometry = XWindowAttributes()
        x11.XGetWindowAttributes(dpy, top, byref(geometry))
        bw = geometry.border_width
        return {"frame": [x.value - bw, y.value - bw, geometry.width + 2 * bw, geometry.height + 2 * bw]}
    if op == "where":
        # Where the X server says a window's client area is (inside its border), and whether it has the input focus (W4-36).
        window = int(cmd["id"], 16)
        attrs = XWindowAttributes()
        if not x11.XGetWindowAttributes(dpy, window, byref(attrs)):
            return {"gone": True}
        focus, revert = c_ulong(), c_int()
        x11.XGetInputFocus(dpy, byref(focus), byref(revert))
        return {"box": box_of(window, attrs.width, attrs.height), "focused": focus.value == window}
    if op == "getFocus":
        focus, revert = c_ulong(), c_int()
        x11.XGetInputFocus(dpy, byref(focus), byref(revert))
        return {"focus": {0: "none", 1: "pointer-root"}.get(focus.value, "0x%x" % focus.value)}
    if op == "ping":
        x11.XSync(dpy, 0)
        drain()
        return {"pid": os.getpid()}
    return {"error": "no op %r" % op}

print(json.dumps({"ready": True, "pid": os.getpid()}), flush=True)
fd = x11.XConnectionNumber(dpy)
buffer = b""
stdin = sys.stdin.fileno()
while True:
    ready, _, _ = select.select([stdin, fd], [], [], 0.002 if FLICKER["id"] else 0.005)
    drain()
    if X_ERRORS:
        sys.stderr.write("oracle: %s, outside any command\n" % x_errors_said())
        sys.exit(1)
    if FLICKER["id"] and time.time() >= FLICKER["next"]:
        FLICKER["mapped"] = not FLICKER["mapped"]
        (x11.XMapRaised if FLICKER["mapped"] else x11.XUnmapWindow)(dpy, FLICKER["id"])
        x11.XFlush(dpy)
        FLICKER["next"] = time.time() + FLICKER["every"]
    if stdin in ready:
        chunk = os.read(stdin, 65536)
        if not chunk:
            break
        buffer += chunk
        while b"\n" in buffer:
            line, buffer = buffer.split(b"\n", 1)
            if not line.strip():
                continue
            cmd = json.loads(line)
            del X_ERRORS[:]
            try:
                reply = handle(cmd)
                x11.XSync(dpy, 0)
            except Exception as error:
                reply = {"error": "%s: %s" % (type(error).__name__, error)}
            if X_ERRORS:
                reply = {"error": x_errors_said()}
            reply["seq"] = cmd.get("seq")
            print(json.dumps(reply), flush=True)
