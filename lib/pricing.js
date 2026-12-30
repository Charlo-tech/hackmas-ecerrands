export function sizeSurcharge(size, pricing) {
  const key = String(size || "small").toLowerCase();
  if (key === "large") return pricing.largeKes;
  if (key === "medium") return pricing.mediumKes;
  return pricing.smallKes;
}

export function quotePrice(distanceKm, size, pricing) {
  const km = Math.max(0, Number(distanceKm) || 0);
  const surcharge = sizeSurcharge(size, pricing);
  const raw = pricing.baseKes + km * pricing.perKmKes + surcharge;
  const rounded = Math.round(raw / 10) * 10;
  const total = Math.max(pricing.minKes, rounded);
  return {
    currency: "KES",
    distanceKm: Math.round(km * 10) / 10,
    size: String(size || "small").toLowerCase(),
    baseKes: pricing.baseKes,
    perKmKes: pricing.perKmKes,
    distanceKes: Math.round(km * pricing.perKmKes),
    sizeSurchargeKes: surcharge,
    totalKes: total,
    formula: `KES ${pricing.baseKes} base + KES ${pricing.perKmKes}/km + ${String(size || "small")} surcharge KES ${surcharge}`,
  };
}

export function formatKes(amount) {
  return `KES ${Math.round(amount).toLocaleString("en-KE")}`;
}
