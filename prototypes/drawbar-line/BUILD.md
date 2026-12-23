# Building "The line"

Chosen on 23 December 2026. Mockups: `index.html` in this folder. Exact values: `assets/app.css`. Line drawing: `assets/line.js`.
This replaces the "Gallery, calm" look in DESIGN.md once step 1 lands. The app keeps the name Harness until a new name is confirmed.

## Rules

- Colour says which Agent. Shape says its state. Nothing else uses Agent colours, except that Agent's pins and prompt marks.
- Shapes: straight = working, wavy = needs approval, stopped with a bar = done, dotted = idle, broken = signed out, limit reached or failed.
- The line never crosses into the Stage: the Stage is a native view and would cover it. Its centre sits 8px inside the Dock; the wave is 3.5px high each way.
- Main buttons are ink. Approve is ink too, not green.
- Motion: approve 520ms, tab change 260ms, menus 170ms. Nothing moves for keyboard actions. Reduced motion changes the line at once.

## Tokens (current name: light / dark)

| Token | Light | Dark |
|---|---|---|
| `--frame` (new, top bar) | `#cfdcd4` | `#0d2119` |
| `--bg` | `#ffffff` | `#152b22` |
| `--surface` | `#eef3ef` | `#10251c` |
| `--surface-2`, `--hover` | `#e0e9e3` | `#264337` |
| `--border` | `#d3ded7` | `#264236` |
| `--fg` | `#12291f` | `#eaf3ee` |
| `--fg-2` | `#3f564b` | `#b2c6bb` |
| `--fg-3` | `#4c6157` | `#93aa9e` |
| `--claude` | `#b93e18` | `#ff8d66` |
| `--codex` | `#04704b` | `#4fd09b` |
| `--antigravity` | `#2a4fd0` | `#93abff` |

Type: Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono, bundled with the app. Corners: 4, 7, 10.

## Where today's parts go

| Today | Becomes |
|---|---|
| Windows title bar | Top bar drawn by the app, with native window buttons (`titleBarOverlay`) and empty space for dragging |
| Tab track in each Dock area (`Dock.tsx`) | One set of Session tabs in the top bar |
| Tray (`Tray.tsx`) | The same tabs. Minimized and hidden Sessions stay in the bar, so the Stage can no longer cover them. Overlap, usage, waiting Annotations and Recordings move to the tab's second line |
| Dock buttons: theme, settings, side, hide | Right end of the top bar |
| Panel header | Stays: Session switcher, badges, menu, minimize |
| Stacked areas | Stay, up to two, each with its own line. A click on a tab opens it in the area used last; dragging a tab onto the lower half still stacks |
| Permission card | Same content. No pulsing ring; the wavy line does that job |

Store state (`dock.areas`, `minimizedPanelIds`, `splitRatio`) can stay as it is. The bar is a new view of it.

## Steps

1. **Look:** tokens, fonts, buttons, menus, icons. Same layout.
2. **Top bar and line:** window frame, Session tabs, `SessionLine` component; retire the tab tracks and Tray.
3. **Conversation:** messages, tool calls, diffs, permission card, composer, attachments, queue.
4. **Stage:** toolbar, menus, annotate, recording, console, Android, Windows.
5. **Canvas.**
6. **Setup, launch, Settings, update card.** The update card is its own native view with its own styles.
7. **Finish:** app icon, DESIGN.md and GLOSSARY.md (Tray), full light and dark pass.

## Risks to check early

- Every merge to main publishes a release. Build all steps on one branch and merge once, or users get a half-changed app.
- Tray, panel, permission, theme and Session tests look for today's elements. Keep `data-panel-id`, `data-status` and accessible names where the meaning is unchanged; rewrite only tests whose behaviour really moves.
- The native window buttons must follow the light and dark theme, and leave room at the right end of the bar.
- Stage bounds and the tracked Windows app must be measured again after the title bar changes (step 2).
- Eight or more Sessions: the bar needs its "more" menu from the start, and a waiting Session may never be hidden in it.
