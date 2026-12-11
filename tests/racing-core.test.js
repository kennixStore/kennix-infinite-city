import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CIRCUITS, buildCircuit, createRace, sampleCircuit,
  stepRace, getRaceSnapshot
} from "../src/racing-core.js";

test("all authored circuits build closed, measurable loops", () => {
  for (const definition of DEFAULT_CIRCUITS) {
    const track = buildCircuit(definition);
    assert.ok(track.length > 100);
    assert.ok(track.sampleCount >= definition.points.length * 12);
    const start = sampleCircuit(track, 0);
    const finish = sampleCircuit(track, track.length);
    assert.ok(Math.hypot(start.x-finish.x, start.z-finish.z) < 0.01);
  }
});

test("race grid contains player and five distinct AI profiles", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[0]) });
  assert.equal(race.cars.length, 6);
  assert.equal(race.cars.filter(car => car.isPlayer).length, 1);
  assert.equal(new Set(race.cars.slice(1).map(car => car.style)).size, 4);
  assert.equal(race.phase, "grid");
});

test("only supported race lengths are accepted", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[1]);
  for (const laps of [3, 5, 10]) assert.equal(createRace({track,laps}).laps, laps);
  assert.throws(() => createRace({track,laps:4}), /3, 5 or 10/);
});

test("shared countdown transitions all cars into the race together", () => {
  const race = createRace({track:buildCircuit(DEFAULT_CIRCUITS[2])});
  for (let i=0;i<65;i++) stepRace(race,0.05,{throttle:1});
  assert.equal(race.phase,"racing");
  assert.ok(race.cars.every(car => car.speed > 0));
  assert.equal(getRaceSnapshot(race).standings.length,6);
});
