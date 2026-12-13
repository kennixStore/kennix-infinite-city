const MAX_COUNTS = 10_000_000;
const STAT_LIMITS = Object.freeze({
  races: MAX_COUNTS, wins: MAX_COUNTS, podiums: MAX_COUNTS, losses: MAX_COUNTS,
  bestCircuit: 86400, sprintRaces: MAX_COUNTS, sprintWins: MAX_COUNTS,
  storyMissions: 100, timeTrials: MAX_COUNTS, bestTimeTrial: 86400
});
const ACHIEVEMENTS = new Set([
  "first-drive", "first-race", "first-win", "podium", "road-traveller",
  "collector", "racer-level-5", "veteran", "street-sprinter",
  "sprint-winner", "story-driver", "five-victories", "level-ten",
  "distance-50", "time-trialist"
]);
const AVATARS = new Set(["ace", "drift", "rally", "street"]);

function boundedNumber(value, fallback, min, max, integer = false) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const bounded = Math.max(min, Math.min(max, number));
  return integer ? Math.floor(bounded) : bounded;
}

function safeId(value, fallback = "") {
  const id = String(value ?? "").trim().slice(0, 32);
  return /^[a-z0-9_-]{1,32}$/i.test(id) ? id : fallback;
}

/**
 * Whitelist and bound every field before it is persisted to the cloud.
 * The browser is an untrusted client; this is data hygiene, not a reward
 * authority. Valuable currency and ranked outcomes remain server-owned.
 */
export function sanitizeGameProgress(progress = {}) {
  const source = progress && typeof progress === "object" && !Array.isArray(progress) ? progress : {};
  const statsSource = source.profile_stats && typeof source.profile_stats === "object" &&
    !Array.isArray(source.profile_stats) ? source.profile_stats : {};
  const stats = {};
  for (const [key, limit] of Object.entries(STAT_LIMITS)) {
    stats[key] = boundedNumber(statsSource[key], 0, 0, limit, key !== "bestCircuit" && key !== "bestTimeTrial");
  }
  const achievements = Array.isArray(source.profile_achievements)
    ? [...new Set(source.profile_achievements.filter(item => ACHIEVEMENTS.has(String(item))).map(String))].slice(0, ACHIEVEMENTS.size)
    : [];
  const paint = /^#[0-9a-f]{6}$/i.test(String(source.paint || "")) ? String(source.paint).toLowerCase() : "#17436b";
  const avatar = AVATARS.has(String(source.driver_avatar || "")) ? String(source.driver_avatar) : "ace";
  const displayName = String(source.driver_name || "Street Racer").trim().replace(/[<>]/g, "").slice(0, 24);
  return {
    version: 1,
    level: boundedNumber(source.level, 1, 1, 1000, true),
    xp: boundedNumber(source.xp, 0, 0, 100_000_000, true),
    distance_m: boundedNumber(source.distance_m, 0, 0, 1_000_000_000),
    best_race_seconds: boundedNumber(source.best_race_seconds, 0, 0, 86400),
    vehicle_damage: boundedNumber(source.vehicle_damage, 0, 0, 100),
    selected_vehicle: safeId(source.selected_vehicle, "kx-sport"),
    paint,
    campaign_step: boundedNumber(source.campaign_step, 0, 0, 100, true),
    driver_name: displayName.length >= 2 ? displayName : "Street Racer",
    driver_avatar: avatar,
    favourite_vehicle: safeId(source.favourite_vehicle),
    profile_stats: stats,
    profile_achievements: achievements
  };
}

export const GAME_PROGRESS_ACHIEVEMENTS = Object.freeze([...ACHIEVEMENTS]);
