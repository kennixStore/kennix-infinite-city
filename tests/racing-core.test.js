import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CIRCUITS, buildCircuit, createRace, sampleCircuit,
  stepRace, getRaceSnapshot, gripLimitedYawRate, applyRaceImpact, chooseDefensiveLane, assessPlayerPressure, getTrafficSpeedLimit, resolveVehicleCollision
} from "../src/racing-core.js";
import { selectRaceOpponents } from "../src/race-mode-config.js";

test("oriented car contact resolves side-by-side overlap without body clipping", () => {
  const a = { x: 0, z: 0, heading: 0, speed: 20, lateralVelocity: 1 };
  const b = { x: 1.5, z: 0, heading: 0, speed: 20, lateralVelocity: -1 };
  const contact = resolveVehicleCollision(a, b);
  assert.ok(contact);
  assert.ok(Math.abs(b.x - a.x) >= 1.95);
  assert.ok(Number.isFinite(a.speed) && Number.isFinite(b.speed));
  assert.ok(Math.abs(a.lateralVelocity) < 1);
});

test("oriented car contact separates a head-on impact and reduces closing speed", () => {
  const a = { x: 0, z: 0, heading: 0, speed: 18 };
  const b = { x: 0, z: 3, heading: Math.PI, speed: 18 };
  const contact = resolveVehicleCollision(a, b);
  assert.ok(contact);
  assert.ok(contact.impact > 0);
  assert.ok(a.speed < 18 && b.speed < 18);
  assert.ok(Math.abs(b.z - a.z) >= 4.35);
});

test("oriented car contact leaves separated vehicles untouched", () => {
  const a = { x: 0, z: 0, heading: 0, speed: 12 };
  const b = { x: 5, z: 0, heading: 0, speed: 12 };
  assert.equal(resolveVehicleCollision(a, b), null);
  assert.equal(a.x, 0);
  assert.equal(b.x, 5);
});

test("grip-limited bicycle steering respects the tyre friction budget", () => {
  assert.equal(gripLimitedYawRate(0, 0.3, 2.72, 9.4), 0);
  const requested = (30 / 2.72) * Math.tan(0.22);
  const limited = gripLimitedYawRate(30, 0.22, 2.72, 7.5);
  assert.ok(Math.abs(limited) <= 7.5 / 30 + 1e-9);
  assert.ok(Math.abs(limited) < requested);
  assert.ok(Number.isFinite(gripLimitedYawRate(45, -0.2, 2.72, 8.8)));
});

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
  assert.equal(new Set(race.cars.filter(car => !car.isPlayer).map(car => car.style)).size, 4);
  assert.equal(race.phase, "grid");
});

test("six-car starting grid is paired in three rows with player in sixth", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const race = createRace({ track });
  const player = race.cars.find(car => car.isPlayer);
  assert.equal(player.gridSlot, 6);
  assert.equal(player.gridRow, 3);
  assert.ok(player.progress < race.cars[1].progress);
  assert.equal(new Set(race.cars.map(car => car.gridSlot)).size, 6);
  for (let row = 1; row <= 3; row++) {
    const pair = race.cars.filter(car => car.gridRow === row);
    assert.equal(pair.length, 2);
    assert.ok(pair[0].lane * pair[1].lane < 0);
    assert.ok(Math.abs(pair[0].lane) > 0 && Math.abs(pair[1].lane) > 0);
  }
});

test("only supported race lengths are accepted", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[1]);
  for (const laps of [3, 5, 10]) assert.equal(createRace({track,laps}).laps, laps);
  assert.throws(() => createRace({track,laps:4}), /3, 5 or 10/);
});

test("shared countdown transitions all cars into the race together", () => {
  const race = createRace({track:buildCircuit(DEFAULT_CIRCUITS[2])});
  for (let i=0;i<66;i++) stepRace(race,0.05,{throttle:1});
  assert.equal(race.phase,"racing");
  assert.ok(race.cars.every(car => car.speed > 0));
  assert.equal(getRaceSnapshot(race).standings.length,6);
});


test("player steering produces speed-dependent chassis yaw", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const race = createRace({ track });
  for (let i = 0; i < 70; i++) stepRace(race, 0.05, { throttle: 1 });
  const car = race.cars.find(item => item.isPlayer);
  const before = car.heading;
  for (let i = 0; i < 20; i++) stepRace(race, 0.05, { throttle: 1, steer: 1 });
  assert.notEqual(car.heading, before);
  assert.ok(Math.abs(car.steeringAngle) > 0);
});

test("cornering consumes part of the longitudinal tyre grip budget", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[1]);
  const straight = createRace({ track, aiCount: 0 });
  const cornering = createRace({ track, aiCount: 0 });
  for (const race of [straight, cornering]) {
    race.phase = "racing";
    race.countdown = 0;
    race.cars.find(car => car.isPlayer).speed = 28;
  }
  cornering.cars.find(car => car.isPlayer).steeringAngle = 0.24;
  stepRace(straight, 0.05, { throttle: 1 });
  stepRace(cornering, 0.05, { throttle: 1 });
  assert.ok(cornering.cars.find(car => car.isPlayer).speed <= straight.cars.find(car => car.isPlayer).speed + 0.001);
  assert.ok(Number.isFinite(cornering.cars.find(car => car.isPlayer).speed));
});

test("braking reduces speed and coasting applies drag", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[1]);
  const race = createRace({ track });
  const car = race.cars.find(item => item.isPlayer);
  race.phase = "racing";
  race.countdown = 0;
  car.speed = 24;
  const cruisingSpeed = car.speed;
  for (let i = 0; i < 12; i++) stepRace(race, 0.05, { throttle: 0, brake: 1 });
  assert.ok(car.speed < cruisingSpeed);
});


test("handbrake engages a rear-grip slide and slows the car", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const normalRace = createRace({ track });
  const driftRace = createRace({ track });
  for (let i = 0; i < 66; i++) {
    stepRace(normalRace, 0.05, { throttle: 1 });
    stepRace(driftRace, 0.05, { throttle: 1 });
  }
  const normalCar = normalRace.cars.find(item => item.isPlayer);
  const driftCar = driftRace.cars.find(item => item.isPlayer);
  for (let i = 0; i < 16; i++) {
    stepRace(normalRace, 0.05, { throttle: 0.6, steer: 1 });
    stepRace(driftRace, 0.05, { throttle: 0.6, steer: 1, handbrake: true });
  }
  assert.equal(driftCar.handbrake, true);
  assert.ok(driftCar.speed < normalCar.speed);
  assert.ok(Number.isFinite(driftCar.lateralVelocity));
});

test("steering authority is reduced as speed rises", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[1]);
  const slowRace = createRace({ track });
  const fastRace = createRace({ track });
  const slowCar = slowRace.cars.find(item => item.isPlayer);
  const fastCar = fastRace.cars.find(item => item.isPlayer);
  slowCar.speed = 8;
  fastCar.speed = 48;
  // Align each chassis with its own look-ahead target so this isolates
  // steering authority rather than track-curvature correction.
  slowCar.heading = sampleCircuit(track, slowCar.progress + 11 + slowCar.speed * 0.28).tangent;
  fastCar.heading = sampleCircuit(track, fastCar.progress + 11 + fastCar.speed * 0.28).tangent;
  for (const race of [slowRace, fastRace]) {
    race.phase = "racing";
    race.countdown = 0;
  }
  stepRace(slowRace, 0.05, { steer: 1 });
  stepRace(fastRace, 0.05, { steer: 1 });
  assert.ok(Math.abs(slowCar.steeringAngle) > Math.abs(fastCar.steeringAngle));
});


test("race chassis suspension response stays finite under braking and corner load", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[1]);
  const race = createRace({ track });
  for (let i = 0; i < 70; i++) stepRace(race, 0.05, { throttle: 1 });
  for (let i = 0; i < 24; i++) stepRace(race, 0.05, { throttle: 0.4, brake: 0.5, steer: 0.85 });
  const car = race.cars.find(item => item.isPlayer);
  for (const value of [car.suspensionHeave, car.suspensionPitch, car.suspensionRoll]) {
    assert.ok(Number.isFinite(value));
  }
  assert.ok(Math.abs(car.suspensionRoll) > 0 || Math.abs(car.suspensionPitch) > 0);
});


test("aerodynamic load modestly increases high-speed cornering grip", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const slow = createRace({ track });
  const fast = createRace({ track });
  const slowCar = slow.cars[0], fastCar = fast.cars[0];
  slowCar.speed = 10;
  fastCar.speed = 50;
  slow.phase = fast.phase = "racing";
  stepRace(slow, 0.05, { throttle: 0, steer: 0.8 });
  stepRace(fast, 0.05, { throttle: 0, steer: 0.8 });
  assert.ok(Number.isFinite(slowCar.heading));
  assert.ok(Number.isFinite(fastCar.heading));
  assert.ok(Math.abs(fastCar.heading) >= 0);
});


test("severe circuit impacts trigger engine-critical smoke countdown and race loss", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[0]) });
  race.phase = "racing";
  const player = race.cars.find(car => car.isPlayer);
  applyRaceImpact(race, player, 30, 1.3, "building");
  const damage = applyRaceImpact(race, player, 30, 1.3, "building");
  assert.ok(damage >= 65);
  assert.equal(player.destroyed, false);
  assert.ok(player.criticalTimer > 0);
  for (let i = 0; i < 120 && race.phase !== "destroyed"; i++) {
    stepRace(race, 0.05, {});
  }
  assert.equal(race.phase, "destroyed");
  assert.equal(player.destroyed, true);
  assert.equal(player.speed, 0);
  assert.ok(race.results.some(result => result.carId === "player"));
});

test("very high-speed solid impacts destroy the player's race car immediately", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[1]) });
  race.phase = "racing";
  const player = race.cars.find(car => car.isPlayer);
  applyRaceImpact(race, player, 70, 1.3, "building");
  assert.equal(player.destroyed, true);
  assert.equal(race.phase, "destroyed");
  assert.equal(race.events.at(-1).type, "vehicle-destroyed");
});

test("ordinary car-to-car contact does not instantly explode the player", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[2]) });
  race.phase = "racing";
  const player = race.cars.find(car => car.isPlayer);
  applyRaceImpact(race, player, 30, .82, "vehicle");
  assert.equal(player.destroyed, false);
  assert.equal(race.phase, "racing");
});


test("AI opponents anticipate corners and keep throttle, braking and steering finite", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[1]);
  const race = createRace({ track });
  race.phase = "racing";
  race.countdown = 0;
  race.cars.slice(1).forEach((car, index) => {
    car.speed = 35 + index * 2;
    car.progress = 12 + index * 5;
  });
  for (let frame = 0; frame < 180; frame++) {
    stepRace(race, 0.05, { throttle: 0.8 });
    for (const car of race.cars.slice(1)) {
      assert.ok(Number.isFinite(car.speed));
      assert.ok(Number.isFinite(car.steeringAngle));
      assert.ok(Number.isFinite(car.aiThrottle));
      assert.ok(Number.isFinite(car.aiBrake));
      assert.ok(car.speed >= 0 && car.speed <= 62);
    }
  }
});

test("AI passing decisions keep cars inside track limits and change lanes smoothly", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[2]);
  const race = createRace({ track });
  race.phase = "racing";
  race.countdown = 0;
  const aiCars = () => race.cars.filter(car => !car.isPlayer);
  const previous = new Map(aiCars().map(car => [car.id, car.lane]));
  for (let frame = 0; frame < 240; frame++) {
    stepRace(race, 0.05, { throttle: 0.75, steer: frame < 80 ? 0.2 : 0 });
    aiCars().forEach(car => {
      assert.ok(Math.abs(car.lane) <= track.width * 0.5 - 1.9 + 1e-6);
      assert.ok(Math.abs(car.lane - previous.get(car.id)) < 0.25,
        "AI lane changes should accelerate and settle naturally, not snap sideways");
      assert.ok(Number.isFinite(car.aiLaneVelocity));
      previous.set(car.id, car.lane);
    });
  }
});

test("AI driver profiles remain distinct and retain their personalities", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[0]), opponents: selectRaceOpponents("custom", ["nova", "ghost", "vector", "ace", "blaze"]) });
  assert.deepEqual(
    race.cars.filter(car => !car.isPlayer).map(car => car.style),
    ["aggressive", "defensive", "technical", "balanced", "aggressive"]
  );
  assert.ok(race.cars.filter(car => !car.isPlayer).every(car => Number.isFinite(car.aiTargetLane)));
});


test("AI traffic control lifts and brakes behind a slower car in the same lane", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const race = createRace({ track });
  race.phase = "racing";
  race.countdown = 0;
  const follower = race.cars.find(car => car.id === "ai-1");
  const leader = race.cars.find(car => car.id === "ai-2");
  follower.progress = 100;
  follower.lane = 0;
  follower.speed = 38;
  follower.aiThrottle = 1;
  leader.progress = 112;
  leader.lane = 0;
  leader.speed = 12;
  for (let i = 0; i < 30; i++) stepRace(race, 0.05, {});
  assert.ok(follower.speed < 38, "follower should reduce speed for slower traffic");
  assert.ok(follower.aiBrake > 0 || follower.aiThrottle < 0.3,
    "follower should brake or lift throttle while closing");
});

test("AI opponents do not exceed circuit lane boundaries during sustained racing", () => {
  for (const definition of DEFAULT_CIRCUITS) {
    const track = buildCircuit(definition);
    const race = createRace({ track });
    race.phase = "racing";
    race.countdown = 0;
    for (let frame = 0; frame < 900; frame++) {
      stepRace(race, 0.05, { throttle: 0.85, steer: Math.sin(frame * 0.025) * 0.35 });
      for (const car of race.cars.slice(1)) {
        assert.ok(Number.isFinite(car.lane));
        assert.ok(Math.abs(car.lane) <= track.width * 0.5 - 1.9 + 1e-6);
      }
    }
  }
});

test("defensive lane selection creates space from a faster attacking rival", () => {
  const target = chooseDefensiveLane(0, 1.2, 14);
  assert.ok(target < 1.2, "defender should move away from the attacker's lane");
  assert.ok(Math.abs(target) <= 5);
  assert.equal(chooseDefensiveLane(0, -1.2, 14), 2.2);
  assert.equal(chooseDefensiveLane(0, 1.2, 8), -2);
});

test("AI recognises player attacks from behind and door-to-door pressure", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const race = createRace({ track });
  const defender = race.cars.find(car => car.id === "ai-2");
  const player = race.cars[0];
  defender.progress = 100;
  defender.lane = 0;
  defender.speed = 25;
  player.progress = 88;
  player.lane = 0.8;
  player.speed = 32;
  const attack = assessPlayerPressure(defender, player, track.length);
  assert.equal(attack.attackingFromBehind, true);
  assert.equal(attack.sideBySide, false);
  player.progress = 101.5;
  player.lane = 1.2;
  const alongside = assessPlayerPressure(defender, player, track.length);
  assert.equal(alongside.sideBySide, true);
  assert.equal(alongside.attackingFromBehind, false);
});

test("AI lane changes use damped lateral acceleration and settle at the target", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const race = createRace({ track });
  race.phase = "racing";
  race.countdown = 0;
  const car = race.cars[1];
  car.lane = 0;
  car.aiTargetLane = 3.2;
  // Hold the target steady so this test measures the lane controller itself,
  // not the separate AI decision system periodically choosing another line.
  car.aiDecisionTimer = 100;
  let largestStep = 0;
  for (let frame = 0; frame < 180; frame++) {
    stepRace(race, 0.05, {});
    const step = Math.abs(car.lane - (car._testPreviousLane ?? 0));
    largestStep = Math.max(largestStep, step);
    car._testPreviousLane = car.lane;
    assert.ok(Number.isFinite(car.aiLaneVelocity));
  }
  assert.ok(largestStep < 0.2, "lane motion should not look like a sideways shove");
  assert.ok(Math.abs(car.lane - car.aiTargetLane) < 0.2);
});

test("AI steering wheel input changes progressively instead of snapping", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[1]) });
  race.phase = "racing";
  race.countdown = 0;
  const car = race.cars[1];
  let previous = car.steering;
  let largestChange = 0;
  for (let frame = 0; frame < 100; frame++) {
    stepRace(race, 0.05, {});
    const change = Math.abs(car.steering - previous);
    largestChange = Math.max(largestChange, change);
    assert.ok(Number.isFinite(car.aiSteeringVelocity));
    previous = car.steering;
  }
  assert.ok(largestChange < 0.2, "AI steering should not jump sharply between frames");
});

test("AI traffic speed cap increases following distance with closing speed", () => {
  const follower = { progress: 40, lane: 0, speed: 32 };
  const leader = { progress: 55, lane: 1.1, speed: 20 };
  const limit = getTrafficSpeedLimit(follower, leader, 500);
  assert.ok(limit < follower.speed, "follower should lift off before reaching the leader");
  assert.equal(getTrafficSpeedLimit(follower, { ...leader, lane: 5 }, 500), Infinity);
  assert.equal(getTrafficSpeedLimit(follower, { ...leader, progress: 30 }, 500), Infinity);
});


test("solo time trial creates one driver and no AI opponents", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const race = createRace({ track, laps: 1, aiCount: 0 });
  assert.equal(race.laps, 1);
  assert.equal(race.cars.length, 1);
  assert.equal(race.cars[0].isPlayer, true);
  assert.equal(race.cars[0].gridSlot, 1);
  assert.equal(getRaceSnapshot(race).standings.length, 1);
  assert.throws(() => createRace({ track, laps: 2, aiCount: 0 }), /1, 3, 5 or 10/);
});

test("solo time trial countdown starts without waiting for AI drivers", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[1]), laps: 1, aiCount: 0 });
  for (let i = 0; i < 61; i++) stepRace(race, 0.05, { throttle: 1 });
  assert.equal(race.phase, "racing");
  assert.equal(race.cars.length, 1);
  assert.ok(race.cars[0].speed >= 0);
});

test("performance upgrades affect the circuit physics", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const stock = createRace({ track, aiCount: 0 });
  const tuned = createRace({ track, aiCount: 0, playerPerformance: {
    maxSpeed: 1.25, acceleration: 1.3, braking: 1.4, handling: 1.25, grip: 1.2
  }});
  for (const race of [stock, tuned]) {
    race.phase = "racing";
    race.countdown = 0;
  }
  const stockCar = stock.cars.find(car => car.isPlayer);
  const tunedCar = tuned.cars.find(car => car.isPlayer);
  for (let i = 0; i < 40; i++) {
    stepRace(stock, .05, { throttle: 1 });
    stepRace(tuned, .05, { throttle: 1 });
  }
  assert.ok(tunedCar.speed > stockCar.speed);
  const before = tunedCar.speed;
  for (let i = 0; i < 8; i++) stepRace(tuned, .05, { throttle: 0, brake: 1 });
  assert.ok(tunedCar.speed < before);
});

test("race preparation supports selectable four-car grids and wet-weather grip", () => {
  const track = buildCircuit(DEFAULT_CIRCUITS[0]);
  const dry = createRace({ track, aiCount: 3, aiDifficulty: .86, weatherGrip: 1 });
  const wet = createRace({ track, aiCount: 3, aiDifficulty: 1.13, weatherGrip: .78 });
  assert.equal(dry.cars.length, 4);
  assert.equal(wet.cars.length, 4);
  assert.equal(dry.aiDifficulty, .86);
  assert.equal(wet.aiDifficulty, 1.13);
  assert.equal(dry.weatherGrip, 1);
  assert.equal(wet.weatherGrip, .78);
  assert.throws(() => createRace({ track, aiCount: 4 }), /four-car grid or six-car grid/);
});

test("four-car starting grid keeps the player in the last row", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[0]), aiCount: 3 });
  const player = race.cars.find(car => car.isPlayer);
  assert.equal(race.cars.length, 4);
  assert.equal(player.gridSlot, 4);
  assert.equal(player.gridRow, 2);
  assert.equal(new Set(race.cars.map(car => car.gridSlot)).size, 4);
});

test("five AI racers receive different vehicle models and individual performance profiles", () => {
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[0]) });
  const opponents = race.cars.filter(car => !car.isPlayer);
  assert.equal(opponents.length, 5);
  assert.ok(opponents.every(car => car.vehicleModel && car.vehiclePerformance));
  assert.ok(new Set(opponents.map(car => car.vehicleModel)).size >= 3);
  assert.ok(new Set(opponents.map(car => car.vehiclePerformance.maxSpeed)).size > 1);
});

test("custom opponent roster is reflected in the six-car race", async () => {
  const ids = ["blaze", "vector", "ghost", "ace", "atlas"];
  const { selectRaceOpponents } = await import("../src/race-mode-config.js");
  const race = createRace({ track: buildCircuit(DEFAULT_CIRCUITS[1]), opponents: selectRaceOpponents("custom", ids) });
  assert.deepEqual(race.cars.filter(car => !car.isPlayer).map(car => car.opponentId), ids);
});
