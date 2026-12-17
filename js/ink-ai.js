'use strict';

/* ---------- Handwritten AI Triggers (? / !) & S Pen Hover-Click OCR ---------- */

var inkAiTimer = null;
var inkHoverOcrTimer = null;
var inkAiInFlight = false;
var inkAiOverlayEl = null;

function ensureInkAiOverlayEl() {
  if (inkAiOverlayEl && inkAiOverlayEl.parentNode) {
    return inkAiOverlayEl;
  }
  var scrollEl = document.getElementById('editor-scroll');
  if (!scrollEl) { return null; }
  var el = document.createElement('div');
  el.id = 'ink-ai-region-overlay';
  el.className = 'ink-ai-region-overlay';
  el.setAttribute('aria-hidden', 'true');
  var badge = document.createElement('span');
  badge.className = 'ink-ai-region-badge';
  el.appendChild(badge);
  scrollEl.appendChild(el);
  inkAiOverlayEl = el;
  return el;
}

function showInkAiPreviewBox(box, label, isRunning) {
  if (!box) { return; }
  var el = ensureInkAiOverlayEl();
  if (!el) { return; }
  var ox = (typeof inkOriginX === 'number') ? inkOriginX : 0;
  var left = Math.max(4, Math.round(box.minX + ox));
  var top = Math.max(4, Math.round(box.minY));
  var width = Math.max(28, Math.round(box.maxX - box.minX));
  var height = Math.max(24, Math.round(box.maxY - box.minY));

  el.style.left = left + 'px';
  el.style.top = top + 'px';
  el.style.width = width + 'px';
  el.style.height = height + 'px';
  el.classList.toggle('is-running', Boolean(isRunning));
  el.classList.add('is-visible');

  var badge = el.querySelector('.ink-ai-region-badge');
  if (badge) {
    badge.textContent = String(label || 'AI');
  }
}

function hideInkAiPreviewBox() {
  if (!inkAiOverlayEl) { return; }
  inkAiOverlayEl.classList.remove('is-visible', 'is-running');
}

function computeRegionContextBox(cluster, tab) {
  var clusterBox = getClusterBBox(cluster);
  var blockRects = getDomBlockInkRects(tab);
  var cropMinX = clusterBox.minX;
  var cropMinY = clusterBox.minY;
  var cropMaxX = clusterBox.maxX;
  var cropMaxY = clusterBox.maxY;

  var allTabStrokes = getTabInk(tab);
  var clusterIdSet = {};
  for (var ci = 0; ci < cluster.length; ci++) {
    if (cluster[ci] && cluster[ci].id) { clusterIdSet[cluster[ci].id] = true; }
  }
  for (var ti = 0; ti < allTabStrokes.length; ti++) {
    var ts = allTabStrokes[ti];
    if (!ts || (ts.id && clusterIdSet[ts.id]) || cluster.indexOf(ts) !== -1) { continue; }
    var tb = getStrokeBBox(ts);
    if (boxesOverlapExpanded(clusterBox, tb, 120, 160)) {
      if (tb.minX < cropMinX) { cropMinX = tb.minX; }
      if (tb.minY < cropMinY) { cropMinY = tb.minY; }
      if (tb.maxX > cropMaxX) { cropMaxX = tb.maxX; }
      if (tb.maxY > cropMaxY) { cropMaxY = tb.maxY; }
    }
  }
  for (var j = 0; j < blockRects.length; j++) {
    var br = blockRects[j];
    if (boxesOverlapExpanded(clusterBox, br, 36, 36)) {
      if (br.minX < cropMinX) { cropMinX = br.minX; }
      if (br.minY < cropMinY) { cropMinY = br.minY; }
      if (br.maxX > cropMaxX) { cropMaxX = br.maxX; }
      if (br.maxY > cropMaxY) { cropMaxY = br.maxY; }
    }
  }
  var pad = 12;
  return {
    minX: cropMinX - pad,
    minY: cropMinY - pad,
    maxX: cropMaxX + pad,
    maxY: cropMaxY + pad
  };
}

function gatherCheckmarkContextCluster(strokes, checkStroke) {
  var checkBox = getStrokeBBox(checkStroke);
  var contextCluster = [checkStroke];
  for (var i = 0; i < strokes.length; i++) {
    var st = strokes[i];
    if (!st || st === checkStroke || (checkStroke.id && st.id === checkStroke.id)) { continue; }
    var sb = getStrokeBBox(st);
    if (boxesOverlapExpanded(checkBox, sb, 260, 180)) {
      contextCluster.push(st);
    }
  }
  return contextCluster;
}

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

function getStrokeBottomTipX(stroke) {
  var pts = (stroke && Array.isArray(stroke.p)) ? stroke.p : [];
  if (pts.length < 2) { return 0; }
  var bestY = -Infinity;
  var bestX = pts[pts.length - 2];
  for (var i = 0; i < pts.length; i += 2) {
    if (pts[i + 1] > bestY) {
      bestY = pts[i + 1];
      bestX = pts[i];
    }
  }
  return bestX;
}

function getStrokePathLength(stroke) {
  var pts = (stroke && Array.isArray(stroke.p)) ? stroke.p : [];
  var len = 0;
  for (var i = 2; i < pts.length; i += 2) {
    len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  }
  return len;
}

function looksLikePunctuationStem(stemStroke, stemBox) {
  if (!stemStroke || !stemBox) { return false; }
  var pts = Array.isArray(stemStroke.p) ? stemStroke.p : [];
  if (pts.length < 4) { return false; }

  /* Must be tall enough to be a ? or ! stem, and not a wide word/bar */
  if (stemBox.height < 9) { return false; }
  if (stemBox.width > Math.max(stemBox.height * 1.45, 28)) { return false; }

  var startX = pts[0];
  var startY = pts[1];
  var endX = pts[pts.length - 2];
  var endY = pts[pts.length - 1];

  /* Both ? and ! end in the lower ~40% and are not drawn bottom-to-top.
     Allow ? hooks that start mid-left and arch up before descending. */
  if (endY < stemBox.maxY - stemBox.height * 0.38) { return false; }
  if (startY > stemBox.maxY - stemBox.height * 0.22) { return false; }
  var hasTopArch = (stemBox.minY < startY - stemBox.height * 0.12);
  if (!hasTopArch && endY <= startY + stemBox.height * 0.16) { return false; }
  if (hasTopArch && endY <= startY) { return false; }

  var pathLen = getStrokePathLength(stemStroke);
  var chordLen = Math.hypot(endX - startX, endY - startY);

  /* Reject complex multi-letter/cursive scribbles */
  if (pathLen > (stemBox.width + stemBox.height) * 3.0) { return false; }

  /* Case A: Vertical/slanted '!' stem (or very narrow fast '?') */
  if (stemBox.width <= Math.max(10, stemBox.height * 0.48)) {
    return pathLen <= Math.max(chordLen * 2.0, stemBox.height * 2.2);
  }

  /* Case B: Curved '?' hook: bulges rightward in upper 85% */
  var maxX = -Infinity;
  var maxXY = stemBox.maxY;
  for (var i = 0; i < pts.length; i += 2) {
    if (pts[i] > maxX) {
      maxX = pts[i];
      maxXY = pts[i + 1];
    }
  }
  if (maxXY > stemBox.minY + stemBox.height * 0.85) { return false; }

  return true;
}

function isDotUnderStem(dotStroke, stemStroke) {
  if (!dotStroke || !stemStroke || dotStroke === stemStroke) { return false; }

  /* Dot must be drawn shortly after its stem */
  if (dotStroke.ts && stemStroke.ts) {
    var dt = dotStroke.ts - stemStroke.ts;
    if (dt < 0 || dt > 3000) { return false; }
  }

  var dotBox = getStrokeBBox(dotStroke);
  var stemBox = getStrokeBBox(stemStroke);

  if (!looksLikePunctuationStem(stemStroke, stemBox)) { return false; }

  /* Dot must be genuinely small (rejects lowercase letters, crossbars, subscripts) */
  var maxDotDim = Math.max(12, Math.min(18, stemBox.height * 0.55));
  if (dotBox.width > maxDotDim || dotBox.height > maxDotDim) { return false; }
  if (getStrokePathLength(dotStroke) > 42) { return false; }

  /* Dot must sit clearly below the bottom of the stem (not overlapping the middle or on the next line) */
  if (dotBox.cy <= stemBox.cy) { return false; }
  var minYAllowed = stemBox.maxY - Math.max(6, stemBox.height * 0.22);
  var maxYAllowed = stemBox.maxY + Math.max(30, stemBox.height * 0.85);
  if (dotBox.minY < minYAllowed || dotBox.minY > maxYAllowed) { return false; }

  /* Reject a normal period "." sitting far to the right of a letter at the baseline */
  if (dotBox.cx > stemBox.maxX + 10 && dotBox.cy <= stemBox.maxY + 4) { return false; }

  /* Dot must align horizontally under the bottom tip / end / center of the stem */
  var pts = Array.isArray(stemStroke.p) ? stemStroke.p : [];
  var endX = pts.length >= 2 ? pts[pts.length - 2] : stemBox.cx;
  var bottomX = getStrokeBottomTipX(stemStroke);
  var dx = Math.min(
    Math.abs(dotBox.cx - endX),
    Math.abs(dotBox.cx - bottomX),
    Math.abs(dotBox.cx - stemBox.cx)
  );
  var maxDx = Math.max(16, Math.min(30, stemBox.height * 0.65));
  return dx <= maxDx;
}

function findPunctuationPair(strokes, lastStroke) {
  if (!Array.isArray(strokes) || strokes.length < 2 || !lastStroke) {
    return null;
  }
  var lastIdx = strokes.lastIndexOf(lastStroke);
  if (lastIdx <= 0) { return null; }

  /* Check up to 3 immediately preceding strokes (standard stem-then-dot for ? or !) */
  var startIdx = Math.max(0, lastIdx - 3);
  for (var i = lastIdx - 1; i >= startIdx; i--) {
    if (isDotUnderStem(lastStroke, strokes[i])) {
      return { stem: strokes[i], dot: lastStroke };
    }
  }

  return null;
}

function looksLikeTrailingPunctuation(strokes, lastStroke) {
  return Boolean(findPunctuationPair(strokes, lastStroke));
}

function looksLikeQuestionMarkPair(qPair) {
  if (!qPair || !qPair.stem || !qPair.dot) { return false; }
  var stem = qPair.stem;
  var pts = Array.isArray(stem.p) ? stem.p : [];
  if (pts.length < 4) { return false; }
  var stemBox = getStrokeBBox(stem);
  var chordLen = Math.hypot(pts[pts.length - 2] - pts[0], pts[pts.length - 1] - pts[1]);
  var pathLen = getStrokePathLength(stem);
  /* Reject purely straight narrow '!' stems while accepting normal and narrow '?' hooks */
  if (stemBox.width < Math.max(4.5, stemBox.height * 0.18) && pathLen <= chordLen * 1.08) {
    return false;
  }
  return true;
}

function looksLikeLetterInWord(stroke, allStrokes, excludeStrokes) {
  if (!stroke || !Array.isArray(allStrokes)) { return false; }
  var bbox = getStrokeBBox(stroke);
  /* Large circles/underlines are not single letters inside a handwritten word */
  if (bbox.width >= 44 || bbox.height >= 40) { return false; }
  var stTs = stroke.ts || 0;
  var adjacent = 0;
  var nearbyLine = 0;
  for (var i = 0; i < allStrokes.length; i++) {
    var other = allStrokes[i];
    if (!other || other === stroke || (stroke.id && other.id === stroke.id)) { continue; }
    if (excludeStrokes && excludeStrokes.indexOf(other) !== -1) { continue; }
    if (stTs && other.ts && Math.abs(other.ts - stTs) > 2500) { continue; }
    var ob = getStrokeBBox(other);
    if (ob.width < 4 && ob.height < 4) { continue; }
    /* Ignore strokes enclosed inside this stroke (e.g. a small circle around a symbol) */
    if (ob.cx >= bbox.minX && ob.cx <= bbox.maxX && ob.cy >= bbox.minY && ob.cy <= bbox.maxY) {
      continue;
    }
    var dy = Math.abs(ob.cy - bbox.cy);
    if (dy > Math.max(16, bbox.height * 0.9)) { continue; }
    var hGap = Math.max(0, Math.max(bbox.minX, ob.minX) - Math.min(bbox.maxX, ob.maxX));
    var similarHeight = (ob.height >= Math.max(5, bbox.height * 0.4) && ob.height <= Math.max(46, bbox.height * 2.5));
    if (!similarHeight) { continue; }
    if (hGap <= 24) {
      adjacent++;
      if (adjacent >= 1) { return true; }
    }
    if (hGap <= 55) {
      nearbyLine++;
      if (nearbyLine >= 2) { return true; }
    }
  }
  return false;
}

function looksLikeUnderlineStroke(stroke, allStrokes, tab, lenient, excludeStrokes) {
  if (!stroke || !Array.isArray(stroke.p) || stroke.p.length < 4) {
    return false;
  }
  var pts = stroke.p;
  var bbox = getStrokeBBox(stroke);
  var minW = lenient ? 28 : 26;
  var maxH = lenient ? 44 : 42;
  var maxRatio = lenient ? 0.36 : 0.34;
  var minAspect = lenient ? 2.2 : 2.1;
  var minSpan = 0.65;
  var maxPathRatio = lenient ? 1.75 : 1.65;

  if (bbox.width < minW) { return false; }
  if (bbox.height > Math.max(26, bbox.width * maxRatio) || bbox.height > maxH) {
    return false;
  }
  if (bbox.width < Math.max(minW, bbox.height * minAspect)) {
    return false;
  }

  var startX = pts[0];
  var endX = pts[pts.length - 2];
  if (Math.abs(endX - startX) < bbox.width * minSpan) {
    return false;
  }
  var pathLen = getStrokePathLength(stroke);
  if (pathLen > bbox.width * maxPathRatio) {
    return false;
  }

  if (looksLikeLetterInWord(stroke, allStrokes, excludeStrokes)) {
    return false;
  }

  /* Must have typed content, AI response, or handwritten ink directly above it */
  var aboveBand = {
    minX: bbox.minX - 8,
    maxX: bbox.maxX + 8,
    minY: bbox.minY - 56,
    maxY: bbox.maxY + 6
  };
  var blockRects = getDomBlockInkRects(tab);
  for (var k = 0; k < blockRects.length; k++) {
    var br = blockRects[k];
    if (br.text && br.text.trim() && boxesOverlapExpanded(aboveBand, br, 0, 0)) {
      return true;
    }
  }
  if (Array.isArray(allStrokes)) {
    for (var s = 0; s < allStrokes.length; s++) {
      var st = allStrokes[s];
      if (!st || st === stroke || (stroke.id && st.id === stroke.id)) { continue; }
      if (excludeStrokes && excludeStrokes.indexOf(st) !== -1) { continue; }
      var sb = getStrokeBBox(st);
      if (sb.width < 10 && sb.height < 10) { continue; }
      if (sb.cy < bbox.cy && boxesOverlapExpanded(aboveBand, sb, 0, 0)) {
        return true;
      }
    }
  }
  return false;
}

function findBlockIdForBBox(bbox, blockRects) {
  var bestId = '';
  var bestOverlap = 0;
  for (var i = 0; i < blockRects.length; i++) {
    var br = blockRects[i];
    var ix = Math.max(0, Math.min(bbox.maxX, br.maxX) - Math.max(bbox.minX, br.minX));
    var iy = Math.max(0, Math.min(bbox.maxY + 4, br.maxY) - Math.max(bbox.minY - 36, br.minY));
    var area = ix * iy;
    if (area > bestOverlap) {
      bestOverlap = area;
      bestId = br.id;
    }
  }
  return bestId;
}

function findUnderlineGroup(strokes, seedUnderline, tab, excludeList) {
  if (!Array.isArray(strokes) || !seedUnderline) { return []; }
  var excludeSet = {};
  if (Array.isArray(excludeList)) {
    for (var e = 0; e < excludeList.length; e++) {
      if (excludeList[e] && excludeList[e].id) { excludeSet[excludeList[e].id] = true; }
    }
  }
  var blockRects = getDomBlockInkRects(tab);
  var candidates = [];
  for (var i = 0; i < strokes.length; i++) {
    var st = strokes[i];
    if (!st || (st.id && excludeSet[st.id])) { continue; }
    if (st === seedUnderline || looksLikeUnderlineStroke(st, strokes, tab, true)) {
      var sb = getStrokeBBox(st);
      candidates.push({
        stroke: st,
        bbox: sb,
        blockId: findBlockIdForBBox(sb, blockRects)
      });
    }
  }

  var seedIdx = -1;
  for (var c = 0; c < candidates.length; c++) {
    if (candidates[c].stroke === seedUnderline) { seedIdx = c; break; }
  }
  if (seedIdx === -1) { return [seedUnderline]; }

  var visited = {};
  visited[seedIdx] = true;
  var queue = [seedIdx];
  var group = [candidates[seedIdx]];

  while (queue.length > 0) {
    var cur = candidates[queue.shift()];
    var ub = cur.bbox;
    for (var j = 0; j < candidates.length; j++) {
      if (visited[j]) { continue; }
      var nxt = candidates[j];
      var vb = nxt.bbox;
      var dy = Math.abs(vb.cy - ub.cy);
      if (dy > 74) { continue; }
      var hGap = Math.max(0, Math.max(ub.minX, vb.minX) - Math.min(ub.maxX, vb.maxX));
      var sameBlock = Boolean(cur.blockId && nxt.blockId && cur.blockId === nxt.blockId);
      var sameLine = (dy <= 22 && hGap <= 90);
      var adjacentLine = (dy > 12 && dy <= 74 && (hGap <= 180 || sameBlock));
      var closeInTime = (!cur.stroke.ts || !nxt.stroke.ts || Math.abs(cur.stroke.ts - nxt.stroke.ts) <= 35000);
      if ((sameLine || adjacentLine) && closeInTime) {
        visited[j] = true;
        queue.push(j);
        group.push(nxt);
      }
    }
  }

  group.sort(function (a, b) {
    if (Math.abs(a.bbox.cy - b.bbox.cy) > 16) {
      return a.bbox.cy - b.bbox.cy;
    }
    return a.bbox.minX - b.bbox.minX;
  });

  return group.map(function (item) { return item.stroke; });
}

function getUnderlinedInkStrokes(uGroup, allStrokes) {
  if (!Array.isArray(uGroup) || uGroup.length === 0 || !Array.isArray(allStrokes)) { return []; }
  var out = [];
  for (var u = 0; u < uGroup.length; u++) {
    var ub = getStrokeBBox(uGroup[u]);
    var aboveBand = {
      minX: ub.minX - 6,
      maxX: ub.maxX + 6,
      minY: ub.minY - 56,
      maxY: ub.maxY + 2
    };
    for (var i = 0; i < allStrokes.length; i++) {
      var st = allStrokes[i];
      if (!st || uGroup.indexOf(st) !== -1 || out.indexOf(st) !== -1) { continue; }
      var sb = getStrokeBBox(st);
      if (sb.cy < ub.cy && boxesOverlapExpanded(aboveBand, sb, 0, 0)) {
        out.push(st);
      }
    }
  }
  return out;
}

function hasRecentQuestionWordsLeftOf(strokes, qPair, excludeStrokes, markTs, markBBox) {
  var qBox = getClusterBBox([qPair.stem, qPair.dot]);
  var stemTs = qPair.stem.ts || 0;
  var leftBand = {
    minX: qBox.minX - 110,
    maxX: qBox.minX + 10,
    minY: qBox.minY - 18,
    maxY: qBox.maxY + 18
  };
  var count = 0;
  for (var i = 0; i < strokes.length; i++) {
    var st = strokes[i];
    if (!st || st === qPair.stem || st === qPair.dot) { continue; }
    if (excludeStrokes && excludeStrokes.indexOf(st) !== -1) { continue; }
    if (stemTs && st.ts && (stemTs - st.ts > 8000 || st.ts > stemTs)) { continue; }
    var sb = getStrokeBBox(st);
    /* Ignore older ink strictly to the left of the circle/underline mark itself */
    if (markTs && st.ts && st.ts <= markTs && markBBox && sb.maxX <= markBBox.minX + 4) {
      continue;
    }
    if (boxesOverlapExpanded(leftBand, sb, 0, 0)) {
      count++;
      if (count >= 2 || sb.width >= 18) { return true; }
    }
  }
  return false;
}

function findMarkedTargetForQuestion(strokes, qPair, tab) {
  if (!Array.isArray(strokes) || !qPair || !looksLikeQuestionMarkPair(qPair)) {
    return null;
  }
  var qBox = getClusterBBox([qPair.stem, qPair.dot]);
  var qTs = qPair.stem.ts || qPair.dot.ts || 0;
  var qStrokes = [qPair.stem, qPair.dot];
  var best = null;

  function isNearQuestion(sb, stTs) {
    if (boxesOverlapExpanded(qBox, sb, 140, 95)) {
      return true;
    }
    /* Also allow writing '?' in the margin on the same line/band as a recent mark */
    var recent = (!qTs || !stTs || Math.abs(qTs - stTs) <= 30000);
    if (recent && boxesOverlapExpanded(qBox, sb, 340, 52)) {
      return true;
    }
    return false;
  }

  for (var i = strokes.length - 1; i >= 0; i--) {
    var st = strokes[i];
    if (!st || st === qPair.stem || st === qPair.dot) { continue; }
    var sb = getStrokeBBox(st);
    if (!isNearQuestion(sb, st.ts || 0)) { continue; }

    if (looksLikeCircleStroke(st, strokes, tab, true, qStrokes)) {
      var enclosed = getEnclosedInkStrokes(st, strokes);
      var exList = [st].concat(enclosed);
      if (!hasRecentQuestionWordsLeftOf(strokes, qPair, exList, st.ts || 0, sb)) {
        best = { kind: 'circle', strokes: [st], bbox: sb, ts: st.ts || 0 };
        break;
      }
    }

    if (looksLikeUnderlineStroke(st, strokes, tab, true, qStrokes)) {
      var uGroup = findUnderlineGroup(strokes, st, tab, qStrokes);
      var uBBox = getClusterBBox(uGroup);
      var maxUTs = 0;
      for (var u = 0; u < uGroup.length; u++) {
        if (uGroup[u].ts && uGroup[u].ts > maxUTs) { maxUTs = uGroup[u].ts; }
      }
      var uExList = uGroup.concat(getUnderlinedInkStrokes(uGroup, strokes));
      if (!hasRecentQuestionWordsLeftOf(strokes, qPair, uExList, maxUTs, uBBox)) {
        best = { kind: 'underline', strokes: uGroup, bbox: uBBox, ts: maxUTs };
        break;
      }
    }
  }

  return best;
}

function getEnclosedInkStrokes(circleStroke, allStrokes) {
  if (!circleStroke || !Array.isArray(allStrokes)) { return []; }
  var cb = getStrokeBBox(circleStroke);
  var out = [];
  for (var i = 0; i < allStrokes.length; i++) {
    var st = allStrokes[i];
    if (!st || st === circleStroke || (circleStroke.id && st.id === circleStroke.id)) { continue; }
    var sb = getStrokeBBox(st);
    var centerInside = (sb.cx >= cb.minX && sb.cx <= cb.maxX && sb.cy >= cb.minY && sb.cy <= cb.maxY);
    if (centerInside) {
      out.push(st);
      continue;
    }
    var ix = Math.max(0, Math.min(sb.maxX, cb.maxX) - Math.max(sb.minX, cb.minX));
    var iy = Math.max(0, Math.min(sb.maxY, cb.maxY) - Math.max(sb.minY, cb.minY));
    var area = Math.max(1, sb.width * sb.height);
    if ((ix * iy) / area >= 0.35) {
      out.push(st);
    }
  }
  return out;
}

function looksLikeCircleStroke(stroke, allStrokes, tab, lenient, excludeStrokes) {
  if (!stroke || !Array.isArray(stroke.p) || stroke.p.length < (lenient ? 10 : 12)) {
    return false;
  }
  var pts = stroke.p;
  var bbox = getStrokeBBox(stroke);
  /* Reject tiny letters like o/0/a/e while allowing circles around a symbol, word, or line */
  var minW = lenient ? 20 : 24;
  var minH = 16;
  var minArea = lenient ? 360 : 480;
  var maxAspect = lenient ? 16 : 14;
  if (bbox.width < minW || bbox.height < minH) { return false; }
  if (bbox.width * bbox.height < minArea) { return false; }
  var aspect = Math.max(bbox.width, bbox.height) / Math.max(1, Math.min(bbox.width, bbox.height));
  if (aspect > maxAspect) { return false; }

  if (looksLikeLetterInWord(stroke, allStrokes, excludeStrokes)) {
    return false;
  }

  var numPts = pts.length >> 1;
  var pathLen = 0;
  var totalSignedAngle = 0;
  var totalAbsAngle = 0;
  /* Normalize to unit ellipse so wide single-line ovals have clean aspect-invariant winding */
  var rx = Math.max(1, bbox.width * 0.5);
  var ry = Math.max(1, bbox.height * 0.5);
  var prevAngle = Math.atan2((pts[1] - bbox.cy) / ry, (pts[0] - bbox.cx) / rx);

  for (var i = 2; i < pts.length; i += 2) {
    var dx = pts[i] - pts[i - 2];
    var dy = pts[i + 1] - pts[i - 1];
    pathLen += Math.sqrt(dx * dx + dy * dy);

    var ang = Math.atan2((pts[i + 1] - bbox.cy) / ry, (pts[i] - bbox.cx) / rx);
    var dAng = ang - prevAngle;
    while (dAng > Math.PI) { dAng -= Math.PI * 2; }
    while (dAng < -Math.PI) { dAng += Math.PI * 2; }
    totalSignedAngle += dAng;
    totalAbsAngle += Math.abs(dAng);
    prevAngle = ang;
  }

  /* Path length should be roughly ellipse perimeter (not a straight line or dense scribble) */
  var boxPerim = 2 * (bbox.width + bbox.height);
  var minPerimRatio = lenient ? 0.45 : 0.50;
  var maxPerimRatio = lenient ? 2.15 : 2.0;
  if (pathLen < boxPerim * minPerimRatio || pathLen > boxPerim * maxPerimRatio) {
    return false;
  }

  /* Must sweep predominantly in one rotational direction */
  var absWinding = Math.abs(totalSignedAngle);
  var minWinding = lenient ? 3.8 : 3.9;
  var minMono = lenient ? 0.62 : 0.68;
  if (absWinding < minWinding || totalAbsAngle <= 0 || (absWinding / totalAbsAngle) < minMono) {
    return false;
  }

  /* Must be closed or nearly closed (first 25% of points come close to last 25%) */
  var segN = Math.max(2, Math.floor(numPts * 0.25));
  var minCloseSq = Infinity;
  for (var a = 0; a < segN; a++) {
    var ax = pts[a * 2];
    var ay = pts[a * 2 + 1];
    for (var b = numPts - segN; b < numPts; b++) {
      var ddx = ax - pts[b * 2];
      var ddy = ay - pts[b * 2 + 1];
      var dSq = ddx * ddx + ddy * ddy;
      if (dSq < minCloseSq) { minCloseSq = dSq; }
    }
  }
  var diag = Math.sqrt(bbox.width * bbox.width + bbox.height * bbox.height);
  var closeLimit = Math.max(28, diag * (lenient ? 0.44 : 0.42));
  if (Math.sqrt(minCloseSq) > closeLimit) {
    return false;
  }

  /* Must actually enclose another ink stroke or overlap a non-empty typed/AI block */
  var overlapsContent = false;
  var pad = 6;
  var blockRects = getDomBlockInkRects(tab);
  for (var k = 0; k < blockRects.length; k++) {
    var br = blockRects[k];
    if (br.text && br.text.trim() && boxesOverlapExpanded(bbox, br, pad, pad)) {
      overlapsContent = true;
      break;
    }
  }
  if (!overlapsContent && Array.isArray(allStrokes)) {
    var enclosed = getEnclosedInkStrokes(stroke, allStrokes);
    for (var s = 0; s < enclosed.length; s++) {
      if (!excludeStrokes || excludeStrokes.indexOf(enclosed[s]) === -1) {
        overlapsContent = true;
        break;
      }
    }
  }
  return overlapsContent;
}

function looksLikeCheckmarkStroke(stroke, allStrokes, tab) {
  if (!stroke || !Array.isArray(stroke.p) || stroke.p.length < 10) {
    return false;
  }
  var pts = stroke.p;
  var numPts = pts.length >> 1;
  var bbox = getStrokeBBox(stroke);

  /* Reject tiny letters like lowercase v/u/r while allowing natural hand-drawn checkmarks */
  if (bbox.width < 18 || bbox.height < 18) { return false; }
  if (Math.max(bbox.width, bbox.height) < 24 || bbox.width * bbox.height < 420) {
    return false;
  }
  var aspect = Math.max(bbox.width, bbox.height) / Math.max(1, Math.min(bbox.width, bbox.height));
  if (aspect > 4.5) { return false; }

  /* Find the bottom-most vertex (largest y in screen coords) */
  var vIdx = 0;
  var maxY = -Infinity;
  for (var i = 0; i < numPts; i++) {
    var py = pts[i * 2 + 1];
    if (py > maxY) {
      maxY = py;
      vIdx = i;
    }
  }
  if (vIdx <= 0 || vIdx >= numPts - 1) { return false; }

  var startX = pts[0];
  var startY = pts[1];
  var vx = pts[vIdx * 2];
  var vy = pts[vIdx * 2 + 1];
  var endX = pts[(numPts - 1) * 2];
  var endY = pts[(numPts - 1) * 2 + 1];

  /* Arm 1 (start -> vertex): goes downward (and slightly/moderately right) */
  var dx1 = vx - startX;
  var dy1 = vy - startY;
  var dist1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);

  /* Arm 2 (vertex -> end): goes strongly up and right, ending noticeably higher than start */
  var dx2 = endX - vx;
  var dy2 = vy - endY; /* positive = upward */
  var dist2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);

  if (dist1 < 8 || dist2 < 16) { return false; }
  if (dist2 < dist1 * 1.15) { return false; }
  if (dy1 < bbox.height * 0.20) { return false; }
  if (dx1 < -bbox.width * 0.15) { return false; }
  if (dx2 < bbox.width * 0.42) { return false; }
  if (dy2 < bbox.height * 0.65) { return false; }
  /* Classic checkmark asymmetry: right tip finishes higher than left start */
  if (endY > startY - bbox.height * 0.12) { return false; }

  /* Both arms should be fairly straight (not a loop, W, or scribble) */
  var path1 = 0;
  for (var a = 1; a <= vIdx; a++) {
    var adx = pts[a * 2] - pts[(a - 1) * 2];
    var ady = pts[a * 2 + 1] - pts[(a - 1) * 2 + 1];
    path1 += Math.sqrt(adx * adx + ady * ady);
  }
  var path2 = 0;
  for (var b = vIdx + 1; b < numPts; b++) {
    var bdx = pts[b * 2] - pts[(b - 1) * 2];
    var bdy = pts[b * 2 + 1] - pts[(b - 1) * 2 + 1];
    path2 += Math.sqrt(bdx * bdx + bdy * bdy);
  }
  if (path1 > dist1 * 1.45 || path2 > dist2 * 1.45) { return false; }

  /* Interior angle at vertex between (-dx1, -dy1) and (dx2, endY - vy) should be ~20-125 deg */
  var ux = -dx1 / dist1;
  var uy = -dy1 / dist1;
  var wx = dx2 / dist2;
  var wy = (endY - vy) / dist2;
  var cosTheta = ux * wx + uy * wy;
  if (cosTheta < -0.58 || cosTheta > 0.94) { return false; }

  /* Reject square-root / radical symbols (√ with top vinculum bar, drooping tip, or left hook) */
  var cy2 = endY - vy;
  var maxPerpUp = 0;
  var minY2 = vy;
  var minY2Idx = vIdx;
  for (var j = vIdx; j < numPts; j++) {
    var jx = pts[j * 2];
    var jy = pts[j * 2 + 1];
    if (jy < minY2) {
      minY2 = jy;
      minY2Idx = j;
    }
    var perpUp = ((jx - vx) * cy2 - (jy - vy) * dx2) / dist2;
    if (perpUp > maxPerpUp) { maxPerpUp = perpUp; }
  }
  /* 1. Top corner + overbar bulges up-left above the straight chord from vertex to end */
  if (maxPerpUp > Math.max(4, dist2 * 0.13)) { return false; }

  /* 2. Horizontal run after Arm 2 reaches near its top (vinculum) */
  var topThreshY = minY2 + Math.max(3, dy2 * 0.16);
  var topStartIdx = numPts - 1;
  for (var t = vIdx; t < numPts; t++) {
    if (pts[t * 2 + 1] <= topThreshY) {
      topStartIdx = t;
      break;
    }
  }
  var tailDx = endX - pts[topStartIdx * 2];
  var tailDyUp = pts[topStartIdx * 2 + 1] - endY;
  if (tailDx >= Math.max(7, dx2 * 0.22) && tailDyUp < tailDx * 0.35) {
    return false;
  }

  /* 3. Right end drops back down after peak (sloping vinculum or closing tick) */
  if ((endY - minY2) > Math.max(3.5, bbox.height * 0.10) &&
      (endX - pts[minY2Idx * 2]) > Math.max(5, dx2 * 0.15)) {
    return false;
  }

  /* 4. Final 35% of Arm 2 flattens out horizontally instead of continuing upward */
  var acc2 = 0;
  var tailIdx = numPts - 1;
  for (var c = vIdx + 1; c < numPts; c++) {
    acc2 += Math.hypot(pts[c * 2] - pts[(c - 1) * 2], pts[c * 2 + 1] - pts[(c - 1) * 2 + 1]);
    if (acc2 >= path2 * 0.65) {
      tailIdx = c;
      break;
    }
  }
  var fdx = endX - pts[tailIdx * 2];
  var fdyUp = pts[tailIdx * 2 + 1] - endY;
  if (fdx >= 6 && fdyUp < fdx * 0.26) { return false; }

  /* 5. Left-side horizontal leading tick on Arm 1 (classic radical hook before downstroke) */
  var maxPerp1 = 0;
  for (var h = 0; h <= vIdx; h++) {
    var hx = pts[h * 2];
    var hy = pts[h * 2 + 1];
    var perpUpRight = ((hx - startX) * dy1 - (hy - startY) * dx1) / dist1;
    if (perpUpRight > maxPerp1) { maxPerp1 = perpUpRight; }
  }
  if (maxPerp1 > Math.max(3.5, dist1 * 0.22)) { return false; }

  /* Must have nearby handwritten notes or typed content to check */
  if (Array.isArray(allStrokes)) {
    for (var s = 0; s < allStrokes.length; s++) {
      var st = allStrokes[s];
      if (!st || st === stroke || (stroke.id && st.id === stroke.id)) { continue; }
      var sb = getStrokeBBox(st);
      if (boxesOverlapExpanded(bbox, sb, 260, 180)) {
        return true;
      }
    }
  }
  var blockRects = getDomBlockInkRects(tab);
  for (var k = 0; k < blockRects.length; k++) {
    var br = blockRects[k];
    if (br.text && br.text.trim() && boxesOverlapExpanded(bbox, br, 80, 60)) {
      return true;
    }
  }
  return false;
}

function extractMarkedDomContent(target, tab) {
  var container = document.getElementById('editor-container');
  var refCanvas = document.getElementById('page-ink-canvas');
  if (!container || !target || !Array.isArray(target.strokes) || target.strokes.length === 0) {
    return { snippet: '', blockIds: [], anchorBlockId: '', hitsQa: false, qaContext: '' };
  }
  var baseLeft = refCanvas
    ? (refCanvas.getBoundingClientRect().left + (typeof inkOriginX === 'number' ? inkOriginX : 0))
    : container.getBoundingClientRect().left;
  var baseTop = refCanvas
    ? refCanvas.getBoundingClientRect().top
    : container.getBoundingClientRect().top;

  var hitBands = [];
  if (target.kind === 'underline') {
    for (var u = 0; u < target.strokes.length; u++) {
      var ub = getStrokeBBox(target.strokes[u]);
      hitBands.push({
        minX: baseLeft + ub.minX - 6,
        maxX: baseLeft + ub.maxX + 6,
        minY: baseTop + ub.minY - 22,
        maxY: baseTop + ub.maxY + 6,
        tallMinY: baseTop + ub.minY - 48
      });
    }
  } else {
    var bbox = target.bbox || getClusterBBox(target.strokes);
    hitBands.push({
      minX: baseLeft + bbox.minX - 6,
      maxX: baseLeft + bbox.maxX + 6,
      minY: baseTop + bbox.minY - 6,
      maxY: baseTop + bbox.maxY + 6,
      tallMinY: baseTop + bbox.minY - 6
    });
  }

  var overallMinX = Infinity;
  var overallMinY = Infinity;
  var overallMaxX = -Infinity;
  var overallMaxY = -Infinity;
  for (var hb = 0; hb < hitBands.length; hb++) {
    if (hitBands[hb].minX < overallMinX) { overallMinX = hitBands[hb].minX; }
    if (hitBands[hb].tallMinY < overallMinY) { overallMinY = hitBands[hb].tallMinY; }
    if (hitBands[hb].maxX > overallMaxX) { overallMaxX = hitBands[hb].maxX; }
    if (hitBands[hb].maxY > overallMaxY) { overallMaxY = hitBands[hb].maxY; }
  }

  function rectHitsBand(r, band, useTall) {
    if (!r || (r.width <= 0 && r.height <= 0)) { return false; }
    var bMinY = useTall ? band.tallMinY : band.minY;
    var cx = (r.left + r.right) * 0.5;
    var cy = (r.top + r.bottom) * 0.5;
    if (cx >= band.minX && cx <= band.maxX && cy >= bMinY && cy <= band.maxY) { return true; }
    var ix = Math.max(0, Math.min(r.right, band.maxX) - Math.max(r.left, band.minX));
    var iy = Math.max(0, Math.min(r.bottom, band.maxY) - Math.max(r.top, bMinY));
    var area = Math.max(1, r.width * r.height);
    return (ix * iy) / area >= 0.35;
  }

  function rectHitsAnyBand(r, useTall) {
    for (var b = 0; b < hitBands.length; b++) {
      if (rectHitsBand(r, hitBands[b], useTall)) { return true; }
    }
    return false;
  }

  var els = container.querySelectorAll('[data-block-id]');
  var parts = [];
  var blockIds = [];
  var anchorBlockId = '';
  var hitsQa = false;
  var qaContexts = [];
  var bestDist = Infinity;
  var targetClientBottom = overallMaxY;
  var range = document.createRange ? document.createRange() : null;

  function rectInsideClip(r, clipRect) {
    if (!clipRect) { return true; }
    return r.bottom > clipRect.top && r.top < clipRect.bottom &&
           r.right > clipRect.left && r.left < clipRect.right;
  }

  function extractWordsFromRoot(rootEl, useTall, clipRect) {
    var words = [];
    var walkNode = function (node) {
      if (!node) { return; }
      if (node.nodeType === 1) {
        if (node.classList.contains('list-marker') ||
            node.classList.contains('gemini-window-actions') ||
            node.classList.contains('gemini-sources') ||
            node.classList.contains('gemini-ask-nav') ||
            node.classList.contains('gemini-ask-form')) {
          return;
        }
        if (node.classList.contains('katex-display') || node.classList.contains('katex')) {
          var kr = node.getBoundingClientRect();
          if (rectInsideClip(kr, clipRect) && rectHitsAnyBand(kr, useTall)) {
            var ann = node.querySelector('annotation[encoding="application/x-tex"]');
            var tex = ann ? ann.textContent.trim() : (node.textContent || '').trim();
            if (tex) { words.push('$' + tex + '$'); }
          }
          return;
        }
        var kids = node.childNodes;
        for (var c = 0; c < kids.length; c++) { walkNode(kids[c]); }
        return;
      }
      if (node.nodeType === 3 && range) {
        var txt = node.nodeValue || '';
        var re = /\S+/g;
        var m;
        while ((m = re.exec(txt)) !== null) {
          try {
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            var wr = range.getBoundingClientRect();
            if (rectInsideClip(wr, clipRect) && rectHitsAnyBand(wr, useTall)) {
              words.push(m[0]);
            }
          } catch (err) {}
        }
      }
    };
    walkNode(rootEl);
    return words;
  }

  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var bid = el.getAttribute('data-block-id');
    if (!bid) { continue; }
    var er = el.getBoundingClientRect();
    if (er.right < overallMinX || er.left > overallMaxX || er.bottom < overallMinY || er.top > overallMaxY) {
      continue;
    }
    var loc = tab ? findBlockLoc(tab, bid) : null;
    var blk = loc ? loc.block : null;
    if (!blk) { continue; }
    if (blk.type === 'details' || blk.type === 'tabs') { continue; }

    var dy = Math.abs(er.bottom - targetClientBottom);
    if (dy < bestDist) {
      bestDist = dy;
      anchorBlockId = bid;
    }

    if (blk.type === 'math') {
      if (rectHitsAnyBand(er, true)) {
        blockIds.push(bid);
        parts.push('$$' + String(blk.tex || '') + '$$');
      }
      continue;
    }

    if (blk.type === 'text') {
      var view = el.querySelector('.block-view');
      if (!view) { continue; }
      var words = extractWordsFromRoot(view, false);
      if (words.length === 0 && target.kind === 'underline') {
        words = extractWordsFromRoot(view, true);
      }
      if (words.length > 0) {
        blockIds.push(bid);
        parts.push(words.join(' '));
      }
      continue;
    }

    if (blk.type === 'qa') {
      hitsQa = true;
      var msgBox = el.querySelector('.gemini-ask-messages');
      var clipRect = msgBox ? msgBox.getBoundingClientRect() : null;
      var qaWords = msgBox ? extractWordsFromRoot(msgBox, false, clipRect) : [];
      if (qaWords.length === 0 && msgBox && target.kind === 'underline') {
        qaWords = extractWordsFromRoot(msgBox, true, clipRect);
      }
      var qaFull = getBlockPlainPreview(blk);
      if (qaFull) { qaContexts.push(qaFull); }
      if (qaWords.length > 0) {
        blockIds.push(bid);
        parts.push(qaWords.join(' '));
      } else {
        blockIds.push(bid);
        if (qaFull) { parts.push(qaFull.slice(0, 400)); }
      }
      continue;
    }

    var preview = getBlockPlainPreview(blk);
    if (preview) {
      blockIds.push(bid);
      parts.push(preview.slice(0, 400));
    }
  }

  return {
    snippet: parts.join('\n').trim(),
    blockIds: blockIds,
    anchorBlockId: anchorBlockId,
    hitsQa: hitsQa,
    qaContext: qaContexts.join('\n---\n').trim()
  };
}

function extractCircledDomContent(circleStroke, tab) {
  return extractMarkedDomContent({
    kind: 'circle',
    strokes: [circleStroke],
    bbox: getStrokeBBox(circleStroke)
  }, tab);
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
    var pIdx = (typeof block.pageIdx === 'number' && block.pageIdx >= 0 && block.pageIdx < turns.length)
      ? block.pageIdx
      : (turns.length - 1);
    var t = turns[pIdx];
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

  /* Include nearby non-cluster ink strokes as visual context (never deleted unless in cluster + eraseBoxes) */
  var allTabStrokes = getTabInk(tab);
  var clusterIdSet = {};
  for (var ci = 0; ci < cluster.length; ci++) {
    if (cluster[ci] && cluster[ci].id) { clusterIdSet[cluster[ci].id] = true; }
  }
  var contextStrokes = [];
  for (var ti = 0; ti < allTabStrokes.length; ti++) {
    var ts = allTabStrokes[ti];
    if (!ts || (ts.id && clusterIdSet[ts.id]) || cluster.indexOf(ts) !== -1) { continue; }
    var tb = getStrokeBBox(ts);
    if (boxesOverlapExpanded(clusterBox, tb, 120, 160)) {
      contextStrokes.push(ts);
      if (tb.minX < cropMinX) { cropMinX = tb.minX; }
      if (tb.minY < cropMinY) { cropMinY = tb.minY; }
      if (tb.maxX > cropMaxX) { cropMaxX = tb.maxX; }
      if (tb.maxY > cropMaxY) { cropMaxY = tb.maxY; }
    }
  }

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

  /* Draw nearby context ink strokes first, then active cluster strokes on top in bold #000 */
  for (var cs = 0; cs < contextStrokes.length; cs++) {
    drawStrokeToOffscreenCtx(ctx, contextStrokes[cs], cropMinX, cropMinY, 2.0, '#111111');
  }
  for (var s = 0; s < cluster.length; s++) {
    drawStrokeToOffscreenCtx(ctx, cluster[s], cropMinX, cropMinY, 2.2, '#000000');
  }

  return {
    base64: canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, ''),
    overlappingBlockIds: overlapping.map(function (b) { return b.id; }),
    anchorBlockId: anchorBlockId,
    cropMinX: cropMinX,
    cropMinY: cropMinY,
    srcW: srcW,
    srcH: srcH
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

function selectTightRecentBurst(cluster, seedStroke) {
  if (!Array.isArray(cluster) || cluster.length === 0) { return []; }
  if (!seedStroke) { return cluster.slice(); }
  var tight = findInkCluster(cluster, seedStroke, 32, 16);
  if (tight.length === 0) { return [seedStroke]; }
  /* Walk backwards in time from seedStroke to keep only the recent writing burst */
  var sorted = tight.slice().sort(function (a, b) {
    return (a.ts || 0) - (b.ts || 0);
  });
  var seedIdx = sorted.indexOf(seedStroke);
  if (seedIdx === -1) { seedIdx = sorted.length - 1; }
  var startIdx = seedIdx;
  while (startIdx > 0) {
    var prevTs = sorted[startIdx - 1].ts || 0;
    var curTs = sorted[startIdx].ts || 0;
    if (prevTs && curTs && (curTs - prevTs) > 3000) {
      break;
    }
    startIdx--;
  }
  return sorted.slice(startIdx);
}

function selectStrokesToErase(cluster, eraseBoxes, ctx, seedStroke) {
  if (!Array.isArray(cluster) || cluster.length === 0) { return []; }
  if (Array.isArray(eraseBoxes) && eraseBoxes.length > 0 && ctx && ctx.srcW > 0 && ctx.srcH > 0) {
    var docBoxes = [];
    for (var b = 0; b < eraseBoxes.length; b++) {
      var box = eraseBoxes[b];
      if (!Array.isArray(box) || box.length < 4) { continue; }
      var yMin = Number(box[0]);
      var xMin = Number(box[1]);
      var yMax = Number(box[2]);
      var xMax = Number(box[3]);
      if (!isFinite(yMin) || !isFinite(xMin) || !isFinite(yMax) || !isFinite(xMax)) { continue; }
      if (yMax <= yMin || xMax <= xMin) { continue; }
      docBoxes.push({
        minX: ctx.cropMinX + (xMin / 1000) * ctx.srcW - 6,
        maxX: ctx.cropMinX + (xMax / 1000) * ctx.srcW + 6,
        minY: ctx.cropMinY + (yMin / 1000) * ctx.srcH - 6,
        maxY: ctx.cropMinY + (yMax / 1000) * ctx.srcH + 6
      });
    }

    if (docBoxes.length > 0) {
      var selected = [];
      var selectedSet = {};

      function pointInAnyBox(x, y) {
        for (var k = 0; k < docBoxes.length; k++) {
          var db = docBoxes[k];
          if (x >= db.minX && x <= db.maxX && y >= db.minY && y <= db.maxY) {
            return true;
          }
        }
        return false;
      }

      for (var i = 0; i < cluster.length; i++) {
        var st = cluster[i];
        if (!st) { continue; }
        if (st === seedStroke || (seedStroke && st.id && st.id === seedStroke.id)) {
          selected.push(st);
          selectedSet[i] = true;
          continue;
        }
        var pts = Array.isArray(st.p) ? st.p : [];
        if (pts.length < 2) { continue; }
        var totalPts = pts.length >> 1;
        var insidePts = 0;
        for (var p = 0; p < pts.length; p += 2) {
          if (pointInAnyBox(pts[p], pts[p + 1])) { insidePts++; }
        }
        var ratio = insidePts / totalPts;
        var sb = getStrokeBBox(st);
        var centerIn = pointInAnyBox(sb.cx, sb.cy);
        if (ratio >= 0.55 || (centerIn && ratio >= 0.35)) {
          selected.push(st);
          selectedSet[i] = true;
        }
      }

      /* Include tiny stray dots/crossbars (e.g. i-dot, t-bar, ?-stem) immediately adjacent in space & time */
      var selBoxes = selected.map(getStrokeBBox);
      for (var j = 0; j < cluster.length; j++) {
        if (selectedSet[j]) { continue; }
        var cand = cluster[j];
        var cb = getStrokeBBox(cand);
        if (cb.width > 26 || cb.height > 26) { continue; }
        for (var m = 0; m < selected.length; m++) {
          var dt = (cand.ts && selected[m].ts) ? Math.abs(cand.ts - selected[m].ts) : 0;
          if (dt <= 1500 && boxesOverlapExpanded(cb, selBoxes[m], 10, 10)) {
            selected.push(cand);
            selectedSet[j] = true;
            break;
          }
        }
      }

      if (selected.length > 0) {
        return selected;
      }
    }
  }
  return selectTightRecentBurst(cluster, seedStroke);
}

function findOverlappingQaInput(cluster) {
  if (!Array.isArray(cluster) || cluster.length === 0) { return null; }
  var container = document.getElementById('editor-container');
  if (!container) { return null; }
  var refCanvas = document.getElementById('page-ink-canvas');
  var baseLeft = refCanvas
    ? (refCanvas.getBoundingClientRect().left + (typeof inkOriginX === 'number' ? inkOriginX : 0))
    : container.getBoundingClientRect().left;
  var baseTop = refCanvas
    ? refCanvas.getBoundingClientRect().top
    : container.getBoundingClientRect().top;

  var clusterBox = getClusterBBox(cluster);
  var qaEls = container.querySelectorAll('.block-qa[data-block-id]');
  var best = null;
  var bestDist = Infinity;

  for (var i = 0; i < qaEls.length; i++) {
    var qaEl = qaEls[i];
    var formEl = qaEl.querySelector('.inline-qa-input') || qaEl.querySelector('.gemini-ask-form');
    if (!formEl) { continue; }
    var r = formEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) { continue; }
    var rect = {
      minX: r.left - baseLeft,
      minY: r.top - baseTop,
      maxX: r.right - baseLeft,
      maxY: r.bottom - baseTop,
      cy: (r.top + r.bottom) * 0.5 - baseTop
    };
    if (boxesOverlapExpanded(clusterBox, rect, 14, 18)) {
      var dy = Math.abs(clusterBox.cy - rect.cy);
      if (dy < bestDist) {
        bestDist = dy;
        best = {
          blockId: qaEl.getAttribute('data-block-id'),
          qaEl: qaEl,
          rect: rect
        };
      }
    }
  }
  return best;
}

function insertQaBlockClearingInk(curDoc, curTab, qaBlock, anchorId, keptStrokes, triggerBox) {
  var isActiveTab = (curDoc.id === state.activeDocId && curTab.id === curDoc.activeTabId);
  var preQaSnap = (isActiveTab && typeof snapshotInkBlockLayout === 'function')
    ? snapshotInkBlockLayout(curTab)
    : null;

  var inkMaxY = 0;
  var aboveInkStrokes = Array.isArray(keptStrokes) ? keptStrokes.slice() : [];
  if (aboveInkStrokes.length > 0) {
    var box = getClusterBBox(aboveInkStrokes);
    if (box && isFinite(box.maxY)) { inkMaxY = box.maxY; }
  }
  if (triggerBox && isFinite(triggerBox.maxY)) {
    var remainingInk = getTabInk(curTab);
    for (var s = 0; s < remainingInk.length; s++) {
      var st = remainingInk[s];
      if (!st) { continue; }
      var sb = getStrokeBBox(st);
      if (!sb || !isFinite(sb.maxY)) { continue; }
      if (sb.maxY <= triggerBox.maxY + 14) {
        if (aboveInkStrokes.indexOf(st) === -1) {
          aboveInkStrokes.push(st);
        }
        if (sb.maxY > inkMaxY) {
          inkMaxY = sb.maxY;
        }
      }
    }
  }

  var anchorLoc = anchorId ? findBlockLoc(curTab, anchorId) : null;
  if (anchorLoc && anchorLoc.list === curTab.blocks && inkMaxY > 0) {
    var byYIdx = findInsertionIndexForY(curTab, inkMaxY);
    var insertIdx = Math.max(anchorLoc.index + 1, byYIdx);
    curTab.blocks.splice(Math.min(curTab.blocks.length, insertIdx), 0, qaBlock);
  } else if (anchorLoc) {
    anchorLoc.list.splice(anchorLoc.index + 1, 0, qaBlock);
  } else if (inkMaxY > 0) {
    var yIdx = findInsertionIndexForY(curTab, inkMaxY);
    curTab.blocks.splice(Math.min(curTab.blocks.length, yIdx), 0, qaBlock);
  } else {
    curTab.blocks.push(qaBlock);
  }

  if (curTab.blocks[curTab.blocks.length - 1].type !== 'text') {
    curTab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() + 1 });
  }

  saveState();
  if (isActiveTab) {
    window.__inkSkipNextLayoutShift = true;
    renderEditor();
    if (inkMaxY > 0) {
      var qaEl = document.querySelector('#editor-container [data-block-id="' + qaBlock.id + '"]');
      var refCanvas = document.getElementById('page-ink-canvas');
      var container = document.getElementById('editor-container');
      if (qaEl && (refCanvas || container)) {
        var baseTop = refCanvas ? refCanvas.getBoundingClientRect().top : container.getBoundingClientRect().top;
        var qaTop = qaEl.getBoundingClientRect().top - baseTop;
        if (qaTop < inkMaxY + 12) {
          var gap = Math.ceil(inkMaxY + 16 - qaTop);
          if (gap > 0) {
            qaBlock.topGap = gap;
            qaEl.style.marginTop = gap + 'px';
            saveState();
          }
        }
      }
    }
    if (preQaSnap && typeof reconcileInkAfterLayoutChange === 'function') {
      reconcileInkAfterLayoutChange(curTab, preQaSnap, { excludeStrokes: aboveInkStrokes });
    }
    if (typeof syncInkCanvasSizeAndRedraw === 'function') {
      syncInkCanvasSizeAndRedraw();
    } else {
      redrawPageInk();
    }
    updateInkUi();
  }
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
    '- Verify carefully whether the black handwritten ink actually ends with (or is) a "?" (question) OR "!" (edit/insert command). Do NOT assume a "?" or "!" is present just because this prompt was triggered.',
    '- Act if the black handwritten ink clearly ends with (or is) a "?" (question) OR "!" (any edit/insert command — no circle required; e.g., "insert an example!", "add a proof!", "graph sigmoid!", OR circling/underlining a block and writing "remove!", "simplify!", "rewrite!").',
    '- Return {"action": "none"} if there is no actual "?" or "!" (for example, ordinary notes, math notation like a factorial "n!", letters like "i"/"j", subscripts, or a normal period "." / comma ",").',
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
    '  "eraseBoxes": [[ymin, xmin, ymax, xmax]],',
    '  "answer": "Concise, direct plain-English answer with $...$ / $$...$$ LaTeX. Easy to scan on E-ink."',
    '}',
    '',
    '3. If it ends with "!" (EDIT COMMAND):',
    '{',
    '  "action": "edit",',
    '  "summary": "Short 3-6 word summary of edit",',
    '  "eraseBoxes": [[ymin, xmin, ymax, xmax]],',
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
    '- eraseBoxes MUST use normalized 0-1000 image coordinates [ymin, xmin, ymax, xmax] tightly bounding ONLY the handwritten question/command text itself (e.g., "is this right?", "why?", "explain?", "insert an example!").',
    '- CRITICAL: NEVER include the user\'s handwritten notes, math derivations, equations, or diagrams that they are asking about in eraseBoxes! For example, if the user wrote an equation/work and then wrote "is this right?" next to or below it, eraseBoxes MUST ONLY wrap "is this right?" so their handwritten work stays untouched on the page.',
    '- Pay close attention to circles, underlines, or arrows pointing to specific [b-xxx] blocks. When no circle/arrow is drawn (e.g. "insert an example!" written in blank space or under a section), use the surrounding page context and insert_after the Suggested anchorBlockId (right where the user wrote).',
    '- Escape all LaTeX backslashes properly for valid JSON (e.g. "\\\\frac{1}{\\\\sqrt{d_k}}", "\\\\theta").'
  ].join('\n');
}

function buildInkFollowupSystemPrompt() {
  return [
    'You are a handwriting transcriber for a follow-up question written over an Ask Gemini input box.',
    'If the handwritten ink clearly ends with "?" or "!", transcribe it cleanly using $...$ for any inline LaTeX math.',
    'If it does NOT end with "?" or "!", return strictly: {"action": "none"}',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary):',
    '{"action": "followup", "text": "Transcribed question/command here"}',
    'OR',
    '{"action": "none"}'
  ].join('\n');
}

function runInkQaFollowup(doc, tab, cluster, qaTarget) {
  if (!doc || !tab || !Array.isArray(cluster) || cluster.length === 0 || !qaTarget || inkAiInFlight) { return; }
  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    showStatus('Set Gemini API key to send handwritten follow-up', false, 3200);
    return;
  }

  var docId = doc.id;
  var tabId = tab.id;
  var qaBlockId = qaTarget.blockId;
  var pngBase64 = renderStrokesOnlyPng(cluster);
  var qBox = getClusterBBox(cluster);
  showInkAiPreviewBox({ minX: qBox.minX - 10, minY: qBox.minY - 10, maxX: qBox.maxX + 10, maxY: qBox.maxY + 10 }, 'Follow-up...', true);

  inkAiInFlight = true;
  showStatus('Reading follow-up...', true);

  callGeminiGenerate(
    GEMINI_MODEL_PRIMARY,
    apiKey,
    buildInkFollowupSystemPrompt(),
    [{
      role: 'user',
      parts: [
        { inlineData: { mimeType: 'image/png', data: pngBase64 } },
        { text: 'Transcribe this handwritten follow-up question/command into strict JSON.' }
      ]
    }],
    1,
    { useTools: false, jsonMode: true }
  ).then(function (res) {
    var parsed = parseJsonFromGemini(res.text);
    if (!parsed || parsed.action !== 'followup' || !parsed.text || !String(parsed.text).trim()) {
      showStatus('', false);
      return;
    }

    var curDoc = getDocById(docId);
    if (!curDoc) { return; }
    var curTab = curDoc.tabs.find(function (t) { return t.id === tabId; });
    if (!curTab) { return; }

    var qText = sanitizeOcrText(parsed.text);
    if (!qText) {
      showStatus('', false);
      return;
    }
    pushUndo(curDoc, 'Handwritten follow-up', false);
    removeClusterFromTab(curTab, cluster);
    if (typeof window.collapseExpandedQaInputForInk === 'function') {
      window.collapseExpandedQaInputForInk();
    }
    saveState();
    if (curDoc.id === state.activeDocId && curTab.id === curDoc.activeTabId) {
      redrawPageInk();
      updateInkUi();
      var liveQaEl = document.querySelector('#editor-container .block-qa[data-block-id="' + qaBlockId + '"]');
      if (liveQaEl && typeof liveQaEl._submitQaFollowup === 'function') {
        liveQaEl._submitQaFollowup(qText);
        showStatus('Sent follow-up', false, 1800);
        return;
      }
    }
    showStatus('', false);
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed';
    showStatus('Ink follow-up error: ' + msg, false, 4000);
  }).then(function () {
    inkAiInFlight = false;
    hideInkAiPreviewBox();
  });
}

function runInkAiOnCluster(doc, tab, seedStroke) {
  if (!doc || !tab || !seedStroke || inkAiInFlight) { return; }
  var strokes = getTabInk(tab);

  /* If the user wrote a question/command over an inline Ask Gemini input, send it as a follow-up in that convo */
  var tightCluster = findInkCluster(strokes, seedStroke, 42, 24);
  var qaTarget = findOverlappingQaInput(tightCluster);
  if (qaTarget) {
    var qaCluster = tightCluster.slice();
    if (qaTarget.rect) {
      for (var sIdx = 0; sIdx < strokes.length; sIdx++) {
        var st = strokes[sIdx];
        if (!st || qaCluster.indexOf(st) !== -1) { continue; }
        var sb = getStrokeBBox(st);
        if (boxesOverlapExpanded(sb, qaTarget.rect, 10, 12)) {
          qaCluster.push(st);
        }
      }
    }
    runInkQaFollowup(doc, tab, qaCluster, qaTarget);
    return;
  }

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
  showInkAiPreviewBox({ minX: ctx.cropMinX, minY: ctx.cropMinY, maxX: ctx.cropMinX + ctx.srcW, maxY: ctx.cropMinY + ctx.srcH }, 'AI ? / !...', true);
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
      var triggerBoxAnswer = getClusterBBox(cluster);
      var toEraseAnswer = selectStrokesToErase(cluster, parsed.eraseBoxes, ctx, seedStroke);
      var keptAnswerStrokes = cluster.filter(function (st) { return toEraseAnswer.indexOf(st) === -1; });
      removeClusterFromTab(curTab, toEraseAnswer);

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
      insertQaBlockClearingInk(curDoc, curTab, qaBlock, anchorId, keptAnswerStrokes, triggerBoxAnswer);
      showStatus('Answered handwritten question', false, 2400);
      return;
    }

    if (parsed.action === 'edit' && Array.isArray(parsed.ops) && parsed.ops.length > 0) {
      pushUndo(curDoc, 'Ink AI: ' + (parsed.summary || 'Edit'), true);
      var toEraseEdit = selectStrokesToErase(cluster, parsed.eraseBoxes, ctx, seedStroke);
      removeClusterFromTab(curTab, toEraseEdit);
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
    hideInkAiPreviewBox();
  });
}

function buildInkMarkedExplainSystemPrompt(kind) {
  var markDesc = kind === 'underline'
    ? 'underlined something on their page (possibly across multiple lines) and wrote a "?" next to it'
    : 'drew a circle around something on their page and wrote a "?" next to it';
  var markNoun = kind === 'underline' ? 'underlined' : 'circled';
  return [
    'You are an AI study assistant embedded in an E-ink ML learning notetaker (ml-notes).',
    'The user ' + markDesc + ' (a typed word, phrase, equation, AI response passage, or handwritten note) to ask you to explain it more clearly in the context of their notes.',
    'You are given an image showing the ' + markNoun + ' region (gray document blocks with [b-xxx] IDs, any handwritten notes, and the bold black ' + (kind === 'underline' ? 'underline(s)' : 'circle') + ' + "?"), the extracted DOM text/LaTeX (if typed or from an AI response), and the full text of the active tab.',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary outside JSON):',
    '{',
    '  "action": "explain",',
    '  "topic": "Short 2-8 word label of what was ' + markNoun + ' (using $...$ for math)",',
    '  "anchorBlockId": "b-...",',
    '  "answer": "Clear, direct, easier-to-understand explanation in plain English with $...$ / $$...$$ LaTeX. Give the core intuition, why it matters here, and a brief concrete example or step-by-step breakdown if helpful. Keep it concise and easy to scan on E-ink."',
    '}',
    '',
    'If there does not appear to be anything meaningful to explain, return strictly:',
    '{"action": "none"}',
    '',
    'RULES:',
    '- When "Extracted typed/AI-response text/LaTeX" is provided, treat it as the authoritative exact passage the user ' + markNoun + ' (the gray text layout in the preview PNG is only approximate, especially for AI response blocks).',
    '- Prioritize explaining that exact ' + markNoun + ' phrase/concept more clearly rather than summarizing the entire page or repeating the original wording.',
    '- Use the surrounding AI response and tab notes as context so your explanation connects directly to what the user is studying.',
    '- Escape all LaTeX backslashes properly for valid JSON (e.g. "\\\\frac{1}{\\\\sqrt{d_k}}", "\\\\theta").'
  ].join('\n');
}

function runInkAiOnMarkedExplain(doc, tab, target, qPair) {
  if (!doc || !tab || !target || !qPair || inkAiInFlight) { return; }
  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    showStatus('Set Gemini API key to explain marked notes', false, 3200);
    return;
  }

  hideCircleMoveControls();

  var docId = doc.id;
  var tabId = tab.id;
  var triggerStrokes = target.strokes.concat([qPair.stem, qPair.dot]);
  var ctx = renderRegionContextPng(triggerStrokes, tab);
  var domInfo = extractMarkedDomContent(target, tab);
  var docText = serializeTabForAi(doc, tab);
  var suggestedAnchor = domInfo.anchorBlockId || ctx.anchorBlockId;
  var isUnderline = target.kind === 'underline';

  var userLines = [
    docText,
    '',
    isUnderline ? '=== UNDERLINED REGION + ? CONTEXT ===' : '=== CIRCLED REGION + ? CONTEXT ===',
    'Extracted typed/AI-response text/LaTeX: ' + (domInfo.snippet ? domInfo.snippet : '(none — likely handwritten ink)')
  ];
  if (domInfo.hitsQa && domInfo.qaContext) {
    userLines.push('Full AI response block being marked:\n' + domInfo.qaContext.slice(0, 3000));
  }
  userLines.push(
    'Overlapping block IDs: ' + (domInfo.blockIds.length ? domInfo.blockIds.join(', ') : (ctx.overlappingBlockIds.length ? ctx.overlappingBlockIds.join(', ') : '(none)')),
    'Suggested anchorBlockId: ' + (suggestedAnchor || '(none)'),
    'Explain what the user ' + (isUnderline ? 'underlined' : 'circled') + ' more clearly and respond with strict JSON.'
  );
  var userText = userLines.join('\n');

  inkAiInFlight = true;
  showInkAiPreviewBox(
    { minX: ctx.cropMinX, minY: ctx.cropMinY, maxX: ctx.cropMinX + ctx.srcW, maxY: ctx.cropMinY + ctx.srcH },
    isUnderline ? 'Explaining _?...' : 'Explaining ○?...',
    true
  );
  showStatus(isUnderline ? 'Explaining underlined...' : 'Explaining circled...', true);

  callGeminiGenerate(
    GEMINI_MODEL_PRIMARY,
    apiKey,
    buildInkMarkedExplainSystemPrompt(target.kind),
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
    if (!parsed || parsed.action !== 'explain' || !parsed.answer || !String(parsed.answer).trim()) {
      showStatus('', false);
      return;
    }

    var curDoc = getDocById(docId);
    if (!curDoc) { return; }
    var curTab = curDoc.tabs.find(function (t) { return t.id === tabId; });
    if (!curTab) { return; }

    pushUndo(curDoc, isUnderline ? 'Explain underlined' : 'Explain circled', true);
    /* Keep marked handwritten strokes (if any) for vertical clearance; never pass unrelated page ink */
    var triggerBoxMarked = getClusterBBox(triggerStrokes);
    var keptStrokes = [];
    if (!domInfo.snippet) {
      if (target.kind === 'circle' && target.strokes[0]) {
        keptStrokes = getEnclosedInkStrokes(target.strokes[0], getTabInk(curTab)).filter(function (st) {
          return triggerStrokes.indexOf(st) === -1;
        });
      } else if (target.kind === 'underline' && target.bbox) {
        var uZone = {
          minX: target.bbox.minX - 10,
          maxX: target.bbox.maxX + 10,
          minY: target.bbox.minY - 56,
          maxY: target.bbox.maxY + 6
        };
        keptStrokes = getTabInk(curTab).filter(function (st) {
          if (!st || triggerStrokes.indexOf(st) !== -1) { return false; }
          var sb = getStrokeBBox(st);
          return sb && boxesOverlapExpanded(sb, uZone, 4, 4);
        });
      }
    }
    removeClusterFromTab(curTab, triggerStrokes);

    var topic = String(parsed.topic || domInfo.snippet || (isUnderline ? 'Underlined note' : 'Circled note')).trim();
    if (topic.length > 90) { topic = topic.slice(0, 87) + '...'; }
    var qaBlock = {
      id: uid('b'),
      type: 'qa',
      turns: [{
        q: 'Explain: ' + topic,
        a: String(parsed.answer || ''),
        sources: []
      }],
      pageIdx: 0,
      backend: 'gemini',
      createdAt: Date.now()
    };

    var anchorId = parsed.anchorBlockId || suggestedAnchor;
    insertQaBlockClearingInk(curDoc, curTab, qaBlock, anchorId, keptStrokes, triggerBoxMarked);
    showStatus(isUnderline ? 'Explained underlined note' : 'Explained circled note', false, 2400);
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed';
    showStatus('Explain AI error: ' + msg, false, 4000);
  }).then(function () {
    inkAiInFlight = false;
    hideInkAiPreviewBox();
  });
}

/* ---------- Circle Drag Handle & Move (Non-AI Typed & Handwritten Content) ---------- */

var inkCircleControlsEl = null;
var inkCircleDropLineEl = null;
var inkCircleMoveState = null;

function isCircleOverQaBlock(circleStroke, tab) {
  if (!circleStroke || !tab) { return false; }
  var bbox = getStrokeBBox(circleStroke);
  var blockRects = getDomBlockInkRects(tab);
  for (var i = 0; i < blockRects.length; i++) {
    var br = blockRects[i];
    if (!boxesOverlapExpanded(bbox, br, 6, 6)) { continue; }
    var loc = findBlockLoc(tab, br.id);
    if (loc && loc.block && loc.block.type === 'qa') {
      return true;
    }
  }
  return false;
}

function getCircleMoveTargets(circleStroke, tab) {
  var allStrokes = getTabInk(tab);
  var enclosedInk = getEnclosedInkStrokes(circleStroke, allStrokes);
  var domInfo = extractCircledDomContent(circleStroke, tab);
  var topBlockIds = [];
  var seen = {};
  if (domInfo && domInfo.snippet && Array.isArray(domInfo.blockIds)) {
    for (var i = 0; i < domInfo.blockIds.length; i++) {
      var bid = domInfo.blockIds[i];
      var loc = findBlockLoc(tab, bid);
      if (!loc || !loc.block || loc.block.type === 'qa') { continue; }
      /* Resolve to top-level block in tab.blocks so reordering is clean */
      var topBlock = loc.block;
      if (loc.list !== tab.blocks) {
        for (var t = 0; t < tab.blocks.length; t++) {
          var subLoc = findBlockLoc({ blocks: [tab.blocks[t]] }, bid);
          if (subLoc) {
            topBlock = tab.blocks[t];
            break;
          }
        }
      }
      if (topBlock && topBlock.type !== 'qa' && !seen[topBlock.id]) {
        seen[topBlock.id] = true;
        topBlockIds.push(topBlock.id);
      }
    }
  }
  return {
    enclosedInk: enclosedInk,
    blockIds: topBlockIds
  };
}

function ensureCircleMoveControlsEl() {
  if (inkCircleControlsEl && inkCircleControlsEl.parentNode) {
    return inkCircleControlsEl;
  }
  var scrollEl = document.getElementById('editor-scroll');
  if (!scrollEl) { return null; }

  var wrap = document.createElement('div');
  wrap.id = 'ink-circle-controls';
  wrap.className = 'ink-circle-controls';

  var handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'ink-circle-handle';
  handle.setAttribute('aria-label', 'Drag to move circled item');
  handle.setAttribute('title', 'Drag to move');
  handle.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polyline points="5 9 2 12 5 15"></polyline>' +
      '<polyline points="9 5 12 2 15 5"></polyline>' +
      '<polyline points="15 19 12 22 9 19"></polyline>' +
      '<polyline points="19 9 22 12 19 15"></polyline>' +
      '<line x1="2" y1="12" x2="22" y2="12"></line>' +
      '<line x1="12" y1="2" x2="12" y2="22"></line>' +
    '</svg>';

  var delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'ink-circle-delete-btn';
  delBtn.setAttribute('aria-label', 'Delete circle');
  delBtn.setAttribute('title', 'Delete circle');
  delBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9" stroke-dasharray="3 2"></circle>' +
      '<line x1="9" y1="9" x2="15" y2="15"></line>' +
      '<line x1="15" y1="9" x2="9" y2="15"></line>' +
    '</svg>' +
    '<span>Delete circle</span>';

  wrap.appendChild(handle);
  wrap.appendChild(delBtn);
  scrollEl.appendChild(wrap);

  var dropLine = document.createElement('div');
  dropLine.id = 'ink-circle-drop-line';
  dropLine.className = 'ink-circle-drop-line';
  scrollEl.appendChild(dropLine);
  inkCircleDropLineEl = dropLine;

  handle.addEventListener('pointerdown', onCircleHandlePointerDown, { passive: false });
  delBtn.addEventListener('pointerdown', function (e) {
    e.stopPropagation();
  }, { passive: true });
  delBtn.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();
    deleteActiveCircleStroke();
  });

  inkCircleControlsEl = wrap;
  return wrap;
}

function positionCircleMoveControls(circleStroke) {
  if (!inkCircleControlsEl || !circleStroke) { return; }
  var bbox = getStrokeBBox(circleStroke);
  var ox = (typeof inkOriginX === 'number') ? inkOriginX : 0;
  var scrollEl = document.getElementById('editor-scroll');
  var maxLeft = scrollEl ? Math.max(8, scrollEl.clientWidth - 150) : 600;
  var left = Math.max(8, Math.min(maxLeft, Math.round(bbox.maxX + ox - 28)));
  var top = Math.max(6, Math.round(bbox.minY - 38));
  inkCircleControlsEl.style.left = left + 'px';
  inkCircleControlsEl.style.top = top + 'px';
}

function showCircleMoveControls(doc, tab, circleStroke) {
  if (!doc || !tab || !circleStroke) { return; }
  if (isCircleOverQaBlock(circleStroke, tab)) {
    hideCircleMoveControls();
    return;
  }
  var targets = getCircleMoveTargets(circleStroke, tab);
  if (targets.enclosedInk.length === 0 && targets.blockIds.length === 0) {
    hideCircleMoveControls();
    return;
  }
  var el = ensureCircleMoveControlsEl();
  if (!el) { return; }
  inkCircleMoveState = {
    docId: doc.id,
    tabId: tab.id,
    circleStroke: circleStroke,
    hasMoved: false,
    dragging: false
  };
  el.classList.remove('has-moved', 'is-dragging');
  el.classList.add('is-visible');
  positionCircleMoveControls(circleStroke);
}

function hideCircleMoveControls() {
  if (inkCircleMoveState && inkCircleMoveState.dragging) { return; }
  inkCircleMoveState = null;
  if (inkCircleControlsEl) {
    inkCircleControlsEl.classList.remove('is-visible', 'has-moved', 'is-dragging');
  }
  if (inkCircleDropLineEl) {
    inkCircleDropLineEl.classList.remove('is-visible');
  }
}
window.hideCircleMoveControls = hideCircleMoveControls;

function deleteActiveCircleStroke() {
  if (!inkCircleMoveState || !inkCircleMoveState.circleStroke) {
    hideCircleMoveControls();
    return;
  }
  var doc = getDocById(inkCircleMoveState.docId);
  var tab = doc ? doc.tabs.find(function (t) { return t.id === inkCircleMoveState.tabId; }) : null;
  var strokeToDel = inkCircleMoveState.circleStroke;
  inkCircleMoveState = null;
  hideCircleMoveControls();
  if (!doc || !tab) { return; }
  pushUndo(doc, 'Delete circle', true);
  removeClusterFromTab(tab, [strokeToDel]);
  saveState();
  if (doc.id === state.activeDocId && tab.id === doc.activeTabId) {
    redrawPageInk();
    updateUndoButton();
    updateInkUi();
  }
}

function translateStrokeFromSnapshot(stroke, origPts, dx, dy) {
  if (!stroke || !Array.isArray(origPts)) { return; }
  var next = new Array(origPts.length);
  for (var i = 0; i < origPts.length; i += 2) {
    next[i] = round1(origPts[i] + dx);
    next[i + 1] = round1(origPts[i + 1] + dy);
  }
  stroke.p = next;
}

function computeTopBlockDropTarget(tab, movingBlockIds, targetY) {
  var container = document.getElementById('editor-container');
  var refCanvas = document.getElementById('page-ink-canvas');
  if (!container || !tab || !Array.isArray(tab.blocks)) {
    return { insertIndex: 0, lineY: 0 };
  }
  var baseTop = refCanvas
    ? refCanvas.getBoundingClientRect().top
    : container.getBoundingClientRect().top;

  var movingSet = {};
  for (var m = 0; m < movingBlockIds.length; m++) { movingSet[movingBlockIds[m]] = true; }

  var remaining = [];
  for (var i = 0; i < tab.blocks.length; i++) {
    var b = tab.blocks[i];
    if (movingSet[b.id]) { continue; }
    var el = container.querySelector('[data-block-id="' + b.id + '"]');
    if (!el) { continue; }
    var r = el.getBoundingClientRect();
    remaining.push({
      block: b,
      top: r.top - baseTop,
      bottom: r.bottom - baseTop,
      cy: (r.top + r.bottom) * 0.5 - baseTop
    });
  }

  if (remaining.length === 0) {
    return { insertIndex: 0, lineY: 16 };
  }

  for (var k = 0; k < remaining.length; k++) {
    if (targetY < remaining[k].cy) {
      var ly = k === 0
        ? Math.max(4, remaining[0].top - 4)
        : Math.round((remaining[k - 1].bottom + remaining[k].top) * 0.5);
      return { insertIndex: k, lineY: ly };
    }
  }

  return {
    insertIndex: remaining.length,
    lineY: Math.round(remaining[remaining.length - 1].bottom + 4)
  };
}

function onCircleHandlePointerDown(e) {
  if (!inkCircleMoveState || !inkCircleMoveState.circleStroke) { return; }
  e.preventDefault();
  e.stopPropagation();

  var doc = getDocById(inkCircleMoveState.docId);
  var tab = doc ? doc.tabs.find(function (t) { return t.id === inkCircleMoveState.tabId; }) : null;
  if (!doc || !tab) {
    hideCircleMoveControls();
    return;
  }

  var circleStroke = inkCircleMoveState.circleStroke;
  var targets = getCircleMoveTargets(circleStroke, tab);
  var moveStrokes = [circleStroke].concat(targets.enclosedInk);
  var origSnapshots = moveStrokes.map(function (st) {
    return Array.isArray(st.p) ? st.p.slice() : [];
  });
  var origCircleBBox = getStrokeBBox(circleStroke);
  var scrollEl = document.getElementById('editor-scroll');
  var startScrollTop = scrollEl ? scrollEl.scrollTop : 0;
  var startClientX = e.clientX;
  var startClientY = e.clientY;
  var pointerId = e.pointerId;
  var handleEl = e.currentTarget;

  var container = document.getElementById('editor-container');
  var refCanvas = document.getElementById('page-ink-canvas');
  var baseTop = refCanvas
    ? refCanvas.getBoundingClientRect().top
    : (container ? container.getBoundingClientRect().top : 0);
  var origFirstBlockTop = null;
  if (targets.blockIds.length > 0 && container) {
    for (var bi = 0; bi < targets.blockIds.length; bi++) {
      var bEl = container.querySelector('[data-block-id="' + targets.blockIds[bi] + '"]');
      if (bEl) {
        bEl.classList.add('ink-circle-moving');
        if (origFirstBlockTop === null) {
          origFirstBlockTop = bEl.getBoundingClientRect().top - baseTop;
        }
      }
    }
  }

  inkCircleMoveState.dragging = true;
  if (inkCircleControlsEl) {
    inkCircleControlsEl.classList.add('is-dragging');
  }
  try { handleEl.setPointerCapture(pointerId); } catch (err) {}

  var lastDx = 0;
  var lastDy = 0;
  var lastDropTarget = null;

  function onMove(ev) {
    if (ev.pointerId !== pointerId) { return; }
    ev.preventDefault();
    ev.stopPropagation();
    var curScrollTop = scrollEl ? scrollEl.scrollTop : startScrollTop;
    lastDx = ev.clientX - startClientX;
    lastDy = (ev.clientY - startClientY) + (curScrollTop - startScrollTop);

    for (var i = 0; i < moveStrokes.length; i++) {
      translateStrokeFromSnapshot(moveStrokes[i], origSnapshots[i], lastDx, lastDy);
    }
    redrawPageInk();
    positionCircleMoveControls(circleStroke);

    if (targets.blockIds.length > 0 && inkCircleDropLineEl) {
      lastDropTarget = computeTopBlockDropTarget(tab, targets.blockIds, origCircleBBox.cy + lastDy);
      inkCircleDropLineEl.style.top = lastDropTarget.lineY + 'px';
      inkCircleDropLineEl.classList.add('is-visible');
    }
  }

  function onUp(ev) {
    if (ev.pointerId !== pointerId) { return; }
    ev.preventDefault();
    ev.stopPropagation();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    try { handleEl.releasePointerCapture(pointerId); } catch (err) {}

    if (container) {
      var movingEls = container.querySelectorAll('.ink-circle-moving');
      for (var mi = 0; mi < movingEls.length; mi++) {
        movingEls[mi].classList.remove('ink-circle-moving');
      }
    }
    if (inkCircleDropLineEl) {
      inkCircleDropLineEl.classList.remove('is-visible');
    }
    if (inkCircleControlsEl) {
      inkCircleControlsEl.classList.remove('is-dragging');
    }
    if (inkCircleMoveState) {
      inkCircleMoveState.dragging = false;
    }

    var movedDist = Math.hypot(lastDx, lastDy);
    if (movedDist < 6) {
      /* Snap back cleanly if it was just a tap */
      for (var r = 0; r < moveStrokes.length; r++) {
        moveStrokes[r].p = origSnapshots[r];
      }
      redrawPageInk();
      positionCircleMoveControls(circleStroke);
      return;
    }

    /* Restore original coords right before pushUndo so Undo reverts the entire move cleanly */
    for (var u = 0; u < moveStrokes.length; u++) {
      moveStrokes[u].p = origSnapshots[u].slice();
    }
    pushUndo(doc, targets.blockIds.length > 0 ? 'Move circled block' : 'Move circled ink', true);

    if (targets.blockIds.length > 0) {
      var dropInfo = lastDropTarget || computeTopBlockDropTarget(tab, targets.blockIds, origCircleBBox.cy + lastDy);
      var movingSet = {};
      for (var ms = 0; ms < targets.blockIds.length; ms++) { movingSet[targets.blockIds[ms]] = true; }
      var movingBlocks = [];
      var remainingBlocks = [];
      for (var tb = 0; tb < tab.blocks.length; tb++) {
        if (movingSet[tab.blocks[tb].id]) {
          movingBlocks.push(tab.blocks[tb]);
        } else {
          remainingBlocks.push(tab.blocks[tb]);
        }
      }
      var idx = Math.max(0, Math.min(remainingBlocks.length, dropInfo.insertIndex));
      var args = [idx, 0].concat(movingBlocks);
      Array.prototype.splice.apply(remainingBlocks, args);
      tab.blocks = remainingBlocks;

      window.__inkSkipNextLayoutShift = true;
      renderEditor();

      var newCanvas = document.getElementById('page-ink-canvas');
      var newBaseTop = newCanvas
        ? newCanvas.getBoundingClientRect().top
        : (container ? container.getBoundingClientRect().top : 0);
      var firstMovedEl = container
        ? container.querySelector('[data-block-id="' + movingBlocks[0].id + '"]')
        : null;
      var blockDeltaY = (firstMovedEl && origFirstBlockTop !== null)
        ? ((firstMovedEl.getBoundingClientRect().top - newBaseTop) - origFirstBlockTop)
        : lastDy;

      for (var s = 0; s < moveStrokes.length; s++) {
        translateStrokeFromSnapshot(moveStrokes[s], origSnapshots[s], 0, blockDeltaY);
      }
      syncInkCanvasSizeAndRedraw();
    } else {
      for (var k = 0; k < moveStrokes.length; k++) {
        translateStrokeFromSnapshot(moveStrokes[k], origSnapshots[k], lastDx, lastDy);
      }
      syncInkCanvasSizeAndRedraw();
    }

    saveState();
    updateUndoButton();
    updateInkUi();

    if (inkCircleMoveState) {
      inkCircleMoveState.hasMoved = true;
    }
    if (inkCircleControlsEl) {
      inkCircleControlsEl.classList.add('has-moved');
      positionCircleMoveControls(circleStroke);
    }
  }

  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp, { passive: false });
  window.addEventListener('pointercancel', onUp, { passive: false });
}

function buildInkCheckmarkSystemPrompt() {
  return [
    'You are an AI study assistant embedded in an E-ink ML learning notetaker (ml-notes).',
    'The user drew a checkmark next to or below something they wrote (handwritten math/derivations/notes and/or typed blocks) to ask you to verify whether what they wrote down is correct.',
    'You are given an image showing the region around the checkmark (gray document blocks with [b-xxx] IDs, any handwritten notes/equations, and the checkmark), plus the full text of the active tab.',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary outside JSON):',
    '{',
    '  "action": "verify",',
    '  "verdict": "correct" | "partial" | "incorrect",',
    '  "topic": "Short 2-8 word label of what was checked (using $...$ for math)",',
    '  "anchorBlockId": "b-...",',
    '  "answer": "Start directly with the verdict (**Correct.**, **Mostly right — one issue:**, or **Not quite:**). Carefully verify every equation, sign, index, constant, and conceptual claim. If correct, briefly confirm why. If there is a mistake, pinpoint the exact error and show the corrected version with $...$ / $$...$$ LaTeX. Keep it concise and easy to scan on E-ink."',
    '}',
    '',
    'If the stroke does not look like a checkmark, or if it is a mathematical square root / radical symbol (√), a letter (like v), or part of an equation rather than a standalone verification checkmark, or if there is nothing meaningful to verify nearby, return strictly:',
    '{"action": "none"}',
    '',
    'RULES:',
    '- Check the handwritten work and/or typed notes immediately next to or above the checkmark.',
    '- Do NOT edit or delete the user\'s notes; only return the verification answer.',
    '- Escape all LaTeX backslashes properly for valid JSON (e.g. "\\\\frac{1}{\\\\sqrt{d_k}}", "\\\\theta").'
  ].join('\n');
}

function runInkAiOnCheckmark(doc, tab, checkStroke) {
  if (!doc || !tab || !checkStroke || inkAiInFlight) { return; }
  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    showStatus('Set Gemini API key to check your work', false, 3200);
    return;
  }

  var docId = doc.id;
  var tabId = tab.id;
  var strokes = getTabInk(tab);

  /* Gather nearby handwritten strokes around the checkmark for full visual context (never deleted!) */
  var contextCluster = gatherCheckmarkContextCluster(strokes, checkStroke);

  var ctx = renderRegionContextPng(contextCluster, tab);
  var docText = serializeTabForAi(doc, tab);

  var userText = [
    docText,
    '',
    '=== CHECKMARK VERIFICATION CONTEXT ===',
    'The user just drew a checkmark near the handwritten work and/or typed blocks shown in the attached image.',
    'Overlapping/adjacent block IDs: ' + (ctx.overlappingBlockIds.length ? ctx.overlappingBlockIds.join(', ') : '(none)'),
    'Suggested anchorBlockId: ' + (ctx.anchorBlockId || '(none)'),
    'Verify whether what the user wrote down is correct and respond with strict JSON.'
  ].join('\n');

  inkAiInFlight = true;
  showInkAiPreviewBox({ minX: ctx.cropMinX, minY: ctx.cropMinY, maxX: ctx.cropMinX + ctx.srcW, maxY: ctx.cropMinY + ctx.srcH }, 'Checking ✓...', true);
  showStatus('Checking your work...', true);

  callGeminiGenerate(
    GEMINI_MODEL_PRIMARY,
    apiKey,
    buildInkCheckmarkSystemPrompt(),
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
    if (!parsed || parsed.action !== 'verify' || !parsed.answer || !String(parsed.answer).trim()) {
      showStatus('', false);
      return;
    }

    var curDoc = getDocById(docId);
    if (!curDoc) { return; }
    var curTab = curDoc.tabs.find(function (t) { return t.id === tabId; });
    if (!curTab) { return; }

    pushUndo(curDoc, 'Check work', true);
    /* Remove only the trigger checkmark; keep all of the user's handwritten notes and typed text untouched */
    var triggerBoxCheck = getClusterBBox(contextCluster);
    var keptCheckStrokes = contextCluster.filter(function (st) { return st !== checkStroke; });
    removeClusterFromTab(curTab, [checkStroke]);

    var topic = String(parsed.topic || 'Work').trim();
    if (topic.length > 90) { topic = topic.slice(0, 87) + '...'; }
    var qaBlock = {
      id: uid('b'),
      type: 'qa',
      turns: [{
        q: 'Check: ' + topic,
        a: String(parsed.answer || ''),
        sources: []
      }],
      pageIdx: 0,
      backend: 'gemini',
      createdAt: Date.now()
    };

    var anchorId = parsed.anchorBlockId || ctx.anchorBlockId;
    insertQaBlockClearingInk(curDoc, curTab, qaBlock, anchorId, keptCheckStrokes, triggerBoxCheck);
    var statusLabel = parsed.verdict === 'correct' ? 'Looks correct!' : 'Checked work';
    showStatus(statusLabel, false, 2400);
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed';
    showStatus('Check AI error: ' + msg, false, 4000);
  }).then(function () {
    inkAiInFlight = false;
    hideInkAiPreviewBox();
  });
}

window.onInkStrokeStarted = function () {
  if (inkAiTimer) {
    clearTimeout(inkAiTimer);
    inkAiTimer = null;
  }
  if (inkHoverOcrTimer) {
    clearTimeout(inkHoverOcrTimer);
    inkHoverOcrTimer = null;
  }
  hideCircleMoveControls();
  if (!inkAiInFlight) {
    hideInkAiPreviewBox();
  }
};

window.onInkStrokeCommitted = function (stroke) {
  if (inkAiTimer) {
    clearTimeout(inkAiTimer);
    inkAiTimer = null;
  }
  if (!inkAiInFlight) {
    hideInkAiPreviewBox();
  }
  if (!stroke) { return; }

  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!doc || !tab) { return; }
  var strokes = getTabInk(tab);

  var pPair = findPunctuationPair(strokes, stroke);
  if (pPair) {
    var markedTarget = findMarkedTargetForQuestion(strokes, pPair, tab);
    if (markedTarget) {
      runInkAiOnMarkedExplain(doc, tab, markedTarget, pPair);
      return;
    }
    runInkAiOnCluster(doc, tab, stroke);
    return;
  }

  if (looksLikeCircleStroke(stroke, strokes, tab)) {
    if (!isCircleOverQaBlock(stroke, tab)) {
      showCircleMoveControls(doc, tab, stroke);
    }
    return;
  }

  if (looksLikeCheckmarkStroke(stroke, strokes, tab)) {
    var chkCluster = gatherCheckmarkContextCluster(strokes, stroke);
    showInkAiPreviewBox(computeRegionContextBox(chkCluster, tab), 'Detected ✓ Check', false);
    inkAiTimer = setTimeout(function () {
      inkAiTimer = null;
      runInkAiOnCheckmark(doc, tab, stroke);
    }, 1200);
  }
};

/* ---------- Hover-Click S Pen OCR (with LaTeX support) ---------- */

function buildNearbyNoteContext(doc, tab, anchorY) {
  if (!doc || !tab) { return ''; }
  var lines = [];
  if (doc.title) { lines.push('Document Title: ' + doc.title); }
  if (tab.title && tab.title !== 'Notes') { lines.push('Tab: ' + tab.title); }

  var rects = getDomBlockInkRects(tab);
  var blockById = {};
  (tab.blocks || []).forEach(function (b) {
    if (b && b.id) { blockById[b.id] = b; }
  });

  var scored = [];
  if (rects.length > 0 && isFinite(anchorY)) {
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      var blk = blockById[r.id];
      var preview = blk ? getBlockPlainPreview(blk) : (r.text || '');
      preview = String(preview || '').trim();
      if (!preview) { continue; }
      var isHeading = (blk && blk.type === 'text' && /^#{1,3}\s+/.test(preview));
      var dist = (r.maxY <= anchorY) ? (anchorY - r.maxY) : ((r.minY - anchorY) * 1.8 + 120);
      scored.push({ idx: i, text: preview, dist: dist, isHeading: isHeading, above: r.minY <= anchorY + 40 });
    }
    scored.sort(function (a, b) {
      if (a.isHeading && a.above && !(b.isHeading && b.above) && a.dist < 900) { return -1; }
      if (b.isHeading && b.above && !(a.isHeading && a.above) && b.dist < 900) { return 1; }
      return a.dist - b.dist;
    });
    var picked = scored.slice(0, 10);
    picked.sort(function (a, b) { return a.idx - b.idx; });
    var totalChars = 0;
    var ctxBlocks = [];
    for (var p = 0; p < picked.length; p++) {
      var txt = picked[p].text.slice(0, 260);
      if (totalChars + txt.length > 1600) { break; }
      ctxBlocks.push(txt);
      totalChars += txt.length;
    }
    if (ctxBlocks.length > 0) {
      lines.push('Nearby Notes (for topic & symbol context):');
      for (var c = 0; c < ctxBlocks.length; c++) {
        lines.push('- ' + ctxBlocks[c]);
      }
    }
  } else {
    var fallback = [];
    var totalFb = 0;
    var blks = tab.blocks || [];
    for (var j = 0; j < blks.length; j++) {
      var prev = String(getBlockPlainPreview(blks[j]) || '').trim();
      if (!prev) { continue; }
      prev = prev.slice(0, 240);
      if (totalFb + prev.length > 1400) { break; }
      fallback.push('- ' + prev);
      totalFb += prev.length;
    }
    if (fallback.length > 0) {
      lines.push('Document Notes (for topic & symbol context):');
      lines = lines.concat(fallback);
    }
  }

  return lines.join('\n');
}

function looksLikeDiagramCluster(cluster) {
  if (!Array.isArray(cluster) || cluster.length === 0) { return false; }
  var cbox = getClusterBBox(cluster);
  if (cbox.width < 80 && cbox.height < 80) { return false; }

  var largeGeoCount = 0;
  var tallStrokeCount = 0;
  var closedLoopCount = 0;

  for (var i = 0; i < cluster.length; i++) {
    var st = cluster[i];
    if (!st || !Array.isArray(st.p) || st.p.length < 4) { continue; }
    var b = getStrokeBBox(st);
    var pathLen = getStrokePathLength(st);

    /* Large geometric shape (box, circle, axes, long arrow, curve) */
    if ((b.width >= 55 && b.height >= 40) || b.height >= 65 || (b.width >= 95 && b.height >= 24) || pathLen >= 220) {
      largeGeoCount++;
    }
    if (b.height >= 48) {
      tallStrokeCount++;
    }

    /* Check if stroke is a closed or nearly closed loop (box/circle/node) */
    if (st.p.length >= 12 && b.width >= 26 && b.height >= 22) {
      var dx = st.p[st.p.length - 2] - st.p[0];
      var dy = st.p[st.p.length - 1] - st.p[1];
      var closeDist = Math.hypot(dx, dy);
      var diag = Math.hypot(b.width, b.height);
      if (closeDist <= Math.max(24, diag * 0.35) && pathLen >= (b.width + b.height) * 1.25) {
        closedLoopCount++;
      }
    }
  }

  if (closedLoopCount >= 1 && (cbox.width >= 90 || cbox.height >= 80)) { return true; }
  if (largeGeoCount >= 2 && cbox.height >= 75) { return true; }
  if (largeGeoCount >= 1 && tallStrokeCount >= 1 && cbox.width >= 100 && cbox.height >= 85) { return true; }
  return false;
}

function buildInkOcrSystemPrompt(isInline) {
  var rules = [
    'You are a high-precision handwriting OCR engine and technical diagram illustrator for ml-notes (an ML/math learning notebook).',
    'Convert the handwritten black ink in the image into clean, publication-quality ml-notes blocks, using the provided surrounding note context to understand the topic, terminology, and symbols.',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary outside JSON):',
    '{"blocks": [ ... ]}',
    '',
    'BLOCK SCHEMAS:',
    '- Standalone equation or formula: {"type": "math", "tex": "..."}  (NO $$ delimiters)',
    '- Text block (heading, paragraph, list item, or mixed text + inline math): {"type": "text", "text": "... $...$ ..."}'
  ];

  if (!isInline) {
    rules.push(
      '- Hand-drawn table: {"type": "table", "headers": ["Col1", "Col2"], "rows": [["r1c1", "r1c2"]]}',
      '- Drawn diagram, architecture, flowchart, neural network, tree, graph/plot, matrix visual, geometry figure, or labeled sketch: {"type": "html", "title": "Optional short label", "html": "<svg viewBox=\\"0 0 W H\\" ...>...</svg>"}'
    );
  }

  rules.push(
    '',
    'FORMATTING & LINE-BREAK RULES:',
    '- USE NOTE CONTEXT: Use the Document Title and Nearby Notes to disambiguate messy handwriting, domain terms, and math symbols (e.g., Q/K/V, W_q, d_k, LayerNorm, ReLU, softmax, sigma, theta, nabla).',
    '- REFLOW WRAPPED LINES: Handwriting often wraps to a new line simply because the writer ran out of horizontal space. Merge wrapped lines that belong to the same sentence, thought, or list item into a single continuous line with spaces—do NOT preserve arbitrary physical line breaks or insert raw "\\n" inside a text block.',
    '- LOGICAL BREAKS ONLY: Split into separate blocks only when the content logically calls for it (a heading, a new paragraph or distinct idea, each bullet or numbered list item, a standalone display equation, a table, or a drawn diagram).'
  );

  if (isInline) {
    rules.push(
      '- INLINE CONTINUATION: This ink is written directly beside an existing line. Transcribe it as a compact inline continuation (no headings or list prefixes unless explicitly written).'
    );
  } else {
    rules.push(
      '- STRUCTURE & HEADINGS: Format natural structure using ml-notes Markdown prefixes on separate text blocks when appropriate:',
      '  - Headings: "# ...", "## ...", or "### ..." for titles, underlined/larger headers, or standalone topic labels above notes (prefer "## " or "### " for section headings).',
      '  - Lists: "- item" for bullet/dashed lists and "1. item" for numbered lists (one item per block).',
      '  - Emphasis: "**term:** ..." for clear label/definition pairs when helpful, without over-bolding.',
      '  - Keep simple standalone formulas or short single-thought notes clean without forcing unnecessary headings.',
      '- DIAGRAMS & SKETCHES ("html" blocks) — REALIZE THE INTENT, NOT THE IMPERFECTIONS:',
      '  - Use an "html" block ONLY when the ink actually contains a drawn diagram, flowchart, graph/axes, neural net, tree, geometry figure, matrix visual, circuit, or labeled visual sketch. Never wrap plain text, lists, or standalone equations in HTML.',
      '  - If the ink has both handwritten notes/equations and a drawn diagram, output them in reading order as separate "text"/"math" and "html" blocks.',
      '  - DO NOT TRACE WOBBLY SKETCH IMPERFECTIONS: Treat the user\'s drawing as a rough conceptual blueprint and realize it as a crisp, textbook-grade vector diagram. Discard crooked lines, lopsided symmetry, uneven spacing, double-traced strokes, stray marks, and awkward proportions.',
      '  - SNAP TO CLEAN GEOMETRY & GRID ALIGNMENT:',
      '    - Make sibling boxes/nodes identical in size, aligned on clean horizontal/vertical axes with uniform gaps, using crisp `<rect rx="6">` or uniform `<circle>`.',
      '    - Use straight orthogonal lines or smooth symmetric cubic Bezier curves for arrows/connections, with a shared `<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#333"/></marker></defs>`. Terminate every arrow cleanly right at the shape border—never overlapping text or floating disconnected.',
      '    - For 2D plots/curves/axes/distributions: draw crisp axes with arrowheads, clean tick marks or key reference dashed lines, and smooth mathematically accurate curves (matching the qualitative shape the user drew, e.g., bell curve, sigmoid, convex bowl, decision boundary, loss curve).',
      '    - For matrices/tensors/grids: draw exact equal-sized cells with clean outer brackets or subtle shaded cells and crisp dimension labels.',
      '  - TYPOGRAPHY & ZERO CLIPPING:',
      '    - Give `<svg viewBox="0 0 W H" style="max-width:100%;height:auto;">` generous outer padding (at least 20px on all sides) so no label, arrowhead, or curve ever clips.',
      '    - Size boxes generously to fit their text (at least ~9px per character + 28px horizontal padding; height >= 36px, or >= 50px for two lines). Center labels cleanly with `text-anchor="middle"` and `dominant-baseline="central"`.',
      '    - NEVER put raw `$...$` or LaTeX backslashes inside `<svg><text>` (KaTeX does not render inside SVG `<text>`). Instead use crisp Unicode math symbols (`θ`, `α`, `β`, `σ`, `λ`, `μ`, `Σ`, `∇`, `×`, `·`, `⊤`, `²`, `√`, `→`, `≤`, `≥`, `∈`, `ℝ`, `softmax(QKᵀ/√d)`) and `<tspan dy="4" font-size="10">...</tspan>` for subscripts / `<tspan dy="-5" font-size="10">...</tspan>` for superscripts.',
      '    - Keep the user\'s labels, variables, and structure faithful in meaning, while fixing obvious handwriting legibility quirks using the note context. Keep `title` empty unless the drawing has a clear caption/title.',
      '  - E-INK GRAYSCALE STYLING:',
      '    - Static, self-contained HTML with clean inline `<svg>` (no `<script>`, no external URLs).',
      '    - Palette: `#fff` background, soft gray surface fills (`#f4f4f4`, `#eaeaea`, `#e0e0e0`) to distinguish roles/groups, subtle `#888`/`#bbb` strokes on soft-filled boxes (not heavy black borders everywhere), `#222`/`#333` for primary lines/arrows/curves (`stroke-width="1.5"`), `#111` primary text, `#555`/`#666` muted secondary annotations, `#ccc` light grid/guide lines, no drop shadows.'
    );
  }

  rules.push(
    '- Preserve exact math symbols, subscripts, superscripts, fractions, matrices, Greek letters, derivatives, integrals, sums, vectors, and hats/bars.',
    '- NEVER use LaTeX spacing commands like "\\\\quad", "\\\\qquad", "\\\\hspace{...}", or "\\\\phantom{...}" to mimic handwriting indentation, margins, or horizontal gaps. Use normal spaces in text blocks, or split separate expressions into separate blocks.',
    '- Escape all LaTeX backslashes properly for valid JSON (e.g. "\\\\frac{1}{n}\\\\sum_{i=1}^n x_i", "\\\\nabla_{\\\\theta} L").',
    '- For plain text/math, transcribe accurately without adding unrequested commentary; for diagrams, realize the user\'s intended concept cleanly.'
  );

  return rules.join('\n');
}

function sanitizeOcrMath(tex) {
  var s = String(tex || '');
  s = s.replace(/\\(?:hspace|phantom)\{[^}]*\}/g, ' ');
  s = s.replace(/\\qquad\b/g, '\\quad');
  /* Collapse any run of repeated \quad into a single \quad */
  s = s.replace(/(?:\\quad\b\s*){2,}/g, '\\quad ');
  /* Strip leading/trailing \quad and \quad right before/after \\ linebreaks */
  s = s.replace(/^\s*(?:\\quad\b\s*)+/g, '');
  s = s.replace(/(?:\s*\\quad\b)+\s*$/g, '');
  s = s.replace(/(?:\\quad\b\s*)+(\\\\)/g, '$1');
  s = s.replace(/(\\\\)\s*(?:\\quad\b\s*)+/g, '$1 ');
  s = s.replace(/[ \t]{2,}/g, ' ').trim();
  return s;
}

function sanitizeOcrText(text) {
  var s = String(text || '');
  var parts = s.split(/(\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\])+\$)/g);
  for (var i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      var seg = parts[i];
      var isDisplay = seg.indexOf('$$') === 0 && seg.slice(-2) === '$$';
      var delim = isDisplay ? '$$' : '$';
      var inner = seg.slice(delim.length, seg.length - delim.length);
      var cleanedInner = sanitizeOcrMath(inner);
      parts[i] = cleanedInner ? (delim + cleanedInner + delim) : ' ';
    } else {
      parts[i] = parts[i]
        .replace(/\\(?:q?quad\b|(?:hspace|phantom)\{[^}]*\})/g, ' ')
        .replace(/[ \t]{2,}/g, ' ');
    }
  }
  return parts.join('').replace(/[ \t]{2,}/g, ' ').trim();
}

function sanitizeOcrBlocks(blocks) {
  if (!Array.isArray(blocks)) { return []; }
  var out = [];
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    if (!b || typeof b !== 'object') { continue; }
    if (b.type === 'math') {
      var cleanedTex = sanitizeOcrMath(b.tex);
      if (cleanedTex) {
        b.tex = cleanedTex;
        out.push(b);
      }
    } else if (b.type === 'text') {
      var cleanedText = sanitizeOcrText(b.text);
      if (cleanedText) {
        b.text = cleanedText;
        out.push(b);
      }
    } else if (b.type === 'html') {
      var cleanedHtml = String(b.html || '').trim();
      if (cleanedHtml) {
        b.html = cleanedHtml;
        out.push(b);
      }
    } else {
      out.push(b);
    }
  }
  return out;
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
      if (parsed.type === 'math' || parsed.type === 'text' || parsed.type === 'html') { return [parsed]; }
      if (typeof parsed.html === 'string' && parsed.html.trim()) {
        return [{ type: 'html', title: parsed.title ? String(parsed.title) : '', html: parsed.html }];
      }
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

function getRenderedLineBounds(el, baseLeft, baseTop) {
  if (!el) { return null; }
  var rects = [];
  if (document.createRange) {
    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      var raw = range.getClientRects();
      for (var i = 0; i < raw.length; i++) {
        var r = raw[i];
        if (r.width > 0.5 && r.height > 0.5) {
          rects.push({
            minX: r.left - baseLeft,
            maxX: r.right - baseLeft,
            minY: r.top - baseTop,
            maxY: r.bottom - baseTop
          });
        }
      }
    } catch (err) {}
  }
  if (rects.length === 0) {
    var er = el.getBoundingClientRect();
    if (er.width <= 0 && er.height <= 0) { return null; }
    rects.push({
      minX: er.left - baseLeft,
      maxX: er.right - baseLeft,
      minY: er.top - baseTop,
      maxY: er.bottom - baseTop
    });
  }

  /* First line bounds (near smallest minY) and last line bounds (near largest maxY) */
  var minTop = Infinity;
  var maxBot = -Infinity;
  for (var j = 0; j < rects.length; j++) {
    if (rects[j].minY < minTop) { minTop = rects[j].minY; }
    if (rects[j].maxY > maxBot) { maxBot = rects[j].maxY; }
  }

  var firstLine = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  var lastLine = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (var k = 0; k < rects.length; k++) {
    var rc = rects[k];
    if (rc.minY <= minTop + 14) {
      if (rc.minX < firstLine.minX) { firstLine.minX = rc.minX; }
      if (rc.maxX > firstLine.maxX) { firstLine.maxX = rc.maxX; }
      if (rc.minY < firstLine.minY) { firstLine.minY = rc.minY; }
      if (rc.maxY > firstLine.maxY) { firstLine.maxY = rc.maxY; }
    }
    if (rc.maxY >= maxBot - 14) {
      if (rc.minX < lastLine.minX) { lastLine.minX = rc.minX; }
      if (rc.maxX > lastLine.maxX) { lastLine.maxX = rc.maxX; }
      if (rc.minY < lastLine.minY) { lastLine.minY = rc.minY; }
      if (rc.maxY > lastLine.maxY) { lastLine.maxY = rc.maxY; }
    }
  }
  return { firstLine: firstLine, lastLine: lastLine };
}

function findInlineOcrTarget(tab, clusterBox) {
  if (!tab || !clusterBox) { return null; }
  var container = document.getElementById('editor-container');
  if (!container) { return null; }
  var refCanvas = document.getElementById('page-ink-canvas');
  var baseLeft = refCanvas
    ? (refCanvas.getBoundingClientRect().left + (typeof inkOriginX === 'number' ? inkOriginX : 0))
    : container.getBoundingClientRect().left;
  var baseTop = refCanvas
    ? refCanvas.getBoundingClientRect().top
    : container.getBoundingClientRect().top;

  var els = container.querySelectorAll('[data-block-id]');
  var best = null;
  var bestDist = Infinity;

  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var bid = el.getAttribute('data-block-id');
    if (!bid) { continue; }
    var loc = findBlockLoc(tab, bid);
    if (!loc || !loc.block) { continue; }
    var blk = loc.block;

    if (blk.type === 'text') {
      if (blk.pendingAi || !blk.text || !blk.text.trim()) { continue; }
      if (typeof classifyTextBlock === 'function' && classifyTextBlock(blk.text).kind === 'hr') { continue; }
      var view = el.querySelector('.block-view');
      var targetEl = (view && view.querySelector('.list-content')) || view;
      var bounds = getRenderedLineBounds(targetEl, baseLeft, baseTop);
      if (!bounds) { continue; }

      var lastL = bounds.lastLine;
      var firstL = bounds.firstLine;
      var lastCy = (lastL.minY + lastL.maxY) * 0.5;
      var firstCy = (firstL.minY + firstL.maxY) * 0.5;

      /* Written to the right of the last line of this text block */
      if (
        clusterBox.cy >= lastL.minY - 16 &&
        clusterBox.cy <= lastL.maxY + 16 &&
        clusterBox.minX >= lastL.maxX - 28 &&
        clusterBox.cx > lastL.maxX - 8
      ) {
        var distAfter = Math.abs(clusterBox.cy - lastCy) + Math.max(0, clusterBox.minX - lastL.maxX) * 0.15;
        if (distAfter < bestDist) {
          bestDist = distAfter;
          best = { blockId: bid, type: 'text', position: 'after' };
        }
      } else if (
        /* Written to the left of the first line of this text block */
        clusterBox.cy >= firstL.minY - 16 &&
        clusterBox.cy <= firstL.maxY + 16 &&
        clusterBox.maxX <= firstL.minX + 24 &&
        clusterBox.cx < firstL.minX
      ) {
        var distBefore = Math.abs(clusterBox.cy - firstCy) + Math.max(0, firstL.minX - clusterBox.maxX) * 0.15;
        if (distBefore < bestDist) {
          bestDist = distBefore;
          best = { blockId: bid, type: 'text', position: 'before' };
        }
      }
    } else if (blk.type === 'math' && blk.tex && blk.tex.trim()) {
      var katexEl = el.querySelector('.katex') || el;
      var kr = katexEl.getBoundingClientRect();
      if (kr.width <= 0 && kr.height <= 0) { continue; }
      var mMinX = kr.left - baseLeft;
      var mMaxX = kr.right - baseLeft;
      var mMinY = kr.top - baseTop;
      var mMaxY = kr.bottom - baseTop;
      var mCy = (mMinY + mMaxY) * 0.5;
      if (
        clusterBox.cy >= mMinY - 16 &&
        clusterBox.cy <= mMaxY + 16 &&
        clusterBox.minX >= mMaxX - 24 &&
        clusterBox.cx > mMaxX - 6
      ) {
        var distMath = Math.abs(clusterBox.cy - mCy) + Math.max(0, clusterBox.minX - mMaxX) * 0.15;
        if (distMath < bestDist) {
          bestDist = distMath;
          best = { blockId: bid, type: 'math', position: 'after' };
        }
      }
    }
  }
  return best;
}

function buildInlineOcrSnippet(normBlocks) {
  if (!Array.isArray(normBlocks) || normBlocks.length === 0) { return null; }
  var pieces = [];
  for (var i = 0; i < normBlocks.length; i++) {
    var b = normBlocks[i];
    if (!b) { continue; }
    if (b.type === 'text') {
      var t = String(b.text || '').replace(/\s*\n+\s*/g, ' ').trim();
      if (t) { pieces.push(t); }
    } else if (b.type === 'math') {
      var tex = String(b.tex || '').trim();
      if (tex) { pieces.push('$' + tex + '$'); }
    } else {
      return null;
    }
  }
  return pieces.length ? pieces.join(' ') : null;
}

function findHtmlDiagramTarget(tab, clusterBox) {
  if (!tab || !clusterBox) { return null; }
  var container = document.getElementById('editor-container');
  if (!container) { return null; }
  var refCanvas = document.getElementById('page-ink-canvas');
  var baseLeft = refCanvas
    ? (refCanvas.getBoundingClientRect().left + (typeof inkOriginX === 'number' ? inkOriginX : 0))
    : container.getBoundingClientRect().left;
  var baseTop = refCanvas
    ? refCanvas.getBoundingClientRect().top
    : container.getBoundingClientRect().top;

  var els = container.querySelectorAll('[data-block-id]');
  var best = null;
  var bestScore = 0;
  var clusterArea = Math.max(1, clusterBox.width * clusterBox.height);

  for (var i = 0; i < els.length; i++) {
    var el = els[i];
    var bid = el.getAttribute('data-block-id');
    if (!bid) { continue; }
    var loc = findBlockLoc(tab, bid);
    if (!loc || !loc.block || loc.block.type !== 'html') { continue; }
    var cardEl = el.querySelector('.html-card') || el;
    var r = cardEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) { continue; }

    var rect = {
      minX: r.left - baseLeft,
      maxX: r.right - baseLeft,
      minY: r.top - baseTop,
      maxY: r.bottom - baseTop,
      width: r.width,
      height: r.height
    };
    var pad = 28;
    var ix1 = Math.max(clusterBox.minX, rect.minX - pad);
    var iy1 = Math.max(clusterBox.minY, rect.minY - pad);
    var ix2 = Math.min(clusterBox.maxX, rect.maxX + pad);
    var iy2 = Math.min(clusterBox.maxY, rect.maxY + pad);
    if (ix2 <= ix1 || iy2 <= iy1) { continue; }

    var overlapArea = (ix2 - ix1) * (iy2 - iy1);
    var overlapFrac = overlapArea / clusterArea;
    var centerInside = (
      clusterBox.cx >= rect.minX - pad &&
      clusterBox.cx <= rect.maxX + pad &&
      clusterBox.cy >= rect.minY - pad &&
      clusterBox.cy <= rect.maxY + pad
    );
    if (!centerInside && overlapFrac < 0.25) { continue; }

    var score = overlapArea + (centerInside ? 10000 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = {
        blockId: bid,
        block: loc.block,
        el: el,
        cardEl: cardEl,
        rect: rect,
        baseLeft: baseLeft,
        baseTop: baseTop
      };
    }
  }
  return best;
}

function collectStrokesOverRect(tab, rect, pad) {
  var strokes = getTabInk(tab);
  var out = [];
  var p = (typeof pad === 'number') ? pad : 18;
  for (var i = 0; i < strokes.length; i++) {
    var b = getStrokeBBox(strokes[i]);
    if (
      b.maxX >= rect.minX - p &&
      b.minX <= rect.maxX + p &&
      b.maxY >= rect.minY - p &&
      b.minY <= rect.maxY + p
    ) {
      out.push(strokes[i]);
    }
  }
  return out;
}

function serializeSvgToImage(svgEl, drawW, drawH) {
  return new Promise(function (resolve) {
    try {
      var clone = svgEl.cloneNode(true);
      if (!clone.getAttribute('xmlns')) {
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      }
      clone.setAttribute('width', String(Math.max(1, Math.round(drawW))));
      clone.setAttribute('height', String(Math.max(1, Math.round(drawH))));
      var prevStyle = clone.getAttribute('style') || '';
      clone.setAttribute(
        'style',
        'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' + prevStyle
      );
      var svgStr = new XMLSerializer().serializeToString(clone);
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);
    } catch (e) {
      resolve(null);
    }
  });
}

function strokeIntersectsRect(stroke, minX, minY, maxX, maxY, pad) {
  var pts = (stroke && Array.isArray(stroke.p)) ? stroke.p : [];
  if (pts.length < 2) { return false; }
  var p = (typeof pad === 'number') ? pad : 4;
  var x1 = minX - p;
  var y1 = minY - p;
  var x2 = maxX + p;
  var y2 = maxY + p;

  function inBox(x, y) {
    return x >= x1 && x <= x2 && y >= y1 && y <= y2;
  }

  if (inBox(pts[0], pts[1])) { return true; }
  for (var i = 0; i < pts.length - 2; i += 2) {
    var ax = pts[i];
    var ay = pts[i + 1];
    var bx = pts[i + 2];
    var by = pts[i + 3];
    if (inBox(bx, by)) { return true; }
    if (Math.max(ax, bx) < x1 || Math.min(ax, bx) > x2 ||
        Math.max(ay, by) < y1 || Math.min(ay, by) > y2) {
      continue;
    }
    var dist = Math.hypot(bx - ax, by - ay);
    var steps = Math.max(2, Math.min(40, Math.ceil(dist / 6)));
    for (var s = 1; s < steps; s++) {
      var t = s / steps;
      if (inBox(ax + (bx - ax) * t, ay + (by - ay) * t)) {
        return true;
      }
    }
  }
  return false;
}

function collectDiagramElementsHitByInk(htmlTarget, strokes) {
  var hits = [];
  if (!htmlTarget || !htmlTarget.cardEl || !Array.isArray(strokes) || strokes.length === 0) {
    return hits;
  }
  var baseLeft = htmlTarget.baseLeft;
  var baseTop = htmlTarget.baseTop;
  var seen = {};

  function testEl(el, labelOverride) {
    if (!el || !el.getBoundingClientRect) { return; }
    var r = el.getBoundingClientRect();
    if (r.width <= 0.5 || r.height <= 0.5) { return; }
    var ex1 = r.left - baseLeft;
    var ey1 = r.top - baseTop;
    var ex2 = r.right - baseLeft;
    var ey2 = r.bottom - baseTop;
    var hitCount = 0;
    for (var si = 0; si < strokes.length; si++) {
      if (strokeIntersectsRect(strokes[si], ex1, ey1, ex2, ey2, 5)) {
        hitCount++;
      }
    }
    if (hitCount === 0) { return; }

    var tag = String(el.tagName || '').toLowerCase();
    var txt = String(labelOverride !== undefined ? labelOverride : (el.textContent || '')).replace(/\s+/g, ' ').trim();
    if (txt.length > 80) { txt = txt.slice(0, 77) + '...'; }
    var desc = '<' + tag + '>';
    if (el.classList && el.classList.contains('html-card-title')) {
      desc = '[DIAGRAM TITLE]';
    }
    if (txt) {
      desc += ' "' + txt + '"';
    } else {
      var idAttr = el.getAttribute && el.getAttribute('id');
      var xAttr = el.getAttribute && (el.getAttribute('x') || el.getAttribute('cx') || el.getAttribute('x1'));
      var yAttr = el.getAttribute && (el.getAttribute('y') || el.getAttribute('cy') || el.getAttribute('y1'));
      if (idAttr) { desc += ' id="' + idAttr + '"'; }
      if (xAttr !== null && yAttr !== null && xAttr !== undefined && yAttr !== undefined) {
        desc += ' (' + xAttr + ',' + yAttr + ')';
      }
    }
    var key = desc + '@' + Math.round(ex1) + ',' + Math.round(ey1);
    if (seen[key]) { return; }
    seen[key] = true;
    hits.push(desc + ' (touched by ' + hitCount + ' red stroke' + (hitCount > 1 ? 's' : '') + ')');
  }

  var titleEl = htmlTarget.cardEl.querySelector('.html-card-title');
  if (titleEl) { testEl(titleEl); }

  var roots = [htmlTarget.cardEl];
  var kids = htmlTarget.cardEl.children || [];
  for (var i = 0; i < kids.length; i++) {
    if (kids[i] && kids[i].shadowRoot) {
      roots.push(kids[i].shadowRoot);
    }
  }

  for (var ri = 0; ri < roots.length; ri++) {
    var root = roots[ri];
    if (!root.querySelectorAll) { continue; }
    /* Text elements first (most important for cross-outs/X's) */
    var textEls = root.querySelectorAll('text, tspan, h1, h2, h3, h4, p, li, td, th, span, div, label');
    for (var ti = 0; ti < textEls.length; ti++) {
      var te = textEls[ti];
      if (te.classList && te.classList.contains('html-card-title')) { continue; }
      var tagLow = String(te.tagName || '').toLowerCase();
      if (tagLow === 'div' || tagLow === 'span') {
        /* Only include leaf-ish HTML containers that directly hold text */
        if (te.querySelector('div, p, svg, table, ul, ol')) { continue; }
      }
      var tContent = String(te.textContent || '').replace(/\s+/g, ' ').trim();
      if (!tContent) { continue; }
      testEl(te, tContent);
    }
    /* SVG geometric shapes */
    var shapeEls = root.querySelectorAll('rect, circle, ellipse, polygon, path, line, polyline');
    for (var sh = 0; sh < shapeEls.length; sh++) {
      testEl(shapeEls[sh], '');
    }
  }

  return hits.slice(0, 24);
}

function drawNonSvgHtmlFallbackOnCtx(ctx, htmlTarget, minX, minY) {
  if (!htmlTarget || !htmlTarget.cardEl) { return; }
  var baseLeft = htmlTarget.baseLeft;
  var baseTop = htmlTarget.baseTop;

  var roots = [htmlTarget.cardEl];
  var kids = htmlTarget.cardEl.children || [];
  for (var i = 0; i < kids.length; i++) {
    if (kids[i] && kids[i].shadowRoot) {
      roots.push(kids[i].shadowRoot);
    }
  }

  ctx.save();
  for (var ri = 0; ri < roots.length; ri++) {
    var root = roots[ri];
    if (!root.querySelectorAll) { continue; }
    var els = root.querySelectorAll('.html-card-title, div, span, p, h1, h2, h3, h4, td, th, li');
    for (var ei = 0; ei < els.length; ei++) {
      var el = els[ei];
      if (el.closest && el.closest('svg')) { continue; }
      if (el.classList && (el.classList.contains('html-card') || el.classList.contains('html-root'))) { continue; }
      var r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) { continue; }
      var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (cs) {
        var bg = cs.backgroundColor;
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
          ctx.fillStyle = bg;
          ctx.fillRect(r.left - baseLeft - minX, r.top - baseTop - minY, r.width, r.height);
        }
        var bw = parseFloat(cs.borderTopWidth || '0');
        if (bw > 0 && cs.borderTopStyle !== 'none') {
          ctx.strokeStyle = cs.borderTopColor || '#ccc';
          ctx.lineWidth = bw;
          ctx.strokeRect(r.left - baseLeft - minX, r.top - baseTop - minY, r.width, r.height);
        }
      }
      /* Draw direct text nodes */
      var hasDirectText = false;
      var directText = '';
      for (var cn = 0; cn < el.childNodes.length; cn++) {
        if (el.childNodes[cn].nodeType === 3 && el.childNodes[cn].nodeValue.trim()) {
          hasDirectText = true;
          directText += el.childNodes[cn].nodeValue.trim() + ' ';
        }
      }
      if (hasDirectText) {
        var fs = cs ? (parseFloat(cs.fontSize) || 14) : 14;
        ctx.fillStyle = (cs && cs.color) ? cs.color : '#111111';
        ctx.font = fs + 'px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          directText.trim(),
          r.left - baseLeft - minX + 4,
          r.top - baseTop - minY + r.height * 0.5
        );
      }
    }
  }
  ctx.restore();
}

function renderHtmlDiagramWithInkPng(htmlTarget, cluster) {
  var clusterBox = getClusterBBox(cluster);
  var r = htmlTarget.rect;
  var pad = 20;
  var minX = Math.min(r.minX, clusterBox.minX) - pad;
  var minY = Math.min(r.minY, clusterBox.minY) - pad;
  var maxX = Math.max(r.maxX, clusterBox.maxX) + pad;
  var maxY = Math.max(r.maxY, clusterBox.maxY) + pad;
  var srcW = Math.max(64, maxX - minX);
  var srcH = Math.max(64, maxY - minY);
  var maxDim = 1280;
  var scale = Math.min(2, maxDim / Math.max(srcW, srcH));
  if (scale <= 0 || !isFinite(scale)) { scale = 1; }

  var svgJobs = [];
  var roots = [];
  if (htmlTarget.cardEl) {
    roots.push(htmlTarget.cardEl);
    var kids = htmlTarget.cardEl.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].shadowRoot) {
        roots.push(kids[i].shadowRoot);
      }
    }
  }
  for (var ri = 0; ri < roots.length; ri++) {
    var svgs = roots[ri].querySelectorAll ? roots[ri].querySelectorAll('svg') : [];
    for (var si = 0; si < svgs.length; si++) {
      var sEl = svgs[si];
      var sr = sEl.getBoundingClientRect();
      if (sr.width > 1 && sr.height > 1) {
        svgJobs.push({
          el: sEl,
          x: sr.left - htmlTarget.baseLeft,
          y: sr.top - htmlTarget.baseTop,
          w: sr.width,
          h: sr.height
        });
      }
    }
  }

  return Promise.all(svgJobs.map(function (job) {
    return serializeSvgToImage(job.el, job.w * scale, job.h * scale).then(function (img) {
      return { job: job, img: img };
    });
  })).then(function (loaded) {
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawNonSvgHtmlFallbackOnCtx(ctx, htmlTarget, minX, minY);
    for (var li = 0; li < loaded.length; li++) {
      var item = loaded[li];
      if (item.img) {
        ctx.drawImage(item.img, item.job.x - minX, item.job.y - minY, item.job.w, item.job.h);
      }
    }

    for (var ci = 0; ci < cluster.length; ci++) {
      drawStrokeToOffscreenCtx(
        ctx,
        cluster[ci],
        minX,
        minY,
        Math.max(2.6, (cluster[ci].w || 1.8) * 1.25),
        '#d00000'
      );
    }

    return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  });
}

function buildInkDiagramEditSystemPrompt() {
  return [
    'You are a precision SVG/HTML diagram editor and technical illustrator for ml-notes.',
    'The image shows an existing monochrome/grayscale HTML/SVG diagram with the user\'s NEW hand-drawn RED ink strokes overlaid directly on top of it.',
    'The user message also includes:',
    '1. The surrounding note context (Document Title and Nearby Notes) to help understand technical terms and intent.',
    '2. The exact list of DOM/SVG elements directly touched by the user\'s red strokes.',
    '3. The exact current HTML/SVG source code (and title, if any) of that diagram.',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary outside JSON):',
    '- To update the diagram: {"action": "update", "title": "...", "html": "..."}',
    '- To delete the entire diagram (only if the user scribbled/X\'d out the whole diagram): {"action": "delete"}',
    '',
    'CRITICAL EDITING RULES:',
    '- RED X, CROSS-OUT, STRIKETHROUGH, OR SCRIBBLE = MUST DELETE: If the user drew an X (two crossing strokes), a single slash/strikethrough line, or a zig-zag scribble in RED over ANY text label, title, box, node, arrow, or shape, you MUST DELETE that crossed-out text/element from the returned HTML/SVG (or clear/update "title" if [DIAGRAM TITLE] was crossed out).',
    '- NEVER KEEP CROSSED-OUT TEXT: If the user crossed out / put an X on an existing label AND wrote new red text near it (replacement), you MUST REMOVE the old crossed-out label and put the new text in its place. NEVER keep both the old crossed-out label and the new text.',
    '- USE THE HIT LIST: Carefully check the "ELEMENTS DIRECTLY TOUCHED BY RED INK" list—every element in that list that has a red X, strikethrough, or scribble on it in the image MUST be removed or replaced.',
    '- CLEAN UP DANGLING PARTS: When deleting a node/box/element, also remove arrows or lines attached solely to that deleted part (unless replaced). Keep all untouched parts of the diagram intact.',
    '- REALIZE NEW RED ADDITIONS CLEANLY: If the user drew new shapes, arrows, curves, or handwritten text in red (not a cross-out/scribble), realize them as crisp, grid-aligned, properly sized SVG elements matching the style and proportions of the existing diagram—do NOT copy wobbly hand-drawn imperfections. Expand `viewBox` if needed so nothing clips.',
    '- NO RAW LATEX IN SVG TEXT: Inside `<svg><text>`, use clean Unicode math symbols (`θ`, `α`, `σ`, `∇`, `×`, `·`, `⊤`, `²`, `√`, `→`) and `<tspan>` sub/superscripts instead of `$...$` or LaTeX backslashes.',
    '- E-INK STYLING: Output static, self-contained HTML/SVG only (no `<script>`, no external URLs). Use soft grayscale palette (`#fff`, `#f4f4f4`, `#eaeaea`, `#ccc`, `#888`, `#555`, `#333`, `#111`), no heavy drop shadows, `max-width: 100%`, and clean SVG `viewBox` with generous padding.'
  ].join('\n');
}

function parseDiagramEditFromGemini(raw) {
  var cleaned = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!cleaned) { return null; }

  var candidates = [cleaned];
  var objMatch = cleaned.match(/\{[\s\S]*\}/);
  if (objMatch && objMatch[0] !== cleaned) { candidates.push(objMatch[0]); }

  for (var i = 0; i < candidates.length; i++) {
    var parsed = null;
    try {
      parsed = JSON.parse(repairJsonString(candidates[i]));
    } catch (e1) {
      try { parsed = JSON.parse(candidates[i]); } catch (e2) {}
    }
    if (!parsed || typeof parsed !== 'object') { continue; }
    if (parsed.action === 'delete') {
      return { action: 'delete' };
    }
    if (typeof parsed.html === 'string' && parsed.html.trim()) {
      return {
        action: 'update',
        title: (parsed.title !== undefined && parsed.title !== null) ? String(parsed.title) : null,
        html: parsed.html.trim()
      };
    }
    if (Array.isArray(parsed.blocks) && parsed.blocks.length > 0) {
      var hb = parsed.blocks.find(function (b) { return b && b.type === 'html' && b.html; });
      if (hb) {
        return {
          action: 'update',
          title: (hb.title !== undefined && hb.title !== null) ? String(hb.title) : null,
          html: String(hb.html).trim()
        };
      }
    }
  }
  return null;
}

function ocrEditHtmlDiagram(doc, tab, cluster, htmlTarget) {
  if (inkAiInFlight) { return; }
  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    showStatus('Set Gemini API key to edit diagram', false, 3200);
    return;
  }

  var docId = doc.id;
  var tabId = tab.id;
  var blockId = htmlTarget.blockId;
  var existingHtml = String(htmlTarget.block.html || '');
  var existingTitle = String(htmlTarget.block.title || '');

  /* Include any other ink strokes overlapping this same diagram so multiple scribbles apply together */
  var allOver = collectStrokesOverRect(tab, htmlTarget.rect, 24);
  var activeCluster = cluster.slice();
  var seenIds = {};
  for (var i = 0; i < activeCluster.length; i++) {
    if (activeCluster[i] && activeCluster[i].id) { seenIds[activeCluster[i].id] = true; }
  }
  for (var j = 0; j < allOver.length; j++) {
    var st = allOver[j];
    if (st && (!st.id || !seenIds[st.id])) {
      activeCluster.push(st);
      if (st.id) { seenIds[st.id] = true; }
    }
  }

  var hitElements = collectDiagramElementsHitByInk(htmlTarget, activeCluster);
  var r = htmlTarget.rect;
  var inkBox = getClusterBBox(activeCluster);
  var normInk = {
    x1: Math.max(0, Math.min(1, (inkBox.minX - r.minX) / Math.max(1, r.width))).toFixed(2),
    y1: Math.max(0, Math.min(1, (inkBox.minY - r.minY) / Math.max(1, r.height))).toFixed(2),
    x2: Math.max(0, Math.min(1, (inkBox.maxX - r.minX) / Math.max(1, r.width))).toFixed(2),
    y2: Math.max(0, Math.min(1, (inkBox.maxY - r.minY) / Math.max(1, r.height))).toFixed(2)
  };

  inkAiInFlight = true;
  showInkAiPreviewBox({
    minX: Math.min(r.minX, inkBox.minX) - 8,
    minY: Math.min(r.minY, inkBox.minY) - 8,
    maxX: Math.max(r.maxX, inkBox.maxX) + 8,
    maxY: Math.max(r.maxY, inkBox.maxY) + 8
  }, 'Editing diagram...', true);
  showStatus('Editing diagram...', true);

  var noteContext = buildNearbyNoteContext(doc, tab, r.minY);

  renderHtmlDiagramWithInkPng(htmlTarget, activeCluster).then(function (pngBase64) {
    var userLines = [
      'Apply the RED ink edits shown on top of the diagram in the image to the existing HTML/SVG below.',
      'Remember: any element or text with a red X, cross-out, strikethrough, or scribble MUST be deleted (or replaced if new red text was written for it).',
      'Red ink bounding box (normalized 0..1 relative to diagram): x=' + normInk.x1 + '..' + normInk.x2 + ', y=' + normInk.y1 + '..' + normInk.y2
    ];
    if (noteContext) {
      userLines.push('');
      userLines.push(noteContext);
    }
    if (hitElements.length > 0) {
      userLines.push('ELEMENTS DIRECTLY TOUCHED BY RED INK:');
      for (var hi = 0; hi < hitElements.length; hi++) {
        userLines.push('- ' + hitElements[hi]);
      }
    }
    if (existingTitle) {
      userLines.push('Current title: ' + existingTitle);
    }
    userLines.push('Current HTML/SVG:');
    userLines.push(existingHtml);
    var userText = userLines.join('\n');

    return callGeminiGenerate(
      GEMINI_MODEL_QA,
      apiKey,
      buildInkDiagramEditSystemPrompt(),
      [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'image/png', data: pngBase64 } },
          { text: userText }
        ]
      }],
      1,
      { useTools: false, jsonMode: true }
    );
  }).then(function (res) {
    var edit = parseDiagramEditFromGemini(res.text);
    if (!edit) {
      showStatus('Could not apply diagram edit', false, 2400);
      return;
    }

    var curDoc = getDocById(docId);
    if (!curDoc) { return; }
    var curTab = curDoc.tabs.find(function (t) { return t.id === tabId; });
    if (!curTab) { return; }
    var targetLoc = findBlockLoc(curTab, blockId);
    if (!targetLoc || !targetLoc.block) { return; }

    pushUndo(curDoc, 'Edit diagram with ink', true);
    removeClusterFromTab(curTab, activeCluster);

    if (edit.action === 'delete') {
      targetLoc.list.splice(targetLoc.index, 1);
      if (targetLoc.list.length === 0) {
        targetLoc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
      }
    } else {
      targetLoc.block.html = edit.html;
      if (edit.title !== null) {
        targetLoc.block.title = edit.title;
      }
    }

    saveState();
    if (curDoc.id === state.activeDocId && curTab.id === curDoc.activeTabId) {
      renderEditor();
      redrawPageInk();
      updateInkUi();
    }
    showStatus(edit.action === 'delete' ? 'Deleted diagram' : 'Updated diagram', false, 2400);
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed';
    showStatus('Diagram edit error: ' + msg, false, 4000);
  }).then(function () {
    inkAiInFlight = false;
    hideInkAiPreviewBox();
  });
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
  var htmlTarget = findHtmlDiagramTarget(tab, clusterBox);
  if (htmlTarget) {
    ocrEditHtmlDiagram(doc, tab, cluster, htmlTarget);
    return;
  }
  var inlineTarget = findInlineOcrTarget(tab, clusterBox);
  var isLikelyDiagram = !inlineTarget && looksLikeDiagramCluster(cluster);
  var modelUsed = isLikelyDiagram ? GEMINI_MODEL_QA : GEMINI_MODEL_PRIMARY;
  var noteContext = buildNearbyNoteContext(doc, tab, clusterBox.cy);
  var pngBase64 = renderStrokesOnlyPng(cluster);

  inkAiInFlight = true;
  showInkAiPreviewBox({
    minX: clusterBox.minX - 12,
    minY: clusterBox.minY - 12,
    maxX: clusterBox.maxX + 12,
    maxY: clusterBox.maxY + 12
  }, inlineTarget ? 'OCR (inline)...' : (isLikelyDiagram ? 'Realizing diagram...' : 'OCR...'), true);
  showStatus(isLikelyDiagram ? 'Realizing diagram...' : 'OCR handwriting...', true);

  var userPromptText = inlineTarget
    ? 'Transcribe this handwritten inline continuation into ml-notes blocks, reflowing any wrapped lines.'
    : (isLikelyDiagram
      ? 'Understand the concept from the sketch and note context, discard hand-drawing imperfections, and realize any drawn diagram as a crisp, well-aligned, textbook-grade grayscale SVG/HTML block (and transcribe any surrounding handwritten notes/equations as text/math blocks).'
      : 'Transcribe and format this handwritten note, math, or diagram into clean ml-notes blocks, reflowing wrapped lines. If it contains a drawn diagram, discard rough sketch imperfections and realize it as a crisp, well-aligned grayscale SVG/HTML block.');

  if (noteContext) {
    userPromptText += '\n\n' + noteContext;
  }

  var ocrSystemPrompt = buildInkOcrSystemPrompt(Boolean(inlineTarget));
  var ocrContents = [{
    role: 'user',
    parts: [
      { inlineData: { mimeType: 'image/png', data: pngBase64 } },
      { text: userPromptText }
    ]
  }];

  callGeminiGenerate(
    modelUsed,
    apiKey,
    ocrSystemPrompt,
    ocrContents,
    1,
    { useTools: false, jsonMode: true }
  ).then(function (res) {
    var rawBlocks = parseOcrBlocksFromGemini(res.text);
    var normBlocks = sanitizeOcrBlocks(normalizeBlocks(rawBlocks));
    var hasHtmlDiagram = normBlocks.some(function (b) { return b && b.type === 'html'; });

    /* Safety net: if fast model unexpectedly detected a compact diagram, upgrade it with the stronger model */
    if (!inlineTarget && modelUsed === GEMINI_MODEL_PRIMARY && hasHtmlDiagram && GEMINI_MODEL_QA && GEMINI_MODEL_QA !== GEMINI_MODEL_PRIMARY) {
      showInkAiPreviewBox({
        minX: clusterBox.minX - 12,
        minY: clusterBox.minY - 12,
        maxX: clusterBox.maxX + 12,
        maxY: clusterBox.maxY + 12
      }, 'Refining diagram...', true);
      showStatus('Refining diagram...', true);
      return callGeminiGenerate(
        GEMINI_MODEL_QA,
        apiKey,
        ocrSystemPrompt,
        ocrContents,
        1,
        { useTools: false, jsonMode: true }
      ).then(function (refinedRes) {
        var refinedRaw = parseOcrBlocksFromGemini(refinedRes.text);
        var refinedNorm = sanitizeOcrBlocks(normalizeBlocks(refinedRaw));
        return refinedNorm.length > 0 ? refinedNorm : normBlocks;
      }).catch(function () {
        return normBlocks;
      });
    }
    return normBlocks;
  }).then(function (normBlocks) {
    if (normBlocks.length === 0) {
      showStatus('Could not recognize handwriting', false, 2400);
      return;
    }

    var curDoc = getDocById(docId);
    if (!curDoc) { return; }
    var curTab = curDoc.tabs.find(function (t) { return t.id === tabId; });
    if (!curTab) { return; }

    var mergedInline = false;
    pushUndo(curDoc, 'OCR handwriting', true);
    removeClusterFromTab(curTab, cluster);

    if (inlineTarget) {
      var targetLoc = findBlockLoc(curTab, inlineTarget.blockId);
      if (targetLoc && targetLoc.block) {
        if (inlineTarget.type === 'text' && targetLoc.block.type === 'text') {
          var inlineStr = buildInlineOcrSnippet(normBlocks);
          if (inlineStr) {
            if (inlineTarget.position === 'before') {
              var parts = (typeof splitTextBlockPrefix === 'function')
                ? splitTextBlockPrefix(targetLoc.block.text)
                : { prefix: '', body: targetLoc.block.text || '' };
              targetLoc.block.text = parts.prefix + inlineStr + ' ' + parts.body.replace(/^\s+/, '');
            } else {
              var existing = String(targetLoc.block.text || '').replace(/\s+$/, '');
              var sep = /^[,.;:!?\)\]]/.test(inlineStr) ? '' : ' ';
              targetLoc.block.text = existing + sep + inlineStr;
            }
            mergedInline = true;
          }
        } else if (inlineTarget.type === 'math' && targetLoc.block.type === 'math') {
          var allMath = normBlocks.every(function (b) { return b && b.type === 'math' && b.tex; });
          if (allMath) {
            var extraTex = normBlocks.map(function (b) { return String(b.tex || '').trim(); }).join(' ');
            targetLoc.block.tex = String(targetLoc.block.tex || '').trim() + ' ' + extraTex;
            mergedInline = true;
          }
        }
      }
    }

    if (!mergedInline) {
      var insertIdx = findInsertionIndexForY(curTab, clusterBox.cy);
      curTab.blocks.splice.apply(curTab.blocks, [insertIdx, 0].concat(normBlocks));
      if (typeof renumberOrderedLists === 'function') {
        renumberOrderedLists(curTab.blocks);
      }
    }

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
    var hasDiagram = normBlocks.some(function (b) { return b && b.type === 'html'; });
    showStatus(
      mergedInline
        ? 'Appended handwriting inline'
        : (hasDiagram ? 'Converted handwriting/diagram' : 'Converted handwriting to text/LaTeX'),
      false,
      2400
    );
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed';
    showStatus('OCR error: ' + msg, false, 4000);
  }).then(function () {
    inkAiInFlight = false;
    hideInkAiPreviewBox();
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
  /* Ignore barrel clicks that are part of an erase gesture (active, eraser tool, or right after erasing) */
  if ((typeof inkDrawing !== 'undefined' && inkDrawing) ||
      (typeof inkErasingGesture !== 'undefined' && inkErasingGesture) ||
      (typeof inkTool !== 'undefined' && inkTool === 'eraser') ||
      (Date.now() - (window.__inkLastEraseEndTs || 0) < 900)) {
    return;
  }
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

  /* Brief grace window so pressing the barrel button right before touching down to erase cancels OCR */
  if (inkHoverOcrTimer) {
    clearTimeout(inkHoverOcrTimer);
    inkHoverOcrTimer = null;
  }
  inkHoverOcrTimer = setTimeout(function () {
    inkHoverOcrTimer = null;
    if ((typeof inkDrawing !== 'undefined' && inkDrawing) ||
        (typeof inkErasingGesture !== 'undefined' && inkErasingGesture) ||
        (Date.now() - (window.__inkLastEraseEndTs || 0) < 900)) {
      return;
    }
    ocrInkClusterAt(docX, docY);
  }, 320);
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
