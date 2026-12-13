import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeGameProgress } from "../src/game-progress.js";

test("cloud progress keeps the complete supported profile and progression shape", () => {
  const result = sanitizeGameProgress({
    level: 8, xp: 7120, distance_m: 2400, best_race_seconds: 72.4,
    vehicle_damage: 18, selected_vehicle: "kx-suv", paint: "#AABBCC",
    campaign_step: 2, driver_name: "Nova Driver", driver_avatar: "drift",
    favourite_vehicle: "kx-suv",
    profile_stats: { races: 5, wins: 2, podiums: 3, bestCircuit: 62.5, sprintWins: 1 },
    profile_achievements: ["first-race", "podium", "invalid-id", "first-race"]
  });
  assert.equal(result.version, 1);
  assert.equal(result.driver_name, "Nova Driver");
  assert.equal(result.driver_avatar, "drift");
  assert.equal(result.favourite_vehicle, "kx-suv");
  assert.equal(result.profile_stats.races, 5);
  assert.equal(result.profile_stats.bestCircuit, 62.5);
  assert.deepEqual(result.profile_achievements, ["first-race", "podium"]);
  assert.equal(result.paint, "#aabbcc");
});

test("cloud progress rejects invalid IDs, colors, avatars and unknown profile fields", () => {
  const result = sanitizeGameProgress({
    selected_vehicle: "../../admin", favourite_vehicle: "<script>",
    paint: "red", driver_avatar: "unknown", driver_name: "<b>A</b>",
    profile_stats: { races: 4, is_admin: true },
    profile_achievements: ["made-up-achievement"]
  });
  assert.equal(result.selected_vehicle, "kx-sport");
  assert.equal(result.favourite_vehicle, "");
  assert.equal(result.paint, "#17436b");
  assert.equal(result.driver_avatar, "ace");
  assert.equal(result.driver_name, "bA/b");
  assert.equal(result.profile_stats.races, 4);
  assert.equal("is_admin" in result.profile_stats, false);
  assert.deepEqual(result.profile_achievements, []);
});

test("all numeric progression values are finite and clamped", () => {
  const result = sanitizeGameProgress({
    level: Infinity, xp: -12, distance_m: 9e20, best_race_seconds: NaN,
    vehicle_damage: 200, campaign_step: 101,
    profile_stats: { races: -4, wins: 1e30, bestCircuit: -1, bestTimeTrial: 3.25 }
  });
  assert.equal(result.level, 1);
  assert.equal(result.xp, 0);
  assert.equal(result.distance_m, 1_000_000_000);
  assert.equal(result.best_race_seconds, 0);
  assert.equal(result.vehicle_damage, 100);
  assert.equal(result.campaign_step, 100);
  assert.equal(result.profile_stats.races, 0);
  assert.equal(result.profile_stats.wins, 10_000_000);
  assert.equal(result.profile_stats.bestCircuit, 0);
  assert.equal(result.profile_stats.bestTimeTrial, 3.25);
});

test("malformed and null progress safely normalise to defaults", () => {
  const result = sanitizeGameProgress(null);
  assert.equal(result.level, 1);
  assert.equal(result.selected_vehicle, "kx-sport");
  assert.equal(result.driver_name, "Street Racer");
  assert.deepEqual(result.profile_achievements, []);
});
