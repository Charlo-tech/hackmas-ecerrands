/** Common Nairobi areas used when Nominatim is slow, blocked, or offline. */
export const GAZETTEER = [
  { name: "Westlands", lat: -1.2676, lon: 36.811, aliases: ["westlands", "westland"] },
  { name: "Kilimani", lat: -1.2921, lon: 36.787, aliases: ["kilimani"] },
  { name: "CBD", lat: -1.2864, lon: 36.8172, aliases: ["cbd", "city centre", "city center", "town", "nairobi cbd", "downtown"] },
  { name: "Karen", lat: -1.3197, lon: 36.7073, aliases: ["karen"] },
  { name: "Kileleshwa", lat: -1.28, lon: 36.782, aliases: ["kileleshwa"] },
  { name: "Lavington", lat: -1.2833, lon: 36.768, aliases: ["lavington"] },
  { name: "Parklands", lat: -1.263, lon: 36.818, aliases: ["parklands", "parkland"] },
  { name: "South B", lat: -1.31, lon: 36.835, aliases: ["south b", "southb"] },
  { name: "South C", lat: -1.32, lon: 36.825, aliases: ["south c", "southc"] },
  { name: "Upper Hill", lat: -1.299, lon: 36.815, aliases: ["upper hill", "upperhill"] },
  { name: "Ngong Road", lat: -1.3, lon: 36.78, aliases: ["ngong road", "ngong rd", "ngong"] },
  { name: "Eastleigh", lat: -1.274, lon: 36.848, aliases: ["eastleigh", "eastleigh"] },
  { name: "Gigiri", lat: -1.234, lon: 36.808, aliases: ["gigiri"] },
  { name: "Runda", lat: -1.216, lon: 36.805, aliases: ["runda"] },
  { name: "JKIA", lat: -1.3192, lon: 36.9278, aliases: ["jkia", "jomo kenyatta", "airport", "jkia airport"] },
  { name: "TRM", lat: -1.2194, lon: 36.8876, aliases: ["trm", "thika road mall", "thika road", "thikaroad"] },
  { name: "Rongai", lat: -1.396, lon: 36.754, aliases: ["rongai", "ongata rongai"] },
  { name: "Kasarani", lat: -1.221, lon: 36.898, aliases: ["kasarani"] },
  { name: "Langata", lat: -1.352, lon: 36.745, aliases: ["langata", "lang'ata"] },
  { name: "Hurlingham", lat: -1.293, lon: 36.79, aliases: ["hurlingham"] },
  { name: "Kitengela", lat: -1.476, lon: 36.96, aliases: ["kitengela"] },
  { name: "Ruaka", lat: -1.205, lon: 36.78, aliases: ["ruaka"] },
  { name: "Syokimau", lat: -1.365, lon: 36.92, aliases: ["syokimau"] },
];

const ALIAS_INDEX = GAZETTEER.flatMap((place) =>
  place.aliases.map((alias) => ({ alias, place }))
).sort((a, b) => b.alias.length - a.alias.length);

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function lookupGazetteer(query) {
  const q = normalize(query);
  if (!q) return null;
  for (const { alias, place } of ALIAS_INDEX) {
    if (q === alias || q === `${alias} nairobi` || q.startsWith(`${alias} `) || q.endsWith(` ${alias}`) || q.includes(` ${alias} `)) {
      return {
        name: place.name,
        lat: place.lat,
        lon: place.lon,
        source: "gazetteer",
        label: `${place.name}, Nairobi`,
      };
    }
  }
  const exact = GAZETTEER.find((place) => normalize(place.name) === q);
  if (exact) {
    return {
      name: exact.name,
      lat: exact.lat,
      lon: exact.lon,
      source: "gazetteer",
      label: `${exact.name}, Nairobi`,
    };
  }
  return null;
}

export function findPlacesInText(text) {
  const q = ` ${normalize(text)} `;
  const hits = [];
  const used = new Set();
  for (const { alias, place } of ALIAS_INDEX) {
    const needle = ` ${alias} `;
    let from = 0;
    while (from < q.length) {
      const at = q.indexOf(needle, from);
      if (at === -1) break;
      if (!used.has(place.name)) {
        hits.push({ name: place.name, index: at, alias });
        used.add(place.name);
      }
      from = at + needle.length;
    }
  }
  hits.sort((a, b) => a.index - b.index);
  return hits;
}

export function isKnownPlace(text) {
  return Boolean(lookupGazetteer(text));
}
