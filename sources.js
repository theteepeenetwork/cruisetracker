// Every retailer answers the same question: for this cruise (ship + dates), what is the
// lowest per-person price for each cabin type on each date?
//   fetch(cruise, dates) -> [{ date: "YYYY-MM-DD", prices: { INTERIOR: { amount, currency }, ... } }]
import { fetchSailings } from "./celebrity.js";
import { fetchIglu } from "./iglu.js";

export const SOURCES = {
  celebrity: {
    label: "Celebrity",
    fetch: (cruise, dates) => fetchSailings(cruise.ship_code, dates[0], dates.at(-1)),
  },
  iglu: { label: "Iglu", fetch: fetchIglu },
};
