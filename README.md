# Cruise price tracker

Watches the Celebrity and Royal Caribbean sailings you choose and records the price of each cabin
type twice a day at six places: the cruise line itself, Iglu Cruise, Bolsover Cruise Club,
Seascanner, ROL Cruise and Planet Cruise. You can see when a price moves and who is cheapest.

## Run it on the server

Needs Docker. Copy this folder to the server, then:

    docker compose up -d --build

Open `http://<server-name>:8787`. Price history is kept in `./data`.

### Updating itself from GitHub

Run this once on the server, from this folder:

    ./scripts/install-auto-update.sh

From then on the server checks GitHub every 15 minutes. When `main` has something new it pulls it,
rebuilds and restarts; when nothing has changed it does nothing. What happened is written to
`auto-update.log` in this folder.

- If a new version fails to build, the version already running keeps running and the next check
  tries again.
- If files in this folder have been edited on the server, it stops and says so in the log rather
  than overwrite them.
- Anything merged to `main` goes live on its own, so only merge what should be running.
- To turn it off: `./scripts/install-auto-update.sh remove`.

Settings are in `docker-compose.yml`: the two check times (`CHECK_TIMES`, in the `TZ` timezone),
and an optional `NTFY_URL` that gets a message whenever a tracked price drops.

Without Docker: Node 22.13 or newer, then `npm start`. There are no packages to install.

## Using it

1. Search for a cruise by ship, place or itinerary, optionally between two dates.
2. Tick the sailing dates and cabin types to watch, then **Track this cruise**.
3. Prices are fetched straight away, then at each check time. **Check prices now** runs one on demand.

Each cell lists every retailer's current price, cheapest first and outlined in green, with the
change since it last moved. The line under the page title shows whether each retailer was read
successfully at the last check.

**Price graphs** under each cruise open a graph per cabin type for every sailing date, with one
line per retailer from the first check onwards. Hover or touch a graph to read a day's prices.

## School holiday cruise search

`/holidays` (linked from the top of the tracker) lists every Royal Caribbean and Celebrity sailing
that fits inside a school holiday: it leaves on or after the first day off and is back by the last
day off. Filter by holiday, cruise line, departure port (including "any UK port"), length, cabin
type, price and name; order by price, price per night, date or length. Any sailing can be sent to
the price tracker with one press.

- **Holiday dates** come from Durham County Council's published table
  (`https://www.durham.gov.uk/schoolholidays`). The page is re-read on the 1st of every month, so a
  new school year, or a return date that was missing, appears on its own; the header says what
  changed and when. Set `HOLIDAYS_URL` to use another council's page with the same kind of table.
- **Sailings and prices** come from each cruise line's own site, refreshed once a day at the first
  check time, or with "Refresh now".
- If the council's page or a cruise line cannot be read, the last good copy stays on screen and the
  header says so.
- Schools can set their own dates and training days; the council's table is the recommended one.

## What the prices mean

Every price is the lowest advertised **per person, two adults sharing, cruise only**, in pounds.

| Retailer | Where the price comes from | Cabin types |
| --- | --- | --- |
| Celebrity | The search service behind celebritycruises.com (UK prices) | All six |
| Royal Caribbean | The same service behind royalcaribbean.com (UK prices) | Inside, Outside, Balcony, Suite |
| Iglu | The sailing's page on iglucruise.com | Inside, Outside, Balcony, Suite |
| Bolsover | The sailing's page on bolsovercruiseclub.com | Inside, Outside, Balcony, Suite |
| Seascanner | The sailing's page on seascanner.co.uk | Inside, Outside, Balcony, Suite |
| ROL | The live-price panel of the sailing's page on rolcruise.co.uk | Inside, Outside, Balcony, Suite |
| Planet Cruise | The sailing's page on planetcruise.com | Inside, Outside, Balcony, Suite |

- A cruise is priced at its own cruise line and at the five retailers; every retailer sells both lines.
- Only Celebrity prices Concierge Class and AquaClass separately.
- Planet Cruise is a sister brand of Iglu, so the two often show the same price.
- Where a retailer sells a sailing only as a package with flights or a hotel, it is listed under
  "No cruise-only price" rather than compared unfairly.
- A retailer's lowest price can be a different fare from Celebrity's lowest: non-refundable, or a
  "guarantee" cabin where the cruise line picks the room. Extras (drinks, Wi-Fi, onboard credit)
  also differ. Check the fare before booking on price alone.

## How a wrong price is kept out

- **The right sailing.** Bolsover and Seascanner are asked for the cruise line's own itinerary code and
  date. ROL's page must carry that code and the right number of nights in its title. Iglu and
  Planet Cruise must match ship, date and nights, and be a no-fly cruise.
- **Not sold is not the same as not readable.** A retailer that does not sell a sailing is shown as
  having no price. A retailer that could not be read (site down, page redesigned) records nothing
  for that check, so the graph has no false gap, and the header shows it with a cross and the reason.
- **Retries.** A timeout or server error is tried once more before it counts as a failure.
- **Sanity check.** A retailer price under half or over double the cruise line's own price for the same cabin
  at the same check is treated as a misread page: it is not recorded and the header says so.
- **Tests.** `npm test` runs every page reader against saved pieces of the real pages.

## Adding another retailer

A retailer is one file in `retailers/` and one line in `sources.js`: a label and a
`fetch(cruise, sailings)` that returns `[{ date, prices: { INTERIOR: { amount, currency }, ... } }]`.
`retailers/travels.js` is the shortest worked example. Add a fixture and a test with it.

Tried and left out: Cruise118 and Cruise Kings refuse automated readers; Cruise.co.uk and Cruise
Nation have no page per sailing that can be read without their private search service.

## Keep in mind

- There is no sign-in. Keep it on the home network; do not expose port 8787 to the internet.
- Every retailer is read the way a browser reads it, a few requests per sailing twice a day, at
  about one request a second. If a site changes its pages, that retailer stops updating and the
  header says why; the others carry on.
- A check takes roughly ten to twenty seconds per tracked sailing.
