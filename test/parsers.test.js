// The parsers are the part most likely to break when a retailer changes its site, and the part
// where a mistake would put a wrong price in the history. These run against saved pieces of the
// real pages. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTravels } from "../retailers/travels.js";
import { parseRolLive, isVoyage } from "../retailers/rol.js";
import { parsePage as parseIglu, dateSlug, shipSlug } from "../retailers/iglu.js";
import { parsePlanet, planetDate } from "../retailers/planet.js";
import { cabinOf, slug } from "../retailers/http.js";

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const amounts = (prices) => Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, v.amount]));

test("Bolsover / Seascanner: reads the four cabin prices", () => {
  const prices = parseTravels(fx("bolsover-apex-2027-08-21.html"), "AX07U258_20270821");
  assert.deepEqual(amounts(prices), { INTERIOR: 1132, OUTSIDE: 1222, BALCONY: 1790, DELUXE: 4218 });
  assert.equal(prices.INTERIOR.currency, "GBP");
});

test("Bolsover / Seascanner: refuses a page for a different sailing", () => {
  assert.equal(parseTravels(fx("bolsover-apex-2027-08-21.html"), "AX07U258_20270828"), null);
});

test("ROL: recognises the voyage by code and length, and nothing else", () => {
  const page = fx("rol-apex-title.html");
  assert.equal(isVoyage(page, "AX07U258", 7), true);
  assert.equal(isVoyage(page, "AX07U259", 7), false);
  assert.equal(isVoyage(page, "AX07U25", 7), false);
  assert.equal(isVoyage(page, "AX07U258", 8), false);
});

test("ROL: reads live prices and leaves out a cabin type that is not listed", () => {
  const prices = parseRolLive(fx("rol-apex-live.html"));
  assert.deepEqual(amounts(prices), { INTERIOR: 1155, OUTSIDE: 1410, BALCONY: 2114 });
});

test("Iglu: two adults sharing only, lowest per cabin type", () => {
  assert.deepEqual(amounts(parseIglu(fx("iglu-apex-2027-08-21.html"), 7)), { INTERIOR: 1097, OUTSIDE: 1201, BALCONY: 1752, DELUXE: 4108 });
});

test("Iglu: refuses a different length of cruise and a flight package", () => {
  assert.equal(parseIglu(fx("iglu-apex-2027-08-21.html"), 8), null);
  assert.equal(parseIglu(fx("iglu-fly-package.html"), 11), null);
});

test("Planet Cruise: no-fly cruise of the right length only, lowest per cabin type", () => {
  const page = fx("planet-apex-2027-08-21.html");
  assert.deepEqual(amounts(parsePlanet(page, 7)), { INTERIOR: 1118, OUTSIDE: 1206, BALCONY: 1756, DELUXE: 4113 });
  assert.equal(parsePlanet(page, 8), null);
  assert.equal(parsePlanet(page.replaceAll("No Fly Cruise", "Fly Cruise"), 7), null);
  assert.equal(planetDate("2027-10-06"), "06-october-2027");
});

test("a changed page gives no prices rather than wrong ones", () => {
  assert.deepEqual(parseTravels("<html>AX07U258_20270821 redesigned</html>", "AX07U258_20270821"), {});
  assert.deepEqual(parseRolLive("<html>redesigned</html>"), {});
});

test("names", () => {
  assert.equal(dateSlug("2027-08-21"), "21st-august-2027");
  assert.equal(dateSlug("2027-06-11"), "11th-june-2027");
  assert.equal(dateSlug("2027-06-03"), "3rd-june-2027");
  assert.equal(shipSlug("Celebrity Apex"), "celebrity-apex");
  assert.equal(slug("Madeira, Canaries & Morocco"), "madeira-canaries-morocco");
  assert.equal(cabinOf("Oceanview stateroom"), "OUTSIDE");
  assert.equal(cabinOf("Inside stateroom"), "INTERIOR");
  assert.equal(cabinOf("Mystery Class"), null);
});
