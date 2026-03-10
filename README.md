# Div Picker

Pick any HTML element from a web page and paste it into Figma as fully editable design nodes — not screenshots.

## How it works

1. Click **Pick Element** in the Chrome extension
2. Hover and click any element on the page
3. Open the **Div Picker** plugin in Figma
4. Paste (Cmd+V) into the plugin and click **Convert to Figma**

Your element appears on the canvas with proper layout, typography, colors, images, and SVGs.

## What gets captured

- **Layout** — Flexbox, block flow, gap, padding, alignment, wrapping
- **Typography** — Font family, weight, size, line-height, letter-spacing, text transform
- **Colors** — Backgrounds, borders, text colors (including modern CSS formats like `oklch`)
- **Images** — Converted to base64 and embedded as Figma image fills
- **SVGs** — Inlined with resolved colors and stroke attributes
- **Shadows & gradients** — Box shadows and linear gradients
- **Border radius** — Per-corner support

## Project structure

```
div-picker-extension/   Chrome Extension (Manifest V3)
div-picker-plugin/      Figma Plugin
```

## Installation

### Chrome Extension
1. Go to `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked** → select the `div-picker-extension` folder

### Figma Plugin
1. Open Figma → Plugins → **Development** → **Import plugin from manifest**
2. Select `div-picker-plugin/manifest.json`

## Tech

Plain JavaScript, no build step, no dependencies. The extension captures computed styles via `getComputedStyle` and the plugin maps them to Figma's node API.
