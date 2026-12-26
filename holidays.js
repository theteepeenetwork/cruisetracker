// School holidays, read from the council's published table (Durham County Council by default).
import { getPage, unescapeHtml } from "./retailers/http.js";

export const HOLIDAYS_URL = process.env.HOLIDAYS_URL || "https://www.durham.gov.uk/schoolholidays";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86_400_000);

/** "Monday 22 February 2027" -> "2027-02-22"; anything else -> null. */
export function parseDate(text) {
  const m = text.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  if (month < 0) return null;
  const iso = `${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return addDays(iso, 0) === iso ? iso : null; // rejects 31 February and the like
}

const cell = (html) => unescapeHtml(html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ")).replace(/[\s\u00a0]+/g, " ").trim();

/**
 * Every holiday in the page's tables: { name, closes, reopens, first, last }.
 * "closes" is the last school day and "reopens" the first day back, as the council prints them;
 * first and last are the first and last days off. A holiday whose return date is not published
 * yet comes back with reopens, first and last null.
 */
export function parseHolidays(html) {
  const byName = new Map();
  for (const [, row] of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => cell(m[1]));
    if (cells.length < 2 || !cells[0]) continue;
    const closes = parseDate(cells[1]);
    if (!closes) continue;
    const reopens = parseDate(cells[2] || "");
    if (reopens && (reopens <= closes || daysBetween(closes, reopens) > 70)) throw new Error(`the dates for ${cells[0]} do not make sense (${cells[1]} to ${cells[2]})`);
    // The summer holiday is listed twice, once at the end of a year with no return date. The full row wins.
    if (byName.get(cells[0])?.reopens && !reopens) continue;
    byName.set(cells[0], { name: cells[0], closes, reopens, first: reopens ? addDays(closes, 1) : null, last: reopens ? addDays(reopens, -1) : null });
  }
  return [...byName.values()].sort((a, b) => a.closes.localeCompare(b.closes));
}

export async function fetchHolidays() {
  // The council's site answers "not found" to anything but a browser's own Accept header.
  const page = await getPage(HOLIDAYS_URL, { headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-language": "en-GB,en;q=0.9" } });
  if (page.status !== 200) throw new Error(`the council's page answered ${page.status}`);
  const list = parseHolidays(page.text);
  if (!list.some((h) => h.reopens)) throw new Error("the council's page has changed and no holiday dates could be read");
  return list;
}

/** A cruise fits when it leaves on or after the first day off and is back by the last day off. */
export const fits = (h, date, nights) => !!h.first && date >= h.first && addDays(date, nights) <= h.last;
