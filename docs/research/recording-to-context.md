# Research: turning a Recording or Snapshot into Agent context

Ticket: [#5](https://github.com/Techkilladis/Harness/issues/5) · Map: [#1](https://github.com/Techkilladis/Harness/issues/1) · Researched 2026-12-20

**Question.** Agents accept images but mostly not video. How should a **Recording** (Stage video + optional voice) become context an **Agent** can use, and what is the simplest way to hand over a **Snapshot**?

## TL;DR

1. **Never send raw video to Claude Code or Codex.** Neither accepts video. Turn the Recording into a **Context Pack**: a folder with a few keyframes (PNG), a voice transcript with timestamps, an input-event timeline, and one `context.md` that interleaves all three on one clock.
2. **Keyframes = event-anchored + scene-change, capped.** Take a frame just before and just after every click or keypress, plus frames where ffmpeg's scene score jumps, plus first and last. Remove near-duplicates and cap at about 12 frames (hard max 20). A fixed interval wastes frames on idle screens and misses quick flashes.
3. **Speech-to-text: whisper.cpp, bundled.** It ships as a native binary (no Python), runs on CPU, uses Vulkan or CUDA for GPU, and has built-in VAD and timestamped JSON output. faster-whisper is just as fast but needs Python plus CUDA/cuDNN DLLs on Windows. Windows' built-in dictation grammar runs online, so it is ruled out.
4. **Delivery per Agent:**
   - **Claude Code:** inline `image` blocks through `--input-format stream-json`, with the `context.md` text in the same message.
   - **Codex:** `-i a.png,b.png` (exec/interactive) or `localImage` items in app-server `turn/start`.
   - **Antigravity:** the only one that takes video (MP4/MOV/WebM/AVI), but only by clipboard paste in the interactive TUI. Its headless stream-json input accepts **text blocks only**, so Harness passes file **paths**.
   - All three also understand a plain file path in the prompt, which is the universal fallback.
5. **Snapshot:** save it as PNG under the project's Harness folder. Send it the same way as a keyframe: an inline block for Claude, `-i`/`localImage` for Codex, a path for Antigravity. It is a one-frame Context Pack.
6. **Budget:** downscale frames to a **1280 px long edge**. That is about 1.2k tokens per frame on Claude and about 1.1k on GPT-5.x. A default pack (12 frames plus about 1k tokens of text) costs **about 15k tokens**. Images stay in the conversation and are re-sent every turn, so a smaller pack also helps later turns.

---

## 1. What each Agent accepts

| | Claude Code | Codex CLI | Antigravity CLI (`agy`) |
|---|---|---|---|
| Images | Yes: PNG, JPEG, GIF (first frame), WebP | Yes | Yes: PNG, JPEG, GIF, WebP, BMP, TIFF, SVG |
| Video | **No** | **No** (not documented) | **Yes**: MP4, MOV, WebM, AVI (interactive paste) |
| Attach in a programmatic session | stream-json user message with `image` content blocks (base64) | `codex exec -i a.png,b.png` (repeatable); app-server `turn/start` input `{ "type": "localImage", "path": ... }` | Headless `--input-format stream-json` takes **text blocks only**; other block types end the session with an error |
| Path in prompt text | Works: the Read tool returns PNG/JPEG/GIF/WebP "as visual content", resized to fit model limits | Works: the agent has an image viewer tool (the app-server emits `imageView {id, path}` items) | `@path` gives the agent "its full path. The agent reads it when it needs to." Mentioning a path doesn't paste its contents. |
| Per-image hard limits | API: 8000×8000 px, 10 MB; 600 images/request (100 on 200k-context models); **>20 images in one request → each image must be ≤ 3000 px per side** | API: up to 30,000 patches/image | App: inline images up to 20 MB, larger ones referenced by path |

Sources: [Claude vision](https://platform.claude.com/docs/en/build-with-claude/vision), [Claude Code tools reference (Read)](https://code.claude.com/docs/en/tools-reference), [Agent SDK streaming input with images](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode), [Claude Code headless](https://code.claude.com/docs/en/headless), [Codex CLI reference](https://learn.chatgpt.com/docs/developer-commands?surface=cli), [Codex app-server](https://learn.chatgpt.com/docs/app-server), [Antigravity CLI prompting](https://www.antigravity.google/docs/cli/prompting), [Antigravity headless](https://www.antigravity.google/docs/cli/headless), [Antigravity mentions](https://www.antigravity.google/docs/at-mentions).

**Notes.**
- **Claude Code:** the docs show image blocks through the Agent SDK's streaming input. The CLI's `--input-format stream-json` accepts the same `SDKUserMessage` shape, so Harness can write `{"type":"user","message":{"role":"user","content":[{type:"text"...},{type:"image",source:{type:"base64",...}}]}}` lines to stdin.
- **Antigravity, unverified:** whether headless `agy` actually *looks at* an image or video named by path depends on it having a media-reading tool, and the docs don't say. There are also forum reports of image-read bugs on Windows ([agy-cli 1.1.10 image read bug](https://discuss.ai.google.dev/t/agy-cli-v-1-1-10-image-read-bug/177376)). **This needs a 15-minute prototype before the Phase 3 slice is written.**
- **Antigravity, video path:** Gemini models sample video at 1 fps and charge about 100 tokens/s at low media resolution plus 32 tokens/s for audio ([Gemini video understanding](https://aistudio.google.com/docs/video-understanding)). So if Antigravity reads the MP4 itself, the raw Recording is a cheap and complete input. The Context Pack's `context.md` should still go along, because it carries the click timeline that the video can't show.

## 2. Keyframe extraction

| Strategy | How | Pros | Cons |
|---|---|---|---|
| Fixed interval | `-vf fps=1/2` | Simple, predictable count | Spends frames on idle screens; misses short flashes (toasts, error banners); count grows with length |
| Scene change | `select='gt(scene,T)'` (scene score 0–1), or the `scdet` filter; log times with `showinfo` (`pts_time`) | Captures visual changes | UI changes are small in pixel terms, so film thresholds (0.3–0.4) miss them and T needs to be about 0.05–0.15; cursor movement and spinners add noise |
| Duplicate drop | `mpdecimate` (drops frames that barely differ from the previous one) | Cheap pre-pass before scene detection | Doesn't pick frames by itself |
| **Event-anchored** | Frame at `t_click − 100 ms` and `t_click + 500 ms` (also after Enter, scroll stops, navigation) | Lines up exactly with what the user did; the "before → after" pairs are the bug | Needs an event log (§4) |
| Speech-anchored | Frame at the start of each transcript segment ("see, this button…") | Ties the voice explanation to the pixels | Needs a transcript |

Docs: [ffmpeg filters](https://ffmpeg.org/ffmpeg-filters.html), sections [select](https://ffmpeg.org/ffmpeg-filters.html#select_002c-aselect), [scdet](https://ffmpeg.org/ffmpeg-filters.html#scdet-1), [mpdecimate](https://ffmpeg.org/ffmpeg-filters.html#mpdecimate), [showinfo](https://ffmpeg.org/ffmpeg-filters.html#showinfo), [tile](https://ffmpeg.org/ffmpeg-filters.html#tile-1).

**Recommendation: union, then prune.**
1. Gather candidates: first frame, last frame, event-anchored frames, speech-anchored frames, and scene-change frames (`mpdecimate,select='gt(scene,0.1)',showinfo`).
2. Merge candidates within 300 ms of each other. Drop any whose perceptual hash is near-identical to a kept frame.
3. If more than the cap (default 12) remain, rank them: event-anchored first, then speech-anchored, then scene score. Always keep the first and last frame.
4. Grab exact frames with `ffmpeg -ss <t> -i rec.mp4 -frames:v 1 -vf scale=1280:-2 fNN_<mmss.ms>.png`.

**Contact sheet (optional).** `tile=3x3` plus a `drawtext` timestamp per cell gives one overview image of up to 9 frames for about 4.8k tokens at Claude's high-res tier. Each cell is only about 850 px wide, so small UI text becomes unreadable. Use it as an *index image* in addition to the individual frames, not instead of them. It is mainly useful for Antigravity or when the frame cap is hit.

## 3. Local speech-to-text on Windows

| Option | Ship cost | Speed (13 min of audio, from the faster-whisper README) | Timestamps | Verdict |
|---|---|---|---|---|
| **whisper.cpp** | Native exe/DLL. Builds with MSVC/MinGW. GPU through **Vulkan** (any vendor) or CUDA. Models from 75 MiB (tiny) to 2.9 GiB (large) | CPU, small model, 8 threads: **2m05s**. GPU large-v2 with Flash Attention: 1m05s | Segment JSON. Word-level is "experimental" (`-ml 1`) | **Recommended.** No Python, works on any GPU, built-in `--vad` (Silero) |
| faster-whisper (CTranslate2) | Needs a Python runtime. On Windows, GPU needs cuBLAS 12 + cuDNN 9 DLLs (pip install is Linux-only; use Purfview's standalone bundle) | CPU small int8: 1m42s (51s batched). GPU large-v2 int8 batched: 16s | `word_timestamps=True` (reliable). `vad_filter=True` (Silero) | Good fallback if Harness ever bundles Python |
| Windows `Windows.Media.SpeechRecognition` | Built in | – | – | **Rejected.** The dictation grammar is an online service and needs "Online speech recognition" turned on. Only custom-grammar recognition runs on the device |

Sources: [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [faster-whisper benchmarks](https://github.com/SYSTRAN/faster-whisper), [UWP speech recognition](https://learn.microsoft.com/en-us/windows/apps/design/input/speech-recognition), [Windows.Media.SpeechRecognition](https://learn.microsoft.com/uwp/api/windows.media.speechrecognition).

**Practical sizing.** Bug Recordings are short, usually under 2 minutes. At the README's CPU rate (13 min in about 2 min, so about 6× real time), a 1-minute clip with `base.en` or `small` transcribes in roughly 10 s or less on CPU, and much faster with Vulkan.
- **Defaults:** `small.en` (or `small` for multilingual) with `--vad`, and segment-level timestamps. Segment timestamps are enough because frames are matched to utterances, not words.
- **Packaging:** ship one model and download others on demand.

## 4. Capturing an input-event timeline

Record a JSONL log on the same clock as the video (`t_ms` from recording start). Each line looks like `{t_ms, kind: click|key|scroll|nav, x, y, button, target?}`.

- **Web Stage:**
  - **Source:** inject a listener through the web view (for example, WebView2 script injection or the DevTools Protocol).
  - **What to record:** a CSS selector, role and text for each click target, which is far more useful to an Agent than raw coordinates. Also record navigations and console errors.
- **Native Windows / Android emulator Stage:**
  - **Source:** global `WH_MOUSE_LL` / `WH_KEYBOARD_LL` hooks via `SetWindowsHookEx`. These are global-only, and notifications are delivered on the installing thread, which must pump messages.
  - **What to record:** clicks that fall inside the Stage rectangle, converted to Stage coordinates. Optionally add the UI Automation element under the point (name, control type).
  - **Avoid:** journaling hooks, which are unsupported starting in Windows 11.
- **Privacy:** don't log printable keystrokes. Log only special keys (Enter, Esc, Tab, shortcuts), and say "typed 12 chars" for text runs. This keeps passwords out of Agent context.

Source: [SetWindowsHookExW](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowshookexw).

**Draw it on the frames too.** Burn a small ring at the click point into each event-anchored frame. Models are better at "what is at the red ring" than at mapping coordinates onto pixels.

## 5. The Context Pack (packaging)

```
<project>/.harness/recordings/2026-12-20T14-03-11/
  recording.mp4          # original (kept for Antigravity / replay)
  events.jsonl           # §4
  transcript.json        # whisper.cpp output
  frames/f01_00m00.0s.png … f12_00m41.3s.png   # 1280 px long edge, click rings burned in
  contact-sheet.png      # optional index image
  context.md             # the one thing every Agent gets
```

`context.md` is a single merged timeline:

```markdown
# Recording 2026-12-20 14:03 — Stage: http://localhost:5173 (1280×800), 41 s
Frames are in ./frames; times are mm:ss.s from start.

| t | you said | you did | frame |
|---|---|---|---|
| 00:00.0 | | | f01 (start) |
| 00:03.2 | "so I open settings" | click `button#settings` "Settings" | f02 before · f03 after |
| 00:07.9 | | typed 12 chars in `input[name=email]`, Enter | f04 |
| 00:08.4 | "and it just goes blank" | | f05 (scene change 0.42) |
| … | | console: `TypeError: cannot read 'id' of undefined (App.tsx:88)` | |
```

The markdown is text, so it's cheap (about 200 tokens per minute of speech, plus the table). It also survives being pasted into any of the three CLIs, and it tells the Agent which frames matter. This means the Agent can be handed only `context.md` plus the frames that pass the budget, and open more from `./frames` itself.

## 6. Delivery per Agent

| Agent | Recording | Snapshot |
|---|---|---|
| Claude Code (stream-json) | One user message: `context.md` text block, then ≤ 12 `image` blocks (base64 PNG), each preceded by a short text label `f03 @ 00:03.7`. Mention the folder path so Claude can Read extra frames. | One `image` block + text with its path |
| Codex (exec / app-server) | `context.md` as prompt text + `-i f01.png,…` or `localImage` items | `-i snap.png` / one `localImage` |
| Antigravity (headless) | Text prompt: `context.md` contents + `@…/recording.mp4` + `@…/frames/`. Prefer the video because Gemini handles it natively. **Verify** that headless agy actually views it (§1) | Text prompt with `@…/snap.png` |
| Fallback (any) | Paths in prompt text only | Path in prompt text |

**Design note.** Build one internal `ContextPack → AgentMessage` adapter per Agent. That keeps the pack format fixed while delivery changes as the CLIs change, and they change fast: Antigravity's input formats have been changing between releases.

## 7. Budgets

Token formulas (from the vendors' docs):
- **Claude:** `⌈w/28⌉×⌈h/28⌉` visual tokens. Long edge is capped at 1,568 px (1,568 tokens) on standard models, or 2,576 px (4,784 tokens) on Claude 4.7+ high-res.
- **GPT-5.x:** `⌈w/32⌉×⌈h/32⌉` patches × 1.2 multiplier. `high` detail is capped at 2048 px and 2,500 patches.
- **Gemini video:** about 100 tokens/s (low res) + 32 tokens/s audio.

| Item | Claude | GPT-5.x (Codex) | Gemini (Antigravity) |
|---|---|---|---|
| 1920×1080 frame, unscaled | 1,560 (std) / 2,691 (hi-res) | ~2,500 patches cap | – |
| **1280×720 frame (recommended)** | 46×26 = **1,196** | 40×23 = 920 → **~1,104** | – |
| 12 frames | ~14.4k | ~13.2k | – |
| 3×3 contact sheet @ 2576 px | ~4.8k (hi-res tier) | ~3k (downscaled to 2048) | – |
| 60 s video, native | n/a | n/a | ~6k video + ~1.9k audio |
| `context.md` for a 60 s clip | ~0.5–1.5k | same | same |

Sources: [Claude vision: resolution and token cost](https://platform.claude.com/docs/en/build-with-claude/vision), [OpenAI images & vision](https://developers.openai.com/api/docs/guides/images-vision), [Gemini video understanding](https://aistudio.google.com/docs/video-understanding).

**Defaults to put in the spec:**
- **Frames:** 1280 px long edge, PNG; JPEG q85 if a frame is over 1 MB.
- **Frame cap:** 12 by default, 20 maximum. Staying at 20 or fewer images keeps Claude's per-request "many images" rule (each image ≤ 3000 px per side) from applying.
- **Total:** keep the pack under about 20k tokens. Harness drives the CLIs on subscriptions, so the budget is about **context-window space and rate limits, not money**. Images re-sent on every later turn are the real cost.
- **Recording length:** warn above 3 minutes and suggest trimming. Keyframe quality falls off with length; the cap doesn't grow with it.

## 8. Recommended pipeline (Phase 3)

1. **Record:**
   - Stage region to MP4 (H.264, 15–30 fps).
   - Mic to WAV 16 kHz mono, which is whisper's native input.
   - Events to JSONL. Also record console/network errors when the Stage is web.
2. **On stop, run in parallel:**
   - whisper.cpp (`small.en`, `--vad`) to `transcript.json`.
   - ffmpeg scene pass (`mpdecimate,select='gt(scene,0.1)',showinfo`) to collect candidate timestamps.
3. **Select frames:** event + speech + scene + first/last candidates → merge (300 ms) → pHash dedupe → cap 12 → extract at 1280 px → burn click rings.
4. **Write `context.md`** (the merged timeline). Optionally make the contact sheet.
5. **Show the pack in the Agent Panel composer** as a chip, so the user can remove frames or edit the transcript before sending.
6. **Send** through the per-Agent adapter (§6).

A 60 s clip takes a few seconds to process on CPU. No network or API keys are needed.

## Open questions / to prototype

- Does headless `agy` view an image or video passed as an `@path` or plain path? If not, Antigravity may need interactive-mode paste emulation, or frames only.
- Does Claude Code's `--input-format stream-json` CLI path (not the SDK) accept base64 `image` blocks unchanged on the current version? The SDK docs show it, so one smoke test will settle it.
- Does the `scene` threshold of 0.1 suit typical web UIs, or does it pick up too much cursor and spinner noise? Tune it on a few real Recordings.
