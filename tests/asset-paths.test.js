import test from "node:test";
import assert from "node:assert/strict";
import { publicAssetUrl } from "../src/asset-paths.js";

test("public assets resolve beneath the configured deployment base", () => {
  assert.equal(publicAssetUrl("/models/vehicles/sport-coupe.glb", "/kennix-infinite-city/"), "/kennix-infinite-city/models/vehicles/sport-coupe.glb");
  assert.equal(publicAssetUrl("textures/pbr/road_Color.jpg", "/kennix-infinite-city"), "/kennix-infinite-city/textures/pbr/road_Color.jpg");
  assert.equal(publicAssetUrl("//models/vehicles/sedan.glb", "/"), "/models/vehicles/sedan.glb");
});
