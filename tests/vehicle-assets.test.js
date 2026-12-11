import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const manifestPath = join(root, "public/models/vehicles/manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const expectedFiles = ["sport-coupe.glb", "sedan.glb", "suv.glb", "mid-engine-sports.glb"];
const expectedWheels = [
  "wheel-front-left",
  "wheel-front-right",
  "wheel-rear-left",
  "wheel-rear-right"
];

function readGlb(file) {
  const path = join(root, "public/models/vehicles", file);
  assert.ok(existsSync(path), `Missing bundled vehicle asset: ${file}`);
  const bytes = readFileSync(path);
  assert.ok(bytes.length >= 20, `${file} is too small to be a GLB`);
  assert.equal(bytes.toString("ascii", 0, 4), "glTF", `${file} has an invalid GLB header`);
  assert.equal(bytes.readUInt32LE(4), 2, `${file} must use GLB version 2`);
  assert.equal(bytes.readUInt32LE(8), bytes.length, `${file} GLB length header does not match its file size`);
  const jsonLength = bytes.readUInt32LE(12);
  assert.equal(bytes.readUInt32LE(16), 0x4e4f534a, `${file} is missing its JSON chunk`);
  const json = JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength).replace(/\\0+$/g, "").trim());
  return { json, bytes };
}

test("bundled vehicle manifest and CC0 license cover every garage model", () => {
  assert.equal(manifest.license, "CC0-1.0");
  assert.ok(existsSync(join(root, "public/models/vehicles/KENNEY-LICENSE.txt")));
  for (const file of expectedFiles) assert.ok(manifest.vehicles.includes(file), `Manifest missing ${file}`);
});

for (const file of expectedFiles) {
  test(`bundled GLB ${file} is valid and contains wheel pivots`, () => {
    const { json } = readGlb(file);
    assert.ok(json.meshes?.length > 0, `${file} contains no meshes`);
    assert.ok(json.materials?.length > 0, `${file} contains no materials`);
    const nodeNames = new Set((json.nodes || []).map(node => node.name).filter(Boolean));
    const missing = expectedWheels.filter(name => !nodeNames.has(name));
    assert.deepEqual(missing, [], `${file} missing expected wheel nodes; found: ${[...nodeNames].join(", ")}`);
  });
}
