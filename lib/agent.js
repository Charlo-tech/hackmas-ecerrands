import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import {
  getOrder,
  insertOrder,
  latestOrder,
  listOrders,
  loadSession,
  ordersOnWeekday,
  rememberAddress,
  saveSession,
  searchOrdersLocal,
  updateOrder,
} from "./db.js";
import { geocodePlace, pointAlong, routeBetween } from "./geo.js";
import { extractOrder, llmMode } from "./llm.js";
import {
  applyShortAnswer,
  detectIntent,
  extractRepeatHint,
  followUpQuestion,
  mergeOrder,
  missingFields,
} from "./parser.js";
import { formatKes, quotePrice } from "./pricing.js";
import { nearestRider, RIDERS } from "./riders.js";
import { saveReceiptFiles } from "./receipt.js";
import { boxConfigured, ensureOrderFolder, uploadBoxFile } from "./box.js";
import { pineconeConfigured, queryMemory, upsertMemory } from "./pinecone.js";
import fs from "node:fs";

function orderId() {
  return `EC-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${randomUUID().slice(0, 4).toUpperCase()}`;
}

function speakQuote(quote, order) {
  const who = order.recipient ? ` for ${order.recipient}` : "";
  return `From ${order.pickup} to ${order.dropoff}${who}, a ${order.size} parcel is ${formatKes(
    quote.price.totalKes
  )}. About ${quote.route.distanceKm} kilometres, rider ETA ${quote.etaMinutes} minutes. Say yes to book.`;
}

function publicOrder(order) {
  if (!order) return null;
  const progress = deliveryProgress(order);
  return {
    ...order,
    progress: progress.progress,
    riderPosition: progress.position,
    status: progress.status,
  };
}

export function deliveryProgress(order) {
  if (!order?.bookedAt || !order.route?.coordinates) {
    return { progress: 0, status: order?.status || "quoted", position: null };
  }
  if (order.status === "delivered" || order.deliveredAt) {
    const last = order.route.coordinates[order.route.coordinates.length - 1];
    return {
      progress: 1,
      status: "delivered",
      position: last ? { lat: last[1], lon: last[0] } : null,
    };
  }
  const elapsed = (Date.now() - new Date(order.bookedAt).getTime()) / 1000;
  const progress = Math.min(1, Math.max(0, elapsed / config.deliverySeconds));
  let status = "booked";
  if (progress >= 1) status = "delivered";
  else if (progress >= 0.18) status = "in_transit";
  else if (progress >= 0.08) status = "picked_up";
  return {
    progress,
    status,
    position: pointAlong(order.route.coordinates, progress),
  };
}

async function rememberOrder(order) {
  const text = [
    order.id,
    order.pickup,
    order.dropoff,
    order.recipient,
    order.phone,
    order.size,
    order.notes,
    order.status,
  ]
    .filter(Boolean)
    .join(" · ");
  rememberAddress(order.pickup, order.pickup, order.route?.from?.lat, order.route?.from?.lon);
  rememberAddress(order.dropoff, order.dropoff, order.route?.to?.lat, order.route?.to?.lon);
  if (!pineconeConfigured()) return { mode: "local" };
  try {
    await upsertMemory(`order-${order.id}`, text, {
      kind: "order",
      orderId: order.id,
      recipient: order.recipient || "",
      pickup: order.pickup || "",
      dropoff: order.dropoff || "",
    });
    await upsertMemory(`addr-${order.pickup}`, `saved address ${order.pickup} Nairobi`, {
      kind: "address",
      label: order.pickup,
    });
    await upsertMemory(`addr-${order.dropoff}`, `saved address ${order.dropoff} Nairobi`, {
      kind: "address",
      label: order.dropoff,
    });
    return { mode: "pinecone" };
  } catch (error) {
    return { mode: "local", detail: error.message };
  }
}

async function findOrders(query) {
  if (pineconeConfigured()) {
    try {
      const matches = await queryMemory(query, 5);
      const orders = matches
        .map((match) => getOrder(match.metadata?.orderId))
        .filter(Boolean);
      if (orders.length) return { orders, mode: "pinecone" };
    } catch {
      // Local keyword search is the fallback.
    }
  }
  return { orders: searchOrdersLocal(query, 5), mode: "local" };
}

async function buildQuote(order) {
  const pickup = await geocodePlace(order.pickup);
  const dropoff = await geocodePlace(order.dropoff);
  if (!pickup || !dropoff) {
    return {
      error: !pickup
        ? `I could not find ${order.pickup} in Nairobi. Try a nearby area like Westlands or Kilimani.`
        : `I could not find ${order.dropoff} in Nairobi. Try a nearby area like Westlands or Kilimani.`,
    };
  }
  const route = await routeBetween(pickup, dropoff);
  const size = order.size || "small";
  const price = quotePrice(route.distanceKm, size, config.pricing);
  const rider = nearestRider(pickup);
  const pickupEta = Math.max(6, Math.round(route.durationMin * 0.35));
  return {
    order: { ...order, size, pickup: pickup.name || order.pickup, dropoff: dropoff.name || order.dropoff },
    pickup,
    dropoff,
    route: { ...route, from: pickup, to: dropoff },
    price,
    rider,
    etaMinutes: pickupEta + route.durationMin,
    geo: { pickup: pickup.source, dropoff: dropoff.source, route: route.source },
  };
}

async function uploadReceipt(order, kind, files) {
  if (!boxConfigured()) {
    return { mode: "local", url: files.htmlUrl, id: null };
  }
  try {
    const folder = await ensureOrderFolder(order.id);
    const uploaded = await uploadBoxFile(
      folder.id,
      `${order.id}-${kind}.pdf`,
      fs.readFileSync(files.pdfPath),
      "application/pdf"
    );
    return { mode: "box", id: uploaded.id, url: uploaded.url };
  } catch (error) {
    return { mode: "local", url: files.htmlUrl, id: null, detail: error.message };
  }
}

async function finalizeDelivery(order) {
  if (!order || order.status === "delivered" && order.podPath) return publicOrder(getOrder(order.id) || order);
  const delivered = {
    ...order,
    status: "delivered",
    deliveredAt: order.deliveredAt || new Date().toISOString(),
  };
  const files = saveReceiptFiles(delivered, "pod");
  const box = await uploadReceipt(delivered, "pod", files);
  updateOrder(order.id, {
    status: "delivered",
    deliveredAt: delivered.deliveredAt,
    podPath: files.htmlUrl,
    boxPodId: box.mode === "box" ? box.id : null,
    boxPodUrl: box.mode === "box" ? box.url : null,
  });
  const fresh = getOrder(order.id);
  await rememberOrder(fresh);
  return publicOrder(fresh);
}

export async function refreshOrder(id) {
  const order = getOrder(id);
  if (!order) return null;
  const progress = deliveryProgress(order);
  if (progress.status !== order.status && progress.status !== "delivered") {
    updateOrder(id, { status: progress.status });
  }
  if (progress.progress >= 1 && order.status !== "delivered") {
    return finalizeDelivery(getOrder(id));
  }
  return publicOrder(getOrder(id));
}

export async function refreshActiveOrders() {
  for (const order of listOrders(30)) {
    if (order.bookedAt && order.status !== "delivered") {
      await refreshOrder(order.id);
    }
  }
}

function reply(session, payload) {
  session.history = [...(session.history || []), { role: "agent", text: payload.speak }].slice(-12);
  return payload;
}

export async function handleTurn(sessionId, text) {
  const session = loadSession(sessionId);
  const utterance = String(text || "").trim();
  session.history = [...(session.history || []), { role: "user", text: utterance }].slice(-12);
  const intent = detectIntent(utterance);

  if (!utterance) {
    saveSession(sessionId, session);
    return reply(session, { speak: "I did not catch that. Hold the mic or type the pickup and drop-off.", session });
  }

  if (intent === "cancel") {
    session.draft = {};
    session.awaiting = null;
    session.pendingQuote = null;
    saveSession(sessionId, session);
    return reply(session, { speak: "Cancelled. Tell me the next pickup and drop-off when you are ready.", session });
  }

  if (intent === "track") {
    const found = await findOrders(utterance);
    const order = found.orders[0] || latestOrder();
    if (!order) {
      saveSession(sessionId, session);
      return reply(session, { speak: "I do not have a parcel on the sleigh yet. Book one first.", session, searchMode: found.mode });
    }
    const live = await refreshOrder(order.id);
    session.activeOrderId = live.id;
    saveSession(sessionId, session);
    const where =
      live.status === "delivered"
        ? `Parcel ${live.id} was delivered to ${live.dropoff}.`
        : `Parcel ${live.id} is ${live.status.replace("_", " ")} with ${live.riderName}, heading from ${live.pickup} to ${live.dropoff}.`;
    return reply(session, {
      speak: where,
      order: live,
      searchMode: found.mode,
      session,
    });
  }

  if (intent === "repeat") {
    const hint = extractRepeatHint(utterance);
    let source = null;
    if (hint.weekday) source = ordersOnWeekday(hint.weekday)[0] || null;
    if (!source && hint.recipient) {
      const found = await findOrders(hint.recipient);
      source = found.orders[0] || null;
    }
    if (!source) source = latestOrder();
    if (!source) {
      saveSession(sessionId, session);
      return reply(session, { speak: "I have no earlier parcel to copy. Tell me a new pickup and drop-off.", session });
    }
    session.draft = {
      pickup: source.pickup,
      dropoff: hint.recipient && source.recipient ? source.dropoff : source.dropoff,
      pickupTime: "ASAP",
      size: source.size,
      recipient: hint.recipient || source.recipient,
      phone: source.phone,
      notes: source.notes,
    };
    if (hint.recipient && source.recipient && hint.recipient.toLowerCase() !== String(source.recipient).toLowerCase()) {
      session.draft.recipient = hint.recipient;
    }
    const quote = await buildQuote(session.draft);
    if (quote.error) {
      saveSession(sessionId, session);
      return reply(session, { speak: quote.error, session });
    }
    session.pendingQuote = quote;
    session.awaiting = "confirm";
    saveSession(sessionId, session);
    return reply(session, {
      speak: `Same run as ${source.id}. ${speakQuote(quote, quote.order)}`,
      quote: publicQuote(quote),
      session,
    });
  }

  if (intent === "confirm" && session.pendingQuote) {
    const booked = await bookQuote(sessionId, session);
    return booked;
  }

  if (session.awaiting && !session.pendingQuote) {
    session.draft = applyShortAnswer(session.draft, utterance, session.awaiting);
  }

  const extracted = await extractOrder(utterance, session.draft);
  const parsedNow = extracted.order;
  const looksLikeNewTrip = Boolean(
    parsedNow.pickup &&
      parsedNow.dropoff &&
      /\bfrom\b.+\bto\b/i.test(utterance) &&
      session.awaiting !== "pickup" &&
      session.awaiting !== "dropoff"
  );
  session.draft = looksLikeNewTrip ? mergeOrder({}, parsedNow) : mergeOrder(session.draft, parsedNow);
  if (!session.draft.size) session.draft.size = extracted.order.size || session.draft.size;
  if (!session.draft.pickupTime) session.draft.pickupTime = extracted.order.pickupTime || "ASAP";

  const question = followUpQuestion(session.draft);
  if (question) {
    session.awaiting = missingFields(session.draft)[0] || "pickup";
    session.pendingQuote = null;
    saveSession(sessionId, session);
    return reply(session, {
      speak: question,
      draft: session.draft,
      parser: extracted.source,
      session,
    });
  }

  const quote = await buildQuote(session.draft);
  if (quote.error) {
    session.awaiting = "dropoff";
    saveSession(sessionId, session);
    return reply(session, { speak: quote.error, draft: session.draft, session });
  }
  session.pendingQuote = quote;
  session.awaiting = "confirm";
  session.draft = quote.order;
  saveSession(sessionId, session);
  return reply(session, {
    speak: speakQuote(quote, quote.order),
    quote: publicQuote(quote),
    parser: extracted.source,
    session,
  });
}

function publicQuote(quote) {
  return {
    pickup: quote.pickup,
    dropoff: quote.dropoff,
    route: quote.route,
    price: quote.price,
    etaMinutes: quote.etaMinutes,
    rider: quote.rider,
    order: quote.order,
    geo: quote.geo,
  };
}

async function bookQuote(sessionId, session) {
  const quote = session.pendingQuote;
  const id = orderId();
  const now = new Date().toISOString();
  const rider = quote.rider || nearestRider(quote.pickup);
  const order = {
    id,
    sessionId,
    status: "booked",
    pickup: quote.order.pickup,
    dropoff: quote.order.dropoff,
    pickupTime: quote.order.pickupTime || "ASAP",
    size: quote.order.size || "small",
    recipient: quote.order.recipient,
    phone: quote.order.phone,
    notes: quote.order.notes,
    priceKes: quote.price.totalKes,
    distanceKm: quote.route.distanceKm,
    etaMinutes: quote.etaMinutes,
    riderId: rider.id,
    riderName: rider.name,
    route: quote.route,
    quote,
    searchText: [id, quote.order.pickup, quote.order.dropoff, quote.order.recipient, quote.order.phone, quote.order.notes]
      .filter(Boolean)
      .join(" "),
    createdAt: now,
    bookedAt: now,
  };
  const files = saveReceiptFiles(order, "receipt");
  order.receiptPath = files.htmlUrl;
  insertOrder(order);
  const box = await uploadReceipt(order, "receipt", files);
  updateOrder(id, {
    boxReceiptId: box.mode === "box" ? box.id : null,
    boxReceiptUrl: box.mode === "box" ? box.url : null,
    receiptPath: files.htmlUrl,
  });
  const memory = await rememberOrder(getOrder(id));
  session.pendingQuote = null;
  session.awaiting = null;
  session.draft = {};
  session.activeOrderId = id;
  saveSession(sessionId, session);
  const live = publicOrder(getOrder(id));
  return reply(session, {
    speak: `Booked ${id}. ${rider.name} is heading to ${order.pickup}. Fare ${formatKes(order.priceKes)}.`,
    order: live,
    receipt: { local: files.htmlUrl, pdf: files.pdfUrl, box },
    memory,
    session,
  });
}

export function snapshot() {
  return {
    orders: listOrders(10).map((order) => publicOrder(order)),
    riders: RIDERS,
    llm: llmMode(),
  };
}
