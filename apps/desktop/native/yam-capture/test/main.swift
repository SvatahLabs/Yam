// The checks of yam-capture that need no screen: Rules.swift, Picture.swift and Pipes.swift, compiled with this
// file instead of the helper's own main.swift. tools/repo-checks/test/capture-helper.test.ts builds and runs it.
//
// With no argument it runs every check, prints the ones that fail and exits 1 if any did. With `pipe <what>` it
// serves the two pipes as the helper does, around a clip that captures nothing.

import Foundation

nonisolated(unsafe) var checks = 0
nonisolated(unsafe) var failures = 0

func check(_ holds: Bool, _ what: String, line: Int = #line) {
  checks += 1
  if !holds {
    failures += 1
    print("FAILED line \(line): \(what)")
  }
}

func equal<T: Equatable>(_ got: T, _ want: T, _ what: String, line: Int = #line) {
  check(got == want, "\(what): got \(got), want \(want)", line: line)
}

// MARK: - pipe

/// A whole clip in answer to `request`, as large as it allows, of noise: the largest a clip can be on the pipe.
func drawnClip(_ request: Request, _ voice: Voice) {
  let size = outputSize(pointsWide: 1280, pointsHigh: 800, pixelsPerPoint: 2, request: request)!
  voice.started(.started(at: 1_700_000_000_000, size))
  let row = size.width * 4
  var pixels = [UInt8](repeating: 0, count: row * size.height)
  arc4random_buf(&pixels, pixels.count)
  let frames = (0..<request.frames).map { index in
    pixels.withUnsafeMutableBytes { bytes in
      bytes[0] = UInt8(index)
      let picture = Picture(base: UnsafeRawPointer(bytes.baseAddress!), width: size.width, height: size.height, bytesPerRow: row)!
      let places = request.windows.map { Place(id: $0.id, pid: $0.pid, x: -10.5, y: 0, width: 640, height: 400.25) }
      return Frame(t: index * 250, width: size.width, height: size.height, windows: places, jpeg: picture.jpeg()!)
    }
  }
  voice.close(.clip(.full, frames: frames))
}

if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "pipe" {
  let what = CommandLine.arguments[2]
  let voice = Voice()
  serveInput(voice, within: what == "impatient" ? 0.2 : REQUEST_SECONDS) { request in
    DispatchQueue.global().async {
      if what == "clip" { drawnClip(request, voice) }
      voice.started(.started(at: 1, OutputSize(width: 1, height: 1, scale: 1)))
      if what == "closing" {
        // More than a pipe holds: with nobody reading, the closing line stays half written.
        voice.close(.clip(.time, frames: [Frame(t: 0, width: 1, height: 1, windows: [], jpeg: Data(count: 4_000_000))]))
      }
      if what == "busy" { while true {} }
    }
  }
  while true { sleep(60) }
}

// MARK: - The request

let good: [String: Any] = [
  "format": 2, "display": 1, "mark": ["id": 7, "pid": 8], "windows": [["id": 123, "pid": 456]], "seconds": 3, "fps": 4, "frames": 12, "longEdge": 1280,
  "maxPixels": 12_300_000,
]

func parsed(_ changes: [String: Any?] = [:]) -> Result<Request, BadRequest> {
  var fields = good
  for (key, value) in changes { fields[key] = value }
  let data = try! JSONSerialization.data(withJSONObject: fields)
  do { return .success(try parseRequest(data)) } catch { return .failure(error as! BadRequest) }
}

func takes(_ changes: [String: Any?], _ what: String, line: Int = #line) {
  if case .failure(let bad) = parsed(changes) { check(false, "takes \(what), said: \(bad.message)", line: line) } else { check(true, what) }
}

func refuses(_ changes: [String: Any?], _ part: String, line: Int = #line) {
  switch parsed(changes) {
  case .success: check(false, "refuses \(changes)", line: line)
  case .failure(let bad): check(bad.message.contains(part), "says \(part), said: \(bad.message)", line: line)
  }
}

let spec = Data(
  #"{"format":2,"display":1,"mark":{"id":7,"pid":8},"windows":[{"id":123,"pid":456}],"seconds":3,"fps":4,"frames":12,"longEdge":1280,"maxPixels":12300000}"#.utf8)
equal(
  try? parseRequest(spec),
  Request(
    display: 1, mark: WindowRef(id: 7, pid: 8), windows: [WindowRef(id: 123, pid: 456)], seconds: 3, fps: 4, frames: 12, longEdge: 1280,
    maxPixels: 12_300_000),
  "the specification's own line")

takes(["fps": 0.5], "a fraction for fps")
takes(["fps": 5], "fps 5")
takes(["seconds": 0], "no seconds")
takes(["seconds": 10], "10 seconds")
takes(["seconds": 1.5], "a fraction for seconds")
takes(["frames": 1], "1 frame")
takes(["longEdge": 64], "a long edge of 64")
takes(["windows": (101...164).map { ["id": $0, "pid": 9] }], "64 windows")
refuses(["format": 1], "format")
refuses(["format": nil], "format")
refuses(["display": 0], "display")
refuses(["display": -1], "whole numbers")
refuses(["display": "1"], "display")
refuses(["seconds": -0.1], "seconds")
refuses(["seconds": 10.1], "seconds")
refuses(["seconds": true], "seconds")
refuses(["seconds": nil], "seconds")
refuses(["fps": 0], "fps")
refuses(["fps": -1], "fps")
refuses(["fps": 5.01], "fps")
refuses(["frames": 0], "frames")
refuses(["frames": 13], "frames")
refuses(["frames": 1.5], "whole numbers")
refuses(["longEdge": 63], "longEdge")
refuses(["longEdge": 1281], "longEdge")
refuses(["maxPixels": 0], "maxPixels")
refuses(["maxPixels": 12 * 1280 * 1280 + 1], "maxPixels")
refuses(["windows": [Any]()], "windows")
refuses(["windows": (1...65).map { ["id": $0, "pid": 9] }], "windows")
refuses(["windows": [["id": 0, "pid": 9]]], "above 0")
refuses(["windows": [["id": 1, "pid": 0]]], "above 0")
refuses(["windows": [["id": 1]]], "pid")
refuses(["windows": [["id": 1, "pid": 2], ["id": 1, "pid": 3]]], "twice")
refuses(["windows": [["id": 1, "pid": 2, "title": "x"]]], "does not know")
refuses(["mark": nil], "mark")
refuses(["mark": ["id": 7]], "pid")
refuses(["mark": ["id": 0, "pid": 8]], "above 0")
refuses(["mark": ["id": 7, "pid": 0]], "above 0")
refuses(["mark": ["id": 7, "pid": 8, "up": true]], "does not know")
refuses(["mark": ["id": 123, "pid": 456]], "lists the mark")
refuses(["path": "/tmp/x"], "does not know")
for bad in ["", "null", "[]", "{", "{}", "hello", #"{"format":2,"seconds":1e999}"#] {
  check((try? parseRequest(Data(bad.utf8))) == nil, "refuses \(bad)")
}

var input = Input()
equal(input.received(Data("{\"a\"".utf8)), .nothing, "half a line")
equal(input.received(Data(":1}\n".utf8)), .line(Data("{\"a\":1}".utf8)), "its other half")
check(input.hasLine, "has its line")
check(input.received(Data("\n".utf8)) != .nothing, "a second line is refused")
input = Input()
if case .bad = input.received(Data("{}\n{}\n".utf8)) {} else { check(false, "two lines at once are refused") }
input = Input()
if case .bad = input.received(Data(count: Limit.requestBytes + 1)) {} else { check(false, "a line without an end is refused") }

// MARK: - The size

func size(_ wide: Double, _ high: Double, _ perPoint: Double, _ changes: [String: Any?] = [:]) -> OutputSize? {
  outputSize(pointsWide: wide, pointsHigh: high, pixelsPerPoint: perPoint, request: try! parsed(changes).get())
}
equal(size(1280, 800, 2), OutputSize(width: 1280, height: 800, scale: 1), "a 2560 by 1600 display")
equal(size(1000, 500, 1), OutputSize(width: 1000, height: 500, scale: 1), "a small display is not made larger")
equal(size(1728, 1117, 2, ["frames": 6])?.width, 1280, "an odd ratio keeps the whole long edge")
equal(size(800, 1280, 2, ["longEdge": 640]), OutputSize(width: 400, height: 640, scale: 0.5), "a display on its side")
for (wide, high) in [(1920.0, 1080.0), (1512, 982), (3440, 1440), (1024, 1024)] {
  for most in [12_300_000, 1_000_000, 50_000] {
    let got = size(wide, high, 2, ["maxPixels": most])!
    check(got.width * got.height * 12 <= most && max(got.width, got.height) <= 1280, "\(wide) by \(high) keeps under \(most)")
  }
}
check(size(1920, 1080, 2, ["maxPixels": 1]) == nil, "no picture is left of one pixel")
check(size(0, 0, 2) == nil, "a display with no size")

// MARK: - The pace

var pace = Pace(try! parsed(["seconds": 1, "fps": 4, "frames": 12]).get())
equal(pace.step(at: 100), .look, "the first look is at once")
equal(pace.step(at: 105), .look, "and goes on until there is a first frame")
equal(pace.keep(at: 105), 0, "the first frame is at 0")
equal(pace.step(at: 105.1), .wait, "not more often than fps")
equal(pace.step(at: 105.25), .look, "a quarter of a second later")
equal(pace.step(at: 105.7), .look, "and until something is kept")
equal(pace.keep(at: 105.7), 700, "its time into the clip")
equal(pace.step(at: 105.8), .wait, "the pace counts from the last one kept")
equal(pace.step(at: 106), .last, "the time is up, whatever the pace")
check(!pace.full, "two of twelve")
pace = Pace(try! parsed(["seconds": 0, "frames": 1]).get())
equal(pace.step(at: 7), .look, "no seconds: one look")
_ = pace.keep(at: 7)
equal(pace.step(at: 7), .last, "and it is over")
check(pace.full, "one of one")
pace = Pace(try! parsed(["seconds": 3, "fps": 4, "frames": 12]).get())
var keptAt: [Double] = []
for tick in 0..<200 {
  let now = Double(tick) / 30
  let step = pace.step(at: now)
  if step == .last || pace.full { break }
  if step == .look {
    _ = pace.keep(at: now)
    keptAt.append(now)
  }
}
check(keptAt.count <= 12 && zip(keptAt, keptAt.dropFirst()).allSatisfy { $1 - $0 >= 0.25 }, "a picture that always changes: \(keptAt.count) frames")

// MARK: - What ends the clip

// Where ordinary windows have a state, 0 marks a private one.
check(sharingTold([(0, 1), (0, 0)]), "an ordinary window with a state makes the states count")
check(!mayShow(0, told: true), "a private window ends the clip where the states count")
check(mayShow(1, told: true) && mayShow(2, told: true), "a shared window may show")
// macOS 27 in the guest of 2026-12-28: 0 everywhere but on two windows of the system's own.
check(!sharingTold([(0, 0), (25, 0), (-2_147_483_624, 1), (24, 1)]), "the system's own windows do not make the states count")
check(mayShow(0, told: false), "where the states say nothing, an ordinary window may show")
check(!sharingTold([]) && !sharingTold([(0, nil), (nil, 1)]), "a missing state or layer does not make the states count")
check(!mayShow(nil, told: false) && !mayShow(nil, told: true), "a window without a state never shows")

let screen = DisplaySeen(x: 0, y: 0, width: 1280, height: 800, pixelsWide: 2560, pixelsHigh: 1600, rotation: 0, mirrors: 0)
let moved = DisplaySeen(x: 0, y: 0, width: 1440, height: 900, pixelsWide: 2880, pixelsHigh: 1800, rotation: 0, mirrors: 0)
func window(_ id: UInt32, _ pid: Int32, shared: Bool = true, onScreen: Bool = true) -> WindowSeen {
  WindowSeen(ref: WindowRef(id: id, pid: pid), shared: shared, onScreen: onScreen, x: 10, y: 20, width: 300, height: 200)
}
func reading(
  at: Double = 1, _ windows: [WindowSeen]?, secure: Bool = false, open: Bool = true, display: DisplaySeen? = screen, mark: Bool = true
) -> Reading {
  Reading(at: at, windows: windows, secureInput: secure, sessionOpen: open, display: display, markUp: mark)
}
let listed = [WindowRef(id: 1, pid: 10), WindowRef(id: 2, pid: 20)]
func why(_ now: Reading, before: Reading? = nil) -> EndReason? { endReason(now, before: before, display: screen, listed: listed) }
let calm = [window(1, 10), window(2, 20), window(3, 30, shared: false)]
equal(why(reading(calm)), nil, "nothing is wrong")
equal(why(reading([window(1, 10)])), nil, "a listed window that closed ends nothing")
equal(why(reading([])), nil, "nor do all of them")
equal(why(reading([window(1, 11), window(2, 20)])), .window, "a listed id with another owner")
equal(why(reading([window(1, 10, shared: false)])), .window, "a listed window marked as not to be shared")
equal(why(reading(nil)), .window, "no window list")
equal(why(reading(calm, secure: true)), .secureInput, "secure input")
equal(why(reading(calm, open: false)), .locked, "the lock")
equal(why(reading(calm, display: nil)), .display, "the display asleep or gone")
equal(why(reading(calm, display: moved)), .display, "the display changed")
equal(why(reading(calm, mark: false)), .mark, "the sign gone or covered")
equal(why(reading(calm, display: nil, mark: false)), .display, "the display is said before the sign")
equal(why(reading(at: 1.5, calm), before: reading(at: 1, calm)), nil, "half a second between reads")
equal(why(reading(at: 9, calm), before: reading(at: 1, calm)), .display, "eight seconds between reads")
equal(why(reading(nil, secure: true, open: false, display: nil)), .secureInput, "secure input is said first")

equal(
  places(reading([window(1, 10), window(2, 20, onScreen: false), window(3, 30)]), of: Set(listed)),
  [Place(id: 1, pid: 10, x: 10, y: 20, width: 300, height: 200)], "the places of captured windows on the screen, and no other")
equal(places(reading([window(1, 10), window(2, 20)]), of: [listed[1]]).map(\.id), [2], "not of a listed window the filter lacks")

// The sign that says who is watching.
let mark = WindowRef(id: 7, pid: 8)
func seen(
  _ ref: WindowRef = mark, onScreen: Bool = true, alpha: Double = 1, system: Bool = false, x: Double = 0, y: Double = 0,
  width: Double = 1280, height: Double = 800
) -> MarkSeen {
  MarkSeen(ref: ref, onScreen: onScreen, alpha: alpha, system: system, x: x, y: y, width: width, height: height)
}
let other = WindowRef(id: 9, pid: 99)
func up(_ above: [MarkSeen]?, over display: DisplaySeen? = screen) -> Bool { markUp(mark, above: above, over: display) }
check(up([seen()]), "the sign alone over the display")
check(!up(nil), "no list is no sign")
check(!up([]), "a list without it is no sign")
check(!up([seen()], over: nil), "nor is one with no display")
check(!up([seen(WindowRef(id: 7, pid: 9))]), "its id with another owner is not the sign")
check(!up([seen(onScreen: false)]), "the sign off the screen")
check(!up([seen(alpha: 0.5)]), "the sign half seen through")
check(!up([seen(width: 1279)]), "the sign over less than the display's width")
check(!up([seen(x: 1280)]), "the sign on another display")
check(!up([seen(height: 100)]), "the sign over less than its words' strip")
check(!up([seen(y: 1)]), "the sign below the display's top")
check(up([seen(x: -1280, y: 0, width: 2560)]), "a sign larger than the display")
check(!up([seen(other, x: 600, y: 10, width: 50, height: 10), seen()]), "a window over the words")
check(!up([seen(other, alpha: 0.05), seen()]), "even one that is nearly clear")
check(up([seen(other, alpha: 0), seen()]), "one that is wholly clear covers nothing")
check(up([seen(other, y: 120, height: 600), seen()]), "nor does one below the words")
check(up([seen(other, x: 1280), seen()]), "nor one on the display beside")
check(up([seen(other, system: true, x: 600, y: 10, width: 24, height: 24), seen()]), "nor the pointer")

// The wait for it, before the clip.
func waits(_ reads: [(Double, Bool)]) -> [SignWait.Step] {
  var wait = SignWait()
  return reads.map { wait.step(at: $0.0, up: $0.1) }
}
equal(waits([(5, true)]), [.up], "a sign that is up at the first read is not waited for")
equal(waits([(5, true), (5.03, false)]), [.up, .up], "once the clip may begin the wait is over: a sign that goes then ends the clip")
equal(waits([(5, false), (5.2, true), (5.6, true), (5.7, true)]), [.wait, .wait, .wait, .up], "a late sign is up for half a second first")
equal(waits([(5, false), (5.2, true), (5.5, false), (5.6, true), (6, true), (6.1, true)]), [.wait, .wait, .wait, .wait, .wait, .up], "and without a break")
equal(waits([(5, false), (7.4, false), (7.5, false)]), [.wait, .wait, .late], "a sign that never comes")
equal(waits([(5, false), (7.3, true), (7.5, true)]), [.wait, .wait, .late], "nor soon enough")

// MARK: - The answer

func object(_ answer: Answer) -> NSDictionary {
  let data = line(answer)
  check(data.last == 0x0A && data.filter { $0 == 0x0A }.count == 1, "one line")
  return (try? JSONSerialization.jsonObject(with: data)) as? NSDictionary ?? [:]
}
equal(
  object(.started(at: 1_798_000_000_123, OutputSize(width: 1280, height: 800, scale: 0.5))),
  ["format": 2, "kind": "started", "at": 1_798_000_000_123, "width": 1280, "height": 800, "scale": 0.5], "started")
let frame = Frame(t: 0, width: 4, height: 2, windows: [Place(id: 1, pid: 10, x: -5, y: 0.5, width: 3, height: 4)], jpeg: Data([0xFF, 0xD8, 0xFF]))
let frameObject: NSDictionary = [
  "t": 0, "width": 4, "height": 2, "windows": [["id": 1, "pid": 10, "x": -5, "y": 0.5, "width": 3, "height": 4] as NSDictionary],
  "jpeg": "/9j/",
]
equal(
  object(.clip(.time, frames: [frame])), ["format": 2, "kind": "clip", "reason": "time", "changed": false, "frames": [frameObject]],
  "a clip in which nothing changed")
equal(object(.clip(.full, frames: [frame, frame]))["changed"] as? Bool, true, "a clip in which something did")
equal(object(.ended(.secureInput)), ["format": 2, "kind": "ended", "reason": "secure-input"], "ended")
equal(
  object(.error(stage: "permission", message: "a \"b\"\nc")), ["format": 2, "kind": "error", "stage": "permission", "message": "a \"b\"\nc"],
  "error")
equal(
  [EndReason.secureInput, .locked, .display, .mark, .window, .stream, .stopped].map(\.rawValue),
  ["secure-input", "locked", "display", "mark", "window", "stream", "stopped"], "the reasons' words")
equal(errorStage("start", domain: "com.apple.ScreenCaptureKit.SCStreamErrorDomain", code: -3801), "permission", "a refusal of macOS's")
equal(errorStage("start", domain: "com.apple.ScreenCaptureKit.SCStreamErrorDomain", code: -3802), "start", "another error of the stream's")
equal(errorStage("start", domain: "NSOSStatusErrorDomain", code: -3801), "start", "the same number from elsewhere")

// MARK: - The pictures

/// Rows of `stride` bytes, the bytes after each row's pixels filled with `padding`.
func picture(_ width: Int, _ height: Int, stride: Int, padding: UInt8, blue: UInt8) -> Picture? {
  var bytes = [UInt8](repeating: padding, count: stride * height)
  for y in 0..<height {
    for x in 0..<width {
      let at = y * stride + x * 4
      bytes[at] = blue
      bytes[at + 1] = UInt8(x % 256)
      bytes[at + 2] = UInt8(y % 256)
      bytes[at + 3] = 255
    }
  }
  return Picture(base: bytes, width: width, height: height, bytesPerRow: stride)
}
let one = picture(40, 30, stride: 160, padding: 0, blue: 200)!
check(one.same(as: picture(40, 30, stride: 192, padding: 77, blue: 200)!), "the same pixels in a wider buffer are the same picture")
check(!one.same(as: picture(40, 30, stride: 160, padding: 0, blue: 201)!), "one step of one colour is a change")
check(!one.same(as: picture(30, 40, stride: 160, padding: 0, blue: 200)!), "another shape is a change")
check(picture(40, 30, stride: 160, padding: 0, blue: 1)!.pixels.count == 4800, "no padding is kept")
let jpeg = one.jpeg()
check(jpeg != nil && jpeg!.starts(with: [0xFF, 0xD8, 0xFF]) && jpeg!.suffix(2) == Data([0xFF, 0xD9]), "a JPEG, whole")

print("\(checks) checks, \(failures) failed")
exit(failures == 0 ? 0 : 1)
