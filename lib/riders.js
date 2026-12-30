export const RIDERS = [
  { id: "r1", name: "Amina Otieno", phone: "0711001001", lat: -1.268, lon: 36.809, area: "Westlands" },
  { id: "r2", name: "Brian Mwangi", phone: "0711001002", lat: -1.291, lon: 36.786, area: "Kilimani" },
  { id: "r3", name: "Cynthia Wanjiku", phone: "0711001003", lat: -1.286, lon: 36.821, area: "CBD" },
  { id: "r4", name: "David Kiptoo", phone: "0711001004", lat: -1.318, lon: 36.712, area: "Karen" },
  { id: "r5", name: "Esther Njeri", phone: "0711001005", lat: -1.232, lon: 36.81, area: "Gigiri" },
  { id: "r6", name: "Felix Omondi", phone: "0711001006", lat: -1.309, lon: 36.834, area: "South B" },
];

export function nearestRider(point, busyIds = []) {
  const available = RIDERS.filter((rider) => !busyIds.includes(rider.id));
  const pool = available.length ? available : RIDERS;
  let best = pool[0];
  let bestScore = Infinity;
  for (const rider of pool) {
    const dLat = rider.lat - point.lat;
    const dLon = rider.lon - point.lon;
    const score = dLat * dLat + dLon * dLon;
    if (score < bestScore) {
      best = rider;
      bestScore = score;
    }
  }
  return best;
}
