/**
 * content.js — Div Picker content script.
 *
 * Injected on demand by the popup. Activates an element-picker overlay,
 * captures the full DOM subtree with computed styles, and copies the
 * result as JSON to the clipboard for consumption by a Figma plugin.
 */

(() => {
  "use strict";

  // Guard against double-injection of the script itself.
  // The mode message listener persists so the popup can re-trigger modes.
  if (window.__divPickerInjected) {
    return;
  }
  window.__divPickerInjected = true;

  // ────────────────────────────────────────────
  // Constants
  // ────────────────────────────────────────────

  const ACCENT = "#3b82f6";
  const ACCENT_BG = "rgba(59, 130, 246, 0.08)";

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
    "gridTemplateColumns", "columnGap", "rowGap",
  ];

  // ────────────────────────────────────────────
  // In-page toast (spinner / success feedback)
  // ────────────────────────────────────────────

  let toastEl = null;

  function showToast(text, state) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "__divPickerToast";
      document.documentElement.appendChild(toastEl);
    }

    const checkSvg = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3.5 8.5l3 3 6-7" stroke="#34d399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const downloadSvg = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 2v8m0 0l-3-3m3 3l3-3M3 12h10" stroke="#34d399" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    let icon = checkSvg;
    if (state === "downloaded") icon = downloadSvg;

    toastEl.innerHTML = icon + `<span>${text}</span>`;

    Object.assign(toastEl.style, {
      position: "fixed",
      bottom: "20px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      display: "flex",
      alignItems: "center",
      gap: "8px",
      padding: "10px 18px",
      background: "#1a1a1f",
      color: "#e0e0e8",
      fontSize: "13px",
      fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, sans-serif",
      fontWeight: "500",
      borderRadius: "10px",
      border: "1px solid #2a2a30",
      boxShadow: "0 4px 24px rgba(0,0,0,0.5)",
      opacity: "1",
      transition: "opacity 0.3s",
      pointerEvents: "none",
    });
  }

  function hideToast() {
    if (toastEl) {
      toastEl.style.opacity = "0";
      setTimeout(() => {
        if (toastEl) { toastEl.remove(); toastEl = null; }
      }, 300);
    }
  }

  // ────────────────────────────────────────────
  // Picker mode (overlay + click selection)
  // ────────────────────────────────────────────

  let overlay, tooltip, hoveredEl;

  function startPicker() {
    if (window.__divPickerActive) return;
    window.__divPickerActive = true;

    overlay = document.createElement("div");
    overlay.id = "__divPickerOverlay";
    Object.assign(overlay.style, {
      position: "fixed",
      pointerEvents: "none",
      zIndex: "2147483647",
      border: "2px solid " + ACCENT,
      backgroundColor: ACCENT_BG,
      transition: "top .06s, left .06s, width .06s, height .06s",
      borderRadius: "3px",
      display: "none",
    });

    tooltip = document.createElement("div");
    Object.assign(tooltip.style, {
      position: "fixed",
      pointerEvents: "none",
      zIndex: "2147483647",
      background: "#1a1a1f",
      color: "#e0e0e8",
      fontSize: "11px",
      fontFamily: "-apple-system, BlinkMacSystemFont, monospace",
      padding: "3px 8px",
      borderRadius: "4px",
      border: "1px solid #2a2a30",
      whiteSpace: "nowrap",
      display: "none",
      maxWidth: "350px",
      overflow: "hidden",
      textOverflow: "ellipsis",
    });

    document.documentElement.appendChild(overlay);
    document.documentElement.appendChild(tooltip);

    hoveredEl = null;

    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("mousedown", blockEvent, true);
    document.addEventListener("mouseup", blockEvent, true);
    document.addEventListener("pointerdown", blockEvent, true);
    document.addEventListener("pointerup", blockEvent, true);
    document.addEventListener("keydown", onKeyDown, true);
  }

  function onMouseMove(e) {
    const target = e.target;
    if (
      target === overlay ||
      target === tooltip ||
      target === toastEl ||
      target === document.documentElement
    ) return;

    hoveredEl = target;
    const rect = target.getBoundingClientRect();

    Object.assign(overlay.style, {
      display: "block",
      top: rect.top + "px",
      left: rect.left + "px",
      width: rect.width + "px",
      height: rect.height + "px",
    });

    const tag = target.tagName.toLowerCase();
    const cls = target.className && typeof target.className === "string"
      ? "." + target.className.trim().split(/\s+/).join(".")
      : "";

    tooltip.textContent = tag + cls;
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
      cleanupPicker();
      sendStatus("cancelled");
    }
  }

  function blockEvent(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  // ────────────────────────────────────────────
  // Cleanup
  // ────────────────────────────────────────────

  function cleanupPicker() {
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("mousedown", blockEvent, true);
    document.removeEventListener("mouseup", blockEvent, true);
    document.removeEventListener("pointerdown", blockEvent, true);
    document.removeEventListener("pointerup", blockEvent, true);
    document.removeEventListener("keydown", onKeyDown, true);
    if (overlay) overlay.remove();
    if (tooltip) tooltip.remove();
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

  async function imageToBase64(img) {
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

  function nodeType(el) {
    const tag = el.tagName;
    if (tag === "IMG") return "image";
    if (tag === "SVG" || tag === "svg" || el instanceof SVGElement) return "svg";
    return "frame";
  }

  function shouldSkip(el) {
    if (SKIP_TAGS.has(el.tagName)) return true;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return true;
    return false;
  }

  function cleanFontFamily(raw) {
    if (!raw) return raw;
    return raw.split(",").map(f => {
      let name = f.trim().replace(/^["']|["']$/g, "");
      if (name.startsWith("__")) {
        name = name
          .replace(/^__/, "")
          .replace(/_[a-f0-9]{6,}$/i, "")
          .replace(/_Fallback$/i, "")
          .replace(/_/g, " ");
      }
      return name;
    }).join(", ");
  }

  const _colorCanvas = document.createElement("canvas");
  _colorCanvas.width = 1;
  _colorCanvas.height = 1;
  const _colorCtx = _colorCanvas.getContext("2d");

  function normalizeColor(cssColor) {
    if (!cssColor || cssColor === "transparent" || cssColor === "rgba(0, 0, 0, 0)") return cssColor;
    if (cssColor.startsWith("rgb")) return cssColor;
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
      if (COLOR_KEYS.has(key) && val) {
        val = normalizeColor(val);
      }
      styles[key] = val;
    }
    styles.fontFamily = cleanFontFamily(styles.fontFamily);
    if (styles.boxShadow && styles.boxShadow !== "none") {
      styles.boxShadow = styles.boxShadow.replace(
        /color\([^)]+\)|oklch\([^)]+\)/gi,
        (match) => normalizeColor(match)
      );
    }
    styles.width = rect.width + "px";
    styles.height = rect.height + "px";
    styles._boundingTop = rect.top;
    styles._boundingLeft = rect.left;
    const lh = parseFloat(cs.lineHeight);
    if (!isNaN(lh) && lh > 0) {
      styles._isMultiLine = rect.height > lh * 1.4;
    } else {
      const fs = parseFloat(cs.fontSize) || 16;
      styles._isMultiLine = rect.height > fs * 1.2 * 1.4;
    }
    return styles;
  }

  function resolveSvgColors(svgEl) {
    const clone = svgEl.cloneNode(true);
    const computedColor = getComputedStyle(svgEl).color;

    const allEls = clone.querySelectorAll("*");
    const process = (el, originalEl) => {
      const cs = originalEl ? getComputedStyle(originalEl) : null;

      const fill = el.getAttribute("fill");
      if (fill === "currentColor" || fill === "CurrentColor") {
        el.setAttribute("fill", computedColor);
      } else if (!fill && cs) {
        const cssFill = cs.fill;
        if (cssFill && cssFill !== "none" && cssFill !== "rgb(0, 0, 0)") {
          el.setAttribute("fill", cssFill);
        }
      }

      const stroke = el.getAttribute("stroke");
      if (stroke === "currentColor" || stroke === "CurrentColor") {
        el.setAttribute("stroke", computedColor);
      } else if (!stroke && cs) {
        const cssStroke = cs.stroke;
        if (cssStroke && cssStroke !== "none") {
          el.setAttribute("stroke", cssStroke);
        }
      }

      if (cs) {
        const svgAttrs = [
          "stroke-width", "stroke-linecap", "stroke-linejoin",
          "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
          "fill-opacity", "fill-rule", "clip-rule", "opacity",
        ];
        for (const attr of svgAttrs) {
          const val = cs.getPropertyValue(attr);
          if (val && val !== "none") {
            el.setAttribute(attr, val.replace("px", ""));
          }
        }
      }
    };

    const svgFill = clone.getAttribute("fill");
    if (svgFill === "currentColor" || svgFill === "CurrentColor") {
      clone.setAttribute("fill", computedColor);
    }
    if (!svgFill) {
      clone.setAttribute("fill", computedColor);
    }

    const origChildren = svgEl.querySelectorAll("*");
    allEls.forEach((el, i) => {
      process(el, origChildren[i] || null);
    });

    let html = clone.outerHTML;
    html = html.replace(/currentColor/gi, computedColor);

    return html;
  }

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

    if (type === "svg") {
      node.svgContent = resolveSvgColors(el);
      return node;
    }

    if (type === "image") {
      node.src = await imageToBase64(el);
      return node;
    }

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

    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const extracted = await extractNode(child);
        if (extracted) node.children.push(extracted);
        continue;
      }

      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.textContent.trim();
        if (text.length === 0) continue;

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

  function copyToClipboard(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    Object.assign(ta.style, {
      position: "fixed",
      left: "-9999px",
      top: "-9999px",
      opacity: "0",
    });
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }

  async function captureElement(el) {
    cleanupPicker();

    try {
      const tree = await extractNode(el);
      if (!tree) {
        sendStatus("error", "Element could not be extracted");
        return;
      }

      const json = JSON.stringify(tree, null, 2);
      copyToClipboard(json);

      showToast("Copied to clipboard", "success");
      sendStatus("picked");
      setTimeout(hideToast, 2000);
    } catch (err) {
      sendStatus("error", "Capture failed: " + err.message);
    }
  }

  async function captureFullPage() {
    try {
      const tree = await extractNode(document.body);
      if (!tree) {
        sendStatus("error", "Page could not be extracted");
        return;
      }

      const json = JSON.stringify(tree);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = document.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() + ".divpicker.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      showToast("File downloaded", "downloaded");
      sendStatus("picked");
      setTimeout(hideToast, 2500);
    } catch (err) {
      hideToast();
      sendStatus("error", "Capture failed: " + err.message);
    }
  }

  // ────────────────────────────────────────────
  // Mode listener — popup tells us which mode to use
  // ────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === "DIV_PICKER_MODE") {
      if (msg.mode === "fullpage") {
        captureFullPage();
      } else {
        startPicker();
      }
    }
  });
})();
