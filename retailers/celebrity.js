// Talks to the same search endpoint Celebrity's own website uses.
const ENDPOINT = "https://www.celebritycruises.com/cruises/graph";
const COUNTRY = process.env.COUNTRY || "GBR";
const CURRENCY = process.env.CURRENCY || "GBP";

export const CABINS = {
  INTERIOR: "Inside",
  OUTSIDE: "Ocean View",
  BALCONY: "Veranda",
  CONCIERGE: "Concierge Class",
  AQUA: "AquaClass",
  DELUXE: "The Retreat (suites)",
};

const QUERY = `query cruiseSearch_Cruises($filters: String, $sort: CruiseSearchSort, $pagination: CruiseSearchPagination) {
  cruiseSearch(filters: $filters, sort: $sort, pagination: $pagination) {
    results { total cruises {
      id
      masterSailing { itinerary { name totalNights ship { name code } departurePort { name } } }
      sailings { id sailDate stateroomClassPricing { price { value currency { code } } stateroomClass { id } } }
    } }
  }
}`;

async function page(filters, skip) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json", accept: "application/json",
      brand: "C", country: COUNTRY, currency: CURRENCY, language: "en",
      "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    },
    body: JSON.stringify({ query: QUERY, variables: { filters, sort: { by: "RECOMMENDED" }, pagination: { count: 100, skip } } }),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`Celebrity's site answered ${res.status} with something that was not data`); }
  if (body.errors?.length) throw new Error(`Celebrity's site refused the search: ${body.errors[0].message}`);
  return body.data.cruiseSearch.results;
}

async function query(filters) {
  const out = [];
  for (let skip = 0; ; skip += 100) {
    const r = await page(filters, skip);
    out.push(...r.cruises);
    if (!r.cruises.length || out.length >= r.total) break;
  }
  return out.map((c) => {
    const it = c.masterSailing.itinerary;
    return {
      id: c.id, name: it.name, nights: it.totalNights,
      ship: it.ship.name, shipCode: it.ship.code, port: it.departurePort?.name ?? "",
      sailings: c.sailings.map((s) => ({
        date: s.sailDate,
        code: String(s.id || "").split("_")[0] || null, // Celebrity's itinerary code; other retailers address the sailing by it
        prices: Object.fromEntries(s.stateroomClassPricing.filter((p) => p.price)
          .map((p) => [p.stateroomClass.id, { amount: p.price.value, currency: p.price.currency.code }])),
      })).sort((a, b) => a.date.localeCompare(b.date)),
    };
  });
}

const cache = new Map(); // filters -> { at, data }, so typing in the search box does not hammer the site
async function cached(filters) {
  const hit = cache.get(filters);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
  const data = await query(filters);
  cache.set(filters, { at: Date.now(), data });
  return data;
}

/** Find cruises. q matches the itinerary name, ship or departure port; from/to are YYYY-MM-DD. */
export async function searchCruises({ q = "", from = "", to = "", id = "" }) {
  if (id) return query(`id:${id}`);
  const filters = from || to ? `startDate:${from || "2000-01-01"}~${to || "2100-01-01"}` : "";
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return (await cached(filters)).filter((c) => {
    const hay = `${c.name} ${c.ship} ${c.port} ${c.nights} night`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Live prices for one ship between two dates. A ship starts one cruise on a given day, so ship + date names a sailing. */
export async function fetchSailings(shipCode, from, to) {
  const cruises = await query(`ship:${shipCode}|startDate:${from}~${to}`);
  return cruises.flatMap((c) => c.sailings);
}
