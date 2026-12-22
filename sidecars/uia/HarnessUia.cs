// Harness Windows UI Automation sidecar (P2.10).
// Speaks JSON lines over stdin/stdout; supports ping and element-from-point.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

internal static class HarnessUia
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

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
            { "name", el.Current.Name ?? "" }
        };
    }

    private static List<Dictionary<string, object>> GetAncestorPath(AutomationElement element, IntPtr targetHwnd)
    {
        var path = new List<Dictionary<string, object>>();
        AutomationElement root = AutomationElement.RootElement;
        TreeWalker walker = TreeWalker.ControlViewWalker;
        AutomationElement current = element;
        int guard = 0;
        while (current != null && guard < 32)
        {
            guard++;
            if (current.Equals(root)) break;
            AutomationElement parent = null;
            try { parent = walker.GetParent(current); } catch { break; }
            if (parent == null || parent.Equals(root)) break;
            try
            {
                path.Add(BuildAncestor(parent));
                if (targetHwnd != IntPtr.Zero && new IntPtr(parent.Current.NativeWindowHandle) == targetHwnd)
                {
                    break;
                }
            }
            catch
            {
                break;
            }
            current = parent;
        }
        path.Reverse();
        return path;
    }

    private static bool BelongsToTargetWindow(AutomationElement el, IntPtr targetHwnd, int targetPid)
    {
        if (targetHwnd == IntPtr.Zero) return true;
        try
        {
            if (targetPid > 0 && el.Current.ProcessId == targetPid) return true;
            TreeWalker walker = TreeWalker.ControlViewWalker;
            AutomationElement cur = el;
            for (int i = 0; i < 32 && cur != null; i++)
            {
                if (new IntPtr(cur.Current.NativeWindowHandle) == targetHwnd) return true;
                cur = walker.GetParent(cur);
            }
        }
        catch
        {
            // Ignore stale UIA element errors.
        }
        return false;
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
            try
            {
                bounds = el.Current.BoundingRectangle;
            }
            catch
            {
                continue;
            }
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
        return new Dictionary<string, object>
        {
            { "automationId", el.Current.AutomationId ?? "" },
            { "controlType", CleanControlType(el.Current.ControlType) },
            { "name", el.Current.Name ?? "" },
            { "rect", RectToDict(el.Current.BoundingRectangle) },
            { "ancestorPath", GetAncestorPath(el, targetHwnd) }
        };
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

    private static int Main()
    {
        EnableDpiAwareness();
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
            Console.Out.WriteLine(Json.Serialize(resp));
            Console.Out.Flush();
        }
        return 0;
    }
}
