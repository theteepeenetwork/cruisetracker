// Every sailing a cruise line has between two dates, from the search service behind its own website.
// Royal Caribbean and Celebrity are sister companies and run the same service.
import { sleep } from "./http.js";

export const LINES = {
  R: { label: "Royal Caribbean", source: "royal", cabins: ["INTERIOR", "OUTSIDE", "BALCONY", "DELUXE"], endpoint: "https://www.royalcaribbean.com/cruises/graph", site: "https://www.royalcaribbean.com/gbr/en/cruises" },
  C: { label: "Celebrity", source: "celebrity", cabins: ["INTERIOR", "OUTSIDE", "BALCONY", "CONCIERGE", "AQUA", "DELUXE"], endpoint: "https://www.celebritycruises.com/cruises/graph", site: "https://www.celebritycruises.com/gb/cruises" },
};
const COUNTRY = process.env.COUNTRY || "GBR";
const CURRENCY = process.env.CURRENCY || "GBP";

const QUERY = `query cruiseSearch_Cruises($filters: String, $sort: CruiseSearchSort, $pagination: CruiseSearchPagination) {
  cruiseSearch(filters: $filters, sort: $sort, pagination: $pagination) {
    results { total cruises {
      id
      masterSailing { itinerary { name totalNights ship { name code } departurePort { name region } destination { name } } }
      sailings { id sailDate stateroomClassPricing { price { value currency { code } } stateroomClass { id } } }
    } }
  }
}`;

async function page(brand, filters, skip) {
  const line = LINES[brand];
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await sleep(3000);
    try {
      const res = await fetch(line.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json", accept: "application/json",
          brand, country: COUNTRY, currency: CURRENCY, language: "en",
          "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        },
        body: JSON.stringify({ query: QUERY, variables: { filters, sort: { by: "RECOMMENDED" }, pagination: { count: 100, skip } } }),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await res.text();
      let body;
      try { body = JSON.parse(text); } catch { throw new Error(`${line.label}'s site answered ${res.status} with something that was not data`); }
      if (body.errors?.length) throw new Error(`${line.label}'s site refused the search: ${body.errors[0].message}`);
      return body.data.cruiseSearch.results;
    } catch (e) { lastError = e.name === "TimeoutError" ? new Error(`${line.label}'s site did not answer in time`) : e; }
  }
  throw lastError;
}

/** Flatten the service's answer into one row per sailing. */
export function rowsFrom(brand, cruises) {
  const line = LINES[brand];
  return cruises.flatMap((c) => {
    const it = c.masterSailing?.itinerary;
    if (!it?.ship?.code || !it.totalNights) return [];
    return (c.sailings || []).map((s) => ({
      line: brand, cruiseId: c.id, name: it.name, nights: it.totalNights,
      ship: it.ship.name, shipCode: it.ship.code,
      port: it.departurePort?.name ?? "", region: it.departurePort?.region ?? "", destination: it.destination?.name ?? "",
      date: s.sailDate,
      prices: Object.fromEntries((s.stateroomClassPricing || []).filter((p) => p.price?.value > 0 && p.price.currency?.code === CURRENCY)
        .map((p) => [p.stateroomClass.id, p.price.value])),
      url: `${line.site}?search=ship:${it.ship.code}%7CstartDate:${s.sailDate}~${s.sailDate}`,
    }));
  });
}

export async function sailingsBetween(brand, from, to) {
  const cruises = [];
  for (let skip = 0; skip < 3000; skip += 100) {
    const r = await page(brand, `startDate:${from}~${to}`, skip);
    cruises.push(...r.cruises);
    if (!r.cruises.length || cruises.length >= r.total) break;
    await sleep(500);
  }
  return rowsFrom(brand, cruises).filter((s) => s.date >= from && s.date <= to);
}
