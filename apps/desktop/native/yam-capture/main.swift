// yam-capture: Yam's compiled capture helper for macOS. One clip of the listed windows, then it exits.
//
// It is given one line of JSON on standard input and answers in lines of JSON on standard output. The protocol is
// docs/spec/computer-control/live-view-first-clip.md, "Part A"; the decisions are in Rules.swift, the pictures in
// Picture.swift, the two pipes in Pipes.swift, and this file does the rest: the reads thirty times a second and the
// stream.
//
// What it deliberately does not do:
// - it takes no argument and reads no environment variable, and it opens no socket, no named pipe and no file;
// - it writes no picture before the closing line, so a clip that ends early gives none;
// - it never captures the whole display. The filter names the windows, and only those;
// - it gives no picture unless Yam's sign, which says who is watching, is on the display with nothing over its words.
//
// Standard input closing ends it at once, with no frames. The broker stops it that way, and a broker that dies
// stops it the same way.
//
// Exit codes: 0 the closing line is `clip` or `ended`; 1 it is an `error`; 2 it was given arguments;
// 3 the overall deadline passed.

import Carbon.HIToolbox
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

/// ScreenCaptureKit does not keep the colour it is given, so this one lives as long as the process.
let BLACK = CGColor(red: 0, green: 0, blue: 0, alpha: 1)

/// What closes the output, and with it the process (Pipes.swift).
let voice = Voice()

/// Seconds on a clock that never goes back and counts the time asleep.
func clock() -> Double { Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9 }

// MARK: - The reads

func displaySeen(_ id: CGDirectDisplayID) -> DisplaySeen? {
  guard CGDisplayIsOnline(id) != 0, CGDisplayIsActive(id) != 0, CGDisplayIsAsleep(id) == 0,
    let mode = CGDisplayCopyDisplayMode(id)
  else { return nil }
  let bounds = CGDisplayBounds(id)
  return DisplaySeen(
    x: bounds.origin.x, y: bounds.origin.y, width: bounds.width, height: bounds.height, pixelsWide: mode.pixelWidth,
    pixelsHigh: mode.pixelHeight, rotation: CGDisplayRotation(id), mirrors: CGDisplayMirrorsDisplay(id))
}

/// Whether the session is on this Mac's screen and unlocked. No answer counts as locked.
func sessionOpen() -> Bool {
  guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
    session[kCGSessionOnConsoleKey as String] as? Bool == true
  else { return false }
  return session["CGSSessionScreenIsLocked"] as? Bool != true
}

/// The listed ids as the window list has them now, on screen or not. The names of windows are not read.
func windowsSeen(_ ids: Set<UInt32>) -> [WindowSeen]? {
  guard let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] else { return nil }
  let told = sharingTold(
    list.map {
      (layer: ($0[kCGWindowLayer as String] as? NSNumber)?.intValue, sharing: ($0[kCGWindowSharingState as String] as? NSNumber)?.uint32Value)
    })
  var seen: [WindowSeen] = []
  for entry in list {
    guard let id = (entry[kCGWindowNumber as String] as? NSNumber)?.uint32Value, ids.contains(id) else { continue }
    // An entry without its owner or its place is one nothing can be said about: no list at all.
    guard let pid = (entry[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
      let bounds = entry[kCGWindowBounds as String] as? NSDictionary,
      let place = CGRect(dictionaryRepresentation: bounds)
    else { return nil }
    let sharing = (entry[kCGWindowSharingState as String] as? NSNumber)?.uint32Value
    seen.append(
      WindowSeen(
        ref: WindowRef(id: id, pid: pid), shared: mayShow(sharing, told: told),
        onScreen: (entry[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue == true, x: place.origin.x,
        y: place.origin.y, width: place.width, height: place.height))
  }
  return seen
}

/// Whether a process is the window server. One that cannot be told is not: its window then counts as covering.
nonisolated(unsafe) private var servers: [Int32: Bool] = [:]
func isWindowServer(_ pid: Int32) -> Bool {
  if let known = servers[pid] { return known }
  var path = [CChar](repeating: 0, count: 4096)
  let told = proc_pidpath(pid, &path, UInt32(path.count)) > 0
  let program = told ? String(cString: path) : ""
  let server = program.hasPrefix("/System/Library/PrivateFrameworks/SkyLight.framework/") && program.hasSuffix("/WindowServer")
  servers[pid] = server
  return server
}

/// The mark's window and every window on the screen above it, or nil when the list does not say. Read on one queue.
func markSeen(_ mark: WindowRef) -> [MarkSeen]? {
  guard let list = CGWindowListCopyWindowInfo([.optionOnScreenAboveWindow, .optionIncludingWindow], mark.id) as? [[String: Any]]
  else { return nil }
  var seen: [MarkSeen] = []
  for entry in list {
    guard let id = (entry[kCGWindowNumber as String] as? NSNumber)?.uint32Value,
      let pid = (entry[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value,
      let bounds = entry[kCGWindowBounds as String] as? NSDictionary,
      let place = CGRect(dictionaryRepresentation: bounds)
    else { return nil }
    seen.append(
      MarkSeen(
        ref: WindowRef(id: id, pid: pid), onScreen: (entry[kCGWindowIsOnscreen as String] as? NSNumber)?.boolValue == true,
        alpha: (entry[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1, system: isWindowServer(pid), x: place.origin.x,
        y: place.origin.y, width: place.width, height: place.height))
  }
  return seen
}

// MARK: - The clip

/// One clip. Everything it holds is used on `queue` alone, where the timer and the stream's frames arrive too.
final class Clip: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  private let request: Request
  private let ids: Set<UInt32>
  private let queue = DispatchQueue(label: "com.svatah.yam.capture.clip", qos: .userInitiated)
  private var timer: DispatchSourceTimer?
  private var stream: SCStream?

  private var display: DisplaySeen?
  private var before: Reading?
  private var sign = SignWait()
  /// The windows the filter holds: the listed ones the system knew.
  private var captured: Set<WindowRef> = []
  private var size: OutputSize?
  /// The newest picture the stream gave that has not been looked at.
  private var newest: CVPixelBuffer?
  private var lastKept: Picture?
  private var frames: [Frame] = []
  private var pace: Pace

  init(_ request: Request) {
    self.request = request
    ids = Set(request.windows.map(\.id))
    pace = Pace(request)
  }

  func begin() { queue.async { self.start() } }

  private func read() -> Reading {
    let display = displaySeen(request.display)
    return Reading(
      at: clock(), windows: windowsSeen(ids), secureInput: IsSecureEventInputEnabled(), sessionOpen: sessionOpen(),
      display: display, markUp: markUp(request.mark, above: markSeen(request.mark), over: display))
  }

  /// Reads once and ends the clip if the read says so. Before the clip begins, a sign that is not up yet is waited for.
  private func check() -> Reading? {
    let reading = read()
    if let display, let reason = endReason(reading, before: before, display: display, listed: request.windows),
      reason != .mark || sign.over
    {
      voice.close(.ended(reason))
      return nil
    }
    before = reading
    return reading
  }

  private func start() {
    // Also connects this process to the window server, which ScreenCaptureKit expects of its caller.
    _ = CGMainDisplayID()
    guard CGDisplayIsOnline(request.display) != 0 else {
      return voice.close(.error(stage: "display", message: "There is no such display."))
    }
    guard let found = displaySeen(request.display) else { return voice.close(.ended(.display)) }
    display = found
    guard check() != nil else { return }
    // This asks macOS and shows no prompt. Without the permission nothing of ScreenCaptureKit is called.
    guard CGPreflightScreenCaptureAccess() else {
      return voice.close(.error(stage: "permission", message: "macOS has not given Yam Screen Recording."))
    }
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: 1 / Limit.readsPerSecond, leeway: .milliseconds(2))
    timer.setEventHandler { [self] in tick() }
    self.timer = timer
    timer.resume()
  }

  private func fail(_ step: String, _ error: Error) {
    let error = error as NSError
    voice.close(.error(stage: errorStage(step, domain: error.domain, code: error.code), message: "\(error.domain) \(error.code): \(error.localizedDescription)"))
  }

  private func open() async {
    let content: SCShareableContent
    do {
      content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
    } catch { return fail("shareable-content", error) }
    guard let display = content.displays.first(where: { $0.displayID == request.display }) else {
      return voice.close(.error(stage: "display", message: "ScreenCaptureKit does not know the display."))
    }
    // By id and pid: an id that now belongs to another program is not the window that was listed.
    let listed = Set(request.windows)
    var windows: [SCWindow] = []
    var captured: Set<WindowRef> = []
    for window in content.windows {
      guard let pid = window.owningApplication?.processID else { continue }
      let ref = WindowRef(id: window.windowID, pid: pid)
      if listed.contains(ref) && captured.insert(ref).inserted { windows.append(window) }
    }
    guard !windows.isEmpty else {
      return voice.close(.error(stage: "windows", message: "The system knows none of the listed windows."))
    }

    let filter = SCContentFilter(display: display, including: windows)
    filter.includeMenuBar = false
    guard
      let size = outputSize(
        pointsWide: display.frame.width, pointsHigh: display.frame.height, pixelsPerPoint: Double(filter.pointPixelScale),
        request: request)
    else { return voice.close(.error(stage: "size", message: "The limits leave no picture of this display.")) }

    let configuration = SCStreamConfiguration()
    configuration.width = size.width
    configuration.height = size.height
    // The size keeps the display's shape to within a pixel; filling it leaves no bar at an edge.
    configuration.preservesAspectRatio = false
    configuration.showsCursor = false
    configuration.capturesAudio = false
    // On by default, and it would bring in a sheet or a panel that opens during the clip and is not listed.
    configuration.includeChildWindows = false
    configuration.pixelFormat = kCVPixelFormatType_32BGRA
    configuration.colorSpaceName = CGColorSpace.sRGB
    configuration.backgroundColor = BLACK
    // As often as the reads, not as the frames kept: the last frame is the picture as it is when the time is up.
    configuration.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(Limit.readsPerSecond))
    configuration.queueDepth = 4

    let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
    let known = captured
    queue.sync {
      self.captured = known
      self.size = size
      self.stream = stream
    }
    do {
      try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
      try await stream.startCapture()
    } catch { fail("start", error) }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    let error = error as NSError
    if errorStage("stream", domain: error.domain, code: error.code) == "permission" { return fail("stream", error) }
    voice.close(.ended(.stream))
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sample.isValid,
      let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
      let raw = attachments.first?[.status] as? Int, let status = SCFrameStatus(rawValue: raw)
    else { return }
    switch status {
    case .complete, .started:
      if let buffer = sample.imageBuffer { newest = buffer }
    case .stopped:
      voice.close(.ended(.stream))
    default:
      break  // idle, blank and suspended carry no picture: the last one still stands.
    }
  }

  /// Thirty times a second: read, end the clip if need be, and only then look at the picture.
  private func tick() {
    guard let reading = check() else { return }
    if !sign.over {
      switch sign.step(at: reading.at, up: reading.markUp) {
      case .wait: break
      case .late: voice.close(.ended(.mark))
      case .up: Task { await self.open() }
      }
      return
    }
    switch pace.step(at: reading.at) {
    case .wait: return
    case .look, .last: look(reading)
    }
    guard pace.kept > 0 else { return }
    if pace.step(at: reading.at) == .last {
      finish(.time)
    } else if pace.full {
      finish(.full)
    }
  }

  /// Keeps the newest picture if it differs from the last one kept.
  private func look(_ reading: Reading) {
    guard !pace.full, let buffer = newest, let size else { return }
    newest = nil
    guard CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { return }
    let picture = CVPixelBufferGetBaseAddress(buffer).flatMap {
      Picture(
        base: $0, width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer),
        bytesPerRow: CVPixelBufferGetBytesPerRow(buffer))
    }
    CVPixelBufferUnlockBaseAddress(buffer, .readOnly)
    guard let picture else { return }
    if let lastKept, picture.same(as: lastKept) { return }
    guard picture.width == size.width, picture.height == size.height, let jpeg = picture.jpeg() else {
      return voice.close(.error(stage: "picture", message: "A frame could not be made into a JPEG."))
    }
    let first = pace.kept == 0
    let t = pace.keep(at: reading.at)
    frames.append(Frame(t: t, width: picture.width, height: picture.height, windows: places(reading, of: captured), jpeg: jpeg))
    lastKept = picture
    if first { voice.started(.started(at: Int(Date().timeIntervalSince1970 * 1000), size)) }
  }

  private func finish(_ reason: ClipReason) {
    timer?.cancel()
    let answer = line(.clip(reason, frames: frames))
    // The read after the last frame. What it finds takes the frames away.
    guard check() != nil else { return }
    stream?.stopCapture { _ in }
    voice.close(answer, code: 0)
  }
}

// MARK: - The process

if CommandLine.arguments.count > 1 {
  voice.close(line(.error(stage: "arguments", message: "yam-capture takes no arguments.")), code: 2)
}

/// Kept for the life of the process, which is the life of the clip.
nonisolated(unsafe) var clip: Clip?
serveInput(voice) { request in
  clip = Clip(request)
  clip?.begin()
}

// The main run loop, because macOS tells a process that a display changed through it.
CGDisplayRegisterReconfigurationCallback({ _, _, _ in }, nil)
RunLoop.main.add(Port(), forMode: .default)
while true { RunLoop.main.run(mode: .default, before: .distantFuture) }
