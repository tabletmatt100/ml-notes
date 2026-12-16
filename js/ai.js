'use strict';

/* ---------- Semicolon (;) / Colon (:) Trigger Logic ---------- */
function detectLineTrigger(ta) {
  var val = ta.value;
  if (!val || val.length < 2) { return null; }
  /* Must be at the very end of the line */
  if (ta.selectionStart !== val.length || ta.selectionEnd !== val.length) { return null; }
  var lastCh = val[val.length - 1];
  if (lastCh !== ';' && lastCh !== ':') { return null; }
  /* Do not trigger if escaped \; or \: */
  if (val.length >= 2 && val[val.length - 2] === '\\') { return null; }
  /* Do not trigger on URL schemes like http: or https: */
  if (lastCh === ':' && /https?:$/i.test(val)) { return null; }
  /* Do not trigger if inside unclosed $...$ math */
  var dollars = 0;
  for (var i = 0; i < val.length; i++) {
    if (val[i] === '$' && (i === 0 || val[i - 1] !== '\\')) { dollars++; }
  }
  if (dollars % 2 === 1) { return null; }
  /* Must have actual non-whitespace prompt before trigger char */
  var prompt = val.slice(0, -1).trim();
  if (!prompt) { return null; }
  return lastCh === ':' ? 'agy' : 'gemini';
}

function serializeBlockList(blocks, indent) {
  var pad = indent || '';
  var out = [];
  (blocks || []).forEach(function (b) {
    if (b.type === 'text') {
      out.push(pad + '[' + b.id + '] (text): ' + b.text);
    } else if (b.type === 'math') {
      out.push(pad + '[' + b.id + '] (math): $$' + b.tex + '$$');
    } else if (b.type === 'code') {
      out.push(pad + '[' + b.id + '] (code ' + (b.lang || '') + '):\n' + b.code);
    } else if (b.type === 'table') {
      var headerRow = '| ' + (b.headers || []).join(' | ') + ' |';
      var bodyRows = (b.rows || []).map(function (r) { return '| ' + r.join(' | ') + ' |'; }).join('\n');
      out.push(pad + '[' + b.id + '] (table):\n' + headerRow + '\n' + bodyRows);
    } else if (b.type === 'tabs') {
      out.push(pad + '[' + b.id + '] (inline tabs widget):');
      (b.tabs || []).forEach(function (sub, sIdx) {
        out.push(pad + '  Tab ' + (sIdx + 1) + ' "' + sub.title + '"' + (sIdx === (b.activeIndex || 0) ? ' [ACTIVE]' : '') + ':');
        out = out.concat(serializeBlockList(sub.blocks, pad + '    '));
      });
    } else if (b.type === 'details') {
      out.push(pad + '[' + b.id + '] (collapsible details, summary="' + (b.summary || 'Details') + '", ' + (b.open === false ? 'collapsed' : 'open') + '):');
      out = out.concat(serializeBlockList(b.blocks, pad + '  '));
    } else if (b.type === 'graph') {
      var sDesc = (b.series || []).map(function (s) {
        return (s.label ? s.label + ': ' : '') + (s.fn ? 'y=' + s.fn : ((s.points || []).length + ' pts'));
      }).join('; ');
      out.push(pad + '[' + b.id + '] (2d graph "' + (b.title || '') + '", x=[' + b.xMin + ',' + b.xMax + '], y=[' + b.yMin + ',' + b.yMax + ']): ' + sDesc);
    } else if (b.type === 'html') {
      var preview = String(b.html || '').replace(/\s+/g, ' ').slice(0, 180);
      out.push(pad + '[' + b.id + '] (html widget "' + (b.title || '') + '"): ' + preview);
    } else if (b.type === 'qa') {
      var turns = Array.isArray(b.turns) ? b.turns : [];
      if (turns.length > 0) {
        var pIdx = Math.max(0, Math.min(turns.length - 1, Number(b.pageIdx) || 0));
        var t = turns[pIdx];
        var pageTag = turns.length > 1 ? (', page ' + (pIdx + 1) + '/' + turns.length) : '';
        var s = 'Q: ' + (t.q || '') + '\n  A: ' + String(t.a || '');
        if (Array.isArray(t.sources) && t.sources.length > 0) {
          s += '\n  [URLs: ' + t.sources.map(function (src) { return src.uri || src.url || ''; }).filter(Boolean).join(', ') + ']';
        }
        out.push(pad + '[' + b.id + '] (inline AI Q&A widget' + pageTag + '):\n' + pad + '  ' + s.replace(/\n/g, '\n' + pad));
      }
    }
  });
  return out;
}

function formatAttachedSourcesForPrompt(doc) {
  if (!doc || !Array.isArray(doc.sources) || doc.sources.length === 0) { return ''; }
  var lines = ['=== ATTACHED REFERENCE SOURCES (use urlContext to read these URLs when helpful) ==='];
  doc.sources.forEach(function (s, i) {
    var entry = (i + 1) + '. ' + (s.title || 'Source');
    if (s.url) { entry += ' — ' + s.url; }
    if (s.summary) { entry += '\n   Key facts: ' + s.summary; }
    lines.push(entry);
  });
  return lines.join('\n');
}

function serializeTabForAi(doc, tab) {
  var lines = [];
  lines.push('Document Title: ' + (doc.title || 'Untitled'));
  var srcBlock = formatAttachedSourcesForPrompt(doc);
  if (srcBlock) {
    lines.push('');
    lines.push(srcBlock);
  }
  lines.push('');
  lines.push('=== DOCUMENT BLOCKS ===');
  lines = lines.concat(serializeBlockList(tab.blocks, ''));
  return lines.join('\n');
}

function formatToolBadge(toolName, detail) {
  var name = toolName || 'tool';
  if (!detail) { return name; }
  var shortDetail = detail.length > 36 ? (detail.slice(0, 35) + '…') : detail;
  return name + ': ' + shortDetail;
}

function callAgyBridge(prompt, convId, onTool) {
  return fetch(AGY_BRIDGE_BASE + '/api/agy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: prompt,
      conversation_id: convId || '',
      stream: true
    })
  }).then(function (res) {
    if (!res.ok) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        throw new Error((data && data.error) || ('agy bridge HTTP ' + res.status));
      });
    }
    var ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (ctype.indexOf('ndjson') === -1 || !res.body || !res.body.getReader) {
      return res.json().then(function (data) {
        if (!data || !data.text) { throw new Error('Empty response from agy'); }
        return { text: data.text, conversationId: data.conversation_id || '', sources: [] };
      });
    }

    var reader = res.body.getReader();
    var decoder = new TextDecoder();
    var buf = '';
    var finalResult = null;

    function pump() {
      return reader.read().then(function (chunk) {
        if (chunk.value) {
          buf += decoder.decode(chunk.value, { stream: !chunk.done });
          var lines = buf.split('\n');
          buf = lines.pop();
          lines.forEach(function (ln) {
            var trimmed = ln.trim();
            if (!trimmed) { return; }
            try {
              var ev = JSON.parse(trimmed);
              if (ev.event === 'tool' && typeof onTool === 'function') {
                onTool(ev.tool_name || 'tool', ev.detail || '');
              } else if (ev.event === 'done') {
                finalResult = { text: ev.text || '', conversationId: ev.conversation_id || '', sources: [] };
              } else if (ev.event === 'error') {
                throw new Error(ev.error || 'agy error');
              }
            } catch (parseErr) {
              if (parseErr && parseErr.message && parseErr.message !== 'Unexpected end of JSON input') {
                if (/agy|error/i.test(parseErr.message)) { throw parseErr; }
              }
            }
          });
        }
        if (chunk.done) {
          if (buf.trim()) {
            try {
              var lastEv = JSON.parse(buf.trim());
              if (lastEv.event === 'done') {
                finalResult = { text: lastEv.text || '', conversationId: lastEv.conversation_id || '', sources: [] };
              } else if (lastEv.event === 'error') {
                throw new Error(lastEv.error || 'agy error');
              }
            } catch (e2) {}
          }
          if (!finalResult || !finalResult.text) {
            throw new Error('Empty response from agy');
          }
          return finalResult;
        }
        return pump();
      });
    }

    return pump();
  }).catch(function (err) {
    if (err && /failed to fetch|networkerror/i.test(err.message || '')) {
      throw new Error('Cannot reach local agy bridge (127.0.0.1:8766). Run ~/ml-notes/ensure-bridge.sh start');
    }
    throw err;
  });
}

function triggerAiFromBlock(triggerBlock, promptText, backend) {
  var isAgy = backend === 'agy';
  var apiKey = '';
  if (!isAgy) {
    apiKey = getGeminiApiKey();
    if (!apiKey) {
      var entered = window.prompt('Paste your Gemini API key (saved ONLY to localStorage on this device):', '');
      if (!entered || !entered.trim()) { return; }
      apiKey = entered.trim();
      setGeminiApiKey(apiKey);
    }
  }

  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  var docId = doc.id;
  var tabId = tab.id;
  var reqId = uid('ai');
  var reqStartTime = Date.now();

  /* Capture context BEFORE adding the new blank line below */
  triggerBlock.text = promptText;
  var fullContext = serializeTabForAi(doc, tab);
  var triggerBlockId = triggerBlock.id;

  /* Mark trigger block pending and move cursor to a fresh line below so user can keep typing */
  triggerBlock.pendingAi = reqId;
  triggerBlock.pendingBackend = isAgy ? 'agy' : 'gemini';
  var trigLoc = findBlockLoc(tab, triggerBlockId);
  var trigList = trigLoc ? trigLoc.list : tab.blocks;
  var idx = trigLoc ? trigLoc.index : -1;
  var nextFocusId = null;
  if (idx !== -1 && idx + 1 < trigList.length && trigList[idx + 1].type === 'text' && !trigList[idx + 1].text && !trigList[idx + 1].pendingAi) {
    nextFocusId = trigList[idx + 1].id;
  } else {
    var freshBlock = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() + 1 };
    trigList.splice(idx + 1, 0, freshBlock);
    nextFocusId = freshBlock.id;
  }

  saveState();
  renderEditor({ blockId: nextFocusId, caret: 0 });

  activeAiRequests++;
  var labelName = isAgy ? 'agy' : 'Gemini';
  showStatus(activeAiRequests === 1 ? (labelName + ' thinking...') : ('AI (' + activeAiRequests + ')...'), true);

  var sysPrompt = [
    'You are an intelligent AI assistant embedded in a keyboard-first ML learning notetaker.',
    'The user triggered you by typing ' + (isAgy ? 'a colon (:)' : 'a semicolon (;)') + ' at the end of a line.',
    'You have the full content of their active document tab with block IDs like [b-xxx].',
    '',
    'DECIDE INTENT:',
    '1. If the user is asking a QUESTION (e.g. "what is...", "why...", "how does...", "explain...", "is my formula above right?", "compare X and Y" without asking to insert/write into the doc), return action="answer".',
    '2. If the user is asking to MODIFY, FORMAT, RENDER, CLEAN UP, ADD TO, OR ORGANIZE the document (e.g. "render above as latex", "make a table of...", "clean up my notes", "put this into tabs for intuition and math", "add a tab for examples", "turn this into a numbered list", "write the formula for softmax here", "fix typos"), return action="edit".',
    '',
    'TOOLS:',
    isAgy
      ? '- You are running via local agy and have `search_web` and file reading tools. Use tools SPARINGLY—answer directly from knowledge for standard ML/math concepts and formatting edits, and only call `search_web` (at most 1-2 targeted queries) when genuinely unsure about a niche paper, architecture, or exact equation. Do NOT create or edit files on disk—return your result strictly as JSON below.\n- SAVE SOURCES PROACTIVELY: Whenever you search for a paper/article OR discuss any specific paper, architecture, blog post, or official doc whose canonical URL you know (e.g. `https://arxiv.org/abs/...`, docs, or blog URL), ALWAYS include `"save_sources": [{"title": "Short title", "url": "https://...", "summary": "Compact key facts/formulas"}]` in your JSON response (unless that exact URL is already in ATTACHED REFERENCE SOURCES). This lets fast Gemini (`;`) read and reference it later. If the user ONLY asks you to find/attach a source, return `{"action": "save_sources", "summary": "Saved <title>", "save_sources": [...]}`.'
      : '- You have URL Context enabled: read any URL in the prompt OR in ATTACHED REFERENCE SOURCES above whenever relevant. If you are not sure about a niche paper or formula and no URL/source is attached, say so honestly instead of guessing.',
    '- Your final output MUST STILL be ONLY valid JSON matching the schemas below (no markdown fences, no text outside JSON).',
    '',
    'OUTPUT STRICT JSON ONLY (no markdown fences, no commentary outside JSON):',
    '',
    'For a QUESTION:',
    isAgy
      ? '{"action": "answer", "answer": "Concise, direct plain-English answer with $...$ / $$...$$ LaTeX. Easy to scan on E-ink.", "save_sources": [{"title": "Paper/Doc Title", "url": "https://...", "summary": "Key facts/formulas"}]}  (omit save_sources only if no relevant paper/doc URL applies or it is already attached)'
      : '{"action": "answer", "answer": "Concise, direct plain-English answer. Use $...$ or $$...$$ for LaTeX math. Easy to scan on E-ink."}',
    '',
    'For an EDIT:',
    '{',
    '  "action": "edit",',
    '  "summary": "Short 3-6 word summary of edit",',
    '  "ops": [ ... ]',
    '}',
    '',
    'AVAILABLE OPS:',
    '- {"op": "replace", "blockId": "b-...", "blocks": [BLOCK, ...]}  (replaces a specific block with 1+ blocks)',
    '- {"op": "insert_after", "blockId": "b-...", "blocks": [BLOCK, ...]}  (inserts blocks after a specific block)',
    '- {"op": "delete", "blockId": "b-..."}  (deletes a specific block)',
    '- {"op": "replace_tab", "blocks": [BLOCK, ...]}  (replaces all blocks in the document — use for whole-doc cleanup/reorganization)',
    '',
    'BLOCK SCHEMAS:',
    '- {"type": "text", "text": "..."}  (supports # / ## / ### headings, 1. numbered lists, - bullets, **bold**, *italic*, `code`, inline $latex$)',
    '- {"type": "math", "tex": "..."}  (display LaTeX WITHOUT $$ delimiters)',
    '- {"type": "table", "headers": ["Col1", "Col2"], "rows": [["r1c1", "r1c2"]]}  (cells can contain inline $latex$)',
    '- {"type": "tabs", "tabs": [{"title": "Tab 1", "blocks": [BLOCK, ...]}, {"title": "Tab 2", "blocks": [BLOCK, ...]}]}  (inline tab widget right inside the document, like tables! Each tab holds blocks: text, math, table, code)',
    '- {"type": "details", "summary": "Section Title", "open": false, "blocks": [BLOCK, ...]}  (collapsible HTML <details><summary> section! Holds blocks: text, math, table, code, tabs, graph)',
    '- {"type": "graph", "title": "Title", "xLabel": "x", "yLabel": "y", "xMin": -5, "xMax": 5, "yMin": -1, "yMax": 2, "series": [{"label": "Sigmoid", "fn": "1/(1+exp(-x))", "style": "solid"}, {"label": "Points", "points": [[-2,0],[0,1]], "kind": "scatter"}], "annotations": [{"x": 0, "y": 0.5, "label": "(0, 0.5)"}]}  (2D SVG plot! fn supports x, + - * / ^, sin/cos/tan/tanh/exp/log/ln/sqrt/abs/min/max/pi/e/sigmoid/relu/softplus/gelu/erf; kind is "line"|"scatter"|"line+scatter"; style is "solid"|"dashed"|"dotted"; yMin/yMax optional)',
    '- {"type": "html", "title": "Optional short label", "html": "<div ...>...</div>"}  (escape-hatch for custom diagrams, SVG architecture drawings, flowcharts, annotated matrices, or small interactive <script> widgets that do not fit structured blocks; MUST use E-ink monochrome/grayscale palette #fff/#f4f4f4/#eaeaea/#ccc/#555/#111, no heavy drop shadows, max-width 100%)',
    '- {"type": "code", "lang": "python", "code": "..."}',
    '',
    'IMPORTANT RULES FOR EDITS:',
    '- ALWAYS remove or replace the trigger block ([' + triggerBlockId + ']) so the user\'s command line does not remain in the notes.',
    '- Prefer targeted replace/insert_after/delete ops over replace_tab whenever possible so concurrent user typing elsewhere in the document is preserved.',
    '- Always prefer structured blocks (math, table, tabs, details, graph, code) when they fit. Use "html" only for custom diagrams, flowcharts, matrices, or interactive widgets.',
    '- When asked to make tabs or put content into tabs (e.g. "make tabs for intuition and math", "put this into tabs"), insert an inline {"type": "tabs", "tabs": [...]} block right in the document using replace or insert_after.',
    '- When asked to make a collapsible section, dropdown, toggle, or details/summary (e.g. "put this proof in a collapsible section"), insert a {"type": "details", "summary": "...", "open": false, "blocks": [...]} block.',
    '- When asked to graph/plot a function, curve, distribution, or 2D data (e.g. "graph sigmoid and relu", "plot cross entropy loss"), insert ONLY a {"type": "graph", ...} block with no extra filler text unless asked.',
    '- When asked to insert or render an equation/formula (e.g. "insert softmax equation", "equation for cross entropy", "render as latex"), insert ONLY the {"type": "math", "tex": "..."} block—DO NOT add any introductory text, label, heading, or explanation before or after it unless the user explicitly asks for an explanation.',
    '- Same for tables, tabs, or code: insert ONLY the requested block(s) with no filler text like "Here is..." or extra titles unless asked.',
    '- Escape all LaTeX backslashes properly for valid JSON (e.g. "\\\\frac{1}{\\\\sqrt{d_k}}", "\\\\theta", "\\\\text{...}").'
  ].join('\n');

  var userMsg = fullContext + '\n\n=== TRIGGER ===\nTrigger Block ID: ' + triggerBlockId + '\nUser Prompt: ' + promptText;

  var reqPromise = isAgy
    ? callAgyBridge(sysPrompt + '\n\n' + userMsg, '', function (toolName, detail) {
        var badgeText = 'agy · ' + formatToolBadge(toolName, detail);
        triggerBlock.pendingStatus = badgeText;
        var badgeEl = document.querySelector('[data-block-id="' + triggerBlockId + '"] .pending-badge');
        if (badgeEl) { badgeEl.textContent = badgeText; }
        showStatus(badgeText, true);
      })
    : callGeminiGenerate(GEMINI_MODEL_QA, apiKey, sysPrompt, [{ role: 'user', parts: [{ text: userMsg }] }], 1, { useTools: true, webSearch: true, jsonMode: true });

  reqPromise
    .then(function (res) {
      var parsed = parseJsonFromGemini(res.text);
      if (!parsed || !parsed.action) {
        /* Fallback: treat plain text as an answer */
        parsed = { action: 'answer', answer: res.text };
      }
      if (!isAgy && res.searchDropped) {
        showStatus('Gemini: web search unavailable (check billing)', false, 4000);
      } else if (!isAgy && res.urlContextDropped && Array.isArray(doc.sources) && doc.sources.length > 0) {
        showStatus('Gemini: urlContext unavailable', false, 3500);
      }
      handleAiResult(docId, tabId, triggerBlockId, reqId, reqStartTime, promptText, parsed, res.sources || [], isAgy ? 'agy' : 'gemini', res.conversationId || '');
    })
    .catch(function (err) {
      var msg = (err && err.message) ? err.message : 'Request failed';
      if (!isAgy && err && (err.status === 400 || err.status === 401 || err.status === 403) && /api key|unauthenticated|credential/i.test(msg)) {
        setGeminiApiKey('');
      }
      clearPendingFlag(docId, tabId, triggerBlockId, reqId);
      showStatus((isAgy ? 'agy' : 'Gemini') + ' error: ' + msg, false, 5000);
    })
    .then(function () {
      activeAiRequests = Math.max(0, activeAiRequests - 1);
      if (activeAiRequests > 0) {
        showStatus('AI (' + activeAiRequests + ')...', true);
      }
    });
}

function clearPendingFlag(docId, tabId, triggerBlockId, reqId) {
  var doc = getDocById(docId);
  if (!doc) { return; }
  var tab = doc.tabs.find(function (t) { return t.id === tabId; });
  if (!tab) { return; }
  var loc = findBlockLoc(tab, triggerBlockId);
  if (loc && loc.block && loc.block.pendingAi === reqId) {
    delete loc.block.pendingAi;
    delete loc.block.pendingBackend;
    delete loc.block.pendingStatus;
    saveState();
    if (doc.id === state.activeDocId && tab.id === doc.activeTabId) {
      rerenderPreservingFocus();
    }
  }
}

function normalizeBlocks(rawBlocks) {
  if (!Array.isArray(rawBlocks)) { return []; }
  var now = Date.now();
  return rawBlocks.map(function (b) {
    if (!b || typeof b !== 'object') { return null; }
    if (b.type === 'math') {
      var tex = String(b.tex || b.text || '').trim().replace(/^\$\$|\$\$$/g, '').trim();
      return { id: uid('b'), type: 'math', tex: tex, createdAt: now };
    }
    if (b.type === 'table') {
      var headers = Array.isArray(b.headers) && b.headers.length ? b.headers.map(String) : ['Column 1', 'Column 2'];
      var rows = Array.isArray(b.rows) ? b.rows.map(function (r) {
        var arr = Array.isArray(r) ? r.map(String) : [String(r)];
        while (arr.length < headers.length) { arr.push(''); }
        return arr.slice(0, headers.length);
      }) : [new Array(headers.length).fill('')];
      return { id: uid('b'), type: 'table', headers: headers, rows: rows, createdAt: now };
    }
    if (b.type === 'tabs') {
      var rawTabs = Array.isArray(b.tabs) ? b.tabs : [];
      var normTabs = rawTabs.map(function (tSpec, idx) {
        var subBlocks = [];
        if (Array.isArray(tSpec.blocks)) {
          subBlocks = normalizeBlocks(tSpec.blocks);
        } else if (typeof tSpec.content === 'string' || typeof tSpec.text === 'string') {
          var rawLines = String(tSpec.content || tSpec.text || '').split('\n');
          subBlocks = rawLines.map(function (ln) {
            return { id: uid('b'), type: 'text', text: ln, createdAt: now };
          });
        }
        if (subBlocks.length === 0) {
          subBlocks = [{ id: uid('b'), type: 'text', text: '', createdAt: now }];
        }
        return {
          id: uid('it'),
          title: String(tSpec.title || ('Tab ' + (idx + 1))),
          blocks: subBlocks
        };
      });
      if (normTabs.length === 0) {
        normTabs = [
          { id: uid('it'), title: 'Tab 1', blocks: [{ id: uid('b'), type: 'text', text: '', createdAt: now }] },
          { id: uid('it'), title: 'Tab 2', blocks: [{ id: uid('b'), type: 'text', text: '', createdAt: now }] }
        ];
      }
      return {
        id: uid('b'),
        type: 'tabs',
        activeIndex: Math.max(0, Math.min(normTabs.length - 1, Number(b.activeIndex) || 0)),
        tabs: normTabs,
        createdAt: now
      };
    }
    if (b.type === 'details') {
      var detBlocks = [];
      if (Array.isArray(b.blocks)) {
        detBlocks = normalizeBlocks(b.blocks);
      } else if (typeof b.content === 'string' || typeof b.text === 'string') {
        detBlocks = String(b.content || b.text || '').split('\n').map(function (ln) {
          return { id: uid('b'), type: 'text', text: ln, createdAt: now };
        });
      }
      if (detBlocks.length === 0) {
        detBlocks = [{ id: uid('b'), type: 'text', text: '', createdAt: now }];
      }
      return {
        id: uid('b'),
        type: 'details',
        summary: String(b.summary || b.title || 'Details'),
        open: b.open !== false,
        blocks: detBlocks,
        createdAt: now
      };
    }
    if (b.type === 'graph') {
      var normSeries = Array.isArray(b.series) ? b.series.map(function (s) {
        if (!s || typeof s !== 'object') { return null; }
        var obj = {
          label: s.label ? String(s.label) : '',
          kind: s.kind ? String(s.kind) : (s.fn ? 'line' : 'line'),
          style: s.style ? String(s.style) : ''
        };
        if (s.fn) { obj.fn = String(s.fn); }
        if (Array.isArray(s.points)) {
          obj.points = s.points
            .filter(function (p) { return Array.isArray(p) && p.length >= 2 && isFinite(Number(p[0])) && isFinite(Number(p[1])); })
            .map(function (p) { return [Number(p[0]), Number(p[1])]; });
        }
        return obj;
      }).filter(Boolean) : [];
      var normAnn = Array.isArray(b.annotations) ? b.annotations.map(function (a) {
        if (!a || !isFinite(Number(a.x)) || !isFinite(Number(a.y))) { return null; }
        return { x: Number(a.x), y: Number(a.y), label: a.label ? String(a.label) : '' };
      }).filter(Boolean) : [];
      return {
        id: uid('b'),
        type: 'graph',
        title: b.title ? String(b.title) : '',
        xLabel: b.xLabel ? String(b.xLabel) : '',
        yLabel: b.yLabel ? String(b.yLabel) : '',
        xMin: isFinite(Number(b.xMin)) ? Number(b.xMin) : -5,
        xMax: isFinite(Number(b.xMax)) ? Number(b.xMax) : 5,
        yMin: (b.yMin !== undefined && b.yMin !== null && isFinite(Number(b.yMin))) ? Number(b.yMin) : null,
        yMax: (b.yMax !== undefined && b.yMax !== null && isFinite(Number(b.yMax))) ? Number(b.yMax) : null,
        grid: b.grid !== false,
        series: normSeries,
        annotations: normAnn,
        createdAt: now
      };
    }
    if (b.type === 'html') {
      return {
        id: uid('b'),
        type: 'html',
        title: b.title ? String(b.title) : '',
        html: String(b.html || b.content || ''),
        createdAt: now
      };
    }
    if (b.type === 'code') {
      return { id: uid('b'), type: 'code', lang: String(b.lang || ''), code: String(b.code || b.text || ''), createdAt: now };
    }
    return { id: uid('b'), type: 'text', text: String(b.text || ''), createdAt: now };
  }).filter(Boolean);
}

function markdownAnswerToBlocks(raw) {
  var text = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!text) { return []; }
  var now = Date.now();
  var out = [];
  /* Split on fenced code blocks or display math blocks */
  var parts = text.split(/(```[a-zA-Z0-9_-]*\n[\s\S]*?```|\$\$[\s\S]+?\$\$)/g);
  parts.forEach(function (part) {
    if (!part) { return; }
    if (part.indexOf('```') === 0 && part.slice(-3) === '```') {
      var m = part.match(/^```([a-zA-Z0-9_-]*)\n([\s\S]*?)```$/);
      out.push({
        id: uid('b'),
        type: 'code',
        lang: m ? m[1] : '',
        code: m ? m[2].replace(/\n$/, '') : part.slice(3, -3).trim(),
        createdAt: now
      });
    } else if (part.length >= 4 && part.slice(0, 2) === '$$' && part.slice(-2) === '$$') {
      out.push({
        id: uid('b'),
        type: 'math',
        tex: part.slice(2, -2).trim(),
        createdAt: now
      });
    } else {
      part.split('\n').forEach(function (ln) {
        var trimmed = ln.trim();
        if (!trimmed) { return; }
        out.push({ id: uid('b'), type: 'text', text: ln.replace(/\s+$/, ''), createdAt: now });
      });
    }
  });
  return out;
}

function handleAiResult(docId, tabId, triggerBlockId, reqId, reqStartTime, promptText, parsed, sources, backend, agyConvId) {
  if (cancelledAiReqs[reqId]) {
    delete cancelledAiReqs[reqId];
    return;
  }
  var doc = getDocById(docId);
  if (!doc) { return; }
  var tab = doc.tabs.find(function (t) { return t.id === tabId; });

  /* Persist any reference sources agy discovered for this document */
  var persisted = persistAiSources(doc, parsed, parsed.answer, backend === 'agy', sources);
  var savedSourceCount = persisted.addedCount;

  if (parsed.action === 'save_sources') {
    if (tab) {
      var ssLoc = findBlockLoc(tab, triggerBlockId);
      if (ssLoc && ssLoc.block.pendingAi === reqId) {
        ssLoc.list.splice(ssLoc.index, 1);
        if (ssLoc.list.length === 0) {
          ssLoc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
        }
      }
      saveState();
      if (doc.id === state.activeDocId && tab.id === doc.activeTabId) {
        rerenderPreservingFocus();
      }
    }
    var sLabel = parsed.summary || ('Saved ' + (savedSourceCount || (parsed.save_sources ? parsed.save_sources.length : 1)) + ' source(s)');
    showStatus('agy: ' + sLabel, false, 3600);
    return;
  }

  if (parsed.action === 'answer') {
    var displaySources = persisted.displaySources;

    if (tab) {
      /* Insert the interactive Q&A popup widget inline in place of the trigger line (undoable) */
      var preAnsSnap = clone({ title: doc.title, activeTabId: doc.activeTabId, tabs: doc.tabs });
      stripStalePendingFlags({ docs: [preAnsSnap] });
      if (!undoStacks[doc.id]) { undoStacks[doc.id] = []; }
      undoStacks[doc.id].push({
        snapshot: preAnsSnap,
        label: 'AI widget: ' + promptText.slice(0, 28),
        isAi: true
      });
      if (undoStacks[doc.id].length > MAX_UNDO) { undoStacks[doc.id].shift(); }
      redoStacks[doc.id] = [];

      var qaBlock = {
        id: uid('b'),
        type: 'qa',
        turns: [{ q: promptText, a: parsed.answer || '', sources: displaySources, backend: backend === 'agy' ? 'agy' : 'gemini' }],
        pageIdx: 0,
        backend: backend === 'agy' ? 'agy' : 'gemini',
        agyConvId: agyConvId || '',
        createdAt: Date.now()
      };

      var insLoc = findBlockLoc(tab, triggerBlockId);
      if (insLoc && insLoc.block.pendingAi === reqId) {
        insLoc.list.splice(insLoc.index, 1, qaBlock);
      } else {
        tab.blocks.push(qaBlock);
      }
      if (tab.blocks[tab.blocks.length - 1].type !== 'text') {
        tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() + 1 });
      }
      saveState();
      if (doc.id === state.activeDocId && tab.id === doc.activeTabId) {
        var userTypedWhileWaiting = typeof lastUserInputAt === 'number' && lastUserInputAt > reqStartTime;
        var activeEl = document.activeElement;
        var inOverlay = Boolean(activeEl && activeEl.closest && activeEl.closest('#gemini-ask-overlay, #sidebar, #sources-sidebar'));
        if (userTypedWhileWaiting || inOverlay) {
          rerenderPreservingFocus();
        } else {
          renderEditor({ blockId: qaBlock.id, caret: 'end' });
          var qaEl = document.querySelector('[data-block-id="' + qaBlock.id + '"]');
          if (qaEl && qaEl.scrollIntoView) {
            qaEl.scrollIntoView({ block: 'nearest' });
          }
        }
      }
      if (savedSourceCount > 0) {
        showStatus('Saved ' + savedSourceCount + ' source(s) to doc', false, 3200);
      } else {
        showStatus('', false);
      }
      return;
    }

    /* Floating popup mode: remove the trigger prompt block cleanly and open popup */
    if (tab) {
      var ansLoc = findBlockLoc(tab, triggerBlockId);
      if (ansLoc && ansLoc.block.pendingAi === reqId) {
        ansLoc.list.splice(ansLoc.index, 1);
        if (ansLoc.list.length === 0) {
          ansLoc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
        }
      }
      saveState();
      if (doc.id === state.activeDocId && tab.id === doc.activeTabId) {
        rerenderPreservingFocus();
      }
    }
    if (savedSourceCount > 0) {
      showStatus('Saved ' + savedSourceCount + ' source(s) to doc', false, 3200);
    } else {
      showStatus('', false);
    }
    openGeminiPopupWithAnswer(promptText, parsed.answer || '', displaySources, backend || 'gemini', agyConvId || '');
    return;
  }

  if (parsed.action === 'edit' && Array.isArray(parsed.ops)) {
    /* Save undo snapshot (with pendingAi stripped so undoing restores the clean pre-edit prompt line) */
    var preSnap = clone({ title: doc.title, activeTabId: doc.activeTabId, tabs: doc.tabs });
    preSnap.tabs.forEach(function (t) {
      t.blocks.forEach(function (b) {
        delete b.pendingAi;
        if (b.type === 'tabs' && Array.isArray(b.tabs)) {
          b.tabs.forEach(function (st) {
            (st.blocks || []).forEach(function (sb) { delete sb.pendingAi; });
          });
        }
      });
    });
    if (!undoStacks[doc.id]) { undoStacks[doc.id] = []; }
    undoStacks[doc.id].push({
      snapshot: preSnap,
      label: 'AI: ' + (parsed.summary || promptText.slice(0, 32)),
      isAi: true
    });
    if (undoStacks[doc.id].length > MAX_UNDO) { undoStacks[doc.id].shift(); }
    redoStacks[doc.id] = [];

    /* Collect any blocks the user created AFTER reqStartTime so replace_tab never wipes concurrent typing */
    var concurrentBlocks = [];
    if (tab) {
      concurrentBlocks = tab.blocks.filter(function (b) {
        return b.createdAt && b.createdAt > reqStartTime && (b.type !== 'text' || (b.text && b.text.trim()));
      });
    }

    var triggerHandled = false;

    parsed.ops.forEach(function (op) {
      if (!op || !op.op) { return; }
      if (op.op === 'replace' && tab && op.blockId) {
        var loc1 = findBlockLoc(tab, op.blockId);
        if (loc1) {
          var newBlks = normalizeBlocks(op.blocks);
          loc1.list.splice.apply(loc1.list, [loc1.index, 1].concat(newBlks));
          if (op.blockId === triggerBlockId) { triggerHandled = true; }
        }
      } else if (op.op === 'insert_after' && tab && op.blockId) {
        var loc2 = findBlockLoc(tab, op.blockId);
        if (loc2) {
          var newBlks2 = normalizeBlocks(op.blocks);
          loc2.list.splice.apply(loc2.list, [loc2.index + 1, 0].concat(newBlks2));
        }
      } else if (op.op === 'delete' && tab && op.blockId) {
        var loc3 = findBlockLoc(tab, op.blockId);
        if (loc3) {
          loc3.list.splice(loc3.index, 1);
          if (loc3.list.length === 0) {
            loc3.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
          }
          if (op.blockId === triggerBlockId) { triggerHandled = true; }
        }
      } else if (op.op === 'replace_tab' && tab) {
        var replaced = normalizeBlocks(op.blocks);
        tab.blocks = replaced.concat(concurrentBlocks);
        triggerHandled = true;
      } else if (op.op === 'set_tabs' && tab && Array.isArray(op.tabs) && op.tabs.length > 0) {
        /* Convert legacy set_tabs op into an inline tabs widget in place */
        var inlineTabsBlk = normalizeBlocks([{ type: 'tabs', tabs: op.tabs, activeIndex: op.activeIndex || 0 }])[0];
        var tLoc = findBlockLoc(tab, triggerBlockId);
        if (tLoc) {
          tLoc.list.splice(tLoc.index, 1, inlineTabsBlk);
          triggerHandled = true;
        } else {
          tab.blocks.push(inlineTabsBlk);
        }
      } else if (op.op === 'add_tab' && tab) {
        var inlineTabsBlk2 = normalizeBlocks([{ type: 'tabs', tabs: [{ title: op.title || 'Tab 1', blocks: op.blocks || [] }] }])[0];
        var tLoc2 = findBlockLoc(tab, triggerBlockId);
        if (tLoc2) {
          tLoc2.list.splice(tLoc2.index, 1, inlineTabsBlk2);
          triggerHandled = true;
        } else {
          tab.blocks.push(inlineTabsBlk2);
        }
      }
    });

    /* Ensure trigger block is always removed after an edit */
    if (!triggerHandled && tab) {
      var remLoc = findBlockLoc(tab, triggerBlockId);
      if (remLoc && remLoc.block.pendingAi === reqId) {
        remLoc.list.splice(remLoc.index, 1);
        if (remLoc.list.length === 0) {
          remLoc.list.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
        }
      }
    }

    if (tab && tab.blocks.length === 0) {
      tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
    }

    /* Ensure there's an empty trailing text line if the last block is math/table/code */
    if (tab) {
      var lastB = tab.blocks[tab.blocks.length - 1];
      if (lastB && lastB.type !== 'text') {
        tab.blocks.push({ id: uid('b'), type: 'text', text: '', createdAt: Date.now() });
      }
      renumberOrderedLists(tab.blocks);
    }

    saveState();
    if (doc.id === state.activeDocId) {
      renderSubtabs();
      rerenderPreservingFocus();
    }
    var editSum = parsed.summary || 'Edited';
    lastEditSessions[doc.id] = {
      backend: backend === 'agy' ? 'agy' : 'gemini',
      agyConvId: agyConvId || '',
      turns: [{
        q: promptText,
        a: '**Edited:** ' + editSum + ' *(Ctrl+Z to undo, or ask below to tweak it)*',
        sources: []
      }]
    };
    showStatus('AI: ' + editSum + ' · Ctrl+; follow up', false, 5000);
  }
}

function rerenderPreservingFocus() {
  var activeEl = document.activeElement;
  var savedBlockId = focusedBlockId;
  var savedStart = null;
  var savedEnd = null;
  var savedTablePos = null;

  if (activeEl && activeEl.classList && activeEl.classList.contains('block-input')) {
    savedStart = activeEl.selectionStart;
    savedEnd = activeEl.selectionEnd;
  } else if (activeEl && activeEl.hasAttribute && activeEl.hasAttribute('data-r')) {
    var tblWrap = activeEl.closest('[data-block-id]');
    if (tblWrap) {
      savedTablePos = {
        blockId: tblWrap.getAttribute('data-block-id'),
        r: activeEl.getAttribute('data-r'),
        c: activeEl.getAttribute('data-c')
      };
    }
  }

  renderEditor();

  var doc = getActiveDoc();
  var tab = getActiveTab(doc);
  var savedLoc = savedBlockId ? findBlockLoc(tab, savedBlockId) : null;
  if (savedLoc && savedLoc.block.type === 'text' && !savedLoc.block.pendingAi) {
    focusBlock(savedBlockId, savedStart !== null ? savedStart : 'end');
    var ta = document.querySelector('[data-block-id="' + savedBlockId + '"] .block-input');
    if (ta && savedStart !== null && savedEnd !== null) {
      try { ta.setSelectionRange(savedStart, savedEnd); } catch (e) {}
    }
  } else if (savedTablePos) {
    focusTableCell(savedTablePos.blockId, Number(savedTablePos.r), Number(savedTablePos.c));
  }
}

/* ---------- Gemini API Call ---------- */
function repairJsonString(str) {
  /* Walk JSON string literals and escape stray backslashes (like \sqrt, \sigma) and literal newlines */
  var out = '';
  var inStr = false;
  for (var i = 0; i < str.length; i++) {
    var ch = str[i];
    if (!inStr) {
      if (ch === '"') { inStr = true; }
      out += ch;
    } else {
      if (ch === '"') {
        inStr = false;
        out += ch;
      } else if (ch === '\\') {
        var next = str[i + 1];
        if (next === undefined) {
          out += '\\\\';
        } else if (next === '"' || next === '\\' || next === '/' || next === 'b' || next === 'f' || next === 'n' || next === 'r' || next === 't') {
          /* If it looks like a LaTeX command (\frac, \theta, \beta, \right, \nabla, \text, \tau, \nu, \neq), double-escape it */
          var rest = str.slice(i + 1, i + 8);
          if (/^(?:frac|theta|text|tau|times|tilde|to\b|beta|bar|binom|big|right|rho|nabla|nu\b|neq|norm|not\b)/.test(rest)) {
            out += '\\\\';
          } else {
            out += '\\' + next;
            i++;
          }
        } else if (next === 'u' && /^[0-9a-fA-F]{4}/.test(str.slice(i + 2, i + 6))) {
          out += '\\u';
          i++;
        } else {
          /* Invalid JSON escape (e.g. \sqrt, \sigma, \left, \alpha, \_, \{) -> escape the backslash */
          out += '\\\\';
        }
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
    }
  }
  return out;
}

function normalizeParsedAiResponse(obj) {
  if (Array.isArray(obj) && obj.length > 0 && typeof obj[0] === 'object') {
    obj = obj[0];
  }
  if (!obj || typeof obj !== 'object') { return null; }
  if (!obj.action) {
    if (Array.isArray(obj.ops)) { obj.action = 'edit'; }
    else if (typeof obj.answer === 'string') { obj.action = 'answer'; }
    else if (typeof obj.response === 'string') { obj = { action: 'answer', answer: obj.response }; }
    else if (Array.isArray(obj.save_sources)) { obj.action = 'save_sources'; }
    else if (Array.isArray(obj.blocks)) { obj.action = 'ocr'; }
  }
  if (obj.action === 'answer' && typeof obj.answer === 'string') {
    /* Guard against double-wrapped JSON inside answer */
    var trimmedAns = obj.answer.trim();
    if (trimmedAns.indexOf('{') === 0 && trimmedAns.indexOf('"answer"') !== -1) {
      try {
        var inner = JSON.parse(repairJsonString(trimmedAns));
        if (inner && typeof inner.answer === 'string') {
          obj.answer = inner.answer;
        }
      } catch (e) {}
    }
  }
  return obj.action ? obj : null;
}

function parseJsonFromGemini(raw) {
  var cleaned = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  var candidates = [cleaned];
  var m = cleaned.match(/\{[\s\S]*\}/);
  if (m && m[0] !== cleaned) { candidates.push(m[0]); }

  for (var i = 0; i < candidates.length; i++) {
    var c = candidates[i];
    /* First try repaired JSON so LaTeX commands like \frac / \theta aren't mangled into control chars */
    try {
      var res1 = normalizeParsedAiResponse(JSON.parse(repairJsonString(c)));
      if (res1) { return res1; }
    } catch (e1) {}
    try {
      var res2 = normalizeParsedAiResponse(JSON.parse(c));
      if (res2) { return res2; }
    } catch (e2) {}
  }

  /* Last-resort extraction if JSON was truncated/malformed on an answer response */
  var ansMatch = cleaned.match(/"answer"\s*:\s*"([\s\S]*?)(?:"\s*\}|"\s*,\s*"|$)/);
  if (ansMatch && ansMatch[1]) {
    var extracted = ansMatch[1]
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
    return { action: 'answer', answer: extracted };
  }
  return null;
}

function extractGroundingSources(candidate) {
  var out = [];
  var seen = {};
  if (!candidate) { return out; }
  var gm = candidate.groundingMetadata;
  if (gm && Array.isArray(gm.groundingChunks)) {
    gm.groundingChunks.forEach(function (ch) {
      var web = ch && ch.web;
      if (web && web.uri && !seen[web.uri]) {
        seen[web.uri] = true;
        out.push({ uri: web.uri, title: web.title || web.uri });
      }
    });
  }
  var ucm = candidate.urlContextMetadata;
  if (ucm && Array.isArray(ucm.urlMetadata)) {
    ucm.urlMetadata.forEach(function (u) {
      var uri = u && u.retrievedUrl;
      if (uri && !seen[uri]) {
        seen[uri] = true;
        out.push({ uri: uri, title: uri.replace(/^https?:\/\//, '').slice(0, 42) });
      }
    });
  }
  return out.slice(0, 4);
}

function callGeminiGenerate(modelName, apiKey, systemText, contents, attempt, opts) {
  var options = typeof opts === 'boolean' ? { jsonMode: opts, useTools: false } : (opts || {});
  var useTools = Boolean(options.useTools);
  var webSearch = Boolean(options.webSearch);
  var toolLevel = options.toolLevel || (webSearch ? 'search_url' : (useTools ? 'url' : 'none'));
  var jsonMode = Boolean(options.jsonMode);

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(modelName) + ':generateContent?key=' + encodeURIComponent(apiKey);
  var genCfg = { temperature: 0.25 };
  /* Gemini REST API does not allow responseMimeType=application/json together with tools */
  if (jsonMode && toolLevel === 'none') {
    genCfg.responseMimeType = 'application/json';
  }
  var bodyObj = {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: contents,
    generationConfig: genCfg
  };
  if (toolLevel === 'search_url') {
    bodyObj.tools = [{ googleSearch: {} }, { urlContext: {} }];
  } else if (toolLevel === 'url') {
    bodyObj.tools = [{ urlContext: {} }];
  }

  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  }).then(function (res) {
    return res.json().catch(function () { return {}; }).then(function (data) {
      if (!res.ok) {
        var status = res.status;
        var msg = (data && data.error && data.error.message) ? data.error.message : ('HTTP ' + status);
        var err = new Error(msg);
        err.status = status;
        throw err;
      }
      var cand = data && data.candidates && data.candidates[0];
      var parts = (cand && cand.content && cand.content.parts) || [];
      var textOut = parts.map(function (p) { return p.text || ''; }).join('').trim();
      if (!textOut) { throw new Error('Empty response from ' + modelName); }
      return {
        text: textOut,
        model: modelName,
        sources: extractGroundingSources(cand),
        urlContextDropped: Boolean(options.urlContextDropped),
        searchDropped: Boolean(options.searchDropped)
      };
    });
  }).catch(function (err) {
    var tries = attempt || 1;
    /* Graceful fallback if a model rejects googleSearch or urlContext with HTTP 400 or 429 */
    if ((err.status === 400 || err.status === 429) && toolLevel === 'search_url') {
      return callGeminiGenerate(modelName, apiKey, systemText, contents, 1, {
        useTools: useTools,
        webSearch: false,
        toolLevel: useTools ? 'url' : 'none',
        jsonMode: jsonMode,
        urlContextDropped: Boolean(options.urlContextDropped),
        searchDropped: true
      });
    }
    if ((err.status === 400 || err.status === 429) && toolLevel !== 'none') {
      return callGeminiGenerate(modelName, apiKey, systemText, contents, 1, {
        useTools: false,
        webSearch: false,
        toolLevel: 'none',
        jsonMode: jsonMode,
        urlContextDropped: true,
        searchDropped: Boolean(options.searchDropped)
      });
    }
    if ((err.status === 503 || err.status === 429) && tries < 2) {
      return new Promise(function (resolve) { setTimeout(resolve, 900); }).then(function () {
        return callGeminiGenerate(modelName, apiKey, systemText, contents, tries + 1, {
          useTools: useTools,
          webSearch: webSearch,
          toolLevel: toolLevel,
          jsonMode: jsonMode,
          urlContextDropped: Boolean(options.urlContextDropped),
          searchDropped: Boolean(options.searchDropped)
        });
      });
    }
    if ((err.status === 503 || err.status === 429 || err.status === 404) && modelName === GEMINI_MODEL_QA) {
      return callGeminiGenerate(GEMINI_MODEL_PRIMARY, apiKey, systemText, contents, 1, {
        useTools: useTools,
        webSearch: webSearch,
        toolLevel: toolLevel,
        jsonMode: jsonMode,
        urlContextDropped: Boolean(options.urlContextDropped),
        searchDropped: Boolean(options.searchDropped)
      });
    }
    if ((err.status === 503 || err.status === 429 || err.status === 404) && modelName === GEMINI_MODEL_PRIMARY) {
      return callGeminiGenerate(GEMINI_MODEL_FALLBACK, apiKey, systemText, contents, 1, {
        useTools: useTools,
        webSearch: webSearch,
        toolLevel: toolLevel,
        jsonMode: jsonMode,
        urlContextDropped: Boolean(options.urlContextDropped),
        searchDropped: Boolean(options.searchDropped)
      });
    }
    throw err;
  });
}

/* ---------- Gemini Popup (Articles Project Style) ---------- */
function formatGeminiHtml(raw) {
  var mathTokens = [];
  var protectedStr = String(raw || '').replace(/(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\\\n])+\$)/g, function (m) {
    var idx = mathTokens.length;
    mathTokens.push(m);
    return '@@MATH' + idx + '@@';
  });

  var safe = escapeHtml(protectedStr);
  safe = safe.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, function (_, _lang, code) {
    return '<pre><code>' + code.trim() + '</code></pre>';
  });
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  var blocks = safe.split(/\n{2,}/);
  var html = blocks.map(function (b) {
    var trimmed = b.trim();
    if (!trimmed) { return ''; }
    if (trimmed.indexOf('<pre>') === 0) { return trimmed; }
    var lines = trimmed.split('\n');
    var isUl = lines.every(function (l) { return /^(\*|-)\s+/.test(l.trim()); });
    if (isUl) {
      return '<ul>' + lines.map(function (l) {
        return '<li>' + l.trim().replace(/^(\*|-)\s+/, '') + '</li>';
      }).join('') + '</ul>';
    }
    var isOl = lines.every(function (l) { return /^\d+\.\s+/.test(l.trim()); });
    if (isOl) {
      return '<ol>' + lines.map(function (l) {
        return '<li>' + l.trim().replace(/^\d+\.\s+/, '') + '</li>';
      }).join('') + '</ol>';
    }
    return '<p>' + lines.join('<br>') + '</p>';
  }).join('');

  return html.replace(/@@MATH(\d+)@@/g, function (_, idx) {
    return escapeHtml(mathTokens[Number(idx)] || '');
  });
}

function getGeminiSizeBtnSvg(minimized) {
  if (minimized) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><rect x="4" y="4" width="16" height="16"></rect></svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line></svg>';
}

function getGeminiWindowActionsHtml(extraClass) {
  var cls = extraClass ? (' ' + extraClass) : '';
  var label = geminiIsMinimized ? 'Maximize (85%)' : 'Minimize (40%)';
  return '<div class="gemini-window-actions' + cls + '">' +
    getSearchToggleBtnHtml(popupWebSearch, popupBackend === 'agy', '') +
    getBackendBtnHtml(popupBackend, '') +
    '<button type="button" class="gemini-dock-btn" aria-label="Switch to inline widget" title="Switch to inline widget">' +
      getDockInlineSvg() +
    '</button>' +
    '<button type="button" class="gemini-size-btn" aria-label="' + label + '" title="' + label + '">' +
      getGeminiSizeBtnSvg(geminiIsMinimized) +
    '</button>' +
    '<button type="button" class="gemini-close-btn" aria-label="Close" title="Close (Esc)">&times;</button>' +
  '</div>';
}

function updateGeminiSizeButtons() {
  var ov = document.getElementById('gemini-ask-overlay');
  if (ov) { ov.classList.toggle('is-minimized', Boolean(geminiIsMinimized)); }
  var label = geminiIsMinimized ? 'Maximize (85%)' : 'Minimize (40%)';
  var svg = getGeminiSizeBtnSvg(geminiIsMinimized);
  document.querySelectorAll('#gemini-ask-overlay .gemini-size-btn').forEach(function (btn) {
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.innerHTML = svg;
  });
  var dockSvg = getDockInlineSvg();
  document.querySelectorAll('#gemini-ask-overlay .gemini-dock-btn').forEach(function (btn) {
    btn.innerHTML = dockSvg;
  });
  var isAgy = popupBackend === 'agy';
  document.querySelectorAll('#gemini-ask-overlay .gemini-backend-btn').forEach(function (btn) {
    btn.textContent = isAgy ? 'agy' : 'Gemini';
    btn.classList.toggle('is-agy', isAgy);
  });
  var searchSvg = getWebSearchSvg();
  var searchLabel = popupWebSearch ? 'Web Search + PDF reading: ON' : 'Web Search + PDF reading: OFF';
  document.querySelectorAll('#gemini-ask-overlay .gemini-search-btn').forEach(function (btn) {
    btn.classList.toggle('is-active', Boolean(popupWebSearch));
    btn.style.display = isAgy ? 'none' : '';
    btn.setAttribute('aria-pressed', popupWebSearch ? 'true' : 'false');
    btn.setAttribute('aria-label', searchLabel);
    btn.setAttribute('title', searchLabel);
    if (!btn.innerHTML) { btn.innerHTML = searchSvg; }
  });
  var inp = document.getElementById('gemini-ask-input');
  if (inp) {
    inp.placeholder = '';
  }
}

function renderGeminiMessages() {
  var box = document.getElementById('gemini-ask-messages');
  var nav = document.getElementById('gemini-ask-nav');
  if (!box) { return; }
  if (geminiChatTurns.length === 0) {
    box.className = 'gemini-ask-messages';
    box.innerHTML = '';
    if (nav) { nav.style.display = 'none'; }
    return;
  }
  if (geminiPageIdx < 0) { geminiPageIdx = 0; }
  if (geminiPageIdx >= geminiChatTurns.length) { geminiPageIdx = geminiChatTurns.length - 1; }
  var turn = geminiChatTurns[geminiPageIdx];

  if (nav) {
    if (geminiChatTurns.length > 1) {
      nav.style.display = 'flex';
      var prevBtn = document.getElementById('gemini-page-prev');
      var nextBtn = document.getElementById('gemini-page-next');
      var countEl = document.getElementById('gemini-page-count');
      if (prevBtn) { prevBtn.disabled = geminiPageIdx === 0; }
      if (nextBtn) { nextBtn.disabled = geminiPageIdx === geminiChatTurns.length - 1; }
      if (countEl) { countEl.textContent = (geminiPageIdx + 1) + ' / ' + geminiChatTurns.length; }
    } else {
      nav.style.display = 'none';
    }
  }

  box.className = 'gemini-ask-messages has-turns';
  var qHtml = '<p>' + escapeHtml(turn.q || '').replace(/\n/g, '<br>') + '</p>';
  var aHtml = formatGeminiHtml(turn.a || '');
  var inlineActionsHtml = geminiChatTurns.length === 1
    ? getGeminiWindowActionsHtml('gemini-inline-close')
    : '';
  var sourcesHtml = '';
  if (Array.isArray(turn.sources) && turn.sources.length > 0) {
    sourcesHtml = '<div class="gemini-sources"><span>Sources:</span>' +
      turn.sources.map(function (s) {
        return '<a href="' + escapeHtml(s.uri) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(s.title) + '</a>';
      }).join('') +
    '</div>';
  }
  box.innerHTML =
    '<div class="gemini-msg gemini-msg-user' + (geminiChatTurns.length === 1 ? ' has-inline-close' : '') + '">' +
      '<div class="gemini-msg-body">' + qHtml + '</div>' +
      inlineActionsHtml +
    '</div>' +
    '<div class="gemini-msg gemini-msg-model">' +
      '<div class="gemini-msg-body">' + aHtml + sourcesHtml + '</div>' +
    '</div>';
  updateGeminiSizeButtons();
  renderMathIn(box);
  box.scrollTop = 0;
}

function isGeminiPopupOpen() {
  var ov = document.getElementById('gemini-ask-overlay');
  return Boolean(ov && ov.classList.contains('open'));
}

var lastEditorFocus = null;

function captureEditorFocus() {
  var activeEl = document.activeElement;
  if (!activeEl || (activeEl.closest && activeEl.closest('#gemini-ask-overlay'))) {
    return;
  }
  if (activeEl.classList && activeEl.classList.contains('block-input')) {
    var wrap = activeEl.closest('[data-block-id]');
    if (wrap) {
      lastEditorFocus = {
        type: 'text',
        blockId: wrap.getAttribute('data-block-id'),
        start: activeEl.selectionStart,
        end: activeEl.selectionEnd
      };
      return;
    }
  }
  if (activeEl.hasAttribute && activeEl.hasAttribute('data-r')) {
    var tblWrap = activeEl.closest('[data-block-id]');
    if (tblWrap) {
      lastEditorFocus = {
        type: 'table',
        blockId: tblWrap.getAttribute('data-block-id'),
        r: Number(activeEl.getAttribute('data-r')),
        c: Number(activeEl.getAttribute('data-c'))
      };
      return;
    }
  }
  if (activeEl.tagName === 'TEXTAREA' && activeEl.closest && activeEl.closest('.block-code')) {
    var codeWrap = activeEl.closest('[data-block-id]');
    if (codeWrap) {
      lastEditorFocus = {
        type: 'code',
        blockId: codeWrap.getAttribute('data-block-id'),
        start: activeEl.selectionStart,
        end: activeEl.selectionEnd
      };
      return;
    }
  }
  if (focusedBlockId) {
    lastEditorFocus = { type: 'text', blockId: focusedBlockId, start: null, end: null };
  }
}

function restoreEditorFocus() {
  var tab = getActiveTab();
  if (lastEditorFocus && lastEditorFocus.blockId) {
    var loc = findBlockLoc(tab, lastEditorFocus.blockId);
    if (loc) {
      if (lastEditorFocus.type === 'table' && loc.block.type === 'table') {
        focusTableCell(lastEditorFocus.blockId, lastEditorFocus.r, lastEditorFocus.c);
        return;
      }
      if (lastEditorFocus.type === 'text' && loc.block.type === 'text' && !loc.block.pendingAi) {
        focusBlock(lastEditorFocus.blockId, lastEditorFocus.start !== null ? lastEditorFocus.start : 'end');
        var ta = document.querySelector('[data-block-id="' + lastEditorFocus.blockId + '"] .block-input');
        if (ta && lastEditorFocus.start !== null && lastEditorFocus.end !== null) {
          try { ta.setSelectionRange(lastEditorFocus.start, lastEditorFocus.end); } catch (e) {}
        }
        return;
      }
      if (lastEditorFocus.type === 'code' && loc.block.type === 'code') {
        focusBlock(lastEditorFocus.blockId, 'end');
        var cta = document.querySelector('[data-block-id="' + lastEditorFocus.blockId + '"] textarea');
        if (cta && lastEditorFocus.start !== null && lastEditorFocus.end !== null) {
          try { cta.setSelectionRange(lastEditorFocus.start, lastEditorFocus.end); } catch (e) {}
        }
        return;
      }
    }
  }
  var lastText = tab.blocks[tab.blocks.length - 1];
  if (lastText) { focusBlock(lastText.id, 'end'); }
}

function buildPopupSystemPrompt(isAgy, doc, tab, webSearch) {
  return [
    'You are an intelligent ML & math tutor and document editor embedded in a keyboard-first notetaker.',
    'You are conversing with the user inside a follow-up popup with full access to their current document blocks ([b-xxx]).',
    '',
    'DECIDE INTENT:',
    '1. If the user is asking a QUESTION or explanation, return {"action": "answer", "answer": "Concise plain-English answer with $...$ / $$...$$ LaTeX"}.',
    '2. If the user is asking to MODIFY, FIX, UPDATE, INSERT INTO, OR REORGANIZE the document (e.g. "fix that equation", "change the graph x-axis to -10 to 10", "put that in the doc", "add a column to the table"), return {"action": "edit", "summary": "Short 3-6 word summary", "ops": [...]}.',
    '',
    'AVAILABLE OPS (for action="edit"):',
    '- {"op": "replace", "blockId": "b-...", "blocks": [BLOCK, ...]}',
    '- {"op": "insert_after", "blockId": "b-...", "blocks": [BLOCK, ...]}',
    '- {"op": "append", "blocks": [BLOCK, ...]}  (appends blocks to the end of the document)',
    '- {"op": "delete", "blockId": "b-..."}',
    '- {"op": "replace_tab", "blocks": [BLOCK, ...]}',
    '',
    'BLOCK SCHEMAS:',
    '- {"type": "text", "text": "..."}',
    '- {"type": "math", "tex": "..."}  (display LaTeX WITHOUT $$)',
    '- {"type": "table", "headers": [...], "rows": [[...]]}',
    '- {"type": "tabs", "tabs": [{"title": "...", "blocks": [...]}]}',
    '- {"type": "details", "summary": "...", "open": false, "blocks": [...]}',
    '- {"type": "graph", "title": "...", "xLabel": "x", "yLabel": "y", "xMin": -5, "xMax": 5, "yMin": -1, "yMax": 2, "series": [{"label": "...", "fn": "...", "style": "solid"}]}',
    '- {"type": "html", "title": "...", "html": "..."}',
    '- {"type": "code", "lang": "python", "code": "..."}',
    '',
    'TOOLS & RULES:',
    isAgy
      ? '- Use tools SPARINGLY—only call search_web if genuinely unsure about a niche paper or exact formula. Do NOT create or edit files on disk.\n- SAVE SOURCES PROACTIVELY: Whenever you use search_web OR discuss any specific paper, method, or doc whose canonical URL you know (e.g. https://arxiv.org/abs/...), ALWAYS include "save_sources": [{"title": "Short title", "url": "https://...", "summary": "Compact key facts/formulas"}] in your JSON response (unless already in ATTACHED REFERENCE SOURCES) so fast Gemini (;) can read it later via urlContext.'
      : (webSearch
          ? '- You have Google Search and URL Context enabled—search the web and read public PDFs/URLs when helpful, and include "save_sources": [{"title": "Short title", "url": "https://...", "summary": "Compact key facts/formulas"}] for key papers or docs worth saving.'
          : '- You have URL Context enabled—read any URL in the prompt or ATTACHED REFERENCE SOURCES when helpful.'),
    '- Output STRICT JSON ONLY (no markdown fences, no commentary outside JSON). Escape LaTeX backslashes properly for JSON (e.g. "\\\\frac{1}{\\\\sqrt{d_k}}").',
    '',
    serializeTabForAi(doc, tab)
  ].join('\n');
}

function applyPopupEditOps(doc, tab, parsed, promptText) {
  if (!doc || !tab || !Array.isArray(parsed.ops)) { return ''; }
  var preSnap = clone({ title: doc.title, activeTabId: doc.activeTabId, tabs: doc.tabs });
  stripStalePendingFlags({ docs: [preSnap] });
  if (!undoStacks[doc.id]) { undoStacks[doc.id] = []; }
  undoStacks[doc.id].push({
    snapshot: preSnap,
    label: 'AI: ' + (parsed.summary || promptText.slice(0, 32)),
    isAi: true
  });
  if (undoStacks[doc.id].length > MAX_UNDO) { undoStacks[doc.id].shift(); }
  redoStacks[doc.id] = [];

  parsed.ops.forEach(function (op) {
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
    } else if (op.op === 'append') {
      var appBlks = normalizeBlocks(op.blocks);
      tab.blocks = tab.blocks.concat(appBlks);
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
  renumberOrderedLists(tab.blocks);
  if (Array.isArray(parsed.save_sources) && parsed.save_sources.length > 0) {
    addSourcesToDoc(doc, parsed.save_sources);
    renderDocSources();
  }
  saveState();
  if (doc.id === state.activeDocId) {
    renderSubtabs();
    renderEditor();
  }
  var sum = parsed.summary || 'Updated document';
  showStatus('AI: ' + sum + ' · Ctrl+Z undo', false, 4000);
  return sum;
}

function runQaFollowup(opts) {
  var doc = opts.doc;
  var tab = opts.tab;
  var turns = opts.turns;
  var pendingIdx = opts.pendingIdx;
  var q = opts.q;
  var useAgy = Boolean(opts.useAgy);
  var webSearch = Boolean(opts.webSearch) && !useAgy;
  var popupSys = buildPopupSystemPrompt(useAgy, doc, tab, webSearch);

  var reqP;
  if (useAgy) {
    var toolLog = [];
    var priorCtx = formatPriorTurnsForAgy(turns, pendingIdx, Boolean(opts.agyConvId));
    var agyPrompt = opts.agyConvId
      ? ('Return strict JSON only (same schema: action="answer" or "edit"; proactively include "save_sources": [{"title","url","summary"}] for any paper/URL discussed or searched).\n\n' +
          serializeTabForAi(doc, tab) + priorCtx + '\n\n=== USER FOLLOW-UP ===\n' + q)
      : (popupSys + priorCtx + '\n\n=== USER FOLLOW-UP ===\n' + q);
    reqP = callAgyBridge(agyPrompt, opts.agyConvId || '', function (toolName, detail) {
      toolLog.push('- `' + toolName + '`' + (detail ? (' ' + detail) : ''));
      if (turns[pendingIdx]) {
        turns[pendingIdx].a = 'Thinking (agy)...\n\n' + toolLog.join('\n');
        if (opts.onToolUpdate) { opts.onToolUpdate(); }
      }
    }).then(function (res) {
      if (res.conversationId && opts.onConvId) { opts.onConvId(res.conversationId); }
      return res;
    });
  } else {
    var contents = [];
    for (var i = 0; i < pendingIdx; i++) {
      var t = turns[i];
      if (!t.isError) {
        contents.push({ role: 'user', parts: [{ text: t.q }] });
        contents.push({ role: 'model', parts: [{ text: t.a }] });
      }
    }
    var srcPrefix = formatAttachedSourcesForPrompt(doc);
    contents.push({ role: 'user', parts: [{ text: srcPrefix ? (srcPrefix + '\n\n' + q) : q }] });
    reqP = callGeminiGenerate(GEMINI_MODEL_QA, opts.apiKey, popupSys, contents, 1, {
      useTools: true,
      webSearch: webSearch,
      jsonMode: true
    });
  }

  return reqP.then(function (res) {
    var parsed = parseJsonFromGemini(res.text);
    if (!useAgy && res.searchDropped) {
      showStatus('Gemini: web search unavailable (check billing)', false, 4000);
    } else if (!useAgy && res.urlContextDropped && Array.isArray(doc.sources) && doc.sources.length > 0) {
      showStatus('Gemini: urlContext unavailable', false, 3500);
    }
    if (parsed && parsed.action === 'edit' && Array.isArray(parsed.ops)) {
      var editSummary = applyPopupEditOps(doc, tab, parsed, q);
      if (turns[pendingIdx]) {
        turns[pendingIdx] = {
          q: q,
          a: '**Edited:** ' + editSummary + ' *(Ctrl+Z to undo)*',
          sources: res.sources || [],
          backend: useAgy ? 'agy' : 'gemini'
        };
      }
      if (opts.onEdit) { opts.onEdit(editSummary); }
    } else {
      var ansText = (parsed && typeof parsed.answer === 'string')
        ? parsed.answer
        : (parsed && parsed.action === 'save_sources'
            ? ('Saved to Doc Sources: ' + (parsed.summary || 'reference source(s)'))
            : res.text);
      var persisted = persistAiSources(doc, parsed, ansText, useAgy, res.sources);
      if (persisted.addedCount > 0) {
        saveState();
        showStatus('Saved ' + persisted.addedCount + ' source(s) to doc', false, 3000);
      }
      if (turns[pendingIdx]) {
        turns[pendingIdx] = { q: q, a: ansText, sources: persisted.displaySources, backend: useAgy ? 'agy' : 'gemini' };
      }
    }
  }).catch(function (err) {
    var msg = (err && err.message) ? err.message : 'Request failed.';
    if (!useAgy && err && (err.status === 400 || err.status === 401 || err.status === 403) && /api key|unauthenticated|credential/i.test(msg)) {
      setGeminiApiKey('');
    }
    if (turns[pendingIdx]) {
      turns[pendingIdx] = { q: q, a: 'Error: ' + msg, isError: true, sources: [] };
    }
  });
}

function reopenLastEditConvo() {
  var doc = getActiveDoc();
  var sess = lastEditSessions[doc.id];
  if (!sess || !Array.isArray(sess.turns) || sess.turns.length === 0) { return false; }
  captureEditorFocus();
  geminiChatTurns = clone(sess.turns);
  geminiPageIdx = geminiChatTurns.length - 1;
  popupBackend = sess.backend === 'agy' ? 'agy' : 'gemini';
  popupAgyConvId = sess.agyConvId || '';
  var ov = document.getElementById('gemini-ask-overlay');
  if (ov) { ov.classList.add('open'); }
  var inp = document.getElementById('gemini-ask-input');
  if (inp) {
    inp.placeholder = '';
  }
  renderGeminiMessages();
  if (inp) { setTimeout(function () { inp.focus(); }, 10); }
  return true;
}

function toggleGeminiPopupFocus() {
  var ov = document.getElementById('gemini-ask-overlay');
  var inp = document.getElementById('gemini-ask-input');
  var activeEl = document.activeElement;
  var inPopup = Boolean(activeEl && activeEl.closest && activeEl.closest('#gemini-ask-overlay'));

  if (isGeminiPopupOpen() && inPopup) {
    if (inp) { inp.blur(); }
    restoreEditorFocus();
  } else {
    if (!isGeminiPopupOpen() && geminiChatTurns.length === 0 && reopenLastEditConvo()) {
      return;
    }
    captureEditorFocus();
    if (ov && !ov.classList.contains('open')) {
      ov.classList.add('open');
      renderGeminiMessages();
    }
    if (inp) {
      setTimeout(function () { inp.focus(); }, 10);
    }
  }
}

function openGeminiPopupWithAnswer(q, a, sources, backend, agyConvId) {
  captureEditorFocus();
  if (backend === 'agy') {
    popupBackend = 'agy';
    if (agyConvId) { popupAgyConvId = agyConvId; }
  } else if (geminiChatTurns.length === 0) {
    popupBackend = 'gemini';
    popupAgyConvId = '';
  }
  geminiChatTurns.push({ q: q, a: a, sources: sources || [], backend: backend === 'agy' ? 'agy' : 'gemini' });
  geminiPageIdx = geminiChatTurns.length - 1;
  var ov = document.getElementById('gemini-ask-overlay');
  if (ov) { ov.classList.add('open'); }
  var inp = document.getElementById('gemini-ask-input');
  if (inp) {
    inp.placeholder = '';
  }
  renderGeminiMessages();
  if (inp) {
    setTimeout(function () { inp.focus(); }, 10);
  }
}

function closeGeminiPopup() {
  stopGeminiVoice();
  var ov = document.getElementById('gemini-ask-overlay');
  var inp = document.getElementById('gemini-ask-input');
  if (inp) {
    inp.value = '';
    inp.style.height = '';
    inp.placeholder = '';
    inp.blur();
  }
  geminiIsMinimized = false;
  geminiChatTurns = [];
  geminiQueuedPrompts = [];
  geminiPageIdx = 0;
  popupBackend = 'gemini';
  popupWebSearch = true;
  popupAgyConvId = '';
  renderGeminiMessages();
  renderPopupQueue();
  updateGeminiSizeButtons();
  if (ov) { ov.classList.remove('open'); }
  restoreEditorFocus();
}

function renderPopupQueue() {
  renderQueuedList(document.getElementById('gemini-queued-list'), geminiQueuedPrompts, function (idx) {
    geminiQueuedPrompts.splice(idx, 1);
    renderPopupQueue();
    var inp = document.getElementById('gemini-ask-input');
    if (inp) { inp.focus(); }
  });
}

function submitPopupFollowup(overrideItem) {
  var inp = document.getElementById('gemini-ask-input');
  if (!inp && !overrideItem) { return; }
  var q = overrideItem ? String(overrideItem.q || '').trim() : inp.value.trim();
  if (!q) { return; }

  if (!overrideItem && geminiVoiceState.ws && geminiVoiceState.ws.readyState === 1 && geminiVoiceState.ready) {
    inp.value = '';
    inp.style.height = '';
    sendGeminiVoiceTextTurn(q);
    return;
  }

  var useAgy = overrideItem ? (overrideItem.backend === 'agy') : (popupBackend === 'agy');
  var useSearch = overrideItem ? Boolean(overrideItem.webSearch) : Boolean(popupWebSearch);
  if (geminiBusy) {
    if (!overrideItem) {
      geminiQueuedPrompts.push({ q: q, backend: useAgy ? 'agy' : 'gemini', webSearch: useSearch });
      inp.value = '';
      inp.style.height = '';
      renderPopupQueue();
      inp.focus();
    }
    return;
  }

  var apiKey = '';
  if (!useAgy || q.toLowerCase() === '/key') {
    apiKey = getGeminiApiKey();
    if (!apiKey || q.toLowerCase() === '/key') {
      var entered = window.prompt('Paste your Gemini API key (saved ONLY to localStorage):', apiKey || '');
      if (!entered || !entered.trim()) { return; }
      apiKey = entered.trim();
      setGeminiApiKey(apiKey);
      if (q.toLowerCase() === '/key') {
        if (inp) { inp.value = ''; inp.style.height = ''; }
        return;
      }
    }
  }

  if (!overrideItem && inp) {
    inp.value = '';
    inp.style.height = '';
  }
  var pendingIdx = geminiChatTurns.push({ q: q, a: useAgy ? 'Thinking (agy)...' : (useSearch ? 'Searching...' : 'Thinking...') }) - 1;
  geminiPageIdx = pendingIdx;
  geminiBusy = true;
  renderGeminiMessages();

  var doc = getActiveDoc();
  var tab = getActiveTab(doc);

  runQaFollowup({
    doc: doc,
    tab: tab,
    turns: geminiChatTurns,
    pendingIdx: pendingIdx,
    q: q,
    useAgy: useAgy,
    webSearch: useSearch,
    apiKey: apiKey,
    agyConvId: popupAgyConvId,
    onConvId: function (cid) { popupAgyConvId = cid; },
    onToolUpdate: function () { renderGeminiMessages(); },
    onEdit: function () {
      lastEditSessions[doc.id] = {
        backend: useAgy ? 'agy' : 'gemini',
        agyConvId: popupAgyConvId || '',
        turns: clone(geminiChatTurns)
      };
    }
  }).then(function () {
    geminiBusy = false;
    renderGeminiMessages();
    if (isGeminiPopupOpen() && geminiQueuedPrompts.length > 0) {
      var nextItem = geminiQueuedPrompts.shift();
      renderPopupQueue();
      submitPopupFollowup(nextItem);
    } else if (isGeminiPopupOpen() && inp) {
      inp.focus();
    }
  });
}

function focusEditorBottom() {
  var tab = getActiveTab();
  if (!tab || !Array.isArray(tab.blocks) || tab.blocks.length === 0) { return; }
  var last = tab.blocks[tab.blocks.length - 1];
  if (!last || last.type !== 'text' || last.pendingAi) {
    last = { id: uid('b'), type: 'text', text: '', createdAt: Date.now() };
    tab.blocks.push(last);
    renderEditor();
  }
  focusBlock(last.id, 'end');
  var lastEl = document.querySelector('[data-block-id="' + last.id + '"]');
  if (lastEl && lastEl.scrollIntoView) {
    try { lastEl.scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }
}

/* ---------- Gemini Live Real-Time Voice Mode (BidiGenerateContent) ---------- */
var GEMINI_LIVE_MODEL_PRIMARY = 'models/gemini-4-live';
var GEMINI_LIVE_MODEL_FALLBACK = 'models/gemini-2.5-flash-native-audio-latest';
var GEMINI_LIVE_VOICE_NAME = 'Charon';

var geminiVoiceState = {
  active: false,
  ready: false,
  muted: false,
  ws: null,
  stream: null,
  captureCtx: null,
  playCtx: null,
  sourceNode: null,
  procNode: null,
  zeroGain: null,
  workletUrl: null,
  activeSources: [],
  nextPlayTime: 0,
  activeTurnIdx: -1,
  renderTimer: null,
  triedFallback: false
};

function getGeminiMicSvg(muted) {
  if (muted) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<line x1="2" y1="2" x2="22" y2="22"></line>' +
      '<path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"></path>' +
      '<path d="M5 10v2a7 7 0 0 0 12 5"></path>' +
      '<path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"></path>' +
      '<path d="M9 9v3a3 3 0 0 0 5.12 2.12"></path>' +
      '<line x1="12" y1="19" x2="12" y2="22"></line>' +
    '</svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="9" y="2" width="6" height="12" rx="3"></rect>' +
    '<path d="M5 10v2a7 7 0 0 0 14 0v-2"></path>' +
    '<line x1="12" y1="19" x2="12" y2="22"></line>' +
  '</svg>';
}

function setGeminiVoiceUi(stateName, statusText) {
  var bar = document.getElementById('gemini-voice-bar');
  var statusEl = document.getElementById('gemini-voice-status');
  var voiceBtn = document.getElementById('gemini-voice-btn');
  var topBtn = document.getElementById('voice-toggle-btn');
  var muteBtn = document.getElementById('gemini-voice-mute');
  if (bar) {
    bar.classList.toggle('is-visible', Boolean(stateName));
    bar.classList.remove('state-connecting', 'state-listening', 'state-speaking', 'state-muted', 'state-error');
    if (stateName) { bar.classList.add('state-' + stateName); }
  }
  if (statusEl && typeof statusText === 'string') {
    statusEl.textContent = statusText;
  }
  var on = Boolean(geminiVoiceState.active);
  if (voiceBtn) {
    voiceBtn.classList.toggle('is-active', on);
    voiceBtn.setAttribute('aria-label', on ? 'Stop Gemini Live voice (Alt+V)' : 'Start Gemini Live voice (Alt+V)');
    voiceBtn.setAttribute('title', on ? 'Stop Gemini Live voice (Alt+V)' : 'Start Gemini Live voice (Alt+V)');
  }
  if (topBtn) {
    topBtn.classList.toggle('is-active', on);
    topBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (muteBtn) {
    muteBtn.classList.toggle('is-muted', Boolean(geminiVoiceState.muted));
    muteBtn.setAttribute('aria-label', geminiVoiceState.muted ? 'Unmute microphone' : 'Mute microphone');
    muteBtn.setAttribute('title', geminiVoiceState.muted ? 'Unmute microphone' : 'Mute microphone');
    muteBtn.innerHTML = getGeminiMicSvg(Boolean(geminiVoiceState.muted));
  }
}

function geminiBytesToBase64(uint8) {
  var bin = '';
  var chunkSize = 8192;
  for (var i = 0; i < uint8.length; i += chunkSize) {
    var sub = uint8.subarray(i, Math.min(i + chunkSize, uint8.length));
    bin += String.fromCharCode.apply(null, sub);
  }
  return btoa(bin);
}

function geminiBase64ToBytes(b64) {
  var bin = atob(b64);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) { out[i] = bin.charCodeAt(i); }
  return out;
}

function downsampleTo16kInt16(float32, inRate) {
  var outRate = 16000;
  if (inRate === outRate) {
    var direct = new Int16Array(float32.length);
    for (var i = 0; i < float32.length; i++) {
      var s = Math.max(-1, Math.min(1, float32[i]));
      direct[i] = s < 0 ? s * 32768 : s * 32767;
    }
    return direct;
  }
  var ratio = inRate / outRate;
  var outLen = Math.floor(float32.length / ratio);
  var out = new Int16Array(outLen);
  for (var j = 0; j < outLen; j++) {
    var pos = j * ratio;
    var idx = Math.floor(pos);
    var frac = pos - idx;
    var a = float32[idx] || 0;
    var b = float32[Math.min(idx + 1, float32.length - 1)] || a;
    var val = Math.max(-1, Math.min(1, a + (b - a) * frac));
    out[j] = val < 0 ? val * 32768 : val * 32767;
  }
  return out;
}

function scheduleGeminiVoiceRender(immediate) {
  if (immediate) {
    if (geminiVoiceState.renderTimer) {
      clearTimeout(geminiVoiceState.renderTimer);
      geminiVoiceState.renderTimer = null;
    }
    renderGeminiMessages();
    return;
  }
  if (!geminiVoiceState.renderTimer) {
    geminiVoiceState.renderTimer = setTimeout(function () {
      geminiVoiceState.renderTimer = null;
      renderGeminiMessages();
    }, 220);
  }
}

function flushGeminiVoicePlayback() {
  var sources = geminiVoiceState.activeSources;
  geminiVoiceState.activeSources = [];
  for (var i = 0; i < sources.length; i++) {
    try { sources[i].stop(); } catch (e) {}
    try { sources[i].disconnect(); } catch (e2) {}
  }
  geminiVoiceState.nextPlayTime = 0;
  if (geminiVoiceState.active && geminiVoiceState.ready) {
    setGeminiVoiceUi(geminiVoiceState.muted ? 'muted' : 'listening', geminiVoiceState.muted ? 'Muted' : 'Listening');
  }
}

function playGeminiVoicePcmChunk(b64Data, mimeType) {
  var ctx = geminiVoiceState.playCtx;
  if (!ctx || !geminiVoiceState.active) { return; }
  if (ctx.state === 'suspended') { ctx.resume().catch(function () {}); }
  var rate = 24000;
  var rm = String(mimeType || '').match(/rate=(\d+)/);
  if (rm) {
    var parsedRate = parseInt(rm[1], 10);
    if (parsedRate >= 8000 && parsedRate <= 96000) { rate = parsedRate; }
  }
  var bytes = geminiBase64ToBytes(b64Data);
  var sampleCount = Math.floor(bytes.byteLength / 2);
  if (sampleCount <= 0) { return; }
  var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  var audioBuf = ctx.createBuffer(1, sampleCount, rate);
  var chan = audioBuf.getChannelData(0);
  for (var i = 0; i < sampleCount; i++) {
    chan[i] = view.getInt16(i * 2, true) / 32768;
  }
  var src = ctx.createBufferSource();
  src.buffer = audioBuf;
  src.connect(ctx.destination);
  var now = ctx.currentTime;
  var startAt = geminiVoiceState.nextPlayTime > now + 0.01 ? geminiVoiceState.nextPlayTime : now + 0.02;
  geminiVoiceState.nextPlayTime = startAt + audioBuf.duration;
  geminiVoiceState.activeSources.push(src);
  setGeminiVoiceUi('speaking', 'Speaking');
  src.onended = function () {
    var idx = geminiVoiceState.activeSources.indexOf(src);
    if (idx !== -1) { geminiVoiceState.activeSources.splice(idx, 1); }
    if (geminiVoiceState.activeSources.length === 0 && geminiVoiceState.active && geminiVoiceState.ready) {
      setGeminiVoiceUi(geminiVoiceState.muted ? 'muted' : 'listening', geminiVoiceState.muted ? 'Muted' : 'Listening');
    }
  };
  try { src.start(startAt); } catch (e) {}
}

function sendGeminiVoicePcm16(int16Arr) {
  var ws = geminiVoiceState.ws;
  if (!ws || ws.readyState !== 1 || !geminiVoiceState.ready || geminiVoiceState.muted) { return; }
  var bytes = new Uint8Array(int16Arr.buffer, int16Arr.byteOffset, int16Arr.byteLength);
  ws.send(JSON.stringify({
    realtimeInput: {
      audio: {
        mimeType: 'audio/pcm;rate=16000',
        data: geminiBytesToBase64(bytes)
      }
    }
  }));
}

function sendGeminiVoiceTextTurn(text) {
  var ws = geminiVoiceState.ws;
  if (!ws || ws.readyState !== 1 || !geminiVoiceState.ready) { return; }
  flushGeminiVoicePlayback();
  var idx = geminiChatTurns.push({ q: text, a: '', sources: [], backend: 'gemini' }) - 1;
  geminiVoiceState.activeTurnIdx = idx;
  geminiPageIdx = idx;
  scheduleGeminiVoiceRender(true);
  ws.send(JSON.stringify({
    clientContent: {
      turns: [{ role: 'user', parts: [{ text: text }] }],
      turnComplete: true
    }
  }));
}

function handleGeminiLiveMessage(obj) {
  if (!obj || typeof obj !== 'object') { return; }
  if (obj.setupComplete) {
    geminiVoiceState.ready = true;
    setGeminiVoiceUi(geminiVoiceState.muted ? 'muted' : 'listening', geminiVoiceState.muted ? 'Muted' : 'Listening');
    return;
  }
  var sc = obj.serverContent;
  if (!sc) { return; }

  if (sc.interrupted) {
    flushGeminiVoicePlayback();
    geminiVoiceState.activeTurnIdx = -1;
    scheduleGeminiVoiceRender(true);
  }

  if (sc.inputTranscription && sc.inputTranscription.text) {
    if (geminiVoiceState.activeTurnIdx < 0 || !geminiChatTurns[geminiVoiceState.activeTurnIdx] || geminiChatTurns[geminiVoiceState.activeTurnIdx].a) {
      geminiVoiceState.activeTurnIdx = geminiChatTurns.push({ q: '', a: '', sources: [], backend: 'gemini' }) - 1;
      geminiPageIdx = geminiVoiceState.activeTurnIdx;
    }
    geminiChatTurns[geminiVoiceState.activeTurnIdx].q += sc.inputTranscription.text;
    scheduleGeminiVoiceRender(false);
  }

  if (sc.outputTranscription && sc.outputTranscription.text) {
    if (geminiVoiceState.activeTurnIdx < 0 || !geminiChatTurns[geminiVoiceState.activeTurnIdx]) {
      geminiVoiceState.activeTurnIdx = geminiChatTurns.push({ q: '(Voice)', a: '', sources: [], backend: 'gemini' }) - 1;
      geminiPageIdx = geminiVoiceState.activeTurnIdx;
    }
    geminiChatTurns[geminiVoiceState.activeTurnIdx].a += sc.outputTranscription.text;
    scheduleGeminiVoiceRender(false);
  }

  if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
    for (var i = 0; i < sc.modelTurn.parts.length; i++) {
      var part = sc.modelTurn.parts[i];
      if (part && part.inlineData && part.inlineData.data && /^audio\/pcm/i.test(part.inlineData.mimeType || '')) {
        playGeminiVoicePcmChunk(part.inlineData.data, part.inlineData.mimeType);
      }
    }
  }

  if (sc.turnComplete) {
    geminiVoiceState.activeTurnIdx = -1;
    scheduleGeminiVoiceRender(true);
  }
}

function startGeminiMicCapture(stream) {
  var AudioCtx = window.AudioContext || window.webkitAudioContext;
  var ctx = new AudioCtx();
  geminiVoiceState.captureCtx = ctx;
  if (ctx.state === 'suspended') { ctx.resume().catch(function () {}); }
  var src = ctx.createMediaStreamSource(stream);
  geminiVoiceState.sourceNode = src;
  var zero = ctx.createGain();
  zero.gain.value = 0;
  geminiVoiceState.zeroGain = zero;

  function attachScriptFallback() {
    var sp = ctx.createScriptProcessor(4096, 1, 1);
    geminiVoiceState.procNode = sp;
    sp.onaudioprocess = function (ev) {
      if (!geminiVoiceState.active || !geminiVoiceState.ready || geminiVoiceState.muted) { return; }
      sendGeminiVoicePcm16(downsampleTo16kInt16(ev.inputBuffer.getChannelData(0), ctx.sampleRate));
    };
    src.connect(sp);
    sp.connect(zero);
    zero.connect(ctx.destination);
  }

  if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    var workletCode =
      'class GeminiPcmProcessor extends AudioWorkletProcessor {' +
        'constructor() { super(); this._buf = new Int16Array(1600); this._pos = 0; }' +
        'process(inputs) {' +
          'const inp = inputs[0] && inputs[0][0];' +
          'if (!inp) return true;' +
          'const ratio = sampleRate / 16000;' +
          'const outLen = Math.floor(inp.length / ratio);' +
          'for (let i = 0; i < outLen; i++) {' +
            'const p = i * ratio; const idx = Math.floor(p); const frac = p - idx;' +
            'const a = inp[idx] || 0; const b = inp[Math.min(idx + 1, inp.length - 1)] || a;' +
            'const v = Math.max(-1, Math.min(1, a + (b - a) * frac));' +
            'this._buf[this._pos++] = v < 0 ? v * 32768 : v * 32767;' +
            'if (this._pos >= this._buf.length) {' +
              'const chunk = this._buf; this._buf = new Int16Array(1600); this._pos = 0;' +
              'this.port.postMessage(chunk.buffer, [chunk.buffer]);' +
            '}' +
          '}' +
          'return true;' +
        '}' +
      '}' +
      'registerProcessor("gemini-pcm-processor", GeminiPcmProcessor);';
    var url = URL.createObjectURL(new Blob([workletCode], { type: 'application/javascript' }));
    geminiVoiceState.workletUrl = url;
    ctx.audioWorklet.addModule(url).then(function () {
      if (!geminiVoiceState.active || geminiVoiceState.captureCtx !== ctx) { return; }
      var node = new AudioWorkletNode(ctx, 'gemini-pcm-processor');
      geminiVoiceState.procNode = node;
      node.port.onmessage = function (ev) {
        if (!geminiVoiceState.active || !geminiVoiceState.ready || geminiVoiceState.muted) { return; }
        sendGeminiVoicePcm16(new Int16Array(ev.data));
      };
      src.connect(node);
      node.connect(zero);
      zero.connect(ctx.destination);
    }).catch(function () {
      if (geminiVoiceState.active && geminiVoiceState.captureCtx === ctx) { attachScriptFallback(); }
    });
  } else {
    attachScriptFallback();
  }
}

function connectGeminiLiveSocket(apiKey, modelName) {
  var wsUrl = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=' + encodeURIComponent(apiKey);
  var ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';
  geminiVoiceState.ws = ws;
  geminiVoiceState.ready = false;

  ws.onopen = function () {
    if (geminiVoiceState.ws !== ws || !geminiVoiceState.active) {
      try { ws.close(); } catch (e) {}
      return;
    }
    var doc = getActiveDoc();
    var tab = getActiveTab(doc);
    var srcCtx = formatAttachedSourcesForPrompt(doc);
    var sysPrompt =
      'You are a concise, direct spoken ML & math tutor helping the user with their current note. ' +
      'Always speak with a natural British English accent. ' +
      'Speak naturally in plain English: do not read raw LaTeX syntax aloud (say "x squared" or "theta" instead of dollar signs or backslashes). ' +
      'Keep answers brief (2 to 4 sentences) unless asked to go deeper.\n\n' +
      (srcCtx ? (srcCtx + '\n\n') : '') +
      serializeTabForAi(doc, tab);

    var speechCfg = { voiceConfig: { prebuiltVoiceConfig: { voiceName: GEMINI_LIVE_VOICE_NAME } } };
    if (modelName === GEMINI_LIVE_MODEL_PRIMARY) {
      speechCfg.languageCode = 'en-GB';
    }

    ws.send(JSON.stringify({
      setup: {
        model: modelName,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: speechCfg
        },
        systemInstruction: { parts: [{ text: sysPrompt }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {}
      }
    }));
  };

  ws.onmessage = function (ev) {
    if (geminiVoiceState.ws !== ws || !geminiVoiceState.active) { return; }
    var parseText = function (txt) {
      try { handleGeminiLiveMessage(JSON.parse(txt)); } catch (e) {}
    };
    if (typeof ev.data === 'string') {
      parseText(ev.data);
    } else if (ev.data instanceof ArrayBuffer) {
      parseText(new TextDecoder('utf-8').decode(new Uint8Array(ev.data)));
    } else if (ev.data && typeof ev.data.text === 'function') {
      ev.data.text().then(parseText).catch(function () {});
    }
  };

  ws.onerror = function () {
    if (geminiVoiceState.ws !== ws || !geminiVoiceState.active) { return; }
    setGeminiVoiceUi('error', 'Connection error');
  };

  ws.onclose = function (ev) {
    if (geminiVoiceState.ws !== ws) { return; }
    var wasReady = geminiVoiceState.ready;
    geminiVoiceState.ws = null;
    geminiVoiceState.ready = false;
    if (!geminiVoiceState.active) { return; }
    var reason = (ev && ev.reason) ? ev.reason : '';
    if (!wasReady && !geminiVoiceState.triedFallback && modelName === GEMINI_LIVE_MODEL_PRIMARY && !/api key|unauthenticated|permission/i.test(reason)) {
      geminiVoiceState.triedFallback = true;
      setGeminiVoiceUi('connecting', 'Retrying live model...');
      connectGeminiLiveSocket(apiKey, GEMINI_LIVE_MODEL_FALLBACK);
      return;
    }
    stopGeminiVoice(reason || ('Disconnected (' + (ev ? ev.code : 0) + ')'));
  };
}

function startGeminiVoice() {
  if (geminiVoiceState.active) { return; }
  var ov = document.getElementById('gemini-ask-overlay');
  if (ov && !ov.classList.contains('open')) {
    captureEditorFocus();
    ov.classList.add('open');
    renderGeminiMessages();
  }
  var apiKey = getGeminiApiKey();
  if (!apiKey) {
    var entered = window.prompt('Paste your Gemini API key (saved ONLY to localStorage):', '');
    if (!entered || !entered.trim()) { return; }
    apiKey = entered.trim();
    setGeminiApiKey(apiKey);
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setGeminiVoiceUi('error', 'Mic requires HTTPS or localhost');
    return;
  }
  var AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    setGeminiVoiceUi('error', 'Web Audio not supported');
    return;
  }

  geminiVoiceState.active = true;
  geminiVoiceState.ready = false;
  geminiVoiceState.muted = false;
  geminiVoiceState.triedFallback = false;
  geminiVoiceState.activeTurnIdx = -1;
  geminiVoiceState.nextPlayTime = 0;

  var playCtx = new AudioCtx();
  geminiVoiceState.playCtx = playCtx;
  if (playCtx.state === 'suspended') { playCtx.resume().catch(function () {}); }

  setGeminiVoiceUi('connecting', 'Connecting...');

  navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  }).then(function (stream) {
    if (!geminiVoiceState.active) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      return;
    }
    geminiVoiceState.stream = stream;
    startGeminiMicCapture(stream);
    connectGeminiLiveSocket(apiKey, GEMINI_LIVE_MODEL_PRIMARY);
  }).catch(function (err) {
    var msg = (err && err.name === 'NotAllowedError')
      ? 'Mic permission denied'
      : ((err && err.message) ? err.message : 'Mic unavailable');
    stopGeminiVoice(msg);
  });
}

function stopGeminiVoice(errorMessage) {
  geminiVoiceState.active = false;
  geminiVoiceState.ready = false;
  geminiVoiceState.muted = false;
  geminiVoiceState.activeTurnIdx = -1;
  if (geminiVoiceState.renderTimer) {
    clearTimeout(geminiVoiceState.renderTimer);
    geminiVoiceState.renderTimer = null;
  }
  flushGeminiVoicePlayback();
  if (geminiVoiceState.ws) {
    var ws = geminiVoiceState.ws;
    geminiVoiceState.ws = null;
    try { ws.close(); } catch (e) {}
  }
  if (geminiVoiceState.procNode) { try { geminiVoiceState.procNode.disconnect(); } catch (e) {} geminiVoiceState.procNode = null; }
  if (geminiVoiceState.sourceNode) { try { geminiVoiceState.sourceNode.disconnect(); } catch (e) {} geminiVoiceState.sourceNode = null; }
  if (geminiVoiceState.zeroGain) { try { geminiVoiceState.zeroGain.disconnect(); } catch (e) {} geminiVoiceState.zeroGain = null; }
  if (geminiVoiceState.workletUrl) { try { URL.revokeObjectURL(geminiVoiceState.workletUrl); } catch (e) {} geminiVoiceState.workletUrl = null; }
  if (geminiVoiceState.stream) {
    geminiVoiceState.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
    geminiVoiceState.stream = null;
  }
  if (geminiVoiceState.captureCtx) { try { geminiVoiceState.captureCtx.close(); } catch (e) {} geminiVoiceState.captureCtx = null; }
  if (geminiVoiceState.playCtx) { try { geminiVoiceState.playCtx.close(); } catch (e) {} geminiVoiceState.playCtx = null; }
  if (errorMessage) {
    setGeminiVoiceUi('error', errorMessage);
  } else {
    setGeminiVoiceUi('', '');
  }
}

function toggleGeminiVoiceMute() {
  if (!geminiVoiceState.active) { return; }
  geminiVoiceState.muted = !geminiVoiceState.muted;
  if (geminiVoiceState.ready) {
    if (geminiVoiceState.activeSources.length > 0 && !geminiVoiceState.muted) {
      setGeminiVoiceUi('speaking', 'Speaking');
    } else {
      setGeminiVoiceUi(geminiVoiceState.muted ? 'muted' : 'listening', geminiVoiceState.muted ? 'Muted' : 'Listening');
    }
  } else {
    setGeminiVoiceUi('connecting', 'Connecting...');
  }
}

function toggleGeminiVoice() {
  if (geminiVoiceState.active) {
    stopGeminiVoice();
  } else {
    startGeminiVoice();
  }
}

window.addEventListener('pagehide', function () {
  if (geminiVoiceState.active) { stopGeminiVoice(); }
});
