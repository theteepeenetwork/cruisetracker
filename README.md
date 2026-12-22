# Cruise price tracker

Watches Celebrity Cruises sailings you choose and records the price of each cabin type twice a
day, at Celebrity itself and at Iglu Cruise, so you can see when a price moves and who is cheapest.

## Run it on the server

Needs Docker. Copy this folder to the server, then:

    docker compose up -d --build

Open `http://<server-name>:8787`. Price history is kept in `./data`.

Settings are in `docker-compose.yml`: the two check times (`CHECK_TIMES`, in the `TZ` timezone),
and an optional `NTFY_URL` that gets a message whenever a tracked price drops.

Without Docker: Node 22.13 or newer, then `npm start`. There are no packages to install.

## Using it

1. Search for a cruise by ship, place or itinerary, optionally between two dates.
2. Tick the sailing dates and cabin types to watch, then **Track this cruise**.
3. Prices are fetched straight away, then at each check time. **Check prices now** runs one on demand.

Each cell shows every retailer's current price, the change since it last moved and the lowest
price seen. The cheapest retailer is outlined in green.

**Price graphs** under each cruise open a graph per cabin type for every sailing date, with one
line per retailer from the first check onwards. Hover or touch a graph to read a day's prices.

## What the prices mean

- Every price is the lowest advertised **per person, two adults sharing, cruise only**, in pounds.
- **Celebrity** comes from the search service behind celebritycruises.com (UK prices).
- **Iglu** comes from the sailing's page on iglucruise.com. Iglu shows Inside, Outside, Balcony
  and Suite only, so Concierge Class and AquaClass have no Iglu price. Where Iglu sells a sailing
  only as a package with flights or a hotel, it is shown as "no cruise-only price" rather than
  compared unfairly.
- Retailers' extras (drinks, Wi-Fi, onboard credit) differ and are not part of the number.

## Adding another retailer

A retailer is one entry in `sources.js`: a label and a `fetch(cruise, dates)` that returns
`[{ date, prices: { INTERIOR: { amount, currency }, ... } }]`. `iglu.js` is the worked example.

## Keep in mind

- There is no sign-in. Keep it on the home network; do not expose port 8787 to the internet.
- Both retailers are read the way a browser reads them, a handful of requests twice a day. If
  either site changes its pages, that retailer's column stops updating and the header says why.
