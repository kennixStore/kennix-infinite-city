import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_RACER_ROSTER, RACE_ENVIRONMENTS, RACE_LENGTHS, RACE_WEATHER, RACE_TIMES, selectRaceOpponents
} from "../src/race-mode-config.js";

test("race selection offers rural, city and urban environments with distinct circuits", () => {
  assert.deepEqual(RACE_ENVIRONMENTS.map(item => item.id), ["rural", "city", "urban"]);
  assert.deepEqual(RACE_ENVIRONMENTS.map(item => item.trackIds.length), [2, 2, 2]);
  assert.equal(new Set(RACE_ENVIRONMENTS.flatMap(item => item.trackIds)).size, 6);
});

test("short, medium and long races map to increasing lap counts", () => {
  assert.deepEqual(RACE_LENGTHS.map(item => item.laps), [1, 3, 5]);
});

test("quick race selects five unique AI drivers with different vehicles and performance", () => {
  const opponents = selectRaceOpponents("quick", [], () => .25);
  assert.equal(opponents.length, 5);
  assert.equal(new Set(opponents.map(driver => driver.id)).size, 5);
  assert.ok(opponents.every(driver => driver.vehicleModel && driver.vehiclePerformance));
  assert.ok(new Set(opponents.map(driver => driver.vehicleModel)).size >= 3);
});

test("custom race preserves five user-selected unique AI opponents", () => {
  const ids = AI_RACER_ROSTER.slice(1, 6).map(driver => driver.id);
  assert.deepEqual(selectRaceOpponents("custom", ids).map(driver => driver.id), ids);
});

test("custom race rejects missing, duplicate or unknown opponents", () => {
  assert.throws(() => selectRaceOpponents("custom", ["nova"]), /exactly five/);
  assert.throws(() => selectRaceOpponents("custom", ["nova", "nova", "ace", "ghost", "rex"]), /five different/);
  assert.throws(() => selectRaceOpponents("custom", ["nova", "blaze", "ace", "ghost", "unknown"]), /five different/);
});

test("race format rejects unknown values", () => {
  assert.throws(() => selectRaceOpponents("random"), /quick or custom/);
});


test("weather and time-of-day selections expose supported presets", () => {
  assert.deepEqual(RACE_WEATHER.map(item => item.id), ["clear", "rain", "fog", "storm"]);
  assert.deepEqual(RACE_TIMES.map(item => item.id), ["morning", "noon", "evening", "night"]);
  assert.ok(RACE_WEATHER.every(item => item.grip > 0 && item.grip <= 1));
});
