# Research: desktop shell and docking layout stack for Harness (Windows)

Ticket: [#3](https://github.com/Techkilladis/Harness/issues/3). Map: [#1](https://github.com/Techkilladis/Harness/issues/1).
Researched 2026-12-20 against primary docs (electronjs.org, tauri.app / docs.rs, learn.microsoft.com, library docs and repos). Versions checked on npm that day: `electron` 45.8.2, `node-pty` 1.1.0, `dockview` 8.11.1, `flexlayout-react` 0.11.2, `rc-dock` 5.2.0, `golden-layout` 2.6.0.

## Recommendation

**Shell: Electron (WebContentsView for the Stage, node-pty for Agent CLIs). Confidence: high.**
**Docking: dockview (MIT core package, React). Confidence: medium-high.** FlexLayout-react is the fallback.

Electron covers all four Harness needs with documented APIs. Tauri v2 can cover them too, but each one means unstable flags, community plugins, or native Rust code you write yourself. For a personal, Windows-only tool, Tauri's smaller binaries don't matter, and Electron's Node runtime is where the Agent CLIs (Claude Code, Codex) already run.

## Shell comparison

| Need | Electron | Tauri v2 (WebView2 on Windows) |
| --- | --- | --- |
| **Stage: web preview with injected picker script** | `WebContentsView` is a stable main-process view hosting any URL, with its own `webPreferences.preload` [1]. `session.registerPreloadScript` adds session-wide preloads, and frame preloads run before the WebContents preload [2]. `webFrameMain.executeJavaScript` and `framesInSubtree` reach into subframes [3]. The `<webview>` tag is officially discouraged ("We currently recommend to not use the `webview` tag") [4]. | Several webviews in one window (`new Webview`, `WebviewBuilder`, `window.add_child`) is behind the **`unstable`** cargo feature [5][6]. Main-frame scripts use `initialization_script`, and `initialization_script_for_all_frames` covers subframes. On Windows, scripts are "always added to subframes" either way [6]. The stable fallback is one webview per window (`WebviewWindow`), which can't dock inside the layout. |
| **Recording: screen/window capture with system and mic audio** | `desktopCapturer.getSources({types:['screen','window']})` [7] plus `session.setDisplayMediaRequestHandler`. Setting `audio: 'loopback'` or `'loopbackWithMute'` "will capture system audio, and is currently only supported on Windows" [2], which matches Harness's only platform. Mic comes from plain `getUserMedia`, then `MediaRecorder` records it. No native code needed. | WebView2 has `getDisplayMedia` plus a host `ScreenCaptureStarting` event (stable since SDK 1.0.2903.40, Runtime 131+) [8]. That event lets you allow or cancel a capture, but it can't pick the source or force loopback audio the way Electron's handler can. The usual route is native Rust: a Windows Graphics Capture crate plus WASAPI loopback (for example the community `tauri-plugin-system-audio` [9]), then muxing yourself. |
| **Agent Panels: spawn and stream child processes and a PTY** | Node `child_process` for stream-JSON CLIs. `node-pty` (Microsoft, used by VS Code) for a real PTY. It uses ConPTY on Windows 10 1809+ and needs Electron 19+ [10]. It's a native module, so plan for `electron-rebuild` or prebuilt binaries. | The shell plugin spawns sidecars and streams `CommandEvent::Stdout` [11]. It has no PTY, and the sidecar docs don't mention one [11]. You'd need a community PTY plugin or `portable-pty` in Rust. The Agent CLIs are Node apps either way, so Tauri still needs Node installed or bundled. |
| **Stage: capture or embed foreign native windows (Android emulator, native Windows apps)** | Capture: `desktopCapturer` window sources give a live `MediaStream` of any HWND [7]. This is the low-risk route for mirroring. Embed: `getNativeWindowHandle()` plus Win32 `SetParent` through FFI (koffi or ffi-napi). | Same Win32 options, called from Rust through the `windows` crate. Capture needs a native crate, since WebView2's `getDisplayMedia` goes through the user picker [8]. |
| Docking-lib popouts | Same-origin `window.open` works, and dockview's popouts need a same-origin page [12]. | dockview says popouts need the app's own scheme (`tauri://localhost`), and that `window.close()` may need help from the shell [12]. |
| Runtime and footprint | Bundles Chromium and Node (larger install). Doesn't matter for one user. | Small binary on the system WebView2. You write the backend in Rust. |

### Cross-cutting note on foreign-window embedding (both shells)

Microsoft's `SetParent` docs warn that cross-process re-parenting with mixed DPI awareness causes a **"Forced reset (of child window's process)"**. You also have to fix `WS_CHILD`/`WS_POPUP` styles and sync UISTATE yourself [13]. Re-parenting the emulator or arbitrary `.exe` windows is fragile. Prefer **capture plus input forwarding** (or scrcpy/emulator streaming, as the Stage platform ticket decides) over true embedding. For the emulator, Android Studio's own embedded mode loses multi-touch [14], a sign that embedding is the hard path.

## Deal-breakers

- **Tauri:**
  - Docked multi-webview (Agent Panels plus a Stage webview in one window) needs the `unstable` feature [5][6].
  - There's no first-party way to record screen plus system audio.
  - There's no first-party PTY.
  - None of these is impossible, but together they amount to most of the native work Harness would need. For Harness this is effectively a deal-breaker.
- **Electron: no deal-breakers.**
  - Known trade-off: a `WebContentsView` is a native view composited **above** the renderer's DOM. So dockview floating groups, menus or drag overlays can't paint over the Stage. Harness has to keep the view's bounds in sync with the Stage panel's rect, and hide it or swap in a screenshot while an overlay or drag is active. (This follows from WebContentsView being a separate native `View` added with `contentView.addChildView` [1]. Verify it in the Phase 1 prototype.)
  - Alternative to evaluate in the prototype: render the Stage as a DOM `<iframe>`. Strip `X-Frame-Options`/CSP for the Target App origin via `session.webRequest`, then inject through frame preloads or `webFrameMain.executeJavaScript` [2][3]. This keeps overlays working, but is less isolated.
- **`<webview>` tag:** don't build on it. Electron recommends against it [4].

## Docking library comparison

| | dockview | FlexLayout-react | rc-dock | Golden Layout |
| --- | --- | --- | --- | --- |
| Left/right docking, splits, resize, tabs | Yes | Yes | Yes | Yes |
| Floating panels | Yes, floating groups with nested layouts [15] | Yes, floating panels and popout windows [16] | Yes, float box [17] | Popouts only ("native popup windows") [18] |
| Popout to OS window | Yes, `addPopoutGroup` [12] | Yes, `enablePopout` [16] | Yes ("popup panel as new browser window") [17] | Yes [18] |
| Maximize | Yes, `api.maximizeGroup` (not floating or popout groups) [15][19] | Yes, maximize tabset [16] | Yes (maximize/restore) [17] | Yes |
| **Minimize** | Edge groups collapse to a header strip and expand again, free in core [20]. **Auto-hide/pin tool windows and dock-to-edge are Enterprise-only (commercial)** [21] | Border tabsets dock to frame edges, can auto-hide when empty, and collapse when no tab is selected [16] | No documented minimize [17] | No |
| Serialize per project | `toJSON()`/`fromJSON()`, with edge groups included [20][22] | `model.toJson()`/`Model.fromJson()` [16] | `saveLayout()`/`loadLayout()` [17] | "Load and save layouts" [18] |
| React | Yes (also Vue, Angular, vanilla), zero dependencies [23] | React only | React only | Vanilla. React needs a wrapper (virtual components) |
| Maintenance (2026-12) | Active. ~3.6k stars, pushed 2026-12-19, v8.11.1 published 2026-12-03 | Active. ~1.4k stars, v0.11.2 published 2026-11 | Active. ~0.8k stars, v5.2.0 published 2026-12 | **Stale on npm.** Last release 2.6.0 in 2023-02. Repo says v3 is on an unstable, non-backwards-compatible `dev` branch [18] |
| License | Core MIT. `dockview-enterprise` is proprietary, per-developer [21][24] | MIT | Apache-2.0 | MIT |

**Pick dockview.** It has the most complete free feature set for Harness's list (splits, floating, popouts, maximize, collapsible edge groups for left/right Agent Panel docks, JSON layout per project), plus the most active maintenance and a typed API. "Minimize" in Harness should map to **collapsing an edge group**, which is free. Stay off the Enterprise auto-hide/pin APIs; they log a missing-module note and do nothing without a licence [21]. If the edge-group UX falls short in the prototype, FlexLayout's border tabsets are the closest free fallback.

## Open items for later tickets

- Stage overlay strategy (WebContentsView bounds sync vs iframe with header stripping) is for the Phase 1 prototype to settle.
- Native-window Stage: capture-and-forward vs `SetParent` embedding is for the Stage platform research ticket to decide.
- Packaging `node-pty` (prebuilt vs rebuild) belongs under Packaging in the map.

## Sources

1. Electron, `WebContentsView`: https://www.electronjs.org/docs/latest/api/web-contents-view
2. Electron, `session` (`setDisplayMediaRequestHandler` loopback audio; `registerPreloadScript`): https://www.electronjs.org/docs/latest/api/session
3. Electron, `webFrameMain`: https://www.electronjs.org/docs/latest/api/web-frame-main
4. Electron, `<webview>` tag warning: https://www.electronjs.org/docs/latest/api/webview-tag
5. Tauri v2 JS API, webview namespace (child webviews are unstable): https://v2.tauri.app/reference/javascript/api/namespacewebview/
6. docs.rs `tauri::webview::WebviewBuilder` (`unstable` feature; initialization scripts; Windows subframe note): https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html
7. Electron, `desktopCapturer`: https://www.electronjs.org/docs/latest/api/desktop-capturer
8. Microsoft Learn, WebView2 `ScreenCaptureStarting` / `ICoreWebView2_27`: https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2screencapturestartingeventargs and https://learn.microsoft.com/en-us/microsoft-edge/webview2/release-notes/archive
9. docs.rs `tauri-plugin-system-audio` (community): https://docs.rs/tauri-plugin-system-audio
10. microsoft/node-pty README: https://github.com/microsoft/node-pty
11. Tauri v2, sidecars and shell plugin: https://v2.tauri.app/develop/sidecar/
12. dockview, popout groups: https://dockview.dev/docs/core/groups/popoutGroups
13. Microsoft Learn, `SetParent` remarks: https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setparent
14. Android Developers, emulator troubleshooting (tool-window limitations): https://developer.android.com/studio/run/emulator-troubleshooting
15. dockview, floating groups: https://dockview.dev/docs/core/groups/floatingGroups
16. caplin/FlexLayout README: https://github.com/caplin/FlexLayout
17. ticlo/rc-dock README: https://github.com/ticlo/rc-dock
18. golden-layout README: https://github.com/golden-layout/golden-layout
19. dockview, maximized groups: https://dockview.dev/docs/core/groups/maximizedGroups
20. dockview, edge groups: https://dockview.dev/docs/core/groups/edgeGroups
21. dockview, auto-hide edge groups and licence: https://dockview.dev/docs/core/groups/autoHideEdgeGroups and https://dockview.dev/docs/overview/licence
22. dockview, saving state: https://dockview.dev/docs/core/state/save
23. dockview home page: https://dockview.dev/
24. dockview repo README, licence section: https://github.com/dockview/dockview
