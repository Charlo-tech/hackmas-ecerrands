import { findPlacesInText, isKnownPlace, lookupGazetteer } from "./gazetteer.js";

const PHONE_RE = /(?:\+?254|0)\s*7(?:[\s-]?\d){8}/;

function cleanPhone(raw) {
  if (!raw) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+254")) return `0${digits.slice(4)}`;
  if (digits.startsWith("254")) return `0${digits.slice(3)}`;
  return digits;
}

function titleCase(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function parseSize(text) {
  const match = text.match(/\b(small|medium|large)\b/i);
  if (match) return match[1].toLowerCase();
  if (/\benvelope\b/i.test(text) || /\bdocument\b/i.test(text)) return "small";
  if (/\bsuitcase\b/i.test(text) || /\bcarton\b/i.test(text)) return "large";
  return null;
}

function parseTime(text) {
  if (/\b(asap|as soon as possible|right now|immediately|now)\b/i.test(text)) {
    return "ASAP";
  }
  const match = text.match(
    /\b(?:pick(?:\s*up)?|collect|come|ready)?\s*(?:at|around|by)?\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i
  );
  if (!match) {
    const twentyFour = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (twentyFour) return `${twentyFour[1].padStart(2, "0")}:${twentyFour[2]}`;
    return null;
  }
  let hour = Number(match[1]);
  const minute = match[2] ? match[2] : "00";
  const meridiem = (match[3] || "").toLowerCase().replace(/\./g, "");
  if (meridiem.startsWith("p") && hour < 12) hour += 12;
  if (meridiem.startsWith("a") && hour === 12) hour = 0;
  if (hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

function extractFromTo(text) {
  const fromTo = text.match(
    /\bfrom\s+(.+?)\s+to\s+(.+?)(?=(?:,|\.|$|\s+(?:pick|collect|deliver|it's|it is|for|recipient|small|medium|large|at\s+\d)))/i
  );
  if (fromTo) {
    return { pickup: tidyPlace(fromTo[1]), dropoff: tidyPlace(fromTo[2]) };
  }
  const places = findPlacesInText(text);
  if (places.length >= 2) {
    return { pickup: places[0].name, dropoff: places[1].name };
  }
  const toOnly = text.match(/\b(?:to|deliver(?:y)?\s+to|drop(?:\s*off)?\s+(?:at|in))\s+([A-Za-z][A-Za-z\s']{1,40})/i);
  const fromOnly = text.match(/\b(?:from|pick(?:\s*up)?\s+(?:at|in|from))\s+([A-Za-z][A-Za-z\s']{1,40})/i);
  const dropoff = toOnly ? tidyPlace(toOnly[1]) : null;
  let pickup = fromOnly ? tidyPlace(fromOnly[1]) : null;
  if (!pickup && places[0] && places[0].name !== dropoff) pickup = places[0].name;
  return { pickup, dropoff };
}

function tidyPlace(raw) {
  if (!raw) return null;
  let value = raw
    .replace(PHONE_RE, "")
    .replace(/\b(please|thanks|thank you)\b/gi, "")
    .replace(/[.,!?]+$/g, "")
    .trim();
  const known = lookupGazetteer(value);
  if (known) return known.name;
  const places = findPlacesInText(value);
  if (places.length) return places[0].name;
  value = value.replace(/\b(nairobi|kenya)\b/gi, "").trim();
  return value || null;
}

function parseRecipient(text, dropoff) {
  const phoneMatch = text.match(PHONE_RE);
  const phone = phoneMatch ? cleanPhone(phoneMatch[0]) : null;
  const named = text.match(
    /\b(?:deliver(?:y)?\s+to|recipient(?:\s+is)?|for|hand(?:\s+it)?\s+to)\s+([A-Za-z][A-Za-z' -]{1,40}?)(?=(?:\s+(?:\+?254|0)\s*7|\s*,|\s+at\b|$))/i
  );
  let recipient = named ? titleCase(named[1].replace(PHONE_RE, "").trim()) : null;
  if (recipient && (isKnownPlace(recipient) || (dropoff && recipient.toLowerCase() === dropoff.toLowerCase()))) {
    recipient = null;
  }
  if (!recipient && phone) {
    const before = text.slice(0, phoneMatch.index).trim().split(/\s+/).slice(-2).join(" ");
    if (before && /^[A-Za-z][A-Za-z' -]+$/.test(before) && !isKnownPlace(before)) {
      recipient = titleCase(before);
    }
  }
  return { recipient, phone };
}

function parseNotes(text) {
  const notes = [];
  if (/\bfragile\b/i.test(text)) notes.push("fragile");
  if (/\bcall (?:on|when|before)\b/i.test(text)) notes.push("call on arrival");
  if (/\bleave (?:at|with)\b/i.test(text)) notes.push(text.match(/\bleave (?:at|with)[^,.]+/i)?.[0]);
  return notes.filter(Boolean).join("; ") || null;
}

export function parseOrder(text) {
  const source = String(text || "").trim();
  const { pickup, dropoff } = extractFromTo(source);
  const size = parseSize(source);
  const pickupTime = parseTime(source);
  const { recipient, phone } = parseRecipient(source, dropoff);
  return {
    pickup,
    dropoff,
    pickupTime,
    size,
    recipient,
    phone,
    notes: parseNotes(source),
    raw: source,
  };
}

export function missingFields(order) {
  const missing = [];
  if (!order.pickup) missing.push("pickup");
  if (!order.dropoff) missing.push("dropoff");
  if (order.pickup && order.dropoff && order.pickup.toLowerCase() === order.dropoff.toLowerCase()) {
    missing.push("dropoff");
  }
  return missing;
}

export function followUpQuestion(order) {
  const missing = missingFields(order);
  if (!order.pickup) return "Where should I pick up the parcel?";
  if (!order.dropoff || missing.includes("dropoff")) {
    return order.pickup
      ? `Where should I deliver it from ${order.pickup}?`
      : "Where should I deliver the parcel?";
  }
  return null;
}

export function mergeOrder(base, incoming) {
  const next = { ...(base || {}) };
  for (const key of ["pickup", "dropoff", "pickupTime", "size", "recipient", "phone", "notes"]) {
    if (incoming?.[key]) next[key] = incoming[key];
  }
  return next;
}

export function applyShortAnswer(order, text, awaiting) {
  const next = { ...(order || {}) };
  const trimmed = String(text || "").trim();
  if (!trimmed) return next;
  if (awaiting === "pickup" && !next.pickup) {
    next.pickup = tidyPlace(trimmed) || trimmed;
  } else if (awaiting === "dropoff" && !next.dropoff) {
    next.dropoff = tidyPlace(trimmed) || trimmed;
  } else if (awaiting === "size" && !next.size) {
    next.size = parseSize(trimmed) || next.size;
  }
  return next;
}

export function detectIntent(text) {
  const value = String(text || "").trim();
  if (/^(yes|yeah|yep|ya|confirm|book it|go ahead|sawa|ndiyo|ndio|ok|okay|please book)\b/i.test(value)) {
    return "confirm";
  }
  if (/^(no|nope|cancel|stop|never ?mind|don't)\b/i.test(value)) return "cancel";
  if (/\b(where('?s| is) my (parcel|package|order)|track( my)?( parcel| order)?|status of my)\b/i.test(value)) {
    return "track";
  }
  if (/\b(same as last|book the same|send another|repeat (the )?last|last tuesday|last time|again to)\b/i.test(value)) {
    return "repeat";
  }
  return "order";
}

export function extractRepeatHint(text) {
  const value = String(text || "");
  const toName = value.match(/\b(?:another|again)\s+to\s+([A-Za-z][A-Za-z' -]{1,40})/i);
  const weekday = value.match(/\blast\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
  return {
    recipient: toName ? titleCase(toName[1].trim()) : null,
    weekday: weekday ? weekday[1].toLowerCase() : null,
  };
}
