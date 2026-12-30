import { config } from "./config.js";
import { getCachedGeocode, setCachedGeocode } from "./db.js";
import { lookupGazetteer } from "./gazetteer.js";

const NAIROBI_VIEWBOX = "36.65,-1.16,37.05,-1.45";

function cacheKey(query) {
  return String(query || "")
    .trim()
    .toLowerCase();
}

async function fetchJson(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export async function geocodePlace(query) {
  const key = cacheKey(query);
  if (!key) return null;
  const cached = getCachedGeocode(key);
  if (cached) return cached;

  const gazetteer = lookupGazetteer(query);
  try {
    const url = new URL(`${config.nominatimUrl}/search`);
    url.searchParams.set("q", `${query}, Nairobi, Kenya`);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");
    url.searchParams.set("countrycodes", "ke");
    url.searchParams.set("viewbox", NAIROBI_VIEWBOX);
    url.searchParams.set("bounded", "0");
    const results = await fetchJson(url, {
      headers: {
        "User-Agent": config.geoUserAgent,
        Accept: "application/json",
      },
    });
    if (Array.isArray(results) && results[0]) {
      const hit = {
        name: gazetteer?.name || query,
        label: results[0].display_name,
        lat: Number(results[0].lat),
        lon: Number(results[0].lon),
        source: "nominatim",
      };
      // A known Nairobi area should not jump several kilometres off its gazetteer point.
      if (gazetteer && haversineKm(gazetteer, hit) > 3.5) {
        setCachedGeocode(key, gazetteer);
        return gazetteer;
      }
      setCachedGeocode(key, hit);
      return hit;
    }
  } catch {
    // Fall through to the built-in gazetteer.
  }

  if (gazetteer) {
    setCachedGeocode(key, gazetteer);
    return gazetteer;
  }
  return null;
}

function straightRoute(from, to) {
  const distanceKm = haversineKm(from, to) * 1.35;
  const durationMin = Math.max(8, Math.round((distanceKm / 22) * 60));
  const steps = 24;
  const coordinates = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    coordinates.push([
      from.lon + (to.lon - from.lon) * t,
      from.lat + (to.lat - from.lat) * t,
    ]);
  }
  return {
    distanceKm: Math.round(distanceKm * 10) / 10,
    durationMin,
    coordinates,
    source: "haversine",
  };
}

export async function routeBetween(from, to) {
  try {
    const url = `${config.osrmUrl}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`;
    const data = await fetchJson(url, { headers: { Accept: "application/json" } }, 6000);
    const route = data?.routes?.[0];
    if (route?.geometry?.coordinates?.length) {
      return {
        distanceKm: Math.round((route.distance / 1000) * 10) / 10,
        durationMin: Math.max(6, Math.round(route.duration / 60)),
        coordinates: route.geometry.coordinates,
        source: "osrm",
      };
    }
  } catch {
    // Public OSRM can be unavailable; keep the demo moving.
  }
  return straightRoute(from, to);
}

export function pointAlong(coordinates, t) {
  if (!coordinates?.length) return null;
  if (coordinates.length === 1) {
    return { lat: coordinates[0][1], lon: coordinates[0][0] };
  }
  const clamped = Math.min(1, Math.max(0, t));
  const lengths = [];
  let total = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const dist = haversineKm(
      { lat: coordinates[i - 1][1], lon: coordinates[i - 1][0] },
      { lat: coordinates[i][1], lon: coordinates[i][0] }
    );
    lengths.push(dist);
    total += dist;
  }
  let remain = clamped * total;
  for (let i = 0; i < lengths.length; i += 1) {
    if (remain <= lengths[i] || i === lengths.length - 1) {
      const span = lengths[i] || 1;
      const local = Math.min(1, remain / span);
      const a = coordinates[i];
      const b = coordinates[i + 1];
      return {
        lon: a[0] + (b[0] - a[0]) * local,
        lat: a[1] + (b[1] - a[1]) * local,
      };
    }
    remain -= lengths[i];
  }
  const last = coordinates[coordinates.length - 1];
  return { lat: last[1], lon: last[0] };
}
