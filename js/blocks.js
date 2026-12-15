'use strict';

/* ---------- Rendering: Sidebar, Subtabs, Editor ---------- */
function extractUrlsAsSources(text) {
  if (!text || typeof text !== 'string') { return []; }
  var found = [];
  var seen = {};
  function pushUrl(url, title) {
    var clean = String(url || '').trim().replace(/[),.;:!?\]>]+$/, '');
    if (!/^https?:\/\/[^\s<>"]+$/i.test(clean)) { return; }
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1)\b/i.test(clean)) { return; }
    if (/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\//i.test(clean)) { return; }
    if (seen[clean]) { return; }
    seen[clean] = true;
    var label = String(title || '').trim();
    if (!label || /^https?:\/\//i.test(label)) {
      label = clean.replace(/^https?:\/\/(?:www\.)?/i, '').slice(0, 48);
    }
    found.push({ title: label, url: clean, summary: '' });
  }
  /* First capture markdown links [Title](https://...) */
  text.replace(/\[([^\]]{1,100})\]\((https?:\/\/[^\s)]+)\)/g, function (_, title, url) {
    pushUrl(url, title);
    return '';
  });
  /* Then capture any bare URLs */
  text.replace(/\bhttps?:\/\/[^\s<>")\]]+/g, function (url) {
    pushUrl(url, '');
    return '';
  });
  return found;
}

function addSourcesToDoc(doc, incoming) {
  if (!doc || !Array.isArray(incoming) || incoming.length === 0) { return 0; }
  if (!Array.isArray(doc.sources)) { doc.sources = []; }
  var added = 0;
  incoming.forEach(function (src) {
    if (!src || typeof src !== 'object') { return; }
    var url = String(src.url || '').trim();
    var title = String(src.title || url || '').trim();
    var summary = String(src.summary || src.notes || '').trim();
    if (!title && !url && !summary) { return; }
    var existing = doc.sources.find(function (s) {
      return (url && s.url === url) || (!url && title && s.title === title);
    });
    if (existing) {
      if (title) { existing.title = title; }
      if (summary) { existing.summary = summary; }
    } else {
      doc.sources.push({ id: uid('src'), title: title || 'Reference', url: url, summary: summary });
      added++;
    }
  });
  return added;
}

function persistAiSources(doc, parsed, ansText, useAgy, baseSources) {
  var toSave = (parsed && Array.isArray(parsed.save_sources)) ? parsed.save_sources.slice() : [];
  if (useAgy && typeof ansText === 'string') {
    extractUrlsAsSources(ansText).forEach(function (u) { toSave.push(u); });
  }
  var addedCount = 0;
  if (toSave.length > 0) {
    addedCount = addSourcesToDoc(doc, toSave);
    renderDocSources();
  }
  var displaySources = (baseSources || []).slice();
  toSave.forEach(function (s) {
    if (s && s.url && !displaySources.some(function (d) { return d.uri === s.url; })) {
      displaySources.push({ uri: s.url, title: s.title || s.url });
    }
  });
  return { addedCount: addedCount, displaySources: displaySources };
}

function renderDocSources() {
  var list = document.getElementById('sources-list');
  var lbl = document.getElementById('sources-count-label');
  var badge = document.getElementById('sources-badge');
  var doc = getActiveDoc();
  var sources = Array.isArray(doc.sources) ? doc.sources : [];
  if (lbl) {
    lbl.textContent = sources.length ? ('Doc Sources (' + sources.length + ')') : 'Doc Sources';
  }
  if (badge) {
    if (sources.length > 0) {
      badge.textContent = String(sources.length);
      badge.style.display = '';
    } else {
      badge.style.display = 'none';
    }
  }
  if (!list) { return; }
  list.innerHTML = '';
  if (sources.length === 0) {
    var empty = document.createElement('div');
    empty.className = 'source-empty';
    empty.textContent = 'No sources attached yet. Use : with agy to look up papers, or paste a URL below.';
    list.appendChild(empty);
    return;
  }
  sources.forEach(function (src, sIdx) {
    var item = document.createElement('div');
    item.className = 'source-item';

    var main = document.createElement('div');
    main.className = 'source-item-main';
    if (src.url) {
      var a = document.createElement('a');
      a.className = 'source-item-title';
      a.href = src.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = src.title || src.url;
      a.title = src.url;
      main.appendChild(a);
      var urlSub = document.createElement('div');
      urlSub.className = 'source-item-url';
      urlSub.textContent = src.url.replace(/^https?:\/\/(?:www\.)?/i, '');
      urlSub.title = src.url;
      main.appendChild(urlSub);
    } else {
      var sp = document.createElement('span');
      sp.className = 'source-item-title';
      sp.textContent = src.title || 'Reference';
      main.appendChild(sp);
    }
    if (src.summary) {
      var sum = document.createElement('div');
      sum.className = 'source-item-summary';
      sum.textContent = src.summary;
      sum.title = src.summary;
      main.appendChild(sum);
    }
    item.appendChild(main);

    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'doc-item-btn';
    delBtn.title = 'Remove source';
    delBtn.setAttribute('aria-label', 'Remove source');
    delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
    delBtn.addEventListener('click', function () {
      doc.sources.splice(sIdx, 1);
      saveState();
      renderDocSources();
    });
    item.appendChild(delBtn);
    list.appendChild(item);
  });
}

function renderSidebar() {
  var list = document.getElementById('doc-list');
  if (!list) { return; }
  list.innerHTML = '';
  state.docs.forEach(function (doc) {
    var row = document.createElement('div');
    row.className = 'doc-item' + (doc.id === state.activeDocId ? ' active' : '');
    row.setAttribute('data-doc-id', doc.id);

    var titleSpan = document.createElement('span');
    titleSpan.className = 'doc-item-title';
    titleSpan.textContent = doc.title || 'Untitled';
    row.appendChild(titleSpan);

    var btns = document.createElement('div');
    btns.className = 'doc-item-btns';

    var renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'doc-item-btn';
    renBtn.title = 'Rename';
    renBtn.setAttribute('aria-label', 'Rename document');
    renBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>';
    renBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var next = window.prompt('Rename document:', doc.title || '');
      if (next !== null && next.trim()) {
        doc.title = next.trim();
        saveState();
        renderSidebar();
        if (doc.id === state.activeDocId) {
          document.getElementById('doc-title-input').value = doc.title;
        }
      }
    });
    btns.appendChild(renBtn);

    if (state.docs.length > 1) {
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'doc-item-btn';
      delBtn.title = 'Remove document';
      delBtn.setAttribute('aria-label', 'Remove document');
      delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
      delBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        removeDoc(doc.id);
      });
      btns.appendChild(delBtn);
    }

    row.appendChild(btns);
    row.addEventListener('click', function () {
      selectDoc(doc.id);
      closeSidebar();
    });
    list.appendChild(row);
  });
  renderDocSources();
}

function renderSubtabs() {
  var bar = document.getElementById('subtab-bar');
  if (!bar) { return; }
  var doc = getActiveDoc();
  if (!doc.tabs || doc.tabs.length <= 1) {
    bar.classList.remove('visible');
    bar.innerHTML = '';
    return;
  }
  bar.classList.add('visible');
  bar.innerHTML = '';
  doc.tabs.forEach(function (tab, idx) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'subtab-item' + (tab.id === doc.activeTabId ? ' active' : '');
    btn.title = 'Alt+' + (idx + 1) + ' (double-click to rename)';

    var lbl = document.createElement('span');
    lbl.textContent = tab.title || ('Tab ' + (idx + 1));
    btn.appendChild(lbl);

    if (doc.tabs.length > 1) {
      var x = document.createElement('span');
      x.className = 'subtab-close';
      x.textContent = '×';
      x.title = 'Close tab';
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        removeSubtab(tab.id);
      });
      btn.appendChild(x);
    }

    btn.addEventListener('click', function () {
      doc.activeTabId = tab.id;
      focusedBlockId = null;
      saveState();
      renderSubtabs();
      renderEditor();
    });
    btn.addEventListener('dblclick', function (e) {
      e.stopPropagation();
      var next = window.prompt('Rename tab:', tab.title || '');
      if (next !== null && next.trim()) {
        pushUndo(doc, 'Rename tab', false);
        tab.title = next.trim();
        saveState();
        renderSubtabs();
      }
    });
    bar.appendChild(btn);
  });

  var addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'subtab-add';
  addBtn.title = 'New in-document tab (Alt+T)';
  addBtn.setAttribute('aria-label', 'New in-document tab');
  addBtn.textContent = '+';
  addBtn.addEventListener('click', function () {
    addSubtab();
  });
  bar.appendChild(addBtn);
}

function findBlockLocInList(list, blockId, parentContainer, parentIndex) {
  if (!Array.isArray(list)) { return null; }
  for (var i = 0; i < list.length; i++) {
    var b = list[i];
    if (b.id === blockId) {
      return {
        list: list,
        index: i,
        block: b,
        parentContainer: parentContainer || null,
        parentTabs: (parentContainer && parentContainer.type === 'tabs') ? parentContainer : null,
        parentIndex: typeof parentIndex === 'number' ? parentIndex : -1
      };
    }
    if (b.type === 'tabs' && Array.isArray(b.tabs)) {
      for (var t = 0; t < b.tabs.length; t++) {
        var sub = b.tabs[t];
        var foundT = findBlockLocInList(sub.blocks, blockId, b, i);
        if (foundT) { return foundT; }
      }
    }
    if (b.type === 'details' && Array.isArray(b.blocks)) {
      var foundD = findBlockLocInList(b.blocks, blockId, b, i);
      if (foundD) { return foundD; }
    }
  }
  return null;
}

function findBlockLoc(tab, blockId) {
  if (!tab || !Array.isArray(tab.blocks)) { return null; }
  return findBlockLocInList(tab.blocks, blockId, null, -1);
}

function findLastCreatedQaInList(list, best) {
  if (!Array.isArray(list)) { return best; }
  for (var i = 0; i < list.length; i++) {
    var b = list[i];
    if (b.type === 'qa') {
      var ts = typeof b.createdAt === 'number' ? b.createdAt : 0;
      if (!best || ts >= best.ts) {
        best = { list: list, index: i, block: b, ts: ts };
      }
    } else if (b.type === 'tabs' && Array.isArray(b.tabs)) {
      for (var t = 0; t < b.tabs.length; t++) {
        best = findLastCreatedQaInList(b.tabs[t].blocks, best);
      }
    } else if (b.type === 'details' && Array.isArray(b.blocks)) {
      best = findLastCreatedQaInList(b.blocks, best);
    }
  }
  return best;
}

function closeLastCreatedQaBlock() {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  if (!tab || !Array.isArray(tab.blocks)) { return false; }
  var best = findLastCreatedQaInList(tab.blocks, null);
  if (!best) { return false; }
  var activeEl = document.activeElement;
  var activeWrap = activeEl && activeEl.closest ? activeEl.closest('[data-block-id]') : null;
  var wasInRemoved = Boolean(activeWrap && activeWrap.dataset.blockId === best.block.id);

  pushUndo(doc, 'Remove AI widget', false);
  best.list.splice(best.index, 1);
  if (best.list.length === 0) {
    best.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
  }
  saveState();
  if (wasInRemoved || !activeWrap) {
    renderEditor({ blockId: best.list[Math.max(0, best.index - 1)].id, caret: 'end' });
  } else {
    rerenderPreservingFocus();
  }
  return true;
}

var lastRenderedDocId = null;
var lastRenderedTabId = null;

function renderEditor(focusTarget) {
  var container = document.getElementById('editor-container');
  if (!container) { return; }
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);

  var skipInkShift = Boolean(window.__inkSkipNextLayoutShift);
  window.__inkSkipNextLayoutShift = false;
  var sameTab = (lastRenderedDocId === doc.id && lastRenderedTabId === tab.id);
  if (!sameTab && typeof window.hideCircleMoveControls === 'function') {
    window.hideCircleMoveControls();
  }
  var preLayoutSnap = (!skipInkShift && sameTab && typeof snapshotInkBlockLayout === 'function')
    ? snapshotInkBlockLayout(tab)
    : null;

  renumberOrderedLists(tab.blocks);

  container.innerHTML = '';

  tab.blocks.forEach(function (block, idx) {
    var el = buildBlockElement(block, idx, tab);
    container.appendChild(el);
  });

  lastRenderedDocId = doc.id;
  lastRenderedTabId = tab.id;

  updateUndoButton();

  if (preLayoutSnap && typeof reconcileInkAfterLayoutChange === 'function') {
    reconcileInkAfterLayoutChange(tab, preLayoutSnap);
  }

  if (typeof scheduleInkRedraw === 'function') {
    scheduleInkRedraw();
  }

  if (focusTarget && focusTarget.blockId) {
    focusBlock(focusTarget.blockId, focusTarget.caret);
  }
}

function buildBlockElement(block, idx, tab) {
  if (block.type === 'math') {
    return buildMathBlock(block, idx, tab);
  }
  if (block.type === 'table') {
    return buildTableBlock(block, idx, tab);
  }
  if (block.type === 'tabs') {
    return buildTabsBlock(block, idx, tab);
  }
  if (block.type === 'details') {
    return buildDetailsBlock(block, idx, tab);
  }
  if (block.type === 'graph') {
    return buildGraphBlock(block, idx, tab);
  }
  if (block.type === 'html') {
    return buildHtmlBlock(block, idx, tab);
  }
  if (block.type === 'qa') {
    return buildQaBlock(block, idx, tab);
  }
  if (block.type === 'code') {
    return buildCodeBlock(block, idx, tab);
  }
  return buildTextBlock(block, idx, tab);
}

function buildTabsBlock(block, idx, tab) {
  if (!Array.isArray(block.tabs) || block.tabs.length === 0) {
    block.tabs = [
      { id: uid('it'), title: 'Tab 1', blocks: [{ id: uid('b'), type: 'text', text: '', createdAt: Date.now() }] },
      { id: uid('it'), title: 'Tab 2', blocks: [{ id: uid('b'), type: 'text', text: '', createdAt: Date.now() }] }
    ];
  }
  var activeIdx = Math.max(0, Math.min(block.tabs.length - 1, Number(block.activeIndex) || 0));
  block.activeIndex = activeIdx;

  var wrap = document.createElement('div');
  wrap.className = 'block block-tabs';
  wrap.setAttribute('data-block-id', block.id);

  var box = document.createElement('div');
  box.className = 'inline-tabs-box';

  var header = document.createElement('div');
  header.className = 'inline-tabs-header';
  header.setAttribute('role', 'tablist');

  block.tabs.forEach(function (sub, sIdx) {
    if (!Array.isArray(sub.blocks) || sub.blocks.length === 0) {
      sub.blocks = [{ id: uid('b'), type: 'text', text: '', createdAt: Date.now() }];
    }
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inline-tab-btn' + (sIdx === activeIdx ? ' active' : '');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', sIdx === activeIdx ? 'true' : 'false');
    btn.title = 'Click to switch · Double-click to rename';
    btn.textContent = sub.title || ('Tab ' + (sIdx + 1));

    btn.addEventListener('click', function () {
      if (block.activeIndex === sIdx) { return; }
      block.activeIndex = sIdx;
      focusedBlockId = null;
      saveState();
      renderEditor();
    });

    btn.addEventListener('dblclick', function (e) {
      e.stopPropagation();
      var next = window.prompt('Rename tab:', sub.title || '');
      if (next !== null && next.trim()) {
        pushUndo(getActiveDoc(), 'Rename inline tab', false);
        sub.title = next.trim();
        saveState();
        renderEditor();
      }
    });

    header.appendChild(btn);
  });

  var addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'inline-tab-add';
  addBtn.title = 'Add tab';
  addBtn.setAttribute('aria-label', 'Add tab');
  addBtn.textContent = '+';
  addBtn.addEventListener('click', function () {
    pushUndo(getActiveDoc(), 'Add inline tab', false);
    var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
    block.tabs.push({ id: uid('it'), title: 'Tab ' + (block.tabs.length + 1), blocks: [nb] });
    block.activeIndex = block.tabs.length - 1;
    saveState();
    renderEditor({ blockId: nb.id, caret: 0 });
  });
  header.appendChild(addBtn);
  box.appendChild(header);

  var body = document.createElement('div');
  body.className = 'inline-tabs-body';
  var activeSub = block.tabs[activeIdx];
  renumberOrderedLists(activeSub.blocks);
  activeSub.blocks.forEach(function (childBlk, cIdx) {
    body.appendChild(buildBlockElement(childBlk, cIdx, { blocks: activeSub.blocks }));
  });
  box.appendChild(body);
  wrap.appendChild(box);

  var ctrls = document.createElement('div');
  ctrls.className = 'table-controls';

  var addTabCtrl = document.createElement('button');
  addTabCtrl.type = 'button';
  addTabCtrl.className = 'table-ctrl-btn';
  addTabCtrl.textContent = '+ tab';
  addTabCtrl.addEventListener('click', function () {
    pushUndo(getActiveDoc(), 'Add inline tab', false);
    var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
    block.tabs.push({ id: uid('it'), title: 'Tab ' + (block.tabs.length + 1), blocks: [nb] });
    block.activeIndex = block.tabs.length - 1;
    saveState();
    renderEditor({ blockId: nb.id, caret: 0 });
  });

  var renTabCtrl = document.createElement('button');
  renTabCtrl.type = 'button';
  renTabCtrl.className = 'table-ctrl-btn';
  renTabCtrl.textContent = 'rename tab';
  renTabCtrl.addEventListener('click', function () {
    var next = window.prompt('Rename tab:', activeSub.title || '');
    if (next !== null && next.trim()) {
      pushUndo(getActiveDoc(), 'Rename inline tab', false);
      activeSub.title = next.trim();
      saveState();
      renderEditor();
    }
  });

  var delTabCtrl = document.createElement('button');
  delTabCtrl.type = 'button';
  delTabCtrl.className = 'table-ctrl-btn';
  delTabCtrl.textContent = '- tab';
  delTabCtrl.addEventListener('click', function () {
    if (block.tabs.length <= 1) { return; }
    pushUndo(getActiveDoc(), 'Remove inline tab', false);
    block.tabs.splice(activeIdx, 1);
    block.activeIndex = Math.max(0, activeIdx - 1);
    saveState();
    renderEditor();
  });

  var delWidgetCtrl = document.createElement('button');
  delWidgetCtrl.type = 'button';
  delWidgetCtrl.className = 'table-ctrl-btn';
  delWidgetCtrl.textContent = 'delete tabs';
  delWidgetCtrl.addEventListener('click', function () {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var curIdx = curTab.blocks.findIndex(function (b) { return b.id === block.id; });
    if (curIdx === -1) { return; }
    pushUndo(doc, 'Delete tabs widget', false);
    curTab.blocks.splice(curIdx, 1);
    if (curTab.blocks.length === 0) {
      curTab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    saveState();
    renderEditor({ blockId: curTab.blocks[Math.max(0, curIdx - 1)].id, caret: 'end' });
  });

  ctrls.appendChild(addTabCtrl);
  ctrls.appendChild(renTabCtrl);
  ctrls.appendChild(delTabCtrl);
  ctrls.appendChild(delWidgetCtrl);
  wrap.appendChild(ctrls);

  return wrap;
}

function buildDetailsBlock(block, idx, tab) {
  if (!Array.isArray(block.blocks) || block.blocks.length === 0) {
    block.blocks = [{ id: uid('b'), type: 'text', text: '', createdAt: Date.now() }];
  }
  var wrap = document.createElement('div');
  wrap.className = 'block block-details';
  wrap.setAttribute('data-block-id', block.id);

  var details = document.createElement('details');
  details.className = 'note-details';
  if (block.open !== false) {
    details.open = true;
  }

  var summary = document.createElement('summary');
  summary.innerHTML = renderInlineMarkdown(block.summary || 'Details');
  renderMathIn(summary);
  summary.title = 'Click to toggle · Double-click to rename';

  summary.addEventListener('dblclick', function (e) {
    e.preventDefault();
    e.stopPropagation();
    var next = window.prompt('Rename collapsible summary:', block.summary || '');
    if (next !== null && next.trim()) {
      pushUndo(getActiveDoc(), 'Rename collapsible section', false);
      block.summary = next.trim();
      saveState();
      renderEditor();
    }
  });

  details.addEventListener('toggle', function () {
    block.open = Boolean(details.open);
    saveState();
  });

  details.appendChild(summary);

  var body = document.createElement('div');
  body.className = 'note-details-body';
  renumberOrderedLists(block.blocks);
  block.blocks.forEach(function (childBlk, cIdx) {
    body.appendChild(buildBlockElement(childBlk, cIdx, { blocks: block.blocks }));
  });
  details.appendChild(body);
  wrap.appendChild(details);

  var ctrls = document.createElement('div');
  ctrls.className = 'table-controls';

  var renBtn = document.createElement('button');
  renBtn.type = 'button';
  renBtn.className = 'table-ctrl-btn';
  renBtn.textContent = 'rename summary';
  renBtn.addEventListener('click', function () {
    var next = window.prompt('Rename collapsible summary:', block.summary || '');
    if (next !== null && next.trim()) {
      pushUndo(getActiveDoc(), 'Rename collapsible section', false);
      block.summary = next.trim();
      saveState();
      renderEditor();
    }
  });

  var delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'table-ctrl-btn';
  delBtn.textContent = 'delete section';
  delBtn.addEventListener('click', function () {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var loc = findBlockLoc(curTab, block.id);
    if (!loc) { return; }
    pushUndo(doc, 'Delete collapsible section', false);
    loc.list.splice(loc.index, 1);
    if (loc.list.length === 0) {
      loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    saveState();
    if (typeof inkModeActive !== 'undefined' && inkModeActive) {
      renderEditor();
      if (typeof scheduleInkRedraw === 'function') { scheduleInkRedraw(); }
    } else {
      renderEditor({ blockId: loc.list[Math.max(0, loc.index - 1)].id, caret: 'end' });
    }
  });

  ctrls.appendChild(renBtn);
  ctrls.appendChild(delBtn);
  wrap.appendChild(ctrls);

  return wrap;
}

/* ---------- 2D Graph Block (E-ink SVG) ---------- */
function compileGraphFn(expr) {
  if (!expr || typeof expr !== 'string') { return null; }
  var cleaned = expr.trim()
    .replace(/^y\s*=\s*/i, '')
    .replace(/^f\s*\(\s*x\s*\)\s*=\s*/i, '')
    .replace(/\^/g, '**');
  /* Only allow safe math identifiers & operators */
  var stripped = cleaned.replace(/\b(?:sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|exp|log|ln|log10|log2|sqrt|abs|min|max|pow|floor|ceil|round|sign|pi|PI|e|E|sigmoid|relu|softplus|gelu|erf|x)\b/g, '');
  if (/[^0-9+\-*/().,\s<>?:=&|!]/.test(stripped)) {
    return null;
  }
  try {
    var fn = new Function(
      'x',
      'var sin=Math.sin,cos=Math.cos,tan=Math.tan,asin=Math.asin,acos=Math.acos,atan=Math.atan,' +
      'sinh=Math.sinh,cosh=Math.cosh,tanh=Math.tanh,exp=Math.exp,log=Math.log,ln=Math.log,' +
      'log10=Math.log10,log2=Math.log2,sqrt=Math.sqrt,abs=Math.abs,min=Math.min,max=Math.max,' +
      'pow=Math.pow,floor=Math.floor,ceil=Math.ceil,round=Math.round,sign=Math.sign,' +
      'pi=Math.PI,PI=Math.PI,e=Math.E,E=Math.E,' +
      'sigmoid=function(v){return 1/(1+Math.exp(-v));},' +
      'relu=function(v){return v>0?v:0;},' +
      'softplus=function(v){return Math.log(1+Math.exp(v));},' +
      'erf=function(v){var s=v<0?-1:1;v=Math.abs(v);var t=1/(1+0.3275911*v);return s*(1-((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*Math.exp(-v*v);},' +
      'gelu=function(v){return 0.5*v*(1+erf(v/Math.SQRT2));};' +
      'return (' + cleaned + ');'
    );
    return function (xVal) {
      try {
        var y = fn(xVal);
        return (typeof y === 'number' && isFinite(y)) ? y : NaN;
      } catch (err) {
        return NaN;
      }
    };
  } catch (err2) {
    return null;
  }
}

function computeNiceTicks(minVal, maxVal, targetCount) {
  var range = maxVal - minVal;
  if (!isFinite(range) || range <= 0) { return [minVal]; }
  var roughStep = range / (targetCount || 5);
  var pow10 = Math.pow(10, Math.floor(Math.log10(roughStep)));
  var frac = roughStep / pow10;
  var niceFrac = frac <= 1.5 ? 1 : (frac <= 3 ? 2 : (frac <= 7 ? 5 : 10));
  var step = niceFrac * pow10;
  var start = Math.ceil(minVal / step) * step;
  var ticks = [];
  for (var v = start; v <= maxVal + step * 1e-6 && ticks.length < 20; v += step) {
    var rounded = Math.abs(v) < step * 1e-6 ? 0 : Number(v.toPrecision(6));
    ticks.push(rounded);
  }
  return ticks;
}

function formatTick(v) {
  if (Math.abs(v) < 1e-9) { return '0'; }
  if (Math.abs(v) >= 1000 || Math.abs(v) < 0.01) { return v.toExponential(1); }
  return String(Number(v.toFixed(3)));
}

function buildGraphBlock(block, idx, tab) {
  var wrap = document.createElement('div');
  wrap.className = 'block block-graph';
  wrap.setAttribute('data-block-id', block.id);
  wrap.setAttribute('tabindex', '0');
  wrap.setAttribute('title', '2D Graph (Backspace to delete, Enter for new line below)');

  var seriesList = Array.isArray(block.series) ? block.series : [];
  var xMin = isFinite(Number(block.xMin)) ? Number(block.xMin) : -5;
  var xMax = isFinite(Number(block.xMax)) ? Number(block.xMax) : 5;
  if (xMax <= xMin) { xMax = xMin + 10; }

  /* Sample function series & collect points for auto y-range */
  var sampled = seriesList.map(function (s, sIdx) {
    var pts = [];
    var kind = s.kind || (s.fn ? 'line' : 'line');
    if (s.fn) {
      var evalFn = compileGraphFn(s.fn);
      if (evalFn) {
        var N = 260;
        for (var i = 0; i <= N; i++) {
          var xv = xMin + (xMax - xMin) * (i / N);
          var yv = evalFn(xv);
          pts.push([xv, yv]);
        }
      }
    } else if (Array.isArray(s.points)) {
      s.points.forEach(function (p) {
        if (Array.isArray(p) && p.length >= 2) {
          var px = Number(p[0]);
          var py = Number(p[1]);
          if (isFinite(px) && isFinite(py)) { pts.push([px, py]); }
        }
      });
    }
    var defaultStyles = [
      { stroke: '#111111', dash: '' },
      { stroke: '#444444', dash: '6,4' },
      { stroke: '#111111', dash: '2,3' },
      { stroke: '#666666', dash: '8,3,2,3' }
    ];
    var preset = defaultStyles[sIdx % defaultStyles.length];
    var dash = preset.dash;
    if (s.style === 'solid') { dash = ''; }
    else if (s.style === 'dashed') { dash = '6,4'; }
    else if (s.style === 'dotted') { dash = '2,3'; }
    return {
      label: s.label || '',
      kind: kind,
      pts: pts,
      stroke: preset.stroke,
      dash: dash
    };
  });

  var yMin = isFinite(Number(block.yMin)) ? Number(block.yMin) : null;
  var yMax = isFinite(Number(block.yMax)) ? Number(block.yMax) : null;
  if (yMin === null || yMax === null) {
    var ys = [];
    sampled.forEach(function (s) {
      s.pts.forEach(function (p) {
        if (isFinite(p[1]) && Math.abs(p[1]) < 1e6) { ys.push(p[1]); }
      });
    });
    if (ys.length > 0) {
      var lo = Math.min.apply(null, ys);
      var hi = Math.max.apply(null, ys);
      var pad = (hi - lo) * 0.12 || 1;
      if (yMin === null) { yMin = lo - pad; }
      if (yMax === null) { yMax = hi + pad; }
    } else {
      if (yMin === null) { yMin = -5; }
      if (yMax === null) { yMax = 5; }
    }
  }
  if (yMax <= yMin) { yMax = yMin + 2; }

  var W = 620;
  var H = 310;
  var padL = 52;
  var padR = 18;
  var padT = 14;
  var padB = 42;
  var plotW = W - padL - padR;
  var plotH = H - padT - padB;

  function mapX(x) { return padL + ((x - xMin) / (xMax - xMin)) * plotW; }
  function mapY(y) { return padT + ((yMax - y) / (yMax - yMin)) * plotH; }

  var clipId = 'clip-' + block.id;
  var svgParts = [];
  svgParts.push('<svg class="graph-svg" viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + escapeHtml(block.title || '2D Graph') + '">');
  svgParts.push('<defs><clipPath id="' + clipId + '"><rect x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '"/></clipPath></defs>');

  /* Plot background */
  svgParts.push('<rect x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + plotH + '" fill="#ffffff" stroke="#cccccc" stroke-width="1"/>');

  /* Grid & ticks */
  var xTicks = computeNiceTicks(xMin, xMax, 6);
  var yTicks = computeNiceTicks(yMin, yMax, 5);
  var showGrid = block.grid !== false;

  xTicks.forEach(function (tx) {
    var sx = mapX(tx);
    if (showGrid) {
      svgParts.push('<line x1="' + sx.toFixed(1) + '" y1="' + padT + '" x2="' + sx.toFixed(1) + '" y2="' + (padT + plotH) + '" stroke="#eaeaea" stroke-width="1"/>');
    }
    svgParts.push('<line x1="' + sx.toFixed(1) + '" y1="' + (padT + plotH) + '" x2="' + sx.toFixed(1) + '" y2="' + (padT + plotH + 4) + '" stroke="#888888" stroke-width="1"/>');
    svgParts.push('<text x="' + sx.toFixed(1) + '" y="' + (padT + plotH + 17) + '" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#555555">' + escapeHtml(formatTick(tx)) + '</text>');
  });

  yTicks.forEach(function (ty) {
    var sy = mapY(ty);
    if (showGrid) {
      svgParts.push('<line x1="' + padL + '" y1="' + sy.toFixed(1) + '" x2="' + (padL + plotW) + '" y2="' + sy.toFixed(1) + '" stroke="#eaeaea" stroke-width="1"/>');
    }
    svgParts.push('<line x1="' + (padL - 4) + '" y1="' + sy.toFixed(1) + '" x2="' + padL + '" y2="' + sy.toFixed(1) + '" stroke="#888888" stroke-width="1"/>');
    svgParts.push('<text x="' + (padL - 8) + '" y="' + (sy + 4).toFixed(1) + '" text-anchor="end" font-family="sans-serif" font-size="11" fill="#555555">' + escapeHtml(formatTick(ty)) + '</text>');
  });

  /* Origin axes x=0 and y=0 */
  if (xMin <= 0 && xMax >= 0) {
    var x0 = mapX(0);
    svgParts.push('<line x1="' + x0.toFixed(1) + '" y1="' + padT + '" x2="' + x0.toFixed(1) + '" y2="' + (padT + plotH) + '" stroke="#777777" stroke-width="1.2"/>');
  }
  if (yMin <= 0 && yMax >= 0) {
    var y0 = mapY(0);
    svgParts.push('<line x1="' + padL + '" y1="' + y0.toFixed(1) + '" x2="' + (padL + plotW) + '" y2="' + y0.toFixed(1) + '" stroke="#777777" stroke-width="1.2"/>');
  }

  /* Series paths & scatter points (clipped to plot area) */
  svgParts.push('<g clip-path="url(#' + clipId + ')">');
  sampled.forEach(function (s) {
    if (s.kind !== 'scatter') {
      var dParts = [];
      var penDown = false;
      var prevY = null;
      var ySpan = yMax - yMin;
      for (var i = 0; i < s.pts.length; i++) {
        var px = s.pts[i][0];
        var py = s.pts[i][1];
        if (!isFinite(py) || Math.abs(py) > Math.max(Math.abs(yMin), Math.abs(yMax), 10) * 20) {
          penDown = false;
          prevY = null;
          continue;
        }
        /* Break path across huge vertical jumps (e.g., asymptotes like 1/x or tan(x)) */
        if (prevY !== null && Math.abs(py - prevY) > ySpan * 2.5) {
          penDown = false;
        }
        var sx = mapX(px).toFixed(2);
        var sy = mapY(py).toFixed(2);
        dParts.push((penDown ? 'L' : 'M') + sx + ',' + sy);
        penDown = true;
        prevY = py;
      }
      if (dParts.length > 0) {
        var dashAttr = s.dash ? (' stroke-dasharray="' + s.dash + '"') : '';
        svgParts.push('<path d="' + dParts.join(' ') + '" fill="none" stroke="' + s.stroke + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"' + dashAttr + '/>');
      }
    }
    if (s.kind === 'scatter' || s.kind === 'line+scatter') {
      s.pts.forEach(function (p) {
        if (!isFinite(p[1])) { return; }
        svgParts.push('<circle cx="' + mapX(p[0]).toFixed(1) + '" cy="' + mapY(p[1]).toFixed(1) + '" r="3.5" fill="' + s.stroke + '" stroke="#ffffff" stroke-width="1"/>');
      });
    }
  });

  /* Annotations */
  if (Array.isArray(block.annotations)) {
    block.annotations.forEach(function (ann) {
      var ax = Number(ann.x);
      var ay = Number(ann.y);
      if (!isFinite(ax) || !isFinite(ay)) { return; }
      var sx = mapX(ax);
      var sy = mapY(ay);
      svgParts.push('<circle cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="3.5" fill="#111111" stroke="#ffffff" stroke-width="1.2"/>');
      if (ann.label) {
        var anchor = sx > padL + plotW * 0.72 ? 'end' : 'start';
        var dx = anchor === 'end' ? -7 : 7;
        svgParts.push('<text x="' + (sx + dx).toFixed(1) + '" y="' + (sy - 6).toFixed(1) + '" text-anchor="' + anchor + '" font-family="sans-serif" font-size="11" font-weight="600" fill="#111111">' + escapeHtml(ann.label) + '</text>');
      }
    });
  }
  svgParts.push('</g>');

  /* Axis labels */
  if (block.xLabel) {
    svgParts.push('<text x="' + (padL + plotW / 2).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#444444">' + escapeHtml(block.xLabel) + '</text>');
  }
  if (block.yLabel) {
    svgParts.push('<text x="15" y="' + (padT + plotH / 2).toFixed(1) + '" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#444444" transform="rotate(-90 15 ' + (padT + plotH / 2).toFixed(1) + ')">' + escapeHtml(block.yLabel) + '</text>');
  }
  svgParts.push('</svg>');

  var card = document.createElement('div');
  card.className = 'graph-card';

  var hasLegend = sampled.some(function (s) { return Boolean(s.label); });
  if (block.title || hasLegend) {
    var hdr = document.createElement('div');
    hdr.className = 'graph-header';
    if (block.title) {
      var titleEl = document.createElement('div');
      titleEl.className = 'graph-title';
      titleEl.textContent = block.title;
      hdr.appendChild(titleEl);
    }
    if (hasLegend) {
      var leg = document.createElement('div');
      leg.className = 'graph-legend';
      sampled.forEach(function (s) {
        if (!s.label) { return; }
        var item = document.createElement('span');
        item.className = 'graph-legend-item';
        var sw = '<svg width="20" height="10" viewBox="0 0 20 10" aria-hidden="true">';
        if (s.kind === 'scatter') {
          sw += '<circle cx="10" cy="5" r="3.5" fill="' + s.stroke + '"/>';
        } else {
          sw += '<line x1="1" y1="5" x2="19" y2="5" stroke="' + s.stroke + '" stroke-width="2.2"' + (s.dash ? ' stroke-dasharray="' + s.dash + '"' : '') + '/>';
        }
        sw += '</svg>';
        item.innerHTML = sw + '<span>' + escapeHtml(s.label) + '</span>';
        leg.appendChild(item);
      });
      hdr.appendChild(leg);
    }
    card.appendChild(hdr);
  }

  var svgWrap = document.createElement('div');
  svgWrap.innerHTML = svgParts.join('');
  card.appendChild(svgWrap);
  wrap.appendChild(card);

  var ctrls = document.createElement('div');
  ctrls.className = 'table-controls';
  var delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'table-ctrl-btn';
  delBtn.textContent = 'delete graph';
  delBtn.addEventListener('click', function () {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var loc = findBlockLoc(curTab, block.id);
    if (!loc) { return; }
    pushUndo(doc, 'Delete graph', false);
    loc.list.splice(loc.index, 1);
    if (loc.list.length === 0) {
      loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    saveState();
    if (typeof inkModeActive !== 'undefined' && inkModeActive) {
      renderEditor();
      if (typeof scheduleInkRedraw === 'function') { scheduleInkRedraw(); }
    } else {
      renderEditor({ blockId: loc.list[Math.max(0, loc.index - 1)].id, caret: 'end' });
    }
  });
  ctrls.appendChild(delBtn);
  wrap.appendChild(ctrls);

  wrap.addEventListener('keydown', function (e) {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var loc = findBlockLoc(curTab, block.id);
    if (!loc) { return; }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (loc.index > 0) { focusBlock(loc.list[loc.index - 1].id, 'end'); }
      else if (loc.parentContainer && loc.parentIndex > 0) { focusBlock(curTab.blocks[loc.parentIndex - 1].id, 'end'); }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (loc.index < loc.list.length - 1) {
        focusBlock(loc.list[loc.index + 1].id, 'start');
      } else {
        var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
        loc.list.push(nb);
        saveState();
        renderEditor({ blockId: nb.id, caret: 0 });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      var nb2 = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
      loc.list.splice(loc.index + 1, 0, nb2);
      saveState();
      renderEditor({ blockId: nb2.id, caret: 0 });
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      pushUndo(doc, 'Delete graph', false);
      loc.list.splice(loc.index, 1);
      if (loc.list.length === 0) {
        loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
      }
      saveState();
      renderEditor({ blockId: loc.list[Math.max(0, loc.index - 1)].id, caret: 'end' });
    }
  });

  return wrap;
}

/* ---------- Inline Custom HTML / Diagram / Widget Block ---------- */
var htmlIframeRegistry = {};

window.addEventListener('message', function (e) {
  var data = e.data;
  if (!data || data.type !== 'ml-notes-html-height' || !data.id) { return; }
  var iframe = htmlIframeRegistry[data.id];
  if (iframe && typeof data.height === 'number' && data.height > 0) {
    iframe.style.height = Math.min(1200, Math.max(40, Math.ceil(data.height) + 4)) + 'px';
  }
});

function buildHtmlBlock(block, idx, tab) {
  var wrap = document.createElement('div');
  wrap.className = 'block block-html';
  wrap.setAttribute('data-block-id', block.id);
  wrap.setAttribute('tabindex', '0');
  wrap.setAttribute('title', 'Custom HTML widget (Backspace to delete, Enter for new line below)');

  var card = document.createElement('div');
  card.className = 'html-card';

  if (block.title) {
    var titleEl = document.createElement('div');
    titleEl.className = 'html-card-title';
    titleEl.textContent = block.title;
    card.appendChild(titleEl);
  }

  var rawHtml = String(block.html || '');
  var hasScript = /<script[\s>]/i.test(rawHtml) || /\son[a-z]+\s*=/i.test(rawHtml);

  if (!hasScript && typeof HTMLElement.prototype.attachShadow === 'function') {
    /* Static HTML/SVG diagram -> Shadow DOM for instant auto-height + CSS isolation + KaTeX */
    var host = document.createElement('div');
    var shadow = host.attachShadow({ mode: 'open' });
    var baseCss =
      ':host { display: block; color: #111; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 15px; line-height: 1.5; }' +
      '* { box-sizing: border-box; }' +
      'svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }' +
      'table { border-collapse: collapse; max-width: 100%; }';
    shadow.innerHTML =
      '<link rel="stylesheet" href="katex/katex.min.css">' +
      '<style>' + baseCss + '</style>' +
      '<div class="html-root">' + rawHtml + '</div>';
    var rootNode = shadow.querySelector('.html-root');
    if (rootNode) { renderMathIn(rootNode); }
    card.appendChild(host);
  } else {
    /* Interactive widget with <script> -> sandboxed auto-resizing iframe (no localStorage access) */
    var frameId = block.id + '-' + Math.random().toString(36).slice(2, 6);
    var iframe = document.createElement('iframe');
    iframe.className = 'html-iframe';
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('scrolling', 'no');
    iframe.setAttribute('title', block.title || 'Interactive widget');
    htmlIframeRegistry[frameId] = iframe;

    var resizeScript =
      '<script>(function(){' +
      'var id=' + JSON.stringify(frameId) + ';' +
      'function send(){var h=Math.max(document.body?document.body.scrollHeight:0,document.documentElement?document.documentElement.scrollHeight:0);parent.postMessage({type:"ml-notes-html-height",id:id,height:h},"*");}' +
      'window.addEventListener("load",send);' +
      'if(typeof ResizeObserver!=="undefined"){new ResizeObserver(send).observe(document.documentElement);}' +
      'setTimeout(send,30);setTimeout(send,200);' +
      '})();<\/script>';

    iframe.srcdoc =
      '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>' +
      'html,body{margin:0;padding:2px;background:#fff;color:#111;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:15px;line-height:1.45;}' +
      '*{box-sizing:border-box;}svg{max-width:100%;height:auto;}' +
      '</style></head><body>' + rawHtml + resizeScript + '</body></html>';
    card.appendChild(iframe);
  }

  wrap.appendChild(card);

  var ctrls = document.createElement('div');
  ctrls.className = 'table-controls';
  var delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'table-ctrl-btn';
  delBtn.textContent = 'delete widget';
  delBtn.addEventListener('click', function () {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var loc = findBlockLoc(curTab, block.id);
    if (!loc) { return; }
    pushUndo(doc, 'Delete HTML widget', false);
    loc.list.splice(loc.index, 1);
    if (loc.list.length === 0) {
      loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    saveState();
    if (typeof inkModeActive !== 'undefined' && inkModeActive) {
      renderEditor();
      if (typeof scheduleInkRedraw === 'function') { scheduleInkRedraw(); }
    } else {
      renderEditor({ blockId: loc.list[Math.max(0, loc.index - 1)].id, caret: 'end' });
    }
  });
  ctrls.appendChild(delBtn);
  wrap.appendChild(ctrls);

  wrap.addEventListener('keydown', function (e) {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var loc = findBlockLoc(curTab, block.id);
    if (!loc) { return; }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (loc.index > 0) { focusBlock(loc.list[loc.index - 1].id, 'end'); }
      else if (loc.parentContainer && loc.parentIndex > 0) { focusBlock(curTab.blocks[loc.parentIndex - 1].id, 'end'); }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (loc.index < loc.list.length - 1) {
        focusBlock(loc.list[loc.index + 1].id, 'start');
      } else {
        var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
        loc.list.push(nb);
        saveState();
        renderEditor({ blockId: nb.id, caret: 0 });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      var nb2 = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
      loc.list.splice(loc.index + 1, 0, nb2);
      saveState();
      renderEditor({ blockId: nb2.id, caret: 0 });
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      pushUndo(doc, 'Delete HTML widget', false);
      loc.list.splice(loc.index, 1);
      if (loc.list.length === 0) {
        loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
      }
      saveState();
      renderEditor({ blockId: loc.list[Math.max(0, loc.index - 1)].id, caret: 'end' });
    }
  });

  return wrap;
}

/* ---------- Inline Interactive Q&A Popup Widget (Exact Popup Look, Docked) ---------- */
function getWebSearchSvg() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"></circle>' +
    '<line x1="3" y1="12" x2="21" y2="12"></line>' +
    '<path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"></path>' +
  '</svg>';
}

function getSearchToggleBtnHtml(isActive, isHidden, extraCls) {
  var cls = 'gemini-search-btn' + (isActive ? ' is-active' : '') + (extraCls ? (' ' + extraCls) : '');
  var label = isActive ? 'Web Search + PDF reading: ON' : 'Web Search + PDF reading: OFF';
  var styleAttr = isHidden ? ' style="display:none;"' : '';
  return '<button type="button" class="' + cls + '" aria-pressed="' + (isActive ? 'true' : 'false') + '" aria-label="' + label + '" title="' + label + '"' + styleAttr + '>' +
    getWebSearchSvg() +
  '</button>';
}

function getBackendBtnHtml(backend, extraCls) {
  var isAgy = backend === 'agy';
  var cls = 'gemini-backend-btn' + (isAgy ? ' is-agy' : '') + (extraCls ? (' ' + extraCls) : '');
  return '<button type="button" class="' + cls + '" aria-label="Switch between Gemini and agy" title="Switch between Gemini and agy">' +
    (isAgy ? 'agy' : 'Gemini') +
  '</button>';
}

function formatPriorTurnsForAgy(turns, count, onlySinceLastAgy) {
  var startIdx = 0;
  if (onlySinceLastAgy) {
    var lastAgy = -1;
    for (var j = count - 1; j >= 0; j--) {
      if (turns[j] && !turns[j].isError && turns[j].backend === 'agy') {
        lastAgy = j;
        break;
      }
    }
    startIdx = lastAgy + 1;
  }
  var lines = [];
  for (var i = startIdx; i < count; i++) {
    var t = turns[i];
    if (t && !t.isError) {
      if (onlySinceLastAgy && t.backend !== 'gemini') { continue; }
      lines.push('User: ' + t.q);
      lines.push((t.backend === 'gemini' ? 'Gemini' : 'Assistant') + ': ' + t.a);
    }
  }
  if (!lines.length) { return ''; }
  var hdr = onlySinceLastAgy
    ? '=== INTERVENING GEMINI TURNS (while user switched backends) ==='
    : '=== PRIOR CONVERSATION ===';
  return '\n\n' + hdr + '\n' + lines.join('\n');
}

function renderQueuedList(container, queue, onCancel) {
  if (!container) { return; }
  if (!Array.isArray(queue) || queue.length === 0) {
    container.innerHTML = '';
    container.style.display = 'none';
    return;
  }
  container.style.display = 'flex';
  container.innerHTML = '';
  queue.forEach(function (item, idx) {
    var row = document.createElement('div');
    row.className = 'gemini-queued-item';
    var tag = document.createElement('span');
    tag.className = 'gemini-queued-tag';
    tag.textContent = queue.length > 1 ? ('Queued ' + (idx + 1)) : 'Queued';
    var txt = document.createElement('span');
    txt.className = 'gemini-queued-text';
    txt.textContent = String(item.q || '').replace(/\s+/g, ' ');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gemini-queued-cancel';
    btn.setAttribute('aria-label', 'Remove queued message');
    btn.textContent = '×';
    btn.addEventListener('click', function () {
      if (onCancel) { onCancel(idx); }
    });
    row.appendChild(tag);
    row.appendChild(txt);
    row.appendChild(btn);
    container.appendChild(row);
  });
}

function getDockInlineSvg() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">' +
    '<path d="M12 4v11"></path><polyline points="7 11 12 16 17 11"></polyline><line x1="5" y1="20" x2="19" y2="20"></line>' +
  '</svg>';
}

function getPopOutSvg() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">' +
    '<path d="M14 4h6v6"></path><line x1="10" y1="14" x2="20" y2="4"></line><path d="M19 14v5H5V5h5"></path>' +
  '</svg>';
}

function popOutQaBlock(block) {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  var loc = findBlockLoc(tab, block.id);
  if (loc) {
    pushUndo(doc, 'Pop out AI widget', false);
    loc.list.splice(loc.index, 1);
    if (loc.list.length === 0) {
      loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    saveState();
    renderEditor();
  }
  geminiChatTurns = clone(block.turns || []);
  geminiPageIdx = Math.max(0, Math.min(Math.max(0, geminiChatTurns.length - 1), Number(block.pageIdx) || 0));
  popupBackend = block.backend === 'agy' ? 'agy' : 'gemini';
  popupWebSearch = block.webSearch !== false;
  popupAgyConvId = block.agyConvId || '';
  geminiIsMinimized = false;
  var ov = document.getElementById('gemini-ask-overlay');
  if (ov) { ov.classList.add('open'); }
  var inp = document.getElementById('gemini-ask-input');
  if (inp) {
    inp.placeholder = '';
  }
  renderGeminiMessages();
  if (inp) { setTimeout(function () { inp.focus(); }, 10); }
}

function dockPopupInline() {
  if (!isGeminiPopupOpen() || geminiChatTurns.length === 0) { return; }
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  pushUndo(doc, 'Dock AI popup inline', false);

  var qaBlk = {
    id: uid('b'),
    type: 'qa',
    turns: clone(geminiChatTurns),
    pageIdx: geminiPageIdx,
    backend: popupBackend === 'agy' ? 'agy' : 'gemini',
    webSearch: Boolean(popupWebSearch),
    agyConvId: popupAgyConvId || '',
    createdAt: Date.now()
  };

  var insertAt = tab.blocks.length;
  if (lastEditorFocus && lastEditorFocus.blockId) {
    var loc = findBlockLoc(tab, lastEditorFocus.blockId);
    if (loc) {
      insertAt = loc.parentContainer ? (loc.parentIndex + 1) : (loc.index + 1);
    }
  }
  tab.blocks.splice(insertAt, 0, qaBlk);
  if (tab.blocks[tab.blocks.length - 1].type !== 'text') {
    tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() + 1 });
  }

  var ov = document.getElementById('gemini-ask-overlay');
  var inp = document.getElementById('gemini-ask-input');
  if (inp) { inp.value = ''; inp.blur(); }
  geminiIsMinimized = false;
  geminiChatTurns = [];
  geminiPageIdx = 0;
  popupBackend = 'gemini';
  popupWebSearch = true;
  popupAgyConvId = '';
  renderGeminiMessages();
  updateGeminiSizeButtons();
  if (ov) { ov.classList.remove('open'); }

  saveState();
  renderEditor();
  var qaInp = document.querySelector('[data-block-id="' + qaBlk.id + '"] .inline-qa-input');
  if (qaInp) { setTimeout(function () { qaInp.focus(); }, 10); }
}

function attachHorizontalSwipePagination(containerEl, onPrev, onNext) {
  if (!containerEl) { return; }
  var swipe = null;

  function canAncestorScrollHorizontally(target, root, dx) {
    var el = (target && target.nodeType === 1) ? target : (target && target.parentElement);
    while (el && el !== root && el !== document.body) {
      if (el.scrollWidth > el.clientWidth + 4) {
        var ov = window.getComputedStyle ? window.getComputedStyle(el).overflowX : '';
        if (ov === 'auto' || ov === 'scroll') {
          if (dx < 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 2) { return true; }
          if (dx > 0 && el.scrollLeft > 2) { return true; }
        }
      }
      el = el.parentElement;
    }
    return false;
  }

  containerEl.addEventListener('touchstart', function (e) {
    if (!e.touches || e.touches.length !== 1) {
      swipe = null;
      return;
    }
    var tgt = e.target;
    if (tgt && tgt.closest && tgt.closest('textarea, input')) {
      swipe = null;
      return;
    }
    var t = e.touches[0];
    swipe = {
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      target: tgt,
      cancelled: false
    };
  }, { passive: true });

  containerEl.addEventListener('touchmove', function (e) {
    if (!swipe) { return; }
    if (!e.touches || e.touches.length !== 1) {
      swipe.cancelled = true;
    }
  }, { passive: true });

  containerEl.addEventListener('touchcancel', function () {
    swipe = null;
  }, { passive: true });

  containerEl.addEventListener('touchend', function (e) {
    if (!swipe || swipe.cancelled) {
      swipe = null;
      return;
    }
    var t = e.changedTouches && e.changedTouches[0];
    if (!t) {
      swipe = null;
      return;
    }
    var dx = t.clientX - swipe.startX;
    var dy = t.clientY - swipe.startY;
    var dt = Date.now() - swipe.startTime;
    var startTarget = swipe.target;
    swipe = null;

    if (dt >= 900) { return; }
    if (Math.abs(dx) < 45 || Math.abs(dx) <= Math.abs(dy) * 1.35) { return; }
    if (canAncestorScrollHorizontally(startTarget, containerEl, dx)) { return; }

    if (dx < 0 && typeof onNext === 'function') {
      onNext();
    } else if (dx > 0 && typeof onPrev === 'function') {
      onPrev();
    }
  }, { passive: true });
}
window.attachHorizontalSwipePagination = attachHorizontalSwipePagination;

function buildQaBlock(block, idx, tab) {
  if (!Array.isArray(block.turns) || block.turns.length === 0) {
    block.turns = [{ q: '', a: '', sources: [] }];
  }
  if (typeof block.pageIdx !== 'number' || block.pageIdx < 0 || block.pageIdx >= block.turns.length) {
    block.pageIdx = block.turns.length - 1;
  }
  if (typeof block.webSearch !== 'boolean') {
    block.webSearch = true;
  }
  var isBusy = false;

  var wrap = document.createElement('div');
  wrap.className = 'block block-qa';
  wrap.setAttribute('data-block-id', block.id);
  if (typeof block.topGap === 'number' && block.topGap > 0) {
    wrap.style.marginTop = Math.round(block.topGap) + 'px';
  }

  var box = document.createElement('div');
  box.className = 'inline-qa-box';

  var nav = document.createElement('div');
  nav.className = 'gemini-ask-nav';
  nav.innerHTML =
    '<div class="gemini-ask-paginator">' +
      '<button type="button" class="qa-prev" aria-label="Previous question">&#x2039;</button>' +
      '<span class="gemini-page-count qa-count">1 / 1</span>' +
      '<button type="button" class="qa-next" aria-label="Next question">&#x203A;</button>' +
    '</div>' +
    '<div class="gemini-window-actions">' +
      getSearchToggleBtnHtml(Boolean(block.webSearch), block.backend === 'agy', 'qa-search') +
      getBackendBtnHtml(block.backend, 'qa-backend') +
      '<button type="button" class="gemini-dock-btn qa-popout" aria-label="Switch to floating popup" title="Switch to floating popup">' + getPopOutSvg() + '</button>' +
      '<button type="button" class="gemini-close-btn qa-close" aria-label="Close and remove" title="Close and remove">&times;</button>' +
    '</div>';

  var msgBox = document.createElement('div');
  msgBox.className = 'gemini-ask-messages has-turns';

  var queueBox = document.createElement('div');
  queueBox.className = 'gemini-queued-list';
  queueBox.style.display = 'none';
  var queuedPrompts = [];

  var form = document.createElement('form');
  form.className = 'gemini-ask-form';

  var inp = document.createElement('textarea');
  inp.rows = 1;
  inp.className = 'inline-qa-input';
  inp.autocomplete = 'off';
  inp.placeholder = '';
  function resizeQaInput() {
    inp.style.height = 'auto';
    inp.style.height = Math.min(120, Math.max(38, inp.scrollHeight)) + 'px';
  }
  inp.addEventListener('input', resizeQaInput);

  var sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'inline-qa-send';
  sendBtn.setAttribute('aria-label', 'Send');
  sendBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">' +
      '<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline>' +
    '</svg>';

  form.appendChild(inp);
  form.appendChild(sendBtn);

  box.appendChild(nav);
  box.appendChild(msgBox);
  box.appendChild(queueBox);
  box.appendChild(form);
  wrap.appendChild(box);

  function renderQaQueue() {
    renderQueuedList(queueBox, queuedPrompts, function (qIdx) {
      queuedPrompts.splice(qIdx, 1);
      renderQaQueue();
      inp.focus();
    });
  }

  function removeThisQaBlock() {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var loc = findBlockLoc(curTab, block.id);
    if (!loc) { return; }
    pushUndo(doc, 'Remove AI widget', false);
    loc.list.splice(loc.index, 1);
    if (loc.list.length === 0) {
      loc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    saveState();
    if (typeof inkModeActive !== 'undefined' && inkModeActive) {
      renderEditor();
      if (typeof scheduleInkRedraw === 'function') { scheduleInkRedraw(); }
    } else {
      renderEditor({ blockId: loc.list[Math.max(0, loc.index - 1)].id, caret: 'end' });
    }
  }

  function renderQaTurn() {
    var qaLayoutSnap = (wrap.isConnected && typeof snapshotInkBlockLayout === 'function')
      ? snapshotInkBlockLayout(tab)
      : null;

    var turns = block.turns;
    if (block.pageIdx < 0) { block.pageIdx = 0; }
    if (block.pageIdx >= turns.length) { block.pageIdx = turns.length - 1; }
    var turn = turns[block.pageIdx];

    if (turns.length > 1) {
      nav.style.display = 'flex';
      var pBtn = nav.querySelector('.qa-prev');
      var nBtn = nav.querySelector('.qa-next');
      var cnt = nav.querySelector('.qa-count');
      if (pBtn) { pBtn.disabled = block.pageIdx === 0; }
      if (nBtn) { nBtn.disabled = block.pageIdx === turns.length - 1; }
      if (cnt) { cnt.textContent = (block.pageIdx + 1) + ' / ' + turns.length; }
    } else {
      nav.style.display = 'none';
    }

    var qHtml = '<p>' + escapeHtml(turn.q || '').replace(/\n/g, '<br>') + '</p>';
    var aHtml = formatGeminiHtml(turn.a || '');
    var sourcesHtml = '';
    if (Array.isArray(turn.sources) && turn.sources.length > 0) {
      sourcesHtml = '<div class="gemini-sources"><span>Sources:</span>' +
        turn.sources.map(function (s) {
          return '<a href="' + escapeHtml(s.uri) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(s.title) + '</a>';
        }).join('') +
      '</div>';
    }
    var inlineActionsHtml = turns.length === 1
      ? '<div class="gemini-window-actions gemini-inline-close">' +
          getSearchToggleBtnHtml(Boolean(block.webSearch), block.backend === 'agy', 'qa-search') +
          getBackendBtnHtml(block.backend, 'qa-backend') +
          '<button type="button" class="gemini-dock-btn qa-popout" aria-label="Switch to floating popup" title="Switch to floating popup">' + getPopOutSvg() + '</button>' +
          '<button type="button" class="gemini-close-btn qa-close" aria-label="Close and remove" title="Close and remove">&times;</button>' +
        '</div>'
      : '';

    var navBackendBtn = nav.querySelector('.qa-backend');
    if (navBackendBtn) {
      navBackendBtn.textContent = block.backend === 'agy' ? 'agy' : 'Gemini';
      navBackendBtn.classList.toggle('is-agy', block.backend === 'agy');
    }
    var navSearchBtn = nav.querySelector('.qa-search');
    if (navSearchBtn) {
      var sOn = Boolean(block.webSearch);
      var sLabel = sOn ? 'Web Search + PDF reading: ON' : 'Web Search + PDF reading: OFF';
      navSearchBtn.classList.toggle('is-active', sOn);
      navSearchBtn.style.display = block.backend === 'agy' ? 'none' : '';
      navSearchBtn.setAttribute('aria-pressed', sOn ? 'true' : 'false');
      navSearchBtn.setAttribute('aria-label', sLabel);
      navSearchBtn.setAttribute('title', sLabel);
    }
    inp.placeholder = '';

    msgBox.innerHTML =
      '<div class="gemini-msg gemini-msg-user' + (turns.length === 1 ? ' has-inline-close' : '') + '">' +
        '<div class="gemini-msg-body">' + qHtml + '</div>' +
        inlineActionsHtml +
      '</div>' +
      '<div class="gemini-msg gemini-msg-model">' +
        '<div class="gemini-msg-body">' + aHtml + sourcesHtml + '</div>' +
      '</div>';
    renderMathIn(msgBox);
    msgBox.scrollTop = 0;

    if (qaLayoutSnap && typeof reconcileInkAfterLayoutChange === 'function') {
      reconcileInkAfterLayoutChange(tab, qaLayoutSnap);
    }
  }

  renderQaTurn();

  box.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('.qa-search')) {
      e.preventDefault();
      block.webSearch = !block.webSearch;
      saveState();
      renderQaTurn();
      if (!(typeof inkModeActive !== 'undefined' && inkModeActive)) { inp.focus(); }
      return;
    }
    if (e.target.closest && e.target.closest('.qa-backend')) {
      e.preventDefault();
      block.backend = block.backend === 'agy' ? 'gemini' : 'agy';
      saveState();
      renderQaTurn();
      if (!(typeof inkModeActive !== 'undefined' && inkModeActive)) { inp.focus(); }
      return;
    }
    if (e.target.closest && e.target.closest('.qa-popout')) {
      e.preventDefault();
      popOutQaBlock(block);
      return;
    }
    if (e.target.closest && e.target.closest('.qa-close')) {
      e.preventDefault();
      removeThisQaBlock();
      return;
    }
    if (e.target.closest && e.target.closest('.qa-prev')) {
      if (block.pageIdx > 0) { block.pageIdx--; saveState(); renderQaTurn(); }
      return;
    }
    if (e.target.closest && e.target.closest('.qa-next')) {
      if (block.pageIdx < block.turns.length - 1) { block.pageIdx++; saveState(); renderQaTurn(); }
    }
  });

  attachHorizontalSwipePagination(wrap, function () {
    if (block.pageIdx > 0) { block.pageIdx--; saveState(); renderQaTurn(); }
  }, function () {
    if (block.pageIdx < block.turns.length - 1) { block.pageIdx++; saveState(); renderQaTurn(); }
  });

  inp.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      return;
    }
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var loc = findBlockLoc(curTab, block.id);
    if (!loc) { return; }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      removeThisQaBlock();
    } else if (e.key === 'ArrowUp' && !inp.value && loc.index > 0) {
      e.preventDefault();
      focusBlock(loc.list[loc.index - 1].id, 'end');
    } else if (e.key === 'ArrowDown' && !inp.value) {
      e.preventDefault();
      if (loc.index < loc.list.length - 1) {
        focusBlock(loc.list[loc.index + 1].id, 'start');
      } else {
        var nb2 = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
        loc.list.push(nb2);
        saveState();
        renderEditor({ blockId: nb2.id, caret: 0 });
      }
    }
  });

  function submitQaPrompt(overrideItem) {
    var q = overrideItem ? String(overrideItem.q || '').trim() : inp.value.trim();
    if (!q) { return; }
    var useAgy = overrideItem ? (overrideItem.backend === 'agy') : (block.backend === 'agy');
    var useSearch = overrideItem ? Boolean(overrideItem.webSearch) : Boolean(block.webSearch);
    var fromInk = Boolean(overrideItem && overrideItem.fromInk);
    if (isBusy) {
      if (!overrideItem || fromInk) {
        queuedPrompts.push({ q: q, backend: useAgy ? 'agy' : 'gemini', webSearch: useSearch });
        if (!overrideItem) {
          inp.value = '';
          resizeQaInput();
        }
        renderQaQueue();
        if (!(typeof inkModeActive !== 'undefined' && inkModeActive)) {
          inp.focus();
        }
      }
      return;
    }
    var apiKey = '';
    if (!useAgy) {
      apiKey = getGeminiApiKey();
      if (!apiKey) {
        var entered = window.prompt('Paste your Gemini API key (saved ONLY to localStorage):', '');
        if (!entered || !entered.trim()) { return; }
        apiKey = entered.trim();
        setGeminiApiKey(apiKey);
      }
    }
    if (!overrideItem) {
      inp.value = '';
      resizeQaInput();
    }
    var pendingIdx = block.turns.push({ q: q, a: useAgy ? 'Thinking (agy)...' : (useSearch ? 'Searching...' : 'Thinking...'), sources: [] }) - 1;
    block.pageIdx = pendingIdx;
    isBusy = true;
    renderQaTurn();

    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    runQaFollowup({
      doc: doc,
      tab: curTab,
      turns: block.turns,
      pendingIdx: pendingIdx,
      q: q,
      useAgy: useAgy,
      webSearch: useSearch,
      apiKey: apiKey,
      agyConvId: block.agyConvId || '',
      onConvId: function (cid) { block.agyConvId = cid; },
      onToolUpdate: function () { renderQaTurn(); }
    }).then(function () {
      saveState();
      isBusy = false;
      renderQaTurn();
      if (queuedPrompts.length > 0 && findBlockLoc(getActiveTab(), block.id)) {
        var nextItem = queuedPrompts.shift();
        renderQaQueue();
        submitQaPrompt(nextItem);
      } else if (!(typeof inkModeActive !== 'undefined' && inkModeActive)) {
        inp.focus();
      }
    });
  }

  wrap._submitQaFollowup = function (qText) {
    var qClean = String(qText || '').trim();
    if (!qClean) { return; }
    submitQaPrompt({ q: qClean, backend: block.backend, webSearch: Boolean(block.webSearch), fromInk: true });
  };

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    submitQaPrompt(null);
  });

  return wrap;
}

function buildTextBlock(block, idx, tab) {
  var wrap = document.createElement('div');
  var info = classifyTextBlock(block.text);
  wrap.className = 'block block-text block-' + info.kind + (block.pendingAi ? ' is-pending' : '');
  wrap.setAttribute('data-block-id', block.id);

  if (block.pendingAi) {
    wrap.setAttribute('tabindex', '0');
    var txtSpan = document.createElement('span');
    txtSpan.textContent = block.text;

    var rightWrap = document.createElement('span');
    rightWrap.className = 'pending-right';

    var badge = document.createElement('span');
    badge.className = 'pending-badge';
    badge.textContent = block.pendingStatus || (block.pendingBackend === 'agy' ? 'agy...' : 'Gemini...');

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'pending-cancel-btn';
    cancelBtn.title = 'Cancel and remove';
    cancelBtn.setAttribute('aria-label', 'Cancel and remove');
    cancelBtn.innerHTML = '&times;';

    function cancelPendingBlock() {
      if (block.pendingAi) { cancelledAiReqs[block.pendingAi] = true; }
      delete block.pendingAi;
      delete block.pendingBackend;
      delete block.pendingStatus;
      saveState();
      renderEditor({ blockId: block.id, caret: 'end' });
    }

    cancelBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      cancelPendingBlock();
    });

    wrap.addEventListener('keydown', function (e) {
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        cancelPendingBlock();
      }
    });

    rightWrap.appendChild(badge);
    rightWrap.appendChild(cancelBtn);
    wrap.appendChild(txtSpan);
    wrap.appendChild(rightWrap);
    return wrap;
  }

  if (focusedBlockId === block.id) {
    var ta = document.createElement('textarea');
    ta.className = 'block-input';
    ta.rows = 1;
    ta.value = block.text || '';
    ta.setAttribute('spellcheck', 'true');
    ta.placeholder = (tab.blocks.length === 1 && idx === 0)
      ? 'Start typing... end any line with ; to trigger Gemini'
      : '';

    ta.addEventListener('input', function () {
      block.text = ta.value;
      /* Live heading class update */
      var nextInfo = classifyTextBlock(block.text);
      wrap.className = 'block block-text block-' + nextInfo.kind;
      autoResizeTextarea(ta);
      saveState();

      /* Semicolon (Gemini) or Colon (local agy) trigger at end of non-empty line */
      var trigBackend = detectLineTrigger(ta);
      if (trigBackend) {
        var promptText = block.text.slice(0, -1).trim();
        if (promptText) {
          triggerAiFromBlock(block, promptText, trigBackend);
        }
      }
    });

    ta.addEventListener('keydown', function (e) {
      handleTextBlockKeydown(e, block, ta);
    });

    ta.addEventListener('blur', function () {
      if (focusedBlockId === block.id) {
        focusedBlockId = null;
        /* Re-render just this block into view mode */
        var doc = getActiveDoc();
        var curTab = getActiveTab(doc);
        var loc = findBlockLoc(curTab, block.id);
        if (loc && wrap.parentNode) {
          var viewEl = buildTextBlock(block, loc.index, { blocks: loc.list });
          wrap.parentNode.replaceChild(viewEl, wrap);
        }
      }
    });

    wrap.appendChild(ta);
    setTimeout(function () { autoResizeTextarea(ta); }, 0);
  } else {
    var view = document.createElement('div');
    view.className = 'block-view' + (!block.text ? ' is-empty' : '');
    if (!block.text && idx === tab.blocks.length - 1) {
      view.setAttribute('data-placeholder', tab.blocks.length === 1
        ? 'Start typing... end any line with ; to trigger Gemini'
        : '');
    }

    if (info.kind === 'hr') {
      view.innerHTML = '<hr>';
    } else if (info.kind === 'ol') {
      view.innerHTML = '<span class="list-marker">' + info.num + '.</span><span class="list-content">' + renderInlineMarkdown(info.body) + '</span>';
      renderMathIn(view);
    } else if (info.kind === 'ul') {
      view.innerHTML = '<span class="list-marker">&bull;</span><span class="list-content">' + renderInlineMarkdown(info.body) + '</span>';
      renderMathIn(view);
    } else {
      view.innerHTML = renderInlineMarkdown(info.body);
      renderMathIn(view);
    }

    view.addEventListener('mousedown', function (e) {
      e.preventDefault();
      focusBlock(block.id, 'end');
    });
    wrap.appendChild(view);
  }

  return wrap;
}

function buildMathBlock(block, idx, tab) {
  var wrap = document.createElement('div');
  wrap.className = 'block block-math';
  wrap.setAttribute('data-block-id', block.id);
  wrap.setAttribute('tabindex', '0');
  wrap.setAttribute('title', 'Rendered LaTeX (Backspace to delete, Enter for new line below)');

  if (typeof window.katex !== 'undefined') {
    try {
      window.katex.render(block.tex || '', wrap, { displayMode: true, throwOnError: false });
    } catch (e) {
      wrap.textContent = '$$' + (block.tex || '') + '$$';
    }
  } else {
    wrap.textContent = '$$' + (block.tex || '') + '$$';
  }

  wrap.addEventListener('keydown', function (e) {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var curIdx = curTab.blocks.findIndex(function (b) { return b.id === block.id; });
    if (curIdx === -1) { return; }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (curIdx > 0) { focusBlock(curTab.blocks[curIdx - 1].id, 'end'); }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (curIdx < curTab.blocks.length - 1) {
        focusBlock(curTab.blocks[curIdx + 1].id, 'start');
      } else {
        var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
        curTab.blocks.push(nb);
        saveState();
        renderEditor({ blockId: nb.id, caret: 0 });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      var nb2 = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
      curTab.blocks.splice(curIdx + 1, 0, nb2);
      saveState();
      renderEditor({ blockId: nb2.id, caret: 0 });
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      pushUndo(doc, 'Delete LaTeX block', false);
      curTab.blocks.splice(curIdx, 1);
      if (curTab.blocks.length === 0) {
        curTab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
      }
      var targetIdx = Math.max(0, curIdx - 1);
      saveState();
      renderEditor({ blockId: curTab.blocks[targetIdx].id, caret: 'end' });
    }
  });

  return wrap;
}

function buildCodeBlock(block, idx, tab) {
  var wrap = document.createElement('div');
  wrap.className = 'block block-code';
  wrap.setAttribute('data-block-id', block.id);

  if (block.lang) {
    var langEl = document.createElement('div');
    langEl.className = 'block-code-lang';
    langEl.textContent = block.lang;
    wrap.appendChild(langEl);
  }

  var ta = document.createElement('textarea');
  ta.value = block.code || '';
  ta.rows = Math.max(1, (block.code || '').split('\n').length);
  ta.setAttribute('spellcheck', 'false');

  ta.addEventListener('input', function () {
    block.code = ta.value;
    autoResizeTextarea(ta);
    saveState();
  });

  ta.addEventListener('keydown', function (e) {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var curIdx = curTab.blocks.findIndex(function (b) { return b.id === block.id; });
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
      curTab.blocks.splice(curIdx + 1, 0, nb);
      saveState();
      renderEditor({ blockId: nb.id, caret: 0 });
    } else if (e.key === 'ArrowUp' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
      if (curIdx > 0) {
        e.preventDefault();
        focusBlock(curTab.blocks[curIdx - 1].id, 'end');
      }
    } else if (e.key === 'ArrowDown' && ta.selectionStart === ta.value.length) {
      e.preventDefault();
      if (curIdx < curTab.blocks.length - 1) {
        focusBlock(curTab.blocks[curIdx + 1].id, 'start');
      } else {
        var nb2 = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
        curTab.blocks.push(nb2);
        saveState();
        renderEditor({ blockId: nb2.id, caret: 0 });
      }
    } else if (e.key === 'Backspace' && !ta.value) {
      e.preventDefault();
      pushUndo(doc, 'Delete code block', false);
      curTab.blocks.splice(curIdx, 1);
      if (curTab.blocks.length === 0) {
        curTab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
      }
      saveState();
      renderEditor({ blockId: curTab.blocks[Math.max(0, curIdx - 1)].id, caret: 'end' });
    }
  });

  wrap.appendChild(ta);
  setTimeout(function () { autoResizeTextarea(ta); }, 0);
  return wrap;
}

function buildTableBlock(block, idx, tab) {
  if (!Array.isArray(block.headers) || block.headers.length === 0) {
    block.headers = ['Column 1', 'Column 2'];
  }
  if (!Array.isArray(block.rows)) {
    block.rows = [['', '']];
  }
  var colCount = block.headers.length;
  block.rows.forEach(function (r) {
    while (r.length < colCount) { r.push(''); }
  });

  var wrap = document.createElement('div');
  wrap.className = 'block block-table';
  wrap.setAttribute('data-block-id', block.id);

  var table = document.createElement('table');
  table.className = 'note-table';

  var thead = document.createElement('thead');
  var hr = document.createElement('tr');
  block.headers.forEach(function (hText, cIdx) {
    var th = createEditableCell('th', hText, -1, cIdx, block);
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  table.appendChild(thead);

  var tbody = document.createElement('tbody');
  block.rows.forEach(function (rowArr, rIdx) {
    var tr = document.createElement('tr');
    for (var cIdx = 0; cIdx < colCount; cIdx++) {
      var td = createEditableCell('td', rowArr[cIdx] || '', rIdx, cIdx, block);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);

  var ctrls = document.createElement('div');
  ctrls.className = 'table-controls';

  var addRowBtn = document.createElement('button');
  addRowBtn.type = 'button';
  addRowBtn.className = 'table-ctrl-btn';
  addRowBtn.textContent = '+ row';
  addRowBtn.addEventListener('click', function () {
    pushUndo(getActiveDoc(), 'Add table row', false);
    block.rows.push(new Array(block.headers.length).fill(''));
    saveState();
    renderEditor();
    focusTableCell(block.id, block.rows.length - 1, 0);
  });

  var addColBtn = document.createElement('button');
  addColBtn.type = 'button';
  addColBtn.className = 'table-ctrl-btn';
  addColBtn.textContent = '+ col';
  addColBtn.addEventListener('click', function () {
    pushUndo(getActiveDoc(), 'Add table column', false);
    block.headers.push('Col ' + (block.headers.length + 1));
    block.rows.forEach(function (r) { r.push(''); });
    saveState();
    renderEditor();
    focusTableCell(block.id, -1, block.headers.length - 1);
  });

  var delRowBtn = document.createElement('button');
  delRowBtn.type = 'button';
  delRowBtn.className = 'table-ctrl-btn';
  delRowBtn.textContent = '- row';
  delRowBtn.addEventListener('click', function () {
    if (block.rows.length <= 1) { return; }
    pushUndo(getActiveDoc(), 'Remove table row', false);
    block.rows.pop();
    saveState();
    renderEditor();
  });

  var delColBtn = document.createElement('button');
  delColBtn.type = 'button';
  delColBtn.className = 'table-ctrl-btn';
  delColBtn.textContent = '- col';
  delColBtn.addEventListener('click', function () {
    if (block.headers.length <= 1) { return; }
    pushUndo(getActiveDoc(), 'Remove table column', false);
    block.headers.pop();
    block.rows.forEach(function (r) { r.pop(); });
    saveState();
    renderEditor();
  });

  var delTblBtn = document.createElement('button');
  delTblBtn.type = 'button';
  delTblBtn.className = 'table-ctrl-btn';
  delTblBtn.textContent = 'delete table';
  delTblBtn.addEventListener('click', function () {
    var doc = getActiveDoc();
    var curTab = getActiveTab(doc);
    var curIdx = curTab.blocks.findIndex(function (b) { return b.id === block.id; });
    if (curIdx === -1) { return; }
    pushUndo(doc, 'Delete table', false);
    curTab.blocks.splice(curIdx, 1);
    if (curTab.blocks.length === 0) {
      curTab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }
    saveState();
    renderEditor({ blockId: curTab.blocks[Math.max(0, curIdx - 1)].id, caret: 'end' });
  });

  ctrls.appendChild(addRowBtn);
  ctrls.appendChild(addColBtn);
  ctrls.appendChild(delRowBtn);
  ctrls.appendChild(delColBtn);
  ctrls.appendChild(delTblBtn);
  wrap.appendChild(ctrls);

  return wrap;
}

function createEditableCell(tag, rawValue, rIdx, cIdx, block) {
  var cell = document.createElement(tag);
  cell.contentEditable = 'true';
  cell.setAttribute('data-r', String(rIdx));
  cell.setAttribute('data-c', String(cIdx));

  function renderCellView() {
    var val = rIdx === -1 ? (block.headers[cIdx] || '') : ((block.rows[rIdx] && block.rows[rIdx][cIdx]) || '');
    cell.innerHTML = renderInlineMarkdown(val);
    renderMathIn(cell);
  }

  renderCellView();

  cell.addEventListener('focus', function () {
    focusedBlockId = null;
    var val = rIdx === -1 ? (block.headers[cIdx] || '') : ((block.rows[rIdx] && block.rows[rIdx][cIdx]) || '');
    cell.textContent = val;
  });

  cell.addEventListener('input', function () {
    var val = cell.textContent || '';
    if (rIdx === -1) {
      block.headers[cIdx] = val;
    } else if (block.rows[rIdx]) {
      block.rows[rIdx][cIdx] = val;
    }
    saveState();
  });

  cell.addEventListener('blur', function () {
    renderCellView();
  });

  cell.addEventListener('keydown', function (e) {
    var cols = block.headers.length;
    var rows = block.rows.length;

    if (e.key === 'Tab') {
      e.preventDefault();
      var nextC = cIdx + (e.shiftKey ? -1 : 1);
      var nextR = rIdx;
      if (nextC >= cols) {
        nextC = 0;
        nextR++;
      } else if (nextC < 0) {
        nextC = cols - 1;
        nextR--;
      }
      if (nextR >= rows) {
        block.rows.push(new Array(cols).fill(''));
        saveState();
        renderEditor();
        focusTableCell(block.id, rows, 0);
      } else if (nextR >= -1) {
        focusTableCell(block.id, nextR, nextC);
      }
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      var doc = getActiveDoc();
      var curTab = getActiveTab(doc);
      var curIdx = curTab.blocks.findIndex(function (b) { return b.id === block.id; });
      var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
      curTab.blocks.splice(curIdx + 1, 0, nb);
      saveState();
      renderEditor({ blockId: nb.id, caret: 0 });
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (rIdx + 1 < rows) {
        focusTableCell(block.id, rIdx + 1, cIdx);
      } else {
        block.rows.push(new Array(cols).fill(''));
        saveState();
        renderEditor();
        focusTableCell(block.id, rows, cIdx);
      }
    } else if (e.key === 'ArrowUp' && rIdx === -1) {
      var doc2 = getActiveDoc();
      var curTab2 = getActiveTab(doc2);
      var curIdx2 = curTab2.blocks.findIndex(function (b) { return b.id === block.id; });
      if (curIdx2 > 0) {
        e.preventDefault();
        focusBlock(curTab2.blocks[curIdx2 - 1].id, 'end');
      }
    } else if (e.key === 'ArrowDown' && rIdx === rows - 1) {
      var doc3 = getActiveDoc();
      var curTab3 = getActiveTab(doc3);
      var curIdx3 = curTab3.blocks.findIndex(function (b) { return b.id === block.id; });
      e.preventDefault();
      if (curIdx3 < curTab3.blocks.length - 1) {
        focusBlock(curTab3.blocks[curIdx3 + 1].id, 'start');
      } else {
        var nb3 = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
        curTab3.blocks.push(nb3);
        saveState();
        renderEditor({ blockId: nb3.id, caret: 0 });
      }
    }
  });

  return cell;
}

function focusTableCell(blockId, rIdx, cIdx) {
  var el = document.querySelector('[data-block-id="' + blockId + '"] [data-r="' + rIdx + '"][data-c="' + cIdx + '"]');
  if (el) {
    el.focus();
    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) {}
  }
}

/* ---------- Focus Management ---------- */
function focusBlock(blockId, caret) {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  var loc = findBlockLoc(tab, blockId);
  if (!loc) { return; }
  var block = loc.block;
  var list = loc.list;
  var idx = loc.index;

  if (block.type === 'text' && !block.pendingAi) {
    var prevId = focusedBlockId;
    focusedBlockId = block.id;

    /* Swap previous focused block back to view mode if different */
    if (prevId && prevId !== block.id) {
      var prevWrap = document.querySelector('[data-block-id="' + prevId + '"]');
      var prevLoc = findBlockLoc(tab, prevId);
      if (prevWrap && prevWrap.parentNode && prevLoc) {
        prevWrap.parentNode.replaceChild(buildTextBlock(prevLoc.block, prevLoc.index, { blocks: prevLoc.list }), prevWrap);
      }
    }

    var wrap = document.querySelector('[data-block-id="' + block.id + '"]');
    if (!wrap) { return; }
    var ta = wrap.querySelector('.block-input');
    if (!ta) {
      var editWrap = buildTextBlock(block, idx, { blocks: list });
      wrap.parentNode.replaceChild(editWrap, wrap);
      ta = editWrap.querySelector('.block-input');
    }
    if (ta) {
      ta.focus();
      autoResizeTextarea(ta);
      var pos = ta.value.length;
      if (caret === 'start' || caret === 0) { pos = 0; }
      else if (typeof caret === 'number') { pos = Math.max(0, Math.min(ta.value.length, caret)); }
      try { ta.setSelectionRange(pos, pos); } catch (e) {}
    }
  } else if (block.type === 'math' || block.type === 'graph' || block.type === 'html') {
    focusedBlockId = null;
    var focusEl = document.querySelector('[data-block-id="' + block.id + '"]');
    if (focusEl) { focusEl.focus(); }
  } else if (block.type === 'qa') {
    focusedBlockId = null;
    var qaInp = document.querySelector('[data-block-id="' + block.id + '"] .inline-qa-input');
    if (qaInp) { qaInp.focus(); }
  } else if (block.type === 'code') {
    focusedBlockId = null;
    var codeTa = document.querySelector('[data-block-id="' + block.id + '"] textarea');
    if (codeTa) {
      codeTa.focus();
      var cPos = caret === 'start' ? 0 : codeTa.value.length;
      try { codeTa.setSelectionRange(cPos, cPos); } catch (e) {}
    }
  } else if (block.type === 'table') {
    focusedBlockId = null;
    if (caret === 'end') {
      focusTableCell(block.id, Math.max(-1, block.rows.length - 1), Math.max(0, block.headers.length - 1));
    } else {
      focusTableCell(block.id, -1, 0);
    }
  } else if (block.type === 'tabs' && Array.isArray(block.tabs) && block.tabs.length > 0) {
    var sub = block.tabs[Math.max(0, Math.min(block.tabs.length - 1, Number(block.activeIndex) || 0))];
    if (sub && sub.blocks && sub.blocks.length > 0) {
      var targetChild = caret === 'end' ? sub.blocks[sub.blocks.length - 1] : sub.blocks[0];
      focusBlock(targetChild.id, caret);
    }
  } else if (block.type === 'details' && Array.isArray(block.blocks) && block.blocks.length > 0) {
    if (block.open === false) {
      var detSummary = document.querySelector('[data-block-id="' + block.id + '"] > details > summary');
      if (detSummary) { detSummary.focus(); }
    } else {
      var targetDetChild = caret === 'end' ? block.blocks[block.blocks.length - 1] : block.blocks[0];
      focusBlock(targetDetChild.id, caret);
    }
  }
}

/* ---------- Keyboard Handling in Text Blocks ---------- */
function handleTextBlockKeydown(e, block, ta) {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  var loc = findBlockLoc(tab, block.id);
  if (!loc) { return; }
  var list = loc.list;
  var idx = loc.index;

  /* Ctrl+ArrowLeft / Ctrl+ArrowRight inside an inline tab widget switches its tabs */
  if (loc.parentTabs && (e.ctrlKey || e.metaKey) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    var pTabs = loc.parentTabs;
    var count = pTabs.tabs.length;
    if (count > 1) {
      var curA = Number(pTabs.activeIndex) || 0;
      pTabs.activeIndex = e.key === 'ArrowRight' ? (curA + 1) % count : (curA - 1 + count) % count;
      var nextSub = pTabs.tabs[pTabs.activeIndex];
      var nextId = nextSub && nextSub.blocks && nextSub.blocks[0] ? nextSub.blocks[0].id : null;
      saveState();
      renderEditor(nextId ? { blockId: nextId, caret: 'end' } : null);
    }
    return;
  }

  /* Ctrl+Enter inside an inline tab or details widget exits to a new line right below the widget */
  if (loc.parentContainer && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    var nbExit = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
    tab.blocks.splice(loc.parentIndex + 1, 0, nbExit);
    saveState();
    renderEditor({ blockId: nbExit.id, caret: 0 });
    return;
  }

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    var val = ta.value;
    var start = ta.selectionStart;
    var end = ta.selectionEnd;
    var before = val.slice(0, start);
    var after = val.slice(end);

    /* Check ordered list continuation */
    var olMatch = before.match(/^(\d+)\.\s(.*)$/);
    if (olMatch) {
      if (!olMatch[2].trim() && !after.trim()) {
        /* Empty list item -> exit list */
        block.text = '';
        renumberOrderedLists(list);
        saveState();
        renderEditor({ blockId: block.id, caret: 0 });
        return;
      }
      var nextNum = parseInt(olMatch[1], 10) + 1;
      block.text = before;
      var newOlBlock = { id: uid('b'), type: 'text', text: nextNum + '. ' + after, createdAt: Date.now() };
      list.splice(idx + 1, 0, newOlBlock);
      renumberOrderedLists(list);
      saveState();
      renderEditor({ blockId: newOlBlock.id, caret: (String(nextNum).length + 2) });
      return;
    }

    /* Check unordered list continuation */
    var ulMatch = before.match(/^([-*])\s(.*)$/);
    if (ulMatch) {
      if (!ulMatch[2].trim() && !after.trim()) {
        block.text = '';
        saveState();
        renderEditor({ blockId: block.id, caret: 0 });
        return;
      }
      block.text = before;
      var newUlBlock = { id: uid('b'), type: 'text', text: ulMatch[1] + ' ' + after, createdAt: Date.now() };
      list.splice(idx + 1, 0, newUlBlock);
      saveState();
      renderEditor({ blockId: newUlBlock.id, caret: 2 });
      return;
    }

    /* Normal line split */
    block.text = before;
    var nextBlock = { id: uid('b'), type: 'text', text: after, createdAt: Date.now() };
    list.splice(idx + 1, 0, nextBlock);
    saveState();
    renderEditor({ blockId: nextBlock.id, caret: 0 });
    return;
  }

  if (e.key === 'Backspace' && ta.selectionStart === 0 && ta.selectionEnd === 0) {
    /* If list prefix, strip prefix first */
    if (/^(\d+\.\s|[-*]\s)/.test(block.text)) {
      e.preventDefault();
      block.text = block.text.replace(/^(\d+\.\s|[-*]\s)/, '');
      renumberOrderedLists(list);
      saveState();
      renderEditor({ blockId: block.id, caret: 0 });
      return;
    }

    if (idx > 0) {
      e.preventDefault();
      var prev = list[idx - 1];
      if (prev.type === 'text' && !prev.pendingAi) {
        var joinPos = (prev.text || '').length;
        prev.text = (prev.text || '') + (block.text || '');
        list.splice(idx, 1);
        renumberOrderedLists(list);
        saveState();
        renderEditor({ blockId: prev.id, caret: joinPos });
      } else if (!block.text) {
        list.splice(idx, 1);
        saveState();
        renderEditor({ blockId: prev.id, caret: 'end' });
      } else {
        focusBlock(prev.id, 'end');
      }
    }
    return;
  }

  if (e.key === 'ArrowUp') {
    var beforeCaret = ta.value.slice(0, ta.selectionStart);
    if (beforeCaret.indexOf('\n') === -1) {
      if (idx > 0) {
        e.preventDefault();
        focusBlock(list[idx - 1].id, 'end');
      } else if (loc.parentContainer && loc.parentIndex > 0) {
        e.preventDefault();
        focusBlock(tab.blocks[loc.parentIndex - 1].id, 'end');
      }
    }
    return;
  }

  if (e.key === 'ArrowDown') {
    var afterCaret = ta.value.slice(ta.selectionEnd);
    if (afterCaret.indexOf('\n') === -1) {
      if (idx < list.length - 1) {
        e.preventDefault();
        focusBlock(list[idx + 1].id, 'start');
      } else if (loc.parentContainer) {
        e.preventDefault();
        if (loc.parentIndex < tab.blocks.length - 1) {
          focusBlock(tab.blocks[loc.parentIndex + 1].id, 'start');
        } else {
          var nbAfter = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
          tab.blocks.push(nbAfter);
          saveState();
          renderEditor({ blockId: nbAfter.id, caret: 0 });
        }
      }
    }
    return;
  }
}
