/**
 * KENNIX Infinite City — deterministic circuit-racing core.
 * Rendering and audio stay in the PlayCanvas layer; this module owns race rules,
 * closed-loop track geometry, driver intent and lightweight vehicle dynamics.
 */

import { AI_RACER_ROSTER, selectRaceOpponents } from "./race-mode-config.js";

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const wrap = (value, length) => ((value % length) + length) % length;
const distance2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Bicycle-model yaw rate constrained by the tyres' lateral grip budget.
 * Returns radians per second. Keeping this pure lets city and circuit
 * handling share the same physically bounded steering response.
 */
export function gripLimitedYawRate(speed, wheelAngleRadians, wheelbase = 2.72, maxLateralAcceleration = 9.4) {
  const velocity = Math.max(0, Number(speed) || 0);
  const wheelAngle = Number(wheelAngleRadians) || 0;
  const base = Math.max(0.5, Number(wheelbase) || 2.72);
  const grip = Math.max(0.1, Number(maxLateralAcceleration) || 0.1);
  if (velocity < 0.5) return 0;
  const requested = (velocity / base) * Math.tan(wheelAngle);
  const maximum = grip / velocity;
  return clamp(requested, -maximum, maximum);
}

/**
 * Pick a safe defensive line when a faster rival is closing from behind.
 * The defender moves away from the attacker's lane while respecting track limits.
 */
export function chooseDefensiveLane(currentLane, attackerLane, trackWidth) {
  const limit = Math.max(1.5, Number(trackWidth || 0) * 0.5 - 2.0);
  const side = currentLane >= attackerLane ? 1 : -1;
  const desired = attackerLane + side * 3.4;
  return clamp(desired, -limit, limit);
}

/**
 * Classify nearby player pressure around an AI car. Positive gap means the
 * player is ahead; negative gap means the player is closing from behind.
 */
export function assessPlayerPressure(car, player, trackLength) {
  if (!car || !player || car === player || player.destroyed || player.completed) {
    return { gap: Infinity, lateral: Infinity, closingSpeed: 0, sideBySide: false, attackingFromBehind: false };
  }
  let gap = player.progress - car.progress;
  if (gap > trackLength * 0.5) gap -= trackLength;
  if (gap < -trackLength * 0.5) gap += trackLength;
  const lateral = Math.abs(player.lane - car.lane);
  const closingSpeed = gap < 0 ? player.speed - car.speed : car.speed - player.speed;
  return {
    gap, lateral, closingSpeed,
    sideBySide: Math.abs(gap) < 4.5 && lateral < 4.8,
    attackingFromBehind: gap < -4 && gap > -24 && player.speed > car.speed + 1.5
  };
}

/**
 * Calculate a conservative following-speed cap for an AI car approaching
 * another car in a nearby lane. The gap includes a speed-dependent buffer.
 */
export function getTrafficSpeedLimit(follower, leader, trackLength) {
  if (!follower || !leader || follower === leader || leader.destroyed || leader.completed) return Infinity;
  let gap = leader.progress - follower.progress;
  if (gap > trackLength * 0.5) gap -= trackLength;
  if (gap < -trackLength * 0.5) gap += trackLength;
  const lateral = Math.abs(leader.lane - follower.lane);
  if (gap <= 0 || gap >= 30 || lateral >= 4.1) return Infinity;
  const closingSpeed = Math.max(0, follower.speed - leader.speed);
  const safeGap = 7 + closingSpeed * 0.85;
  const remainingGap = Math.max(0, gap - safeGap);
  return Math.max(0, leader.speed + remainingGap * 1.05);
}

export const DRIVER_STYLES = Object.freeze({
  aggressive: { pace: 1.04, braking: 0.82, caution: 0.72, overtake: 1.0 },
  defensive:  { pace: 0.94, braking: 1.12, caution: 1.2,  overtake: 0.38 },
  technical:  { pace: 1.02, braking: 1.04, caution: 0.9,  overtake: 0.76 },
  balanced:   { pace: 0.98, braking: 1.0,  caution: 1.0,  overtake: 0.62 }
});

export const DEFAULT_CIRCUITS = Object.freeze([
  {
    id: "rural-ridge", name: "Rural Ridge", district: "Countryside", width: 15,
    // A fast start/finish straight leads into a right-angle entry, a flowing
    // downhill section, a tight left hairpin and a climbing final sequence.
    points: [[-112,24],[-70,24],[-24,24],[22,24],[49,13],[58,-18],[48,-48],[22,-69],[-12,-74],[-42,-60],[-54,-34],[-78,-22],[-105,-2]],
    elevation: [0,0,0,1,1,0,-2,-3,-1,2,5,4,1]
  },
  {
    id: "rural-valley", name: "Rural Valley Run", district: "Countryside", width: 16,
    // Long valley straight, fast sweepers, linked S-bends and a tight uphill
    // hairpin make this route substantially less uniform than an oval.
    points: [[-138,18],[-96,18],[-52,18],[-10,18],[26,8],[50,-14],[70,-42],[54,-66],[28,-73],[4,-56],[-18,-34],[-46,-30],[-70,-48],[-92,-72],[-120,-58],[-138,-22]],
    elevation: [1,1,1,0,-1,-2,-3,-1,2,4,6,8,9,7,4,2]
  },
  {
    id: "city-riverfront", name: "City Riverfront", district: "Downtown", width: 15,
    // Broad boulevard, tight waterfront turn, short technical section and
    // another long straight through the city blocks.
    points: [[-128,-48],[-82,-48],[-36,-48],[10,-48],[48,-40],[72,-18],[78,12],[60,36],[34,48],[12,34],[-2,10],[-28,2],[-58,8],[-88,28],[-116,12],[-128,-18]],
    elevation: [0,0,0,0,0,0,1,1,1,0,0,0,0,0,0,0]
  },
  {
    id: "elevated-ring", name: "Elevated Ring", district: "Urban", width: 19,
    // High-speed elevated straight into a long radius corner, descending
    // esses, a hairpin and a climbing exit ramp.
    points: [[-158,34],[-108,34],[-58,34],[-8,34],[42,34],[82,20],[108,-10],[112,-48],[88,-78],[54,-82],[28,-58],[4,-32],[-24,-30],[-52,-54],[-82,-78],[-118,-62],[-150,-24]],
    elevation: [3,4,5,6,7,8,7,5,3,2,4,7,10,12,13,10,6]
  },
  {
    id: "downtown-loop", name: "Downtown Loop", district: "Modern City", width: 14,
    // City grid character: a long avenue, ninety-degree style corners,
    // a short chicane and a second acceleration zone.
    points: [[-112,-42],[-70,-42],[-28,-42],[14,-42],[48,-42],[70,-22],[72,8],[52,30],[28,36],[12,18],[-4,-2],[-30,2],[-54,24],[-82,34],[-106,12],[-112,-14]],
    elevation: [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]
  },
  {
    id: "lakeside-run", name: "Lakeside Run", district: "Lakeside", width: 16,
    points: [[-132,22],[-88,22],[-44,22],[0,22],[36,10],[58,-12],[72,-42],[54,-68],[24,-78],[-4,-62],[-24,-38],[-52,-34],[-78,-48],[-104,-34],[-128,-8]],
    elevation: [1,1,1,1,2,3,4,5,6,7,6,4,3,2,1]
  },
  {
    id: "urban-expressway", name: "Urban Expressway", district: "Urban", width: 18,
    // Expressway run with two long straights, fast sweepers and a tight
    // interchange chicane rather than one continuous rounded loop.
    points: [[-154,-36],[-106,-36],[-58,-36],[-10,-36],[36,-36],[76,-24],[104,0],[112,32],[92,60],[62,68],[38,48],[18,24],[-10,22],[-38,42],[-70,62],[-106,52],[-140,22]],
    elevation: [0,0,0,0,1,2,3,4,5,6,7,8,7,5,3,1,0]
  }
]);

/** Build a smooth, sampled closed loop from authored control points. */
export function buildCircuit(definition, samplesPerEdge = 12) {
  if (!definition?.points || definition.points.length < 4) {
    throw new Error("A circuit needs at least four control points.");
  }
  const controls = definition.points.map(([x, z], i) => ({
    x, z, y: definition.elevation?.[i] ?? 0
  }));
  const samples = [];
  const count = controls.length;
  for (let i = 0; i < count; i++) {
    const p0 = controls[(i - 1 + count) % count];
    const p1 = controls[i];
    const p2 = controls[(i + 1) % count];
    const p3 = controls[(i + 2) % count];
    for (let step = 0; step < samplesPerEdge; step++) {
      const t = step / samplesPerEdge;
      const t2 = t * t, t3 = t2 * t;
      const catmull = (a, b, c, d) => 0.5 * (
        2 * b + (-a + c) * t + (2*a - 5*b + 4*c - d) * t2 +
        (-a + 3*b - 3*c + d) * t3
      );
      samples.push({
        x: catmull(p0.x, p1.x, p2.x, p3.x),
        z: catmull(p0.z, p1.z, p2.z, p3.z),
        y: catmull(p0.y, p1.y, p2.y, p3.y)
      });
    }
  }
  // Limit abrupt elevation changes before building the rendered road and
  // before the vehicle follows the sampled centreline. The old Catmull-Rom
  // height curve could create sharp crests/valleys that looked like jumps.
  const maxGrade = 0.055;
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 0; i < samples.length; i++) {
      const next = (i + 1) % samples.length;
      const horizontal = Math.max(0.001, distance2(samples[i], samples[next]));
      const maxRise = horizontal * maxGrade;
      samples[next].y = clamp(samples[next].y, samples[i].y - maxRise, samples[i].y + maxRise);
    }
    for (let i = samples.length - 1; i >= 0; i--) {
      const next = (i + 1) % samples.length;
      const horizontal = Math.max(0.001, distance2(samples[i], samples[next]));
      const maxRise = horizontal * maxGrade;
      samples[i].y = clamp(samples[i].y, samples[next].y - maxRise, samples[next].y + maxRise);
    }
  }

  let length = 0;
  for (let i = 0; i < samples.length; i++) {
    const next = samples[(i + 1) % samples.length];
    samples[i].s = length;
    samples[i].segmentLength = distance2(samples[i], next);
    length += samples[i].segmentLength;
  }
  return Object.freeze({
    ...definition,
    samples: Object.freeze(samples.map(Object.freeze)),
    length,
    sampleCount: samples.length
  });
}

export function sampleCircuit(track, progress) {
  const s = wrap(progress, track.length);
  let lo = 0, hi = track.samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (track.samples[mid].s <= s) lo = mid;
    else hi = mid - 1;
  }
  const a = track.samples[lo];
  const b = track.samples[(lo + 1) % track.samples.length];
  const t = a.segmentLength > 0 ? (s - a.s) / a.segmentLength : 0;
  const next = track.samples[(lo + 2) % track.samples.length];
  const dx = b.x - a.x, dz = b.z - a.z;
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
    tangent: Math.atan2(dx, dz),
    curvature: Math.abs(Math.atan2(
      (next.x - b.x) * dz - (next.z - b.z) * dx,
      (next.x - b.x) * dx + (next.z - b.z) * dz
    ))
  };
}

export function createRace({ track, laps = 3, playerName = "YOU", aiCount = 5, playerPerformance = null, aiDifficulty = 1, weatherGrip = 1, opponents = null, opponentMode = "quick", selectedOpponentIds = [] } = {}) {
  if (!track?.length) throw new Error("A built circuit is required.");
  if (![1, 3, 5, 10].includes(laps)) throw new Error("Race length must be 1, 3, 5 or 10 laps.");
  if (![0, 3, 5].includes(aiCount)) throw new Error("Choose a solo time trial, four-car grid or six-car grid.");
  const selectedOpponents = aiCount === 5
    ? (opponents || selectRaceOpponents(opponentMode, selectedOpponentIds))
    : AI_RACER_ROSTER.slice(0, aiCount);
  const cars = Array.from({ length: aiCount + 1 }, (_, index) => {
    // Circuit races use a six-car staggered grid; time trials start alone.
    const gridSlot = aiCount === 0 ? 0 : aiCount === 3 ? (index === 0 ? 3 : index - 1) : index === 0 ? 5 : index - 1;
    const gridRow = Math.floor(gridSlot / 2);
    const gridSide = gridSlot % 2 === 0 ? -1 : 1;
    const lane = gridSide * Math.min(3.15, track.width * 0.23);
    const gridProgress = -(gridRow * 7.5 + 4.5);
    const opponent = index === 0 ? null : selectedOpponents[index - 1];
    const style = index === 0 ? "player" : opponent.style;
    const pose = sampleCircuit(track, gridProgress);
    return {
      id: index === 0 ? "player" : `ai-${index}`,
      opponentId: index === 0 ? null : opponent.id,
      name: index === 0 ? playerName : opponent.name,
      vehicleModel: index === 0 ? null : opponent.vehicleModel,
      vehiclePerformance: index === 0 ? null : { ...opponent.vehiclePerformance },
      isPlayer: index === 0,
      gridSlot: gridSlot + 1,
      gridRow: gridRow + 1,
      style,
      lane,
      progress: gridProgress,
      lap: 0,
      hasStartedLap: false,
      distanceTravelled: 0,
      completed: false,
      finishTime: null,
      speed: 0,
      heading: pose.tangent,
      x: pose.x + Math.cos(pose.tangent) * lane,
      z: pose.z - Math.sin(pose.tangent) * lane,
      lateralVelocity: 0,
      suspensionHeave: 0,
      suspensionPitch: 0,
      suspensionRoll: 0,
      suspensionVelocity: 0,
      handbrake: false,
      steering: 0,
      steeringAngle: 0,
      collisionCooldown: 0,
      offTrack: false,
      lastGateSide: -1,
      damage: 0,
      criticalTimer: 0,
      destroyed: false,
      lastImpactSpeed: 0,
      aiTargetLane: lane,
      aiDecisionTimer: 0,
      aiThrottle: 0,
      aiBrake: 0,
      aiLaneVelocity: 0,
      aiSteeringVelocity: 0
    };
  });
  // Store the array in actual grid order so the opening HUD and visual
  // vehicle list agree: pole position first, player in slot six.
  cars.sort((a, b) => a.gridSlot - b.gridSlot);
  return {
    track, laps, cars, opponents: selectedOpponents.map(driver => ({ id: driver.id, name: driver.name, vehicleModel: driver.vehicleModel })), playerPerformance: playerPerformance ? { ...playerPerformance } : null, aiDifficulty: clamp(aiDifficulty, .75, 1.2), weatherGrip: clamp(weatherGrip, .72, 1), phase: "grid", countdown: 3, elapsed: 0,
    raceTime: 0, results: null, events: []
  };
}

function destroyRaceVehicle(race, car, reason = "impact") {
  if (car.destroyed) return;
  car.destroyed = true;
  car.speed = 0;
  car.lateralVelocity = 0;
  car.criticalTimer = 0;
  race.phase = "destroyed";
  race.events.push({ type: "vehicle-destroyed", carId: car.id, reason, time: race.raceTime });
  race.results = race.cars.map((entry, index) => ({
    position: index + 1, carId: entry.id, name: entry.name,
    finishTime: entry.finishTime
  }));
}

// Damage is based on closing speed and the thing struck, rather than raw
// vehicle speed. Solid track structures transfer more energy than a glancing
// car-to-car contact.
export function applyRaceImpact(race, car, impactSpeed, severity = 1, kind = "vehicle") {
  if (!car?.isPlayer || car.destroyed || !Number.isFinite(impactSpeed)) return 0;
  const closingSpeed = Math.max(0, impactSpeed);
  if (closingSpeed < 5) return car.damage || 0;
  const energy = closingSpeed * Math.max(.1, severity);
  const points = Math.max(0, (energy - 4) * 1.05);
  car.damage = clamp((car.damage || 0) + points, 0, 100);
  car.lastImpactSpeed = closingSpeed;
  race.events.push({
    type: "vehicle-damage", carId: car.id, damage: car.damage,
    impactSpeed: closingSpeed, kind, time: race.raceTime
  });

  const immediateSolidImpact = kind !== "vehicle" && closingSpeed >= 60 && severity >= 1.15;
  const immediateCatastrophicDamage = car.damage >= 100;
  if (immediateSolidImpact || immediateCatastrophicDamage) {
    destroyRaceVehicle(race, car, "catastrophic-impact");
  } else if (car.damage >= 65 && !(car.criticalTimer > 0)) {
    car.criticalTimer = 5.5;
    race.events.push({ type: "vehicle-critical", carId: car.id, time: race.raceTime });
  }
  return car.damage;
}

// Oriented-rectangle contact keeps full vehicle bodies from clipping through
// one another during side-by-side racing. The separating axis test checks both
// cars' forward and lateral axes, then resolves only along the shallowest overlap.
export function resolveVehicleCollision(a, b) {
  const forwardA = { x: Math.sin(a.heading), z: Math.cos(a.heading) };
  const rightA = { x: Math.cos(a.heading), z: -Math.sin(a.heading) };
  const forwardB = { x: Math.sin(b.heading), z: Math.cos(b.heading) };
  const rightB = { x: Math.cos(b.heading), z: -Math.sin(b.heading) };
  const axes = [forwardA, rightA, forwardB, rightB];
  const dx = b.x - a.x, dz = b.z - a.z;
  let minimumOverlap = Infinity, normal = null;
  const halfLengthA = a.halfLength || 2.2, halfWidthA = a.halfWidth || .98;
  const halfLengthB = b.halfLength || 2.2, halfWidthB = b.halfWidth || .98;
  for (const axis of axes) {
    const radiusA = halfLengthA * Math.abs(forwardA.x * axis.x + forwardA.z * axis.z) +
      halfWidthA * Math.abs(rightA.x * axis.x + rightA.z * axis.z);
    const radiusB = halfLengthB * Math.abs(forwardB.x * axis.x + forwardB.z * axis.z) +
      halfWidthB * Math.abs(rightB.x * axis.x + rightB.z * axis.z);
    const overlap = radiusA + radiusB - Math.abs(dx * axis.x + dz * axis.z);
    if (overlap <= 0) return null;
    if (overlap < minimumOverlap) {
      minimumOverlap = overlap;
      const sign = dx * axis.x + dz * axis.z >= 0 ? 1 : -1;
      normal = { x: axis.x * sign, z: axis.z * sign };
    }
  }
  if (!normal || !Number.isFinite(minimumOverlap)) return null;
  const correction = Math.max(0, minimumOverlap - .012) * .5;
  a.x -= normal.x * correction; a.z -= normal.z * correction;
  b.x += normal.x * correction; b.z += normal.z * correction;
  let avx = Math.sin(a.heading) * a.speed, avz = Math.cos(a.heading) * a.speed;
  let bvx = Math.sin(b.heading) * b.speed, bvz = Math.cos(b.heading) * b.speed;
  const relativeNormal = (bvx - avx) * normal.x + (bvz - avz) * normal.z;
  const restitution = .12;
  const impulse = relativeNormal < 0 ? -(1 + restitution) * relativeNormal * .5 : 0;
  avx -= impulse * normal.x; avz -= impulse * normal.z;
  bvx += impulse * normal.x; bvz += impulse * normal.z;
  a.speed = Math.hypot(avx, avz); b.speed = Math.hypot(bvx, bvz);
  if (a.speed > .05) a.heading = Math.atan2(avx, avz);
  if (b.speed > .05) b.heading = Math.atan2(bvx, bvz);
  // Small contact damping prevents repeated jitter while preserving momentum.
  a.lateralVelocity = (a.lateralVelocity || 0) * .94;
  b.lateralVelocity = (b.lateralVelocity || 0) * .94;
  return { impact: Math.max(0, -relativeNormal), overlap: minimumOverlap, normal };
}

function projectProgress(track, car) {
  // Search a local window around the previous progress to avoid jumping to a
  // nearby parallel section of a hairpin or crossing.
  const expected = wrap(car.progress, track.length);
  const center = Math.floor(expected / track.length * track.samples.length);
  let best = null;
  const radius = 42;
  for (let offset = -radius; offset <= radius; offset++) {
    const index = wrap(center + offset, track.samples.length);
    const p = track.samples[index];
    const d = (car.x - p.x) ** 2 + (car.z - p.z) ** 2;
    if (!best || d < best.distance) best = { index, distance: d, point: p };
  }
  // If the vehicle has wandered well beyond the local search window,
  // recover its projection against the whole circuit. Without this fallback
  // the car can remain attached to an unrelated nearby segment and escape
  // the physical guardrails, leaving the visible track behind.
  if (best.distance > 16 * 16) {
    for (let index = 0; index < track.samples.length; index++) {
      const candidate = track.samples[index];
      const distance = (car.x - candidate.x) ** 2 + (car.z - candidate.z) ** 2;
      if (distance < best.distance) best = { index, distance, point: candidate };
    }
  }
  const p = best.point;
  const next = track.samples[(best.index + 1) % track.samples.length];
  const dx = next.x - p.x, dz = next.z - p.z;
  const seg2 = dx*dx + dz*dz || 1;
  const t = clamp(((car.x-p.x)*dx + (car.z-p.z)*dz) / seg2, 0, 1);
  return wrap(p.s + t * p.segmentLength, track.length);
}

function updateCar(car, race, dt, playerInput) {
  const track = race.track;
  const style = DRIVER_STYLES[car.style] || DRIVER_STYLES.balanced;
  const lookAhead = 11 + car.speed * 0.28;
  const target = sampleCircuit(track, car.progress + lookAhead);
  const desiredHeading = target.tangent + (car.lane / track.width) * 0.16;
  const headingError = Math.atan2(
    Math.sin(desiredHeading - car.heading),
    Math.cos(desiredHeading - car.heading)
  );

  let throttle = 0, brake = 0, steeringCommand = 0;
  if (car.isPlayer) {
    throttle = clamp(playerInput?.throttle ?? 0, 0, 1);
    brake = clamp(playerInput?.brake ?? 0, 0, 1);
    steeringCommand = clamp(playerInput?.steer ?? 0, -1, 1);
  } else {
    // AI looks through several upcoming track samples instead of reacting only
    // to the bend immediately in front of its bumper.
    const lookDistances = [lookAhead, lookAhead + 12, lookAhead + 25, lookAhead + 40];
    let upcomingBend = 0;
    let previousTangent = car.heading;
    for (const distance of lookDistances) {
      const point = sampleCircuit(track, car.progress + distance);
      const angle = Math.atan2(
        Math.sin(point.tangent - previousTangent),
        Math.cos(point.tangent - previousTangent)
      );
      upcomingBend = Math.max(upcomingBend, Math.abs(angle));
      previousTangent = point.tangent;
    }
    const curveDemand = clamp(Math.max(Math.abs(headingError), upcomingBend * 0.72), 0, 1.25);
    let targetSpeed = clamp(55 - curveDemand * 34, 17, 55) *
      style.pace * style.caution * (race.aiDifficulty ?? 1);
    const player = race.cars.find(other => other.isPlayer && !other.destroyed && !other.completed);
    const playerPressure = assessPlayerPressure(car, player, track.length);
    // A defensive driver resists a clean pass by holding pace, while every
    // profile avoids abrupt steering when the player is alongside.
    if (playerPressure.attackingFromBehind && style.overtake < 0.5) {
      targetSpeed = Math.min(55, targetSpeed + Math.min(3.5, playerPressure.closingSpeed * 0.16));
    }
    // Maintain a safe following gap when a rival occupies the same lane.
    // The cap scales with closing speed so the AI lifts early instead of
    // repeatedly braking at the bumper of a slower car.
    let trafficSpeedLimit = Infinity;
    for (const other of race.cars) {
      if (other === car || other.completed || other.destroyed) continue;
      let gap = other.progress - car.progress;
      if (gap > track.length * 0.5) gap -= track.length;
      if (gap < -track.length * 0.5) gap += track.length;
      const followingLimit = getTrafficSpeedLimit(car, other, track.length);
      trafficSpeedLimit = Math.min(trafficSpeedLimit, followingLimit);
    }
    const controlledTargetSpeed = Math.min(targetSpeed, trafficSpeedLimit);
    const speedError = controlledTargetSpeed - car.speed;
    const desiredThrottle = clamp(speedError * 0.22, 0, 1);
    const desiredBrake = clamp(-speedError * 0.12, 0, 0.88) * style.braking;
    car.aiThrottle = lerp(car.aiThrottle || 0, desiredThrottle, clamp(dt * 3.5, 0, 1));
    car.aiBrake = lerp(car.aiBrake || 0, desiredBrake, clamp(dt * 4.5, 0, 1));
    throttle = car.aiThrottle;
    brake = car.aiBrake;

    // Re-evaluate passing choices at a modest cadence. A lane is rejected
    // when another car is close alongside, ahead or behind in that corridor.
    car.aiDecisionTimer = Math.max(0, (car.aiDecisionTimer || 0) - dt);
    if (car.aiDecisionTimer <= 0) {
      car.aiDecisionTimer = 0.45 + (car.id.charCodeAt(car.id.length - 1) % 4) * 0.12;
      const preferredSign = car.id.charCodeAt(car.id.length - 1) % 2 ? 1 : -1;
      const blockers = race.cars.filter(other => other !== car && !other.completed && !other.destroyed).map(other => {
        let gap = other.progress - car.progress;
        if (gap > track.length * 0.5) gap -= track.length;
        if (gap < -track.length * 0.5) gap += track.length;
        return { other, gap };
      }).filter(item => item.gap > 0.5 && item.gap < 32 &&
        Math.abs(item.other.lane - car.lane) < 3.2);
      const shouldPass = blockers.length > 0 && style.overtake >= 0.55;
      const baseLane = preferredSign * Math.min(2.0, track.width * 0.16);
      const candidates = shouldPass
        ? [preferredSign * 3.35, -preferredSign * 3.35, baseLane, 0]
        : [baseLane, 0, -baseLane];
      const laneLimit = Math.max(1.5, track.width * 0.5 - 2.0);
      let bestLane = clamp(baseLane, -laneLimit, laneLimit);
      let bestCost = Infinity;
      for (const candidate of candidates) {
        const lane = clamp(candidate, -laneLimit, laneLimit);
        // Keep the current line unless a new lane is materially safer.
        let cost = Math.abs(lane - baseLane) * 0.34 +
          Math.abs(lane - car.lane) * 0.16;
        if (shouldPass && lane * preferredSign < 0) cost += 0.8;
        for (const other of race.cars) {
          if (other === car || other.completed || other.destroyed) continue;
          let gap = other.progress - car.progress;
          if (gap > track.length * 0.5) gap -= track.length;
          if (gap < -track.length * 0.5) gap += track.length;
          const longitudinal = Math.abs(gap);
          const lateral = Math.abs(other.lane - lane);
          if (longitudinal < 26 && lateral < 4.2) {
            const proximity = (26 - longitudinal) * (4.2 - lateral);
            const closing = gap > 0 ? Math.max(0, car.speed - other.speed) : Math.max(0, other.speed - car.speed);
            // Strongly reject a line that would bring the car door-to-door
            // with another vehicle, especially at high closing speed.
            cost += proximity * (0.24 + Math.min(0.28, closing * 0.018));
            if (longitudinal < 7.5 && lateral < 2.5) cost += 18;
          }
        }
        if (cost < bestCost) { bestCost = cost; bestLane = lane; }
      }
      // Defensive drivers protect their current position when a faster rival
      // closes from behind. They move toward the safe side of the track rather
      // than swerving across the attacker's path.
      if (style.overtake < 0.5) {
        const challenger = race.cars
          .filter(other => other !== car && !other.completed && !other.destroyed)
          .map(other => {
            let gap = other.progress - car.progress;
            if (gap > track.length * 0.5) gap -= track.length;
            if (gap < -track.length * 0.5) gap += track.length;
            return { other, gap };
          })
          .filter(item => item.gap < -2 && item.gap > -18 &&
            item.other.speed > car.speed + 2)
          .sort((a, b) => b.gap - a.gap)[0];
        if (challenger) {
          const defendLane = chooseDefensiveLane(car.lane, challenger.other.lane, track.width);
          const defendCost = Math.abs(defendLane - car.lane) * 0.16;
          if (defendCost < 2.4) bestLane = defendLane;
        }
      }
      // When the player is door-to-door, hold the current line instead of
      // making a sudden lane change into them. The car can reassess next tick.
      const player = race.cars.find(other => other.isPlayer && !other.destroyed && !other.completed);
      const pressure = assessPlayerPressure(car, player, track.length);
      if (pressure.sideBySide) bestLane = car.lane;
      car.aiTargetLane = bestLane;
    }
    // Move between racing lines with inertial steering rather than translating
    // the car sideways at a fixed rate. The damped controller accelerates into
    // a lane change, eases off near the target and settles without a snap.
    const laneLimit = Math.max(1.5, track.width * 0.5 - 1.9);
    const laneTarget = clamp(car.aiTargetLane ?? 0, -laneLimit, laneLimit);
    const laneError = laneTarget - car.lane;
    const laneAcceleration = clamp(laneError * 3.0 - (car.aiLaneVelocity || 0) * 3.8, -7.2, 7.2);
    car.aiLaneVelocity = clamp((car.aiLaneVelocity || 0) + laneAcceleration * dt, -2.4, 2.4);
    const settle = Math.abs(laneError) < 0.045 && Math.abs(car.aiLaneVelocity) < 0.1;
    const desiredLaneStep = settle ? laneError : car.aiLaneVelocity * dt;
    // Bound each frame's lateral displacement independently of AI steering.
    // This prevents boundary corrections and target changes snapping a rival.
    const maxLaneStep = Math.min(0.12, Math.max(0.001, Math.max(0, dt) * 2.4));
    const laneStep = clamp(desiredLaneStep, -maxLaneStep, maxLaneStep);
    car.lane = clamp(car.lane + laneStep, -laneLimit, laneLimit);
    if (settle && Math.abs(laneError) <= maxLaneStep) car.aiLaneVelocity = 0;
  }

  // Speed-sensitive steering: the same stick movement produces less wheel
  // angle at high speed, while the bicycle model converts wheel angle to yaw.
  const correction = clamp(headingError * 1.05, -0.36, 0.36);
  const playerTune = car.isPlayer ? (race.playerPerformance || {}) : (car.vehiclePerformance || {});
  const steeringAuthority = lerp(0.46, 0.22, clamp(car.speed / 55, 0, 1)) * clamp(playerTune.handling ?? 1, .65, 1.55);
  car.handbrake = Boolean(car.isPlayer && playerInput?.handbrake);
  const desiredSteering = clamp(
    correction + steeringCommand * steeringAuthority,
    -steeringAuthority - 0.12,
    steeringAuthority + 0.12
  );
  if (car.isPlayer) {
    car.steering = desiredSteering;
  } else {
    // AI steering has finite response and a little damping, like a driver
    // turning the wheel rather than instantly snapping the front tyres.
    const steeringError = desiredSteering - car.steering;
    const steeringAcceleration = clamp(
      steeringError * 13 - (car.aiSteeringVelocity || 0) * 5.5, -3.8, 3.8
    );
    car.aiSteeringVelocity = clamp(
      (car.aiSteeringVelocity || 0) + steeringAcceleration * dt, -1.7, 1.7
    );
    car.steering = clamp(
      car.steering + car.aiSteeringVelocity * dt,
      -steeringAuthority - 0.12,
      steeringAuthority + 0.12
    );
    if (Math.abs(steeringError) < 0.008 && Math.abs(car.aiSteeringVelocity) < 0.025) {
      car.steering = desiredSteering;
      car.aiSteeringVelocity = 0;
    }
  }
  car.steeringAngle = car.steering;

  const maxSpeed = 62 * clamp(playerTune.maxSpeed ?? 1, .7, 1.65); // m/s, approximately 223 km/h
  const aerodynamicDrag = 0.0027 * car.speed * car.speed;
  const rollingDrag = car.speed > 0 ? 0.16 + car.speed * 0.035 : 0;
  // Aerodynamic load increases tyre normal force as speed rises. The
  // effect is deliberately modest so high-speed grip improves without
  // making the car feel magnetised to the track.
  const aerodynamicLoad = Math.min(3.8, car.speed * car.speed * 0.00105);
  const surfaceGrip = (car.offTrack ? 5.2 : 9.4 + aerodynamicLoad) * (race.weatherGrip ?? 1);
  const handbrakeGrip = car.handbrake ? 0.58 : 1;
  const availableGrip = surfaceGrip * handbrakeGrip * clamp(playerTune.grip ?? 1, .65, 1.6);

  const wheelbase = 2.72;
  // Estimate the lateral share of the tyre friction circle before applying
  // engine/brake force. A car already cornering hard has less grip left to
  // accelerate or stop in a straight line.
  const requestedYaw = car.speed > .5
    ? (car.speed / wheelbase) * Math.tan(car.steeringAngle)
    : 0;
  const lateralUtilisation = clamp(
    Math.abs(requestedYaw * car.speed) / Math.max(.1, availableGrip), 0, 1
  );
  const longitudinalGripBudget = Math.sqrt(Math.max(0, 1-lateralUtilisation*lateralUtilisation));
  const tractionDemand = Math.min(1, Math.abs(car.lateralVelocity || 0) / 8);
  const driveAcceleration = throttle * (1 - brake) * 13.2 * clamp(playerTune.acceleration ?? 1, .65, 1.7) *
    longitudinalGripBudget * (1 - tractionDemand * 0.24);
  // Brake force is progressively limited by the remaining tyre grip, rather
  // than allowing extreme deceleration while the car is already cornering.
  const brakingDemand = brake * (10.5 + Math.min(2.5, car.speed * 0.035)) * clamp(playerTune.braking ?? 1, .65, 1.8) +
    (car.handbrake ? 3.2 : 0);
  const brakingAcceleration = Math.min(brakingDemand, availableGrip * 1.18);
  const acceleration = driveAcceleration - brakingAcceleration -
    aerodynamicDrag - rollingDrag;
  car.speed = clamp(car.speed + acceleration * dt, 0, maxSpeed);

  // Shared bicycle-model tyre limit: steering cannot demand more lateral
  // acceleration than the available road/tyre grip can provide.
  const yawRate = gripLimitedYawRate(
    car.speed, car.steeringAngle, wheelbase, availableGrip
  );
  car.heading += yawRate * dt;

  // Lateral tyre response builds slip progressively, then damps it as the
  // tyres regain grip. A handbrake adds a controlled rear-axle slide.
  const lateralTarget = yawRate * car.speed *
    (car.handbrake ? 0.24 : 0.105);
  // Lateral slip decays faster when the tyres have grip available, but builds
  // more readily under a handbrake or on the low-grip runoff.
  const lateralResponse = car.offTrack ? 2.0 : (car.handbrake ? 2.4 : 5.8);
  car.lateralVelocity = lerp(
    car.lateralVelocity || 0,
    lateralTarget,
    clamp(lateralResponse * dt, 0, 1)
  );
  // Approximate sprung-mass response: road curvature, braking and lateral load
  // feed a damped spring. This is a visual chassis response, not tyre/suspension
  // engineering-grade simulation.
  const lateralLoad=clamp(yawRate*car.speed/9.81,-1.35,1.35);
  const longitudinalLoad=clamp((brakingAcceleration-driveAcceleration)/27,-1,1);
  const targetRoll=-lateralLoad*.062;
  const targetPitch=longitudinalLoad*.052;
  const targetHeave=clamp(Math.abs(lateralLoad)*.021+Math.abs(longitudinalLoad)*.015,0,.045);
  const spring=1-Math.exp(-dt*7.8), damping=1-Math.exp(-dt*4.8);
  car.suspensionRoll=lerp(car.suspensionRoll||0,targetRoll,spring);
  car.suspensionPitch=lerp(car.suspensionPitch||0,targetPitch,spring);
  car.suspensionHeave=lerp(car.suspensionHeave||0,targetHeave,damping);
  const forwardX = Math.sin(car.heading), forwardZ = Math.cos(car.heading);
  const rightX = Math.cos(car.heading), rightZ = -Math.sin(car.heading);
  car.x += (forwardX * car.speed + rightX * car.lateralVelocity) * dt;
  car.z += (forwardZ * car.speed + rightZ * car.lateralVelocity) * dt;

  // Building footprints are solid world-space obstacles. Resolve the car
  // against an expanded AABB so its body cannot clip through tower meshes.
  for(const obstacle of track.buildingColliders||[]){
    const dx=car.x-obstacle.x,dz=car.z-obstacle.z;
    if(Math.abs(dx)<obstacle.halfX&&Math.abs(dz)<obstacle.halfZ){
      const pushX=obstacle.halfX-Math.abs(dx),pushZ=obstacle.halfZ-Math.abs(dz);
      const impactSpeed = Math.abs(car.speed);
      if(pushX<pushZ){car.x=obstacle.x+Math.sign(dx||1)*obstacle.halfX;car.speed*=.42;car.lateralVelocity*=.25;}
      else{car.z=obstacle.z+Math.sign(dz||1)*obstacle.halfZ;car.speed*=.42;car.lateralVelocity*=.25;}
      if(car.collisionCooldown<=0){
        race.events.push({type:"building-collision",carId:car.id,impact:impactSpeed,time:race.raceTime});
        applyRaceImpact(race,car,impactSpeed,1.3,"building");
        car.collisionCooldown=.55;
        if(car.destroyed)return;
      }
    }
  }
  car.progress = projectProgress(track, car);
  const center = sampleCircuit(track, car.progress);
  const barrierRightX = Math.cos(center.tangent), barrierRightZ = -Math.sin(center.tangent);
  const offsetX = car.x - center.x, offsetZ = car.z - center.z;
  const signedLateral = offsetX * barrierRightX + offsetZ * barrierRightZ;
  const roadEdge = track.width * .5;
  // The rendered guardrail inner face is roadEdge + 2.045 m. Reserve the
  // vehicle body's half-width before that face; the old centre threshold
  // allowed the body to overlap the rail and ride up its sloped mesh joins.
  const vehicleHalfWidth = 1.05;
  const railInnerFace = roadEdge + 2.045;
  const barrierContact = railInnerFace - vehicleHalfWidth - 0.12;
  car.offTrack = Math.abs(signedLateral) > roadEdge + .45;

  // Stop the vehicle body before the visible rail instead of letting it
  // climb onto the rail geometry.
  if (Math.abs(signedLateral) > barrierContact) {
    const side = Math.sign(signedLateral) || 1;
    const excess = Math.abs(signedLateral) - barrierContact;
    car.x -= barrierRightX * side * excess;
    car.z -= barrierRightZ * side * excess;
    const headingError = Math.atan2(
      Math.sin(car.heading - center.tangent),
      Math.cos(car.heading - center.tangent)
    );
    const impactSpeed = Math.max(
      Math.abs(car.lateralVelocity || 0),
      car.speed * Math.abs(Math.sin(headingError))
    );
    car.speed *= impactSpeed > 5 ? .68 : .88;
    car.lateralVelocity *= -.2;
    car.heading = center.tangent + clamp(headingError * .48, -.28, .28);
    if (car.collisionCooldown <= 0) {
      race.events.push({type:"guardrail-collision",carId:car.id,impact:impactSpeed,time:race.raceTime});
      applyRaceImpact(race,car,impactSpeed,1.05,"guardrail");
      car.collisionCooldown = .42;
      if (race.phase === "destroyed") return;
    }
  }
  if (car.offTrack) {
    car.speed = Math.min(car.speed, 12);
    car.lateralVelocity *= Math.max(0, 1 - dt * 3.5);
  }
}

export function stepRace(race, dt, playerInput = {}) {
  const delta = clamp(Number(dt) || 0, 0, 0.05);
  if (race.phase === "finished" || race.phase === "destroyed" || delta === 0) return race;
  race.elapsed += delta;
  if (race.phase === "grid") {
    race.countdown -= delta;
    if (race.countdown <= 0) {
      race.phase = "racing";
      race.countdown = 0;
      race.events.push({ type: "go", time: race.elapsed });
    }
    return race;
  }
  race.raceTime += delta;
  for (const car of race.cars) {
    car.collisionCooldown = Math.max(0, car.collisionCooldown - delta);
    if (car.isPlayer && car.criticalTimer > 0 && !car.destroyed) {
      car.criticalTimer = Math.max(0, car.criticalTimer - delta);
      if (car.criticalTimer === 0) {
        destroyRaceVehicle(race, car, "engine-fire");
        return race;
      }
    }
  }
  for (const car of race.cars) {
    if (car.completed) continue;
    const previous = wrap(car.progress, race.track.length);
    updateCar(car, race, delta, car.isPlayer ? playerInput : null);
    if (race.phase === "destroyed") return race;
    let progressDelta = car.progress - previous;
    if (progressDelta < -race.track.length / 2) progressDelta += race.track.length;
    if (progressDelta > race.track.length / 2) progressDelta -= race.track.length;
    car.distanceTravelled += Math.max(0, progressDelta);
    // The first start/finish crossing starts lap one; subsequent crossings
    // complete laps. This avoids counting the grid roll-up as a completed lap.
    if (previous > race.track.length * 0.82 && car.progress < race.track.length * 0.18) {
      if (!car.hasStartedLap) {
        car.hasStartedLap = true;
        car.lap = 1;
        race.events.push({ type: "lap-start", carId: car.id, lap: car.lap, time: race.raceTime });
      } else {
        car.lap += 1;
        race.events.push({ type: "lap", carId: car.id, lap: car.lap, time: race.raceTime });
        if (car.lap > race.laps) {
          car.completed = true;
          car.finishTime = race.raceTime;
          car.speed = 0;
        }
      }
    }
  }
  // Oriented vehicle-body contacts resolve front, rear and side impacts.
  // This is more faithful than circular point contacts and prevents cars from
  // visually interpenetrating when they run door-to-door through corners.
  for (let i=0;i<race.cars.length;i++) {
    const a=race.cars[i];
    if(a.completed)continue;
    for(let j=i+1;j<race.cars.length;j++){
      const b=race.cars[j];
      if(b.completed)continue;
      const contact=resolveVehicleCollision(a,b);
      if(!contact)continue;
      if(a.collisionCooldown<=0&&b.collisionCooldown<=0){
        race.events.push({type:"collision",carIds:[a.id,b.id],impact:contact.impact,time:race.raceTime});
        applyRaceImpact(race,a,contact.impact,.82,"vehicle");
        applyRaceImpact(race,b,contact.impact,.82,"vehicle");
        a.collisionCooldown=b.collisionCooldown=.65;
        if(race.phase==="destroyed")return race;
      }
    }
  }
  if(race.events.length>80)race.events.splice(0,race.events.length-80);
  race.cars.forEach(car=>{car.progress=projectProgress(race.track,car)});
  race.cars.sort((a,b) => {
    if (a.completed && b.completed) return a.finishTime - b.finishTime;
    if (a.completed) return -1;
    if (b.completed) return 1;
    return b.distanceTravelled - a.distanceTravelled;
  });
  if (race.cars.every(car => car.completed)) {
    race.phase = "finished";
    race.results = race.cars.map((car,index) => ({
      position: index + 1, carId: car.id, name: car.name,
      finishTime: car.finishTime
    }));
  }
  return race;
}

export function getRaceSnapshot(race) {
  return {
    phase: race.phase,
    countdown: Math.max(0, Math.ceil(race.countdown)),
    elapsed: race.raceTime,
    lapLimit: race.laps,
    track: { id: race.track.id, name: race.track.name, district: race.track.district },
    standings: race.cars.map((car,index) => ({
      position: index+1, id: car.id, name: car.name, lap: Math.min(car.lap || 1,race.laps),
      speedKph: Math.round(car.speed*3.6), completed: car.completed,
      finishTime: car.finishTime
    })),
    results: race.results
  };
}
