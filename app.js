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

  // Nominatim Search Autocomplete
  async function runNominatimSearch(query) {
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();

    searchSpinner.classList.remove("hidden");
    try {
      const url =
        "https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6&q=" +
        encodeURIComponent(query);
      const res = await fetch(url, {
        signal: searchAbort.signal,
        headers: { Accept: "application/json" }
      });
      if (!res.ok) throw new Error("Search HTTP " + res.status);
      const items = await res.json();

      searchResults.innerHTML = "";
      if (!Array.isArray(items) || items.length === 0) {
        searchResults.innerHTML = '<li>No matching places found.<span class="autocomplete-sub">Try clicking directly on the map instead.</span></li>';
        searchResults.classList.remove("hidden");
        return;
      }

      items.forEach((place) => {
        const li = document.createElement("li");
        const shortName = (place.name || place.display_name.split(",")[0] || "Place").trim();
        li.innerHTML =
          "<strong>" +
          escapeHtml(shortName) +
          '</strong><span class="autocomplete-sub">' +
          escapeHtml(place.display_name) +
          "</span>";
        li.addEventListener("click", () => {
          addPin(shortName, parseFloat(place.lat), parseFloat(place.lon), "Stop", true, false);
          searchInput.value = "";
          searchResults.classList.add("hidden");
          showToast("Pinned " + shortName);
        });
        searchResults.appendChild(li);
      });
      searchResults.classList.remove("hidden");
    } catch (err) {
      if (err && err.name === "AbortError") return;
      searchResults.innerHTML =
        '<li>Search temporarily busy.<span class="autocomplete-sub">Wait 1s or click on the map to pin manually.</span></li>';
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
      return;
    }
    searchTimer = setTimeout(() => runNominatimSearch(q), 400);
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
