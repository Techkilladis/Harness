# Research: showing and inspecting Android and native Windows Target Apps on the Stage

Ticket: #4 (part of map #1). Date: 2026-12-20.

**Question.** On Windows, how can the Stage (a) mirror an Android emulator or device, forward input and read the UI hierarchy so the user can pick an element and annotate it, and (b) show a native Windows app (WPF, WinForms, Java) and pick elements through UI Automation or Java Access Bridge? For each, what is feasible, what does it cost, and what falls back to region-only Annotation?

**Short answer.**

- **Android:** feasible at element level. Use **scrcpy's server** for video and input. Use **`uiautomator dump`** for the element tree. For React Native apps, add **React DevTools (`react-devtools-core`)** embedded in Harness, which maps a tapped element to its component and source file. Physical devices and emulators work the same way.
- **Native Windows:** feasible at element level for anything that exposes UI Automation, which covers WPF, WinForms and Win32, and Java through Java Access Bridge. **Don't reparent the window.** Mirror it into the Stage with window capture, and in annotate mode freeze a frame and hit-test with UIA `ElementFromPoint`. You interact with the real window, not the mirror.
- **Region-only fallback:** used for anything that exposes no useful tree: games, custom-drawn canvases, Flutter without semantics, Compose without test tags, and Java apps where Java Access Bridge is off.

---

## 1. Android

### 1.1 Showing the screen and forwarding input

| Option | How it works | Fit for Harness |
| --- | --- | --- |
| **scrcpy server (recommended)** | Harness pushes `scrcpy-server` over `adb`, starts it with `app_process` as the shell user, and opens up to 3 sockets through an adb tunnel: video, audio and control. Video is a raw H.264 stream by default (H.265 and AV1 are also supported) with a 12-byte frame header per packet. The control socket carries input events to the device and clipboard back. [scrcpy develop.md] | Works for **emulators and physical devices** alike, with no root. Decode in the renderer with WebCodecs `VideoDecoder` and draw to a canvas inside the Stage. Clicks on the canvas become scrcpy touch/key control messages. |
| Embed the `scrcpy.exe` window | Run the stock client and reparent its SDL window into Harness. | Rejected. It reparents a window across processes, the same problem as in §2.2. |
| Emulator gRPC / WebRTC | The emulator exposes a gRPC control service (`android.emulation.control`). Google's sample streams it to a browser over WebRTC through a Python gateway. Android Studio launches the emulator with `-grpc-use-token` for its embedded device view. [emulator command line], [android-emulator-container-scripts] | **Emulator only**, and the samples target Linux. It is a second code path with no benefit over scrcpy. Keep it as a fallback only if scrcpy video turns out unreliable on emulator images. |
| Off-the-shelf TS clients (ws-scrcpy, Tango / `@yume-chan/scrcpy`) | Browser and Node implementations of the scrcpy client protocol and of ADB. | Worth reusing for the protocol layer instead of hand-writing it. **Not verified against primary docs here.** Check licence and version pinning when building. |

**Key constraint (surprise):** the scrcpy protocol is internal. *"may (and will) change at any time"*, and the server *"fails if the client and the server do not have the exact same version."* The only documentation for the control protocol is the unit tests. [scrcpy develop.md] → **Harness must bundle a pinned `scrcpy-server.jar` and the client code that matches it**, and upgrade both together.

### 1.2 Reading the element tree (element-level Annotation)

- **`uiautomator dump`** (`adb shell uiautomator dump`, the CLI form of `UiDevice.dumpWindowHierarchy`) dumps *"every window's layout hierarchy … in XML format"* [UiDevice]. Each node has `bounds`, `class`, `resource-id`, `text`, `content-desc` and `package`. Harness maps a click on the Stage canvas to device coordinates, then finds the deepest node whose bounds contain the point.
  - Cost per pick is about 1–3 s, and it can fail with "could not get idle state" while animations run (practitioner knowledge, not from primary docs). **Design implication:** annotate mode **freezes the frame**, dumps once, and hit-tests locally while the user hovers. It does not dump live.
  - This works for any Android UI built on Views or Compose that exposes accessibility semantics.
- **React Native: mapping a tapped element to a component and source file.** RN apps in dev connect to a React DevTools frontend on `localhost:8097`. On a device, `adb reverse tcp:8097 tcp:8097` makes that port reachable [react-devtools README]. `react-devtools-core/standalone` exposes `startServer(port)` and `setContentDOMNode(el)`, so **Harness can host the DevTools frontend itself**, plus `setProjectRoots()` for opening sources [react-devtools-core README]. RN DevTools supports *"click 'Select element', then tap any element in the app"* and hover-to-highlight on the device [RN DevTools docs].
  - **Surprise:** React 19 removed `fiber._debugSource`. DevTools now derives source locations lazily from component stacks (`_debugStack`), and fiber internals *"will break between any release"* [facebook/react#29092 discussion, PR #28351]. → **Get source from the DevTools protocol, not from fiber internals.**
  - `testID` and `nativeID` exist to locate views from tests and native code [RN View docs]. Whether `testID` becomes the Android `resource-id` in a `uiautomator` dump is **not confirmed in primary docs**. Treat it as a bonus if it holds.
- **Native Android (Kotlin, Views or Compose):** `uiautomator` gives a `resource-id` (for Views) and text. Mapping to source means the Agent greps for the id or text. There is no built-in mapping to a source line. Compose nodes only get ids if the app opts in to test tags.

### 1.3 Shortcut: Expo or react-native-web

If the RN app runs on the web (Expo web), the Stage can just show the **web** Target App and get full web Annotation for free. That is cheap, but the result is not the native rendering. Offer it as an option, not as the Android solution.

### 1.4 Android cost and fallback

| Piece | Rough cost |
| --- | --- |
| adb discovery + push/start pinned scrcpy-server, H.264 → WebCodecs canvas | ~3–5 days |
| Input forwarding (tap, swipe, keys, text, back/home) over the control socket | ~2 days |
| Freeze + `uiautomator dump` + hit-test + highlight overlay → element Annotation (bounds, class, resource-id, text, screenshot crop) | ~2–3 days |
| RN: embed `react-devtools-core` standalone, `adb reverse 8097`, inspected component + source → Annotation | ~3–5 days (riskiest part, because the DevTools API surface is internal) |

**Region-only fallback:** used when the dump fails or returns a single opaque node (games, `SurfaceView`/GL, Flutter without semantics, WebViews with no accessibility). The user drags a rectangle on the frozen frame, and the Annotation carries the screenshot crop, the coordinates and the current activity (`adb shell dumpsys activity`).

---

## 2. Native Windows apps

### 2.1 Showing the window: capture, not embed (recommended)

- **Windows.Graphics.Capture (WGC).** `IGraphicsCaptureItemInterop::CreateForWindow(HWND)` targets a single window, from Windows 10 1903 onward [CreateForWindow]. It captures that window even when it is covered, and frames arrive as D3D11 surfaces [WGC overview].
- **Easier path inside Electron:** `desktopCapturer.getSources({types:['window']})` lists individual windows. Harness can choose one programmatically through `session.setDisplayMediaRequestHandler` and render it as a `<video>` in the Stage with no native code [Electron desktopCapturer]. Start here, and drop to a native WGC sidecar only if quality or latency is not good enough.
- **Yellow border (surprise):** WGC draws a yellow capture border. Turning it off (`IsBorderRequired = false`) needs a user consent prompt through `GraphicsCaptureAccess.RequestAccessAsync(Borderless)` and the packaged capability `graphicsCaptureWithoutBorder` [IsBorderRequired]. An unpackaged Electron app should expect to **live with the border**. For a personal tool that is harmless.

### 2.2 Why not reparent the HWND into Electron

Calling `SetParent` on another process's window is *"technically legal … also technically legal to juggle chainsaws"*. It implicitly **attaches the input queues** of both threads, so a hang in one freezes the other, and *"things may stop working"* when a top-level window becomes a child [Raymond Chen, Old New Thing 2013-04-12]. WPF and Java windows are especially sensitive to this because they own their own top-level rendering. **Rejected.**

### 2.3 Interaction model

The Stage mirror is **view + annotate**. You click and type in the **real window**. Harness offers "bring Target App to front" and can snap the real window next to Harness. Forwarding clicks from the mirror (`SendInput` after focusing the window) is possible but steals focus and is fragile. Treat it as a stretch goal, not part of the first slice.

### 2.4 Picking elements

- **UI Automation:** `IUIAutomation::ElementFromPoint(pt)` takes **desktop coordinates** and returns the element under them. It may return `UIA_E_ELEMENTNOTAVAILABLE` if the element vanished, so retry [ElementFromPoint]. Harness maps a Stage click on the frozen frame to window coordinates plus the window origin, and calls it. The result gives ControlType, Name, AutomationId, ClassName, BoundingRectangle and the ancestor chain.
  - **WPF source mapping:** the AutomationId **falls back to the element's `Name` (`x:Name`)** when `AutomationProperties.AutomationId` is not set [FrameworkElementAutomationPeer.GetAutomationIdCore]. That makes `AutomationId` a grep key into XAML, and it is the best source mapping available for native apps.
  - **WinForms:** the AutomationId is usually the control's `Name` (the designer field name), which also makes it greppable (practitioner knowledge; not verified in primary docs here).
  - **Host process:** UIA is COM, so it doesn't work from Node directly. Run a small **.NET (`System.Windows.Automation` / UIA3 via FlaUI) or Rust (`windows` crate) sidecar** that speaks JSON over stdio. A .NET sidecar is the fastest to write.
- **Java (Swing, AWT, and JavaFX where accessibility is wired):** Java Access Bridge exposes the Java Accessibility API to Windows assistive tech through DLLs [Oracle JAB overview]. It must be enabled (`jabswitch -enable`). The sidecar would load `WindowsAccessBridge-64.dll` and call `getAccessibleContextAt`. Name and role are available. There is no mapping to source beyond the text and component names. **Element level is possible but costly.** Put it after WPF and WinForms.

### 2.5 Native Windows cost and fallback

| Piece | Rough cost |
| --- | --- |
| Pick a window (by process started from the project, or from a list) → `desktopCapturer` mirror in the Stage | ~1–2 days |
| .NET UIA sidecar: ElementFromPoint + ancestors + bounds → highlight overlay → element Annotation | ~3–4 days |
| AutomationId/Name → XAML/Designer grep hint for the Agent | ~1 day |
| Java Access Bridge support | ~3–5 days, deferrable |

**Region-only fallback:** used for custom-drawn UIs (games, Skia, Electron/CEF apps without an accessibility tree, DirectX surfaces), Java with Java Access Bridge off, or when UIA returns only the window pane. The Annotation carries the screenshot crop, the rectangle and the window title/process.

---

## 3. Recommendation for Phase 2 slices

1. **Web first** (already planned).
2. **Native Windows, region-only.** Capture a window into the Stage, freeze it, drag a rectangle, send an Annotation. This is very cheap and also makes Phase 3 Recording easier.
3. **Native Windows, element-level through a UIA sidecar** (WPF/WinForms first).
4. **Android, region-only.** scrcpy mirror plus input, freeze, drag a rectangle.
5. **Android, element-level** with `uiautomator dump`.
6. **React Native component and source** through embedded React DevTools.
7. Later: Java Access Bridge, and emulator gRPC if needed.

Every platform shares one pattern: **live view → freeze frame → hit-test against a tree snapshot → Annotation with a crop, bounds and element identity**, with region-only as the universal fallback. That suggests one Stage "annotate mode" with a pluggable per-platform *element resolver*.

## Sources

- scrcpy, *develop.md* (architecture, protocol, version pinning): https://github.com/Genymobile/scrcpy/blob/master/doc/develop.md
- Android Emulator command line (`-grpc-use-token`, `-no-window`): https://developer.android.com/studio/run/emulator-commandline
- google/android-emulator-container-scripts README (gRPC → WebRTC gateway): https://github.com/google/android-emulator-container-scripts
- UiDevice.dumpWindowHierarchy: https://developer.android.com/reference/androidx/test/uiautomator/UiDevice
- React DevTools README (port 8097, `adb reverse`): https://github.com/facebook/react/blob/main/packages/react-devtools/README.md
- react-devtools-core README (standalone `startServer`, `setContentDOMNode`, `setProjectRoots`, `connectToDevTools`): https://github.com/facebook/react/blob/main/packages/react-devtools-core/README.md
- React Native DevTools: https://reactnative.dev/docs/react-native-devtools
- React Native View props (`testID`, `nativeID`): https://reactnative.dev/docs/view
- React `_debugSource` removal discussion: https://github.com/facebook/react/issues/29092 and https://github.com/facebook/react/pull/28351
- Windows screen capture overview: https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture
- IGraphicsCaptureItemInterop::CreateForWindow: https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow
- GraphicsCaptureSession.IsBorderRequired: https://learn.microsoft.com/en-us/uwp/api/windows.graphics.capture.graphicscapturesession.isborderrequired
- Electron desktopCapturer: https://www.electronjs.org/docs/latest/api/desktop-capturer
- Raymond Chen, cross-process parent/child windows: https://devblogs.microsoft.com/oldnewthing/20130412-00/?p=4683
- IUIAutomation::ElementFromPoint: https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomation-elementfrompoint
- FrameworkElementAutomationPeer.GetAutomationIdCore: https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.peers.frameworkelementautomationpeer.getautomationidcore
- Oracle, Java Access Bridge overview: https://docs.oracle.com/en/java/javase/21/access/java-access-bridge-overview.html

Claims marked "practitioner knowledge" or "not verified" were not confirmed against a primary source in this pass.
