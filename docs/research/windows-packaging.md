# Research: packaging, installing and updating Harness on Windows

Ticket: [How should Harness be packaged, installed and updated on Windows?](https://github.com/Techkilladis/Harness/issues/17). Map: [#1](https://github.com/Techkilladis/Harness/issues/1).
Researched 2026-12-20 against primary sources: electron-builder docs and source (`release/v26` branch and `master`), Electron and Electron Forge docs, electron-vite docs, Microsoft Learn (SmartScreen, Smart App Control, Artifact Signing, .NET single-file), node-pty and better-sqlite3 repos, Node.js docs.
Versions on npm that day: `electron` 45.8.2 (Node v24.24.0 per its `DEPS`), `electron-builder` 26.18.0 (`next` = 27.0.0-alpha.18), `electron-updater` 6.8.11 (`next` = 7.0.0-alpha.17), `electron-vite` 6.0.0, `@electron/rebuild` 4.2.1, `node-pty` 1.1.0, `better-sqlite3` 13.2.0, `@electron-forge/maker-squirrel` 8.1.2. Sidecars: scrcpy v5.1, whisper.cpp v1.9.6.

## Recommendation

**electron-builder 26 (stable line), NSIS one-click per-user installer, electron-updater from GitHub Releases of the public `Techkilladis/Harness` repo, unsigned for now. Confidence: high.**

- **Installer:** `win.target: nsis` with the defaults `oneClick: true`, `perMachine: false`. That installs to `%LOCALAPPDATA%\Programs\Harness` with no UAC prompt [1][2]. App data stays in `%APPDATA%\Harness` (already decided for project state), and `deleteAppDataOnUninstall` defaults to `false`, so Event Logs survive a reinstall [1].
- **Updates:** `electron-updater` with `publish: { provider: github, owner: Techkilladis, repo: Harness }`. The repo is public, so installed copies need **no token**. Only the release build needs `GH_TOKEN` (repo scope) [3][4]. electron-builder creates the GitHub release as a **draft** by default, and you publish it when ready [4]. Download in the background and install only on quit or on an explicit "Restart to update", so an update never interrupts a running Agent [5].
- **Signing:** skip it. For one user, SmartScreen costs one "More info → Run anyway" click the first time a browser-downloaded installer runs. Updates and local builds don't hit it (see below). Smart App Control is **Off** on this machine (registry `VerifiedAndReputablePolicyState = 0`), so unsigned binaries run. Microsoft Artifact Signing (formerly Trusted Signing, from $9.99/month) is the upgrade path. Individual developers must be in the US or Canada [9][10].
- **SQLite:** use Electron's built-in **`node:sqlite`** (`DatabaseSync`) in the Agent host. Electron 45 ships Node 24.24, where `node:sqlite` is a flag-free release candidate [13]. No native SQLite module, no rebuild. better-sqlite3 is the fallback.
- **node-pty:** not needed in Phase 1 (ADR 0002 says "no PTY in Phase 1"). When it is added, it ships N-API prebuilds. Keep `@electron/rebuild` in the pipeline anyway, as Electron recommends [11][12].
- **Sidecars:** ship them through `extraResources` into `resources\bin\…` and resolve them with `process.resourcesPath` when packaged [6]. Use a self-contained single-file .NET exe [16], the pinned scrcpy win64 zip contents [17], and the whisper.cpp `whisper-bin-x64.zip` CLI [18]. Download the whisper model on first use into `%APPDATA%\Harness\models`, not into the installer.
- **Pin electron-builder `^26`.** v27 (alpha) makes updates fail closed for unsigned apps unless you opt out. See "v27 changes" below.

## Installer options

| Option | Install | Auto-update | Verdict for Harness |
| --- | --- | --- | --- |
| **electron-builder NSIS** (default Windows target) | One-click by default. Per-user unless `perMachine: true`. Per-user root is `$LocalAppData\Programs` (or the user's `UserProgramFiles` known folder) [1][2] | electron-updater: "Windows: NSIS" is the only auto-updatable Windows target [5]. Differential downloads via `.blockmap` [5] | **Pick this.** |
| electron-builder `portable` | Single exe that self-extracts each run. Exposes `PORTABLE_EXECUTABLE_DIR` etc. [1] | Not an auto-updatable target [5] | No: every update is a manual download. |
| electron-forge + Squirrel.Windows | "no-prompt, no-hassle, no-admin". Produces `Setup.exe`, `-full.nupkg`, `RELEASES` [7] | Electron's built-in `autoUpdater` reading `RELEASES`. update.electronjs.org only for apps with a **public** GitHub repo, otherwise a static host or a server like nuts/hazel [8][19] | Workable, but electron-builder's docs say "Squirrel.Windows is not supported" by electron-updater [5]. The Squirrel.Windows repo's last commit is 2024-01-11 (GitHub API). More moving parts than NSIS. |
| MSIX / AppX (electron-builder `appx`) | Sideloading needs a package "signed with a trusted certificate" [14] | "Store only (not electron-updater)" [14] | No: forces signing and gives up electron-updater. |

electron-vite documents both electron-builder and Forge without preferring either. Its Forge example has to move Forge's output dir off `out` to avoid a clash [15].

## Auto-update details (electron-updater 6 + GitHub)

- The build writes `latest.yml` (version, sha512, size) next to the installer and uploads both. The installed app reads `app-update.yml` from its resources to find the feed [5].
- **Public repo (Harness today):** the GitHub provider reads releases anonymously. Nothing secret ships in the app. Publishing needs `GH_TOKEN`/`GITHUB_TOKEN` (personal access token with repo scope), and `GITHUB_RELEASE_TOKEN` overrides them [4]. The default `releaseType` is `draft`, so publish the draft (or set `releaseType: release`) or clients won't see it [4].
- **If the repo goes private:** electron-updater 6 supports `private: true` plus `GH_TOKEN` "on user machine", which switches it to the GitHub API. The docs warn it's "only for very special cases — not intended and not suitable for all users", with a rate limit of 5000 requests/hour, up to 3 per check [3]. The v27 docs add: never put the token in the `publish` config, because every provider option is written in plain text to `app-update.yml` in the packaged app. Set `GH_TOKEN` in the user's environment or pass it at runtime via `setFeedURL({ provider: "github", owner, repo, token })` [5]. For one user that is acceptable: a fine-grained PAT, read-only "Contents" on this one repo, stored as a User environment variable. Never bake it into the build.
- **Unsigned updates still work in v26.** `NsisUpdater.verifySignature` returns early when `app-update.yml` has no `publisherName`. electron-builder only writes one when it signs, so an unsigned build installs updates without an Authenticode check (`packages/electron-updater/src/NsisUpdater.ts`, `release/v26`). Integrity then rests on the sha512 in `latest.yml` over HTTPS from GitHub [5].
- **Install timing:** the v27 docs describe a session-end bug. The default "install on quit" can be killed by a Windows shutdown, leaving a broken install. They add `autoUpdater.autoInstallEvent = "onNextLaunch"`, and per-user NSIS is the target where the automatic next-launch install works without UAC [5]. On v26, use `autoDownload` plus a "Restart to update" action in the Tray or a menu, so an update never kills a running Agent turn.
- **Testing:** use a `dev-app-update.yml` plus `autoUpdater.forceDevUpdateConfig = true` for unpackaged runs. The docs recommend testing the installed app, "especially on Windows" [5].

### v27 changes to plan for (currently `next`, alpha)

From the v27 docs on `master` [5][20][21]:
- **Signed update manifests are required to publish.** `latest*.yml` must be signed with an Ed25519 key (`npx electron-builder create-update-key`, then `ELECTRON_BUILDER_UPDATE_SIGN_KEY`), or you opt out with `updateManifest: false`. This needs no certificate authority and is worth doing.
- **A missing `publisherName` fails the build.** `win.sign: false` / no certificate plus `app-update.yml` gives `InvalidConfigurationError` unless `win.verifyUpdateCodeSignature: false` is set.
- **Implicit publishing is removed.** Pass `--publish` or set `publish` explicitly.

So on v27, an unsigned Harness needs `win.verifyUpdateCodeSignature: false` plus an update key.

## SmartScreen, Smart App Control and signing for one user

- **SmartScreen checks files downloaded from the internet.** It "protects against malicious files from the internet". Locally built installers and network shares aren't checked [22]. Unsigned and self-signed files get the same treatment: "Windows protected your PC; User must choose 'Run anyway'" [10].
  - The first install downloaded through a browser gets that prompt once.
  - Installers built on this machine don't.
  - electron-updater downloads updates with Node's HTTP client, outside a browser, so updates shouldn't trigger it. This is an inference from how the updater downloads, not a documented guarantee. Verify it on the first real update.
- **Self-signed certificates don't help.** Microsoft's table rates them the same as "No signature" [10]. Smart App Control only accepts certificates "issued by a certificate authority (CA) within the Trusted Root Program" [23].
- **Smart App Control** (Windows 11) "will block execution of unsigned files unless the file has a positive reputation", and its checks "apply to all executable files, not just those downloaded from the Internet" [10]. In enforcement mode, unknown unsigned code is blocked [23]. **This machine reads `VerifiedAndReputablePolicyState = 0` (Off)**, so it's a non-issue here. It's the one condition that would force real signing: if Smart App Control ever reads On, unsigned Harness, its sidecars and the NSIS installer would all be blocked.
- **EV certificates no longer bypass SmartScreen** (changed in 2024). OV and EV both build reputation over time [9][24].
- **Artifact Signing (formerly Trusted Signing):**
  - From $9.99/month, no hardware token, needs a paid Azure subscription and identity validation [10][25].
  - **Individual developers must be located in the United States or Canada**. Organizations qualify in a wider list (EU, UK, Japan, etc.) [26].
  - electron-builder 26 supports it via `win.azureSignOptions` [27].
  - It's the right upgrade if Harness ever gets a second user or Smart App Control gets turned on.

## Native modules

- **Why rebuild:** Electron has a different ABI than Node, so a module built for Node fails with a `NODE_MODULE_VERSION` error. Electron recommends `@electron/rebuild`, rerun after each install and each Electron upgrade [11]. On Windows, Electron 4+ needs `win_delay_load_hook` [11].
- **electron-builder** rebuilds production native deps during packaging. electron-vite's sample config sets `npmRebuild: false` and unpacks `*.node` from ASAR [15]. electron-builder's `asar.smartUnpack` (default `true`) auto-unpacks native modules [6].
- **`node:sqlite` (recommended).** Built into Node 24 as "Stability: 1.2 – Release candidate", and no flag is needed since 22.13/23.4 [13]. Electron 45 bundles Node v24.24.0 (`DEPS`). Electron has had regressions here: "No such binding: sqlite" in 37.2.0, since fixed (electron/electron#47671). An open report covers multi-threaded read scaling (#56351), which doesn't matter for one Agent host. Nothing to rebuild, and it runs in the `utilityProcess` Agent host like any Node built-in.
- **better-sqlite3 (fallback).** Now built on `node-addon-api`, with prebuilt binaries "for major platforms" [28]. Its troubleshooting page says to use electron-rebuild for Electron, keep natives unpacked from ASAR, and avoid spaces in the project path ("node-gyp may not escape spaces") [29]. **The current checkout lives in `…\OneDrive\Desktop\VS CODE\Harness`, which has a space and sits in OneDrive**, so any source build is at risk there. Another reason to prefer `node:sqlite`, or to move the repo to a space-free, non-synced path such as `C:\dev\Harness`.
- **node-pty** (only when a PTY is needed). Uses ConPTY and needs Windows 10 1809+ and Electron 19+ [12]. Its install script uses `prebuilds/win32-x64` when present and falls back to `node-gyp rebuild` (`scripts/prebuild.js`). It's built on `node-addon-api` (N-API), so the prebuild is ABI-stable across Node and Electron. A source build needs Python, MSVC, the Windows SDK and **Spectre-mitigated libraries**, or you get MSB8040 [12].

## Sidecars: bundling and locating

- **Mechanism:** `extraResources` copies files into `resources/` outside the ASAR. Read them at runtime via `process.resourcesPath`. This is the documented place for "native binaries, CLI tools" [6]. `child_process.spawn` can't execute binaries inside an ASAR [15]. Suggested layout: `resources/bin/uia-sidecar/Harness.Uia.exe`, `resources/bin/scrcpy/*`, `resources/bin/whisper/*`. Resolve them with `app.isPackaged ? path.join(process.resourcesPath, "bin", …) : path.join(app.getAppPath(), "resources", "bin", …)`.
- **.NET UI Automation sidecar:** publish self-contained single-file (`PublishSingleFile`, `SelfContained`, `RuntimeIdentifier=win-x64`). No .NET install needed on the machine. Add `IncludeNativeLibrariesForSelfExtract=true` for one file. Native libraries then extract to `%TEMP%\.net` unless `DOTNET_BUNDLE_EXTRACT_BASE_DIR` is set [16]. Harness can set that to a folder under `%LOCALAPPDATA%\Harness`. Use `AppContext.BaseDirectory` for paths, not `Assembly.Location` [16].
- **scrcpy:** the official Windows build is a zip: `scrcpy-win64-v5.1.zip`, with SHA-256 published in `doc/windows.md` [17]. Ship the extracted folder as is (scrcpy.exe, `adb.exe`, DLLs, `scrcpy-server`), pinned per the Stage decision. Verify the SHA-256 in the fetch script.
- **whisper.cpp:** Windows CLI binaries are attached to the numbered `bNNNN` pre-releases (e.g. `b5907`: `whisper-bin-x64.zip`, `whisper-blas-bin-x64.zip`, CUDA variants). The `v1.9.6` tag release has no assets [18]. Bundle the CPU x64 build. Fetch the ggml model on first use into `%APPDATA%\Harness\models`, so the installer and every differential update stay small.
- **Updates and sidecars:** sidecars sit inside the NSIS package, so they update with the app. The block-map differential download fetches only changed blocks [5]. Pinned sidecar versions mean they rarely cost bandwidth.

## Suggested `electron-builder.yml` (v26)

```yaml
appId: dev.techkilladis.harness
productName: Harness
directories: { buildResources: build, output: dist }
files: ["out/**", "package.json"]
asarUnpack: ["**/*.node"]
extraResources:
  - { from: resources/bin, to: bin }
win:
  target: nsis
nsis:
  oneClick: true        # default
  perMachine: false     # default: %LOCALAPPDATA%\Programs\Harness, no UAC
  deleteAppDataOnUninstall: false
publish:
  provider: github
  owner: Techkilladis
  repo: Harness
  releaseType: draft
```

Release: `electron-vite build && electron-builder --win --publish always` with `GH_TOKEN` set, then publish the draft on GitHub.

## Sources

1. electron-builder NSIS docs, `release/v26`: `website/docs/nsis.md`; `NsisOptions` in `packages/app-builder-lib/src/targets/nsis/nsisOptions.ts` (oneClick default true, perMachine default false, deleteAppDataOnUninstall default false). https://www.electron.build/docs/nsis
2. electron-builder `templates/nsis/multiUser.nsh` (`release/v26`): per-user root `$LocalAppData\Programs` / `FOLDERID_UserProgramFiles`.
3. electron-builder Auto Update, `release/v26`, "Private GitHub Update Repo". https://www.electron.build/docs/features/auto-update
4. electron-builder Publish docs (GitHub provider, GH_TOKEN, `releaseType` default `draft`). https://www.electron.build/docs/publish
5. electron-builder Auto Update, `master` (v27): auto-updatable targets, Squirrel.Windows not supported, install on next launch, blockmap, private repo token handling, dev testing. `website/docs/features/auto-update.md`
6. electron-builder Application Contents (`extraResources`, `asarUnpack`, `smartUnpack`), `release/v26`: `website/docs/contents.md`
7. Electron Forge, Squirrel.Windows maker. https://www.electronforge.io/config/makers/squirrel.windows
8. Electron docs, Updating Applications (update.electronjs.org requires a public GitHub repo; Squirrel RELEASES). https://www.electronjs.org/docs/latest/tutorial/updates
9. Microsoft Learn, Current status of Windows app distribution features (EV no longer bypasses SmartScreen). https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/distribution-feature-status
10. Microsoft Learn, SmartScreen reputation for Windows app developers. https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation
11. Electron docs, Native Node Modules. https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules
12. microsoft/node-pty README and `scripts/prebuild.js`, `binding.gyp`. https://github.com/microsoft/node-pty
13. Node.js v24 docs, SQLite. https://nodejs.org/docs/latest-v24.x/api/sqlite.html
14. electron-builder AppX docs, `release/v26`: `website/docs/appx.md`
15. electron-vite, Distribution. https://electron-vite.org/guide/distribution
16. Microsoft Learn, .NET single-file deployment. https://learn.microsoft.com/en-us/dotnet/core/deploying/single-file/overview
17. Genymobile/scrcpy `doc/windows.md` and release v5.1. https://github.com/Genymobile/scrcpy/releases/tag/v5.1
18. ggml-org/whisper.cpp releases (`b5907` assets; `v1.9.6` has none). https://github.com/ggml-org/whisper.cpp/releases
19. Electron Forge, Auto Update. https://www.electronforge.io/advanced/auto-update
20. electron-builder Signed Update Manifests, `master`: `website/docs/features/signed-update-manifests.md`
21. electron-builder Windows code signing, `master` (publisherName / `verifyUpdateCodeSignature`): `website/docs/features/code-signing/code-signing-win.md`
22. Microsoft Learn, Microsoft Defender SmartScreen. https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/
23. Microsoft Learn, Smart App Control. https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/overview
24. electron-builder Windows code signing, `master`, "OV vs. EV certificates".
25. Microsoft Learn, Artifact Signing FAQ. https://learn.microsoft.com/en-us/azure/artifact-signing/faq
26. Microsoft Learn, Quickstart: Set up Artifact Signing (Prerequisites). https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart
27. electron-builder Windows code signing, `release/v26` ("Using Azure Trusted Signing", `win.azureSignOptions`).
28. WiseLibs/better-sqlite3 README. https://github.com/WiseLibs/better-sqlite3
29. WiseLibs/better-sqlite3 `docs/troubleshooting.md`.
