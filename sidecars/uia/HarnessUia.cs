// Harness Windows UI Automation sidecar (P2.10 + P3.5).
// Speaks JSON lines over stdin/stdout; supports ping, element-from-point, and start-hooks/stop-hooks.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

internal static class HarnessUia
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    private static readonly object StdoutLock = new object();

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    private delegate IntPtr LowLevelHookProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int x;
        public int y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSG
    {
        public IntPtr hwnd;
        public uint message;
        public IntPtr wParam;
        public IntPtr lParam;
        public uint time;
        public POINT pt;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MSLLHOOKSTRUCT
    {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelHookProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

    [DllImport("user32.dll")]
    private static extern bool PeekMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax, uint wRemoveMsg);

    [DllImport("user32.dll")]
    private static extern bool TranslateMessage(ref MSG lpMsg);

    [DllImport("user32.dll")]
    private static extern IntPtr DispatchMessage(ref MSG lpMsg);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern IntPtr WindowFromPoint(POINT Point);

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr hwnd, uint gaFlags);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    private static extern uint MapVirtualKey(uint uCode, uint uMapType);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;
    private const uint WM_QUIT = 0x0012;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const uint GA_ROOT = 2;
    private const uint MAPVK_VK_TO_CHAR = 2;

    private const int VK_SHIFT = 0x10;
    private const int VK_CONTROL = 0x11;
    private const int VK_MENU = 0x12;
    private const int VK_LWIN = 0x5B;
    private const int VK_RWIN = 0x5C;
    private const int VK_LSHIFT = 0xA0;
    private const int VK_RSHIFT = 0xA1;
    private const int VK_LCONTROL = 0xA2;
    private const int VK_RCONTROL = 0xA3;
    private const int VK_LMENU = 0xA4;
    private const int VK_RMENU = 0xA5;

    private sealed class PendingHookEvent
    {
        public bool IsClick;
        public bool IsRight;
        public int X;
        public int Y;
        public uint VkCode;
        public bool Ctrl;
        public bool Alt;
        public bool Shift;
        public bool Meta;
        public IntPtr HitRootHwnd;
        public IntPtr TargetHwnd;
        public int TargetPid;
    }

    private sealed class HookStartState
    {
        public readonly object Sync = new object();
        public readonly ManualResetEvent Ready = new ManualResetEvent(false);
        public bool TimedOut;
        public bool Disposed;
        public string InstallError;

        public void Complete(string error)
        {
            lock (Sync)
            {
                InstallError = error;
                if (!Disposed)
                {
                    Ready.Set();
                }
            }
        }
    }

    private static readonly object HookStateLock = new object();
    private static readonly object QueueLock = new object();
    private static readonly Queue<PendingHookEvent> EventQueue = new Queue<PendingHookEvent>();
    private static AutoResetEvent QueueSignal;
    private static volatile bool HooksRunning;
    private static volatile bool WorkerStop;
    private static int HookTargetPid;
    private static IntPtr HookTargetHwnd;
    private static uint HookThreadId;
    private static Thread HookThread;
    private static Thread WorkerThread;
    private static IntPtr MouseHookHandle;
    private static IntPtr KeyboardHookHandle;
    private static LowLevelHookProc MouseProcDelegate;
    private static LowLevelHookProc KeyboardProcDelegate;

    private static void WriteJsonLine(Dictionary<string, object> payload)
    {
        string serialized = Json.Serialize(payload);
        lock (StdoutLock)
        {
            Console.Out.WriteLine(serialized);
            Console.Out.Flush();
        }
    }

    private static void EnableDpiAwareness()
    {
        try
        {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        }
        catch
        {
            // Older Windows builds lack SetProcessDpiAwarenessContext.
        }
        try
        {
            SetProcessDPIAware();
        }
        catch
        {
            // Ignore if unavailable.
        }
    }

    private static string CleanControlType(ControlType ct)
    {
        if (ct == null || string.IsNullOrEmpty(ct.ProgrammaticName)) return "Custom";
        const string prefix = "ControlType.";
        string name = ct.ProgrammaticName;
        return name.StartsWith(prefix, StringComparison.Ordinal) ? name.Substring(prefix.Length) : name;
    }

    private static Dictionary<string, object> RectToDict(Rect r)
    {
        if (r.IsEmpty || double.IsInfinity(r.Width) || double.IsInfinity(r.Height))
        {
            return new Dictionary<string, object> { { "x", 0 }, { "y", 0 }, { "width", 0 }, { "height", 0 } };
        }
        return new Dictionary<string, object>
        {
            { "x", (int)Math.Round(r.Left) },
            { "y", (int)Math.Round(r.Top) },
            { "width", Math.Max(0, (int)Math.Round(r.Width)) },
            { "height", Math.Max(0, (int)Math.Round(r.Height)) }
        };
    }

    private static Dictionary<string, object> BuildAncestor(AutomationElement el)
    {
        return new Dictionary<string, object>
        {
            { "automationId", el.Current.AutomationId ?? "" },
            { "controlType", CleanControlType(el.Current.ControlType) },
            { "name", el.Current.Name ?? "" },
            { "rect", RectToDict(el.Current.BoundingRectangle) }
        };
    }

    private static bool WalkToTargetWindow(
        AutomationElement start,
        bool includeStart,
        IntPtr targetHwnd,
        Action<AutomationElement> visit)
    {
        if (start == null) return false;
        AutomationElement root = AutomationElement.RootElement;
        TreeWalker walker = TreeWalker.ControlViewWalker;
        AutomationElement cur = start;
        if (!includeStart)
        {
            if (cur.Equals(root)) return false;
            try { cur = walker.GetParent(cur); } catch { return false; }
        }
        for (int i = 0; i < 32 && cur != null; i++)
        {
            if (cur.Equals(root)) break;
            try
            {
                if (visit != null) visit(cur);
                if (targetHwnd != IntPtr.Zero && new IntPtr(cur.Current.NativeWindowHandle) == targetHwnd)
                {
                    return true;
                }
                cur = walker.GetParent(cur);
            }
            catch
            {
                break;
            }
        }
        return false;
    }

    private static List<Dictionary<string, object>> GetAncestorPath(AutomationElement element, IntPtr targetHwnd)
    {
        var path = new List<Dictionary<string, object>>();
        WalkToTargetWindow(element, false, targetHwnd, cur => path.Add(BuildAncestor(cur)));
        path.Reverse();
        return path;
    }

    private static bool BelongsToTargetWindow(AutomationElement el, IntPtr targetHwnd, int targetPid)
    {
        if (targetHwnd == IntPtr.Zero) return true;
        try
        {
            if (targetPid > 0 && el.Current.ProcessId == targetPid) return true;
        }
        catch
        {
            return false;
        }
        return WalkToTargetWindow(el, true, targetHwnd, null);
    }

    private static AutomationElement HitTestWindowTree(AutomationElement rootWindow, Point pt)
    {
        TreeWalker walker = TreeWalker.ControlViewWalker;
        AutomationElement best = null;
        int bestDepth = -1;
        var stack = new Stack<KeyValuePair<AutomationElement, int>>();
        stack.Push(new KeyValuePair<AutomationElement, int>(rootWindow, 0));
        int visited = 0;

        while (stack.Count > 0 && visited < 2000)
        {
            visited++;
            var item = stack.Pop();
            AutomationElement el = item.Key;
            int depth = item.Value;
            Rect bounds;
            bool isOffscreen;
            try
            {
                isOffscreen = el.Current.IsOffscreen;
                bounds = el.Current.BoundingRectangle;
            }
            catch
            {
                continue;
            }
            if (isOffscreen) continue;
            if (bounds.IsEmpty || bounds.Width <= 0 || bounds.Height <= 0) continue;
            if (!bounds.Contains(pt)) continue;

            if (depth >= bestDepth)
            {
                best = el;
                bestDepth = depth;
            }

            // Push children in reverse order so first child is popped first and later siblings win ties.
            var children = new List<AutomationElement>();
            try
            {
                AutomationElement child = walker.GetFirstChild(el);
                while (child != null && children.Count < 256)
                {
                    children.Add(child);
                    child = walker.GetNextSibling(child);
                }
            }
            catch
            {
                // Ignore child walk errors.
            }
            for (int i = children.Count - 1; i >= 0; i--)
            {
                stack.Push(new KeyValuePair<AutomationElement, int>(children[i], depth + 1));
            }
        }
        return best;
    }

    private static Dictionary<string, object> ElementToDict(AutomationElement el, IntPtr targetHwnd)
    {
        var dict = BuildAncestor(el);
        dict["ancestorPath"] = GetAncestorPath(el, targetHwnd);
        return dict;
    }

    private static IntPtr ParseHwnd(object raw)
    {
        if (raw == null) return IntPtr.Zero;
        string s = Convert.ToString(raw).Trim();
        if (string.IsNullOrEmpty(s)) return IntPtr.Zero;
        try
        {
            long val = s.StartsWith("0x", StringComparison.OrdinalIgnoreCase)
                ? Convert.ToInt64(s.Substring(2), 16)
                : Convert.ToInt64(s, 10);
            return new IntPtr(val);
        }
        catch
        {
            return IntPtr.Zero;
        }
    }

    private static Dictionary<string, object> HandleElementFromPoint(Dictionary<string, object> req, object id)
    {
        IntPtr targetHwnd = req.ContainsKey("hwnd") ? ParseHwnd(req["hwnd"]) : IntPtr.Zero;
        AutomationElement targetWindow = null;
        Rect winRect = Rect.Empty;
        int targetPid = 0;

        if (targetHwnd != IntPtr.Zero)
        {
            try
            {
                targetWindow = AutomationElement.FromHandle(targetHwnd);
                if (targetWindow != null)
                {
                    winRect = targetWindow.Current.BoundingRectangle;
                    targetPid = targetWindow.Current.ProcessId;
                }
            }
            catch
            {
                targetWindow = null;
            }
        }

        Point pt;
        if (req.ContainsKey("nx") && req.ContainsKey("ny") && !winRect.IsEmpty && winRect.Width > 0 && winRect.Height > 0)
        {
            double nx = Math.Max(0, Math.Min(1, Convert.ToDouble(req["nx"])));
            double ny = Math.Max(0, Math.Min(1, Convert.ToDouble(req["ny"])));
            pt = new Point(winRect.Left + nx * winRect.Width, winRect.Top + ny * winRect.Height);
        }
        else
        {
            double x = req.ContainsKey("x") ? Convert.ToDouble(req["x"]) : 0;
            double y = req.ContainsKey("y") ? Convert.ToDouble(req["y"]) : 0;
            pt = new Point(x, y);
        }

        AutomationElement el = null;
        try
        {
            el = AutomationElement.FromPoint(pt);
        }
        catch
        {
            el = null;
        }

        // When Harness's frozen mirror window covers the target window, FromPoint hits Harness instead of targetHwnd.
        if (targetWindow != null && (el == null || !BelongsToTargetWindow(el, targetHwnd, targetPid)))
        {
            AutomationElement occludedHit = HitTestWindowTree(targetWindow, pt);
            if (occludedHit != null) el = occludedHit;
        }

        var resp = new Dictionary<string, object>
        {
            { "id", id },
            { "ok", true },
            { "element", el == null ? null : ElementToDict(el, targetHwnd) }
        };
        if (!winRect.IsEmpty)
        {
            resp["windowRect"] = RectToDict(winRect);
        }
        return resp;
    }

    private static bool IsModifierKey(uint vkCode)
    {
        int vk = (int)vkCode;
        return vk == VK_SHIFT || vk == VK_CONTROL || vk == VK_MENU ||
               vk == VK_LSHIFT || vk == VK_RSHIFT ||
               vk == VK_LCONTROL || vk == VK_RCONTROL ||
               vk == VK_LMENU || vk == VK_RMENU ||
               vk == VK_LWIN || vk == VK_RWIN;
    }

    private static bool IsKeyDown(int vk)
    {
        return (GetAsyncKeyState(vk) & 0x8000) != 0;
    }

    private static string FormatKeyName(uint vkCode, bool shift)
    {
        switch (vkCode)
        {
            case 0x08: return "Backspace";
            case 0x09: return "Tab";
            case 0x0D: return "Enter";
            case 0x1B: return "Escape";
            case 0x20: return "Space";
            case 0x21: return "PageUp";
            case 0x22: return "PageDown";
            case 0x23: return "End";
            case 0x24: return "Home";
            case 0x25: return "ArrowLeft";
            case 0x26: return "ArrowUp";
            case 0x27: return "ArrowRight";
            case 0x28: return "ArrowDown";
            case 0x2D: return "Insert";
            case 0x2E: return "Delete";
        }
        if (vkCode >= 0x70 && vkCode <= 0x7B) return "F" + (vkCode - 0x6F);
        if (vkCode >= 0x30 && vkCode <= 0x39) return ((char)vkCode).ToString();
        if (vkCode >= 0x41 && vkCode <= 0x5A)
        {
            char letter = (char)vkCode;
            return shift ? letter.ToString() : char.ToLowerInvariant(letter).ToString();
        }
        uint ch = MapVirtualKey(vkCode, MAPVK_VK_TO_CHAR) & 0xFFFF;
        if (ch >= 32 && ch < 127) return ((char)ch).ToString();
        return "Key_" + vkCode;
    }

    private static string FormatKeyCombo(PendingHookEvent ev, bool maskSingleChar)
    {
        string keyName = FormatKeyName(ev.VkCode, ev.Shift);
        if (maskSingleChar && keyName.Length == 1) keyName = "•";
        var parts = new List<string>();
        if (ev.Ctrl) parts.Add("Ctrl");
        if (ev.Alt) parts.Add("Alt");
        if (ev.Shift && (keyName.Length > 1 || ev.Ctrl || ev.Alt || ev.Meta)) parts.Add("Shift");
        if (ev.Meta) parts.Add("Meta");
        parts.Add(keyName);
        return string.Join("+", parts.ToArray());
    }

    private static void EnqueueHookEvent(PendingHookEvent ev)
    {
        lock (QueueLock)
        {
            EventQueue.Enqueue(ev);
        }
        AutoResetEvent signal = QueueSignal;
        if (signal != null)
        {
            try { signal.Set(); } catch { }
        }
    }

    private static IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && HooksRunning)
        {
            int msg = wParam.ToInt32();
            if (msg == WM_LBUTTONDOWN || msg == WM_RBUTTONDOWN)
            {
                var info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                IntPtr hitHwnd = WindowFromPoint(info.pt);
                IntPtr rootHwnd = hitHwnd != IntPtr.Zero ? GetAncestor(hitHwnd, GA_ROOT) : IntPtr.Zero;
                if (rootHwnd == IntPtr.Zero) rootHwnd = hitHwnd;
                uint pid = 0;
                if (rootHwnd != IntPtr.Zero) GetWindowThreadProcessId(rootHwnd, out pid);
                if (pid == 0 && hitHwnd != IntPtr.Zero) GetWindowThreadProcessId(hitHwnd, out pid);

                int targetPid = HookTargetPid;
                IntPtr targetHwnd = HookTargetHwnd;
                bool matches = (targetPid > 0 && (int)pid == targetPid) ||
                               (targetPid <= 0 && targetHwnd != IntPtr.Zero && rootHwnd == targetHwnd);
                if (matches)
                {
                    EnqueueHookEvent(new PendingHookEvent
                    {
                        IsClick = true,
                        IsRight = msg == WM_RBUTTONDOWN,
                        X = info.pt.x,
                        Y = info.pt.y,
                        HitRootHwnd = rootHwnd,
                        TargetHwnd = targetHwnd,
                        TargetPid = targetPid
                    });
                }
            }
        }
        return CallNextHookEx(MouseHookHandle, nCode, wParam, lParam);
    }

    private static IntPtr KeyboardHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && HooksRunning)
        {
            int msg = wParam.ToInt32();
            if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN)
            {
                var info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
                if (!IsModifierKey(info.vkCode))
                {
                    IntPtr fg = GetForegroundWindow();
                    uint pid = 0;
                    if (fg != IntPtr.Zero) GetWindowThreadProcessId(fg, out pid);
                    int targetPid = HookTargetPid;
                    IntPtr targetHwnd = HookTargetHwnd;
                    bool matches = (targetPid > 0 && (int)pid == targetPid) ||
                                   (targetPid <= 0 && targetHwnd != IntPtr.Zero && fg == targetHwnd);
                    if (matches)
                    {
                        EnqueueHookEvent(new PendingHookEvent
                        {
                            IsClick = false,
                            VkCode = info.vkCode,
                            Ctrl = IsKeyDown(VK_CONTROL),
                            Alt = IsKeyDown(VK_MENU),
                            Shift = IsKeyDown(VK_SHIFT),
                            Meta = IsKeyDown(VK_LWIN) || IsKeyDown(VK_RWIN),
                            HitRootHwnd = fg,
                            TargetHwnd = targetHwnd,
                            TargetPid = targetPid
                        });
                    }
                }
            }
        }
        return CallNextHookEx(KeyboardHookHandle, nCode, wParam, lParam);
    }

    private static void HookWorkerLoop()
    {
        while (!WorkerStop)
        {
            PendingHookEvent ev = null;
            lock (QueueLock)
            {
                if (EventQueue.Count > 0) ev = EventQueue.Dequeue();
            }
            if (ev == null)
            {
                AutoResetEvent signal = QueueSignal;
                if (signal == null) break;
                signal.WaitOne(200);
                continue;
            }
            try
            {
                IntPtr rectHwnd = (ev.HitRootHwnd != IntPtr.Zero && IsWindow(ev.HitRootHwnd))
                    ? ev.HitRootHwnd
                    : ((ev.TargetHwnd != IntPtr.Zero && IsWindow(ev.TargetHwnd)) ? ev.TargetHwnd : IntPtr.Zero);
                RECT winRect = new RECT();
                bool hasRect = rectHwnd != IntPtr.Zero && GetWindowRect(rectHwnd, out winRect);
                int viewportW = hasRect ? Math.Max(0, winRect.Right - winRect.Left) : 0;
                int viewportH = hasRect ? Math.Max(0, winRect.Bottom - winRect.Top) : 0;

                if (ev.IsClick)
                {
                    AutomationElement el = null;
                    try
                    {
                        el = AutomationElement.FromPoint(new Point(ev.X, ev.Y));
                        if (el != null && !BelongsToTargetWindow(el, ev.TargetHwnd, ev.TargetPid))
                        {
                            el = null;
                        }
                    }
                    catch
                    {
                        el = null;
                    }
                    int relX = hasRect ? ev.X - winRect.Left : ev.X;
                    int relY = hasRect ? ev.Y - winRect.Top : ev.Y;
                    if (hasRect && viewportW > 0 && viewportH > 0)
                    {
                        relX = Math.Max(0, Math.Min(viewportW, relX));
                        relY = Math.Max(0, Math.Min(viewportH, relY));
                    }
                    else
                    {
                        relX = Math.Max(0, relX);
                        relY = Math.Max(0, relY);
                    }
                    var payload = new Dictionary<string, object>
                    {
                        { "event", "input" },
                        { "kind", "click" },
                        { "button", ev.IsRight ? "right" : "left" },
                        { "x", relX },
                        { "y", relY },
                        { "element", el == null ? null : ElementToDict(el, rectHwnd) }
                    };
                    if (viewportW > 0 && viewportH > 0)
                    {
                        payload["viewportWidth"] = viewportW;
                        payload["viewportHeight"] = viewportH;
                    }
                    WriteJsonLine(payload);
                }
                else
                {
                    AutomationElement el = null;
                    bool isPassword = false;
                    try
                    {
                        AutomationElement focused = AutomationElement.FocusedElement;
                        if (focused != null && BelongsToTargetWindow(focused, ev.TargetHwnd, ev.TargetPid))
                        {
                            el = focused;
                            isPassword = focused.Current.IsPassword;
                        }
                    }
                    catch
                    {
                        el = null;
                    }
                    var payload = new Dictionary<string, object>
                    {
                        { "event", "input" },
                        { "kind", "key" },
                        { "key", FormatKeyCombo(ev, isPassword) },
                        { "element", el == null ? null : ElementToDict(el, rectHwnd) }
                    };
                    if (viewportW > 0 && viewportH > 0)
                    {
                        payload["viewportWidth"] = viewportW;
                        payload["viewportHeight"] = viewportH;
                    }
                    WriteJsonLine(payload);
                }
            }
            catch
            {
                // Keep worker alive if one UIA lookup fails.
            }
        }
    }

    private static void StopHooks()
    {
        lock (HookStateLock)
        {
            HooksRunning = false;
            uint tid = HookThreadId;
            if (tid != 0)
            {
                PostThreadMessage(tid, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
            }
            Thread ht = HookThread;
            if (ht != null && ht.IsAlive)
            {
                ht.Join(2000);
            }
            HookThread = null;
            HookThreadId = 0;

            WorkerStop = true;
            AutoResetEvent signal = QueueSignal;
            if (signal != null)
            {
                try { signal.Set(); } catch { }
            }
            Thread wt = WorkerThread;
            if (wt != null && wt.IsAlive)
            {
                wt.Join(2000);
            }
            WorkerThread = null;
            if (signal != null)
            {
                try { signal.Close(); } catch { }
            }
            QueueSignal = null;
            lock (QueueLock)
            {
                EventQueue.Clear();
            }
            MouseProcDelegate = null;
            KeyboardProcDelegate = null;
            HookTargetPid = 0;
            HookTargetHwnd = IntPtr.Zero;
        }
    }

    private static Dictionary<string, object> HandleStartHooks(Dictionary<string, object> req, object id)
    {
        int pid = 0;
        if (req.ContainsKey("pid") && req["pid"] != null)
        {
            try { pid = Convert.ToInt32(req["pid"]); } catch { pid = 0; }
        }
        if (pid <= 0)
        {
            return new Dictionary<string, object>
            {
                { "id", id },
                { "ok", false },
                { "error", "pid must be a positive integer" }
            };
        }
        IntPtr hwnd = req.ContainsKey("hwnd") ? ParseHwnd(req["hwnd"]) : IntPtr.Zero;

        StopHooks();

        lock (HookStateLock)
        {
            HookTargetPid = pid;
            HookTargetHwnd = hwnd;
            WorkerStop = false;
            QueueSignal = new AutoResetEvent(false);

            WorkerThread = new Thread(HookWorkerLoop);
            WorkerThread.IsBackground = true;
            WorkerThread.SetApartmentState(ApartmentState.MTA);
            WorkerThread.Start();

            var state = new HookStartState();

            HookThread = new Thread(() =>
            {
                MSG msg;
                PeekMessage(out msg, IntPtr.Zero, 0, 0, 0);
                uint tid = GetCurrentThreadId();
                lock (state.Sync)
                {
                    if (state.TimedOut) return;
                    HookThreadId = tid;
                }

                MouseProcDelegate = MouseHookCallback;
                KeyboardProcDelegate = KeyboardHookCallback;
                IntPtr hMod = GetModuleHandle(null);
                string err = null;
                MouseHookHandle = SetWindowsHookEx(WH_MOUSE_LL, MouseProcDelegate, hMod, 0);
                if (MouseHookHandle == IntPtr.Zero)
                {
                    err = "SetWindowsHookEx(WH_MOUSE_LL) failed: " + Marshal.GetLastWin32Error();
                }
                else
                {
                    KeyboardHookHandle = SetWindowsHookEx(WH_KEYBOARD_LL, KeyboardProcDelegate, hMod, 0);
                    if (KeyboardHookHandle == IntPtr.Zero)
                    {
                        err = "SetWindowsHookEx(WH_KEYBOARD_LL) failed: " + Marshal.GetLastWin32Error();
                    }
                }

                if (err != null)
                {
                    if (MouseHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(MouseHookHandle); MouseHookHandle = IntPtr.Zero; }
                    if (KeyboardHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(KeyboardHookHandle); KeyboardHookHandle = IntPtr.Zero; }
                    state.Complete(err);
                    return;
                }

                bool aborted;
                lock (state.Sync)
                {
                    aborted = state.TimedOut;
                    if (!aborted)
                    {
                        HooksRunning = true;
                    }
                }
                if (aborted)
                {
                    if (MouseHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(MouseHookHandle); MouseHookHandle = IntPtr.Zero; }
                    if (KeyboardHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(KeyboardHookHandle); KeyboardHookHandle = IntPtr.Zero; }
                    return;
                }
                state.Complete(null);

                while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
                {
                    TranslateMessage(ref msg);
                    DispatchMessage(ref msg);
                }

                HooksRunning = false;
                if (MouseHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(MouseHookHandle); MouseHookHandle = IntPtr.Zero; }
                if (KeyboardHookHandle != IntPtr.Zero) { UnhookWindowsHookEx(KeyboardHookHandle); KeyboardHookHandle = IntPtr.Zero; }
            });
            HookThread.IsBackground = true;
            HookThread.Start();

            bool signaled = state.Ready.WaitOne(3000);
            string installError;
            lock (state.Sync)
            {
                if (!signaled)
                {
                    state.TimedOut = true;
                }
                installError = state.InstallError;
                state.Disposed = true;
                state.Ready.Close();
            }
            if (installError == null && !signaled)
            {
                installError = "Timed out installing input hooks";
            }

            if (installError != null)
            {
                StopHooks();
                return new Dictionary<string, object>
                {
                    { "id", id },
                    { "ok", false },
                    { "error", installError }
                };
            }
        }

        return new Dictionary<string, object>
        {
            { "id", id },
            { "ok", true }
        };
    }

    private static int Main()
    {
        EnableDpiAwareness();
        try
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                object id = null;
                Dictionary<string, object> resp;
                try
                {
                    var req = Json.Deserialize<Dictionary<string, object>>(line);
                    if (req == null)
                    {
                        resp = new Dictionary<string, object> { { "ok", false }, { "error", "empty request" } };
                    }
                    else
                    {
                        req.TryGetValue("id", out id);
                        string cmd = req.ContainsKey("cmd") ? Convert.ToString(req["cmd"]) : "";
                        if (cmd == "ping")
                        {
                            resp = new Dictionary<string, object>
                            {
                                { "id", id },
                                { "ok", true },
                                { "version", "1" }
                            };
                        }
                        else if (cmd == "element-from-point")
                        {
                            resp = HandleElementFromPoint(req, id);
                        }
                        else if (cmd == "start-hooks")
                        {
                            resp = HandleStartHooks(req, id);
                        }
                        else if (cmd == "stop-hooks")
                        {
                            StopHooks();
                            resp = new Dictionary<string, object>
                            {
                                { "id", id },
                                { "ok", true }
                            };
                        }
                        else
                        {
                            resp = new Dictionary<string, object>
                            {
                                { "id", id },
                                { "ok", false },
                                { "error", "unknown command: " + cmd }
                            };
                        }
                    }
                }
                catch (Exception ex)
                {
                    resp = new Dictionary<string, object>
                    {
                        { "id", id },
                        { "ok", false },
                        { "error", ex.Message }
                    };
                }
                WriteJsonLine(resp);
            }
        }
        finally
        {
            StopHooks();
        }
        return 0;
    }
}
