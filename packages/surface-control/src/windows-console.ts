/**
 * Whether a process on Windows is a person's terminal (design §3.3; CA-D03):
 * the facts the POSIX checks read from a controlling terminal, read here from
 * Windows itself, so a terminal can prove itself on Windows too.
 *
 * - Its Windows session: not the services' (0), and Yam's own.
 * - A console with a window a person sees, or a pseudo console (Windows
 *   Terminal's), which its standard input and output both are.
 * - Its console shared with nothing but itself, the processes it descends
 *   from and the ones it started (from the table's snapshot, W5-46): POSIX's
 *   "in the foreground of its terminal". An agent's background process on
 *   that console is refused.
 * - The console's shell started by the desktop: Explorer, or Windows
 *   Terminal. A console an agent made (`start cmd` from its shell tool) has
 *   the agent above its shell, and is refused; so is one whose shell's parent
 *   is gone, which cannot say who started it.
 *
 * What remains is the desktop asked to open a console on an agent's behalf
 * (`explorer.exe cmd.exe`): its parent is Explorer, as macOS's Terminal
 * opened by `osascript` is launchd's (W1B-15). A T1 residual, said in
 * design §17.
 *
 * The reader is C# compiled by Windows PowerShell 5.1's `Add-Type`, run once
 * per check: it attaches to the process's console (`AttachConsole`), lists
 * the processes on it, and reads the process's standard handles from its
 * parameters block, duplicating each to ask whether it is that console
 * (`GetFileType`, `GetConsoleMode`). A process Yam may not open — another
 * user's, or one run as administrator — cannot prove itself.
 */
import type { ProcessFacts } from "./process-table.js";

/** What Windows says of a process's console, from the reader. */
export interface WindowsConsole {
  /** The Windows session it runs in. */
  readonly session: number;
  /** The session the reader, and so the broker that started it, runs in. */
  readonly yamSession: number;
  /** Its console, or null when it has none. */
  readonly console: {
    /** The console has a window that is visible. */
    readonly window: boolean;
    /** The console is a pseudo console (Windows Terminal, OpenConsole). */
    readonly pseudo: boolean;
    /** Every process attached to the console. */
    readonly attached: readonly number[];
  } | null;
  /** What its standard input and output are: that console, a pipe, a file, or unreadable. */
  readonly stdin: "console" | "pipe" | "file" | "other" | "unknown";
  readonly stdout: "console" | "pipe" | "file" | "other" | "unknown";
}

/** The programs that start a person's console on the desktop: Explorer (the Start menu, Run, a shortcut) and Windows Terminal. */
export const DESKTOP_LAUNCHERS: readonly string[] = ["explorer.exe", "windowsterminal.exe", "openconsole.exe"];

const fileName = (path: string): string => path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1).toLowerCase();

/**
 * Which of a process's input and output is not a terminal, in the words a
 * refusal gives (W5-861): `yam access watch | tee` was told "its input and
 * output are not a terminal" when only its output was piped. Either refuses
 * it: an agent's shell tool runs a command in the foreground of a terminal
 * with its output piped back to the agent (W1A-01).
 */
export function notATerminal(input: boolean, output: boolean): string {
  return !input && !output ? "its input and output are not a terminal" : !input ? "its input is not a terminal" : "its output is not a terminal";
}

/**
 * What a person does instead, after a {@link notATerminal} reason, or
 * `undefined` for any other reason (W5-1434): "with yam access in your own
 * terminal" told a person whose command's output went to `tee`, in their own
 * Terminal, to go where they were.
 */
export function notATerminalInstead(reason: string | undefined): string | undefined {
  if (reason === "its output is not a terminal") return "Run it on its own in your terminal, with its output not piped to another program or a file, or do it in Yam's window.";
  if (reason === "its input is not a terminal" || reason === "its input and output are not a terminal") return "Run it on its own in a terminal on this computer, or do it in Yam's window.";
  return undefined;
}

/**
 * Why `chain` (nearest first, as the process table reads it, with the
 * console facts on its first) is not a person's terminal on Windows, or
 * undefined when it is. `descendants`, the processes the first started, are
 * its own on the console: by default what the table read with it (W5-46).
 */
export function windowsTerminalCheck(chain: readonly ProcessFacts[], descendants: readonly number[] = chain[0]?.windowsDescendants ?? []): string | undefined {
  const self = chain[0];
  const facts = self?.windows;
  if (self === undefined || facts === undefined) return "Windows did not say what its console is";
  if (facts.session === 0) return "it runs in Windows' service session, which no person sees";
  if (facts.session !== facts.yamSession) return "it runs in another Windows session than Yam's";
  if (facts.console === null) return "it has no console";
  if (!facts.console.window && !facts.console.pseudo) return "its console has no window anyone sees";
  if (facts.stdin !== "console" || facts.stdout !== "console") return notATerminal(facts.stdin === "console", facts.stdout === "console");
  const family = new Set([...chain.map((one) => one.pid), ...descendants]);
  const strangers = facts.console.attached.filter((pid) => !family.has(pid));
  if (strangers.length > 0) return `another program shares its console (pid ${strangers.join(", ")}), so it is not in the foreground of it`;
  // The console's shell: the topmost process in the chain still on this console; its parent started the console.
  const attached = new Set(facts.console.attached);
  let top = 0;
  while (top + 1 < chain.length && attached.has(chain[top + 1]!.pid)) top += 1;
  const launcher = chain[top + 1];
  if (launcher === undefined) return "the program that opened its console is gone, so Yam cannot tell who did";
  if (launcher.cannot?.executable !== undefined) return `Yam cannot tell which program opened its console: ${launcher.cannot.executable}`;
  if (launcher.windowsSession !== undefined && launcher.windowsSession !== facts.session) return "its console was opened from another Windows session";
  if (!DESKTOP_LAUNCHERS.includes(fileName(launcher.executable))) return `its console was opened by ${fileName(launcher.executable) || "a program Windows did not name"}, not from your desktop`;
  return undefined;
}

/** The reader's C#, compiled by `Add-Type` (C# 5: the .NET Framework's compiler). */
export const WINDOWS_CONSOLE_SOURCE = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Text;
namespace YamConsole {
  public static class Reader {
    [DllImport("kernel32.dll")] static extern bool FreeConsole();
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
    [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
    [DllImport("kernel32.dll")] static extern uint GetConsoleProcessList(uint[] list, uint count);
    [DllImport("kernel32.dll")] static extern bool GetConsoleMode(IntPtr handle, out uint mode);
    [DllImport("kernel32.dll")] static extern uint GetFileType(IntPtr handle);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern bool DuplicateHandle(IntPtr fromProcess, IntPtr handle, IntPtr toProcess, out IntPtr copy, uint access, bool inherit, uint options);
    [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr process, IntPtr at, byte[] into, IntPtr size, out IntPtr read);
    [DllImport("kernel32.dll")] static extern bool ProcessIdToSessionId(uint pid, out uint session);
    [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr process, out bool wow);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, IntPtr info, int length, out int returned);
    const uint QUERY = 0x0400, VM_READ = 0x0010, DUP_HANDLE = 0x0040, SAME_ACCESS = 0x2;

    static string Quote(string text) { return "\"" + text.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }

    // What one of the process's standard handles is, read from its parameters block and asked of a copy of it.
    static string Kind(IntPtr process, IntPtr handle, bool attached) {
      if (handle == IntPtr.Zero) return "other";
      IntPtr copy;
      if (!DuplicateHandle(process, handle, GetCurrentProcess(), out copy, 0, false, SAME_ACCESS)) return "unknown";
      try {
        uint type = GetFileType(copy), mode;
        if (type == 2) return attached && GetConsoleMode(copy, out mode) ? "console" : "other";
        if (type == 3) return "pipe";
        if (type == 1) return "file";
        return "other";
      } finally { CloseHandle(copy); }
    }

    static IntPtr ReadPointer(IntPtr process, IntPtr at) {
      byte[] bytes = new byte[IntPtr.Size]; IntPtr read;
      if (!ReadProcessMemory(process, at, bytes, new IntPtr(bytes.Length), out read)) return IntPtr.Zero;
      return IntPtr.Size == 8 ? new IntPtr(BitConverter.ToInt64(bytes, 0)) : new IntPtr(BitConverter.ToInt32(bytes, 0));
    }

    public static string Read(uint pid) {
      uint session, mine;
      ProcessIdToSessionId(pid, out session);
      uint me = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
      ProcessIdToSessionId(me, out mine);
      var json = new StringBuilder("{\"session\":" + session + ",\"yamSession\":" + mine);
      FreeConsole();
      bool attached = AttachConsole(pid);
      if (attached) {
        IntPtr window = GetConsoleWindow();
        var name = new StringBuilder(64); if (window != IntPtr.Zero) GetClassNameW(window, name, 64);
        uint[] list = new uint[256]; uint count = GetConsoleProcessList(list, 256);
        json.Append(",\"console\":{\"window\":" + (window != IntPtr.Zero && IsWindowVisible(window) ? "true" : "false") + ",\"pseudo\":" + (name.ToString() == "PseudoConsoleWindow" ? "true" : "false") + ",\"attached\":[");
        // The reader itself is on the console while it reads: it is not counted.
        bool first = true;
        for (uint i = 0; i < Math.Min(count, 256u); i++) { if (list[i] == me) continue; if (!first) json.Append(","); json.Append(list[i]); first = false; }
        json.Append("]}");
      } else json.Append(",\"console\":null");
      string stdin = "unknown", stdout = "unknown";
      IntPtr process = OpenProcess(QUERY | VM_READ | DUP_HANDLE, false, pid);
      if (process != IntPtr.Zero) {
        try {
          bool wow; IsWow64Process(process, out wow);
          bool same = IntPtr.Size == 8 ? !wow : true;
          IntPtr info = Marshal.AllocHGlobal(IntPtr.Size * 6);
          try {
            int returned;
            if (same && NtQueryInformationProcess(process, 0, info, IntPtr.Size * 6, out returned) == 0) {
              IntPtr peb = Marshal.ReadIntPtr(info, IntPtr.Size);
              IntPtr parameters = ReadPointer(process, peb + (IntPtr.Size == 8 ? 0x20 : 0x10));
              if (parameters != IntPtr.Zero) {
                stdin = Kind(process, ReadPointer(process, parameters + (IntPtr.Size == 8 ? 0x20 : 0x18)), attached);
                stdout = Kind(process, ReadPointer(process, parameters + (IntPtr.Size == 8 ? 0x28 : 0x1C)), attached);
              }
            }
          } finally { Marshal.FreeHGlobal(info); }
        } finally { CloseHandle(process); }
      }
      if (attached) FreeConsole();
      json.Append(",\"stdin\":" + Quote(stdin) + ",\"stdout\":" + Quote(stdout) + "}");
      return json.ToString();
    }
  }
}
`;

/** The PowerShell that compiles the reader and asks it of one pid: `$YamPid` is set before it. */
export const WINDOWS_CONSOLE_READER = `Add-Type -TypeDefinition @'
${WINDOWS_CONSOLE_SOURCE}
'@ -Language CSharp -ErrorAction Stop
[Console]::Out.Write([YamConsole.Reader]::Read([uint32]$YamPid))
`;

/** The reader's answer, or undefined when it is not one. */
export function parseWindowsConsole(text: string): WindowsConsole | undefined {
  try {
    const parsed = JSON.parse(text) as WindowsConsole;
    const kinds = ["console", "pipe", "file", "other", "unknown"];
    if (!Number.isInteger(parsed.session) || !Number.isInteger(parsed.yamSession) || !kinds.includes(parsed.stdin) || !kinds.includes(parsed.stdout)) return undefined;
    if (parsed.console !== null && (typeof parsed.console !== "object" || !Array.isArray(parsed.console.attached))) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}
