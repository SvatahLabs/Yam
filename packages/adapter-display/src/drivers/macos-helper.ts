/**
 * The macOS display helper (computer-control design §13.3, D9; CA-D02): one
 * long-lived `osascript -l JavaScript` process, calling CoreGraphics and
 * Accessibility through the Objective-C bridge, that speaks the X11 helper's
 * line protocol (`helper-process.ts`) so its driver is the X11 driver's twin.
 *
 * What it carries from the spike (spikes/macos-helper.md):
 *
 * - `CGEventKeyboardSetUnicodeString` is rebound with `ObjC.bindFunction`
 *   (the bridge's own drops the text without an error), as are the preflight
 *   calls and `usleep`, which the bridge's metadata lacks.
 * - Every unsigned value from the bridge is wrapped in `Number()`: an
 *   `NSUInteger` crosses as a string.
 * - Focus comes from the system-wide accessibility element, never from
 *   `NSWorkspace`, and an accessibility read that throws is a refusal, not a
 *   crash.
 * - Text is posted one grapheme cluster per event.
 * - Input Monitoring is read from its preflight, never from a tap's creation.
 *
 * And what this driver measured in its own guest (progress/wave-4.md, CA-D02):
 *
 * - The window server's list (`CGWindowListCopyWindowInfo`) cannot say where
 *   a window lets events through: the Dock owns a window over the whole
 *   display, at layer 20, above every application, and draws only the Dock.
 *   So a point is hit-tested by Accessibility (`AXUIElementCopyElementAtPosition`),
 *   which answers the application under the Dock's window, and a point it
 *   cannot answer for is refused. For a screenshot, a window above the
 *   applications' layer that covers most of a display is captured alone
 *   (`screencapture -l`, or the window server asked directly for one the
 *   frame shows: `paintedDirect`) and its shape is where it paints.
 * - No helper of a script can register the stop chord without another
 *   permission: a listen-only tap needs Input Monitoring, and an active tap,
 *   which needs only Accessibility, holds up every key the person types for
 *   as long as the helper is busy. The app's own chord (a Carbon hot key)
 *   stops agents without Input Monitoring (measured: CA-D04).
 *
 * Keys go to the process that has the keyboard (`CGEventPostToPid`), so a
 * change of focus between the check and the post cannot redirect them;
 * pointer events go through the HID tap after the hit-test (design §12.4).
 * A chord the computer keeps for itself (`input.system`, which the batch
 * marks: `system`) goes through the HID tap too, where macOS acts on it: a
 * process never hands a key posted to it to the system, so Command-Space
 * posted to the terminal with the keyboard went into the terminal and
 * Spotlight never opened (YB-29). It reaches no window, so no window's scope
 * judges it; a password field's Secure Event Input still refuses it.
 * Every event carries Yam's stamp in `kCGEventSourceUserData`, so a person's
 * input can be told from Yam's (CA-D04).
 *
 * A person's hand wins (CC-16; CA-D04): with Input Monitoring, `watchPhysical`
 * adds a listen-only global monitor of AppKit's events (JXA passes a function
 * where a block is asked for, but cannot make the C function an event tap
 * calls back). An event without Yam's stamp is a person's: a batch stops at
 * the next check between its events, letting go of what it pressed, a batch
 * within 3 s of one is refused before anything is sent, and a button held
 * across calls is let go of. Only an event's kind is kept, never its key.
 *
 * The protocol is the X11 helper's: requests by id, `beat`, `e`, `p`, `r`,
 * `d` and `event` lines, a pressed note in `<state>/macos-pressed/<pid>.json`,
 * a record in `<state>/helpers/`, and the stop file read between events and
 * every 50 ms while a button is held across calls. `SIGUSR2` is ignored: a
 * script cannot take a signal, and every stop writes the file first.
 * `SIGTERM`, `SIGINT` and `SIGHUP` are read from a kqueue: told to end, the
 * helper lets go of what it holds and ends (W5-70).
 *
 * Run by absolute path, `/usr/bin/osascript`, with an environment of its own
 * (no `PATH`, `DYLD_*` or `OSA_LIBRARY_PATH` of the caller's) and `/` as its
 * directory (CC-15). Its one argument is its configuration, as JSON.
 */
export const MACOS_HELPER = String.raw`
'use strict';
ObjC.import('Foundation');
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
ObjC.import('ApplicationServices');
ObjC.import('stdlib'); // exit

function bind(name, signature) {
  try { ObjC.bindFunction(name, signature); return true; } catch (e) { return false; }
}
bind('CGEventKeyboardSetUnicodeString', ['void', ['void*', 'unsigned long', 'void*']]);
bind('CGEventSetIntegerValueField', ['void', ['void*', 'unsigned int', 'long long']]);
bind('CGEventGetIntegerValueField', ['long long', ['void*', 'unsigned int']]);
bind('CGEventSetFlags', ['void', ['void*', 'unsigned long long']]);
bind('CGEventSetType', ['void', ['void*', 'unsigned int']]);
bind('CGEventPost', ['void', ['unsigned int', 'void*']]);
bind('CGEventPostToPid', ['void', ['int', 'void*']]);
bind('CGEventCreateScrollWheelEvent2', ['void*', ['void*', 'unsigned int', 'unsigned int', 'int', 'int', 'int']]);
bind('CGEventSourceFlagsState', ['unsigned long long', ['int']]);
bind('CGEventSourceButtonState', ['bool', ['int', 'unsigned int']]);
bind('CGEventSourceKeyState', ['bool', ['int', 'unsigned short']]);
bind('CGPreflightPostEventAccess', ['bool', []]);
bind('CGPreflightScreenCaptureAccess', ['bool', []]);
bind('CGPreflightListenEventAccess', ['bool', []]);
bind('IsSecureEventInputEnabled', ['bool', []]);
bind('AXIsProcessTrusted', ['bool', []]);
bind('usleep', ['int', ['unsigned int']]);
bind('kill', ['int', ['int', 'int']]);
bind('signal', ['long', ['int', 'long']]);
bind('proc_pidinfo', ['int', ['int', 'int', 'unsigned long long', 'void*', 'int']]);
bind('proc_pidpath', ['int', ['int', 'void*', 'unsigned int']]);
bind('CC_SHA256_Init', ['int', ['void*']]);
bind('CC_SHA256_Update', ['int', ['void*', 'void*', 'unsigned int']]);
bind('CC_SHA256_Final', ['int', ['void*', 'void*']]);
var HAVE_RESPONSIBLE = bind('responsibility_get_pid_responsible_for_pid', ['int', ['int']]);
bind('CGGetActiveDisplayList', ['int', ['unsigned int', 'void*', 'void*']]);
bind('CGDisplayPixelsWide', ['unsigned long', ['unsigned int']]);
// The window server's id of an AX window (CA-D06): private, but what every window manager on macOS uses to tie the two.
var HAVE_AX_WINDOW_ID = bind('_AXUIElementGetWindow', ['int', ['void*', 'void*']]);
bind('CFArrayGetValueAtIndex', ['void*', ['void*', 'long']]);
bind('AXValueCreate', ['void*', ['unsigned int', 'void*']]);
bind('AXValueGetValue', ['bool', ['void*', 'unsigned int', 'void*']]);

$.signal(31, 1); // SIGUSR2: ignored. A stop writes the stop file first, and that is read.
// SIGPIPE: ignored. A helper whose broker was killed died writing to it, before it let go of what it held (W4-16).
$.signal(13, 1);

var CONFIG = {};
var OUT = $.NSFileHandle.fileHandleWithStandardOutput;
var OUT_GONE = [false];
// Nobody to tell is not a reason to stop: the owner's going is read from standard input, and what is held let go of then.
function say(object) {
  if (OUT_GONE[0]) return;
  try { OUT.writeData($(JSON.stringify(object) + '\n').dataUsingEncoding($.NSUTF8StringEncoding)); } catch (e) { OUT_GONE[0] = true; }
}
function now() { return Date.now() / 1000; }
function sleepMs(ms) { if (ms > 0) $.usleep(Math.round(ms * 1000)); }
var FM = $.NSFileManager.defaultManager;
var ME = Number($.NSProcessInfo.processInfo.processIdentifier);

// ── bytes ────────────────────────────────────────────────────────────────

var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function bytesOf(data) {
  var s = data.base64EncodedStringWithOptions(0).js, out = [], acc = 0, bits = 0;
  for (var i = 0; i < s.length; i++) {
    var v = B64.indexOf(s[i]);
    if (v < 0) continue;
    acc = ((acc << 6) | v) & 0xffffff; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
  }
  return out;
}
function u32(a, o) { return (a[o] | (a[o + 1] << 8) | (a[o + 2] << 16)) + a[o + 3] * 16777216; }
function hex(a) { return a.map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }

// ── told to end (W5-70) ──────────────────────────────────────────────────

// SIGTERM, SIGINT and SIGHUP: a script cannot take a signal, so one of them killed the helper outright, and a button it
// held for a drag stayed down in the window server. A kqueue records every signal sent to the process, even one that
// is ignored: the three are watched there and only then ignored, and the loop and every checkpoint read the queue, let
// go of what is held and end. Without the queue they keep their default, so the helper is never deaf to them.
bind('kqueue', ['int', []]);
bind('kevent', ['int', ['int', 'void*', 'int', 'void*', 'int', 'void*']]);
var ENDING = [15, 2, 1];
var ENDED = { kq: -1, come: false, zero: null, out: null };
function base64Of(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}
function watchEnding() {
  try {
    var kq = Number($.kqueue());
    if (!(kq >= 0)) return;
    // struct kevent: ident (8 bytes), filter EVFILT_SIGNAL (-6, 2), flags EV_ADD | EV_ENABLE (2), fflags (4), data (8), udata (8)
    var bytes = [];
    ENDING.forEach(function (signal) { bytes.push(signal, 0, 0, 0, 0, 0, 0, 0, 0xfa, 0xff, 5, 0); for (var z = 0; z < 20; z++) bytes.push(0); });
    var changes = $.NSData.alloc.initWithBase64EncodedStringOptions($(base64Of(bytes)), 0);
    var zero = $.NSMutableData.dataWithLength(32);
    if (Number($.kevent(kq, changes.bytes, ENDING.length, zero.mutableBytes, 0, zero.mutableBytes)) !== 0) return;
    ENDED.kq = kq; ENDED.zero = zero; ENDED.out = $.NSMutableData.dataWithLength(32 * ENDING.length);
    endingIgnored(true);
  } catch (e) { /* they keep their default */ }
}
// While a tool starts, the three are at their default, so it does not begin deaf to them.
function endingIgnored(ignored) {
  if (ENDED.kq < 0) return;
  ENDING.forEach(function (signal) { $.signal(signal, ignored ? 1 : 0); });
}
function ended() {
  if (ENDED.come || ENDED.kq < 0) return ENDED.come;
  if (Number($.kevent(ENDED.kq, ENDED.zero.mutableBytes, 0, ENDED.out.mutableBytes, ENDING.length, ENDED.zero.mutableBytes)) > 0) ENDED.come = true;
  return ENDED.come;
}
watchEnding();

// ── who a process is (design §10.2, W3A-10): the kernel's word, never a window's ──

function bsd(pid) {
  var buf = $.NSMutableData.dataWithLength(136);
  if ($.proc_pidinfo(pid, 3, 0, buf.mutableBytes, 136) !== 136) return null;
  var a = bytesOf(buf);
  if (u32(a, 12) !== pid) return null;
  var sec = u32(a, 120) + u32(a, 124) * 4294967296;
  var name = String.fromCharCode.apply(null, a.slice(64, 96));
  var comm = String.fromCharCode.apply(null, a.slice(48, 64));
  return { ppid: u32(a, 16), start: sec + '.' + ('000000' + u32(a, 128)).slice(-6), name: (name.split('\0')[0] || comm.split('\0')[0]) };
}
function pidPath(pid) {
  var buf = $.NSMutableData.dataWithLength(4096);
  var n = $.proc_pidpath(pid, buf.mutableBytes, 4096);
  if (n <= 0) return null;
  var text = $.NSString.alloc.initWithDataEncoding(buf.subdataWithRange($.NSMakeRange(0, n)), $.NSUTF8StringEncoding);
  return text.isNil() ? null : text.js;
}
var PRINTS = {};
var SPAN = 1048576;
function fingerprint(path) {
  // As executableFingerprint in @svatah/yam-surface: SHA-256 of a label, the size, the first and the last mebibyte.
  var attrs = FM.attributesOfItemAtPathError($(path), null);
  if (attrs.isNil()) return null;
  var size = Number(attrs.fileSize);
  var key = path + '|' + size + '|' + Number(attrs.fileModificationDate.timeIntervalSince1970);
  if (PRINTS[key] !== undefined) return PRINTS[key];
  var handle = $.NSFileHandle.fileHandleForReadingAtPath($(path));
  if (handle.isNil()) return null;
  var ctx = $.NSMutableData.dataWithLength(128);
  $.CC_SHA256_Init(ctx.mutableBytes);
  var label = $('yam-executable-v1\n' + size + '\n').dataUsingEncoding($.NSUTF8StringEncoding);
  $.CC_SHA256_Update(ctx.mutableBytes, label.bytes, Number(label.length));
  var head = handle.readDataOfLength(Math.min(SPAN, size));
  $.CC_SHA256_Update(ctx.mutableBytes, head.bytes, Number(head.length));
  if (size > SPAN) {
    var begin = Math.max(SPAN, size - SPAN);
    handle.seekToFileOffset(begin);
    var tail = handle.readDataOfLength(size - begin);
    $.CC_SHA256_Update(ctx.mutableBytes, tail.bytes, Number(tail.length));
  }
  handle.closeFile;
  var digest = $.NSMutableData.dataWithLength(32);
  $.CC_SHA256_Final(digest.mutableBytes, ctx.mutableBytes);
  var value = hex(bytesOf(digest)).slice(0, 32);
  if (Object.keys(PRINTS).length > 512) PRINTS = {};
  PRINTS[key] = value;
  return value;
}
// The application a process belongs to: the outermost bundle around its executable, and that bundle's identifier.
function bundleOf(path) {
  var at = path.indexOf('.app/');
  if (at < 0) return null;
  var bundle = $.NSBundle.bundleWithPath($(path.slice(0, at + 4)));
  if (bundle.isNil() || bundle.bundleIdentifier.isNil()) return null;
  return bundle.bundleIdentifier.js;
}
var IDENTITIES = {};
function identity(pid) {
  if (!(pid > 0)) return undefined;
  var facts = bsd(pid);
  if (facts === null) return { pid: pid };
  var key = pid + '@' + facts.start;
  if (IDENTITIES[key] !== undefined) return IDENTITIES[key];
  var one = { pid: pid, start: facts.start, name: facts.name };
  var path = pidPath(pid);
  if (path !== null) {
    one.executable = path;
    var print = fingerprint(path);
    if (print !== null) one.fingerprint = print;
    var bundle = bundleOf(path);
    if (bundle !== null) one.bundle = bundle;
  }
  var chain = [key], at = facts.ppid;
  while (at > 0 && chain.length < 64) {
    var up = bsd(at);
    if (up === null) break;
    chain.push(at + '@' + up.start);
    at = up.ppid;
  }
  one.ancestors = chain;
  if (Object.keys(IDENTITIES).length > 256) IDENTITIES = {};
  IDENTITIES[key] = one;
  return one;
}

// ── the guard (design §12.4): the same rules as scope.ts and the X11 helper ──

function namesOf(owner) {
  var out = [];
  if (owner.executable) out.push(owner.executable.slice(owner.executable.lastIndexOf('/') + 1).toLowerCase());
  if (owner.name) out.push(owner.name.toLowerCase());
  if (owner.bundle) out.push(owner.bundle.toLowerCase());
  return out;
}
function has(list, value) { return (list || []).indexOf(value) >= 0; }
function named(owner, matcher) {
  if (!matcher) return false;
  if (owner.executable && has(matcher.executables, owner.executable)) return true;
  return namesOf(owner).some(function (one) { return has(matcher.names, one); });
}
function matches(owner, matcher, sensitive) {
  if (!owner) return false;
  if (named(owner, matcher.except)) return false;
  if (has(matcher.pids, owner.pid) || named(owner, matcher)) return true;
  return !!matcher.all && !named(owner, sensitive);
}
function within(chain, roots) {
  return (roots || []).some(function (root) {
    return (chain || []).some(function (one) { return root.start === undefined ? one.indexOf(root.pid + '@') === 0 : one === root.pid + '@' + root.start; });
  });
}
function excluded(owner, rule) {
  if (!owner) return false;
  if (has(rule.pids, owner.pid)) return true;
  if (owner.executable && has(rule.executables, owner.executable)) return true;
  if (namesOf(owner).some(function (one) { return has(rule.names, one); })) return true;
  if (owner.fingerprint && has(rule.fingerprints, owner.fingerprint)) return true;
  return within(owner.ancestors, rule.trees) && !within(owner.ancestors, rule.treeExcept);
}
function covers(owner, matcher, rule, sensitive) {
  if (!owner) return 'unattributable';
  if (excluded(owner, rule)) return 'excluded';
  if (!matches(owner, matcher, sensitive)) return 'out-of-scope';
  return null;
}
var WHY = {
  'unattributable': ['UNATTRIBUTABLE', 'Yam cannot tell which application that window belongs to, so it sent nothing to it.'],
  'excluded': ['EXCLUDED', 'That window belongs to an application no agent may use.'],
  'out-of-scope': ['OUT_OF_SCOPE', 'That window belongs to an application you were not allowed to use.']
};
var HELD_FOR = {
  'unattributable': 'The keys held for that %s would go to the window that has the keyboard, and Yam cannot tell which application it belongs to. Nothing was sent.',
  'excluded': 'The keys held for that %s would go to the window that has the keyboard, which belongs to an application no agent may use. Nothing was sent.',
  'out-of-scope': 'The keys held for that %s would go to the window that has the keyboard, which belongs to an application you were not allowed to use. Nothing was sent.'
};
function Refused(code, reason, extra) { this.code = code; this.reason = reason; this.extra = extra || {}; }
function Abandon(code, reason, extra) { this.code = code; this.reason = reason; this.extra = extra || {}; }

// ── the window server's table, and Accessibility's word on a point ──────────

function cgList() {
  var ref = $.CGWindowListCopyWindowInfo(1 | 16, 0); // on screen only, without the desktop
  return ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [];
}
function boundsOf(w) {
  var b = w.kCGWindowBounds || {};
  var x = Math.floor(Number(b.X || 0)), y = Math.floor(Number(b.Y || 0));
  return { x: x, y: y, width: Math.ceil(Number(b.X || 0) + Number(b.Width || 0)) - x, height: Math.ceil(Number(b.Y || 0) + Number(b.Height || 0)) - y };
}
/*
 * Yam's own mark on the screen while an agent drives it (CA-D05): a window over
 * the whole display that asks to be kept out of captures (sharing state none).
 * Listed, it would be Yam's, masked, and black out the frame it is kept out
 * of. The Yam app this helper answers to, by pid, or another copy of that
 * same app, by its executable's fingerprint, inside a Yam app's bundle (W4-107:
 * with a second copy up, its mark was listed and a click under it refused
 * "excluded"): another program's window that asks the same, or a Yam app built
 * otherwise, is listed, and masked, as any other.
 */
var YAM_APP = /\/(?:Yam|Yam[-_ ]Test)\.app\//i;
var MARK_OWNER = { known: false, pid: null, fingerprint: null };
function markOwner() {
  if (!MARK_OWNER.known) {
    var them = responsible();
    var yams = them !== null && YAM_APP.test(them.executable || '');
    MARK_OWNER.pid = yams ? them.pid : null;
    MARK_OWNER.fingerprint = yams && typeof them.fingerprint === 'string' ? them.fingerprint : null;
    MARK_OWNER.known = true;
  }
  return MARK_OWNER;
}
// ── macOS's own mark that the screen is being captured (guest check, 2026-12-24) ──
//
// On macOS 27.2.1 every capture made the window server show its status indicator: two windows, 28 x 28 at (1256, 1) on
// a 1280-wide display, above the applications, owned by WindowServer, with new ids each capture ("delaying indicator
// removal" in its log). The table after a capture then never equalled the one before it, and every screenshot failed.
// Such a row is marked, and the comparisons around a capture leave marked rows out.
//
// The mark is narrow, because that comparison is what keeps a window that appears during a capture out of a picture:
//   - the owner is WindowServer by the kernel's word: its user id (_windowserver, 88, which no program a person starts
//     can run as) and its path under /System. bsd() cannot read another user's process, so identity() has only its pid;
//   - the window is above the applications (layer > 0);
//   - it is small, INDICATOR_EDGE points a side at most;
//   - it is at the top-right corner of a display.
// Anything else of WindowServer's (the menu bar, a window elsewhere), and the same window from any other owner, is an
// ordinary row and still counts as a change.
var WINDOW_SERVER = /^\/System\/Library\/PrivateFrameworks\/SkyLight\.framework\/(?:Versions\/[A-Z]\/)?Resources\/WindowServer$/;
var WINDOW_SERVER_UID = 88;
var INDICATOR_EDGE = 40;
// The short facts the kernel gives of any process, another user's too (PROC_PIDT_SHORTBSDINFO): here, whose it is.
function shortBsd(pid) {
  var buf = $.NSMutableData.dataWithLength(64);
  if ($.proc_pidinfo(pid, 13, 0, buf.mutableBytes, 64) !== 64) return null;
  var a = bytesOf(buf);
  if (u32(a, 0) !== pid) return null;
  return { uid: u32(a, 36) };
}
function isWindowServer(pid) {
  if (!(pid > 0)) return false;
  var facts = shortBsd(pid);
  if (facts === null || facts.uid !== WINDOW_SERVER_UID) return false;
  var path = pidPath(pid);
  return path !== null && WINDOW_SERVER.test(path);
}
function isCaptureIndicator(w, box, layer) {
  if (!(layer > 0) || box.width > INDICATOR_EDGE || box.height > INDICATOR_EDGE) return false;
  // Whose it is first: one question to the kernel settles most small windows above the applications (menu bar items).
  if (!isWindowServer(Number(w.kCGWindowOwnerPID))) return false;
  var all = displays();
  for (var i = 0; i < all.length; i++) {
    var m = all[i].bounds, right = m.x + m.width;
    if (box.y >= m.y && box.y + box.height <= m.y + INDICATOR_EDGE && box.x >= right - INDICATOR_EDGE && box.x < right) return true;
  }
  return false;
}
// A table without the marked rows: what is compared around a capture.
function steady(rows) { return rows.filter(function (row) { return row.captureIndicator !== true; }); }
function isYamsMark(w) {
  if (Number(w.kCGWindowSharingState) !== 0) return false;
  var mine = markOwner(), pid = Number(w.kCGWindowOwnerPID);
  if (mine.pid === null) return false;
  if (pid === mine.pid) return true;
  if (mine.fingerprint === null) return false;
  var them = identity(pid);
  return them !== undefined && them.fingerprint === mine.fingerprint && YAM_APP.test(them.executable || '');
}
function table(withTitles) {
  var rows = [];
  cgList().forEach(function (w) {
    var alpha = Number(w.kCGWindowAlpha === undefined ? 1 : w.kCGWindowAlpha);
    var box = boundsOf(w);
    if (alpha <= 0 || box.width <= 0 || box.height <= 0 || isYamsMark(w)) return;
    var layer = Number(w.kCGWindowLayer || 0);
    var row = { id: String(Number(w.kCGWindowNumber)), owner: identity(Number(w.kCGWindowOwnerPID)), bounds: box, overrideRedirect: layer !== 0, opaque: alpha >= 1, visible: true, layer: layer };
    if (isCaptureIndicator(w, box, layer)) row.captureIndicator = true;
    if (withTitles && w.kCGWindowName) row.title = String(w.kCGWindowName);
    rows.push(row);
  });
  // Bottom first, as every table is read (the mask, a frame's window at a point): the window server lists front first,
  // and read the other way round the lowest window took each pixel and point, Terminal's over the window in scope.
  return rows.reverse();
}
function contains(box, x, y) { return x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height; }
// The system-wide element Accessibility's hit test and focus are asked through. Its own name (YB-62): a second top-level
// var SYSTEM, the marker of a key sent to the system (YB-29), set it to null as the program started, so every hit test
// and every focus question asked Accessibility about null (-25201), and every click and key was refused UNATTRIBUTABLE.
var AX_SYSTEM = $.AXUIElementCreateSystemWide();
function axPid(element) {
  var pid = Ref();
  if ($.AXUIElementGetPid(element, pid) !== 0) return null;
  return Number(pid[0]);
}
function axString(element, attribute) {
  var value = Ref();
  try {
    if ($.AXUIElementCopyAttributeValue(element, $(attribute), value) !== 0 || !value[0]) return undefined;
    var unwrapped = ObjC.unwrap(ObjC.castRefToObject(value[0]));
    return typeof unwrapped === 'string' ? unwrapped : undefined;
  } catch (e) { return undefined; }
}
// An attribute that is itself an element (AXParent), or null.
function axElement(element, attribute) {
  var value = Ref();
  try {
    if ($.AXUIElementCopyAttributeValue(element, $(attribute), value) !== 0 || !value[0]) return null;
    return value[0];
  } catch (e) { return null; }
}
// An element's role and name as a point answers them (design §15), or null where it does not say what it is.
function axNamed(element) {
  var role = axString(element, 'AXRole') || axString(element, 'AXRoleDescription');
  if (!role) return null;
  var title = axString(element, 'AXTitle'), described = axString(element, 'AXDescription'), help = axString(element, 'AXHelp');
  var named = { role: role };
  if (title || described) named.name = title || described;
  if (help || (title && described)) named.description = help || described;
  return named;
}
// The roles a click or a press acts on (W4-71; CC-12): a button, a box to tick, a menu's item, a link, a field, a control.
var AX_ACTIONABLE = ['AXButton', 'AXCheckBox', 'AXRadioButton', 'AXPopUpButton', 'AXMenuButton', 'AXMenuItem', 'AXMenuBarItem', 'AXLink',
  'AXTextField', 'AXTextArea', 'AXSecureTextField', 'AXSearchField', 'AXComboBox', 'AXSlider', 'AXIncrementor', 'AXStepper',
  'AXDisclosureTriangle', 'AXTab', 'AXSwitch', 'AXToggle', 'AXColorWell', 'AXDateField'];
// The nearest element at or above one that a click or a press acts on, by its AXParent: a button's, from its label.
// Never past its window or its application, and never more than 12 steps up.
function axActionable(element) {
  for (var at = element, depth = 0; at && depth < 12; depth += 1, at = axElement(at, 'AXParent')) {
    var role = axString(at, 'AXRole');
    if (role === 'AXWindow' || role === 'AXApplication' || role === 'AXSheet') return null;
    if (role && AX_ACTIONABLE.indexOf(role) >= 0) return axNamed(at);
  }
  return null;
}
// What Accessibility says is at a point, asked through an element (the system-wide one, or an application's): the
// element and its process, or why it cannot say.
function axAtIn(root, x, y) {
  var element = Ref();
  var error;
  try { error = $.AXUIElementCopyElementAtPosition(root, x, y, element); } catch (e) { return { error: 'threw' }; }
  if (error !== 0) return { error: error };
  if (!element[0]) return { error: 'empty' };
  var pid = axPid(element[0]);
  if (pid === null) return { error: 'no-pid' };
  return { pid: pid, element: element[0] };
}
function axAt(x, y) { return axAtIn(AX_SYSTEM, x, y); }
// An application's own word on a point (YB-62): its element there, asked through its own Accessibility element.
// A variable, so a test's stand-in can answer for Accessibility.
var axAppAt = function (pid, x, y) { return axAtIn($.AXUIElementCreateApplication(pid), x, y); };
// Why the last point or keyboard could not be attributed: what Accessibility answered, for the refusal's details.
var AX_WHY = [null];
function axWhy() { return AX_WHY[0] === null ? {} : { details: { accessibility: AX_WHY[0] } }; }
// What is at a point (design §12.4): the process Accessibility answers, and its frontmost window there, if any.
// Accessibility answers by an order of the windows that can lag the window server's: a moment after a window came to the
// front, it named the application whose window was under it (the guest's bench: a click on a window in scope refused as
// Terminal's, now and then, on a case's first event). When an application's window lies above the one it names at the
// point, it is asked again, a few times; then its answer stands (a window may let a point through where it is clear).
var UNDER_TRIES = 5, UNDER_WAIT_MS = 30;
/*
 * What is at a point when the system-wide hit test cannot say (YB-62), by the
 * window server's own list: its frontmost on-screen window that holds the
 * point, not fully transparent and not Yam's mark. Its application is asked
 * through its own element. A window whose application names an element of
 * its own there has the point. An ordinary window (layer 0) has it anyway, as
 * the window server delivers a click to the frontmost ordinary window that
 * holds it, with no element known. A window above the ordinary ones (the menu
 * bar, a notification, an overlay) that its application cannot name there is
 * not looked through: Yam cannot tell whether it lets the point through
 * (§12.4), so the point is refused, with what Accessibility answered. So is a
 * point over no window (the desktop).
 */
function underByList(x, y, systemWide) {
  var list = cgList();
  for (var i = 0; i < list.length; i++) {
    var w = list[i];
    if (Number(w.kCGWindowAlpha === undefined ? 1 : w.kCGWindowAlpha) <= 0 || isYamsMark(w)) continue;
    var box = boundsOf(w);
    if (box.width <= 0 || box.height <= 0 || !contains(box, x, y)) continue;
    var pid = Number(w.kCGWindowOwnerPID), layer = Number(w.kCGWindowLayer || 0);
    var window = { id: String(Number(w.kCGWindowNumber)), bounds: box, layer: layer };
    var own = axAppAt(pid, x, y);
    if (own.pid === pid) return { pid: pid, element: own.element, window: window };
    if (layer === 0) return { pid: pid, element: null, window: window };
    AX_WHY[0] = { systemWide: systemWide, application: own.pid === undefined ? own.error : 'another-process' };
    return null;
  }
  AX_WHY[0] = { systemWide: systemWide };
  return null;
}
function under(x, y) {
  AX_WHY[0] = null;
  for (var tries = 1; ; tries++) {
    var hit = axAt(x, y);
    if (hit.pid === undefined) return underByList(x, y, hit.error);
    var list = cgList(), found = null, covered = false;
    for (var i = 0; i < list.length && found === null; i++) {
      var w = list[i];
      if (Number(w.kCGWindowAlpha === undefined ? 1 : w.kCGWindowAlpha) <= 0) continue;
      var box = boundsOf(w);
      if (!contains(box, x, y)) continue;
      if (Number(w.kCGWindowOwnerPID) === hit.pid) found = { id: String(Number(w.kCGWindowNumber)), bounds: box, layer: Number(w.kCGWindowLayer || 0) };
      else if (Number(w.kCGWindowLayer || 0) === 0) covered = true;
    }
    if (covered && tries < UNDER_TRIES) { sleepMs(UNDER_WAIT_MS); continue; }
    return { pid: hit.pid, element: hit.element, window: found };
  }
}
// Who has the keyboard: the system-wide focused element's process (a launcher's panel takes keys while the frontmost
// application stays the same). null: nothing has it; false: Accessibility cannot say.
// An attribute's element comes back typed as any CF value, which AXUIElementGetPid refuses until it is cast.
// Accessibility's focused element of an element (the system-wide one, or an application's): its error and its pid,
// or 'threw' and 'empty'. A variable, so a test's stand-in can answer for Accessibility.
var axFocused = function (element) {
  var out = Ref(), error, pid;
  try { error = $.AXUIElementCopyAttributeValue(element, $('AXFocusedUIElement'), out); } catch (e) { return { error: 'threw' }; }
  if (error !== 0) return { error: error };
  if (!out[0]) return { error: 'empty' };
  try { pid = axPid(ObjC.castRefToObject(out[0])); } catch (e) { return { error: 'threw' }; }
  return { error: 0, pid: pid };
};
var NO_FOCUS = [-25212, -25205]; // no value; no focused element
function focusPid() {
  AX_WHY[0] = null;
  var whole = axFocused(AX_SYSTEM);
  if (whole.error === 0 && typeof whole.pid === 'number') return whole.pid;
  // The system-wide element cannot always say: macOS 26 answers -25204 with an application frontmost, and a moment
  // after an application came forward it answered no value (the guest's bench7: a key refused as reaching no window,
  // with the oracle's window in front and key). Whatever it answers (YB-62), ask the application of the frontmost
  // ordinary window. Keys go to that process by pid, so they reach no other application whatever it answers, and a
  // panel of another process that has the keyboard (a launcher's) gets none. Only its "nothing has it" is believed.
  var said = whole.error === 0 ? 'no-pid' : whole.error;
  var list = cgList(), front = null;
  for (var i = 0; i < list.length && front === null; i++) {
    if (Number(list[i].kCGWindowLayer || 0) === 0 && Number(list[i].kCGWindowAlpha === undefined ? 1 : list[i].kCGWindowAlpha) > 0) front = Number(list[i].kCGWindowOwnerPID);
  }
  if (front === null) { AX_WHY[0] = { systemWide: said }; return null; }
  var app = axFocused($.AXUIElementCreateApplication(front));
  if (NO_FOCUS.indexOf(app.error) >= 0) { AX_WHY[0] = { systemWide: said, application: app.error }; return null; }
  return front;
}

// ── monitors ───────────────────────────────────────────────────────────────

function displays() {
  var ids = $.NSMutableData.dataWithLength(4 * 16), count = $.NSMutableData.dataWithLength(4);
  if ($.CGGetActiveDisplayList(16, ids.mutableBytes, count.mutableBytes) !== 0) return [];
  var n = u32(bytesOf(count), 0), all = bytesOf(ids), out = [];
  var main = Number($.CGMainDisplayID());
  for (var i = 0; i < n; i++) {
    var id = u32(all, i * 4);
    var b = $.CGDisplayBounds(id);
    var width = Number(b.size.width);
    var pixels = Number($.CGDisplayPixelsWide(id));
    var mode = $.CGDisplayCopyDisplayMode(id);
    var scale = width > 0 && mode ? Number($.CGDisplayModeGetPixelWidth(mode)) / width : 1;
    var row = { id: id === main ? 'primary' : String(id), cg: id, index: i + 1, name: id === main ? 'Main display' : 'Display ' + (i + 1),
      bounds: { x: Number(b.origin.x), y: Number(b.origin.y), width: width, height: Number(b.size.height) }, scaleFactor: scale > 0 ? scale : (pixels / width) || 1 };
    // The main display keeps its own CGDirectDisplayID beside "primary", as the others are named by theirs (W5-165).
    if (id === main) row.alias = String(id);
    out.push(row);
  }
  // The main display first: screencapture's -D1.
  out.sort(function (a, b) { return a.id === 'primary' ? -1 : b.id === 'primary' ? 1 : 0; });
  return out;
}
// The display a display name names (W5-165): "primary" the main one, else a display's id, or the main one's own id.
function displayCalled(name) { return displays().filter(function (d) { return d.id === name || d.alias === name; })[0]; }
function onDisplay(x, y) { return displays().some(function (d) { return contains(d.bounds, x, y); }); }

// ── keys (design §12.2): X keysym names to macOS virtual key codes, US ANSI ──

var KEYCODES = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23, '=': 24, '9': 25, '7': 26, '-': 27, '8': 28, '0': 29, ']': 30,
  o: 31, u: 32, '[': 33, i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44, n: 45, m: 46, '.': 47, '\x60': 50,
  Return: 36, Tab: 48, space: 49, BackSpace: 51, Escape: 53, Super_R: 54, Super_L: 55, Shift_L: 56, Caps_Lock: 57, Alt_L: 58,
  Control_L: 59, Shift_R: 60, Alt_R: 61, Control_R: 62, Meta_L: 58, Meta_R: 61, KP_Decimal: 65, KP_Multiply: 67, KP_Add: 69,
  Num_Lock: 71, KP_Divide: 75, KP_Enter: 76, KP_Subtract: 78, KP_Equal: 81, KP_0: 82, KP_1: 83, KP_2: 84, KP_3: 85,
  KP_4: 86, KP_5: 87, KP_6: 88, KP_7: 89, KP_8: 91, KP_9: 92, F5: 96, F6: 97, F7: 98, F3: 99, F8: 100, F9: 101, F11: 103,
  F13: 105, F16: 106, F14: 107, F10: 109, F12: 111, F15: 113, Insert: 114, Home: 115, Page_Up: 116, Delete: 117, F4: 118,
  End: 119, F2: 120, Page_Down: 121, F1: 122, Left: 123, Right: 124, Down: 125, Up: 126, F17: 64, F18: 79, F19: 80, F20: 90
};
var PUNCTUATION = { minus: '-', equal: '=', bracketleft: '[', bracketright: ']', backslash: '\\', semicolon: ';', apostrophe: "'", grave: '\x60', comma: ',', period: '.', slash: '/' };
var SHIFTED = { exclam: '1', at: '2', numbersign: '3', dollar: '4', percent: '5', asciicircum: '6', ampersand: '7', asterisk: '8', parenleft: '9', parenright: '0',
  underscore: '-', plus: '=', braceleft: '[', braceright: ']', bar: '\\', colon: ';', quotedbl: "'", less: ',', greater: '.', question: '/', asciitilde: '\x60' };
var SHIFTED_CHARS = { '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0', '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\', ':': ';', '"': "'", '<': ',', '>': '.', '?': '/', '~': '\x60' };
// The device-independent flag and the side's own bit, as a person's keyboard sets them.
var FLAG = { 56: 0x20002, 60: 0x20004, 59: 0x40001, 62: 0x42000, 58: 0x80020, 61: 0x80040, 55: 0x100008, 54: 0x100010 };
// What a key held is reported as, and the person told to let go of: a Mac's Command and Option by those names, not X11's Super and Alt (W4-45).
var MODIFIER_NAMES = { 56: 'Shift_L', 60: 'Shift_R', 59: 'Control_L', 62: 'Control_R', 58: 'Option_L', 61: 'Option_R', 55: 'Command_L', 54: 'Command_R' };
var ALL_MODIFIERS = 0x20000 | 0x40000 | 0x80000 | 0x100000;
var SHIFT_KC = 56, ESCAPE_KC = 53;

function plain(value) { return String(value).replace(/[^\x20-\x7e]/g, '?').slice(0, 40); }
function describeChar(ch) {
  var code = ch.codePointAt(0);
  var hexed = 'U+' + ('0000' + code.toString(16).toUpperCase()).slice(-4);
  return code >= 0x20 && code !== 0x7f ? '"' + ch + '" (' + hexed + ')' : hexed;
}
// The key codes a name presses, Shift first where the character needs it.
function keycodesFor(name) {
  if (KEYCODES[name] !== undefined && name.length > 1) return [KEYCODES[name]];
  if (PUNCTUATION[name] !== undefined) return [KEYCODES[PUNCTUATION[name]]];
  if (SHIFTED[name] !== undefined) return [SHIFT_KC, KEYCODES[SHIFTED[name]]];
  if (name.length === 1) {
    if (KEYCODES[name] !== undefined) return [KEYCODES[name]];
    var lower = name.toLowerCase();
    if (lower !== name && lower.length === 1 && KEYCODES[lower] !== undefined) return [SHIFT_KC, KEYCODES[lower]];
    if (SHIFTED_CHARS[name] !== undefined) return [SHIFT_KC, KEYCODES[SHIFTED_CHARS[name]]];
  }
  return null;
}
function pressNamed(names) {
  var codes = [];
  names.forEach(function (name) {
    var found = keycodesFor(name);
    if (found === null) throw new Refused('CANNOT_TYPE', 'This keyboard has no key for ' + (name.length === 1 ? describeChar(name) : plain(name)) + '. Nothing was sent.');
    found.forEach(function (kc) { if (codes.indexOf(kc) < 0) codes.push(kc); });
  });
  return codes;
}
function keyName(kc) {
  if (MODIFIER_NAMES[kc]) return MODIFIER_NAMES[kc];
  for (var name in KEYCODES) if (KEYCODES[name] === kc) return name;
  return 'key ' + kc;
}

// ── posting (every event stamped) ─────────────────────────────────────────

var STAMP = 0x59414d; // "YAM", in kCGEventSourceUserData (field 42)
var SOURCE = $.CGEventSourceCreate(1); // kCGEventSourceStateHIDSystemState
var PRESSED_KEYS = [], PRESSED_BUTTONS = [], DRAGS = [], LET_GO = [];
var LAST_BUTTON = [0];
var HOLD = { idle: null, since: null };
var LAST_REQUEST = [now()];
var CLICK_STATE = { button: 0, at: null, count: 0, time: 0 };
function myFlags() {
  var flags = 0;
  PRESSED_KEYS.forEach(function (kc) { if (FLAG[kc]) flags |= FLAG[kc]; });
  return flags;
}
function stamp(event) {
  $.CGEventSetIntegerValueField(event, 42, STAMP);
  return event;
}
// A key to the process that has the keyboard, or, with no pid (TO_SYSTEM), through the HID tap, where macOS acts on it
// first: the keys the computer keeps for itself (YB-29).
var TO_SYSTEM = null;
function postKey(pid, kc, down) {
  var event = stamp($.CGEventCreateKeyboardEvent(SOURCE, kc, down));
  var flags = myFlags();
  $.CGEventSetFlags(event, flags);
  if (pid === TO_SYSTEM) hidPost(event, flags); else $.CGEventPostToPid(pid, event);
}
function pressedNote() { return CONFIG.state ? CONFIG.state + '/macos-pressed/' + ME + '.json' : null; }
var MY_START = (bsd(ME) || {}).start;
function writePrivate(path, text) {
  var folder = path.slice(0, path.lastIndexOf('/'));
  FM.createDirectoryAtPathWithIntermediateDirectoriesAttributesError($(folder), true, $({ NSFilePosixPermissions: 448 }), null);
  var temporary = path + '.' + ME + '.tmp';
  if (!FM.createFileAtPathContentsAttributes($(temporary), $(text).dataUsingEncoding($.NSUTF8StringEncoding), $({ NSFilePosixPermissions: 384 }))) return false;
  FM.removeItemAtPathError($(path), null);
  return FM.moveItemAtPathToPathError($(temporary), $(path), null);
}
function notePressed() {
  var note = pressedNote();
  if (note === null) return;
  if (PRESSED_KEYS.length === 0 && PRESSED_BUTTONS.length === 0) { FM.removeItemAtPathError($(note), null); return; }
  writePrivate(note, JSON.stringify({ pid: ME, start: MY_START, keys: PRESSED_KEYS.slice().sort(), keyPids: KEY_PIDS, buttons: PRESSED_BUTTONS.slice().sort(),
    names: PRESSED_KEYS.map(keyName).concat(PRESSED_BUTTONS.map(function (b) { return 'button ' + b; })),
    drags: DRAGS.filter(function (one) { return PRESSED_BUTTONS.indexOf(one.button) >= 0; }).map(function (one) { return { button: one.button, origin: one.origin }; }) }));
}
// Each key down went to one process, and its release goes there too: a key up sent elsewhere leaves the key down where it went.
// One that went to the system (TO_SYSTEM) has none here, and is let go of through the HID tap, as releaseAll lets go of it.
var KEY_PIDS = {};
function fakeKey(pid, kc, down) {
  if (down) {
    say({ p: 'k' + kc, n: keyName(kc) });
    PRESSED_KEYS.push(kc);
    if (pid !== TO_SYSTEM) KEY_PIDS[kc] = pid; else delete KEY_PIDS[kc];
    notePressed();
    postKey(pid, kc, true);
    return;
  }
  var to = KEY_PIDS[kc] !== undefined ? KEY_PIDS[kc] : pid;
  var at = PRESSED_KEYS.indexOf(kc);
  if (at >= 0) PRESSED_KEYS.splice(at, 1);
  postKey(to, kc, false);
  if (at >= 0) {
    if (PRESSED_KEYS.indexOf(kc) < 0) { delete KEY_PIDS[kc]; say({ r: 'k' + kc }); }
    notePressed();
  }
  settleFlags();
}
var BUTTON_TYPES = { 1: [1, 2, 6, 0], 2: [25, 26, 27, 2], 3: [3, 4, 7, 1] }; // down, up, dragged, CGMouseButton
/*
 * The window server applies an event posted at a point a few milliseconds
 * after it is posted, and every mouse event moves the pointer to its point. A
 * read of the pointer's place just after the helper's own move gave the place
 * before it: a batch's press after a move went down where the pointer had
 * been, was judged there, and said "succeeded" (W4-88). So the read after the
 * helper's own event at a point waits, bounded, until the window server
 * reports that point, and takes what it reports: a person's hand that moved
 * the pointer meanwhile put it where it is, and that is where the guard judges.
 */
var POSTED_AT = [null], POINTER_TRIES = 20, POINTER_WAIT_MS = 5;
function postAt(event, x, y) {
  hidPost(event, myFlags());
  POSTED_AT[0] = [Math.round(x), Math.round(y)];
}
function pointerNow() {
  var want = POSTED_AT[0];
  POSTED_AT[0] = null;
  for (var tries = 0; ; tries++) {
    var p = $.CGEventGetLocation($.CGEventCreate(null));
    var at = [Math.round(Number(p.x)), Math.round(Number(p.y))];
    if (want === null || (at[0] === want[0] && at[1] === want[1]) || tries >= POINTER_TRIES) return at;
    sleepMs(POINTER_WAIT_MS);
  }
}
function mouseEvent(type, x, y, button) {
  var event = stamp($.CGEventCreateMouseEvent(SOURCE, type, $.CGPointMake(x, y), button));
  $.CGEventSetFlags(event, myFlags());
  return event;
}
/*
 * What macOS keeps as the modifiers held (CGEventSourceFlagsState, which the
 * helper reads to tell a person's held key) follows the events posted at the
 * HID tap, and nothing posted to a process: a click with Control set it, and
 * the key's release, posted to the application, left it set until the next
 * HID event — so Control stayed held for the person after an agent's
 * Control-click (wave 4, the guest's keyprobe). Every HID-tap post goes
 * through hidPost, which keeps the modifiers it carried; settleFlags posts a
 * bare flags-changed event with what is held now when that is less. Neither
 * a null event nor anything posted to a process settles it.
 */
var MODIFIER_MASK = 0x1e0000; // Shift, Control, Option, Command: not Caps Lock
var HID_FLAGS = [0];
function hidPost(event, flags) {
  HID_FLAGS[0] = flags & MODIFIER_MASK;
  $.CGEventPost(0, event); // kCGHIDEventTap
}
function settleFlags() {
  var want = myFlags();
  if ((HID_FLAGS[0] & ~want & MODIFIER_MASK) === 0) return;
  var event = stamp($.CGEventCreate(SOURCE));
  $.CGEventSetType(event, 12); // kCGEventFlagsChanged, with no key's code
  $.CGEventSetFlags(event, want);
  hidPost(event, want);
}
function fakeButton(button, down, x, y) {
  LAST_BUTTON[0] = now();
  var types = BUTTON_TYPES[button];
  if (down) {
    say({ p: 'b' + button, n: 'button ' + button });
    if (LET_GO_AT_START.indexOf(button) >= 0) LET_GO_AT_START.splice(LET_GO_AT_START.indexOf(button), 1); // pressed again here: its up is this helper's own (W4-49)
    PRESSED_BUTTONS.push(button);
    notePressed();
  }
  // Clicks in quick succession at one point count up, as a person's do: the application reads the count from the event.
  var t = now();
  if (down) {
    if (CLICK_STATE.button === button && CLICK_STATE.at !== null && CLICK_STATE.at[0] === x && CLICK_STATE.at[1] === y && t - CLICK_STATE.time < 0.5) CLICK_STATE.count += 1;
    else CLICK_STATE.count = 1;
    CLICK_STATE.button = button; CLICK_STATE.at = [x, y]; CLICK_STATE.time = t;
  }
  var event = mouseEvent(down ? types[0] : types[1], x, y, types[3]);
  $.CGEventSetIntegerValueField(event, 1, CLICK_STATE.count || 1); // kCGMouseEventClickState
  postAt(event, x, y);
  if (!down) {
    DRAGS = DRAGS.filter(function (one) { return one.button !== button; });
    var at = PRESSED_BUTTONS.indexOf(button);
    if (at >= 0) {
      PRESSED_BUTTONS.splice(at, 1);
      if (PRESSED_BUTTONS.indexOf(button) < 0) say({ r: 'b' + button });
      notePressed();
    }
  }
}
function moveTo(x, y) {
  DRAGS.forEach(function (one) { if (one.origin[0] !== x || one.origin[1] !== y) one.moved = true; });
  // With a button down, a move is that button's drag, as the application expects it.
  var held = PRESSED_BUTTONS.length > 0 ? BUTTON_TYPES[PRESSED_BUTTONS[0]] : null;
  postAt(mouseEvent(held === null ? 5 : held[2], x, y, held === null ? 0 : held[3]), x, y);
}
function scrollAt(direction) {
  var dy = direction === 'up' ? 1 : direction === 'down' ? -1 : 0;
  var dx = direction === 'left' ? 1 : direction === 'right' ? -1 : 0;
  var event = $.CGEventCreateScrollWheelEvent2(SOURCE, 1, 2, dy, dx, 0); // a line per notch
  stamp(event);
  $.CGEventSetFlags(event, myFlags());
  hidPost(event, myFlags());
}
function releaseAll(keep) {
  keep = keep || [];
  var keys = PRESSED_KEYS.slice();
  var buttons = PRESSED_BUTTONS.filter(function (b) { return keep.indexOf(b) < 0; });
  var letGo = LET_GO.filter(function (b) { return buttons.indexOf(b) < 0; });
  LET_GO = [];
  var at = pointerNow();
  buttons.slice().reverse().forEach(function (b) { postAt(mouseEvent(BUTTON_TYPES[b][1], at[0], at[1], BUTTON_TYPES[b][3]), at[0], at[1]); });
  keys.slice().reverse().forEach(function (kc) {
    var event = stamp($.CGEventCreateKeyboardEvent(SOURCE, kc, false));
    $.CGEventSetFlags(event, 0);
    if (KEY_PIDS[kc] !== undefined) $.CGEventPostToPid(KEY_PIDS[kc], event); else hidPost(event, 0);
  });
  PRESSED_KEYS = [];
  KEY_PIDS = {};
  settleFlags();
  PRESSED_BUTTONS = PRESSED_BUTTONS.filter(function (b) { return keep.indexOf(b) >= 0; });
  DRAGS = DRAGS.filter(function (one) { return keep.indexOf(one.button) >= 0; });
  if (PRESSED_BUTTONS.length === 0) HOLD.idle = null;
  notePressed();
  if ((keys.length || buttons.length) && keep.length === 0) say({ r: '*' });
  else {
    keys.forEach(function (kc) { say({ r: 'k' + kc }); });
    buttons.forEach(function (b) { say({ r: 'b' + b }); });
  }
  return { keys: keys.map(String), buttons: letGo.concat(buttons).map(String) };
}

// ── the stop (design §8) ─────────────────────────────────────────────────

var STOP = { why: null };
// Whether the batch running, or the last one, is the person's, as the broker says with it (design §8: a stop stops
// agents, never the person; W3B-84). The stop file then does not refuse it; a signal still stops what runs as it lands.
var BATCH_PERSON = [false];
function stopPath() { return CONFIG.state ? CONFIG.state + '/access/stop.json' : null; }
function stoppedByFile() {
  if (BATCH_PERSON[0]) return false;
  var path = stopPath();
  if (path === null) return false;
  var attrs = FM.attributesOfItemAtPathError($(path), null);
  if (attrs.isNil()) return false;
  if (attrs.fileType.js !== 'NSFileTypeRegular') return true;
  var data = $.NSData.dataWithContentsOfFile($(path));
  if (data.isNil()) return true;
  var state;
  try { state = JSON.parse($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js); } catch (e) { return true; }
  if (!state || state.schemaVersion !== 1) return true;
  if (state.global) return true;
  return (state.agents || []).some(function (one) { return (CONFIG.principals || [CONFIG.principal]).indexOf(one) >= 0; });
}

// ── a person's hand (CC-16; CA-D04) ───────────────────────────────────────

// AppKit's event types the monitor asks for: a key or a modifier, a button going down, the pointer moving (a drag
// too), the wheel. What is pressed is never kept, only which of the four kinds it was.
var PHYSICAL_KINDS = { 10: 'key', 12: 'key', 1: 'button', 3: 'button', 25: 'button', 5: 'motion', 6: 'motion', 7: 'motion', 27: 'motion', 22: 'scroll' };
var PHYSICAL_MASK = Object.keys(PHYSICAL_KINDS).reduce(function (mask, type) { return mask + Math.pow(2, Number(type)); }, 0);
var PHYSICAL_GRACE_S = 3, PHYSICAL_SAY_S = 0.1;
var PERSON_WHY = "Someone is using this computer's keyboard or mouse, so Yam stopped. Nothing more was sent; try again when they have stopped for 3 seconds.";
var PHYSICAL = { watching: false, monitor: null, app: null, last: null, said: null };
var BATCH = { since: null };
var TEST_PHYSICAL = [null];
/*
 * The program macOS holds to Input Monitoring, named as the readiness row
 * names it (macos.ts, holderNamed): by the application folder its executable
 * runs from, so Xcode's Simulator is Simulator, not Xcode (W4-137), or by the
 * name macOS gives it. Null where macOS names none (W4-136).
 */
function holderName() {
  var one = responsible();
  if (one === null) return null;
  var app = one.executable ? /^(.*?\.app)\/Contents\/MacOS\//.exec(one.executable) : null;
  return app ? app[1].split('/').pop().replace(/\.app$/, '') : (one.name || null);
}
/*
 * Where macOS routed Yam's own press (W4-102). The design's residual on macOS
 * is a window that moves under the pointer between the check made just before
 * each post and the window server's routing: in the guest 1 of 100 clicks
 * reached an ungranted window jumping every 28 ms, and Yam said "succeeded".
 * The monitor sees Yam's stamped press as the window server delivered it, and
 * field 92 (kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent) names
 * the window it went to. Without Input Monitoring there is no monitor: the
 * residual stays as the design states it.
 */
var ROUTED = [];
var ROUTED_FIELD = 92;
var PRESS_TYPES = { 1: true, 3: true, 25: true };
// The window a press posted after BEFORE was routed to, where it is not CHECKED; null where it was, or where nothing says.
function routedElsewhere(checked, before) {
  if (!PHYSICAL.watching || checked === null || checked === undefined) return null;
  for (var waited = 0; ROUTED.length <= before && waited < 60; waited += 5) {
    drainEvents();
    if (ROUTED.length <= before) sleepMs(5);
  }
  for (var i = before; i < ROUTED.length; i++) {
    if (ROUTED[i] > 0 && String(ROUTED[i]) !== String(checked)) return ROUTED[i];
  }
  return null;
}
// Yam's own events carry its stamp in kCGEventSourceUserData; a person's do not.
function stampOf(event) {
  return Number($.CGEventGetIntegerValueField(event.CGEvent, 42));
}
// What the monitor saw. A stamp that cannot be read counts as a person's: the person's hand wins.
function sensed(event) {
  try {
    var kind = PHYSICAL_KINDS[Number(event.type)];
    if (kind === undefined) return;
    var stamped = false;
    try { stamped = stampOf(event) === STAMP; } catch (e) { stamped = false; }
    if (!stamped) physical(kind);
    else if (PRESS_TYPES[Number(event.type)]) ROUTED.push(Number($.CGEventGetIntegerValueField(event.CGEvent, ROUTED_FIELD)));
  } catch (e) {
    // A monitor's handler that throws would end the helper: an event it cannot read is let pass.
  }
}
function physical(kind) {
  var t = now();
  PHYSICAL.last = t;
  if (PHYSICAL.said === null || t - PHYSICAL.said >= PHYSICAL_SAY_S) {
    PHYSICAL.said = t;
    say({ event: 'physical', kind: kind, at: Math.round(t * 1000) });
  }
}
// A person's hand since the running batch began, or within the grace period: the batch goes no further.
function personHere() {
  if (PHYSICAL.last === null) return false;
  return now() - PHYSICAL.last < PHYSICAL_GRACE_S || (BATCH.since !== null && PHYSICAL.last >= BATCH.since);
}
function watchPhysical() {
  if (PHYSICAL.watching) return { ok: true, watching: true };
  var holder = holderName();
  // The preflight only: asking for the permission would put macOS's prompt in front of the person.
  if (!$.CGPreflightListenEventAccess()) {
    /*
     * Where macOS names no holder, the program running Yam, and which programs
     * to turn on: "Turn on a program macOS did not name" could not be followed
     * (W4-136).
     */
    if (holder === null) return { ok: true, watching: false, reason: 'The program running Yam does not have Input Monitoring. Turn on Yam, or the terminal or app you started it from, in System Settings \u2192 Privacy & Security \u2192 Input Monitoring.' };
    return { ok: true, watching: false, reason: holder + ' does not have Input Monitoring. Turn on ' + holder + ' in System Settings \u2192 Privacy & Security \u2192 Input Monitoring.' };
  }
  // A monitor's events come through the application's event queue, which pump() drains: an application of no Dock
  // icon and no menu bar, with no windows, so the monitor sees every event the window server delivers.
  PHYSICAL.app = $.NSApplication.sharedApplication;
  PHYSICAL.app.setActivationPolicy(2); // NSApplicationActivationPolicyProhibited
  PHYSICAL.app.finishLaunching;
  var monitor = $.NSEvent.addGlobalMonitorForEventsMatchingMaskHandler(PHYSICAL_MASK, function (event) { sensed(event); });
  if (!monitor || monitor.isNil()) {
    return { ok: true, watching: false, reason: 'macOS did not let ' + (holder === null ? 'the program running Yam' : holder) + ' watch the keyboard and mouse.' };
  }
  PHYSICAL.monitor = monitor;
  PHYSICAL.watching = true;
  return { ok: true, watching: true };
}
// The stand-in for a person's hand in tests, answered only with YAM_TEST_PHYSICAL=1 in the helper's environment:
// one event as the monitor would see it without Yam's stamp. It injects nothing, and reaches no other program.
function testPhysical() {
  if (TEST_PHYSICAL[0] === null) {
    var value = $.NSProcessInfo.processInfo.environment.objectForKey('YAM_TEST_PHYSICAL');
    TEST_PHYSICAL[0] = !value.isNil() && value.js === '1';
  }
  return TEST_PHYSICAL[0];
}
function drainEvents() {
  for (var n = 0; n < 64; n++) {
    var event = PHYSICAL.app.nextEventMatchingMaskUntilDateInModeDequeue(PHYSICAL_ANY, $.NSDate.distantPast, $.NSDefaultRunLoopMode, true);
    if (!event || event.isNil()) return;
    PHYSICAL.app.sendEvent(event);
  }
}
var PHYSICAL_ANY = Number.MAX_SAFE_INTEGER; // every event type there is: NSEventMaskAny is past what a number carries exactly

// ── standard input, read between events, with the run loop ──────────────────

var INPUT = { buffer: '', closed: false, queue: [] };
var CONTROL = { cancel: false };
var CANCELLED = {};
var RUNNING = [null];
function heard(line) {
  var request;
  try { request = JSON.parse(line); } catch (e) { say({ ok: false, error: 'not-json', message: 'That line is not JSON.' }); return; }
  if (!request || typeof request !== 'object') { say({ ok: false, error: 'not-a-request', message: 'A request is a JSON object.' }); return; }
  if (request.op === 'touch') {
    LAST_REQUEST[0] = now(); // the holder's call: what the held button's idle bound counts (CA-K11, W4-06)
    say({ id: request.id, ok: true });
  } else if (request.op === 'cancel') {
    if (typeof request.run === 'number') CANCELLED[request.run] = true; else CONTROL.cancel = true;
    say({ id: request.id, ok: true });
  } else if (request.op === 'release') {
    letGoOfDrag(true);
    say({ id: request.id, ok: true, released: releaseAll() });
  } else if (request.op === 'physicalForTest' && testPhysical()) {
    // Answered at once, as a person's hand comes between the events of a running batch. It injects nothing.
    physical(PHYSICAL_KINDS[{ key: 10, button: 1, motion: 5, scroll: 22 }[request.kind]] || 'key');
    say({ id: request.id, ok: true });
  } else {
    INPUT.queue.push(request);
  }
}
ObjC.registerSubclass({
  name: 'YamHelperReader',
  methods: {
    'read:': {
      types: ['void', ['id']],
      implementation: function (note) {
        var data = note.userInfo.objectForKey($.NSFileHandleNotificationDataItem);
        if (Number(data.length) === 0) { INPUT.closed = true; return; }
        INPUT.buffer += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
        var lines = INPUT.buffer.split('\n');
        INPUT.buffer = lines.pop();
        lines.forEach(function (line) { if (line.trim()) heard(line); });
        note.object.readInBackgroundAndNotify;
      }
    }
  }
});
// Kept for the helper's life: the notification centre holds its observer weakly, so a reader only a local held
// would be collected, and with it every request after.
var READER = null, STDIN = null;
function listen() {
  READER = $.YamHelperReader.alloc.init;
  STDIN = $.NSFileHandle.fileHandleWithStandardInput;
  $.NSNotificationCenter.defaultCenter.addObserverSelectorNameObject(READER, 'read:', $.NSFileHandleReadCompletionNotification, STDIN);
  STDIN.readInBackgroundAndNotify;
}
function pump(seconds) {
  $.NSRunLoop.currentRunLoop.runModeBeforeDate($.NSDefaultRunLoopMode, $.NSDate.dateWithTimeIntervalSinceNow(seconds));
  if (PHYSICAL.app !== null) drainEvents();
}
var LAST_BEAT = [0];
function beat() {
  var t = now();
  if (t - LAST_BEAT[0] >= 0.25) { LAST_BEAT[0] = t; say({ beat: t }); }
}
function checkpoint() {
  pump(0);
  beat();
  if (INPUT.closed) throw new Abandon('DRIVER_FAILED', 'Its owner went away. Everything it held was released.');
  if (ended()) throw new Abandon('DRIVER_FAILED', 'It was told to end. Everything it held was released.');
  if (STOP.why !== null || stoppedByFile()) {
    STOP.why = STOP.why || 'file';
    throw new Abandon('ACCESS_STOPPED', 'Agents were stopped by a person. Nothing more was sent.');
  }
  if (CONTROL.cancel || (RUNNING[0] !== null && CANCELLED[RUNNING[0]])) throw new Abandon('CANCELLED', 'Cancelled. Nothing more was sent.');
  if (BATCH.since !== null && personHere()) throw new Refused('CONTROL_BUSY', PERSON_WHY);
}
function pause(ms) {
  var until = now() + ms / 1000;
  for (;;) {
    checkpoint();
    var left = until - now();
    if (left <= 0) return;
    sleepMs(Math.min(10, left * 1000));
  }
}

// ── the checks, next to the injection ─────────────────────────────────────

// How much of a text went before a refusal: one character is said as one (W4-140).
function typedFirst(typed) {
  return 'Typed ' + typed + (typed === 1 ? ' character' : ' characters') + ' first.';
}
function judge(owner, matcher, rule, sensitive, typed, carrying) {
  var why = covers(owner, matcher, rule, sensitive);
  if (why === null) return;
  if (carrying) throw new Refused(WHY[why][0], HELD_FOR[why].replace('%s', carrying));
  var extra = typed === undefined ? {} : { typed: typed };
  // With nothing typed yet, nothing is said of characters typed (W4-121).
  throw new Refused(WHY[why][0], typed ? WHY[why][1] + ' ' + typedFirst(typed) : WHY[why][1], extra);
}
function secureInput(typed, carrying) {
  if (!$.IsSecureEventInputEnabled()) return;
  var extra = typed === undefined ? {} : { typed: typed };
  var reason = carrying
    ? 'A password field has asked macOS to keep every key from other programs (Secure Event Input), so Yam pressed nothing for that ' + carrying + '. Nothing was sent.'
    : typed ? 'A password field has asked macOS to keep every key from other programs (Secure Event Input), so Yam typed no more. ' + typedFirst(typed)
      : 'A password field has asked macOS to keep every key from other programs (Secure Event Input), so Yam typed nothing.';
  throw new Refused('SECURE_INPUT', reason, extra);
}
function checkPointer(x, y, guard, expect) {
  var hit = under(x, y);
  if (hit === null) throw new Refused('UNATTRIBUTABLE', 'Yam cannot tell which window is at that point, so it sent nothing there.', axWhy());
  var owner = identity(hit.pid);
  if (expect) {
    var differs;
    if (expect.window !== undefined) differs = (hit.window === null ? 'root' : hit.window.id) !== expect.window;
    else {
      var was = expect.owner;
      differs = !was || was.pid !== owner.pid || (was.start !== undefined && was.start !== owner.start);
    }
    if (differs) throw new Refused('STALE_REFERENCE', 'Something else is at that point than in the screenshot. Take a new screenshot and point into it. Nothing was sent.', { next: { kind: 'screenshot' }, details: { kind: 'frame' } });
  }
  judge(owner, guard.pointer || {}, guard.excluded || {}, guard.sensitive);
  return hit;
}
function checkKeys(guard, typed, carrying) {
  secureInput(typed, carrying);
  var pid = focusPid();
  var extra = axWhy();
  if (typed !== undefined) extra.typed = typed;
  if (pid === null || pid === false) {
    if (carrying) {
      throw new Refused(pid === null ? 'OUT_OF_SCOPE' : 'UNATTRIBUTABLE', pid === null
        ? 'No application window has the keyboard, so the keys held for that ' + carrying + ' would reach none Yam can check. Nothing was sent.'
        : 'Yam cannot tell which window has the keyboard, so it pressed nothing for that ' + carrying + '. Nothing was sent.', axWhy());
    }
    var reason = pid === null ? 'No application window has the keyboard.' : 'Yam cannot tell which window has the keyboard.';
    if (typed) reason += ' ' + typedFirst(typed);
    throw new Refused(pid === null ? 'OUT_OF_SCOPE' : 'UNATTRIBUTABLE', reason, extra);
  }
  judge(identity(pid), guard.keyboard || {}, guard.excluded || {}, guard.sensitive, typed, carrying);
  return pid;
}
// Before a key the computer keeps for itself (YB-29): it goes to the system (TO_SYSTEM), not to the process with the
// keyboard, so that process's scope does not judge it; while a password field keeps every key, none is sent.
function systemKeys(guard) {
  secureInput();
  return TO_SYSTEM;
}
// Where a chord goes: the system for one the batch marks as the computer's own, else the process with the keyboard.
function keysTo(guard, system) {
  return system === true ? systemKeys(guard) : checkKeys(guard);
}
// A modifier a person (or another program) holds changes what a key does.
function heldByOthers() {
  return Number($.CGEventSourceFlagsState(1)) & ALL_MODIFIERS;
}

// ── running a batch ────────────────────────────────────────────────────────

var BUTTONS = { left: 1, middle: 2, right: 3 };
var NAMES = { 1: 'left', 2: 'middle', 3: 'right' };
var MAX_EVENTS = 100, MAX_HOLD_MS = 10000;
function pointOrCurrent(p) {
  if (p === undefined || p === null) { var at = pointerNow(); return [at[0], at[1], false]; }
  if (typeof p.x !== 'number' || typeof p.y !== 'number' || !onDisplay(p.x, p.y)) throw new Refused('OFF_DISPLAY', '(' + p.x + ', ' + p.y + ') is not on the display. Nothing was sent.');
  return [p.x, p.y, true];
}
function dragBegan(button, x, y, guard, moved) {
  if (!DRAGS.some(function (one) { return one.button === button; })) {
    DRAGS.push({ button: button, origin: [x, y], moved: !!moved, guard: guard });
    say({ d: 'b' + button, o: [x, y] });
  }
}
// A drag stopped or refused after its button went down drops nothing (design §12.1): back to where the button went
// down, Escape where the keys would reach an application in scope, and the release there; a press that never moved is
// let go of where it is. With more than one button down, each at its own origin, in the order it went down.
function letGoOfDrag(escape) {
  var drags = DRAGS.filter(function (one) { return PRESSED_BUTTONS.indexOf(one.button) >= 0; });
  DRAGS = [];
  var escaped = false;
  drags.forEach(function (held) {
    var here = pointerNow();
    if (!held.moved && here[0] === held.origin[0] && here[1] === held.origin[1]) {
      fakeButton(held.button, false, here[0], here[1]);
      LET_GO.push(held.button);
      return;
    }
    postAt(mouseEvent(BUTTON_TYPES[held.button][2], held.origin[0], held.origin[1], BUTTON_TYPES[held.button][3]), held.origin[0], held.origin[1]);
    sleepMs(15);
    if (escape && !escaped) {
      escaped = true;
      try {
        var pid = checkKeys(held.guard);
        fakeKey(pid, ESCAPE_KC, true);
        fakeKey(pid, ESCAPE_KC, false);
      } catch (e) {
        if (!(e instanceof Refused)) throw e; // out of scope or unknown: no Escape, only the release at the origin
      }
    }
    fakeButton(held.button, false, held.origin[0], held.origin[1]);
    LET_GO.push(held.button);
  });
}
function holdModifiers(codes, guard, carrying) {
  if (codes.length === 0) return null;
  var pid = checkKeys(guard, undefined, carrying);
  codes.forEach(function (kc) { fakeKey(pid, kc, true); });
  return pid;
}
function letGoOfModifiers(codes) {
  codes.slice().reverse().forEach(function (kc) { if (PRESSED_KEYS.indexOf(kc) >= 0) fakeKey(null, kc, false); });
}
// A click; where macOS routed one of its presses to another window than the one checked, which (W4-102).
function click(button, count, x, y, guard, expect) {
  var elsewhere = null;
  for (var n = 0; n < count; n++) {
    if (n > 0) pause(30);
    var hit = checkPointer(x, y, guard, n === 0 ? expect : null);
    var checked = hit && hit.window ? hit.window.id : null;
    var before = ROUTED.length;
    fakeButton(button, true, x, y);
    sleepMs(8);
    fakeButton(button, false, x, y);
    if (elsewhere === null) {
      var to = routedElsewhere(checked, before);
      if (to !== null) elsewhere = { checked: checked, window: to };
    }
  }
  return elsewhere;
}
var ROUTED_WHY = 'The click reached another window than the one Yam checked: a window moved under the pointer as it was sent. Take a new screenshot before going on.';
function graphemes(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), function (one) { return one.segment; });
  }
  var s = $(text), out = [], i = 0, n = Number(s.length);
  while (i < n) {
    var range = s.rangeOfComposedCharacterSequenceAtIndex(i);
    out.push(s.substringWithRange(range).js);
    i = Number(range.location) + Number(range.length);
  }
  return out;
}
function postText(pid, piece) {
  var units = $(piece).dataUsingEncoding($.NSUTF16LittleEndianStringEncoding);
  var length = Number(units.length) / 2;
  [true, false].forEach(function (down) {
    var event = stamp($.CGEventCreateKeyboardEvent(SOURCE, 0, down));
    $.CGEventSetFlags(event, 0);
    $.CGEventKeyboardSetUnicodeString(event, length, units.bytes);
    $.CGEventPostToPid(pid, event);
  });
}
function typeText(text, guard, delayMs) {
  var pieces = graphemes(text);
  if (heldByOthers()) throw new Refused('KEY_HELD', 'Someone is holding a modifier key, which would change what is typed. Nothing was typed.', { typed: 0, details: { held: 'others' } });
  if (PRESSED_KEYS.some(function (kc) { return FLAG[kc] !== undefined; })) throw new Refused('KEY_HELD', 'A modifier key this agent pressed is still down, which would change what is typed. Nothing was typed.', { typed: 0 });
  var typed = 0;
  // A refusal at a check, or in the wait between characters (most of a slow batch), says how much was typed first.
  // So does a stop or a cancellation read there (YB-34): the agent is told how much of the text went, not only that
  // nothing more did, and the broker words it with the text's length.
  try {
    for (var n = 0; n < pieces.length; n++) {
      checkpoint();
      var pid = checkKeys(guard, typed);
      postText(pid, pieces[n]);
      typed += Array.from(pieces[n]).length;
      if (delayMs) pause(delayMs);
    }
  } catch (e) {
    if ((e instanceof Refused || e instanceof Abandon) && e.extra.typed === undefined) e.extra.typed = typed;
    throw e;
  }
  return typed;
}
function drag(event, guard) {
  var from = pointOrCurrent(event.from), to = pointOrCurrent(event.to);
  var mods = event.modifiers && event.modifiers.length ? pressNamed(event.modifiers) : [];
  checkPointer(from[0], from[1], guard, event.expect);
  if (mods.length) checkKeys(guard, undefined, 'drag');
  moveTo(from[0], from[1]);
  holdModifiers(mods, guard, 'drag');
  checkPointer(from[0], from[1], guard, null);
  dragBegan(1, from[0], from[1], guard, true);
  fakeButton(1, true, from[0], from[1]);
  var steps = 8;
  try {
    for (var step = 1; step <= steps; step++) {
      pause(15);
      moveTo(Math.round(from[0] + (to[0] - from[0]) * step / steps), Math.round(from[1] + (to[1] - from[1]) * step / steps));
    }
    pause(15);
    checkPointer(to[0], to[1], guard, event.expectEnd);
    fakeButton(1, false, to[0], to[1]);
  } catch (e) {
    letGoOfDrag(true); // a refusal never becomes a drop (design §12.1)
    throw e;
  }
  letGoOfModifiers(mods);
}
function runEvent(index, event, guard, delayMs) {
  var kind = event.type;
  var ok = { index: index, type: kind, status: 'succeeded' };
  if (kind === 'move') {
    var p = pointOrCurrent(event.at);
    checkPointer(p[0], p[1], guard, event.expect);
    moveTo(p[0], p[1]);
    return ok;
  }
  if (kind === 'up' && PRESSED_BUTTONS.indexOf(BUTTONS[event.button]) < 0 && LET_GO_AT_START.indexOf(BUTTONS[event.button]) >= 0) {
    // Down until this helper started and let go of it for a helper that was gone, where it went down (design §8): the
    // agent is told so, never "not down", of a button that was down until this call or one just before it (W4-49).
    LET_GO_AT_START.splice(LET_GO_AT_START.indexOf(BUTTONS[event.button]), 1);
    throw new Refused('NOT_HELD', 'The ' + plain(event.button) + " mouse button stayed down after Yam's screen helper stopped answering, and was let go of where it went down when a new helper started, so nothing was dropped. Nothing was sent.");
  }
  if (kind === 'up' && PRESSED_BUTTONS.indexOf(BUTTONS[event.button]) < 0) {
    throw new Refused('NOT_HELD', 'The ' + plain(event.button) + ' mouse button is not down, so there was nothing to let go of. Nothing was sent.');
  }
  if (kind === 'click' || kind === 'down' || kind === 'up' || kind === 'scroll') {
    var at = pointOrCurrent(event.at);
    var x = at[0], y = at[1], moved = at[2];
    var mods = event.modifiers && event.modifiers.length ? pressNamed(event.modifiers) : [];
    var word = { click: 'click', scroll: 'scroll', down: 'press', up: 'release' }[kind];
    if (moved) checkPointer(x, y, guard, event.expect);
    if (mods.length) checkKeys(guard, undefined, word);
    if (moved) moveTo(x, y);
    holdModifiers(mods, guard, word);
    if (kind === 'click') {
      var routed = click(BUTTONS[event.button], Number(event.count || 1), x, y, guard, moved ? null : event.expect);
      if (routed !== null) {
        letGoOfModifiers(mods);
        throw new Abandon('ROUTED_ELSEWHERE', ROUTED_WHY, { details: { kind: 'routed', checked: String(routed.checked), window: String(routed.window) } });
      }
    }
    else if (kind === 'down') {
      checkPointer(x, y, guard, null);
      dragBegan(BUTTONS[event.button], x, y, guard);
      fakeButton(BUTTONS[event.button], true, x, y);
    } else if (kind === 'up') {
      checkPointer(x, y, guard, null);
      fakeButton(BUTTONS[event.button], false, x, y);
    } else {
      for (var n = 0; n < Number(event.amount); n++) {
        if (n) pause(15);
        checkPointer(x, y, guard, null);
        scrollAt(event.direction);
      }
    }
    letGoOfModifiers(mods);
    var owner = identity((axAt(x, y) || {}).pid);
    ok.application = owner && owner.name ? owner.name : '';
    return ok;
  }
  if (kind === 'drag') { drag(event, guard); return ok; }
  if (kind === 'type') { ok.typed = typeText(String(event.text), guard, delayMs); return ok; }
  if (kind === 'key') {
    for (var r = 0; r < Number(event.repeat || 1); r++) {
      for (var c = 0; c < event.chords.length; c++) {
        var codes = pressNamed(event.chords[c]);
        checkpoint();
        var pid = keysTo(guard, Array.isArray(event.system) && event.system[c] === true);
        codes.forEach(function (kc) { fakeKey(pid, kc, true); });
        codes.slice().reverse().forEach(function (kc) { fakeKey(pid, kc, false); });
      }
    }
    return ok;
  }
  if (kind === 'keyDown') {
    var down = pressNamed([event.keysym]);
    var to = keysTo(guard, event.system);
    down.forEach(function (kc) { fakeKey(to, kc, true); });
    return ok;
  }
  if (kind === 'keyUp') {
    pressNamed([event.keysym]).slice().reverse().forEach(function (kc) { if (PRESSED_KEYS.indexOf(kc) >= 0) fakeKey(null, kc, false); });
    return ok;
  }
  if (kind === 'hold') {
    var held = pressNamed(event.keysyms);
    var into = keysTo(guard, event.system);
    held.forEach(function (kc) { fakeKey(into, kc, true); });
    pause(Math.min(Number(event.durationMs), MAX_HOLD_MS));
    held.slice().reverse().forEach(function (kc) { fakeKey(into, kc, false); });
    return ok;
  }
  if (kind === 'wait') { pause(Math.min(Number(event.durationMs), MAX_HOLD_MS)); return ok; }
  throw new Refused('INVALID_ARGUMENT', kind !== undefined ? 'There is no event called ' + plain(kind) + '. Nothing was sent.' : 'That event has no type. Nothing was sent.');
}
function runBatch(request) {
  var events = request.events;
  var guard = request.guard || {};
  var delay = Number(request.typingDelayMs || 8);
  if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS) return { ok: false, error: 'invalid', message: 'A batch is one to ' + MAX_EVENTS + ' events.' };
  CONTROL.cancel = false;
  RUNNING[0] = request.id;
  BATCH.since = now();
  BATCH_PERSON[0] = request.person === true;
  if (STOP.why !== null && !stoppedByFile()) STOP.why = null;
  var outcomes = [], failed = null;
  var carried = HOLD.idle !== null ? DRAGS.filter(function (one) { return PRESSED_BUTTONS.indexOf(one.button) >= 0; }).map(function (one) { return one.button; }) : [];
  for (var index = 0; index < events.length; index++) {
    var event = events[index];
    var kind = event && typeof event === 'object' ? event.type : undefined;
    if (failed !== null) { outcomes.push({ index: index, type: kind || '?', status: 'not-run' }); continue; }
    try {
      say({ e: index });
      checkpoint();
      if (!$.AXIsProcessTrusted()) throw new Refused('DRIVER_FAILED', 'macOS has not given Yam Accessibility, so it cannot point or type here. Nothing was sent.');
      var still = carried.filter(function (b) { return PRESSED_BUTTONS.indexOf(b) >= 0; });
      if (still.length && kind !== 'move' && kind !== 'up' && kind !== 'wait') {
        throw new Refused('BUTTON_HELD', 'The ' + NAMES[still[0]] + ' mouse button is held down from your last call, so only moving the pointer, waiting or letting go of the button can come next. Yam let go of it where it was pressed, so nothing was dropped.');
      }
      outcomes.push(runEvent(index, event, guard, delay));
    } catch (e) {
      if (e instanceof Refused) {
        failed = { index: index, type: kind, status: 'refused', code: e.code, reason: e.reason };
        for (var k in e.extra) failed[k] = e.extra[k];
      } else if (e instanceof Abandon) {
        failed = { index: index, type: kind, status: e.code === 'ACCESS_STOPPED' ? 'refused' : 'failed', code: e.code, reason: e.reason };
        for (var a in e.extra) failed[a] = e.extra[a];
      } else {
        failed = { index: index, type: kind, status: 'failed', code: 'DRIVER_FAILED', reason: 'The display helper could not do that (' + plain(e && e.message ? e.message : e) + ').' };
      }
      outcomes.push(failed);
    }
  }
  var done = RUNNING[0];
  if (typeof done === 'number') Object.keys(CANCELLED).forEach(function (one) { if (Number(one) <= done) delete CANCELLED[one]; });
  RUNNING[0] = null;
  var began = BATCH.since;
  BATCH.since = null;
  if (failed !== null) letGoOfDrag(true);
  var hold = request.hold && typeof request.hold === 'object' ? request.hold : null;
  var keep = failed === null && hold !== null ? DRAGS.filter(function (one) { return PRESSED_BUTTONS.indexOf(one.button) >= 0; }).map(function (one) { return one.button; }) : [];
  if (keep.length > 1) keep = []; // one button is held across calls; with more down, none is (W4-05)
  if (keep.length === 0) letGoOfDrag(true);
  var released = releaseAll(keep);
  if (keep.length) {
    HOLD.idle = Math.max(0.05, Number(hold.idleMs || 10000) / 1000);
    HOLD.since = began; // a person's hand from here on lets go of it (CC-16)
  }
  LAST_REQUEST[0] = now();
  var held = DRAGS.filter(function (one) { return keep.indexOf(one.button) >= 0; }).map(function (one) { return { button: NAMES[one.button], origin: { x: one.origin[0], y: one.origin[1] } }; });
  return { ok: true, outcomes: outcomes, released: released, held: held };
}

// ── capture (design §11.4, D8): into an owner-only directory, read, deleted at once ──

/*
 * A tool the helper runs (screencapture) is waited for with the helper still
 * saying it is alive: waited for in silence, a slow first capture (3.5 s in
 * the guest) passed the broker's watchdog and a healthy helper was ended
 * (W4-90). A tool still running past a bound of its own is ended and counts
 * as failed, so a hung one cannot keep the helper from answering.
 */
var TOOL_BOUND_MS = 10000, TOOL_END_MS = 1000, TOOL_POLL_MS = 3;
/* How many tools run at once: a screenshot takes one for the display and one for each window it shows. */
var TOOLS_AT_ONCE = 4;
function startTool(job) {
  var task = $.NSTask.alloc.init;
  task.launchPath = $(job.path);
  task.arguments = $(job.args);
  task.environment = $({ PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
  task.currentDirectoryPath = $('/');
  task.standardOutput = $.NSFileHandle.fileHandleWithNullDevice;
  task.standardError = $.NSFileHandle.fileHandleWithNullDevice;
  endingIgnored(false);
  try { task.launch; } catch (e) { endingIgnored(true); job.ended(-1, null); return null; }
  endingIgnored(true);
  return { task: task, job: job, until: now() + TOOL_BOUND_MS / 1000, told: 0 };
}
/* Whether a tool is done with; one past a bound is told to end, then killed, then left, each with a bound of its own. */
function toolDone(one) {
  if (!one.task.isRunning) {
    one.job.ended(one.told === 0 ? Number(one.task.terminationStatus) : -1, one.told === 2 ? 'killed' : null);
    return true;
  }
  if (now() < one.until) return false;
  if (one.told === 2) { one.job.ended(-1, 'running'); return true; }
  one.told += 1;
  one.until = now() + TOOL_END_MS / 1000;
  if (one.told === 1) { try { one.task.terminate; } catch (e) { /* it ended as it was told to */ } }
  // Deaf to SIGTERM (W4-90's residual): killed past a second bound, and the answer says so.
  else { try { $.kill(Number(one.task.processIdentifier), 9); } catch (e) { /* it may have ended */ } }
  return false;
}
/*
 * Runs each job's tool, at most TOOLS_AT_ONCE at a time, started in order, and
 * returns when all are done with. A job is { path, args, ended }: ended hears
 * the tool's exit code (-1 for one that did not start or was ended), and what
 * one that would not end was left as: 'killed', or 'running' past even that.
 *
 * meanwhile, when given, is work of the helper's own, done a piece at a time
 * while the tools run: it answers whether it did a piece, so whether to ask
 * again, and a piece may add a job.
 */
function runTools(jobs, meanwhile) {
  var next = 0, running = [], more = !!meanwhile;
  while (next < jobs.length || running.length || more) {
    while (next < jobs.length && running.length < TOOLS_AT_ONCE) {
      var started = startTool(jobs[next++]);
      if (started !== null) running.push(started);
    }
    beat();
    running = running.filter(function (one) { return !toolDone(one); });
    if (more) more = meanwhile();
    else if (running.length) sleepMs(TOOL_POLL_MS);
  }
}
function spawnTool(path, args) {
  var status = -1;
  runTools([{ path: path, args: args, ended: function (code) { status = code; } }]);
  return status;
}
/* What the display's own tool was left as, when it would not end; null otherwise. */
var TOOL_LEFT = null;
function noImage() {
  var said = 'macOS did not give an image of the screen';
  if (TOOL_LEFT === 'killed') return said + ': its screenshot tool did not end when told to, so Yam ended it.';
  if (TOOL_LEFT === 'running') return said + ': its screenshot tool did not end when told to, or when Yam ended it, and was still running when Yam answered.';
  return said + '.';
}
function privateFolder() {
  var base = $.NSTemporaryDirectory().js;
  var folder = base + (base.slice(-1) === '/' ? '' : '/') + 'yam-capture-' + ME + '-' + Math.floor(Math.random() * 1e9);
  if (!FM.createDirectoryAtPathWithIntermediateDirectoriesAttributesError($(folder), false, $({ NSFilePosixPermissions: 448 }), null)) return null;
  return folder;
}
/*
 * Takes each picture named in wants ({ name, args }), several at once, and
 * answers them in the same order: base64, or null for one macOS did not give.
 * Each file is read and deleted as its tool ends (D8). meanwhile is runTools's:
 * a piece of it may add a picture to wants.
 */
function captureAll(folder, wants, meanwhile) {
  var pictures = [], jobs = [];
  TOOL_LEFT = null;
  function job(want, index) {
    var file = folder + '/' + want.name + '.png';
    pictures[index] = null;
    return {
      path: '/usr/sbin/screencapture',
      args: ['-x', '-t', 'png'].concat(want.args).concat([file]),
      ended: function (code, left) {
        if (index === 0) TOOL_LEFT = left;
        var data = code === 0 ? $.NSData.dataWithContentsOfFile($(file)) : $();
        FM.removeItemAtPathError($(file), null);
        if (code === 0 && !data.isNil() && Number(data.length) > 0) pictures[index] = data.base64EncodedStringWithOptions(0).js;
      }
    };
  }
  function add() { while (jobs.length < wants.length) jobs.push(job(wants[jobs.length], jobs.length)); }
  add();
  runTools(jobs, meanwhile && function () { var did = meanwhile(); add(); return did; });
  return pictures;
}
/*
 * Where a window paints, asked of the window server by the helper itself: the
 * alpha of its picture alone, a byte a pixel, deflated. No tool is started, no
 * file is written, and nothing else of the picture leaves this function.
 * 18 windows took 246 ms so and 504 by screencapture, four at once (a macOS 27
 * guest, 2026-12-29), with the same pixels painted in all but one.
 *
 * null, for screencapture to be asked instead, when the answer cannot be
 * believed: no picture, one of another size than the window's, or one with
 * nothing painted. The menu bar's comes back wholly clear, with no error.
 * The call is marked obsolete since macOS 15, so a macOS without it is met
 * here too: it throws.
 *
 * As imported, not bound: bound by hand it answered the whole display. And
 * the image is let go of by name: nothing else does, and the helper grew by
 * some 7 MB with each (CFRelease of it ends the helper).
 */
function paintedDirect(row, scale) {
  var image = null, canvas = null;
  try {
    // CGRectNull: the window's own box. 8: this window alone. 9: without its shadow, in the display's own pixels.
    image = $.CGWindowListCreateImage($.CGRectNull, 8, Number(row.id), 9);
    var width = Number($.CGImageGetWidth(image)), height = Number($.CGImageGetHeight(image));
    if (!(width > 0) || !(height > 0)) { image = null; return null; }
    if (Math.abs(width - row.bounds.width * scale) > 1 || Math.abs(height - row.bounds.height * scale) > 1) return null;
    canvas = $.CGBitmapContextCreate(null, width, height, 8, width, null, 7); // kCGImageAlphaOnly
    $.CGContextSetBlendMode(canvas, 17); // copy
    $.CGContextSetInterpolationQuality(canvas, 1); // none
    $.CGContextDrawImage(canvas, $.CGRectMake(0, 0, width, height), image);
    var alpha = $.NSData.dataWithBytesNoCopyLengthFreeWhenDone($.CGBitmapContextGetData(canvas), width * height, false);
    if (Number(alpha.length) !== width * height || alpha.isEqualToData($.NSMutableData.dataWithLength(width * height))) return null;
    var packed = alpha.compressedDataUsingAlgorithmError(3, null); // zlib
    if (packed.isNil() || !(Number(packed.length) > 0)) return null;
    return { width: width, height: height, alpha: packed.base64EncodedStringWithOptions(0).js };
  } catch (e) {
    return null;
  } finally {
    if (canvas !== null) $.CGContextRelease(canvas);
    if (image !== null) $.CGImageRelease(image);
  }
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function capture(request) {
  var monitor = displayCalled(request.monitor || 'primary');
  if (!monitor) return { ok: false, error: 'no-display', message: 'There is no display called ' + plain(request.monitor) + ' here.' };
  if (!$.CGPreflightScreenCaptureAccess()) return { ok: false, error: 'screen-recording', message: 'macOS has not given Yam Screen Recording, so it cannot take a screenshot.' };
  var folder = privateFolder();
  if (folder === null) return { ok: false, error: 'capture', message: 'Yam could not make a private folder for the screenshot, so it took none.' };
  try {
    // No grab of the window server on macOS: the table is read before and after the capture, and a capture the table
    // changed around is taken again, up to three times.
    var before, after, png, overlays, painted, clocks = { table: 0, screencapture: 0, pictures: 0, direct: 0, attempts: 0 }, mark;
    for (var attempt = 0; attempt < 3; attempt++) {
      clocks.attempts += 1;
      mark = now();
      before = table(false);
      clocks.table += (now() - mark) * 1000; mark = now();
      // A window above the applications that covers most of the display paints only part of it (the Dock's), and a
      // window the frame shows may paint only part of its box (a transparent part shows what is below): the shape of
      // each is where it paints, from a capture of it alone. All are taken between the same two readings of the table,
      // several at once, so that time is shorter and a window has less of it to change in.
      var shown = request.revealed || [], display = monitor.bounds.width * monitor.bounds.height;
      var alone = before.filter(function (row) {
        if (!row.owner) return false;
        return (row.layer > 0 && row.bounds.width * row.bounds.height >= display / 4) || shown.indexOf(row.id) >= 0;
      });
      // Of a window the frame shows, the helper asks for itself, while the tool takes the display: a pixel missed there
      // is given to what is below, by whose own rule it is shown or masked. A pixel missed of an overlay the frame may
      // not show would show the overlay, so that one's is always the tool's.
      var asked = request.direct === false ? [] : alone.filter(function (row) { return shown.indexOf(row.id) >= 0; });
      var tooled = alone.filter(function (row) { return asked.indexOf(row) < 0; });
      var wanted = function (row) { return { name: 'window-' + row.id, args: ['-o', '-l' + row.id] }; };
      var wants = [{ name: 'display', args: ['-D' + monitor.index] }].concat(tooled.map(wanted)), at = 0;
      painted = {};
      var pictures = captureAll(folder, wants, function () {
        if (at >= asked.length) return false;
        var row = asked[at++], own = paintedDirect(row, monitor.scaleFactor);
        if (own !== null) painted[row.id] = own;
        else { tooled.push(row); wants.push(wanted(row)); }
        return true;
      });
      clocks.pictures += pictures.length;
      clocks.direct += Object.keys(painted).length;
      clocks.screencapture += (now() - mark) * 1000; mark = now();
      png = pictures[0];
      if (png === null) return { ok: false, error: 'capture', message: noImage() };
      overlays = {};
      tooled.forEach(function (row, index) { if (pictures[index + 1] !== null) overlays[row.id] = pictures[index + 1]; });
      after = table(false);
      clocks.table += (now() - mark) * 1000;
      // macOS's own capture indicator comes with the capture and is in neither side (isCaptureIndicator).
      if (same(steady(before), steady(after))) break;
    }
    return { ok: true, png: png, scaleFactor: monitor.scaleFactor, bounds: monitor.bounds, windows: after, overlays: overlays, painted: painted, clocks: clocks };
  } finally {
    FM.removeItemAtPathError($(folder), null);
  }
}
/*
 * One look at a display, for whether it has stopped changing (design §12.5):
 * its picture alone. Nothing of a look is shown, masked or resolved against,
 * so no window's shape is read and the window table is not.
 */
function look(request) {
  var monitor = displayCalled(request.monitor || 'primary');
  if (!monitor) return { ok: false, error: 'no-display', message: 'There is no display called ' + plain(request.monitor) + ' here.' };
  if (!$.CGPreflightScreenCaptureAccess()) return { ok: false, error: 'screen-recording', message: 'macOS has not given Yam Screen Recording, so it cannot take a screenshot.' };
  var folder = privateFolder();
  if (folder === null) return { ok: false, error: 'capture', message: 'Yam could not make a private folder for the screenshot, so it took none.' };
  try {
    var png = captureAll(folder, [{ name: 'display', args: ['-D' + monitor.index] }])[0];
    if (png === null) return { ok: false, error: 'capture', message: noImage() };
    return { ok: true, png: png, scaleFactor: monitor.scaleFactor, bounds: monitor.bounds };
  } finally {
    FM.removeItemAtPathError($(folder), null);
  }
}

// ── what the readiness rows read (design §13.6) ───────────────────────────

function responsible() {
  if (!HAVE_RESPONSIBLE) return null;
  var pid = $.responsibility_get_pid_responsible_for_pid(ME);
  if (!(pid > 0)) return null;
  var one = identity(pid);
  return { pid: pid, executable: one.executable, bundle: one.bundle, name: one.name, fingerprint: one.fingerprint };
}
function hello() {
  var main = displays()[0];
  return {
    hello: true, ok: true, pid: ME, start: MY_START, platform: 'darwin',
    os: $.NSProcessInfo.processInfo.operatingSystemVersionString.js,
    accessibility: $.AXIsProcessTrusted(), postEvent: $.CGPreflightPostEventAccess(), screenRecording: $.CGPreflightScreenCaptureAccess(),
    inputMonitoring: $.CGPreflightListenEventAccess(), secureInput: $.IsSecureEventInputEnabled(), responsible: responsible(),
    screen: main ? { width: main.bounds.width, height: main.bounds.height, scaleFactor: main.scaleFactor } : null,
    pressedLeftBehind: PRESSED_LEFT
  };
}

// ── what helpers that died left down (W3A-30): their notes, let go of ──────

function stillRunning(pid, start) { var facts = bsd(pid); return facts !== null && facts.start === start; }
function releaseNoted() {
  if (!CONFIG.state) return [];
  var folder = CONFIG.state + '/macos-pressed';
  var names = FM.contentsOfDirectoryAtPathError($(folder), null);
  if (names.isNil()) return [];
  var released = [];
  ObjC.deepUnwrap(names).forEach(function (name) {
    if (!/^\d+\.json$/.test(name)) return;
    var path = folder + '/' + name;
    var data = $.NSData.dataWithContentsOfFile($(path));
    var note;
    try { note = JSON.parse($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js); } catch (e) { FM.removeItemAtPathError($(path), null); return; }
    if (!note || note.pid === ME || (typeof note.start === 'string' && stillRunning(note.pid, note.start))) return;
    letGoFor(note);
    FM.removeItemAtPathError($(path), null);
    released.push({ pid: note.pid, names: note.names || [] });
  });
  return released;
}
// Let go of what another helper noted: a dragged button back at its origin first, then keys to where each went.
function letGoFor(note) {
  (note.drags || []).forEach(function (one) {
    var t = BUTTON_TYPES[one.button];
    if (!t || !one.origin) return;
    postAt(mouseEvent(t[2], one.origin[0], one.origin[1], t[3]), one.origin[0], one.origin[1]);
    sleepMs(15);
    postAt(mouseEvent(t[1], one.origin[0], one.origin[1], t[3]), one.origin[0], one.origin[1]);
  });
  var here = pointerNow();
  (note.buttons || []).forEach(function (b) {
    if ((note.drags || []).some(function (one) { return one.button === b; }) || !BUTTON_TYPES[b]) return;
    postAt(mouseEvent(BUTTON_TYPES[b][1], here[0], here[1], BUTTON_TYPES[b][3]), here[0], here[1]);
  });
  (note.keys || []).forEach(function (kc) {
    var event = stamp($.CGEventCreateKeyboardEvent(SOURCE, kc, false));
    $.CGEventSetFlags(event, 0);
    var to = note.keyPids && note.keyPids[kc] !== undefined ? note.keyPids[kc] : null;
    if (to) $.CGEventPostToPid(to, event); else hidPost(event, 0);
  });
  // What the other helper's clicks left as held, settled as its own release would have.
  if ((note.keys || []).some(function (kc) { return FLAG[kc] !== undefined; })) {
    HID_FLAGS[0] = MODIFIER_MASK;
    settleFlags();
  }
}

function register() {
  if (!CONFIG.state) return null;
  var path = CONFIG.state + '/helpers/' + ME + '.json';
  writePrivate(path, JSON.stringify({ pid: ME, kind: 'macos', startedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), start: MY_START }) + '\n');
  return path;
}
var RECORD = null, PRESSED_LEFT = [];
// The buttons among them, until each is pressed again here or an up of it is told what became of it (W4-49).
var LET_GO_AT_START = [];
function finish(code) {
  letGoOfDrag(true);
  releaseAll();
  if (CONFIG.lingerMs > 0) { say({ event: 'released-on-close', at: now() }); sleepMs(CONFIG.lingerMs); }
  if (RECORD !== null) FM.removeItemAtPathError($(RECORD), null);
  $.exit(code);
}
// ── the clipboard, windows and the element at a point (CA-D06; design §14.1) ──

/*
 * The pasteboard, through AppKit's NSPasteboard. A read answers its text, or
 * none; text a password manager marked concealed (the nspasteboard.org
 * convention, org.nspasteboard.ConcealedType) is not read out. macOS does not
 * say which program put anything on the pasteboard, so a read names no owner.
 * A write replaces everything on it; the pasteboard keeps the text, not the
 * helper, so it stays after Yam is gone. The caller reads it back at the
 * change count the write answers: once another program has copied, the text
 * is elsewhere, and that program is not asked for its data (W4-75). The
 * read-back is answered from what this helper wrote at that count, as the
 * X11 helper answers from the selection it holds: asking the pasteboard for
 * the text after looking at the count asked a program that copied between
 * the two for its data (W4-95).
 */
var CONCEALED = 'org.nspasteboard.ConcealedType';
var WROTE = null;
function pasteboardType() { return $.NSPasteboardTypeString || $('public.utf8-plain-text'); }
function clipboard(request) {
  var pb = $.NSPasteboard.generalPasteboard;
  if (request.action === 'write') {
    pb.clearContents;
    var took = pb.setStringForType($(String(request.text)), pasteboardType());
    WROTE = { changeCount: Number(pb.changeCount), text: took ? String(request.text) : null };
    return { ok: true, kept: 'Until something else is copied: the pasteboard keeps it, not Yam.', changeCount: WROTE.changeCount };
  }
  if (typeof request.own === 'number') {
    if (WROTE === null || WROTE.changeCount !== request.own || Number(pb.changeCount) !== request.own) return { ok: true, elsewhere: true };
    return WROTE.text === null ? { ok: true } : { ok: true, text: WROTE.text };
  }
  var types = ObjC.deepUnwrap(pb.types) || [];
  if (types.indexOf(CONCEALED) >= 0) return { ok: true, concealed: true };
  var text = pb.stringForType(pasteboardType());
  return text.isNil() ? { ok: true } : { ok: true, text: text.js };
}

// Two doubles as the bridge hands a CGPoint or a CGSize to AXValueCreate, and back.
function doublesData(a, b) {
  var view = new DataView(new ArrayBuffer(16));
  view.setFloat64(0, a, true);
  view.setFloat64(8, b, true);
  var bytes = new Uint8Array(view.buffer), out = '';
  for (var i = 0; i < 16; i += 3) {
    var n = (bytes[i] << 16) | ((i + 1 < 16 ? bytes[i + 1] : 0) << 8) | (i + 2 < 16 ? bytes[i + 2] : 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < 16 ? B64[(n >> 6) & 63] : '=') + (i + 2 < 16 ? B64[n & 63] : '=');
  }
  return $.NSMutableData.dataWithData($.NSData.alloc.initWithBase64EncodedStringOptions($(out), 0));
}
/*
 * An AXValue of two doubles, as the object it is (CA-D06): AXValueCreate is
 * bound as returning a pointer, and a pointer handed to a CoreFoundation call
 * the bridge knows is passed as another object (CFGetTypeID 18, not an
 * AXValue's), so a window's AX refused every move (-25200) and resize (-25201).
 */
function axValue(type, a, b) {
  return ObjC.castRefToObject($.AXValueCreate(type, doublesData(a, b).mutableBytes));
}
function doublesOf(data) {
  var bytes = bytesOf(data), view = new DataView(new ArrayBuffer(16));
  for (var i = 0; i < 16; i++) view.setUint8(i, bytes[i] || 0);
  return [view.getFloat64(0, true), view.getFloat64(8, true)];
}
var AX_POINT = 1, AX_SIZE = 2; // kAXValueCGPointType, kAXValueCGSizeType
function axRaw(element, attribute) {
  var value = Ref();
  try {
    if ($.AXUIElementCopyAttributeValue(element, $(attribute), value) !== 0 || !value[0]) return null;
  } catch (e) { return null; }
  return value[0];
}
function axBool(element, attribute) {
  var raw = axRaw(element, attribute);
  if (raw === null) return false;
  try { return !!ObjC.unwrap(ObjC.castRefToObject(raw)); } catch (e) { return false; }
}
function axPair(element, attribute, type) {
  var raw = axRaw(element, attribute);
  if (raw === null) return null;
  var data = $.NSMutableData.dataWithLength(16);
  return $.AXValueGetValue(raw, type, data.mutableBytes) ? doublesOf(data) : null;
}
function settable(element, attribute) {
  var answer = Ref();
  try { return $.AXUIElementIsAttributeSettable(element, $(attribute), answer) === 0 && !!answer[0]; } catch (e) { return false; }
}
/*
 * The window-server id of an AX window, from its raw reference: a
 * function bound by hand takes pointers, and an object handed to one is not
 * passed as its pointer (osascript dies), so no window was ever found by its
 * id, and one just moved was not found at all (the guest's bench4).
 */
function axWindowId(raw) {
  if (!HAVE_AX_WINDOW_ID) return null;
  var data = $.NSMutableData.dataWithLength(4);
  try { return $._AXUIElementGetWindow(raw, data.mutableBytes) === 0 ? u32(bytesOf(data), 0) : null; } catch (e) { return null; }
}
// One window's row in one of the window server's lists, found by its number.
function rowIn(option, relativeTo, id) {
  var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(option, relativeTo))) || [];
  for (var i = 0; i < list.length; i++) if (Number(list[i].kCGWindowNumber) === Number(id)) return list[i];
  return null;
}
/*
 * One window by its window-server id, on screen or not
 * (kCGWindowListOptionIncludingWindow), as the table reports it. While a
 * window slides to a Space of its own, that answer is empty for it for up to
 * half a second, though the full list (kCGWindowListOptionAll) still has it,
 * off screen: it is looked for there then, so the window is not taken for a
 * closed one (W4-98). A minimised window, and a hidden application's, is
 * never in that answer, only in the full list (W4-135).
 */
function cgWindow(id) {
  return rowIn(8, Number(id), id) || rowIn(0, 0, id);
}
/*
 * The AX window that is a window-server window: by the id the window server
 * gives it (_AXUIElementGetWindow); where that call is not there, by its title
 * and its box, which two windows of one application can share, so the first
 * of them is taken.
 */
function axWindowOf(id, row) {
  var pid = Number(row.kCGWindowOwnerPID);
  var raw = axRaw($.AXUIElementCreateApplication(pid), 'AXWindows');
  if (raw === null) return null;
  var list = ObjC.castRefToObject(raw), n = Number(list.count), box = boundsOf(row), fallback = null;
  for (var i = 0; i < n; i++) {
    var one = $.CFArrayGetValueAtIndex(raw, i);
    var element = ObjC.castRefToObject(one);
    var wid = axWindowId(one);
    if (wid !== null) { if (wid === Number(id)) return element; continue; }
    var at = axPair(element, 'AXPosition', AX_POINT), size = axPair(element, 'AXSize', AX_SIZE);
    if (fallback === null && at !== null && size !== null && Math.floor(at[0]) === box.x && Math.floor(at[1]) === box.y && Math.round(size[0]) === box.width && Math.round(size[1]) === box.height
      && (axString(element, 'AXTitle') || '') === String(row.kCGWindowName || '')) fallback = element;
  }
  return fallback;
}
/*
 * A window now (CA-D06): its box as the window server reports it — the same
 * coordinates as the table, so a move reads back exactly where it was sent —
 * and its state from AX. macOS has no maximised state of its own: its full
 * screen (AXFullScreen) is what maximise asks for and reads back. A window the
 * server still lists, off screen, that AX no longer shows is closed: an
 * application may keep a closed window to show again. One the driver made
 * full screen (request.fullScreen) looks the same once its Space is not the one
 * showing, and is read as maximised (W4-98), but only at its display's whole
 * box: a minimised, hidden or closed-but-kept window keeps its own box, and
 * one the driver made full screen and then closed read maximised for good
 * (W4-138).
 */
// Whether a window's box is one display's whole box, as a full-screen window's is on its own Space (W4-138).
function wholeDisplay(row) {
  var box = boundsOf(row);
  return displays().some(function (d) { return d.bounds.x === box.x && d.bounds.y === box.y && d.bounds.width === box.width && d.bounds.height === box.height; });
}
/*
 * Whether the window server has a window on a full-screen Space (W4-98's
 * residual): a window a person or another session made full screen, on a
 * Space not showing, is listed by the window server off screen at its
 * display's whole box, and by Accessibility not at all, so it read as closed
 * unless the driver had made it full screen itself. The window server says
 * which Spaces a window is on (CGSCopySpacesForWindows, every Space) and which
 * Spaces are full-screen ones (CGSCopyManagedDisplaySpaces, type 4). Private
 * calls, bound as the rest are; where they are not there or answer nothing,
 * false, and the residual stays as it was.
 */
var SPACES = { bound: null };
function onFullScreenSpace(id) {
  if (SPACES.bound === null) {
    SPACES.bound = bind('CGSMainConnectionID', ['int', []]) && bind('CGSCopySpacesForWindows', ['id', ['int', 'int', 'id']]) && bind('CGSCopyManagedDisplaySpaces', ['id', ['int']]);
  }
  if (!SPACES.bound) return false;
  try {
    var conn = $.CGSMainConnectionID();
    var on = ObjC.deepUnwrap($.CGSCopySpacesForWindows(conn, 7, $([Number(id)])));
    if (!Array.isArray(on) || on.length === 0) return false;
    var full = {};
    (ObjC.deepUnwrap($.CGSCopyManagedDisplaySpaces(conn)) || []).forEach(function (display) {
      (display.Spaces || []).forEach(function (space) { if (Number(space.type) === 4) full[Number(space.id64 !== undefined ? space.id64 : space.ManagedSpaceID)] = true; });
    });
    return on.some(function (one) { return full[Number(one)] === true; });
  } catch (e) {
    return false;
  }
}
function windowStatus(request) {
  var id = String(request.window);
  var row = cgWindow(id);
  if (row === null) return { ok: true, state: 'closed', focused: false };
  var pid = Number(row.kCGWindowOwnerPID);
  var element = $.AXIsProcessTrusted() ? axWindowOf(id, row) : null;
  var onScreen = !!row.kCGWindowIsOnscreen;
  var away = element === null && !onScreen;
  if (away && !((request.fullScreen === true || onFullScreenSpace(id)) && wholeDisplay(row))) return { ok: true, state: 'closed', focused: false };
  var alpha = Number(row.kCGWindowAlpha === undefined ? 1 : row.kCGWindowAlpha), layer = Number(row.kCGWindowLayer || 0);
  var window = { id: id, owner: identity(pid), bounds: boundsOf(row), overrideRedirect: layer !== 0, opaque: alpha >= 1, visible: onScreen };
  if (row.kCGWindowName) window.title = String(row.kCGWindowName);
  var minimized = element !== null && axBool(element, 'AXMinimized');
  var full = away || (element !== null && axBool(element, 'AXFullScreen'));
  var focused = false;
  if (element !== null && focusPid() === pid) {
    var front = axRaw($.AXUIElementCreateApplication(pid), 'AXFocusedWindow');
    focused = front !== null && axWindowId(front) === Number(id);
  }
  return { ok: true, window: window, state: minimized ? 'minimized' : full ? 'maximized' : 'normal', focused: focused };
}
var WINDOW_WHY = {
  'unattributable': ['UNATTRIBUTABLE', 'Yam cannot tell which application that window belongs to, so it changed nothing.'],
  'excluded': ['EXCLUDED', 'That window belongs to an application no agent may use. Nothing was changed.'],
  'out-of-scope': ['OUT_OF_SCOPE', 'That window belongs to an application you were not allowed to arrange. Nothing was changed.']
};
function notSent(code, reason) { return { ok: true, sent: false, code: code, reason: reason }; }
/*
 * macOS 14 and later activate cooperatively (W5-1021): an application the
 * helper asks to come forward while the person answered in Terminal is given
 * the focused element but not the front, and its windows stay behind it (the
 * guest's act1021: activateWithOptions answered true, Terminal stayed
 * frontmost). LaunchServices' open command, run as a process of its own, brings it
 * forward. Only for an application with a bundle that runs once: open could
 * otherwise reach another instance of it, or start one. Whether it took is
 * still the caller's to read back; this answers whether open was run.
 */
var FORWARD_LOOK_MS = 300, FORWARD_POLL_MS = 50;
// What is in front: the owner of the window server's frontmost ordinary window, as the read-back's focusPid asks. NSWorkspace's
// frontmost application is kept by notifications this helper's loop never runs, so it can name one no longer in front (c1b).
var frontPid = function () {
  var list = cgList();
  for (var i = 0; i < list.length; i++) {
    if (Number(list[i].kCGWindowLayer || 0) === 0 && Number(list[i].kCGWindowAlpha === undefined ? 1 : list[i].kCGWindowAlpha) > 0) return Number(list[i].kCGWindowOwnerPID);
  }
  return -1;
};
/*
 * The window with the keyboard: the application's that has it, its frontmost
 * ordinary window. The table is bottom first, so that is the application's
 * last row (W5-1021: the first named its backmost window, and the keyboard
 * was given back to a window the person was not typing in).
 */
function focusedWindow() {
  var pid = focusPid();
  if (!pid) return null;
  var rows = table(false).filter(function (row) { return row.owner && row.owner.pid === pid && row.layer === 0; });
  return rows.length ? rows[rows.length - 1] : { id: 'pid:' + pid, owner: identity(pid), bounds: { x: 0, y: 0, width: 0, height: 0 }, overrideRedirect: false, opaque: true, visible: false };
}
function bringForward(pid) {
  var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
  if (app.isNil()) return false;
  app.activateWithOptions(2); // NSApplicationActivateIgnoringOtherApps
  for (var waited = 0; waited < FORWARD_LOOK_MS; waited += FORWARD_POLL_MS) {
    if (frontPid() === pid) return false;
    sleepMs(FORWARD_POLL_MS);
  }
  if (frontPid() === pid) return false;
  var bundle = app.bundleIdentifier, url = app.bundleURL;
  if (bundle.isNil() || url.isNil()) return false;
  if (Number($.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundle).count) !== 1) return false;
  spawnTool('/usr/bin/open', ['-a', url.path.js]);
  return true;
}
/*
 * The keyboard to one window: raised, its application brought forward. One
 * LaunchServices brought forward comes with the window it chooses — another
 * of its windows (p2e's c1b: TextEdit's restored document, not the one
 * raised) — so the window is raised again then, and made its main one.
 */
function focusWindow(element, pid) {
  var raised = $.AXUIElementPerformAction(element, $('AXRaise'));
  if (raised !== 0) return raised;
  if (bringForward(pid)) {
    $.AXUIElementPerformAction(element, $('AXRaise'));
    $.AXUIElementSetAttributeValue(element, $('AXMain'), $.kCFBooleanTrue);
  }
  return 0;
}
var SPACE_SHOWN_MS = 1500;
function axSet(element, attribute, value, verb) {
  if (!settable(element, attribute)) return notSent('NOT_TAKEN', 'That window does not let itself be ' + verb + '. Nothing was changed.');
  var error = $.AXUIElementSetAttributeValue(element, $(attribute), value);
  return error === 0 ? null : notSent('NOT_TAKEN', 'macOS did not let Yam ' + verb.replace(/d$/, '') + ' that window (error ' + error + '). Nothing was changed.');
}
/*
 * One change, sent (CA-D06): its owner checked against the guard set's
 * windows here, where it is sent, as an event is (design §12.4). Whether it
 * took is the caller's to read back.
 */
function changeWindow(request) {
  if (!$.AXIsProcessTrusted()) return notSent('DRIVER_FAILED', 'macOS has not given Yam Accessibility, so it cannot change windows here. Nothing was changed.');
  var id = String(request.window), change = request.change || {}, guard = request.guard || {};
  var row = cgWindow(id);
  if (row === null) return notSent('STALE_REFERENCE', 'That window is no longer there. Nothing was changed.');
  var pid = Number(row.kCGWindowOwnerPID);
  var why = covers(identity(pid), guard.windows || {}, guard.excluded || {}, guard.sensitive);
  if (why !== null) return notSent(WINDOW_WHY[why][0], WINDOW_WHY[why][1]);
  var element = axWindowOf(id, row);
  /*
   * A window the driver made full screen, on a Space not showing (W4-98): AX
   * shows it only once its Space is the one showing, which bringing its
   * application forward does, after the Space slides in. One away at its own
   * box is not full screen, and nothing is brought forward for it (W4-138).
   */
  if (element === null && request.fullScreen === true && !row.kCGWindowIsOnscreen && wholeDisplay(row)) {
    bringForward(pid);
    for (var waited = 0; element === null && waited < SPACE_SHOWN_MS; waited += 50) {
      sleepMs(50);
      element = axWindowOf(id, row);
    }
    if (element === null) return notSent('NOT_TAKEN', 'That window is full screen on a Space that is not showing. Yam brought its application forward, but Accessibility still does not show the window, so Yam changed nothing else.');
  }
  if (element === null) return notSent('NOT_TAKEN', 'Accessibility does not show that window, so Yam cannot change it. Nothing was changed.');
  var refused = null, yes = $.NSNumber.numberWithBool(true), no = $.NSNumber.numberWithBool(false);
  switch (change.action) {
    case 'focus': {
      var raised = focusWindow(element, pid);
      if (raised !== 0) return notSent('NOT_TAKEN', 'macOS did not let Yam bring that window forward (error ' + raised + '). Nothing was changed.');
      break;
    }
    case 'move':
      refused = axSet(element, 'AXPosition', axValue(AX_POINT, Number(change.to.x), Number(change.to.y)), 'moved');
      break;
    case 'resize':
      refused = axSet(element, 'AXSize', axValue(AX_SIZE, Number(change.size.width), Number(change.size.height)), 'resized');
      break;
    case 'minimize':
      refused = axSet(element, 'AXMinimized', yes, 'minimised');
      break;
    case 'maximize':
      refused = axSet(element, 'AXFullScreen', yes, 'made full screen');
      break;
    case 'restore':
      if (axBool(element, 'AXFullScreen')) refused = axSet(element, 'AXFullScreen', no, 'taken out of full screen');
      if (refused === null && axBool(element, 'AXMinimized')) refused = axSet(element, 'AXMinimized', no, 'restored');
      break;
    case 'close': {
      var button = axRaw(element, 'AXCloseButton');
      if (button === null) return notSent('NOT_TAKEN', 'That window has no close button, so Yam cannot close it. Nothing was changed.');
      var pressed = $.AXUIElementPerformAction(ObjC.castRefToObject(button), $('AXPress'));
      if (pressed !== 0) return notSent('NOT_TAKEN', 'macOS did not let Yam press that window\'s close button (error ' + pressed + '). Nothing was changed.');
      break;
    }
    default:
      return { ok: false, error: 'invalid', message: 'There is no window change called ' + plain(change.action) + '.' };
  }
  return refused !== null ? refused : { ok: true, sent: true };
}
/*
 * The element at a point (design §15; CA-D06): what
 * AXUIElementCopyElementAtPosition answers, named only when it belongs to the
 * window's own application — anything else at that point is not the agent's
 * to see.
 */
function elementAt(request) {
  if (!$.AXIsProcessTrusted()) return { ok: true, unavailable: 'macOS has not given Yam Accessibility, so it cannot say which element is there.' };
  var hit = axAt(Number(request.x), Number(request.y));
  // Where the system-wide element cannot say (YB-62), the window's own application is asked what it has there.
  if (hit.pid === undefined) hit = axAppAt(Number(request.pid), Number(request.x), Number(request.y));
  if (hit.pid === undefined) return { ok: true, unavailable: 'Accessibility did not say what is at that point.' };
  if (hit.pid !== Number(request.pid)) return { ok: true, unavailable: 'What Accessibility found there belongs to another application, so it is not named.' };
  var element = axNamed(hit.element);
  if (!element) return { ok: true, unavailable: 'The element there does not say what it is.' };
  // And the nearest one at or above it that a click acts on: a button's, where the element is its label (W4-71).
  var actionable = axActionable(hit.element);
  return actionable ? { ok: true, element: element, actionable: actionable } : { ok: true, element: element };
}

function answer(request) {
  var op = request.op, result;
  try {
    if (op === 'hello') result = hello();
    else if (op === 'run') result = runBatch(request);
    else if (op === 'windows') result = { ok: true, windows: table(!!request.titles) };
    else if (op === 'monitors') result = { ok: true, monitors: displays().map(function (d) { var one = { id: d.id, name: d.name, bounds: d.bounds, scaleFactor: d.scaleFactor }; if (d.alias) one.alias = d.alias; return one; }) };
    else if (op === 'capture') result = capture(request);
    else if (op === 'look') result = look(request);
    else if (op === 'pointer') { var p = pointerNow(); result = { ok: true, x: p[0], y: p[1] }; }
    else if (op === 'focused') result = { ok: true, window: focusedWindow() };
    else if (op === 'hitTest') {
      var hit = under(Number(request.x), Number(request.y));
      if (hit === null) result = { ok: true, window: null };
      else {
        var window = hit.window === null ? { id: 'pid:' + hit.pid, owner: identity(hit.pid), bounds: { x: Number(request.x), y: Number(request.y), width: 1, height: 1 }, overrideRedirect: false, opaque: true, visible: true }
          : { id: hit.window.id, owner: identity(hit.pid), bounds: hit.window.bounds, overrideRedirect: hit.window.layer !== 0, opaque: true, visible: true };
        var element = { role: axString(hit.element, 'AXRole') || '', name: axString(hit.element, 'AXTitle') || axString(hit.element, 'AXDescription') || '' };
        var actionable = axActionable(hit.element);
        result = actionable ? { ok: true, window: window, decoration: false, element: element, actionable: actionable } : { ok: true, window: window, decoration: false, element: element };
      }
    } else if (op === 'clipboard') result = clipboard(request);
    else if (op === 'windowStatus') result = windowStatus(request);
    else if (op === 'changeWindow') result = changeWindow(request);
    else if (op === 'elementAt') result = elementAt(request);
    else if (op === 'watchPhysical') result = watchPhysical();
    else if (op === 'grabStop') {
      result = { ok: true, registered: false, reason: 'On macOS the Yam app holds the stop keys (Ctrl+Option+Shift+Escape): a helper could only watch the keyboard with Input Monitoring, or by holding up every key typed while it is busy.' };
    } else if (op === 'quit') { finish(0); }
    else result = { ok: false, error: 'unknown-op', message: 'There is no operation called ' + plain(op) + '.' };
  } catch (e) {
    result = { ok: false, error: 'failed', message: plain(e && e.message ? e.message : e) };
  }
  result.id = request.id;
  say(result);
}

// Why a button held across calls is let go of now, if it is: the helper keeps these bounds itself (CA-K11), so they
// hold with its owner's loop blocked. A person's hand lets go of it too (CC-16).
function heldWhy() {
  if (PRESSED_BUTTONS.length === 0) { HOLD.idle = null; return null; }
  if (now() - LAST_REQUEST[0] >= HOLD.idle) return 'idle';
  if (PHYSICAL.last !== null && HOLD.since !== null && PHYSICAL.last >= HOLD.since) return 'person';
  if (stoppedByFile()) return 'stop';
  return null;
}

// The buttons let go of for a helper that was gone, as this one starts: those of the notes it let go of itself (W4-49),
// and those a replacement its owner started let go of, whose note it removed, as the owner says (W4-115).
function buttonsLetGoBefore(left, told) {
  var buttons = [];
  left.forEach(function (one) {
    (one.names || []).forEach(function (name) {
      var b = /^button (\d+)$/.exec(name);
      if (b && buttons.indexOf(Number(b[1])) < 0) buttons.push(Number(b[1]));
    });
  });
  (Array.isArray(told) ? told : []).forEach(function (b) {
    if (typeof b === 'number' && buttons.indexOf(b) < 0) buttons.push(b);
  });
  return buttons;
}

function main() {
  // A replacement started only to let go of what a hung or dead helper held (design §8).
  if (CONFIG.releaseOnly) {
    letGoFor(CONFIG.releaseOnly);
    if (CONFIG.note) FM.removeItemAtPathError($(CONFIG.note), null);
    $.exit(0);
  }
  if (CONFIG.releaseLeft) {
    say({ hello: true, ok: true, pid: ME, releasedLeft: releaseNoted() });
    $.exit(0);
  }
  RECORD = register();
  PRESSED_LEFT = releaseNoted();
  LET_GO_AT_START = buttonsLetGoBefore(PRESSED_LEFT, CONFIG.letGoBefore);
  listen();
  say(hello());
  for (;;) {
    pump(INPUT.queue.length ? 0 : (HOLD.idle !== null ? 0.05 : 0.25));
    if (HOLD.idle !== null && INPUT.queue.length === 0) {
      var why = heldWhy();
      if (why !== null) {
        letGoOfDrag(true);
        say({ event: 'let-go', why: why, released: releaseAll(), at: now() });
      }
    }
    if (ended()) finish(0);
    if (INPUT.queue.length) { answer(INPUT.queue.shift()); continue; }
    if (INPUT.closed) finish(0);
  }
}

function run(argv) {
  try { CONFIG = JSON.parse(argv[0] || '{}') || {}; } catch (e) { CONFIG = {}; }
  main();
}
`;
