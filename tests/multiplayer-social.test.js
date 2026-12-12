import test from "node:test";
import assert from "node:assert/strict";
import { buildRoomRoster, createRoomInviteMessage } from "../src/multiplayer-social.js";

test("room roster includes the local driver, removes duplicate and invalid presence entries", () => {
  const roster = buildRoomRoster([
    { userId: "b", displayName: "Zed", vehicle: "kx-sport" },
    { userId: "a", displayName: "Kenny", vehicle: "kx-gt" },
    { userId: "a", displayName: "Duplicate" },
    { userId: "", displayName: "Invalid" }
  ], "a");
  assert.equal(roster.length, 2);
  assert.equal(roster[0].isYou, true);
  assert.equal(roster[0].displayName, "Kenny");
  assert.equal(roster[1].userId, "b");
});

test("room roster sanitises display fields and caps room size", () => {
  const players = Array.from({ length: 40 }, (_, i) => ({
    userId: "user-" + i, displayName: "D".repeat(40), vehicle: "kx-sport"
  }));
  const roster = buildRoomRoster(players);
  assert.equal(roster.length, 32);
  assert.equal(roster[0].displayName.length, 24);
});

test("invite message includes a safely encoded room query", () => {
  const invite = createRoomInviteMessage("Friends Room!", "https://game.example/");
  assert.match(invite, /FRIENDSROOM/);
  assert.match(invite, /\?room=friendsroom/);
  assert.throws(() => createRoomInviteMessage("!!!", "https://game.example/"));
});
