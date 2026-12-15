'use strict';

/* ---------- Constants & Storage Keys ---------- */
var STORAGE_KEY = 'ml_notes_app_v1';
var GEMINI_API_KEY_STORAGE = 'matt_learning_gemini_api_key';
var GIST_TOKEN_KEY = 'matt_learning_gist_token';
var GIST_ID = 'b270eaafff8dc051eca22cc33b394235';
var GIST_NOTES_FILE = 'ml_notes_state.json';
var GEMINI_MODEL_PRIMARY = 'gemini-3.5-flash-lite';
var GEMINI_MODEL_FALLBACK = 'gemini-3.1-flash-lite';
var GEMINI_MODEL_QA = 'gemini-4-hydrogen';
var MIN_FONT = 13;
var MAX_FONT = 28;
var MAX_UNDO = 60;

/* ---------- Helpers ---------- */
function uid(prefix) {
  return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getGeminiApiKey() {
  try { return (localStorage.getItem(GEMINI_API_KEY_STORAGE) || '').trim(); } catch (e) { return ''; }
}

function setGeminiApiKey(k) {
  try {
    if (k && k.trim()) { localStorage.setItem(GEMINI_API_KEY_STORAGE, k.trim()); }
    else { localStorage.removeItem(GEMINI_API_KEY_STORAGE); }
  } catch (e) {}
  updateApiKeyButtonLabel();
}

function captureKeyFromUrl() {
  var gemKey = '';
  var syncTok = '';
  if (location.hash) {
    var gm = location.hash.match(/[#&](?:gemini|key)=([^&]+)/);
    if (gm && gm[1]) { gemKey = decodeURIComponent(gm[1]); }
    var sm = location.hash.match(/[#&]sync=([^&]+)/);
    if (sm && sm[1]) { syncTok = decodeURIComponent(sm[1]); }
  }
  if (!gemKey && location.search) {
    var gq = location.search.match(/[?&](?:gemini|key)=([^&]+)/);
    if (gq && gq[1]) { gemKey = decodeURIComponent(gq[1]); }
  }
  if (syncTok) {
    try { localStorage.setItem('matt_learning_gist_token', syncTok.trim()); } catch (e) {}
  }
  if (gemKey) {
    setGeminiApiKey(gemKey);
  }
  if (gemKey || syncTok) {
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
  }
  /* If no Gemini key yet but Gist sync token is stored on this origin, fetch key from private Gist */
  if (!getGeminiApiKey()) {
    var tok = '';
    try { tok = (localStorage.getItem('matt_learning_gist_token') || '').trim(); } catch (e) {}
    if (tok) {
      fetch('https://api.github.com/gists/b270eaafff8dc051eca22cc33b394235', {
        headers: { 'Authorization': 'token ' + tok, 'Accept': 'application/vnd.github+json' }
      }).then(function (r) { return r.ok ? r.json() : null; }).then(function (g) {
        var raw = g && g.files && g.files['matt_learning_state.json'] && g.files['matt_learning_state.json'].content;
        if (!raw) { return; }
        var data = JSON.parse(raw);
        if (data && data.geminiApiKey) {
          setGeminiApiKey(data.geminiApiKey);
        }
      }).catch(function () {});
    }
  }
}

/* ---------- Default Starter State ---------- */
function createEmptyTab(title) {
  return {
    id: uid('tab'),
    title: title || 'Notes',
    blocks: [{ id: uid('b'), type: 'text', text: '', createdAt: Date.now() }]
  };
}

function createDefaultState() {
  var docId = uid('doc');
  var tabId = uid('tab');
  var now = Date.now();
  return {
    fontSize: 18,
    activeDocId: docId,
    docs: [
      {
        id: docId,
        title: 'ML Learning Notes',
        activeTabId: tabId,
        tabs: [
          {
            id: tabId,
            title: 'Notes',
            blocks: [
              { id: uid('b'), type: 'text', text: '# Scaled Dot-Product Attention', createdAt: now },
              { id: uid('b'), type: 'text', text: '1. Project input $X$ into $Q, K, V$ matrices', createdAt: now },
              { id: uid('b'), type: 'text', text: '2. Scale dot products by $\\frac{1}{\\sqrt{d_k}}$ to keep softmax gradients healthy', createdAt: now },
              { id: uid('b'), type: 'math', tex: '\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V', createdAt: now },
              {
                id: uid('b'),
                type: 'table',
                headers: ['Matrix', 'Shape', 'Role'],
                rows: [
                  ['$Q$', '$(n, d_k)$', 'What each token is looking for'],
                  ['$K$', '$(n, d_k)$', 'What each token advertises'],
                  ['$V$', '$(n, d_v)$', 'Payload blended by attention weights']
                ],
                createdAt: now
              },
              { id: uid('b'), type: 'text', text: '', createdAt: now }
            ]
          }
        ]
      }
    ]
  };
}

/* ---------- App State ---------- */
var state = null;
var focusedBlockId = null;
var undoStacks = {}; /* docId -> array of { snapshot, label, isAi } */
var redoStacks = {}; /* docId -> array of { snapshot, label, isAi } */
var activeAiRequests = 0;
var statusClearTimer = null;

/* Gemini / agy Popup state */
var geminiChatTurns = [];
var geminiQueuedPrompts = [];
var geminiPageIdx = 0;
var geminiBusy = false;
var geminiIsMinimized = false;
var popupBackend = 'gemini'; /* 'gemini' | 'agy' */
var popupWebSearch = true; /* Google Search + URL/PDF context toggle for Gemini Q&A (on by default) */
var popupAgyConvId = '';
var lastEditSessions = {}; /* docId -> { backend, agyConvId, turns } */
var AGY_BRIDGE_BASE = (location.hostname === '127.0.0.1' || location.hostname === 'localhost')
  ? ''
  : 'http://127.0.0.1:8766';

function getGistToken() {
  try { return (localStorage.getItem(GIST_TOKEN_KEY) || '').trim(); } catch (e) { return ''; }
}

function setGistToken(tok) {
  try {
    if (tok && tok.trim()) { localStorage.setItem(GIST_TOKEN_KEY, tok.trim()); }
    else { localStorage.removeItem(GIST_TOKEN_KEY); }
  } catch (e) {}
  updateSyncButtonLabel();
}

var cancelledAiReqs = {};

function stripStalePendingFlags(st) {
  if (!st || !Array.isArray(st.docs)) { return; }
  st.docs.forEach(function (d) {
    (d.tabs || []).forEach(function (t) {
      (t.blocks || []).forEach(function (b) {
        delete b.pendingAi;
        delete b.pendingBackend;
        delete b.pendingStatus;
        if (b.type === 'tabs' && Array.isArray(b.tabs)) {
          b.tabs.forEach(function (sub) {
            (sub.blocks || []).forEach(function (sb) {
              delete sb.pendingAi;
              delete sb.pendingBackend;
              delete sb.pendingStatus;
            });
          });
        }
        if (b.type === 'details' && Array.isArray(b.blocks)) {
          b.blocks.forEach(function (db) {
            delete db.pendingAi;
            delete db.pendingBackend;
            delete db.pendingStatus;
          });
        }
      });
    });
  });
}

function loadState() {
  try {
    var raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.docs) && parsed.docs.length > 0) {
        state = parsed;
        stripStalePendingFlags(state);
        if (!state.fontSize) { state.fontSize = 18; }
        if (!state.updatedAt) { state.updatedAt = new Date().toISOString(); }
        if (!getDocById(state.activeDocId)) { state.activeDocId = state.docs[0].id; }
        return;
      }
    }
  } catch (e) {}
  state = createDefaultState();
  /* Mark brand-new default state with epoch 0 so remote Gist notes win on a fresh device like Palma 3 */
  state.updatedAt = '1970-01-01T00:00:00.000Z';
}

var gistPushTimer = null;
var gistSyncInFlight = false;
var gistLastSyncLabel = '';
var gistBackoffUntil = 0;
var lastPushedJson = '';

function parseGitHubError(res) {
  return res.json().catch(function () { return {}; }).then(function (data) {
    var msg = (data && data.message) ? String(data.message).trim() : '';
    if (res.status === 403 || res.status === 429) {
      var retrySec = parseInt(res.headers.get('Retry-After') || '0', 10);
      var waitSec = (retrySec > 0 && retrySec <= 600) ? retrySec : 60;
      gistBackoffUntil = Date.now() + waitSec * 1000;
      if (/secondary rate limit|rate limit/i.test(msg)) {
        return new Error('GitHub rate limit (paused ' + waitSec + 's)');
      }
    }
    return new Error('GitHub ' + res.status + (msg ? (': ' + msg.slice(0, 72)) : ''));
  });
}

function saveState(skipGistSchedule) {
  if (!skipGistSchedule) {
    state.updatedAt = new Date().toISOString();
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {}
  if (!skipGistSchedule) {
    scheduleGistPush();
    scheduleAutoTitle();
  }
}

/* ---------- Auto-Title Untitled Docs via Gemini ---------- */
var autoTitleTimer = null;
var autoTitleAttempted = {}; /* docId -> true */

function isUntitledDocTitle(title) {
  var t = String(title || '').trim();
  return !t || /^untitled(\s+\d+|\s+note)?$/i.test(t);
}

function getDocPlainSnippet(doc) {
  if (!doc || !Array.isArray(doc.tabs)) { return ''; }
  var parts = [];
  doc.tabs.forEach(function (t) {
    (t.blocks || []).forEach(function (b) {
      if (b.type === 'text' && b.text && !b.pendingAi) { parts.push(b.text.trim()); }
      else if (b.type === 'math' && b.tex) { parts.push(b.tex.trim()); }
      else if (b.type === 'code' && b.code) { parts.push(b.code.trim()); }
      else if (b.type === 'table' && Array.isArray(b.headers)) { parts.push(b.headers.join(' ')); }
      else if (b.type === 'details' && b.summary) { parts.push(b.summary); }
    });
  });
  return parts.join('\n').trim();
}

function scheduleAutoTitle() {
  var doc = getActiveDoc();
  if (!doc || !isUntitledDocTitle(doc.title)) { return; }
  if (autoTitleAttempted[doc.id]) { return; }
  if (!getGeminiApiKey()) { return; }
  var snippet = getDocPlainSnippet(doc);
  if (snippet.length < 40) { return; }

  if (autoTitleTimer) { clearTimeout(autoTitleTimer); }
  var targetDocId = doc.id;
  autoTitleTimer = setTimeout(function () {
    autoTitleTimer = null;
    var d = getDocById(targetDocId);
    if (!d || !isUntitledDocTitle(d.title) || autoTitleAttempted[d.id]) { return; }
    var apiKey = getGeminiApiKey();
    if (!apiKey) { return; }
    var text = getDocPlainSnippet(d);
    if (text.length < 40) { return; }
    autoTitleAttempted[d.id] = true;

    var sys = 'Return ONLY a concise 1 to 2 word title (3 words max) for these ML learning notes, like "Funnel Transformer", "GRPO", "Attention", or "LoRA". No quotes, no trailing punctuation, no markdown, no explanation.';
    callGeminiGenerate(
      GEMINI_MODEL_PRIMARY,
      apiKey,
      sys,
      [{ role: 'user', parts: [{ text: text.slice(0, 1200) }] }],
      1,
      { useTools: false, jsonMode: false }
    ).then(function (res) {
      var curDoc = getDocById(targetDocId);
      if (!curDoc || !isUntitledDocTitle(curDoc.title)) { return; }
      var clean = String(res.text || '')
        .replace(/^["'`#*\s]+|["'`.,:;!?\s]+$/g, '')
        .replace(/\n[\s\S]*/g, '')
        .trim()
        .slice(0, 36);
      if (!clean) { return; }
      curDoc.title = clean;
      saveState();
      renderSidebar();
      if (curDoc.id === state.activeDocId) {
        var titleInp = document.getElementById('doc-title-input');
        if (titleInp && document.activeElement !== titleInp) {
          titleInp.value = clean;
        }
      }
    }).catch(function () {
      /* Allow retry later if API call transiently failed */
      delete autoTitleAttempted[targetDocId];
    });
  }, 2200);
}

function cleanStateForSync(st) {
  var copy = clone(st);
  (copy.docs || []).forEach(function (d) {
    (d.tabs || []).forEach(function (t) {
      (t.blocks || []).forEach(function (b) {
        delete b.pendingAi;
        delete b.pendingBackend;
        delete b.pendingStatus;
        if (b.type === 'tabs' && Array.isArray(b.tabs)) {
          b.tabs.forEach(function (sub) {
            (sub.blocks || []).forEach(function (sb) {
              delete sb.pendingAi;
              delete sb.pendingBackend;
            });
          });
        }
        if (b.type === 'details' && Array.isArray(b.blocks)) {
          b.blocks.forEach(function (db) {
            delete db.pendingAi;
            delete db.pendingBackend;
          });
        }
      });
    });
  });
  return copy;
}

function updateSyncButtonLabel(overrideText) {
  var btn = document.getElementById('sync-now-btn');
  if (!btn) { return; }
  if (overrideText) {
    btn.textContent = overrideText;
    return;
  }
  if (!getGistToken()) {
    btn.textContent = 'Connect';
  } else if (gistLastSyncLabel) {
    btn.textContent = 'Sync · ' + gistLastSyncLabel;
  } else {
    btn.textContent = 'Sync';
  }
}

function scheduleGistPush() {
  if (!getGistToken()) { return; }
  if (gistPushTimer) { clearTimeout(gistPushTimer); }
  var delay = Math.max(12000, gistBackoffUntil - Date.now());
  gistPushTimer = setTimeout(function () {
    gistPushTimer = null;
    pushNotesToGist(false);
  }, delay);
}

function pushNotesToGist(showToast) {
  var tok = getGistToken();
  if (!tok) { return Promise.resolve(false); }
  if (gistSyncInFlight) { return Promise.resolve(false); }
  if (!showToast && Date.now() < gistBackoffUntil) {
    scheduleGistPush();
    return Promise.resolve(false);
  }
  var payload = cleanStateForSync(state);
  if (!payload.updatedAt || payload.updatedAt === '1970-01-01T00:00:00.000Z') {
    payload.updatedAt = new Date().toISOString();
    state.updatedAt = payload.updatedAt;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }
  var contentStr = JSON.stringify(payload, null, 2);
  if (!showToast && contentStr === lastPushedJson) {
    return Promise.resolve(true);
  }
  gistSyncInFlight = true;
  updateSyncButtonLabel('Syncing...');
  var filesObj = {};
  filesObj[GIST_NOTES_FILE] = { content: contentStr };
  return fetch('https://api.github.com/gists/' + GIST_ID, {
    method: 'PATCH',
    headers: {
      'Authorization': 'token ' + tok,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ files: filesObj })
  }).then(function (res) {
    if (!res.ok) {
      return parseGitHubError(res).then(function (e) { throw e; });
    }
    lastPushedJson = contentStr;
    gistBackoffUntil = 0;
    var t = new Date();
    gistLastSyncLabel = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (showToast) { showStatus('Synced notes to GitHub', false, 2600); }
    return true;
  }).catch(function (err) {
    if (showToast) { showStatus('Sync error: ' + (err.message || 'failed'), false, 4500); }
    return false;
  }).then(function (ok) {
    gistSyncInFlight = false;
    updateSyncButtonLabel();
    return ok;
  });
}

function pullNotesFromGist(showToast) {
  var tok = getGistToken();
  if (!tok) {
    if (showToast) { showStatus('Connect GitHub Sync first', false, 3000); }
    return Promise.resolve(false);
  }
  if (gistSyncInFlight) { return Promise.resolve(false); }
  gistSyncInFlight = true;
  updateSyncButtonLabel('Pulling...');
  return fetch('https://api.github.com/gists/' + GIST_ID, {
    headers: {
      'Authorization': 'token ' + tok,
      'Accept': 'application/vnd.github+json'
    },
    cache: 'no-store'
  }).then(function (res) {
    if (!res.ok) {
      return parseGitHubError(res).then(function (e) { throw e; });
    }
    return res.json();
  }).then(function (gist) {
    var fileEntry = gist && gist.files && gist.files[GIST_NOTES_FILE];
    var remoteRaw = fileEntry && fileEntry.content;
    var remoteState = remoteRaw ? JSON.parse(remoteRaw) : null;
    if (!remoteState || !Array.isArray(remoteState.docs) || remoteState.docs.length === 0) {
      throw new Error('No notes found on GitHub yet');
    }
    state = remoteState;
    if (!state.fontSize) { state.fontSize = 18; }
    if (!getDocById(state.activeDocId)) { state.activeDocId = state.docs[0].id; }
    saveState(true);
    focusedBlockId = null;
    renderAll();
    var t = new Date();
    gistLastSyncLabel = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (showToast) { showStatus('Pulled notes from GitHub', false, 2600); }
    return true;
  }).catch(function (err) {
    if (showToast) { showStatus('Pull error: ' + (err.message || 'failed'), false, 4000); }
    return false;
  }).then(function (ok) {
    gistSyncInFlight = false;
    updateSyncButtonLabel();
    return ok;
  });
}

function syncNotesWithGist(showToast) {
  var tok = getGistToken();
  if (!tok) {
    updateSyncButtonLabel();
    return Promise.resolve(false);
  }
  if (gistSyncInFlight) { return Promise.resolve(false); }
  gistSyncInFlight = true;
  updateSyncButtonLabel('Syncing...');
  return fetch('https://api.github.com/gists/' + GIST_ID, {
    headers: {
      'Authorization': 'token ' + tok,
      'Accept': 'application/vnd.github+json'
    },
    cache: 'no-store'
  }).then(function (res) {
    if (!res.ok) {
      return parseGitHubError(res).then(function (e) { throw e; });
    }
    return res.json();
  }).then(function (gist) {
    var fileEntry = gist && gist.files && gist.files[GIST_NOTES_FILE];
    var remoteRaw = fileEntry && fileEntry.content;
    var remoteState = null;
    if (remoteRaw) {
      try { remoteState = JSON.parse(remoteRaw); } catch (e) {}
    }
    var localTs = Date.parse(state.updatedAt || '1970-01-01T00:00:00.000Z') || 0;
    var remoteTs = (remoteState && remoteState.updatedAt) ? (Date.parse(remoteState.updatedAt) || 0) : 0;

    if (!remoteState || !Array.isArray(remoteState.docs) || remoteState.docs.length === 0) {
      /* First time syncing: upload current localStorage notes to GitHub */
      gistSyncInFlight = false;
      return pushNotesToGist(showToast);
    }

    if (localTs > remoteTs) {
      /* Safety guard: never auto-overwrite a richer remote Gist with a 1-doc starter state */
      var localIsStarter = state.docs.length === 1 && (state.docs[0].title === 'ML Learning Notes' || state.docs[0].title === 'Untitled note');
      var remoteHasMore = remoteState.docs.length > state.docs.length;
      if (localIsStarter && remoteHasMore) {
        /* Pull remote instead of wiping it */
        state = remoteState;
        if (!state.fontSize) { state.fontSize = 18; }
        if (!getDocById(state.activeDocId)) { state.activeDocId = state.docs[0].id; }
        saveState(true);
        focusedBlockId = null;
        renderAll();
        var tsSafe = new Date();
        gistLastSyncLabel = tsSafe.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (showToast) { showStatus('Pulled notes from GitHub', false, 2600); }
        gistSyncInFlight = false;
        updateSyncButtonLabel();
        return true;
      }
      /* Local is newer -> push local notes to GitHub */
      gistSyncInFlight = false;
      return pushNotesToGist(showToast);
    }

    if (remoteTs > localTs) {
      /* Remote is newer (e.g. edited on Go 10.3, now viewing on Palma 3) -> pull remote */
      state = remoteState;
      if (!state.fontSize) { state.fontSize = 18; }
      if (!getDocById(state.activeDocId)) { state.activeDocId = state.docs[0].id; }
      saveState(true);
      focusedBlockId = null;
      renderAll();
      var t = new Date();
      gistLastSyncLabel = t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (showToast) { showStatus('Pulled latest notes from GitHub', false, 2600); }
    } else {
      var t2 = new Date();
      gistLastSyncLabel = t2.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (showToast) { showStatus('Notes already up to date', false, 2200); }
    }
    gistSyncInFlight = false;
    updateSyncButtonLabel();
    return true;
  }).catch(function (err) {
    gistSyncInFlight = false;
    updateSyncButtonLabel();
    if (showToast) { showStatus('Sync error: ' + (err.message || 'failed'), false, 4000); }
    return false;
  });
}

function getDocById(id) {
  return state.docs.find(function (d) { return d.id === id; }) || null;
}

function getActiveDoc() {
  var doc = getDocById(state.activeDocId);
  if (!doc) {
    doc = state.docs[0];
    state.activeDocId = doc.id;
  }
  return doc;
}

function getActiveTab(doc) {
  doc = doc || getActiveDoc();
  if (!doc.tabs || doc.tabs.length === 0) {
    doc.tabs = [createEmptyTab('Notes')];
  }
  var tab = doc.tabs.find(function (t) { return t.id === doc.activeTabId; });
  if (!tab) {
    tab = doc.tabs[0];
    doc.activeTabId = tab.id;
  }
  if (!tab.blocks || tab.blocks.length === 0) {
    tab.blocks = [{ id: uid('b'), type: 'text', text: '', createdAt: Date.now() }];
  }
  return tab;
}

/* ---------- Undo / Redo ---------- */
function pushUndo(doc, label, isAi) {
  doc = doc || getActiveDoc();
  if (!undoStacks[doc.id]) { undoStacks[doc.id] = []; }
  undoStacks[doc.id].push({
    snapshot: clone({ title: doc.title, activeTabId: doc.activeTabId, tabs: doc.tabs }),
    label: label || 'Edit',
    isAi: Boolean(isAi)
  });
  if (undoStacks[doc.id].length > MAX_UNDO) {
    undoStacks[doc.id].shift();
  }
  redoStacks[doc.id] = [];
  updateUndoButton();
}

function performUndo() {
  var doc = getActiveDoc();
  var stack = undoStacks[doc.id];
  if (!stack || stack.length === 0) { return false; }
  var entry = stack.pop();
  if (!redoStacks[doc.id]) { redoStacks[doc.id] = []; }
  redoStacks[doc.id].push({
    snapshot: clone({ title: doc.title, activeTabId: doc.activeTabId, tabs: doc.tabs }),
    label: entry.label,
    isAi: entry.isAi
  });
  doc.title = entry.snapshot.title;
  doc.activeTabId = entry.snapshot.activeTabId;
  doc.tabs = entry.snapshot.tabs;
  saveState();
  focusedBlockId = null;
  window.__inkSkipNextLayoutShift = true;
  renderAll();
  showStatus('Undid: ' + entry.label, false, 2400);
  return true;
}

function performRedo() {
  var doc = getActiveDoc();
  var stack = redoStacks[doc.id];
  if (!stack || stack.length === 0) { return false; }
  var entry = stack.pop();
  if (!undoStacks[doc.id]) { undoStacks[doc.id] = []; }
  undoStacks[doc.id].push({
    snapshot: clone({ title: doc.title, activeTabId: doc.activeTabId, tabs: doc.tabs }),
    label: entry.label,
    isAi: entry.isAi
  });
  doc.title = entry.snapshot.title;
  doc.activeTabId = entry.snapshot.activeTabId;
  doc.tabs = entry.snapshot.tabs;
  saveState();
  focusedBlockId = null;
  window.__inkSkipNextLayoutShift = true;
  renderAll();
  showStatus('Redid: ' + entry.label, false, 2000);
  return true;
}

function updateUndoButton() {
  var doc = getActiveDoc();
  var stack = undoStacks[doc.id] || [];
  var btn = document.getElementById('undo-btn');
  if (btn) {
    btn.disabled = stack.length === 0;
    var last = stack[stack.length - 1];
    btn.title = last ? ('Undo: ' + last.label + ' (Ctrl+Z)') : 'Undo (Ctrl+Z)';
  }
  var rStack = redoStacks[doc.id] || [];
  var redoBtn = document.getElementById('redo-btn');
  if (redoBtn) {
    redoBtn.disabled = rStack.length === 0;
    var lastRedo = rStack[rStack.length - 1];
    redoBtn.title = lastRedo ? ('Redo: ' + lastRedo.label + ' (Ctrl+Shift+Z)') : 'Redo (Ctrl+Shift+Z)';
  }
}

/* ---------- Status Indicator ---------- */
function showStatus(text, persist, durationMs) {
  var box = document.getElementById('ai-status');
  var label = document.getElementById('ai-status-text');
  if (!box || !label) { return; }
  if (statusClearTimer) {
    clearTimeout(statusClearTimer);
    statusClearTimer = null;
  }
  if (!text) {
    box.classList.remove('visible');
    return;
  }
  label.textContent = text;
  box.classList.add('visible');
  if (!persist) {
    statusClearTimer = setTimeout(function () {
      if (activeAiRequests > 0) {
        label.textContent = activeAiRequests === 1 ? 'Gemini thinking...' : ('Gemini (' + activeAiRequests + ')...');
      } else {
        box.classList.remove('visible');
      }
    }, durationMs || 3200);
  }
}

/* ---------- Font Size ---------- */
function applyFontSize(persist) {
  var sz = Math.max(MIN_FONT, Math.min(MAX_FONT, state.fontSize || 18));
  state.fontSize = sz;
  document.documentElement.style.setProperty('--editor-font-size', sz + 'px');
  var lbl = document.getElementById('font-size-label');
  if (lbl) { lbl.textContent = String(sz); }
  if (persist) { saveState(); }
}

function changeFontSize(delta) {
  state.fontSize = Math.max(MIN_FONT, Math.min(MAX_FONT, (state.fontSize || 18) + delta));
  applyFontSize(true);
  resizeAllTextareas();
}

/* ---------- KaTeX & Inline Markdown Rendering ---------- */
function renderMathIn(el) {
  if (!el || typeof window.katex === 'undefined') { return; }
  /* Walk text nodes and replace $$...$$ and $...$ */
  var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
  var nodes = [];
  var n;
  while ((n = walker.nextNode())) {
    if (n.parentElement && (n.parentElement.closest('code') || n.parentElement.closest('pre') || n.parentElement.closest('.katex'))) {
      continue;
    }
    if (n.nodeValue && n.nodeValue.indexOf('$') !== -1) {
      nodes.push(n);
    }
  }
  nodes.forEach(function (textNode) {
    var str = textNode.nodeValue;
    var parts = str.split(/(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\\n])+\$)/g);
    if (parts.length <= 1) { return; }
    var frag = document.createDocumentFragment();
    parts.forEach(function (part) {
      if (!part) { return; }
      if (part.length >= 4 && part.slice(0, 2) === '$$' && part.slice(-2) === '$$') {
        var spanD = document.createElement('span');
        try {
          window.katex.render(part.slice(2, -2).trim(), spanD, { displayMode: true, throwOnError: false });
        } catch (e) {
          spanD.textContent = part;
        }
        frag.appendChild(spanD);
      } else if (part.length >= 2 && part[0] === '$' && part[part.length - 1] === '$') {
        var spanI = document.createElement('span');
        try {
          window.katex.render(part.slice(1, -1).trim(), spanI, { displayMode: false, throwOnError: false });
        } catch (e) {
          spanI.textContent = part;
        }
        frag.appendChild(spanI);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    });
    if (textNode.parentNode) {
      textNode.parentNode.replaceChild(frag, textNode);
    }
  });
}

function renderInlineMarkdown(text) {
  /* Protect inline math $...$ before applying markdown so underscores inside LaTeX aren't turned into italics */
  var mathTokens = [];
  var protectedStr = String(text || '').replace(/(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\\n])+\$)/g, function (m) {
    var idx = mathTokens.length;
    mathTokens.push(m);
    return '@@MATH' + idx + '@@';
  });

  var safe = escapeHtml(protectedStr);
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  safe = safe.replace(/@@MATH(\d+)@@/g, function (_, idx) {
    return escapeHtml(mathTokens[Number(idx)] || '');
  });
  return safe;
}

function classifyTextBlock(text) {
  var t = text || '';
  if (/^###\s+/.test(t)) { return { kind: 'h3', body: t.replace(/^###\s+/, '') }; }
  if (/^##\s+/.test(t)) { return { kind: 'h2', body: t.replace(/^##\s+/, '') }; }
  if (/^#\s+/.test(t)) { return { kind: 'h1', body: t.replace(/^#\s+/, '') }; }
  if (/^>\s?/.test(t)) { return { kind: 'quote', body: t.replace(/^>\s?/, '') }; }
  if (/^---+$/.test(t.trim())) { return { kind: 'hr', body: '' }; }
  var olMatch = t.match(/^(\d+)\.\s+(.*)$/);
  if (olMatch) { return { kind: 'ol', num: parseInt(olMatch[1], 10), body: olMatch[2] }; }
  var ulMatch = t.match(/^[-*]\s+(.*)$/);
  if (ulMatch) { return { kind: 'ul', body: ulMatch[1] }; }
  return { kind: 'p', body: t };
}

function renumberOrderedLists(blocks) {
  var counter = 0;
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    if (b.type === 'text' && !b.pendingAi) {
      var m = (b.text || '').match(/^(\d+)\.\s(.*)$/);
      if (m) {
        counter++;
        b.text = counter + '. ' + m[2];
        continue;
      }
    }
    counter = 0;
  }
}

function autoResizeTextarea(ta) {
  if (!ta) { return; }
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 'px';
}

function resizeAllTextareas() {
  document.querySelectorAll('.block-input, .block-code textarea').forEach(autoResizeTextarea);
}
