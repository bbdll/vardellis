/* Encoding, line endings, timestamps, levels, JSON lines. */
(function (root) {
  const LEVELS = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR"];
  const LEVEL_RANK = { TRACE: 0, DEBUG: 1, INFO: 2, WARN: 3, ERROR: 4 };
  const MONTHS = {
    Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
    Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
  };

  const ISO_RE =
    /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?)\b/;
  const APACHE_RE =
    /\[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})\]/;
  const SYSLOG_RE =
    /\b([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\b/;
  const LEVEL_RE =
    /(?:\[|\b)(TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)(?:\]|\b)/i;
  const LOGGER_RE =
    /(?:TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?\s+(?:\[([^\]]+)\]|([A-Za-z_][\w./-]{1,64}))/i;
  const ACCESS_RE =
    /^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) ([^"]*)" (\d{3}) (\S+)/;

  function detectEncoding(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return { encoding: "utf-8", bom: true, note: "UTF-8 with BOM" };
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return { encoding: "utf-16le", bom: true, note: "UTF-16 LE with BOM" };
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return { encoding: "utf-16be", bom: true, note: "UTF-16 BE with BOM" };
    }
    let nulEven = 0;
    let nulOdd = 0;
    const sample = Math.min(bytes.length, 4096);
    for (let i = 0; i < sample; i++) {
      if (bytes[i] === 0) {
        if (i % 2 === 0) nulEven++;
        else nulOdd++;
      }
    }
    if (nulOdd > sample / 8 && nulEven < sample / 32) {
      return { encoding: "utf-16le", bom: false, note: "UTF-16 LE, no BOM (null bytes on odd positions)" };
    }
    if (nulEven > sample / 8 && nulOdd < sample / 32) {
      return { encoding: "utf-16be", bom: false, note: "UTF-16 BE, no BOM (null bytes on even positions)" };
    }
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { encoding: "utf-8", bom: false, note: "UTF-8, no BOM" };
    } catch (err) {
      return {
        encoding: "windows-1252",
        bom: false,
        note: "Not valid UTF-8. Decoded as Windows-1252. Change encoding if characters look wrong.",
      };
    }
  }

  function decodeBytes(bytes, encoding) {
    const label = encoding === "utf-16be" ? "utf-16be" : encoding;
    try {
      return new TextDecoder(label, { fatal: false }).decode(bytes);
    } catch (err) {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
  }

  function detectLineEnding(text) {
    let crlf = 0;
    let lf = 0;
    let cr = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 13) {
        if (text.charCodeAt(i + 1) === 10) {
          crlf++;
          i++;
        } else cr++;
      } else if (c === 10) lf++;
    }
    if (crlf === 0 && lf === 0 && cr === 0) return { ending: "none", label: "no line breaks" };
    if (crlf >= lf && crlf >= cr) return { ending: "crlf", label: "CRLF" };
    if (lf >= cr) return { ending: "lf", label: "LF" };
    return { ending: "cr", label: "CR" };
  }

  function splitLines(text) {
    if (!text) return [""];
    const lines = [];
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 13) {
        lines.push(text.slice(start, i));
        if (text.charCodeAt(i + 1) === 10) i++;
        start = i + 1;
      } else if (c === 10) {
        lines.push(text.slice(start, i));
        start = i + 1;
      }
    }
    if (start < text.length) lines.push(text.slice(start));
    else if (text.length && (text.charCodeAt(text.length - 1) === 10 || text.charCodeAt(text.length - 1) === 13)) {
      /* trailing newline: do not add an extra empty line */
    }
    if (lines.length === 0) lines.push("");
    return lines;
  }

  function parseTime(raw) {
    if (!raw) return NaN;
    const iso = Date.parse(raw.replace(" ", "T"));
    if (!Number.isNaN(iso)) return iso;
    return NaN;
  }

  function apacheMs(m) {
    const mon = MONTHS[m[2]];
    if (mon == null) return NaN;
    const tz = m[7];
    const sign = tz[0] === "-" ? -1 : 1;
    const tzMin = sign * (parseInt(tz.slice(1, 3), 10) * 60 + parseInt(tz.slice(3, 5), 10));
    const utc = Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +m[6]) - tzMin * 60000;
    return utc;
  }

  function syslogMs(m, yearHint) {
    const mon = MONTHS[m[1]];
    if (mon == null) return NaN;
    const year = yearHint || new Date().getFullYear();
    return Date.UTC(year, mon, +m[2], +m[3], +m[4], +m[5]);
  }

  function normalizeLevel(raw) {
    if (!raw) return "";
    const u = raw.toUpperCase();
    if (u === "WARNING") return "WARN";
    if (u === "FATAL" || u === "CRITICAL") return "ERROR";
    if (LEVEL_RANK[u] != null) return u;
    return "";
  }

  function tryJson(line) {
    const t = line.trim();
    if (!t || (t[0] !== "{" && t[0] !== "[")) return null;
    try {
      return JSON.parse(t);
    } catch (err) {
      return null;
    }
  }

  function jsonField(obj, keys) {
    if (!obj || typeof obj !== "object") return "";
    for (let i = 0; i < keys.length; i++) {
      const v = obj[keys[i]];
      if (v != null && v !== "") return v;
    }
    return "";
  }

  function parseLine(line, yearHint) {
    const out = {
      timestamp: "",
      tsMs: NaN,
      level: "",
      logger: "",
      message: line,
      json: null,
      access: null,
    };
    const json = tryJson(line);
    if (json && typeof json === "object" && !Array.isArray(json)) {
      out.json = json;
      const ts = jsonField(json, ["ts", "time", "timestamp", "@timestamp", "datetime", "date"]);
      if (ts !== "") {
        out.timestamp = String(ts);
        out.tsMs = typeof ts === "number" ? ts : parseTime(String(ts));
      }
      out.level = normalizeLevel(String(jsonField(json, ["level", "severity", "lvl", "loglevel"]) || ""));
      out.logger = String(jsonField(json, ["logger", "logger_name", "name", "component", "service"]) || "");
      const msg = jsonField(json, ["msg", "message", "text", "event"]);
      out.message = msg !== "" ? String(msg) : line;
      return out;
    }

    const access = ACCESS_RE.exec(line);
    if (access) {
      out.access = {
        host: access[1],
        method: access[3],
        path: access[4],
        status: +access[5],
        size: access[6],
      };
      const ap = APACHE_RE.exec(line);
      if (ap) {
        out.timestamp = ap[0].slice(1, -1);
        out.tsMs = apacheMs(ap);
      }
      const st = out.access.status;
      out.level = st >= 500 ? "ERROR" : st >= 400 ? "WARN" : "INFO";
      out.logger = "access";
      out.message = access[3] + " " + access[4] + " " + access[5];
      return out;
    }

    const iso = ISO_RE.exec(line);
    if (iso) {
      out.timestamp = iso[1];
      out.tsMs = parseTime(iso[1]);
    } else {
      const ap = APACHE_RE.exec(line);
      if (ap) {
        out.timestamp = ap[0].slice(1, -1);
        out.tsMs = apacheMs(ap);
      } else {
        const sy = SYSLOG_RE.exec(line);
        if (sy) {
          out.timestamp = sy[0];
          out.tsMs = syslogMs(sy, yearHint);
        }
      }
    }

    const lv = LEVEL_RE.exec(line);
    if (lv) out.level = normalizeLevel(lv[1]);

    const lg = LOGGER_RE.exec(line);
    if (lg) out.logger = lg[1] || lg[2] || "";

    if (out.timestamp) {
      const idx = line.indexOf(out.timestamp);
      let rest = idx >= 0 ? line.slice(idx + out.timestamp.length).trim() : line;
      if (out.level) {
        const li = rest.search(LEVEL_RE);
        if (li >= 0) rest = rest.slice(li).replace(LEVEL_RE, "").trim();
      }
      if (out.logger && rest.indexOf(out.logger) === 0) {
        rest = rest.slice(out.logger.length).replace(/^[:\s-]+/, "");
      } else if (out.logger) {
        rest = rest.replace("[" + out.logger + "]", "").trim();
      }
      out.message = rest || line;
    }
    return out;
  }

  function compileQuery(query, opts) {
    const q = query == null ? "" : String(query);
    if (!q) return { ok: true, empty: true, test: function () { return false; }, findAll: function () { return []; } };
    const caseSensitive = !!(opts && opts.caseSensitive);
    const wholeWord = !!(opts && opts.wholeWord);
    const regex = !!(opts && opts.regex);
    try {
      let source;
      if (regex) source = q;
      else source = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (wholeWord) source = "\\b(?:" + source + ")\\b";
      const flags = caseSensitive ? "g" : "gi";
      const re = new RegExp(source, flags);
      return {
        ok: true,
        empty: false,
        regex: re,
        test: function (text) {
          re.lastIndex = 0;
          return re.test(text);
        },
        findAll: function (text) {
          const hits = [];
          re.lastIndex = 0;
          let m;
          let guard = 0;
          while ((m = re.exec(text)) && guard < 10000) {
            hits.push({ start: m.index, end: m.index + m[0].length });
            if (m[0].length === 0) re.lastIndex++;
            guard++;
          }
          return hits;
        },
      };
    } catch (err) {
      return { ok: false, empty: false, error: err.message, test: function () { return false; }, findAll: function () { return []; } };
    }
  }

  root.VardellisParse = {
    LEVELS: LEVELS,
    LEVEL_RANK: LEVEL_RANK,
    detectEncoding: detectEncoding,
    decodeBytes: decodeBytes,
    detectLineEnding: detectLineEnding,
    splitLines: splitLines,
    parseLine: parseLine,
    compileQuery: compileQuery,
    normalizeLevel: normalizeLevel,
  };
})(window);
