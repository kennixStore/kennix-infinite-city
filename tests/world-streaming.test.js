import test from "node:test";
import assert from "node:assert/strict";
import { createWorldStreamer } from "../src/world-streaming.js";

test("loads nearby sections once and unloads beyond the hysteresis distance", () => {
  const loaded = [];
  const unloaded = [];
  const streamer = createWorldStreamer({
    sections: [{ id: "rural", x: 0, z: -500 }],
    loadDistance: 600,
    unloadDistance: 800,
    onLoad: section => {
      loaded.push(section.id);
      return () => unloaded.push(section.id);
    }
  });

  streamer.update({ x: 0, z: -600 });
  streamer.update({ x: 0, z: -650 });
  assert.deepEqual(loaded, ["rural"]);
  assert.deepEqual(unloaded, []);
  streamer.update({ x: 0, z: 301 });
  assert.deepEqual(unloaded, ["rural"]);
  streamer.dispose();
});

test("ignores invalid positions and disposes every active section exactly once", () => {
  let cleanups = 0;
  const streamer = createWorldStreamer({
    sections: [{ id: "city", x: 0, z: 0 }, { id: "lake", x: 100, z: 0 }],
    onLoad: () => () => cleanups++
  });
  streamer.update({ x: NaN, z: 0 });
  assert.deepEqual(streamer.getActiveIds(), []);
  streamer.update({ x: 0, z: 0 });
  assert.deepEqual(streamer.getActiveIds(), ["city", "lake"]);
  streamer.dispose();
  streamer.dispose();
  assert.equal(cleanups, 2);
  assert.deepEqual(streamer.getActiveIds(), []);
});
