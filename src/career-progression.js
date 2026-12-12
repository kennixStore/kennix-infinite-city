const finite = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

export const CAREER_MILESTONES = Object.freeze([
  { id: "first-race", title: "FIRST START", description: "Complete your first circuit race", stat: "races", target: 1, rewardXP: 100 },
  { id: "first-podium", title: "PODIUM CONTENDER", description: "Earn your first podium finish", stat: "podiums", target: 1, rewardXP: 150 },
  { id: "first-win", title: "FIRST VICTORY", description: "Win your first circuit race", stat: "wins", target: 1, rewardXP: 200 },
  { id: "five-races", title: "REGULAR COMPETITOR", description: "Complete five circuit races", stat: "races", target: 5, rewardXP: 250 },
  { id: "five-wins", title: "RACE WINNER", description: "Win five circuit races", stat: "wins", target: 5, rewardXP: 400 },
  { id: "story-chapter", title: "CITY STORY", description: "Complete your first story mission", stat: "storyMissions", target: 1, rewardXP: 200 }
]);

const CAREER_RANKS = [
  { level: 30, name: "LEGEND" },
  { level: 20, name: "ELITE" },
  { level: 10, name: "PRO DRIVER" },
  { level: 5, name: "RISING DRIVER" },
  { level: 1, name: "ROOKIE" }
];

export function evaluateCareerProgress(stats = {}, totalXP = 0, unlockedIds = []) {
  const xp = finite(totalXP);
  const level = Math.max(1, Math.floor(xp / 1000) + 1);
  const previousLevelXP = (level - 1) * 1000;
  const nextLevelXP = level * 1000;
  const claimed = new Set(Array.isArray(unlockedIds) ? unlockedIds : []);
  const milestones = CAREER_MILESTONES.map(item => ({
    ...item,
    progress: Math.min(item.target, finite(stats[item.stat])),
    unlocked: claimed.has(item.id) || finite(stats[item.stat]) >= item.target
  }));
  const newlyUnlocked = milestones.filter(item =>
    !claimed.has(item.id) && finite(stats[item.stat]) >= item.target
  );
  return {
    level,
    rank: CAREER_RANKS.find(item => level >= item.level)?.name || "ROOKIE",
    totalXP: xp,
    xpIntoLevel: xp - previousLevelXP,
    xpToNextLevel: nextLevelXP - xp,
    levelProgress: Math.max(0, Math.min(100, ((xp - previousLevelXP) / 1000) * 100)),
    milestones,
    newlyUnlocked,
    bonusXP: newlyUnlocked.reduce((sum, item) => sum + item.rewardXP, 0)
  };
}
