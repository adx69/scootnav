# ScootNav

Turn-by-turn scooty navigation on an Amazfit Active 2 (Round). No iPhone app and
no Apple developer account: the watch app is a Zepp OS mini-program installed
through the Zepp app's Developer Mode. Routing runs on your own server.

```
watch/    Zepp OS app (watch pages + side service that runs inside the Zepp app)
server/   Dokploy stack: Valhalla router (South + East India OSM) + small API
```

## Phase 0 — prove the platform works

### 1. Server (Dokploy on the Oracle ARM box)

1. Put this repo in a private Git repo (GitHub etc.) that Dokploy can pull.
2. Dokploy → Create service → **Compose** → source = that repo,
   compose path `server/docker-compose.yml`.
3. Environment: `API_KEY=<random>`. Make one with:
   ```bash
   openssl rand -hex 24
   ```
4. Domains: host `maps.adityax.in` → service `api` → port `3000` → HTTPS on.
   DNS: `A` record for `maps` → the Oracle box's public IP. (Oracle also needs
   80/443 open in the VCN security list and the instance firewall; Dokploy
   setups usually already have this.)
5. Deploy. First run: `osm-prep` downloads + merges ~810 MB, then `valhalla`
   builds tiles. Expect 1–3 hours on 2 OCPU. Follow the `valhalla` logs.
6. Done when https://maps.adityax.in/health shows `"valhalla":"up"`.

Disk: allow ~15 GB for the volume. RAM: the tile build should fit in 12 GB.

### 2. Watch app

1. Open the iPhone Zepp app → Profile → Settings → About → tap the Zepp
   logo 7 times. A **Developer Mode** entry appears in Settings.
2. `cp watch/shared/secrets.example.js watch/shared/secrets.js` and set the same key
   there (`secrets.js` is gitignored).
3. On the Mac:
   ```bash
   cd watch && npm install
   ```
   ```bash
   npx zeus login
   ```
   ```bash
   npx zeus preview
   ```
   Pick **Amazfit Active 2**, then scan the QR code from Zepp app →
   Developer Mode → Scan. ScootNav installs on the watch.

### 3. What to test and note down

| Page | Do | Note |
|---|---|---|
| GPS test | Stand outside, then ride a bit | Time to first fix, "every N s", whether km/h and heading look sane |
| Map + buzz demo | Let the simulated ride run; tap to switch heading-up / north-up | `draw N ms` (want < 150), can you tell LEFT (short-short) from RIGHT (one long) without looking? |
| Server test | Health, then Test route. Try again with the phone **locked in your pocket** | Round-trip ms, KB size, whether it fails when the phone is locked |

These numbers decide phase 2: how often to redraw, and whether a route
request must be made with the phone unlocked.

## Phase 2 — navigation (testable indoors)

Home screen:
- **Demo ride** — a real SRM → Guduvanchery route (bundled, works with no
  network or server) ridden by a simulator. Tap the screen to switch ×1 / ×4 speed.
- **Go to…** — saved places (`watch/shared/places.js`). "Mode" toggles:
  - *GPS*: waits for a fix, asks your server for a route from where you are,
    reroutes when you're 35 m+ off the line for 3 fixes.
  - *Simulate*: asks your server for a route from a nearby start place and rides it.
- **Tests** — the phase 0 screens.

Buzz cues are **off** (`HAPTICS` in `watch/shared/config.js`): the left/right
patterns were too hard to tell apart on the wrist.

Map: heading-up, turns smoothly ahead of bends, shows ~10 s of road ahead and
zooms in as a turn gets close. Real roads around the route are drawn under it
(grey by size, flyovers light with a dark edge). Bottom line shows draw time.

### Offline maps (phase 4)

Home → **Offline maps** → tap **SRM / GST Road** (or Patna) while the phone
has network. The watch stores road tiles (0.01°, ~1.1 km each) in its own
storage. During any ride, if your current tile is downloaded, the map draws
from the stored tiles instead of the route corridor (footer says
"offline map"), so streets keep showing with no network. Rerouting still
needs network.

Server endpoints for this (all need `x-api-key`):
- `GET /regions` → downloadable areas
- `GET /pack?region=srm` → `{ tiles: [[i, j, bytes], ...] }` (non-empty tiles only)
- `GET /tiles?k=1283_8004,1283_8005` → `{ tiles: [{ i, j, origin, ways }] }`, up to 60 per request

### Send places from your iPhone (Google Maps → watch)

No app needed: a Shortcut sends whatever you share to your server, and the
watch shows it at the top of **Go to…** under "From phone".

Make the Shortcut once (Shortcuts app → **+**):
1. Tap the ⓘ (or the title) → turn on **Show in Share Sheet**. Accepted
   types: **URLs** and **Text** only.
2. Add action **Get Contents of URL**:
   - URL: `https://maps.adityax.in/share`
   - Method: **POST**
   - Headers: `x-api-key` = your API key (same as in `watch/shared/config.js`)
   - Request Body: **JSON**, one field `text` (Text) = **Shortcut Input**
3. Add action **Get Dictionary Value** → key `message` (from Contents of URL).
4. Add action **Show Notification** → Dictionary Value.
5. Name it **Send to watch**.

Use: in Google Maps open a place → **Share** → **Send to watch**. You get a
"Sent to watch: <name>" notification. On the watch open **Go to…** (the phone
needs to be nearby with network for it to fetch the list). Apple Maps shares and
plain "12.82, 80.04" text work too.

**Search** on the watch: **Go to… → Search…** opens the keyboard (you can
switch it to voice). Results come from OpenStreetMap (Photon), nearest to your
last GPS position first.

Server endpoints (need `x-api-key`): `POST /share` (JSON `{ text }` or plain
text), `GET /dest` → `{ pending, recent }`, `GET /search?q=&lat=&lon=`.

### When the network drops

- **No route possible** (no network at start, or the server can't route): the
  watch switches to **map-only** mode — the downloaded map around you, an
  orange pointer and dashed line towards the destination, and the
  straight-line distance. Home → **Map** opens the same view without a
  destination. Tests → **Map-only demo** shows it indoors.
- **App closed mid-ride**: the route is saved on the watch. Home shows
  **Resume: <place>** for 4 hours; it continues with no network.
- **Arrival** shows a trip summary: distance, minutes, average speed.

## Server API

- `GET /health` → `{ ok, valhalla: "up" | "down" }` (no key)
- `POST /route` with header `x-api-key`, body `{ from: {lat, lon}, to: {lat, lon} }` →
  `{ v, dist, time, pts: [[lat, lon]…], steps: [{ i, k, text, street, dist, time, hint }], segs: [[startIdx, cls]…] }`
  - `k`: L, R, SL, SR, HL, HR, KL, KR, U, S, RB, RBX, START, ARRIVE
  - `hint`: Take flyover, Leave flyover, Service road, Join main road, Take the ramp, Flyover ramp
  - `cls`: M main road, F flyover, S service road, R other
  - `id`: pass to `/roads`
- `GET /roads?id=<route id>` → roads within 250 m of that route:
  `{ origin: [lat, lon], ways: [[code, x0, y0, dx, dy, …]] }` in whole metres;
  `code` = 0 major, 1 secondary/tertiary, 2 minor, 3 service, 4 link, +8 if bridge.
  Built from Chennai + Patna road files that `osm-prep` makes with osmium.

Run the API tests:
```bash
cd server/api && npm test
```

## Roadmap

1. Phase 0 (this) — GPS, drawing, haptics, server chain on the real watch
2. Real navigation — saved places → route → follow GPS → arrow, distance, ETA, buzz cues, off-route → reroute
3. Map view from the route + nearby roads, styled by road type
4. Offline SRM pack (Tambaram ↔ Maraimalai Nagar) stored on the watch; off-route fallback without network
5. Search, Google Maps share → iOS Shortcut → server, ride log + personal ETA
