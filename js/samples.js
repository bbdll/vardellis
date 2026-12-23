/* Deterministic sample logs for first-run and ?demo=1. */
(function (root) {
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pad(n, w) {
    let s = String(n);
    while (s.length < w) s = "0" + s;
    return s;
  }

  function isoAt(base, offsetMs) {
    const d = new Date(base + offsetMs);
    return (
      d.getUTCFullYear() +
      "-" +
      pad(d.getUTCMonth() + 1, 2) +
      "-" +
      pad(d.getUTCDate(), 2) +
      " " +
      pad(d.getUTCHours(), 2) +
      ":" +
      pad(d.getUTCMinutes(), 2) +
      ":" +
      pad(d.getUTCSeconds(), 2) +
      "." +
      pad(d.getUTCMilliseconds(), 3)
    );
  }

  const BASE = Date.UTC(2026, 11, 23, 8, 0, 0);

  function appLog() {
    const rand = rng(20261223);
    const loggers = ["api.http", "api.auth", "worker.queue", "db.pool", "cache.redis", "billing.charge"];
    const paths = ["/v1/orders", "/v1/session", "/v1/search", "/health", "/v1/invoice", "/v1/cart"];
    const lines = [];
    const n = 2400;
    let offset = 0;
    for (let i = 0; i < n; i++) {
      const phase = i / n;
      let gap = 900;
      if (phase < 0.12) gap = 4200;
      else if (phase < 0.28) gap = 1600;
      else if (phase < 0.46) gap = 380;
      else if (phase < 0.58) gap = 220;
      else if (phase < 0.72) gap = 700;
      else if (phase < 0.84) gap = 260;
      else gap = 1800;
      offset += gap + Math.floor(rand() * gap * 0.35);
      const t = isoAt(BASE, offset);
      const logger = loggers[Math.floor(rand() * loggers.length)];
      const path = paths[Math.floor(rand() * paths.length)];
      const roll = rand();
      const incident = (phase >= 0.46 && phase < 0.58) || (phase >= 0.72 && phase < 0.84);
      let level = "INFO";
      let msg;
      if (incident && (i % 11 === 0 || i === 1104 || i === 1288 || i === 1760)) {
        level = "ERROR";
        msg = "request timeout after 3000ms path=" + path + " trace=" + pad(i, 6);
      } else if (incident && roll < 0.12) {
        level = "ERROR";
        msg = "upstream failed status=502 path=" + path + " attempt=" + (1 + Math.floor(rand() * 3));
      } else if (roll < 0.03) {
        level = "ERROR";
        msg = "upstream failed status=502 path=" + path + " attempt=" + (1 + Math.floor(rand() * 3));
      } else if (roll < 0.08) {
        level = "WARN";
        msg = "slow query " + (120 + Math.floor(rand() * 800)) + "ms table=orders";
      } else if (roll < 0.14) {
        level = "DEBUG";
        msg = "cache miss key=sess:" + pad(Math.floor(rand() * 9999), 4);
      } else if (roll < 0.17) {
        level = "TRACE";
        msg = "enter handler " + path;
      } else if (roll < 0.2) {
        level = i % 2 === 0 ? "warn" : "INFO";
        msg = "retry scheduled in 250ms job=" + i;
      } else {
        msg = "handled " + path + " status=200 dur=" + (8 + Math.floor(rand() * 90)) + "ms";
      }
      if (i % 17 === 0) {
        lines.push(t + " [" + String(level).toUpperCase() + "] [" + logger + "] " + msg);
      } else if (i % 29 === 0) {
        lines.push(t + " " + String(level).toLowerCase() + " " + logger + " " + msg);
      } else {
        lines.push(t + " " + String(level).toUpperCase() + " " + logger + " " + msg);
      }
    }
    return lines.join("\n") + "\n";
  }

  function accessLog() {
    const rand = rng(77);
    const methods = ["GET", "GET", "GET", "POST", "PUT", "HEAD"];
    const paths = ["/", "/index.html", "/api/orders", "/api/login", "/static/app.css", "/favicon.ico", "/api/search?q=timeout"];
    const agents = [
      "Mozilla/5.0",
      "curl/8.7.1",
      "VardellisHealth/1.0",
    ];
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const lines = [];
    for (let i = 0; i < 1800; i++) {
      const d = new Date(BASE + i * 900);
      const stamp =
        pad(d.getUTCDate(), 2) +
        "/" +
        months[d.getUTCMonth()] +
        "/" +
        d.getUTCFullYear() +
        ":" +
        pad(d.getUTCHours(), 2) +
        ":" +
        pad(d.getUTCMinutes(), 2) +
        ":" +
        pad(d.getUTCSeconds(), 2) +
        " +0000";
      const ip = "10.0." + Math.floor(rand() * 8) + "." + (1 + Math.floor(rand() * 200));
      const method = methods[Math.floor(rand() * methods.length)];
      const path = paths[Math.floor(rand() * paths.length)];
      let status = 200;
      const roll = rand();
      if (roll < 0.02) status = 500;
      else if (roll < 0.05) status = 404;
      else if (roll < 0.07) status = 401;
      else if (roll < 0.08) status = 301;
      const size = status === 404 ? 162 : 200 + Math.floor(rand() * 8000);
      lines.push(
        ip +
          ' - - [' +
          stamp +
          '] "' +
          method +
          " " +
          path +
          ' HTTP/1.1" ' +
          status +
          " " +
          size +
          ' "-" "' +
          agents[Math.floor(rand() * agents.length)] +
          '"'
      );
    }
    return lines.join("\n") + "\n";
  }

  function jsonlLog() {
    const rand = rng(99);
    const levels = ["info", "info", "info", "debug", "warn", "error"];
    const loggers = ["ingest", "shipper", "rules", "notify"];
    const lines = [];
    for (let i = 0; i < 900; i++) {
      const level = i === 120 || i === 404 ? "error" : levels[Math.floor(rand() * levels.length)];
      const rec = {
        ts: isoAt(BASE, i * 2100).replace(" ", "T") + "Z",
        level: level,
        logger: loggers[Math.floor(rand() * loggers.length)],
        msg:
          level === "error"
            ? "batch flush failed: timeout waiting for ack"
            : "flushed batch size=" + (10 + Math.floor(rand() * 90)),
        batch: i,
        host: "ingest-" + (1 + (i % 3)),
      };
      lines.push(JSON.stringify(rec));
    }
    return lines.join("\n") + "\n";
  }

  function hugeLine() {
    return "BEGIN " + "payload=".repeat(4000) + " END\n";
  }

  root.VardellisSamples = {
    app: appLog,
    access: accessLog,
    jsonl: jsonlLog,
    huge: hugeLine,
  };
})(window);
