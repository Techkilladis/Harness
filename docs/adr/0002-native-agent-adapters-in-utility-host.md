# Native Agent adapters in one utilityProcess host, modelled on T3 Code

All Agent CLIs are driven from a single Electron `utilityProcess` (the Agent host), which talks to each renderer over a direct `MessageChannelMain` port typed by one shared TypeScript contract. Main only brokers ports and owns windows, the Stage and capture. Each Agent gets a native adapter behind one `AgentAdapter` interface:

- `capabilities` (read from each CLI's startup handshake; unknown versions get an "untested version" badge, nothing is pinned). Delivered as a `capabilities` AgentEvent, since the handshake finishes after the adapter is created.
- `listSessions` / `startSession` / `resumeSession`
- `startTurn(prompt, attachments)` / `interruptTurn`
- `respondToPermission(id, Approve | Deny)`
- `setModel` / `setEffort`
- `events: AsyncIterable<AgentEvent>` (message, tool call, permission request, subagent, turn started/ended, status)

Adapters: Claude Code via `@anthropic-ai/claude-agent-sdk` `query()` pointed at the user's native `~\.local\bin\claude.exe` (never `--bare`, which drops subscription auth); Codex via `codex app-server` JSON-RPC; Antigravity via `agy acp`. Terminal-only commands get a "run this in your terminal" hint with a copy button; no PTY in Phase 1.

Harness keeps its own per-Session **Event Log** (SQLite, append-only) of normalized `AgentEvent`s plus what Harness attaches (diffs, Annotations, Recordings, Snapshots). The CLI's own store remains what resume uses. Per-turn diffs come from hidden git-ref snapshots of the working tree before and after each turn (falling back to edit tool calls outside a git repo); diffs are read-only for now, but the snapshots make revert cheap later.

## Considered options

- **ACP as Harness's single internal protocol**, with community ACP adapters for Claude and Codex: rejected, because those adapters lag the native protocols, which change often. The interface borrows ACP's concepts instead, so the Antigravity adapter stays thin.
- **Fork T3 Code** (MIT), or **run its headless server**: rejected. The fork is large (mobile, cloud, relay), written in Effect-TS, rebases daily, and is shaped around a different UI. Its server contract is private and changes fast. We copy its patterns (adapter shape, provider adapters, git-ref checkpoints, event store) and lift files with attribution.
- **Agents in the main process**: rejected, because an adapter hang would freeze window management and the Stage. One process per Agent Panel was rejected as wiring overhead, since each CLI is already its own child process.
- **A local WebSocket server like T3 Code's**: rejected. It only pays off for remote or mobile clients, and Harness is single-user and local.
