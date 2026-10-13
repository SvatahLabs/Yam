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
  /** Its name as the OS has it (`comm`), for a person to read; never a basis for a decision. */
  readonly name?: string;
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
  /** The process that owns the window, by the window system's word; absent when it cannot say. */
  readonly owner?: ProcessIdentity;
  /** For a menu or a dialog: the window it belongs to (`WM_TRANSIENT_FOR`). */
  readonly transientFor?: string;
  /** The client area: what the application draws. */
  readonly bounds: Box;
  /** The frame, decorations included, when the window manager drew one. */
  readonly frameBounds?: Box;
  /** A window that bypasses the window manager: menus, tooltips, notifications. */
  readonly overrideRedirect: boolean;
  /** `false` for a window that blends with what is under it; its region is never revealed. */
  readonly opaque: boolean;
  /** Visible on the screen (mapped and viewable). */
  readonly visible: boolean;
  readonly title?: string;
  readonly focused?: boolean;
}

/** A monitor (design §13.1). One per X screen in this version. */
export interface Monitor {
  readonly id: string;
  readonly name: string;
  readonly bounds: Box;
  /** Display units per physical pixel; 1 on X11. */
  readonly scaleFactor: number;
  /** Bits per pixel of the root window, as the server reports it. */
  readonly depth?: number;
}

/** A point in display units. */
export interface DisplayPoint {
  readonly x: number;
  readonly y: number;
}
