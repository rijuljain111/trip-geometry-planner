# GeoRoute — Trip Route & Spatial Geometry Planner

Pure static HTML, CSS, and JavaScript web application + PWA (zero backend, zero database, zero API keys required).

## Stack
- **Leaflet.js + OpenStreetMap:** Interactive map tiles, custom pins, midpoint/corridor/triangle/convex-hull overlays
- **Nominatim API:** Free autocomplete place search
- **Turf.js:** `turf.distance`, `turf.bearing`, `turf.midpoint`, `turf.pointToLineDistance`, `turf.convex`, `turf.area`
- **Google Maps Handoff:** One-click `"Open Route in Google Maps"` deep links with computed optimal waypoint order
- **Zero-DB Persistence:** `localStorage` + shareable `?pins=...` URL state for cross-device transfer
