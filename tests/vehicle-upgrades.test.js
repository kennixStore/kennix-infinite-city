import test from "node:test";
import assert from "node:assert/strict";
import { VEHICLE_UPGRADES, MAX_UPGRADE_LEVEL, sanitizeUpgradeLevels, upgradeCost, calculateUpgradedStats } from "../src/vehicle-upgrades.js";

test("upgrade levels are bounded and malformed values are reset", () => {
  assert.deepEqual(sanitizeUpgradeLevels({ engine: 9, turbo: -2, brakes: "bad" }), {
    engine: MAX_UPGRADE_LEVEL, turbo: 0, transmission: 0, brakes: 0, suspension: 0, tyres: 0
  });
});
test("upgrade costs rise with each level and stop at max level", () => {
  assert.equal(upgradeCost("engine", 0), VEHICLE_UPGRADES.engine.cost);
  assert.ok(upgradeCost("engine", 2) > upgradeCost("engine", 1));
  assert.equal(upgradeCost("engine", MAX_UPGRADE_LEVEL), Infinity);
  assert.equal(upgradeCost("unknown", 0), Infinity);
});
test("performance upgrades change only their intended driving stats", () => {
  const base = { acceleration: 10, maxSpeed: 40, braking: 1, handling: 1, grip: 1 };
  const upgraded = calculateUpgradedStats(base, { engine: 2, brakes: 1, tyres: 1 });
  assert.ok(upgraded.acceleration > base.acceleration);
  assert.ok(upgraded.maxSpeed > base.maxSpeed);
  assert.ok(upgraded.braking > base.braking);
  assert.ok(upgraded.grip > base.grip);
  assert.ok(upgraded.handling > base.handling);
  assert.deepEqual(base, { acceleration: 10, maxSpeed: 40, braking: 1, handling: 1, grip: 1 });
});
test("every upgrade remains within the five-level cap", () => {
  const levels = sanitizeUpgradeLevels(Object.fromEntries(Object.keys(VEHICLE_UPGRADES).map(key => [key, 5])));
  assert.ok(Object.values(levels).every(level => level === 5));
});
