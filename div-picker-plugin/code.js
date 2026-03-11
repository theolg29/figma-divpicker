// Div Picker — Figma Plugin
// Converts a JSON DOM tree (with computed styles) into editable Figma nodes.

var command = figma.command || 'clipboard';

// Tiny visible UI — clipboard needs a paste target, file needs a file picker.
// Real feedback comes from figma.notify().
figma.showUI(__html__, { width: 280, height: 44, themeColors: true });
figma.ui.postMessage({ type: 'init', command: command });

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

var _activeNotify = null;

figma.ui.onmessage = async function(msg) {
  if (msg.type === 'cancel') {
    figma.closePlugin();
    return;
  }
  if (msg.type === 'paste') {
    try {
      if (_activeNotify) _activeNotify.cancel();
      _activeNotify = figma.notify('Converting to Figma...', { timeout: 60000 });

      var node = await createNode(msg.data, null);

      if (_activeNotify) _activeNotify.cancel();

      if (!node) {
        figma.notify('No valid node data found.', { error: true });
        figma.closePlugin();
        return;
      }

      figma.currentPage.appendChild(node);

      var center = figma.viewport.center;
      node.x = center.x - node.width / 2;
      node.y = center.y - node.height / 2;

      figma.currentPage.selection = [node];
      figma.viewport.scrollAndZoomIntoView([node]);

      var fontReport = Object.keys(_fontsUsed).join(', ');
      var doneMsg = 'Element created on canvas';
      if (fontReport) doneMsg += ' — ' + fontReport;
      figma.notify(doneMsg, { timeout: 4000 });
      figma.closePlugin();
    } catch (e) {
      if (_activeNotify) _activeNotify.cancel();
      figma.notify('Error: ' + (e.message || String(e)), { error: true });
      figma.closePlugin();
    }
  }
};

// ---------------------------------------------------------------------------
// Node router
// ---------------------------------------------------------------------------

async function createNode(data, parentData) {
  if (!data) return null;

  switch (data.type) {
    case 'text':
      return await createTextNode(data, parentData);
    case 'image':
      return await createImageNode(data);
    case 'svg':
      return createSvgNode(data);
    case 'frame':
    default:
      return await createFrameNode(data, parentData);
  }
}

// ---------------------------------------------------------------------------
// Font loading — uses Figma's available fonts list for robust matching
// ---------------------------------------------------------------------------

var WEIGHT_VARIANTS = {
  100: ['Thin', 'Hairline'],
  200: ['Extra Light', 'ExtraLight', 'Ultra Light', 'UltraLight'],
  300: ['Light'],
  400: ['Regular', 'Normal', 'Book'],
  500: ['Medium'],
  600: ['Semi Bold', 'SemiBold', 'Semibold', 'Demi Bold', 'DemiBold'],
  700: ['Bold'],
  800: ['Extra Bold', 'ExtraBold', 'Ultra Bold', 'UltraBold'],
  900: ['Black', 'Heavy'],
};

// Cache of available fonts (loaded once)
var _availableFonts = null;
var _fontFamilyMap = null; // family name (lowercase) → [{ family, style }]
var _fontsUsed = {}; // track which fonts were loaded for debug

async function getAvailableFonts() {
  if (_availableFonts) return _availableFonts;
  _availableFonts = await figma.listAvailableFontsAsync();
  // Build a lookup map: lowercase family → array of { family, style }
  _fontFamilyMap = {};
  for (var i = 0; i < _availableFonts.length; i++) {
    var font = _availableFonts[i].fontName;
    var key = font.family.toLowerCase();
    if (!_fontFamilyMap[key]) _fontFamilyMap[key] = [];
    _fontFamilyMap[key].push(font);
  }
  return _availableFonts;
}

function getWeightBucket(weight) {
  var w = parseInt(weight) || 400;
  var bucket = Math.round(w / 100) * 100;
  if (bucket < 100) bucket = 100;
  if (bucket > 900) bucket = 900;
  return bucket;
}

// Find a font in available fonts by family name (case-insensitive, partial match)
function findFontFamily(name) {
  if (!_fontFamilyMap) return null;
  var lower = name.toLowerCase();

  // Exact match
  if (_fontFamilyMap[lower]) return _fontFamilyMap[lower];

  // Partial match: "Inter" matches "Inter", "Inter Display", etc.
  var keys = Object.keys(_fontFamilyMap);
  for (var i = 0; i < keys.length; i++) {
    if (keys[i] === lower || keys[i].indexOf(lower) === 0) {
      return _fontFamilyMap[keys[i]];
    }
  }

  return null;
}

// Find best style match for a given weight from a list of font styles
function findBestStyle(fontList, weight) {
  var bucket = getWeightBucket(weight);
  var variants = WEIGHT_VARIANTS[bucket] || ['Regular'];

  // Try exact style matches
  for (var v = 0; v < variants.length; v++) {
    for (var f = 0; f < fontList.length; f++) {
      if (fontList[f].style === variants[v]) return fontList[f];
    }
  }

  // Try case-insensitive match
  for (var v2 = 0; v2 < variants.length; v2++) {
    var lower = variants[v2].toLowerCase();
    for (var f2 = 0; f2 < fontList.length; f2++) {
      if (fontList[f2].style.toLowerCase() === lower) return fontList[f2];
    }
  }

  // Try partial match (e.g., "Bold" in "Bold Italic")
  for (var v3 = 0; v3 < variants.length; v3++) {
    for (var f3 = 0; f3 < fontList.length; f3++) {
      if (fontList[f3].style.indexOf(variants[v3]) !== -1) return fontList[f3];
    }
  }

  // Just return Regular or first available
  for (var f4 = 0; f4 < fontList.length; f4++) {
    if (fontList[f4].style === 'Regular') return fontList[f4];
  }
  return fontList[0];
}

async function loadFont(family, weight) {
  await getAvailableFonts();

  // Extract all font families from the CSS font-family string
  var families = (family || 'Inter').split(',').map(function(f) {
    return f.replace(/['"]/g, '').trim();
  }).filter(function(f) {
    return f && ['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui', '-apple-system', 'BlinkMacSystemFont'].indexOf(f) === -1;
  });

  // Try each CSS family name against available Figma fonts
  for (var i = 0; i < families.length; i++) {
    var fontsForFamily = findFontFamily(families[i]);
    if (fontsForFamily && fontsForFamily.length > 0) {
      var best = findBestStyle(fontsForFamily, weight);
      if (best) {
        try {
          await figma.loadFontAsync(best);
          _fontsUsed[best.family + ' ' + best.style] = true;
          return best;
        } catch (e) { /* try next */ }
      }
    }
  }
  // Fallback: Inter with correct weight
  var interFonts = findFontFamily('Inter');
  if (interFonts) {
    var bestInter = findBestStyle(interFonts, weight);
    if (bestInter) {
      try {
        await figma.loadFontAsync(bestInter);
        return bestInter;
      } catch (e) { /* last resort */ }
    }
  }

  await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
  return { family: 'Inter', style: 'Regular' };
}

// ---------------------------------------------------------------------------
// Layout detection helpers
// ---------------------------------------------------------------------------

// CSS block-level display values that stack children vertically
var BLOCK_DISPLAYS = ['block', 'list-item', 'flow-root'];

function isFlex(s) {
  return s.display === 'flex' || s.display === 'inline-flex';
}

function isGrid(s) {
  return s.display === 'grid' || s.display === 'inline-grid';
}

var TABLE_ROW_DISPLAYS = ['table-row'];
var TABLE_CONTAINER_DISPLAYS = [
  'table', 'inline-table',
  'table-row-group', 'table-header-group', 'table-footer-group',
];

function isTableRow(s) {
  return TABLE_ROW_DISPLAYS.indexOf(s.display) !== -1;
}

function isTableContainer(s) {
  return TABLE_CONTAINER_DISPLAYS.indexOf(s.display) !== -1;
}

function isBlock(s) {
  return BLOCK_DISPLAYS.indexOf(s.display) !== -1 || s.display === undefined;
}

// Determine layout info about a parent (for child sizing)
function getParentLayout(parentData) {
  if (!parentData || !parentData.styles) return null;
  var ps = parentData.styles;

  if (isFlex(ps)) {
    return {
      type: 'flex',
      direction: ps.flexDirection === 'column' ? 'VERTICAL' : 'HORIZONTAL',
      alignItems: ps.alignItems || 'stretch',
    };
  }

  if (isGrid(ps)) {
    return { type: 'grid', direction: 'HORIZONTAL', alignItems: 'normal' };
  }

  if (isTableRow(ps)) {
    return { type: 'table-row', direction: 'HORIZONTAL', alignItems: 'stretch' };
  }

  if (isTableContainer(ps)) {
    return { type: 'table-container', direction: 'VERTICAL', alignItems: 'stretch' };
  }

  if (isBlock(ps)) {
    return {
      type: 'block',
      direction: 'VERTICAL',
      alignItems: 'stretch', // block children always stretch horizontally
    };
  }

  return null;
}

// After appending a child to an auto-layout parent, set its sizing
function applyChildSizing(childNode, childData, parentData) {
  var layout = getParentLayout(parentData);
  if (!layout) return;

  var cs = childData.styles || {};
  var flexGrow = parseFloat(cs.flexGrow) || 0;
  var alignSelf = cs.alignSelf || '';
  var isTextNode = childData.type === 'text';
  var isMultiLine = cs._isMultiLine === true;

  if (layout.type === 'grid') {
    // Grid children keep their computed sizes from bounding rects
    return;
  }

  if (layout.type === 'table-row') {
    // Table cells stretch vertically within the row
    childNode.layoutSizingVertical = 'FILL';
    return;
  }

  if (layout.type === 'table-container') {
    // Table rows fill the container width
    childNode.layoutSizingHorizontal = 'FILL';
    return;
  }

  if (layout.type === 'block') {
    // In CSS block layout, children take 100% width by default
    childNode.layoutSizingHorizontal = 'FILL';
    // Multi-line text in block needs HEIGHT auto-resize with FILL width
    if (isTextNode && isMultiLine) {
      childNode.textAutoResize = 'HEIGHT';
    }
    return;
  }

  // Flex layout
  var isStretch = false;
  if (layout.alignItems === 'stretch' && (alignSelf === '' || alignSelf === 'auto' || alignSelf === 'stretch')) {
    isStretch = true;
  }

  if (layout.direction === 'HORIZONTAL') {
    if (flexGrow > 0) childNode.layoutSizingHorizontal = 'FILL';
    if (isStretch) childNode.layoutSizingVertical = 'FILL';
  } else {
    // VERTICAL flex
    if (flexGrow > 0) childNode.layoutSizingVertical = 'FILL';
    if (isStretch) childNode.layoutSizingHorizontal = 'FILL';

    // Multi-line text in vertical flex should fill width to wrap properly
    if (isTextNode && isMultiLine) {
      childNode.layoutSizingHorizontal = 'FILL';
      childNode.textAutoResize = 'HEIGHT';
    }
  }
}

// ---------------------------------------------------------------------------
// Text node
// ---------------------------------------------------------------------------

async function createTextNode(data, parentData) {
  var node = figma.createText();
  var s = data.styles || {};

  var font = await loadFont(s.fontFamily, s.fontWeight);
  node.fontName = font;

  var text = data.text || '';
  if (s.textTransform === 'uppercase') text = text.toUpperCase();
  else if (s.textTransform === 'lowercase') text = text.toLowerCase();
  node.characters = text;

  node.fontSize = parseFloat(s.fontSize) || 16;

  var color = parseColor(s.color);
  if (color) {
    node.fills = [{ type: 'SOLID', color: color.rgb, opacity: color.a }];
  }

  if (s.letterSpacing && s.letterSpacing !== 'normal') {
    var ls = parseFloat(s.letterSpacing);
    if (!isNaN(ls)) node.letterSpacing = { value: ls, unit: 'PIXELS' };
  }

  if (s.lineHeight && s.lineHeight !== 'normal') {
    var lh = parseFloat(s.lineHeight);
    if (!isNaN(lh)) node.lineHeight = { value: lh, unit: 'PIXELS' };
  }

  if (s.textDecoration) {
    if (s.textDecoration.includes('underline')) node.textDecoration = 'UNDERLINE';
    else if (s.textDecoration.includes('line-through')) node.textDecoration = 'STRIKETHROUGH';
  }

  var alignMap = { left: 'LEFT', center: 'CENTER', right: 'RIGHT', justify: 'JUSTIFIED' };
  node.textAlignHorizontal = alignMap[s.textAlign] || 'LEFT';

  // Text sizing strategy based on single-line vs multi-line detection.
  // Single-line text: WIDTH_AND_HEIGHT (auto width, no wrapping).
  //   → prevents text from wrapping due to font rendering differences.
  // Multi-line text: HEIGHT (fixed width, auto height, wraps).
  //   → the width will be set by FILL in the parent auto-layout.
  var isMultiLine = s._isMultiLine === true;
  var textWidth = parseFloat(s.width) || 0;

  if (isMultiLine && textWidth > 0) {
    // Multi-line: set width, let height auto-adjust for wrapping
    node.resize(textWidth, Math.max(node.height, 1));
    node.textAutoResize = 'HEIGHT';
  } else {
    // Single-line: let text take its natural width (prevents wrapping)
    node.textAutoResize = 'WIDTH_AND_HEIGHT';
  }

  return node;
}

// ---------------------------------------------------------------------------
// Image node
// ---------------------------------------------------------------------------

async function createImageNode(data) {
  var node = figma.createRectangle();
  var s = data.styles || {};

  var w = parseFloat(s.width) || 100;
  var h = parseFloat(s.height) || 100;
  node.resize(w, h);
  node.name = data.tag || 'img';

  if (data.src) {
    try {
      var base64 = data.src.split(',')[1];
      if (base64) {
        var bytes = figma.base64Decode(base64);
        var image = figma.createImage(bytes);
        node.fills = [{ type: 'IMAGE', imageHash: image.hash, scaleMode: 'FILL' }];
      } else {
        node.fills = [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 } }];
      }
    } catch (e) {
      node.fills = [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 } }];
    }
  }

  applyBorderRadius(node, s);
  return node;
}

// ---------------------------------------------------------------------------
// SVG node
// ---------------------------------------------------------------------------

function createSvgNode(data) {
  var s = data.styles || {};

  if (data.svgContent) {
    try {
      var node = figma.createNodeFromSvg(data.svgContent);
      var w = parseFloat(s.width) || node.width;
      var h = parseFloat(s.height) || node.height;
      node.resize(w, h);
      node.name = data.tag || 'svg';
      return node;
    } catch (e) {
      var rect = figma.createRectangle();
      rect.resize(parseFloat(s.width) || 24, parseFloat(s.height) || 24);
      rect.fills = [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 } }];
      rect.name = 'svg (fallback)';
      return rect;
    }
  }

  var placeholder = figma.createRectangle();
  placeholder.resize(parseFloat(s.width) || 24, parseFloat(s.height) || 24);
  placeholder.fills = [{ type: 'SOLID', color: { r: 0.85, g: 0.85, b: 0.85 } }];
  placeholder.name = 'svg (empty)';
  return placeholder;
}

// ---------------------------------------------------------------------------
// Frame node
// ---------------------------------------------------------------------------

async function createFrameNode(data, parentData) {
  var frame = figma.createFrame();
  var s = data.styles || {};

  // Dimensions
  var w = parseFloat(s.width) || 100;
  var h = parseFloat(s.height) || 100;
  frame.resize(w, h);

  // Name
  frame.name = data.tag || 'div';

  // Background
  var bg = parseColor(s.backgroundColor);
  if (bg && bg.a > 0) {
    frame.fills = [{ type: 'SOLID', color: bg.rgb, opacity: bg.a }];
  } else {
    frame.fills = [];
  }

  // Gradient
  if (s.backgroundImage && s.backgroundImage !== 'none' && s.backgroundImage.includes('linear-gradient')) {
    var gradient = parseLinearGradient(s.backgroundImage);
    if (gradient) frame.fills = [gradient];
  }

  // Opacity
  if (s.opacity && s.opacity !== '1') {
    frame.opacity = parseFloat(s.opacity);
  }

  // Border radius
  applyBorderRadius(frame, s);

  // Strokes
  var borderWidth = parseFloat(s.borderTopWidth) || 0;
  if (borderWidth > 0) {
    var borderColor = parseColor(s.borderTopColor);
    if (borderColor) {
      frame.strokes = [{ type: 'SOLID', color: borderColor.rgb, opacity: borderColor.a }];
      frame.strokeWeight = borderWidth;
    }
  }

  // Box shadow
  if (s.boxShadow && s.boxShadow !== 'none') {
    var effects = parseBoxShadows(s.boxShadow);
    if (effects.length > 0) frame.effects = effects;
  }

  // Clip content
  frame.clipsContent = (s.overflow === 'hidden' || s.overflow === 'scroll' || s.overflow === 'auto');

  // ── Layout mode ──
  var hasChildren = data.children && data.children.length > 0;
  var useAutoLayout = false;
  var layoutDirection = 'VERTICAL';
  var layoutType = 'none'; // flex | grid | table-row | table-container | block

  if (isFlex(s)) {
    useAutoLayout = true;
    layoutDirection = s.flexDirection === 'column' ? 'VERTICAL' : 'HORIZONTAL';
    layoutType = 'flex';
  } else if (isGrid(s) && hasChildren) {
    useAutoLayout = true;
    layoutDirection = 'HORIZONTAL';
    layoutType = 'grid';
  } else if (isTableRow(s) && hasChildren) {
    useAutoLayout = true;
    layoutDirection = 'HORIZONTAL';
    layoutType = 'table-row';
  } else if (isTableContainer(s) && hasChildren) {
    useAutoLayout = true;
    layoutDirection = 'VERTICAL';
    layoutType = 'table-container';
  } else if (isBlock(s) && hasChildren) {
    useAutoLayout = true;
    layoutDirection = 'VERTICAL';
    layoutType = 'block';
  }

  if (useAutoLayout) {
    frame.layoutMode = layoutDirection;
    frame.primaryAxisSizingMode = 'FIXED';
    frame.counterAxisSizingMode = 'FIXED';

    if (layoutType === 'flex') {
      // Gap
      frame.itemSpacing = parseFloat(s.gap) || 0;

      // Justify content
      var justifyMap = {
        'flex-start': 'MIN', 'start': 'MIN',
        'center': 'CENTER',
        'flex-end': 'MAX', 'end': 'MAX',
        'space-between': 'SPACE_BETWEEN',
      };
      frame.primaryAxisAlignItems = justifyMap[s.justifyContent] || 'MIN';

      // Align items (cross axis alignment, not stretch — stretch is per-child FILL)
      var counterAlignMap = {
        'flex-start': 'MIN', 'start': 'MIN',
        'center': 'CENTER',
        'flex-end': 'MAX', 'end': 'MAX',
        'stretch': 'MIN', 'baseline': 'MIN',
      };
      frame.counterAxisAlignItems = counterAlignMap[s.alignItems] || 'MIN';

      // Flex wrap
      if (s.flexWrap === 'wrap' || s.flexWrap === 'wrap-reverse') {
        frame.layoutWrap = 'WRAP';
      }
    } else if (layoutType === 'grid') {
      // CSS Grid → Figma HORIZONTAL wrap auto-layout
      frame.layoutWrap = 'WRAP';
      frame.itemSpacing = parseFloat(s.columnGap) || parseFloat(s.gap) || 0;
      frame.counterAxisSpacing = parseFloat(s.rowGap) || parseFloat(s.gap) || 0;
      frame.primaryAxisAlignItems = 'MIN';
      frame.counterAxisAlignItems = 'MIN';
    } else if (layoutType === 'table-row') {
      // Table row → horizontal, cells side by side
      frame.itemSpacing = 0;
      frame.primaryAxisAlignItems = 'MIN';
      frame.counterAxisAlignItems = 'MIN';
    } else if (layoutType === 'table-container') {
      // Table / tbody / thead → vertical, rows stacked
      frame.itemSpacing = 0;
      frame.primaryAxisAlignItems = 'MIN';
      frame.counterAxisAlignItems = 'MIN';
    } else {
      // Block layout: no gap, stack from top, children will FILL horizontally
      frame.itemSpacing = 0;
      frame.primaryAxisAlignItems = 'MIN';
      frame.counterAxisAlignItems = 'MIN';
    }

    // Padding (works with auto-layout)
    frame.paddingTop = parseFloat(s.paddingTop) || 0;
    frame.paddingRight = parseFloat(s.paddingRight) || 0;
    frame.paddingBottom = parseFloat(s.paddingBottom) || 0;
    frame.paddingLeft = parseFloat(s.paddingLeft) || 0;
  }

  // ── Children ──
  if (hasChildren) {
    for (var i = 0; i < data.children.length; i++) {
      var childData = data.children[i];
      var childNode = await createNode(childData, data);
      if (!childNode) continue;

      frame.appendChild(childNode);

      if (useAutoLayout) {
        applyChildSizing(childNode, childData, data);
      } else {
        // Absolute positioning fallback
        if (childData.styles) {
          var parentTop = s._boundingTop || 0;
          var parentLeft = s._boundingLeft || 0;
          var childTop = childData.styles._boundingTop || 0;
          var childLeft = childData.styles._boundingLeft || 0;
          childNode.x = childLeft - parentLeft;
          childNode.y = childTop - parentTop;
        }
      }
    }
  }

  return frame;
}

// ---------------------------------------------------------------------------
// Helper: Parse CSS color
// ---------------------------------------------------------------------------

function parseColor(cssColor) {
  if (!cssColor || cssColor === 'transparent' || cssColor === 'rgba(0, 0, 0, 0)') return null;

  // rgb(r, g, b) / rgba(r, g, b, a) — classic format
  var rgbaMatch = cssColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/);
  if (rgbaMatch) {
    return {
      rgb: {
        r: parseInt(rgbaMatch[1]) / 255,
        g: parseInt(rgbaMatch[2]) / 255,
        b: parseInt(rgbaMatch[3]) / 255,
      },
      a: rgbaMatch[4] !== undefined ? parseFloat(rgbaMatch[4]) : 1,
    };
  }

  // rgb(r g b) / rgb(r g b / a) — modern space-separated format (Chrome 122+)
  var modernRgb = cssColor.match(/rgba?\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+%?)\s*)?\)/);
  if (modernRgb) {
    var r = parseFloat(modernRgb[1]);
    var g = parseFloat(modernRgb[2]);
    var b = parseFloat(modernRgb[3]);
    // Values could be 0-255 or 0-1 depending on browser
    if (r > 1 || g > 1 || b > 1) { r /= 255; g /= 255; b /= 255; }
    var aVal = 1;
    if (modernRgb[4] !== undefined) {
      aVal = modernRgb[4].includes('%') ? parseFloat(modernRgb[4]) / 100 : parseFloat(modernRgb[4]);
    }
    return { rgb: { r: r, g: g, b: b }, a: aVal };
  }

  // color(srgb r g b) / color(srgb r g b / a) — modern CSS Color Level 4
  var srgbMatch = cssColor.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/);
  if (srgbMatch) {
    return {
      rgb: {
        r: parseFloat(srgbMatch[1]),
        g: parseFloat(srgbMatch[2]),
        b: parseFloat(srgbMatch[3]),
      },
      a: srgbMatch[4] !== undefined ? parseFloat(srgbMatch[4]) : 1,
    };
  }

  // Hex colors
  var hexMatch = cssColor.match(/^#([0-9a-fA-F]{3,8})$/);
  if (hexMatch) {
    var hex = hexMatch[1];
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    return {
      rgb: {
        r: parseInt(hex.substr(0, 2), 16) / 255,
        g: parseInt(hex.substr(2, 2), 16) / 255,
        b: parseInt(hex.substr(4, 2), 16) / 255,
      },
      a: hex.length === 8 ? parseInt(hex.substr(6, 2), 16) / 255 : 1,
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Helper: Apply border radius
// ---------------------------------------------------------------------------

function applyBorderRadius(node, styles) {
  var tl = parseFloat(styles.borderTopLeftRadius) || 0;
  var tr = parseFloat(styles.borderTopRightRadius) || 0;
  var br = parseFloat(styles.borderBottomRightRadius) || 0;
  var bl = parseFloat(styles.borderBottomLeftRadius) || 0;

  if (tl === tr && tr === br && br === bl) {
    node.cornerRadius = tl;
  } else {
    node.topLeftRadius = tl;
    node.topRightRadius = tr;
    node.bottomRightRadius = br;
    node.bottomLeftRadius = bl;
  }
}

// ---------------------------------------------------------------------------
// Helper: Parse box-shadow
// ---------------------------------------------------------------------------

function parseBoxShadows(shadowStr) {
  var effects = [];
  var shadows = shadowStr.split(/,(?![^(]*\))/);

  for (var i = 0; i < shadows.length; i++) {
    var trimmed = shadows[i].trim();
    if (trimmed === 'none') continue;

    var isInset = trimmed.includes('inset');
    var clean = trimmed.replace('inset', '').trim();

    var rgbaMatch = clean.match(/rgba?\([^)]+\)/);
    var hexMatch = !rgbaMatch ? clean.match(/#[0-9a-fA-F]{3,8}/) : null;
    var colorStr = rgbaMatch ? rgbaMatch[0] : (hexMatch ? hexMatch[0] : null);
    var color = colorStr ? parseColor(colorStr) : { rgb: { r: 0, g: 0, b: 0 }, a: 0.25 };

    var withoutColor = clean.replace(/rgba?\([^)]+\)/, '').replace(/#[0-9a-fA-F]{3,8}/, '').trim();
    var parts = withoutColor.split(/\s+/);
    var values = [];
    for (var j = 0; j < parts.length; j++) {
      var v = parseFloat(parts[j]);
      if (!isNaN(v)) values.push(v);
    }

    if (values.length >= 2 && color) {
      effects.push({
        type: isInset ? 'INNER_SHADOW' : 'DROP_SHADOW',
        color: { r: color.rgb.r, g: color.rgb.g, b: color.rgb.b, a: color.a },
        offset: { x: values[0], y: values[1] },
        radius: values[2] || 0,
        spread: values[3] || 0,
        visible: true,
        blendMode: 'NORMAL',
      });
    }
  }

  return effects;
}

// ---------------------------------------------------------------------------
// Helper: Parse linear-gradient
// ---------------------------------------------------------------------------

function parseLinearGradient(bgImage) {
  var match = bgImage.match(/linear-gradient\(([^)]+(?:\([^)]*\))*[^)]*)\)/);
  if (!match) return null;

  var inner = match[1];
  var parts = inner.split(/,(?![^(]*\))/);
  var angle = 180;
  var colorStops = parts;

  var firstPart = parts[0].trim();
  var angleMatch = firstPart.match(/^(\d+)deg$/);
  if (angleMatch) {
    angle = parseInt(angleMatch[1]);
    colorStops = parts.slice(1);
  } else if (firstPart.startsWith('to ')) {
    if (firstPart.includes('right')) angle = 90;
    else if (firstPart.includes('left')) angle = 270;
    else if (firstPart.includes('top')) angle = 0;
    else if (firstPart.includes('bottom')) angle = 180;
    colorStops = parts.slice(1);
  }

  var rad = (angle - 90) * Math.PI / 180;
  var gradientStops = [];

  for (var i = 0; i < colorStops.length; i++) {
    var stop = colorStops[i].trim();
    var colorMatch = stop.match(/rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}/);
    var posMatch = stop.match(/([\d.]+)%/);
    var stopColor = colorMatch ? parseColor(colorMatch[0]) : null;
    var position = posMatch ? parseFloat(posMatch[1]) / 100 : i / Math.max(colorStops.length - 1, 1);

    gradientStops.push({
      color: stopColor
        ? { r: stopColor.rgb.r, g: stopColor.rgb.g, b: stopColor.rgb.b, a: stopColor.a }
        : { r: 0, g: 0, b: 0, a: 1 },
      position: position,
    });
  }

  if (gradientStops.length < 2) return null;

  return {
    type: 'GRADIENT_LINEAR',
    gradientTransform: [
      [Math.cos(rad), Math.sin(rad), 0.5 - Math.cos(rad) * 0.5 - Math.sin(rad) * 0.5],
      [-Math.sin(rad), Math.cos(rad), 0.5 + Math.sin(rad) * 0.5 - Math.cos(rad) * 0.5],
    ],
    gradientStops: gradientStops,
  };
}
