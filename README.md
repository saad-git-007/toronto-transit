# Toronto transit

A private, phone-first web app for the TTC. It answers one question: what is my best way there right now, and where is the vehicle I need?

![The stop and route screens in light and dark](docs/screens.jpg)

- **Plan** a trip and see which vehicle you would board, how far away it is and when to leave.
- **Favourite** trips, routes, stops and places, with live times on the home screen.
- **Follow** vehicles on a tilted 3D map, with gaps and bunching along a route.
- **Honest times.** Every time says Live, Live estimate (subway) or Scheduled. Old positions turn grey and show their age.

This is a personal project and is not run by the TTC. Times can be wrong. For questions, [open an issue](https://github.com/saad-git-007/toronto-transit/issues).

## Run it on your computer

You need Node 22 or newer and `unzip`.

```sh
npm install
npm run schedule                                   # downloads the TTC schedule, about 10 seconds
printf 'PASSCODE=choose-one\nSESSION_KEY=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npx wrangler d1 migrations apply transit --local
npm run build && npm run preview
```

Open the address it prints and log in with your passcode.

## Put it online

It runs on one Cloudflare Worker and one D1 database, sized to fit the free plan.

1. `npx wrangler login`
2. `npx wrangler d1 create transit`, then copy the `database_id` it prints into `wrangler.jsonc`.
3. `npx wrangler d1 migrations apply transit --remote`
4. `npx wrangler secret put PASSCODE` with a long passcode, and `npx wrangler secret put SESSION_KEY` with a random value. Changing the passcode logs every device out.
5. `npm run schedule && npm run build && npx wrangler deploy`

**Keep the schedule fresh.** The TTC replaces its schedule every few weeks, and live matching stops working on an old one. The daily job in `.github/workflows/schedule.yml` rebuilds it, and deploys if the repository has the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. GitHub pauses scheduled jobs after 60 days without a commit. The app warns you when its schedule has expired.

## How it works

| Part | What it does |
|---|---|
| `scripts/build-schedule.mjs` | Turns the TTC's GTFS file into small files, one per route |
| `worker/` | Login, saved items, and a relay that cuts the live feeds down to the routes on screen |
| `src/lib/` | Reads the live feed, matches a planned trip to a real vehicle, ranks options |
| `src/ui/glass.ts` | Bends the map under the rim of the glass panel |
| `src/ui/night.ts` | Recolours the Liberty map for dark mode, since Liberty is light only |

The app sends your start and destination to Transitous when you search, and the map service can see the area you view. Favourites stay in your own database.

## Checks

`npm test` runs the unit tests, including text and button contrast over the darkest and lightest map. `npm run stage1` repeats the trip-matching test. Results: [trip matching](docs/stage1-20261222-0247.md) and [interface audit](docs/ui-audit.md).

## Licence

Code: [MIT](LICENSE). Data and borrowed code: [NOTICE.md](NOTICE.md).
