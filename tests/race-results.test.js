import test from "node:test";
import assert from "node:assert/strict";
import { buildRaceResultsViewModel } from "../src/race-results.js";

test("race results sort finishers and identify the player, winner and fastest finisher", () => {
  const view = buildRaceResultsViewModel({
    elapsed: 92.5, lapLimit: 3,
    standings: Array.from({ length: 3 }),
    results: [
      { position: 2, carId: "player", name: "YOU", finishTime: 93.2 },
      { position: 1, carId: "ai-1", name: "ACE", finishTime: 91.4 },
      { position: 3, carId: "ai-2", name: "RIVAL", finishTime: 94.1 }
    ]
  });
  assert.equal(view.playerPosition, 2);
  assert.equal(view.playerFinishTime, 93.2);
  assert.equal(view.winner.name, "ACE");
  assert.equal(view.fastestFinisher.finishTime, 91.4);
  assert.equal(view.classifiedCount, 3);
  assert.equal(view.gridSize, 3);
  assert.deepEqual(view.results.map(result => result.position), [1, 2, 3]);
});

test("destroyed race reports DNF and excludes unfinished player from classified finishers", () => {
  const view = buildRaceResultsViewModel({
    elapsed: 41.25, lapLimit: 5,
    results: [
      { position: 1, carId: "ai-1", name: "ACE", finishTime: 39.8 },
      { position: 2, carId: "player", name: "YOU", finishTime: null },
      { position: 3, carId: "ai-2", name: "RIVAL", finishTime: null }
    ]
  }, { destroyed: true });
  assert.equal(view.destroyed, true);
  assert.equal(view.playerFinishTime, null);
  assert.equal(view.classifiedCount, 1);
  assert.equal(view.fastestFinisher.name, "ACE");
  assert.equal(view.winner.name, "ACE");
});

test("solo time trial handles a single player result and missing optional values", () => {
  const view = buildRaceResultsViewModel({
    elapsed: 72.8, results: [{ carId: "player", name: "YOU", position: 1, finishTime: 72.8 }]
  }, { mode: "time-trial" });
  assert.equal(view.mode, "time-trial");
  assert.equal(view.lapLimit, 1);
  assert.equal(view.gridSize, 1);
  assert.equal(view.playerPosition, 1);
  assert.equal(view.classifiedCount, 1);
});
