# @updated 2026-12-19
$ErrorActionPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# @mod 2026-12-19
try { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes } catch {}

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class InlineWin32 {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);
    [DllImport("user32.dll")] public static extern bool OpenClipboard(IntPtr hWndNewOwner);
    [DllImport("user32.dll")] public static extern bool EmptyClipboard();
    [DllImport("user32.dll")] public static extern bool CloseClipboard();
    [DllImport("user32.dll")] public static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern uint RegisterClipboardFormat(string lpszFormat);
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr hMem);
    [DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr hMem);
    [DllImport("kernel32.dll")] public static extern IntPtr GlobalFree(IntPtr hMem);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public InputUnion u;
    }
    [StructLayout(LayoutKind.Explicit)]
    public struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
    }

    const uint INPUT_KEYBOARD = 1;
    const uint GA_ROOTOWNER = 3;
    const uint CF_UNICODETEXT = 13;
    const uint GMEM_MOVEABLE = 0x0002;

    const uint KEYEVENTF_KEYUP = 0x0002;
    const byte VK_CONTROL = 0x11;
    const byte VK_LCONTROL = 0xA2;
    const byte VK_RCONTROL = 0xA3;
    const byte VK_SHIFT = 0x10;
    const byte VK_LSHIFT = 0xA0;
    const byte VK_RSHIFT = 0xA1;
    const byte VK_MENU = 0x12;
    const byte VK_LMENU = 0xA4;
    const byte VK_RMENU = 0xA5;
    const byte VK_A = 0x41;
    const byte VK_C = 0x43;
    const byte VK_V = 0x56;
    const byte VK_RIGHT = 0x27;

    static bool IsDown(byte vk) {
        return (GetAsyncKeyState(vk) & 0x8000) != 0;
    }

    static void SendKey(ushort vk, bool keyUp) {
        INPUT[] inp = new INPUT[1];
        inp[0].type = INPUT_KEYBOARD;
        inp[0].u.ki.wVk = vk;
        inp[0].u.ki.dwFlags = keyUp ? KEYEVENTF_KEYUP : 0;
        SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
    }

// @mod 2026-12-19 Use SendInput + left/right modifier release & suppress Alt menu-bar activation
    public static void WaitModifiersReleased() {
        bool altDown = IsDown(VK_LMENU) || IsDown(VK_RMENU) || IsDown(VK_MENU);
        if (altDown) {
            // Brief VK_CONTROL mask prevents Windows from activating menu bar on Alt KEYUP
            SendKey(VK_CONTROL, false);
            if (IsDown(VK_LMENU)) SendKey(VK_LMENU, true);
            if (IsDown(VK_RMENU)) SendKey(VK_RMENU, true);
            SendKey(VK_MENU, true);
            SendKey(VK_CONTROL, true);
        }
        if (IsDown(VK_LSHIFT)) SendKey(VK_LSHIFT, true);
        if (IsDown(VK_RSHIFT)) SendKey(VK_RSHIFT, true);
        if (IsDown(VK_SHIFT)) SendKey(VK_SHIFT, true);
        if (IsDown(VK_LCONTROL)) SendKey(VK_LCONTROL, true);
        if (IsDown(VK_RCONTROL)) SendKey(VK_RCONTROL, true);
        if (IsDown(VK_CONTROL)) SendKey(VK_CONTROL, true);
        Thread.Sleep(8);
    }

    public static void SendCtrlKey(byte vk) {
        WaitModifiersReleased();
        SendKey(VK_CONTROL, false);
        Thread.Sleep(6);
        SendKey(vk, false);
        Thread.Sleep(10);
        SendKey(vk, true);
        Thread.Sleep(6);
        SendKey(VK_CONTROL, true);
    }

    public static string HotkeyCapture() {
        IntPtr hwnd = GetForegroundWindow();
        RECT r;
        GetWindowRect(hwnd, out r);
        SendCtrlKey(VK_C);
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        var sb = new StringBuilder(256);
        GetWindowText(hwnd, sb, sb.Capacity);
        string procName = "";
        try {
            using (var proc = System.Diagnostics.Process.GetProcessById((int)pid)) {
                procName = proc.ProcessName;
            }
        } catch {}
        string title = sb.ToString().Replace("\r", " ").Replace("\n", " ").Replace("\t", " ");
        return hwnd.ToInt64().ToString() + "\t" + r.Left + "\t" + r.Top + "\t" + r.Right + "\t" + r.Bottom + "\t" + procName + "\t" + title;
    }

    public static void SendCopy() { SendCtrlKey(VK_C); }
    public static void SendPasteOnly() { SendCtrlKey(VK_V); }
    public static bool FocusSelectAllAndCopy(long hwndVal) {
        if (!FocusWindow(hwndVal)) return false;
        SendCtrlKey(VK_A);
        Thread.Sleep(60);
        SendCtrlKey(VK_C);
        Thread.Sleep(80);
        SendKey(VK_RIGHT, false);
        Thread.Sleep(15);
        SendKey(VK_RIGHT, true);
        return true;
    }

// @mod 2026-12-19 Verify actual foreground focus + root-owner dialog detection + Win+V-safe clipboard write
    public static bool FocusWindow(long hwndVal) {
        IntPtr hwnd = new IntPtr(hwndVal);
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;
        WaitModifiersReleased();
        if (IsIconic(hwnd)) ShowWindow(hwnd, 9);
        SetForegroundWindow(hwnd);
        for (int i = 0; i < 12; i++) {
            if (GetForegroundWindow() == hwnd) return true;
            Thread.Sleep(15);
            if (i == 4) SetForegroundWindow(hwnd);
        }
        IntPtr fg = GetForegroundWindow();
        return fg == hwnd || GetAncestor(fg, GA_ROOTOWNER) == hwnd;
    }

    public static bool SetClipboardTextNoHistory(string text) {
        if (text == null) text = "";
        for (int attempt = 0; attempt < 4; attempt++) {
            if (OpenClipboard(IntPtr.Zero)) {
                try {
                    EmptyClipboard();
                    byte[] bytes = Encoding.Unicode.GetBytes(text + "\0");
                    IntPtr hGlobal = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)bytes.Length);
                    if (hGlobal != IntPtr.Zero) {
                        IntPtr ptr = GlobalLock(hGlobal);
                        if (ptr != IntPtr.Zero) {
                            Marshal.Copy(bytes, 0, ptr, bytes.Length);
                            GlobalUnlock(hGlobal);
                            if (SetClipboardData(CF_UNICODETEXT, hGlobal) == IntPtr.Zero) GlobalFree(hGlobal);
                        } else {
                            GlobalFree(hGlobal);
                        }
                    }
                    uint fmtHist = RegisterClipboardFormat("CanIncludeInClipboardHistory");
                    uint fmtCloud = RegisterClipboardFormat("CanUploadToCloudClipboard");
                    uint fmtExcl = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
                    uint[] zeroFmts = new uint[] { fmtHist, fmtCloud, fmtExcl };
                    foreach (uint f in zeroFmts) {
                        if (f == 0) continue;
                        IntPtr hFlag = GlobalAlloc(GMEM_MOVEABLE, (UIntPtr)4);
                        if (hFlag != IntPtr.Zero) {
                            IntPtr pFlag = GlobalLock(hFlag);
                            if (pFlag != IntPtr.Zero) {
                                Marshal.WriteInt32(pFlag, 0);
                                GlobalUnlock(hFlag);
                                if (SetClipboardData(f, hFlag) == IntPtr.Zero) GlobalFree(hFlag);
                            } else {
                                GlobalFree(hFlag);
                            }
                        }
                    }
                    return true;
                } finally {
                    CloseClipboard();
                }
            }
            Thread.Sleep(10);
        }
        return false;
    }

    public static bool FocusAndPaste(long hwndVal) {
        if (!FocusWindow(hwndVal)) return false;
        SendCtrlKey(VK_V);
        return true;
    }

    public static string GetWindowState(long hwndVal) {
        IntPtr hwnd = new IntPtr(hwndVal);
        IntPtr fg = GetForegroundWindow();
        IntPtr fgRoot = fg != IntPtr.Zero ? GetAncestor(fg, GA_ROOTOWNER) : IntPtr.Zero;
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) {
            return "0\t0\t" + fg.ToInt64() + "\t0\t0\t0\t0\t" + fgRoot.ToInt64();
        }
        bool vis = IsWindowVisible(hwnd) && !IsIconic(hwnd);
        RECT r;
        GetWindowRect(hwnd, out r);
        return "1\t" + (vis ? "1" : "0") + "\t" + fg.ToInt64() + "\t" + r.Left + "\t" + r.Top + "\t" + r.Right + "\t" + r.Bottom + "\t" + fgRoot.ToInt64();
    }

// @mod 2026-12-19
    public static string GetInputState() {
        IntPtr fg = GetForegroundWindow();
        POINT pt;
        GetCursorPos(out pt);
        int lbtn = IsDown(0x01) ? 1 : 0;
        int ctrl = IsDown(0x11) ? 1 : 0;
        int shift = IsDown(0x10) ? 1 : 0;
        int nav = (IsDown(0x25) || IsDown(0x26) || IsDown(0x27) || IsDown(0x28) || IsDown(0x24) || IsDown(0x23)) ? 1 : 0;
        int esc = IsDown(0x1B) ? 1 : 0;
        int keyA = IsDown(0x41) ? 1 : 0;
        return fg.ToInt64().ToString() + "\t" + lbtn + "\t" + ctrl + "\t" + shift + "\t" + nav + "\t" + esc + "\t" + keyA + "\t" + pt.X + "\t" + pt.Y;
    }

    public static string GetForegroundInfo() {
        IntPtr hwnd = GetForegroundWindow();
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        var sb = new StringBuilder(256);
        GetWindowText(hwnd, sb, sb.Capacity);
        string procName = "";
        try {
            using (var proc = System.Diagnostics.Process.GetProcessById((int)pid)) {
                procName = proc.ProcessName;
            }
        } catch {}
        string title = sb.ToString().Replace("\r", " ").Replace("\n", " ").Replace("\t", " ");
        return hwnd.ToInt64().ToString() + "\t" + procName + "\t" + title;
    }
}
"@

# @mod 2026-12-19 Zero-clipboard UI Automation selection reader
try {
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes @"
using System;
using System.Text;
using System.Windows.Automation;

public static class InlineUia {
    public static string TryGetSelection() {
        try {
            var el = AutomationElement.FocusedElement;
            if (el == null) return "UNSUPPORTED\t";
            object patObj = null;
            if (!el.TryGetCurrentPattern(TextPattern.Pattern, out patObj) || patObj == null) {
                return "UNSUPPORTED\t";
            }
            var tp = (TextPattern)patObj;
            var ranges = tp.GetSelection();
            if (ranges == null || ranges.Length == 0) return "SUPPORTED\t";
            var sb = new StringBuilder();
            foreach (var r in ranges) {
                string t = r.GetText(12000);
                if (!string.IsNullOrEmpty(t)) {
                    if (sb.Length > 0) sb.Append("\n");
                    sb.Append(t);
                }
            }
            string txt = sb.ToString();
            string b64 = txt.Length > 0 ? Convert.ToBase64String(Encoding.UTF8.GetBytes(txt)) : "";
            return "SUPPORTED\t" + b64;
        } catch {
            return "UNSUPPORTED\t";
        }
    }
}
"@
} catch {}

[Console]::Out.WriteLine("READY")
[Console]::Out.Flush()

# @mod 2026-12-19 Request-ID multiplexed protocol (eliminates timeout desync) + Process.Dispose
while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $raw = $line.Trim()
    if (-not $raw) { continue }
    $reqId = "0"
    $cmd = $raw
    $tabIdx = $raw.IndexOf("`t")
    if ($tabIdx -gt 0) {
        $reqId = $raw.Substring(0, $tabIdx)
        $cmd = $raw.Substring($tabIdx + 1).Trim()
    }
    if ($cmd -eq 'EXIT') { break }
    elseif ($cmd -eq 'GET_FG') {
        $info = [InlineWin32]::GetForegroundInfo()
        [Console]::Out.WriteLine("$reqId`tOK`t$info")
    }
    elseif ($cmd -eq 'HOTKEY_CAPTURE') {
        $cap = [InlineWin32]::HotkeyCapture()
        [Console]::Out.WriteLine("$reqId`tOK`t$cap")
    }
    elseif ($cmd -eq 'COPY') {
        [InlineWin32]::SendCopy()
        [Console]::Out.WriteLine("$reqId`tOK")
    }
    elseif ($cmd -eq 'PASTE_ONLY') {
        [InlineWin32]::SendPasteOnly()
        [Console]::Out.WriteLine("$reqId`tOK")
    }
    # @mod 2026-12-19 Handle empty CLIP_NOHIST command cleanly after .Trim()
    elseif ($cmd -eq 'CLIP_NOHIST' -or $cmd.StartsWith('CLIP_NOHIST ')) {
        $b64 = if ($cmd.Length -gt 12) { $cmd.Substring(12).Trim() } else { "" }
        $txt = if ($b64.Length -gt 0) { [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64)) } else { "" }
        $ok = [InlineWin32]::SetClipboardTextNoHistory($txt)
        [Console]::Out.WriteLine("$reqId`tOK`t$ok")
    }
    elseif ($cmd.StartsWith('FOCUS ')) {
        $hwndStr = $cmd.Substring(6).Trim()
        $ok = [InlineWin32]::FocusWindow([long]$hwndStr)
        [Console]::Out.WriteLine("$reqId`tOK`t$ok")
    }
    elseif ($cmd.StartsWith('PASTE ')) {
        $hwndStr = $cmd.Substring(6).Trim()
        $ok = [InlineWin32]::FocusAndPaste([long]$hwndStr)
        [Console]::Out.WriteLine("$reqId`tOK`t$ok")
    }
    elseif ($cmd.StartsWith('COPY_ALL ')) {
        $hwndStr = $cmd.Substring(9).Trim()
        $ok = [InlineWin32]::FocusSelectAllAndCopy([long]$hwndStr)
        [Console]::Out.WriteLine("$reqId`tOK`t$ok")
    }
    elseif ($cmd.StartsWith('WIN_STATE ')) {
        $hwndStr = $cmd.Substring(10).Trim()
        $st = [InlineWin32]::GetWindowState([long]$hwndStr)
        [Console]::Out.WriteLine("$reqId`tOK`t$st")
    }
    elseif ($cmd -eq 'INPUT_STATE') {
        $ist = [InlineWin32]::GetInputState()
        [Console]::Out.WriteLine("$reqId`tOK`t$ist")
    }
    elseif ($cmd -eq 'UIA_SEL') {
        $usel = "UNSUPPORTED`t"
        try { $usel = [InlineUia]::TryGetSelection() } catch {}
        [Console]::Out.WriteLine("$reqId`tOK`t$usel")
    }
    elseif ($cmd -eq 'LIST_APPS') {
        $seen = @{}
        $items = @()
        $skip = @('electron','textinputhost','applicationframehost','nvidia overlay','systemsettings','shellexperiencehost','searchhost','explorer','lockapp')
        foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
            try {
                if ($p.MainWindowHandle -ne [IntPtr]::Zero -and $p.MainWindowTitle) {
                    $pn = $p.ProcessName
                    $low = $pn.ToLowerInvariant()
                    if ($skip -contains $low -or $seen.ContainsKey($low)) { continue }
                    $seen[$low] = $true
                    $t = $p.MainWindowTitle.Replace("`r"," ").Replace("`n"," ").Replace("`t"," ")
                    if ($t.Length -gt 60) { $t = $t.Substring(0, 60) }
                    $items += "$pn`t$t"
                }
            } catch {} finally {
                try { $p.Dispose() } catch {}
            }
        }
        $joined = ($items -join "`n")
        $b64 = if ($joined.Length -gt 0) { [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($joined)) } else { "" }
        [Console]::Out.WriteLine("$reqId`tOK`t$b64")
    }
    else {
        [Console]::Out.WriteLine("$reqId`tERR`tUNKNOWN")
    }
    [Console]::Out.Flush()
}
