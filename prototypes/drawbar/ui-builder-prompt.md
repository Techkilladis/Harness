# UI design prompt: Drawbar (working name)

Design a complete, high-fidelity UI for the desktop app described below. Cover every screen, component and state listed. The features are fixed; the layout and visual style are yours to propose. Section 7 has an optional brand to use.

## 1. The product

Drawbar is a Windows 10/11 desktop app for one developer who builds software with AI coding agents. It runs the coding agents the person already subscribes to (Claude Code, Codex, Antigravity) and shows the app being built right beside the conversation. The person can point at the running app to request changes, record it with their voice, and review or tweak design screens on a canvas.

**Main loop:** ask an agent for a change, approve what it wants to do, see the result in the running app, point at what is still wrong, send that back.

**What the design must do best**
1. Make it obvious which agent needs an answer right now.
2. Keep several agents manageable without clutter.
3. Give the app being built as much room as possible.

**Feel:** minimal, calm, enterprise-grade. Dense enough for all-day professional use. No decorative gradients, no marketing-style cards, no chat-app bubbles everywhere.

**Not in the product, so do not add:** team features, user accounts or billing, a code editor, a file tree, a built-in terminal, dashboards or charts, undoing an agent's changes, macOS window controls.

## 2. Words to use

| Term | Meaning |
|---|---|
| Agent | Claude Code, Codex or Antigravity |
| Session | One conversation with one agent in one project folder |
| Agent panel | The view of one session: conversation plus composer |
| Dock | The area on the left or right edge that holds agent panels. Resizable, can be hidden, can switch sides |
| Tray | Where minimized sessions stay visible with live status |
| Stage | The main area. Shows either the running app or the Canvas |
| Target app | The app being built: web, Android or Windows |
| Run command | A command that starts the target app or a service it needs, such as `npm run dev` |
| Annotation | A comment pinned to an element, an area, a point or a whole frame |
| Recording | A screen capture of the Stage, with optional voice, that becomes frames plus a transcript |
| Canvas | A pan and zoom board of design frames |
| Frame | One design screen, saved as an HTML file |

## 3. Technical limits that affect layout

- Design at 1440 x 900. Also show the workspace at 1100 x 700.
- **Nothing may float over the running app during normal use.** It is a native view that paints above the interface. Put status, approvals and toolbars beside, above or below it. Menus and popovers may cover it, because the app pauses to a still picture while they are open.
- A Windows target app is a real window placed exactly over the Stage, so the Stage needs a clean rectangular area.
- Every screen in light and dark. The theme follows Windows and has a manual switch.
- Text contrast at least 4.5:1, visible keyboard focus, colour never the only signal, reduced motion respected.

## 4. Screens

### A. Getting started
1. **First run: set up your agents.** One entry per agent: name, status, account, plan, version. Actions: Install, Sign in, Skip, Undo skip. One Continue button. Note that this can be changed later in Settings.
2. **Agent setup states.** Checking; not installed; confirm install (shows the exact PowerShell command, Run installer, Cancel); installing with live output; install failed (reason, command to copy, Check again); signed out; waiting for browser sign-in; sign-in failed (command to copy, Check again); ready; skipped.
3. **Open a project.** Open folder button, choice of starting agent, recent projects with name and path, links to Settings and theme.
4. **Open a project, no history.** Same purpose, one clear action.

### B. Workspace and agents
5. **Main workspace.** Dock with an open session, Stage with a running web app, other sessions visible with their status. This is the most important screen.
6. **Agent waiting for approval.** Both inside the conversation and visible from outside it.
7. **New or resumed session.** Pick an agent, or resume an earlier session in this folder, newest first. Choosing one that is already open jumps to it.
8. **Two sessions stacked** in the Dock with a draggable divider. Two is the maximum.
9. **Dragging a session** to stack it, with the drop area shown.
10. **Dock hidden (Ctrl+B).** The Stage fills the window. Status and approvals must still be reachable.
11. **Dock on the opposite side.**
12. **No session open.** Reopen the last one, or start one with any agent.

### C. The Stage, showing the running app
13. **Nothing running yet.** Explain how to start: run a suggested command, type an address, or ask an agent.
14. **Suggested run commands.** Checklist found in the project files: name, command, type (Web, Android, Windows, Service). Dismiss, Confirm.
15. **Target app switcher.** Each run command with status (running, attached, stopped, failed), address, Run or Stop; option to restart automatically after agent turns; field to attach to an address that is already running.
16. **Detected addresses.** Each localhost address with the agent and session that produced it, the time, a New mark, and a stopped state.
17. **Web app running.**
18. **Android app running**, shown as a phone, plus a device picker listing USB devices and emulators, with Detach.
19. **Windows app running**, plus a picker of open windows with title, process name and ID, with Detach.
20. **Windows app, not enough room.** View-only picture with an explanation.
21. **Changed files need a restart.** The restart control draws attention.
22. **Annotating.** The app is frozen. Hovered element highlighted; area drag; existing numbered pins; popover with the element name, source file and line, comment field, Cancel, Add; a choice of which session receives it; Done (Esc).
23. **Pins after sending.** Sent pins with a popover and Resolve; detached pins whose element no longer exists.
24. **Recording.** Red dot, timer, Pause, Mute, microphone choice, Stop, Discard. Warning at 4:30, automatic stop at 5:00.
25. **Recording paused and muted.**
26. **Recording preview.** Duration, frames with times, transcript with times.
27. **Console open** below the app. Lines tagged by source, with warning and error styles; Attach logs, Clear, Close. Also its empty state.

### D. The Stage, showing the Canvas
28. **Canvas board.** Several frames of different widths, pan and zoom, frame name and actions, pins, an Overlap mark, zoom out, zoom level, zoom in, reset view, and an Interact / Select switch.
29. **Editing an element.** Popover with three tabs, Comment, Text and Colour, plus Delete. Colour offers the project's own colour tokens for text and background, or a free picker if there are none.
30. **Canvas empty.**
31. **Canvas menus and dialogs.** Frame menu (Duplicate, Rename, Set width with presets, Send to agent, Delete), rename dialog, width dialog, text edited in place, an edit-failed message, and a first-use request to add one line to the project's agent instructions file (Add, Dismiss).

### E. Settings and updates
32. **Settings, Agents.** Account, plan, version and program path with Change; Reconnect, Switch account, Log out.
33. **Settings, Storage.** Total size, raw video and audio size, number of recordings, number kept, Clear raw video now, result message. Explain that raw video is deleted after 14 days unless kept.
34. **Settings, Updates.** Current version, Check for updates, and results: up to date, available, failed.
35. **Update card, five stages.** Available with a list of changes (Later, Install); downloading with progress (Hide); failed (Later, Try again); ready to restart (Later, Restart now); updated (Got it).

## 5. Components

**App frame:** title bar with project switcher and Windows controls; Dock with resize handle; session tabs or list; controls for settings, theme, switching sides and hiding the Dock.

**Session item:** agent identity, session name, and status: idle, working, needs approval, finished, changes not reviewed, near limit, limit reached, overlap with another session, annotations or recordings waiting. When approval is needed, it shows the request with Approve and Deny.

**Agent panel header:** session name (click to switch), menu (rename, close), minimize, and optional Overlap and Untested version badges.

**Conversation items**
- User message, with optional images, numbered annotations, recordings and file references
- Agent message with formatted text, lists, links and code; streaming state
- Grouped tool calls, collapsed ("Read 3 files") and expanded (icon, action, target, result, output)
- Subagent, nested and collapsible, with live status
- Plan checklist with done, current and pending steps
- Changes summary ("2 files changed +9 -2, Review") opening a read-only diff per file
- Permission request: question, reason, exact command or edit, Approve, Deny, Approve for this session
- Working, stopping and stopped states
- Notices: near limit, limit reached with reset time, signed out with Reconnect, reconnect failed with a command to copy, signed in again, general error

**Composer**
- Text field, mention-a-file button, model and effort, permission mode, Send, and Stop while working
- File suggestions after `@`; commands and skills after `/`, tagged by where they run
- Model menu with effort levels: Low, Medium, High, Max
- Permission modes: Ask, Auto-edit, Plan, Full auto. Full auto needs a confirmation and stays visibly marked
- Attachments: annotation (move to another session, remove), move all, send to a new session, sent pin (Resolve, Resolve all), recording (preparing, ready, Keep, remove), console log, crash report offer, frame, image, manual canvas edits
- Queued prompts with Edit and Cancel, plus a held state after a stopped turn
- Hint for commands that only work in a terminal, with Copy and Dismiss
- Drop-to-attach state

**Stage toolbar:** App / Canvas switch, target app switcher, address field with detected addresses, reload or restart, Android device picker, Windows window picker, Annotate, Record, annotation target, Console with an error mark, show or hide Dock.

**General:** buttons (primary, secondary, quiet, destructive, approve), icon buttons with tooltips, text fields, select, checkbox, segmented control, tabs, menus and submenus, popover, dialog, toast, tag, status mark, spinner, progress bar, numbered pin, copyable command, empty state, diff viewer. Show default, hover, focus, active, disabled, loading and error states where they apply.

## 6. Sample content

Use this instead of placeholder text.

- **Project:** `ferrywell`, at `C:\dev\ferrywell`. A ferry booking site for the Outer Isles.
- **Running app:** heading "Every crossing to the Outer Isles", search for Oban to Barra on Fri 9 January, and a table of sailings: 07:15 Isle of Lewis, 62 left; 09:40 Clansman, none left; 13:30 Isle of Lewis, 118 left; 16:10 Lord of the Isles, 34 left; 18:55 Clansman, 141 left.
- **Session 1, working:** Claude Code, "Sold-out sailings". Prompt: "Sold-out sailings still look bookable. Dim the row and turn off the button." Changed `src/components/SailingRow.tsx` (+4 -2) and `src/styles/table.css` (+5 -0).
- **Session 2, needs approval:** Antigravity, "Nav overlap on mobile". Wants to edit `src/components/Nav.tsx`.
- **Session 3, finished:** Codex, "Fare calculator tests". 2 files changed, not reviewed.
- **Android app:** a ferry ticket with a code to scan. **Windows app:** "Ferrywell Dispatch", a vehicle loading plan.
- **Canvas frames:** `home.html` 1440 wide, `ticket.html` 390 wide, `fares.html` 1440 wide.

**Writing style:** plain verbs, sentence case, buttons that say what happens. Errors say what went wrong and what to do next.

## 7. Optional brand

Delete this section to get completely open visual ideas.

- **Name:** Drawbar, the beam that lets a team pull one load.
- **Logo:** three equal upright bars joined to one crossbar, with a small yellow block below it.
- **Colour:** ink on cool grey, with one signal colour. Yellow `#f2c12e` is only for things waiting on the person and for their annotation pins. Green and red are only for added and removed lines, status and errors.
- **Light:** base `#ffffff`, frame `#eff1f1`, line `#dfe3e3`, text `#14191a`, `#4e585a`, `#5f696b`.
- **Dark:** base `#1a1f20`, frame `#121617`, line `#2b3234`, text `#e9eded`, `#a9b3b4`, `#8b9698`.
- **Type:** Public Sans for the interface, 13px base. Commit Mono for paths, commands and code only.
- **Shape:** corners 4, 6 and 9px. Shadows only on things that float. Lucide icons at 16px.

## 8. What to deliver

1. **Three clearly different directions** for screen 5, the main workspace. Differ in layout and structure, not only colour. For each, say what it is best at and what it gives up.
2. After one is chosen, **all 35 screens** in that direction, light and dark.
3. A **component sheet** with every component and state in section 5.
4. **Design tokens** for colour, type, spacing, corners and shadows.

If you cannot produce everything at once, work in this order: 5, 6, 22, 28, 32, then the rest of B, C, D, A and E. Keep names, components and spacing identical between batches.
