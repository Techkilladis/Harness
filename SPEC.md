# Specification

Product requirements, behaviour and the build plan for Harness. This file is self-contained: an Agent building a slice needs this file plus `GLOSSARY.md` (terms), `DESIGN.md` (visual tokens and components) and `docs/adr/` (why the stack is shaped this way). The linked tickets on the [wayfinder map](https://github.com/Techkilladis/Harness/issues/1) hold the history behind each decision; where a ticket and this file disagree, this file wins.

Use the glossary terms exactly: Harness, Agent, Agent Panel, Session, Subagent, Dock, Tray, Stage, Canvas, Frame, Target App, Run Command, Annotation, Detached, Recording, Context Pack, Snapshot, Event Log.

## Goal

Harness is a personal, single-user Windows desktop app for building software alongside coding Agents (Claude Code, Codex, Antigravity). It drives the CLIs you are already subscribed to and logged into, with their full native power (skills, MCP servers, edits), and puts the thing being built on the Stage next to them so you can test it, point at it with Annotations, show it with Recordings, and design it on a Canvas.

It is built in four phases:

1. **Agent Panel:** connect all three Agents in modular, docked panels. The Stage is a plain web preview.
2. **Stage testing + Annotations:** web, native Windows and Android Target Apps.
3. **Recording → chat.**
4. **Design Canvas:** a Figma-like board of Frames you can annotate and lightly edit.

## Scope

### In scope

- Windows 10/11 only; one user.
- Agents: Claude Code, Codex and Antigravity, on the user's own subscriptions (no API keys).
- Several Agent Panels at once, each with one Session, all in the same project. A project is a folder.
- Target Apps: web apps, native Windows apps (UI Automation), Android apps (including React Native).
- Annotations, Recordings and a design Canvas, all delivered to Agents as prompt context.
- Read-only per-turn diffs.
- A per-user installer with auto-update.

### Out of scope

- iOS / iPhone Target Apps (no Mac).
- macOS and Linux builds of Harness.
- A code editor, file tree or built-in terminal. You keep your IDE; Harness shows diffs only.
- Several users, accounts, licensing, API-key billing.
- A shared, Harness-native skill system. Skills and slash commands pass through to each CLI.
- Java desktop Target Apps (Access Bridge element Annotation).
- On the Canvas: TSX/JSX Frames that import project components, layout editing (spacing, size, moving elements), several boards or pages, and the Target App on the board.
- **Agent-pulled Stage access:** a Harness-run local MCP server through which Agents read Stage logs, take Snapshots or reload the Target App on their own. It would change every Agent's MCP config and give Agents an unprompted view of the screen; revisit after dogfooding, as a new effort.
- Standalone Snapshots (there is no Snapshot button; Snapshots come only from Annotations).
- System (loopback) audio in Recordings; editing or trimming Recordings.
- Reverting diffs (the git-ref snapshots make it cheap later).
- Code signing (for now).

## Architecture

Decided in [Which stack does Harness use?](https://github.com/Techkilladis/Harness/issues/8); see ADR 0001 and ADR 0002.

- **Shell:** Electron, React + TypeScript, electron-vite, Zustand.
- **Stage:** a native `WebContentsView` for web Target Apps. Because it paints above the page, nothing floats over it: while you drag, it shows a paused frame. The **Tray** is a small transparent view in the Stage corner farther from the Dock, sized to its cards.
- **Dock:** a custom component (a tab strip plus one `react-resizable-panels` split, at most two stacked areas). dockview's free core is the fallback if the layout ever has to grow.
- **Agent host:** one Electron `utilityProcess` drives every Agent CLI. It talks to each renderer over a direct `MessageChannelMain` port, typed by one shared TypeScript contract. Main only brokers ports and owns windows, the Stage and capture.
- **`AgentAdapter` interface**, one native adapter per Agent:
  - `capabilities` (read from the CLI's startup handshake; an unknown version gets an "untested version" badge, nothing is pinned)
  - `listSessions` / `startSession` / `resumeSession`
  - `startTurn(prompt, attachments)` / `interruptTurn`
  - `respondToPermission(id, Approve | Deny)`
  - `setModel` / `setEffort`
  - `events: AsyncIterable<AgentEvent>` (message, tool call, permission request, subagent, turn started/ended, status)
- **Adapters:**
  - Claude Code: `@anthropic-ai/claude-agent-sdk` `query()` pointed at the native `~\.local\bin\claude.exe`. **Never `--bare`** (it drops subscription auth).
  - Codex: `codex app-server` (JSON-RPC).
  - Antigravity: `agy acp` (Agent Client Protocol v1).
  - T3 Code (MIT) is the reference implementation: copy its patterns and lift files with attribution. Don't fork it or run its server.
- **Capture host:** a second `utilityProcess` (from Phase 3) next to the Agent host, on its own typed MessagePort. It runs ffmpeg and whisper.cpp.
- **Sidecars:** a .NET UI Automation sidecar (self-contained single-file exe) for native Windows; pinned scrcpy for Android; whisper.cpp `whisper-bin-x64`; ffmpeg. All ship via `extraResources` into `resources\bin\…`, resolved through `process.resourcesPath`.
- **Event Log:** one SQLite database per Session, append-only, written by the Agent host through Electron's built-in `node:sqlite` (better-sqlite3 as fallback). It stores normalized `AgentEvent`s plus everything Harness attaches (diffs, Annotations with their Snapshots, Recordings). The CLI's own session store still drives resume.
- **Per-turn diffs:** hidden git-ref snapshots of the working tree before and after each turn; outside a git repo, diffs come from edit tool calls.
- **Tests:** Vitest for logic, run against recorded protocol transcripts, recorded tree dumps and fixture clips. Playwright's Electron mode for end-to-end slices. Live emulator, window and capture tests are opt-in and run locally.

## Agents

From [What can each Agent CLI expose when driven headlessly on Windows?](https://github.com/Techkilladis/Harness/issues/2), [What are the official Windows install, sign-in and status commands for each Agent CLI?](https://github.com/Techkilladis/Harness/issues/13) and [Do headless Claude Code and Antigravity actually see images passed to them?](https://github.com/Techkilladis/Harness/issues/11).

| | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Protocol | Agent SDK (stream-json + control) | `codex app-server` JSON-RPC | `agy acp` |
| Install (per-user, no admin) | `irm https://claude.ai/install.ps1 \| iex` → `%USERPROFILE%\.local\bin\claude.exe` (installer doesn't add PATH; Harness adds it to User PATH) | `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 \| iex"` → `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` | `irm https://antigravity.google/cli/install.ps1 \| iex` → `%LOCALAPPDATA%\agy\bin` (auto-updates) |
| Status | `claude auth status` (JSON; email, org, `subscriptionType`) | `codex login status`, plus app-server `account/read` for email and `planType` | `agy login --status` (text, email); `agy usage --json` for quota |
| Sign-in | spawn `claude auth login`, wait for exit, re-check status | app-server `account/login/start` → `authUrl`, then `account/login/completed` | spawn `agy login` (or `agy acp --login`), wait for exit, re-check status |
| Slash commands | listed in `initialize.commands` | skills from `skills/list`; built-ins are a curated table | listed in `available_commands_update` |
| Images | inline base64 `image` blocks | `-i` / `localImage` | inline ACP `image` blocks or `@paths` |

- Switching account is logout then login. Harness never sees or stores tokens. `ANTHROPIC_API_KEY` / `CLAUDE_CODE_OAUTH_TOKEN` override subscription login; Harness doesn't set them.
- The shell login commands' completion behaviour is undocumented, so Harness doesn't rely on it: it waits for `claude auth login` / `agy login` to exit **or** for status to report signed in (re-checked every 2 s), whichever comes first, then stops the command and re-checks; a sign-in that hasn't finished after 5 minutes is given up on. Recorded for P1.16: `claude auth status --json` exits 1 when signed out; `codex login status` prints to stderr and exits 1 when signed out; `agy login --status` exits 0/1. A signed-out Claude turn ends with an `authentication_failed` assistant message; a signed-out Codex turn fails with an HTTP 401 in `codexErrorInfo` (`httpConnectionFailed`), not `unauthorized`. Whether the two shell logins exit on their own after a browser sign-in still needs a live check by hand.
- Antigravity samples video at about 1 FPS, and ACP doesn't advertise video, so Harness sends keyframes, never raw video.
- Each image costs about 1.2K tokens on Claude and Codex and is re-sent on every later turn, so image counts are capped (6 per Annotation batch, 20 per Context Pack).

## Agent Panel (Phase 1)

From [What should the Agent Panel and Stage look and feel like?](https://github.com/Techkilladis/Harness/issues/6), [What exactly does the Agent Panel do in Phase 1?](https://github.com/Techkilladis/Harness/issues/7) and [What is Harness's visual design system beyond the B2 layout?](https://github.com/Techkilladis/Harness/issues/12).

### Layout (B2 Docked Minimal)

- **One Dock**, on the left or the right edge. Drag it between sides as a whole (or click ⇄); resize it at its inner edge. `Ctrl+B` (or a button) hides it: the Stage fills the window and every Agent Panel goes to the Tray.
- Agent Panels open as **tabs**. Drag a tab into the lower half to stack it: **at most two stacked areas**, each with its own tabs. Nothing can be dropped onto the Stage; a drop there snaps back.
- **Tray:** a Sonner-style stack of cards, one per minimized Agent Panel, with live status: working, *Needs approval* (pulsing, with Approve/Deny on the card) or done. Cards needing approval sort to the front. Hover fans the cards out; clicking one restores its panel to the Dock.
- Any number of Agent Panels, in any mix of Agents, including several of the same Agent. A tab shows the Session name plus a small Agent mark.

### Sessions

- The CLI's own session store is the source of truth. Each panel has a **New / Resume…** picker listing this project folder's Sessions for that Agent, newest first, with auto names from the first prompt. You can rename them; Harness stores only the display names.
- Resuming a Session already open in another panel focuses that panel.
- On launch: a recent-projects list, and a folder picker.

### Chat

- Streaming messages; tool calls grouped and collapsed ("Explored 3 files"); a centred turn-summary pill ("2 files changed +7 −4 [Review diff]").
- **Permission cards:** Approve / Approve for this session / Deny. Subagent permission requests come up as top-level cards labelled with the Subagent's name, and in the Tray.
- **Permission modes:** one common set mapped onto every Agent: **Ask / Auto-edit / Plan / Full auto**. Full auto needs a confirm.
- **Model and effort:** one quiet text button in the composer (`Opus 5.5 · High`), filled from the Agent's own list. A change applies from the next turn; the last choice becomes that Agent's default in this project. The permission mode is a shield icon beside Send.
- **Header:** the Session name only (click to switch Sessions), plus `⋯` and minimize.
- **Diffs:** a turn-summary pill per turn ("2 files changed +7 −4 Review diff") opening inline, read-only unified diffs (from the git-ref snapshots; edit tool calls outside git). No revert.
- **`@file`:** one shared fuzzy picker that respects `.gitignore`. Each adapter passes the path in its Agent's own way.
- **`/` commands** are typed, not buttoned, and pass through to whatever the CLI supports. Terminal-only built-ins are mapped to Harness UI where it matters (model, effort, permissions, Sessions); the rest are hidden from the menu or get a "run this in your terminal" hint with copy. A per-Agent table records what is mapped and what is hidden. No PTY.
- **Attachments:** images only in Phase 1, by paste or drag. Later phases add Annotation, Recording, log, Frame and manual-edit chips.
- **Interrupt and queue:** Stop or `Esc` interrupts the turn natively. Prompts sent during a turn wait in a pending queue you can edit or cancel.
- **Subagents:** a nested, collapsible block inside the parent's tool call, collapsed by default, with a live status line.
- **Concurrent edits:** no locks or worktrees. When a turn's changed files overlap another panel's unreviewed changes, both panels get an **overlap badge** (in the header, and on a Tray card); its tooltip names the other panel and the files. A turn's changes count as unreviewed until you open its turn summary (Review diff). A resumed Session's earlier diffs count as reviewed.
- **Usage limits:** an inline notice plus a Tray card when an Agent nears or hits its limit, with the reset time if known. The card shows even while the panel is docked, until dismissed or the level changes. Claude reports it in `rate_limit_event` (`allowed_warning` is near, `rejected` is hit). Codex reports it in `account/rateLimits/updated`: a window 90% used is near, 100% or `rateLimitReachedType` is hit. Antigravity's ACP reports no usage, so its adapter runs `agy usage --json` as the Session starts and after each turn: a bucket with 10% or less left is near, none left is hit. Each Agent's most limited window counts. A turn the CLI refuses at the limit (Claude's `rate_limit` assistant error, Codex's `usageLimitExceeded`) ends as hitting it, with the notice in place of an error line; agy's refusal is unrecorded. Once the reset time passes, the adapter reports the Agent back to ok without waiting for the CLI. No recording has reached a limit yet, so the contract tests edit the usage lines of real recordings, and the refused-turn tests edit the signed-out recordings' failure.
- **Untested version:** each adapter reports the CLI's version once per Session, as it starts and before any prompt (Claude from the SDK's initialize answer, else `system/init`; Codex from the `initialize` user agent; Antigravity from ACP `agentInfo`). A version missing from `TESTED_VERSIONS` (`src/shared/edge-signals.ts`), the versions the recordings were made with, shows an "Untested version" badge in the panel header.

### Set up your Agents

- First-run screen with one card per Agent: installed or not, signed in or not, account and plan. Any Agent can be skipped.
- **Install:** if a CLI is missing, Harness offers the vendor's official installer: it shows the exact command, asks you to confirm, streams the output and re-checks. Missing prerequisites are installed the same way. If an install fails, Harness shows the command to run yourself. Harness doesn't manage updates.
- **Binary:** the first one on `PATH`; Settings → Agents shows the path and version and lets you override it.
- **Connect:** check status; if signed in, connect at once; otherwise run the CLI's own browser sign-in and re-check.
- **Settings → Agents** (from the launch screen, or ⚙ in the Dock) reuses the cards, with Reconnect / Switch account / Log out. A turn that fails on auth shows an inline **Reconnect**: it checks status, signs in only if needed, then says to send the prompt again.
- The Agent host runs every step; installers run as `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command <the vendor's command>`. A new binary (install or override) applies to Agent Panels opened afterwards.

## Stage

From [How can the Stage show and inspect Android and native Windows Target Apps?](https://github.com/Techkilladis/Harness/issues/4), [How does the Stage start, reload and watch each kind of Target App?](https://github.com/Techkilladis/Harness/issues/14) and ADR 0003.

- **Modes:** Target App | Canvas, one at a time, remembered per project.
- **Toolbar:** Reload / Restart, URL pill (detected-URL dropdown) or device/window picker, Target App switcher, Annotate, Record, Console toggle, Dock toggle.

### Phase 1: web preview

- Type a URL, or let Harness detect localhost URLs in Agent output. The first one loads automatically when the Stage is empty; later ones go into the dropdown (URL, Agent and Session that surfaced it, time) with a "new" dot and never switch the Stage. URLs whose server stopped are greyed out. Each project remembers its URLs.

### Run Commands (Phase 2)

- Per-project **Run Commands**, each tagged web / Android / Windows Target App or background service (API, DB). Harness suggests them from `package.json`, `*.csproj` and `build.gradle`, and you confirm. You choose which run and which Target App the Stage shows. **Attach to what's already running** is always available, and URL detection keeps working.
- **Lifecycle:** the first start is your Run click. Run Commands running when the project closes auto-start on reopen. Closing the project or quitting Harness stops everything Harness started (including headless emulators); attached apps and emulators are left running.
- **Reload:** web and React Native use HMR / Fast Refresh plus a Reload button. For native Android and Windows, Restart lights up ("Changed files: restart to see them") when an Agent turn ends with changed files; per-project opt-in "Auto-restart after Agent turns".
- **Console drawer:** at the bottom of the Stage, hidden by default. Every Run Command's output, the browser console, logcat filtered to the app package and Windows stderr, each line tagged by source; a red error dot on the toolbar.
- **Attach logs:** adds the last N lines as a prompt chip.
- **Crashes:** uncaught page error, non-zero Run Command exit, `FATAL EXCEPTION`/ANR in logcat, or unexpected Windows process exit. The toolbar is marked and an "App crashed: attach?" chip (error plus last 200 lines, no Snapshot) is offered on the Agent Panel whose turn most recently changed files, else the focused one. Nothing is sent until you send a prompt.

### Checks

- Per-project **Checks** (inspired by Run Commands): validation commands the developer wants to run against the project, such as tests, lint, build and type checks. On first use Harness suggests Checks from `package.json` script names in declared order: exact `test`, `lint`, `typecheck`, `type-check`, `build`, `check`, or names starting with `check:` / `check-`. Each suggestion shows the script name and `npm run <script>`; you confirm the selected ones or dismiss the rest once.
- You can add, edit and remove Checks (name and command). Check ids stay stable across edits; custom Checks append to the end of the list.
- The **Checks** menu sits on the Target App toolbar next to Run Commands. With no Checks yet, it shows a clear empty state with Add check.
- **Running:** the Checks menu shows each Check's status (idle, running, passed, failed or cancelled). Run runs one Check, Run all runs the saved Checks in list order, and Stop ends the active batch. Only one batch per project runs at a time, and Run actions are disabled while it runs. Each Check is a one-shot shell command in the project folder; Stop kills its process tree. No automatic timeout is added.
- **Output and results:** Check output streams to the Console drawer tagged `Check: <name>`; stdout uses info and stderr uses the warning level. A failed or cancelled Check never raises the App-crashed flow. Vitest and Jest summaries are parsed for passed, failed and total counts plus up to ten deduped failing test names; other Checks report passed or failed with the exit code. Display text uses the configured Check name: `<name>: <passed> passed` (or `<name>: <passed> passed, <failed> failed`), or `<name>: passed`, `<name>: failed (exit <code>)`, or `<name>: cancelled`. Results stay live in the renderer for the session; they are not written to the Event Log and do not appear after Session replay.

### Native Windows Target Apps (ADR 0003)

- The Target App's real window is a **tracked overlay**: Harness keeps it sized and positioned exactly over the Stage area, and you use it directly. It keeps its own title bar, snaps back if dragged away, follows Harness's z-order and minimizes and restores with it, never always-on-top. Harness owns the window if a spike shows that's reliable; otherwise it tracks z-order.
- No reparenting (`SetParent`) and no input forwarding.
- While annotating, a frozen `desktopCapturer` mirror replaces the window. If the Stage is smaller than the app's minimum size, a "Stage too small" notice falls back to the view-only mirror.
- The Console drawer shrinks the overlay; the Tray moves to the Stage edge beside the Dock while a Windows Target App is shown.
- The window is found by the Run Command's PID (following a new main window) or a window picker; after a restart Harness re-attaches by process name plus title.
- **If the overlay proves unreliable, the Windows Stage ships as the view-only mirror** and the overlay returns to open questions.

### Android Target Apps

- A device picker lists `adb devices` and installed AVDs; Harness boots AVDs headless (`-no-window`). The last device is remembered per project.
- A pinned `scrcpy-server` pushed over adb gives an H.264 stream (decoded with WebCodecs onto a Stage canvas) and input over its control socket, the same for emulators and physical devices.

## Annotations

From [What is an Annotation and how does it reach an Agent?](https://github.com/Techkilladis/Harness/issues/9) and [What are the Phase 2 vertical slices?](https://github.com/Techkilladis/Harness/issues/18).

- **One pattern on every platform:** live view → freeze → hit-test a tree snapshot → Annotation (crop, bounds, element identity). Region-only is the universal fallback.
- **Targets:** element (click = the element you see there, so one in a popup and not what the popup covers; `Alt`+scroll walks up to parents), region (drag), point (bare x,y). A failed element lookup falls back to a small region. On the Canvas there is also **whole Frame**.
- **One comment per Annotation.** No threads, no multi-target comments.
- **Captured context:**
  - Web element: selector, React component path, source `file:line` when available, trimmed outerHTML, a small fixed set of computed styles (box, colour, font, spacing).
  - Web source locations come from React 19 `_debugStack` (React 18 `_debugSource`), mapped through the page's source maps via `webContents.debugger`. No changes to the project's build. Vite first, Next.js best effort, selector-only for non-React apps.
  - Windows element: UIA AutomationId (WPF `x:Name`), ControlType, Name, ancestor path, from the .NET sidecar's `ElementFromPoint`.
  - Android element: `uiautomator dump` resource-id, class, text, bounds; React Native component plus source from `react-devtools-core` hosted in Harness on port 8097 (`adb reverse` for devices).
  - Canvas element: Frame path plus `data-id`.
  - Region: bounds plus the top-level elements inside. Point: x,y plus the element under it, as a hint.
  - Always: URL or screen, viewport size, timestamp.
- **Delivery:**
  - Annotations collect as numbered chips on the target Agent Panel's composer and are sent only with your prompt. No send-now shortcut.
  - A target picker on the Stage toolbar defaults to the last-focused Agent Panel; chips can be moved between panels; if the target is minimized, chips wait on its Tray card.
  - **Send to new Session:** pick an Agent, a new Agent Panel opens with the chips prefilled; never auto-sends.
  - Prompt text: a Markdown `## Annotations (n)` block, one line per Annotation: `#id [kind] target — source — "comment"`, with ids matching the Stage pins.
  - Images: one marked-up **Snapshot** per distinct screen (frozen when you start annotating it), plus crops for small regions (under about 25% of the Stage); **at most 6 images per batch**, sent through each Agent's image route.
- **Lifecycle:** after sending, pins stay as numbered "sent" pins until you resolve them (one at a time or Resolve all). Harness never infers resolution from the Agent's reply. Pins re-attach to their element after a reload; if it's gone, the pin is **Detached** and stays at its last position. Unsent and unresolved Annotations persist per project. An Annotation belongs to one chat: it shows in that chat's Agent Panel only, and its pin leaves the Stage while that chat isn't open. Each sent batch is written to the Event Log.

## Recording (Phase 3)

From [How should a Recording or Snapshot be turned into context each Agent can use?](https://github.com/Techkilladis/Harness/issues/5), [What do the Recording and Snapshot controls look like, and where are captures kept?](https://github.com/Techkilladis/Harness/issues/15) and [What are the Phase 3 vertical slices?](https://github.com/Techkilladis/Harness/issues/19).

- **Area:** the whole Stage viewport (the Target App, without the toolbar or Console drawer). No region Recording.
- **Capture sources:** one interface, two sources. Web and Android: Harness's own window cropped to the Stage. Windows: the Target App's own window. Both through `desktopCapturer`, then ffmpeg.
- **Audio:** mic on by default, Mute, the chosen device remembered. No system audio.
- **Controls:** Record becomes a toolbar pill with a red dot, timer, Pause, Mute and Stop. Starts at once, no countdown. `Ctrl+Shift+R` (in-app) starts and stops; `Esc` discards. Warning at 4:30, automatic stop at 5:00.
- **No editing.** The Context Pack is sent exactly as captured.
- **Input events:**
  - Web: DOM listeners, each event enriched with its element.
  - Android: input forwarded through scrcpy, enriched with a throttled `uiautomator` lookup; the timeline notes that touches on the physical device aren't captured.
  - Windows: low-level mouse and keyboard hooks (`WH_MOUSE_LL` / `WH_KEYBOARD_LL`) in the UIA sidecar, active only while recording and kept only for input aimed at the Target App's process, each click enriched with its UIA element. If the hooks fail, keyframes come only from scene changes and the timeline says so.
- **Context Pack:** keyframes (1280 px PNG, click rings drawn in) from first, last, just before and after each input event, and ffmpeg scene changes (threshold 0.1); near-duplicates removed; **capped at 20**. A whisper.cpp transcript (model downloaded on first use into `%APPDATA%\Harness\models`). One `context.md` lining keyframes, transcript and events up on one clock.
- **Delivery:** a chip on the focused Agent Panel, else the last-focused one (even if collapsed, or in the Tray, where its card gets a badge). With no Agent Panel, the chip waits on the Stage toolbar. The chip shows "Processing…" while the pack is built; Send queues until it's ready. × discards and deletes the files. A read-only popover shows the first keyframes, the duration and the first transcript lines. Claude gets image blocks, Codex `localImage`, Antigravity `@paths`; if `agy` refuses paths outside its workspace, the pack is copied into a git-ignored `.harness/tmp/` first.
- **Retention:** packs are kept while an Event Log references them. Raw video and audio are deleted after 14 days, or at once if discarded or never sent; **Keep** holds them. Settings → Storage shows the total size and has "Clear raw video now".

## Canvas (Phase 4)

From [What can produce the frames for a Figma-like design canvas that Agents edit?](https://github.com/Techkilladis/Harness/issues/16) and [What is the Phase 4 design canvas?](https://github.com/Techkilladis/Harness/issues/20).

- **Frames** are standalone `.html` files in `design/`. No TSX, no build step. Each declares `<meta name="harness:frame" content="width=390">` (default 1440); height fits the content. Each links `design/tokens.css`.
- **Board:** positions in `design/board.json`, committed with the Frames so Agents can place Frames too. Unpositioned Frames are auto-placed in a grid to the right. One board per project.
- **Convention:** Harness writes `design/README.md` the first time you open the Canvas, then offers (with your OK) to add one pointer line to whichever of `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` exist. No skill is installed. Pencil and Paper stay optional Agent-side inputs that an Agent can turn into HTML Frames.
- **Rendering:** each Frame is a sandboxed iframe on its own origin, scripts on, on a hand-rolled (or React Flow) pan/zoom board. Not tldraw. A file watcher reloads a Frame when it changes.
- **Interactions:** pan, zoom and drag Frames. Holding the right button and moving pans from anywhere, inside a Frame too; a right-click that doesn't move still opens its menu. Dragging the empty background also pans. The wheel zooms over a Frame too; in Interact, a scrollable area inside the Frame keeps the plain wheel and Ctrl+wheel still zooms. **Interact | Select**: Interact clicks through the Frame; Select freezes it and hit-tests through the web Stage's `elementFromPoint` pipeline. Clicking an element opens a popover: **Comment** (an Annotation), **text**, **text and background colour**, **delete element**. Double-clicking text edits it in place.
- **Colours** come from the custom properties in `design/tokens.css` and are written as `var(--token)`; without that file, a free hex picker.
- **Frame context menu:** duplicate, rename (renames the file), delete (to the Recycle Bin), set width, **Send to Agent…** (a Frame chip on a chosen Agent Panel). New blank Frames come from Agents.
- **Undo:** `Ctrl+Z` / `Ctrl+Shift+Z` for your own edits and board moves only; not kept across restarts.
- **Writing edits:** each edit is a targeted patch. Harness parses the HTML, finds the element by `data-id` (or a selector) and changes only that text node or `style` property, leaving the rest of the file byte-for-byte untouched. The first time you edit or annotate an element without a `data-id`, Harness writes a generated one in the same patch. No lock: Harness re-reads the file right before each patch; if the element is gone, a toast says the edit failed; **if two elements share the `data-id`, the patch is refused with a toast.** When an Agent touched the Frame, the overlap badge shows and the last write wins.
- **Agents learn about your edits** through a composer chip, "N manual edits to `x.html` since your last prompt", which you can attach; it's never sent automatically.
- **Annotations on the Canvas:** element, region, point and whole Frame. Regions can't span Frames. Element pins anchor to Frame path plus `data-id` (no `file:line`; the Frame is the source). When an Agent rewrites the Frame and the anchor disappears, the pin is **Detached**. Delivery is the same as on the web Stage.

## Persistence

Project state lives in app data, never in the repo, except the Canvas files.

- `%APPDATA%\Harness\`
  - recent projects; app settings (theme, Agent binary overrides, mic device)
  - `agent-setup.json` holds the Agent binary overrides and whether the first-run cards were finished
  - `models\` (whisper model)
  - `projects\<id>\`, keyed by the folder path (if the folder moves, its history is left behind; acceptable for one user):
    - Dock layout: side, width, hidden or not, tabs, stacked areas, which panels are minimized, and each panel's Session
    - Session display names
    - per-Agent model, effort and permission-mode defaults
    - Stage mode (Target App | Canvas), Stage URLs
    - Run Commands, which auto-start, the auto-restart opt-in, the last Android device, Windows re-attach info (process name plus title)
    - Checks: list, confirmed flag and auto-run opt-in (`checks.json`)
    - unsent and unresolved Annotations and their pins
    - per-Session Event Logs (SQLite)
    - `captures\<capture-id>\` (Context Packs and raw video, under the retention rules)
- In the project repo:
  - `design/` (Frames, `board.json`, `tokens.css`, `README.md`)
  - `.harness/tmp/` (git-ignored), only if Antigravity needs workspace paths
  - hidden git refs for per-turn diff snapshots
- Not persisted: Canvas undo history.

Each slice that introduces a piece of state adds it here.

## Packaging and updates

From [How should Harness be packaged, installed and updated on Windows?](https://github.com/Techkilladis/Harness/issues/17).

- electron-builder `^26` (not 27), NSIS one-click per-user installer to `%LOCALAPPDATA%\Programs\Harness`, no UAC.
- electron-updater from this public repo's GitHub Releases; no token in the app. Only the release workflow needs a token.
- Every PR merged into `main` that changes the shipped app is released by `.github/workflows/release.yml`: it runs all tests, builds, bumps the patch version (or minor/major, from a PR label of that name), pushes the bump and tag to `main`, and publishes the release. A failed test or build releases nothing. PRs are tested by `ci.yml`; direct pushes to `main` run nothing.
- Harness checks for a newer release at launch and from Settings → Updates. The update card, a view of its own above the Stage, asks before downloading and again before restarting. Later asks again after an hour; quitting normally installs a downloaded update. The restart card waits while an Agent or Recording is running. The first launch after an update shows what changed (`pending-update.json` in app data).
- Updates download only the changed blocks of the installer (`differentialPackage: store-asar`), falling back to the whole installer.
- Unsigned: no `publisherName` in `app-update.yml`; sha512 in `latest.yml` guards downloads. One SmartScreen "Run anyway" for a downloaded installer.
- No native modules to rebuild (`node:sqlite`); keep `@electron/rebuild` in the pipeline for later ones. Build outside OneDrive or paths with spaces if node-gyp ever compiles from source.
- Every slice that adds a sidecar adds its `extraResources` entry and checks it in an installed build.

## Testing

- Each slice ships with its own tests and a demo.
- **Recorded inputs, committed:** Agent protocol transcripts; UIA JSON and uiautomator XML dumps; fixture clips, a short WAV and input-event logs for Recording; a fixture `design/` folder (3–4 Frames, one without `tokens.css`).
- **Fixture Target Apps in the repo:** a web page, a WPF app, an Android/React Native app.
- **Unit tests:** keyframe selection is deterministic, near-duplicates are removed, the 20-image cap holds, `context.md` is stable; the Canvas patch engine passes golden-file tests (exact output; everything outside the change byte-identical; badly formed HTML; duplicate `data-id`s); hit-testing and auto-placement.
- **End-to-end:** Playwright's Electron mode, starting from the Phase 1 tracer.
- **Opt-in, local only:** live emulator, Windows window and capture tests.

## Slices

Each slice fits one Agent session (about 160K tokens), can be demoed on its own, and ships with its own tests. Slice IDs are `P<phase>.<n>`; inserted slices take a letter (`P1.7a`). The **Needs** column names slices from other phases; within a phase, slices assume the ones before them.

### Phase 1: Agent Panel

From [What are the Phase 1 vertical slices?](https://github.com/Techkilladis/Harness/issues/10).

| ID | Slice | Demo | Needs |
|---|---|---|---|
| P1.1 | **Tracer bullet** | Pick a folder → one Claude Agent Panel in the Dock → a prompt's reply streams in, through main → Agent host → `AgentAdapter` (Agent SDK) → MessagePort → React. The Stage `WebContentsView` loads a typed URL. Sets up Vitest on recorded transcripts and one Playwright Electron smoke test. | |
| P1.2 | **Tool calls + Approve/Deny** | Claude in Ask mode: collapsible tool calls; permission cards with Approve / Approve for this session / Deny. | |
| P1.3 | **Codex adapter** | `codex app-server` at the same level: streaming, tools, approvals. Tests the `AgentAdapter` interface against a second protocol. | |
| P1.4 | **Antigravity adapter** | `agy acp` at the same level, capabilities from the handshake. | |
| P1.5 | **Stage URL detection** | Localhost URLs in Agent output: first one auto-loads an empty Stage; later ones go into the dropdown with a "new" dot; stopped servers greyed; URLs remembered per project. | |
| P1.6 | **Event Log** | Per-Session SQLite Event Log written by the Agent host; reopening a panel replays from it. | |
| P1.7 | **Sessions + recent projects** | New / Resume… picker from each CLI's store, renaming, "already open, so focus it"; recent projects on launch. | |
| P1.7a | **Packaging + updates** | electron-builder 26 NSIS per-user installer, electron-updater from GitHub Releases, a release script producing a draft release, an in-app "Restart to update". Installed-build smoke test. From here on you dogfood Harness daily. | |
| P1.8 | **Per-turn diffs** | Hidden git-ref snapshots before and after each turn; "Changed files (n)" with inline read-only diffs; edit tool calls as fallback outside git. | |
| P1.9 | **Model/effort + permission modes** | The composer's model · effort button and shield icon; last choice remembered per Agent per project; Ask / Auto-edit / Plan / Full auto (confirm). | |
| P1.10 | **Several panels** | Tabs, a second stacked area, moving the Dock, resizing it, `Ctrl+B`; layout saved per project. | |
| P1.11 | **Tray** | Minimize to a card with live status; Approve/Deny on the card, approvals sorted first; click to restore. | |
| P1.12 | **Composer: `@` and `/`** | Shared `@file` picker (respects `.gitignore`); slash commands passed through; the per-Agent mapped/hidden table. | |
| P1.13 | **Interrupt + queue** | Stop/`Esc` interrupts natively; prompts during a turn queue as pending, editable or cancellable. | |
| P1.14 | **Image attachments** | Paste or drag images into the composer, sent through each Agent's image route. | |
| P1.15 | **Subagents** | Nested collapsible blocks with a live status line; their permission requests as top-level cards and in the Tray. | |
| P1.16 | **Set up your Agents** | First-run cards (install with confirm, sign-in, status) and Settings → Agents. Verifies the shell login commands' exit behaviour. | |
| P1.17 | **Edge signals** | Overlap badges, usage-limit notices with a Tray card, the "untested version" badge. | |
| P1.17a | **Design pass** | Apply `DESIGN.md` ("Gallery, calm") to the whole shell: Geist, tokens, fills not borders, pills, Lucide icons, spring motion, `prefers-reduced-motion`, theme following Windows plus a toggle. All later UI is built on these tokens. | |

### Phase 2: Stage testing + Annotations

From [What are the Phase 2 vertical slices?](https://github.com/Techkilladis/Harness/issues/18).

| ID | Slice | Demo | Needs |
|---|---|---|---|
| P2.1 | **Web Annotation tracer** | Annotate mode, click an element (deepest wins), comment; a chip on the focused Agent Panel; Send delivers the `## Annotations (1)` block plus a marked-up Snapshot to all three Agents. Selector and outerHTML. Adds the web fixture Target App. | P1.14 |
| P2.2 | **Web target kinds** | Region drag, point, `Alt`+scroll to parents, region fallback; small-region crops, computed styles, React component path. | |
| P2.3 | **Web source locations** | `file:line` from React `_debugStack` / `_debugSource` through source maps via `webContents.debugger`; no build changes. Vite first, Next.js best effort. Records which dev servers work. | |
| P2.4 | **Delivery** | Target picker, moving chips between panels, chips waiting on Tray cards, "Send to new Session", one Snapshot per screen, 6-image cap. | P1.11 |
| P2.5 | **Pin lifecycle** | "Sent" pins, Resolve and Resolve all, re-attach after reload or mark **Detached**, persistence per project, sent batches in the Event Log. | P1.6 |
| P2.6 | **Run Commands (web)** | Suggested from `package.json`, confirmed by you; Run/Stop, Target App switcher, attach to a running app, auto-start on reopen, stop on close. | |
| P2.7 | **Console drawer + crashes (web)** | Tagged log lines with the red error dot, "Attach logs" chip, "App crashed: attach?" chip on the right Agent Panel. | |
| P2.8 | **Windows Stage** | Run Command from `*.csproj`, window picker or PID, then the tracked overlay (spike first: window ownership vs z-order tracking). Snap-back, follows Harness, drawer shrinks it, Tray moves, "Stage too small" mirror fallback; stderr and crash detection; WPF fixture app. If the overlay is unreliable, ships as the view-only mirror. | |
| P2.9 | **Windows region Annotation** | Freeze to the mirror for annotating, region pins, lit Restart, opt-in auto-restart. | |
| P2.10 | **Windows UIA elements** | .NET UIA sidecar `ElementFromPoint`: AutomationId, ControlType, Name, ancestor path. Tested on recorded UIA JSON. Sidecar added to `extraResources`. | P1.7a |
| P2.11 | **Android Stage** | Device/AVD picker, headless boot, scrcpy video and input, Gradle Run Command, logcat filtered to the app, FATAL/ANR detection, Android/React Native fixture app. scrcpy added to `extraResources`. | P1.7a |
| P2.12 | **Android region Annotation** | Freeze, region pins, Restart. | |
| P2.13 | **Android elements** | `uiautomator dump` hit-test: resource-id, class, text, bounds. Tested on recorded XML. | |
| P2.14 | **React Native source** | `react-devtools-core` hosted in Harness on port 8097 (`adb reverse` for devices): component plus source for Annotations. Can slip without blocking anything. | |

### Phase 3: Recording → chat

From [What are the Phase 3 vertical slices?](https://github.com/Techkilladis/Harness/issues/19).

| ID | Slice | Demo | Needs |
|---|---|---|---|
| P3.1 | **Web Recording tracer** | The Capture host; a Record/Stop pill with timer; Harness's window cropped to the Stage via `desktopCapturer` + ffmpeg; scene keyframes (first, last, scene changes, dedupe, cap 20); `context.md` in `captures\<capture-id>\`; a chip with × delivered to all three Agents. Checks whether `agy` accepts `@paths` outside its workspace (else `.harness/tmp/`). ffmpeg added to `extraResources`. | P1.14, P1.7a |
| P3.2 | **Voice** | Mic on by default, Mute, device remembered; whisper.cpp with the model downloaded on first use; transcript on the timeline; "Processing…" with Send queued until ready. | |
| P3.3 | **Web input events** | DOM listeners for clicks and keys with their elements; keyframes before and after each event with click rings; events merged into `context.md`. | |
| P3.4 | **Pill controls + targeting** | Pause, `Ctrl+Shift+R`, `Esc` to discard, warning at 4:30, stop at 5:00; focused / last-focused targeting (Tray badge); chip waiting on the toolbar with no panel; read-only chip popover. | P1.11 |
| P3.5 | **Windows Recording** | Capture of the Target App's window; input from low-level hooks in the UIA sidecar, limited to the app's process, clicks enriched with UIA elements; scene-only fallback noted in the timeline. | P2.8, P2.10 |
| P3.6 | **Android Recording** | Crop of the scrcpy Stage; events from scrcpy-forwarded input with throttled `uiautomator` lookups; timeline notes physical-device touches aren't captured. | P2.11, P2.13 |
| P3.7 | **Event Log + retention** | Recordings in the Event Log and in replay; packs kept while referenced; raw video deleted after 14 days or at once if discarded or unsent; Keep; Settings → Storage with "Clear raw video now". | P1.6 |

### Phase 4: Design Canvas

From [What are the Phase 4 vertical slices?](https://github.com/Techkilladis/Harness/issues/21).

| ID | Slice | Demo | Needs |
|---|---|---|---|
| P4.1 | **Canvas tracer** | Target App \| Canvas switch (remembered); `design/*.html` as sandboxed iframes at their declared width with fitted height; auto-placed grid; pan and zoom; file watcher reloads; `design/README.md` on first open plus the pointer-line offer. Fixture `design/` folder. | P1.1 |
| P4.2 | **Board layout** | Drag Frames; `board.json` read and written, Agent changes picked up; unpositioned Frames auto-placed; undo/redo for moves, with an undo stack built to hold edits later. | |
| P4.3 | **Canvas Annotation tracer** | Interact \| Select; freeze and hit-test via the web pipeline; element, region, point and whole-Frame kinds (regions can't span Frames); first-annotation `data-id` write-back; chips and a marked-up Snapshot crop to all three Agents. | P2.1, P2.2, P2.4 |
| P4.4 | **Canvas pin lifecycle** | Pins on Frame path + `data-id`; **Detached** when the anchor disappears; persistence per project; Resolve and Resolve all. | P2.5 |
| P4.5 | **Text edit + patch engine** | Double-click in-place and popover text editing; byte-preserving patch by `data-id`; re-read before each write; toast when the element is gone; duplicate `data-id` refused; text edits in undo/redo. Golden-file tests. | |
| P4.6 | **Colour + delete** | Text and background colour from `tokens.css` as `var(--token)`, hex picker without it; delete element; overlap badge, last write wins. | P1.17 |
| P4.7 | **Manual-edits chip** | "N manual edits to `x.html` since your last prompt" in the composer, attachable, never auto-sent. | |
| P4.8 | **Frame management** | Context menu: duplicate, rename (renames the file), delete to the Recycle Bin, set width, **Send to Agent…** Frame chip. | P2.4 |

### Run order

Web work comes first across all phases, then native Windows, then Android. The whole web loop (Agents, Annotations, Recording, Canvas) works end to end before the riskiest native work starts, so a slipping overlay or scrcpy delays nothing on web.

| # | Slices |
|---|---|
| 1–8 | P1.1 → P1.7, then P1.7a Packaging + updates |
| 9–19 | P1.8 → P1.17, then P1.17a Design pass |
| 20–26 | P2.1 → P2.7 (web Annotations, Run Commands, Console) |
| 27–30 | P3.1 → P3.4 (web Recording) |
| 31–38 | P4.1 → P4.8 (Canvas) |
| 39–41 | P2.8 → P2.10 (Windows Stage and Annotations) |
| 42 | P3.5 (Windows Recording) |
| 43–46 | P2.11 → P2.14 (Android Stage and Annotations) |
| 47 | P3.6 (Android Recording) |
| 48 | P3.7 (Event Log + retention) |

## Acceptance criteria

Harness is done when every slice above has shipped its demo and tests, and, in an installed build:

- [ ] Claude Code, Codex and Antigravity can be installed, signed in and used side by side in several Agent Panels, with streaming, tool calls, Approve/Deny, Sessions, per-turn diffs, `@`/`/`, images, interrupt/queue and Subagents.
- [ ] Layout, Sessions and Stage settings come back when a project is reopened.
- [ ] A web, a native Windows (WPF) and an Android (React Native) fixture Target App can each be started from a Run Command, shown on the Stage, annotated at element level, and the Annotations delivered to each Agent.
- [ ] A Recording on each platform becomes a Context Pack (at most 20 keyframes, transcript, input events) that each Agent can read.
- [ ] Frames in `design/` show on the Canvas, can be arranged, annotated and edited (text, colour, delete) without disturbing the rest of the file.
- [ ] Harness updates itself from GitHub Releases.
