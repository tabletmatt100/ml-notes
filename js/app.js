'use strict';

/* ---------- Document & Subtab Management ---------- */
function selectDoc(docId) {
  if (!getDocById(docId)) { return; }
  state.activeDocId = docId;
  focusedBlockId = null;
  saveState();
  renderAll();
  focusEditorBottom();
}

function addDoc() {
  var newTab = createEmptyTab('Notes');
  var newDoc = {
    id: uid('doc'),
    title: 'Untitled ' + (state.docs.length + 1),
    activeTabId: newTab.id,
    tabs: [newTab]
  };
  state.docs.push(newDoc);
  state.activeDocId = newDoc.id;
  focusedBlockId = null;
  saveState();
  renderAll();
  closeSidebar();
  focusBlock(newTab.blocks[0].id, 0);
}

function removeDoc(docId) {
  if (state.docs.length <= 1) { return; }
  var idx = state.docs.findIndex(function (d) { return d.id === docId; });
  if (idx === -1) { return; }
  var doc = state.docs[idx];
  var hasContent = doc.tabs.some(function (t) {
    return (Array.isArray(t.ink) && t.ink.length > 0) || t.blocks.some(function (b) { return b.type !== 'text' || (b.text && b.text.trim()); });
  });
  if (hasContent && !window.confirm('Remove "' + (doc.title || 'Untitled') + '"?')) {
    return;
  }
  state.docs.splice(idx, 1);
  if (state.activeDocId === docId) {
    state.activeDocId = state.docs[Math.max(0, idx - 1)].id;
  }
  focusedBlockId = null;
  saveState();
  renderAll();
}

function insertInlineTabsBlock() {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  pushUndo(doc, 'Insert inline tabs', false);
  var now = Date.now();
  var firstChild = { id: uid('b'), type: 'text', text: '', createdAt: now };
  var tabsBlk = {
    id: uid('b'),
    type: 'tabs',
    activeIndex: 0,
    tabs: [
      { id: uid('it'), title: 'Tab 1', blocks: [firstChild] },
      { id: uid('it'), title: 'Tab 2', blocks: [{ id: uid('b'), type: 'text', text: '', createdAt: now }] }
    ],
    createdAt: now
  };
  var insertAt = tab.blocks.length;
  if (focusedBlockId) {
    var loc = findBlockLoc(tab, focusedBlockId);
    if (loc) {
      insertAt = loc.parentTabs ? (loc.parentIndex + 1) : (loc.index + 1);
    }
  }
  tab.blocks.splice(insertAt, 0, tabsBlk);
  if (insertAt === tab.blocks.length - 1) {
    tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: now + 1 });
  }
  saveState();
  renderEditor({ blockId: firstChild.id, caret: 0 });
}

function insertDetailsBlock() {
  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  pushUndo(doc, 'Insert collapsible section', false);
  var now = Date.now();
  var firstChild = { id: uid('b'), type: 'text', text: '', createdAt: now };
  var detBlk = {
    id: uid('b'),
    type: 'details',
    summary: 'Details',
    open: true,
    blocks: [firstChild],
    createdAt: now
  };
  var insertAt = tab.blocks.length;
  if (focusedBlockId) {
    var loc = findBlockLoc(tab, focusedBlockId);
    if (loc) {
      insertAt = loc.parentContainer ? (loc.parentIndex + 1) : (loc.index + 1);
    }
  }
  tab.blocks.splice(insertAt, 0, detBlk);
  if (insertAt === tab.blocks.length - 1) {
    tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: now + 1 });
  }
  saveState();
  renderEditor({ blockId: firstChild.id, caret: 0 });
}

function addSubtab(title) {
  var doc = getActiveDoc();
  pushUndo(doc, 'Add tab', false);
  var nt = createEmptyTab(title || ('Tab ' + (doc.tabs.length + 1)));
  doc.tabs.push(nt);
  doc.activeTabId = nt.id;
  focusedBlockId = null;
  saveState();
  renderSubtabs();
  renderEditor({ blockId: nt.blocks[0].id, caret: 0 });
}

function removeSubtab(tabId) {
  var doc = getActiveDoc();
  if (doc.tabs.length <= 1) { return; }
  var idx = doc.tabs.findIndex(function (t) { return t.id === tabId; });
  if (idx === -1) { return; }
  pushUndo(doc, 'Remove tab', false);
  doc.tabs.splice(idx, 1);
  if (doc.activeTabId === tabId) {
    doc.activeTabId = doc.tabs[Math.max(0, idx - 1)].id;
  }
  focusedBlockId = null;
  saveState();
  renderSubtabs();
  renderEditor();
}

/* ---------- Sidebar Open / Close ---------- */
function isSidebarOpen() {
  return document.getElementById('sidebar').classList.contains('open');
}

function isSourcesSidebarOpen() {
  var el = document.getElementById('sources-sidebar');
  return Boolean(el && el.classList.contains('open'));
}

function openSidebar() {
  closeSourcesSidebar(true);
  renderSidebar();
  document.getElementById('sidebar').classList.add('open');
  document.getElementById('sidebar-backdrop').classList.add('open');
}

function closeSidebar(keepBackdrop) {
  document.getElementById('sidebar').classList.remove('open');
  if (!keepBackdrop && !isSourcesSidebarOpen()) {
    document.getElementById('sidebar-backdrop').classList.remove('open');
  }
}

function toggleSidebar() {
  if (isSidebarOpen()) { closeSidebar(); } else { openSidebar(); }
}

function openSourcesSidebar() {
  closeSidebar(true);
  renderDocSources();
  var el = document.getElementById('sources-sidebar');
  if (el) { el.classList.add('open'); }
  document.getElementById('sidebar-backdrop').classList.add('open');
}

function closeSourcesSidebar(keepBackdrop) {
  var el = document.getElementById('sources-sidebar');
  if (el) { el.classList.remove('open'); }
  if (!keepBackdrop && !isSidebarOpen()) {
    document.getElementById('sidebar-backdrop').classList.remove('open');
  }
}

function toggleSourcesSidebar() {
  if (isSourcesSidebarOpen()) { closeSourcesSidebar(); } else { openSourcesSidebar(); }
}

function closeAllSidebars() {
  closeSidebar(true);
  closeSourcesSidebar(true);
  document.getElementById('sidebar-backdrop').classList.remove('open');
}

function updateApiKeyButtonLabel() {
  var btn = document.getElementById('api-key-btn');
  if (!btn) { return; }
  btn.textContent = getGeminiApiKey() ? 'Update Gemini API Key (saved)' : 'Set Gemini API Key';
}

function renderAll() {
  var doc = getActiveDoc();
  var titleInp = document.getElementById('doc-title-input');
  if (titleInp) { titleInp.value = doc.title || ''; }
  applyFontSize();
  renderSidebar();
  renderSubtabs();
  renderEditor();
  updateApiKeyButtonLabel();
  updateSyncButtonLabel();
}

/* ---------- Global Event Listeners & Keyboard Shortcuts ---------- */
var lastUserInputAt = 0;

function initEvents() {
  document.addEventListener('input', function () {
    lastUserInputAt = Date.now();
  }, true);
  document.getElementById('sidebar-toggle-btn').addEventListener('click', toggleSidebar);
  document.getElementById('close-sidebar-btn').addEventListener('click', function () { closeSidebar(); });
  document.getElementById('sources-toggle-btn').addEventListener('click', toggleSourcesSidebar);
  document.getElementById('close-sources-btn').addEventListener('click', function () { closeSourcesSidebar(); });
  document.getElementById('sidebar-backdrop').addEventListener('click', closeAllSidebars);
  document.getElementById('new-doc-btn').addEventListener('click', addDoc);
  document.getElementById('add-source-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var urlInp = document.getElementById('source-url-input');
    var titleInp = document.getElementById('source-title-input');
    var rawUrl = urlInp ? urlInp.value.trim() : '';
    if (!rawUrl) {
      if (urlInp) { urlInp.focus(); }
      return;
    }
    var cleanUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : ('https://' + rawUrl);
    var title = titleInp ? titleInp.value.trim() : '';
    var doc = getActiveDoc();
    addSourcesToDoc(doc, [{ title: title || cleanUrl.replace(/^https?:\/\/(?:www\.)?/i, '').slice(0, 48), url: cleanUrl, summary: '' }]);
    saveState();
    renderDocSources();
    if (urlInp) { urlInp.value = ''; }
    if (titleInp) { titleInp.value = ''; }
    showStatus('Added source to doc', false, 2400);
  });
  document.getElementById('undo-btn').addEventListener('click', performUndo);
  document.getElementById('redo-btn').addEventListener('click', performRedo);
  document.getElementById('ai-status').addEventListener('click', function () {
    reopenLastEditConvo();
  });
  document.getElementById('font-dec-btn').addEventListener('click', function () { changeFontSize(-1); });
  document.getElementById('font-inc-btn').addEventListener('click', function () { changeFontSize(1); });

  function ensureGistTokenPrompt() {
    var tok = getGistToken();
    if (!tok) {
      var entered = window.prompt('Paste your GitHub token (with gist scope, saved ONLY to localStorage):', '');
      if (!entered || !entered.trim()) { return false; }
      setGistToken(entered.trim());
    }
    return true;
  }

  document.getElementById('sync-now-btn').addEventListener('click', function () {
    if (!ensureGistTokenPrompt()) { return; }
    syncNotesWithGist(true);
  });

  document.getElementById('sync-pull-btn').addEventListener('click', function () {
    if (!ensureGistTokenPrompt()) { return; }
    pullNotesFromGist(true);
  });

  document.getElementById('sync-push-btn').addEventListener('click', function () {
    if (!ensureGistTokenPrompt()) { return; }
    pushNotesToGist(true);
  });

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && getGistToken()) {
      syncNotesWithGist(false);
    }
  });

  document.getElementById('api-key-btn').addEventListener('click', function () {
    var cur = getGeminiApiKey();
    var entered = window.prompt('Paste your Gemini API key (saved ONLY to localStorage):', cur);
    if (entered !== null) {
      setGeminiApiKey(entered);
    }
  });

  var titleInp = document.getElementById('doc-title-input');
  titleInp.addEventListener('input', function () {
    var doc = getActiveDoc();
    doc.title = titleInp.value;
    saveState();
    renderSidebar();
  });
  titleInp.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      var tab = getActiveTab();
      if (tab.blocks.length > 0) { focusBlock(tab.blocks[0].id, 0); }
    }
  });

  /* Clicking blank space below blocks focuses last block (or appends one) */
  document.getElementById('editor-scroll').addEventListener('mousedown', function (e) {
    if (e.target === this || e.target.id === 'editor-container') {
      e.preventDefault();
      var tab = getActiveTab();
      var last = tab.blocks[tab.blocks.length - 1];
      if (last && last.type === 'text' && !last.pendingAi) {
        focusBlock(last.id, 'end');
      } else {
        var nb = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
        tab.blocks.push(nb);
        saveState();
        renderEditor({ blockId: nb.id, caret: 0 });
      }
    }
  });

  /* Popup events */
  var ov = document.getElementById('gemini-ask-overlay');
  ov.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('.gemini-search-btn')) {
      e.preventDefault();
      popupWebSearch = !popupWebSearch;
      updateGeminiSizeButtons();
      var inpSearchFocus = document.getElementById('gemini-ask-input');
      if (inpSearchFocus && !(typeof inkModeActive !== 'undefined' && inkModeActive)) { inpSearchFocus.focus(); }
      return;
    }
    if (e.target.closest && e.target.closest('.gemini-backend-btn')) {
      e.preventDefault();
      popupBackend = popupBackend === 'agy' ? 'gemini' : 'agy';
      updateGeminiSizeButtons();
      var inpFocus = document.getElementById('gemini-ask-input');
      if (inpFocus && !(typeof inkModeActive !== 'undefined' && inkModeActive)) { inpFocus.focus(); }
      return;
    }
    if (e.target.closest && e.target.closest('.gemini-dock-btn')) {
      e.preventDefault();
      dockPopupInline();
      return;
    }
    if (e.target.closest && e.target.closest('.gemini-size-btn')) {
      e.preventDefault();
      geminiIsMinimized = !geminiIsMinimized;
      updateGeminiSizeButtons();
      return;
    }
    if (e.target.closest && e.target.closest('.gemini-close-btn')) {
      e.preventDefault();
      closeGeminiPopup();
    }
  });
  document.getElementById('gemini-page-prev').addEventListener('click', function () {
    if (geminiPageIdx > 0) { geminiPageIdx--; renderGeminiMessages(); }
  });
  document.getElementById('gemini-page-next').addEventListener('click', function () {
    if (geminiPageIdx < geminiChatTurns.length - 1) { geminiPageIdx++; renderGeminiMessages(); }
  });
  if (typeof attachHorizontalSwipePagination === 'function') {
    attachHorizontalSwipePagination(
      document.getElementById('gemini-ask-overlay'),
      function () { if (geminiPageIdx > 0) { geminiPageIdx--; renderGeminiMessages(); } },
      function () { if (geminiPageIdx < geminiChatTurns.length - 1) { geminiPageIdx++; renderGeminiMessages(); } }
    );
  }
  document.getElementById('gemini-ask-form').addEventListener('submit', function (e) {
    e.preventDefault();
    submitPopupFollowup();
  });
  var voiceTopBtn = document.getElementById('voice-toggle-btn');
  if (voiceTopBtn) {
    voiceTopBtn.addEventListener('click', function () { toggleGeminiVoice(); });
  }
  var voicePopBtn = document.getElementById('gemini-voice-btn');
  if (voicePopBtn) {
    voicePopBtn.addEventListener('click', function () { toggleGeminiVoice(); });
  }
  var voiceMuteBtn = document.getElementById('gemini-voice-mute');
  if (voiceMuteBtn) {
    voiceMuteBtn.addEventListener('click', function () { toggleGeminiVoiceMute(); });
  }
  var voiceStopBtn = document.getElementById('gemini-voice-stop');
  if (voiceStopBtn) {
    voiceStopBtn.addEventListener('click', function () { stopGeminiVoice(); });
  }
  var popupInp = document.getElementById('gemini-ask-input');
  if (popupInp) {
    popupInp.addEventListener('input', function () {
      popupInp.style.height = 'auto';
      popupInp.style.height = Math.min(120, Math.max(40, popupInp.scrollHeight)) + 'px';
    });
    popupInp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submitPopupFollowup();
      }
    });
  }

  /* Global keyboard shortcuts */
  document.addEventListener('keydown', function (e) {
    var mod = e.ctrlKey || e.metaKey;

    /* Escape closes popup, sidebar, or last created inline AI convo */
    if (e.key === 'Escape') {
      if (isGeminiPopupOpen()) {
        e.preventDefault();
        closeGeminiPopup();
        return;
      }
      if (isSidebarOpen() || isSourcesSidebarOpen()) {
        e.preventDefault();
        closeAllSidebars();
        return;
      }
      if (closeLastCreatedQaBlock()) {
        e.preventDefault();
        return;
      }
      if (typeof inkModeActive !== 'undefined' && inkModeActive) {
        e.preventDefault();
        setInkMode(false);
        return;
      }
    }

    /* Ctrl+; or Alt+; toggles focus between editor (where you were) and Gemini popup input */
    if ((mod || e.altKey) && !e.shiftKey && (e.key === ';' || e.code === 'Semicolon')) {
      e.preventDefault();
      toggleGeminiPopupFocus();
      return;
    }

    /* Alt+V toggles Gemini Live voice mode */
    if (e.altKey && !mod && !e.shiftKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      toggleGeminiVoice();
      return;
    }

    /* Ctrl+B or Ctrl+\ toggles sidebar */
    if (mod && !e.altKey && (e.key.toLowerCase() === 'b' || e.key === '\\')) {
      e.preventDefault();
      toggleSidebar();
      return;
    }

    /* Font size: Ctrl+= / Ctrl+- */
    if (mod && !e.altKey && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      changeFontSize(1);
      return;
    }
    if (mod && !e.altKey && e.key === '-') {
      e.preventDefault();
      changeFontSize(-1);
      return;
    }

    /* Undo / Redo: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y */
    if (mod && !e.altKey && e.key.toLowerCase() === 'z') {
      var doc = getActiveDoc();
      var uStack = undoStacks[doc.id] || [];
      if (e.shiftKey) {
        if (performRedo()) { e.preventDefault(); }
      } else if (uStack.length > 0) {
        /* Always prioritize app undo when an AI edit or structural edit is on top, or when not actively typing inside a non-empty textarea */
        var topEntry = uStack[uStack.length - 1];
        var activeEl = document.activeElement;
        var inText = activeEl && activeEl.classList && activeEl.classList.contains('block-input');
        if (topEntry.isAi || !inText || !activeEl.value) {
          e.preventDefault();
          performUndo();
        }
      }
      return;
    }
    if (mod && !e.altKey && e.key.toLowerCase() === 'y') {
      if (performRedo()) { e.preventDefault(); }
      return;
    }

    /* Alt+S: toggle right sources sidebar */
    if (e.altKey && !mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      toggleSourcesSidebar();
      return;
    }

    /* Alt+I: toggle whole-page stylus ink mode */
    if (e.altKey && !mod && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      if (typeof toggleInkMode === 'function') { toggleInkMode(); }
      return;
    }

    /* Alt+N: new document */
    if (e.altKey && !mod && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      addDoc();
      return;
    }

    /* Alt+T: insert an inline tab widget right after current block */
    if (e.altKey && !mod && e.key.toLowerCase() === 't') {
      e.preventDefault();
      insertInlineTabsBlock();
      return;
    }

    /* Alt+D: insert a collapsible details/summary block right after current block */
    if (e.altKey && !mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      insertDetailsBlock();
      return;
    }

    /* Alt+1..9: switch in-document tab */
    if (e.altKey && !mod && /^[1-9]$/.test(e.key)) {
      var idx = parseInt(e.key, 10) - 1;
      var curDoc = getActiveDoc();
      if (curDoc.tabs && curDoc.tabs[idx]) {
        e.preventDefault();
        curDoc.activeTabId = curDoc.tabs[idx].id;
        focusedBlockId = null;
        saveState();
        renderSubtabs();
        renderEditor();
      }
      return;
    }

    /* Alt+[ / Alt+]: cycle documents */
    if (e.altKey && !mod && (e.key === '[' || e.key === ']')) {
      e.preventDefault();
      var dIdx = state.docs.findIndex(function (d) { return d.id === state.activeDocId; });
      var nextIdx = e.key === ']'
        ? (dIdx + 1) % state.docs.length
        : (dIdx - 1 + state.docs.length) % state.docs.length;
      selectDoc(state.docs[nextIdx].id);
    }
  });
}

/* ---------- Crisp 2.5px Non-Blinking E-ink Caret Overlay ---------- */
var einkCaretEl = null;
var einkMirrorEl = null;

function ensureEinkCaretDom() {
  if (!einkCaretEl) {
    einkCaretEl = document.createElement('div');
    einkCaretEl.id = 'eink-caret';
    document.body.appendChild(einkCaretEl);
  }
  if (!einkMirrorEl) {
    einkMirrorEl = document.createElement('div');
    einkMirrorEl.style.position = 'fixed';
    einkMirrorEl.style.top = '-9999px';
    einkMirrorEl.style.left = '-9999px';
    einkMirrorEl.style.visibility = 'hidden';
    einkMirrorEl.style.pointerEvents = 'none';
    einkMirrorEl.style.whiteSpace = 'pre-wrap';
    einkMirrorEl.style.wordWrap = 'break-word';
    einkMirrorEl.style.overflowWrap = 'break-word';
    document.body.appendChild(einkMirrorEl);
  }
}

function hideEinkCaret() {
  if (einkCaretEl) { einkCaretEl.style.display = 'none'; }
}

function updateEinkCaret() {
  ensureEinkCaretDom();
  var el = document.activeElement;
  if (!el || el.tagName !== 'TEXTAREA' || !(el.classList.contains('block-input') || (el.closest && el.closest('.block-code')))) {
    hideEinkCaret();
    return;
  }
  if (el.selectionStart !== el.selectionEnd) {
    hideEinkCaret();
    return;
  }
  var rect = el.getBoundingClientRect();
  var scrollEl = document.getElementById('editor-scroll');
  var scrollRect = scrollEl ? scrollEl.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };

  var cs = window.getComputedStyle(el);
  einkMirrorEl.style.width = rect.width + 'px';
  einkMirrorEl.style.fontFamily = cs.fontFamily;
  einkMirrorEl.style.fontSize = cs.fontSize;
  einkMirrorEl.style.fontWeight = cs.fontWeight;
  einkMirrorEl.style.fontStyle = cs.fontStyle;
  einkMirrorEl.style.letterSpacing = cs.letterSpacing;
  einkMirrorEl.style.lineHeight = cs.lineHeight;
  einkMirrorEl.style.paddingTop = cs.paddingTop;
  einkMirrorEl.style.paddingRight = cs.paddingRight;
  einkMirrorEl.style.paddingBottom = cs.paddingBottom;
  einkMirrorEl.style.paddingLeft = cs.paddingLeft;
  einkMirrorEl.style.borderWidth = cs.borderWidth;
  einkMirrorEl.style.boxSizing = cs.boxSizing;

  var pos = el.selectionStart || 0;
  var before = el.value.slice(0, pos);
  einkMirrorEl.textContent = before;
  var marker = document.createElement('span');
  marker.textContent = '\u200b';
  einkMirrorEl.appendChild(marker);

  var mirrorRect = einkMirrorEl.getBoundingClientRect();
  var markerRect = marker.getBoundingClientRect();
  var x = rect.left + (markerRect.left - mirrorRect.left) - el.scrollLeft;
  var y = rect.top + (markerRect.top - mirrorRect.top) - el.scrollTop;
  var h = Math.max(16, markerRect.height || parseFloat(cs.fontSize) * 1.25);

  if (y + h < scrollRect.top + 2 || y > scrollRect.bottom - 2) {
    hideEinkCaret();
    return;
  }

  einkCaretEl.style.left = Math.round(x) + 'px';
  einkCaretEl.style.top = Math.round(y + 1) + 'px';
  einkCaretEl.style.height = Math.round(h - 2) + 'px';
  einkCaretEl.style.display = 'block';
}

function initEinkCaret() {
  var sched = function () { setTimeout(updateEinkCaret, 0); };
  document.addEventListener('focusin', sched);
  document.addEventListener('focusout', hideEinkCaret);
  document.addEventListener('input', sched);
  document.addEventListener('keyup', sched);
  document.addEventListener('keydown', sched);
  document.addEventListener('mouseup', sched);
  document.addEventListener('selectionchange', sched);
  var sc = document.getElementById('editor-scroll');
  if (sc) { sc.addEventListener('scroll', updateEinkCaret, { passive: true }); }
  window.addEventListener('resize', sched);
}

/* ---------- Boot ---------- */
document.addEventListener('DOMContentLoaded', function () {
  captureKeyFromUrl();
  loadState();
  initEvents();
  initEinkCaret();
  if (typeof initPageInk === 'function') { initPageInk(); }
  renderAll();
  focusEditorBottom();
  syncNotesWithGist(true);
  /* Wait briefly for deferred KaTeX to finish loading, then re-render math without losing focus */
  var katexTries = 0;
  var katexTimer = setInterval(function () {
    katexTries++;
    if (typeof window.katex !== 'undefined') {
      clearInterval(katexTimer);
      rerenderPreservingFocus();
    } else if (katexTries > 40) {
      clearInterval(katexTimer);
    }
  }, 60);
});
