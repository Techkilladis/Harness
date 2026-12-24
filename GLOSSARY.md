# Glossary

Canonical domain terms for Harness. Add entries via `/domain-modeling` when terms are resolved.

| Term | Definition | Avoid |
| ---- | ---------- | ----- |
| Harness | The desktop app itself: a single-user workbench for building software alongside coding agents, then testing, annotating and designing the result. | wrapper app, IDE |
| Agent | A coding CLI the user is already subscribed to and logged into (Claude Code, Codex, Antigravity), driven by Harness rather than called through an API. | model, bot |
| Agent Panel | The chat surface for exactly one Session: prompt, model, effort, permission mode, file references, slash skills, and per-turn changed files. Any number can be open, including several for the same Agent. Lives in the Dock (as a tab or a stacked half) or minimized in the Tray; never over the Stage. | chat bar |
| Session | One conversation with one Agent in one project folder, owned by that Agent's own session store and resumable from Harness or the Agent's terminal. Open in at most one Agent Panel at a time. | thread, chat (alone) |
| Subagent | A helper an Agent spawns inside a Session; shown nested within that Session's Agent Panel, never as an Agent Panel of its own. | child agent, worker |
| Dock | The single strip on the left or right edge of Harness that holds Agent Panels, as tabs and up to two stacked areas. Moved between sides as a whole, resized at its inner edge, and collapsible so the Stage fills the window. | sidebar (alone) |
| Tray | The notification stack where minimized Agent Panels live, one card per Agent with live status; approvals can be answered from a card, and clicking a card restores its Agent Panel to the Dock. A docked panel gets a card only while its Agent nears or hits its usage limit. | notification drawer, toast |
| Stage | The main area of Harness that shows either the Target App or the Canvas while the Agent works on it. | main section, main bar |
| Canvas | The Stage mode that shows the project's Frames on one pan/zoom board, where the user arranges, annotates and makes simple edits to them. | artboard view, design mode |
| Frame | One design screen: a self-contained HTML file in the project, written mostly by Agents, with simple text and colour edits by the user, and shown on the Canvas at its declared width. | artboard, mockup, screen |
| Target App | The app being built and shown in the Stage: a web app, an Android app, or a native Windows desktop app. | project, app (alone) |
| Run Command | The per-project command Harness runs, owns and restarts to start the Target App (a dev server, an Android build-and-install, a Windows build-and-launch), capturing its output. Suggested from the project's files and confirmed once; an already-running Target App can be attached to instead. | launch script, start script |
| Check | A per-project command Harness runs to test or validate the project, such as tests, lint, typecheck or build, whose result is reported on a turn. | check run, validation |
| Annotation | A comment the user pins to an element, a region or a point of the Target App or a Frame (or to a whole Frame), delivered to an Agent as context. | comment (alone), note |
| Detached | The state of an Annotation whose anchor element no longer exists (after a reload or an Agent's rewrite): its pin stays at its last position, marked, until resolved. | orphaned |
| Recording | A screen capture of the Stage, optionally with the user's voice, attached to an Agent Panel's prompt. | video, screencast |
| Context Pack | What a Recording becomes before it reaches an Agent: a small set of keyframes, the voice transcript and the input-event timeline, lined up on one clock. Sent exactly as captured, never edited. | bundle, export |
| Bug card | A draft bug report made from a Recording's Context Pack, ready for the user to edit in the composer. | ticket, issue |
| Test draft | A draft automated test made from a Recording's Context Pack, ready for the user to edit in the composer. | test script |
| Voice prompt | Spoken text that Harness transcribes into the composer for the user to edit. | dictation, speech-to-text |
| Checkpoint | The state of a project's changed files before a turn, kept so that the turn can be undone. | backup, save point |
| Snapshot | The still image of the Stage that an Annotation carries to an Agent, marked up with its pins. Not a standalone capture: there is no Snapshot button. | screenshot (alone) |
| Event Log | Harness's own durable, append-only record of everything that happened in a Session (messages, tool calls, permission answers, per-turn changes, attached Annotations with their Snapshots, and Recordings), kept alongside the Agent's own session store. | recording, history (alone), transcript |
