import test from "node:test";
import assert from "node:assert/strict";
import { findPlacesInText, lookupGazetteer } from "../lib/gazetteer.js";

test("looks up common Nairobi areas without a network call", () => {
  const westlands = lookupGazetteer("Westlands");
  assert.equal(westlands.name, "Westlands");
  assert.equal(westlands.source, "gazetteer");
  assert.ok(westlands.lat < 0);
  assert.ok(westlands.lon > 36);

  const airport = lookupGazetteer("JKIA");
  assert.equal(airport.name, "JKIA");

  const thika = lookupGazetteer("Thika Road");
  assert.equal(thika.name, "TRM");
});

test("finds two areas in order inside a sentence", () => {
  const hits = findPlacesInText("from Karen to Eastleigh please");
  assert.deepEqual(
    hits.map((hit) => hit.name),
    ["Karen", "Eastleigh"]
  );
});

test("returns null for an unknown village so geocoding can try Nominatim", () => {
  assert.equal(lookupGazetteer("Atlantis Undersea"), null);
});
