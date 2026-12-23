# Theme
Electron, React, plain CSS with custom properties. Geist and Geist Mono. Values:

```css
:root {
  --font: 'Geist Variable', 'Geist', system-ui, 'Segoe UI', sans-serif;
  --font-mono: 'Geist Mono Variable', 'Geist Mono', ui-monospace, 'Cascadia Mono', monospace;

  --radius-ref: 6px;
  --radius-control: 8px;
  --radius-control-l: 10px;
  --radius-track: 12px;
  --radius-message: 14px;
  --radius-card: 16px;
  --radius-float: 18px;
  --radius-pill: 999px;

  --spring: cubic-bezier(0.34, 1.4, 0.64, 1);
  --duration: 320ms;

  --claude: #d97757;
  --codex: #3fa37a;
  --antigravity: #4c7df0;
  --on-add: #fff;

  --bg: #fff;
  --surface: #fafafa;
  --surface-2: #f1f1f1;
  --border: #ebebeb;
  --hover: #f0f0f0;
  --fg: #0a0a0a;
  --fg-2: #666;
  --fg-3: #a3a3a3;
  --add: #1a7f37;
  --del: #cf222e;
  --add-tint: rgb(26 127 55 / 0.1);
  --del-tint: rgb(207 34 46 / 0.1);
  --shadow-float: 0 12px 40px rgb(0 0 0 / 0.12), 0 0 0 1px var(--border);
  --shadow-menu: 0 8px 24px rgb(0 0 0 / 0.1), 0 0 0 1px var(--border);
  color-scheme: light;
}

:root[data-theme='dark'] {
  --bg: #000;
  --surface: #0a0a0a;
  --surface-2: #161616;
  --border: #1f1f1f;
  --hover: #1a1a1a;
  --fg: #ededed;
  --fg-2: #a1a1a1;
  --fg-3: #666;
  --add: #3fb950;
  --del: #f85149;
  --add-tint: rgb(63 185 80 / 0.13);
  --del-tint: rgb(248 81 73 / 0.13);
  --shadow-float: 0 12px 40px rgb(0 0 0 / 0.7), 0 0 0 1px var(--border);
  --shadow-menu: 0 8px 24px rgb(0 0 0 / 0.6), 0 0 0 1px var(--border);
  color-scheme: dark;
}
```

# Raw source

## `src/renderer/theme.ts`

```ts
/** Follow Windows, or the side the user toggled to. */
export type ThemePreference = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

export function resolveTheme(preference: ThemePreference, systemDark: boolean): Theme {
  if (preference !== 'system') return preference
  return systemDark ? 'dark' : 'light'
}

/** Flips the theme showing; landing on the one Windows shows means following Windows again. */
export function toggleTheme(preference: ThemePreference, systemDark: boolean): ThemePreference {
  const next: Theme = resolveTheme(preference, systemDark) === 'dark' ? 'light' : 'dark'
  return next === resolveTheme('system', systemDark) ? 'system' : next
}

export function parseThemePreference(stored: string | null): ThemePreference {
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

```

## `src/renderer/styles.css`

```css
/* Tokens from DESIGN.md ("Gallery, calm"): monochrome, airy, surfaces separated by fill. */
:root {
  --font: 'Geist Variable', 'Geist', system-ui, 'Segoe UI', sans-serif;
  --font-mono: 'Geist Mono Variable', 'Geist Mono', ui-monospace, 'Cascadia Mono', monospace;

  --radius-ref: 6px;
  --radius-control: 8px;
  --radius-control-l: 10px;
  --radius-track: 12px;
  --radius-message: 14px;
  --radius-card: 16px;
  --radius-float: 18px;
  --radius-pill: 999px;

  --spring: cubic-bezier(0.34, 1.4, 0.64, 1);
  --duration: 320ms;

  --claude: #d97757;
  --codex: #3fa37a;
  --antigravity: #4c7df0;
  --on-add: #fff;

  --bg: #fff;
  --surface: #fafafa;
  --surface-2: #f1f1f1;
  --border: #ebebeb;
  --hover: #f0f0f0;
  --fg: #0a0a0a;
  --fg-2: #666;
  --fg-3: #a3a3a3;
  --add: #1a7f37;
  --del: #cf222e;
  --add-tint: rgb(26 127 55 / 0.1);
  --del-tint: rgb(207 34 46 / 0.1);
  --shadow-float: 0 12px 40px rgb(0 0 0 / 0.12), 0 0 0 1px var(--border);
  --shadow-menu: 0 8px 24px rgb(0 0 0 / 0.1), 0 0 0 1px var(--border);
  color-scheme: light;
}

:root[data-theme='dark'] {
  --bg: #000;
  --surface: #0a0a0a;
  --surface-2: #161616;
  --border: #1f1f1f;
  --hover: #1a1a1a;
  --fg: #ededed;
  --fg-2: #a1a1a1;
  --fg-3: #666;
  --add: #3fb950;
  --del: #f85149;
  --add-tint: rgb(63 185 80 / 0.13);
  --del-tint: rgb(248 81 73 / 0.13);
  --shadow-float: 0 12px 40px rgb(0 0 0 / 0.7), 0 0 0 1px var(--border);
  --shadow-menu: 0 8px 24px rgb(0 0 0 / 0.6), 0 0 0 1px var(--border);
  color-scheme: dark;
}

* {
  box-sizing: border-box;
}

html,
body,
#root {
  height: 100%;
  margin: 0;
}

body {
  background: var(--bg);
  color: var(--fg);
  font: 14px/22px var(--font);
  -webkit-font-smoothing: antialiased;
}

button,
textarea,
input {
  font: inherit;
  color: inherit;
}

button {
  cursor: pointer;
}

code,
pre,
kbd {
  font-family: var(--font-mono);
}

:focus-visible {
  outline: 2px solid var(--fg-3);
  outline-offset: 2px;
}

/* Lucide: 16px, 1.5 stroke, round caps and joins, currentColor. */
svg.lucide {
  flex: none;
  width: 16px;
  height: 16px;
  stroke-width: 1.5;
}

.pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  border-radius: var(--radius-pill);
  padding: 6px 16px;
  background: var(--surface-2);
  font-weight: 500;
  cursor: pointer;
  transition:
    background var(--duration) var(--spring),
    transform var(--duration) var(--spring);
}

.pill:hover:not(:disabled) {
  background: var(--hover);
}

.pill:active:not(:disabled) {
  transform: scale(0.97);
}

.pill.primary {
  background: var(--fg);
  color: var(--bg);
}

.pill.primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fg) 85%, var(--bg));
}

.pill:disabled {
  opacity: 0.4;
  cursor: default;
}

/* Quiet controls sit at fg-3 until hovered. */
.icon-button,
.composer-icon {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--fg-3);
  transition:
    background var(--duration) var(--spring),
    color var(--duration) var(--spring);
}

.composer-icon {
  border-radius: var(--radius-pill);
}

.icon-button:hover,
.icon-button[aria-expanded='true'],
.composer-icon:hover,
.composer-icon[aria-expanded='true'] {
  background: var(--hover);
  color: var(--fg);
}

.ghost {
  padding: 2px 8px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--fg-2);
  font-size: 12.5px;
}

.ghost:hover {
  background: var(--hover);
  color: var(--fg);
}

.round-button {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--fg);
  color: var(--bg);
  transition:
    opacity var(--duration) var(--spring),
    transform var(--duration) var(--spring);
}

.round-button:active:not(:disabled) {
  transform: scale(0.92);
}

.round-button:disabled {
  opacity: 0.25;
  cursor: default;
}

.round-button.stop {
  background: var(--surface-2);
  color: var(--fg);
}

/* Popover menus. */
.popover-anchor {
  position: relative;
}

.menu,
.composer-menu {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  z-index: 20;
  min-width: 160px;
  padding: 4px;
  border-radius: var(--radius-track);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: pop var(--duration) var(--spring) both;
}

.composer-menu {
  top: auto;
  bottom: calc(100% + 8px);
  z-index: 15;
  min-width: 220px;
}

.menu-right {
  left: auto;
  right: 0;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  text-align: left;
  font-size: 12.5px;
  font-weight: 400;
}

.menu-item:hover {
  background: var(--hover);
}

@keyframes pop {
  from {
    opacity: 0;
    transform: translateY(-4px) scale(0.98);
  }
}

/* Working: a monochrome text shimmer. */
.shimmer {
  background: linear-gradient(90deg, var(--fg-3) 0%, var(--fg) 50%, var(--fg-3) 100%) 0 0 / 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: shimmer 1.8s linear infinite;
}

@keyframes shimmer {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: -100% 0;
  }
}

/* New messages rise 8px and fade in. */
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
}

/* Needs attention: a soft pulsing ring. */
@keyframes attention {
  0% {
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--fg) 35%, transparent);
  }
  70%,
  100% {
    box-shadow: 0 0 0 10px transparent;
  }
}

/* prefers-reduced-motion turns every animation off. */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation: none !important;
    transition: none !important;
  }
}

.launch-theme {
  position: fixed;
  top: 12px;
  left: 12px;
}

.launch {
  height: 100%;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
}

.launch h1 {
  margin: 0;
  font-size: 28px;
}

.launch p {
  margin: 0 0 16px;
  color: var(--fg-2);
}

.launch .tab-track {
  margin-bottom: 16px;
}

.launch .tab {
  border: 0;
  background: none;
  cursor: pointer;
}

.workspace {
  height: 100%;
  display: grid;
  grid-template-columns: 440px 1fr;
}

.dock {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
  border-right: 1px solid var(--border);
}

.dock.dock-right {
  border-right: 0;
  border-left: 1px solid var(--border);
}

.dock-areas {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.dock-area-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.dock-area {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.dock-area.drop-bottom::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  top: 50%;
  border-radius: var(--radius-track);
  border: 2px dashed var(--fg-3);
  background: color-mix(in srgb, var(--fg) 4%, transparent);
  pointer-events: none;
}

.dock-drop-hint {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 24px;
  text-align: center;
  font-size: 12px;
  color: var(--fg-2);
  pointer-events: none;
}

.dock-tabbar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 10px 12px 0;
}

.dock-tabbar.drop-tabs .tab-track {
  box-shadow: inset 0 0 0 2px var(--fg-3);
}

.dock-tabbar .tab-track {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
}

.dock-tab {
  flex: 0 0 auto;
  max-width: 180px;
  border: 0;
  background: none;
  cursor: grab;
  font-size: 13px;
}

.dock-tab:active {
  cursor: grabbing;
}

.dock-tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dock-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.dock-action-button {
  width: 28px;
  height: 28px;
}

.dock-add-anchor {
  position: relative;
}

.dock-add-menu {
  min-width: 150px;
}

.dock-add-item {
  flex-direction: row;
  align-items: center;
  gap: 8px;
}

.dock-resize-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 6px;
  z-index: 12;
  cursor: col-resize;
}

.dock-resize-handle.left {
  right: -3px;
}

.dock-resize-handle.right {
  left: -3px;
}

.dock-split-handle {
  flex: none;
  height: 5px;
  background: var(--border);
  cursor: row-resize;
}

.empty-dock-add {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 12px;
}

.empty-dock-add .pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.dock-toggle {
  margin-left: auto;
}

.agent-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  padding: 20px;
}

.tab-track {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: var(--radius-track);
  background: var(--surface-2);
}

.tab {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 12px;
  border-radius: var(--radius-control);
  transition: background var(--duration) var(--spring);
}

.tab.active {
  background: var(--bg);
}

.agent-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.agent-dot.claude {
  background: var(--claude);
}

.agent-dot.codex {
  background: var(--codex);
}

.agent-dot.antigravity {
  background: var(--antigravity);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 16px 0 8px;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.empty-dock {
  flex: 1;
  display: grid;
  place-content: center;
}

.messages {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 8px 0 16px;
}

.message {
  overflow-wrap: anywhere;
  animation: rise 500ms var(--spring) both;
}

.message.user,
.message.error {
  white-space: pre-wrap;
}

/* Assistant replies are Markdown. */
.message.assistant > :first-child {
  margin-top: 0;
}

.message.assistant > :last-child {
  margin-bottom: 0;
}

.message.assistant :is(p, ul, ol, pre, table, blockquote) {
  margin: 0 0 12px;
}

.message.assistant :is(ul, ol) {
  padding-left: 20px;
}

.message.assistant li + li {
  margin-top: 4px;
}

.message.assistant :is(h1, h2, h3, h4) {
  margin: 18px 0 8px;
  font-size: 14px;
  font-weight: 600;
}

.message.assistant h1 {
  font-size: 16px;
}

.message.assistant code {
  padding: 1px 5px;
  border-radius: var(--radius-ref);
  background: var(--surface-2);
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.message.assistant pre {
  overflow-x: auto;
  padding: 12px 14px;
  border-radius: var(--radius-track);
  background: var(--bg);
}

.message.assistant pre code {
  padding: 0;
  background: none;
}

.message.assistant blockquote {
  padding-left: 12px;
  border-left: 2px solid var(--border);
  color: var(--fg-2);
}

.message.assistant table {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
  font-size: 12.5px;
}

.message.assistant :is(th, td) {
  padding: 4px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
}

.message.assistant a {
  color: inherit;
}

.message.user {
  margin-left: 36px;
  padding: 10px 14px;
  border-radius: var(--radius-message);
  background: var(--surface-2);
}

.message.error {
  color: var(--del);
}

.working {
  color: var(--fg-3);
}

.composer {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 -8px;
  padding: 12px 14px 10px;
  border-radius: var(--radius-float);
  background: var(--bg);
  box-shadow: var(--shadow-float);
}

.composer textarea {
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
}

.composer textarea::placeholder {
  color: var(--fg-3);
}

.composer .send {
  align-self: flex-end;
}

.stage {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow-x: hidden;
}

.stage-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 8px 12px;
}

.url-field {
  position: relative;
  display: flex;
  align-items: center;
  flex: 0 1 480px;
  min-width: 0;
}

.url-globe {
  position: absolute;
  left: 12px;
  color: var(--fg-3);
  pointer-events: none;
}

.url-pill {
  width: 100%;
  min-width: 0;
  padding: 6px 36px 6px 34px;
  border: 0;
  border-radius: var(--radius-pill);
  outline: none;
  background: var(--surface-2);
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.url-menu-button {
  position: absolute;
  right: 4px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--fg-2);
  cursor: pointer;
}

.url-menu-button:hover,
.url-menu-button[aria-expanded='true'] {
  background: var(--hover);
}

.url-menu-button .new-dot {
  position: absolute;
  top: 3px;
  right: 3px;
}

.new-dot {
  display: inline-block;
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--fg);
}

.url-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 10;
  width: 100%;
  max-height: 360px;
  overflow-y: auto;
  padding: 4px;
  border-radius: var(--radius-track);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
}

.url-menu ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.url-entry {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--fg);
  text-align: left;
  cursor: pointer;
}

.url-entry:hover,
.url-entry.current {
  background: var(--hover);
}

.url-entry-url {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.url-entry-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--fg-2);
  font-size: 12.5px;
}

.url-entry.stopped .url-entry-url,
.url-entry.stopped .url-entry-meta {
  color: var(--fg-3);
}

.url-entry.stopped .agent-dot {
  opacity: 0.4;
}

.stage-error {
  color: var(--del);
  font-size: 12.5px;
}

.run-commands-anchor {
  position: relative;
}

.run-switcher-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg);
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
}

.run-switcher-button:hover,
.run-switcher-button[aria-expanded='true'] {
  background: var(--hover);
}

.run-menu {
  width: 340px;
  left: auto;
  right: 0;
}

.run-menu-title {
  margin: 0;
  padding: 6px 10px 4px;
  color: var(--fg-2);
  font-size: 12.5px;
}

.run-suggestion-row,
.run-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--radius-control);
}

.run-suggestion-row:hover,
.run-entry.current {
  background: var(--hover);
}

.run-entry-select {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fg);
  text-align: left;
  cursor: pointer;
}

.run-row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.run-row-name {
  font-size: 12.5px;
  font-weight: 500;
}

.run-row-cmd {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 12px;
}

.run-kind-tag {
  padding: 2px 6px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 12.5px;
}

.run-status-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--fg-3);
}

.run-status-dot.running,
.run-status-dot.attached {
  background: var(--fg);
}

.run-status-dot.failed {
  background: var(--fg-2);
  box-shadow: inset 0 0 0 1.5px var(--fg);
}

.run-menu-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding: 6px 10px 4px;
}

.run-action-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg);
  font-size: 12.5px;
  cursor: pointer;
}

.run-action-button:hover:not(:disabled) {
  background: var(--hover);
}

.run-action-button.primary {
  background: var(--fg);
  color: var(--bg);
}

.run-action-button:disabled {
  opacity: 0.45;
  cursor: default;
}

.run-attach-row {
  display: flex;
  gap: 6px;
  padding: 8px 10px 6px;
}

.run-attach-input {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--surface-2);
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: 12px;
}

.stage-viewport {
  position: relative;
  flex: 1;
  display: grid;
  place-content: center;
  background: var(--surface);
  color: var(--fg-3);
  text-align: center;
}

.stage-still {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top left;
}

.annotate-toggle.active {
  background: var(--fg);
  color: var(--bg);
}

.record-pill-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.record-mute-btn.muted {
  color: var(--fg-3);
}

.mic-select {
  height: 28px;
  max-width: 120px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg);
  font-size: 12px;
}

.recording-chip.processing {
  color: var(--fg-3);
}

.record-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--fg);
  color: var(--bg);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.record-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--del);
  animation: attention 2.2s ease-in-out infinite;
}

.record-stop-icon {
  width: 12px;
  height: 12px;
  fill: currentColor;
}

.recording-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.recording-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  padding: 2px 4px 2px 2px;
  border-radius: var(--radius-control-l);
  background: var(--surface-2);
  font-size: 12.5px;
}

.recording-chip-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 2px 4px;
  border: 0;
  border-radius: calc(var(--radius-control-l) - 2px);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.recording-chip-trigger:disabled {
  cursor: default;
}

.recording-chip-trigger:not(:disabled):hover {
  background: var(--hover);
}

.recording-chip-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 40;
  width: 280px;
  max-width: calc(100vw - 32px);
  padding: 10px;
  border-radius: var(--radius-control-l);
  background: var(--surface);
  box-shadow: var(--shadow-menu, 0 8px 24px rgb(0 0 0 / 0.18));
  color: var(--fg);
  font-size: 12px;
}

.stage-toolbar .recording-chip-popover {
  top: calc(100% + 6px);
  bottom: auto;
  right: 0;
  left: auto;
}

.recording-preview-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.recording-preview-title {
  font-weight: 600;
}

.recording-preview-duration {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--fg-2);
}

.recording-preview-keyframes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 8px;
}

.recording-preview-frame {
  margin: 0;
}

.recording-preview-frame img,
.recording-preview-frame-empty {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  border-radius: 6px;
  object-fit: cover;
  background: var(--surface-2);
}

.recording-preview-frame figcaption {
  margin-top: 2px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--fg-3);
}

.recording-preview-section {
  display: block;
  margin-bottom: 4px;
  font-weight: 600;
  color: var(--fg-2);
}

.recording-preview-lines {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.recording-preview-lines li {
  display: flex;
  gap: 6px;
  line-height: 1.35;
}

.recording-preview-time {
  flex: none;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--fg-3);
}

.recording-preview-empty {
  margin: 0;
  color: var(--fg-3);
}

.record-pill.paused .record-dot {
  animation: none;
  background: var(--fg-3);
}

.record-pill.warning {
  background: var(--del);
  color: var(--bg);
}

.record-pill.warning .record-dot {
  background: var(--bg);
}

.record-warning-badge {
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--del);
  white-space: nowrap;
}

.record-pause-btn.paused {
  color: var(--fg);
}

.stage-waiting-recordings {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.recording-chip-thumb {
  width: 28px;
  height: 20px;
  border-radius: 6px;
  object-fit: cover;
}

.recording-chip-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.annotate-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  cursor: crosshair;
}

.annotate-highlight {
  position: absolute;
  border: 2px solid var(--del);
  background: rgb(248 81 73 / 0.12);
  pointer-events: none;
}

.annotate-highlight[data-selected='true'] {
  background: rgb(248 81 73 / 0.18);
}

.annotate-pin {
  position: absolute;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  transform: translate(-50%, -50%);
  border: 2px solid #fff;
  border-radius: 50%;
  background: #0a0a0a;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  pointer-events: none;
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.35);
}

.annotate-popover {
  position: absolute;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 272px;
  padding: 10px;
  border-radius: var(--radius-card);
  background: var(--bg);
  color: var(--fg);
  text-align: left;
  box-shadow: var(--shadow-float);
  cursor: default;
}

.annotate-target {
  overflow: hidden;
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 11.5px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.annotate-popover input {
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--surface-2);
  font-size: 13px;
  outline: none;
}

.annotate-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.annotation-chips-wrap,
.sent-pins-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sent-pins-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sent-pins-title {
  color: var(--fg-2);
  font-size: 11.5px;
  font-weight: 500;
}

.sent-pins-resolve-all,
.sent-pin-resolve {
  padding: 1px 6px;
  font-size: 11px;
}

.annotation-chip.detached {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, #f59e0b 55%, transparent);
}

.detached-badge {
  background: color-mix(in srgb, #f59e0b 20%, transparent);
  color: #f59e0b;
}

.annotation-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.annotation-delivery-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.annotation-target-picker,
.annotation-chip-move,
.annotation-delivery-select {
  max-width: 190px;
  padding: 3px 8px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.annotation-chip-move {
  max-width: 72px;
  padding: 1px 4px;
  background: transparent;
  font-size: 11px;
}

.tray-card-annotations,
.tray-card-recordings {
  background: var(--fg);
  color: var(--bg);
}

.annotation-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 4px 4px 6px;
  border-radius: var(--radius-control-l);
  background: var(--surface-2);
  font-size: 12.5px;
}

.annotation-badge {
  display: inline-grid;
  place-items: center;
  flex: none;
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--fg);
  color: var(--bg);
  font-size: 11px;
  font-weight: 600;
}

.annotation-selector {
  max-width: 140px;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 11.5px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.annotation-comment {
  max-width: 160px;
  overflow: hidden;
  color: var(--fg-2);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.message-annotations {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.message-annotations:not(:last-child) {
  margin-bottom: 6px;
}

.message-annotation-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  border-radius: var(--radius-pill);
  cursor: default;
  outline: none;
}

.message-annotation-pill:focus-visible .annotation-badge {
  outline: 2px solid var(--fg-3);
  outline-offset: 2px;
}

.message-annotation-popover {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: max-content;
  min-width: 180px;
  max-width: 280px;
  padding: 8px 10px;
  border-radius: var(--radius-track);
  background: var(--bg);
  color: var(--fg);
  box-shadow: var(--shadow-menu);
  font-size: 12.5px;
  line-height: 1.4;
  text-align: left;
  white-space: normal;
  pointer-events: none;
  opacity: 0;
  transform: translateY(4px);
  transition:
    opacity 120ms ease,
    transform 120ms ease;
}

.message-annotation-pill:hover .message-annotation-popover,
.message-annotation-pill:focus-visible .message-annotation-popover {
  opacity: 1;
  transform: translateY(0);
}

.message-annotation-selector,
.message-annotation-source {
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 12px;
  word-break: break-word;
}

.message-annotation-comment {
  color: var(--fg);
}

/* Tool calls: one collapsed line per group, rows on a thin rail. */
.tool-group > summary,
.tool-call > summary {
  cursor: pointer;
  list-style: none;
}

.tool-group > summary::-webkit-details-marker,
.tool-call > summary::-webkit-details-marker {
  display: none;
}

.tool-group > summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fg-2);
  font-size: 12.5px;
}

.disclosure {
  color: var(--fg-3);
  transition: transform var(--duration) var(--spring);
}

details[open] > summary > .disclosure {
  transform: rotate(180deg);
}

.tool-running {
  color: var(--fg-3);
  font-size: 12px;
}

.tool-rail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 8px 0 0 4px;
  padding-left: 12px;
  border-left: 1px solid var(--border);
}

.tool-call > summary {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12.5px;
}

.tool-call > summary > svg.lucide {
  color: var(--fg-3);
}

.tool-name {
  flex: none;
  font-weight: 500;
}

.tool-call code {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--fg-2);
}

.tool-failed {
  color: var(--del);
  font-size: 12px;
}

.tool-output {
  max-height: 240px;
  overflow: auto;
  margin: 6px 0 0;
  padding: 10px 12px;
  border-radius: var(--radius-track);
  background: var(--bg);
  font-family: var(--font-mono);
  font-size: 12px;
  white-space: pre-wrap;
}

/* Subagent: a nested block on the parent's rail, collapsed to its name and a live status line. */
.subagent > summary {
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
  cursor: pointer;
  list-style: none;
  font-size: 12.5px;
}

.subagent > summary::-webkit-details-marker {
  display: none;
}

.subagent > summary > svg.lucide:first-child {
  color: var(--fg-3);
}

.subagent-tag {
  flex: none;
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 11.5px;
}

.subagent-name {
  flex: none;
  font-weight: 600;
}

.subagent-status {
  min-width: 0;
  overflow: hidden;
  color: var(--fg-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subagent[data-status='failed'] .subagent-status {
  color: var(--del);
}

.subagent-message,
.subagent-empty {
  margin: 0;
  color: var(--fg-2);
  white-space: pre-wrap;
}

/* Permission card: inverted, with a soft pulsing ring while it waits. */
.permission-card {
  padding: 16px 18px;
  border-radius: var(--radius-float);
  background: var(--fg);
  color: var(--bg);
  animation: attention 2.2s ease-in-out infinite;
}

.permission-label {
  margin: 0;
  font-size: 12.5px;
  opacity: 0.7;
}

.permission-question {
  margin: 4px 0 10px;
  font-size: 17px;
  font-weight: 600;
  line-height: 24px;
}

.permission-argument {
  margin: 0 0 14px;
  padding: 8px 12px;
  border-radius: var(--radius-control-l);
  background: rgb(128 128 128 / 0.18);
  font-family: var(--font-mono);
  font-size: 12.5px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.permission-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.pill.approve {
  background: var(--add);
  color: var(--on-add);
}

.pill.deny {
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--del);
  color: var(--del);
}

.quiet {
  border: 0;
  background: none;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
}

.quiet:hover {
  opacity: 1;
}

/* Recent projects (launch) */
.recent-projects {
  margin-top: 24px;
  width: 360px;
  max-width: 90vw;
}

.recent-projects h2 {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--fg-2);
}

.recent-projects ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
}

.recent-project {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  padding: 8px 12px;
  background: var(--surface);
  cursor: pointer;
  text-align: left;
}

.recent-project:hover {
  background: var(--hover);
}

.recent-name {
  font-weight: 500;
  color: var(--fg);
}

.recent-path {
  font-size: 12px;
  color: var(--fg-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

/* Session picker (Agent Panel) */
.session-trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 75%;
  padding: 2px 8px 2px 4px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  font-weight: 600;
  text-align: left;
  transition: background var(--duration) var(--spring);
}

.session-trigger:hover,
.session-trigger[aria-expanded='true'] {
  background: var(--hover);
}

.session-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-trigger > svg.lucide {
  color: var(--fg-3);
}

.session-picker {
  border-bottom: 1px solid var(--border);
  background: var(--bg);
  padding: 8px 12px;
  display: grid;
  gap: 6px;
}

.session-new {
  border: 1px solid var(--border);
  border-radius: var(--radius-ref);
  padding: 6px 10px;
  background: var(--surface);
  text-align: left;
  cursor: pointer;
}

.session-new:hover {
  background: var(--hover);
}

.session-status {
  font-size: 12px;
  color: var(--fg-2);
  padding: 4px 2px;
}

.session-status.error {
  color: var(--del);
}

.session-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 2px;
  max-height: 240px;
  overflow-y: auto;
}

.session-item {
  display: flex;
  align-items: center;
  gap: 6px;
}

.session-row {
  flex: 1;
  min-width: 0;
  border: 0;
  border-radius: var(--radius-ref);
  padding: 6px 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.session-row:hover {
  background: var(--hover);
}

.session-row.current {
  background: var(--surface-2);
  font-weight: 500;
}

.session-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-rename {
  font-size: 12px;
  color: var(--fg-2);
}

.session-rename-form {
  flex: 1;
  display: flex;
  gap: 6px;
  align-items: center;
}

.session-rename-form input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-ref);
  padding: 4px 8px;
  background: var(--surface);
}

/* The update card: a page of its own in a transparent view above the Stage (src/main/update-card.ts). */
.update-page,
.update-page body {
  background: transparent;
  overflow: hidden;
}

/* The padding leaves room for the shadow; the view is sized to this box (WIDTH in update-card.ts). */
.update-card-frame {
  width: 372px;
  padding: 16px;
}

.update-card {
  display: grid;
  gap: 10px;
  padding: 16px;
  border-radius: var(--radius-card);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
}

.update-card h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.update-card p {
  margin: 0;
  font-size: 12.5px;
  line-height: 18px;
  color: var(--fg-2);
}

.update-notes {
  max-height: 220px;
  overflow: auto;
  overflow-wrap: anywhere;
  font-size: 12.5px;
  line-height: 18px;
  color: var(--fg-2);
}

.update-card .update-notes h2 {
  margin: 10px 0 4px;
  font-size: 12.5px;
  color: var(--fg);
}

.update-card .update-notes h2:first-child {
  margin-top: 0;
}

.update-notes ul {
  margin: 0;
  padding-left: 18px;
}

.update-card progress {
  appearance: none;
  width: 100%;
  height: 4px;
  border: 0;
  border-radius: var(--radius-pill);
  overflow: hidden;
  background: var(--surface-2);
}

.update-card progress::-webkit-progress-bar {
  background: var(--surface-2);
}

.update-card progress::-webkit-progress-value {
  border-radius: var(--radius-pill);
  background: var(--fg);
}

.update-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.update-actions .pill {
  padding: 4px 14px;
  font-size: 12.5px;
}

.diff-block {
  font-size: 12.5px;
}

.diff-block > summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0 auto;
  padding: 5px 14px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  cursor: pointer;
  list-style: none;
  transition: background var(--duration) var(--spring);
}

.diff-block > summary:hover {
  background: var(--hover);
}

.diff-block > summary > svg.lucide {
  color: var(--fg-3);
}

.diff-block:not([open]) {
  text-align: center;
}

.diff-block[open] > summary {
  display: flex;
  width: fit-content;
}

.diff-review {
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  background: var(--bg);
  color: var(--fg-2);
  font-size: 12px;
  font-weight: 500;
}

.diff-file > summary {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  list-style: none;
}

.diff-file > summary > svg.lucide:first-child {
  color: var(--fg-3);
}

.diff-file > summary .diff-path {
  flex: 1;
  min-width: 0;
}

.diff-block > summary::-webkit-details-marker,
.diff-file > summary::-webkit-details-marker {
  display: none;
}

.diff-files {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}

.diff-file {
  border-radius: var(--radius-card);
  background: var(--surface-2);
  padding: 8px 12px;
}

.diff-path {
  font-family: var(--font-mono);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diff-stats {
  font-family: var(--font-mono);
  font-size: 12px;
  white-space: nowrap;
}

.diff-add-stat {
  color: var(--add);
}

.diff-del-stat {
  color: var(--del);
}

.diff-patch {
  margin: 8px 0 0;
  padding: 8px;
  border-radius: var(--radius-control-l);
  background: var(--bg);
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 18px;
}

.diff-line {
  padding: 0 4px;
  white-space: pre;
}

.diff-line.add {
  background: var(--add-tint);
  color: var(--add);
}

.diff-line.del {
  background: var(--del-tint);
  color: var(--del);
}

.diff-line.hunk {
  color: var(--fg-2);
}

/* Composer model · effort & permission mode (P1.9) */
.composer-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.composer-right {
  display: flex;
  align-items: center;
  gap: 4px;
}

.composer-popover-anchor {
  position: relative;
  display: flex;
  align-items: center;
}

.model-trigger {
  padding: 4px 8px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  font-size: 12.5px;
  color: var(--fg-3);
  transition:
    background var(--duration) var(--spring),
    color var(--duration) var(--spring);
}

.model-trigger:hover,
.model-trigger[aria-expanded='true'] {
  background: var(--hover);
  color: var(--fg);
}

.mode-trigger.danger {
  color: var(--del);
}

.composer-menu-right {
  left: auto;
  right: 0;
}

.composer-menu-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  text-align: left;
  font-size: 13px;
  cursor: pointer;
}

.composer-menu-item:hover,
.composer-menu-item.current {
  background: var(--hover);
}

.composer-menu-item.current .mode-item-label {
  font-weight: 600;
}

.mode-item-desc {
  font-size: 11.5px;
  color: var(--fg-2);
}

.model-menu-row {
  position: relative;
}

.model-row-button {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.model-row-chevron {
  color: var(--fg-3);
  font-size: 15px;
  line-height: 1;
}

.effort-submenu {
  position: absolute;
  left: calc(100% + 4px);
  bottom: 0;
  z-index: 16;
  min-width: 120px;
  padding: 4px;
  border-radius: var(--radius-track);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.effort-submenu::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -6px;
  width: 6px;
}

.full-auto-confirm {
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 12.5px;
  line-height: 18px;
}

.full-auto-confirm p {
  margin: 0;
}

.full-auto-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.full-auto-actions .pill {
  padding: 4px 12px;
  font-size: 12px;
}

.panel-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

/* Tray: Sonner-style stack of minimized Agent Panels (P1.11) */
.tray {
  position: absolute;
  bottom: 16px;
  z-index: 30;
  width: 300px;
  max-width: calc(100% - 32px);
  display: flex;
  flex-direction: column-reverse;
  gap: 8px;
  text-align: left;
  color: var(--fg);
}

.tray-right {
  right: 16px;
}

.tray-left {
  left: 16px;
}

.tray-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-card);
  background: var(--bg);
  box-shadow: var(--shadow-float);
  transition:
    transform var(--duration) var(--spring),
    opacity 180ms ease;
  transform-origin: bottom center;
  z-index: calc(100 - var(--tray-index, 0));
}

/* Collapsed Sonner-style stack until hovered or focused. */
.tray:not(:hover):not(:focus-within) .tray-card {
  transform: translateY(calc(var(--tray-index, 0) * -10px)) scale(calc(1 - var(--tray-index, 0) * 0.06));
}

.tray:not(:hover):not(:focus-within) .tray-card:not(:first-child) {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  opacity: calc(1 - var(--tray-index, 0) * 0.18);
}

.tray-card.needs-approval {
  background: var(--fg);
  color: var(--bg);
  box-shadow: var(--shadow-float);
  animation: attention 2.2s ease-in-out infinite;
}

.tray-card-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.tray-card-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.tray-card-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

.tray-card-session {
  font-weight: 400;
  color: var(--fg-2);
}

.tray-card.needs-approval .tray-card-session {
  color: inherit;
  opacity: 0.75;
}

.tray-card-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  font-size: 12px;
  color: var(--fg-2);
}

.tray-card-status > svg.lucide {
  color: var(--fg-2);
}

.tray-card.needs-approval .tray-card-status {
  color: inherit;
  opacity: 0.85;
}

.tray-card-detail {
  padding: 4px 8px;
  border-radius: var(--radius-control);
  background: rgb(128 128 128 / 0.18);
  font-family: var(--font-mono);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tray-card-actions {
  display: flex;
  gap: 6px;
}

.tray-card-actions .pill {
  padding: 4px 12px;
  font-size: 12px;
}

/* Composer @file and /command pickers (P1.12) */
.composer-suggestions {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: 20;
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
  border-radius: var(--radius-track);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.composer-suggestion-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  text-align: left;
  font-size: 13px;
  cursor: pointer;
}

.composer-suggestion-item:hover,
.composer-suggestion-item.active {
  background: var(--hover);
}

.suggestion-path,
.suggestion-name {
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.suggestion-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.suggestion-badge {
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
}

.suggestion-desc {
  font-size: 11.5px;
  color: var(--fg-2);
}

.terminal-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  margin-bottom: 6px;
  border-radius: var(--radius-control-l);
  background: var(--surface-2);
  font-size: 12.5px;
}

.terminal-hint-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.terminal-hint-text code {
  font-family: var(--font-mono);
  font-size: 12px;
}

.terminal-hint-actions {
  display: inline-flex;
  flex: none;
  gap: 6px;
}

/* Interrupt and queue (P1.13). */
.message.interrupted {
  color: var(--fg-3);
  font-size: 12.5px;
}

.queued-prompts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.queued-prompt {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--radius-control-l);
  background: var(--surface-2);
  font-size: 12.5px;
}

.queued-prompt-label {
  color: var(--fg-3);
}

.queued-prompt-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.queued-prompt-edit {
  display: flex;
  flex: 1;
  align-items: flex-end;
  gap: 8px;
}

.queued-prompt-edit textarea {
  flex: 1;
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
}

.queued-prompts-held {
  padding: 0 10px;
  color: var(--fg-3);
  font-size: 12.5px;
}

/* Image attachments (P1.14): chips in the composer, thumbnails in sent prompts. */
.composer[data-dragging='true'] {
  box-shadow: 0 0 0 2px var(--fg-3), var(--shadow-float);
}

.attachment-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.attachment-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 200px;
  padding: 4px;
  border-radius: var(--radius-control-l);
  background: var(--surface-2);
}

.attachment-chip img {
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: var(--radius-ref);
  object-fit: cover;
}

.attachment-name {
  min-width: 0;
  overflow: hidden;
  font-size: 12.5px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.attachment-remove {
  flex: none;
  padding: 0 6px;
  line-height: 1;
}

.attachment-error {
  color: var(--del);
  font-size: 12.5px;
}

.message-images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.message-images:not(:last-child) {
  margin-bottom: 8px;
}

.message-images img {
  max-width: 160px;
  max-height: 120px;
  border-radius: var(--radius-control);
  object-fit: cover;
}

.queued-prompt-images {
  margin-left: 6px;
  color: var(--fg-3);
}

/* Set up your Agents: first-run cards and Settings → Agents. */
.setup-screen {
  min-height: 100%;
  box-sizing: border-box;
  padding: 48px 24px;
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 12px;
}

.setup-screen h1 {
  margin: 0;
  font-size: 28px;
}

.setup-screen > p {
  margin: 0 0 8px;
  color: var(--fg-2);
  text-align: center;
}

.agent-cards {
  width: min(560px, 100%);
  display: grid;
  gap: 12px;
}

.agent-card {
  display: grid;
  gap: 10px;
  padding: 16px;
  border-radius: var(--radius-track);
  background: var(--surface);
}

.agent-card.skipped {
  opacity: 0.6;
}

.agent-card-header {
  display: flex;
  align-items: center;
  gap: 8px;
}

.agent-card-header h3 {
  margin: 0;
  font-size: 15px;
  flex: 1;
}

.agent-card-status {
  color: var(--fg-2);
  font-size: 13px;
}

.agent-card-facts {
  margin: 0;
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 2px 12px;
  font-size: 13px;
}

.agent-card-facts dt {
  color: var(--fg-3);
}

.agent-card-facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.setup-binary {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  min-width: 0;
}

.setup-label {
  color: var(--fg-3);
}

.setup-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12px;
}

.setup-binary input {
  flex: 1;
  min-width: 0;
  padding: 4px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--surface-2);
  font-family: var(--font-mono);
  font-size: 12px;
}

.setup-tag {
  padding: 0 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 12px;
}

.setup-confirm,
.setup-failure {
  display: grid;
  gap: 8px;
}

.setup-confirm p,
.setup-failure p {
  margin: 0;
}

.agent-card code,
.reconnect code {
  display: block;
  padding: 8px 10px;
  border-radius: var(--radius-control);
  background: var(--surface-2);
  font-family: var(--font-mono);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.setup-command {
  display: flex;
  align-items: center;
  gap: 8px;
}

.setup-command code {
  flex: 1;
}

.setup-output {
  margin: 0;
  max-height: 160px;
  overflow: auto;
  padding: 8px 10px;
  border-radius: var(--radius-control);
  background: var(--surface-2);
  color: var(--fg-2);
  font: 12px/18px var(--font-mono);
  white-space: pre-wrap;
}

.setup-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.setup-note {
  margin: 0;
  color: var(--fg-3);
  font-size: 13px;
}

.setup-error,
.setup-failure {
  color: var(--del);
  font-size: 13px;
  margin: 0;
}

.settings-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, var(--bg) 70%, transparent);
}

.settings-dialog {
  width: min(600px, 100%);
  max-height: 100%;
  overflow: auto;
  box-sizing: border-box;
  padding: 20px;
  border-radius: var(--radius-card);
  background: var(--bg);
  box-shadow: var(--shadow-float);
}

.settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.settings-header h2 {
  margin: 0;
  font-size: 18px;
}

.settings-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 2px;
  border-radius: var(--radius-track);
  background: var(--surface-2);
}

.settings-tab {
  border: 0;
  border-radius: var(--radius-pill);
  padding: 5px 12px;
  font-size: 12.5px;
  background: transparent;
  color: var(--fg-2);
  cursor: pointer;
}

.settings-tab.active {
  background: var(--bg);
  color: var(--fg);
}

.settings-section-title {
  margin: 0 0 10px;
  font-size: 16px;
}

.settings-storage {
  display: grid;
  gap: 14px;
}

.settings-storage-desc {
  margin: 0;
  font-size: 12.5px;
  color: var(--fg-2);
}

.storage-stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
}

.storage-stat {
  padding: 10px 12px;
  border-radius: var(--radius-card);
  background: var(--surface-2);
}

.storage-stat dt {
  font-size: 12.5px;
  color: var(--fg-3);
}

.storage-stat dd {
  margin: 4px 0 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--fg);
}

.storage-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.storage-status {
  font-size: 12.5px;
  color: var(--fg-2);
}

.message-recordings {
  margin: 4px 0;
}

.recording-chip-keep {
  font-size: 12.5px;
  padding: 2px 6px;
  border-radius: var(--radius-ref);
  color: var(--fg-3);
}

.recording-chip-keep.kept {
  color: var(--fg);
  font-weight: 600;
}

.reconnect {
  display: grid;
  justify-items: start;
  gap: 8px;
  margin-top: 8px;
  color: var(--fg);
  white-space: normal;
}

.reconnect-result {
  margin: 8px 0 0;
  color: var(--fg-2);
  white-space: normal;
}

/* Edge signals (P1.17): header badges, usage-limit notices */
.panel-badges {
  flex: 1;
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  min-width: 0;
  margin-left: 8px;
}

.panel-badge {
  flex: none;
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 11px;
  font-weight: 500;
  line-height: 18px;
  letter-spacing: 0;
  cursor: default;
}

.panel-badge.overlap {
  background: var(--fg);
  color: var(--bg);
}

.message.usage {
  align-self: center;
  padding: 6px 14px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 12.5px;
}

.message.usage[data-level='hit'] {
  color: var(--del);
}

.tray-card-usage {
  font-size: 12px;
  opacity: 0.85;
}

/* Console drawer and crash chips (P2.7) */
.console-toggle {
  position: relative;
}

.error-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--del);
}

.console-toggle .error-dot {
  position: absolute;
  top: 4px;
  right: 4px;
}

.console-drawer {
  display: flex;
  flex-direction: column;
  height: 220px;
  flex: none;
  background: var(--surface);
}

.console-drawer-header {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 12px;
  background: var(--surface-2);
  font-size: 12.5px;
}

.console-drawer-title {
  font-weight: 500;
  color: var(--fg);
}

.console-drawer-count {
  color: var(--fg-3);
  font-variant-numeric: tabular-nums;
}

.console-drawer-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 4px;
}

.console-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--bg);
  color: var(--fg);
  font-size: 12.5px;
}

.console-action:hover:not(:disabled) {
  background: var(--hover);
}

.console-action:disabled {
  opacity: 0.5;
  cursor: default;
}

.console-icon-action {
  width: 26px;
  height: 26px;
}

.console-drawer-body {
  flex: 1;
  overflow: auto;
  padding: 6px 12px;
  font: 12.5px/18px var(--font-mono);
}

.console-empty {
  margin: 8px 0;
  color: var(--fg-3);
  font-family: var(--font);
}

.console-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 1px 0;
  white-space: pre-wrap;
  word-break: break-word;
}

.console-line.error .console-text {
  color: var(--del);
}

.console-line.warn .console-text {
  color: var(--fg-2);
}

.console-source {
  flex: none;
  padding: 0 6px;
  border-radius: var(--radius-ref);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 12px;
  line-height: 18px;
}

.crash-offer-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  align-self: flex-start;
  margin-bottom: 6px;
  padding: 2px 6px 2px 8px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--del-tint);
  color: var(--del);
  font-size: 12.5px;
}

.crash-offer-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  font-size: 12.5px;
  font-weight: 500;
}

.log-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 6px;
  padding: 0;
  list-style: none;
}

.log-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg);
  font-size: 12.5px;
}

.log-chip.crash {
  background: var(--del-tint);
  color: var(--del);
}

.log-chip-label {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.manual-edit-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 6px;
  padding: 0;
  list-style: none;
}

.manual-edit-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-size: 12.5px;
}

.manual-edit-chip.attached {
  padding-right: 6px;
  background: var(--fg);
  color: var(--bg);
}

.manual-edit-chip-action {
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

/* Design Canvas (P4.1) */
.stage-mode-switch {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  border: 1px solid var(--border);
}

.stage-mode-option {
  border: 0;
  background: transparent;
  color: var(--fg-2);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  padding: 6px 10px;
  border-radius: var(--radius-pill);
  white-space: nowrap;
}

.stage-mode-option:hover {
  color: var(--fg);
}

.stage-mode-option.active {
  background: var(--bg);
  color: var(--fg);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.08);
}

.canvas-board {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background-color: var(--surface);
  background-image: radial-gradient(var(--border) 1px, transparent 1px);
  background-size: 20px 20px;
  cursor: grab;
  user-select: none;
  text-align: left;
}

.canvas-board.panning {
  cursor: grabbing;
}

.canvas-surface {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
}

.canvas-frame {
  position: absolute;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.canvas-frame-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 0 2px;
  font-size: 12px;
  line-height: 16px;
  color: var(--fg-2);
  cursor: grab;
  user-select: none;
}

.canvas-frame-header.dragging {
  cursor: grabbing;
}

.canvas-board.dragging-frame .canvas-frame-iframe {
  pointer-events: none;
}

.canvas-frame-title {
  font-family: var(--font-mono);
  color: var(--fg);
}

.canvas-frame-meta {
  font-family: var(--font-mono);
  color: var(--fg-3);
}

.canvas-frame-iframe {
  display: block;
  /* No border: it would shrink the page inside. --shadow-menu already draws the 1px outline. */
  border: 0;
  border-radius: var(--radius-control);
  background: #fff;
  box-shadow: var(--shadow-menu);
}

.canvas-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  text-align: center;
  color: var(--fg-2);
  margin: 0;
  pointer-events: none;
}

.canvas-banner {
  position: absolute;
  top: 12px;
  left: 12px;
  right: 12px;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: var(--radius-control-l);
  background: var(--bg);
  color: var(--fg);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-menu);
  font-size: 13px;
  cursor: default;
}

.canvas-banner-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.canvas-banner-btn {
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--fg);
  border-radius: var(--radius-pill);
  padding: 5px 12px;
  font-size: 12.5px;
  font-weight: 500;
}

.canvas-banner-btn.primary {
  background: var(--fg);
  color: var(--bg);
  border-color: var(--fg);
}

.canvas-controls {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: var(--radius-pill);
  background: var(--bg);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-menu);
  cursor: default;
}

.canvas-zoom-readout {
  min-width: 48px;
  border: 0;
  background: transparent;
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 4px 6px;
  border-radius: var(--radius-pill);
}

.canvas-zoom-readout:hover {
  background: var(--hover);
  color: var(--fg);
}

.canvas-mode-switch {
  position: absolute;
  left: 14px;
  bottom: 14px;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: var(--radius-pill);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
  cursor: default;
}

.canvas-mode-btn {
  border: 0;
  background: transparent;
  color: var(--fg-2);
  border-radius: var(--radius-pill);
  padding: 5px 12px;
  font-size: 12.5px;
  font-weight: 500;
}

.canvas-mode-btn.active {
  background: var(--fg);
  color: var(--bg);
}

.canvas-frame-viewport {
  position: relative;
}

.canvas-frame-annotate-btn {
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--fg-2);
  border-radius: var(--radius-pill);
  padding: 1px 8px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.canvas-frame-annotate-btn:hover {
  color: var(--fg);
  border-color: var(--fg-3);
}

.canvas-frame-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  cursor: crosshair;
  touch-action: none;
}

.canvas-frame-pins {
  position: absolute;
  inset: 0;
  z-index: 6;
  pointer-events: none;
}

.canvas-pin-anchor {
  position: absolute;
  width: 0;
  height: 0;
  pointer-events: none;
}

.canvas-pin {
  position: absolute;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--fg);
  color: var(--bg);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  box-shadow: 0 2px 6px rgb(0 0 0 / 0.32);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

button.canvas-pin {
  pointer-events: auto;
  cursor: pointer;
}

.canvas-pin[data-pin-kind='point'] {
  border: 1.5px solid var(--del);
}

.canvas-pin[data-pin-kind='region'] {
  border: 1.5px solid var(--fg-2);
}

.canvas-pin[data-pin-status='sent'] {
  background: var(--fg-2);
  color: var(--bg);
}

.canvas-pin[data-detached='true'] {
  background: var(--surface-2);
  color: var(--fg);
  border: 1.5px dashed var(--fg-2);
  opacity: 0.92;
}

.canvas-pin-popover {
  position: absolute;
  top: 14px;
  left: 0;
  z-index: 15;
  width: 200px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: var(--radius-control-l);
  background: var(--bg);
  color: var(--fg);
  box-shadow: var(--shadow-menu);
  font-size: 12px;
  pointer-events: auto;
  cursor: default;
}

.canvas-pin-popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.canvas-pin-popover-id {
  font-family: var(--font-mono);
  font-weight: 600;
}

.canvas-pin-popover-comment {
  margin: 0;
  color: var(--fg-2);
  line-height: 1.35;
}

.canvas-select-highlight {
  position: absolute;
  border: 2px solid var(--del);
  background: var(--del-tint);
  pointer-events: none;
  box-sizing: border-box;
}

.canvas-select-region {
  position: absolute;
  border: 2px dashed var(--del);
  background: var(--del-tint);
  pointer-events: none;
  box-sizing: border-box;
}

.canvas-annotation-popover {
  position: absolute;
  left: 50%;
  bottom: 64px;
  transform: translateX(-50%);
  z-index: 20;
  width: min(420px, calc(100% - 28px));
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: var(--radius-control-l);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
  cursor: default;
}

.canvas-annotation-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  min-width: 0;
}

.canvas-annotation-kind {
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg-2);
  font-weight: 600;
  flex-shrink: 0;
}

.canvas-annotation-target {
  font-family: var(--font-mono);
  color: var(--fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.canvas-annotation-input {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--fg);
  border-radius: var(--radius-control);
  padding: 8px 10px;
  font-size: 14px;
}

.canvas-annotation-error {
  margin: 0;
  font-size: 12px;
  color: var(--del);
}

.canvas-annotation-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.canvas-popover-tabs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.canvas-popover-tabs {
  display: flex;
  gap: 4px;
  padding: 2px;
  border-radius: var(--radius-control);
  background: var(--surface-2);
  width: fit-content;
}

.canvas-popover-tab {
  border: none;
  background: transparent;
  color: var(--fg-2);
  border-radius: calc(var(--radius-control) - 2px);
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.canvas-popover-tab.active {
  background: var(--bg);
  color: var(--fg);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.08), 0 0 0 1px var(--border);
}

.canvas-colour-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.canvas-colour-label {
  font-size: 11px;
  font-weight: 500;
  color: var(--fg-2);
}

.canvas-token-swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.canvas-token-swatch {
  width: 22px;
  height: 22px;
  border-radius: 4px;
  border: 1px solid var(--border);
  cursor: pointer;
  padding: 0;
}

.canvas-token-swatch:hover {
  transform: scale(1.08);
  border-color: var(--fg);
}

.canvas-colour-picker-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.canvas-colour-picker {
  width: 32px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

.canvas-colour-hex {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--fg-2);
  margin-right: auto;
}

.canvas-colour-empty {
  margin: 0;
  font-size: 12px;
  color: var(--fg-2);
}

.canvas-banner-btn.danger {
  color: var(--del);
  border-color: var(--del);
}

.canvas-inline-text-editor {
  position: absolute;
  z-index: 25;
  box-sizing: border-box;
  border: 2px solid var(--fg);
  border-radius: 3px;
  background: var(--bg);
  color: var(--fg);
  padding: 2px 6px;
  font-size: 14px;
  font-family: inherit;
  outline: none;
  box-shadow: var(--shadow-menu);
}

.canvas-toast {
  position: absolute;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  max-width: min(480px, calc(100% - 28px));
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--radius-control-l);
  background: var(--bg);
  color: var(--del);
  box-shadow: var(--shadow-menu);
  font-size: 12.5px;
  font-weight: 500;
  cursor: default;
}

.canvas-frame-menu-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--fg-2);
  cursor: pointer;
}

.canvas-frame-menu-btn:hover {
  background: var(--hover);
  color: var(--fg);
}

.canvas-frame-menu-btn svg {
  width: 16px;
  height: 16px;
}

.canvas-frame-menu {
  position: absolute;
  z-index: 35;
  min-width: 184px;
  padding: 4px;
  border-radius: var(--radius-control-l);
  background: var(--bg);
  box-shadow: var(--shadow-menu);
  display: flex;
  flex-direction: column;
  gap: 2px;
  cursor: default;
}

.canvas-frame-menu-item {
  width: 100%;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--fg);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.canvas-frame-menu-item:hover {
  background: var(--hover);
}

.canvas-frame-menu-item.sub {
  padding-left: 18px;
  font-size: 12.5px;
  color: var(--fg-2);
}

.canvas-frame-menu-item.sub:hover {
  color: var(--fg);
}

.canvas-frame-menu-item.danger {
  color: var(--del);
}

.canvas-frame-menu-submenu {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.canvas-frame-menu-empty {
  padding: 4px 18px;
  font-size: 12.5px;
  color: var(--fg-2);
}

.canvas-frame-menu-divider {
  height: 1px;
  margin: 3px 6px;
  background: var(--border);
}

.canvas-width-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.frame-chips {
  list-style: none;
  margin: 0;
  padding: 0 0 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.frame-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg);
  font-size: 12.5px;
  max-width: 100%;
}

.frame-chip-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.windows-picker-anchor,
.android-picker-anchor {
  position: relative;
}

.windows-picker-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 40;
  min-width: 260px;
  max-width: 340px;
  max-height: 300px;
  overflow-y: auto;
  padding: 6px;
  border-radius: var(--radius-control);
  background: var(--surface);
  box-shadow: var(--shadow-menu);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.windows-picker-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  padding: 7px 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--fg);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.windows-picker-item:hover {
  background: var(--hover);
}

.windows-picker-item.detach {
  color: var(--del);
  font-weight: 500;
}

.windows-picker-title {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.windows-picker-meta,
.windows-picker-empty {
  font-size: 12.5px;
  color: var(--fg-3);
}

.windows-picker-empty {
  padding: 8px 10px;
}

.windows-stage-host {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.windows-stage-notice {
  position: absolute;
  top: 12px;
  z-index: 20;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--surface);
  color: var(--fg);
  font-size: 12.5px;
}

.windows-stage-placeholder {
  color: var(--fg-2);
  font-size: 14px;
  text-align: center;
}

.android-stage-host {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--bg);
}

.android-stage-notice {
  position: absolute;
  top: 12px;
  z-index: 20;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--surface);
  color: var(--fg);
  font-size: 12.5px;
}

.android-stage-canvas {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: var(--radius-control);
  background: var(--surface);
  outline: none;
}

.android-stage-canvas:focus-visible {
  box-shadow: 0 0 0 2px var(--fg-3);
}

.tray[data-windows-stage='true'] {
  bottom: 12px;
}

.tray.tray-left[data-windows-stage='true'] {
  left: 12px;
  right: auto;
}

.tray.tray-right[data-windows-stage='true'] {
  right: 12px;
  left: auto;
}

/* Windows region annotation overlay & restart indicator (P2.9) */
.stage-reload {
  position: relative;
}

.stage-reload.restart-needed {
  color: var(--fg);
  background: var(--surface-2);
}

.restart-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--fg);
}

.run-auto-restart {
  padding: 6px 8px;
  font-size: 12.5px;
  color: var(--fg-2);
}

.win-annotate-layer {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  cursor: crosshair;
  user-select: none;
  touch-action: none;
  background: var(--surface);
}

.win-annotate-image {
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
}

.win-annotate-empty {
  display: grid;
  place-content: center;
  width: 100%;
  height: 100%;
  color: var(--fg-2);
  font-size: 13px;
}

.win-annotate-notice {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 10;
  padding: 5px 12px;
  border-radius: var(--radius-pill);
  background: var(--bg);
  color: var(--fg);
  font-size: 12.5px;
  pointer-events: none;
}

.win-annotate-pin {
  z-index: 12;
  border-radius: 999px;
}

.win-annotate-pin.sent {
  background: var(--fg-2);
}

.win-annotate-marquee {
  position: absolute;
  z-index: 11;
  border: 1.5px dashed var(--fg);
  background: color-mix(in srgb, var(--fg) 10%, transparent);
  pointer-events: none;
}

.win-annotate-marquee.active {
  border-style: solid;
}

.win-annotate-popover {
  z-index: 20;
}

.win-annotate-meta {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--fg-3);
}

.win-annotate-path {
  margin-top: 2px;
  font-size: 12px;
  color: var(--fg-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.win-annotate-popover textarea {
  width: 100%;
  box-sizing: border-box;
  resize: none;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--surface-2);
  color: var(--fg);
  font: inherit;
  font-size: 12.5px;
}

.win-annotate-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.win-annotate-btn {
  padding: 4px 10px;
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--fg);
  font-size: 12.5px;
  cursor: pointer;
}

.win-annotate-btn.primary {
  background: var(--fg);
  color: var(--bg);
}

.win-annotate-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

```
