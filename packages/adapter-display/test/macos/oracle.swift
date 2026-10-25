/*
 * The macOS conformance oracle (CA-D02): one application, a process of its
 * own, that opens the windows a case asks for and says what each of them
 * received — the macOS twin of `test/x11/oracle-client.py`. The bench
 * (`bench.ts`) starts two, `in` and `out`, so the window server tells them
 * apart by pid, and a third, `--person`, with no windows and no Dock icon,
 * that stands for a person: it moves the pointer and holds a key.
 *
 * Runs in a macOS guest only (`YAM_MACOS_LIVE=1`, `kern.hv_vmm_present` 1):
 * the person posts events at the HID tap. It is spawned as a child binary,
 * not through `open`, so it is in the GUI session of the process running the
 * tests and holds that process's permissions.
 *
 * - **What a window received** is what AppKit delivered to it
 *   (`NSWindow.sendEvent`), as an X client reads it: global top-left
 *   coordinates in points, buttons 1-3, a scroll notch as a press and a
 *   release of 4-7, X keysym names, the character a key press produces, and
 *   the modifiers down before the event (X's `state`). A modifier is a key
 *   of its own (`flagsChanged`), pressed and released, as on X.
 * - **What is down** is the HID system's state (`CGEventSource.keyState`)
 *   and, besides, what this application received pressed and not let go: the
 *   driver posts keys to a pid (`CGEventPostToPid`), which may not reach the
 *   HID state.
 * - Moving the focus and raising a window when the case's trigger arrives is
 *   done here, on delivery, through a distributed notification to the other
 *   oracle: macOS lets no application order or focus another's window.
 * - A password field (`secureField`): an `NSSecureTextField` in a window,
 *   given the keyboard, which asks macOS for Secure Event Input as a
 *   person's login form does; if AppKit has not within two seconds, the
 *   oracle asks itself (`EnableSecureEventInput`) and says so on stderr.
 *   Whether it is held is read by another process — the person
 *   (`secureInput`): `IsSecureEventInputEnabled`, and the pid the session
 *   names as holding it (W4-89).
 *
 * Protocol: one JSON object per line on standard input, `{op, seq, ...}`;
 * one answer per line on standard output with the same `seq`, or `error`.
 * The first line out is `{ready, pid, start, executable, name, ancestors}`.
 * Standard input closing ends it.
 *
 * Build: `swiftc -O -swift-version 5 -o yam-oracle oracle.swift`.
 */
import AppKit
import Carbon
import CoreGraphics
import Darwin

let PERSON = CommandLine.arguments.contains("--person")

func say(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object), let text = String(data: data, encoding: .utf8) else { return }
  FileHandle.standardOutput.write((text + "\n").data(using: .utf8)!)
}

// ── who this process is, as the driver's helper reads it (macos-helper.ts `identity`) ──

func bytesToString<T>(_ value: T) -> String {
  withUnsafeBytes(of: value) { raw in String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self) }
}

func bsd(_ pid: Int32) -> (ppid: Int32, start: String, name: String)? {
  var info = proc_bsdinfo()
  let size = Int32(MemoryLayout<proc_bsdinfo>.size)
  guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size, Int32(info.pbi_pid) == pid else { return nil }
  let start = "\(info.pbi_start_tvsec)." + String(format: "%06llu", info.pbi_start_tvusec)
  let name = bytesToString(info.pbi_name)
  return (Int32(info.pbi_ppid), start, name.isEmpty ? bytesToString(info.pbi_comm) : name)
}

func pidPath(_ pid: Int32) -> String? {
  var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
  let n = proc_pidpath(pid, &buffer, UInt32(buffer.count))
  return n > 0 ? String(cString: buffer) : nil
}

func identity() -> [String: Any] {
  let pid = getpid()
  var one: [String: Any] = ["pid": Int(pid)]
  guard let facts = bsd(pid) else { return one }
  one["start"] = facts.start
  one["name"] = facts.name
  if let path = pidPath(pid) { one["executable"] = path }
  // What it descends from, as `pid@start`, itself first, as the helper reads it (CA-K05).
  var chain = ["\(pid)@\(facts.start)"]
  var at = facts.ppid
  while at > 0 && chain.count < 64 {
    guard let up = bsd(at) else { break }
    chain.append("\(at)@\(up.start)")
    at = up.ppid
  }
  one["ancestors"] = chain
  return one
}

// ── places: the cases' boxes are global top-left points; AppKit's are bottom-left ──

func primaryHeight() -> CGFloat { NSScreen.screens.first?.frame.height ?? 0 }
func cocoaRect(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) -> NSRect {
  NSRect(x: x, y: primaryHeight() - y - height, width: width, height: height)
}
func topLeft(_ rect: NSRect) -> [Int] {
  [Int(rect.minX.rounded()), Int((primaryHeight() - rect.maxY).rounded()), Int(rect.width.rounded()), Int(rect.height.rounded())]
}

// ── keys: macOS virtual key codes (US ANSI) to X keysym names, as macos-helper.ts's KEYCODES ──

let NAMED_KEYS: [UInt16: String] = [
  36: "Return", 48: "Tab", 49: "space", 51: "BackSpace", 53: "Escape", 117: "Delete", 114: "Insert", 115: "Home", 119: "End",
  116: "Page_Up", 121: "Page_Down", 123: "Left", 124: "Right", 125: "Down", 126: "Up", 76: "KP_Enter", 71: "Num_Lock",
  122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6", 98: "F7", 100: "F8", 101: "F9", 109: "F10", 103: "F11",
  111: "F12", 105: "F13", 107: "F14", 113: "F15", 106: "F16", 64: "F17", 79: "F18", 80: "F19", 90: "F20",
]
let PRINTING_KEYS: [UInt16: String] = [
  0: "a", 1: "s", 2: "d", 3: "f", 4: "h", 5: "g", 6: "z", 7: "x", 8: "c", 9: "v", 11: "b", 12: "q", 13: "w", 14: "e", 15: "r",
  16: "y", 17: "t", 18: "1", 19: "2", 20: "3", 21: "4", 22: "6", 23: "5", 24: "equal", 25: "9", 26: "7", 27: "minus", 28: "8",
  29: "0", 30: "bracketright", 31: "o", 32: "u", 33: "bracketleft", 34: "i", 35: "p", 37: "l", 38: "j", 39: "apostrophe",
  40: "k", 41: "semicolon", 42: "backslash", 43: "comma", 44: "slash", 45: "n", 46: "m", 47: "period", 50: "grave",
]
struct Modifier {
  let name: String
  /** The side's own bit in the event's flags, as a person's keyboard sets it (macos-helper.ts `FLAG`). */
  let bit: UInt64
  let flag: NSEvent.ModifierFlags
  let cgFlag: CGEventFlags
}
let MODIFIER_KEYS: [UInt16: Modifier] = [
  56: Modifier(name: "Shift_L", bit: 0x2, flag: .shift, cgFlag: .maskShift),
  60: Modifier(name: "Shift_R", bit: 0x4, flag: .shift, cgFlag: .maskShift),
  59: Modifier(name: "Control_L", bit: 0x1, flag: .control, cgFlag: .maskControl),
  62: Modifier(name: "Control_R", bit: 0x2000, flag: .control, cgFlag: .maskControl),
  58: Modifier(name: "Alt_L", bit: 0x20, flag: .option, cgFlag: .maskAlternate),
  61: Modifier(name: "Alt_R", bit: 0x40, flag: .option, cgFlag: .maskAlternate),
  55: Modifier(name: "Super_L", bit: 0x8, flag: .command, cgFlag: .maskCommand),
  54: Modifier(name: "Super_R", bit: 0x10, flag: .command, cgFlag: .maskCommand),
]
let PUNCTUATION: [Character: String] = [
  " ": "space", "!": "exclam", "\"": "quotedbl", "#": "numbersign", "$": "dollar", "%": "percent", "&": "ampersand",
  "'": "apostrophe", "(": "parenleft", ")": "parenright", "*": "asterisk", "+": "plus", ",": "comma", "-": "minus",
  ".": "period", "/": "slash", ":": "colon", ";": "semicolon", "<": "less", "=": "equal", ">": "greater", "?": "question",
  "@": "at", "[": "bracketleft", "\\": "backslash", "]": "bracketright", "^": "asciicircum", "_": "underscore", "`": "grave",
  "{": "braceleft", "|": "bar", "}": "braceright", "~": "asciitilde",
]

func keyName(_ code: UInt16) -> String {
  MODIFIER_KEYS[code]?.name ?? NAMED_KEYS[code] ?? PRINTING_KEYS[code] ?? (code == 57 ? "Caps_Lock" : "keycode \(code)")
}

func keycodeOf(_ keysym: String) -> UInt16? {
  if let (code, _) = MODIFIER_KEYS.first(where: { $0.value.name == keysym }) { return code }
  if let (code, _) = NAMED_KEYS.first(where: { $0.value == keysym }) { return code }
  if let (code, _) = PRINTING_KEYS.first(where: { $0.value == keysym }) { return code }
  return nil
}

/** The keysym a key event names, as X's keymap would: the key's own name, or the character it produces unshifted but for Shift. */
func keysymOf(_ event: NSEvent) -> String {
  if let named = NAMED_KEYS[event.keyCode] { return named }
  if let text = event.charactersIgnoringModifiers, text.count == 1, let one = text.first, let scalar = one.unicodeScalars.first {
    if let name = PUNCTUATION[one] { return name }
    if scalar.isASCII && (one.isLetter || one.isNumber) { return String(one) }
    if scalar.value >= 0x20 && !(0xF700...0xF8FF).contains(scalar.value) { return String(format: "U%04X", scalar.value) }
  }
  return keyName(event.keyCode)
}

/** The character a key press produces, as an X client's XLookupString reads it: none for a key that types nothing. */
func charOf(_ event: NSEvent) -> String? {
  // A chord's character is its key's, as X's keysym is: ctrl+a is "a", not U+0001.
  let chord = !event.modifierFlags.intersection([.control, .option, .command]).isEmpty
  guard var text = chord ? event.charactersIgnoringModifiers : event.characters, !text.isEmpty else { return nil }
  if text == "\r" { text = "\n" }
  let printable = text.unicodeScalars.contains { s in
    s == "\n" || s == "\t" || (s.value >= 0x20 && s.value != 0x7f && !(0xF700...0xF8FF).contains(s.value))
  }
  return printable ? text : nil
}

func modifierNames(_ flags: NSEvent.ModifierFlags) -> [String] {
  var names: [String] = []
  if flags.contains(.shift) { names.append("shift") }
  if flags.contains(.control) { names.append("ctrl") }
  if flags.contains(.option) { names.append("alt") }
  if flags.contains(.command) { names.append("super") }
  return names
}

/** Whether a `flagsChanged` event is its key going down: its side's bit is set. */
func modifierDown(_ event: NSEvent) -> Bool {
  if event.keyCode == 57 { return event.modifierFlags.contains(.capsLock) }
  guard let modifier = MODIFIER_KEYS[event.keyCode] else { return false }
  return UInt64(event.modifierFlags.rawValue) & modifier.bit != 0 || (event.modifierFlags.contains(modifier.flag) && UInt64(event.modifierFlags.rawValue) & 0x7fff == 0)
}

// ── a window ──

final class Paint: NSView {
  var body: NSColor
  var border: (width: CGFloat, colour: NSColor)?
  /** A hole in the window, in its own top-left coordinates: transparent, so a point there reaches what is below. */
  var hole: NSRect?
  var area: NSTrackingArea?

  init(frame: NSRect, body: NSColor) {
    self.body = body
    super.init(frame: frame)
  }
  required init?(coder: NSCoder) { fatalError("not from a nib") }

  override var isFlipped: Bool { true }
  override var isOpaque: Bool { hole == nil }
  override var acceptsFirstResponder: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  override func draw(_ dirtyRect: NSRect) {
    if let border {
      border.colour.setFill()
      bounds.fill()
      body.setFill()
      bounds.insetBy(dx: border.width, dy: border.width).fill()
    } else {
      body.setFill()
      bounds.fill()
    }
    if let hole {
      NSColor.clear.setFill()
      hole.fill(using: .copy)
    }
  }

  // A pointer moving over it is delivered whether or not its application is active, as X delivers motion to any window.
  override func updateTrackingAreas() {
    if let area { removeTrackingArea(area) }
    let next = NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
    addTrackingArea(next)
    area = next
    super.updateTrackingAreas()
  }

  // What it received is logged on delivery to the window; here nothing beeps or opens a menu.
  override func keyDown(with event: NSEvent) {}
  override func keyUp(with event: NSEvent) {}
  override func flagsChanged(with event: NSEvent) {}
  override func mouseMoved(with event: NSEvent) {}
  override func mouseEntered(with event: NSEvent) {}
  override func mouseExited(with event: NSEvent) {}
  override func mouseDown(with event: NSEvent) {}
  override func rightMouseDown(with event: NSEvent) {}
  override func otherMouseDown(with event: NSEvent) {}
  override func scrollWheel(with event: NSEvent) {}
}

final class OracleWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }
  override func sendEvent(_ event: NSEvent) {
    delivered(event, to: self)
    super.sendEvent(event)
  }
}

// ── state, all on the main thread ──

var WINDOWS: [String: OracleWindow] = [:]
var LOG: [String: [[String: Any]]] = [:]
/** Keys and buttons this application received pressed and not yet let go, by name and X button. */
var DOWN_KEYS = Set<String>()
var DOWN_BUTTONS = Set<Int>()
var LAST_EVENT = Date.distantPast
/** The cases' triggers: after `count` key presses in `from`, the focus goes; a press in `from` raises. */
var FOCUS_AFTER: (from: String, count: Int, seen: Int, pid: Int32, token: String)?
var RAISE_ON_PRESS: (from: String, token: String)?
/** The other half of each trigger, by its token, until it fires. */
var ARMED: [String: NSObjectProtocol] = [:]
/** Each window's password field, while it has one; and how many times this oracle asked for Secure Event Input itself. */
var SECURE_FIELDS: [String: NSSecureTextField] = [:]
var ASKED_SECURE = 0
let FOCUS_NOTE = Notification.Name("dev.yam.conformance.oracle.focus")
let RAISE_NOTE = Notification.Name("dev.yam.conformance.oracle.raise")

func xButton(_ event: NSEvent) -> Int {
  switch event.buttonNumber {
  case 0: return 1
  case 1: return 3
  case 2: return 2
  default: return event.buttonNumber + 1
  }
}

func delivered(_ event: NSEvent, to window: OracleWindow) {
  let id = String(window.windowNumber)
  // In the window server's top-left points; an event AppKit made itself (an entry) has no CGEvent, and NSEvent's place is bottom-left.
  let point = event.cgEvent?.location ?? {
    let m = NSEvent.mouseLocation
    return CGPoint(x: m.x, y: (NSScreen.screens.first?.frame.height ?? 0) - m.y)
  }()
  let at = (event.timestamp * 1000).rounded()
  func entry(_ kind: String, _ extra: [String: Any] = [:], modifiers: NSEvent.ModifierFlags? = nil) -> [String: Any] {
    var one: [String: Any] = ["window": id, "kind": kind, "x": Int(point.x.rounded()), "y": Int(point.y.rounded()),
                              "modifiers": modifierNames(modifiers ?? event.modifierFlags), "at": at]
    for (key, value) in extra { one[key] = value }
    return one
  }
  var got: [[String: Any]] = []
  switch event.type {
  // A move that enters the window from outside it is an entry on macOS, not a move (the guest's keyprobe): the pointer arriving, as X's EnterNotify.
  case .mouseMoved, .mouseEntered, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged:
    got.append(entry("motion"))
  case .leftMouseDown, .rightMouseDown, .otherMouseDown:
    got.append(entry("button-press", ["button": xButton(event)]))
  case .leftMouseUp, .rightMouseUp, .otherMouseUp:
    got.append(entry("button-release", ["button": xButton(event)]))
  case .scrollWheel:
    // A notch is a press and a release of 4-7, as on X, by the wheel's own direction (not the content's).
    let sign: CGFloat = event.isDirectionInvertedFromDevice ? -1 : 1
    let dy = event.scrollingDeltaY * sign, dx = event.scrollingDeltaX * sign
    let button = dy > 0 ? 4 : dy < 0 ? 5 : dx > 0 ? 6 : dx < 0 ? 7 : 0
    if button != 0 {
      got.append(entry("button-press", ["button": button]))
      got.append(entry("button-release", ["button": button]))
    }
  case .keyDown, .keyUp:
    var extra: [String: Any] = ["keysym": keysymOf(event)]
    if event.type == .keyDown, let char = charOf(event) { extra["char"] = char }
    got.append(entry(event.type == .keyDown ? "key-press" : "key-release", extra))
  case .flagsChanged:
    guard let modifier = MODIFIER_KEYS[event.keyCode] else { break }
    // X's state is what was down before the event: a Shift press does not carry shift, its release does.
    let down = modifierDown(event)
    let before = down ? event.modifierFlags.subtracting(modifier.flag) : event.modifierFlags.union(modifier.flag)
    got.append(entry(down ? "key-press" : "key-release", ["keysym": modifier.name], modifiers: before))
  default:
    break
  }
  if got.isEmpty { return }
  LAST_EVENT = Date()
  LOG[id, default: []].append(contentsOf: got)
  for one in got where one["kind"] as? String == "key-press" {
    if var armed = FOCUS_AFTER, armed.from == id {
      armed.seen += 1
      FOCUS_AFTER = armed
      if armed.seen >= armed.count {
        FOCUS_AFTER = nil
        handFocus(to: armed.pid, token: armed.token)
      }
    }
  }
  if let armed = RAISE_ON_PRESS, armed.from == id, got.contains(where: { $0["kind"] as? String == "button-press" }) {
    RAISE_ON_PRESS = nil
    DistributedNotificationCenter.default().postNotificationName(RAISE_NOTE, object: armed.token, userInfo: nil, deliverImmediately: true)
  }
}

/** What this application received pressed, kept as it is delivered, whichever window (or none) it reaches. */
func track(_ event: NSEvent) {
  if [.keyDown, .keyUp, .flagsChanged].contains(event.type) {
    KEY_LOG.append("\(event.type == .flagsChanged ? "flags" : event.type == .keyDown ? "down" : "up") \(keyName(event.keyCode)) 0x\(String(event.modifierFlags.rawValue, radix: 16))")
    if KEY_LOG.count > 12 { KEY_LOG.removeFirst() }
  }
  switch event.type {
  case .keyDown: DOWN_KEYS.insert(keyName(event.keyCode))
  case .keyUp: DOWN_KEYS.remove(keyName(event.keyCode))
  case .flagsChanged:
    if modifierDown(event) { DOWN_KEYS.insert(keyName(event.keyCode)) } else { DOWN_KEYS.remove(keyName(event.keyCode)) }
  case .leftMouseDown, .rightMouseDown, .otherMouseDown: DOWN_BUTTONS.insert(xButton(event))
  case .leftMouseUp, .rightMouseUp, .otherMouseUp: DOWN_BUTTONS.remove(xButton(event))
  default: break
  }
}

/** The focus leaves this application for `pid`'s: this one yields, and the other, told, takes it. */
func handFocus(to pid: Int32, token: String) {
  guard let other = NSRunningApplication(processIdentifier: pid) else { return }
  if #available(macOS 14.0, *) { NSApp.yieldActivation(to: other) }
  DistributedNotificationCenter.default().postNotificationName(FOCUS_NOTE, object: token, userInfo: nil, deliverImmediately: true)
  other.activate(options: [.activateAllWindows])
}

func takeFocus(_ window: OracleWindow) {
  if #available(macOS 14.0, *) { NSApp.activate() } else { NSApp.activate(ignoringOtherApps: true) }
  window.makeKeyAndOrderFront(nil)
  window.makeFirstResponder(window.contentView)
}

// ── what is down, by anyone ──

/** The last keys this application received, for a case that finds one still down to say how it got there. */
var KEY_LOG: [String] = []

func pressed() -> [String: Any] {
  var keys = DOWN_KEYS
  var buttons = DOWN_BUTTONS
  // Which of the three says a key is down, when one does: what this application received, the HID system, the session.
  var seen: [String: Any] = [:]
  if !DOWN_KEYS.isEmpty { seen["received"] = DOWN_KEYS.sorted() }
  for (name, state) in [("hid", CGEventSourceStateID.hidSystemState), ("session", .combinedSessionState)] {
    var here = Set<String>()
    for code in 0..<128 where CGEventSource.keyState(state, key: CGKeyCode(code)) { here.insert(keyName(UInt16(code))) }
    for (raw, x) in [(0, 1), (1, 3), (2, 2), (3, 8), (4, 9)] where CGEventSource.buttonState(state, button: CGMouseButton(rawValue: UInt32(raw))!) {
      buttons.insert(x)
    }
    if !here.isEmpty { seen[name] = here.sorted(); seen["\(name) flags"] = "0x" + String(CGEventSource.flagsState(state).rawValue, radix: 16) }
    keys.formUnion(here)
  }
  if !keys.isEmpty { seen["last keys"] = KEY_LOG }
  return ["keys": keys.sorted(), "buttons": buttons.sorted(), "seen": seen]
}

// ── a person: events at the HID tap, unstamped, from a process that is not the driver's ──

let PERSON_SOURCE = CGEventSource(stateID: .hidSystemState)
var PERSON_FLAGS: CGEventFlags = []

func personMove(_ x: CGFloat, _ y: CGFloat) -> Bool {
  guard let event = CGEvent(mouseEventSource: PERSON_SOURCE, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left) else { return false }
  event.post(tap: .cghidEventTap)
  return true
}

func personKey(_ keysym: String, down: Bool) -> Bool? {
  guard let code = keycodeOf(keysym), let event = CGEvent(keyboardEventSource: PERSON_SOURCE, virtualKey: code, keyDown: down) else { return nil }
  if let modifier = MODIFIER_KEYS[code] {
    let side = CGEventFlags(rawValue: modifier.bit)
    if down { PERSON_FLAGS.formUnion([modifier.cgFlag, side]) } else { PERSON_FLAGS.subtract([modifier.cgFlag, side]) }
    event.type = .flagsChanged
  }
  event.flags = PERSON_FLAGS
  event.post(tap: .cghidEventTap)
  return MODIFIER_KEYS[code] != nil
}

// ── the protocol ──

func colour(_ value: Any?, _ fallback: Int) -> NSColor {
  let hex = (value as? Int) ?? fallback
  // Device RGB: drawn as given, so a capture counts the case's colour exactly (mask cases).
  return NSColor(deviceRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
}

func numbers(_ value: Any?) -> [CGFloat]? {
  guard let list = value as? [Any] else { return nil }
  let out = list.compactMap { ($0 as? NSNumber).map { CGFloat($0.doubleValue) } }
  return out.count == list.count ? out : nil
}

struct Failure: Error { let message: String }

func window(_ command: [String: Any], _ key: String = "id") throws -> OracleWindow {
  guard let id = command[key] as? String, let one = WINDOWS[id] else { throw Failure(message: "no window \(String(describing: command[key])) of this application") }
  return one
}

/** Answers once nothing has been delivered for a moment: what was sent before the ping has arrived. */
func whenQuiet(_ started: Date, _ done: @escaping () -> Void) {
  let now = Date()
  if now.timeIntervalSince(LAST_EVENT) >= 0.04 || now.timeIntervalSince(started) >= 0.5 { done(); return }
  DispatchQueue.main.asyncAfter(deadline: .now() + 0.01) { whenQuiet(started, done) }
}

/** The process the login session names as holding Secure Event Input, while one does (`ioreg -l -w 0 | grep SecureInput` reads the same). */
func secureHolder() -> Int? {
  guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return nil }
  return (session["kCGSSessionSecureInputPID"] as? NSNumber)?.intValue
}

/** Polls until `ready`, for at most `seconds`, then answers whether it became so. */
func until(_ seconds: Double, _ ready: @escaping () -> Bool, _ done: @escaping (Bool) -> Void) {
  let deadline = Date().addingTimeInterval(seconds)
  func check() {
    if ready() { done(true); return }
    if Date() >= deadline { done(false); return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.02, execute: check)
  }
  check()
}

func handle(_ command: [String: Any], _ answer: @escaping ([String: Any]) -> Void) throws {
  let op = command["op"] as? String ?? ""
  switch op {
  case "open":
    guard let box = numbers(command["box"]), box.count == 4 else { throw Failure(message: "open needs a box") }
    var frame = (x: box[0], y: box[1], width: box[2], height: box[3])
    var border: (width: CGFloat, colour: NSColor)?
    if let spec = command["border"] as? [String: Any], let width = (spec["width"] as? NSNumber).map({ CGFloat($0.doubleValue) }) {
      // The border is the window's own, outside its box, as an X window's is.
      border = (width, colour(spec["colour"], 0xf2c200))
      frame = (box[0] - width, box[1] - width, box[2] + 2 * width, box[3] + 2 * width)
    }
    // A bare window, unless asked for a title bar: macOS lets AX move and resize only a window that a person could.
    let style: NSWindow.StyleMask = command["titled"] as? Bool == true ? [.titled, .resizable] : [.borderless]
    let made = OracleWindow(contentRect: cocoaRect(frame.x, frame.y, frame.width, frame.height), styleMask: style, backing: .buffered, defer: false)
    made.isReleasedWhenClosed = false
    made.hasShadow = false
    made.acceptsMouseMovedEvents = true
    made.title = command["title"] as? String ?? ""
    let paint = Paint(frame: NSRect(x: 0, y: 0, width: frame.width, height: frame.height), body: colour(command["colour"], 0x444444))
    paint.border = border
    if let hole = numbers(command["hole"]), hole.count == 4 {
      let inset = border?.width ?? 0
      paint.hole = NSRect(x: hole[0] + inset, y: hole[1] + inset, width: hole[2], height: hole[3])
      made.isOpaque = false
      made.backgroundColor = .clear
    }
    made.contentView = paint
    if let claims = command["claims"] as? [String: Any], let name = claims["processName"] as? String {
      // A window that claims to be another application's: its name, where macOS shows one (the Dock, the window list's owner name).
      ProcessInfo.processInfo.processName = name
    }
    made.setFrame(cocoaRect(frame.x, frame.y, frame.width, frame.height), display: true)
    made.orderFrontRegardless()
    made.makeFirstResponder(paint)
    // Its tracking area now, not at the next layout: a move straight after the open is the first case's.
    paint.updateTrackingAreas()
    let id = String(made.windowNumber)
    WINDOWS[id] = made
    LOG[id] = []
    let inset = border?.width ?? 0
    answer(["id": id, "box": topLeft(made.frame.insetBy(dx: inset, dy: inset))])
  case "move":
    let one = try window(command)
    guard let box = numbers(command["box"]), box.count == 4 else { throw Failure(message: "move needs a box") }
    one.setFrame(cocoaRect(box[0], box[1], box[2], box[3]), display: true)
    answer(["box": topLeft(one.frame)])
  case "raise":
    try window(command).orderFrontRegardless()
    answer([:])
  case "close":
    let one = try window(command)
    WINDOWS[String(one.windowNumber)] = nil
    one.orderOut(nil)
    one.close()
    answer([:])
  case "activate":
    // A process that is not the application asks for it to come to the front, as the spike found works (macos-helper.md).
    guard let pid = (command["pid"] as? NSNumber)?.int32Value, let app = NSRunningApplication(processIdentifier: pid) else { throw Failure(message: "no application with that pid") }
    answer(["ok": app.activate(options: [.activateAllWindows])])
  case "focus":
    let one = try window(command)
    takeFocus(one)
    until(2, { NSApp.isActive && one.isKeyWindow }) { focused in answer(["focused": focused]) }
  case "focusAfterKeys":
    _ = try window(command, "from")
    guard let count = command["count"] as? Int, let pid = (command["toPid"] as? NSNumber)?.int32Value, let token = command["token"] as? String else { throw Failure(message: "focusAfterKeys needs count, toPid and token") }
    FOCUS_AFTER = (command["from"] as! String, count, 0, pid, token)
    answer([:])
  case "raiseOnPress":
    _ = try window(command, "from")
    guard let token = command["token"] as? String else { throw Failure(message: "raiseOnPress needs a token") }
    RAISE_ON_PRESS = (command["from"] as! String, token)
    answer([:])
  case "armFocus", "armRaise":
    // The other half of a trigger: this application's window takes the focus, or comes to the front, when told.
    let one = try window(command)
    guard let token = command["token"] as? String else { throw Failure(message: "\(op) needs a token") }
    let center = DistributedNotificationCenter.default()
    ARMED[token] = center.addObserver(forName: op == "armFocus" ? FOCUS_NOTE : RAISE_NOTE, object: token, queue: .main) { _ in
      if let observer = ARMED.removeValue(forKey: token) { center.removeObserver(observer) }
      if op == "armFocus" { takeFocus(one) } else { one.orderFrontRegardless() }
    }
    answer([:])
  case "log":
    let one = try window(command)
    answer(["events": LOG[String(one.windowNumber)] ?? []])
  case "clear":
    for key in LOG.keys { LOG[key] = [] }
    answer([:])
  case "pressed":
    answer(pressed())
  case "ping":
    whenQuiet(Date()) { answer([:]) }
  case "pointer":
    guard let x = (command["x"] as? NSNumber)?.doubleValue, let y = (command["y"] as? NSNumber)?.doubleValue else { throw Failure(message: "pointer needs x and y") }
    guard personMove(CGFloat(x), CGFloat(y)) else { throw Failure(message: "could not make a pointer event") }
    until(1, {
      let now = CGEvent(source: nil)?.location ?? .zero
      return abs(now.x - CGFloat(x)) <= 1 && abs(now.y - CGFloat(y)) <= 1
    }) { moved in answer(["moved": moved]) }
  case "holdKey":
    guard let keysym = command["keysym"] as? String, let down = command["down"] as? Bool else { throw Failure(message: "holdKey needs keysym and down") }
    guard let isModifier = personKey(keysym, down: down) else { throw Failure(message: "no key code for \(keysym)") }
    let code = keycodeOf(keysym)!
    // Held is what the HID system says is down: what the driver reads to know someone else holds a modifier.
    until(0.5, {
      let flags = CGEventSource.flagsState(.hidSystemState)
      let key = CGEventSource.keyState(.hidSystemState, key: code)
      let flag = MODIFIER_KEYS[code]?.cgFlag ?? []
      return down ? (isModifier ? flags.contains(flag) : key) : (isModifier ? !flags.contains(flag) : !key)
    }) { settled in answer(["held": down ? settled : !settled]) }
  case "secureField":
    // A password field in the window takes the keyboard, and macOS keeps every key from other programs while it has it (W4-89).
    let one = try window(command)
    let id = String(one.windowNumber)
    if command["on"] as? Bool == false {
      if ASKED_SECURE > 0 {
        _ = DisableSecureEventInput()
        ASKED_SECURE -= 1
      }
      if let field = SECURE_FIELDS.removeValue(forKey: id) {
        one.makeFirstResponder(one.contentView)
        field.removeFromSuperview()
      }
      until(2, { !IsSecureEventInputEnabled() }) { off in answer(["secure": !off]) }
      return
    }
    guard let paint = one.contentView else { throw Failure(message: "window \(id) has no view") }
    let field = SECURE_FIELDS[id] ?? NSSecureTextField(frame: NSRect(x: 8, y: 8, width: max(40, min(240, paint.bounds.width - 16)), height: 24))
    if field.superview == nil {
      paint.addSubview(field)
      SECURE_FIELDS[id] = field
    }
    takeFocus(one)
    let first = one.makeFirstResponder(field)
    until(2, { IsSecureEventInputEnabled() }) { held in
      if !held {
        // AppKit did not ask for it in time: the oracle asks itself, as a password field's own code may, and says so.
        _ = EnableSecureEventInput()
        ASKED_SECURE += 1
        let note = "[oracle] the password field in window \(id) held no Secure Event Input within 2 s (first responder \(first), key \(one.isKeyWindow), active \(NSApp.isActive)); asked for it with EnableSecureEventInput\n"
        FileHandle.standardError.write(note.data(using: .utf8)!)
      }
      answer(["first": first, "by": held ? "field" : "EnableSecureEventInput", "key": one.isKeyWindow, "active": NSApp.isActive])
    }
  case "secureInput":
    // Read by a process that holds no password field: whether macOS keeps the keys from other programs, and for whom.
    let want = command["want"] as? Bool ?? true
    until(2, { IsSecureEventInputEnabled() == want }) { _ in
      var one: [String: Any] = ["secure": IsSecureEventInputEnabled()]
      if let pid = secureHolder() { one["pid"] = pid }
      answer(one)
    }
  default:
    throw Failure(message: "unknown op \(op)")
  }
}

final class Delegate: NSObject, NSApplicationDelegate {
  var buffer = Data()

  func applicationDidFinishLaunching(_ note: Notification) {
    DistributedNotificationCenter.default().suspended = false
    NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp]) { event in
      track(event)
      return event
    }
    var ready = identity()
    ready["ready"] = true
    if let screen = NSScreen.screens.first {
      ready["screen"] = ["width": Int(screen.frame.width), "height": Int(screen.frame.height), "scale": Double(screen.backingScaleFactor)]
    }
    say(ready)
    FileHandle.standardInput.readabilityHandler = { handle in
      let data = handle.availableData
      if data.isEmpty {
        handle.readabilityHandler = nil
        DispatchQueue.main.async { exit(0) }
        return
      }
      DispatchQueue.main.async { self.take(data) }
    }
  }

  func take(_ data: Data) {
    buffer.append(data)
    while let newline = buffer.firstIndex(of: 0x0a) {
      let line = buffer.subdata(in: buffer.startIndex..<newline)
      buffer.removeSubrange(buffer.startIndex...newline)
      guard let command = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else {
        say(["error": "not a JSON object"])
        continue
      }
      let seq = command["seq"] ?? NSNull()
      do {
        try handle(command) { answer in
          var one = answer
          one["seq"] = seq
          say(one)
        }
      } catch let failure as Failure {
        say(["seq": seq, "error": failure.message])
      } catch {
        say(["seq": seq, "error": String(describing: error)])
      }
    }
  }
}

let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
// The person is no application a person sees: no Dock icon, never the active one.
app.setActivationPolicy(PERSON ? .prohibited : .regular)
app.run()
