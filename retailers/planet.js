// Planet Cruise (planetcruise.com). A sister brand of Iglu, so its prices often match Iglu's, but it
// runs its own offers. The sailing's page is found in the public sitemap by ship and date, and only
// a "No Fly Cruise" of the right length counts, so a flight or hotel package is never compared.
import { getPage, slug, sleep, unescapeHtml, cabinOf, gbp } from "./http.js";

const BASE = "https://www.planetcruise.com";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export const planetDate = (iso) => { const [y, m, d] = iso.split("-"); return `${d}-${MONTHS[Number(m) - 1]}-${y}`; };

const LIST = { C: ["cyc", "celebrity-cruises"], R: ["rlc", "royal-caribbean-cruises"] }; // sitemap name, folder
const sitemaps = {};
async function sailingUrls(line) {
  let sitemap = sitemaps[line] ?? { at: 0, urls: [] };
  if (Date.now() - sitemap.at > 6 * 3600_000) {
    const page = await getPage(`${BASE}/en/sitemap-products-${LIST[line][0]}.xml`);
    if (page.status !== 200) throw new Error(`sitemap answered ${page.status}`);
    const urls = [...page.text.matchAll(/<loc>([^<]+\/\d+)<\/loc>/g)].map((m) => m[1].trim());
    if (!urls.length) throw new Error("list of sailings came back empty");
    sitemap = sitemaps[line] = { at: Date.now(), urls };
  }
  return sitemap.urls;
}

/** Prices from one sailing page; null when it is a package or a different length; {} if unreadable. */
export function parsePlanet(html, nights) {
  const text = unescapeHtml(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " | ").replace(/\s+/g, " "));
  const m = text.match(/Departure:[^|]*(?:\|\s*)+(\d+) nights?\s*(?:\|\s*)+([^|]*)/i);
  if (!m || Number(m[1]) !== nights || !/No Fly Cruise/i.test(m[2])) return null;
  const prices = {};
  // The "Cabins & prices" list: one heading per cabin type with its "Price From".
  const re = /cabin-accordion__name">\s*<strong>\s*([^<]+?)\s*<\/strong>\s*<small>\s*Price From:\s*(?:&#163;|£)([\d,]+)\s*pp/g;
  for (const [, label, raw] of html.matchAll(re)) {
    const cabin = cabinOf(label), amount = Number(raw.replace(/,/g, ""));
    if (cabin && amount > 0 && !(prices[cabin]?.amount <= amount)) prices[cabin] = gbp(amount);
  }
  return prices;
}

export async function fetchPlanet(cruise, sailings) {
  const line = cruise.line || "C";
  if (!LIST[line]) return [];
  const all = await sailingUrls(line);
  const out = [];
  for (const s of sailings) {
    const prefix = `${BASE}/en/${LIST[line][1]}/${slug(cruise.ship)}/${planetDate(s.date)}/`;
    for (const url of all.filter((u) => u.startsWith(prefix))) {
      await sleep(1000);
      const page = await getPage(url);
      if (page.status !== 200) continue; // listed but gone: treat as not sold
      const prices = parsePlanet(page.text, cruise.nights);
      if (!prices) continue; // a package, or another cruise leaving the same day
      if (!Object.keys(prices).length) throw new Error("page layout changed, no prices could be read");
      out.push({ date: s.date, prices, url });
      break;
    }
  }
  return out;
}
