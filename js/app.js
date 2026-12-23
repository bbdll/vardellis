/* Vardellis UI: virtual list, search, filters, histogram, detail. */
(function () {
  window.__jsErrors = [];
  window.addEventListener("error", function (e) {
    window.__jsErrors.push(e.message || "error");
  });
  const P = window.VardellisParse;
  const S = window.VardellisSamples;
  const STORE_RULES = "vardellis.highlights";
  const STORE_MARKS = "vardellis.bookmarks";
  const STORE_PREFS = "vardellis.prefs";
  const OVERSCAN = 12;
  const DISPLAY_CAP = 4000;

  const state = {
    name: "",
    bytes: null,
    file: null,
    encoding: "utf-8",
    encodingNote: "",
    ending: "LF",
    lines: [],
    parsed: [],
    view: [],
    selected: -1,
    search: { q: "", caseSensitive: false, regex: false, wholeWord: false, compiled: null, hits: [], hitIndex: -1 },
    grep: "",
    hide: "",
    levels: { TRACE: true, DEBUG: true, INFO: true, WARN: true, ERROR: true },
    timeFrom: NaN,
    timeTo: NaN,
    wrap: false,
    follow: false,
    fontSize: 13,
    rules: [],
    bookmarks: [],
    heights: null,
    offsets: null,
    followTimer: 0,
    yearHint: 2026,
  };

  const el = {
    fileMeta: document.getElementById("fileMeta"),
    openBtn: document.getElementById("openBtn"),
    fileInput: document.getElementById("fileInput"),
    sampleSel: document.getElementById("sampleSel"),
    encodingSel: document.getElementById("encodingSel"),
    wrapBtn: document.getElementById("wrapBtn"),
    followBtn: document.getElementById("followBtn"),
    fontDown: document.getElementById("fontDown"),
    fontUp: document.getElementById("fontUp"),
    searchInput: document.getElementById("searchInput"),
    caseBtn: document.getElementById("caseBtn"),
    regexBtn: document.getElementById("regexBtn"),
    wordBtn: document.getElementById("wordBtn"),
    matchCount: document.getElementById("matchCount"),
    prevBtn: document.getElementById("prevBtn"),
    nextBtn: document.getElementById("nextBtn"),
    topBtn: document.getElementById("topBtn"),
    bottomBtn: document.getElementById("bottomBtn"),
    gotoBtn: document.getElementById("gotoBtn"),
    grepInput: document.getElementById("grepInput"),
    hideInput: document.getElementById("hideInput"),
    levelFilters: document.getElementById("levelFilters"),
    timeFrom: document.getElementById("timeFrom"),
    timeTo: document.getElementById("timeTo"),
    viewport: document.getElementById("viewport"),
    sizer: document.getElementById("sizer"),
    empty: document.getElementById("empty"),
    ruler: document.getElementById("ruler"),
    rulerCanvas: document.getElementById("rulerCanvas"),
    histCanvas: document.getElementById("histCanvas"),
    levelSum: document.getElementById("levelSum"),
    dLine: document.getElementById("dLine"),
    dTime: document.getElementById("dTime"),
    dLevel: document.getElementById("dLevel"),
    dLogger: document.getElementById("dLogger"),
    dMessage: document.getElementById("dMessage"),
    dJson: document.getElementById("dJson"),
    copyBtn: document.getElementById("copyBtn"),
    bookmarkBtn: document.getElementById("bookmarkBtn"),
    ruleForm: document.getElementById("ruleForm"),
    ruleTerm: document.getElementById("ruleTerm"),
    ruleStyle: document.getElementById("ruleStyle"),
    ruleList: document.getElementById("ruleList"),
    bookmarkList: document.getElementById("bookmarkList"),
    encodingNote: document.getElementById("encodingNote"),
    stLines: document.getElementById("stLines"),
    stShown: document.getElementById("stShown"),
    stEnc: document.getElementById("stEnc"),
    stEnd: document.getElementById("stEnd"),
    stMarks: document.getElementById("stMarks"),
    dropOverlay: document.getElementById("dropOverlay"),
    gotoDialog: document.getElementById("gotoDialog"),
    gotoForm: document.getElementById("gotoForm"),
    gotoInput: document.getElementById("gotoInput"),
    selftestBox: document.getElementById("selftestBox"),
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* quota or private mode */
    }
  }

  function rowBase() {
    return Math.max(18, Math.round(state.fontSize * 1.7));
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function fileKey() {
    return state.name || "untitled";
  }

  function currentMarks() {
    return state.bookmarks.filter(function (b) { return b.file === fileKey(); });
  }

  function isBookmarked(lineIndex) {
    const marks = currentMarks();
    for (let i = 0; i < marks.length; i++) if (marks[i].line === lineIndex) return true;
    return false;
  }

  function parseAll() {
    const n = state.lines.length;
    state.parsed = new Array(n);
    for (let i = 0; i < n; i++) state.parsed[i] = P.parseLine(state.lines[i], state.yearHint);
  }

  function inTimeRange(p) {
    if (Number.isNaN(state.timeFrom) && Number.isNaN(state.timeTo)) return true;
    if (Number.isNaN(p.tsMs)) return false;
    if (!Number.isNaN(state.timeFrom) && p.tsMs < state.timeFrom) return false;
    if (!Number.isNaN(state.timeTo) && p.tsMs > state.timeTo) return false;
    return true;
  }

  function rebuildView() {
    const grep = P.compileQuery(state.grep, { caseSensitive: false, regex: false, wholeWord: false });
    const hide = P.compileQuery(state.hide, { caseSensitive: false, regex: false, wholeWord: false });
    const view = [];
    for (let i = 0; i < state.lines.length; i++) {
      const p = state.parsed[i];
      const level = p.level || "";
      if (level && state.levels[level] === false) continue;
      if (!inTimeRange(p)) continue;
      const line = state.lines[i];
      if (!grep.empty && grep.ok && !grep.test(line)) continue;
      if (!hide.empty && hide.ok && hide.test(line)) continue;
      view.push(i);
    }
    state.view = view;
    rebuildHeights();
    runSearch(false);
    renderAll();
  }

  function rebuildHeights() {
    const n = state.view.length;
    state.heights = new Float32Array(n);
    state.offsets = new Float32Array(n + 1);
    const h = rowBase();
    for (let i = 0; i < n; i++) {
      state.heights[i] = h;
      state.offsets[i + 1] = state.offsets[i] + h;
    }
  }

  function totalHeight() {
    if (!state.offsets || state.view.length === 0) return 0;
    return state.offsets[state.view.length];
  }

  function indexAtOffset(y) {
    const n = state.view.length;
    if (!n) return 0;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (state.offsets[mid + 1] <= y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function runSearch(jump) {
    const compiled = P.compileQuery(state.search.q, state.search);
    state.search.compiled = compiled;
    const hits = [];
    if (compiled.ok && !compiled.empty) {
      for (let v = 0; v < state.view.length; v++) {
        const lineIndex = state.view[v];
        const found = compiled.findAll(state.lines[lineIndex]);
        for (let k = 0; k < found.length; k++) {
          hits.push({ view: v, line: lineIndex, start: found[k].start, end: found[k].end });
        }
      }
    }
    state.search.hits = hits;
    if (!hits.length) state.search.hitIndex = -1;
    else if (state.search.hitIndex < 0 || state.search.hitIndex >= hits.length) state.search.hitIndex = 0;
    updateMatchCount(compiled);
    if (jump && hits.length) goToHit(state.search.hitIndex);
    drawRuler();
    renderVisible();
  }

  function updateMatchCount(compiled) {
    if (compiled && !compiled.ok) {
      el.matchCount.textContent = "Bad regex";
      return;
    }
    const n = state.search.hits.length;
    const i = n ? state.search.hitIndex + 1 : 0;
    el.matchCount.innerHTML = "<strong>" + i + "</strong> / " + n;
  }

  function goToHit(i) {
    const hits = state.search.hits;
    if (!hits.length) return;
    const idx = ((i % hits.length) + hits.length) % hits.length;
    state.search.hitIndex = idx;
    const hit = hits[idx];
    selectLine(hit.line, true);
    updateMatchCount(state.search.compiled);
  }

  function viewIndexOfLine(lineIndex) {
    const view = state.view;
    let lo = 0;
    let hi = view.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (view[mid] === lineIndex) return mid;
      if (view[mid] < lineIndex) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  function scrollToViewIndex(v) {
    if (v < 0 || !state.offsets) return;
    const top = state.offsets[v];
    const h = state.heights[v];
    const vp = el.viewport;
    if (top < vp.scrollTop) vp.scrollTop = top;
    else if (top + h > vp.scrollTop + vp.clientHeight) vp.scrollTop = top + h - vp.clientHeight;
  }

  function selectLine(lineIndex, scroll) {
    state.selected = lineIndex;
    const v = viewIndexOfLine(lineIndex);
    if (scroll && v >= 0) scrollToViewIndex(v);
    renderVisible();
    renderDetail();
  }

  function jumpToLineNumber(num) {
    const lineIndex = Math.max(1, Math.min(state.lines.length, num | 0)) - 1;
    if (lineIndex < 0 || !state.lines.length) return;
    let v = viewIndexOfLine(lineIndex);
    if (v < 0) {
      state.grep = "";
      state.hide = "";
      el.grepInput.value = "";
      el.hideInput.value = "";
      P.LEVELS.forEach(function (lv) { state.levels[lv] = true; });
      state.timeFrom = NaN;
      state.timeTo = NaN;
      el.timeFrom.value = "";
      el.timeTo.value = "";
      syncLevelButtons();
      rebuildView();
      v = viewIndexOfLine(lineIndex);
    }
    selectLine(lineIndex, true);
  }

  function displayText(line) {
    if (line.length <= DISPLAY_CAP) return line;
    return line.slice(0, DISPLAY_CAP) + " …";
  }

  function wrapAllRules(raw, searchCompiled, lineIndex) {
    const marks = [];
    if (searchCompiled && searchCompiled.ok && !searchCompiled.empty) {
      searchCompiled.findAll(raw).forEach(function (h) {
        marks.push({ start: h.start, end: h.end, kind: "search" });
      });
    }
    state.rules.forEach(function (rule, ri) {
      const re = P.compileQuery(rule.term, { caseSensitive: false });
      if (!re.ok || re.empty) return;
      re.findAll(raw).forEach(function (h) {
        marks.push({ start: h.start, end: h.end, kind: "rule", style: rule.style, ri: ri });
      });
    });
    const current = state.search.hits[state.search.hitIndex];
    const cuts = [0, raw.length];
    marks.forEach(function (m) {
      cuts.push(m.start, m.end);
    });
    cuts.sort(function (a, b) { return a - b; });
    const uniq = [];
    for (let i = 0; i < cuts.length; i++) if (i === 0 || cuts[i] !== cuts[i - 1]) uniq.push(cuts[i]);
    let html = "";
    for (let i = 0; i < uniq.length - 1; i++) {
      const a = uniq[i];
      const b = uniq[i + 1];
      if (a === b) continue;
      const cls = [];
      let isMark = false;
      let isCur = false;
      marks.forEach(function (m) {
        if (m.start <= a && m.end >= b) {
          if (m.kind === "search") {
            isMark = true;
            if (current && current.line === lineIndex && current.start === m.start && current.end === m.end) isCur = true;
          } else cls.push("hl-" + m.style);
        }
      });
      const text = escapeHtml(raw.slice(a, b));
      if (isMark) html += '<mark class="' + (isCur ? "current" : "") + '">' + text + "</mark>";
      else if (cls.length) html += '<span class="' + cls.join(" ") + '">' + text + "</span>";
      else html += text;
    }
    return html;
  }

  function renderVisible() {
    const vp = el.viewport;
    const n = state.view.length;
    el.sizer.style.height = Math.max(totalHeight(), vp.clientHeight) + "px";
    const existing = el.sizer.querySelectorAll(".row");
    for (let i = 0; i < existing.length; i++) existing[i].remove();
    if (!n) return;
    const start = Math.max(0, indexAtOffset(vp.scrollTop) - OVERSCAN);
    let end = start;
    const limit = vp.scrollTop + vp.clientHeight;
    while (end < n && state.offsets[end] < limit) end++;
    end = Math.min(n, end + OVERSCAN);
    const frag = document.createDocumentFragment();
    for (let v = start; v < end; v++) {
      const lineIndex = state.view[v];
      const p = state.parsed[lineIndex];
      const row = document.createElement("div");
      row.className = "row" + (state.wrap ? " wrap" : "") + (state.selected === lineIndex ? " selected" : "") + (isBookmarked(lineIndex) ? " bookmarked" : "");
      row.style.transform = "translateY(" + state.offsets[v] + "px)";
      row.style.height = state.wrap ? "auto" : state.heights[v] + "px";
      row.dataset.view = String(v);
      row.dataset.line = String(lineIndex);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", state.selected === lineIndex ? "true" : "false");
      const ln = document.createElement("span");
      ln.className = "ln";
      ln.textContent = String(lineIndex + 1);
      const badge = document.createElement("span");
      badge.className = "badge" + (p.level ? " " + p.level : "");
      badge.textContent = p.level || "";
      const txt = document.createElement("span");
      txt.className = "txt";
      txt.innerHTML = wrapAllRules(displayText(state.lines[lineIndex]), state.search.compiled, lineIndex);
      row.appendChild(ln);
      row.appendChild(badge);
      row.appendChild(txt);
      frag.appendChild(row);
    }
    el.sizer.appendChild(frag);
    if (state.wrap) measureVisible();
  }

  function measureVisible() {
    const rows = el.sizer.querySelectorAll(".row");
    let changed = false;
    for (let i = 0; i < rows.length; i++) {
      const v = +rows[i].dataset.view;
      const h = Math.max(rowBase(), Math.ceil(rows[i].getBoundingClientRect().height));
      if (Math.abs(state.heights[v] - h) > 0.5) {
        state.heights[v] = h;
        changed = true;
      }
    }
    if (!changed) return;
    state.offsets[0] = 0;
    for (let i = 0; i < state.view.length; i++) state.offsets[i + 1] = state.offsets[i] + state.heights[i];
    el.sizer.style.height = Math.max(totalHeight(), el.viewport.clientHeight) + "px";
    const again = el.sizer.querySelectorAll(".row");
    for (let i = 0; i < again.length; i++) {
      const v = +again[i].dataset.view;
      again[i].style.transform = "translateY(" + state.offsets[v] + "px)";
    }
  }

  function renderDetail() {
    if (state.selected < 0 || !state.lines[state.selected]) {
      el.dLine.textContent = "None selected";
      el.dTime.textContent = "";
      el.dLevel.textContent = "";
      el.dLogger.textContent = "";
      el.dMessage.textContent = "";
      el.dJson.hidden = true;
      return;
    }
    const i = state.selected;
    const p = state.parsed[i];
    el.dLine.textContent = String(i + 1);
    el.dTime.textContent = p.timestamp || "none";
    el.dLevel.textContent = p.level || "none";
    el.dLogger.textContent = p.logger || "none";
    el.dMessage.textContent = p.message || state.lines[i];
    if (p.json) {
      el.dJson.hidden = false;
      el.dJson.textContent = JSON.stringify(p.json, null, 2);
    } else {
      el.dJson.hidden = true;
    }
    el.bookmarkBtn.textContent = isBookmarked(i) ? "Remove bookmark" : "Bookmark";
  }

  function renderRules() {
    el.ruleList.innerHTML = "";
    if (!state.rules.length) {
      el.ruleList.innerHTML = '<p class="hint">No highlight rules.</p>';
      return;
    }
    state.rules.forEach(function (rule, i) {
      const row = document.createElement("div");
      row.className = "rule-item";
      const label = document.createElement("span");
      label.className = "hl-" + rule.style;
      label.textContent = rule.term + " · " + rule.style;
      const del = document.createElement("button");
      del.className = "btn";
      del.type = "button";
      del.textContent = "Remove";
      del.addEventListener("click", function () {
        state.rules.splice(i, 1);
        saveJson(STORE_RULES, state.rules);
        renderRules();
        renderVisible();
      });
      row.appendChild(label);
      row.appendChild(del);
      el.ruleList.appendChild(row);
    });
  }

  function renderBookmarks() {
    const marks = currentMarks();
    el.stMarks.textContent = String(marks.length);
    el.bookmarkList.innerHTML = "";
    if (!marks.length) {
      el.bookmarkList.innerHTML = '<p class="hint">No bookmarks yet.</p>';
      return;
    }
    marks.forEach(function (b) {
      const row = document.createElement("div");
      row.className = "bookmark-item";
      const btn = document.createElement("button");
      btn.className = "linkish";
      btn.type = "button";
      btn.textContent = "Line " + (b.line + 1);
      btn.addEventListener("click", function () { jumpToLineNumber(b.line + 1); });
      const del = document.createElement("button");
      del.className = "btn";
      del.type = "button";
      del.textContent = "Remove";
      del.addEventListener("click", function () {
        state.bookmarks = state.bookmarks.filter(function (x) { return !(x.file === b.file && x.line === b.line); });
        saveJson(STORE_MARKS, state.bookmarks);
        renderBookmarks();
        renderVisible();
      });
      row.appendChild(btn);
      row.appendChild(del);
      el.bookmarkList.appendChild(row);
    });
  }

  function renderStatus() {
    el.stLines.textContent = String(state.lines.length);
    el.stShown.textContent = String(state.view.length);
    el.stEnc.textContent = state.encoding + (state.encodingNote ? "" : "");
    el.stEnd.textContent = state.ending;
    el.fileMeta.textContent = state.name
      ? state.name + " · " + state.lines.length + " lines"
      : "No file open";
    el.encodingNote.textContent = state.encodingNote || "Encoding is detected from the bytes. Override it above if characters look wrong.";
    el.empty.hidden = state.lines.length > 0;
  }

  function renderLevelSum() {
    const counts = { TRACE: 0, DEBUG: 0, INFO: 0, WARN: 0, ERROR: 0, NONE: 0 };
    for (let i = 0; i < state.parsed.length; i++) {
      const lv = state.parsed[i].level;
      if (lv && counts[lv] != null) counts[lv]++;
      else counts.NONE++;
    }
    el.levelSum.innerHTML =
      "<span>ERROR</span><span>" + counts.ERROR + "</span>" +
      "<span>WARN</span><span>" + counts.WARN + "</span>" +
      "<span>INFO</span><span>" + counts.INFO + "</span>" +
      "<span>DEBUG</span><span>" + counts.DEBUG + "</span>" +
      "<span>TRACE</span><span>" + counts.TRACE + "</span>" +
      "<span>NONE</span><span>" + counts.NONE + "</span>";
  }

  function drawHistogram() {
    const canvas = el.histCanvas;
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(rect.width));
    const h = 108;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#050505";
    ctx.fillRect(0, 0, w, h);
    const times = [];
    for (let i = 0; i < state.parsed.length; i++) {
      if (!Number.isNaN(state.parsed[i].tsMs)) times.push(i);
    }
    canvas._bins = [];
    if (times.length < 2) {
      ctx.fillStyle = "#8a8a8a";
      ctx.font = "11px ui-monospace, monospace";
      ctx.fillText(times.length ? "Not enough timestamps for a range" : "No timestamps in this file", 10, 54);
      return;
    }
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < times.length; i++) {
      const t = state.parsed[times[i]].tsMs;
      if (t < min) min = t;
      if (t > max) max = t;
    }
    if (min === max) max = min + 1;
    const bins = Math.max(24, Math.min(80, Math.floor(w / 10)));
    const total = new Array(bins).fill(0);
    const err = new Array(bins).fill(0);
    const firstLine = new Array(bins).fill(-1);
    for (let i = 0; i < times.length; i++) {
      const line = times[i];
      const t = state.parsed[line].tsMs;
      let b = Math.floor(((t - min) / (max - min)) * bins);
      if (b >= bins) b = bins - 1;
      total[b]++;
      if (state.parsed[line].level === "ERROR") err[b]++;
      if (firstLine[b] < 0) firstLine[b] = line;
    }
    let peak = 1;
    for (let i = 0; i < bins; i++) if (total[i] > peak) peak = total[i];
    const padL = 8;
    const padR = 8;
    const padT = 22;
    const padB = 16;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const bw = plotW / bins;
    canvas._bins = [];
    for (let i = 0; i < bins; i++) {
      const x = padL + i * bw;
      const eh = (err[i] / peak) * plotH;
      const nh = ((total[i] - err[i]) / peak) * plotH;
      ctx.fillStyle = "#9a9a9a";
      ctx.fillRect(x + 1, padT + plotH - nh - eh, Math.max(1, bw - 2), nh);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x + 1, padT + plotH - eh, Math.max(1, bw - 2), eh);
      canvas._bins.push({ x: x, w: bw, line: firstLine[i], t0: min + (i / bins) * (max - min) });
    }
    ctx.fillStyle = "#8a8a8a";
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillText(formatClock(min), padL, h - 5);
    const endLabel = formatClock(max);
    ctx.fillText(endLabel, w - padR - ctx.measureText(endLabel).width, h - 5);
  }

  function formatClock(ms) {
    const d = new Date(ms);
    return pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes()) + ":" + pad2(d.getUTCSeconds());
  }

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function drawRuler() {
    const canvas = el.rulerCanvas;
    const h = el.viewport.clientHeight || 400;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(10 * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = "10px";
    canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#080808";
    ctx.fillRect(0, 0, 10, h);
    const n = Math.max(1, state.view.length);
    for (let i = 0; i < state.view.length; i++) {
      if (state.parsed[state.view[i]].level === "ERROR") {
        const y = (i / n) * h;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(1, y, 8, 2);
      }
    }
    ctx.fillStyle = "#8a8a8a";
    const seen = {};
    for (let i = 0; i < state.search.hits.length; i++) {
      const v = state.search.hits[i].view;
      if (seen[v]) continue;
      seen[v] = 1;
      const y = (v / n) * h;
      ctx.fillRect(3, y, 4, 2);
    }
  }

  function renderAll() {
    renderStatus();
    renderLevelSum();
    drawHistogram();
    drawRuler();
    renderVisible();
    renderDetail();
    renderBookmarks();
    renderRules();
  }

  function applyPrefs() {
    document.documentElement.style.setProperty("--font-size", state.fontSize + "px");
    document.documentElement.style.setProperty("--row", rowBase() + "px");
    el.wrapBtn.setAttribute("aria-pressed", state.wrap ? "true" : "false");
    el.followBtn.setAttribute("aria-pressed", state.follow ? "true" : "false");
  }

  function decodeAndLoad(bytes, name, file) {
    state.bytes = bytes;
    state.file = file || null;
    state.name = name || "untitled";
    const choice = el.encodingSel.value;
    let encoding;
    let note;
    if (choice === "auto") {
      const det = P.detectEncoding(bytes);
      encoding = det.encoding;
      note = det.note;
    } else {
      encoding = choice;
      note = "Manual encoding: " + choice;
    }
    const text = P.decodeBytes(bytes, encoding);
    const ending = P.detectLineEnding(text);
    state.encoding = encoding;
    state.encodingNote = note;
    state.ending = ending.label;
    state.lines = P.splitLines(text);
    parseAll();
    state.selected = state.lines.length ? 0 : -1;
    state.search.hitIndex = -1;
    rebuildView();
    if (state.follow) startFollow();
  }

  function loadTextSample(kind) {
    const fn = S[kind];
    if (!fn) return;
    const text = fn();
    const bytes = new TextEncoder().encode(text);
    el.encodingSel.value = "auto";
    decodeAndLoad(bytes, kind + ".sample.log", null);
  }

  function readFile(file) {
    const reader = new FileReader();
    reader.onload = function () {
      const bytes = new Uint8Array(reader.result);
      decodeAndLoad(bytes, file.name, file);
    };
    reader.readAsArrayBuffer(file);
  }

  function startFollow() {
    stopFollow();
    if (!state.file) return;
    state.followTimer = window.setInterval(function () {
      if (!state.follow || !state.file) return;
      const reader = new FileReader();
      reader.onload = function () {
        const bytes = new Uint8Array(reader.result);
        if (!state.bytes || bytes.length === state.bytes.length) return;
        const oldLen = state.lines.length;
        decodeAndLoad(bytes, state.file.name, state.file);
        if (state.lines.length > oldLen) {
          el.viewport.scrollTop = totalHeight();
          selectLine(state.lines.length - 1, true);
        }
      };
      reader.readAsArrayBuffer(state.file);
    }, 1500);
  }

  function stopFollow() {
    if (state.followTimer) {
      clearInterval(state.followTimer);
      state.followTimer = 0;
    }
  }

  function syncLevelButtons() {
    const buttons = el.levelFilters.querySelectorAll("button");
    for (let i = 0; i < buttons.length; i++) {
      const lv = buttons[i].dataset.level;
      buttons[i].setAttribute("aria-pressed", state.levels[lv] ? "true" : "false");
    }
  }

  function buildLevelFilters() {
    P.LEVELS.forEach(function (lv) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lvl-toggle";
      b.dataset.level = lv;
      b.textContent = lv;
      b.setAttribute("aria-pressed", "true");
      b.addEventListener("click", function () {
        state.levels[lv] = !state.levels[lv];
        syncLevelButtons();
        rebuildView();
      });
      el.levelFilters.appendChild(b);
    });
  }

  function localInputToMs(value) {
    if (!value) return NaN;
    const t = Date.parse(value);
    return Number.isNaN(t) ? NaN : t;
  }

  function bind() {
    el.openBtn.addEventListener("click", function () { el.fileInput.click(); });
    el.fileInput.addEventListener("change", function () {
      if (el.fileInput.files && el.fileInput.files[0]) readFile(el.fileInput.files[0]);
    });
    el.sampleSel.addEventListener("change", function () {
      if (el.sampleSel.value) loadTextSample(el.sampleSel.value);
    });
    document.querySelectorAll("[data-sample]").forEach(function (btn) {
      btn.addEventListener("click", function () { loadTextSample(btn.getAttribute("data-sample")); });
    });
    el.encodingSel.addEventListener("change", function () {
      if (state.bytes) decodeAndLoad(state.bytes, state.name, state.file);
    });
    el.wrapBtn.addEventListener("click", function () {
      state.wrap = !state.wrap;
      applyPrefs();
      rebuildHeights();
      renderVisible();
    });
    el.followBtn.addEventListener("click", function () {
      state.follow = !state.follow;
      applyPrefs();
      if (state.follow) startFollow();
      else stopFollow();
    });
    el.fontDown.addEventListener("click", function () {
      state.fontSize = Math.max(11, state.fontSize - 1);
      applyPrefs();
      rebuildHeights();
      renderVisible();
    });
    el.fontUp.addEventListener("click", function () {
      state.fontSize = Math.min(18, state.fontSize + 1);
      applyPrefs();
      rebuildHeights();
      renderVisible();
    });
    let searchTimer = 0;
    el.searchInput.addEventListener("input", function () {
      state.search.q = el.searchInput.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { runSearch(true); }, 80);
    });
    el.searchInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        goToHit(state.search.hitIndex + (e.shiftKey ? -1 : 1));
      }
    });
    function toggleSearchFlag(btn, key) {
      btn.addEventListener("click", function () {
        state.search[key] = !state.search[key];
        btn.setAttribute("aria-pressed", state.search[key] ? "true" : "false");
        runSearch(true);
      });
    }
    toggleSearchFlag(el.caseBtn, "caseSensitive");
    toggleSearchFlag(el.regexBtn, "regex");
    toggleSearchFlag(el.wordBtn, "wholeWord");
    el.prevBtn.addEventListener("click", function () { goToHit(state.search.hitIndex - 1); });
    el.nextBtn.addEventListener("click", function () { goToHit(state.search.hitIndex + 1); });
    el.topBtn.addEventListener("click", function () {
      el.viewport.scrollTop = 0;
      if (state.view.length) selectLine(state.view[0], false);
    });
    el.bottomBtn.addEventListener("click", function () {
      el.viewport.scrollTop = totalHeight();
      if (state.view.length) selectLine(state.view[state.view.length - 1], true);
    });
    el.gotoBtn.addEventListener("click", openGoto);
    el.gotoForm.addEventListener("submit", function (e) {
      const n = parseInt(el.gotoInput.value, 10);
      if (n) jumpToLineNumber(n);
    });
    let filterTimer = 0;
    function onFilterInput() {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(function () {
        state.grep = el.grepInput.value;
        state.hide = el.hideInput.value;
        rebuildView();
      }, 100);
    }
    el.grepInput.addEventListener("input", onFilterInput);
    el.hideInput.addEventListener("input", onFilterInput);
    el.timeFrom.addEventListener("change", function () {
      state.timeFrom = localInputToMs(el.timeFrom.value);
      rebuildView();
    });
    el.timeTo.addEventListener("change", function () {
      state.timeTo = localInputToMs(el.timeTo.value);
      rebuildView();
    });
    el.viewport.addEventListener("scroll", function () {
      renderVisible();
    });
    el.viewport.addEventListener("click", function (e) {
      const row = e.target.closest(".row");
      if (!row) return;
      selectLine(+row.dataset.line, false);
    });
    el.viewport.addEventListener("keydown", function (e) {
      if (!state.view.length) return;
      let v = viewIndexOfLine(state.selected);
      if (v < 0) v = 0;
      if (e.key === "ArrowDown") { e.preventDefault(); v = Math.min(state.view.length - 1, v + 1); selectLine(state.view[v], true); }
      if (e.key === "ArrowUp") { e.preventDefault(); v = Math.max(0, v - 1); selectLine(state.view[v], true); }
      if (e.key === "Home") { e.preventDefault(); selectLine(state.view[0], true); el.viewport.scrollTop = 0; }
      if (e.key === "End") { e.preventDefault(); selectLine(state.view[state.view.length - 1], true); el.viewport.scrollTop = totalHeight(); }
    });
    el.ruler.addEventListener("click", function (e) {
      if (!state.view.length) return;
      const rect = el.ruler.getBoundingClientRect();
      const ratio = (e.clientY - rect.top) / rect.height;
      const v = Math.max(0, Math.min(state.view.length - 1, Math.floor(ratio * state.view.length)));
      selectLine(state.view[v], true);
    });
    el.histCanvas.addEventListener("click", function (e) {
      const bins = el.histCanvas._bins || [];
      const rect = el.histCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      for (let i = 0; i < bins.length; i++) {
        if (x >= bins[i].x && x < bins[i].x + bins[i].w && bins[i].line >= 0) {
          jumpToLineNumber(bins[i].line + 1);
          return;
        }
      }
    });
    el.copyBtn.addEventListener("click", function () {
      if (state.selected < 0) return;
      const text = state.lines[state.selected];
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
      }
    });
    el.bookmarkBtn.addEventListener("click", function () {
      if (state.selected < 0) return;
      const file = fileKey();
      const line = state.selected;
      if (isBookmarked(line)) {
        state.bookmarks = state.bookmarks.filter(function (b) { return !(b.file === file && b.line === line); });
      } else {
        state.bookmarks.push({ file: file, line: line });
      }
      saveJson(STORE_MARKS, state.bookmarks);
      renderBookmarks();
      renderDetail();
      renderVisible();
    });
    el.ruleForm.addEventListener("submit", function (e) {
      e.preventDefault();
      const term = el.ruleTerm.value.trim();
      if (!term) return;
      state.rules.push({ term: term, style: el.ruleStyle.value });
      saveJson(STORE_RULES, state.rules);
      el.ruleTerm.value = "";
      renderRules();
      renderVisible();
    });
    window.addEventListener("keydown", function (e) {
      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === "g") {
        e.preventDefault();
        openGoto();
      }
      if (meta && e.key.toLowerCase() === "f") {
        e.preventDefault();
        el.searchInput.focus();
        el.searchInput.select();
      }
      if (meta && e.key.toLowerCase() === "o") {
        e.preventDefault();
        el.fileInput.click();
      }
    });
    window.addEventListener("resize", function () {
      drawHistogram();
      drawRuler();
      renderVisible();
    });

    let dragDepth = 0;
    window.addEventListener("dragenter", function (e) {
      e.preventDefault();
      dragDepth++;
      el.dropOverlay.hidden = false;
    });
    window.addEventListener("dragover", function (e) { e.preventDefault(); });
    window.addEventListener("dragleave", function (e) {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) el.dropOverlay.hidden = true;
    });
    window.addEventListener("drop", function (e) {
      e.preventDefault();
      dragDepth = 0;
      el.dropOverlay.hidden = true;
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) readFile(file);
    });
  }

  function openGoto() {
    el.gotoInput.value = state.selected >= 0 ? String(state.selected + 1) : "1";
    if (typeof el.gotoDialog.showModal === "function") el.gotoDialog.showModal();
    else {
      const n = parseInt(prompt("Line number", el.gotoInput.value), 10);
      if (n) jumpToLineNumber(n);
    }
    el.gotoInput.focus();
  }

  function applyDemo() {
    loadTextSample("app");
    state.levels.DEBUG = false;
    state.levels.TRACE = false;
    syncLevelButtons();
    rebuildView();
    el.searchInput.value = "timeout";
    state.search.q = "timeout";
    runSearch(true);
    const errLine = state.lines.findIndex(function (ln) { return ln.indexOf("timeout") >= 0 && /ERROR/i.test(ln); });
    if (errLine >= 0) {
      selectLine(errLine, false);
      const v = viewIndexOfLine(errLine);
      if (v >= 0) {
        el.viewport.scrollTop = Math.max(0, state.offsets[v] - Math.floor(el.viewport.clientHeight * 0.38));
        renderVisible();
      }
    }
    state.rules = [
      { term: "timeout", style: "underline" },
      { term: "worker.queue", style: "box" },
    ];
    renderRules();
    renderVisible();
  }

  function selftest() {
    const results = [];
    function check(name, cond, detail) {
      results.push({ name: name, ok: !!cond, detail: detail || "" });
    }
    const utf8bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0a, 0x62]);
    const d1 = P.detectEncoding(utf8bom);
    check("utf-8 bom", d1.encoding === "utf-8" && d1.bom, d1.note);
    const u16 = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x0a, 0x00]);
    const d2 = P.detectEncoding(u16);
    check("utf-16le bom", d2.encoding === "utf-16le", d2.note);
    const decoded = P.decodeBytes(u16, "utf-16le");
    check("utf-16 decode", decoded.indexOf("A") >= 0, decoded);
    check("split crlf", P.splitLines("a\r\nb\r\n").join("|") === "a|b", P.splitLines("a\r\nb\r\n").join("|"));
    check("split cr", P.splitLines("a\rb").join("|") === "a|b", "");
    check("split lf", P.splitLines("a\nb\n").join("|") === "a|b", "");
    check("huge one line", P.splitLines("abcdef").length === 1, "");
    const p1 = P.parseLine("2026-12-23 08:00:01.000 ERROR api.http request timeout");
    check("parse error level", p1.level === "ERROR" && p1.logger === "api.http", JSON.stringify(p1));
    const p2 = P.parseLine("2026-12-23 08:00:01.000 [warn] [db.pool] slow");
    check("bracket warn", p2.level === "WARN", p2.level);
    const p3 = P.parseLine('{"ts":"2026-12-23T08:00:00Z","level":"error","logger":"ingest","msg":"timeout"}');
    check("json line", p3.level === "ERROR" && p3.json && p3.message.indexOf("timeout") >= 0, p3.level);
    const p4 = P.parseLine('10.0.0.1 - - [23/Dec/2026:08:00:00 +0000] "GET /x HTTP/1.1" 500 12');
    check("access 500", p4.level === "ERROR" && !Number.isNaN(p4.tsMs), String(p4.tsMs));
    const q = P.compileQuery("time", { caseSensitive: false, regex: false, wholeWord: true });
    check("whole word miss", !q.test("timeout"), "");
    check("whole word hit", P.compileQuery("timeout", { wholeWord: true }).test("a timeout b"), "");
    const rx = P.compileQuery("timeou.", { regex: true });
    check("regex", rx.ok && rx.test("timeout"), "");
    const bad = P.compileQuery("(", { regex: true });
    check("bad regex", bad.ok === false, "");
    const t0 = performance.now();
    const big = new Array(200000);
    for (let i = 0; i < 200000; i++) big[i] = "2026-12-23 08:00:00 INFO app line " + i;
    const t1 = performance.now();
    let parsedN = 0;
    for (let i = 0; i < big.length; i++) {
      if (P.parseLine(big[i]).level === "INFO") parsedN++;
    }
    const t2 = performance.now();
    check("200k parse", parsedN === 200000, "alloc " + (t1 - t0).toFixed(1) + "ms parse " + (t2 - t1).toFixed(1) + "ms");
    const sample = S.app();
    check("sample app lines", P.splitLines(sample).length >= 2000, String(P.splitLines(sample).length));
    const failed = results.filter(function (r) { return !r.ok; });
    const box = el.selftestBox;
    box.hidden = false;
    box.textContent = (failed.length ? "FAIL " : "PASS ") + (results.length - failed.length) + "/" + results.length + "\n" +
      results.map(function (r) { return (r.ok ? "ok  " : "FAIL") + " " + r.name + (r.detail ? " · " + r.detail : ""); }).join("\n");
    document.title = failed.length ? "Vardellis FAIL" : "Vardellis PASS";
    window.__VARDELLIS_SELFTEST__ = { pass: failed.length === 0, results: results };
    return failed.length === 0;
  }

  function init() {
    const prefs = loadJson(STORE_PREFS, {});
    if (prefs.fontSize) state.fontSize = prefs.fontSize;
    state.rules = loadJson(STORE_RULES, []);
    state.bookmarks = loadJson(STORE_MARKS, []);
    buildLevelFilters();
    applyPrefs();
    bind();
    renderAll();
    const params = new URLSearchParams(location.search);
    if (params.get("selftest") === "1") selftest();
    if (params.get("demo") === "1") applyDemo();
    document.documentElement.dataset.jsErrors = String((window.__jsErrors || []).length);
    window.addEventListener("beforeunload", function () {
      saveJson(STORE_PREFS, { fontSize: state.fontSize });
    });
  }

  window.VardellisApp = {
    state: state,
    loadTextSample: loadTextSample,
    rebuildView: rebuildView,
    jumpToLineNumber: jumpToLineNumber,
  };

  init();
})();
