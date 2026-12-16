'use strict';

/* ---------- Whole-Page Freehand Ink Overlay (Boox Stylus + Rapid Draw Ready) ---------- */

var inkModeActive = false;
var inkVisible = true;
var inkTool = 'pen'; /* 'pen' | 'eraser' */
var inkWidth = 1.5; /* Fixed uniform pen width */
var inkColor = '#111111';
window.__einkbroInkWidth = function () { return inkWidth; };
var inkTouchGesture = null; /* { pointerId, startX, startY, lastY, moved, startTime } */
var inkBarrelHoverTs = 0;

var inkCanvasEl = null;
var inkCtx = null;
var inkDpr = 1;
var inkCssW = 0;
var inkCssH = 0;
var inkOriginX = 0;

var inkDrawing = false;
var inkActivePointerId = null;
var inkErasingGesture = false;
var inkErasePushedUndo = false;
var inkEraseHitInk = false;
var inkErasePendingBlocks = {};
var inkEraseWrappedBlocks = [];
var inkEraseTrail = [];
var inkEraseTrailLen = 0;
window.__inkLastEraseEndTs = 0;
var inkCurrentStroke = null; /* { id, w, c, p: [...] } */
var inkLastMidX = 0;
var inkLastMidY = 0;
var inkRedrawRaf = null;
var inkResizeObserver = null;
var inkInitialized = false;
var inkExpandedQaInputEl = null;

function getTabInk(tab) {
  tab = tab || getActiveTab();
  if (!Array.isArray(tab.ink)) {
    tab.ink = [];
  }
  return tab.ink;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function initPageInk() {
  if (inkInitialized) { return; }
  inkCanvasEl = document.getElementById('page-ink-canvas');
  if (!inkCanvasEl) { return; }
  inkInitialized = true;
  /* Use standard alpha 2D context: desynchronized:true on large transparent overlays can render blank on Android Chrome */
  inkCtx = inkCanvasEl.getContext('2d', { alpha: true });

  /* Pointer events: down on canvas, move/up/cancel on window so auto-engage never loses pointerup */
  inkCanvasEl.addEventListener('pointerdown', onInkPointerDown, { passive: false });
  window.addEventListener('pointermove', onInkPointerMove, { passive: false });
  window.addEventListener('pointerup', onInkPointerUp, { passive: false });
  window.addEventListener('pointercancel', onInkPointerUp, { passive: false });
  /* Prevent Android Chrome from hijacking stylus/touch drags as scroll when ink mode is active */
  inkCanvasEl.addEventListener('touchstart', function (e) {
    if (inkModeActive) { e.preventDefault(); }
  }, { passive: false });
  inkCanvasEl.addEventListener('touchmove', function (e) {
    if (inkModeActive) { e.preventDefault(); }
  }, { passive: false });
  inkCanvasEl.addEventListener('contextmenu', function (e) {
    if (inkModeActive) { e.preventDefault(); }
  });
  inkCanvasEl.addEventListener('wheel', function (e) {
    if (!inkModeActive) { return; }
    var dy = e.deltaY || 0;
    if (!dy) { return; }
    var scrollEl = document.getElementById('editor-scroll');
    var nested = findScrollableContainerUnderInkPointer(e.clientX, e.clientY);
    if (scrollVerticalTargetOrPage(nested, scrollEl, dy)) {
      e.preventDefault();
    }
  }, { passive: false });

  /* Keep canvas synced with document height & container width */
  var scrollEl = document.getElementById('editor-scroll');
  var containerEl = document.getElementById('editor-container');

  /* Auto-engage ink mode the moment a stylus touches the page (even if pen button wasn't tapped) */
  if (scrollEl) {
    scrollEl.addEventListener('pointerdown', function (e) {
      if (inkModeActive || !isStylusPointer(e)) { return; }
      if (e.target && e.target.closest && e.target.closest(INK_CLICKABLE_UI_SELECTOR + ', .block-action-btn')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setInkMode(true);
      onInkPointerDown(e);
    }, { capture: true, passive: false });
    scrollEl.addEventListener('touchmove', function (e) {
      if (inkModeActive) { e.preventDefault(); }
    }, { passive: false });
    scrollEl.addEventListener('contextmenu', function (e) {
      if (inkModeActive || inkErasingGesture) { e.preventDefault(); }
    });
    scrollEl.addEventListener('scroll', function () {
      if (inkCssH > 0 && (scrollEl.scrollTop + scrollEl.clientHeight > inkCssH - 120)) {
        scheduleInkRedraw();
      }
    }, { passive: true });
  }
  if (typeof ResizeObserver !== 'undefined') {
    inkResizeObserver = new ResizeObserver(function () {
      scheduleInkRedraw();
    });
    if (scrollEl) { inkResizeObserver.observe(scrollEl); }
    if (containerEl) { inkResizeObserver.observe(containerEl); }
  }
  window.addEventListener('resize', scheduleInkRedraw);

  /* Wire topbar toggle and floating ink toolbar */
  var toggleBtn = document.getElementById('ink-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', function () {
      toggleInkMode();
    });
  }

  var penBtn = document.getElementById('ink-tool-pen');
  if (penBtn) {
    penBtn.addEventListener('click', function () {
      inkTool = 'pen';
      updateInkUi();
    });
  }

  var eraserBtn = document.getElementById('ink-tool-eraser');
  if (eraserBtn) {
    eraserBtn.addEventListener('click', function () {
      inkTool = 'eraser';
      updateInkUi();
    });
  }

  var visBtn = document.getElementById('ink-visibility-btn');
  if (visBtn) {
    visBtn.addEventListener('click', function () {
      inkVisible = !inkVisible;
      updateInkUi();
      redrawPageInk();
    });
  }

  var clearBtn = document.getElementById('ink-clear-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', clearPageInk);
  }

  var closeBtn = document.getElementById('ink-close-btn');
  if (closeBtn) {
    closeBtn.addEventListener('click', function () {
      setInkMode(false);
    });
  }

  /* Prevent soft keyboard from opening on any text input while in annotating mode */
  function isKeyboardInputEl(el) {
    if (!el || el.nodeType !== 1) { return false; }
    if (el.isContentEditable) { return true; }
    var tag = el.tagName;
    if (tag === 'TEXTAREA') { return true; }
    if (tag === 'INPUT') {
      var t = (el.type || 'text').toLowerCase();
      return t !== 'button' && t !== 'checkbox' && t !== 'radio' && t !== 'range' && t !== 'color' && t !== 'submit' && t !== 'reset' && t !== 'file';
    }
    return false;
  }

  function blockKeyboardEventInInkMode(e) {
    if (!inkModeActive) { return; }
    var target = e.target;
    if (!isKeyboardInputEl(target)) { return; }
    e.preventDefault();
    if (target.blur) { target.blur(); }
  }

  document.addEventListener('pointerdown', blockKeyboardEventInInkMode, true);
  document.addEventListener('mousedown', blockKeyboardEventInInkMode, true);
  document.addEventListener('touchstart', blockKeyboardEventInInkMode, { capture: true, passive: false });
  document.addEventListener('click', blockKeyboardEventInInkMode, true);
  document.addEventListener('focusin', function (e) {
    if (!inkModeActive) { return; }
    if (isKeyboardInputEl(e.target)) {
      if (e.target.blur) { e.target.blur(); }
      if (typeof hideEinkCaret === 'function') { hideEinkCaret(); }
    }
  }, true);

  updateInkUi();
  scheduleInkRedraw();
}

function syncInputModeForInk(active) {
  document.querySelectorAll('textarea, input').forEach(function (el) {
    if (el.tagName === 'INPUT') {
      var t = (el.type || 'text').toLowerCase();
      if (t === 'button' || t === 'checkbox' || t === 'radio' || t === 'range' || t === 'color' || t === 'submit' || t === 'reset' || t === 'file') {
        return;
      }
    }
    if (active) {
      if (!el.hasAttribute('data-ink-prev-inputmode')) {
        el.setAttribute('data-ink-prev-inputmode', el.getAttribute('inputmode') || '');
      }
      el.setAttribute('inputmode', 'none');
    } else if (el.hasAttribute('data-ink-prev-inputmode')) {
      var prev = el.getAttribute('data-ink-prev-inputmode');
      el.removeAttribute('data-ink-prev-inputmode');
      if (prev) { el.setAttribute('inputmode', prev); }
      else { el.removeAttribute('inputmode'); }
    }
  });
}

function setInkMode(active) {
  inkModeActive = Boolean(active);
  if (inkModeActive && !inkVisible) {
    inkVisible = true;
  }
  if (inkModeActive) {
    /* Blur any active textarea so E-ink caret and soft keyboard stay out of the way */
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    if (typeof hideEinkCaret === 'function') {
      hideEinkCaret();
    }
  } else {
    inkTouchGesture = null;
    collapseExpandedQaInputForInk();
    if (typeof window.hideCircleMoveControls === 'function') {
      window.hideCircleMoveControls();
    }
  }
  updateInkUi();
  scheduleInkRedraw();
}

function toggleInkMode() {
  setInkMode(!inkModeActive);
}

function updateInkUi() {
  var toggleBtn = document.getElementById('ink-toggle-btn');
  if (toggleBtn) {
    toggleBtn.classList.toggle('is-active', inkModeActive);
    toggleBtn.setAttribute('aria-pressed', inkModeActive ? 'true' : 'false');
  }

  var toolbar = document.getElementById('ink-toolbar');
  if (toolbar) {
    toolbar.classList.toggle('open', inkModeActive);
  }

  var scrollEl = document.getElementById('editor-scroll');
  if (scrollEl) {
    scrollEl.classList.toggle('ink-mode-active', inkModeActive);
  }
  if (document.body) {
    document.body.classList.toggle('ink-mode-active', inkModeActive);
  }
  syncInputModeForInk(inkModeActive);

  if (inkCanvasEl) {
    inkCanvasEl.classList.toggle('is-active', inkModeActive);
    inkCanvasEl.classList.toggle('is-hidden', !inkVisible);
    inkCanvasEl.classList.toggle('is-eraser', inkModeActive && inkTool === 'eraser');
  }

  var penBtn = document.getElementById('ink-tool-pen');
  if (penBtn) { penBtn.classList.toggle('is-active', inkTool === 'pen'); }

  var eraserBtn = document.getElementById('ink-tool-eraser');
  if (eraserBtn) { eraserBtn.classList.toggle('is-active', inkTool === 'eraser'); }

  var visBtn = document.getElementById('ink-visibility-btn');
  if (visBtn) {
    visBtn.classList.toggle('is-muted', !inkVisible);
    visBtn.title = inkVisible ? 'Hide ink layer' : 'Show ink layer';
  }

  var countEl = document.getElementById('ink-stroke-count');
  if (countEl && typeof state !== 'undefined' && state) {
    var tab = getActiveTab();
    var n = (tab && Array.isArray(tab.ink)) ? tab.ink.length : 0;
    countEl.textContent = String(n);
    countEl.style.display = n > 0 ? 'inline-flex' : 'none';
  }
}

function scheduleInkRedraw() {
  if (inkRedrawRaf) { return; }
  inkRedrawRaf = requestAnimationFrame(function () {
    inkRedrawRaf = null;
    syncInkCanvasSizeAndRedraw();
  });
}

function syncInkCanvasSizeAndRedraw() {
  if (!inkCanvasEl || !inkCtx) { return; }
  var scrollEl = document.getElementById('editor-scroll');
  var containerEl = document.getElementById('editor-container');
  if (!scrollEl) { return; }

  var cssW = Math.max(1, scrollEl.clientWidth);
  /* Measure content height from editor-container, not scrollEl.scrollHeight, so the canvas can never feed back into itself */
  var bottomPad = Math.max(scrollEl.clientHeight, 600);
  var contentH = containerEl
    ? (containerEl.offsetTop + containerEl.offsetHeight + bottomPad)
    : scrollEl.clientHeight;
  /* Never shrink the ink canvas shorter than the lowest stroke on the tab (e.g. when a Q&A paginator switches to a shorter turn) */
  var maxInkY = 0;
  if (typeof state !== 'undefined' && state && typeof getActiveTab === 'function') {
    var activeTab = getActiveTab();
    var strokes = (activeTab && Array.isArray(activeTab.ink)) ? activeTab.ink : [];
    for (var sIdx = 0; sIdx < strokes.length; sIdx++) {
      var pts = strokes[sIdx] && strokes[sIdx].p;
      if (!Array.isArray(pts)) { continue; }
      for (var pIdx = 1; pIdx < pts.length; pIdx += 2) {
        if (pts[pIdx] > maxInkY) { maxInkY = pts[pIdx]; }
      }
    }
  }
  var inkNeededH = maxInkY > 0 ? (maxInkY + bottomPad) : 0;
  var visibleBottom = scrollEl.scrollTop + scrollEl.clientHeight + 200;
  var cssH = Math.min(32000, Math.max(scrollEl.clientHeight, contentH, inkNeededH, visibleBottom, 1));
  var originX = containerEl ? containerEl.offsetLeft : 0;

  /* Cap canvas backing store height to 8192px to stay well inside Android Chrome limits */
  var rawDpr = window.devicePixelRatio || 1;
  var maxDprForHeight = 8192 / cssH;
  var dpr = Math.max(1, Math.min(rawDpr, 2, maxDprForHeight));

  var targetW = Math.round(cssW * dpr);
  var targetH = Math.round(cssH * dpr);

  var sizeChanged = (inkCanvasEl.width !== targetW || inkCanvasEl.height !== targetH);
  inkCssW = cssW;
  inkCssH = cssH;
  inkDpr = dpr;
  inkOriginX = originX;

  if (sizeChanged) {
    inkCanvasEl.style.width = cssW + 'px';
    inkCanvasEl.style.height = cssH + 'px';
    inkCanvasEl.width = targetW;
    inkCanvasEl.height = targetH;
  }

  redrawPageInk();
}

function snapshotInkBlockLayout(tab) {
  if (!tab || !Array.isArray(tab.ink) || tab.ink.length === 0) { return null; }
  var container = document.getElementById('editor-container');
  if (!container) { return null; }
  var refCanvas = document.getElementById('page-ink-canvas');
  var baseTop = refCanvas ? refCanvas.getBoundingClientRect().top : container.getBoundingClientRect().top;

  var blockMap = {};
  if (Array.isArray(tab.blocks)) {
    for (var b = 0; b < tab.blocks.length; b++) {
      blockMap[tab.blocks[b].id] = tab.blocks[b];
    }
  }

  var items = [];
  var byId = {};
  var lastContentBottom = 0;
  var els = container.children;
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var id = el.getAttribute && el.getAttribute('data-block-id');
    if (!id) { continue; }
    var r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) { continue; }
    var top = r.top - baseTop;
    var bottom = r.bottom - baseTop;
    var blk = blockMap[id];
    var hasContent = true;
    if (blk && blk.type === 'text' && !blk.pending && !String(blk.text || '').trim()) {
      hasContent = false;
    }
    var item = { id: id, top: top, bottom: bottom, hasContent: hasContent };
    items.push(item);
    byId[id] = item;
    if (hasContent && bottom > lastContentBottom) {
      lastContentBottom = bottom;
    }
  }
  return {
    items: items,
    byId: byId,
    lastContentBottom: lastContentBottom
  };
}

function reconcileInkAfterLayoutChange(tab, oldSnap, opts) {
  if (!tab || !oldSnap || !Array.isArray(tab.ink) || tab.ink.length === 0) { return false; }
  var newSnap = snapshotInkBlockLayout(tab);
  if (!newSnap) { return false; }

  var excludeIds = {};
  if (opts && Array.isArray(opts.excludeStrokes)) {
    for (var e = 0; e < opts.excludeStrokes.length; e++) {
      if (opts.excludeStrokes[e] && opts.excludeStrokes[e].id) {
        excludeIds[opts.excludeStrokes[e].id] = true;
      }
    }
  }

  var oldItems = oldSnap.items;
  var newById = newSnap.byId;
  var newItems = newSnap.items;
  var oldLastBot = oldSnap.lastContentBottom;
  var newLastBot = newSnap.lastContentBottom;

  /* Precompute stroke vertical bounds once */
  var strokeInfo = new Array(tab.ink.length);
  for (var si = 0; si < tab.ink.length; si++) {
    var s0 = tab.ink[si];
    if (!s0 || !Array.isArray(s0.p) || s0.p.length < 2) { continue; }
    if (s0.id && excludeIds[s0.id]) { continue; }
    var sMinY = Infinity;
    var sMaxY = -Infinity;
    for (var sp = 1; sp < s0.p.length; sp += 2) {
      var sy = s0.p[sp];
      if (sy < sMinY) { sMinY = sy; }
      if (sy > sMaxY) { sMaxY = sy; }
    }
    if (!isFinite(sMinY)) { continue; }
    strokeInfo[si] = {
      minY: sMinY,
      maxY: sMaxY,
      cy: (sMinY + sMaxY) * 0.5,
      dy: 0,
      attachedToBlock: false
    };
  }

  var firstNewTop = Infinity;
  for (var fi = 0; fi < newItems.length; fi++) {
    if (newItems[fi].hasContent && newItems[fi].top < firstNewTop) {
      firstNewTop = newItems[fi].top;
    }
  }

  /* Compute a single rigid-body delta for all strokes that sat below all typed/AI content */
  var belowDelta = 0;
  if (oldLastBot > 0 && newLastBot > 0 && Math.abs(newLastBot - oldLastBot) >= 2) {
    belowDelta = newLastBot - oldLastBot;
    if (belowDelta > 0) {
      var extraClear = 0;
      for (var c = 0; c < strokeInfo.length; c++) {
        var ci = strokeInfo[c];
        if (!ci) { continue; }
        if (ci.minY >= oldLastBot - 6) {
          var gap = ci.minY - oldLastBot;
          if (gap < 10) {
            extraClear = Math.max(extraClear, 10 - gap);
          }
        }
      }
      belowDelta += extraClear;
    }
  } else if (oldLastBot === 0 && newLastBot > 0 && isFinite(firstNewTop)) {
    /* Page had only handwriting before; shift only handwriting at or below the new content's top */
    var minOverlapY = Infinity;
    for (var c2 = 0; c2 < strokeInfo.length; c2++) {
      var ci2 = strokeInfo[c2];
      if (!ci2) { continue; }
      if (ci2.maxY >= firstNewTop - 6 && ci2.minY < minOverlapY) {
        minOverlapY = ci2.minY;
      }
    }
    if (isFinite(minOverlapY) && minOverlapY < newLastBot + 12) {
      belowDelta = (newLastBot + 12) - minOverlapY;
    }
  }

  /* Phase 1: Track existing block movements and below-document rigid shifts */
  for (var i = 0; i < strokeInfo.length; i++) {
    var info = strokeInfo[i];
    if (!info) { continue; }

    if (oldLastBot > 0 && info.minY >= oldLastBot - 6) {
      info.dy = belowDelta;
    } else if (oldLastBot === 0 && belowDelta > 0 && info.maxY >= firstNewTop - 6) {
      info.dy = belowDelta;
    } else if (oldLastBot > 0) {
      var overlapBlock = null;
      for (var j = 0; j < oldItems.length; j++) {
        var ob = oldItems[j];
        if (!ob.hasContent || !newById[ob.id]) { continue; }
        if (info.cy >= ob.top - 4 && info.cy <= ob.bottom + 4) {
          overlapBlock = ob;
          break;
        }
      }
      if (overlapBlock) {
        var nb = newById[overlapBlock.id];
        var dTop = nb.top - overlapBlock.top;
        if (Math.abs(dTop) >= 2) { info.dy = dTop; }
        info.attachedToBlock = true;
      } else {
        var aboveBlock = null;
        for (var k = 0; k < oldItems.length; k++) {
          var ab = oldItems[k];
          if (!ab.hasContent || !newById[ab.id]) { continue; }
          if (ab.bottom <= info.minY + 6) {
            aboveBlock = ab;
          }
        }
        if (aboveBlock) {
          var newAbove = newById[aboveBlock.id];
          var dBot = newAbove.bottom - aboveBlock.bottom;
          if (Math.abs(dBot) >= 2) { info.dy = dBot; }
        }
      }
    }
  }

  /* Phase 2: Rigid-body clearance so newly inserted or expanded blocks never cover handwritten notes */
  for (var m = 0; m < newItems.length; m++) {
    var ni = newItems[m];
    if (!ni.hasContent) { continue; }
    var oldNi = oldSnap.byId[ni.id];
    var bandTop = null;
    var bandBottom = ni.bottom;
    if (!oldNi || !oldNi.hasContent) {
      bandTop = ni.top;
    } else {
      var oldMovedBottom = oldNi.bottom + (ni.top - oldNi.top);
      if (ni.bottom - oldMovedBottom > 2) {
        bandTop = oldMovedBottom - 4;
      }
    }
    if (bandTop === null) { continue; }

    var minHitY = Infinity;
    for (var s1 = 0; s1 < strokeInfo.length; s1++) {
      var st1 = strokeInfo[s1];
      if (!st1) { continue; }
      var curMin1 = st1.minY + st1.dy;
      var curMax1 = st1.maxY + st1.dy;
      if (curMax1 > bandTop - 4 && curMin1 < bandBottom + 10) {
        if (curMin1 < minHitY) { minHitY = curMin1; }
      }
    }
    if (isFinite(minHitY)) {
      var shift = (bandBottom + 12) - minHitY;
      if (shift > 0) {
        for (var s2 = 0; s2 < strokeInfo.length; s2++) {
          var st2 = strokeInfo[s2];
          if (!st2) { continue; }
          var curMin2 = st2.minY + st2.dy;
          if (curMin2 >= minHitY - 2 && (!st2.attachedToBlock || curMin2 < bandBottom + 10)) {
            st2.dy += shift;
          }
        }
      }
    }
  }

  var movedAny = false;
  for (var a = 0; a < strokeInfo.length; a++) {
    var stA = strokeInfo[a];
    if (!stA) { continue; }
    var dy = stA.dy;
    if (Math.abs(dy) >= 2) {
      if (stA.minY + dy < 4) { dy = 4 - stA.minY; }
      var st = tab.ink[a];
      for (var q = 1; q < st.p.length; q += 2) {
        st.p[q] = round1(st.p[q] + dy);
      }
      movedAny = true;
    }
  }

  if (movedAny) {
    if (typeof saveState === 'function') { saveState(); }
    if (typeof syncInkCanvasSizeAndRedraw === 'function') {
      syncInkCanvasSizeAndRedraw();
    } else if (typeof redrawPageInk === 'function') {
      redrawPageInk();
    }
  }
  return movedAny;
}

function configureInkContext(width, color) {
  inkCtx.setTransform(inkDpr, 0, 0, inkDpr, 0, 0);
  inkCtx.setLineDash([]);
  inkCtx.lineDashOffset = 0;
  inkCtx.lineCap = 'round';
  inkCtx.lineJoin = 'round';
  inkCtx.strokeStyle = color || inkColor;
  inkCtx.fillStyle = color || inkColor;
  inkCtx.lineWidth = width || inkWidth;
}

function configureEraseTrailContext(dashOffset) {
  inkCtx.setTransform(inkDpr, 0, 0, inkDpr, 0, 0);
  inkCtx.lineCap = 'round';
  inkCtx.lineJoin = 'round';
  inkCtx.strokeStyle = '#555555';
  inkCtx.fillStyle = '#555555';
  inkCtx.lineWidth = 1.8;
  inkCtx.setLineDash([4, 6]);
  inkCtx.lineDashOffset = dashOffset || 0;
}

function drawEraseTrailOnCtx(pts) {
  if (!inkCtx || !pts || pts.length < 2) { return; }
  var ox = inkOriginX;
  configureEraseTrailContext(0);
  if (pts.length === 2) {
    inkCtx.beginPath();
    inkCtx.arc(pts[0] + ox, pts[1], 1.2, 0, Math.PI * 2);
    inkCtx.fill();
    inkCtx.setLineDash([]);
    inkCtx.lineDashOffset = 0;
    return;
  }
  inkCtx.beginPath();
  inkCtx.moveTo(pts[0] + ox, pts[1]);
  for (var i = 2; i < pts.length; i += 2) {
    inkCtx.lineTo(pts[i] + ox, pts[i + 1]);
  }
  inkCtx.stroke();
  inkCtx.setLineDash([]);
  inkCtx.lineDashOffset = 0;
}

function appendInkEraseTrailPoint(docX, docY) {
  if (!inkCtx) { return; }
  var ox = inkOriginX;
  if (inkEraseTrail.length === 0) {
    inkEraseTrail.push(docX, docY);
    inkEraseTrailLen = 0;
    configureEraseTrailContext(0);
    inkCtx.beginPath();
    inkCtx.arc(docX + ox, docY, 1.2, 0, Math.PI * 2);
    inkCtx.fill();
    inkCtx.setLineDash([]);
    inkCtx.lineDashOffset = 0;
    return;
  }
  var prevX = inkEraseTrail[inkEraseTrail.length - 2];
  var prevY = inkEraseTrail[inkEraseTrail.length - 1];
  var dx = docX - prevX;
  var dy = docY - prevY;
  var distSq = dx * dx + dy * dy;
  if (distSq < 4) { return; }
  var dist = Math.sqrt(distSq);
  inkEraseTrail.push(docX, docY);
  configureEraseTrailContext(inkEraseTrailLen);
  inkCtx.beginPath();
  inkCtx.moveTo(prevX + ox, prevY);
  inkCtx.lineTo(docX + ox, docY);
  inkCtx.stroke();
  inkCtx.setLineDash([]);
  inkCtx.lineDashOffset = 0;
  inkEraseTrailLen += dist;
}

function drawStrokeOnCtx(stroke) {
  if (!stroke || !Array.isArray(stroke.p) || stroke.p.length < 2) { return; }
  var pts = stroke.p;
  var ox = inkOriginX;
  var baseW = stroke.w || 1.5;
  configureInkContext(baseW, stroke.c || '#111111');

  if (pts.length === 2) {
    /* Single dot tap */
    inkCtx.beginPath();
    inkCtx.arc(pts[0] + ox, pts[1], Math.max(0.8, baseW * 0.5), 0, Math.PI * 2);
    inkCtx.fill();
    return;
  }

  inkCtx.beginPath();
  inkCtx.moveTo(pts[0] + ox, pts[1]);
  if (pts.length === 4) {
    inkCtx.lineTo(pts[2] + ox, pts[3]);
    inkCtx.stroke();
    return;
  }

  for (var i = 2; i < pts.length - 2; i += 2) {
    var cx = pts[i] + ox;
    var cy = pts[i + 1];
    var nx = pts[i + 2] + ox;
    var ny = pts[i + 3];
    var mx = (cx + nx) * 0.5;
    var my = (cy + ny) * 0.5;
    inkCtx.quadraticCurveTo(cx, cy, mx, my);
  }
  var lastIdx = pts.length - 2;
  inkCtx.lineTo(pts[lastIdx] + ox, pts[lastIdx + 1]);
  inkCtx.stroke();
}

function redrawPageInk() {
  if (!inkCanvasEl || !inkCtx) { return; }
  inkCtx.setTransform(1, 0, 0, 1, 0, 0);
  inkCtx.clearRect(0, 0, inkCanvasEl.width, inkCanvasEl.height);
  if (inkVisible) {
    var tab = getActiveTab();
    var strokes = tab && Array.isArray(tab.ink) ? tab.ink : [];
    for (var i = 0; i < strokes.length; i++) {
      drawStrokeOnCtx(strokes[i]);
    }
    if (inkCurrentStroke) {
      drawStrokeOnCtx(inkCurrentStroke);
    }
  }
  if (inkErasingGesture && inkEraseTrail.length >= 2) {
    drawEraseTrailOnCtx(inkEraseTrail);
  }
}

/* ---------- Pointer Capture & Incremental Stroke Rendering ---------- */
function isStylusPointer(e) {
  return !!e && (e.pointerType === 'pen' || e.pointerType === 'eraser');
}

function shouldAcceptInkPointer(e) {
  if (!inkModeActive) { return false; }
  if (isStylusPointer(e)) { return true; }
  if (e.pointerType === 'mouse') { return e.button === 0 || e.buttons === 1; }
  if (e.pointerType === 'touch') { return false; }
  return true;
}

function isHardwareEraser(e) {
  if (!e) { return false; }
  if (e.pointerType === 'eraser') { return true; }
  if (e.pointerType !== 'pen') { return false; }
  /* Tail eraser (button 5 / buttons & 32) or any S Pen / Wacom barrel button (non-primary button/bit) */
  return (typeof e.button === 'number' && e.button !== 0 && e.button !== -1) ||
    ((e.buttons & ~1) !== 0);
}

function isPalmTouch(e) {
  return (e.width && e.width > 28) || (e.height && e.height > 28);
}

function getInkDocPoint(e) {
  var rect = inkCanvasEl.getBoundingClientRect();
  var cx = e.clientX - rect.left;
  var cy = e.clientY - rect.top;
  return {
    x: round1(cx - inkOriginX),
    y: round1(cy),
    cx: cx,
    cy: cy
  };
}

var INK_CLICKABLE_UI_SELECTOR = 'button, a, summary, select, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], input[type="reset"], input[type="range"], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], .ink-circle-controls';

function findInteractiveControlUnderInkPointer(clientX, clientY, includeDisabled) {
  if (typeof document.elementsFromPoint === 'function') {
    var els = document.elementsFromPoint(clientX, clientY);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el || el === inkCanvasEl) { continue; }
      var target = el.closest ? el.closest(INK_CLICKABLE_UI_SELECTOR) : null;
      if (target && (includeDisabled || (!target.disabled && target.getAttribute('aria-disabled') !== 'true'))) {
        return target;
      }
    }
    return null;
  }
  if (!inkCanvasEl) { return null; }
  var prevPe = inkCanvasEl.style.pointerEvents;
  inkCanvasEl.style.pointerEvents = 'none';
  var under = document.elementFromPoint(clientX, clientY);
  inkCanvasEl.style.pointerEvents = prevPe;
  var found = (under && under.closest) ? under.closest(INK_CLICKABLE_UI_SELECTOR) : null;
  if (!found) { return null; }
  return (includeDisabled || (!found.disabled && found.getAttribute('aria-disabled') !== 'true')) ? found : null;
}

function findTouchClickableUnderInkPointer(clientX, clientY) {
  return findInteractiveControlUnderInkPointer(clientX, clientY, false);
}

function triggerInteractiveControlFromInk(ctrl) {
  if (!ctrl || ctrl.disabled || ctrl.getAttribute('aria-disabled') === 'true') { return; }
  if (ctrl.tagName === 'SELECT') {
    ctrl.focus();
    if (typeof ctrl.showPicker === 'function') {
      try { ctrl.showPicker(); return; } catch (err) {}
    }
  }
  ctrl.click();
}

function findQaBlockUnderInkPointer(clientX, clientY) {
  if (typeof document.elementsFromPoint === 'function') {
    var els = document.elementsFromPoint(clientX, clientY);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el || el === inkCanvasEl) { continue; }
      var qa = el.closest ? el.closest('.block-qa') : null;
      if (qa) { return qa; }
    }
    return null;
  }
  if (!inkCanvasEl) { return null; }
  var prevPe = inkCanvasEl.style.pointerEvents;
  inkCanvasEl.style.pointerEvents = 'none';
  var under = document.elementFromPoint(clientX, clientY);
  inkCanvasEl.style.pointerEvents = prevPe;
  return (under && under.closest) ? under.closest('.block-qa') : null;
}

function findScrollableContainerUnderInkPointer(clientX, clientY) {
  var scrollRoot = document.getElementById('editor-scroll');
  var els = [];
  if (typeof document.elementsFromPoint === 'function') {
    els = document.elementsFromPoint(clientX, clientY);
  } else if (inkCanvasEl) {
    var prevPe = inkCanvasEl.style.pointerEvents;
    inkCanvasEl.style.pointerEvents = 'none';
    var under = document.elementFromPoint(clientX, clientY);
    inkCanvasEl.style.pointerEvents = prevPe;
    while (under) {
      els.push(under);
      under = under.parentElement;
    }
  }
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    if (!el || el === inkCanvasEl || el === document.body || el === document.documentElement) { continue; }
    if (el === scrollRoot) { break; }
    if (el.scrollHeight > el.clientHeight + 2) {
      var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      var ovY = style ? style.overflowY : '';
      if (ovY === 'auto' || ovY === 'scroll') {
        return el;
      }
    }
  }
  return null;
}

function scrollVerticalTargetOrPage(nestedEl, pageEl, dy) {
  if (!dy) { return false; }
  if (nestedEl && nestedEl.scrollHeight > nestedEl.clientHeight + 1) {
    var maxScroll = nestedEl.scrollHeight - nestedEl.clientHeight;
    var cur = nestedEl.scrollTop;
    var canScrollNested = (dy > 0 && cur < maxScroll - 0.5) || (dy < 0 && cur > 0.5);
    if (canScrollNested) {
      nestedEl.scrollTop = Math.max(0, Math.min(maxScroll, cur + dy));
      return true;
    }
  }
  if (pageEl) {
    var pageMax = pageEl.scrollHeight - pageEl.clientHeight;
    if (pageMax > 0) {
      pageEl.scrollTop = Math.max(0, Math.min(pageMax, pageEl.scrollTop + dy));
      return true;
    }
  }
  return false;
}

function findQaInputUnderInkPointer(clientX, clientY) {
  var inputs = document.querySelectorAll('#editor-container .inline-qa-input');
  for (var i = 0; i < inputs.length; i++) {
    var inp = inputs[i];
    var r = inp.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) { continue; }
    if (clientX >= r.left - 4 && clientX <= r.right + 4 && clientY >= r.top - 6 && clientY <= r.bottom + 6) {
      return inp;
    }
  }
  return null;
}

function expandQaInputForInk(inputEl) {
  if (!inputEl) { return; }
  if (inkExpandedQaInputEl === inputEl && inputEl.classList.contains('is-ink-expanded')) {
    return;
  }
  collapseExpandedQaInputForInk();
  var baseH = Math.round(inputEl.getBoundingClientRect().height) || 38;
  var expandedH = Math.max(150, baseH + 112);
  inputEl.style.setProperty('--ink-expand-h', expandedH + 'px');
  inputEl.style.setProperty('--ink-expand-mb', (baseH - expandedH) + 'px');
  inputEl.classList.add('is-ink-expanded');
  var qaBlock = inputEl.closest ? inputEl.closest('.block-qa') : null;
  if (qaBlock) {
    qaBlock.classList.add('has-ink-expanded-input');
  }
  inkExpandedQaInputEl = inputEl;
}

function collapseExpandedQaInputForInk() {
  if (inkExpandedQaInputEl) {
    inkExpandedQaInputEl.classList.remove('is-ink-expanded');
    inkExpandedQaInputEl.style.removeProperty('--ink-expand-h');
    inkExpandedQaInputEl.style.removeProperty('--ink-expand-mb');
    var qaBlock = inkExpandedQaInputEl.closest ? inkExpandedQaInputEl.closest('.block-qa') : null;
    if (qaBlock) {
      qaBlock.classList.remove('has-ink-expanded-input');
    }
    inkExpandedQaInputEl = null;
  }
  document.querySelectorAll('.inline-qa-input.is-ink-expanded').forEach(function (el) {
    el.classList.remove('is-ink-expanded');
    el.style.removeProperty('--ink-expand-h');
    el.style.removeProperty('--ink-expand-mb');
  });
  document.querySelectorAll('.block-qa.has-ink-expanded-input').forEach(function (el) {
    el.classList.remove('has-ink-expanded-input');
  });
}
window.collapseExpandedQaInputForInk = collapseExpandedQaInputForInk;

function hasInkOverlappingElement(el) {
  if (!el || !inkCanvasEl) { return false; }
  var doc = typeof getActiveDoc === 'function' ? getActiveDoc() : null;
  var tab = doc && typeof getActiveTab === 'function' ? getActiveTab(doc) : null;
  var strokes = (tab && Array.isArray(tab.ink)) ? tab.ink : [];
  if (strokes.length === 0) { return false; }
  var r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) { return false; }
  var cRect = inkCanvasEl.getBoundingClientRect();
  var minX = r.left - (cRect.left + inkOriginX) - 6;
  var maxX = r.right - (cRect.left + inkOriginX) + 6;
  var minY = r.top - cRect.top - 6;
  var maxY = r.bottom - cRect.top + 6;
  for (var i = 0; i < strokes.length; i++) {
    var pts = strokes[i] && strokes[i].p;
    if (!Array.isArray(pts)) { continue; }
    for (var j = 0; j < pts.length; j += 2) {
      var x = pts[j];
      var y = pts[j + 1];
      if (x >= minX && x <= maxX && y >= minY && y <= maxY) {
        return true;
      }
    }
  }
  return false;
}

function onInkPointerDown(e) {
  if (!inkModeActive) { return; }
  /* Ignore palms/simultaneous touch; finger tap clicks interactive controls without exiting ink mode, finger drag scrolls */
  if (e.pointerType === 'touch') {
    e.preventDefault();
    if (inkDrawing || isPalmTouch(e)) { return; }
    inkTouchGesture = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      moved: false,
      axis: null,
      qaBlockEl: findQaBlockUnderInkPointer(e.clientX, e.clientY),
      nestedScrollEl: findScrollableContainerUnderInkPointer(e.clientX, e.clientY),
      startTime: Date.now()
    };
    try { inkCanvasEl.setPointerCapture(e.pointerId); } catch (err) {}
    return;
  }
  if (!shouldAcceptInkPointer(e)) { return; }
  /* If a stylus touches down while a finger/palm touch was tracked, cancel the touch gesture */
  if (isStylusPointer(e)) {
    inkTouchGesture = null;
  }
  /* Allow tapping any UI control (buttons, links, summaries, tabs, checkboxes, etc.) with stylus in ink mode */
  var recentBarrelHoverCheck = isStylusPointer(e) && (Date.now() - inkBarrelHoverTs < 250);
  if (!isHardwareEraser(e) && !recentBarrelHoverCheck) {
    var hitCtrl = findInteractiveControlUnderInkPointer(e.clientX, e.clientY, true);
    if (hitCtrl && (inkTool !== 'eraser' || !hasInkOverlappingElement(hitCtrl))) {
      e.preventDefault();
      e.stopPropagation();
      triggerInteractiveControlFromInk(hitCtrl);
      return;
    }
  }
  /* If a previous stroke somehow missed pointerup, commit it cleanly instead of locking up */
  if (inkDrawing) {
    finishActiveInkGesture();
  }
  /* Ensure canvas is sized before drawing the first stroke */
  if (!inkCssW || !inkCssH) {
    syncInkCanvasSizeAndRedraw();
  }

  e.preventDefault();
  inkDrawing = true;
  inkActivePointerId = e.pointerId;
  if (e.target === inkCanvasEl) {
    try { inkCanvasEl.setPointerCapture(e.pointerId); } catch (err) {}
  }

  var pt = getInkDocPoint(e);
  var recentBarrelHover = isStylusPointer(e) && (Date.now() - inkBarrelHoverTs < 250);
  inkErasingGesture = (inkTool === 'eraser' || isHardwareEraser(e) || recentBarrelHover);
  inkErasePushedUndo = false;
  inkEraseHitInk = false;
  inkErasePendingBlocks = {};
  inkEraseWrappedBlocks = [];
  inkEraseTrail = [];
  inkEraseTrailLen = 0;

  if (inkErasingGesture) {
    if (typeof window.onInkStrokeStarted === 'function') {
      window.onInkStrokeStarted();
    }
    handleInkErasePoint(pt.x, pt.y, e.clientX, e.clientY);
    return;
  }

  var hitQaInput = findQaInputUnderInkPointer(e.clientX, e.clientY);
  if (hitQaInput) {
    expandQaInputForInk(hitQaInput);
  } else if (inkExpandedQaInputEl) {
    collapseExpandedQaInputForInk();
  }

  if (typeof window.onInkStrokeStarted === 'function') {
    window.onInkStrokeStarted();
  }

  startNewInkStroke(pt);
}

function startNewInkStroke(pt) {
  inkCurrentStroke = {
    id: uid('sk'),
    w: inkWidth,
    c: inkColor,
    ts: Date.now(),
    p: [pt.x, pt.y]
  };
  inkLastMidX = pt.cx;
  inkLastMidY = pt.cy;

  /* Draw initial dot immediately for crisp feedback */
  configureInkContext(inkWidth, inkColor);
  inkCtx.beginPath();
  inkCtx.arc(pt.cx, pt.cy, Math.max(0.8, inkWidth * 0.45), 0, Math.PI * 2);
  inkCtx.fill();
}

function onInkPointerMove(e) {
  if (inkTouchGesture && e.pointerId === inkTouchGesture.pointerId) {
    e.preventDefault();
    if (isPalmTouch(e)) {
      inkTouchGesture.moved = true;
      return;
    }
    var tdx = e.clientX - inkTouchGesture.startX;
    var tdy = e.clientY - inkTouchGesture.startY;
    if (!inkTouchGesture.moved && (tdx * tdx + tdy * tdy > 100)) {
      inkTouchGesture.moved = true;
      if (inkTouchGesture.qaBlockEl && Math.abs(tdx) > Math.abs(tdy) * 1.25) {
        inkTouchGesture.axis = 'x';
      } else {
        inkTouchGesture.axis = 'y';
      }
    }
    if (inkTouchGesture.moved && inkTouchGesture.axis !== 'x') {
      var scrollEl = document.getElementById('editor-scroll');
      scrollVerticalTargetOrPage(
        inkTouchGesture.nestedScrollEl,
        scrollEl,
        -(e.clientY - inkTouchGesture.lastY)
      );
    }
    inkTouchGesture.lastY = e.clientY;
    return;
  }
  if (!inkDrawing) {
    if (isStylusPointer(e)) {
      if (isHardwareEraser(e)) {
        inkBarrelHoverTs = Date.now();
      } else if (e.buttons === 0) {
        inkBarrelHoverTs = 0;
      }
    }
    return;
  }
  if (e.pointerId !== inkActivePointerId) { return; }
  e.preventDefault();

  var events = (typeof e.getCoalescedEvents === 'function') ? e.getCoalescedEvents() : null;
  if (!events || events.length === 0) { events = [e]; }

  /* Handle S Pen side button pressed right as/after tip touches down (or delayed in Android ACTION_DOWN) */
  if (!inkErasingGesture) {
    var hitBarrel = isHardwareEraser(e);
    if (!hitBarrel) {
      for (var b = 0; b < events.length; b++) {
        if (isHardwareEraser(events[b])) { hitBarrel = true; break; }
      }
    }
    if (hitBarrel) {
      inkErasingGesture = true;
      inkEraseTrail = [];
      inkEraseTrailLen = 0;
      if (inkCurrentStroke && inkCurrentStroke.p.length <= 8) {
        inkCurrentStroke = null;
        redrawPageInk();
      } else if (inkCurrentStroke) {
        var curDoc = getActiveDoc();
        var curTab = getActiveTab(curDoc);
        pushUndo(curDoc, 'Ink stroke', false);
        getTabInk(curTab).push(inkCurrentStroke);
        inkCurrentStroke = null;
      }
    }
  }

  if (inkErasingGesture) {
    for (var k = 0; k < events.length; k++) {
      var ep = getInkDocPoint(events[k]);
      handleInkErasePoint(ep.x, ep.y, events[k].clientX, events[k].clientY);
    }
    return;
  }

  if (!inkCurrentStroke) { return; }
  configureInkContext(inkCurrentStroke.w, inkCurrentStroke.c);

  var pts = inkCurrentStroke.p;
  for (var i = 0; i < events.length; i++) {
    var pt = getInkDocPoint(events[i]);
    var prevX = pts[pts.length - 2];
    var prevY = pts[pts.length - 1];
    var dx = pt.x - prevX;
    var dy = pt.y - prevY;
    if (dx * dx + dy * dy < 1.44) { continue; } /* skip sub-1.2px jitter */

    var prevCx = prevX + inkOriginX;
    var prevCy = prevY;
    var midX = (prevCx + pt.cx) * 0.5;
    var midY = (prevCy + pt.cy) * 0.5;

    inkCtx.beginPath();
    inkCtx.moveTo(inkLastMidX, inkLastMidY);
    inkCtx.quadraticCurveTo(prevCx, prevCy, midX, midY);
    inkCtx.stroke();

    inkLastMidX = midX;
    inkLastMidY = midY;
    pts.push(pt.x, pt.y);
  }
}

function commitCurrentInkStroke() {
  if (!inkCurrentStroke) { return; }
  var pts = inkCurrentStroke.p;
  if (pts.length >= 4) {
    var lastCx = pts[pts.length - 2] + inkOriginX;
    var lastCy = pts[pts.length - 1];
    configureInkContext(inkCurrentStroke.w, inkCurrentStroke.c);
    inkCtx.beginPath();
    inkCtx.moveTo(inkLastMidX, inkLastMidY);
    inkCtx.lineTo(lastCx, lastCy);
    inkCtx.stroke();
  }
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  var committedStroke = inkCurrentStroke;
  pushUndo(doc, 'Ink stroke', false);
  getTabInk(tab).push(committedStroke);
  inkCurrentStroke = null;
  var strokeMaxY = 0;
  for (var py = 1; py < pts.length; py += 2) {
    if (pts[py] > strokeMaxY) { strokeMaxY = pts[py]; }
  }
  if (inkCssH > 0 && strokeMaxY > inkCssH - 240) {
    syncInkCanvasSizeAndRedraw();
  }
  saveState();
  updateUndoButton();
  updateInkUi();
  if (typeof window.onInkStrokeCommitted === 'function') {
    window.onInkStrokeCommitted(committedStroke);
  }
}

function finishActiveInkGesture() {
  inkDrawing = false;
  inkActivePointerId = null;

  if (inkErasingGesture) {
    inkErasingGesture = false;
    var hadEraseTrail = inkEraseTrail.length > 0;
    inkEraseTrail = [];
    inkEraseTrailLen = 0;
    window.__inkLastEraseEndTs = Date.now();
    var erasedTyped = commitPendingTypedErases();
    if (hadEraseTrail && !erasedTyped) {
      redrawPageInk();
    }
    if (inkErasePushedUndo || erasedTyped) {
      saveState();
      updateUndoButton();
      updateInkUi();
    }
    if (inkExpandedQaInputEl && !hasInkOverlappingElement(inkExpandedQaInputEl)) {
      collapseExpandedQaInputForInk();
    }
    inkErasePushedUndo = false;
    inkEraseHitInk = false;
    return;
  }

  commitCurrentInkStroke();
}

function onInkPointerUp(e) {
  if (inkTouchGesture && e.pointerId === inkTouchGesture.pointerId) {
    e.preventDefault();
    try { inkCanvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
    var gesture = inkTouchGesture;
    var wasTap = e.type === 'pointerup' && !gesture.moved && (Date.now() - gesture.startTime < 500);
    inkTouchGesture = null;
    if (e.type === 'pointerup' && gesture.qaBlockEl && gesture.axis === 'x') {
      var sdx = e.clientX - gesture.startX;
      var sdy = e.clientY - gesture.startY;
      var sdt = Date.now() - gesture.startTime;
      if (sdt < 900 && Math.abs(sdx) >= 45 && Math.abs(sdx) > Math.abs(sdy) * 1.35) {
        var navBtn = gesture.qaBlockEl.querySelector(sdx < 0 ? '.qa-next' : '.qa-prev');
        if (navBtn && !navBtn.disabled) {
          navBtn.click();
        }
      }
      return;
    }
    if (wasTap && inkModeActive) {
      var hitEl = findTouchClickableUnderInkPointer(e.clientX, e.clientY);
      if (hitEl) {
        hitEl.click();
      }
    }
    return;
  }
  if (!inkDrawing || e.pointerId !== inkActivePointerId) { return; }
  e.preventDefault();

  try { inkCanvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
  finishActiveInkGesture();
}

/* ---------- Stroke Eraser ---------- */
function distSqPointToSegment(px, py, ax, ay, bx, by) {
  var abx = bx - ax;
  var aby = by - ay;
  var lenSq = abx * abx + aby * aby;
  if (lenSq === 0) {
    var dx0 = px - ax;
    var dy0 = py - ay;
    return dx0 * dx0 + dy0 * dy0;
  }
  var t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  if (t < 0) { t = 0; }
  else if (t > 1) { t = 1; }
  var cx = ax + t * abx;
  var cy = ay + t * aby;
  var dx = px - cx;
  var dy = py - cy;
  return dx * dx + dy * dy;
}

function strokeHitByPoint(stroke, x, y, radius) {
  var pts = stroke && stroke.p;
  if (!pts || pts.length < 2) { return false; }
  var r = radius + (stroke.w || 2) * 0.5;
  var rSq = r * r;
  if (pts.length === 2) {
    var dx = x - pts[0];
    var dy = y - pts[1];
    return (dx * dx + dy * dy) <= rSq;
  }
  for (var i = 0; i < pts.length - 2; i += 2) {
    if (distSqPointToSegment(x, y, pts[i], pts[i + 1], pts[i + 2], pts[i + 3]) <= rSq) {
      return true;
    }
  }
  return false;
}

function eraseStrokesNear(x, y) {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!Array.isArray(tab.ink) || tab.ink.length === 0) { return false; }

  var hitIdx = [];
  for (var i = 0; i < tab.ink.length; i++) {
    if (strokeHitByPoint(tab.ink[i], x, y, 12)) {
      hitIdx.push(i);
    }
  }
  if (hitIdx.length === 0) { return false; }

  if (!inkErasePushedUndo) {
    pushUndo(doc, 'Erase ink', false);
    inkErasePushedUndo = true;
  }
  for (var j = hitIdx.length - 1; j >= 0; j--) {
    tab.ink.splice(hitIdx[j], 1);
  }
  redrawPageInk();
  return true;
}

function handleInkErasePoint(docX, docY, clientX, clientY) {
  appendInkEraseTrailPoint(docX, docY);
  if (eraseStrokesNear(docX, docY)) {
    inkEraseHitInk = true;
    return;
  }
  if (!inkEraseHitInk && typeof clientX === 'number' && typeof clientY === 'number') {
    markTypedContentNear(clientX, clientY);
  }
}

function getElementsUnderInkPoint(clientX, clientY) {
  if (typeof document.elementsFromPoint === 'function') {
    return document.elementsFromPoint(clientX, clientY);
  }
  if (!inkCanvasEl) { return []; }
  var prevPe = inkCanvasEl.style.pointerEvents;
  inkCanvasEl.style.pointerEvents = 'none';
  var under = document.elementFromPoint(clientX, clientY);
  inkCanvasEl.style.pointerEvents = prevPe;
  return under ? [under] : [];
}

function wrapBlockWordsForErase(blockEl) {
  if (!blockEl || blockEl.dataset.inkEraseWrapped === '1') { return; }
  var view = blockEl.querySelector('.block-view');
  if (!view) { return; }
  blockEl.dataset.inkEraseWrapped = '1';
  inkEraseWrappedBlocks.push(blockEl);

  var wordIdx = 0;
  var mathIdx = 0;

  function walk(node) {
    if (!node) { return; }
    if (node.nodeType === 1) {
      if (node.classList.contains('list-marker')) { return; }
      if (node.classList.contains('katex-display') || node.classList.contains('katex')) {
        node.setAttribute('data-ink-math-idx', String(mathIdx++));
        return;
      }
      var kids = Array.prototype.slice.call(node.childNodes);
      for (var i = 0; i < kids.length; i++) {
        walk(kids[i]);
      }
      return;
    }
    if (node.nodeType === 3) {
      var text = node.nodeValue || '';
      if (!/\S/.test(text)) { return; }
      var frag = document.createDocumentFragment();
      var re = /(\S+|\s+)/g;
      var m;
      while ((m = re.exec(text)) !== null) {
        if (/\S/.test(m[0])) {
          var span = document.createElement('span');
          span.className = 'ink-erasable-word';
          span.setAttribute('data-ink-word-idx', String(wordIdx++));
          span.textContent = m[0];
          frag.appendChild(span);
        } else {
          frag.appendChild(document.createTextNode(m[0]));
        }
      }
      if (node.parentNode) {
        node.parentNode.replaceChild(frag, node);
      }
    }
  }

  walk(view);
}

function unwrapBlockWordsForErase() {
  for (var i = 0; i < inkEraseWrappedBlocks.length; i++) {
    var blockEl = inkEraseWrappedBlocks[i];
    if (!blockEl) { continue; }
    delete blockEl.dataset.inkEraseWrapped;
    var spans = blockEl.querySelectorAll('span.ink-erasable-word');
    for (var j = 0; j < spans.length; j++) {
      var sp = spans[j];
      if (sp.parentNode) {
        sp.parentNode.replaceChild(document.createTextNode(sp.textContent || ''), sp);
      }
    }
    var view = blockEl.querySelector('.block-view');
    if (view && view.normalize) { view.normalize(); }
    var marked = blockEl.querySelectorAll('.ink-erase-pending');
    for (var k = 0; k < marked.length; k++) {
      marked[k].classList.remove('ink-erase-pending');
    }
    blockEl.classList.remove('ink-erase-pending');
  }
  var keys = Object.keys(inkErasePendingBlocks);
  for (var m = 0; m < keys.length; m++) {
    var entry = inkErasePendingBlocks[keys[m]];
    if (entry && entry.el) {
      entry.el.classList.remove('ink-erase-pending');
    }
  }
  inkEraseWrappedBlocks = [];
}

function pointNearRect(px, py, rect, pad) {
  return px >= rect.left - pad && px <= rect.right + pad &&
    py >= rect.top - pad && py <= rect.bottom + pad;
}

function markTypedContentNear(clientX, clientY) {
  var container = document.getElementById('editor-container');
  if (!container) { return; }
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!tab) { return; }

  var els = getElementsUnderInkPoint(clientX, clientY);
  var blockEl = null;
  var hitEl = null;
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    if (!el || el === inkCanvasEl) { continue; }
    if (!container.contains(el)) { continue; }
    var closestBlock = el.closest ? el.closest('[data-block-id]') : null;
    if (closestBlock && container.contains(closestBlock)) {
      blockEl = closestBlock;
      hitEl = el;
      break;
    }
  }
  if (!blockEl) { return; }

  var blockId = blockEl.getAttribute('data-block-id');
  if (!blockId) { return; }
  var loc = findBlockLoc(tab, blockId);
  if (!loc || !loc.block) { return; }
  var block = loc.block;

  if (block.type === 'text') {
    if (block.pendingAi || !block.text || !block.text.trim()) { return; }
    var info = classifyTextBlock(block.text);
    if (info.kind === 'hr') {
      blockEl.classList.add('ink-erase-pending');
      inkErasePendingBlocks[blockId] = { type: 'block', el: blockEl };
      return;
    }

    wrapBlockWordsForErase(blockEl);
    var view = blockEl.querySelector('.block-view');
    if (!view) { return; }

    var entry = inkErasePendingBlocks[blockId];
    if (!entry || entry.type !== 'text') {
      entry = { type: 'text', words: {}, maths: {}, el: blockEl };
    }
    var hitAny = false;
    var pad = 7;

    var wordEls = view.querySelectorAll('.ink-erasable-word');
    for (var w = 0; w < wordEls.length; w++) {
      var we = wordEls[w];
      if (we.classList.contains('ink-erase-pending')) { continue; }
      var wr = we.getBoundingClientRect();
      if (wr.width <= 0 && wr.height <= 0) { continue; }
      if (pointNearRect(clientX, clientY, wr, pad)) {
        we.classList.add('ink-erase-pending');
        entry.words[we.getAttribute('data-ink-word-idx')] = true;
        hitAny = true;
      }
    }

    var mathEls = view.querySelectorAll('[data-ink-math-idx]');
    for (var mi = 0; mi < mathEls.length; mi++) {
      var me = mathEls[mi];
      if (me.classList.contains('ink-erase-pending')) { continue; }
      var mr = me.getBoundingClientRect();
      if (mr.width <= 0 && mr.height <= 0) { continue; }
      if (pointNearRect(clientX, clientY, mr, pad)) {
        me.classList.add('ink-erase-pending');
        entry.maths[me.getAttribute('data-ink-math-idx')] = true;
        hitAny = true;
      }
    }

    if (hitAny) {
      inkErasePendingBlocks[blockId] = entry;
    }
    return;
  }

  /* Container blocks: only erase whole container when erasing its header/summary bar */
  if (block.type === 'details') {
    var inSummary = hitEl && hitEl.closest && hitEl.closest('summary');
    if (!inSummary) { return; }
  } else if (block.type === 'tabs') {
    var inTabsHeader = hitEl && hitEl.closest && hitEl.closest('.inline-tabs-header');
    if (!inTabsHeader) { return; }
  }

  blockEl.classList.add('ink-erase-pending');
  inkErasePendingBlocks[blockId] = { type: 'block', el: blockEl };
}

function splitTextBlockPrefix(rawText) {
  var t = String(rawText || '');
  var m = t.match(/^(###\s+|##\s+|#\s+|>\s?|\d+\.\s+|[-*]\s+)/);
  if (m) {
    return { prefix: m[1], body: t.slice(m[1].length) };
  }
  return { prefix: '', body: t };
}

function removeWordsAndMathFromText(rawText, erasedWords, erasedMaths) {
  var parts = splitTextBlockPrefix(rawText);
  var body = parts.body;
  var wordIdx = 0;
  var mathIdx = 0;

  var tokenRe = /(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\\n])+\$)|(`[^`\n]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)/g;
  var out = [];
  var lastIndex = 0;
  var match;

  function filterPlainChunk(chunk) {
    var subRe = /(\S+|\s+)/g;
    var sm;
    var buf = [];
    while ((sm = subRe.exec(chunk)) !== null) {
      if (/\S/.test(sm[0])) {
        var idx = wordIdx++;
        if (!erasedWords[String(idx)]) {
          buf.push(sm[0]);
        }
      } else {
        buf.push(sm[0]);
      }
    }
    return buf.join('');
  }

  function filterWrappedChunk(raw, delim) {
    var inner = raw.slice(delim.length, raw.length - delim.length);
    var subRe = /(\S+|\s+)/g;
    var sm;
    var keptWords = 0;
    var buf = [];
    while ((sm = subRe.exec(inner)) !== null) {
      if (/\S/.test(sm[0])) {
        var idx = wordIdx++;
        if (!erasedWords[String(idx)]) {
          buf.push(sm[0]);
          keptWords++;
        }
      } else {
        buf.push(sm[0]);
      }
    }
    if (keptWords === 0) { return ''; }
    var cleaned = buf.join('').replace(/[ \t]{2,}/g, ' ').trim();
    return cleaned ? (delim + cleaned + delim) : '';
  }

  while ((match = tokenRe.exec(body)) !== null) {
    if (match.index > lastIndex) {
      out.push(filterPlainChunk(body.slice(lastIndex, match.index)));
    }
    if (match[1]) {
      var mIdx = mathIdx++;
      if (!erasedMaths[String(mIdx)]) {
        out.push(match[1]);
      }
    } else if (match[2]) {
      out.push(filterWrappedChunk(match[2], '`'));
    } else if (match[3]) {
      out.push(filterWrappedChunk(match[3], '**'));
    } else if (match[4]) {
      out.push(filterWrappedChunk(match[4], '*'));
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < body.length) {
    out.push(filterPlainChunk(body.slice(lastIndex)));
  }

  var newBody = out.join('').replace(/[ \t]{2,}/g, ' ').trim();
  if (!newBody) {
    return '';
  }
  return parts.prefix + newBody;
}

function commitPendingTypedErases() {
  var blockIds = Object.keys(inkErasePendingBlocks);
  if (blockIds.length === 0) {
    unwrapBlockWordsForErase();
    inkErasePendingBlocks = {};
    return false;
  }

  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!doc || !tab) {
    unwrapBlockWordsForErase();
    inkErasePendingBlocks = {};
    return false;
  }

  var pendingMap = inkErasePendingBlocks;
  inkErasePendingBlocks = {};
  inkEraseWrappedBlocks = [];
  inkEraseTrail = [];
  inkEraseTrailLen = 0;

  if (!inkErasePushedUndo) {
    pushUndo(doc, 'Erase typed content', false);
    inkErasePushedUndo = true;
  }

  var changed = false;
  for (var i = 0; i < blockIds.length; i++) {
    var bid = blockIds[i];
    var entry = pendingMap[bid];
    var loc = findBlockLoc(tab, bid);
    if (!loc || !loc.block) { continue; }

    if (entry.type === 'block') {
      loc.list.splice(loc.index, 1);
      if (loc.list.length === 0) {
        loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
      }
      changed = true;
    } else if (entry.type === 'text') {
      var updated = removeWordsAndMathFromText(loc.block.text, entry.words, entry.maths);
      if (!updated) {
        if (loc.list.length > 1) {
          loc.list.splice(loc.index, 1);
        } else {
          loc.block.text = '';
        }
      } else {
        loc.block.text = updated;
      }
      changed = true;
    }
  }

  if (changed) {
    if (tab.blocks.length === 0) {
      tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    var lastB = tab.blocks[tab.blocks.length - 1];
    if (lastB && lastB.type !== 'text') {
      tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() + 1 });
    }
    if (typeof renumberOrderedLists === 'function') {
      renumberOrderedLists(tab.blocks);
    }
    renderEditor();
    redrawPageInk();
  }
  return changed;
}

function clearPageInk() {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!Array.isArray(tab.ink) || tab.ink.length === 0) {
    showStatus('No ink on this page', false, 1600);
    return;
  }
  pushUndo(doc, 'Clear page ink', false);
  tab.ink = [];
  collapseExpandedQaInputForInk();
  if (typeof window.hideCircleMoveControls === 'function') {
    window.hideCircleMoveControls();
  }
  saveState();
  redrawPageInk();
  updateUndoButton();
  updateInkUi();
  showStatus('Cleared page ink (Ctrl+Z to undo)', false, 2400);
}

/* ---------- Optional Stylus Debug HUD (?inkdebug=1) ---------- */
function initInkDebugHud() {
  try {
    if (new URLSearchParams(window.location.search).get('inkdebug') !== '1') { return; }
  } catch (err) {
    return;
  }
  var hud = document.createElement('div');
  hud.id = 'ink-debug-hud';
  hud.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:99999;pointer-events:none;background:#f4f4f4;color:#222;border:1px solid #d4d4d4;border-radius:6px;padding:6px 8px;font:11px/1.35 monospace;white-space:pre-wrap;';
  hud.textContent = 'inkdebug: hover/draw with S Pen side button...';
  document.body.appendChild(hud);

  var lines = [];
  var lastSig = '';
  function pushLine(sig) {
    if (sig === lastSig) { return; }
    lastSig = sig;
    lines.unshift(sig);
    if (lines.length > 4) { lines.pop(); }
    hud.textContent = lines.join('\n');
  }

  function onDbgPointer(e) {
    if (e.pointerType === 'touch') { return; }
    var extra = '';
    if (typeof e.getCoalescedEvents === 'function') {
      var ce = e.getCoalescedEvents();
      for (var i = 0; i < ce.length; i++) {
        if (ce[i].buttons !== e.buttons || ce[i].button !== e.button) {
          extra = ' coal(b=' + ce[i].button + ',bs=' + ce[i].buttons + ')';
          break;
        }
      }
    }
    pushLine(
      e.type + ' t=' + e.pointerType +
      ' btn=' + e.button + ' btns=' + e.buttons +
      ' er=' + (isHardwareEraser(e) ? 1 : 0) + extra
    );
  }

  ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'contextmenu'].forEach(function (ev) {
    window.addEventListener(ev, onDbgPointer, { capture: true, passive: true });
  });
  window.addEventListener('keydown', function (e) {
    pushLine('keydown key=' + e.key + ' code=' + e.code + ' kc=' + e.keyCode);
  }, { capture: true });
}

/* Self-initialize so ink always binds even if app.js order/cache varies */
function bootPageInk() {
  initPageInk();
  initInkDebugHud();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootPageInk);
} else {
  bootPageInk();
}
