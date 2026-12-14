export const RACE_ENVIRONMENTS = Object.freeze([
  Object.freeze({ id: "rural", label: "RURAL", trackIds: Object.freeze(["rural-ridge", "rural-valley"]), description: "Countryside roads, hills and tight bends." }),
  Object.freeze({ id: "city", label: "CITY", trackIds: Object.freeze(["downtown-loop", "city-riverfront"]), description: "Downtown streets, blocks and sweeping turns." }),
  Object.freeze({ id: "urban", label: "URBAN", trackIds: Object.freeze(["urban-expressway", "elevated-ring"]), description: "Wide urban roads, elevated sections and fast corners." })
]);


export const RACE_WEATHER = Object.freeze([
  Object.freeze({ id: "clear", label: "CLEAR", grip: 1 }),
  Object.freeze({ id: "rain", label: "RAIN", grip: 0.78 }),
  Object.freeze({ id: "fog", label: "FOG", grip: 0.94 }),
  Object.freeze({ id: "storm", label: "STORM", grip: 0.72 })
]);

export const RACE_TIMES = Object.freeze([
  Object.freeze({ id: "morning", label: "MORNING", daylight: 0.72 }),
  Object.freeze({ id: "noon", label: "NOON", daylight: 1 }),
  Object.freeze({ id: "evening", label: "EVENING", daylight: 0.34 }),
  Object.freeze({ id: "night", label: "NIGHT", daylight: 0.025 })
]);

export const RACE_LENGTHS = Object.freeze([
  Object.freeze({ id: "short", label: "SHORT", laps: 1 }),
  Object.freeze({ id: "medium", label: "MEDIUM", laps: 3 }),
  Object.freeze({ id: "long", label: "LONG", laps: 5 })
]);

export const AI_RACER_ROSTER = Object.freeze([
  Object.freeze({ id: "nova", name: "NOVA", style: "aggressive", vehicleModel: "sport-coupe", vehiclePerformance: Object.freeze({ maxSpeed: 1.08, acceleration: 1.05, braking: .96, handling: .98, grip: .98 }) }),
  Object.freeze({ id: "blaze", name: "BLAZE", style: "aggressive", vehicleModel: "mid-engine-sports", vehiclePerformance: Object.freeze({ maxSpeed: 1.15, acceleration: 1.13, braking: .94, handling: 1.04, grip: 1.0 }) }),
  Object.freeze({ id: "vector", name: "VECTOR", style: "technical", vehicleModel: "sedan", vehiclePerformance: Object.freeze({ maxSpeed: .99, acceleration: .98, braking: 1.1, handling: 1.12, grip: 1.1 }) }),
  Object.freeze({ id: "ghost", name: "GHOST", style: "defensive", vehicleModel: "suv", vehiclePerformance: Object.freeze({ maxSpeed: .92, acceleration: .91, braking: 1.14, handling: .9, grip: 1.07 }) }),
  Object.freeze({ id: "ace", name: "ACE", style: "balanced", vehicleModel: "mid-engine-sports", vehiclePerformance: Object.freeze({ maxSpeed: 1.1, acceleration: 1.04, braking: 1.02, handling: 1.04, grip: 1.02 }) }),
  Object.freeze({ id: "atlas", name: "ATLAS", style: "defensive", vehicleModel: "suv", vehiclePerformance: Object.freeze({ maxSpeed: .9, acceleration: .95, braking: 1.12, handling: .92, grip: 1.08 }) }),
  Object.freeze({ id: "drift", name: "DRIFT", style: "technical", vehicleModel: "sport-coupe", vehiclePerformance: Object.freeze({ maxSpeed: 1.03, acceleration: 1.02, braking: 1.02, handling: 1.13, grip: 1.08 }) }),
  Object.freeze({ id: "rex", name: "REX", style: "aggressive", vehicleModel: "sedan", vehiclePerformance: Object.freeze({ maxSpeed: 1.02, acceleration: 1.08, braking: .97, handling: .99, grip: .97 }) })
]);

export function selectRaceOpponents(mode = "quick", selectedIds = [], random = Math.random) {
  if (mode === "quick") {
    const draw = max => Math.floor(Math.max(0, Math.min(.999999, Number(random()) || 0)) * max);
    const remaining = [...AI_RACER_ROSTER];
    const selected = [];
    // Quick races always show a varied field: include one driver from each
    // driving personality before filling the final slot at random.
    for (const style of [...new Set(AI_RACER_ROSTER.map(driver => driver.style))]) {
      const candidates = remaining.filter(driver => driver.style === style);
      if (!candidates.length) continue;
      const chosen = candidates[draw(candidates.length)];
      selected.push(chosen);
      remaining.splice(remaining.indexOf(chosen), 1);
    }
    while (selected.length < 5 && remaining.length) {
      selected.push(remaining.splice(draw(remaining.length), 1)[0]);
    }
    return selected;
  }
  if (mode !== "custom") throw new Error("Race format must be quick or custom.");
  if (!Array.isArray(selectedIds) || selectedIds.length !== 5) {
    throw new Error("Custom races require exactly five AI opponents.");
  }
  const selected = selectedIds.map(id => AI_RACER_ROSTER.find(driver => driver.id === id));
  if (selected.some(driver => !driver) || new Set(selectedIds).size !== 5) {
    throw new Error("Choose five different AI opponents.");
  }
  return selected;
}
