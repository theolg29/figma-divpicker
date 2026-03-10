# Div Picker

Two-part tool: a Chrome extension picks HTML elements from any web page, and a Figma plugin converts them into fully editable Figma nodes (not screenshots).

## Project Structure

```
div-picker-extension/   # Chrome Extension (Manifest V3)
  manifest.json         # Permissions: activeTab, scripting, clipboardWrite
  popup.html/css/js     # Extension popup UI (dark theme, "Pick Element" button)
  content.js            # Core: element picker overlay, DOM extraction, style capture

div-picker-plugin/      # Figma Plugin
  manifest.json         # Figma plugin config (no network access needed)
  ui.html               # Plugin UI (paste zone textarea, "Convert to Figma" button)
  code.js               # Core: JSON → Figma node tree conversion
```

## How It Works

1. Extension injects `content.js` into the active tab
2. User hovers/clicks to pick an element — purple overlay shows selection
3. `extractNode()` recursively captures the full DOM subtree with computed styles as JSON
4. JSON is copied to clipboard
5. In Figma, user pastes into the plugin's textarea, clicks "Convert to Figma"
6. `code.js` builds the Figma node tree: frames, text, images, SVGs with proper layout

## Key Technical Details

### Extension (content.js)
- **Color normalization**: Uses canvas-based conversion (`normalizeColor()`) to handle modern CSS colors (`oklch()`, `color(srgb ...)`) → `rgb()`/`rgba()`
- **Font cleaning**: `cleanFontFamily()` strips Next.js obfuscated names (`__Inter_abc123` → `Inter`)
- **SVG resolution**: `resolveSvgColors()` inlines computed CSS into SVG attributes, resolves `currentColor`
- **Image capture**: Canvas first, then `fetch()` fallback for cross-origin images → base64
- **Multi-line detection**: `_isMultiLine` flag via `height > lineHeight * 1.4`
- Double-injection guard via `window.__divPickerActive`

### Plugin (code.js)
- **Font matching**: `figma.listAvailableFontsAsync()` → case-insensitive partial matching with weight bucket system (WEIGHT_VARIANTS map). Falls back to Inter.
- **Layout mapping**: CSS `display: flex` → Figma auto-layout. CSS `display: block` with children → VERTICAL auto-layout. Handles gap, justify, align, wrap, padding.
- **Child sizing**: `flexGrow > 0` → FILL on primary axis. `align-items: stretch` → FILL on cross axis. Block children → FILL horizontal.
- **Text sizing**: Single-line → `WIDTH_AND_HEIGHT` (no wrapping). Multi-line → `HEIGHT` (fixed width, wraps).
- **Non-flex fallback**: Absolute positioning via bounding rect offsets
- **Color parsing**: Supports `rgb()`, `rgba()`, modern space-separated `rgb()`, `color(srgb ...)`, hex

## Code Conventions

- Extension code uses modern JS (const/let, arrow functions, async/await)
- Plugin code uses ES5-compatible JS (`var`, `function`, `.indexOf()`) — Figma's JS engine has limited support
- No build step, no dependencies — both projects are plain JS
- No `console.log` in production code (use only during active debugging, remove before committing)

## Common Pitfalls

- Figma's JS engine requires `catch (e)` — bare `catch {}` is a syntax error
- `navigator.clipboard.readText()` is undefined in Figma plugin iframes — use textarea paste capture instead
- Figma `layoutSizingHorizontal/Vertical = 'FILL'` only works on children of auto-layout frames
- `figma.createNodeFromSvg()` can fail on malformed SVG — always wrap with try/catch and provide a rectangle fallback
- SVG attributes are unitless — strip "px" suffix when inlining computed CSS values
