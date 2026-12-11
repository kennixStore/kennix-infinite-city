import test from "node:test";
import assert from "node:assert/strict";
import { publicAssetUrl } from "../src/asset-paths.js";

test("public assets resolve beneath the configured deployment base", () => {
  assert.equal(publicAssetUrl("/models/vehicles/sport-coupe.glb"), "/models/vehicles/sport-coupe.glb");
  assert.equal(publicAssetUrl("textures/pbr/road_Color.jpg"), "/textures/pbr/road_Color.jpg");
});
