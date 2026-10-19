# Spike: the macOS helper — JXA or a signed Swift helper, measured in a virtual machine

Status: **thrown away, as spikes are.** Run 2026-10-18 in a macOS virtual machine on the owner's Mac to answer [design](../design.md) §13.3's questions for both candidates: a long-lived `osascript -l JavaScript` (JXA) helper, and a small Swift helper signed ad hoc with ScreenCaptureKit. The owner had already answered D9 — *JXA now, Swift later* — and asked to be asked again only if JXA could not do one of the questions. It can do all of them it was asked; one (the stop chord without Input Monitoring) was not measured cleanly, see below. The code below is evidence, not a starting point to copy.

## Environment

A Lume 0.6.1 virtual machine (Apple's Virtualization framework) on an Apple M3 Ultra running macOS 26.6.2: guest macOS **26.6.2 (25G83)** from `UniversalMac_26.6.2_25G83_Restore.ipsw`, 8 virtual CPUs, 16 GiB, one virtual display of 2560×1600 pixels at **scale 2.0** (1280×800 points), user `lume` logged in at the console. Node 22.23.2, Chrome for Testing (build 1248), Electron 44.1.1, Safari, TextEdit and Terminal as shipped. Nothing of Yam's ran on the owner's Mac's own session; nothing was injected there.

The owner granted, in the guest's window: **Terminal** Accessibility and Screen Recording; **SpikeOracle** Input Monitoring; **Yam Test** Accessibility and Screen Recording. Terminal was meant not to hold Input Monitoring, and it is not in that list; yet it reports it (`CGPreflightListenEventAccess` true, `IOHIDCheckAccess` 0 in every run), because TCC answers Terminal's `kTCCServiceListenEvent` with `authValue=2, authReason=4` — set by the system, not by a person (a person's switch is reason 2). So the stop-chord question below is answered from the TCC log, not measured: it needs a responsible process macOS does not pre-grant, which Yam is. The owner also answered, once, macOS 26's capture prompt for Terminal (below). The granted machine was kept as a base, and every run started from a fresh copy of it.

Three things about the tool, none about macOS, cost runs and are recorded for whoever repeats this:

- Lume's unattended setup failed its SSH health check twice while OpenSSH logins worked (likely its in-process SSH client against OpenSSH 10.3); the machine was set up with `lume create` and `lume setup` instead.
- Lume's offline setup patcher writes `LastSeenBuddyBuildVersion` `25F84` (`MacOSOfflineSetupPatcher.swift:265`) whatever the guest's build; on 25G83 macOS takes it for an update and opens Setup Assistant at every login, in front of everything. Set to the guest's own build in the base.
- `lume clone` gives each copy a new machine identifier — a new serial number — and macOS then runs its new-Mac Setup Assistant (`-MiniBuddyYes`) in the copy. Copies were made keeping the base's identifier (one guest runs at a time). The owner's Accessibility, Screen Recording and capture answers survived the copy.

## Method

1. **The oracle** is an application of its own (`SpikeOracle.app`, `dev.yam.spike.oracle`, signed ad hoc, importing nothing of Yam's): one titled window at 200,200 of 600×400 points that logs every key and mouse event it receives, with the event's `kCGEventSourceUserData`; and a listen-only session event tap (its own Input Monitoring) that logs every key and mouse-down on the session, stamped or not. A web oracle (a Node server and a page that is one text area, logging `keydown`, `input` and `mousedown` with `isTrusted`) stands in for Safari, Chromium and an Electron application that is not Yam.
2. **The harness** (Node) runs in Terminal in the logged-in session, so Terminal is the responsible process of both helpers, as an MCP host's terminal would be. It streams the `com.apple.TCC` log, starts the oracle and the web server, starts one helper of the candidate under test and a JXA helper of its own for activation, window lists and readback, and marks the TCC log at every step.
3. **Steps**, for each candidate: preflight; the Unicode readback (posting nothing); creating a listen-only and an active tap; 200 AX hit-tests at the oracle window's centre; 20 window lists; 10 captures of the oracle's region; 100 single-character key events to the frontmost oracle, each matched to its arrival; then for TextEdit, Safari, Chromium, Electron and Terminal: bring it to the front, click its centre, type `yam é😀中👩‍💻` two UTF-16 units per event to the HID tap, read it back; bring the oracle to the front and post ` bg` to the application's pid with `CGEventPostToPid`, read it back, and check the oracle got none of it.
4. **The rebuild.** After both candidates, the oracle is replaced at the same path by a second build — same identifier, a new ad hoc signature (`CDHash` 577134cd… → 18edf1cd…) — and started again.
5. Load is the guest's `vm.loadavg` at the start of each candidate's run.

Eleven runs; the first ten each found something in the harness or the machine (recorded under *What it found*), the eleventh is the result.

## Result

Run 11 (`spike-run11`), JXA at guest load 12.50 3.62 1.35, Swift at 6.71 3.48 1.44. Times in ms, median / p95 / max.

| Question (§13.3) | JXA | Swift (ad hoc, ScreenCaptureKit) |
|---|---|---|
| A `UniChar` buffer to `CGEventKeyboardSetUnicodeString` | **only through a rebinding**: the default bridge drops a JS string and a JS array without a word (the event keeps its key code's `a`); `ObjC.bindFunction` with `void*` and an `NSData`'s bytes gives `yam é😀中👩‍💻` exactly | native: exact |
| `CGEventPostToPid` to common applications (oracle in front) | Safari, Chromium, Electron, Terminal: arrived; TextEdit: not shown by the readback; the oracle got none | the same |
| Frontmost through the HID tap | oracle 100/100; Safari, Chromium, Electron exact; TextEdit arrived (its autosaved file); Terminal dropped the events holding a lone surrogate | oracle 100/100; every application got the text, with each lone surrogate as U+FFFD |
| One event's cost: post / round trip / send → arrival in the window | 0.40/0.49/0.57 · 1/1/3 · 15.8/19.3/19.5 | 0.02/0.03/0.06 · 0/1/1 · 44.4/57.2/58.3 |
| The stamp (`kCGEventSourceUserData` = 0x59414d) | kept: 100/100 in the window, 100/100 at the session tap | the same |
| AX hit-test per event | 0.40/0.55/17.2, on the oracle's `AXTextArea` | 0.18/0.25/13.9 |
| Window list (`CGWindowListCopyWindowInfo`) | 0.33/7.05/7.05 | 0.25/5.26/5.26 |
| Capture of a 600×400-point region | `screencapture -x -R` into an owner-only file: 132.6/137.4/137.4 | `SCScreenshotManager` into memory: 40.4/86.0/86.0 |
| What capture triggers | macOS 26's *"Terminal" is requesting to bypass the system private window picker and directly access your screen and audio* — although Terminal held Screen Recording; once answered, not again (run 11: no prompt window before or after 30 capture checks) | **the same prompt**: it is the responsible process's, not the API's |
| TCC services checked | posting: `kTCCServicePostEvent`; AX: `kTCCServiceAccessibility`; capture and window titles: `kTCCServiceScreenCapture`; creating the taps: `kTCCServiceListenEvent` (listen-only) and `kTCCServicePostEvent` (active) | the same |
| A tap for the stop chord without Input Monitoring | not measured (macOS grants Terminal Input Monitoring itself, `authReason=4`); the log shows the active tap checks `PostEvent`, the listen-only tap `ListenEvent` | the same |
| A grant across a rebuild (ad hoc) | the rebuilt oracle: `CGPreflightListenEventAccess` **false**, where the first build's was true — and `CGEventTapCreate` still returned a tap | — |

## What it found that the design and the driver have to absorb

**The JXA bridge fails quietly.** Five things the bridge did without an error, each found by a run that measured nothing:

- `CGEventKeyboardSetUnicodeString` with a JS string or array leaves the event's own character, and an `NSMutableData`'s `mutableBytes` is refused ("Ref has incompatible type"). The driver rebinds it (`ObjC.bindFunction('CGEventKeyboardSetUnicodeString', ['void', ['void*', 'unsigned long', 'void*']])`) and passes UTF-16 in an `NSData`, and its conformance suite checks the text that arrives, never the call's return.
- `CGPreflightPostEventAccess`, `CGPreflightScreenCaptureAccess`, `CGPreflightListenEventAccess`, `IOHIDCheckAccess` and `usleep` are not in the bridge's metadata (`$.f` is `undefined`); they are bound the same way, or replaced (`NSThread.sleepForTimeInterval`).
- An `NSUInteger` crosses as a string: `availableData.length === 0` never held at end of input, so the first helper spun instead of exiting when the broker closed its input. Every unsigned value is wrapped in `Number()`.
- `NSWorkspace.frontmostApplication` in a long-lived helper is whatever it was when the process started, because the helper's loop never runs the run loop; it updates when the run loop runs. Focus comes from AX or LaunchServices, as design §13.3 says, not from `NSWorkspace`.
- Reading `AXFocusedUIElement` from an application element threw "Ref has incompatible type" in the harness's readback, while `AXUIElementCopyElementAtPosition` and attributes of the element it returns worked. CA-D02's focus check must be shown working in the guest, not assumed.

**Capturing raises a system prompt that takes the input.** On macOS 26 the first capture by a responsible process that holds Screen Recording still raises the *bypass the system private window picker* prompt, for `screencapture` and ScreenCaptureKit alike. It is a window of `UserNotificationCenter` at the screen's centre; while it is up, clicks and keys meant for the application under it go to it, and nothing reports an error (the X11 spike's menu, again). Runs 1–10 lost Safari's, TextEdit's and Terminal's frontmost keys to it. Two consequences: the driver's preflight reports this prompt as its own row (*capture not yet confirmed*), and the guard's hit-test refuses input whose point lands on a window that is not the granted application's — a probe's hit-test at Safari's centre found `UserNotificationCenter`'s window there, not Safari's.

**Text goes as whole characters.** Two UTF-16 units per event split surrogate pairs: browsers put them back together, Terminal dropped the events, and the Swift helper (a Swift `String` per chunk) sent U+FFFD. The driver cuts text at grapheme-cluster boundaries (`Intl.Segmenter`), each cluster one event.

**A created tap is not a granted tap.** The rebuilt oracle's listen-only tap was created while `CGPreflightListenEventAccess` said no. The readiness row for Input Monitoring (§13.6) is the preflight, never the tap's creation.

**A signature change loses the grant; the responsible process carries it.** Both helpers ran with Terminal's grants — `osascript` and an ad hoc binary alike — so the identity that matters is the responsible process's (design §13.3, D6), not the helper's. An ad hoc rebuild of the process that holds the grant loses it. For Yam that means: a Developer ID Yam.app keeps its grants across updates (its designated requirement names the team, not a hash); the test build, which is never signed (docs/project/signing.md), asks again after every rebuild, which is why the guest's base is re-granted when Yam Test changes.

**Activation works; checking it needs a live source.** `NSRunningApplication.activateWithOptions` brought every application to the front (by LaunchServices' `lsappinfo front` and the window order), from a helper whose responsible process was Terminal, with Terminal not in front.

## The two candidates against D9

- **What JXA costs.** Nothing to ship and nothing for an npm-only install to lack: `osascript` is on every Mac. A post costs 0.4 ms against Swift's 0.02, arrival 16–19 ms against 44–57 (the window, not the post, dominates; well inside the 50 ms budget); capture is `screencapture` into a file (133 ms) that must be masked and deleted (§10), against 40 ms in memory. The bridge's silent failures are the real cost, and each is now pinned by a conformance case.
- **What a signed Swift helper costs.** It does not bring a stable permission identity of its own — the responsible process holds the grant — so its advantage is speed and in-memory capture. Shipping it inside Yam.app needs what docs/project/signing.md already asks the owner for (Apple Developer Program as an organization, with a D-U-N-S number; a Developer ID Application certificate from the Account Holder; notarization credentials; the secrets in CI) plus a build step for a Swift target in the forge configuration; the unsigned test build gets an ad hoc helper that loses nothing extra (the grant is Yam Test's). An npm-only install has no Yam.app, so no helper — and on macOS computer control already runs only when the responsible process is Yam (§13.3), so an npm-only install has no computer control on macOS either way.
- **D9 stands as answered**: JXA now (CA-D02), Swift later, when the owner's signing material exists and capture speed matters.

## What it does not show

NOT RUN — wave 5, on a real Mac: a physical keyboard and pointer (the guest's are virtual devices; a person's events and Yam's were told apart here only by the stamp); more than one display, or a display at 1.0 (the guest has one at 2.0); Secure Event Input (no password field was focused); the capture prompt's recurrence over time (answered once, then observed for one run); a signed Developer ID helper's grant across an update (argued from Apple's designated-requirement rule, not measured); Input Monitoring absent from the responsible process (Terminal's is granted by the system; CA-D04 measures it with Yam Test's switched off); an Apple Account signed in, MDM, or a managed TCC profile; and load on a machine doing other work. Keyboard layouts other than US were not tried.

## The JXA helper

`helper.js`, as run 11 ran it (`osascript -l JavaScript helper.js`, JSON lines in and out):

```js
// CA-D01's spike: the long-lived `osascript -l JavaScript` helper. Runs IN THE GUEST ONLY.
// One JSON request per line on standard input, one JSON answer per line on standard output.
// Every event it posts carries the stamp in kCGEventSourceUserData, so the oracle's tap can tell it from a person's.
ObjC.import('Foundation');
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');
ObjC.import('AppKit');
ObjC.import('CoreFoundation');
ObjC.import('IOKit');

// Found in the first guest run: the default bridge drops a UniChar* argument without a word (a JS string or array leaves the
// event's own character), and an NSMutableData's bytes are refused ("Ref has incompatible type"). A rebinding as void* takes
// an NSData's bytes. The preflight calls are not in the bridge's metadata at all, so they are bound here too.
var defaultSetUnicode = $.CGEventKeyboardSetUnicodeString;
ObjC.bindFunction('CGEventKeyboardSetUnicodeString', ['void', ['void*', 'unsigned long', 'void*']]);
ObjC.bindFunction('CGPreflightPostEventAccess', ['bool', []]);
ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]);
ObjC.bindFunction('CGPreflightListenEventAccess', ['bool', []]);
ObjC.bindFunction('IOHIDCheckAccess', ['int', ['int']]);

var STAMP = 0x59414d; // "YAM"
var USER_DATA = 42; // kCGEventSourceUserData
var HID = 0; // kCGHIDEventTap
var out = $.NSFileHandle.fileHandleWithStandardOutput;
function say(obj) {
  out.writeData($(JSON.stringify(obj) + '\n').dataUsingEncoding($.NSUTF8StringEncoding));
}
function now() { return $.CFAbsoluteTimeGetCurrent() * 1000; }
function stamped(ev) { $.CGEventSetIntegerValueField(ev, USER_DATA, STAMP); return ev; }
function source() { return $.CGEventSourceCreate(1); } // kCGEventSourceStateHIDSystemState

// Q1: the event's text, three ways; each read back through NSEvent's characters (no pointer to cross the bridge).
function unicodeEvent(text, how, down) {
  var ev = stamped($.CGEventCreateKeyboardEvent(source(), 0, down));
  var s = $(text);
  var n = s.length;
  if (how === 'string') {
    defaultSetUnicode(ev, n, text);
  } else if (how === 'array') {
    var codes = [];
    for (var i = 0; i < n; i++) codes.push(s.characterAtIndex(i));
    defaultSetUnicode(ev, n, codes);
  } else { // 'bound': UTF-16 bytes in an NSData, through the void* binding
    $.CGEventKeyboardSetUnicodeString(ev, n, s.dataUsingEncoding($.NSUTF16LittleEndianStringEncoding).bytes);
  }
  return ev;
}
function readBack(ev) {
  return $.NSEvent.eventWithCGEvent(ev).characters.js;
}

function post(ev, pid) {
  if (pid) $.CGEventPostToPid(pid, ev); else $.CGEventPost(HID, ev);
}

function axAt(x, y) {
  var sys = $.AXUIElementCreateSystemWide();
  var el = Ref();
  var err = $.AXUIElementCopyElementAtPosition(sys, x, y, el);
  if (err !== 0) return { err: err };
  var pid = Ref();
  $.AXUIElementGetPid(el[0], pid);
  var role = Ref();
  $.AXUIElementCopyAttributeValue(el[0], $('AXRole'), role);
  return { err: 0, pid: pid[0], role: role[0] ? ObjC.unwrap(ObjC.castRefToObject(role[0])) : null };
}
function focused() {
  var sys = $.AXUIElementCreateSystemWide();
  var el = Ref();
  var err = $.AXUIElementCopyAttributeValue(sys, $('AXFocusedUIElement'), el);
  if (err !== 0) return { err: err };
  var pid = Ref();
  $.AXUIElementGetPid(el[0], pid);
  return { err: 0, pid: pid[0] };
}
function windows() {
  var ref = $.CGWindowListCopyWindowInfo(1 | 16, 0); // on screen only, excluding desktop elements
  var list = ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [];
  return list.map(function (w) {
    return { id: w.kCGWindowNumber, pid: w.kCGWindowOwnerPID, owner: w.kCGWindowOwnerName, layer: w.kCGWindowLayer, alpha: w.kCGWindowAlpha, bounds: w.kCGWindowBounds, name: w.kCGWindowName };
  });
}
function shell(cmd) {
  var task = $.NSTask.alloc.init;
  task.launchPath = '/bin/sh';
  task.arguments = $(['-c', cmd]);
  var pipe = $.NSPipe.pipe;
  task.standardOutput = pipe;
  task.standardError = pipe;
  task.launch;
  task.waitUntilExit;
  var data = pipe.fileHandleForReading.readDataToEndOfFile;
  return { status: task.terminationStatus, out: $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js };
}

function handle(req) {
  var t0 = now();
  var r = { id: req.id, op: req.op };
  switch (req.op) {
    case 'hello':
      r.pid = $.NSProcessInfo.processInfo.processIdentifier;
      r.os = $.NSProcessInfo.processInfo.operatingSystemVersionString.js;
      break;
    case 'preflight':
      r.postEvent = $.CGPreflightPostEventAccess();
      r.screenCapture = $.CGPreflightScreenCaptureAccess();
      r.axTrusted = $.AXIsProcessTrusted();
      r.listenEvent = $.CGPreflightListenEventAccess();
      r.hidListenAccess = $.IOHIDCheckAccess(1); // kIOHIDRequestTypeListenEvent: 0 granted, 1 denied, 2 unknown
      break;
    case 'unicode-readback': // Q1, posting nothing
      r.ways = {};
      ['string', 'array', 'bound'].forEach(function (how) {
        try { r.ways[how] = readBack(unicodeEvent(req.text, how, true)); } catch (e) { r.ways[how] = 'threw: ' + e; }
      });
      break;
    case 'type': // Q1/Q2/Q3: each UTF-16 unit run as one down/up pair, to the HID tap or to a pid
      var how = req.how || 'bound';
      var chunk = req.chunk || 1;
      var s = $(req.text);
      var per = [];
      for (var i = 0; i < s.length; i += chunk) {
        var piece = s.substringWithRange($.NSMakeRange(i, Math.min(chunk, s.length - i))).js;
        var e0 = now();
        post(unicodeEvent(piece, how, true), req.pid);
        post(unicodeEvent(piece, how, false), req.pid);
        per.push(now() - e0);
        if (req.delayMs) $.NSThread.sleepForTimeInterval(req.delayMs / 1000); // usleep is not in the bridge
      }
      r.perEventMs = per;
      break;
    case 'key':
      var down = stamped($.CGEventCreateKeyboardEvent(source(), req.keycode, true));
      var up = stamped($.CGEventCreateKeyboardEvent(source(), req.keycode, false));
      if (req.flags) { $.CGEventSetFlags(down, req.flags); $.CGEventSetFlags(up, req.flags); }
      post(down, req.pid); post(up, req.pid);
      break;
    case 'move':
    case 'click':
      var p = $.CGPointMake(req.x, req.y);
      var types = req.op === 'move' ? [5] : [1, 2]; // mouseMoved; leftMouseDown, leftMouseUp
      types.forEach(function (t) {
        var ev = stamped($.CGEventCreateMouseEvent(source(), t, p, 0));
        if (t !== 5) $.CGEventSetIntegerValueField(ev, 1, 1); // kCGMouseEventClickState
        post(ev, req.pid);
      });
      break;
    case 'hit': // Q6: AX hit-test per event, n times
      var times = [];
      var last = null;
      for (var k = 0; k < (req.n || 1); k++) { var h0 = now(); last = axAt(req.x, req.y); times.push(now() - h0); }
      r.hit = last; r.ms = times;
      break;
    case 'focused':
      r.focused = focused();
      break;
    case 'activate': // the harness's: bring a pid's application to the front (no Apple event)
      var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(req.pid);
      r.ok = app.isNil() ? false : app.activateWithOptions(2); // NSApplicationActivateIgnoringOtherApps
      r.bundle = app.isNil() || app.bundleURL.isNil() ? null : app.bundleURL.path.js;
      break;
    case 'frontmost': // what this process's NSWorkspace believes; it only updates when the run loop runs, which this loop never does
      var fa0 = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      r.workspacePid = fa0.isNil() ? null : fa0.processIdentifier;
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
      var fa1 = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      r.workspacePidAfterRunLoop = fa1.isNil() ? null : fa1.processIdentifier;
      break;
    case 'axvalue': // the harness's readback: the focused element's value in a pid's application
      var appEl = $.AXUIElementCreateApplication(req.pid);
      var fe = Ref();
      var e1 = $.AXUIElementCopyAttributeValue(appEl, $('AXFocusedUIElement'), fe);
      if (e1 !== 0) { r.err = e1; break; }
      var val = Ref();
      var e2 = $.AXUIElementCopyAttributeValue(fe[0], $('AXValue'), val);
      r.err = e2;
      r.value = e2 === 0 && val[0] ? ObjC.unwrap(ObjC.castRefToObject(val[0])) : null;
      break;
    case 'windows':
      var w0 = now();
      r.windows = windows();
      r.listMs = now() - w0;
      break;
    case 'capture': // Q5: screencapture -x of a region into an owner-only directory
      var c0 = now();
      r.result = shell('umask 077; /usr/sbin/screencapture -x -t png ' + (req.region ? '-R' + req.region.join(',') + ' ' : '') + JSON.stringify(req.path));
      r.ms = now() - c0;
      break;
    case 'tap': // Q7: can it see keys without Input Monitoring? listen-only and active taps, created only
      var mask = 1 << 10; // keyDown
      ['listen', 'active'].forEach(function (kind) {
        try {
          var tap = $.CGEventTapCreate(1, 0, kind === 'listen' ? 1 : 0, mask, function (proxy, type, ev, info) { return ev; }, null);
          r[kind] = tap ? 'created' : 'null';
          if (tap) $.CFMachPortInvalidate(tap);
        } catch (e) { r[kind] = 'threw: ' + e; }
      });
      break;
    case 'quit':
      say(r);
      $.exit(0);
  }
  r.ms = r.ms === undefined ? now() - t0 : r.ms;
  return r;
}

var input = $.NSFileHandle.fileHandleWithStandardInput;
var pending = '';
say({ hello: true, pid: $.NSProcessInfo.processInfo.processIdentifier });
for (;;) {
  var data = input.availableData;
  if (Number(data.length) === 0) break; // end of file (an NSUInteger crosses the bridge as a string): nothing is held here
  pending += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
  var lines = pending.split('\n');
  pending = lines.pop();
  lines.forEach(function (line) {
    if (!line.trim()) return;
    var req;
    try { req = JSON.parse(line); } catch (e) { say({ error: 'bad json' }); return; }
    try { say(handle(req)); } catch (e) { say({ id: req.id, op: req.op, error: String(e) }); }
  });
}
```

## The Swift helper

`swift-helper/main.swift`, built on the host with `xcrun swiftc -O -target arm64-apple-macos26.0` and signed ad hoc (`codesign -s - --identifier dev.yam.spike.helper`); the same protocol:

```swift
// CA-D01's spike: the Swift candidate, built and signed ad hoc for the spike. Runs IN THE GUEST ONLY.
// The same JSON-lines protocol as helper.js; capture is into memory with ScreenCaptureKit.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ScreenCaptureKit

let stamp: Int64 = 0x59414d
func now() -> Double { CFAbsoluteTimeGetCurrent() * 1000 }
func say(_ object: [String: Any]) {
  if let data = try? JSONSerialization.data(withJSONObject: object), let text = String(data: data, encoding: .utf8) {
    FileHandle.standardOutput.write((text + "\n").data(using: .utf8)!)
  }
}
let source = CGEventSource(stateID: .hidSystemState)
func stamped(_ event: CGEvent) -> CGEvent { event.setIntegerValueField(.eventSourceUserData, value: stamp); return event }
func post(_ event: CGEvent, _ pid: Int32?) { if let pid, pid > 0 { event.postToPid(pid) } else { event.post(tap: .cghidEventTap) } }

func unicodeEvent(_ text: String, down: Bool) -> CGEvent {
  let event = stamped(CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)!)
  let units = Array(text.utf16)
  event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
  return event
}

func axAt(_ x: Double, _ y: Double) -> [String: Any] {
  let system = AXUIElementCreateSystemWide()
  var element: AXUIElement?
  let err = AXUIElementCopyElementAtPosition(system, Float(x), Float(y), &element)
  guard err == .success, let element else { return ["err": err.rawValue] }
  var pid: pid_t = 0
  AXUIElementGetPid(element, &pid)
  var role: CFTypeRef?
  AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &role)
  return ["err": 0, "pid": pid, "role": (role as? String) ?? NSNull()]
}

func capture(_ region: [Double]?) -> [String: Any] {
  let started = now()
  let done = DispatchSemaphore(value: 0)
  var answer: [String: Any] = [:]
  Task {
    do {
      let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
      guard let display = content.displays.first else { answer = ["error": "no display"]; done.signal(); return }
      let filter = SCContentFilter(display: display, excludingWindows: [])
      let config = SCStreamConfiguration()
      if let region, region.count == 4 { config.sourceRect = CGRect(x: region[0], y: region[1], width: region[2], height: region[3]) }
      config.width = Int((region?[2] ?? Double(display.width)) * 2)
      config.height = Int((region?[3] ?? Double(display.height)) * 2)
      let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
      answer = ["width": image.width, "height": image.height, "displayPoints": [display.width, display.height]]
    } catch {
      answer = ["error": String(describing: error)]
    }
    done.signal()
  }
  done.wait()
  answer["ms"] = now() - started
  return answer
}

func handle(_ req: [String: Any]) -> [String: Any] {
  let started = now()
  let op = req["op"] as? String ?? ""
  var r: [String: Any] = ["id": req["id"] ?? NSNull(), "op": op]
  let pid = (req["pid"] as? NSNumber)?.int32Value
  switch op {
  case "hello":
    r["pid"] = ProcessInfo.processInfo.processIdentifier
  case "preflight":
    r["postEvent"] = CGPreflightPostEventAccess()
    r["screenCapture"] = CGPreflightScreenCaptureAccess()
    r["axTrusted"] = AXIsProcessTrusted()
    r["listenEvent"] = CGPreflightListenEventAccess()
  case "unicode-readback":
    let event = unicodeEvent(req["text"] as? String ?? "", down: true)
    var length = 0
    var chars = [UniChar](repeating: 0, count: 64)
    event.keyboardGetUnicodeString(maxStringLength: 64, actualStringLength: &length, unicodeString: &chars)
    r["ways"] = ["native": String(utf16CodeUnits: chars, count: length)]
  case "type":
    let text = req["text"] as? String ?? ""
    let units = Array(text.utf16)
    let chunk = (req["chunk"] as? Int) ?? 1
    var per: [Double] = []
    var i = 0
    while i < units.count {
      let piece = String(utf16CodeUnits: Array(units[i..<min(i + chunk, units.count)]), count: min(chunk, units.count - i))
      let e0 = now()
      post(unicodeEvent(piece, down: true), pid)
      post(unicodeEvent(piece, down: false), pid)
      per.append(now() - e0)
      if let delay = req["delayMs"] as? Double, delay > 0 { usleep(useconds_t(delay * 1000)) }
      i += chunk
    }
    r["perEventMs"] = per
  case "click", "move":
    let point = CGPoint(x: req["x"] as? Double ?? 0, y: req["y"] as? Double ?? 0)
    let types: [CGEventType] = op == "move" ? [.mouseMoved] : [.leftMouseDown, .leftMouseUp]
    for type in types {
      let event = stamped(CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: .left)!)
      if type != .mouseMoved { event.setIntegerValueField(.mouseEventClickState, value: 1) }
      post(event, pid)
    }
  case "hit":
    var times: [Double] = []
    var last: [String: Any] = [:]
    for _ in 0..<((req["n"] as? Int) ?? 1) {
      let h0 = now()
      last = axAt(req["x"] as? Double ?? 0, req["y"] as? Double ?? 0)
      times.append(now() - h0)
    }
    r["hit"] = last
    r["ms"] = times
  case "windows":
    let w0 = now()
    let list = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    r["count"] = list.count
    r["listMs"] = now() - w0
  case "capture":
    r["result"] = capture(req["region"] as? [Double])
  case "tap":
    for (kind, option) in [("listen", CGEventTapOptions.listenOnly), ("active", CGEventTapOptions.defaultTap)] {
      let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: option, eventsOfInterest: 1 << CGEventType.keyDown.rawValue,
                                  callback: { _, _, event, _ in Unmanaged.passUnretained(event) }, userInfo: nil)
      r[kind] = tap == nil ? "null" : "created"
      if let tap { CFMachPortInvalidate(tap) }
    }
  case "quit":
    say(r)
    exit(0)
  default:
    r["error"] = "unknown op"
  }
  if r["ms"] == nil { r["ms"] = now() - started }
  return r
}

say(["hello": true, "pid": ProcessInfo.processInfo.processIdentifier])
while let line = readLine() {
  guard !line.trimmingCharacters(in: .whitespaces).isEmpty else { continue }
  guard let data = line.data(using: .utf8), let req = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { say(["error": "bad json"]); continue }
  say(handle(req))
}
```

## The oracle and the harness

`oracle/main.swift` (SpikeOracle.app) and `harness.mjs` are described under *Method*; they and the web oracle, the Electron application, the guest's setup script and every run's output (`results-<candidate>.json`, the TCC log per step, the captures, the oracle's and the web oracle's logs) are kept with the wave's local reports, `.local/reports/2026-10-18-computer-control-wave-4/guest/`.
