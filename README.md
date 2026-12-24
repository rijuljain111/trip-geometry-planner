# GeoRoute — Trip Route & Spatial Geometry Planner

[![Live App](https://img.shields.io/badge/Live%20Demo-trip--geometry--planner.vercel.app-0ea5e9?style=for-the-badge&logo=vercel&logoColor=white)](https://trip-geometry-planner.vercel.app)

> **Live App:** [https://trip-geometry-planner.vercel.app](https://trip-geometry-planner.vercel.app)

**GeoRoute** is a zero-database, zero-API-key Progressive Web App (PWA) for **India-focused** trip planning and spatial geometry analysis. Pin locations by searching landmarks/malls/stations, clicking the map, or using live GPS; toggle any stop on/off to see whether your trip forms a **Linear Corridor**, a **Triangle Zone**, or a **Convex Hull + Nearest-Neighbor Route**; share the exact map state via URL; and launch driving directions straight into Google Maps.

---

## Geospatial Theory & Algorithms

All geometric analysis lives in [`geometry.js`](./geometry.js) (`window.GeoRouteEngine`), powered by **Turf.js v7** with pure-JavaScript spherical fallbacks ($R = 6371.0088\text{ km}$) so core calculations remain resilient even if a CDN asset is unavailable.

### 1. Core Spherical Primitives
- **Distance:** `turf.distance` (fallback: Haversine formula).
- **Forward Bearing & Compass Labels:** `(turf.bearing + 360) % 360` mapped into 8 compass sectors (`Math.round((deg % 360) / 45) % 8`) to produce readable strings such as `North-to-South`.
- **Midpoint:** `turf.midpoint` (fallback: arithmetic lat/lng mean).
- **Cross-Track Perpendicular Deviation:** `turf.pointToLineDistance` (fallback: spherical cross-track formula):
  $$d_{\perp} = \left|\arcsin\!\left(\sin(d_{13}/R)\cdot\sin(\theta_{13} - \theta_{12})\right)\right| \cdot R$$

### 2. Shape Classification by Active Pin Count
Every pin has an **Include / Exclude** checkbox, allowing instant *what-if* geometric re-analysis:

| Active Pins | Mode | Geometric Computation |
| --- | --- | --- |
| `0–1` | `insufficient` | Prompts for at least 2 active pins |
| `2` | `two_points` | Connecting vector, distance (km), compass bearing, midpoint marker |
| `3` | `line` vs `triangle` | Identifies longest pair as outer endpoints and remaining pin as `middle`. If perpendicular deviation $d_{\perp} < 2.5\text{ km}$, classifies as a **Linear Corridor** (oriented N→S when $|\Delta\text{lat}| \ge |\Delta\text{lng}|$, else W→E). Otherwise classifies as a **Triangle Zone** |
| `4+` | `polygon` | Computes **Convex Hull** (`turf.convex`), polygon area (`turf.area / 1e6` km²), and multi-start greedy **Nearest-Neighbor TSP** route |

#### Triangle Zone Details
When 3 points exceed the `2.5 km` corridor threshold:
- Computes all 3 interior angles using the **Law of Cosines**.
- Selects the **Central Hub** minimizing total adjacent distance $\min(d_{01}+d_{02},\; d_{01}+d_{12},\; d_{02}+d_{12})$.
- Builds the suggested loop `[otherA, centralHub, otherB]`, displays total perimeter and polygon area (km²), and hands off `[otherA → centralHub → otherB]` to Google Maps.

#### 4+ Points Optimization
`nearestNeighborBestRoute` runs the greedy Nearest-Neighbor heuristic starting from **every** active pin and picks the ordering with the shortest total travel distance, avoiding the arbitrary start-node bias of single-pass greedy TSP.

### 3. Google Maps Handoff
`buildGoogleMapsDirUrl` generates `https://www.google.com/maps/dir/?api=1&travelmode=driving` with 6-decimal coordinates and up to **9 intermediate waypoints** (`slice(1, -1).slice(0, 9)`).

### 4. Dual-Provider India-Only Search & Fuzzy Ranking (`app.js`)
Searches are strictly gated to **India bounds** (`lat: 6.4..37.6`, `lng: 68.0..97.5`) and country codes `in`/`ind`:
1. **ArcGIS World GeocodeServer** (`countryCode=IND`, biased toward map center, `maxLocations=10`).
2. **OpenStreetMap Nominatim** (`countrycodes=in`, `addressdetails=1`, `namedetails=1`, `extratags=1`, `limit=8`).

Both run concurrently (`Promise.allSettled`, `350 ms` debounce, `AbortController`) with:
- Extra ArcGIS query variants for common transliteration endings (`y ↔ i`, e.g., `Infinity ↔ Infiniti`).
- **15 POI category hint matchers** (`mall`, `cinema`, `cafe`, `restaurant`, `hospital`, `station`, `metro`, `airport`, `hotel`, `temple`, `park`, `beach`, `college`, `fort/museum`, `dmart/market`) passing `arcgisCat` hints.
- Filler-word stripping (`in, at, near, around, of, the, india`), fuzzy prefix stemming (`ies|ie|ey|y|i`), exact/prefix boosts (`+42/+40/+28/+24`), hint-tag bonus (`+35`), parking penalty (`-18`), proximity bias (`max(0, 14 - distKm/100)`).
- Spatial deduplication within `0.45 km` (max `8` results) and a `60`-entry in-memory search cache rounded to `0.1°` tiles.

### 5. Zero-Database Cross-Device Sync & PWA
- **URL State (`?pins=`):** serializes pins as compact JSON `{ n, la, ln, lb, on, g }` → UTF-8 `TextEncoder` → URL-safe Base64 (`+→-`, `/→_`, stripped `=`). Opening a shared link hydrates the exact pins and saves them locally.
- **Local Storage:** persists under `georoute_spatial_pins_v1` (URL `?pins=` takes priority on boot).
- **Service Worker (`sw.js`, cache `georoute-shell-v3`):** pre-caches the 7 local app-shell assets using **network-first with cache fallback** for same-origin GETs (external tiles/CDNs/geocoders bypass the shell cache).
- **Built-In Demo Preset (`DEMO_GUJARAT_MUMBAI`):** Valsad, Borivali, Malad, and Andheri — uncheck Valsad to watch the Mumbai stops snap into a North-to-South **Linear Corridor**!

---

## Tech Stack & Files

- **Libraries (CDN):** Leaflet `1.9.4` + OpenStreetMap raster tiles, Turf.js `v7`
- **Core Stack:** Vanilla HTML5, CSS3, ES6+ JavaScript, Web App Manifest, Service Worker (zero backend, zero API keys)

| File | Responsibility |
| --- | --- |
| `index.html` | Map layout, sidebar, search bar, custom-pin modal |
| `geometry.js` | Turf.js + spherical fallback engine, corridor/triangle/hull/TSP logic, Google Maps URL builder |
| `app.js` | Dual-provider India geocoding, ranking/dedup, URL Base64 state, Leaflet rendering, GPS |
| `styles.css` | Dark responsive desktop sidebar & mobile panel styling |
| `manifest.json` / `sw.js` / `icon.svg` | Installable PWA shell |

---

## Run Locally

Serve over HTTP/HTTPS (required for Service Worker & `navigator.geolocation`):

```bash
python -m http.server 8080
# or
npx serve .
```

**Environment Variables:** None required.

---

## Author

Built by **Rijul Jain** · Computer Science & Bioscience, Uka Tarsadia University, Bardoli  
Portfolio: [https://rijul-jain.vercel.app](https://rijul-jain.vercel.app)
