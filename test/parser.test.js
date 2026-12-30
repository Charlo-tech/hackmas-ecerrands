import test from "node:test";
import assert from "node:assert/strict";
import {
  detectIntent,
  followUpQuestion,
  missingFields,
  parseOrder,
} from "../lib/parser.js";

test("parses a full Nairobi courier utterance", () => {
  const order = parseOrder(
    "Send a parcel from Westlands to Kilimani, pick up at 3pm, it's a small box, deliver to Wanjiku 0712345678"
  );
  assert.equal(order.pickup, "Westlands");
  assert.equal(order.dropoff, "Kilimani");
  assert.equal(order.size, "small");
  assert.equal(order.pickupTime, "15:00");
  assert.equal(order.recipient, "Wanjiku");
  assert.equal(order.phone, "0712345678");
  assert.deepEqual(missingFields(order), []);
});

test("asks for pickup when only a drop-off is given", () => {
  const order = parseOrder("Send a parcel to Kilimani, small box");
  assert.equal(order.dropoff, "Kilimani");
  assert.equal(order.pickup, null);
  assert.equal(followUpQuestion(order), "Where should I pick up the parcel?");
});

test("detects confirm, track, and repeat intents", () => {
  assert.equal(detectIntent("yes"), "confirm");
  assert.equal(detectIntent("Where's my parcel?"), "track");
  assert.equal(detectIntent("Book the same as last Tuesday"), "repeat");
  assert.equal(detectIntent("Send another to Wanjiku"), "repeat");
});
