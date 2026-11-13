/**
 * The Windows helper (computer-control design §13.4; CA-D03): Windows
 * PowerShell 5.1 — never `pwsh` — hosting C# that `Add-Type` compiles, P/Invoke
 * into user32, kernel32, advapi32, gdi32 and dwmapi. It speaks the X11 and
 * macOS helpers' JSON lines (`helper-process.ts`), so `WindowsDriver` is their
 * twin.
 *
 * How it starts (spikes/windows-helper.md, "Starting the program"): the
 * driver runs `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy
 * Bypass -EncodedCommand <bootstrap>` by absolute path. The bootstrap — short,
 * so it fits a command line — refuses in a person's words where PowerShell is
 * held to Constrained Language Mode, sets the configuration, and reads the
 * program below from the first line of its standard input (base64 of UTF-8):
 * the broker's own pipe, so no file an agent could replace chooses what the
 * guard runs in.
 *
 * What the C# does, in the order §13.4 lists it:
 *
 * - `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2)` is its first call,
 *   so every coordinate it reads or sends is a physical pixel of the virtual
 *   screen (the display unit on Windows); the thread's awareness where the
 *   process's was already set.
 * - `SendInput` with `MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK` and
 *   `KEYEVENTF_UNICODE`, each event stamped in `dwExtraInfo` so the
 *   low-level hooks tell Yam's own input from a person's and another
 *   program's (CC-16).
 * - The guard (§12.4): `WindowFromPoint`, `GetAncestor(GA_ROOT)`,
 *   `GetWindowThreadProcessId` and `QueryFullProcessImageName`, the process
 *   paired with its creation time; the foreground window and its focus for
 *   keys. Integrity levels compared before anything is sent: UIPI drops input
 *   to a higher one silently, so it is refused with that reason (`ELEVATED`).
 *   The input desktop read before each event: anything but `Default` — UAC's
 *   consent, Ctrl+Alt+Del, the lock screen — is never driven
 *   (`SECURE_DESKTOP`).
 * - The post-injection re-check (design §17 T2): the foreground window and
 *   the window under the point read again after each event; one the guard
 *   does not cover there means the event may have reached it, and the batch
 *   fails (`ROUTED_ELSEWHERE`), never "succeeded".
 * - The window table: top-level windows in Z order (`GetTopWindow`,
 *   `GW_HWNDNEXT`), the set `EnumWindows` gives, a window showing only when
 *   visible, not minimised and not cloaked (`DWMWA_CLOAKED`), its bounds the
 *   drawn ones (`DWMWA_EXTENDED_FRAME_BOUNDS`). A window whose cloaked state
 *   cannot be read is listed showing with no owner: it is never revealed and
 *   always masks what is under it.
 * - Capture: `BitBlt` of the virtual screen (`SRCCOPY | CAPTUREBLT`) into a
 *   top-down 32-bit DIB, raw BGRA to TypeScript, the table read before and
 *   after the pixels and the capture taken again while they differ.
 * - The stop chord: `RegisterHotKey` on a thread of its own with a message
 *   loop, which writes the stop into the broker's state itself (design §8).
 *
 * C# 5 only: `Add-Type` in Windows PowerShell 5.1 compiles with the .NET
 * Framework's CodeDom provider. Checked on any host by
 * test/windows-helper-text.test.ts; it runs only on Windows, and only in the
 * Windows guest until wave 6 (`YAM_WINDOWS_LIVE=1`).
 */

/** The C# the helper's program compiles with `Add-Type`. */
export const WINDOWS_HELPER_SOURCE = String.raw`
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace YamScreen {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  // The union is explicit and the outer struct sequential, so Marshal.SizeOf is right on 32- and 64-bit alike.
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO { public int cbSize; public int flags; public IntPtr hwndActive; public IntPtr hwndFocus; public IntPtr hwndCapture; public IntPtr hwndMenuOwner; public IntPtr hwndMoveSize; public IntPtr hwndCaret; public RECT rcCaret; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct PROCESSENTRY32 { public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID; public uint th32ModuleID; public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase; public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile; }
  [StructLayout(LayoutKind.Sequential)] public struct BITMAPINFOHEADER { public uint biSize; public int biWidth; public int biHeight; public ushort biPlanes; public ushort biBitCount; public uint biCompression; public uint biSizeImage; public int biXPelsPerMeter; public int biYPelsPerMeter; public uint biClrUsed; public uint biClrImportant; }
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct MONITORINFOEX { public int cbSize; public RECT rcMonitor; public RECT rcWork; public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice; }
  [StructLayout(LayoutKind.Sequential)] public struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData; public uint flags; public uint time; public IntPtr dwExtraInfo; }

  public delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  public delegate bool MonitorProc(IntPtr monitor, IntPtr dc, ref RECT box, IntPtr data);
  public delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

  public static class Native {
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int kind, out uint x, out uint y);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint count, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern short VkKeyScanW(char ch);
    [DllImport("user32.dll")] public static extern uint MapVirtualKeyW(uint code, uint kind);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr data);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr data);
    [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT box);
    [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr hwnd, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("user32.dll")] public static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint key, out byte alpha, out uint flags);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int how);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hwnd, uint msg, UIntPtr wParam, IntPtr lParam);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] public static extern int DwmGetWindowBounds(IntPtr hwnd, int attribute, out RECT value, int size);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc proc, IntPtr data);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfoW(IntPtr monitor, ref MONITORINFOEX info);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder name, ref uint size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern uint GetLongPathNameW(string shortPath, StringBuilder longPath, uint size);
    [DllImport("kernel32.dll")] public static extern bool GetProcessTimes(IntPtr process, out long creation, out long exit, out long kernel, out long user);
    [DllImport("kernel32.dll")] public static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] public static extern uint GetCurrentProcessId();
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] public static extern bool ProcessIdToSessionId(uint pid, out uint session);
    [DllImport("kernel32.dll")] public static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool Process32FirstW(IntPtr snapshot, ref PROCESSENTRY32 entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool Process32NextW(IntPtr snapshot, ref PROCESSENTRY32 entry);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] public static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr info, int length, out int needed);
    [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
    [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder info, int length, out int needed);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER info, uint usage, out IntPtr bits, IntPtr section, uint offset);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr thing);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr thing);
    [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr to, int x, int y, int width, int height, IntPtr from, int fromX, int fromY, uint rop);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")] public static extern int GetMessageW(out MSG msg, IntPtr hwnd, uint min, uint max);
    [DllImport("user32.dll")] public static extern bool PeekMessageW(out MSG msg, IntPtr hwnd, uint min, uint max, uint remove);
    [DllImport("user32.dll")] public static extern bool PostThreadMessageW(uint thread, uint msg, UIntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetWindowsHookExW(int kind, HookProc proc, IntPtr module, uint thread);
    [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandleW(string name);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] public static extern bool CloseClipboard();
    [DllImport("user32.dll")] public static extern bool EmptyClipboard();
    [DllImport("user32.dll")] public static extern IntPtr GetClipboardData(uint format);
    [DllImport("user32.dll")] public static extern IntPtr SetClipboardData(uint format, IntPtr data);
    [DllImport("user32.dll")] public static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern uint RegisterClipboardFormatW(string name);
    [DllImport("user32.dll")] public static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalAlloc(uint flags, UIntPtr size);
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr memory);
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr memory);
  }

  public static class Helper {
    // Yam's stamp on every event it sends ("YAM"), which the low-level hooks read in dwExtraInfo (CC-16).
    const long STAMP = 0x59414D;
    const int GRACE_MS = 3000;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const uint STILL_ACTIVE = 259;
    const uint TOKEN_QUERY = 0x0008;
    const int TOKEN_INTEGRITY_LEVEL = 25;
    const uint GA_ROOT = 2;
    const uint GW_HWNDNEXT = 2;
    const uint GW_OWNER = 4;
    const int GWL_STYLE = -16;
    const int GWL_EXSTYLE = -20;
    const int WS_EX_TRANSPARENT = 0x20;
    const int WS_EX_LAYERED = 0x80000;
    const int WS_CHILD = 0x40000000;
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    const int DWMWA_CLOAKED = 14;
    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_MOVE = 0x0001;
    const uint MOUSEEVENTF_WHEEL = 0x0800;
    const uint MOUSEEVENTF_HWHEEL = 0x1000;
    const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
    const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
    const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    const uint KEYEVENTF_KEYUP = 0x0002;
    const uint KEYEVENTF_UNICODE = 0x0004;
    const uint SRCCOPY = 0x00CC0020;
    const uint CAPTUREBLT = 0x40000000;
    const uint MOD_ALT = 0x1, MOD_CONTROL = 0x2, MOD_SHIFT = 0x4, MOD_NOREPEAT = 0x4000;
    const uint VK_ESCAPE = 0x1B;
    const uint WM_HOTKEY = 0x0312;
    const uint WM_APP_HOTKEY = 0x8001;
    const uint WM_APP_HOOKS = 0x8002;
    const int WH_KEYBOARD_LL = 13;
    const int WH_MOUSE_LL = 14;
    const uint LLKHF_INJECTED = 0x10;
    const uint LLMHF_INJECTED = 0x01;
    const uint CF_UNICODETEXT = 13;

    static TextWriter Out;
    static readonly object OutLock = new object();
    static JavaScriptSerializer Json;
    static Dictionary<string, object> Config = new Dictionary<string, object>();
    static uint Me;
    static string MyStart;
    static int MyIntegrity = -1;
    static string DpiAwareness = "none";
    static readonly Stopwatch Clock = Stopwatch.StartNew();
    static readonly Queue<Dictionary<string, object>> Work = new Queue<Dictionary<string, object>>();
    static readonly object WorkLock = new object();
    static volatile bool Ended;
    static volatile int CancelRun = -1;
    static volatile int RunningId = -1;
    static volatile bool ReleaseAsked;
    static long LastPhysical = long.MinValue / 2;
    static volatile string LastBy = "person";
    static volatile bool PhysicalInBatch;
    static long LastSaidPhysical;
    static bool BatchPerson;
    static string Record;
    // What is down, in the order it went down: "k<vk>" and "b<1|2|3>" (design §8), with names and button origins.
    static readonly List<string> Down = new List<string>();
    static readonly Dictionary<string, string> Names = new Dictionary<string, string>();
    static readonly Dictionary<string, POINT> Origins = new Dictionary<string, POINT>();
    // A button left down for the next call (CA-K11): which, its idle bound, and when its holder last called.
    static string Holding;
    static long HoldIdleMs;
    static long HoldTouched;
    static uint InputThread;
    static IntPtr KeyboardHook = IntPtr.Zero, MouseHook = IntPtr.Zero;
    static HookProc KeyboardProc, MouseProc;
    static readonly ManualResetEvent InputReady = new ManualResetEvent(false);
    static volatile string InputAnswer;
    static readonly Dictionary<string, string> Fingerprints = new Dictionary<string, string>();

    // ── output ────────────────────────────────────────────────────────────
    static void Say(Dictionary<string, object> message) {
      string line = Json.Serialize(message);
      lock (OutLock) { Out.Write(line); Out.Write("\n"); Out.Flush(); }
    }
    static Dictionary<string, object> D(params object[] pairs) {
      var map = new Dictionary<string, object>();
      for (int i = 0; i + 1 < pairs.Length; i += 2) map[(string)pairs[i]] = pairs[i + 1];
      return map;
    }
    static long Now() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }
    static object Get(Dictionary<string, object> map, string key) { object value; return map != null && map.TryGetValue(key, out value) ? value : null; }
    static Dictionary<string, object> Map(object value) { return value as Dictionary<string, object>; }
    static List<object> List(object value) { var list = new List<object>(); var items = value as IEnumerable; if (items == null || value is string) return list; foreach (var one in items) list.Add(one); return list; }
    static string Str(object value) { return value as string; }
    static int Int(object value, int fallback) { if (value == null) return fallback; try { return Convert.ToInt32(value, CultureInfo.InvariantCulture); } catch { return fallback; } }

    // ── start ─────────────────────────────────────────────────────────────
    public static int Run(string config, TextReader input, long startMs) {
      // Per-monitor DPI awareness v2 first (design §13.4): every coordinate below is a physical pixel.
      if (Native.SetProcessDpiAwarenessContext(new IntPtr(-4))) DpiAwareness = "per-monitor-v2";
      else if (Native.SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) DpiAwareness = "thread-per-monitor-v2";
      Json = new JavaScriptSerializer();
      Json.MaxJsonLength = int.MaxValue;
      Out = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
      try { Config = Json.Deserialize<Dictionary<string, object>>(config) ?? new Dictionary<string, object>(); } catch { Config = new Dictionary<string, object>(); }
      Me = Native.GetCurrentProcessId();
      MyStart = StartOf(Native.GetCurrentProcess());
      MyIntegrity = IntegrityOf(Native.GetCurrentProcess());
      var releaseOnly = Map(Get(Config, "releaseOnly"));
      if (releaseOnly != null) { LetGoFor(releaseOnly); RemoveNote(Str(Get(Config, "note"))); return 0; }
      LetGoOfTheDead();
      uint session, active = Native.WTSGetActiveConsoleSessionId();
      Native.ProcessIdToSessionId(Me, out session);
      Say(D("hello", true, "ok", true, "pid", (long)Me, "start", MyStart, "os", Environment.OSVersion.VersionString, "is64", Environment.Is64BitProcess,
        "integrity", MyIntegrity, "session", D("id", (long)session, "console", (long)active, "remote", Native.GetSystemMetrics(0x1000) != 0),
        "desktop", InputDesktop(), "dpi", DpiAwareness, "language", "FullLanguage", "startMs", startMs, "screen", Virtual()));
      Record = Register();
      var beat = new Thread(Beat); beat.IsBackground = true; beat.Start();
      var hotkeys = new Thread(InputLoop); hotkeys.IsBackground = true; hotkeys.Start();
      var reader = new Thread(delegate () { Read(input); }); reader.IsBackground = true; reader.Start();
      Work_();
      Finish();
      return 0;
    }

    static void Beat() { while (!Ended) { Thread.Sleep(250); Say(D("beat", Clock.ElapsedMilliseconds)); } }

    // Standard input: control lines act at once, between the events of a running batch; the rest queue.
    static void Read(TextReader input) {
      string line;
      try {
        while ((line = input.ReadLine()) != null) {
          Dictionary<string, object> request;
          try { request = Json.Deserialize<Dictionary<string, object>>(line); } catch { continue; }
          string op = Str(Get(request, "op"));
          if (op == "cancel") { CancelRun = Int(Get(request, "run"), -1); Say(D("id", Get(request, "id"), "ok", true)); continue; }
          if (op == "touch") { HoldTouched = Clock.ElapsedMilliseconds; Say(D("id", Get(request, "id"), "ok", true)); continue; }
          if (op == "release" && RunningId >= 0) { ReleaseAsked = true; }
          lock (WorkLock) { Work.Enqueue(request); Monitor.Pulse(WorkLock); }
        }
      } catch (IOException) { }
      Ended = true;
      lock (WorkLock) { Monitor.Pulse(WorkLock); }
    }

    static void Work_() {
      while (true) {
        Dictionary<string, object> request = null;
        lock (WorkLock) {
          if (Work.Count == 0 && !Ended) Monitor.Wait(WorkLock, 20);
          if (Work.Count > 0) request = Work.Dequeue();
          else if (Ended) return;
        }
        if (request == null) { KeepHolding(); continue; }
        Dictionary<string, object> answer;
        try { answer = Answer(request); } catch (Exception error) { answer = D("ok", false, "message", "The screen helper failed: " + error.Message); }
        answer["id"] = Get(request, "id");
        Say(answer);
      }
    }

    static Dictionary<string, object> Answer(Dictionary<string, object> request) {
      switch (Str(Get(request, "op"))) {
        case "monitors": return D("ok", true, "monitors", Monitors());
        case "windows": return D("ok", true, "windows", Table(Get(request, "titles") is bool && (bool)Get(request, "titles")));
        case "capture": return Capture(Str(Get(request, "monitor")) ?? "primary");
        case "pointer": { POINT p; Native.GetCursorPos(out p); return D("ok", true, "x", p.X, "y", p.Y); }
        case "focused": { IntPtr top = Native.GetForegroundWindow(); return D("ok", true, "window", top == IntPtr.Zero ? null : Row(Native.GetAncestor(top, GA_ROOT), new Snapshot(), true)); }
        case "hitTest": return HitTest(Int(Get(request, "x"), 0), Int(Get(request, "y"), 0));
        case "elementAt": return ElementAt(Int(Get(request, "x"), 0), Int(Get(request, "y"), 0), (uint)Int(Get(request, "pid"), 0));
        case "run": return RunBatch(request);
        case "release": { ReleaseAsked = false; Holding = null; var freed = ReleaseAll(); return D("ok", true, "released", freed); }
        case "grabStop": return GrabStop();
        case "watchPhysical": return WatchPhysical();
        case "clipboard": return Clipboard(request);
        case "windowStatus": return WindowStatus(Str(Get(request, "window")));
        case "changeWindow": return ChangeWindow(Str(Get(request, "window")), Map(Get(request, "change")), Map(Get(request, "guard")));
        default: return D("ok", false, "message", "The screen helper does not know that request.");
      }
    }

    // ── processes ─────────────────────────────────────────────────────────
    // One look at the process table: parents, and creation times read once each.
    class Snapshot {
      public readonly Dictionary<uint, uint> Parents = new Dictionary<uint, uint>();
      public readonly Dictionary<uint, Dictionary<string, object>> Owners = new Dictionary<uint, Dictionary<string, object>>();
      public readonly Dictionary<uint, string> Starts = new Dictionary<uint, string>();
      // Integrity levels, kept beside the owners: an owner is what the frame's table says, and this is the guard's alone.
      public readonly Dictionary<uint, int> Integrity = new Dictionary<uint, int>();
      public Snapshot() {
        IntPtr snap = Native.CreateToolhelp32Snapshot(0x2, 0);
        if (snap == new IntPtr(-1)) return;
        try {
          var entry = new PROCESSENTRY32(); entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
          if (Native.Process32FirstW(snap, ref entry)) do { Parents[entry.th32ProcessID] = entry.th32ParentProcessID; } while (Native.Process32NextW(snap, ref entry));
        } finally { Native.CloseHandle(snap); }
      }
      public string StartOf(uint pid) {
        string start;
        if (Starts.TryGetValue(pid, out start)) return start;
        IntPtr h = Native.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        start = h == IntPtr.Zero ? null : Helper.StartOf(h);
        if (h != IntPtr.Zero) Native.CloseHandle(h);
        Starts[pid] = start;
        return start;
      }
    }

    // The creation time as a FILETIME, as the broker's process table writes it (Win32_Process.CreationDate.ToFileTimeUtc()).
    static string StartOf(IntPtr process) {
      long created, exited, kernel, user;
      return Native.GetProcessTimes(process, out created, out exited, out kernel, out user) ? created.ToString(CultureInfo.InvariantCulture) : null;
    }

    // The integrity level's RID (0x2000 medium, 0x3000 high), or -1 when the token cannot be read.
    static int IntegrityOf(IntPtr process) {
      IntPtr token;
      if (!Native.OpenProcessToken(process, TOKEN_QUERY, out token)) return -1;
      try {
        int needed;
        Native.GetTokenInformation(token, TOKEN_INTEGRITY_LEVEL, IntPtr.Zero, 0, out needed);
        if (needed <= 0) return -1;
        IntPtr buffer = Marshal.AllocHGlobal(needed);
        try {
          if (!Native.GetTokenInformation(token, TOKEN_INTEGRITY_LEVEL, buffer, needed, out needed)) return -1;
          IntPtr sid = Marshal.ReadIntPtr(buffer);
          int count = Marshal.ReadByte(Native.GetSidSubAuthorityCount(sid));
          return Marshal.ReadInt32(Native.GetSidSubAuthority(sid, (uint)(count - 1)));
        } finally { Marshal.FreeHGlobal(buffer); }
      } finally { Native.CloseHandle(token); }
    }

    // Who owns a process: its pid and start, its executable, its fingerprint and ancestry; null when Windows will not say.
    static Dictionary<string, object> Owner(uint pid, Snapshot snap) {
      Dictionary<string, object> known;
      if (snap.Owners.TryGetValue(pid, out known)) return known;
      Dictionary<string, object> owner = null;
      IntPtr h = Native.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
      if (h != IntPtr.Zero) {
        try {
          owner = D("pid", (long)pid);
          string start = StartOf(h);
          if (start != null) { owner["start"] = start; snap.Starts[pid] = start; }
          var name = new StringBuilder(1024); uint size = 1024;
          if (Native.QueryFullProcessImageNameW(h, 0, name, ref size)) {
            string executable = LongPath(name.ToString(0, (int)size));
            owner["executable"] = executable;
            owner["name"] = Path.GetFileName(executable);
            string print = Fingerprint(executable);
            if (print != null) owner["fingerprint"] = print;
          }
          snap.Integrity[pid] = IntegrityOf(h);
          owner["ancestors"] = Ancestors(pid, start, snap);
        } finally { Native.CloseHandle(h); }
      }
      snap.Owners[pid] = owner;
      return owner;
    }

    // A path in long names (W5-122): QueryFullProcessImageName gives the path a process was started by, which may be by
    // short names (POWERS~1.EXE for powershell.exe), and every rule by file name — the sensitive set, the never-driven
    // prompts, a grant's name — missed it. Only a path with a ~ asks, never a share's, and a failed answer keeps the path.
    static string LongPath(string path) {
      if (path.IndexOf('~') < 0 || path.StartsWith("\\\\", StringComparison.Ordinal)) return path;
      var full = new StringBuilder(1024);
      uint got = Native.GetLongPathNameW(path, full, (uint)full.Capacity);
      return got > 0 && got < full.Capacity ? full.ToString(0, (int)got) : path;
    }

    // Every process it descends from, "pid@start", itself first. Windows does not reparent: a "parent" younger than its child is not its parent.
    static List<object> Ancestors(uint pid, string start, Snapshot snap) {
      var chain = new List<object>();
      if (start == null) return chain;
      chain.Add(pid.ToString(CultureInfo.InvariantCulture) + "@" + start);
      long childStart = long.Parse(start, CultureInfo.InvariantCulture);
      uint at = pid, parent;
      var seen = new HashSet<uint>(); seen.Add(pid);
      while (chain.Count < 64 && snap.Parents.TryGetValue(at, out parent) && parent != 0 && seen.Add(parent)) {
        string parentStart = snap.StartOf(parent);
        long value;
        if (parentStart == null || !long.TryParse(parentStart, NumberStyles.Integer, CultureInfo.InvariantCulture, out value) || value > childStart) break;
        chain.Add(parent.ToString(CultureInfo.InvariantCulture) + "@" + parentStart);
        at = parent; childStart = value;
      }
      return chain;
    }

    // An executable's fingerprint by contents (W3A-10), as executableFingerprint computes it: SHA-256 of its size, its first and last MiB.
    static string Fingerprint(string path) {
      try {
        var info = new FileInfo(path);
        string key = path + "|" + info.Length + "|" + info.LastWriteTimeUtc.Ticks;
        string known;
        if (Fingerprints.TryGetValue(key, out known)) return known;
        const int SPAN = 1 << 20;
        using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (var sha = SHA256.Create()) {
          long size = file.Length;
          byte[] head = Encoding.UTF8.GetBytes("yam-executable-v1\n" + size.ToString(CultureInfo.InvariantCulture) + "\n");
          sha.TransformBlock(head, 0, head.Length, null, 0);
          byte[] first = new byte[(int)Math.Min(SPAN, size)];
          int got = 0; while (got < first.Length) { int n = file.Read(first, got, first.Length - got); if (n <= 0) break; got += n; }
          sha.TransformBlock(first, 0, got, null, 0);
          if (size > SPAN) {
            long from = Math.Max(SPAN, size - SPAN);
            byte[] tail = new byte[size - from];
            file.Seek(from, SeekOrigin.Begin);
            got = 0; while (got < tail.Length) { int n = file.Read(tail, got, tail.Length - got); if (n <= 0) break; got += n; }
            sha.TransformBlock(tail, 0, got, null, 0);
          }
          sha.TransformFinalBlock(new byte[0], 0, 0);
          var hex = new StringBuilder(); foreach (byte b in sha.Hash) hex.Append(b.ToString("x2"));
          string value = hex.ToString().Substring(0, 32);
          if (Fingerprints.Count > 512) Fingerprints.Clear();
          Fingerprints[key] = value;
          return value;
        }
      } catch { return null; }
    }

    // ── the guard (design §12.4), as scope.ts has it ─────────────────────
    static List<string> NamesOf(Dictionary<string, object> owner) {
      var names = new List<string>();
      string executable = Str(Get(owner, "executable")), name = Str(Get(owner, "name"));
      if (executable != null) names.Add(Path.GetFileName(executable).ToLowerInvariant());
      if (!string.IsNullOrEmpty(name)) names.Add(name.ToLowerInvariant());
      return names;
    }
    static bool Has(object list, string value, StringComparison how) { foreach (var one in List(list)) if (string.Equals(one as string, value, how)) return true; return false; }
    static bool HasNumber(object list, long value) { foreach (var one in List(list)) { try { if (Convert.ToInt64(one, CultureInfo.InvariantCulture) == value) return true; } catch { } } return false; }
    // An executable's full path as the guard compares two (the contract's executableKey; W5-120): the long-path and device
    // prefixes off, every slash a backslash, a run of them one. Compared without case, as Windows' file systems compare names:
    // QueryFullProcessImageName spells a path as the process was started by it, and a person, Win32_Process and the identity
    // index each their own way, so an exclusion, a deny or the sensitive set in other case missed the window, and failed open.
    static string ExecutableKey(string path) {
      string one = path.Replace('/', '\\');
      if (one.StartsWith("\\\\?\\UNC\\", StringComparison.OrdinalIgnoreCase) || one.StartsWith("\\\\.\\UNC\\", StringComparison.OrdinalIgnoreCase)) one = "\\\\" + one.Substring(8);
      else if (one.StartsWith("\\\\?\\", StringComparison.Ordinal) || one.StartsWith("\\\\.\\", StringComparison.Ordinal)) one = one.Substring(4);
      var key = new StringBuilder(one.Length);
      for (int at = 0; at < one.Length; at++) if (at < 2 || one[at] != '\\' || one[at - 1] != '\\') key.Append(one[at]);
      return key.ToString();
    }
    static bool SameExecutable(string a, string b) { return a != null && b != null && string.Equals(ExecutableKey(a), ExecutableKey(b), StringComparison.OrdinalIgnoreCase); }
    static bool HasExecutable(object list, string value) { foreach (var one in List(list)) if (SameExecutable(one as string, value)) return true; return false; }
    static bool Named(Dictionary<string, object> owner, Dictionary<string, object> matcher) {
      if (matcher == null) return false;
      string executable = Str(Get(owner, "executable"));
      if (executable != null && HasExecutable(Get(matcher, "executables"), executable)) return true;
      foreach (var name in NamesOf(owner)) if (Has(Get(matcher, "names"), name, StringComparison.OrdinalIgnoreCase)) return true;
      return false;
    }
    static bool Within(Dictionary<string, object> owner, object roots) {
      foreach (var rootValue in List(roots)) {
        var root = Map(rootValue); if (root == null) continue;
        string pid = Convert.ToString(Get(root, "pid"), CultureInfo.InvariantCulture), start = Str(Get(root, "start"));
        foreach (var one in List(Get(owner, "ancestors"))) {
          string link = one as string; if (link == null) continue;
          if (start == null ? link.StartsWith(pid + "@", StringComparison.Ordinal) : link == pid + "@" + start) return true;
        }
      }
      return false;
    }
    static bool Excluded(Dictionary<string, object> owner, Dictionary<string, object> excluded) {
      if (owner == null || excluded == null) return false;
      if (HasNumber(Get(excluded, "pids"), Convert.ToInt64(Get(owner, "pid"), CultureInfo.InvariantCulture))) return true;
      string executable = Str(Get(owner, "executable"));
      if (executable != null && HasExecutable(Get(excluded, "executables"), executable)) return true;
      foreach (var name in NamesOf(owner)) if (Has(Get(excluded, "names"), name, StringComparison.OrdinalIgnoreCase)) return true;
      string print = Str(Get(owner, "fingerprint"));
      if (print != null && Has(Get(excluded, "fingerprints"), print, StringComparison.Ordinal)) return true;
      return Within(owner, Get(excluded, "trees")) && !Within(owner, Get(excluded, "treeExcept"));
    }
    static bool Matches(Dictionary<string, object> owner, Dictionary<string, object> matcher, Dictionary<string, object> sensitive) {
      if (owner == null || matcher == null) return false;
      if (Named(owner, Map(Get(matcher, "except")))) return false;
      if (HasNumber(Get(matcher, "pids"), Convert.ToInt64(Get(owner, "pid"), CultureInfo.InvariantCulture)) || Named(owner, matcher)) return true;
      return Get(matcher, "all") is bool && (bool)Get(matcher, "all") && !Named(owner, sensitive);
    }
    // Why a window may not be used, or null (scope.ts covers): unattributable, excluded, out-of-scope.
    static string Covers(Dictionary<string, object> owner, Dictionary<string, object> matcher, Dictionary<string, object> guard) {
      if (owner == null) return "unattributable";
      if (Excluded(owner, Map(Get(guard, "excluded")))) return "excluded";
      if (!Matches(owner, matcher, Map(Get(guard, "sensitive")))) return "out-of-scope";
      return null;
    }

    static readonly Dictionary<string, string[]> WHY = new Dictionary<string, string[]> {
      { "unattributable", new[] { "UNATTRIBUTABLE", "Yam cannot tell which application that window belongs to, so it sent nothing to it." } },
      { "excluded", new[] { "EXCLUDED", "That window belongs to an application no agent may use." } },
      { "out-of-scope", new[] { "OUT_OF_SCOPE", "That window belongs to an application you were not allowed to use." } },
    };
    const string ELEVATED_WHY = "That window belongs to a program running as administrator (or one Yam cannot read), above Yam. Windows would silently drop what Yam sent it, so Yam sent nothing.";
    const string SECURE_WHY = "Windows is showing its sign-in, lock or permission screen. Yam never types or clicks there; a person answers it. Nothing was sent.";

    // The input desktop's name: "Default" where a person's applications are; "Winlogon" and others are Windows' own.
    static string InputDesktop() {
      IntPtr desktop = Native.OpenInputDesktop(0, false, 0x0001);
      if (desktop == IntPtr.Zero) return null;
      try { var name = new StringBuilder(256); int needed; return Native.GetUserObjectInformationW(desktop, 2, name, 512, out needed) ? name.ToString() : null; }
      finally { Native.CloseDesktop(desktop); }
    }

    // A refusal of a target, or null: the guard's sets, then integrity, which UIPI would otherwise fail silently.
    static string[] Refuse(Dictionary<string, object> owner, Dictionary<string, object> matcher, Dictionary<string, object> guard, Snapshot snap) {
      string why = Covers(owner, matcher, guard);
      if (why != null) return WHY[why];
      int theirs;
      if (!snap.Integrity.TryGetValue((uint)Int(Get(owner, "pid"), 0), out theirs)) theirs = -1;
      if (theirs < 0 || MyIntegrity < 0 || theirs > MyIntegrity) return new[] { "ELEVATED", ELEVATED_WHY };
      return null;
    }

    // ── the window table ──────────────────────────────────────────────────
    static string Id(IntPtr hwnd) { return "0x" + hwnd.ToInt64().ToString("x", CultureInfo.InvariantCulture); }
    static IntPtr Hwnd(string id) { long value; return id != null && id.StartsWith("0x", StringComparison.Ordinal) && long.TryParse(id.Substring(2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out value) ? new IntPtr(value) : IntPtr.Zero; }
    static Dictionary<string, object> Box(RECT r) { return D("x", r.Left, "y", r.Top, "width", Math.Max(0, r.Right - r.Left), "height", Math.Max(0, r.Bottom - r.Top)); }
    static RECT Drawn(IntPtr hwnd) {
      RECT r;
      if (Native.DwmGetWindowBounds(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) == 0) return r;
      Native.GetWindowRect(hwnd, out r);
      return r;
    }

    // A UWP application's window is a frame ApplicationFrameHost draws, the application's own CoreWindow inside it (W5-43).
    // The frame is named by that one window's process: by the host's, a grant of Calculator never reached Calculator's
    // window, and a grant of the host would reach every UWP application at once. No CoreWindow inside (a suspended
    // application's frame), two processes' in one frame, or a host that is not the one Windows ships: the frame's own.
    static uint Framed(IntPtr hwnd, uint pid, Snapshot snap) {
      string executable = Str(Get(Owner(pid, snap), "executable"));
      if (executable == null || !string.Equals(executable, Path.Combine(Environment.SystemDirectory, "ApplicationFrameHost.exe"), StringComparison.OrdinalIgnoreCase)) return pid;
      var pids = new HashSet<uint>();
      Native.EnumChildWindows(hwnd, delegate (IntPtr child, IntPtr data) {
        var name = new StringBuilder(64);
        uint childPid;
        if (Native.GetClassNameW(child, name, 64) > 0 && name.ToString() == "Windows.UI.Core.CoreWindow" && Native.GetWindowThreadProcessId(child, out childPid) != 0 && childPid != pid) pids.Add(childPid);
        return pids.Count < 2;
      }, IntPtr.Zero);
      if (pids.Count != 1) return pid;
      foreach (uint one in pids) return one;
      return pid;
    }

    static Dictionary<string, object> Row(IntPtr hwnd, Snapshot snap, bool titles) {
      if (hwnd == IntPtr.Zero) return null;
      int cloaked;
      bool cloakRead = Native.DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, 4) == 0;
      bool visible = Native.IsWindowVisible(hwnd) && !Native.IsIconic(hwnd) && (!cloakRead || cloaked == 0);
      int ex = Native.GetWindowLongW(hwnd, GWL_EXSTYLE);
      bool opaque = true;
      if ((ex & WS_EX_LAYERED) != 0) {
        uint key, flags; byte alpha;
        // Per-pixel alpha (UpdateLayeredWindow) answers nothing here: it blends, so it is never revealed.
        opaque = Native.GetLayeredWindowAttributes(hwnd, out key, out alpha, out flags) && (flags & 0x1) == 0 && ((flags & 0x2) == 0 || alpha == 255);
      }
      var row = D("id", Id(hwnd), "bounds", Box(Drawn(hwnd)), "overrideRedirect", false, "opaque", opaque, "visible", visible);
      uint pid; Native.GetWindowThreadProcessId(hwnd, out pid);
      // A window whose cloaked state cannot be read is never revealed: it is listed with no owner, showing, so it masks what is under it.
      var owner = cloakRead ? Owner(Framed(hwnd, pid, snap), snap) : null;
      if (owner != null) row["owner"] = owner;
      if ((ex & WS_EX_LAYERED) != 0 && (ex & WS_EX_TRANSPARENT) != 0) row["inputShape"] = new object[0];
      IntPtr ownerWindow = Native.GetWindow(hwnd, GW_OWNER);
      if (ownerWindow != IntPtr.Zero) row["transientFor"] = Id(ownerWindow);
      if (titles) { var text = new StringBuilder(512); Native.GetWindowTextW(hwnd, text, 512); if (text.Length > 0) row["title"] = text.ToString(); }
      // Windows another process made inside this one (SetParent across processes): their pixels and input are their own.
      var embedded = new List<object>();
      RECT outer = Drawn(hwnd);
      Native.EnumChildWindows(hwnd, delegate (IntPtr child, IntPtr data) {
        uint childPid; Native.GetWindowThreadProcessId(child, out childPid);
        if (childPid != pid && Native.IsWindowVisible(child)) {
          RECT r; Native.GetWindowRect(child, out r);
          r.Left = Math.Max(r.Left, outer.Left); r.Top = Math.Max(r.Top, outer.Top); r.Right = Math.Min(r.Right, outer.Right); r.Bottom = Math.Min(r.Bottom, outer.Bottom);
          var one = D("id", Id(child), "box", Box(r), "opaque", (Native.GetWindowLongW(child, GWL_EXSTYLE) & WS_EX_LAYERED) == 0);
          var childOwner = Owner(childPid, snap);
          if (childOwner != null) one["owner"] = childOwner;
          embedded.Add(one);
        }
        return embedded.Count < 64;
      }, IntPtr.Zero);
      if (embedded.Count > 0) row["embedded"] = embedded;
      return row;
    }

    // Top-level windows, bottom first: the Z order walked from the top (GetWindow is the order by definition), checked against EnumWindows' set.
    static List<object> Table(bool titles) {
      var snap = new Snapshot();
      var all = new HashSet<long>();
      Native.EnumWindows(delegate (IntPtr hwnd, IntPtr data) { all.Add(hwnd.ToInt64()); return true; }, IntPtr.Zero);
      var rows = new List<object>();
      int guardCount = 0;
      for (IntPtr hwnd = Native.GetTopWindow(IntPtr.Zero); hwnd != IntPtr.Zero && guardCount < 4096; hwnd = Native.GetWindow(hwnd, GW_HWNDNEXT), guardCount++) {
        if (!all.Contains(hwnd.ToInt64())) continue;
        rows.Add(Row(hwnd, snap, titles));
      }
      rows.Reverse();
      return rows;
    }

    static Dictionary<string, object> Virtual() {
      return D("x", Native.GetSystemMetrics(76), "y", Native.GetSystemMetrics(77), "width", Native.GetSystemMetrics(78), "height", Native.GetSystemMetrics(79));
    }

    static List<object> Monitors() {
      var monitors = new List<object>();
      Native.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate (IntPtr monitor, IntPtr dc, ref RECT box, IntPtr data) {
        var info = new MONITORINFOEX(); info.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
        if (!Native.GetMonitorInfoW(monitor, ref info)) return true;
        uint dpiX = 96, dpiY = 96;
        try { Native.GetDpiForMonitor(monitor, 0, out dpiX, out dpiY); } catch { }
        bool primary = (info.dwFlags & 1) != 0;
        // Display units are physical pixels here (per-monitor v2), so a monitor's scale is 1; its DPI is said beside it.
        var row = D("id", primary ? "primary" : info.szDevice, "name", info.szDevice, "bounds", Box(info.rcMonitor), "scaleFactor", 1, "dpi", (long)dpiX, "depth", 32);
        // The primary first, as "primary" is the first monitor everywhere (EnumDisplayMonitors' order need not put it
        // there), its own szDevice its alias beside "primary", as the others are named by theirs (W5-165).
        if (primary) { row["alias"] = info.szDevice; monitors.Insert(0, row); } else monitors.Add(row);
        return true;
      }, IntPtr.Zero);
      return monitors;
    }

    static string Signature(List<object> table) {
      var text = new StringBuilder();
      foreach (var rowValue in table) { var row = Map(rowValue); text.Append(Get(row, "id")).Append(Json.Serialize(Get(row, "bounds"))).Append(Get(row, "visible")).Append(';'); }
      return text.ToString();
    }

    // One monitor's pixels, BGRA, top-down, its top-left at the monitor's origin (CA-D07), and the table that matches them:
    // read before and after, taken again while they differ.
    // The monitor a display name names (W5-165): "primary" the primary, else a monitor's id, or the primary's own szDevice.
    static Dictionary<string, object> MonitorCalled(string name) {
      foreach (var one in Monitors()) { var row = Map(one); if (Str(Get(row, "id")) == name || Str(Get(row, "alias")) == name) return row; }
      return null;
    }

    static Dictionary<string, object> Capture(string monitor) {
      var called = MonitorCalled(monitor);
      var screen = called == null ? null : Map(Get(called, "bounds"));
      if (screen == null) return D("ok", false, "message", "There is no display called " + monitor + " here.");
      for (int attempt = 0; attempt < 3; attempt++) {
        var before = Table(false);
        int x = (int)Get(screen, "x"), y = (int)Get(screen, "y"), width = (int)Get(screen, "width"), height = (int)Get(screen, "height");
        byte[] pixels = Grab(x, y, width, height);
        var after = Table(false);
        if (pixels == null) return D("ok", false, "message", "Windows did not hand Yam the screen's pixels.");
        if (Signature(before) != Signature(after)) continue;
        return D("ok", true, "bounds", screen, "bgra", Convert.ToBase64String(pixels), "windows", after);
      }
      return D("ok", false, "message", "The windows kept moving while Yam looked, so it shows nothing rather than a picture that may not match.");
    }

    static byte[] Grab(int x, int y, int width, int height) {
      IntPtr screen = Native.GetDC(IntPtr.Zero);
      IntPtr memory = Native.CreateCompatibleDC(screen);
      var info = new BITMAPINFOHEADER();
      info.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER)); info.biWidth = width; info.biHeight = -height; info.biPlanes = 1; info.biBitCount = 32;
      IntPtr bits;
      IntPtr bitmap = Native.CreateDIBSection(screen, ref info, 0, out bits, IntPtr.Zero, 0);
      try {
        if (bitmap == IntPtr.Zero) return null;
        IntPtr old = Native.SelectObject(memory, bitmap);
        bool ok = Native.BitBlt(memory, 0, 0, width, height, screen, x, y, SRCCOPY | CAPTUREBLT);
        Native.SelectObject(memory, old);
        if (!ok) return null;
        byte[] pixels = new byte[width * height * 4];
        Marshal.Copy(bits, pixels, 0, pixels.Length);
        return pixels;
      } finally {
        if (bitmap != IntPtr.Zero) Native.DeleteObject(bitmap);
        Native.DeleteDC(memory);
        Native.ReleaseDC(IntPtr.Zero, screen);
      }
    }

    // What is under a point: the top-level window, and an embedded window of another process where the deepest one is.
    static Dictionary<string, object> Under(int x, int y, Snapshot snap, out Dictionary<string, object> deepOwner) {
      var p = new POINT(); p.X = x; p.Y = y;
      IntPtr deep = Native.WindowFromPoint(p);
      deepOwner = null;
      if (deep == IntPtr.Zero) return null;
      IntPtr root = Native.GetAncestor(deep, GA_ROOT);
      var row = Row(root == IntPtr.Zero ? deep : root, snap, false);
      uint deepPid, rootPid;
      Native.GetWindowThreadProcessId(deep, out deepPid);
      Native.GetWindowThreadProcessId(root == IntPtr.Zero ? deep : root, out rootPid);
      if (deepPid != rootPid) deepOwner = Owner(deepPid, snap);
      return row;
    }

    static Dictionary<string, object> HitTest(int x, int y) {
      Dictionary<string, object> deepOwner;
      var row = Under(x, y, new Snapshot(), out deepOwner);
      return row == null ? D("ok", true) : D("ok", true, "window", row);
    }

    // ── the element at a point (design §15; CA-D06, W5-44) ─────────────────
    // UI Automation's answer at a point (AutomationElement.FromPoint), named only when it belongs to the window's own
    // application: anything else at that point is not the agent's to see. Its client is the .NET Framework's
    // UIAutomationClient, loaded by its full name when first asked and reached by reflection, never referenced at the
    // build, so the helper, and the release-only one above all, builds and runs where it will not load. It is asked on a
    // thread of its own, waited for two seconds at most: an application that does not answer holds no request, and no
    // second question is asked while the first is still out.
    const string UiaVersion = ", Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35";
    // The control types a click or a press acts on (W4-71; CC-12): a button, a box to tick, a menu's item, a link, a field, a control.
    static readonly string[] UiaActionable = { "Button", "CheckBox", "RadioButton", "SplitButton", "MenuItem", "Hyperlink", "Edit", "ComboBox", "Slider", "Spinner", "TabItem" };
    static Type UiaElement, UiaPoint;
    static object UiaWalker;
    static System.Reflection.MethodInfo UiaParent;
    static string UiaWhy;
    static Thread Asking;

    static Dictionary<string, object> ElementAt(int x, int y, uint pid) {
      if (pid == 0) return D("ok", true, "unavailable", "Yam cannot tell which application that window belongs to, so it names nothing there.");
      if (Asking != null && Asking.IsAlive) return D("ok", true, "unavailable", "Windows has not answered the last question about an element yet, so Yam cannot say which element is there.");
      Dictionary<string, object> found = null;
      var asking = new Thread(delegate () {
        try { found = AskAt(x, y, pid); } catch (Exception) { found = null; }
      });
      asking.IsBackground = true;
      asking.SetApartmentState(ApartmentState.MTA);
      Asking = asking;
      asking.Start();
      if (!asking.Join(2000)) return D("ok", true, "unavailable", "Windows did not say in time which element is there.");
      return found ?? D("ok", true, "unavailable", "UI Automation did not say what is at that point.");
    }

    // On the asking thread, the only one at a time.
    static Dictionary<string, object> AskAt(int x, int y, uint pid) {
      if (!UiaLoaded()) return D("ok", true, "unavailable", UiaWhy);
      object element = UiaElement.GetMethod("FromPoint").Invoke(null, new object[] { Activator.CreateInstance(UiaPoint, (double)x, (double)y) });
      if (element == null) return D("ok", true, "unavailable", "UI Automation did not say what is at that point.");
      if (ProcessOf(element) != pid) return D("ok", true, "unavailable", "What UI Automation found there belongs to another application, so it is not named.");
      var named = UiaNamed(element);
      if (named == null) return D("ok", true, "unavailable", "The element there does not say what it is.");
      // And the nearest one at or above it that a click acts on: a button's, where the element is its label (W4-71).
      var actionable = ActionableAt(element, pid);
      return actionable == null ? D("ok", true, "element", named) : D("ok", true, "element", named, "actionable", actionable);
    }

    static object Property(object of, string name) {
      var property = of == null ? null : of.GetType().GetProperty(name);
      return property == null ? null : property.GetValue(of, null);
    }

    static uint ProcessOf(object element) {
      object id = Property(Property(element, "Current"), "ProcessId");
      return id is int && (int)id > 0 ? (uint)(int)id : 0;
    }

    // An element's control type and name as a point answers them (design §15), or null where it does not say what it is.
    static Dictionary<string, object> UiaNamed(object element) {
      object current = Property(element, "Current");
      string role = Str(Property(Property(current, "ControlType"), "ProgrammaticName"));
      if (string.IsNullOrEmpty(role)) return null;
      if (role.StartsWith("ControlType.", StringComparison.Ordinal)) role = role.Substring("ControlType.".Length);
      if (role.Length == 0) return null;
      var named = D("role", role);
      string name = Str(Property(current, "Name")), help = Str(Property(current, "HelpText"));
      if (!string.IsNullOrEmpty(name)) named["name"] = name;
      if (!string.IsNullOrEmpty(help)) named["description"] = help;
      return named;
    }

    // The nearest element at or above one that a click or a press acts on, by the control view's parent.
    // Never past its window or its application, and never more than 12 steps up.
    static Dictionary<string, object> ActionableAt(object element, uint pid) {
      object at = element;
      for (int depth = 0; at != null && depth < 12; depth++) {
        if (ProcessOf(at) != pid) return null;
        var named = UiaNamed(at);
        string role = named == null ? null : Str(named["role"]);
        if (role == "Window") return null;
        if (role != null && Array.IndexOf(UiaActionable, role) >= 0) return named;
        at = UiaParent.Invoke(UiaWalker, new object[] { at });
      }
      return null;
    }

    static bool UiaLoaded() {
      if (UiaElement != null) return true;
      if (UiaWhy != null) return false;
      try {
        var client = System.Reflection.Assembly.Load("UIAutomationClient" + UiaVersion);
        var bases = System.Reflection.Assembly.Load("WindowsBase" + UiaVersion);
        var walker = client.GetType("System.Windows.Automation.TreeWalker", true);
        var element = client.GetType("System.Windows.Automation.AutomationElement", true);
        var field = walker.GetField("ControlViewWalker");
        UiaWalker = field != null ? field.GetValue(null) : walker.GetProperty("ControlViewWalker").GetValue(null, null);
        UiaParent = walker.GetMethod("GetParent", new Type[] { element });
        UiaPoint = bases.GetType("System.Windows.Point", true);
        if (UiaWalker == null || UiaParent == null || element.GetMethod("FromPoint") == null) throw new InvalidOperationException("its client is not the one Yam knows");
        UiaElement = element;
        return true;
      } catch (Exception error) {
        UiaWhy = "Windows UI Automation would not load, so Yam cannot say which element is there: " + error.Message;
        return false;
      }
    }

    // The window that has the keyboard: the foreground window, and the focus inside it where another process's window has it.
    static Dictionary<string, object> KeyTarget(Snapshot snap, out Dictionary<string, object> focusOwner) {
      focusOwner = null;
      IntPtr top = Native.GetForegroundWindow();
      if (top == IntPtr.Zero) return null;
      uint pid; uint thread = Native.GetWindowThreadProcessId(top, out pid);
      var info = new GUITHREADINFO(); info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
      if (Native.GetGUIThreadInfo(thread, ref info) && info.hwndFocus != IntPtr.Zero) {
        uint focusPid; Native.GetWindowThreadProcessId(info.hwndFocus, out focusPid);
        if (focusPid != pid) focusOwner = Owner(focusPid, snap);
      }
      return Row(Native.GetAncestor(top, GA_ROOT), snap, false);
    }

    // ── the stop (design §8) ──────────────────────────────────────────────
    static string StopPath(string state) { return state == null ? null : Path.Combine(Path.Combine(state, "access"), "stop.json"); }
    static bool StoppedByFile() {
      if (BatchPerson) return false;
      string path = StopPath(Str(Get(Config, "state")));
      if (path == null || !File.Exists(path)) return Directory.Exists(path ?? "");
      try {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) return true;
        var state = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
        if (state == null || Int(Get(state, "schemaVersion"), 0) != 1) return true;
        if (Get(state, "global") is bool && (bool)Get(state, "global")) return true;
        var mine = new List<string>();
        foreach (var one in List(Get(Config, "principals"))) if (one is string) mine.Add((string)one);
        string principal = Str(Get(Config, "principal")); if (principal != null) mine.Add(principal);
        foreach (var one in List(Get(state, "agents"))) if (one is string && mine.Contains((string)one)) return true;
        return false;
      } catch { return true; }
    }

    // Widen the stop on disk, as writeStop does: never narrow it (the stop chord's own write, asking no broker).
    static bool WriteStop(string by, string into) {
      string path = StopPath(into);
      if (path == null) return false;
      Directory.CreateDirectory(Path.GetDirectoryName(path));
      Dictionary<string, object> was = null;
      try { if (File.Exists(path)) was = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8)); } catch { was = null; }
      if (was != null && Int(Get(was, "schemaVersion"), 0) != 1) was = null;
      var agents = new List<object>(); foreach (var one in List(Get(was, "agents"))) if (one is string) agents.Add(one);
      var state = D("schemaVersion", 1, "global", true, "agents", agents, "by", by, "at", DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture));
      if (Get(was, "configurations") is Dictionary<string, object>) state["configurations"] = Get(was, "configurations");
      string temporary = path + "." + Me + "." + Now() + ".tmp";
      File.WriteAllText(temporary, Json.Serialize(state) + "\n", new UTF8Encoding(false));
      if (File.Exists(path)) File.Replace(temporary, path, null); else File.Move(temporary, path);
      return true;
    }

    // Every broker state the stop registry names whose broker still runs, as yam stop finds them (design §8; W3B-69, W5-42):
    // read here, asked of no broker. A link, a record past 64 KiB or one that will not parse is passed over; the registry is never changed.
    static List<string> RegisteredStates() {
      var states = new List<string>();
      string registry = Str(Get(Config, "registry"));
      if (registry == null || !Directory.Exists(registry)) return states;
      string[] files;
      try { files = Directory.GetFiles(registry, "*.json"); } catch { return states; }
      Array.Sort(files, StringComparer.Ordinal);
      foreach (string file in files) {
        if (states.Count >= 64) break;
        try {
          var info = new FileInfo(file);
          if ((info.Attributes & FileAttributes.ReparsePoint) != 0 || info.Length > 64 * 1024) continue;
          var entry = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
          int pid = Int(Get(entry, "pid"), 0);
          string state = Str(Get(entry, "stateDir"));
          if (pid <= 0 || string.IsNullOrEmpty(state) || !Running((uint)pid)) continue;
          if (!states.Contains(state)) states.Add(state);
        } catch { }
      }
      return states;
    }

    // Whether a process runs: not when Windows says it exited or there is no such process; yes when it will not say (another account's).
    static bool Running(uint pid) {
      IntPtr h = Native.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
      if (h == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5;
      try { uint code; return !Native.GetExitCodeProcess(h, out code) || code == STILL_ACTIVE; } finally { Native.CloseHandle(h); }
    }

    // The chord (design §8): this broker's stop first, then every other state the registry names, as yam stop does (W3B-69, W5-42).
    // With two brokers the chord stopped only its own. One state that will not take the stop keeps none of the rest from theirs (W1B-11).
    // Their helpers read the stop between events and every 10 ms in a wait; Windows has no signal to hurry them.
    static void StopEveryBroker() {
      string own = Str(Get(Config, "state"));
      bool wrote = false;
      try { wrote = WriteStop("chord", own); } catch { }
      string ownFull = null;
      try { if (own != null) ownFull = Path.GetFullPath(own); } catch { }
      var states = new List<object>();
      foreach (string state in RegisteredStates()) {
        try {
          if (ownFull != null && string.Equals(Path.GetFullPath(state), ownFull, StringComparison.OrdinalIgnoreCase)) continue;
          if (WriteStop("chord", state)) states.Add(state);
        } catch { }
      }
      Say(D("event", "stopped", "by", "chord", "wrote", wrote, "states", states, "at", Now()));
    }

    static string Register() {
      string state = Str(Get(Config, "state"));
      if (state == null) return null;
      string folder = Path.Combine(state, "helpers");
      Directory.CreateDirectory(folder);
      string path = Path.Combine(folder, Me + ".json");
      File.WriteAllText(path, Json.Serialize(D("pid", (long)Me, "kind", "windows", "startedAt", DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture), "start", MyStart)) + "\n", new UTF8Encoding(false));
      return path;
    }

    static void Finish() {
      ReleaseAll();
      int linger = Int(Get(Config, "lingerMs"), 0);
      if (linger > 0) { Say(D("event", "released-on-close", "at", Now())); Thread.Sleep(linger); }
      if (Record != null) { try { File.Delete(Record); } catch { } }
    }

    // ── the stop chord and a person's hand, on a thread with a message loop ──
    static void InputLoop() {
      InputThread = Native.GetCurrentThreadId();
      MSG msg;
      // PeekMessage makes the thread's queue, so a request posted to it from now on is kept: say so, then wait for requests.
      Native.PeekMessageW(out msg, IntPtr.Zero, 0, 0, 0);
      InputReady.Set();
      while (Native.GetMessageW(out msg, IntPtr.Zero, 0, 0) > 0) {
        if (msg.message == WM_HOTKEY) { StopEveryBroker(); StopPressed(); }
        else if (msg.message == WM_APP_HOTKEY) {
          bool ok = Native.RegisterHotKey(IntPtr.Zero, 1, MOD_CONTROL | MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_ESCAPE);
          InputAnswer = ok ? "registered" : "taken:" + Marshal.GetLastWin32Error();
          InputReady.Set();
        } else if (msg.message == WM_APP_HOOKS) {
          if (KeyboardHook == IntPtr.Zero) {
            KeyboardProc = OnKeyboard; MouseProc = OnMouse;
            IntPtr module = Native.GetModuleHandleW(null);
            KeyboardHook = Native.SetWindowsHookExW(WH_KEYBOARD_LL, KeyboardProc, module, 0);
            MouseHook = Native.SetWindowsHookExW(WH_MOUSE_LL, MouseProc, module, 0);
          }
          InputAnswer = KeyboardHook != IntPtr.Zero && MouseHook != IntPtr.Zero ? "watching" : "no-hooks:" + Marshal.GetLastWin32Error();
          InputReady.Set();
        }
      }
    }

    static string AskInputThread(uint message) {
      InputReady.WaitOne(2000);
      InputReady.Reset();
      InputAnswer = null;
      if (!Native.PostThreadMessageW(InputThread, message, UIntPtr.Zero, IntPtr.Zero)) return null;
      InputReady.WaitOne(2000);
      return InputAnswer;
    }

    static Dictionary<string, object> GrabStop() {
      string answer = AskInputThread(WM_APP_HOTKEY);
      if (answer == "registered") return D("ok", true, "registered", true);
      return D("ok", true, "registered", false, "reason", "Another program already uses Ctrl+Alt+Shift+Esc, so it does not stop Yam here; Stop in the Yam app, Access and yam stop still do.");
    }

    static Dictionary<string, object> WatchPhysical() {
      string answer = AskInputThread(WM_APP_HOOKS);
      if (answer == "watching") return D("ok", true, "watching", true, "programs", D("watching", true));
      return D("ok", true, "watching", false, "reason", "Windows did not let Yam watch the keyboard and mouse, so a person's hand cannot be told from Yam's here.");
    }

    // What the hooks hear: not injected is a person's; injected without Yam's stamp is another program's (W4-51); Yam's own is nothing.
    static void Heard(string kind, bool injected, long extra) {
      if (injected && extra == STAMP) return;
      Interlocked.Exchange(ref LastPhysical, Clock.ElapsedMilliseconds);
      LastBy = injected ? "another-program" : "person";
      if (RunningId >= 0 && !BatchPerson) PhysicalInBatch = true;
      long now = Clock.ElapsedMilliseconds;
      if (now - Interlocked.Read(ref LastSaidPhysical) >= 100) {
        Interlocked.Exchange(ref LastSaidPhysical, now);
        var said = D("event", "physical", "kind", kind, "at", Now());
        if (injected) said["by"] = "another-program";
        Say(said);
      }
    }
    static IntPtr OnKeyboard(int code, IntPtr wParam, IntPtr lParam) {
      if (code >= 0) { var info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT)); Heard("key", (info.flags & LLKHF_INJECTED) != 0, info.dwExtraInfo.ToInt64()); }
      return Native.CallNextHookEx(KeyboardHook, code, wParam, lParam);
    }
    static IntPtr OnMouse(int code, IntPtr wParam, IntPtr lParam) {
      if (code >= 0) {
        var info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
        int message = wParam.ToInt32();
        string kind = message == 0x0200 ? "motion" : message == 0x020A || message == 0x020E ? "scroll" : "button";
        Heard(kind, (info.flags & LLMHF_INJECTED) != 0, info.dwExtraInfo.ToInt64());
      }
      return Native.CallNextHookEx(MouseHook, code, wParam, lParam);
    }

    static bool PersonPausing() {
      if (BatchPerson) return false;
      return Clock.ElapsedMilliseconds - Interlocked.Read(ref LastPhysical) < GRACE_MS;
    }
    static string PersonWhy() {
      return LastBy == "another-program"
        ? "Another program on this computer is sending keys or clicks. Nothing more was sent; try again once it has stopped for 3 seconds."
        : "Someone at this computer is using its keyboard or mouse. Nothing more was sent; try again once they have stopped for 3 seconds.";
    }
    static void StopPressed() { CancelRun = RunningId; }

    // ── injection ─────────────────────────────────────────────────────────
    static INPUT KeyInput(ushort vk, ushort scan, uint flags) {
      var input = new INPUT(); input.type = INPUT_KEYBOARD;
      input.u.ki.wVk = vk; input.u.ki.wScan = scan; input.u.ki.dwFlags = flags; input.u.ki.dwExtraInfo = new IntPtr(STAMP);
      return input;
    }
    static INPUT MouseInput(int dx, int dy, uint data, uint flags) {
      var input = new INPUT(); input.type = INPUT_MOUSE;
      input.u.mi.dx = dx; input.u.mi.dy = dy; input.u.mi.mouseData = data; input.u.mi.dwFlags = flags; input.u.mi.dwExtraInfo = new IntPtr(STAMP);
      return input;
    }
    static bool Send(params INPUT[] inputs) { return Native.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) == inputs.Length; }

    // A pixel of the virtual screen as SendInput's 0–65535 over the whole virtual desk, both edges reachable.
    static INPUT MoveTo(int x, int y) {
      var screen = Virtual();
      int left = (int)Get(screen, "x"), top = (int)Get(screen, "y"), width = (int)Get(screen, "width"), height = (int)Get(screen, "height");
      int dx = (int)Math.Round((x - left) * 65535.0 / Math.Max(1, width - 1));
      int dy = (int)Math.Round((y - top) * 65535.0 / Math.Max(1, height - 1));
      return MouseInput(dx, dy, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK);
    }

    static readonly Dictionary<string, int> BUTTONS = new Dictionary<string, int> { { "left", 1 }, { "middle", 2 }, { "right", 3 } };
    static uint ButtonFlag(int button, bool down) {
      if (button == 1) return down ? 0x0002u : 0x0004u;
      if (button == 3) return down ? 0x0008u : 0x0010u;
      return down ? 0x0020u : 0x0040u;
    }
    static readonly string[] BUTTON_NAMES = { "", "button 1", "button 2", "button 3" };

    // Keysyms as the contract names them (X's), to virtual keys: a key Windows has by that name, or a character VkKeyScan places.
    static readonly Dictionary<string, int> VK = new Dictionary<string, int> {
      { "BackSpace", 0x08 }, { "Tab", 0x09 }, { "ISO_Left_Tab", 0x09 }, { "Return", 0x0D }, { "KP_Enter", 0x0D }, { "Pause", 0x13 }, { "Caps_Lock", 0x14 },
      { "Escape", 0x1B }, { "space", 0x20 }, { "Page_Up", 0x21 }, { "Prior", 0x21 }, { "Page_Down", 0x22 }, { "Next", 0x22 }, { "End", 0x23 }, { "Home", 0x24 },
      { "Left", 0x25 }, { "Up", 0x26 }, { "Right", 0x27 }, { "Down", 0x28 }, { "Print", 0x2C }, { "Insert", 0x2D }, { "Delete", 0x2E }, { "Help", 0x2F },
      { "Super_L", 0x5B }, { "Super_R", 0x5C }, { "Menu", 0x5D }, { "Num_Lock", 0x90 }, { "Scroll_Lock", 0x91 },
      { "Shift_L", 0xA0 }, { "Shift_R", 0xA1 }, { "Control_L", 0xA2 }, { "Control_R", 0xA3 }, { "Alt_L", 0xA4 }, { "Alt_R", 0xA5 }, { "Meta_L", 0xA4 }, { "Meta_R", 0xA5 },
      { "KP_Multiply", 0x6A }, { "KP_Add", 0x6B }, { "KP_Subtract", 0x6D }, { "KP_Decimal", 0x6E }, { "KP_Divide", 0x6F },
      { "semicolon", 0xBA }, { "equal", 0xBB }, { "comma", 0xBC }, { "minus", 0xBD }, { "period", 0xBE }, { "slash", 0xBF }, { "grave", 0xC0 },
      { "bracketleft", 0xDB }, { "backslash", 0xDC }, { "bracketright", 0xDD }, { "apostrophe", 0xDE },
    };
    static readonly HashSet<int> EXTENDED = new HashSet<int> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2C, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0x6F, 0x90, 0xA3, 0xA5 };
    static readonly HashSet<int> MODIFIERS = new HashSet<int> { 0xA0, 0xA1, 0xA2, 0xA3, 0xA4, 0xA5, 0x5B, 0x5C };

    // A keysym's virtual key, or -1. Letters, digits and F-keys by rule; a single character by VkKeyScan with no modifier needed.
    static int VirtualKey(string keysym) {
      int vk;
      if (VK.TryGetValue(keysym, out vk)) return vk;
      if (keysym.Length == 1) {
        char c = keysym[0];
        if (c >= 'a' && c <= 'z') return c - 32;
        if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return c;
        short scan = Native.VkKeyScanW(c);
        if (scan != -1 && (scan >> 8) == 0) return scan & 0xFF;
        return -1;
      }
      if (keysym.Length >= 2 && keysym[0] == 'F') { int n; if (int.TryParse(keysym.Substring(1), out n) && n >= 1 && n <= 24) return 0x6F + n; }
      if (keysym.StartsWith("KP_", StringComparison.Ordinal) && keysym.Length == 4 && char.IsDigit(keysym[3])) return 0x60 + (keysym[3] - '0');
      return -1;
    }

    // ── what is down, and its note (W3A-30) ──────────────────────────────
    static string NotePath(uint pid) { string state = Str(Get(Config, "state")); return state == null ? null : Path.Combine(Path.Combine(state, "windows-pressed"), pid + ".json"); }
    static void Note() {
      string path = NotePath(Me);
      if (path == null) return;
      if (Down.Count == 0) { RemoveNote(path); return; }
      var keys = new List<object>(); var buttons = new List<object>(); var names = new List<object>(); var drags = new List<object>();
      foreach (var one in Down) {
        if (one[0] == 'k') keys.Add(int.Parse(one.Substring(1), CultureInfo.InvariantCulture)); else buttons.Add(int.Parse(one.Substring(1), CultureInfo.InvariantCulture));
        string name; names.Add(Names.TryGetValue(one, out name) ? name : one);
        POINT at; if (Origins.TryGetValue(one, out at)) drags.Add(D("button", int.Parse(one.Substring(1), CultureInfo.InvariantCulture), "origin", new object[] { at.X, at.Y }));
      }
      Directory.CreateDirectory(Path.GetDirectoryName(path));
      File.WriteAllText(path, Json.Serialize(D("pid", (long)Me, "start", MyStart, "keys", keys, "buttons", buttons, "names", names, "drags", drags)) + "\n", new UTF8Encoding(false));
    }
    static void RemoveNote(string path) { if (path == null) return; try { File.Delete(path); } catch { } }

    static void Pressed(string key, string name) { Say(D("p", key, "n", name)); Down.Add(key); Names[key] = name; Note(); }
    static void Released(string key) { Down.Remove(key); Names.Remove(key); Origins.Remove(key); Say(D("r", key)); Note(); }

    static bool KeyDown(int vk, string name) {
      Pressed("k" + vk, name);
      return Send(KeyInput((ushort)vk, (ushort)Native.MapVirtualKeyW((uint)vk, 0), EXTENDED.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0));
    }
    static bool KeyUp(int vk) {
      bool sent = Send(KeyInput((ushort)vk, (ushort)Native.MapVirtualKeyW((uint)vk, 0), KEYEVENTF_KEYUP | (EXTENDED.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0)));
      Released("k" + vk);
      return sent;
    }
    static bool ButtonDown(int button, int x, int y) {
      Pressed("b" + button, BUTTON_NAMES[button]);
      var at = new POINT(); at.X = x; at.Y = y; Origins["b" + button] = at;
      Say(D("d", "b" + button, "o", new object[] { x, y }));
      Note();
      return Send(MouseInput(0, 0, 0, ButtonFlag(button, true)));
    }
    static bool ButtonUp(int button) { bool sent = Send(MouseInput(0, 0, 0, ButtonFlag(button, false))); Released("b" + button); return sent; }

    // Everything down let go of: a button where it went down (a refused drag is let go of at its origin, design §12.1), keys last pressed first.
    static Dictionary<string, object> ReleaseAll() {
      var keys = new List<object>(); var buttons = new List<object>();
      var order = new List<string>(Down); order.Reverse();
      foreach (var one in order) {
        string name; Names.TryGetValue(one, out name);
        if (one[0] == 'b') {
          POINT at; if (Origins.TryGetValue(one, out at)) Send(MoveTo(at.X, at.Y));
          ButtonUp(int.Parse(one.Substring(1), CultureInfo.InvariantCulture)); buttons.Add(name ?? one);
        } else { KeyUp(int.Parse(one.Substring(1), CultureInfo.InvariantCulture)); keys.Add(name ?? one); }
      }
      if (keys.Count + buttons.Count > 0) Say(D("r", "*"));
      Holding = null;
      return D("keys", keys, "buttons", buttons);
    }

    // A dead helper's presses, from its own note: let go of by this one (the release-only replacement, design §8).
    static void LetGoFor(Dictionary<string, object> what) {
      foreach (var drag in List(Get(what, "drags"))) { var origin = List(Get(Map(drag), "origin")); if (origin.Count == 2) Send(MoveTo(Int(origin[0], 0), Int(origin[1], 0))); }
      foreach (var button in List(Get(what, "buttons"))) Send(MouseInput(0, 0, 0, ButtonFlag(Int(button, 1), false)));
      foreach (var key in List(Get(what, "keys"))) { int vk = Int(key, 0); if (vk > 0) Send(KeyInput((ushort)vk, (ushort)Native.MapVirtualKeyW((uint)vk, 0), KEYEVENTF_KEYUP | (EXTENDED.Contains(vk) ? KEYEVENTF_EXTENDEDKEY : 0))); }
    }
    // Notes whose helper is gone — no process, or another with its pid — let go of and removed as this helper starts (W3A-30).
    static void LetGoOfTheDead() {
      string state = Str(Get(Config, "state"));
      if (state == null) return;
      string folder = Path.Combine(state, "windows-pressed");
      if (!Directory.Exists(folder)) return;
      foreach (var path in Directory.GetFiles(folder, "*.json")) {
        try {
          var note = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
          uint pid = (uint)Int(Get(note, "pid"), 0);
          IntPtr h = Native.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
          bool alive = false;
          if (h != IntPtr.Zero) { uint code; alive = Native.GetExitCodeProcess(h, out code) && code == 259 && StartOf(h) == Str(Get(note, "start")); Native.CloseHandle(h); }
          if (alive) continue;
          LetGoFor(note);
          File.Delete(path);
        } catch { }
      }
    }

    // ── a batch ───────────────────────────────────────────────────────────
    class Stop : Exception { public readonly Dictionary<string, object> Outcome; public Stop(Dictionary<string, object> outcome) { Outcome = outcome; } }
    static Dictionary<string, object> Refused(int index, string type, string code, string reason) { return D("index", index, "type", type, "status", "refused", "code", code, "reason", reason); }
    static Dictionary<string, object> Failed(int index, string type, string code, string reason) { return D("index", index, "type", type, "status", "failed", "code", code, "reason", reason); }

    static void Between(int index, string type) {
      if (CancelRun == RunningId) throw new Stop(Failed(index, type, "CANCELLED", "Cancelled. Nothing more was sent."));
      if (ReleaseAsked) throw new Stop(Failed(index, type, "CANCELLED", "Everything was let go of, as asked. Nothing more was sent."));
      if (StoppedByFile()) throw new Stop(Refused(index, type, "ACCESS_STOPPED", "Agents were stopped by a person. Nothing more was sent."));
      if (PhysicalInBatch || PersonPausing()) throw new Stop(Refused(index, type, "CONTROL_BUSY", PersonWhy()));
      if (InputDesktop() != "Default") throw new Stop(Refused(index, type, "SECURE_DESKTOP", SECURE_WHY));
    }
    static void Wait(int index, string type, int ms) {
      var until = Clock.ElapsedMilliseconds + ms;
      while (Clock.ElapsedMilliseconds < until) { Between(index, type); Thread.Sleep((int)Math.Max(1, Math.Min(10, until - Clock.ElapsedMilliseconds))); }
    }

    // Before a pointer event: the window under the point, checked against the pointer set, its integrity and what the frame recorded there.
    static Dictionary<string, object> CheckPoint(int index, string type, int x, int y, Dictionary<string, object> guard, Dictionary<string, object> expect) {
      var snap = new Snapshot();
      Dictionary<string, object> deepOwner;
      var row = Under(x, y, snap, out deepOwner);
      var owner = row == null ? null : Map(Get(row, "owner"));
      string[] no = Refuse(owner, Map(Get(guard, "pointer")), guard, snap);
      if (no == null && deepOwner != null) no = Refuse(deepOwner, Map(Get(guard, "pointer")), guard, snap);
      if (no != null) throw new Stop(Refused(index, type, no[0], no[1]));
      if (expect != null) {
        var expected = Map(Get(expect, "owner"));
        string window = Str(Get(expect, "window"));
        bool same = expected == null ? owner == null
          : owner != null && Int(Get(expected, "pid"), -1) == Int(Get(owner, "pid"), -2) && (Get(expected, "start") == null || Str(Get(expected, "start")) == Str(Get(owner, "start")));
        if (!same || (window != null && window != Str(Get(row, "id")))) {
          var stale = Refused(index, type, "STALE_REFERENCE", "Something else is at that point than in the screenshot. Take a new screenshot and point into it. Nothing was sent.");
          stale["next"] = D("kind", "screenshot"); stale["details"] = D("kind", "frame");
          throw new Stop(stale);
        }
      }
      return row;
    }

    /*
     * Whether a key event's chord (its index in chords; -1: the event's own) is one the computer keeps for itself
     * (input.system), as the batch marks it (YB-29). SendInput puts it in the input stream as a keyboard does, so the
     * shell acts on it (the Start menu, Run): it reaches no window, so the window with the keyboard does not judge it,
     * before or after, and the window the shell opens for it taking the keyboard is not the keys going astray.
     */
    static bool SystemChord(Dictionary<string, object> e, int chord) {
      var mark = Get(e, "system");
      if (chord < 0) return mark is bool && (bool)mark;
      var marks = List(mark);
      return chord < marks.Count && marks[chord] is bool && (bool)marks[chord];
    }

    // Before a key: the window that has the keyboard, checked against the keyboard set and its integrity.
    static Dictionary<string, object> CheckKeys(int index, string type, Dictionary<string, object> guard) {
      Dictionary<string, object> focusOwner;
      var snap = new Snapshot();
      var row = KeyTarget(snap, out focusOwner);
      var owner = row == null ? null : Map(Get(row, "owner"));
      string[] no = Refuse(owner, Map(Get(guard, "keyboard")), guard, snap);
      if (no == null && focusOwner != null) no = Refuse(focusOwner, Map(Get(guard, "keyboard")), guard, snap);
      if (no != null) throw new Stop(Refused(index, type, no[0], no[1]));
      return row;
    }

    // After an event: the same reading again. Another window the guard does not cover there now may have had it (design §17 T2).
    static void Recheck(int index, string type, Dictionary<string, object> before, Dictionary<string, object> guard, bool pointer, int x, int y) {
      Dictionary<string, object> other;
      var snap = new Snapshot();
      var now = pointer ? Under(x, y, snap, out other) : KeyTarget(snap, out other);
      if (now == null || before == null || Str(Get(now, "id")) == Str(Get(before, "id"))) return;
      if (Refuse(Map(Get(now, "owner")), Map(Get(guard, pointer ? "pointer" : "keyboard")), guard, snap) == null) return;
      throw new Stop(Failed(index, type, "ROUTED_ELSEWHERE", pointer
        ? "Another window came under the pointer as Yam clicked, so the click may have reached it. Nothing more was sent."
        : "Another window took the keyboard as Yam typed, so the keys may have reached it. Nothing more was sent."));
    }

    static void PressChord(int index, string type, List<object> keysyms, List<int> pressed) {
      foreach (var one in keysyms) {
        int vk = VirtualKey(Convert.ToString(one, CultureInfo.InvariantCulture));
        if (vk < 0) throw new Stop(Refused(index, type, "CANNOT_TYPE", "This keyboard has no " + one + " key. Nothing was sent."));
        if (!KeyDown(vk, Convert.ToString(one, CultureInfo.InvariantCulture))) throw new Stop(Failed(index, type, "DRIVER_FAILED", "Windows did not take the key."));
        pressed.Add(vk);
      }
    }
    static void LetGoKeys(List<int> pressed) { for (int i = pressed.Count - 1; i >= 0; i--) KeyUp(pressed[i]); pressed.Clear(); }

    // A modifier down that this helper did not press: a person's Shift would change what is typed.
    static List<string> HeldByOthers() {
      var held = new List<string>();
      foreach (var pair in new[] { new KeyValuePair<int, string>(0x10, "Shift"), new KeyValuePair<int, string>(0x11, "Control"), new KeyValuePair<int, string>(0x12, "Alt") }) {
        if ((Native.GetAsyncKeyState(pair.Key) & 0x8000) == 0) continue;
        bool ours = false; foreach (var one in Down) if (one[0] == 'k' && MODIFIERS.Contains(int.Parse(one.Substring(1), CultureInfo.InvariantCulture))) ours = true;
        if (!ours) held.Add(pair.Value);
      }
      return held;
    }

    static Dictionary<string, object> RunBatch(Dictionary<string, object> request) {
      RunningId = Int(Get(request, "id"), -1);
      PhysicalInBatch = false;
      ReleaseAsked = false;
      BatchPerson = Get(request, "person") is bool && (bool)Get(request, "person");
      var guard = Map(Get(request, "guard")) ?? new Dictionary<string, object>();
      var events = List(Get(request, "events"));
      int typingDelay = Int(Get(request, "typingDelayMs"), 8);
      var hold = Map(Get(request, "hold"));
      var outcomes = new List<object>();
      int at = 0;
      try {
        for (; at < events.Count; at++) {
          var e = Map(events[at]);
          string type = Str(Get(e, "type"));
          Say(D("e", at));
          if (Holding != null && !(type == "move" || type == "wait" || (type == "up" && "b" + BUTTONS[Str(Get(e, "button")) ?? "left"] == Holding))) {
            string carried = Holding; Holding = null; ReleaseAll();
            throw new Stop(Refused(at, type, "BUTTON_HELD", "The " + (carried == "b3" ? "right" : carried == "b2" ? "middle" : "left") + " mouse button is held down from your last call, so only moving the pointer, waiting or letting go of the button can come next. Yam let go of it where it was pressed, so nothing was dropped."));
          }
          Between(at, type);
          int typed = Event(at, type, e, guard, typingDelay);
          var done = D("index", at, "type", type, "status", "succeeded");
          if (type == "type") done["typed"] = typed;
          outcomes.Add(done);
        }
      } catch (Stop stop) {
        outcomes.Add(stop.Outcome);
        for (int rest = at + 1; rest < events.Count; rest++) outcomes.Add(D("index", rest, "type", Str(Get(Map(events[rest]), "type")), "status", "not-run"));
        ReleaseAll();
        RunningId = -1;
        return D("ok", true, "outcomes", outcomes);
      }
      var buttonsDown = Down.FindAll(delegate (string one) { return one[0] == 'b'; });
      var keysDown = Down.FindAll(delegate (string one) { return one[0] == 'k'; });
      var answer = D("ok", true, "outcomes", outcomes);
      if (hold != null && buttonsDown.Count == 1 && keysDown.Count == 0) {
        Holding = buttonsDown[0]; HoldIdleMs = Int(Get(hold, "idleMs"), 10000); HoldTouched = Clock.ElapsedMilliseconds;
        POINT origin = Origins[Holding];
        string button = Holding == "b3" ? "right" : Holding == "b2" ? "middle" : "left";
        answer["held"] = new object[] { D("button", button, "origin", D("x", origin.X, "y", origin.Y)) };
      } else ReleaseAll();
      RunningId = -1;
      return answer;
    }

    // A held button's bounds, kept by the helper while its owner's loop is blocked (CA-K11): idle, a stop, a person's hand.
    static void KeepHolding() {
      if (Holding == null) return;
      string why = null;
      if (Clock.ElapsedMilliseconds - HoldTouched > HoldIdleMs) why = "idle";
      else if (StoppedByFile()) why = "stopped";
      else if (PersonPausing()) why = "person";
      if (why == null) return;
      ReleaseAll();
      Say(D("event", why == "stopped" ? "stopped" : "let-go", "why", why, "at", Now()));
    }

    // One event, guarded where it is sent, and read again after it. Answers the characters typed for a type event.
    static int Event(int index, string type, Dictionary<string, object> e, Dictionary<string, object> guard, int typingDelay) {
      var mods = new List<int>();
      try {
        switch (type) {
          case "wait": Wait(index, type, Int(Get(e, "durationMs"), 0)); return 0;
          case "move": {
            var p = Map(Get(e, "at")); int x = Int(Get(p, "x"), 0), y = Int(Get(p, "y"), 0);
            var row = CheckPoint(index, type, x, y, guard, Map(Get(e, "expect")));
            if (!Send(MoveTo(x, y))) throw new Stop(Failed(index, type, "DRIVER_FAILED", "Windows did not take the pointer's move."));
            Recheck(index, type, row, guard, true, x, y);
            return 0;
          }
          case "click": case "down": case "up": case "scroll": {
            var p = Map(Get(e, "at"));
            POINT here; Native.GetCursorPos(out here);
            int x = p == null ? here.X : Int(Get(p, "x"), 0), y = p == null ? here.Y : Int(Get(p, "y"), 0);
            int button = BUTTONS[Str(Get(e, "button")) ?? "left"];
            if (type == "up" && !Down.Contains("b" + button)) throw new Stop(Refused(index, type, "NOT_HELD", "The " + (Str(Get(e, "button")) ?? "left") + " mouse button is not down, so there was nothing to let go of. Nothing was sent."));
            var row = CheckPoint(index, type, x, y, guard, Map(Get(e, "expect")));
            if (Get(e, "modifiers") != null) { CheckKeys(index, type, guard); PressChord(index, type, List(Get(e, "modifiers")), mods); }
            Send(MoveTo(x, y));
            if (type == "click") {
              int count = Int(Get(e, "count"), 1);
              for (int n = 0; n < count; n++) { ButtonDown(button, x, y); ButtonUp(button); }
            } else if (type == "down") { ButtonDown(button, x, y); Holding = null; }
            else if (type == "up") { ButtonUp(button); if (Holding == "b" + button) Holding = null; }
            else {
              string direction = Str(Get(e, "direction"));
              int amount = Math.Max(1, Int(Get(e, "amount"), 1));
              bool sideways = direction == "left" || direction == "right";
              int data = (direction == "down" || direction == "left" ? -120 : 120) * amount;
              Send(MouseInput(0, 0, unchecked((uint)data), sideways ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL));
            }
            LetGoKeys(mods);
            if (type != "down") Recheck(index, type, row, guard, true, x, y);
            return 0;
          }
          case "drag": {
            var from = Map(Get(e, "from")); var to = Map(Get(e, "to"));
            int fx = Int(Get(from, "x"), 0), fy = Int(Get(from, "y"), 0), tx = Int(Get(to, "x"), 0), ty = Int(Get(to, "y"), 0);
            CheckPoint(index, type, fx, fy, guard, Map(Get(e, "expect")));
            CheckPoint(index, type, tx, ty, guard, Map(Get(e, "expectEnd")));
            if (Get(e, "modifiers") != null) { CheckKeys(index, type, guard); PressChord(index, type, List(Get(e, "modifiers")), mods); }
            Send(MoveTo(fx, fy));
            ButtonDown(1, fx, fy);
            for (int step = 1; step <= 10; step++) {
              Between(index, type);
              Send(MoveTo(fx + (tx - fx) * step / 10, fy + (ty - fy) * step / 10));
              Thread.Sleep(5);
            }
            // The end checked again under the button, as the drop lands: refused there, it is let go of at its origin.
            CheckPoint(index, type, tx, ty, guard, Map(Get(e, "expectEnd")));
            ButtonUp(1);
            LetGoKeys(mods);
            return 0;
          }
          case "type": {
            string text = Str(Get(e, "text")) ?? "";
            var held = HeldByOthers();
            if (held.Count > 0) { var no = Refused(index, type, "KEY_HELD", "Someone is holding " + string.Join(" and ", held.ToArray()) + ", which would change what is typed. Nothing was typed."); no["typed"] = 0; no["details"] = D("held", "others"); throw new Stop(no); }
            int typed = 0;
            var clusters = StringInfo.GetTextElementEnumerator(text);
            while (clusters.MoveNext()) {
              string cluster = (string)clusters.Current;
              try {
                Between(index, type);
                var row = CheckKeys(index, type, guard);
                var inputs = new List<INPUT>();
                foreach (char unit in cluster) { inputs.Add(KeyInput(0, unit, KEYEVENTF_UNICODE)); inputs.Add(KeyInput(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP)); }
                if (!Send(inputs.ToArray())) throw new Stop(Failed(index, type, "DRIVER_FAILED", "Windows did not take the characters."));
                typed += cluster.Length;
                Recheck(index, type, row, guard, false, 0, 0);
              } catch (Stop stop) { stop.Outcome["typed"] = typed; throw; }
              if (typingDelay > 0) Thread.Sleep(typingDelay);
            }
            return typed;
          }
          case "key": {
            int repeat = Math.Max(1, Int(Get(e, "repeat"), 1));
            var chords = List(Get(e, "chords"));
            for (int n = 0; n < repeat; n++) {
              for (int c = 0; c < chords.Count; c++) {
                Between(index, type);
                // A chord the computer keeps for itself goes to the system, which SendInput reaches as a keyboard does (YB-29).
                bool system = SystemChord(e, c);
                var row = system ? null : CheckKeys(index, type, guard);
                PressChord(index, type, List(chords[c]), mods);
                LetGoKeys(mods);
                if (!system) Recheck(index, type, row, guard, false, 0, 0);
              }
            }
            return 0;
          }
          case "keyDown": case "keyUp": {
            string keysym = Str(Get(e, "keysym"));
            int vk = VirtualKey(keysym ?? "");
            if (vk < 0) throw new Stop(Refused(index, type, "CANNOT_TYPE", "This keyboard has no " + keysym + " key. Nothing was sent."));
            bool system = SystemChord(e, -1);
            if (type == "keyDown") { var row = system ? null : CheckKeys(index, type, guard); KeyDown(vk, keysym); if (!system) Recheck(index, type, row, guard, false, 0, 0); }
            else if (Down.Contains("k" + vk)) KeyUp(vk);
            return 0;
          }
          case "hold": {
            bool system = SystemChord(e, -1);
            var row = system ? null : CheckKeys(index, type, guard);
            PressChord(index, type, List(Get(e, "keysyms")), mods);
            Wait(index, type, Int(Get(e, "durationMs"), 0));
            LetGoKeys(mods);
            if (!system) Recheck(index, type, row, guard, false, 0, 0);
            return 0;
          }
          default: throw new Stop(Refused(index, type ?? "?", "DRIVER_FAILED", "The screen helper does not know that event."));
        }
      } finally { if (mods.Count > 0) LetGoKeys(mods); }
    }

    // ── the clipboard and windows (CA-D06) ───────────────────────────────
    static uint OwnSequence;
    static Dictionary<string, object> Clipboard(Dictionary<string, object> request) {
      bool write = Str(Get(request, "action")) == "write";
      if (!write && Get(request, "own") != null) {
        // A write's read-back: Yam's own text while the clipboard has not changed since, and nothing of another program's (W4-75).
        if (Native.GetClipboardSequenceNumber() != (uint)Int(Get(request, "own"), -1)) return D("ok", true, "elsewhere", true);
      }
      bool open = false;
      for (int attempt = 0; attempt < 10 && !(open = Native.OpenClipboard(IntPtr.Zero)); attempt++) Thread.Sleep(10);
      if (!open) return D("ok", false, "message", "Another program has the clipboard open, so Yam could not reach it.");
      try {
        if (write) {
          string text = Str(Get(request, "text")) ?? "";
          Native.EmptyClipboard();
          byte[] bytes = Encoding.Unicode.GetBytes(text + "\0");
          IntPtr memory = Native.GlobalAlloc(0x0002, new UIntPtr((uint)bytes.Length));
          IntPtr locked = Native.GlobalLock(memory);
          Marshal.Copy(bytes, 0, locked, bytes.Length);
          Native.GlobalUnlock(memory);
          if (Native.SetClipboardData(CF_UNICODETEXT, memory) == IntPtr.Zero) { Native.GlobalFree(memory); return D("ok", false, "message", "Windows did not take the text."); }
          OwnSequence = Native.GetClipboardSequenceNumber();
          return D("ok", true, "changeCount", (long)OwnSequence, "kept", "until something else is copied");
        }
        var answer = D("ok", true);
        uint concealed = Native.RegisterClipboardFormatW("ExcludeClipboardContentFromMonitorProcessing");
        if (concealed != 0 && Native.IsClipboardFormatAvailable(concealed)) { answer["concealed"] = true; return answer; }
        IntPtr data = Native.GetClipboardData(CF_UNICODETEXT);
        if (data != IntPtr.Zero) { IntPtr locked = Native.GlobalLock(data); if (locked != IntPtr.Zero) { answer["text"] = Marshal.PtrToStringUni(locked); Native.GlobalUnlock(data); } }
        IntPtr ownerWindow = Native.GetClipboardOwner();
        if (ownerWindow != IntPtr.Zero) { uint pid; Native.GetWindowThreadProcessId(ownerWindow, out pid); var owner = Owner(pid, new Snapshot()); if (owner != null) answer["owner"] = owner; }
        return answer;
      } finally { Native.CloseClipboard(); }
    }

    static Dictionary<string, object> WindowStatus(string id) {
      IntPtr hwnd = Hwnd(id);
      if (hwnd == IntPtr.Zero || !Native.IsWindow(hwnd)) return D("ok", true, "state", "closed", "focused", false);
      var row = Row(hwnd, new Snapshot(), true);
      string state = Native.IsIconic(hwnd) ? "minimized" : Native.IsZoomed(hwnd) ? "maximized" : "normal";
      IntPtr top = Native.GetForegroundWindow();
      return D("ok", true, "window", row, "state", state, "focused", top != IntPtr.Zero && Native.GetAncestor(top, GA_ROOT) == hwnd);
    }

    static Dictionary<string, object> ChangeWindow(string id, Dictionary<string, object> change, Dictionary<string, object> guard) {
      IntPtr hwnd = Hwnd(id);
      if (hwnd == IntPtr.Zero || !Native.IsWindow(hwnd)) return D("ok", true, "sent", false, "code", "STALE_REFERENCE", "reason", "That window is gone.");
      if (InputDesktop() != "Default") return D("ok", true, "sent", false, "code", "SECURE_DESKTOP", "reason", SECURE_WHY);
      if (StoppedByFile()) return D("ok", true, "sent", false, "code", "ACCESS_STOPPED", "reason", "Agents were stopped by a person. Nothing was changed.");
      var snap = new Snapshot();
      var row = Row(hwnd, snap, false);
      string[] no = Refuse(Map(Get(row, "owner")), Map(Get(guard, "windows")) ?? new Dictionary<string, object>(), guard ?? new Dictionary<string, object>(), snap);
      if (no != null) return D("ok", true, "sent", false, "code", no[0], "reason", no[1]);
      string action = Str(Get(change, "action"));
      RECT outer; Native.GetWindowRect(hwnd, out outer);
      RECT drawn = Drawn(hwnd);
      bool sent;
      switch (action) {
        case "focus": sent = Native.SetForegroundWindow(hwnd); break;
        case "minimize": sent = Native.ShowWindowAsync(hwnd, 6); break;
        case "maximize": sent = Native.ShowWindowAsync(hwnd, 3); break;
        case "restore": sent = Native.ShowWindowAsync(hwnd, 9); break;
        case "close": sent = Native.PostMessageW(hwnd, 0x0010, UIntPtr.Zero, IntPtr.Zero); break;
        case "move": { var to = Map(Get(change, "to")); sent = Native.SetWindowPos(hwnd, IntPtr.Zero, Int(Get(to, "x"), 0) - (drawn.Left - outer.Left), Int(Get(to, "y"), 0) - (drawn.Top - outer.Top), 0, 0, 0x0001 | 0x0004 | 0x0010); break; }
        case "resize": { var size = Map(Get(change, "size")); sent = Native.SetWindowPos(hwnd, IntPtr.Zero, 0, 0, Int(Get(size, "width"), 0) + (outer.Right - outer.Left) - (drawn.Right - drawn.Left), Int(Get(size, "height"), 0) + (outer.Bottom - outer.Top) - (drawn.Bottom - drawn.Top), 0x0002 | 0x0004 | 0x0010); break; }
        default: return D("ok", true, "sent", false, "code", "NOT_TAKEN", "reason", "Yam does not know that change. Nothing was changed.");
      }
      return sent ? D("ok", true, "sent", true) : D("ok", true, "sent", false, "code", "NOT_TAKEN", "reason", "Windows did not take the change. Nothing was changed.");
    }
  }
}
`;

/**
 * The helper's program: PowerShell that compiles the C# above and hands it
 * the standard input it was started on. It runs inside the bootstrap's scope,
 * where `$YamConfig` and `$YamReader` are set.
 */
export const WINDOWS_HELPER = `$YamWatch = [System.Diagnostics.Stopwatch]::StartNew()
$YamSource = @'
${WINDOWS_HELPER_SOURCE}
'@
try {
  Add-Type -TypeDefinition $YamSource -Language CSharp -ReferencedAssemblies 'System.Web.Extensions' -ErrorAction Stop
} catch {
  $YamWhy = ($_.Exception.Message -replace '["\\\\]', ' ') -replace '[\\r\\n]+', ' '
  [Console]::Out.WriteLine('{"hello":true,"ok":false,"message":"Windows could not build the screen helper: ' + $YamWhy + '"}')
  exit 4
}
exit [YamScreen.Helper]::Run($YamConfig, $YamReader, $YamWatch.ElapsedMilliseconds)
`;

/** What the hello says where PowerShell is held to Constrained Language Mode (AppLocker, WDAC): no `Add-Type`, so no helper. */
export const CONSTRAINED_LANGUAGE =
  "Windows PowerShell is held to Constrained Language Mode on this computer (an AppLocker or Device Guard policy), which does not let Yam build its screen helper, so Yam cannot control the screen here.";

/**
 * The bootstrap the driver passes by `-EncodedCommand` (base64 of UTF-16LE):
 * the language mode checked first, the configuration assigned (single quotes
 * doubled, PowerShell's own literal escape, as the UIA bridge does), and the
 * program read from the first line of standard input and run in this scope.
 */
export function windowsBootstrap(config: Record<string, unknown>): string {
  const json = JSON.stringify(config).replaceAll("'", "''");
  const refusal = JSON.stringify({ hello: true, ok: false, language: "constrained", message: CONSTRAINED_LANGUAGE }).replaceAll("'", "''");
  const text = [
    "$ErrorActionPreference = 'Stop'",
    `if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') { Write-Output '${refusal}'; exit 3 }`,
    `$YamConfig = '${json}'`,
    "$YamReader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), (New-Object System.Text.UTF8Encoding $false))",
    "$YamProgram = $YamReader.ReadLine()",
    ". ([ScriptBlock]::Create([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($YamProgram))))",
  ].join("\n");
  return Buffer.from(text, "utf16le").toString("base64");
}

/** The first line the driver writes: the program, base64 of UTF-8, which the bootstrap runs. */
export function windowsProgramLine(program: string = WINDOWS_HELPER): string {
  return `${Buffer.from(program, "utf8").toString("base64")}\n`;
}
