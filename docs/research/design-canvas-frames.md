# Research: what can produce the frames for a Figma-like design canvas that Agents edit

Ticket: "What can produce the frames for a Figma-like design canvas that Agents edit?" (part of the map). Date: 2026-12-20.

**Question.** Phase 4 puts Agent-made design frames on a pan/zoom canvas in the Stage, and you annotate them like a Target App. Which source of frames fits best? The options are: Agents write HTML/JSX frames that Harness renders; an existing design file format; Pencil (pen.dev, `.pen` files via its MCP server); Paper (paper.design, via its MCP server). For each option this note covers how Claude Code, Codex and Antigravity create and edit frames, how frames render inside Electron, whether elements can be hit-tested for element-level Annotations, how a frame maps back to source code, and licensing and availability on Windows.

**Short answer.**

- **Recommended: frames are real HTML/JSX files in the project, and Harness renders each one in a sandboxed iframe on its own pan/zoom canvas.** All three Agents can already write files, so no MCP server, extra app or extra subscription is needed. Element hit-testing is plain DOM (`elementFromPoint`), the same as the web Stage in Phase 2. The frame *is* source code, so there's nothing to map back. Ported to the real app, it becomes an ordinary implementation task.
- **Pencil and Paper are good design tools, but poor frame sources *inside* Harness.** Each needs its own desktop app (or IDE extension) running with a file open. Each has its own subscription limits. Neither documents a way to embed its canvas in a third-party app. Harness would only see screenshots plus node data over MCP. Keep them as optional **inputs**: an Agent with their MCP connected can read a design and write HTML frames from it.
- **Existing design file formats** (Figma `.fig`, Penpot, `.pen`) either aren't open, or need their editor running to render. None gives Harness a renderer it can own.
- **Canvas layer:** build it in-house with a CSS-transform pan/zoom container (or React Flow, MIT). **Avoid tldraw.** Its SDK needs a licence key in production, and the free hobby licence is discretionary and adds a watermark.

---

## 1. Option A: Agents write HTML/JSX frames, and Harness renders them (recommended)

| Question | Finding |
| --- | --- |
| How Agents create and edit frames | The Agent writes ordinary files, for example `design/<board>/<frame>.html`, or `.tsx` rendered by the project's own toolchain. Claude Code, Codex and Antigravity all edit files natively. That's their core capability, and it's what the "Agent-adapter" research already relies on. No MCP is needed. A small project skill, or a line in `AGENTS.md`, can describe the frame convention (one file per frame, fixed width, design tokens from `DESIGN.md`). |
| Rendering inside Electron | Each frame goes in an `<iframe>` (`srcdoc`, a custom protocol, or the project's dev-server URL) placed as a node on a pan/zoom canvas in the Stage renderer. Electron recommends `iframe` or `WebContentsView` and says *"We do not recommend you to use WebViews"* [Electron web-embeds]. Iframes live in the DOM, so they scale and pan with a CSS transform, which a `WebContentsView` cannot do (the main process positions it outside the DOM [Electron web-embeds]). Use the `sandbox` attribute to limit what frame code can do [Electron web-embeds]. Plain `.html` frames need no build. `.tsx` frames need the project's Vite or Next dev server, or a small Harness-side esbuild step. |
| Element-level hit-testing | Yes, exactly as on the web Stage. In annotate mode, freeze, map the canvas point through the zoom transform into the frame's coordinates, and call `document.elementFromPoint` inside a same-origin frame. That yields a DOM element, its selector, text and bounds, and a crop for the Snapshot. This is the same freeze → hit-test → Annotation pattern the Stage research settled on for every platform. |
| Mapping back to source | Trivial. The frame file *is* the source, so an Annotation carries the frame path plus a selector, or a stable `data-id` the convention asks Agents to add. For JSX frames, a dev-only Babel/SWC transform can stamp `data-source="file:line"`, or React DevTools component stacks can provide it (see the note on `_debugSource` removal in the Android/native research). "Implement this frame" means the Agent ports the markup into the real Target App. That's a normal code task, and nothing has to round-trip. |
| Licensing / Windows | No third-party dependency beyond Electron/Chromium. Works on Windows. Costs nothing beyond the user's existing Agent subscriptions. |
| Weak spots | It isn't a vector editor: you can't drag a rectangle to resize it. Edits go through Agents, which matches the product (*Annotations → Agent*). Many live iframes cost memory. Mitigate by rendering off-screen frames as cached Snapshots and keeping only visible or nearby frames live. |

## 2. Option B: an existing design file format

| Format | Finding |
| --- | --- |
| Figma `.fig` | Proprietary binary format with no public spec. Agents can't author it directly, and rendering it needs Figma. Rejected. |
| Penpot | Open source, MPL-2.0. Its official MCP server works by having the LLM *"write and execute arbitrary code snippets within the Penpot Plugin environment"*. The server talks Streamable HTTP on `localhost:4401/mcp` to the Agent, and WebSocket on 4402 to a plugin. It **requires a Penpot file open in a browser with the MCP plugin UI kept open** [penpot-mcp README]. The standalone repo has been archived and moved into the main Penpot repo under `mcp` [penpot-mcp README]. Rendering inside Harness would mean embedding the whole Penpot web app, either self-hosted or design.penpot.app. Too heavy for a frame source. |
| `.pen` (Pencil) | Documented as JSON: *"a JSON structure, that describes an object tree, not unlike HTML or SVG"*, with an authoritative TypeScript schema, `version` `"2.28"`, and globally unique node `id`s [pen.dev .pen format]. But: *"we reserve the right to introduce breaking changes in the .pen format"* [same], and Pencil's own MCP server instructions say *".pen files are encrypted: access them only via the MCP tools"* (seen in this session's MCP server instructions). **These two first-party statements conflict.** Either way, Harness can't safely parse and render `.pen` itself. See §3. |

## 3. Option C: Pencil (pen.dev) via its MCP server

| Question | Finding |
| --- | --- |
| How Agents create and edit frames | Through the MCP server. The external client talks stdio to it, and *"The server connects to the running pen.dev app through a local Unix socket on macOS/Linux or a named pipe on Windows."* Prerequisite: *"Install the pen.dev desktop app or IDE extension"*, and keep *"pen.dev is running and a .pen document is open"* [pen.dev AI integration]. Docs name Claude Code, ChatGPT and Codex as clients. Antigravity isn't named, but there's an Antigravity IDE extension [pen.dev downloads], and any stdio MCP client should work. In this session the server's tool surface is small: `execute`, `get_style`, `comments`, `get_app_state`, `save`, `read_skill`. |
| Rendering inside Electron | No embedding SDK is documented. Harness could show screenshots. The headless CLI (`npm i -g @pen.dev/cli`, Node ≥ 22.19) *"runs the same editor engine as the desktop app … fully headless"* and exports PNG/JPEG/WEBP/PDF/SVG and HTML. But *"The CLI requires authentication for agent operations, exports, interactive mode, and workspace access"* [pen.dev CLI]. The live canvas stays in Pencil's own window. |
| Element-level hit-testing | Not natively. Harness would need node bounds from MCP calls, which go to a Pencil app it doesn't control, or an HTML export rendered in an iframe (which is Option A with extra steps). |
| Mapping back to source | None persistent: *"A request to recreate a component does not establish a continuously synchronized link"*. An Agent implements a selected frame on request, or you use a static HTML + Tailwind/CSS export [pen.dev design-to-code]. |
| Licensing / Windows | Desktop app on Windows x64 (ARM64 "coming soon"), plus extensions for VS Code, Cursor, Antigravity, Windsurf and Open VSX [pen.dev downloads]. Proprietary, with no licence stated in the docs. Pricing: Free $0 (5 agent-design days a month, 1 parallel agent), Pro $16 and Ultra $48 per user per month; MCP tool calls unlimited on agent days [pen.dev pricing]. |

## 4. Option D: Paper (paper.design) via its MCP server

| Question | Finding |
| --- | --- |
| How Agents create and edit frames | *"The MCP server runs locally in the background of Paper Desktop"*. Agents connect with `paper mcp` over stdio (the CLI installs with Desktop), or the older Streamable HTTP endpoint `127.0.0.1:29979/mcp` while a file is open. A remote server at `mcp.paper.design` is in early access. Supported clients: Claude Code, Codex CLI, **Antigravity**, Cursor, VS Code and others [Paper MCP docs]. In this session the tool surface is rich and HTML/JSX-native: `write_html`, `write_jsx`, `get_jsx`, `export_jsx`, `get_screenshot`, `get_node_info`, `get_computed_styles`, `find_nodes`, and comment-thread tools. (The server failed to connect during this research, so behaviour is unverified; only the tool names were observed.) |
| Rendering inside Electron | No embedding API is documented [Paper docs index]. Paper has a browser app and a Desktop app, but Harness can't host its canvas as a component. Harness would get `get_screenshot` images or `export_jsx` output, and rendering that is Option A again. |
| Element-level hit-testing | Only indirectly: node ids and bounds via MCP (`get_node_info`) mapped onto a screenshot. |
| Mapping back to source | One-shot export: copy as Tailwind or React CSS [Paper support], `export_jsx` over MCP, *"turn a selected frame into code"* [Paper MCP docs]. There's no persistent link to the project's files. |
| Licensing / Windows | *"install Paper for macOS, Windows, or Linux"* [Paper downloads]. Proprietary. Free: 100 MCP tool calls per **week**. Pro: $16/editor/month (yearly), 1M calls/week [Paper pricing]. The free tier is too small for Agent-driven design sessions, so Paper means another subscription. |

## 5. The canvas layer itself

| Library | Licence / fit |
| --- | --- |
| Hand-rolled CSS transform | One container with `transform: translate() scale()`, wheel and pinch handlers, and absolutely positioned frame nodes. No dependency. Enough for "frames on a board". |
| React Flow (xyflow) | MIT: *"React Flow, Svelte Flow and Vue Flow are MIT licensed"*. Removing the attribution link is a support request, not a legal requirement [xyflow README]. A reasonable choice if minimap, selection and snapping are wanted for free. |
| tldraw SDK | *"will work in production only when provided with a valid and active license key"*. Default terms permit *"use only in development"*. The hobby licence is free, non-commercial and **discretionary**, and requires the "made with tldraw" watermark. Commercial is sales-quoted [tldraw licence]. Avoid: a personal tool shouldn't depend on a discretionary key. |
| Excalidraw | MIT whiteboard (not verified against primary docs here). It's a sketch tool and doesn't host live HTML frames well, so it's a poor fit. |

## 6. Recommendation

1. **Frame = a file in the project** (HTML first; TSX via the project's dev server when the Target App is React). Agents create and edit frames with their native file tools. A small convention (folder, frame width, `data-id`s, tokens) lives in a project skill or `AGENTS.md`.
2. **Canvas = Harness's own pan/zoom board in the Stage**, with frames as sandboxed same-origin iframes. Off-screen frames are cached as Snapshots. Hand-rolled or React Flow (MIT). Not tldraw.
3. **Annotations reuse the web Stage pipeline**: freeze → `elementFromPoint` inside the frame → element Annotation with frame path + selector/`data-id` + crop. Region and point fallbacks come for free.
4. **Pencil and Paper stay optional, Agent-side inputs.** If you connect their MCP to an Agent, it can read a Pencil/Paper design and write it out as HTML frames. Harness doesn't integrate either tool and doesn't depend on either subscription.

## Sources

- [Electron web-embeds]: https://www.electronjs.org/docs/latest/tutorial/web-embeds
- [pen.dev docs index]: https://docs.pencil.dev/
- [pen.dev .pen format]: https://docs.pencil.dev/for-developers/the-pen-format
- [pen.dev AI integration]: https://docs.pencil.dev/getting-started/ai-integration
- [pen.dev CLI]: https://docs.pencil.dev/for-developers/pen-cli
- [pen.dev design-to-code]: https://docs.pencil.dev/design-and-code/design-to-code
- [pen.dev pricing]: https://pen.dev/pricing
- [pen.dev downloads]: https://pen.dev/downloads
- [Paper MCP docs]: https://paper.design/docs/mcp
- [Paper docs index]: https://paper.design/docs
- [Paper support]: https://paper.design/docs/support
- [Paper paste]: https://paper.design/docs/paste
- [Paper pricing]: https://paper.design/pricing
- [Paper downloads]: https://paper.design/downloads
- [penpot-mcp README]: https://github.com/penpot/penpot-mcp
- [xyflow README]: https://github.com/xyflow/xyflow
- [tldraw licence]: https://tldraw.dev/community/license
- Pencil and Paper MCP tool names: the MCP servers registered in the research session (Pencil's server instructions state that `.pen` files are encrypted).
