# Installing, detecting and signing in to each Agent CLI on Windows

Research for [#13](https://github.com/Techkilladis/Harness/issues/13) (map: [#1](https://github.com/Techkilladis/Harness/issues/1)). It feeds the "Set up your Agents" screen and the Connect flow decided in [#7](https://github.com/Techkilladis/Harness/issues/7). Companion to `docs/research/agent-cli-capabilities.md` (branch `research/agent-cli-capabilities`), which covers the runtime protocols. Researched 2026-12-20.

**Installs found on this machine (Windows 11, 10.0.26300):**

| Agent | Binary | Version | Notes |
| --- | --- | --- | --- |
| Claude Code (native) | `%USERPROFILE%\.local\bin\claude.exe` | 2.1.300 | First on PATH, so this is what `claude` runs |
| Claude Code (npm) | `%APPDATA%\npm\claude.cmd` (+ `claude.ps1`, `claude`) | 2.1.301 | Second install of the same CLI, from `@anthropic-ai/claude-code` |
| Codex CLI (standalone) | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` | 0.172.0 | |
| Codex CLI (npm) | `@openai/codex` in `npm ls -g` | 0.171.0 | Orphan: the package is registered but there is no `codex` shim in `%APPDATA%\npm`, so it never runs |
| Antigravity CLI | `%LOCALAPPDATA%\agy\bin\agy.exe` | 1.6.1 | Was 1.6.0 earlier the same day, so it auto-updated |

**Confidence key** (same as the capabilities doc):
- **Verified**: we ran a read-only command against the installed CLI on this machine and saw the result. We ran no install, login or logout, and sent no prompts.
- **High**: stated in first-party docs or in the CLI's own `--help`.
- **Medium**: implied by docs or help text, but not seen end to end.
- **Low**: inferred, or community sources only.

## Answer in one paragraph

All three vendors ship a **per-user PowerShell one-liner** (`irm <vendor>/install.ps1 | iex`) that needs no admin rights and drops a single native `.exe` under the user profile. Only Claude also offers WinGet as a first-party option, and npm still exists for Claude and Codex. After installing, **Harness must not trust the current process's PATH**. It should find the binary at its known path, or re-read the User PATH from the registry.

All three have a **non-interactive status check with a reliable exit code**:

- `claude auth status`: JSON by default, exits 0 or 1, and includes email, org and `subscriptionType`.
- `codex login status`: text only, exits 0 when signed in. For email and `planType`, use app-server `account/read`.
- `agy login --status`: text only, exits 0 or 1. It shows the email but not the plan. `agy usage --json` gives quota.

All three have a **shell sign-in command that opens the browser and returns when done**: `claude auth login`, `codex login` and `agy login`. Harness can spawn it, wait for the process to exit, then re-run the status check to confirm. Only Codex has a fully structured sign-in: app-server `account/login/start` returns an `authUrl`, and the `account/login/completed` notification signals the result. Logout is `claude auth logout`, `codex logout` or `agy logout`. None of the three can switch accounts in place, so switching means logout then login (or, for Claude, a separate `CLAUDE_CONFIG_DIR`).

## Per-Agent detail

### Claude Code (`claude`)

| Topic | Finding | Confidence | Source |
| --- | --- | --- | --- |
| Recommended install | Native installer. PowerShell: `irm https://claude.ai/install.ps1 \| iex`. CMD: `curl -fsSL https://claude.ai/install.cmd -o install.cmd && install.cmd && del install.cmd`. To pin a channel or version: `& ([scriptblock]::Create((irm https://claude.ai/install.ps1))) stable` (or `2.1.89`). The docs say it "shows no progress while it downloads". | High | [setup](https://code.claude.com/docs/en/setup) |
| Alternatives | `winget install Anthropic.ClaudeCode` (does **not** auto-update unless `CLAUDE_CODE_PACKAGE_MANAGER_AUTO_UPDATE=1`). `npm install -g @anthropic-ai/claude-code@latest` needs Node 18+. It installs the same native binary through an optional per-platform dependency, and npm 12 skips that postinstall step. An existing install can reinstall itself with `claude install [stable\|latest\|<version>] [--force]`. | High | [setup](https://code.claude.com/docs/en/setup), `claude install --help` |
| Prerequisites | Windows 10 1809+ or Server 2019+, 4 GB RAM, x64 or ARM64. Node is not needed for the native install. Git for Windows is optional: it provides Git Bash for the Bash tool, and without it Claude uses PowerShell. | High | [setup](https://code.claude.com/docs/en/setup) |
| Elevation | "You do not need to run as Administrator." | High | [setup](https://code.claude.com/docs/en/setup) |
| Location / PATH | The binary goes to `%USERPROFILE%\.local\bin\claude.exe`, and versions go under `%USERPROFILE%\.local\share\claude`. If `.local\bin` isn't on PATH, the installer reports `Native installation exists but C:\Users\you\.local\bin is not in your PATH.` under `Setup notes:`. The docs say it "prints the fix with that note but doesn't change PATH itself". The documented fix appends to the **User** PATH with `[Environment]::SetEnvironmentVariable('PATH', ..., 'User')`, then you restart the terminal. A terminal inside an editor inherits the editor's PATH. **Harness should add `.local\bin` to the User PATH itself if it's missing, and call the binary by full path in the meantime.** On this machine it is already on the User PATH. | High (docs); Low (whether newer installers now add PATH themselves; we didn't run one) | [troubleshoot-install](https://code.claude.com/docs/en/troubleshoot-install#verify-your-path) |
| Updates | Native installs auto-update in the background, and the update takes effect at the next launch. `claude update` updates now. The channel is set with `autoUpdatesChannel` (`latest` or `stable`), and auto-updates are turned off with `DISABLE_AUTOUPDATER=1`. | High | [setup](https://code.claude.com/docs/en/setup) |
| Detect + version | Official procedure: `where.exe claude` lists every hit on PATH, and `Test-Path "$env:USERPROFILE\.local\bin\claude.exe"` checks for the native install. Add `npm -g ls @anthropic-ai/claude-code` for npm and `winget list Anthropic.ClaudeCode` for WinGet. Run `<path> --version` on each, which prints `2.1.300 (Claude Code)`. `claude doctor` prints read-only install diagnostics, including the last update attempt. | High (docs); Verified (where.exe, `--version`) | [troubleshoot-install](https://code.claude.com/docs/en/troubleshoot-install#check-for-conflicting-installations), local probe |
| Multiple installs | The docs say "keep only one", recommend the native install, and remove npm with `npm uninstall -g @anthropic-ai/claude-code`. This machine has native 2.1.300 and npm 2.1.301. They differ because each updates on its own. **Harness should show both, use the native one, and offer to remove the npm copy.** | High (docs); Verified (this machine) | [troubleshoot-install](https://code.claude.com/docs/en/troubleshoot-install#check-for-conflicting-installations), local probe |
| Sign-in status | `claude auth status` prints JSON by default (`--text` gives human-readable output). It **exits 0 if logged in, 1 if not**. Verified fields on 2.1.300: `loggedIn`, `authMethod` (`none`, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper`, `third_party`), `apiProvider`, `email`, `orgId`, `orgName`, **`subscriptionType`** (`pro` here), `configDirectory` and `projectsDirectory`. From v2.1.318 it also returns `loginExpiresAt`. It sends no network prompt and uses no quota. | Verified | `claude auth status`, [cli-reference](https://code.claude.com/docs/en/cli-reference) |
| Sign-in (triggerable) | `claude auth login [--claudeai\|--console] [--email <e>] [--sso]` signs in from the shell without starting the TUI. It opens the browser and runs a localhost callback. If the browser shows a code instead, `claude auth login` "reads the pasted code from standard input", so Harness can relay a pasted code to stdin. **Completion signal:** the docs don't state the exit behaviour of `claude auth login`. The interactive flow prints `Login successful`. Recommended approach: wait for the process to exit, then run `claude auth status` and use its exit code. We did not run this, because it changes auth state. | High (command); Medium (exit/completion behaviour) | [authentication](https://code.claude.com/docs/en/authentication), [troubleshoot-install](https://code.claude.com/docs/en/troubleshoot-install#oauth-login-fails-in-wsl2-ssh-or-containers), `claude auth login --help` |
| Logout / switch | `claude auth logout` (or `/logout` in the TUI) signs out. There is no in-place switch. Either log out and log in again, or keep separate accounts in separate `CLAUDE_CONFIG_DIR` directories, each with its own login. Credentials live in `%USERPROFILE%\.claude\.credentials.json`, or under `CLAUDE_CONFIG_DIR` when that is set. | High | [authentication](https://code.claude.com/docs/en/authentication) |
| Auth precedence caveat | `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `apiKeyHelper` and `CLAUDE_CODE_OAUTH_TOKEN` all rank **above** the `/login` subscription. In `-p` mode `ANTHROPIC_API_KEY` is "always used when present". Harness should warn if one of these is set, because `authMethod` will not be `claude.ai`. Claude Code needs a Pro, Max, Ultra, Team, Enterprise or Console account; the free plan has no access. | High | [authentication](https://code.claude.com/docs/en/authentication#authentication-precedence), [setup](https://code.claude.com/docs/en/setup#authenticate) |

### Codex CLI (`codex`)

| Topic | Finding | Confidence | Source |
| --- | --- | --- | --- |
| Recommended install | Standalone installer. The repo README one-liner is `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 \| iex"`. The enterprise doc's unattended form downloads the script, then runs `powershell -ExecutionPolicy Bypass -File .\codex-install.ps1 -Release <version>`. `-Release` is the only documented parameter, and it defaults to `latest`. The public CLI page shows the Windows tab but its content didn't render for us. | High | [Windows deployment](https://learn.chatgpt.com/docs/enterprise/windows-deployment.md), [openai/codex README](https://github.com/openai/codex/) |
| Alternatives | `npm install -g @openai/codex@<version>`, which needs Node and npm. There is **no first-party WinGet package for the CLI**. The `OpenAI.Codex` ID only appears in community guides. The msstore ID `9PLM9XGG6VKS` is the desktop app, not the CLI. | High (npm); Low (winget ID) | [Windows deployment](https://learn.chatgpt.com/docs/enterprise/windows-deployment.md) |
| Prerequisites | None for the standalone install. Use npm only "if Node.js and npm are already managed". Separately, the Windows sandbox needs a one-time `codex sandbox setup` (elevated or not). The capabilities doc covers the app-server form, `windowsSandbox/setupStart`. | High | [Windows deployment](https://learn.chatgpt.com/docs/enterprise/windows-deployment.md) |
| Elevation | The docs don't say whether the installer needs elevation. It installs per-user into the user profile, and running it as SYSTEM installs for SYSTEM, not for the user, so **run it as the user, non-elevated**. | Medium | [Windows deployment](https://learn.chatgpt.com/docs/enterprise/windows-deployment.md) |
| Location / PATH | The command directory is `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`, with companion exes (`codex-exec-server.exe`, `codex-code-mode-host.exe`). The docs warn that copying only `codex.exe` is incomplete. The installer **adds the bin dir to the User PATH**, then you open a new terminal. | High (docs); Verified (layout) | [Windows deployment](https://learn.chatgpt.com/docs/enterprise/windows-deployment.md), local probe |
| Updates | `codex update` will "check for and apply a Codex CLI update when the installed release supports self-update". The docs don't describe a background auto-update for the standalone install. | High (command); Low (auto-update behaviour) | [CLI reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli) |
| Detect + version | The docs say to use `Get-Command codex` "to detect competing standalone or npm locations", then `codex --version`, which prints `codex-cli 0.172.0`. Also check `Test-Path "$env:LOCALAPPDATA\Programs\OpenAI\Codex\bin\codex.exe"` and `npm ls -g @openai/codex`. Here, npm lists `@openai/codex@0.171.0` with no shim, so it is a dead install that only shows up through `npm ls`. | High (docs); Verified (this machine) | [Windows deployment](https://learn.chatgpt.com/docs/enterprise/windows-deployment.md), local probe |
| Sign-in status (CLI) | `codex login status` prints one text line, for example `Logged in using ChatGPT`, and exits 0 when credentials are present. The docs only promise exit 0 for the signed-in case. We assume non-zero when signed out but haven't seen it. **No email, plan or JSON.** | Verified (signed-in); Medium (signed-out exit code) | `codex login status`, [CLI reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli) |
| Sign-in status (structured) | Use `codex app-server`, then `account/read`. It returns `account {type, email, planType}` and `requiresOpenaiAuth`, and `refreshToken: true` forces a token refresh. In the capabilities probe it returned `type: chatgpt, planType: free`. `account/rateLimits/read` gives quota. | Verified (capabilities probe); High (fields) | [app-server](https://learn.chatgpt.com/docs/app-server), capabilities doc |
| Sign-in (triggerable) | Shell: `codex login` opens the browser for ChatGPT OAuth, with a local callback server on **`localhost:1455`**. `codex login --device-auth` uses the device-code flow (beta, and it must be enabled in ChatGPT security settings). `--with-api-key` and `--with-access-token` read from stdin. **Structured (recommended):** app-server `account/login/start {type: "chatgpt"}` returns `{loginId, authUrl}`. Harness opens `authUrl`, and the app-server hosts the callback. Completion is the `account/login/completed {loginId, success, error}` notification, and `account/login/cancel {loginId}` aborts. There is also a `chatgptDeviceCode` login type. | High | [auth](https://learn.chatgpt.com/docs/auth), [app-server](https://learn.chatgpt.com/docs/app-server), `codex login --help` |
| Logout / switch | `codex logout` "removes saved credentials for both API key and ChatGPT authentication". In app-server the equivalent is `account/logout`, which triggers `account/updated`. To switch, log out then log in. Credentials are in `%USERPROFILE%\.codex\auth.json` (`CODEX_HOME`) or in the OS keyring, depending on `cli_auth_credentials_store` (`file`, `keyring`, `auto` or `ephemeral`). This machine has `auth.json`. | High (docs); Verified (auth.json present) | [auth](https://learn.chatgpt.com/docs/auth), local probe |
| Caveats | Port 1455 must be free for the browser flow; what happens when it's taken is undocumented. Admins can force `forced_login_method` and `forced_chatgpt_workspace_id`, and on a mismatch Codex "logs the user out and exits". The free plan reported here matters for usage limits (see the capabilities doc). | High | [auth](https://learn.chatgpt.com/docs/auth) |

### Antigravity CLI (`agy`)

| Topic | Finding | Confidence | Source |
| --- | --- | --- | --- |
| Recommended install | PowerShell: `irm https://antigravity.google/cli/install.ps1 \| iex`. CMD: `curl -fsSL https://antigravity.google/cli/install.cmd -o install.cmd && install.cmd && del install.cmd`. Installer flags: `--skip-path` (don't edit PATH) and `--skip-aliases`. To use them, download the script first (`irm ... -OutFile install.ps1`). We found no documented version-pin flag. | High | [getting started](https://antigravity.google/docs/getting-started/), [install/auth](https://antigravity.google/docs/install/) |
| Alternatives | We found no first-party WinGet or npm package for the CLI. The Antigravity IDE is a separate product and has its own `bin` on PATH. | Medium | docs searched; local PATH |
| Prerequisites | Windows 10 (64-bit) or 11. Nothing else documented. On first launch the TUI runs setup (theme, rendering mode, trust the repository), but `login`, `--status` and `acp` don't need the TUI. | High | [getting started](https://antigravity.google/docs/getting-started/) |
| Elevation | Not stated. It installs per-user under `%LOCALAPPDATA%`, so we expect no elevation. | Medium | [getting started](https://antigravity.google/docs/getting-started/) |
| Location / PATH | `%LOCALAPPDATA%\agy\bin\agy.exe`. The installer edits PATH unless you pass `--skip-path`. `agy install [--dir <d>] [--skip-path] [--skip-aliases]` re-runs only the PATH and shell setup. The troubleshooting fix adds `$env:LOCALAPPDATA\agy\bin` to the **User** PATH, then you restart the terminal. | High (docs/help); Medium (whether the Windows installer edits the User PATH in the registry or a PowerShell profile) | [troubleshooting](https://antigravity.google/docs/cli/troubleshooting), `agy help install` |
| Updates | Auto-updates in the background. Lock file: `%USERPROFILE%\.gemini\antigravity-cli\updater\update.lock`. Turn it off with `AGY_CLI_DISABLE_AUTO_UPDATE=true`. `agy update` updates now. The install dir must be user-writable. | High (docs); Verified (1.6.0 became 1.6.1 today) | [troubleshooting](https://antigravity.google/docs/cli/troubleshooting) |
| Detect + version | `where.exe agy`, `Test-Path "$env:LOCALAPPDATA\agy\bin\agy.exe"`, `agy --version`. The version output is the bare `1.6.1`, which is undocumented but observed. | Verified | local probe |
| Sign-in status | `agy login --status` "exits 0 if signed in, 1 otherwise". It prints text such as `Signed in as <email> (Google OAuth).` **No JSON and no plan.** For quota, `agy usage --json` (v1.5.22+) returns `command.data.groups[].buckets[]` with `window` (`weekly`, `5h`), `remaining_fraction` and `reset_time`. It is read-only and used no quota in our run. | Verified | `agy login --status`, `agy usage --json`, [CLI reference](https://antigravity.google/docs/cli/reference/) |
| Sign-in (triggerable) | `agy login` signs in "without starting the TUI" and opens the browser. `agy login --no-browser` prints the URL and reads a pasted authorization code (you can't combine it with `--status`). `agy acp --login` logs in "interactively, then exit[s]" (ACP terminal auth). **Completion signal:** not documented beyond the process returning. Recommended approach: wait for exit, then `agy login --status`. We did not run this. | High (commands); Medium (completion behaviour) | [install/auth](https://antigravity.google/docs/install/), `agy help login`, `agy acp --help` |
| Logout / switch | `agy logout` (or `/logout`) clears credentials from the keyring. The docs' account switch is `/logout`, then sign in again. Credentials live in **Windows Credential Manager**, not a file. Alternatives: a Gemini API key (needs `"modelProvider": "gemini"` in `~/.gemini/antigravity-cli/settings.json` as well as `GEMINI_API_KEY`), or ADC (`AGY_ADC_AUTH=true`). `/logout` has no effect on those. | High | [install/auth](https://antigravity.google/docs/install/), [troubleshooting](https://antigravity.google/docs/cli/troubleshooting) |
| Caveats | Supported accounts: personal Google on the Free, Pro or Ultra plan, and Workspace or Cloud business accounts. Headless runs with no sign-in fail with `authentication required` instead of hanging, and the auth prompts go to stderr. The Codex account and the Antigravity account on this machine are different Google/OpenAI identities, so Harness should show the account per Agent and not assume one user identity. | High (docs); Verified (identities) | [headless](https://antigravity.google/docs/cli/headless.md), local probe |

## Command cheat-sheet for Harness

| Step | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Install (PowerShell, per-user, no admin) | `irm https://claude.ai/install.ps1 \| iex` | `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 \| iex"` | `irm https://antigravity.google/cli/install.ps1 \| iex` |
| Known binary path | `%USERPROFILE%\.local\bin\claude.exe` | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` | `%LOCALAPPDATA%\agy\bin\agy.exe` |
| Installer adds User PATH? | **No** (only prints a note) | Yes | Yes (unless `--skip-path`) |
| Find all installs | `where.exe claude` + `npm ls -g @anthropic-ai/claude-code` + `winget list Anthropic.ClaudeCode` | `where.exe codex` + `npm ls -g @openai/codex` | `where.exe agy` |
| Version | `claude --version` → `2.1.300 (Claude Code)` | `codex --version` → `codex-cli 0.172.0` | `agy --version` → `1.6.1` |
| Status (exit 0 = signed in) | `claude auth status` (JSON: email, org, `subscriptionType`) | `codex login status` (text); `app-server account/read` for email and `planType` | `agy login --status` (text with email); `agy usage --json` for quota |
| Sign in | `claude auth login` | `codex login`, or app-server `account/login/start` → `account/login/completed` | `agy login` (or `agy acp --login`) |
| Headless or paste-code fallback | code pasted on stdin of `claude auth login` | `codex login --device-auth` | `agy login --no-browser` |
| Log out | `claude auth logout` | `codex logout` | `agy logout` |
| Self-update | automatic; `claude update` | `codex update` | automatic; `agy update` |

## Recommendations

1. **Detect, don't assume.** On every launch, look for each binary at its known path first, then `where.exe`, then `npm ls -g`. Record every hit and its version. Prefer the vendor's native or standalone path. Show duplicates, such as the npm Claude and orphan npm Codex on this machine, with a "remove" suggestion instead of silently picking one.
2. **Install as the user, non-elevated, by running the vendor's PowerShell one-liner** in a hidden PowerShell child process. Then call the binary by **absolute path**, because Harness's own PATH is stale until it restarts. For Claude, also add `%USERPROFILE%\.local\bin` to the User PATH if it's missing, because the installer won't. None of the one-liners shows progress, so show an indeterminate spinner and capture stdout and stderr for errors.
3. **Status:** run the status command for each Agent and use its exit code as the main signal. Parse Claude's JSON for account and plan. For Codex, get account and plan from `account/read` on the app-server connection Harness already keeps open. For Antigravity, regex the email from `--status` text and get quota from `agy usage --json`.
4. **Sign in:** for Codex use the app-server login RPC, which is fully structured. For Claude and Antigravity, spawn `claude auth login` or `agy login` without a TTY, let them open the browser, wait for exit (with a timeout and a Cancel button that kills the process), then re-check status. Offer a "paste code" box as a fallback that writes to the child's stdin. **We have not tested this flow**, so prototype it before relying on it. It is the main open risk in this ticket.
5. **Warn on overriding credentials.** Claude's `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` and Antigravity's `GEMINI_API_KEY` with `modelProvider` all silently replace the subscription login.

## Open questions and uncertainty

- Exit codes and stdout of `claude auth login`, `codex login` and `agy login` when the browser flow succeeds, fails or is abandoned. None of the docs state them, and we couldn't run them without changing auth state.
- `codex login status` exit code when signed out. The docs only promise 0 for signed in.
- Whether the Claude native installer on Windows really never writes PATH. The docs say it doesn't, but this machine has `.local\bin` on the User PATH, possibly from a manual fix or an older installer.
- Whether the Codex standalone install auto-updates. Codex has no Windows WinGet package for the CLI.
- How the Antigravity Windows installer persists PATH (registry User PATH or PowerShell profile).

## Probe method (reproducible, all read-only)

```
where.exe claude codex agy
<each binary> --version
claude auth --help; claude auth status; claude auth status --text; claude auth login --help; claude install --help
codex login --help; codex login status; codex logout --help
agy --help; agy help login|logout|install|usage; agy login --status; agy usage --json; agy acp --help
npm ls -g --depth 0; Get-Command claude -All; [Environment]::GetEnvironmentVariable('PATH','User')
```

We did not run any install, login, logout or prompt. We left out emails and org IDs from the outputs above.
