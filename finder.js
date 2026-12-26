// The school-holiday cruise search: which holidays there are, and every Royal Caribbean and
// Celebrity sailing that fits inside one. Both are kept in the database and refreshed on a schedule,
// so the search page answers instantly and still works when a site is down.
import { memory } from "./db.js";
import { fetchHolidays, fits, HOLIDAYS_URL } from "./holidays.js";
import { LINES, sailingsBetween } from "./retailers/lines.js";
import { sleep } from "./retailers/http.js";

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in the server's time zone
const load = (key, fallback) => { try { return JSON.parse(memory.get("finder", key)) ?? fallback; } catch { return fallback; } };
const save = (key, value) => memory.set("finder", key, JSON.stringify(value));

export const upcoming = () => load("holidays", []).filter((h) => !h.last || h.last >= today());

/** Read the council's page again. New and changed holidays are merged in; nothing still to come is dropped. */
export async function refreshHolidays() {
  const status = load("holidayStatus", {});
  try {
    const fresh = await fetchHolidays();
    const known = new Map(load("holidays", []).map((h) => [h.name, h]));
    const first = !known.size; // the very first read is not news
    const changes = [];
    for (const h of fresh) {
      const old = known.get(h.name);
      if (first) { /* nothing to report */ } else if (!old) changes.push(`${h.name} added`);
      else if (old.closes !== h.closes || old.reopens !== h.reopens) changes.push(old.reopens ? `${h.name} changed` : `${h.name} now has its return date`);
      known.set(h.name, h);
    }
    save("holidays", [...known.values()].sort((a, b) => a.closes.localeCompare(b.closes)));
    save("holidayStatus", { checkedAt: new Date().toISOString(), error: null, changes: changes.length ? changes : status.changes ?? [], changedAt: changes.length ? new Date().toISOString() : status.changedAt ?? null });
    return { ok: true, changes };
  } catch (e) {
    save("holidayStatus", { ...status, error: e.message, errorAt: new Date().toISOString() });
    return { ok: false, error: e.message, changes: [] };
  }
}

/** Fetch every sailing in every holiday still to come. A line that fails keeps what it had. */
export async function refreshFinds() {
  const holidays = upcoming().filter((h) => h.first);
  const out = {};
  if (!holidays.length) return out; // nothing to search until the council's dates have been read
  for (const brand of Object.keys(LINES)) {
    try {
      const rows = [];
      for (const h of holidays) {
        const from = h.first > today() ? h.first : today();
        for (const s of await sailingsBetween(brand, from, h.last)) if (fits(h, s.date, s.nights)) rows.push({ ...s, holiday: h.name });
        await sleep(500);
      }
      save(`finds:${brand}`, rows);
      save(`findStatus:${brand}`, { checkedAt: new Date().toISOString(), error: null, count: rows.length });
      out[brand] = rows.length;
    } catch (e) {
      save(`findStatus:${brand}`, { ...load(`findStatus:${brand}`, {}), error: e.message, errorAt: new Date().toISOString() });
      out[brand] = e.message;
    }
  }
  return out;
}

let running = null;
/** One refresh at a time. withHolidays also re-reads the council's page first. */
export function refresh({ withHolidays = false } = {}) {
  running ??= (async () => {
    const holidays = withHolidays ? await refreshHolidays() : null;
    const finds = await refreshFinds();
    return { holidays, finds };
  })().finally(() => { running = null; });
  return running;
}

const ageHours = (iso) => (iso ? (Date.now() - new Date(iso)) / 3_600_000 : Infinity);

/** Called on start and once a day. The council's page is read on the 1st of each month, or if a month has gone by. */
export function refreshIfDue({ daily = false } = {}) {
  const holidaysDue = ageHours(load("holidayStatus", {}).checkedAt) > 24 * 31 || (daily && new Date().getDate() === 1);
  const findsDue = daily || Object.keys(LINES).some((b) => ageHours(load(`findStatus:${b}`, {}).checkedAt) > 24);
  if (!holidaysDue && !findsDue) return null;
  return refresh({ withHolidays: holidaysDue }).then((r) => { console.log(new Date().toISOString(), "holiday search refreshed:", JSON.stringify(r)); return r; })
    .catch((e) => console.error("holiday search refresh failed:", e));
}

export function finderState() {
  const now = today();
  return {
    holidaysUrl: HOLIDAYS_URL,
    holidays: upcoming(),
    holidayStatus: load("holidayStatus", {}),
    lines: Object.fromEntries(Object.entries(LINES).map(([k, v]) => [k, { label: v.label, ...load(`findStatus:${k}`, {}) }])),
    sailings: Object.keys(LINES).flatMap((b) => load(`finds:${b}`, [])).filter((s) => s.date >= now),
    refreshing: !!running,
  };
}
