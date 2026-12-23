// Main-process z-order tracked overlay controller for native Windows Target Apps (P2.8, ADR 0003).
// Uses a persistent PowerShell Win32 helper speaking JSON lines over stdio (no SetParent, no native addons).
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { createInterface } from 'node:readline'
import type { StageBounds } from '../shared/protocol'
import {
  hasWindowDrifted,
  isStageTooSmall,
  type WindowsStageEvent,
  type WindowsStageStatus,
  type WindowsWindowInfo,
} from '../shared/windows-stage'

export interface SyncWindowArgs {
  hwnd: string
  ownerHwnd: string
  bounds: StageBounds
  harnessFocused: boolean
  minimized: boolean
  visible: boolean
}

export type SyncWindowResult =
  | { ok: true; drifted?: boolean }
  | { ok: false; reason: 'closed' | string }

export interface Win32Bridge {
  list(): Promise<WindowsWindowInfo[]>
  sync(args: SyncWindowArgs): Promise<SyncWindowResult>
  dispose(): void
}

export interface WindowsOverlayControllerOptions {
  bridge?: Win32Bridge
  captureMirror(window: WindowsWindowInfo): Promise<string | null>
  onEvent(event: WindowsStageEvent): void
}

export interface WindowsOverlayController {
  listWindows(): Promise<WindowsWindowInfo[]>
  attach(window: WindowsWindowInfo): void
  attachByPid(pid: number, timeoutMs?: number): Promise<WindowsWindowInfo | null>
  detach(): void
  sync(args: Omit<SyncWindowArgs, 'hwnd'>): Promise<void>
  freeze(): Promise<string | null>
  getActive(): WindowsWindowInfo | null
  dispose(): void
}

const WIN32_HELPER_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class HarnessWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOZORDER = 0x0004;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_ASYNCWINDOWPOS = 0x4000;
    public const int SW_MINIMIZE = 6;
    public const int SW_RESTORE = 9;
    public const uint GW_HWNDPREV = 3;

    public static object[] ListWindows() {
        var list = new List<object>();
        EnumWindows((hwnd, lParam) => {
            if (!IsWindowVisible(hwnd)) return true;
            int len = GetWindowTextLength(hwnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hwnd, sb, sb.Capacity);
            string title = sb.ToString();
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            string procName = "";
            try { procName = Process.GetProcessById((int)pid).ProcessName; } catch {}
            RECT r;
            if (!GetWindowRect(hwnd, out r)) return true;
            int w = Math.Max(0, r.Right - r.Left);
            int h = Math.Max(0, r.Bottom - r.Top);
            if (w == 0 || h == 0) return true;
            list.Add(new {
                hwnd = "0x" + hwnd.ToInt64().ToString("x"),
                pid = (int)pid,
                processName = procName,
                title = title,
                bounds = new { x = r.Left, y = r.Top, width = w, height = h },
                // shortcut: hardcoded floor instead of WM_GETMINMAXINFO; query real min tracking size when windows reject resize.
                minSize = new { width = 200, height = 150 },
                minimized = IsIconic(hwnd)
            });
            return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }

    public static bool SyncWindow(long hwndVal, long ownerVal, int x, int y, int w, int h, bool minimized, bool harnessFocused, bool visible) {
        IntPtr hwnd = new IntPtr(hwndVal);
        if (!IsWindow(hwnd)) return false;
        if (minimized) {
            if (!IsIconic(hwnd)) ShowWindow(hwnd, SW_MINIMIZE);
            return true;
        }
        if (!visible) {
            IntPtr lowerOwner = new IntPtr(ownerVal);
            if (lowerOwner != IntPtr.Zero && IsWindow(lowerOwner)) {
                return SetWindowPos(hwnd, lowerOwner, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            }
            return true;
        }
        if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
        IntPtr owner = new IntPtr(ownerVal);
        // Never use HWND_TOPMOST: place just above Harness when focused, or below the window above Harness otherwise.
        IntPtr insertAfter = IntPtr.Zero;
        uint flags = SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS;
        if (owner != IntPtr.Zero && IsWindow(owner)) {
            IntPtr aboveOwner = GetWindow(owner, GW_HWNDPREV);
            insertAfter = harnessFocused || aboveOwner == IntPtr.Zero ? IntPtr.Zero : aboveOwner;
        } else {
            flags |= SWP_NOZORDER;
        }
        return SetWindowPos(hwnd, insertAfter, x, y, w, h, flags);
    }
}
"@
while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    try {
        $req = $line | ConvertFrom-Json
        if ($req.cmd -eq 'list') {
            $windows = [HarnessWin32]::ListWindows()
            $resp = @{ id = $req.id; ok = $true; windows = $windows }
        } elseif ($req.cmd -eq 'sync') {
            $hwnd = [Convert]::ToInt64($req.hwnd, 16)
            $owner = if ($req.ownerHwnd) { [Convert]::ToInt64($req.ownerHwnd, 16) } else { 0 }
            $ok = [HarnessWin32]::SyncWindow(
                $hwnd, $owner,
                [int]$req.bounds.x, [int]$req.bounds.y, [int]$req.bounds.width, [int]$req.bounds.height,
                [bool]$req.minimized, [bool]$req.harnessFocused, [bool]$req.visible
            )
            if (-not $ok) {
                $exists = [HarnessWin32]::IsWindow((New-Object IntPtr $hwnd))
                $resp = @{ id = $req.id; ok = $false; reason = $(if (-not $exists) { 'closed' } else { 'SetWindowPos failed' }) }
            } else {
                $resp = @{ id = $req.id; ok = $true }
            }
        } else {
            $resp = @{ id = $req.id; ok = $false; reason = 'unknown command' }
        }
    } catch {
        $resp = @{ id = $req.id; ok = $false; reason = $_.Exception.Message }
    }
    [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress -Depth 6))
}
`

function createPowerShellWin32Bridge(): Win32Bridge {
  let proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  let nextId = 1
  const pending = new Map<number, (value: Record<string, unknown>) => void>()

  const ensureProc = (): ChildProcessByStdio<Writable, Readable, null> | null => {
    if (process.platform !== 'win32') return null
    if (proc && !proc.killed) return proc
    const encoded = Buffer.from(WIN32_HELPER_SCRIPT, 'utf16le').toString('base64')
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    })
    proc = child
    // Ignore async EPIPE/EOF errors when PowerShell exits during a write; onProcEnd fails pending calls.
    child.stdin.on('error', () => {})
    const rl = createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line) as Record<string, unknown>
        const id = typeof msg.id === 'number' ? msg.id : -1
        const resolver = pending.get(id)
        if (resolver) {
          pending.delete(id)
          resolver(msg)
        }
      } catch {
        // ignore non-JSON noise
      }
    })
    const onProcEnd = () => {
      for (const resolver of pending.values()) resolver({ ok: false, reason: 'helper exited' })
      pending.clear()
      proc = null
    }
    child.on('error', onProcEnd)
    child.on('exit', onProcEnd)
    return child
  }

  const send = (payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const child = ensureProc()
    if (!child) return Promise.resolve({ ok: false, reason: 'win32 helper unavailable' })
    if (child.stdin.destroyed || !child.stdin.writable) {
      return Promise.resolve({ ok: false, reason: 'win32 helper stdin closed' })
    }
    const id = nextId++
    return new Promise((resolve) => {
      pending.set(id, resolve)
      try {
        child.stdin.write(`${JSON.stringify({ ...payload, id })}\n`)
      } catch {
        pending.delete(id)
        resolve({ ok: false, reason: 'win32 helper write failed' })
      }
    })
  }

  return {
    async list() {
      const resp = await send({ cmd: 'list' })
      if (!resp.ok || !Array.isArray(resp.windows)) return []
      return resp.windows as WindowsWindowInfo[]
    },
    async sync(args) {
      const resp = await send({ cmd: 'sync', ...args })
      if (resp.ok) return { ok: true }
      return { ok: false, reason: typeof resp.reason === 'string' ? resp.reason : 'sync failed' }
    },
    dispose() {
      if (proc && !proc.killed) proc.kill()
      proc = null
      pending.clear()
    },
  }
}

export function createWindowsOverlayController(
  options: WindowsOverlayControllerOptions,
): WindowsOverlayController {
  const bridge = options.bridge ?? createPowerShellWin32Bridge()
  let active: WindowsWindowInfo | null = null
  let lastSyncedBounds: StageBounds | null = null
  let lastStatus: WindowsStageStatus = 'idle'
  let syncInFlight = false

  const emitStatus = (event: Extract<WindowsStageEvent, { type: 'status' }>) => {
    lastStatus = event.status
    options.onEvent(event)
  }

  return {
    listWindows: () => bridge.list(),

    attach(window) {
      active = window
      lastSyncedBounds = null
      emitStatus({ type: 'status', status: 'tracking', window })
    },

    async attachByPid(pid, timeoutMs = 15_000) {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const windows = await bridge.list()
        const match = windows.find((w) => w.pid === pid)
        if (match) {
          this.attach(match)
          return match
        }
        await new Promise((r) => setTimeout(r, 300))
      }
      return null
    },

    detach() {
      active = null
      lastSyncedBounds = null
      if (lastStatus !== 'idle') emitStatus({ type: 'status', status: 'idle' })
    },

    async sync(args) {
      if (!active || syncInFlight) return
      const target = active
      syncInFlight = true
      try {
        if (args.visible && !args.minimized && isStageTooSmall(args.bounds, target.minSize)) {
          const mirrorDataUrl = await options.captureMirror(target)
          if (active !== target) return
          emitStatus({ type: 'status', status: 'too-small', window: target, mirrorDataUrl })
          return
        }

        let result: SyncWindowResult
        try {
          result = await bridge.sync({ ...args, hwnd: target.hwnd })
        } catch (err) {
          result = { ok: false, reason: err instanceof Error ? err.message : String(err) }
        }
        if (active !== target) return

        if (!result.ok) {
          if (result.reason === 'closed') {
            active = null
            lastSyncedBounds = null
            options.onEvent({ type: 'closed', window: target, unexpected: true })
            emitStatus({ type: 'status', status: 'closed', window: target })
            return
          }
          const mirrorDataUrl = await options.captureMirror(target)
          if (active !== target) return
          emitStatus({
            type: 'status',
            status: 'mirror-fallback',
            window: target,
            mirrorDataUrl,
            reason: result.reason,
          })
          return
        }

        // shortcut: checks requested bounds against lastSyncedBounds; read back GetWindowRect after SetWindowPos to catch OS clamping/drift.
        if (!lastSyncedBounds || hasWindowDrifted(lastSyncedBounds, args.bounds, 0) || lastStatus !== 'tracking') {
          lastSyncedBounds = args.bounds
          emitStatus({ type: 'status', status: 'tracking', window: target })
        }
      } finally {
        syncInFlight = false
      }
    },

    async freeze() {
      if (!active) return null
      return options.captureMirror(active).catch(() => null)
    },

    getActive: () => active,

    dispose() {
      active = null
      lastSyncedBounds = null
      bridge.dispose()
    },
  }
}
