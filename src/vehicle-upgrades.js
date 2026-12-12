export const VEHICLE_UPGRADES = Object.freeze({
  engine: { label: "ENGINE", description: "Stronger acceleration through the rev range.", cost: 420, acceleration: 0.075, maxSpeed: 0.018 },
  turbo: { label: "TURBO", description: "More boost, acceleration and top-end speed.", cost: 560, acceleration: 0.045, maxSpeed: 0.038 },
  transmission: { label: "TRANSMISSION", description: "Quicker power delivery and higher gearing.", cost: 480, acceleration: 0.035, maxSpeed: 0.025 },
  brakes: { label: "BRAKES", description: "Shorter, stronger braking response.", cost: 360, braking: 0.11 },
  suspension: { label: "SUSPENSION", description: "Sharper cornering and more stable handling.", cost: 390, handling: 0.045, grip: 0.025 },
  tyres: { label: "TYRES", description: "More grip under acceleration and through corners.", cost: 340, grip: 0.06, handling: 0.018 }
});
export const MAX_UPGRADE_LEVEL = 5;
export function sanitizeUpgradeLevels(value = {}) {
  const clean = {};
  for (const key of Object.keys(VEHICLE_UPGRADES)) {
    const level = Number(value?.[key] ?? 0);
    clean[key] = Number.isFinite(level) ? Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(level))) : 0;
  }
  return clean;
}
export function upgradeCost(type, currentLevel) {
  const spec = VEHICLE_UPGRADES[type];
  if (!spec) return Infinity;
  const level = Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(Number(currentLevel) || 0)));
  return level >= MAX_UPGRADE_LEVEL ? Infinity : Math.round(spec.cost * (1 + level * 0.72));
}
export function calculateUpgradedStats(baseStats, levels = {}) {
  const clean = sanitizeUpgradeLevels(levels);
  const result = { ...baseStats };
  for (const [type, spec] of Object.entries(VEHICLE_UPGRADES)) {
    const level = clean[type];
    for (const stat of ["acceleration", "maxSpeed", "braking", "handling", "grip"]) {
      if (spec[stat]) result[stat] = (result[stat] ?? 0) * (1 + spec[stat] * level);
    }
  }
  return result;
}
