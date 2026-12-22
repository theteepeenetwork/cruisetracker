import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { db, tx } from "./db.js";
import { CABINS, searchCruises } from "./celebrity.js";
import { SOURCES } from "./sources.js";

const PORT = Number(process.env.PORT || 8787);
const CHECK_TIMES = (process.env.CHECK_TIMES || "07:00,19:00").split(",").map((s) => s.trim());
const NTFY_URL = process.env.NTFY_URL || ""; // optional: e.g. https://ntfy.sh/my-topic

// ---------- price check ----------
let running = null;
export function runCheck() {
  running ??= doCheck().finally(() => (running = null));
  return running;
}

async function doCheck() {
  const started = new Date().toISOString();
  const cruises = db.prepare("SELECT * FROM cruises").all();
  const errors = [], drops = [];
  let recorded = 0;
  for (const c of cruises) {
    const cabins = db.prepare("SELECT cabin FROM cruise_cabins WHERE cruise_id = ?").all(c.id).map((r) => r.cabin);
    const sailings = db.prepare("SELECT * FROM sailings WHERE cruise_id = ?").all(c.id);
    if (!cabins.length || !sailings.length) continue;
    const dates = sailings.map((s) => s.sail_date).sort();
    for (const [source, src] of Object.entries(SOURCES)) {
      let live;
      try { live = await src.fetch(c, dates); }
      catch (e) { errors.push(`${src.label}, ${c.name}: ${e.message}`); continue; }
      const byDate = new Map(live.map((s) => [s.date, s]));
      for (const s of sailings) {
        const found = byDate.get(s.sail_date);
        for (const cabin of cabins) {
          const p = found?.prices?.[cabin];
          const last = db.prepare(
            "SELECT price FROM prices WHERE sailing_id = ? AND cabin = ? AND source = ? AND price IS NOT NULL ORDER BY checked_at DESC LIMIT 1"
          ).get(s.id, cabin, source);
          db.prepare("INSERT INTO prices (sailing_id, cabin, source, price, currency, checked_at) VALUES (?,?,?,?,?,?)")
            .run(s.id, cabin, source, p?.amount ?? null, p?.currency ?? null, started);
          recorded++;
          if (p && last && p.amount < last.price)
            drops.push(`${c.name}, ${s.sail_date}, ${CABINS[cabin] || cabin} at ${src.label}: ${last.price} → ${p.amount} ${p.currency}`);
        }
      }
    }
  }
  const message = errors.length ? errors.join("; ") : `${recorded} prices recorded`;
  db.prepare("INSERT INTO checks (started_at, ok, message) VALUES (?,?,?)").run(started, errors.length ? 0 : 1, message);
  if (drops.length && NTFY_URL) {
    fetch(NTFY_URL, { method: "POST", headers: { Title: "Cruise price drop" }, body: drops.join("\n") }).catch(() => {});
  }
  return { ok: !errors.length, message, drops };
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
  }
}, 20_000);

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
  return { cruises, cabinLabels: CABINS, sources: Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.label])), checkTimes: CHECK_TIMES, lastCheck, checking: !!running };
}

function saveCruise(b) {
  if (!b.packageCode || !b.name || !/^[A-Z0-9]{2,4}$/.test(b.shipCode || "")) throw new Error("That cruise is missing its details; search for it again");
  const dates = [...new Set(b.dates || [])].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const cabins = [...new Set(b.cabins || [])].filter((c) => c in CABINS);
  if (!dates.length) throw new Error("Pick at least one sailing date");
  if (!cabins.length) throw new Error("Pick at least one cabin type");
  tx(() => {
    db.prepare(`INSERT INTO cruises (package_code, name, ship, ship_code, nights, port) VALUES (?,?,?,?,?,?)
      ON CONFLICT(package_code) DO UPDATE SET name=excluded.name, ship=excluded.ship, ship_code=excluded.ship_code, nights=excluded.nights, port=excluded.port`)
      .run(b.packageCode, b.name, b.ship ?? null, b.shipCode, b.nights ?? null, b.port ?? null);
    const { id } = db.prepare("SELECT id FROM cruises WHERE package_code = ?").get(b.packageCode);
    // Dates and cabins are replaced with what was sent; history for kept dates survives.
    const keep = dates.map(() => "?").join(",");
    db.prepare(`DELETE FROM sailings WHERE cruise_id = ? AND sail_date NOT IN (${keep})`).run(id, ...dates);
    for (const d of dates) db.prepare("INSERT OR IGNORE INTO sailings (cruise_id, sail_date) VALUES (?,?)").run(id, d);
    db.prepare("DELETE FROM cruise_cabins WHERE cruise_id = ?").run(id);
    for (const c of cabins) db.prepare("INSERT INTO cruise_cabins (cruise_id, cabin) VALUES (?,?)").run(id, c);
  });
}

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
    if (req.method === "GET" && p === "/api/state") return json(res, 200, state());
    if (req.method === "GET" && p === "/api/search") {
      return json(res, 200, await searchCruises({
        q: url.searchParams.get("q") || "",
        from: url.searchParams.get("from") || "",
        to: url.searchParams.get("to") || "",
        id: url.searchParams.get("id") || "",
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
