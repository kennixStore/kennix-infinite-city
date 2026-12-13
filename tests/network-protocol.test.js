import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeDriverSnapshot, toVehicleYawDegrees } from "../src/network-protocol.js";

test("valid realtime driver snapshots are normalized into a safe shape", () => {
  assert.deepEqual(sanitizeDriverSnapshot({
    user_id: "driver-1", x: 12.5, z: -4, heading: 90,
    vehicle: "sport", sent_at: 1700000000000, sequence: 4
  }), {
    userId: "driver-1", x: 12.5, z: -4, heading: 90,
    vehicle: "sport", sentAt: 1700000000000, sequence: 4
  });
});

test("invalid, non-finite and out-of-world snapshots are rejected", () => {
  assert.equal(sanitizeDriverSnapshot(null), null);
  assert.equal(sanitizeDriverSnapshot({ user_id: "a", x: NaN, z: 0, heading: 0, sent_at: 1 }), null);
  assert.equal(sanitizeDriverSnapshot({ user_id: "a", x: 10001, z: 0, heading: 0, sent_at: 1 }), null);
  assert.equal(sanitizeDriverSnapshot({ user_id: "a", x: 0, z: 0, heading: 0, sent_at: 1, sequence: 1.5 }), null);
  assert.equal(sanitizeDriverSnapshot({ user_id: "", x: 0, z: 0, heading: 0, sent_at: 1 }), null);
});

test("older clients remain compatible through timestamp-based packet ordering", () => {
  const packet = sanitizeDriverSnapshot({ user_id: "legacy", x: 0, z: 0, heading: 0, sent_at: 1700000000123 });
  assert.equal(packet.sequence, 1700000000123);
});

test("remote vehicle yaw uses the same sign convention as the local vehicle", () => {
  assert.equal(toVehicleYawDegrees(90), -90);
  assert.equal(toVehicleYawDegrees(-45), 45);
  assert.equal(toVehicleYawDegrees("invalid"), 0);
});
