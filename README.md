# Transit

A phone-first web app for the Toronto area and Calgary. It answers one question: what is my best way there right now, and where is the vehicle I need?

![The home, stop and route screens in light and dark](docs/screens.jpg)

<sub>Map: OpenFreeMap © OpenMapTiles, data from OpenStreetMap</sub>

- **Choose a city.** The Toronto area covers the TTC, GO Transit, UP Express, York Region, Mississauga, Brampton, Durham, Hamilton, Burlington, Oakville and Milton together, so a trip can cross from one to the next. Calgary covers its buses and the CTrain.
- **Plan** a trip and see which vehicle you would board, how far away it is and when to leave.
- **Favourite** trips, routes, stops and places, with live times on the home screen.
- **Follow** vehicles on a live map you can turn and tilt into 3D, with gaps and bunching along a route.
- **Honest times.** Every time says Live, Live estimate (subway and CTrain) or Scheduled. GO, UP Express and Oakville publish no open live feed, so theirs are always Scheduled. Old positions turn grey.
- **On the map**, each vehicle shows its number and the minutes to your stop. The next one to arrive pulses, with its path to your stop drawn in. Tap another vehicle to see its path instead.
- **Every stop** is on the map as a blue sign that shows a bus, streetcar, light rail, subway or train. Tap one to see what is coming.

This is a personal project and is not run by any transit agency. Times can be wrong. For questions, [open an issue](https://github.com/saad-git-007/toronto-transit/issues).

## Run it on your computer

You need Node 22 or newer and `unzip`.

```sh
npm install
npm run schedule                                   # downloads every agency's schedule
printf 'PASSCODE=choose-one\nSESSION_KEY=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npx wrangler d1 migrations apply transit --local
npm run build && npm run preview
```

Open the address it prints and log in with your passcode.

## Put it online

There are two ways, both sized to fit Cloudflare's free plan. Run `npx wrangler login` first.

**Open, on Cloudflare Pages.** Anyone with the link can use it. Favourites stay in each person's browser and nothing is saved on the server.

```sh
npx wrangler pages project create your-name --production-branch main --compatibility-date 2026-12-01
npm run schedule && npm run build && npx wrangler pages deploy dist --project-name your-name --branch main
```

**Private, on a Worker with a passcode.** Favourites are kept in your own database and follow you between devices.

1. `npx wrangler d1 create transit`, then copy the `database_id` it prints into `wrangler.jsonc`.
2. `npx wrangler d1 migrations apply transit --remote`
3. `npm run schedule && npm run build && npx wrangler deploy`
4. `npx wrangler secret put PASSCODE` with a long passcode, and `npx wrangler secret put SESSION_KEY` with a random value. The app stays shut until both are set. Changing the passcode logs every device out.

**Keep the schedule fresh.** Agencies replace their schedules every few weeks, and live matching stops working on an old one. The daily job in `.github/workflows/schedule.yml` rebuilds it, and updates the Pages site named in it if the repository has the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. GitHub pauses scheduled jobs after 60 days without a commit. The app warns you when its schedule has expired.

## How it works

| Part | What it does |
|---|---|
| `scripts/build-schedule.mjs` | Turns each agency's GTFS file into small files, one per route, and a compact network for the route finder |
| `worker/` | A relay that cuts the live feeds down to the routes on screen, plus the login and saved items of the private version |
| `functions/` | Runs the same server code on Cloudflare Pages, without a passcode or a database |
| `src/lib/regions.ts` | The cities, their agencies and what each one publishes. Adding a city starts here |
| `src/lib/router.ts` | Finds trips on the device, across agencies and without a connection |
| `src/lib/` | Reads the live feeds, matches a planned trip to a real vehicle, ranks options |
| `src/ui/glass.ts` | Bends the map under the rim of the glass panel |
| `src/ui/night.ts` | Recolours the Liberty map for dark mode, since Liberty is light only |

The app sends your start and destination to Transitous when you search, and the map service can see the area you view. Favourites stay in your browser, or in your own database in the private version.

## Checks

`npm test` runs the unit tests, including text and button contrast over the darkest and lightest map. `npm run stage1` repeats the trip-matching test. Results: [trip matching](docs/stage1-20261222-0247.md) and [interface audit](docs/ui-audit.md).

## Transit data across Canada

[`docs/canada-feeds.json`](docs/canada-feeds.json) lists 166 Canadian transit systems tested on 22 December 2026: links to their schedules and live feeds, licences, and known problems. 28 were ready to use, 62 need a daytime check or permission, 7 need a free key, 55 publish a schedule only and 14 had nothing usable. Feeds change, so test one again before relying on it.

## Licence

Code: [MIT](LICENSE). Data, borrowed code and the TTC logo: [NOTICE.md](NOTICE.md).
