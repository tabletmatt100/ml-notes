'use strict';

/* ---------- Whole-Page Freehand Ink Overlay (Boox Stylus + Rapid Draw Ready) ---------- */

var inkModeActive = false;
var inkVisible = true;
var inkTool = 'pen'; /* 'pen' | 'eraser' */
var inkWidth = 1.6; /* Base pen width (scales dynamically with stylus pressure) */
var inkColor = '#111111';
var INK_MIN_PRESSURE = 0.05; /* Ignore native nib-graze contact below 5% pressure */
var EINKBRO_PASSTHROUGH_POINTER_ID = 9001;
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
var inkCurrentStroke = null; /* { id, w, c, p: [...], pr?: [...] } */
var inkLastMidX = 0;
var inkLastMidY = 0;
var inkLastPressure = 0.5;
var inkRedrawRaf = null;
var inkResizeObserver = null;
var inkInitialized = false;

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

function round2(n) {
  return Math.round(n * 100) / 100;
}

function getPointerPressure(e) {
  if (!e || e.pointerType === 'mouse') { return 0.5; }
  var p = (typeof e.pressure === 'number' && isFinite(e.pressure)) ? e.pressure : 0.5;
  if (p <= 0) { return 0; }
  return p > 1 ? 1 : p;
}

function pressureToStrokeWidth(baseWidth, pressure) {
  var w = baseWidth || inkWidth;
  var p = (typeof pressure === 'number' && isFinite(pressure)) ? pressure : 0.5;
  if (p < 0) { p = 0; }
  else if (p > 1) { p = 1; }
  /* Calibrated so p=0.5 equals 1.0x baseWidth (matches Boox passthrough preview without snapping) */
  return Math.max(0.45, w * (0.30 + 1.18 * Math.pow(p, 0.75)));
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

  /* Keep canvas synced with document height & container width */
  var scrollEl = document.getElementById('editor-scroll');
  var containerEl = document.getElementById('editor-container');

  /* Auto-engage ink mode the moment a stylus touches the page (even if pen button wasn't tapped) */
  if (scrollEl) {
    scrollEl.addEventListener('pointerdown', function (e) {
      if (inkModeActive || !isStylusPointer(e)) { return; }
      if (e.target && e.target.closest && e.target.closest('button, a, summary, select, .qa-input, .block-action-btn')) {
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

  updateInkUi();
  scheduleInkRedraw();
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
  var cssH = Math.max(scrollEl.clientHeight, scrollEl.scrollHeight, 1);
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

function configureInkContext(width, color) {
  inkCtx.setTransform(inkDpr, 0, 0, inkDpr, 0, 0);
  inkCtx.lineCap = 'round';
  inkCtx.lineJoin = 'round';
  inkCtx.strokeStyle = color || inkColor;
  inkCtx.fillStyle = color || inkColor;
  inkCtx.lineWidth = width || inkWidth;
}

function drawStrokeOnCtx(stroke) {
  if (!stroke || !Array.isArray(stroke.p) || stroke.p.length < 2) { return; }
  var pts = stroke.p;
  var prs = Array.isArray(stroke.pr) && stroke.pr.length * 2 === pts.length ? stroke.pr : null;
  var ox = inkOriginX;
  var baseW = stroke.w || 2.2;
  configureInkContext(baseW, stroke.c || '#111111');

  if (pts.length === 2) {
    /* Single dot tap */
    var dotW = prs ? pressureToStrokeWidth(baseW, prs[0]) : baseW;
    inkCtx.beginPath();
    inkCtx.arc(pts[0] + ox, pts[1], Math.max(0.6, dotW * 0.5), 0, Math.PI * 2);
    inkCtx.fill();
    return;
  }

  if (pts.length === 4) {
    if (prs) {
      inkCtx.lineWidth = pressureToStrokeWidth(baseW, (prs[0] + prs[1]) * 0.5);
    }
    inkCtx.beginPath();
    inkCtx.moveTo(pts[0] + ox, pts[1]);
    inkCtx.lineTo(pts[2] + ox, pts[3]);
    inkCtx.stroke();
    return;
  }

  if (!prs) {
    inkCtx.beginPath();
    inkCtx.moveTo(pts[0] + ox, pts[1]);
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
    return;
  }

  var lastMidX = pts[0] + ox;
  var lastMidY = pts[1];
  for (var j = 2; j < pts.length - 2; j += 2) {
    var pIdx = j >> 1;
    var segP = (prs[pIdx - 1] + prs[pIdx]) * 0.5;
    var pcx = pts[j] + ox;
    var pcy = pts[j + 1];
    var pnx = pts[j + 2] + ox;
    var pny = pts[j + 3];
    var pmx = (pcx + pnx) * 0.5;
    var pmy = (pcy + pny) * 0.5;
    inkCtx.lineWidth = pressureToStrokeWidth(baseW, segP);
    inkCtx.beginPath();
    inkCtx.moveTo(lastMidX, lastMidY);
    inkCtx.quadraticCurveTo(pcx, pcy, pmx, pmy);
    inkCtx.stroke();
    lastMidX = pmx;
    lastMidY = pmy;
  }
  var endIdx = pts.length - 2;
  inkCtx.lineWidth = pressureToStrokeWidth(baseW, prs[prs.length - 1]);
  inkCtx.beginPath();
  inkCtx.moveTo(lastMidX, lastMidY);
  inkCtx.lineTo(pts[endIdx] + ox, pts[endIdx + 1]);
  inkCtx.stroke();
}

function redrawPageInk() {
  if (!inkCanvasEl || !inkCtx) { return; }
  inkCtx.setTransform(1, 0, 0, 1, 0, 0);
  inkCtx.clearRect(0, 0, inkCanvasEl.width, inkCanvasEl.height);
  if (!inkVisible) { return; }

  var tab = getActiveTab();
  var strokes = tab && Array.isArray(tab.ink) ? tab.ink : [];
  for (var i = 0; i < strokes.length; i++) {
    drawStrokeOnCtx(strokes[i]);
  }
  if (inkCurrentStroke) {
    drawStrokeOnCtx(inkCurrentStroke);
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

function findInteractiveButtonUnderInkPointer(clientX, clientY) {
  var selector = '.qa-close, .gemini-close-btn, .qa-prev, .qa-next, .qa-popout, .qa-backend';
  if (typeof document.elementsFromPoint === 'function') {
    var els = document.elementsFromPoint(clientX, clientY);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el || el === inkCanvasEl) { continue; }
      var btn = el.closest ? el.closest(selector) : null;
      if (btn && !btn.disabled) { return btn; }
    }
    return null;
  }
  if (!inkCanvasEl) { return null; }
  var prevPe = inkCanvasEl.style.pointerEvents;
  inkCanvasEl.style.pointerEvents = 'none';
  var under = document.elementFromPoint(clientX, clientY);
  inkCanvasEl.style.pointerEvents = prevPe;
  var found = (under && under.closest) ? under.closest(selector) : null;
  return (found && !found.disabled) ? found : null;
}

function onInkPointerDown(e) {
  if (!inkModeActive) { return; }
  /* Ignore palms/simultaneous touch; finger tap exits ink mode, finger drag scrolls */
  if (e.pointerType === 'touch') {
    e.preventDefault();
    if (inkDrawing || isPalmTouch(e)) { return; }
    inkTouchGesture = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      moved: false,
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
  /* Allow tapping Gemini/QA window controls (close x, prev/next, popout, backend) with stylus even in writing mode */
  var recentBarrelHoverCheck = isStylusPointer(e) && (Date.now() - inkBarrelHoverTs < 250);
  if (inkTool !== 'eraser' && !isHardwareEraser(e) && !recentBarrelHoverCheck) {
    var hitBtn = findInteractiveButtonUnderInkPointer(e.clientX, e.clientY);
    if (hitBtn) {
      e.preventDefault();
      e.stopPropagation();
      hitBtn.click();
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

  if (inkErasingGesture) {
    eraseStrokesNear(pt.x, pt.y);
    return;
  }

  var p0 = getPointerPressure(e);
  var isNativePen = e.pointerType === 'pen' && e.pointerId !== EINKBRO_PASSTHROUGH_POINTER_ID;
  if (isNativePen && p0 > 0 && p0 < INK_MIN_PRESSURE) {
    inkCurrentStroke = null;
    inkLastPressure = p0;
    return;
  }

  startNewInkStroke(pt, p0);
}

function startNewInkStroke(pt, pressure) {
  var p = round2(pressure > 0 ? pressure : 0.5);
  inkCurrentStroke = {
    id: uid('sk'),
    w: inkWidth,
    c: inkColor,
    ts: Date.now(),
    p: [pt.x, pt.y],
    pr: [p]
  };
  inkLastMidX = pt.cx;
  inkLastMidY = pt.cy;
  inkLastPressure = p;

  /* Draw initial dot immediately for crisp feedback */
  var dotW = pressureToStrokeWidth(inkWidth, p);
  configureInkContext(dotW, inkColor);
  inkCtx.beginPath();
  inkCtx.arc(pt.cx, pt.cy, Math.max(0.6, dotW * 0.45), 0, Math.PI * 2);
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
    }
    if (inkTouchGesture.moved) {
      var scrollEl = document.getElementById('editor-scroll');
      if (scrollEl) {
        scrollEl.scrollTop -= (e.clientY - inkTouchGesture.lastY);
      }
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
      eraseStrokesNear(ep.x, ep.y);
    }
    return;
  }

  for (var i = 0; i < events.length; i++) {
    var ev = events[i];
    var rawP = getPointerPressure(ev);
    var isNativeMovePen = ev.pointerType === 'pen' && ev.pointerId !== EINKBRO_PASSTHROUGH_POINTER_ID;
    if (isNativeMovePen && rawP > 0 && rawP < INK_MIN_PRESSURE) {
      if (inkCurrentStroke) {
        commitCurrentInkStroke();
      }
      inkLastPressure = rawP;
      continue;
    }

    var pt = getInkDocPoint(ev);
    if (!inkCurrentStroke) {
      startNewInkStroke(pt, rawP);
      continue;
    }

    var pts = inkCurrentStroke.p;
    var prevX = pts[pts.length - 2];
    var prevY = pts[pts.length - 1];
    var dx = pt.x - prevX;
    var dy = pt.y - prevY;
    if (dx * dx + dy * dy < 1.44) { continue; } /* skip sub-1.2px jitter */

    var smoothP = round2(inkLastPressure * 0.35 + (rawP > 0 ? rawP : inkLastPressure) * 0.65);
    var segW = pressureToStrokeWidth(inkCurrentStroke.w, (inkLastPressure + smoothP) * 0.5);
    configureInkContext(segW, inkCurrentStroke.c);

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
    inkLastPressure = smoothP;
    pts.push(pt.x, pt.y);
    if (inkCurrentStroke.pr) {
      inkCurrentStroke.pr.push(smoothP);
    }
  }
}

function commitCurrentInkStroke() {
  if (!inkCurrentStroke) { return; }
  var pts = inkCurrentStroke.p;
  if (pts.length >= 4) {
    var lastCx = pts[pts.length - 2] + inkOriginX;
    var lastCy = pts[pts.length - 1];
    var endP = (inkCurrentStroke.pr && inkCurrentStroke.pr.length)
      ? inkCurrentStroke.pr[inkCurrentStroke.pr.length - 1]
      : 0.5;
    var endW = inkCurrentStroke.pr
      ? pressureToStrokeWidth(inkCurrentStroke.w, endP)
      : inkCurrentStroke.w;
    configureInkContext(endW, inkCurrentStroke.c);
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
    if (inkErasePushedUndo) {
      saveState();
      updateUndoButton();
      updateInkUi();
    }
    inkErasePushedUndo = false;
    return;
  }

  commitCurrentInkStroke();
}

function onInkPointerUp(e) {
  if (inkTouchGesture && e.pointerId === inkTouchGesture.pointerId) {
    e.preventDefault();
    try { inkCanvasEl.releasePointerCapture(e.pointerId); } catch (err) {}
    var wasTap = e.type === 'pointerup' && !inkTouchGesture.moved && (Date.now() - inkTouchGesture.startTime < 500);
    inkTouchGesture = null;
    if (wasTap && inkModeActive) {
      setInkMode(false);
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
  if (!Array.isArray(tab.ink) || tab.ink.length === 0) { return; }

  var hitIdx = [];
  for (var i = 0; i < tab.ink.length; i++) {
    if (strokeHitByPoint(tab.ink[i], x, y, 12)) {
      hitIdx.push(i);
    }
  }
  if (hitIdx.length === 0) { return; }

  if (!inkErasePushedUndo) {
    pushUndo(doc, 'Erase ink', false);
    inkErasePushedUndo = true;
  }
  for (var j = hitIdx.length - 1; j >= 0; j--) {
    tab.ink.splice(hitIdx[j], 1);
  }
  redrawPageInk();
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
      ' p=' + round2(getPointerPressure(e)) +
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
