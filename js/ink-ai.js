'use strict';

/* ---------- Handwritten AI Triggers (? / !) & S Pen Hover-Click OCR ---------- */

var inkAiTimer = null;
var inkAiInFlight = false;

/* ---------- Geometry & Clustering ---------- */

function getStrokeBBox(stroke) {
  var minX = Infinity;
  var minY = Infinity;
  var maxX = -Infinity;
  var maxY = -Infinity;
  var pts = (stroke && Array.isArray(stroke.p)) ? stroke.p : [];
  for (var i = 0; i < pts.length; i += 2) {
    var x = pts[i];
    var y = pts[i + 1];
    if (x < minX) { minX = x; }
    if (x > maxX) { maxX = x; }
    if (y < minY) { minY = y; }
    if (y > maxY) { maxY = y; }
  }
  if (!isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, cx: 0, cy: 0 };
  }
  var width = maxX - minX;
  var height = maxY - minY;
  return {
    minX: minX,
    minY: minY,
    maxX: maxX,
    maxY: maxY,
    width: width,
    height: height,
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5
  };
}

function getClusterBBox(cluster) {
  var minX = Infinity;
  var minY = Infinity;
  var maxX = -Infinity;
  var maxY = -Infinity;
  for (var i = 0; i < cluster.length; i++) {
    var b = getStrokeBBox(cluster[i]);
    if (b.minX < minX) { minX = b.minX; }
    if (b.minY < minY) { minY = b.minY; }
    if (b.maxX > maxX) { maxX = b.maxX; }
    if (b.maxY > maxY) { maxY = b.maxY; }
  }
  if (!isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, cx: 0, cy: 0 };
  }
  return {
    minX: minX,
    minY: minY,
    maxX: maxX,
    maxY: maxY,
    width: maxX - minX,
    height: maxY - minY,
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5
  };
}

function boxesOverlapExpanded(a, b, ex, ey) {
  return !(
    a.maxX + ex < b.minX ||
    b.maxX + ex < a.minX ||
    a.maxY + ey < b.minY ||
    b.maxY + ey < a.minY
  );
}

function findInkCluster(strokes, seedStroke, expandX, expandY) {
  if (!Array.isArray(strokes) || strokes.length === 0 || !seedStroke) {
    return [];
  }
  var ex = (typeof expandX === 'number') ? expandX : 56;
  var ey = (typeof expandY === 'number') ? expandY : 36;
  var boxes = strokes.map(getStrokeBBox);
  var seedIdx = strokes.indexOf(seedStroke);
  if (seedIdx === -1) {
    for (var f = 0; f < strokes.length; f++) {
      if (strokes[f] && strokes[f].id && strokes[f].id === seedStroke.id) {
        seedIdx = f;
        break;
      }
    }
  }
  if (seedIdx === -1) { return []; }

  var visited = {};
  visited[seedIdx] = true;
  var queue = [seedIdx];

  function runBfs() {
    while (queue.length > 0) {
      var cur = queue.shift();
      var curBox = boxes[cur];
      for (var i = 0; i < strokes.length; i++) {
        if (visited[i]) { continue; }
        if (boxesOverlapExpanded(curBox, boxes[i], ex, ey)) {
          visited[i] = true;
          queue.push(i);
        }
      }
    }
  }

  runBfs();

  /* Also pull in any nearby large/enclosing circle/loop stroke drawn within 20s */
  var seedTs = seedStroke.ts || 0;
  var clusterIndices = Object.keys(visited).map(Number);
  var clusterBox = getClusterBBox(clusterIndices.map(function (idx) { return strokes[idx]; }));
  var addedLarge = false;

  for (var j = 0; j < strokes.length; j++) {
    if (visited[j]) { continue; }
    var s = strokes[j];
    var b = boxes[j];
    var isLarge = (b.width >= 48 || b.height >= 48);
    if (!isLarge) { continue; }
    var withinTime = (!seedTs || !s.ts) ? true : (Math.abs(seedTs - s.ts) <= 20000);
    if (!withinTime) { continue; }
    if (boxesOverlapExpanded(clusterBox, b, 90, 90)) {
      visited[j] = true;
      queue.push(j);
      addedLarge = true;
    }
  }

  if (addedLarge) {
    runBfs();
  }

  var result = [];
  for (var k = 0; k < strokes.length; k++) {
    if (visited[k]) { result.push(strokes[k]); }
  }
  return result;
}

function distToStroke(stroke, px, py) {
  var pts = (stroke && Array.isArray(stroke.p)) ? stroke.p : [];
  if (pts.length < 2) { return Infinity; }
  var bestSq = Infinity;
  if (pts.length === 2) {
    var dx0 = px - pts[0];
    var dy0 = py - pts[1];
    return Math.sqrt(dx0 * dx0 + dy0 * dy0);
  }
  for (var i = 0; i < pts.length - 2; i += 2) {
    var ax = pts[i];
    var ay = pts[i + 1];
    var bx = pts[i + 2];
    var by = pts[i + 3];
    var abx = bx - ax;
    var aby = by - ay;
    var lenSq = abx * abx + aby * aby;
    var t = lenSq > 0 ? ((px - ax) * abx + (py - ay) * aby) / lenSq : 0;
    if (t < 0) { t = 0; }
    else if (t > 1) { t = 1; }
    var cx = ax + t * abx;
    var cy = ay + t * aby;
    var dx = px - cx;
    var dy = py - cy;
    var dSq = dx * dx + dy * dy;
    if (dSq < bestSq) { bestSq = dSq; }
  }
  return Math.sqrt(bestSq);
}

function findClusterNearPoint(strokes, docX, docY, maxDist) {
  if (!Array.isArray(strokes) || strokes.length === 0) { return []; }
  var limit = (typeof maxDist === 'number') ? maxDist : 70;
  var bestStroke = null;
  var bestDist = Infinity;

  for (var i = 0; i < strokes.length; i++) {
    var s = strokes[i];
    var d = distToStroke(s, docX, docY);
    if (d < bestDist) {
      bestDist = d;
      bestStroke = s;
    }
  }

  if (!bestStroke || bestDist > limit) {
    return [];
  }
  return findInkCluster(strokes, bestStroke);
}

function looksLikeTrailingPunctuation(strokes, lastStroke) {
  if (!Array.isArray(strokes) || strokes.length < 2 || !lastStroke) {
    return false;
  }
  var dotBox = getStrokeBBox(lastStroke);
  if (dotBox.width > 16 || dotBox.height > 16) {
    return false;
  }

  var lastIdx = strokes.lastIndexOf(lastStroke);
  if (lastIdx <= 0) { return false; }

  var startIdx = Math.max(0, lastIdx - 6);
  for (var i = lastIdx - 1; i >= startIdx; i--) {
    var stem = strokes[i];
    if (!stem) { continue; }
    var stemBox = getStrokeBBox(stem);
    if (stemBox.height < 12) { continue; }
    if (dotBox.minY >= stemBox.maxY - 6 && dotBox.minY <= stemBox.maxY + 26) {
      var maxDx = Math.max(22, stemBox.width * 0.85);
      if (Math.abs(dotBox.cx - stemBox.cx) <= maxDx) {
        return true;
      }
    }
  }
  return false;
}

/* ---------- Offscreen Canvas Rendering ---------- */

function drawStrokeToOffscreenCtx(ctx, stroke, offsetX, offsetY, overrideWidth, overrideColor) {
  var pts = (stroke && Array.isArray(stroke.p)) ? stroke.p : [];
  if (pts.length < 2) { return; }
  var w = overrideWidth || stroke.w || 2.0;
  var c = overrideColor || stroke.c || '#111111';

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = c;
  ctx.fillStyle = c;
  ctx.lineWidth = w;

  if (pts.length === 2) {
    ctx.beginPath();
    ctx.arc(pts[0] - offsetX, pts[1] - offsetY, Math.max(1.2, w * 0.55), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0] - offsetX, pts[1] - offsetY);
  if (pts.length === 4) {
    ctx.lineTo(pts[2] - offsetX, pts[3] - offsetY);
    ctx.stroke();
    return;
  }

  for (var i = 2; i < pts.length - 2; i += 2) {
    var cx = pts[i] - offsetX;
    var cy = pts[i + 1] - offsetY;
    var nx = pts[i + 2] - offsetX;
    var ny = pts[i + 3] - offsetY;
    ctx.quadraticCurveTo(cx, cy, (cx + nx) * 0.5, (cy + ny) * 0.5);
  }
  var lastIdx = pts.length - 2;
  ctx.lineTo(pts[lastIdx] - offsetX, pts[lastIdx + 1] - offsetY);
  ctx.stroke();
}

function renderStrokesOnlyPng(cluster) {
  var bbox = getClusterBBox(cluster);
  var pad = 24;
  var srcW = Math.max(32, bbox.width + pad * 2);
  var srcH = Math.max(32, bbox.height + pad * 2);
  var maxDim = 1024;
  var scale = Math.min(2, maxDim / Math.max(srcW, srcH));
  if (scale <= 0 || !isFinite(scale)) { scale = 1; }

  var canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(srcW * scale));
  canvas.height = Math.max(1, Math.round(srcH * scale));
  var ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  var ox = bbox.minX - pad;
  var oy = bbox.minY - pad;
  for (var i = 0; i < cluster.length; i++) {
    drawStrokeToOffscreenCtx(ctx, cluster[i], ox, oy, Math.max(2.0, cluster[i].w || 1.8), '#111111');
  }

  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

function getBlockPlainPreview(block) {
  if (!block) { return ''; }
  if (block.type === 'text') { return String(block.text || ''); }
  if (block.type === 'math') { return '$$' + String(block.tex || '') + '$$'; }
  if (block.type === 'code') { return String(block.code || ''); }
  if (block.type === 'table') {
    var hdr = (block.headers || []).join(' | ');
    var rows = (block.rows || []).slice(0, 4).map(function (r) { return r.join(' | '); }).join('\n');
    return hdr + (rows ? ('\n' + rows) : '');
  }
  if (block.type === 'details') { return '[Details] ' + String(block.summary || ''); }
  if (block.type === 'tabs') {
    return '[Tabs] ' + (block.tabs || []).map(function (t) { return t.title || ''; }).join(' | ');
  }
  if (block.type === 'graph') { return '[Graph] ' + String(block.title || ''); }
  if (block.type === 'html') { return '[HTML] ' + String(block.title || ''); }
  if (block.type === 'qa') {
    var turns = Array.isArray(block.turns) ? block.turns : [];
    var t = turns[turns.length - 1];
    return t ? ('Q: ' + (t.q || '') + '\nA: ' + (t.a || '')) : '[Q&A]';
  }
  return '';
}

function getDomBlockInkRects(tab) {
  var container = document.getElementById('editor-container');
  if (!container) { return []; }
  var refCanvas = document.getElementById('page-ink-canvas');
  var baseLeft = refCanvas
    ? (refCanvas.getBoundingClientRect().left + (typeof inkOriginX === 'number' ? inkOriginX : 0))
    : container.getBoundingClientRect().left;
  var baseTop = refCanvas
    ? refCanvas.getBoundingClientRect().top
    : container.getBoundingClientRect().top;

  var els = container.querySelectorAll('[data-block-id]');
  var out = [];
  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var bid = el.getAttribute('data-block-id');
    if (!bid) { continue; }
    var r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) { continue; }
    var loc = tab ? findBlockLoc(tab, bid) : null;
    var blk = loc ? loc.block : null;
    out.push({
      id: bid,
      minX: r.left - baseLeft,
      minY: r.top - baseTop,
      maxX: r.right - baseLeft,
      maxY: r.bottom - baseTop,
      width: r.width,
      height: r.height,
      cy: (r.top + r.bottom) * 0.5 - baseTop,
      text: blk ? getBlockPlainPreview(blk) : (el.innerText || '')
    });
  }
  return out;
}

function drawWrappedText(ctx, text, x, y, maxW, maxH, lineHeight) {
  var paragraphs = String(text || '').split('\n');
  var curY = y;
  var maxY = y + maxH;
  for (var p = 0; p < paragraphs.length; p++) {
    var words = paragraphs[p].split(/\s+/);
    var line = '';
    for (var w = 0; w < words.length; w++) {
      var word = words[w];
      if (!word) { continue; }
      var test = line ? (line + ' ' + word) : word;
      if (ctx.measureText(test).width > maxW && line) {
        if (curY + lineHeight > maxY) { return; }
        ctx.fillText(line, x, curY);
        curY += lineHeight;
        line = word;
      } else {
        line = test;
      }
    }
    if (line) {
      if (curY + lineHeight > maxY) { return; }
      ctx.fillText(line, x, curY);
      curY += lineHeight;
    }
  }
}

function renderRegionContextPng(cluster, tab) {
  var clusterBox = getClusterBBox(cluster);
  var blockRects = getDomBlockInkRects(tab);
  var overlapping = [];
  var anchorBlockId = '';
  var bestAnchorDist = Infinity;

  for (var i = 0; i < blockRects.length; i++) {
    var br = blockRects[i];
    var dy = Math.abs(br.cy - clusterBox.cy);
    if (boxesOverlapExpanded(clusterBox, br, 36, 36)) {
      overlapping.push(br);
      if (dy < bestAnchorDist) {
        bestAnchorDist = dy;
        anchorBlockId = br.id;
      }
    } else if (overlapping.length === 0 && dy < bestAnchorDist) {
      bestAnchorDist = dy;
      anchorBlockId = br.id;
    }
  }

  var cropMinX = clusterBox.minX;
  var cropMinY = clusterBox.minY;
  var cropMaxX = clusterBox.maxX;
  var cropMaxY = clusterBox.maxY;

  for (var j = 0; j < overlapping.length; j++) {
    var ob = overlapping[j];
    if (ob.minX < cropMinX) { cropMinX = ob.minX; }
    if (ob.minY < cropMinY) { cropMinY = ob.minY; }
    if (ob.maxX > cropMaxX) { cropMaxX = ob.maxX; }
    if (ob.maxY > cropMaxY) { cropMaxY = ob.maxY; }
  }

  var pad = 36;
  cropMinX -= pad;
  cropMinY -= pad;
  cropMaxX += pad;
  cropMaxY += pad;

  var srcW = Math.max(80, cropMaxX - cropMinX);
  var srcH = Math.max(80, cropMaxY - cropMinY);
  var maxDim = 1280;
  var scale = Math.min(2, maxDim / Math.max(srcW, srcH));
  if (scale <= 0 || !isFinite(scale)) { scale = 1; }

  var canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(srcW * scale));
  canvas.height = Math.max(1, Math.round(srcH * scale));
  var ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  /* Draw intersecting document blocks in soft gray with [b-xxx] ID tags */
  for (var k = 0; k < blockRects.length; k++) {
    var b = blockRects[k];
    if (!boxesOverlapExpanded({ minX: cropMinX, minY: cropMinY, maxX: cropMaxX, maxY: cropMaxY }, b, 0, 0)) {
      continue;
    }
    var rx = b.minX - cropMinX;
    var ry = b.minY - cropMinY;
    var rw = Math.max(20, b.width);
    var rh = Math.max(20, b.height);

    ctx.fillStyle = '#fafafa';
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 1;
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeRect(rx, ry, rw, rh);

    ctx.font = 'bold 10px monospace';
    ctx.fillStyle = '#444444';
    ctx.textBaseline = 'top';
    ctx.fillText('[' + b.id + ']', rx + 4, ry + 3);

    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#555555';
    drawWrappedText(ctx, b.text, rx + 6, ry + 16, Math.max(20, rw - 12), Math.max(14, rh - 18), 15);
  }

  /* Draw handwritten ink strokes on top in bold #000 */
  for (var s = 0; s < cluster.length; s++) {
    drawStrokeToOffscreenCtx(ctx, cluster[s], cropMinX, cropMinY, 2.2, '#000000');
  }

  return {
    base64: canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, ''),
    overlappingBlockIds: overlapping.map(function (b) { return b.id; }),
    anchorBlockId: anchorBlockId
  };
}

/* ---------- Stroke Removal & Block Insertion Helpers ---------- */

function removeClusterFromTab(tab, cluster) {
  if (!tab || !Array.isArray(tab.ink) || !Array.isArray(cluster) || cluster.length === 0) {
    return;
  }
  var idSet = {};
  for (var i = 0; i < cluster.length; i++) {
    if (cluster[i] && cluster[i].id) {
      idSet[cluster[i].id] = true;
    }
  }
  tab.ink = tab.ink.filter(function (st) {
    return !(st && st.id && idSet[st.id]) && cluster.indexOf(st) === -1;
  });
}

function findInsertionIndexForY(tab, targetY) {
  if (!tab || !Array.isArray(tab.blocks) || tab.blocks.length === 0) {
    return 0;
  }
  var rects = getDomBlockInkRects(tab);
  if (rects.length === 0) {
    return tab.blocks.length;
  }
  var topLevelIdxById = {};
  for (var i = 0; i < tab.blocks.length; i++) {
    topLevelIdxById[tab.blocks[i].id] = i;
  }

  var bestIdx = tab.blocks.length;
  var bestDist = Infinity;
  for (var j = 0; j < rects.length; j++) {
    var r = rects[j];
    if (typeof topLevelIdxById[r.id] !== 'number') { continue; }
    var d = Math.abs(r.cy - targetY);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = (targetY >= r.cy) ? (topLevelIdxById[r.id] + 1) : topLevelIdxById[r.id];
    }
  }
  return Math.max(0, Math.min(tab.blocks.length, bestIdx));
}

function applyInkAiEditOps(tab, ops) {
  if (!tab || !Array.isArray(ops)) { return; }
  ops.forEach(function (op) {
    if (!op || !op.op) { return; }
    if (op.op === 'replace' && op.blockId) {
      var loc1 = findBlockLoc(tab, op.blockId);
      if (loc1) {
        var newBlks = normalizeBlocks(op.blocks);
        loc1.list.splice.apply(loc1.list, [loc1.index, 1].concat(newBlks));
      }
    } else if (op.op === 'insert_after' && op.blockId) {
      var loc2 = findBlockLoc(tab, op.blockId);
      if (loc2) {
        var newBlks2 = normalizeBlocks(op.blocks);
        loc2.list.splice.apply(loc2.list, [loc2.index + 1, 0].concat(newBlks2));
      }
    } else if (op.op === 'delete' && op.blockId) {
      var loc3 = findBlockLoc(tab, op.blockId);
      if (loc3) {
        loc3.list.splice(loc3.index, 1);
        if (loc3.list.length === 0) {
          loc3.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
        }
      }
    } else if (op.op === 'replace_tab') {
      tab.blocks = normalizeBlocks(op.blocks);
    }
  });

  if (tab.blocks.length === 0) {
    tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
  }
  var lastB = tab.blocks[tab.blocks.length - 1];
  if (lastB && lastB.type !== 'text') {
    tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
  }
  if (typeof renumberOrderedLists === 'function') {
    renumberOrderedLists(tab.blocks);
  }
}

/* ---------- Auto ? / ! Handwritten AI Trigger ---------- */

function buildInkAiSystemPrompt() {
  return [
    'You are an AI vision assistant embedded in an E-ink ML learning notetaker (ml-notes).',
    'You are given an image showing gray document blocks labeled with [b-xxx] IDs, with black handwritten stylus ink drawn on top (which may include text, math symbols/LaTeX, circles, underlines, or arrows), plus the full serialized text of the active tab.',
    '',
    'DECIDE WHETHER TO ACT:',
    '- ONLY act if the black handwritten ink clearly ends with "?" (a question) OR "!" (any edit/insert command — no circle required; e.g., "insert an example!", "add a proof!", "graph sigmoid!", OR circling/underlining a block and writing "remove!", "simplify!", "rewrite!").',
    '- If the handwriting does NOT clearly end with "?" or "!", return strictly: {"action": "none"}',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary outside JSON):',
    '',
    '1. If NO trailing ? or !:',
    '{"action": "none"}',
    '',
    '2. If it ends with "?" (QUESTION):',
    '{',
    '  "action": "answer",',
    '  "question": "Transcribed handwritten question using $...$ for inline LaTeX",',
    '  "anchorBlockId": "b-...",',
    '  "answer": "Concise, direct plain-English answer with $...$ / $$...$$ LaTeX. Easy to scan on E-ink."',
    '}',
    '',
    '3. If it ends with "!" (EDIT COMMAND):',
    '{',
    '  "action": "edit",',
    '  "summary": "Short 3-6 word summary of edit",',
    '  "ops": [ ... ]',
    '}',
    '',
    'AVAILABLE OPS:',
    '- {"op": "replace", "blockId": "b-...", "blocks": [BLOCK, ...]}',
    '- {"op": "insert_after", "blockId": "b-...", "blocks": [BLOCK, ...]}',
    '- {"op": "delete", "blockId": "b-..."}',
    '- {"op": "replace_tab", "blocks": [BLOCK, ...]}',
    '',
    'BLOCK SCHEMAS:',
    '- {"type": "text", "text": "..."}  (supports # / ## / ### headings, 1. numbered lists, - bullets, **bold**, *italic*, `code`, inline $latex$)',
    '- {"type": "math", "tex": "..."}  (display LaTeX WITHOUT $$ delimiters)',
    '- {"type": "table", "headers": ["Col1", "Col2"], "rows": [["r1c1", "r1c2"]]}',
    '- {"type": "tabs", "tabs": [{"title": "Tab 1", "blocks": [BLOCK, ...]}]}',
    '- {"type": "details", "summary": "Section Title", "open": false, "blocks": [BLOCK, ...]}',
    '- {"type": "graph", "title": "Title", "xLabel": "x", "yLabel": "y", "xMin": -5, "xMax": 5, "series": [{"label": "y", "fn": "x^2"}]}',
    '- {"type": "html", "title": "Optional label", "html": "<div ...>...</div>"}  (monochrome E-ink palette only)',
    '- {"type": "code", "lang": "python", "code": "..."}',
    '',
    'RULES:',
    '- Pay close attention to circles, underlines, or arrows pointing to specific [b-xxx] blocks. When no circle/arrow is drawn (e.g. "insert an example!" written in blank space or under a section), use the surrounding page context and insert_after the Suggested anchorBlockId (right where the user wrote).',
    '- Escape all LaTeX backslashes properly for valid JSON (e.g. "\\\\frac{1}{\\\\sqrt{d_k}}", "\\\\theta").'
  ].join('\n');
}

function runInkAiOnCluster(doc, tab, seedStroke) {
  if (!doc || !tab || !seedStroke || inkAiInFlight) { return; }
  var strokes = getTabInk(tab);
  var cluster = findInkCluster(strokes, seedStroke);
  if (cluster.length === 0) { return; }

  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    showStatus('Set Gemini API key to use handwritten ? / !', false, 3200);
    return;
  }

  var docId = doc.id;
  var tabId = tab.id;
  var ctx = renderRegionContextPng(cluster, tab);
  var docText = serializeTabForAi(doc, tab);
  var userText = [
    docText,
    '',
    '=== HANDWRITTEN INK CONTEXT ===',
    'Overlapping/adjacent block IDs: ' + (ctx.overlappingBlockIds.length ? ctx.overlappingBlockIds.join(', ') : '(none)'),
    'Suggested anchorBlockId: ' + (ctx.anchorBlockId || '(none)'),
    'Inspect the attached image of the handwritten black ink over the gray blocks and respond with strict JSON.'
  ].join('\n');

  inkAiInFlight = true;
  showStatus('Reading handwriting...', true);

  callGeminiGenerate(
    GEMINI_MODEL_PRIMARY,
    apiKey,
    buildInkAiSystemPrompt(),
    [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'image/png', data: ctx.base64 } },
        { text: userText }
      ]
    }],
    1,
    { useTools: false, jsonMode: true }
  ).then(function (res) {
    var parsed = parseJsonFromGemini(res.text);
    if (!parsed || !parsed.action || parsed.action === 'none') {
      showStatus('', false);
      return;
    }

    var curDoc = getDocById(docId);
    if (!curDoc) { return; }
    var curTab = curDoc.tabs.find(function (t) { return t.id === tabId; });
    if (!curTab) { return; }

    if (parsed.action === 'answer') {
      pushUndo(curDoc, 'Handwritten question', true);
      removeClusterFromTab(curTab, cluster);

      var qaBlock = {
        id: uid('b'),
        type: 'qa',
        turns: [{
          q: String(parsed.question || 'Handwritten question'),
          a: String(parsed.answer || ''),
          sources: []
        }],
        pageIdx: 0,
        backend: 'gemini',
        createdAt: Date.now()
      };

      var anchorId = parsed.anchorBlockId || ctx.anchorBlockId;
      var anchorLoc = anchorId ? findBlockLoc(curTab, anchorId) : null;
      if (anchorLoc) {
        anchorLoc.list.splice(anchorLoc.index + 1, 0, qaBlock);
      } else {
        curTab.blocks.push(qaBlock);
      }
      if (curTab.blocks[curTab.blocks.length - 1].type !== 'text') {
        curTab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() + 1 });
      }

      saveState();
      if (curDoc.id === state.activeDocId && curTab.id === curDoc.activeTabId) {
        renderEditor();
        redrawPageInk();
        updateInkUi();
      }
      showStatus('Answered handwritten question', false, 2400);
      return;
    }

    if (parsed.action === 'edit' && Array.isArray(parsed.ops) && parsed.ops.length > 0) {
      pushUndo(curDoc, 'Ink AI: ' + (parsed.summary || 'Edit'), true);
      removeClusterFromTab(curTab, cluster);
      applyInkAiEditOps(curTab, parsed.ops);

      saveState();
      if (curDoc.id === state.activeDocId && curTab.id === curDoc.activeTabId) {
        renderEditor();
        redrawPageInk();
        updateInkUi();
      }
      showStatus(parsed.summary || 'Applied handwritten edit', false, 2800);
      return;
    }

    showStatus('', false);
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed';
    showStatus('Ink AI error: ' + msg, false, 4000);
  }).then(function () {
    inkAiInFlight = false;
  });
}

window.onInkStrokeCommitted = function (stroke) {
  if (inkAiTimer) {
    clearTimeout(inkAiTimer);
    inkAiTimer = null;
  }
  if (!stroke) { return; }

  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!doc || !tab) { return; }
  var strokes = getTabInk(tab);

  if (!looksLikeTrailingPunctuation(strokes, stroke)) {
    return;
  }

  inkAiTimer = setTimeout(function () {
    inkAiTimer = null;
    runInkAiOnCluster(doc, tab, stroke);
  }, 900);
};

/* ---------- Hover-Click S Pen OCR (with LaTeX support) ---------- */

function buildInkOcrSystemPrompt() {
  return [
    'You are a high-precision handwriting and mathematical OCR engine for ml-notes.',
    'Transcribe the handwritten black ink in the image into clean ml-notes blocks.',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary outside JSON):',
    '{"blocks": [ ... ]}',
    '',
    'BLOCK SCHEMAS:',
    '- Standalone equation or formula: {"type": "math", "tex": "..."}  (NO $$ delimiters)',
    '- Prose or mixed text + inline math: {"type": "text", "text": "... $...$ ..."}',
    '',
    'RULES:',
    '- Preserve exact math symbols, subscripts, superscripts, fractions, matrices, Greek letters, derivatives, integrals, sums, vectors, and hats/bars.',
    '- Escape all LaTeX backslashes properly for valid JSON (e.g. "\\\\frac{1}{n}\\\\sum_{i=1}^n x_i", "\\\\nabla_{\\\\theta} L").',
    '- Do not add commentary or explanations; transcribe only what is written.'
  ].join('\n');
}

function parseOcrBlocksFromGemini(raw) {
  var cleaned = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!cleaned) { return []; }

  var candidates = [cleaned];
  var objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch && objMatch[0] !== cleaned) { candidates.push(objMatch[0]); }
  var arrMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrMatch && arrMatch[0] !== cleaned) { candidates.push(arrMatch[0]); }

  for (var i = 0; i < candidates.length; i++) {
    var c = candidates[i];
    var parsed = null;
    try {
      parsed = JSON.parse(repairJsonString(c));
    } catch (e1) {
      try {
        parsed = JSON.parse(c);
      } catch (e2) {}
    }
    if (!parsed) { continue; }
    if (Array.isArray(parsed)) { return parsed; }
    if (typeof parsed === 'object') {
      if (Array.isArray(parsed.blocks)) { return parsed.blocks; }
      if (parsed.type === 'math' || parsed.type === 'text') { return [parsed]; }
      if (typeof parsed.tex === 'string' && parsed.tex.trim()) {
        return [{ type: 'math', tex: parsed.tex }];
      }
      if (typeof parsed.text === 'string' && parsed.text.trim()) {
        return [{ type: 'text', text: parsed.text }];
      }
    }
  }
  return [];
}

function ocrInkCluster(doc, tab, cluster) {
  if (!doc || !tab || !Array.isArray(cluster) || cluster.length === 0) {
    showStatus('No handwriting to OCR', false, 2000);
    return;
  }
  if (inkAiInFlight) { return; }

  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    showStatus('Set Gemini API key to use handwriting OCR', false, 3200);
    return;
  }

  var docId = doc.id;
  var tabId = tab.id;
  var clusterBox = getClusterBBox(cluster);
  var pngBase64 = renderStrokesOnlyPng(cluster);

  inkAiInFlight = true;
  showStatus('OCR handwriting...', true);

  callGeminiGenerate(
    GEMINI_MODEL_PRIMARY,
    apiKey,
    buildInkOcrSystemPrompt(),
    [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'image/png', data: pngBase64 } },
        { text: 'Transcribe this handwritten note/math into ml-notes blocks.' }
      ]
    }],
    1,
    { useTools: false, jsonMode: true }
  ).then(function (res) {
    var rawBlocks = parseOcrBlocksFromGemini(res.text);
    var normBlocks = normalizeBlocks(rawBlocks);
    if (normBlocks.length === 0) {
      showStatus('Could not recognize handwriting', false, 2400);
      return;
    }

    var curDoc = getDocById(docId);
    if (!curDoc) { return; }
    var curTab = curDoc.tabs.find(function (t) { return t.id === tabId; });
    if (!curTab) { return; }

    var insertIdx = findInsertionIndexForY(curTab, clusterBox.cy);
    pushUndo(curDoc, 'OCR handwriting', true);
    removeClusterFromTab(curTab, cluster);
    curTab.blocks.splice.apply(curTab.blocks, [insertIdx, 0].concat(normBlocks));

    var lastB = curTab.blocks[curTab.blocks.length - 1];
    if (lastB && lastB.type !== 'text') {
      curTab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() + 1 });
    }

    saveState();
    if (curDoc.id === state.activeDocId && curTab.id === curDoc.activeTabId) {
      renderEditor();
      redrawPageInk();
      updateInkUi();
    }
    showStatus('Converted handwriting to text/LaTeX', false, 2400);
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed';
    showStatus('OCR error: ' + msg, false, 4000);
  }).then(function () {
    inkAiInFlight = false;
  });
}

function ocrInkClusterAt(docX, docY) {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!doc || !tab) { return; }
  var strokes = getTabInk(tab);
  var cluster = findClusterNearPoint(strokes, docX, docY, 75);
  if (cluster.length === 0) {
    showStatus('No handwriting under pen to OCR', false, 2200);
    return;
  }
  ocrInkCluster(doc, tab, cluster);
}

window.addEventListener('einkbro-stylus-hover-click', function (e) {
  if (!e || !e.detail) { return; }
  var clientX = Number(e.detail.clientX);
  var clientY = Number(e.detail.clientY);
  if (!isFinite(clientX) || !isFinite(clientY)) { return; }

  var canvasEl = document.getElementById('page-ink-canvas');
  var containerEl = document.getElementById('editor-container');
  var docX = 0;
  var docY = 0;
  if (canvasEl) {
    var rect = canvasEl.getBoundingClientRect();
    var ox = (typeof inkOriginX === 'number') ? inkOriginX : 0;
    docX = clientX - rect.left - ox;
    docY = clientY - rect.top;
  } else if (containerEl) {
    var cRect = containerEl.getBoundingClientRect();
    docX = clientX - cRect.left;
    docY = clientY - cRect.top;
  } else {
    return;
  }
  ocrInkClusterAt(docX, docY);
});

window.ocrNearestInk = function () {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!doc || !tab) { return; }
  var strokes = getTabInk(tab);
  if (strokes.length === 0) {
    showStatus('No handwriting on this tab to OCR', false, 2200);
    return;
  }
  var latest = strokes[strokes.length - 1];
  var cluster = findInkCluster(strokes, latest);
  ocrInkCluster(doc, tab, cluster);
};

window.runInkAiOnLatest = function () {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!doc || !tab) { return; }
  var strokes = getTabInk(tab);
  if (strokes.length === 0) {
    showStatus('No handwriting on this tab', false, 2200);
    return;
  }
  runInkAiOnCluster(doc, tab, strokes[strokes.length - 1]);
};

/* Wire compact OCR button on #ink-toolbar */
(function wireInkOcrToolbarBtn() {
  var btn = document.getElementById('ink-ocr-btn');
  if (btn) {
    btn.addEventListener('click', function () {
      window.ocrNearestInk();
    });
  }
})();
