import test from "node:test";
import assert from "node:assert/strict";
import { quotePrice } from "../lib/pricing.js";

const pricing = {
  baseKes: 180,
  perKmKes: 45,
  smallKes: 0,
  mediumKes: 120,
  largeKes: 250,
  minKes: 200,
};

test("quotes base plus distance for a small parcel", () => {
  const quote = quotePrice(4, "small", pricing);
  assert.equal(quote.distanceKm, 4);
  assert.equal(quote.sizeSurchargeKes, 0);
  assert.equal(quote.totalKes, 360);
  assert.match(quote.formula, /KES 180 base/);
});

test("adds the large-parcel surcharge and rounds to 10 KES", () => {
  const quote = quotePrice(3.3, "large", pricing);
  // 180 + 3.3*45 + 250 = 578.5 -> 580
  assert.equal(quote.sizeSurchargeKes, 250);
  assert.equal(quote.totalKes, 580);
});

test("never quotes below the minimum fare", () => {
  const quote = quotePrice(0.1, "small", pricing);
  assert.equal(quote.totalKes, 200);
});
