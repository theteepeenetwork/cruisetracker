// Iglu Cruise (iglucruise.com). Reads the public sitemap to find the page for a ship and date,
// then reads the "from" price per cabin type off that page. Only cruise-only listings count:
// Iglu also sells the same sailings bundled with flights and hotels, which are not comparable.
const BASE = "https://www.iglucruise.com";
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const META = { 1: "INTERIOR", 2: "OUTSIDE", 3: "BALCONY", 4: "DELUXE" }; // Iglu has no separate Concierge or AquaClass price
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,application/xml" }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Iglu answered ${res.status}`);
  return res.text();
}

const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const attr = (html, name) => {
  const m = html.match(new RegExp(`${name}='([^']*)'`));
  return m ? JSON.parse(unescape(m[1])) : null;
};

export function dateSlug(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const ord = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th";
  return `${d}${ord}-${MONTHS[m - 1]}-${y}`;
}
export const shipSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const LIST = { C: "cyc", R: "rlc" }; // Iglu's own short names for the two cruise lines
const sitemaps = {};
async function sailingUrls(line) {
  let sitemap = sitemaps[line] ?? { at: 0, urls: [] };
  if (!LIST[line]) return [];
  if (Date.now() - sitemap.at > 6 * 3600_000) {
    const xml = await get(`${BASE}/sitemap-products-${LIST[line]}.xml`);
    const urls = [...xml.matchAll(/<loc>([^<]+_c\d+)<\/loc>/g)].map((m) => m[1]);
    if (!urls.length) throw new Error("Iglu's list of sailings came back empty");
    sitemap = sitemaps[line] = { at: Date.now(), urls };
  }
  return sitemap.urls;
}

/** Prices from one sailing page, or null when it is a flight or hotel package, or a different length of cruise. */
export function parsePage(html, nights) {
  const title = unescape(html.match(/<title>([^<]*)/)?.[1] ?? "");
  const pageNights = Number(title.match(/\|\s*(\d+)\s+Nights?\s*\|/i)?.[1]);
  const tracked = attr(html, "data-track-prices"), listed = attr(html, "data-prices");
  if (!tracked || !listed || pageNights !== nights) return null;
  if (tracked.some((t) => t.DepartureAirport)) return null;
  const metaOf = new Map(listed.map((l) => [l.cabinGradeCode, l.cabinMetaType]));
  const prices = {};
  for (const t of tracked) {
    if (t.Occupancy !== "2A 0C") continue; // two adults sharing, the same basis as Celebrity's own price
    const cabin = META[metaOf.get(t.GradeCode)];
    if (cabin && t.PricePerPerson > 0 && !(prices[cabin]?.amount <= t.PricePerPerson))
      prices[cabin] = { amount: t.PricePerPerson, currency: "GBP" };
  }
  return prices;
}

export async function fetchIglu(cruise, sailings) {
  const dates = sailings.map((s) => s.date);
  const all = await sailingUrls(cruise.line || "C");
  const out = [];
  for (const date of dates) {
    const prefix = `${BASE}/${shipSlug(cruise.ship)}/${dateSlug(date)}_c`;
    for (const url of all.filter((u) => u.startsWith(prefix))) {
      await sleep(1000); // a person's pace, not a crawler's
      const prices = parsePage(await get(url), cruise.nights);
      if (prices) { out.push({ date, prices, url }); break; }
    }
  }
  return out;
}
