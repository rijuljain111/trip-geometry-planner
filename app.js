(function () {
  "use strict";

  const STORAGE_KEY = "georoute_spatial_pins_v1";
  const LABELS = ["Stop", "Home", "Friend's Place", "Transit Hub"];

  const DEMO_GUJARAT_MUMBAI = [
    { name: "Valsad", lat: 20.5992, lng: 72.9342, label: "Origin", active: true, isLive: false },
    { name: "Borivali", lat: 19.2307, lng: 72.8567, label: "Outer North", active: true, isLive: false },
    { name: "Malad", lat: 19.1874, lng: 72.8484, label: "Middle Hub", active: true, isLive: false },
    { name: "Andheri", lat: 19.1136, lng: 72.8697, label: "Outer South", active: true, isLive: false }
  ];

  // State
  let pins = [];
  let pendingMapCoords = null;
  let searchTimer = null;
  let searchAbort = null;
  let mobileShowMapOnly = false;

  // DOM Elements
  const searchInput = document.getElementById("searchInput");
  const searchSpinner = document.getElementById("searchSpinner");
  const searchResults = document.getElementById("searchResults");
  const liveLocationBtn = document.getElementById("liveLocationBtn");
  const fitMapBtn = document.getElementById("fitMapBtn");
  const clearAllBtn = document.getElementById("clearAllBtn");
  const demoBtn = document.getElementById("demoBtn");
  const copyLinkBtn = document.getElementById("copyLinkBtn");
  const mobileToggleBtn = document.getElementById("mobileToggleBtn");
  const sidebarPanel = document.getElementById("sidebarPanel");
  const pinsSummary = document.getElementById("pinsSummary");
  const pinsList = document.getElementById("pinsList");
  const shapeBadge = document.getElementById("shapeBadge");
  const insightBody = document.getElementById("insightBody");
  const toastBanner = document.getElementById("toastBanner");

  // Modal Elements
  const pinModalBackdrop = document.getElementById("pinModalBackdrop");
  const pinModalForm = document.getElementById("pinModalForm");
  const pinModalCoords = document.getElementById("pinModalCoords");
  const pinNameInput = document.getElementById("pinNameInput");
  const pinLabelSelect = document.getElementById("pinLabelSelect");
  const pinCustomLabelInput = document.getElementById("pinCustomLabelInput");
  const pinCancelBtn = document.getElementById("pinCancelBtn");

  // Leaflet Setup
  const map = L.map("map", { zoomControl: true }).setView([19.8, 72.88], 8);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);

  const markerLayer = L.layerGroup().addTo(map);
  const geometryLayer = L.layerGroup().addTo(map);

  function createId() {
    return "pin_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
  }

  function showToast(msg) {
    toastBanner.textContent = msg;
    toastBanner.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      toastBanner.classList.add("hidden");
    }, 2800);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function persistPins() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(pins));
    } catch {
      // Ignore quota errors cleanly
    }
  }

  function loadInitialPins() {
    const params = new URLSearchParams(window.location.search);
    const urlEncoded = params.get("pins");
    if (urlEncoded) {
      const fromUrl = window.GeoRouteEngine.decodePinsFromUrl(urlEncoded);
      if (fromUrl && fromUrl.length > 0) {
        pins = fromUrl;
        persistPins();
        showToast("Loaded " + pins.length + " shared pin(s) from URL!");
        return;
      }
    }

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          pins = parsed;
          return;
        }
      }
    } catch {
      // Fallback to empty
    }
    pins = [];
  }

  function addPin(name, lat, lng, label, active, isLive) {
    if (isLive) {
      pins = pins.filter((p) => !p.isLive);
      pins.unshift({
        id: createId(),
        name: name || "My Live GPS",
        lat: Number(lat),
        lng: Number(lng),
        label: label || "Live GPS",
        active: active !== false,
        isLive: true
      });
    } else {
      pins.push({
        id: createId(),
        name: name.trim(),
        lat: Number(lat),
        lng: Number(lng),
        label: label || "Stop",
        active: active !== false,
        isLive: false
      });
    }
    persistPins();
    renderAll(true);
  }

  function fitMapToPins(targetPins) {
    const list = targetPins && targetPins.length > 0 ? targetPins : pins;
    if (list.length === 0) return;
    if (list.length === 1) {
      map.setView([list[0].lat, list[0].lng], 13);
      return;
    }
    const bounds = L.latLngBounds(list.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds, { padding: [46, 46], maxZoom: 14 });
  }

  function renderPinsList() {
    const activeCount = pins.filter((p) => p.active).length;
    pinsSummary.textContent = activeCount + " active / " + pins.length + " total";

    if (pins.length === 0) {
      pinsList.innerHTML =
        '<div class="empty-state">No locations pinned yet. Search a place above, click the map, or load the Gujarat → Mumbai demo!</div>';
      return;
    }

    pinsList.innerHTML = "";
    pins.forEach((pin) => {
      const item = document.createElement("div");
      item.className = "pin-item" + (pin.active ? "" : " inactive");

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(pin.active);
      cb.title = "Include/exclude from route geometry analysis";
      cb.addEventListener("change", () => {
        pin.active = cb.checked;
        persistPins();
        renderAll(false);
      });

      const main = document.createElement("div");
      main.className = "pin-main";

      const top = document.createElement("div");
      top.className = "pin-top";

      const nameEl = document.createElement("span");
      nameEl.className = "pin-name";
      nameEl.textContent = pin.name;

      const labelBtn = document.createElement("button");
      labelBtn.type = "button";
      labelBtn.className = "pin-label-pill";
      labelBtn.textContent = pin.label || "Stop";
      labelBtn.title = "Click to cycle label (Stop / Home / Friend's Place / Transit Hub)";
      labelBtn.addEventListener("click", () => {
        const curIdx = LABELS.indexOf(pin.label);
        pin.label = LABELS[(curIdx + 1) % LABELS.length];
        persistPins();
        renderAll(false);
      });

      top.appendChild(nameEl);
      top.appendChild(labelBtn);

      const coordsEl = document.createElement("div");
      coordsEl.className = "pin-coords";
      coordsEl.textContent = pin.lat.toFixed(4) + ", " + pin.lng.toFixed(4);

      main.appendChild(top);
      main.appendChild(coordsEl);

      const actions = document.createElement("div");
      actions.className = "pin-actions";

      const gmapsLink = document.createElement("a");
      gmapsLink.className = "icon-btn";
      gmapsLink.href = window.GeoRouteEngine.buildGoogleMapsPinUrl(pin);
      gmapsLink.target = "_blank";
      gmapsLink.rel = "noreferrer";
      gmapsLink.textContent = "Map↗";
      gmapsLink.title = "Open this pin in Google Maps";

      const focusBtn = document.createElement("button");
      focusBtn.type = "button";
      focusBtn.className = "icon-btn";
      focusBtn.textContent = "◎";
      focusBtn.title = "Center map on this pin";
      focusBtn.addEventListener("click", () => {
        map.setView([pin.lat, pin.lng], 13);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "icon-btn";
      delBtn.textContent = "✕";
      delBtn.title = "Delete pin";
      delBtn.addEventListener("click", () => {
        pins = pins.filter((p) => p.id !== pin.id);
        persistPins();
        renderAll(false);
      });

      actions.appendChild(gmapsLink);
      actions.appendChild(focusBtn);
      actions.appendChild(delBtn);

      item.appendChild(cb);
      item.appendChild(main);
      item.appendChild(actions);
      pinsList.appendChild(item);
    });
  }

  function renderMapAndGeometry(shouldFit) {
    markerLayer.clearLayers();
    geometryLayer.clearLayers();

    const activePins = pins.filter((p) => p.active);
    const insight = window.GeoRouteEngine.analyzeRouteGeometry(activePins, window.turf);

    // Map step numbers for active ordered stops
    const stepById = new Map();
    if (insight.orderedStops) {
      insight.orderedStops.forEach((p, idx) => stepById.set(p.id, idx + 1));
    }

    const hubId = insight.middleHub
      ? insight.middleHub.id
      : insight.centralHub
      ? insight.centralHub.id
      : null;

    // Render all pins
    pins.forEach((pin) => {
      if (pin.isLive) {
        const gpsIcon = L.divIcon({
          className: "",
          html: '<div class="live-gps-pulse" title="Live GPS Position"></div>',
          iconSize: [18, 18],
          iconAnchor: [9, 9]
        });
        L.marker([pin.lat, pin.lng], { icon: gpsIcon })
          .bindPopup(
            "<strong>" +
              escapeHtml(pin.name) +
              "</strong><br/>Status: " +
              (pin.active ? "Included in Geometry" : "Excluded")
          )
          .addTo(markerLayer);
        return;
      }

      const stepNum = stepById.get(pin.id);
      const isHub = hubId === pin.id;
      const badgeCls =
        "custom-pin-badge" +
        (isHub ? " hub" : "") +
        (pin.active ? "" : " muted-pin");

      const html =
        '<div class="' +
        badgeCls +
        '">' +
        (stepNum ? '<span class="step-chip">' + stepNum + "</span>" : "") +
        "<span>" +
        escapeHtml(pin.name) +
        "</span>" +
        "</div>";

      const badgeIcon = L.divIcon({
        className: "",
        html: html,
        iconAnchor: [14, 14]
      });

      L.marker([pin.lat, pin.lng], { icon: badgeIcon })
        .bindPopup(
          "<strong>" +
            escapeHtml(pin.name) +
            "</strong> (" +
            escapeHtml(pin.label || "Stop") +
            ")<br/>" +
            pin.lat.toFixed(5) +
            ", " +
            pin.lng.toFixed(5) +
            '<br/><a href="' +
            window.GeoRouteEngine.buildGoogleMapsPinUrl(pin) +
            '" target="_blank" rel="noreferrer">Open in Google Maps ↗</a>'
        )
        .addTo(markerLayer);
    });

    // Draw spatial geometry overlays
    if (insight.mode === "two_points") {
      const coords = insight.orderedStops.map((p) => [p.lat, p.lng]);
      L.polyline(coords, { color: "#38bdf8", weight: 4, opacity: 0.9 }).addTo(geometryLayer);

      const mp = insight.midpoint;
      L.circleMarker([mp.lat, mp.lng], {
        radius: 6,
        color: "#fbbf24",
        fillColor: "#fbbf24",
        fillOpacity: 1
      })
        .bindTooltip("Midpoint (" + insight.distanceKm.toFixed(2) + " km)", {
          permanent: true,
          direction: "top",
          className: "edge-distance-tag"
        })
        .addTo(geometryLayer);
    } else if (insight.mode === "line") {
      const coords = insight.orderedStops.map((p) => [p.lat, p.lng]);
      // Direct outer endpoint reference line (dashed)
      L.polyline(
        [
          [insight.outerStart.lat, insight.outerStart.lng],
          [insight.outerEnd.lat, insight.outerEnd.lng]
        ],
        { color: "#94a3b8", weight: 2, dashArray: "6 6", opacity: 0.65 }
      ).addTo(geometryLayer);

      // Highlight sequential corridor
      L.polyline(coords, { color: "#10b981", weight: 5, opacity: 0.92 }).addTo(geometryLayer);

      insight.legs.forEach((leg) => {
        const midLat = (leg.from.lat + leg.to.lat) / 2;
        const midLng = (leg.from.lng + leg.to.lng) / 2;
        L.marker([midLat, midLng], {
          icon: L.divIcon({
            className: "edge-distance-tag",
            html: leg.distanceKm.toFixed(1) + " km"
          })
        }).addTo(geometryLayer);
      });
    } else if (insight.mode === "triangle") {
      const polyCoords = activePins.map((p) => [p.lat, p.lng]);
      L.polygon(polyCoords, {
        color: "#38bdf8",
        weight: 3,
        fillColor: "#38bdf8",
        fillOpacity: 0.16
      }).addTo(geometryLayer);

      insight.sides.forEach((side) => {
        L.marker([side.midpoint.lat, side.midpoint.lng], {
          icon: L.divIcon({
            className: "edge-distance-tag",
            html: side.distanceKm.toFixed(1) + " km"
          })
        }).addTo(geometryLayer);
      });
    } else if (insight.mode === "polygon") {
      if (insight.hullLatLngs) {
        L.polygon(insight.hullLatLngs, {
          color: "#a78bfa",
          weight: 2.5,
          dashArray: "6 4",
          fillColor: "#a78bfa",
          fillOpacity: 0.12
        }).addTo(geometryLayer);
      }

      const routeCoords = insight.orderedStops.map((p) => [p.lat, p.lng]);
      L.polyline(routeCoords, { color: "#10b981", weight: 4, opacity: 0.92 }).addTo(geometryLayer);

      insight.legs.forEach((leg) => {
        const midLat = (leg.from.lat + leg.to.lat) / 2;
        const midLng = (leg.from.lng + leg.to.lng) / 2;
        L.marker([midLat, midLng], {
          icon: L.divIcon({
            className: "edge-distance-tag",
            html: leg.distanceKm.toFixed(1) + " km"
          })
        }).addTo(geometryLayer);
      });
    }

    renderInsightCard(insight);

    if (shouldFit) {
      fitMapToPins(activePins.length > 0 ? activePins : pins);
    }
  }

  function renderInsightCard(insight) {
    shapeBadge.textContent = insight.badge || "Idle";

    if (insight.mode === "insufficient") {
      insightBody.innerHTML =
        '<p class="insight-title">' +
        escapeHtml(insight.title) +
        "</p>" +
        '<p class="muted">' +
        escapeHtml(insight.subtitle) +
        "</p>";
      return;
    }

    let metricsHtml = "";
    if (insight.mode === "two_points") {
      metricsHtml =
        '<div class="metrics-grid">' +
        '<div class="metric-box"><div class="metric-k">Distance</div><div class="metric-v">' +
        insight.distanceKm.toFixed(2) +
        " km</div></div>" +
        '<div class="metric-box"><div class="metric-k">Direction</div><div class="metric-v">' +
        escapeHtml(insight.directionLabel) +
        "</div></div>" +
        "</div>";
    } else if (insight.mode === "line") {
      metricsHtml =
        '<div class="metrics-grid">' +
        '<div class="metric-box"><div class="metric-k">Corridor Total</div><div class="metric-v">' +
        insight.totalDistanceKm.toFixed(2) +
        " km</div></div>" +
        '<div class="metric-box"><div class="metric-k">Line Deviation</div><div class="metric-v">' +
        insight.deviationKm.toFixed(2) +
        " km (&lt;2.5)</div></div>" +
        '<div class="metric-box"><div class="metric-k">Outer Endpoints</div><div class="metric-v">' +
        escapeHtml(insight.outerStart.name + " & " + insight.outerEnd.name) +
        "</div></div>" +
        '<div class="metric-box"><div class="metric-k">Middle Hub</div><div class="metric-v">' +
        escapeHtml(insight.middleHub.name) +
        "</div></div>" +
        "</div>";
    } else if (insight.mode === "triangle") {
      const anglesSummary = insight.vertices
        .map((v) => escapeHtml(v.pin.name) + ": " + Math.round(v.angleDeg) + "°")
        .join(" • ");
      metricsHtml =
        '<div class="metrics-grid">' +
        '<div class="metric-box"><div class="metric-k">Perimeter</div><div class="metric-v">' +
        insight.perimeterKm.toFixed(2) +
        " km</div></div>" +
        '<div class="metric-box"><div class="metric-k">Central Hub</div><div class="metric-v">' +
        escapeHtml(insight.centralHub.name) +
        "</div></div>" +
        '<div class="metric-box"><div class="metric-k">Polygon Area</div><div class="metric-v">' +
        insight.areaKm2.toFixed(1) +
        " km²</div></div>" +
        '<div class="metric-box"><div class="metric-k">Line Offset</div><div class="metric-v">' +
        insight.deviationKm.toFixed(2) +
        " km</div></div>" +
        "</div>" +
        '<div class="legs-list"><strong>Angles:</strong> ' +
        anglesSummary +
        "</div>";
    } else if (insight.mode === "polygon") {
      metricsHtml =
        '<div class="metrics-grid">' +
        '<div class="metric-box"><div class="metric-k">Shortest Route</div><div class="metric-v">' +
        insight.totalDistanceKm.toFixed(2) +
        " km</div></div>" +
        '<div class="metric-box"><div class="metric-k">Convex Area</div><div class="metric-v">' +
        (insight.hullAreaKm2 > 0 ? insight.hullAreaKm2.toFixed(1) + " km²" : "Linear") +
        "</div></div>" +
        "</div>";
    }

    const legsHtml =
      insight.legs && insight.legs.length > 0
        ? '<div class="legs-list">' +
          insight.legs
            .map(
              (leg, idx) =>
                "<div><strong>" +
                (idx + 1) +
                ".</strong> " +
                escapeHtml(leg.from.name) +
                " → " +
                escapeHtml(leg.to.name) +
                " <strong>(" +
                leg.distanceKm.toFixed(2) +
                " km)</strong></div>"
            )
            .join("") +
          "</div>"
        : "";

    const gmapsBtn = insight.googleMapsUrl
      ? '<a class="btn btn-gmaps" href="' +
        insight.googleMapsUrl +
        '" target="_blank" rel="noreferrer">Open Optimal Route in Google Maps ↗</a>'
      : "";

    insightBody.innerHTML =
      '<p class="insight-title">' +
      escapeHtml(insight.title) +
      "</p>" +
      metricsHtml +
      legsHtml +
      '<p class="insight-rec">' +
      escapeHtml(insight.recommendation) +
      "</p>" +
      gmapsBtn;
  }

  function renderAll(shouldFit) {
    renderPinsList();
    renderMapAndGeometry(shouldFit);
  }

  // India-only multi-source place & POI search (ArcGIS India + Nominatim India)
  const INDIA_BOUNDS = { minLat: 6.4, maxLat: 37.6, minLng: 68.0, maxLng: 97.5 };
  const QUERY_FILLER_WORDS = new Set(["in", "at", "near", "around", "of", "the", "india"]);
  const STEM_EXCLUDED_WORDS = new Set([
    "city", "colony", "society", "dairy", "bakery", "library", "university",
    "factory", "gallery", "academy", "pharmacy", "grocery", "jewellery",
    "laundry", "mumbai", "delhi", "chennai", "kolkata", "nagpur", "valsad",
    "andheri", "borivali", "malad", "kandivali", "goregaon", "bandra"
  ]);
  const POI_CATEGORY_HINTS = [
    {
      words: ["mall", "malls", "plaza", "galleria", "marketcity", "shopping", "hypermarket"],
      osmTags: ["shop:mall", "building:retail", "landuse:retail"],
      arcgisCat: "Shopping Center",
      badge: "Mall",
      pinLabel: "Mall"
    },
    {
      words: ["cinema", "cinemas", "multiplex", "theatre", "theater", "movie", "pvr", "inox", "cinepolis"],
      osmTags: ["amenity:cinema"],
      arcgisCat: "Movie Theater,Cinema",
      badge: "Cinema",
      pinLabel: "Cinema"
    },
    {
      words: ["cafe", "cafes", "coffee", "bakery", "starbucks"],
      osmTags: ["amenity:cafe"],
      arcgisCat: "Coffee Shop",
      badge: "Cafe",
      pinLabel: "Cafe"
    },
    {
      words: ["restaurant", "restaurants", "food", "dining", "dhaba", "eatery"],
      osmTags: ["amenity:restaurant", "amenity:fast_food"],
      arcgisCat: "Food",
      badge: "Food",
      pinLabel: "Stop"
    },
    {
      words: ["hospital", "hospitals", "clinic", "clinics", "medical", "medicare"],
      osmTags: ["amenity:hospital", "amenity:clinic"],
      arcgisCat: "Hospital,Medical Clinic",
      badge: "Hospital",
      pinLabel: "Stop"
    },
    {
      words: ["station", "stations", "railway", "junction", "terminus"],
      osmTags: ["railway:station"],
      arcgisCat: "Train Station",
      badge: "Station",
      pinLabel: "Station"
    },
    {
      words: ["metro"],
      osmTags: ["railway:station", "station:subway"],
      arcgisCat: "Metro Station",
      badge: "Metro",
      pinLabel: "Station"
    },
    {
      words: ["airport", "airports", "aerodrome", "terminal"],
      osmTags: ["aeroway:aerodrome"],
      arcgisCat: "Airport",
      badge: "Airport",
      pinLabel: "Airport"
    },
    {
      words: ["hotel", "hotels", "resort", "resorts", "lodge"],
      osmTags: ["tourism:hotel", "tourism:resort"],
      arcgisCat: "Hotel",
      badge: "Hotel",
      pinLabel: "Stay"
    },
    {
      words: ["temple", "temples", "mandir", "church", "mosque", "masjid", "gurudwara", "dargah"],
      osmTags: ["amenity:place_of_worship"],
      arcgisCat: "Place of Worship",
      badge: "Landmark",
      pinLabel: "Landmark"
    },
    {
      words: ["park", "parks", "garden", "gardens"],
      osmTags: ["leisure:park"],
      arcgisCat: "Park",
      badge: "Park",
      pinLabel: "Stop"
    },
    {
      words: ["beach", "beaches"],
      osmTags: ["natural:beach"],
      arcgisCat: "Beach,Tourist Attraction",
      badge: "Beach",
      pinLabel: "Landmark"
    },
    {
      words: ["college", "university", "institute", "campus", "school"],
      osmTags: ["amenity:university", "amenity:college", "amenity:school"],
      arcgisCat: "University,College,School",
      badge: "Campus",
      pinLabel: "Campus"
    },
    {
      words: ["fort", "museum", "monument", "palace", "attraction"],
      osmTags: ["tourism:attraction", "historic:fort", "tourism:museum"],
      arcgisCat: "Tourist Attraction,Museum,Historical Monument",
      badge: "Landmark",
      pinLabel: "Landmark"
    },
    {
      words: ["dmart", "supermarket", "market"],
      osmTags: ["shop:supermarket", "shop:department_store", "amenity:marketplace"],
      arcgisCat: "Grocery,Department Store",
      badge: "Market",
      pinLabel: "Stop"
    }
  ];
  const OSM_META_MAP = {
    "shop:mall": { badge: "Mall", pinLabel: "Mall", boost: 36 },
    "landuse:retail": { badge: "Retail / Mall", pinLabel: "Mall", boost: 22 },
    "building:retail": { badge: "Mall", pinLabel: "Mall", boost: 24 },
    "building:commercial": { badge: "Commercial", pinLabel: "Stop", boost: 14 },
    "landuse:commercial": { badge: "Commercial", pinLabel: "Stop", boost: 12 },
    "amenity:cinema": { badge: "Cinema", pinLabel: "Cinema", boost: 26 },
    "amenity:cafe": { badge: "Cafe", pinLabel: "Cafe", boost: 24 },
    "amenity:restaurant": { badge: "Restaurant", pinLabel: "Stop", boost: 22 },
    "amenity:fast_food": { badge: "Food", pinLabel: "Stop", boost: 12 },
    "amenity:food_court": { badge: "Food Court", pinLabel: "Stop", boost: 6 },
    "amenity:parking": { badge: "Parking", pinLabel: "Stop", boost: -18 },
    "amenity:hospital": { badge: "Hospital", pinLabel: "Stop", boost: 24 },
    "amenity:clinic": { badge: "Clinic", pinLabel: "Stop", boost: 20 },
    "railway:station": { badge: "Station", pinLabel: "Station", boost: 28 },
    "station:subway": { badge: "Metro", pinLabel: "Station", boost: 28 },
    "aeroway:aerodrome": { badge: "Airport", pinLabel: "Airport", boost: 30 },
    "tourism:hotel": { badge: "Hotel", pinLabel: "Stay", boost: 22 },
    "tourism:resort": { badge: "Resort", pinLabel: "Stay", boost: 22 },
    "tourism:attraction": { badge: "Landmark", pinLabel: "Landmark", boost: 26 },
    "tourism:museum": { badge: "Museum", pinLabel: "Landmark", boost: 24 },
    "historic:monument": { badge: "Monument", pinLabel: "Landmark", boost: 26 },
    "historic:fort": { badge: "Fort", pinLabel: "Landmark", boost: 26 },
    "amenity:place_of_worship": { badge: "Landmark", pinLabel: "Landmark", boost: 22 },
    "leisure:park": { badge: "Park", pinLabel: "Stop", boost: 20 },
    "natural:beach": { badge: "Beach", pinLabel: "Landmark", boost: 26 },
    "amenity:university": { badge: "Campus", pinLabel: "Campus", boost: 24 },
    "amenity:college": { badge: "College", pinLabel: "Campus", boost: 22 },
    "amenity:school": { badge: "School", pinLabel: "Campus", boost: 16 },
    "shop:supermarket": { badge: "Market", pinLabel: "Stop", boost: 22 },
    "shop:department_store": { badge: "Store", pinLabel: "Stop", boost: 20 },
    "place:city": { badge: "City", pinLabel: "Stop", boost: 28 },
    "place:town": { badge: "Town", pinLabel: "Stop", boost: 26 },
    "place:suburb": { badge: "Area", pinLabel: "Stop", boost: 22 },
    "place:neighbourhood": { badge: "Locality", pinLabel: "Stop", boost: 18 },
    "place:village": { badge: "Village", pinLabel: "Stop", boost: 16 },
    "place:county": { badge: "District", pinLabel: "Stop", boost: 14 },
    "boundary:administrative": { badge: "Region", pinLabel: "Stop", boost: 12 }
  };
  const ARCGIS_TYPE_META = {
    "shopping center": { badge: "Mall", pinLabel: "Mall", boost: 38, osmTag: "shop:mall" },
    "movie theater": { badge: "Cinema", pinLabel: "Cinema", boost: 28, osmTag: "amenity:cinema" },
    "cinema": { badge: "Cinema", pinLabel: "Cinema", boost: 28, osmTag: "amenity:cinema" },
    "coffee shop": { badge: "Cafe", pinLabel: "Cafe", boost: 26, osmTag: "amenity:cafe" },
    "hospital": { badge: "Hospital", pinLabel: "Stop", boost: 26, osmTag: "amenity:hospital" },
    "medical clinic": { badge: "Clinic", pinLabel: "Stop", boost: 22, osmTag: "amenity:clinic" },
    "train station": { badge: "Station", pinLabel: "Station", boost: 28, osmTag: "railway:station" },
    "metro station": { badge: "Metro", pinLabel: "Station", boost: 28, osmTag: "station:subway" },
    "airport": { badge: "Airport", pinLabel: "Airport", boost: 30, osmTag: "aeroway:aerodrome" },
    "hotel": { badge: "Hotel", pinLabel: "Stay", boost: 24, osmTag: "tourism:hotel" },
    "place of worship": { badge: "Landmark", pinLabel: "Landmark", boost: 24, osmTag: "amenity:place_of_worship" },
    "park": { badge: "Park", pinLabel: "Stop", boost: 22, osmTag: "leisure:park" },
    "beach": { badge: "Beach", pinLabel: "Landmark", boost: 26, osmTag: "natural:beach" },
    "tourist attraction": { badge: "Landmark", pinLabel: "Landmark", boost: 26, osmTag: "tourism:attraction" },
    "museum": { badge: "Museum", pinLabel: "Landmark", boost: 24, osmTag: "tourism:museum" },
    "historical monument": { badge: "Monument", pinLabel: "Landmark", boost: 26, osmTag: "historic:monument" },
    "university": { badge: "Campus", pinLabel: "Campus", boost: 26, osmTag: "amenity:university" },
    "college": { badge: "College", pinLabel: "Campus", boost: 24, osmTag: "amenity:college" },
    "school": { badge: "School", pinLabel: "Campus", boost: 18, osmTag: "amenity:school" },
    "grocery": { badge: "Market", pinLabel: "Stop", boost: 20, osmTag: "shop:supermarket" },
    "department store": { badge: "Store", pinLabel: "Stop", boost: 22, osmTag: "shop:department_store" },
    "city": { badge: "City", pinLabel: "Stop", boost: 30, osmTag: "place:city" },
    "town": { badge: "Town", pinLabel: "Stop", boost: 26, osmTag: "place:town" },
    "neighborhood": { badge: "Area", pinLabel: "Stop", boost: 22, osmTag: "place:suburb" },
    "district": { badge: "District", pinLabel: "Stop", boost: 16, osmTag: "place:county" },
    "county": { badge: "District", pinLabel: "Stop", boost: 14, osmTag: "place:county" }
  };

  const searchCache = new Map();
  let currentSearchItems = [];
  let highlightedResultIndex = -1;

  function isStrictlyIndia(lat, lng, countryCode) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    if (
      lat < INDIA_BOUNDS.minLat ||
      lat > INDIA_BOUNDS.maxLat ||
      lng < INDIA_BOUNDS.minLng ||
      lng > INDIA_BOUNDS.maxLng
    ) {
      return false;
    }
    const cc = String(countryCode || "").trim().toLowerCase();
    return cc === "in" || cc === "ind";
  }

  function approxKm(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function normalizeText(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildFuzzyStemToken(token) {
    if (token.length < 5 || STEM_EXCLUDED_WORDS.has(token)) return token;
    // Matches Indian/OSM transliteration spelling differences like Infinity <-> Infiniti
    if (/(ies|ie|ey|y|i)$/.test(token)) {
      return token.replace(/(ies|ie|ey|y|i)$/, "");
    }
    return token;
  }

  function flipTransliterationEnding(token) {
    if (token.length < 5 || STEM_EXCLUDED_WORDS.has(token)) return token;
    if (token.endsWith("y")) return token.slice(0, -1) + "i";
    if (token.endsWith("i")) return token.slice(0, -1) + "y";
    return token;
  }

  function buildIndiaSearchPlan(rawQuery) {
    const tokens = normalizeText(rawQuery).split(" ").filter(Boolean);
    const singularizedTokens = [];
    const matchedHints = [];
    const coreTokens = [];

    tokens.forEach((tok) => {
      if (QUERY_FILLER_WORDS.has(tok)) return;
      let singular = tok;
      let matchedHint = null;
      for (const hint of POI_CATEGORY_HINTS) {
        if (hint.words.includes(tok)) {
          matchedHint = hint;
          singular = hint.words[0];
          break;
        }
      }
      singularizedTokens.push(singular);
      if (matchedHint) {
        if (!matchedHints.includes(matchedHint)) matchedHints.push(matchedHint);
      } else {
        coreTokens.push(tok);
      }
    });

    const primaryQuery = (singularizedTokens.join(" ") || rawQuery).trim();
    const coreQuery = coreTokens.join(" ").trim();
    const stemTokens = (coreTokens.length ? coreTokens : singularizedTokens).map(buildFuzzyStemToken);
    const stemQuery = stemTokens.join(" ").trim();

    const altTokens = singularizedTokens.map(flipTransliterationEnding);
    const altQuery = altTokens.join(" ").trim();

    return {
      rawQuery: rawQuery.trim(),
      primaryQuery,
      coreQuery,
      stemQuery,
      altQuery: altQuery !== normalizeText(primaryQuery) ? altQuery : "",
      coreTokens,
      matchedHints
    };
  }

  function describeOsmMeta(osmKey, osmValue) {
    const key = String(osmKey || "").toLowerCase();
    const val = String(osmValue || "").toLowerCase();
    const exact = OSM_META_MAP[key + ":" + val];
    if (exact) return { ...exact, itemTag: key + ":" + val };
    if (key === "shop") return { badge: "Shop", pinLabel: "Stop", boost: 18, itemTag: "shop:" + val };
    if (key === "amenity") return { badge: "Amenity", pinLabel: "Stop", boost: 12, itemTag: "amenity:" + val };
    if (key === "tourism") return { badge: "Landmark", pinLabel: "Landmark", boost: 18, itemTag: "tourism:" + val };
    if (key === "highway") return { badge: "Road", pinLabel: "Stop", boost: 2, itemTag: "highway:" + val };
    return { badge: "Place", pinLabel: "Stop", boost: 10, itemTag: key + ":" + val };
  }

  function describeArcGisMeta(addrType, poiType) {
    const key = String(poiType || addrType || "").trim().toLowerCase();
    const exact = ARCGIS_TYPE_META[key];
    if (exact) return exact;
    if (addrType === "POI") {
      return {
        badge: poiType || "Place",
        pinLabel: "Stop",
        boost: 22,
        osmTag: "poi:" + key
      };
    }
    if (addrType === "PointAddress" || addrType === "StreetAddress" || addrType === "StreetName") {
      return { badge: "Address", pinLabel: "Stop", boost: 14, osmTag: "address" };
    }
    if (addrType === "Locality" || addrType === "Postal") {
      return { badge: "Area", pinLabel: "Stop", boost: 20, osmTag: "place:locality" };
    }
    return { badge: poiType || "Place", pinLabel: "Stop", boost: 16, osmTag: key };
  }

  function normalizeArcGisCandidate(cand) {
    if (!cand || !cand.location || !cand.attributes) return null;
    const attrs = cand.attributes;
    const lat = Number(cand.location.y);
    const lng = Number(cand.location.x);
    if (!isStrictlyIndia(lat, lng, attrs.Country)) return null;

    const meta = describeArcGisMeta(attrs.Addr_type, attrs.Type);
    const addr = String(attrs.Place_addr || "").trim();
    const name = String(attrs.PlaceName || addr.split(",")[0] || "Place").trim();
    const subtitle = addr ? (/\bindia\b/i.test(addr) ? addr : addr + ", India") : "India";

    return {
      name,
      subtitle,
      categoryBadge: meta.badge,
      pinLabel: meta.pinLabel,
      lat,
      lng,
      itemTag: meta.osmTag || "",
      metaBoost: meta.boost + Math.min(Number(cand.score || 0) * 0.15, 15)
    };
  }

  function normalizeNominatimItem(item) {
    if (!item || !item.address) return null;
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    if (!isStrictlyIndia(lat, lng, item.address.country_code)) return null;

    const meta = describeOsmMeta(item.class, item.type);
    const name = String(item.name || (item.display_name || "").split(",")[0] || "Place").trim();
    const subtitle = String(item.display_name || "India").trim();
    return {
      name,
      subtitle,
      categoryBadge: meta.badge,
      pinLabel: meta.pinLabel,
      lat,
      lng,
      itemTag: meta.itemTag,
      metaBoost: meta.boost
    };
  }

  async function fetchArcGisIndia(query, center, category, maxLocations, signal) {
    const params = new URLSearchParams({
      SingleLine: query,
      countryCode: "IND",
      location: center.lng.toFixed(4) + "," + center.lat.toFixed(4),
      outFields: "PlaceName,Place_addr,Type,Country,Addr_type",
      maxLocations: String(maxLocations),
      f: "json"
    });
    if (category) params.set("category", category);
    const res = await fetch(
      "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?" +
        params.toString(),
      { signal, headers: { Accept: "application/json" } }
    );
    if (!res.ok) throw new Error("ArcGIS HTTP " + res.status);
    const data = await res.json();
    const candidates = Array.isArray(data && data.candidates) ? data.candidates : [];
    return candidates.map(normalizeArcGisCandidate).filter(Boolean);
  }

  async function fetchNominatimIndia(query, signal) {
    const params = new URLSearchParams({
      format: "json",
      addressdetails: "1",
      namedetails: "1",
      extratags: "1",
      countrycodes: "in",
      limit: "8",
      q: query
    });
    const res = await fetch("https://nominatim.openstreetmap.org/search?" + params.toString(), {
      signal,
      headers: { Accept: "application/json" }
    });
    if (!res.ok) throw new Error("Nominatim HTTP " + res.status);
    const items = await res.json();
    return Array.isArray(items) ? items.map(normalizeNominatimItem).filter(Boolean) : [];
  }

  function tokenSharesPrefix(queryToken, candidateWords) {
    const qStem = buildFuzzyStemToken(queryToken);
    return candidateWords.some(
      (word) =>
        word.startsWith(queryToken) ||
        (qStem.length >= 4 && word.startsWith(qStem))
    );
  }

  function scoreAndFilterCandidates(candidates, plan, center) {
    const nameWordsList = (text) => normalizeText(text).split(" ").filter(Boolean);
    const hintTags = new Set(plan.matchedHints.flatMap((h) => h.osmTags));
    const checkTokens = plan.coreTokens.length ? plan.coreTokens : nameWordsList(plan.primaryQuery);

    const scored = [];
    for (const item of candidates) {
      const nameNorm = normalizeText(item.name);
      const fullNorm = normalizeText(item.name + " " + item.subtitle);
      const nameWords = nameWordsList(item.name);
      const allWords = nameWordsList(fullNorm);

      // Guard against irrelevant matches while keeping Indian transliteration variants (e.g. Infinity <-> Infiniti)
      if (checkTokens.length > 0) {
        const matchedCount = checkTokens.filter((tok) => tokenSharesPrefix(tok, allWords)).length;
        if (matchedCount === 0) continue;
        if (checkTokens.length >= 2 && matchedCount < checkTokens.length && plan.matchedHints.length === 0) {
          continue;
        }
      }

      let score = item.metaBoost || 0;
      if (item.itemTag && hintTags.has(item.itemTag)) score += 35;

      const rawNorm = normalizeText(plan.rawQuery);
      if (nameNorm === rawNorm || nameNorm === plan.coreQuery) score += 42;
      else if (plan.altQuery && nameNorm === plan.altQuery) score += 40;
      else if (plan.coreQuery && nameNorm.startsWith(plan.coreQuery)) score += 28;
      else if (plan.stemQuery && nameNorm.startsWith(plan.stemQuery)) score += 24;

      const coreNameMatches = checkTokens.filter((tok) => tokenSharesPrefix(tok, nameWords)).length;
      score += coreNameMatches * 16;

      // Mild proximity bias toward the visible India map center while still surfacing nationwide matches
      const distKm = approxKm(center.lat, center.lng, item.lat, item.lng);
      score += Math.max(0, 14 - Math.min(distKm, 1400) / 100);

      scored.push({ ...item, score });
    }

    scored.sort((a, b) => b.score - a.score);

    // Deduplicate overlapping POIs / duplicate geometries for the same place
    const deduped = [];
    for (const candidate of scored) {
      const candNorm = normalizeText(candidate.name);
      const duplicate = deduped.some((existing) => {
        const dist = approxKm(existing.lat, existing.lng, candidate.lat, candidate.lng);
        if (dist > 0.45) return false;
        const existNorm = normalizeText(existing.name);
        if (existNorm === candNorm) return true;
        if (dist < 0.25 && (existNorm.includes(candNorm) || candNorm.includes(existNorm))) return true;
        const firstWord = candNorm.split(" ")[0];
        return dist < 0.12 && firstWord.length >= 4 && existNorm.startsWith(firstWord);
      });
      if (!duplicate) deduped.push(candidate);
      if (deduped.length >= 8) break;
    }

    return deduped;
  }

  function updateResultHighlight(newIndex) {
    const items = searchResults.querySelectorAll("li[data-idx]");
    if (!items.length) {
      highlightedResultIndex = -1;
      return;
    }
    highlightedResultIndex = (newIndex + items.length) % items.length;
    items.forEach((el, idx) => {
      el.classList.toggle("is-highlighted", idx === highlightedResultIndex);
    });
  }

  function selectSearchItem(item) {
    if (!item) return;
    addPin(item.name, item.lat, item.lng, item.pinLabel || "Stop", true, false);
    searchInput.value = "";
    searchResults.classList.add("hidden");
    currentSearchItems = [];
    highlightedResultIndex = -1;
    showToast("Pinned " + item.name + " (India)");
  }

  function renderSearchResults(items) {
    searchResults.innerHTML = "";
    currentSearchItems = items;
    highlightedResultIndex = items.length > 0 ? 0 : -1;

    if (items.length === 0) {
      searchResults.innerHTML =
        '<li><strong>No matching India places found</strong><span class="autocomplete-sub">Try the landmark name + area (e.g. "Infiniti Mall Malad") or click on the map.</span></li>';
      searchResults.classList.remove("hidden");
      return;
    }

    items.forEach((place, idx) => {
      const li = document.createElement("li");
      li.dataset.idx = String(idx);
      li.setAttribute("role", "option");
      if (idx === 0) li.classList.add("is-highlighted");
      li.innerHTML =
        '<div class="autocomplete-row"><strong>' +
        escapeHtml(place.name) +
        '</strong><span class="autocomplete-badge">' +
        escapeHtml(place.categoryBadge) +
        '</span></div><span class="autocomplete-sub">' +
        escapeHtml(place.subtitle) +
        "</span>";
      li.addEventListener("click", () => selectSearchItem(place));
      searchResults.appendChild(li);
    });
    searchResults.classList.remove("hidden");
  }

  async function runIndiaSearch(rawQuery) {
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    const signal = searchAbort.signal;

    const plan = buildIndiaSearchPlan(rawQuery);
    const center = map.getCenter();
    const cacheKey = plan.rawQuery.toLowerCase() + "@" + center.lat.toFixed(1) + "," + center.lng.toFixed(1);
    if (searchCache.has(cacheKey)) {
      renderSearchResults(searchCache.get(cacheKey));
      return;
    }

    searchSpinner.classList.remove("hidden");
    try {
      const requests = [
        fetchArcGisIndia(plan.primaryQuery, center, "", 10, signal),
        fetchNominatimIndia(plan.primaryQuery, signal)
      ];

      if (plan.altQuery) {
        requests.push(fetchArcGisIndia(plan.altQuery, center, "", 8, signal));
      }
      if (plan.matchedHints.length > 0 && plan.coreQuery) {
        const arcCat = plan.matchedHints[0].arcgisCat;
        requests.push(fetchArcGisIndia(plan.coreQuery, center, arcCat, 10, signal));
      }

      const settled = await Promise.allSettled(requests);
      if (signal.aborted) return;

      const allFailed = settled.every((r) => r.status === "rejected");
      if (allFailed) {
        throw settled[0].reason || new Error("All India search providers failed");
      }

      const merged = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
      const ranked = scoreAndFilterCandidates(merged, plan, center);

      if (searchCache.size >= 60) {
        const oldestKey = searchCache.keys().next().value;
        searchCache.delete(oldestKey);
      }
      searchCache.set(cacheKey, ranked);
      renderSearchResults(ranked);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      searchResults.innerHTML =
        '<li><strong>Search temporarily busy</strong><span class="autocomplete-sub">Wait 1s or click directly on the map to pin manually.</span></li>';
      searchResults.classList.remove("hidden");
    } finally {
      searchSpinner.classList.add("hidden");
    }
  }

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim();
    clearTimeout(searchTimer);
    if (q.length < 2) {
      searchResults.classList.add("hidden");
      currentSearchItems = [];
      return;
    }
    searchTimer = setTimeout(() => runIndiaSearch(q), 350);
  });

  searchInput.addEventListener("keydown", (e) => {
    const q = searchInput.value.trim();
    if (e.key === "ArrowDown" && !searchResults.classList.contains("hidden")) {
      e.preventDefault();
      updateResultHighlight(highlightedResultIndex + 1);
    } else if (e.key === "ArrowUp" && !searchResults.classList.contains("hidden")) {
      e.preventDefault();
      updateResultHighlight(highlightedResultIndex - 1);
    } else if (e.key === "Escape") {
      searchResults.classList.add("hidden");
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!searchResults.classList.contains("hidden") && currentSearchItems.length > 0) {
        const idx = highlightedResultIndex >= 0 ? highlightedResultIndex : 0;
        selectSearchItem(currentSearchItems[idx]);
      } else if (q.length >= 2) {
        clearTimeout(searchTimer);
        runIndiaSearch(q);
      }
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) {
      searchResults.classList.add("hidden");
    }
  });

  // Live Location Button
  liveLocationBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      showToast("Geolocation is not supported by this browser.");
      return;
    }
    liveLocationBtn.disabled = true;
    showToast("Fetching live GPS location...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        liveLocationBtn.disabled = false;
        addPin("My Live Location", pos.coords.latitude, pos.coords.longitude, "Live GPS", true, true);
        showToast("Live GPS pinned!");
      },
      (err) => {
        liveLocationBtn.disabled = false;
        showToast("GPS error: " + (err.message || "Permission denied"));
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  // Map Click Custom Pin Modal
  map.on("click", (e) => {
    pendingMapCoords = { lat: e.latlng.lat, lng: e.latlng.lng };
    pinModalCoords.textContent =
      pendingMapCoords.lat.toFixed(5) + ", " + pendingMapCoords.lng.toFixed(5);
    pinNameInput.value = "";
    pinLabelSelect.value = "Stop";
    pinCustomLabelInput.classList.add("hidden");
    pinCustomLabelInput.value = "";
    pinModalBackdrop.classList.remove("hidden");
    setTimeout(() => pinNameInput.focus(), 40);
  });

  pinLabelSelect.addEventListener("change", () => {
    if (pinLabelSelect.value === "Custom") {
      pinCustomLabelInput.classList.remove("hidden");
      pinCustomLabelInput.focus();
    } else {
      pinCustomLabelInput.classList.add("hidden");
    }
  });

  pinCancelBtn.addEventListener("click", () => {
    pendingMapCoords = null;
    pinModalBackdrop.classList.add("hidden");
  });

  pinModalForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!pendingMapCoords) return;
    const name = pinNameInput.value.trim();
    if (!name) return;
    const label =
      pinLabelSelect.value === "Custom"
        ? pinCustomLabelInput.value.trim() || "Custom"
        : pinLabelSelect.value;

    addPin(name, pendingMapCoords.lat, pendingMapCoords.lng, label, true, false);
    pendingMapCoords = null;
    pinModalBackdrop.classList.add("hidden");
    showToast("Dropped custom pin: " + name);
  });

  // Demo Preset
  demoBtn.addEventListener("click", () => {
    pins = DEMO_GUJARAT_MUMBAI.map((p) => ({
      id: createId(),
      name: p.name,
      lat: p.lat,
      lng: p.lng,
      label: p.label,
      active: p.active,
      isLive: p.isLive
    }));
    persistPins();
    renderAll(true);
    showToast("Loaded Gujarat → Mumbai demo! Uncheck Valsad to test linear corridor.");
  });

  // Shareable URL State
  copyLinkBtn.addEventListener("click", async () => {
    if (pins.length === 0) {
      showToast("Pin at least one place before copying a trip link.");
      return;
    }
    const encoded = window.GeoRouteEngine.encodePinsForUrl(pins);
    const url =
      window.location.origin + window.location.pathname + "?pins=" + encodeURIComponent(encoded);
    window.history.replaceState(null, "", "?pins=" + encodeURIComponent(encoded));
    try {
      await navigator.clipboard.writeText(url);
      showToast("Trip link copied! Open it on any device.");
    } catch {
      showToast("Trip link updated in address bar — copy URL to share!");
    }
  });

  fitMapBtn.addEventListener("click", () => fitMapToPins(pins));

  clearAllBtn.addEventListener("click", () => {
    pins = [];
    persistPins();
    window.history.replaceState(null, "", window.location.pathname);
    renderAll(false);
    showToast("Cleared all pins.");
  });

  mobileToggleBtn.addEventListener("click", () => {
    mobileShowMapOnly = !mobileShowMapOnly;
    sidebarPanel.classList.toggle("collapsed-mobile", mobileShowMapOnly);
    mobileToggleBtn.textContent = mobileShowMapOnly ? "Show Pins & Plan" : "Map View";
    setTimeout(() => map.invalidateSize(), 120);
  });

  // Register PWA Service Worker
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Ignore registration errors on unsupported origins
      });
    });
  }

  // Boot
  loadInitialPins();
  renderAll(pins.length > 0);
})();
