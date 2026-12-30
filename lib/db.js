import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

let db;

export function getDb() {
  if (db) return db;
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(path.join(config.dataDir, "receipts"), { recursive: true });
  db = new DatabaseSync(path.join(config.dataDir, "ecerrands.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      status TEXT NOT NULL,
      pickup TEXT,
      dropoff TEXT,
      pickup_time TEXT,
      size TEXT,
      recipient TEXT,
      phone TEXT,
      notes TEXT,
      price_kes INTEGER,
      distance_km REAL,
      eta_minutes INTEGER,
      rider_id TEXT,
      rider_name TEXT,
      route_json TEXT,
      quote_json TEXT,
      receipt_path TEXT,
      pod_path TEXT,
      box_receipt_id TEXT,
      box_receipt_url TEXT,
      box_pod_id TEXT,
      box_pod_url TEXT,
      search_text TEXT,
      created_at TEXT NOT NULL,
      booked_at TEXT,
      delivered_at TEXT
    );
    CREATE TABLE IF NOT EXISTS addresses (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      query TEXT NOT NULL,
      lat REAL,
      lon REAL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS geocode_cache (
      query TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  return db;
}

export function loadSession(id) {
  const row = getDb().prepare("SELECT state FROM sessions WHERE id = ?").get(id);
  if (!row) {
    return {
      draft: {},
      awaiting: null,
      pendingQuote: null,
      activeOrderId: null,
      history: [],
    };
  }
  return JSON.parse(row.state);
}

export function saveSession(id, state) {
  getDb()
    .prepare(
      `INSERT INTO sessions (id, state, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`
    )
    .run(id, JSON.stringify(state), new Date().toISOString());
}

export function insertOrder(order) {
  getDb()
    .prepare(
      `INSERT INTO orders (
        id, session_id, status, pickup, dropoff, pickup_time, size, recipient, phone, notes,
        price_kes, distance_km, eta_minutes, rider_id, rider_name, route_json, quote_json,
        receipt_path, pod_path, box_receipt_id, box_receipt_url, box_pod_id, box_pod_url,
        search_text, created_at, booked_at, delivered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      order.id,
      order.sessionId ?? null,
      order.status,
      order.pickup ?? null,
      order.dropoff ?? null,
      order.pickupTime ?? null,
      order.size ?? null,
      order.recipient ?? null,
      order.phone ?? null,
      order.notes ?? null,
      order.priceKes ?? null,
      order.distanceKm ?? null,
      order.etaMinutes ?? null,
      order.riderId ?? null,
      order.riderName ?? null,
      JSON.stringify(order.route || null),
      JSON.stringify(order.quote || null),
      order.receiptPath || null,
      order.podPath || null,
      order.boxReceiptId || null,
      order.boxReceiptUrl || null,
      order.boxPodId || null,
      order.boxPodUrl || null,
      order.searchText ?? null,
      order.createdAt,
      order.bookedAt || null,
      order.deliveredAt || null
    );
}

export function updateOrder(id, fields) {
  const allowed = {
    status: "status",
    receiptPath: "receipt_path",
    podPath: "pod_path",
    boxReceiptId: "box_receipt_id",
    boxReceiptUrl: "box_receipt_url",
    boxPodId: "box_pod_id",
    boxPodUrl: "box_pod_url",
    deliveredAt: "delivered_at",
  };
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(allowed)) {
    if (fields[key] !== undefined) {
      sets.push(`${column} = ?`);
      values.push(fields[key]);
    }
  }
  if (!sets.length) return;
  values.push(id);
  getDb().prepare(`UPDATE orders SET ${sets.join(", ")} WHERE id = ?`).run(...values);
}

function hydrate(row) {
  if (!row) return null;
  return {
    id: row.id,
    sessionId: row.session_id,
    status: row.status,
    pickup: row.pickup,
    dropoff: row.dropoff,
    pickupTime: row.pickup_time,
    size: row.size,
    recipient: row.recipient,
    phone: row.phone,
    notes: row.notes,
    priceKes: row.price_kes,
    distanceKm: row.distance_km,
    etaMinutes: row.eta_minutes,
    riderId: row.rider_id,
    riderName: row.rider_name,
    route: row.route_json ? JSON.parse(row.route_json) : null,
    quote: row.quote_json ? JSON.parse(row.quote_json) : null,
    receiptPath: row.receipt_path,
    podPath: row.pod_path,
    boxReceiptId: row.box_receipt_id,
    boxReceiptUrl: row.box_receipt_url,
    boxPodId: row.box_pod_id,
    boxPodUrl: row.box_pod_url,
    searchText: row.search_text,
    createdAt: row.created_at,
    bookedAt: row.booked_at,
    deliveredAt: row.delivered_at,
  };
}

export function getOrder(id) {
  return hydrate(getDb().prepare("SELECT * FROM orders WHERE id = ?").get(id));
}

export function listOrders(limit = 12) {
  return getDb()
    .prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT ?")
    .all(limit)
    .map(hydrate);
}

export function latestOrder() {
  return hydrate(getDb().prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 1").get());
}

export function searchOrdersLocal(query, limit = 5) {
  const q = `%${String(query || "").toLowerCase()}%`;
  return getDb()
    .prepare(
      `SELECT * FROM orders
       WHERE lower(search_text) LIKE ? OR lower(recipient) LIKE ? OR lower(pickup) LIKE ? OR lower(dropoff) LIKE ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(q, q, q, q, limit)
    .map(hydrate);
}

export function ordersOnWeekday(weekday) {
  const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const target = days.indexOf(String(weekday || "").toLowerCase());
  if (target < 0) return [];
  return listOrders(50).filter((order) => new Date(order.createdAt).getDay() === target);
}

export function rememberAddress(label, query, lat, lon) {
  const id = `addr-${label.toLowerCase().replace(/\s+/g, "-")}`;
  getDb()
    .prepare(
      `INSERT INTO addresses (id, label, query, lat, lon, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET query = excluded.query, lat = excluded.lat, lon = excluded.lon`
    )
    .run(id, label, query, lat ?? null, lon ?? null, new Date().toISOString());
}

export function listAddresses() {
  return getDb().prepare("SELECT * FROM addresses ORDER BY created_at DESC").all();
}

export function getCachedGeocode(query) {
  const row = getDb().prepare("SELECT payload FROM geocode_cache WHERE query = ?").get(query);
  return row ? JSON.parse(row.payload) : null;
}

export function setCachedGeocode(query, payload) {
  getDb()
    .prepare(
      `INSERT INTO geocode_cache (query, payload, created_at) VALUES (?, ?, ?)
       ON CONFLICT(query) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at`
    )
    .run(query, JSON.stringify(payload), new Date().toISOString());
}
