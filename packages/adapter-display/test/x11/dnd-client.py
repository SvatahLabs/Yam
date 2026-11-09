"""An X client that drags and drops as a toolkit does, enough to show where a drop goes (W3A-33).

One process is one application. A "source" window starts a drag on a press of
button 1: it maps an override-redirect drag image of its own under the pointer
and moves it with the pointer, as Chromium, GTK and Qt do; Escape cancels; on
the release it finds the window the drop would go to — the topmost viewable
top-level under the pointer, its own drag image looked past, and the window in
it that says XdndAware — and sends it XdndDrop. A "target" window says
XdndAware and logs every XdndDrop it receives. It speaks no more XDND than
that: no enter, position or status, since what is under test is where the drop
goes, not the conversation. Every key press a window receives is logged too.

It can also hold a passive grab, as a window manager's binding or another
program's global shortcut does (W3A-37): a core XGrabKey/XGrabButton or an
XInput 2 XIGrabKeycode/XIGrabButton, on the root or on any window; whatever
the grab delivers to it is logged as "grabbed". With "replay", an XInput 2 button
grab is synchronous and gives each press back to the server to go on to the window
below it, as a window manager's click-to-focus grab does (mutter's, which holds the
button with any modifier: W5-410); that press is logged as "replayed". With "replayAfterMs" too, it gives each press back only that long after it
came, as mutter does when it is slow to (10-120 ms on GNOME, idle: W5-1413), and the pointer is frozen until then.

JSON lines on stdin, one answer each on stdout, as oracle-client.py. It imports
nothing of the display helper's.
"""
import ctypes, json, os, select, sys, time

x11 = ctypes.CDLL("libX11.so.6")
xi = ctypes.CDLL("libXi.so.6")
xext = ctypes.CDLL("libXext.so.6")
c_ulong, c_int, c_uint, c_long, c_void_p, POINTER, byref = ctypes.c_ulong, ctypes.c_int, ctypes.c_uint, ctypes.c_long, ctypes.c_void_p, ctypes.POINTER, ctypes.byref

def proto(f, res, *args):
    f.restype, f.argtypes = res, list(args)

class XSetWindowAttributes(ctypes.Structure):
    _fields_ = [("background_pixmap", c_ulong), ("background_pixel", c_ulong), ("border_pixmap", c_ulong), ("border_pixel", c_ulong),
                ("bit_gravity", c_int), ("win_gravity", c_int), ("backing_store", c_int), ("backing_planes", c_ulong), ("backing_pixel", c_ulong),
                ("save_under", c_int), ("event_mask", c_long), ("do_not_propagate_mask", c_long), ("override_redirect", c_int),
                ("colormap", c_ulong), ("cursor", c_ulong)]
class XWindowAttributes(ctypes.Structure):
    _fields_ = [("x", c_int), ("y", c_int), ("width", c_int), ("height", c_int), ("border_width", c_int), ("depth", c_int),
                ("visual", c_void_p), ("root", c_ulong), ("class_", c_int), ("bit_gravity", c_int), ("win_gravity", c_int),
                ("backing_store", c_int), ("backing_planes", c_ulong), ("backing_pixel", c_ulong), ("save_under", c_int),
                ("colormap", c_ulong), ("map_installed", c_int), ("map_state", c_int), ("all_event_masks", c_long),
                ("your_event_mask", c_long), ("do_not_propagate_mask", c_long), ("override_redirect", c_int), ("screen", c_void_p)]
class XSizeHints(ctypes.Structure):
    _fields_ = [("flags", c_long), ("x", c_int), ("y", c_int), ("width", c_int), ("height", c_int)] + [("pad%d" % i, c_int) for i in range(13)]
class XKeyEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong),
                ("root", c_ulong), ("subwindow", c_ulong), ("time", c_ulong), ("x", c_int), ("y", c_int),
                ("x_root", c_int), ("y_root", c_int), ("state", c_uint), ("code", c_uint), ("same_screen", c_int)]
class XClientMessageEvent(ctypes.Structure):
    _fields_ = [("type", c_int), ("serial", c_ulong), ("send_event", c_int), ("display", c_void_p), ("window", c_ulong),
                ("message_type", c_ulong), ("format", c_int), ("l", c_long * 5)]
class XEvent(ctypes.Union):
    _fields_ = [("type", c_int), ("xkey", XKeyEvent), ("xclient", XClientMessageEvent), ("pad", c_long * 24)]

proto(x11.XOpenDisplay, c_void_p, ctypes.c_char_p)
proto(x11.XDefaultRootWindow, c_ulong, c_void_p)
proto(x11.XCreateSimpleWindow, c_ulong, c_void_p, c_ulong, c_int, c_int, c_uint, c_uint, c_uint, c_ulong, c_ulong)
proto(x11.XCreateWindow, c_ulong, c_void_p, c_ulong, c_int, c_int, c_uint, c_uint, c_uint, c_int, c_uint, c_void_p, c_ulong, POINTER(XSetWindowAttributes))
proto(x11.XSelectInput, c_int, c_void_p, c_ulong, c_long)
proto(x11.XMapRaised, c_int, c_void_p, c_ulong)
proto(x11.XMoveWindow, c_int, c_void_p, c_ulong, c_int, c_int)
proto(x11.XDestroyWindow, c_int, c_void_p, c_ulong)
proto(x11.XSetInputFocus, c_int, c_void_p, c_ulong, c_int, c_ulong)
proto(x11.XSync, c_int, c_void_p, c_int)
proto(x11.XPending, c_int, c_void_p)
proto(x11.XConnectionNumber, c_int, c_void_p)
proto(x11.XNextEvent, c_int, c_void_p, POINTER(XEvent))
proto(x11.XInternAtom, c_ulong, c_void_p, ctypes.c_char_p, c_int)
proto(x11.XChangeProperty, c_int, c_void_p, c_ulong, c_ulong, c_ulong, c_int, c_int, c_void_p, c_int)
proto(x11.XGetWindowProperty, c_int, c_void_p, c_ulong, c_ulong, c_long, c_long, c_int, c_ulong, POINTER(c_ulong), POINTER(c_int), POINTER(c_ulong), POINTER(c_ulong), POINTER(c_void_p))
proto(x11.XFree, c_int, c_void_p)
proto(x11.XQueryTree, c_int, c_void_p, c_ulong, POINTER(c_ulong), POINTER(c_ulong), POINTER(POINTER(c_ulong)), POINTER(c_uint))
proto(x11.XGetWindowAttributes, c_int, c_void_p, c_ulong, POINTER(XWindowAttributes))
proto(x11.XTranslateCoordinates, c_int, c_void_p, c_ulong, c_ulong, c_int, c_int, POINTER(c_int), POINTER(c_int), POINTER(c_ulong))
proto(x11.XSendEvent, c_int, c_void_p, c_ulong, c_int, c_long, POINTER(XEvent))
proto(x11.XLookupKeysym, c_ulong, POINTER(XKeyEvent), c_int)
proto(x11.XKeysymToString, ctypes.c_char_p, c_ulong)
proto(x11.XSetWMNormalHints, None, c_void_p, c_ulong, POINTER(XSizeHints))
proto(x11.XStoreName, c_int, c_void_p, c_ulong, ctypes.c_char_p)
proto(x11.XSetErrorHandler, c_void_p, c_void_p)
proto(x11.XGrabKey, c_int, c_void_p, c_int, c_uint, c_ulong, c_int, c_int, c_int)
proto(x11.XGrabButton, c_int, c_void_p, c_uint, c_uint, c_ulong, c_int, c_uint, c_int, c_int, c_ulong, c_ulong)
proto(x11.XKeysymToKeycode, ctypes.c_ubyte, c_void_p, c_ulong)
proto(x11.XStringToKeysym, c_ulong, ctypes.c_char_p)
class XIEventMask(ctypes.Structure):
    _fields_ = [("deviceid", c_int), ("mask_len", c_int), ("mask", POINTER(ctypes.c_ubyte))]
class XIGrabModifiers(ctypes.Structure):
    _fields_ = [("modifiers", c_int), ("status", c_int)]
proto(xi.XIGrabKeycode, c_int, c_void_p, c_int, c_int, c_ulong, c_int, c_int, c_int, POINTER(XIEventMask), c_int, POINTER(XIGrabModifiers))
proto(xi.XIGrabButton, c_int, c_void_p, c_int, c_int, c_ulong, c_ulong, c_int, c_int, c_int, POINTER(XIEventMask), c_int, POINTER(XIGrabModifiers))
proto(xi.XIAllowEvents, c_int, c_void_p, c_int, c_int, c_ulong)
_errors = ctypes.CFUNCTYPE(c_int, c_void_p, c_void_p)(lambda d, e: 0)
x11.XSetErrorHandler(ctypes.cast(_errors, c_void_p))

dpy = x11.XOpenDisplay(None)
if not dpy:
    print(json.dumps({"ready": False, "error": "no display"}), flush=True)
    sys.exit(2)
root = x11.XDefaultRootWindow(dpy)
def atom(name):
    return x11.XInternAtom(dpy, name.encode(), 0)
XDND_AWARE, XDND_DROP, XA_ATOM = atom("XdndAware"), atom("XdndDrop"), 4
KeyPress, ButtonPress, ButtonRelease, MotionNotify, ClientMessage = 2, 4, 5, 6, 33
LOG = []
ROLE = {}     # window -> "source" | "target"
REPLAY = []   # set when a grab gives its presses back (XIReplayDevice)
REPLAY_AFTER = [0.0]  # how long after each press it does, in seconds
DRAG = {}     # the drag in progress: window, image, cancelled

def hexid(w):
    return "0x%x" % w

def has_prop(w, a):
    t, f, n, after, data = c_ulong(), c_int(), c_ulong(), c_ulong(), c_void_p()
    if x11.XGetWindowProperty(dpy, w, a, 0, 1, 0, 0, byref(t), byref(f), byref(n), byref(after), byref(data)) != 0:
        return False
    if data:
        x11.XFree(data)
    return t.value != 0

def kids(w):
    r, p, ch, n = c_ulong(), c_ulong(), POINTER(c_ulong)(), c_uint()
    if not x11.XQueryTree(dpy, w, byref(r), byref(p), byref(ch), byref(n)):
        return []
    out = [ch[i] for i in range(n.value)]
    if ch:
        x11.XFree(ch)
    return out

def aware_in(w, depth=0):
    if has_prop(w, XDND_AWARE):
        return w
    if depth >= 3:
        return None
    for k in reversed(kids(w)):
        found = aware_in(k, depth + 1)
        if found:
            return found
    return None

def drop_target(x, y, skip):
    """The topmost viewable top-level under (x, y), past `skip`, and the XdndAware window in it, as an XDND source finds it."""
    for top in reversed(kids(root)):
        if top == skip:
            continue
        a = XWindowAttributes()
        if not x11.XGetWindowAttributes(dpy, top, byref(a)) or a.map_state != 2 or a.class_ == 2:
            continue
        b = a.border_width
        if a.x <= x < a.x + a.width + 2 * b and a.y <= y < a.y + a.height + 2 * b and takes_input_at(top, x - a.x - b, y - a.y - b):
            return top, aware_in(top)
    return None, None

class XRectangle(ctypes.Structure):
    _fields_ = [("x", ctypes.c_short), ("y", ctypes.c_short), ("width", ctypes.c_ushort), ("height", ctypes.c_ushort)]

xext.XShapeGetRectangles.restype = POINTER(XRectangle)
xext.XShapeGetRectangles.argtypes = [c_void_p, c_ulong, c_int, POINTER(c_int), POINTER(c_int)]

def takes_input_at(top, x, y):
    """Whether a top-level's input shape holds (x, y), from its inside corner: Chromium's and GTK's drag sources look
    past a window that takes no input there (W5-860), as the server's own hit-test does."""
    count, ordering = c_int(), c_int()
    rects = xext.XShapeGetRectangles(dpy, top, 2, byref(count), byref(ordering))  # ShapeInput
    try:
        return any(rects[i].x <= x < rects[i].x + rects[i].width and rects[i].y <= y < rects[i].y + rects[i].height for i in range(count.value))
    finally:
        if rects:
            x11.XFree(rects)

def open_window(cmd):
    x, y, w, h = cmd["box"]
    win = x11.XCreateSimpleWindow(dpy, root, x, y, w, h, 0, 0, int(cmd.get("colour", 0x336699)))
    x11.XStoreName(dpy, win, str(cmd.get("title", "dnd")).encode())
    hints = XSizeHints()
    hints.flags, hints.x, hints.y, hints.width, hints.height = 1 | 2 | 4 | 8, x, y, w, h
    x11.XSetWMNormalHints(dpy, win, byref(hints))
    role = cmd.get("role", "target")
    ROLE[win] = role
    if role == "target":
        version = c_long(5)
        x11.XChangeProperty(dpy, win, XDND_AWARE, XA_ATOM, 32, 0, ctypes.cast(byref(version), c_void_p), 1)
    x11.XSelectInput(dpy, win, (1 << 0) | (1 << 2) | (1 << 3) | (1 << 6) | (1 << 17))
    x11.XMapRaised(dpy, win)
    x11.XSync(dpy, 0)
    return win

def handle_event(ev):
    t = ev.type & 0x7f
    k = ev.xkey
    if t == 35:
        if REPLAY:
            if REPLAY_AFTER[0]:
                time.sleep(REPLAY_AFTER[0])
            xi.XIAllowEvents(dpy, 2, 2, 0)
            x11.XSync(dpy, 0)
            LOG.append({"kind": "replayed", "window": "xi2"})
            return
        LOG.append({"kind": "grabbed", "window": "xi2"})
        return
    if t in (KeyPress, ButtonPress) and k.window not in ROLE:
        LOG.append({"kind": "grabbed", "window": hexid(k.window), "code": k.code})
        return
    if t == KeyPress and k.window in ROLE:
        sym = x11.XLookupKeysym(byref(k), 0)
        name = x11.XKeysymToString(sym)
        LOG.append({"kind": "key-press", "window": hexid(k.window), "keysym": name.decode() if name else hex(sym)})
        if DRAG and name == b"Escape":
            DRAG["cancelled"] = True
            LOG.append({"kind": "drag-cancelled", "window": hexid(DRAG["window"])})
    elif t == ButtonPress and k.code == 1 and ROLE.get(k.window) == "source" and not DRAG:
        attrs = XSetWindowAttributes()
        attrs.override_redirect = 1
        attrs.background_pixel = 0x99cc33
        image = x11.XCreateWindow(dpy, root, k.x_root - 60, k.y_root - 40, 120, 80, 0, 0, 1, None, (1 << 9) | (1 << 1), byref(attrs))
        x11.XMapRaised(dpy, image)
        x11.XSync(dpy, 0)
        DRAG.update({"window": k.window, "image": image, "cancelled": False})
        LOG.append({"kind": "drag-start", "window": hexid(k.window), "image": hexid(image)})
    elif t == MotionNotify and DRAG:
        x11.XMoveWindow(dpy, DRAG["image"], k.x_root - 60, k.y_root - 40)
        x11.XSync(dpy, 0)
    elif t == ButtonRelease and k.code == 1 and DRAG:
        image, source, cancelled = DRAG["image"], DRAG["window"], DRAG["cancelled"]
        top, target = drop_target(k.x_root, k.y_root, image)
        x11.XDestroyWindow(dpy, image)
        DRAG.clear()
        if cancelled:
            LOG.append({"kind": "drop-not-sent", "window": hexid(source), "why": "cancelled"})
        elif target:
            drop = XEvent()
            drop.xclient.type, drop.xclient.window, drop.xclient.message_type, drop.xclient.format = ClientMessage, target, XDND_DROP, 32
            drop.xclient.l[0], drop.xclient.l[2] = source, k.time
            x11.XSendEvent(dpy, target, 0, 0, byref(drop))
            LOG.append({"kind": "drop-sent", "window": hexid(source), "to": hexid(target), "at": [k.x_root, k.y_root]})
        else:
            LOG.append({"kind": "drop-not-sent", "window": hexid(source), "why": "nothing there takes a drop", "top": hexid(top or 0)})
        x11.XSync(dpy, 0)
    elif t == ClientMessage and ev.xclient.message_type == XDND_DROP and ev.xclient.window in ROLE:
        LOG.append({"kind": "drop", "window": hexid(ev.xclient.window), "from": hexid(ev.xclient.l[0])})

def drain():
    while x11.XPending(dpy) > 0:
        ev = XEvent()
        x11.XNextEvent(dpy, byref(ev))
        handle_event(ev)

def answer(cmd):
    op = cmd.get("op")
    out = {"seq": cmd.get("seq")}
    if op == "open":
        win = open_window(cmd)
        x11.XSync(dpy, 0)
        drain()
        tx, ty, child = c_int(), c_int(), c_ulong()
        x11.XTranslateCoordinates(dpy, win, root, 0, 0, byref(tx), byref(ty), byref(child))
        out.update({"id": hexid(win), "x": tx.value, "y": ty.value})
    elif op in ("grabKey", "grabButton"):
        on = root if cmd.get("id", "root") == "root" else int(cmd["id"], 16)
        mods = int(cmd.get("mods", 0))
        if cmd.get("xi2"):
            bits = (ctypes.c_ubyte * 4)()
            for b in ((2, 3) if op == "grabKey" else (4, 5)):
                bits[b >> 3] |= 1 << (b & 7)
            mask = XIEventMask(3 if op == "grabKey" else 2, 4, ctypes.cast(bits, POINTER(ctypes.c_ubyte)))
            m = (XIGrabModifiers * 1)(XIGrabModifiers(mods, 0))
            if op == "grabKey":
                kc = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(cmd["keysym"].encode()))
                failed = xi.XIGrabKeycode(dpy, 3, kc, on, 1, 1, 0, byref(mask), 1, m)
            else:
                if cmd.get("replay"):
                    REPLAY.append(True)
                    REPLAY_AFTER[0] = float(cmd.get("replayAfterMs", 0)) / 1000.0
                failed = xi.XIGrabButton(dpy, 2, int(cmd["button"]), on, 0, 0 if cmd.get("replay") else 1, 1, 0, byref(mask), 1, m)
            out["status"] = failed
        elif op == "grabKey":
            kc = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(cmd["keysym"].encode()))
            x11.XGrabKey(dpy, kc, mods, on, 0, 1, 1)
        else:
            x11.XGrabButton(dpy, int(cmd["button"]), mods, on, 0, (1 << 2) | (1 << 3), 1, 1, 0, 0)
        x11.XSync(dpy, 0)
    elif op == "focus":
        x11.XSetInputFocus(dpy, 1 if cmd["id"] == "pointer-root" else int(cmd["id"], 16), 1 if cmd["id"] == "pointer-root" else 2, 0)
        x11.XSync(dpy, 0)
    elif op == "where":
        tx, ty, child = c_int(), c_int(), c_ulong()
        x11.XTranslateCoordinates(dpy, int(cmd["id"], 16), root, 0, 0, byref(tx), byref(ty), byref(child))
        out.update({"x": tx.value, "y": ty.value})
    elif op == "log":
        x11.XSync(dpy, 0)
        drain()
        out["events"] = list(LOG)
    elif op == "clear":
        x11.XSync(dpy, 0)
        drain()
        del LOG[:]
    elif op != "ping":
        out["error"] = "no op %s" % op
    print(json.dumps(out), flush=True)

print(json.dumps({"ready": True, "pid": os.getpid()}), flush=True)
fd = x11.XConnectionNumber(dpy)
pending = b""
while True:
    drain()
    ready, _, _ = select.select([0, fd], [], [], 0.05)
    if 0 in ready:
        chunk = os.read(0, 65536)
        if not chunk:
            break
        pending += chunk
        while b"\n" in pending:
            line, pending = pending.split(b"\n", 1)
            if line.strip():
                drain()
                answer(json.loads(line))
