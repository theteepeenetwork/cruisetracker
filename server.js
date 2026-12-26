import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { db, tx } from "./db.js";
import { CABINS, searchCruises } from "./retailers/celebrity.js";
import { SOURCES } from "./sources.js";
import { LINES } from "./retailers/lines.js";

const LINE_SOURCES = Object.values(LINES).map((l) => l.source);

const PORT = Number(process.env.PORT || 8787);
import { refresh as refreshFinder, refreshIfDue, finderState } from "./finder.js";
const CHECK_TIMES = (process.env.CHECK_TIMES || "07:00,19:00").split(",").map((s) => s.trim());
const NTFY_URL = process.env.NTFY_URL || ""; // optional: e.g. https://ntfy.sh/my-topic

// ---------- price check ----------
let running = null;
export function runCheck() {
  running ??= doCheck().finally(() => (running = null));
  return running;
}

// A retailer's price further than this from the cruise line's own price for the same cabin is treated as a
// misread page, not a bargain: it is left out of the history and named in the check's message.
const SANE_LOW = 0.5, SANE_HIGH = 2;

async function doCheck() {
  const started = new Date().toISOString();
  const cruises = db.prepare("SELECT * FROM cruises").all();
  const errors = [], drops = [], doubts = [];
  const health = Object.fromEntries(Object.keys(SOURCES).map((k) => [k, { ran: false, error: null }]));
  let recorded = 0;

  // Writes one retailer's answer for one cruise. `baseline` is the cruise line's own prices at this same check.
  const record = (source, c, sailings, cabins, live, baseline) => {
    const byDate = new Map(live.map((s) => [s.date, s]));
    for (const s of sailings) {
      const found = byDate.get(s.sail_date);
      for (const cabin of cabins) {
        const p = found?.prices?.[cabin];
        const ref = baseline?.get(s.sail_date)?.prices?.[cabin]?.amount;
        if (p && ref && (p.amount < ref * SANE_LOW || p.amount > ref * SANE_HIGH)) {
          doubts.push(`${SOURCES[source].label} showed ${p.amount} for ${c.name} ${s.sail_date} ${CABINS[cabin]} against ${(LINES[c.line] ?? LINES.C).label}'s ${ref}; not recorded`);
          continue;
        }
        const last = db.prepare(
          "SELECT price FROM prices WHERE sailing_id = ? AND cabin = ? AND source = ? AND price IS NOT NULL ORDER BY checked_at DESC LIMIT 1"
        ).get(s.id, cabin, source);
        db.prepare("INSERT INTO prices (sailing_id, cabin, source, price, currency, checked_at) VALUES (?,?,?,?,?,?)")
          .run(s.id, cabin, source, p?.amount ?? null, p?.currency ?? null, started);
        recorded++;
        if (p && last && p.amount < last.price)
          drops.push(`${c.name}, ${s.sail_date}, ${CABINS[cabin] || cabin} at ${SOURCES[source].label}: ${last.price} → ${p.amount} ${p.currency}`);
      }
    }
  };
  const fail = (source, c, e) => {
    health[source].error = e.message;
    errors.push(`${SOURCES[source].label}, ${c.name}: ${e.message}`);
  };

  for (const c of cruises) {
    const cabins = db.prepare("SELECT cabin FROM cruise_cabins WHERE cruise_id = ?").all(c.id).map((r) => r.cabin);
    let sailings = db.prepare("SELECT * FROM sailings WHERE cruise_id = ?").all(c.id);
    if (!cabins.length || !sailings.length) continue;
    const asInput = (rows) => rows.map((s) => ({ date: s.sail_date, code: s.itin_code }));

    // The cruise line first: its answer carries the itinerary codes the other retailers are looked up by.
    const own = (LINES[c.line] ?? LINES.C).source;
    let baseline = null;
    health[own].ran = true;
    try {
      const live = await SOURCES[own].fetch(c, asInput(sailings));
      baseline = new Map(live.map((s) => [s.date, s]));
      for (const s of sailings) {
        const code = baseline.get(s.sail_date)?.code;
        if (code && code !== s.itin_code) db.prepare("UPDATE sailings SET itin_code = ? WHERE id = ?").run(code, s.id);
      }
      sailings = db.prepare("SELECT * FROM sailings WHERE cruise_id = ?").all(c.id);
      record(own, c, sailings, cabins, live, null);
    } catch (e) { fail(own, c, e); }

    // The rest at the same time (they are different websites), each at its own unhurried pace.
    // A sailing whose code is not known yet is left for the next check, not recorded as "no price".
    const known = sailings.filter((s) => s.itin_code);
    if (!known.length) continue;
    await Promise.all(Object.entries(SOURCES).filter(([k]) => !LINE_SOURCES.includes(k)).map(async ([source, src]) => {
      health[source].ran = true;
      try { record(source, c, known, cabins, await src.fetch(c, asInput(known)), baseline); }
      catch (e) { fail(source, c, e); }
    }));
  }

  for (const [source, h] of Object.entries(health)) {
    if (!h.ran) continue;
    if (h.error) db.prepare(`INSERT INTO source_status (source, last_error, last_error_at, failures) VALUES (?,?,?,1)
      ON CONFLICT(source) DO UPDATE SET last_error = excluded.last_error, last_error_at = excluded.last_error_at, failures = failures + 1`).run(source, h.error, started);
    else db.prepare(`INSERT INTO source_status (source, last_ok_at, failures) VALUES (?,?,0)
      ON CONFLICT(source) DO UPDATE SET last_ok_at = excluded.last_ok_at, failures = 0`).run(source, started);
  }
  const problems = [...errors, ...doubts];
  const message = problems.length ? problems.join("; ") : `${recorded} prices recorded`;
  db.prepare("INSERT INTO checks (started_at, ok, message) VALUES (?,?,?)").run(started, problems.length ? 0 : 1, message);
  if (drops.length && NTFY_URL) {
    fetch(NTFY_URL, { method: "POST", headers: { Title: "Cruise price drop" }, body: drops.join("\n") }).catch(() => {});
  }
  return { ok: !problems.length, message, drops };
}

// Fires at each HH:MM in CHECK_TIMES, in the container's TZ.
let lastFired = "";
setInterval(() => {
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const key = now.toDateString() + hhmm;
  if (CHECK_TIMES.includes(hhmm) && key !== lastFired) {
    lastFired = key;
    runCheck().then((r) => console.log(new Date().toISOString(), "scheduled check:", r.message));
    if (hhmm === CHECK_TIMES[0]) refreshIfDue({ daily: true }); // holiday search: once a day, council dates monthly
  }
}, 20_000);
setTimeout(() => refreshIfDue(), 5000); // fill the holiday search on first start, or after a long time switched off

// ---------- state for the page ----------
function state() {
  const cruises = db.prepare("SELECT * FROM cruises ORDER BY created_at").all().map((c) => {
    const cabins = db.prepare("SELECT cabin FROM cruise_cabins WHERE cruise_id = ?").all(c.id).map((r) => r.cabin)
      .sort((a, b) => Object.keys(CABINS).indexOf(a) - Object.keys(CABINS).indexOf(b));
    const sailings = db.prepare("SELECT * FROM sailings WHERE cruise_id = ? ORDER BY sail_date").all(c.id).map((s) => {
      const history = {};
      for (const r of db.prepare("SELECT cabin, source, price, currency, checked_at FROM prices WHERE sailing_id = ? ORDER BY checked_at").all(s.id))
        ((history[r.cabin] ??= {})[r.source] ??= []).push({ price: r.price, currency: r.currency, at: r.checked_at });
      return { id: s.id, date: s.sail_date, history };
    });
    return { ...c, cabins, sailings };
  });
  const lastCheck = db.prepare("SELECT * FROM checks ORDER BY id DESC LIMIT 1").get() || null;
  const sourceStatus = Object.fromEntries(db.prepare("SELECT * FROM source_status").all().map((r) => [r.source, r]));
  return { cruises, sourceStatus, lines: Object.fromEntries(Object.entries(LINES).map(([k, l]) => [k, { label: l.label, cabins: l.cabins }])), cabinLabels: CABINS, sources: Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.label])), checkTimes: CHECK_TIMES, lastCheck, checking: !!running };
}

function saveCruise(b) {
  if (!b.packageCode || !b.name || !/^[A-Z0-9]{2,4}$/.test(b.shipCode || "")) throw new Error("That cruise is missing its details; search for it again");
  const dates = [...new Set(b.dates || [])].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const line = b.line in LINES ? b.line : "C";
  const cabins = [...new Set(b.cabins || [])].filter((c) => LINES[line].cabins.includes(c));
  if (!dates.length) throw new Error("Pick at least one sailing date");
  if (!cabins.length) throw new Error("Pick at least one cabin type");
  tx(() => {
    db.prepare(`INSERT INTO cruises (package_code, name, ship, ship_code, nights, port, line) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(package_code) DO UPDATE SET name=excluded.name, ship=excluded.ship, ship_code=excluded.ship_code, nights=excluded.nights, port=excluded.port`)
      .run(b.packageCode, b.name, b.ship ?? null, b.shipCode, b.nights ?? null, b.port ?? null, line);
    const { id } = db.prepare("SELECT id FROM cruises WHERE package_code = ?").get(b.packageCode);
    // Dates and cabins are replaced with what was sent; history for kept dates survives.
    const keep = dates.map(() => "?").join(",");
    db.prepare(`DELETE FROM sailings WHERE cruise_id = ? AND sail_date NOT IN (${keep})`).run(id, ...dates);
    for (const d of dates) db.prepare("INSERT OR IGNORE INTO sailings (cruise_id, sail_date) VALUES (?,?)").run(id, d);
    db.prepare("DELETE FROM cruise_cabins WHERE cruise_id = ?").run(id);
    for (const c of cabins) db.prepare("INSERT INTO cruise_cabins (cruise_id, cabin) VALUES (?,?)").run(id, c);
  });
}

/** Start tracking one sailing found in the holiday search, without disturbing dates already tracked. */
function trackSailing(b) {
  if (!b.packageCode || !b.name || !/^[A-Z0-9]{2,4}$/.test(b.shipCode || "") || !/^\d{4}-\d{2}-\d{2}$/.test(b.date || "")) throw new Error("That sailing is missing its details; refresh the search and try again");
  tx(() => {
    db.prepare("INSERT OR IGNORE INTO cruises (package_code, name, ship, ship_code, nights, port, line) VALUES (?,?,?,?,?,?,?)")
      .run(b.packageCode, b.name, b.ship ?? null, b.shipCode, b.nights ?? null, b.port ?? null, b.line in LINES ? b.line : "C");
    const { id } = db.prepare("SELECT id FROM cruises WHERE package_code = ?").get(b.packageCode);
    db.prepare("INSERT OR IGNORE INTO sailings (cruise_id, sail_date) VALUES (?,?)").run(id, b.date);
    if (!db.prepare("SELECT 1 FROM cruise_cabins WHERE cruise_id = ?").get(id))
      for (const c of ["INTERIOR", "OUTSIDE", "BALCONY"]) db.prepare("INSERT INTO cruise_cabins (cruise_id, cabin) VALUES (?,?)").run(id, c);
  });
}
const trackedKeys = () => db.prepare("SELECT c.package_code AS code, s.sail_date AS date FROM sailings s JOIN cruises c ON c.id = s.cruise_id").all().map((r) => `${r.code}|${r.date}`);

// ---------- http ----------
const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = async (req) => {
  let s = "";
  for await (const chunk of req) { s += chunk; if (s.length > 1e6) throw new Error("Too large"); }
  return s ? JSON.parse(s) : {};
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (req.method === "GET" && p === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(await readFile(new URL("./public/index.html", import.meta.url)));
    }
    if (req.method === "GET" && p === "/holidays") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(await readFile(new URL("./public/holidays.html", import.meta.url)));
    }
    if (req.method === "GET" && p === "/api/holidays") return json(res, 200, { ...finderState(), tracked: trackedKeys() });
    if (req.method === "POST" && p === "/api/holidays/refresh") { refreshFinder({ withHolidays: true }); return json(res, 200, { ok: true }); }
    if (req.method === "POST" && p === "/api/track") {
      trackSailing(await readBody(req));
      runCheck();
      return json(res, 200, { ok: true });
    }
    if (req.method === "GET" && p === "/api/state") return json(res, 200, state());
    if (req.method === "GET" && p === "/api/search") {
      return json(res, 200, await searchCruises({
        q: url.searchParams.get("q") || "",
        from: url.searchParams.get("from") || "",
        to: url.searchParams.get("to") || "",
        id: url.searchParams.get("id") || "",
        line: url.searchParams.get("line") === "R" ? "R" : "C",
      }));
    }
    if (req.method === "POST" && p === "/api/cruises") {
      saveCruise(await readBody(req));
      runCheck(); // get first prices straight away
      return json(res, 200, { ok: true });
    }
    let m;
    if (req.method === "DELETE" && (m = p.match(/^\/api\/cruises\/(\d+)$/))) {
      db.prepare("DELETE FROM cruises WHERE id = ?").run(Number(m[1]));
      return json(res, 200, { ok: true });
    }
    if (req.method === "POST" && p === "/api/check") return json(res, 200, await runCheck());
    json(res, 404, { error: "Not found" });
  } catch (e) {
    console.error(e);
    json(res, 400, { error: e.message });
  }
}).listen(PORT, () => console.log(`Cruise tracker on :${PORT}, checking at ${CHECK_TIMES.join(" and ")}`));
