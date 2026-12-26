// ROL Cruise. Its sailing pages are named by an internal number, so the page is found once through
// the public sitemap (same sail date, then confirmed by the "Voyage <itinerary code>" in the page
// title) and remembered. Prices come from the page's live-price panel, not the headline "from"
// price, which can be an older advertised figure.
import { getPage, slug, sleep, titleOf, unescapeHtml, cabinOf, gbp } from "./http.js";

const BASE = "https://www.rolcruise.co.uk";
const SEASONS = ["winter", "spring", "summer", "autumn"];
const MAX_CANDIDATES = 6;

const sitemaps = new Map(); // year -> { at, urls }
async function yearUrls(year) {
  const hit = sitemaps.get(year);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.urls;
  const urls = [];
  for (const season of SEASONS) {
    const page = await getPage(`${BASE}/sitemap/cruise-details/${year}/${season}.xml`);
    if (page.status === 404) continue;
    if (page.status !== 200) throw new Error(`sitemap answered ${page.status}`);
    urls.push(...[...page.text.matchAll(/<loc>([^<]+\/cruise-detail\/[^<]+)<\/loc>/g)].map((m) => m[1].trim()));
  }
  if (!urls.length) throw new Error(`sitemap for ${year} came back empty`);
  sitemaps.set(year, { at: Date.now(), urls });
  return urls;
}

/** True when a sailing page's title is this voyage: same itinerary code and length. */
export const isVoyage = (html, code, nights) => {
  const t = titleOf(html);
  return new RegExp(`Voyage\\s+${code}\\b`).test(t) && new RegExp(`\\(${nights} nights?\\)`, "i").test(t);
};

export function parseRolLive(html) {
  const prices = {};
  const re = /<label for="price-tab-input-([a-z-]+)"[\s\S]*?price-tab--price">\s*([^<]+)</g;
  for (const [, key, raw] of html.matchAll(re)) {
    const cabin = cabinOf(key), amount = Number(unescapeHtml(raw).replace(/[^\d.]/g, ""));
    if (cabin && amount > 0) prices[cabin] = gbp(amount);
  }
  return prices;
}

async function findPage(cruise, s) {
  const dated = (await yearUrls(s.date.slice(0, 4))).filter((u) => u.endsWith(`-${s.date}`));
  const wanted = slug(cruise.name);
  // Pages named like Celebrity's itinerary first; then the rest of that day's sailings, up to a limit.
  const ordered = [...dated.filter((u) => u.includes(`-${wanted}-`)), ...dated.filter((u) => !u.includes(`-${wanted}-`))];
  for (const url of ordered.slice(0, MAX_CANDIDATES)) {
    await sleep(1000);
    const page = await getPage(url);
    if (page.status === 200 && isVoyage(page.text, s.code, cruise.nights)) return url.split("/cruise-detail/")[1];
  }
  return null;
}

export const fetchRol = (memory) => async function (cruise, sailings) {
  const out = [];
  for (const s of sailings) {
    if (!s.code) continue;
    const key = `${s.code}_${s.date}`;
    let page = null, name = memory.get("rol", key);
    for (let attempt = 0; attempt < 2 && !page; attempt++) {
      if (!name) { name = await findPage(cruise, s); if (!name) break; memory.set("rol", key, name); }
      await sleep(1000);
      const live = await getPage(`${BASE}/cruise-cabins/${name}?live=true&cache=false`, { headers: { "x-requested-with": "XMLHttpRequest" }, timeout: 120_000 });
      if (live.status === 200) page = live;
      else if (live.status === 404 || (live.status >= 300 && live.status < 400)) { memory.delete("rol", key); name = null; } // page moved: look again
      else throw new Error(`answered ${live.status}`);
    }
    if (!page) continue;
    const prices = parseRolLive(page.text);
    if (!Object.keys(prices).length) throw new Error("live prices could not be read");
    out.push({ date: s.date, prices, url: `${BASE}/cruise-detail/${name}` });
  }
  return out;
};
