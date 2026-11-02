/**
 * The Windows helper's text, read (CA-D03; design §13.4). There is no
 * PowerShell on this Mac, and none is installed for it: what the helper does
 * is checked here by reading the program it is, and in the Windows guest by
 * running it (test/windows/live.test.ts, YAM_WINDOWS_LIVE=1). Each test names
 * the rule of §13.4 or §12.4 it stands for, so a rule taken out of the C# is a
 * failure here, not a helper that compiles and guards less.
 */
import { describe, expect, it } from "vitest";
import { CONSTRAINED_LANGUAGE, WINDOWS_HELPER, WINDOWS_HELPER_SOURCE, windowsBootstrap, windowsProgramLine } from "../src/drivers/windows-helper.js";

const CS = WINDOWS_HELPER_SOURCE;

/** The C# with its string and character literals and comments blanked, so a rule is read in code, not in a sentence. */
const CODE = CS.replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
  .replace(/'(?:[^'\\\n]|\\.)'/g, "' '")
  .replace(/\/\/[^\n]*/g, "");

/** One method's body, from its signature to the brace that closes it. */
function body(signature: string, text = CODE): string {
  const from = text.indexOf(signature);
  if (from < 0) throw new Error(`no ${signature}`);
  let depth = 0;
  for (let at = text.indexOf("{", from); at < text.length; at += 1) {
    if (text[at] === "{") depth += 1;
    if (text[at] === "}" && --depth === 0) return text.slice(from, at + 1);
  }
  throw new Error(`${signature} never closes`);
}

/** One method's body as written, its strings kept: for the names reflection asks by. Its braces are code's alone. */
const written = (signature: string): string => body(signature, CS);

describe("the Windows helper is C# that Windows PowerShell 5.1's Add-Type compiles", () => {
  it("uses nothing past C# 5, which the .NET Framework's CodeDom compiler is", () => {
    // Interpolated strings, null-conditional access, nameof, out variables, expression-bodied members and lambdas' `=>` at member level.
    for (const later of [/\$"/, /\$@"/, /\?\./, /\?\[/, /\bnameof\(/, /\bout var\b/, /=>/, /\bis var\b/, /\bwhen\s*\(/, /\{\s*get;\s*\}\s*=/, /\busing static\b/]) {
      expect(CODE, String(later)).not.toMatch(later);
    }
  });

  it("closes every brace it opens, and nothing in it ends PowerShell's here-string", () => {
    expect((CODE.match(/\{/g) ?? []).length).toBe((CODE.match(/\}/g) ?? []).length);
    expect(CS.split("\n").some((line) => line.startsWith("'@"))).toBe(false);
    expect(WINDOWS_HELPER).toMatch(/\$YamSource = @'\n[\s\S]*\n'@\n/);
    expect(WINDOWS_HELPER).toMatch(/Add-Type -TypeDefinition \$YamSource -Language CSharp -ReferencedAssemblies 'System\.Web\.Extensions'/);
  });

  it("lays INPUT out for 32- and 64-bit alike: an explicit union in a sequential struct, sizes from Marshal", () => {
    expect(CS).toMatch(/\[StructLayout\(LayoutKind\.Explicit\)\] public struct InputUnion \{ \[FieldOffset\(0\)\] public MOUSEINPUT mi; \[FieldOffset\(0\)\] public KEYBDINPUT ki;/);
    expect(CS).toMatch(/\[StructLayout\(LayoutKind\.Sequential\)\] public struct INPUT \{ public uint type; public InputUnion u; \}/);
    expect(CODE).toMatch(/SendInput\(\(uint\)inputs\.Length, inputs, Marshal\.SizeOf\(typeof\(INPUT\)\)\)/);
    expect(CS).toMatch(/public IntPtr dwExtraInfo; \}/);
  });
});

describe("what §13.4 says the helper does", () => {
  it("makes itself per-monitor DPI aware (v2) before any other call, its thread's where the process's is set", () => {
    const run = body("public static int Run(");
    const calls = [...run.matchAll(/Native\.(\w+)\(/g)].map((one) => one[1]);
    expect(calls.slice(0, 2)).toEqual(["SetProcessDpiAwarenessContext", "SetThreadDpiAwarenessContext"]);
    expect(run).toMatch(/SetProcessDpiAwarenessContext\(new IntPtr\(-4\)\)/);
    expect(run.indexOf("SetProcessDpiAwarenessContext")).toBeLessThan(run.indexOf("Console.OpenStandardOutput"));
  });

  it("sends the pointer absolute over the whole virtual desk, both edges reachable", () => {
    const move = body("static INPUT MoveTo(");
    expect(move).toMatch(/MOUSEEVENTF_MOVE \| MOUSEEVENTF_ABSOLUTE \| MOUSEEVENTF_VIRTUALDESK/);
    expect(move).toMatch(/\(x - left\) \* 65535\.0 \/ Math\.Max\(1, width - 1\)/);
    expect(CS).toMatch(/const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;/);
    expect(CS).toMatch(/const uint MOUSEEVENTF_ABSOLUTE = 0x8000;/);
  });

  it("types text as Unicode keys, one SendInput per grapheme cluster, each checked before it is sent", () => {
    const typing = CS.slice(CS.indexOf('case "type":'), CS.indexOf('case "key":'));
    expect(typing).toMatch(/StringInfo\.GetTextElementEnumerator/);
    expect(typing).toMatch(/KeyInput\(0, unit, KEYEVENTF_UNICODE\)/);
    expect(typing).toMatch(/KEYEVENTF_UNICODE \| KEYEVENTF_KEYUP/);
    expect(typing.indexOf("CheckKeys(")).toBeLessThan(typing.indexOf("Send("));
    expect(typing.indexOf("Send(")).toBeLessThan(typing.indexOf("Recheck("));
    expect(CS).toMatch(/const uint KEYEVENTF_UNICODE = 0x0004;/);
  });

  it("stamps every event it sends, so the hooks tell Yam's own from a person's and another program's (CC-16, W4-51)", () => {
    expect(body("static INPUT KeyInput(")).toMatch(/dwExtraInfo = new IntPtr\(STAMP\)/);
    expect(body("static INPUT MouseInput(")).toMatch(/dwExtraInfo = new IntPtr\(STAMP\)/);
    const heard = body("static void Heard(");
    expect(heard).toMatch(/if \(injected && extra == STAMP\) return;/);
    expect(heard).toMatch(/injected \? "" : ""/);
    expect(body("static IntPtr OnKeyboard(")).toMatch(/LLKHF_INJECTED/);
    expect(body("static IntPtr OnMouse(")).toMatch(/LLMHF_INJECTED/);
  });

  it("guards a point by WindowFromPoint, its root by GetAncestor, its process by GetWindowThreadProcessId and QueryFullProcessImageName", () => {
    const under = body("static Dictionary<string, object> Under(");
    expect(under).toMatch(/Native\.WindowFromPoint\(p\)/);
    expect(under).toMatch(/Native\.GetAncestor\(deep, GA_ROOT\)/);
    expect(under).toMatch(/GetWindowThreadProcessId\(deep, out deepPid\)/);
    const owner = body("static Dictionary<string, object> Owner(");
    expect(owner).toMatch(/OpenProcess\(PROCESS_QUERY_LIMITED_INFORMATION, false, pid\)/);
    expect(owner).toMatch(/QueryFullProcessImageNameW\(h, 0, name, ref size\)/);
    expect(owner).toMatch(/StartOf\(h\)/);
    // The deepest window's owner too: a window another process put inside one in scope is its own (W3A-11).
    expect(body("static Dictionary<string, object> CheckPoint(")).toMatch(/if \(no == null && deepOwner != null\) no = Refuse\(deepOwner/);
  });

  it("compares integrity levels and refuses a higher or unreadable one with UIPI's reason, before sending anything", () => {
    expect(CS).toMatch(/const int TOKEN_INTEGRITY_LEVEL = 25;/);
    const refuse = body("static string[] Refuse(");
    expect(refuse).toMatch(/theirs < 0 \|\| MyIntegrity < 0 \|\| theirs > MyIntegrity/);
    expect(refuse).toMatch(/new\[\] \{ "", ELEVATED_WHY \}/);
    expect(CS).toMatch(/new\[\] \{ "ELEVATED", ELEVATED_WHY \}/);
    expect(CS).toMatch(/ELEVATED_WHY = "That window belongs to a program running as administrator[^"]*silently drop[^"]*Yam sent nothing\."/);
    for (const check of ["CheckPoint(", "CheckKeys("]) expect(body(`static Dictionary<string, object> ${check}`)).toMatch(/Refuse\(owner,/);
  });

  it("reads the window under the point, or with the keyboard, again after each event: another one there fails the batch (§17 T2)", () => {
    const recheck = body("static void Recheck(");
    expect(recheck).toMatch(/Refuse\(Map\(Get\(now, ""\)\)/);
    expect(CS).toMatch(/Failed\(index, type, "ROUTED_ELSEWHERE"/);
    const events = CS.slice(CS.indexOf("static int Event("), CS.indexOf("// ── the clipboard"));
    const sections = events.split(/\n\s+case /);
    for (const label of ['"move"', '"click"', '"type"', '"key"', '"keyDown"', '"hold"']) {
      expect(sections.find((one) => one.startsWith(`${label}:`)), label).toMatch(/Recheck\(/);
    }
  });

  it("never drives the secure desktop: the input desktop must be Default before every event", () => {
    expect(body("static void Between(")).toMatch(/InputDesktop\(\) != ""\) throw new Stop\(Refused\(index, type, "", SECURE_WHY\)\)/);
    expect(CS).toMatch(/InputDesktop\(\) != "Default"\) throw new Stop\(Refused\(index, type, "SECURE_DESKTOP"/);
    expect(body("static string InputDesktop(")).toMatch(/OpenInputDesktop\(0, false, 0x0001\)/);
  });

  it("builds the window table from EnumWindows in Z order, a cloaked window not showing and an unreadable cloak never revealed", () => {
    expect(CS).toMatch(/const int DWMWA_CLOAKED = 14;/);
    expect(CS).toMatch(/const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;/);
    const row = body("static Dictionary<string, object> Row(");
    expect(row).toMatch(/bool visible = Native\.IsWindowVisible\(hwnd\) && !Native\.IsIconic\(hwnd\) && \(!cloakRead \|\| cloaked == 0\);/);
    expect(row).toMatch(/var owner = cloakRead \? Owner\(Framed\(hwnd, pid, snap\), snap\) : null;/);
    const table = body("static List<object> Table(");
    expect(table).toMatch(/Native\.EnumWindows\(/);
    expect(table).toMatch(/GetTopWindow\(IntPtr\.Zero\)/);
    expect(table).toMatch(/GW_HWNDNEXT/);
    // Bottom first, as every driver's table is.
    expect(table).toMatch(/rows\.Reverse\(\);/);
  });

  it("names a UWP application's frame by the one CoreWindow inside it, never by ApplicationFrameHost (W5-43)", () => {
    // Calculator's, Settings' and every UWP application's top-level window is a frame ApplicationFrameHost.exe draws; the application is the CoreWindow inside it.
    expect(CS).toMatch(/static extern int GetClassNameW\(IntPtr hwnd, StringBuilder name, int max\);/);
    expect(CS).toMatch(/"Windows\.UI\.Core\.CoreWindow"/);
    // Only the frame host Windows ships: a program named ApplicationFrameHost.exe elsewhere names its own frames.
    expect(CS).toMatch(/Path\.Combine\(Environment\.SystemDirectory, "ApplicationFrameHost\.exe"\)/);
    const framed = body("static uint Framed(");
    expect(framed).toMatch(/StringComparison\.OrdinalIgnoreCase/);
    expect(framed).toMatch(/Native\.EnumChildWindows\(hwnd,/);
    expect(framed).toMatch(/childPid != pid/);
    // No CoreWindow (a suspended application's frame), or two processes' in one frame: the frame stays the host's, which no grant of the application's covers.
    expect(framed).toMatch(/if \(pids\.Count != 1\) return pid;/);
    const row = body("static Dictionary<string, object> Row(");
    expect(row).toMatch(/var owner = cloakRead \? Owner\(Framed\(hwnd, pid, snap\), snap\) : null;/);
  });

  it("captures by BitBlt with CAPTUREBLT into a top-down 32-bit DIB, and only a table that did not move while it looked", () => {
    const grab = body("static byte[] Grab(");
    expect(grab).toMatch(/BitBlt\(memory, 0, 0, width, height, screen, x, y, SRCCOPY \| CAPTUREBLT\)/);
    expect(grab).toMatch(/info\.biHeight = -height;/);
    expect(grab).toMatch(/info\.biBitCount = 32;/);
    const capture = body("static Dictionary<string, object> Capture(");
    expect(capture).toMatch(/if \(Signature\(before\) != Signature\(after\)\) continue;/);
  });

  it("lists the primary monitor first as \"primary\", its own szDevice its alias, and captures it by either (W5-165)", () => {
    // EnumDisplayMonitors' order does not put the primary first; "primary" is the first monitor everywhere else (frames.ts).
    const monitors = body("static List<object> Monitors(", CS);
    expect(monitors).toContain('if (primary) { row["alias"] = info.szDevice; monitors.Insert(0, row); } else monitors.Add(row);');
    // A display name is "primary", an id, or the primary's alias, wherever the helper looks a monitor up itself.
    const called = body("static Dictionary<string, object> MonitorCalled(", CS);
    expect(called).toContain('if (Str(Get(row, "id")) == name || Str(Get(row, "alias")) == name) return row;');
    const capture = body("static Dictionary<string, object> Capture(");
    expect(capture).toMatch(/var called = MonitorCalled\(monitor\);/);
    expect(capture).not.toMatch(/foreach \(var one in Monitors\(\)\)/);
  });

  it("registers Ctrl+Alt+Shift+Esc with RegisterHotKey on a thread with a message loop, which writes the stop itself (§8)", () => {
    const loop = body("static void InputLoop(");
    expect(loop).toMatch(/RegisterHotKey\(IntPtr\.Zero, 1, MOD_CONTROL \| MOD_ALT \| MOD_SHIFT \| MOD_NOREPEAT, VK_ESCAPE\)/);
    expect(loop).toMatch(/GetMessageW\(out msg, IntPtr\.Zero, 0, 0\)/);
    expect(loop).toMatch(/if \(msg\.message == WM_HOTKEY\) \{ StopEveryBroker\(\);/);
    // The queue made before anyone may post to it.
    expect(loop.indexOf("PeekMessageW")).toBeLessThan(loop.indexOf("InputReady.Set()"));
    const write = body("static bool WriteStop(");
    expect(write).toMatch(/D\("", 1, "", true, "", agents/);
    expect(write).toMatch(/File\.Replace\(temporary, path, null\)/);
  });

  it("stops every broker the stop registry names with its chord, as yam stop does, asking no broker (W5-42; W3B-69)", () => {
    expect(CS).toMatch(/string registry = Str\(Get\(Config, "registry"\)\);/);
    const states = body("static List<string> RegisteredStates(");
    // A link, an oversized record or one that will not parse is passed over; a broker that has exited stops nobody.
    expect(states).toMatch(/FileAttributes\.ReparsePoint/);
    expect(states).toMatch(/!Running\(\(uint\)pid\)/);
    expect(states).not.toMatch(/File\.(Delete|Write|Move|Replace)/);
    const running = body("static bool Running(");
    expect(running).toMatch(/code == STILL_ACTIVE/);
    const every = body("static void StopEveryBroker(");
    // Its own state first, then each other one the registry names; one that will not take the stop stops none of the rest from being written.
    expect(every.indexOf("WriteStop(")).toBeLessThan(every.indexOf("RegisteredStates()"));
    expect(every).toMatch(/StringComparison\.OrdinalIgnoreCase\)\) continue;/);
    expect(every).toMatch(/try \{[^}]*WriteStop\(/);
    const loop = body("static void InputLoop(");
    expect(loop).toMatch(/if \(msg\.message == WM_HOTKEY\) \{ StopEveryBroker\(\); StopPressed\(\); \}/);
  });

  it("names the element at a point by UI Automation, the window's own application's only, asked on a thread it waits two seconds for (W5-44; CA-D06)", () => {
    expect(CS).toMatch(/case "elementAt": return ElementAt\(Int\(Get\(request, "x"\), 0\), Int\(Get\(request, "y"\), 0\), \(uint\)Int\(Get\(request, "pid"\), 0\)\);/);
    const at = body("static Dictionary<string, object> ElementAt(");
    // A window Yam cannot attribute is asked nothing; a hung application holds no request, and a second question waits for no first.
    expect(at.indexOf("pid == 0")).toBeLessThan(at.indexOf("new Thread("));
    expect(at).toMatch(/Asking != null && Asking\.IsAlive/);
    expect(at).toMatch(/\.Join\(2000\)/);
    expect(at).toMatch(/IsBackground = true/);
    // UI Automation's client is loaded by its full name when first asked, never referenced at the build: a helper, and the
    // release-only one above all, builds and runs where it will not load.
    expect(WINDOWS_HELPER).toMatch(/-ReferencedAssemblies 'System\.Web\.Extensions' -ErrorAction Stop/);
    const load = written("static bool UiaLoaded(");
    expect(load).toMatch(/Assembly\.Load\("UIAutomationClient" \+ UiaVersion\)/);
    expect(load).toMatch(/Assembly\.Load\("WindowsBase" \+ UiaVersion\)/);
    expect(CS).toMatch(/const string UiaVersion = ", Version=4\.0\.0\.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35";/);
    expect(load).toMatch(/"ControlViewWalker"/);
    const ask = written("static Dictionary<string, object> AskAt(");
    expect(ask).toMatch(/GetMethod\("FromPoint"\)/);
    // Named only when its process is the window's: anything else at that point is not the agent's to see.
    expect(ask.indexOf("ProcessOf(element) != pid")).toBeGreaterThan(-1);
    expect(ask.indexOf("ProcessOf(element) != pid")).toBeLessThan(ask.indexOf("UiaNamed("));
    const named = written("static Dictionary<string, object> UiaNamed(");
    expect(named).toMatch(/"ProgrammaticName"/);
    expect(named).toMatch(/"ControlType\."/);
    expect(named).toMatch(/"HelpText"/);
    // The nearest control a click acts on, at or above it: twelve steps up at most, never past its window or its application.
    const up = written("static Dictionary<string, object> ActionableAt(");
    expect(up).toMatch(/depth < 12/);
    expect(up).toMatch(/ProcessOf\(at\) != pid\) return null;/);
    expect(up).toMatch(/role == "Window"\) return null;/);
    expect(CS).toMatch(/static readonly string\[\] UiaActionable = \{ "Button", "CheckBox", "RadioButton", "SplitButton", "MenuItem", "Hyperlink", "Edit", "ComboBox", "Slider", "Spinner", "TabItem" \};/);
  });

  it("reads the stop between events as every helper does, and a person's batch is not stopped by it", () => {
    const stopped = body("static bool StoppedByFile(");
    expect(stopped).toMatch(/if \(BatchPerson\) return false;/);
    expect(stopped).toMatch(/FileAttributes\.ReparsePoint/);
    expect(stopped).toMatch(/Int\(Get\(state, ""\), 0\) != 1\) return true;/);
    expect(stopped).toMatch(/catch \{ return true; \}/);
    expect(CS).toMatch(/Path\.Combine\(Path\.Combine\(state, "access"\), "stop\.json"\)/);
  });

  it("names an owner by its long path: a process started by a short name (POWERS~1.EXE) is still powershell.exe (W5-122; §10.2)", () => {
    // QueryFullProcessImageName gives the path a process was started by; by a short name, every rule by file name missed it.
    const owner = written("static Dictionary<string, object> Owner(");
    expect(owner).toContain("string executable = LongPath(name.ToString(0, (int)size));");
    expect(owner.indexOf("LongPath(")).toBeLessThan(owner.indexOf('owner["name"] = Path.GetFileName(executable)'));
    const long = body("static string LongPath(");
    // Only a path with a `~` asks, never a share's (a share that does not answer would hold the helper), and a failed answer keeps the path.
    expect(long).toMatch(/IndexOf\(' '\) < 0/);
    expect(written("static string LongPath(")).toContain("IndexOf('~') < 0");
    expect(long).toMatch(/StartsWith\("", StringComparison\.Ordinal\)\) return path;/);
    expect(written("static string LongPath(")).toContain('StartsWith("\\\\\\\\", StringComparison.Ordinal)) return path;');
    expect(long).toMatch(/Native\.GetLongPathNameW\(path, full, \(uint\)full\.Capacity\)/);
    expect(long).toMatch(/got > 0 && got < full\.Capacity \? full\.ToString\(0, \(int\)got\) : path/);
    expect(CODE).toMatch(/\[DllImport\("", CharSet = CharSet\.Unicode, SetLastError = true\)\] public static extern uint GetLongPathNameW\(string shortPath, StringBuilder longPath, uint size\);/);
  });

  it("compares an executable's full path as Windows compares file names, without case, as scope.ts does (W5-120; §12.4)", () => {
    // A path in other case than QueryFullProcessImageName's missed an exclusion, a deny and the sensitive set: each failed open.
    for (const [signature, list] of [
      ["static bool Named(", "matcher"],
      ["static bool Excluded(", "excluded"],
    ] as const) {
      expect(written(signature)).toContain(`HasExecutable(Get(${list}, "executables"), executable)`);
      expect(written(signature)).not.toMatch(/\bHas\(Get\(\w+, "executables"\)/);
    }
    expect(body("static bool SameExecutable(")).toMatch(/string\.Equals\(ExecutableKey\(\w+\), ExecutableKey\(\w+\), StringComparison\.OrdinalIgnoreCase\)/);
    // The key is the contract's executableKey: the long-path and device prefixes off (a share's kept as one), every slash a backslash, a run of them one.
    const key = written("static string ExecutableKey(");
    expect(key).toMatch(/Replace\('\/', '\\\\'\)/);
    expect(key).toContain('"\\\\\\\\?\\\\UNC\\\\"');
    expect(key).toContain('"\\\\\\\\?\\\\"');
    expect(key).toContain('"\\\\\\\\.\\\\"');
    // Names are lower case on both sides, compared without case too; a fingerprint is hex, compared as it is.
    expect(written("static bool Named(")).toContain('Has(Get(matcher, "names"), name, StringComparison.OrdinalIgnoreCase)');
    expect(written("static bool Excluded(")).toContain('Has(Get(excluded, "names"), name, StringComparison.OrdinalIgnoreCase)');
    expect(written("static bool Excluded(")).toContain('Has(Get(excluded, "fingerprints"), print, StringComparison.Ordinal)');
    expect(CODE).not.toMatch(/static bool Has\(object list, string value\)/);
  });

  it("fingerprints an executable as executableFingerprint does, so a copy of Yam at another path is still Yam (W3A-10)", () => {
    expect(CS).toMatch(/"yam-executable-v1\\n" \+ size\.ToString\(CultureInfo\.InvariantCulture\) \+ "\\n"/);
    expect(CS).toMatch(/long from = Math\.Max\(SPAN, size - SPAN\);/);
    expect(CS).toMatch(/Substring\(0, 32\)/);
  });

  it("keeps the mirror of what is down as every helper does, and a note of it for a replacement (W3A-30)", () => {
    expect(body("static void Pressed(")).toMatch(/Say\(D\("", key, "", name\)\);/);
    expect(CS).toMatch(/Pressed\("k" \+ vk, name\)/);
    expect(CS).toMatch(/Pressed\("b" \+ button, BUTTON_NAMES\[button\]\)/);
    expect(CS).toMatch(/Path\.Combine\(Path\.Combine\(state, "windows-pressed"\), pid \+ "\.json"\)/);
  });
});

describe("how the program reaches PowerShell", () => {
  it("is a short bootstrap that asks the language mode first, then reads the program from standard input", () => {
    const text = Buffer.from(windowsBootstrap({ state: "C:\\Users\\o'brien\\yam" }), "base64").toString("utf16le");
    const lines = text.split("\n");
    expect(lines[0]).toBe("$ErrorActionPreference = 'Stop'");
    expect(lines[1]).toContain("$ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage'");
    expect(lines[1]).toContain(CONSTRAINED_LANGUAGE.replaceAll("'", "''"));
    expect(lines[2]).toBe(`$YamConfig = '{"state":"C:\\\\Users\\\\o''brien\\\\yam"}'`);
    expect(text).toContain("[Console]::OpenStandardInput()");
    expect(text).toContain("[ScriptBlock]::Create(");
    // A command line is at most 32,767 characters; the program goes on the pipe.
    expect(text.length).toBeLessThan(2_000);
    expect(WINDOWS_HELPER.length).toBeGreaterThan(32_767);
  });

  it("sends the program as one base64 line of UTF-8", () => {
    const line = windowsProgramLine();
    expect(line.endsWith("\n")).toBe(true);
    expect(line.slice(0, -1)).not.toMatch(/\n/);
    expect(Buffer.from(line, "base64").toString("utf8")).toBe(WINDOWS_HELPER);
  });

  it("hands the C# the reader the bootstrap made, so nothing it buffered is lost", () => {
    expect(WINDOWS_HELPER).toMatch(/\[YamScreen\.Helper\]::Run\(\$YamConfig, \$YamReader, \$YamWatch\.ElapsedMilliseconds\)/);
  });
});
