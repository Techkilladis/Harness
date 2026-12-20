# What each Agent CLI exposes when driven headlessly on Windows

Research for [#2](https://github.com/Techkilladis/Harness/issues/2) (map: [#1](https://github.com/Techkilladis/Harness/issues/1)). Researched 2026-12-20.

**Versions checked on this machine (Windows 11, 10.0.26300):**

| Agent | Binary | Version |
| --- | --- | --- |
| Claude Code | `%USERPROFILE%\.local\bin\claude.exe` | 2.1.300 |
| Codex CLI | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` | 0.172.0 |
| Antigravity CLI | `%LOCALAPPDATA%\agy\bin\agy.exe` | 1.6.0 |

**Confidence key:**
- **Verified**: we ran a local handshake against the installed CLI and saw it. These probes list and initialize only. No prompts were sent, so no quota was used.
- **High**: stated in first-party docs or in the CLI's own `--help` or generated protocol schema.
- **Medium**: implied by the protocol or type definitions, but not seen end to end.
- **Low**: inferred, or community sources only.

## Answer in one paragraph

All three CLIs have a long-lived, bidirectional, structured protocol over stdio, so Harness never needs to scrape a terminal for the main path.

- **Claude Code**: `claude -p --input-format stream-json --output-format stream-json` with the SDK control protocol. Use it through the Agent SDK, or speak it directly.
- **Codex**: `codex app-server`, JSON-RPC. This is the protocol behind the Codex VS Code extension.
- **Antigravity**: `agy acp`, the Agent Client Protocol v1, JSON-RPC.

Each one streams text, tool calls and edits. Each one sends permission requests that Harness can answer with Approve or Deny. Each one lists and resumes its own sessions, switches model and effort, and enumerates its slash commands and skills. Each one loads your normal config, MCP servers and skills.

A PTY running the real TUI is only the fallback for things the protocols don't cover, mostly built-in interactive commands such as `/login`.

## Capability matrix

### Claude Code (`claude` 2.1.300)

| Capability | What it exposes | Confidence | Source |
| --- | --- | --- | --- |
| Headless mode | `claude -p --input-format stream-json --output-format stream-json --verbose`. This is one long-lived process per session, and you send NDJSON user messages on stdin. The official Agent SDK (TS/Python) wraps the same protocol by spawning the CLI binary. | Verified | [headless](https://code.claude.com/docs/en/headless), [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript), local probe |
| Control protocol | `control_request` / `control_response` messages on stdin and stdout. A `{"subtype":"initialize"}` request returned `commands` (130 entries with `name`, `description`, `argumentHint`), `models`, `agents`, `account`, `current_permission_mode`, output styles and `capabilities`. The SDK exposes this as `interrupt()`, `setModel()`, `setPermissionMode()`, `supportedCommands()`, `supportedModels()`, `mcpServerStatus()`, `reloadSkills()`, `rewindFiles()` and more. | Verified (initialize); High (the rest) | local probe; [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript) |
| Structured events | The `SDKMessage` union streams `assistant` and `user` messages (content blocks: text, thinking, `tool_use`, `tool_result`). Other members include `stream_event` partial deltas (`--include-partial-messages`), `system/init`, `result`, hook events, task and subagent events (`parent_tool_use_id`), `api_retry`, `permission_denied`, `rate_limit` and `commands_changed`. | High | [headless](https://code.claude.com/docs/en/headless), [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript) |
| Tool calls | `tool_use` blocks carry the name and input. `tool_result` blocks carry the output. Subagent and skill runs are linked by `parent_tool_use_id`. | High | [headless](https://code.claude.com/docs/en/headless) |
| Diffs | There is no dedicated diff event. The `Edit`, `Write` and `MultiEdit` tool inputs carry `old_string`/`new_string` or full content, and their tool results carry a structured patch. Harness renders the diff from these, or runs `git diff`. The SDK also has file checkpointing with `rewindFiles()`. | Medium | [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript) |
| Permission events | Pass `--permission-prompt-tool stdio`, which is what the SDK does. Each prompt arrives as a `can_use_tool` control request, and Harness answers allow (optionally with `updatedInput` or `updatedPermissions` for "always allow") or deny. The SDK's `canUseTool(toolName, input, {suggestions, toolUseID, ...})` returns `PermissionResult`. Modes: `manual`, `acceptEdits`, `auto`, `plan`, `dontAsk`, `bypassPermissions`. Since 2.1.302, `-p` starts in Manual mode. | High | [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript), [headless](https://code.claude.com/docs/en/headless), `claude --help` |
| Sessions list/resume | `--resume <id>`, `--continue`, `--fork-session` and `--session-id`. The SDK's `listSessions({dir})` returns id, summary, first prompt, branch, cwd and timestamps. `getSessionMessages()` returns history for re-rendering. Transcripts are JSONL under `~/.claude/projects`. | High | [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript), [headless](https://code.claude.com/docs/en/headless) |
| Model / effort switching | `--model` and `--effort` at start. `setModel()` mid-session. Effort can be changed with the `/effort <level>` prompt, `updateSettings`, or `applyFlagSettings`. `initialize.models[]` lists `supportsEffort` and `supportedEffortLevels` (`low`…`max`) for each model. | Verified (model list); High (switching) | local probe, [headless](https://code.claude.com/docs/en/headless) |
| Slash commands / skills enumeration | `initialize.commands[]` returns name, description and argumentHint for skills, plugin skills and built-ins. `system/init` returns `slash_commands[]` and `skills[]`. Skills and custom commands run in `-p` when you send `/name args`. Terminal-only built-ins such as `/login` don't work there. `/model`, `/effort`, `/config k=v` and `/mcp` take arguments. | Verified | local probe, [headless](https://code.claude.com/docs/en/headless) |
| Attachments | User messages are Anthropic `MessageParam`, so they take image blocks (base64) and document (PDF) blocks. `@file` paths can be put in the text. There is no video. | Medium (images/PDF); High (no video) | [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript) |
| MCP / skills / config loading | Without `--bare`, `-p` loads `~/.claude` and project settings, CLAUDE.md, hooks, skills, plugins and `.mcp.json`, the same as interactive mode. `--bare` skips all of that **and also ignores subscription login**, so do not use `--bare`. `--setting-sources` and `--strict-mcp-config` give finer control. | High | [headless](https://code.claude.com/docs/en/headless) |
| Windows caveats | The CLI is a native `claude.exe`. The SDK ships an optional `win32-x64` binary, but `pathToClaudeCodeExecutable` can point at the user's own self-updating install. SIGTERM leaves the turn unfinished, so call `interrupt()` before you kill the process. In `-p` there is no workspace-trust dialog. | High | [SDK TS ref](https://code.claude.com/docs/en/agent-sdk/typescript), [headless](https://code.claude.com/docs/en/headless) |
| Subscription auth | The CLI uses its logged-in claude.ai session unless you pass `--bare`. Policy note: the Agent SDK overview says *"Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK."* Harness is personal and single-user, and it drives the user's own installed CLI, which is the same mechanism IDE integrations use. Still, this is a policy grey zone that we have not resolved. | High (quote); Low (interpretation) | [SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) |

### Codex CLI (`codex` 0.172.0)

| Capability | What it exposes | Confidence | Source |
| --- | --- | --- | --- |
| Headless mode | `codex app-server` speaks JSON-RPC (without the `jsonrpc` field) over stdio by default. `unix://` and `ws://` transports also exist, and WebSocket is experimental. The handshake is `initialize`, then `initialized`. The docs call app-server the path for "a deep integration inside your own product", and it powers the VS Code extension. Alternative: `codex exec --json`, a JSONL event stream for one-shot runs with no interactive approvals. `codex mcp-server` no longer exists in 0.172. | Verified | local probe; [app-server docs](https://learn.chatgpt.com/docs/app-server); `codex --help` |
| Structured events | `item/started` and `item/completed` with typed items: `AgentMessage`, `Reasoning`, `CommandExecution`, `FileChange`, `McpToolCall`, `WebSearch`, `Plan`, `ImageView`, `SubAgentActivity`, `ContextCompaction` and more. Deltas: `item/agentMessage/delta`, `item/reasoning/*Delta`, `item/commandExecution/outputDelta`, `item/plan/delta`. Also `turn/started`, `turn/completed`, `turn/plan/updated` (todo list) and `thread/tokenUsage/updated`. | High | generated schema (`codex app-server generate-json-schema`) |
| Diffs | First-class. `turn/diff/updated {threadId, turnId, diff}` is the aggregated unified diff for the turn. `item/fileChange/patchUpdated` and `FileChange` items give per-file changes. `thread/revert` exists. | High | [app-server docs](https://learn.chatgpt.com/docs/app-server), schema |
| Permission events | Server→client requests: `item/commandExecution/requestApproval` (decisions `accept`, `acceptForSession`, `decline`, `cancel`, `acceptWithExecpolicyAmendment`), `item/fileChange/requestApproval`, `item/permissions/requestApproval` (network), `mcpServer/elicitation/request` and `item/tool/requestUserInput`. These are driven by `approvalPolicy` (`untrusted`, `on-request`, `never`) and the sandbox policy. | High | [app-server docs](https://learn.chatgpt.com/docs/app-server), schema |
| Sessions list/resume | `thread/list` takes `cwd`, `searchTerm`, cursor and sort. It returned real threads with preview, model and effort. Also `thread/resume`, `thread/fork`, `thread/read`, `thread/turns/list`, `thread/items/list`, `thread/archive`, `thread/delete` and `thread/name/set`. These share the CLI's own session store. | Verified (list); High (rest) | local probe, schema |
| Model / effort switching | `model/list` returned models with `supportedReasoningEfforts` (`low`…`max`), `defaultReasoningEffort` and `inputModalities`. `turn/start` accepts `model` and `effort` per turn, so switching is free. | Verified | local probe, schema |
| Slash commands / skills enumeration | `skills/list` returned user and project skills with name, description and path. `skills/changed` notifies on edits. A skill is invoked as a `{type:"skill"}` input item. There is **no enumeration of the TUI's built-in slash commands**. Each built-in maps to a method instead (`/compact` → `thread/compact/start`, `/review` → `review/start`, `/goal` → `thread/goal/*`, `/model` → `turn/start.model`, `/apps` → `app/list`), so Harness needs a hand-written command table. | Verified (skills); High (mapping) | local probe, [app-server docs](https://learn.chatgpt.com/docs/app-server) |
| Attachments | `UserInput` kinds: `text`, `image` (url or fileId), `localImage` (path), `audio`, `localAudio`, `skill` and `mention` (files/apps). Thread-level `thread/attachment/add` also exists. Models report `inputModalities` (`text`, `image`). There is no video or PDF input kind. | High | schema, local probe |
| MCP / skills / config loading | It loads `~/.codex/config.toml` (`codexHome` is reported in the `initialize` result). `mcpServerStatus/list` returned the user's configured MCP servers with their tools. Also `config/read`, `config/mcpServer/reload`, `hooks/list` and `plugin/*`. Flags such as `--ignore-user-config` exist but aren't needed. | Verified | local probe |
| Windows caveats | Native `codex.exe` works over stdio on Windows. The `initialize` result reports `platformOs: windows`. It has a Windows sandbox with `windowsSandbox/readiness` and `windowsSandbox/setupStart` (elevated or unelevated), so Harness must run this setup flow once. There is also a `windows/worldWritableWarning` notification. The stdio transport ends the process at EOF, so Harness must keep stdin open. | Verified (stdio, EOF); High (sandbox) | local probe, [app-server docs](https://learn.chatgpt.com/docs/app-server) |
| Subscription auth | `account/read` reported `type: chatgpt` (from `codex login status`: "Logged in using ChatGPT"). The probe reported **`planType: "free"`** for this login. `account/login/start {type:"chatgpt"}` provides a browser login flow if needed. `account/rateLimits/read` and `account/usage/read` can drive a quota display. | Verified | local probe |

### Antigravity CLI (`agy` 1.6.0)

| Capability | What it exposes | Confidence | Source |
| --- | --- | --- | --- |
| Headless mode | **`agy acp`** is an Agent Client Protocol v1 server over stdio JSON-RPC, used by Zed and JetBrains. `--process-per-session` isolates sessions. Second option: `agy -p --output-format stream-json [--input-format stream-json]`, which gives `init`, `step_update` and `result` NDJSON. Stream input takes text blocks only and rejects control messages and slash commands. | Verified (ACP); High (print mode) | local probe; [ACP docs](https://antigravity.google/docs/ide/extensions/acp/), [headless docs](https://antigravity.google/docs/cli/headless.md) |
| Structured events | ACP `session/update` notifications: `agent_message_chunk`, `agent_thought_chunk`, `tool_call` and `tool_call_update` (status, kind, content), `plan`, `available_commands_update`, `usage_update` and mode or config changes. Print mode streams `step_update` with `step_type`, `tool_info {name, parameters, output, error}` and `subagent_info`. | Verified (`available_commands_update`, `usage_update`); Medium (rest, from the ACP spec) | local probe, [ACP spec](https://agentclientprotocol.com) |
| Diffs | In ACP, edit tool calls carry `diff` content (`path`, `oldText`, `newText`). We have not seen Antigravity emit it. If it is missing, use `git diff`. Print mode has no diff, only tool parameters. | Medium | ACP spec |
| Permission events | ACP `session/request_permission` (agent→client) with allow and reject options. Existing CLI permission rules still apply. Modes via `session/set_mode`: `default`, `accept-edits`, `auto`, `plan` (verified list). In print mode **there are no prompts**: actions that can't be approved are soft-denied. | Verified (modes); High (permission requests) | local probe, [ACP docs](https://antigravity.google/docs/ide/extensions/acp/), [headless docs](https://antigravity.google/docs/cli/headless.md) |
| Sessions list/resume | The `initialize` result advertises `sessionCapabilities: {list, load, resume, fork, close, additionalDirectories}`. `session/list` returned real sessions with id, cwd, title and updatedAt, **across all projects**, so filter by cwd. Resume and fork don't replay history, but `session/load` does. Conversations from the Antigravity desktop app or IDE are not listed (error `-32002`). | Verified | local probe, [ACP docs](https://antigravity.google/docs/ide/extensions/acp/) |
| Model / effort switching | `session/new` returned `models.availableModels` and `configOptions`: `model` (Gemini Helium / Gemini Hydrogen) and `thought_level` (low…xhigh). These change mid-session through the config option or set-model calls. Print mode uses `--model` and `--effort`. | Verified | local probe |
| Slash commands / skills enumeration | An `available_commands_update` arrived right after `session/new` with built-ins (`goal`, `compact`, `schedule`, `browser`, `plan`, `teamwork`, `boost`, `afk`, …) and the user's skills, each with a description. `--disable-slash-commands` exists for print mode. | Verified | local probe |
| Attachments | `promptCapabilities: {image: true, audio: true, embeddedContext: true}` (verified). The docs say images, audio, video, PDFs and workspace files can be attached. Print-mode stream input accepts text only. | Verified (caps); High (video/PDF per docs) | local probe, [ACP docs](https://antigravity.google/docs/ide/extensions/acp/) |
| MCP / skills / config loading | "The agent, its tools, sign-in, and settings come from Antigravity CLI." The user's skills showed up in the commands list. Hooks load from `.agents/hooks.json` and `~/.gemini/config/hooks.json`. `mcpCapabilities.http: true` means Harness can also pass extra HTTP MCP servers in `session/new`. | Verified (skills); High (rest) | local probe, [ACP docs](https://antigravity.google/docs/ide/extensions/acp/) |
| Windows caveats | It works over stdio on Windows (verified). Hooks run through `cmd`. `--ide-mcp-port` needs `nc` on PATH, which Windows usually lacks. PowerShell 5.1 strips quotes from inline JSON, so pass schema files instead. Logs are at `~/.gemini/antigravity-cli/log/acp-*.log`. | Verified (stdio); High (rest) | [ACP docs](https://antigravity.google/docs/ide/extensions/acp/), [headless docs](https://antigravity.google/docs/cli/headless.md) |
| Subscription auth | `agy acp` reuses the cached Google sign-in (`oauth-personal`). Without it, requests fail with `-32000 Authentication required`, and `agy acp --login` signs in. Policy: the Antigravity FAQ explicitly **permits** "wrapping it with a third-party UI (for example, via Agent Client Protocol)" and running `agy -p`. It **prohibits** using its OAuth tokens directly in third-party software, or using it as a raw model proxy. Harness via ACP is within the rules. | Verified (auth); High (policy) | local probe, [Antigravity FAQ](https://antigravity.google/docs/faq.md) |

## Recommended integration per CLI

Harness should define one internal **Agent adapter** interface: start or resume a session, send a prompt with attachments, a stream of normalized events, answer a permission request, set model or effort or mode, list sessions, and list commands. Write three adapters behind that interface. Each one runs the CLI as a long-lived child process over stdio.

| Agent | Primary | Fallback |
| --- | --- | --- |
| Claude Code | **Agent SDK (TypeScript)** with `pathToClaudeCodeExecutable` pointing at the user's `claude.exe`. Do not pass `--bare`. Use `canUseTool` for Approve/Deny. Run it in a Node sidecar, or in-process if Harness is Electron. If Harness isn't Node-based, speak the same stream-json control protocol directly (verified by hand above). | PTY (ConPTY + xterm.js) running interactive `claude --resume <id>` for terminal-only commands (`/login`, interactive pickers). |
| Codex | **`codex app-server` over stdio.** Generate typed bindings with `codex app-server generate-ts` or `generate-json-schema`. They are version-specific, so pin them or regenerate them per installed version. Set `approvalPolicy: on-request` and answer `item/*/requestApproval`. Render diffs from `turn/diff/updated`. | `codex exec --json` for one-shot runs. A PTY running `codex resume <id>` for TUI-only built-ins. |
| Antigravity | **`agy acp` over stdio** (ACP v1). Use the official ACP TypeScript SDK or plain JSON-RPC. | `agy -p --output-format stream-json` (no permission prompts, text-only input). A PTY running `agy --conversation <id>`. |

**Unifying option (not verified):** ACP could be Harness's single internal protocol. Antigravity speaks it natively, and community and Zed-maintained adapters wrap Claude Code (via the Agent SDK) and Codex (via app-server) as ACP agents. This would mean writing one client instead of three. The cost is losing Codex's richer `turn/diff`, rate-limit and thread-management surface and Claude's full control protocol, and depending on third-party adapters that may fall behind CLI releases. Worth a grilling decision. Default recommendation: native adapters for Claude and Codex, ACP for Antigravity, with Harness's internal event model loosely shaped like ACP.

## Surprises and risks

1. **Antigravity is the best-documented integration target, not the worst.** It has native ACP with session list, load and resume, model and thinking switching, permission requests, a command list including skills, and image, audio and video attachments. Its FAQ explicitly allows a third-party UI over ACP.
2. **Claude's policy grey zone.** Anthropic's SDK docs say third-party products may not offer claude.ai login. Harness drives the user's own CLI for personal use, but the user should accept this risk knowingly. `--bare` silently disables subscription auth, so never use it.
3. **Codex login on this machine reports `planType: "free"`.** Codex usage limits will be tight unless the intended paid ChatGPT account is signed in. Check `codex login` before Phase 1.
4. **Codex has no slash-command enumeration.** Built-ins are separate RPC methods, so Harness needs a curated command table for Codex. Skills are enumerable.
5. **Each Codex protocol schema is tied to its version** (0.172 includes experimental methods), and `codex mcp-server` has been removed. Harness should feature-detect on every launch: Claude `initialize.capabilities`, Codex `initialize` plus schema generation, ACP `agentCapabilities`.
6. **The `session/list` response from Antigravity spans every project**, so filter by `cwd`. Antigravity desktop-app conversations can't be resumed from the CLI.
7. **Diffs:** only Codex has a first-class aggregated diff event. For Claude, and probably Antigravity, derive diffs from edit tool inputs, or take a `git diff` snapshot per turn. A per-turn git snapshot may be the simplest uniform approach.

## Probe method (reproducible)

A small Python driver started each server, wrote NDJSON requests while keeping stdin open, and printed the replies:

- **Codex**: `codex app-server`, then `initialize`, `model/list`, `skills/list`, `thread/list`, `account/read` and `mcpServerStatus/list`.
- **Antigravity**: `agy acp`, then `initialize` (protocolVersion 1), `session/list` and `session/new`.
- **Claude Code**: `claude -p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio`, then `{"type":"control_request","request_id":"req1","request":{"subtype":"initialize"}}`.

No prompts were sent.
