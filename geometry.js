(function (root) {
  "use strict";

  const CORRIDOR_DEVIATION_THRESHOLD_KM = 2.5;

  function toRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function toDeg(rad) {
    return (rad * 180) / Math.PI;
  }

  function haversineKm(a, b) {
    const R = 6371.0088;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const h =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function fallbackBearingDeg(a, b) {
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const dLng = toRad(b.lng - a.lng);
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x =
      Math.cos(lat1) * Math.sin(lat2) -
      Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  function calcDistanceKm(turfLib, a, b) {
    if (turfLib && typeof turfLib.distance === "function") {
      return turfLib.distance(
        turfLib.point([a.lng, a.lat]),
        turfLib.point([b.lng, b.lat]),
        { units: "kilometers" }
      );
    }
    return haversineKm(a, b);
  }

  function calcBearingDeg(turfLib, a, b) {
    if (turfLib && typeof turfLib.bearing === "function") {
      const raw = turfLib.bearing(
        turfLib.point([a.lng, a.lat]),
        turfLib.point([b.lng, b.lat])
      );
      return (raw + 360) % 360;
    }
    return fallbackBearingDeg(a, b);
  }

  function calcMidpoint(turfLib, a, b) {
    if (turfLib && typeof turfLib.midpoint === "function") {
      const mp = turfLib.midpoint(
        turfLib.point([a.lng, a.lat]),
        turfLib.point([b.lng, b.lat])
      );
      return {
        lat: mp.geometry.coordinates[1],
        lng: mp.geometry.coordinates[0]
      };
    }
    return {
      lat: (a.lat + b.lat) / 2,
      lng: (a.lng + b.lng) / 2
    };
  }

  function calcPointToLineKm(turfLib, pt, lineStart, lineEnd) {
    if (turfLib && typeof turfLib.pointToLineDistance === "function") {
      return turfLib.pointToLineDistance(
        turfLib.point([pt.lng, pt.lat]),
        turfLib.lineString([
          [lineStart.lng, lineStart.lat],
          [lineEnd.lng, lineEnd.lat]
        ]),
        { units: "kilometers" }
      );
    }
    // Spherical cross-track distance fallback
    const R = 6371.0088;
    const d13 = haversineKm(lineStart, pt) / R;
    const br13 = toRad(fallbackBearingDeg(lineStart, pt));
    const br12 = toRad(fallbackBearingDeg(lineStart, lineEnd));
    return Math.abs(Math.asin(Math.sin(d13) * Math.sin(br13 - br12))) * R;
  }

  function compass8(deg) {
    const dirs = ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"];
    const idx = Math.round(((deg % 360) / 45)) % 8;
    return dirs[idx];
  }

  function corridorDirectionText(deg) {
    const startDir = compass8((deg + 180) % 360);
    const endDir = compass8(deg);
    return startDir + "-to-" + endDir;
  }

  function orientCorridorEndpoints(a, b) {
    const dLat = Math.abs(a.lat - b.lat);
    const dLng = Math.abs(a.lng - b.lng);
    if (dLat >= dLng) {
      // North to South
      return a.lat >= b.lat ? [a, b] : [b, a];
    }
    // West to East
    return a.lng <= b.lng ? [a, b] : [b, a];
  }

  function interiorAngleDeg(sideOpposite, sideAdj1, sideAdj2) {
    const denom = 2 * sideAdj1 * sideAdj2;
    if (denom <= 1e-9) return 0;
    const cosVal = Math.max(
      -1,
      Math.min(1, (sideAdj1 * sideAdj1 + sideAdj2 * sideAdj2 - sideOpposite * sideOpposite) / denom)
    );
    return toDeg(Math.acos(cosVal));
  }

  function buildGoogleMapsDirUrl(orderedStops) {
    if (!orderedStops || orderedStops.length < 2) return null;
    const origin = orderedStops[0];
    const dest = orderedStops[orderedStops.length - 1];
    const middle = orderedStops.slice(1, orderedStops.length - 1).slice(0, 9);
    const params = new URLSearchParams({
      api: "1",
      origin: origin.lat.toFixed(6) + "," + origin.lng.toFixed(6),
      destination: dest.lat.toFixed(6) + "," + dest.lng.toFixed(6),
      travelmode: "driving"
    });
    if (middle.length > 0) {
      params.set(
        "waypoints",
        middle.map((p) => p.lat.toFixed(6) + "," + p.lng.toFixed(6)).join("|")
      );
    }
    return "https://www.google.com/maps/dir/?" + params.toString();
  }

  function buildGoogleMapsPinUrl(pin) {
    return (
      "https://www.google.com/maps/search/?api=1&query=" +
      encodeURIComponent(pin.lat.toFixed(6) + "," + pin.lng.toFixed(6))
    );
  }

  function nearestNeighborBestRoute(turfLib, points) {
    let bestOrder = null;
    let bestLegs = null;
    let bestTotal = Infinity;

    for (let startIdx = 0; startIdx < points.length; startIdx++) {
      const visited = new Array(points.length).fill(false);
      const order = [points[startIdx]];
      const legs = [];
      visited[startIdx] = true;
      let total = 0;
      let curIdx = startIdx;

      while (order.length < points.length) {
        let nextIdx = -1;
        let minDist = Infinity;
        for (let j = 0; j < points.length; j++) {
          if (visited[j]) continue;
          const d = calcDistanceKm(turfLib, points[curIdx], points[j]);
          if (d < minDist) {
            minDist = d;
            nextIdx = j;
          }
        }
        visited[nextIdx] = true;
        legs.push({
          from: points[curIdx],
          to: points[nextIdx],
          distanceKm: minDist
        });
        total += minDist;
        order.push(points[nextIdx]);
        curIdx = nextIdx;
      }

      if (total < bestTotal) {
        bestTotal = total;
        bestOrder = order;
        bestLegs = legs;
      }
    }

    return { orderedStops: bestOrder, legs: bestLegs, totalDistanceKm: bestTotal };
  }

  function analyzeRouteGeometry(activePins, turfLib) {
    if (!activePins || activePins.length < 2) {
      return {
        mode: "insufficient",
        title: "Need 2+ Active Locations",
        subtitle: "Check at least two pinned places (or enable your Live Location) to run spatial geometry & route optimization.",
        orderedStops: activePins || [],
        legs: [],
        totalDistanceKm: 0,
        googleMapsUrl: null
      };
    }

    if (activePins.length === 2) {
      const [a, b] = activePins;
      const distKm = calcDistanceKm(turfLib, a, b);
      const bearingDeg = calcBearingDeg(turfLib, a, b);
      const midpoint = calcMidpoint(turfLib, a, b);
      const dirPhrase = corridorDirectionText(bearingDeg);

      return {
        mode: "two_points",
        badge: "2-Point Vector",
        title: a.name + " → " + b.name,
        distanceKm: distKm,
        bearingDeg: bearingDeg,
        directionLabel: dirPhrase + " (" + Math.round(bearingDeg) + "°)",
        midpoint: midpoint,
        orderedStops: [a, b],
        legs: [{ from: a, to: b, distanceKm: distKm }],
        totalDistanceKm: distKm,
        recommendation:
          "Direct " +
          dirPhrase.toLowerCase() +
          " leg covering " +
          distKm.toFixed(2) +
          " km. Midpoint sits near " +
          midpoint.lat.toFixed(4) +
          ", " +
          midpoint.lng.toFixed(4) +
          ".",
        googleMapsUrl: buildGoogleMapsDirUrl([a, b])
      };
    }

    if (activePins.length === 3) {
      const [p0, p1, p2] = activePins;
      const d01 = calcDistanceKm(turfLib, p0, p1);
      const d02 = calcDistanceKm(turfLib, p0, p2);
      const d12 = calcDistanceKm(turfLib, p1, p2);

      let outerRawA = p0;
      let outerRawB = p1;
      let middle = p2;
      let maxPairDist = d01;

      if (d02 > maxPairDist) {
        maxPairDist = d02;
        outerRawA = p0;
        outerRawB = p2;
        middle = p1;
      }
      if (d12 > maxPairDist) {
        maxPairDist = d12;
        outerRawA = p1;
        outerRawB = p2;
        middle = p0;
      }

      const [outerStart, outerEnd] = orientCorridorEndpoints(outerRawA, outerRawB);
      const deviationKm = calcPointToLineKm(turfLib, middle, outerStart, outerEnd);
      const leg1Km = calcDistanceKm(turfLib, outerStart, middle);
      const leg2Km = calcDistanceKm(turfLib, middle, outerEnd);
      const bearingDeg = calcBearingDeg(turfLib, outerStart, outerEnd);
      const dirPhrase = corridorDirectionText(bearingDeg);

      if (deviationKm < CORRIDOR_DEVIATION_THRESHOLD_KM) {
        const ordered = [outerStart, middle, outerEnd];
        const total = leg1Km + leg2Km;
        return {
          mode: "line",
          badge: "Linear Corridor (Straight Line)",
          title: dirPhrase + " corridor: " + outerStart.name + " → " + middle.name + " → " + outerEnd.name,
          outerStart: outerStart,
          outerEnd: outerEnd,
          middleHub: middle,
          deviationKm: deviationKm,
          bearingDeg: bearingDeg,
          directionLabel: dirPhrase + " (" + Math.round(bearingDeg) + "°)",
          orderedStops: ordered,
          legs: [
            { from: outerStart, to: middle, distanceKm: leg1Km },
            { from: middle, to: outerEnd, distanceKm: leg2Km }
          ],
          totalDistanceKm: total,
          recommendation:
            "All 3 stops align within " +
            deviationKm.toFixed(2) +
            " km (< 2.5 km threshold). Travel sequentially " +
            outerStart.name +
            " → " +
            middle.name +
            " → " +
            outerEnd.name +
            " (" +
            total.toFixed(2) +
            " km total) to avoid backtracking.",
          googleMapsUrl: buildGoogleMapsDirUrl(ordered)
        };
      }

      // Triangle Geometry
      const angle0 = interiorAngleDeg(d12, d01, d02);
      const angle1 = interiorAngleDeg(d02, d01, d12);
      const angle2 = interiorAngleDeg(d01, d02, d12);

      const sum0 = d01 + d02;
      const sum1 = d01 + d12;
      const sum2 = d02 + d12;

      let centralHub = p0;
      let otherA = p1;
      let otherB = p2;
      let minHubDist = sum0;
      if (sum1 < minHubDist) {
        minHubDist = sum1;
        centralHub = p1;
        otherA = p0;
        otherB = p2;
      }
      if (sum2 < minHubDist) {
        centralHub = p2;
        otherA = p0;
        otherB = p1;
      }

      const loopStops = [otherA, centralHub, otherB];
      const perimeterKm = d01 + d02 + d12;
      let areaKm2 = 0;
      if (turfLib && typeof turfLib.area === "function" && typeof turfLib.polygon === "function") {
        const poly = turfLib.polygon([
          [
            [p0.lng, p0.lat],
            [p1.lng, p1.lat],
            [p2.lng, p2.lat],
            [p0.lng, p0.lat]
          ]
        ]);
        areaKm2 = turfLib.area(poly) / 1e6;
      }

      return {
        mode: "triangle",
        badge: "Triangle Zone",
        title: p0.name + " · " + p1.name + " · " + p2.name,
        vertices: [
          { pin: p0, angleDeg: angle0 },
          { pin: p1, angleDeg: angle1 },
          { pin: p2, angleDeg: angle2 }
        ],
        sides: [
          { from: p0, to: p1, distanceKm: d01, midpoint: calcMidpoint(turfLib, p0, p1) },
          { from: p1, to: p2, distanceKm: d12, midpoint: calcMidpoint(turfLib, p1, p2) },
          { from: p2, to: p0, distanceKm: d02, midpoint: calcMidpoint(turfLib, p2, p0) }
        ],
        centralHub: centralHub,
        deviationKm: deviationKm,
        perimeterKm: perimeterKm,
        areaKm2: areaKm2,
        orderedStops: loopStops,
        legs: [
          { from: otherA, to: centralHub, distanceKm: calcDistanceKm(turfLib, otherA, centralHub) },
          { from: centralHub, to: otherB, distanceKm: calcDistanceKm(turfLib, centralHub, otherB) },
          { from: otherB, to: otherA, distanceKm: calcDistanceKm(turfLib, otherB, otherA) }
        ],
        totalDistanceKm: perimeterKm,
        recommendation:
          centralHub.name +
          " is the central hub (shortest combined span " +
          Math.min(sum0, sum1, sum2).toFixed(2) +
          " km). Run a loop " +
          otherA.name +
          " → " +
          centralHub.name +
          " → " +
          otherB.name +
          " → " +
          otherA.name +
          " (" +
          perimeterKm.toFixed(2) +
          " km perimeter).",
        googleMapsUrl: buildGoogleMapsDirUrl(loopStops)
      };
    }

    // 4+ Active Points -> Convex Hull + Optimal Nearest-Neighbor Route
    const nn = nearestNeighborBestRoute(turfLib, activePins);
    let hullCoords = null;
    let hullAreaKm2 = 0;

    if (turfLib && typeof turfLib.convex === "function") {
      const fc = turfLib.featureCollection(
        activePins.map((p) => turfLib.point([p.lng, p.lat]))
      );
      const hull = turfLib.convex(fc);
      if (hull && hull.geometry && hull.geometry.coordinates && hull.geometry.coordinates[0]) {
        hullCoords = hull.geometry.coordinates[0].map((c) => [c[1], c[0]]);
        if (typeof turfLib.area === "function") {
          hullAreaKm2 = turfLib.area(hull) / 1e6;
        }
      }
    }

    return {
      mode: "polygon",
      badge: "Multi-Stop Convex Zone (" + activePins.length + " pts)",
      title: nn.orderedStops.map((p) => p.name).join(" → "),
      hullLatLngs: hullCoords,
      hullAreaKm2: hullAreaKm2,
      orderedStops: nn.orderedStops,
      legs: nn.legs,
      totalDistanceKm: nn.totalDistanceKm,
      recommendation:
        "Shortest nearest-neighbor path covers " +
        activePins.length +
        " stops in " +
        nn.totalDistanceKm.toFixed(2) +
        " km" +
        (hullAreaKm2 > 0 ? " spanning " + hullAreaKm2.toFixed(1) + " km²." : "."),
      googleMapsUrl: buildGoogleMapsDirUrl(nn.orderedStops)
    };
  }

  function encodePinsForUrl(pins) {
    const compact = pins.map((p) => ({
      n: p.name,
      la: Number(p.lat.toFixed(6)),
      ln: Number(p.lng.toFixed(6)),
      lb: p.label || "Stop",
      on: p.active ? 1 : 0,
      g: p.isLive ? 1 : 0
    }));
    const json = JSON.stringify(compact);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodePinsFromUrl(encoded) {
    if (!encoded) return null;
    try {
      const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const json = new TextDecoder().decode(bytes);
      const arr = JSON.parse(json);
      if (!Array.isArray(arr)) return null;
      return arr
        .filter((item) => item && typeof item.la === "number" && typeof item.ln === "number")
        .map((item, idx) => ({
          id: "pin_" + Date.now() + "_" + idx + "_" + Math.random().toString(36).slice(2, 6),
          name: String(item.n || "Pin " + (idx + 1)),
          lat: item.la,
          lng: item.ln,
          label: String(item.lb || "Stop"),
          active: item.on !== 0,
          isLive: item.g === 1
        }));
    } catch {
      return null;
    }
  }

  const api = {
    CORRIDOR_DEVIATION_THRESHOLD_KM: CORRIDOR_DEVIATION_THRESHOLD_KM,
    analyzeRouteGeometry: analyzeRouteGeometry,
    buildGoogleMapsDirUrl: buildGoogleMapsDirUrl,
    buildGoogleMapsPinUrl: buildGoogleMapsPinUrl,
    encodePinsForUrl: encodePinsForUrl,
    decodePinsFromUrl: decodePinsFromUrl
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.GeoRouteEngine = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
