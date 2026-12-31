/**
 * What every part of the display adapter says about the screen: boxes, raw
 * images, windows and the processes behind them (computer-control design
 * §11–§13). Display units throughout: on X11 a unit is a pixel.
 */

/** A rectangle in display units: its top-left corner, width and height. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Raw pixels, as a driver hands them over: 8 bits per channel, RGBA, rows top
 * to bottom with no padding. Never written to disk unmasked (design §11.4, D8).
 */
export interface RawImage {
  readonly width: number;
  readonly height: number;
  /** `width * height * 4` bytes. */
  readonly data: Uint8Array;
}

/** A process, as the operating system says who it is — never as a window says. */
export interface ProcessIdentity {
  readonly pid: number;
  /** The executable's real path, as the OS reports it (`/proc/<pid>/exe`). */
  readonly executable?: string;
  /** When it started, in the OS's own unit: with the pid, what tells it from a later process with the same pid. */
  readonly start?: string;
  /**
   * Its name as the OS has it (`comm`): what a person reads, and one of the
   * names a scope may name it by on Linux, as the OS keeps it — never what a
   * window calls itself.
   */
  readonly name?: string;
  /** Its executable's fingerprint, by contents (`executableFingerprint`): how a copy of Yam at another path is still Yam (W3A-10). */
  readonly fingerprint?: string;
  /** macOS: the bundle identifier of the outermost application it is inside (`com.apple.TextEdit`), one more name a scope may name it by. */
  readonly bundle?: string;
  /**
   * Linux: the script an interpreter runs, its absolute path as
   * `/proc/<pid>/cmdline` gives it — read for `gjs` alone (YB-35), so that
   * GNOME's desktop, `gjs` running the Desktop Icons extension's script, is
   * known as that and no other `gjs` is.
   */
  readonly script?: string;
  /** Every process it descends from, as `pid@start`, itself first: how what Yam started is Yam's (CA-K05). */
  readonly ancestors?: readonly string[];
}

/**
 * One top-level window, in stacking order (design §13.1). `owner` is the
 * process the window system says created it; a window with no owner is one
 * that cannot be attributed, and is refused and masked, never trusted.
 */
export interface WindowInfo {
  /** The window's id, as the window system names it (X11: the client window, hex). */
  readonly id: string;
  /**
   * The window a reparenting window manager put it in, when there is one: its
   * decorations belong to the manager's own process, and the guard refuses a
   * point on them.
   */
  readonly frameId?: string;
  /**
   * For the window with the keyboard (`focused`), where it is a window inside
   * an application's window — GTK's 1x1 focus window inside gedit's — the
   * application's window as the window list names it (W5-1132): what the
   * keyboard is given back to, and read back by.
   */
  readonly application?: string;
  /** The process that owns the window, by the window system's word; absent when it cannot say. */
  readonly owner?: ProcessIdentity;
  /** For a menu or a dialog: the window it belongs to (`WM_TRANSIENT_FOR`). */
  readonly transientFor?: string;
  /**
   * The desktop itself, by the window's own type (X11: EWMH's
   * `_NET_WM_WINDOW_TYPE_DESKTOP`; GNOME's desktop icons are a gjs program's):
   * what a person calls it, for the words alone (W5-412). Its client writes
   * it, so it is never evidence of whose the window is or what may reach it.
   */
  readonly desktop?: true;
  /**
   * For the window with the keyboard (`focused`): GNOME Shell's overview
   * holds the keyboard (YB-35), so keys go to the Shell, and this is the
   * Shell's window, which X's input focus does not name. Never a window the
   * keyboard is given back to.
   */
  readonly shellHolds?: true;
  /**
   * The application's window, its border included: what it draws and where
   * it is hit. On X11 a window's border is its own, outside its inside box;
   * inside a window manager's frame, this is the client area.
   */
  readonly bounds: Box;
  /** The frame, decorations included, when the window manager drew one. */
  readonly frameBounds?: Box;
  /**
   * A shaped window's parts, when it is not a rectangle (X11's SHAPE
   * extension), in display units: what of its box it covers. Elsewhere in its
   * box what is below it shows, and is what a point there reaches. Absent: the
   * whole box.
   */
  readonly shape?: readonly Box[];
  /**
   * In a frame's kept table, for a source that reads shapes from the capture
   * (macOS): this window may be shown, but lies outside the frame's region, so
   * its shape was not read. No pixel of the frame depends on it. A point of
   * the display outside that region may be in a clear part of its box, so what
   * is there is asked of the platform's hit test.
   */
  readonly shapeUnread?: true;
  /**
   * Where the window takes pointer input, when that is not the whole window
   * (X11's SHAPE input region), in display units: a point elsewhere in its box
   * passes through to what is below it, as the window system's own hit-test
   * hands it on, and is that window's in the frame's table too (W4-35). Empty:
   * it takes no input at all — a click-through display, a key-cast. Its pixels
   * are still its own: masking goes by `shape`, never by this. Absent: it
   * takes input wherever it is drawn.
   */
  readonly inputShape?: readonly Box[];
  /**
   * Windows another process made inside this one — on X11 any client may make
   * a child of any window — in the order they nest, outermost first. Their
   * pixels are their own application's, revealed only when it may be and this
   * window is.
   */
  readonly embedded?: readonly EmbeddedWindow[];
  /** A window that bypasses the window manager: menus, tooltips, notifications. */
  readonly overrideRedirect: boolean;
  /** `false` for a window that blends with what is under it; its region is never revealed, but for `opaqueParts`. */
  readonly opaque: boolean;
  /**
   * Of a window that may blend (`opaque: false`), the parts it is drawn
   * opaque, in display units (W3A-93): on X11, what `_NET_WM_OPAQUE_REGION`
   * says — GTK's windows are depth 32 under a compositor, for their shadows
   * and round corners, and name their body so — and, in a frame, the
   * application's own window when it is not depth 32. There, the window is
   * revealed as an opaque one would be; the rest of it stays masked. Absent:
   * none.
   */
  readonly opaqueParts?: readonly Box[];
  /** Visible on the screen (mapped and viewable). */
  readonly visible: boolean;
  /**
   * macOS's own mark that the screen is being captured: a small window of
   * WindowServer's at a display's top-right corner, which a capture itself
   * makes appear (macOS 27.2.1, 2026-12-24). Only the macOS helper sets it,
   * from the kernel's word on the owner (`isCaptureIndicator`). A marked row
   * is not a change between a listing and a capture (`sameTable`); it stays
   * in the table and is masked as any window the view does not cover.
   */
  readonly captureIndicator?: true;
  readonly title?: string;
  readonly focused?: boolean;
}

/** A window another process made inside a top-level window (W3A-11). */
export interface EmbeddedWindow {
  readonly id: string;
  /** Its box with its border, in display units, clipped to the window it is inside. */
  readonly box: Box;
  /** The process that made it, by the window system's word; absent when it cannot say. */
  readonly owner?: ProcessIdentity;
  /** `false` when it may blend with what is under it. */
  readonly opaque: boolean;
}

/** A monitor (design §13.1): one per X screen; on macOS, one per active display, the main one "primary". */
export interface Monitor {
  readonly id: string;
  /**
   * The first monitor's own name, where the driver calls it "primary": on X11 RandR's
   * primary or, with no monitor flagged, the one nearest the top left (W5-62); on macOS
   * the main display's CGDirectDisplayID, and on Windows the primary's device name
   * (W5-165). A display is named by either.
   */
  readonly alias?: string;
  readonly name: string;
  readonly bounds: Box;
  /** Physical pixels per display unit: 1 on X11, 2 on a Retina display in macOS's points. */
  readonly scaleFactor: number;
  /** Bits per pixel of the root window, as the server reports it. */
  readonly depth?: number;
}

/** A point in display units. */
export interface DisplayPoint {
  readonly x: number;
  readonly y: number;
}
