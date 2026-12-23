# Design

Architecture, visual system, and technical decisions for Harness.

## Architecture

_TBD — outline core modules, boundaries, and data flow._

## Design tokens / UI

**Direction: "Gallery, calm".** Monochrome, airy and low-density. Surfaces are separated by fill, not borders; corners are rounded and buttons are pills; the chrome stays quiet so the Stage and the chat carry the weight. Layout is B2 Docked Minimal (see GLOSSARY.md: Dock, Tray). Decided in [What is Harness's visual design system beyond the B2 layout?](https://github.com/Techkilladis/Harness/issues/12); reference prototype: `prototypes/design-system.prototype.html?variant=D` on the `prototype/design-system` branch.

### Colour

Only black, white and greys. Theme follows Windows, with a toggle.

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg` | `#000` | `#fff` | window, Stage, composer, inset blocks |
| `surface` | `#0a0a0a` | `#fafafa` | Dock |
| `surface-2` | `#161616` | `#f1f1f1` | user messages, cards, pills, tab track |
| `border` | `#1f1f1f` | `#ebebeb` | rare: Dock edge, tool-call rail |
| `hover` | `#1a1a1a` | `#f0f0f0` | hover fill |
| `fg` | `#ededed` | `#0a0a0a` | primary text, inverted surfaces |
| `fg-2` | `#a1a1a1` | `#666` | secondary text |
| `fg-3` | `#666` | `#a3a3a3` | meta, placeholders, idle controls |

The **only** colours: Agent identity dots (Claude `#d97757`, Codex `#3fa37a`, Antigravity `#4c7df0`), diff and Approve/Deny (`add` `#3fb950` / `#1a7f37`, `del` `#f85149` / `#cf222e`, diff line tints at 13% / 10%).

### Type

- **Geist** for UI, **Geist Mono** for paths, commands, code and diffs.
- Base 14 / 22. Session title 16 / 600 (−0.01em). Small and meta 12.5. Mono 12–12.5. Permission question 17 / 600.
- Hierarchy comes from size and weight, never colour. No uppercase-tracked labels.

### Space and shape

- 8px base unit. Panel padding 20px; 18px between messages; composer inset 12px from the Dock edges.
- Radius: 6 inline file refs · 8–10 controls · 12 tab track, tool output · 14 user message · 16 cards and Tray cards · 18 composer and permission card · 999 pills and buttons.
- Shadows only on things that float: the composer and Tray cards.

### Icons

Lucide, 16px, 1.5 stroke, round caps and joins, `currentColor`.

### Motion

- Default: 320ms spring `cubic-bezier(.34,1.4,.64,1)`.
- New messages rise 8px and fade in (500ms).
- Needs attention (permission card, Tray card): a soft pulsing ring, 2.2s.
- Working: a monochrome text shimmer, 1.8s.
- `prefers-reduced-motion` turns every animation off.

### Components

- **Agent tabs:** a segmented pill track at the top of each Dock area: identity dot + Agent name, the active tab raised onto `bg`.
- **Agent Panel header:** the Session name only (click to switch Sessions), plus `⋯` and minimize. Nothing else, except the small edge-signal pills when they apply ("Overlap", inverted; "Untested version", `surface-2`).
- **Composer:** a floating rounded card. Bottom row: `@` on the left; on the right, model + effort as one quiet text button (`Opus 5.5 · High`), permission mode as a shield icon (mode in its tooltip), and a round Send. Controls sit at `fg-3` until hovered. `/` commands are typed, not buttoned.
- **Stage toolbar:** Target App | Canvas switch, reload / Restart, URL pill (detected-URL dropdown) or device/window picker, Target App switcher, **Annotate**, **Record**, Console toggle, Dock toggle. Annotate and Record live only here; there is no standalone Snapshot button. Annotations and Recordings attach as chips to the target Agent Panel's composer.
- **User message:** `surface-2` block, radius 14, indented 36px from the left. File refs are mono chips; Annotations are numbered round badges.
- **Tool calls:** grouped and collapsed by default ("Explored 3 files · 0.4s ⌄"); expanded, they list on a thin left rail with icon, verb, mono argument and meta; each row expands to a mono output block.
- **Edit / diff:** a card with a header (pencil, mono path, `+n −n`), expanding to a unified diff on `bg` with tinted add/delete lines.
- **Plan:** a card with check circles; done items struck through in `fg-3`.
- **Permission card:** inverted (`fg` on `bg`), radius 18, pulsing ring. Small label, the question in 17/600, the command in a mono block, then a green **Approve** pill, an outlined red **Deny**, and a quiet "Approve for this session".
- **Turn summary:** a centred pill: "2 files changed +7 −4 [Review diff]".
- **Update card:** radius 16, in the bottom corner away from the Dock, above the Stage. A 14/600 title, what changed as a short list, then **Later** and an inverted primary pill (**Install**, **Restart now**). A thin monochrome bar shows the download.
- **Tray card:** Sonner-style, radius 16, shadowed, stacked with scale 0.94 / 0.88 and fanned on hover. Identity dot, Agent · Session, status, one line of detail; Approve/Deny pills when it needs approval.

## Key constraints

_TBD._
