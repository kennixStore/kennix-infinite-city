import test from "node:test";
import assert from "node:assert/strict";
import { CAREER_MILESTONES, evaluateCareerProgress } from "../src/career-progression.js";

test("career ranks and level progress follow the 1000 XP progression", () => {
  const rookie = evaluateCareerProgress({}, 850);
  assert.equal(rookie.level, 1);
  assert.equal(rookie.rank, "ROOKIE");
  assert.equal(rookie.xpToNextLevel, 150);
  assert.equal(rookie.levelProgress, 85);
  const rising = evaluateCareerProgress({}, 5000);
  assert.equal(rising.level, 6);
  assert.equal(rising.rank, "RISING DRIVER");
  const elite = evaluateCareerProgress({}, 20000);
  assert.equal(elite.rank, "ELITE");
});

test("career milestones grant one-time XP when objectives are reached", () => {
  const stats = { races: 5, wins: 1, podiums: 1, storyMissions: 0 };
  const first = evaluateCareerProgress(stats, 1200, []);
  assert.deepEqual(first.newlyUnlocked.map(item => item.id), ["first-race", "first-podium", "first-win", "five-races"]);
  assert.equal(first.bonusXP, 700);
  const claimed = first.newlyUnlocked.map(item => item.id);
  const second = evaluateCareerProgress(stats, 1900, claimed);
  assert.deepEqual(second.newlyUnlocked, []);
  assert.equal(second.bonusXP, 0);
});

test("story milestone is independent and missing stats remain at zero progress", () => {
  const view = evaluateCareerProgress({ storyMissions: 1 }, 0, []);
  const story = view.milestones.find(item => item.id === "story-chapter");
  const race = view.milestones.find(item => item.id === "first-race");
  assert.equal(story.unlocked, true);
  assert.equal(story.progress, 1);
  assert.equal(race.unlocked, false);
  assert.equal(race.progress, 0);
  assert.equal(CAREER_MILESTONES.length, 6);
});
