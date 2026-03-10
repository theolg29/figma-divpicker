/**
 * content.js — Div Picker content script.
 *
 * Injected on demand by the popup. Activates an element-picker overlay,
 * captures the full DOM subtree with computed styles, and copies the
 * result as JSON to the clipboard for consumption by a Figma plugin.
 */

(() => {
  "use strict";

  // Guard against double-injection
  if (window.__divPickerActive) return;
  window.__divPickerActive = true;

  // ────────────────────────────────────────────
  // Constants
  // ────────────────────────────────────────────

  /** Tags that should be skipped during extraction. */
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "LINK", "META", "HEAD",
  ]);

  /** CSS properties we capture from getComputedStyle. */
  const STYLE_KEYS = [
    "width", "height",
    "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "marginTop", "marginRight", "marginBottom", "marginLeft",
    "backgroundColor", "color", "opacity",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
    "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor",
    "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius",
    "borderStyle",
    "display", "flexDirection", "justifyContent", "alignItems", "gap",
    "flexGrow", "flexShrink", "flexBasis", "alignSelf",
    "fontSize", "fontFamily", "fontWeight", "lineHeight", "letterSpacing",
    "textAlign", "textDecoration", "textTransform",
    "boxShadow", "backgroundImage",
    "overflow", "position", "flexWrap",
  ];

  // ────────────────────────────────────────────
  // Overlay UI
  // ────────────────────────────────────────────

  /** The highlight overlay that follows the hovered element. */
  const overlay = document.createElement("div");
  overlay.id = "__divPickerOverlay";
  Object.assign(overlay.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "2147483647",
    border: "2px solid #7c5cfc",
    backgroundColor: "rgba(124, 92, 252, 0.08)",
    transition: "top .06s, left .06s, width .06s, height .06s",
    borderRadius: "3px",
    display: "none",
  });

  /** Small tooltip showing tag + class near the hovered element. */
  const tooltip = document.createElement("div");
  Object.assign(tooltip.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "2147483647",
    background: "#1e1e1e",
    color: "#fff",
    fontSize: "11px",
    fontFamily: "monospace",
    padding: "3px 8px",
    borderRadius: "4px",
    whiteSpace: "nowrap",
    display: "none",
    maxWidth: "350px",
    overflow: "hidden",
    textOverflow: "ellipsis",
  });

  document.documentElement.appendChild(overlay);
  document.documentElement.appendChild(tooltip);

  // ────────────────────────────────────────────
  // Picker event handlers
  // ────────────────────────────────────────────

  let hoveredEl = null;

  function onMouseMove(e) {
    const target = e.target;
    if (
      target === overlay ||
      target === tooltip ||
      target === document.documentElement
    ) return;

    hoveredEl = target;
    const rect = target.getBoundingClientRect();

    // Position overlay
    Object.assign(overlay.style, {
      display: "block",
      top: rect.top + "px",
      left: rect.left + "px",
      width: rect.width + "px",
      height: rect.height + "px",
    });

    // Build tooltip label: tag.class1.class2
    const tag = target.tagName.toLowerCase();
    const cls = target.className && typeof target.className === "string"
      ? "." + target.className.trim().split(/\s+/).join(".")
      : "";
    const label = tag + cls;

    tooltip.textContent = label;
    Object.assign(tooltip.style, {
      display: "block",
      top: Math.max(0, rect.top - 26) + "px",
      left: rect.left + "px",
    });
  }

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (!hoveredEl) return;
    captureElement(hoveredEl);
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      cleanup();
      sendStatus("cancelled");
    }
  }

  /** Block all click-like events during picking. */
  function blockEvent(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  // Attach listeners (capture phase so we intercept before the page)
  document.addEventListener("mousemove", onMouseMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("mousedown", blockEvent, true);
  document.addEventListener("mouseup", blockEvent, true);
  document.addEventListener("pointerdown", blockEvent, true);
  document.addEventListener("pointerup", blockEvent, true);
  document.addEventListener("keydown", onKeyDown, true);

  // ────────────────────────────────────────────
  // Cleanup
  // ────────────────────────────────────────────

  function cleanup() {
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("mousedown", blockEvent, true);
    document.removeEventListener("mouseup", blockEvent, true);
    document.removeEventListener("pointerdown", blockEvent, true);
    document.removeEventListener("pointerup", blockEvent, true);
    document.removeEventListener("keydown", onKeyDown, true);
    overlay.remove();
    tooltip.remove();
    window.__divPickerActive = false;
  }

  // ────────────────────────────────────────────
  // Status messaging
  // ────────────────────────────────────────────

  function sendStatus(status, message) {
    try {
      chrome.runtime.sendMessage({ type: "DIV_PICKER_STATUS", status, message });
    } catch (_) {
      // Popup may already be closed — that's fine.
    }
  }

  // ────────────────────────────────────────────
  // Image → base64
  // ────────────────────────────────────────────

  /**
   * Convert an <img> element to a base64 data-URL via an offscreen canvas.
   * Returns null for cross-origin images that taint the canvas.
   */
  async function imageToBase64(img) {
    // Try 1: canvas (works for same-origin and CORS-enabled images)
    try {
      if (!img.complete) {
        await new Promise((resolve, reject) => {
          img.addEventListener("load", resolve, { once: true });
          img.addEventListener("error", reject, { once: true });
        });
      }
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w === 0 || h === 0) throw new Error("no dimensions");

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0);
      return canvas.toDataURL("image/png");
    } catch (_) {
      // Canvas failed — try fetch fallback
    }

    // Try 2: fetch the image URL directly and convert blob to base64
    try {
      const url = img.src || img.currentSrc;
      if (!url || url.startsWith("data:")) return null;
      const resp = await fetch(url, { credentials: "omit" });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (_) {
      return null;
    }
  }

  // ────────────────────────────────────────────
  // DOM extraction
  // ────────────────────────────────────────────

  /**
   * Determine the Figma-friendly node type for an element.
   */
  function nodeType(el) {
    const tag = el.tagName;
    if (tag === "IMG") return "image";
    if (tag === "SVG" || tag === "svg" || el instanceof SVGElement) return "svg";
    return "frame";
  }

  /**
   * Check if an element should be skipped.
   */
  function shouldSkip(el) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return true;
    return false;
  }

  /**
   * Clean up font-family: resolve obfuscated names from Next.js / Webpack
   * e.g. "__Inter_abc123", "__Inter_Fallback_def" → "Inter"
   */
  function cleanFontFamily(raw) {
    if (!raw) return raw;
    return raw.split(",").map(f => {
      let name = f.trim().replace(/^["']|["']$/g, "");
      // Next.js pattern: __FontName_hash or __Font_Name_Fallback_hash
      if (name.startsWith("__")) {
        name = name
          .replace(/^__/, "")           // remove leading __
          .replace(/_[a-f0-9]{6,}$/i, "") // remove trailing hash
          .replace(/_Fallback$/i, "")   // remove _Fallback suffix
          .replace(/_/g, " ");          // underscores to spaces
      }
      return name;
    }).join(", ");
  }

  /**
   * Convert any CSS color string to classic rgb()/rgba() format
   * by painting it on a temporary canvas context.
   */
  const _colorCanvas = document.createElement("canvas");
  _colorCanvas.width = 1;
  _colorCanvas.height = 1;
  const _colorCtx = _colorCanvas.getContext("2d");

  function normalizeColor(cssColor) {
    if (!cssColor || cssColor === "transparent" || cssColor === "rgba(0, 0, 0, 0)") return cssColor;
    // Already in rgb/rgba format → skip
    if (cssColor.startsWith("rgb")) return cssColor;
    // Use canvas to convert any CSS color to rgba
    try {
      _colorCtx.clearRect(0, 0, 1, 1);
      _colorCtx.fillStyle = cssColor;
      _colorCtx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = _colorCtx.getImageData(0, 0, 1, 1).data;
      if (a === 0) return "rgba(0, 0, 0, 0)";
      return a === 255
        ? `rgb(${r}, ${g}, ${b})`
        : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
    } catch (_) {
      return cssColor;
    }
  }

  /** Color-related CSS properties that need normalization */
  const COLOR_KEYS = new Set([
    "backgroundColor", "color",
    "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor",
  ]);

  function extractStyles(el) {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const styles = {};
    for (const key of STYLE_KEYS) {
      let val = cs[key];
      // Normalize colors to rgb()/rgba() so the Figma plugin can parse them
      if (COLOR_KEYS.has(key) && val) {
        val = normalizeColor(val);
      }
      styles[key] = val;
    }
    // Clean up font-family names
    styles.fontFamily = cleanFontFamily(styles.fontFamily);
    // Normalize colors inside boxShadow string
    if (styles.boxShadow && styles.boxShadow !== "none") {
      styles.boxShadow = styles.boxShadow.replace(
        /color\([^)]+\)|oklch\([^)]+\)/gi,
        (match) => normalizeColor(match)
      );
    }
    // Use bounding rect as a more reliable width/height source
    styles.width = rect.width + "px";
    styles.height = rect.height + "px";
    // Absolute position on screen (used to compute relative offsets in the plugin)
    styles._boundingTop = rect.top;
    styles._boundingLeft = rect.left;
    // Detect multi-line text: compare element height with line-height
    const lh = parseFloat(cs.lineHeight);
    if (!isNaN(lh) && lh > 0) {
      styles._isMultiLine = rect.height > lh * 1.4;
    } else {
      // If lineHeight is "normal", estimate ~1.2 * fontSize
      const fs = parseFloat(cs.fontSize) || 16;
      styles._isMultiLine = rect.height > fs * 1.2 * 1.4;
    }
    return styles;
  }

  /**
   * Resolve SVG colors: replace "currentColor" with the actual computed color,
   * and inline any CSS-driven fill/stroke attributes that aren't in the markup.
   */
  function resolveSvgColors(svgEl) {
    // Clone so we don't mutate the live DOM
    const clone = svgEl.cloneNode(true);
    const computedColor = getComputedStyle(svgEl).color;

    // Replace currentColor everywhere in the clone
    const allEls = clone.querySelectorAll("*");
    const process = (el, originalEl) => {
      const cs = originalEl ? getComputedStyle(originalEl) : null;

      // Handle fill
      const fill = el.getAttribute("fill");
      if (fill === "currentColor" || fill === "CurrentColor") {
        el.setAttribute("fill", computedColor);
      } else if (!fill && cs) {
        const cssFill = cs.fill;
        if (cssFill && cssFill !== "none" && cssFill !== "rgb(0, 0, 0)") {
          el.setAttribute("fill", cssFill);
        }
      }

      // Handle stroke
      const stroke = el.getAttribute("stroke");
      if (stroke === "currentColor" || stroke === "CurrentColor") {
        el.setAttribute("stroke", computedColor);
      } else if (!stroke && cs) {
        const cssStroke = cs.stroke;
        if (cssStroke && cssStroke !== "none") {
          el.setAttribute("stroke", cssStroke);
        }
      }

      // Handle SVG presentation attributes driven by CSS
      // ALWAYS override with computed value — CSS takes priority over SVG attributes
      if (cs) {
        const svgAttrs = [
          "stroke-width", "stroke-linecap", "stroke-linejoin",
          "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
          "fill-opacity", "fill-rule", "clip-rule", "opacity",
        ];
        for (const attr of svgAttrs) {
          const val = cs.getPropertyValue(attr);
          if (val && val !== "none") {
            // SVG attributes are unitless — strip "px"
            el.setAttribute(attr, val.replace("px", ""));
          }
        }
      }
    };

    // Process the root <svg> element itself
    const svgFill = clone.getAttribute("fill");
    if (svgFill === "currentColor" || svgFill === "CurrentColor") {
      clone.setAttribute("fill", computedColor);
    }
    if (!svgFill) {
      // Many icon sets use CSS color inheritance without explicit fill
      clone.setAttribute("fill", computedColor);
    }

    // Process all child elements
    const origChildren = svgEl.querySelectorAll("*");
    allEls.forEach((el, i) => {
      process(el, origChildren[i] || null);
    });

    // Also do a string-level replacement for any remaining currentColor
    let html = clone.outerHTML;
    html = html.replace(/currentColor/gi, computedColor);

    return html;
  }

  /**
   * Recursively extract an element and its subtree.
   * @param {Element} el
   * @returns {Promise<object|null>}
   */
  async function extractNode(el) {
    if (!(el instanceof Element)) return null;
    if (shouldSkip(el)) return null;

    const tag = el.tagName.toLowerCase();
    const type = nodeType(el);
    const styles = extractStyles(el);

    const node = {
      tag,
      type,
      text: null,
      src: null,
      svgContent: null,
      children: [],
      styles,
    };

    // ── SVG ──
    if (type === "svg") {
      node.svgContent = resolveSvgColors(el);
      return node;
    }

    // ── Image ──
    if (type === "image") {
      node.src = await imageToBase64(el);
      return node;
    }

    // ── Children ──
    const childNodes = el.childNodes;

    // Check if the element contains only text (no element children)
    const elementChildren = Array.from(el.children).filter(
      (c) => !SKIP_TAGS.has(c.tagName)
    );

    const hasOnlyText =
      elementChildren.length === 0 &&
      el.textContent.trim().length > 0;

    if (hasOnlyText) {
      node.type = "text";
      node.text = el.textContent.trim();
      return node;
    }

    // Mixed content: iterate childNodes to preserve text-node ordering
    for (const child of childNodes) {
      // Element node
      if (child.nodeType === Node.ELEMENT_NODE) {
        const extracted = await extractNode(child);
        if (extracted) node.children.push(extracted);
        continue;
      }

      // Text node (inside a mixed-content parent)
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent.trim();
        if (text.length === 0) continue;

        // Create a virtual text child, inheriting parent text styles
        const parentCs = getComputedStyle(el);
        node.children.push({
          tag: "#text",
          type: "text",
          text,
          src: null,
          svgContent: null,
          children: [],
          styles: {
            width: "auto",
            height: "auto",
            paddingTop: "0px", paddingRight: "0px",
            paddingBottom: "0px", paddingLeft: "0px",
            marginTop: "0px", marginRight: "0px",
            marginBottom: "0px", marginLeft: "0px",
            backgroundColor: "rgba(0, 0, 0, 0)",
            color: normalizeColor(parentCs.color),
            opacity: parentCs.opacity,
            borderTopWidth: "0px", borderRightWidth: "0px",
            borderBottomWidth: "0px", borderLeftWidth: "0px",
            borderTopColor: "rgba(0, 0, 0, 0)",
            borderRightColor: "rgba(0, 0, 0, 0)",
            borderBottomColor: "rgba(0, 0, 0, 0)",
            borderLeftColor: "rgba(0, 0, 0, 0)",
            borderTopLeftRadius: "0px", borderTopRightRadius: "0px",
            borderBottomRightRadius: "0px", borderBottomLeftRadius: "0px",
            borderStyle: "none",
            display: "inline", flexDirection: "row",
            justifyContent: "normal", alignItems: "normal", gap: "normal",
            flexGrow: "0", flexShrink: "1", flexBasis: "auto",
            alignSelf: "auto", flexWrap: "nowrap",
            fontSize: parentCs.fontSize,
            fontFamily: cleanFontFamily(parentCs.fontFamily),
            fontWeight: parentCs.fontWeight,
            lineHeight: parentCs.lineHeight,
            letterSpacing: parentCs.letterSpacing,
            textAlign: parentCs.textAlign,
            textDecoration: parentCs.textDecoration,
            textTransform: parentCs.textTransform,
            boxShadow: "none",
            backgroundImage: "none",
            overflow: "visible",
            position: "static",
          },
        });
      }
    }

    return node;
  }

  // ────────────────────────────────────────────
  // Capture + copy
  // ────────────────────────────────────────────

  /**
   * Flash an element green briefly to confirm capture.
   */
  function flashConfirmation(el) {
    const prev = el.style.outline;
    el.style.outline = "3px solid #4cd964";
    setTimeout(() => {
      el.style.outline = prev;
    }, 600);
  }

  /**
   * Main capture flow: extract, serialise, copy, notify, cleanup.
   */
  async function captureElement(el) {
    cleanup(); // Remove picker immediately so it doesn't interfere

    try {
      const tree = await extractNode(el);
      if (!tree) {
        sendStatus("error", "Element could not be extracted");
        return;
      }

      const json = JSON.stringify(tree, null, 2);
      await navigator.clipboard.writeText(json);

      flashConfirmation(el);
      sendStatus("picked");
    } catch (err) {
      console.error("[Div Picker] Capture failed:", err);
      sendStatus("error", "Capture failed: " + err.message);
    }
  }
})();
