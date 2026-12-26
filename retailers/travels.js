// Bolsover Cruise Club and Seascanner run the same shop software. A sailing's page is addressed by
// the cruise line's own itinerary code and sail date, so there is nothing to search for and no way to land
// on a different cruise: a sailing they do not sell redirects away instead.
import { getPage, slug, sleep, cabinOf, gbp } from "./http.js";

export function parseTravels(html, productCode) {
  if (!html.includes(productCode)) return null; // not the page we asked for
  const prices = {};
  const re = /<h4[^>]*>([^<]+)<\/h4>(?:<span data-testid="product-cabin-price-original"[^>]*>[^<]*<\/span>)?<span data-testid="product-cabin-price" data-amount="([\d.]+)"/g;
  for (const [, label, amount] of html.matchAll(re)) {
    const cabin = cabinOf(label);
    if (cabin && Number(amount) > 0 && !(prices[cabin]?.amount <= Number(amount))) prices[cabin] = gbp(amount);
  }
  return prices;
}

export const travelsSource = (base) => async function fetchTravels(cruise, sailings) {
  const out = [];
  for (const s of sailings) {
    if (!s.code) continue; // the itinerary code is not known yet
    const productCode = `${s.code}_${s.date.replaceAll("-", "")}`;
    const url = `${base}/travels/${cruise.line === "R" ? "royal-caribbean" : "celebrity-cruises"}-${slug(cruise.ship)}-cruise-${cruise.nights}-nights-${s.code}?productCode=${productCode}&type=DynamicPackage`;
    await sleep(1000);
    const page = await getPage(url);
    if (page.status >= 300 && page.status < 400 || page.status === 404) continue; // not sold here
    if (page.status !== 200) throw new Error(`answered ${page.status}`);
    const prices = parseTravels(page.text, productCode);
    if (!prices) throw new Error("returned a page for a different sailing");
    // A page for the right sailing with no readable prices means the site changed: say so, record nothing.
    if (!Object.keys(prices).length) throw new Error("page layout changed, no prices could be read");
    out.push({ date: s.date, prices, url });
  }
  return out;
};
