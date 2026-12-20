# Electron + React with a custom Dock, not Tauri or a docking framework

Harness is an Electron app with a React + TypeScript UI (electron-vite, Zustand). The Stage is a native `WebContentsView`; nothing floats over it except the Tray, a small transparent view in the Stage corner farther from the Dock, sized to its cards. The Dock is our own component (a tab strip plus one `react-resizable-panels` split, at most two stacked areas), not dockview.

Tauri v2 was rejected: no built-in PTY or system-audio capture, and multiple webviews are still unstable, while Recording needs `desktopCapturer` with Windows loopback audio. dockview's free core was the main docking alternative, but the agreed layout (B2 Docked Minimal: one edge strip, tabs, two stacked areas, minimize to Tray) is a fixed shape, so a general docking grid would mostly be spent preventing floating and grid splits. dockview stays the fallback if the layout ever needs to grow. T3 Code (Electron + React 19) confirms the shell choice.

Tests: Vitest for logic, Playwright's Electron mode for end-to-end slices.
