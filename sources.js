// Every retailer answers the same question: for this cruise, what is the lowest cruise-only price
// per person (two adults sharing) for each cabin type on each sailing?
//   fetch(cruise, sailings) -> [{ date: "YYYY-MM-DD", prices: { INTERIOR: { amount, currency }, ... } }]
// `sailings` is [{ date, code }], where code is the cruise line's itinerary code for that sailing.
// `cruise.line` says whose cruise it is: "C" Celebrity, "R" Royal Caribbean.
// A sailing a retailer does not sell is simply left out. A throw means the retailer could not be
// read, and nothing is recorded for it at that check.
import { memory } from "./db.js";
import { fetchSailings } from "./retailers/celebrity.js";
import { fetchIglu } from "./retailers/iglu.js";
import { travelsSource } from "./retailers/travels.js";
import { fetchRol } from "./retailers/rol.js";
import { fetchPlanet } from "./retailers/planet.js";

// The cruise line's own price ("celebrity" or "royal", whichever the cruise belongs to) is checked
// before the others and supplies the itinerary codes.
// The order fixes each retailer's colour in the graphs, so add new ones at the end.
export const SOURCES = {
  celebrity: {
    label: "Celebrity",
    fetch: (cruise, sailings) => { const d = sailings.map((s) => s.date).sort(); return fetchSailings(cruise.ship_code, d[0], d.at(-1)); },
  },
  iglu: { label: "Iglu", fetch: fetchIglu },
  bolsover: { label: "Bolsover", fetch: travelsSource("https://www.bolsovercruiseclub.com") },
  seascanner: { label: "Seascanner", fetch: travelsSource("https://www.seascanner.co.uk") },
  rol: { label: "ROL", fetch: fetchRol(memory) },
  planet: { label: "Planet Cruise", fetch: fetchPlanet },
  royal: {
    label: "Royal Caribbean",
    fetch: (cruise, sailings) => { const d = sailings.map((s) => s.date).sort(); return fetchSailings(cruise.ship_code, d[0], d.at(-1), "R"); },
  },
};
