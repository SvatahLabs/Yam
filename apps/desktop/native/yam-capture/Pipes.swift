// yam-capture's two pipes: the request and its closing on standard input, the answer on standard output.
//
// This file knows nothing of the screen. test/main.swift runs it with a clip that captures nothing, to hold it to
// the one promise the broker leans on: when the input closes, the process is gone, whatever it was doing.

import Foundation

/// How long a request may take to arrive once the helper runs.
let REQUEST_SECONDS = 10.0
/// The process is gone this long after its input closes, even if the closing line cannot be written.
let LAST_WORD_SECONDS = 0.5

/// The one way to standard output: `started` at most once, and one closing line, after which the process is gone.
final class Voice: @unchecked Sendable {
  private let lock = NSLock()
  private var closing = false

  init() { signal(SIGPIPE, SIG_IGN) }

  private func write(_ data: Data) -> Bool {
    data.withUnsafeBytes { bytes in
      var sent = 0
      while sent < bytes.count {
        let wrote = Darwin.write(STDOUT_FILENO, bytes.baseAddress! + sent, bytes.count - sent)
        if wrote > 0 {
          sent += wrote
        } else if errno != EINTR {
          return false
        }
      }
      return true
    }
  }

  func started(_ answer: Answer) {
    lock.lock()
    defer { lock.unlock() }
    if !closing && !write(line(answer)) { _exit(1) }
  }

  /// Writes the closing line and ends the process. Does nothing when another closing line is being written.
  func close(_ closing: Data, code: Int32) {
    lock.lock()
    let first = !self.closing
    self.closing = true
    lock.unlock()
    guard first else { return }
    _exit(write(closing) ? code : 1)
  }

  func close(_ answer: Answer) {
    if case .error = answer { close(line(answer), code: 1) } else { close(line(answer), code: 0) }
  }

  /// The input closed. A closing line half written stays half: its frames are not to be had any more.
  func inputClosed() {
    DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + LAST_WORD_SECONDS) { _exit(0) }
    close(.ended(.stopped))
    _exit(0)
  }

  func deadline(after seconds: Double, _ message: String) {
    DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + seconds) { [self] in
      DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + LAST_WORD_SECONDS) { _exit(3) }
      close(line(.error(stage: "deadline", message: message)), code: 3)
      _exit(3)
    }
  }
}

/// Reads the request and hands it to `begin`, then waits for the input to close. On a thread of its own, so that
/// nothing the clip does can delay the closing. `begin` must return at once.
func serveInput(_ voice: Voice, within patience: Double = REQUEST_SECONDS, begin: @escaping (Request) -> Void) {
  let arrived = DispatchSemaphore(value: 0)
  DispatchQueue.global(qos: .userInitiated).async {
    if arrived.wait(timeout: .now() + patience) == .timedOut {
      voice.close(.error(stage: "request", message: "No request line came in \(patience) s."))
    }
  }
  Thread {
    var input = Input()
    var buffer = [UInt8](repeating: 0, count: 4096)
    while true {
      let count = read(STDIN_FILENO, &buffer, buffer.count)
      if count < 0 && errno == EINTR { continue }
      if count <= 0 {
        if input.hasLine { voice.inputClosed() }
        voice.close(.error(stage: "request", message: "The input closed before a request line came."))
        _exit(1)
      }
      switch input.received(Data(buffer[0..<count])) {
      case .nothing: continue
      case .bad(let message): voice.close(.error(stage: "request", message: message))
      case .line(let line):
        do {
          let request = try parseRequest(line)
          arrived.signal()
          voice.deadline(after: request.seconds + Limit.graceSeconds, "The clip was not over in time.")
          begin(request)
        } catch {
          voice.close(.error(stage: "request", message: (error as? BadRequest)?.message ?? "The request could not be read."))
        }
      }
    }
  }.start()
}
