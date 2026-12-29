// yam-capture's rules: every decision that needs no screen, as plain values and functions.
//
// Nothing here calls ScreenCaptureKit, reads the window list or writes a byte, so test/main.swift can run all of
// it without a screen permission. main.swift does the reading and the capturing, and asks this file what to do.
// The pipe protocol is docs/spec/computer-control/live-view-first-clip.md, "Part A".

import Foundation

/// The protocol's version, in the request and in every line of the answer.
let FORMAT = 2

/// The hard limits. The broker has its own, lower or equal; these hold whatever it asks for.
enum Limit {
  static let seconds = 0.0...10.0
  static let fpsAtMost = 5.0
  static let frames = 1...12
  static let longEdge = 64...1280
  static let windows = 1...64
  /// The most pixels twelve frames of the longest edge can have. More could not matter.
  static let maxPixels = 1...(12 * 1280 * 1280)
  /// The request line. 64 windows with the longest ids are under 3 KB.
  static let requestBytes = 16 * 1024
  /// How long after the asked seconds the helper may still be alive.
  static let graceSeconds = 10.0
  /// How often the windows, secure input and the lock are read.
  static let readsPerSecond = 30.0
  /// The longest time between two reads. After more, nobody can say what happened in between (the Mac slept).
  static let blindSeconds = 2.0
  /// How long the sign may take to be up before the clip begins: macOS zooms its window open, and a busy Mac is slow at it.
  static let signWaitSeconds = 2.5
  /// How long a sign that was late stays up before anything is captured, so its words can be read.
  static let signUpSeconds = 0.5
}

// MARK: - The request

struct WindowRef: Hashable {
  let id: UInt32
  let pid: Int32
}

struct Request: Equatable {
  let display: UInt32
  /// The window of Yam's sign that says who is watching. No picture without it on the display, uncovered.
  let mark: WindowRef
  let windows: [WindowRef]
  let seconds: Double
  let fps: Double
  let frames: Int
  let longEdge: Int
  let maxPixels: Int
}

struct BadRequest: Error, Equatable {
  let message: String
}

private struct AnyKey: CodingKey {
  let stringValue: String
  var intValue: Int? { nil }
  init(stringValue: String) { self.stringValue = stringValue }
  init?(intValue: Int) { nil }
}

/// Refuses a field the protocol does not have: a field nobody reads is a request misunderstood.
private func onlyFields(_ decoder: Decoder, _ known: Set<String>, in place: String) throws {
  for key in try decoder.container(keyedBy: AnyKey.self).allKeys where !known.contains(key.stringValue) {
    throw BadRequest(message: "\(place) has a field this helper does not know.")
  }
}

private struct RequestLine: Decodable {
  struct Window: Decodable {
    let id: UInt32
    let pid: Int32
    enum Keys: String, CodingKey { case id, pid }
    init(from decoder: Decoder) throws {
      try onlyFields(decoder, ["id", "pid"], in: "A window")
      let fields = try decoder.container(keyedBy: Keys.self)
      id = try fields.decode(UInt32.self, forKey: .id)
      pid = try fields.decode(Int32.self, forKey: .pid)
    }
  }
  let format: Int
  let display: UInt32
  let mark: Window
  let windows: [Window]
  let seconds: Double
  let fps: Double
  let frames: Int
  let longEdge: Int
  let maxPixels: Int
  enum Keys: String, CodingKey, CaseIterable { case format, display, mark, windows, seconds, fps, frames, longEdge, maxPixels }
  init(from decoder: Decoder) throws {
    try onlyFields(decoder, Set(Keys.allCases.map(\.rawValue)), in: "The request")
    let fields = try decoder.container(keyedBy: Keys.self)
    format = try fields.decode(Int.self, forKey: .format)
    display = try fields.decode(UInt32.self, forKey: .display)
    mark = try fields.decode(Window.self, forKey: .mark)
    windows = try fields.decode([Window].self, forKey: .windows)
    seconds = try fields.decode(Double.self, forKey: .seconds)
    fps = try fields.decode(Double.self, forKey: .fps)
    frames = try fields.decode(Int.self, forKey: .frames)
    longEdge = try fields.decode(Int.self, forKey: .longEdge)
    maxPixels = try fields.decode(Int.self, forKey: .maxPixels)
  }
}

/// The request, or why the line is not one. Never quotes the line back.
func parseRequest(_ line: Data) throws -> Request {
  let read: RequestLine
  do {
    read = try JSONDecoder().decode(RequestLine.self, from: line)
  } catch let bad as BadRequest {
    throw bad
  } catch DecodingError.keyNotFound(let key, _) {
    throw BadRequest(message: "The request has no \(key.stringValue).")
  } catch DecodingError.typeMismatch(_, let context), DecodingError.valueNotFound(_, let context) {
    throw BadRequest(message: "\(context.codingPath.last(where: { $0.intValue == nil })?.stringValue ?? "The request") is of the wrong kind.")
  } catch {
    throw BadRequest(message: "The request is not a line of JSON with whole numbers where they are asked for.")
  }
  func within(_ holds: Bool, _ message: String) throws {
    if !holds { throw BadRequest(message: message) }
  }
  try within(read.format == FORMAT, "The request's format is not \(FORMAT).")
  try within(read.display > 0, "display is not a display's id.")
  try within(Limit.seconds.contains(read.seconds), "seconds is outside 0 to 10.")
  try within(read.fps > 0 && read.fps <= Limit.fpsAtMost, "fps is outside 0 (not included) to 5.")
  try within(Limit.frames.contains(read.frames), "frames is outside 1 to 12.")
  try within(Limit.longEdge.contains(read.longEdge), "longEdge is outside 64 to 1280.")
  try within(Limit.maxPixels.contains(read.maxPixels), "maxPixels is outside 1 to \(Limit.maxPixels.upperBound).")
  try within(Limit.windows.contains(read.windows.count), "windows does not list 1 to 64 windows.")
  try within(read.windows.allSatisfy { $0.id > 0 && $0.pid > 0 }, "A window's id or pid is not above 0.")
  try within(Set(read.windows.map(\.id)).count == read.windows.count, "windows lists a window twice.")
  try within(read.mark.id > 0 && read.mark.pid > 0, "mark's id or pid is not above 0.")
  try within(!read.windows.contains { $0.id == read.mark.id }, "windows lists the mark.")
  return Request(
    display: read.display, mark: WindowRef(id: read.mark.id, pid: read.mark.pid),
    windows: read.windows.map { WindowRef(id: $0.id, pid: $0.pid) }, seconds: read.seconds,
    fps: read.fps, frames: read.frames, longEdge: read.longEdge, maxPixels: read.maxPixels)
}

/// What standard input has said so far: one line, and after it nothing but its closing.
struct Input {
  enum Event: Equatable {
    case nothing
    case line(Data)
    case bad(String)
  }
  private var held = Data()
  private(set) var hasLine = false

  mutating func received(_ bytes: Data) -> Event {
    if bytes.isEmpty { return .nothing }
    if hasLine { return .bad("Something came after the request line.") }
    held.append(bytes)
    guard let end = held.firstIndex(of: 0x0A) else {
      return held.count > Limit.requestBytes ? .bad("The request line is too long.") : .nothing
    }
    let line = held.subdata(in: held.startIndex..<end)
    let rest = held.count - line.count - 1
    held = Data()
    hasLine = true
    if line.count > Limit.requestBytes { return .bad("The request line is too long.") }
    if rest > 0 { return .bad("Something came after the request line.") }
    return .line(line)
  }
}

// MARK: - The size

struct OutputSize: Equatable {
  let width: Int
  let height: Int
  /// Pixels of the frame for one display point.
  let scale: Double
}

/// The size of every frame of the clip: never above the display's own pixels, the long edge at most `longEdge`,
/// and all the frames together at most `maxPixels`. Nil when that leaves no picture.
func outputSize(pointsWide: Double, pointsHigh: Double, pixelsPerPoint: Double, request: Request) -> OutputSize? {
  let wide = pointsWide * pixelsPerPoint
  let high = pointsHigh * pixelsPerPoint
  guard wide >= 1, high >= 1, wide.isFinite, high.isFinite else { return nil }
  let edge = Double(request.longEdge) / max(wide, high)
  let area = (Double(request.maxPixels) / Double(request.frames) / (wide * high)).squareRoot()
  let ratio = min(1, edge, area)
  // Rounded down, so the product keeps under the limit; the small part is for 1280 computed as 1279.9999.
  let width = Int((wide * ratio + 1e-6).rounded(.down))
  let height = Int((high * ratio + 1e-6).rounded(.down))
  guard width >= 1, height >= 1 else { return nil }
  return OutputSize(width: width, height: height, scale: Double(width) / pointsWide)
}

// MARK: - The sign, before the clip

/// Whether the clip may begin. Until it may, nothing is asked of ScreenCaptureKit; after that the sign has no second chance.
struct SignWait {
  enum Step { case wait, up, late }
  private var began: Double?
  private var upSince: Double?
  private(set) var over = false

  /// Up at the first read, it has been up for the broker's lead already. Late, it has to stay up for as long here.
  mutating func step(at: Double, up: Bool) -> Step {
    if over { return .up }
    if began == nil, up {
      over = true
      return .up
    }
    let began = self.began ?? at
    self.began = began
    upSince = up ? (upSince ?? at) : nil
    if let upSince, at - upSince >= Limit.signUpSeconds {
      over = true
      return .up
    }
    return at - began >= Limit.signWaitSeconds ? .late : .wait
  }
}

// MARK: - The pace

/// When a frame is kept and when the clip is over. Times are seconds on a clock that never goes back.
struct Pace {
  enum Step: Equatable {
    case wait
    /// Keep the picture as it is now, if there is one and it differs from the last one kept.
    case look
    /// The seconds are up: the same look, whatever the pace, and then the clip is over.
    case last
  }

  let seconds: Double
  let interval: Double
  let limit: Int
  private(set) var kept = 0
  private(set) var firstAt = 0.0
  private var lastAt = 0.0

  init(_ request: Request) {
    seconds = request.seconds
    interval = 1 / request.fps
    limit = request.frames
  }

  var full: Bool { kept >= limit }

  func step(at now: Double) -> Step {
    if kept == 0 { return .look }
    if now - firstAt >= seconds { return .last }
    return now - lastAt >= interval ? .look : .wait
  }

  /// Counts a frame kept at `now` and says its time into the clip, in milliseconds.
  mutating func keep(at now: Double) -> Int {
    if kept == 0 { firstAt = now }
    kept += 1
    lastAt = now
    return Int(((now - firstAt) * 1000).rounded())
  }
}

// MARK: - What ends the clip

/// Whether the windows' sharing states say anything on this Mac. On some Macs with macOS 27 every application's window
/// has the state 0, "none", ordinary ones too, and only windows of the system's own have another (27.2.1, measured in a
/// guest). There a 0 is no sign of a window kept private, so it counts only where some ordinary window, one on layer 0,
/// has another state.
func sharingTold(_ windows: [(layer: Int?, sharing: UInt32?)]) -> Bool {
  windows.contains { $0.layer == 0 && ($0.sharing ?? 0) != 0 }
}

/// Whether a window with this state may be in a clip. One without any state may not.
func mayShow(_ sharing: UInt32?, told: Bool) -> Bool {
  guard let sharing else { return false }
  return !told || sharing != 0
}

/// One window as the system's window list has it.
struct WindowSeen: Equatable {
  let ref: WindowRef
  /// False when its owner marked it as not to be shared, or the list does not say.
  let shared: Bool
  let onScreen: Bool
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

/// The captured display. A different value later means the display changed.
struct DisplaySeen: Equatable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let pixelsWide: Int
  let pixelsHigh: Int
  let rotation: Double
  let mirrors: UInt32
}

/// The mark's window, or one above it, as the system's window list has it.
struct MarkSeen: Equatable {
  let ref: WindowRef
  let onScreen: Bool
  let alpha: Double
  /// The window server's own: the pointer, and the dot that says the screen is captured.
  let system: Bool
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

/// How far down from the display's top the mark's words may reach, in points: five lines of them.
let MARK_WORDS = 120.0

/// Whether the mark is on this display and can be read: its own window, of the program that was named, opaque, over
/// the whole strip the words are in, and nothing above it there. `above` is the mark and every window on the screen
/// above it; no list, or one without the mark, is no mark.
func markUp(_ mark: WindowRef, above: [MarkSeen]?, over display: DisplaySeen?) -> Bool {
  guard let above, let display, let own = above.first(where: { $0.ref == mark }) else { return false }
  let bottom = display.y + min(MARK_WORDS, display.height)
  guard own.onScreen, own.alpha >= 0.99, own.x <= display.x, own.y <= display.y,
    own.x + own.width >= display.x + display.width, own.y + own.height >= bottom
  else { return false }
  return !above.contains {
    $0.ref != mark && !$0.system && $0.onScreen && $0.alpha > 0 && $0.width > 0 && $0.height > 0
      && $0.x < display.x + display.width && $0.x + $0.width > display.x && $0.y < bottom && $0.y + $0.height > display.y
  }
}

/// One of the thirty reads a second.
struct Reading {
  let at: Double
  /// Nil when the system gave no list.
  let windows: [WindowSeen]?
  let secureInput: Bool
  /// The session is on this Mac's screen and not locked.
  let sessionOpen: Bool
  /// Nil when the display is gone, asleep or not drawing.
  let display: DisplaySeen?
  /// Yam's sign is on the display, and nothing covers its words.
  let markUp: Bool
}

enum EndReason: String {
  case secureInput = "secure-input"
  case locked
  case display
  case mark
  case window
  case stream
  case stopped
}

/// Why this read ends the clip, or nil. Anything it cannot tell ends it.
/// `before` is the read before this one, and `display` the display as it was when the clip began.
func endReason(_ now: Reading, before: Reading?, display: DisplaySeen, listed: [WindowRef]) -> EndReason? {
  if now.secureInput { return .secureInput }
  if !now.sessionOpen { return .locked }
  if now.display != display { return .display }
  if let before, now.at - before.at > Limit.blindSeconds { return .display }
  if !now.markUp { return .mark }
  guard let windows = now.windows else { return .window }
  let owners = Dictionary(listed.map { ($0.id, $0.pid) }, uniquingKeysWith: { first, _ in first })
  // A listed window that is not in the list has closed, which ends nothing.
  for window in windows {
    guard let owner = owners[window.ref.id] else { continue }
    if window.ref.pid != owner || !window.shared { return .window }
  }
  return nil
}

/// Where the captured windows are in this read: those of the list the filter holds and the screen shows.
func places(_ reading: Reading, of captured: Set<WindowRef>) -> [Place] {
  (reading.windows ?? []).filter { $0.onScreen && captured.contains($0.ref) }.map {
    Place(id: $0.ref.id, pid: $0.ref.pid, x: $0.x, y: $0.y, width: $0.width, height: $0.height)
  }
}

// MARK: - The answer

struct Place: Encodable, Equatable {
  let id: UInt32
  let pid: Int32
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

struct Frame: Encodable, Equatable {
  /// Milliseconds into the clip.
  let t: Int
  let width: Int
  let height: Int
  let windows: [Place]
  let jpeg: Data
}

enum ClipReason: String {
  case time
  case full
}

enum Answer {
  case started(at: Int, OutputSize)
  case clip(ClipReason, frames: [Frame])
  case ended(EndReason)
  case error(stage: String, message: String)
}

private struct StartedLine: Encodable {
  let format = FORMAT
  let kind = "started"
  let at: Int
  let width: Int
  let height: Int
  let scale: Double
}

private struct ClipLine: Encodable {
  let format = FORMAT
  let kind = "clip"
  let reason: String
  let changed: Bool
  let frames: [Frame]
}

private struct EndedLine: Encodable {
  let format = FORMAT
  let kind = "ended"
  let reason: String
}

private struct ErrorLine: Encodable {
  let format = FORMAT
  let kind = "error"
  let stage: String
  let message: String
}

/// The answer as one line, its end included. JPEG bytes go as base64.
func line(_ answer: Answer) -> Data {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
  let json: Data?
  switch answer {
  case .started(let at, let size):
    json = try? encoder.encode(StartedLine(at: at, width: size.width, height: size.height, scale: size.scale))
  case .clip(let reason, let frames):
    json = try? encoder.encode(ClipLine(reason: reason.rawValue, changed: frames.count > 1, frames: frames))
  case .ended(let reason):
    json = try? encoder.encode(EndedLine(reason: reason.rawValue))
  case .error(let stage, let message):
    json = try? encoder.encode(ErrorLine(stage: stage, message: message))
  }
  return (json ?? Data(#"{"format":2,"kind":"error","stage":"answer","message":"The answer could not be written as JSON."}"#.utf8)) + Data([0x0A])
}

/// The stage an error of the system's belongs to: `permission` when macOS refused the capture (-3801 is
/// ScreenCaptureKit's "the user declined"), else the step that failed.
func errorStage(_ step: String, domain: String, code: Int) -> String {
  domain.hasSuffix("SCStreamErrorDomain") && code == -3801 ? "permission" : step
}
