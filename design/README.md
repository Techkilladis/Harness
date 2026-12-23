# Design Frames

This folder holds standalone HTML design frames rendered on the Harness Canvas.

- Each `*.html` file in this folder is a Frame (no build step required).
- Declare a Frame's width with `<meta name="harness:frame" content="width=390">` (defaults to `1440`). Height fits the content automatically.
- Link shared CSS custom properties from `tokens.css`: `<link rel="stylesheet" href="tokens.css">`.
- Frame positions live in `board.json` and are committed alongside the Frames.
