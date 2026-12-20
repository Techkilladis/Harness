# Native Windows Target Apps sit in the Stage as a tracked overlay

A native Windows Target App is not embedded in Harness. Harness keeps the app's real top-level window sized and positioned exactly over the Stage area, and you click and type in it directly. The app keeps its own title bar and border; if you drag it away, Harness snaps it back. It follows Harness's z-order and minimizes and restores with Harness, never always-on-top. It does this by making Harness the window's owner, or by tracking z-order if the slice's spike finds that cross-process ownership ties the two apps' input together. A `desktopCapturer` mirror of the window replaces it only while you annotate (frozen frame + UI Automation hit-test), and when the Stage is smaller than the app's minimum size, a "Stage too small" notice falls back to the view-only mirror.

Harness UI that would sit under the window moves out of its way: the Console drawer shrinks the overlay, and the Tray moves to the Stage edge beside the Dock while a Windows Target App is shown. Pins exist only on the frozen mirror.

## Considered options

- **Reparenting the window into Harness (`SetParent`)**: rejected. Cross-process `SetParent` attaches the two processes' input queues, so a hang in either freezes both.
- **View-only mirror, with interaction in the real window elsewhere**: the most robust option, and the fallback if the overlay proves unreliable, but it splits watching and using the app across two places.
- **Forwarding Stage input to the window (`SendInput` / `PostMessage`)**: rejected. `SendInput` moves the real cursor and needs the window in front; many apps ignore posted input.
- **Stripping the app's caption and border while docked**: rejected. It changes another process's window styles, and apps with custom chrome (WPF, WinUI) can redraw oddly.

## Consequences

- The app is resized whenever the Stage or the Console drawer changes size, and it can see those resizes.
- Moving or resizing Harness can make the overlay drift briefly while it catches up.
