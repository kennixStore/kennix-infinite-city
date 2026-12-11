import test from "node:test";
import assert from "node:assert/strict";
import { createConnectedWorld, createWorldDistrictSection } from "../src/world-districts.js";

class FakeEntity {
  constructor(name) { this.name = name; this.children = []; this.destroyed = false; }
  addChild(child) { this.children.push(child); child.parent = this; }
  addComponent() {}
  setPosition() {}
  setLocalPosition(x, y, z) { this.localPosition = { x, y, z }; }
  setLocalScale(x, y, z) { this.localScale = { x, y, z }; }
  setEulerAngles() {}
  destroy() { this.destroyed = true; }
}
class FakeMaterial {
  constructor() { FakeMaterial.created++; this.destroyed = false; }
  update() {}
  destroy() { this.destroyed = true; FakeMaterial.destroyed++; }
}
FakeMaterial.created = 0;
FakeMaterial.destroyed = 0;

function createFakeEngine() {
  FakeMaterial.created = 0;
  FakeMaterial.destroyed = 0;
  return {
    pc: { Entity: FakeEntity, StandardMaterial: FakeMaterial, Color: class { constructor() {} } },
    app: { root: new FakeEntity("App root") }
  };
}

test("creates and releases a countryside section", () => {
  const { pc, app } = createFakeEngine();
  const cleanup = createWorldDistrictSection({
    pc, app, section: { id: "rural", name: "Countryside", kind: "rural", x: 0, z: -650, seed: 4101 }
  });
  const district = app.root.children[0];
  assert.equal(district.name, "Streamed district — Countryside");
  assert.ok(district.children.length > 50);
  assert.ok(FakeMaterial.created > 0);
  cleanup();
  cleanup();
  assert.equal(district.destroyed, true);
  assert.equal(FakeMaterial.destroyed, FakeMaterial.created);
});

test("creates the lakeside connector and releases its materials", () => {
  const { pc, app } = createFakeEngine();
  const cleanup = createWorldDistrictSection({
    pc, app, section: { id: "lake", name: "Lakeside", kind: "lakeside", x: 650, z: 0, seed: 8207 }
  });
  const district = app.root.children[0];
  assert.ok(district.children.some(entity => entity.name === "City to lakeside connector asphalt"));
  assert.ok(district.children.some(entity => entity.name === "Lakeside water body"));
  cleanup();
  assert.equal(district.destroyed, true);
  assert.equal(FakeMaterial.destroyed, FakeMaterial.created);
});

test("district roads meet their intended world-space connection points", () => {
  const { pc, app } = createFakeEngine();
  const ruralCleanup = createWorldDistrictSection({
    pc, app, section: { id: "rural", name: "Countryside", kind: "rural", x: 0, z: -650, seed: 4101 }
  });
  const rural = app.root.children[0];
  const ruralRoad = rural.children.find(entity => entity.name === "District connecting asphalt");
  assert.equal(ruralRoad.localPosition.x, 0);
  assert.equal(ruralRoad.localPosition.z, 0);
  assert.equal(ruralRoad.localScale.z, 760);
  assert.equal(-650 - ruralRoad.localScale.z / 2, -1030);
  assert.equal(-650 + ruralRoad.localScale.z / 2, -270);
  assert.equal(rural.children.filter(entity => entity.name.startsWith("Countryside village cottage ")).length, 3);
  ruralCleanup();

  const lakeCleanup = createWorldDistrictSection({
    pc, app, section: { id: "lake", name: "Lakeside", kind: "lakeside", x: 650, z: 0, seed: 8207 }
  });
  const lake = app.root.children[1];
  const connector = lake.children.find(entity => entity.name === "City to lakeside connector asphalt");
  assert.equal(650 + connector.localPosition.x - connector.localScale.x / 2, 150);
  assert.equal(650 + connector.localPosition.x + connector.localScale.x / 2, 770);
  const waterfrontRoad = lake.children.find(entity => entity.name === "District connecting asphalt");
  assert.equal(waterfrontRoad.localPosition.x + 650, 650);
  assert.equal(waterfrontRoad.localScale.z, 760);
  lakeCleanup();
});

test("rejects incomplete district descriptors", () => {
  const { pc, app } = createFakeEngine();
  assert.throws(() => createWorldDistrictSection({ pc, app, section: null }), /required/);
});

test("registers streamed trees with world-space collision coordinates and unregisters on unload", () => {
  const { pc, app } = createFakeEngine();
  const colliders = [];
  const cleanup = createWorldDistrictSection({
    pc, app,
    section: { id: "rural", name: "Countryside", kind: "rural", x: 650, z: -650, seed: 4101 },
    onTreeCollider: collider => {
      colliders.push(collider);
      return () => {
        const index = colliders.indexOf(collider);
        if (index !== -1) colliders.splice(index, 1);
      };
    }
  });
  assert.ok(colliders.length > 0);
  for (const collider of colliders) {
    assert.ok(collider.x > 500 && collider.z < -250);
    assert.equal(collider.entity.localPosition.x, collider.x - 650);
    assert.equal(collider.entity.localPosition.z, collider.z + 650);
  }
  cleanup();
  assert.equal(colliders.length, 0);
});

test("registers solid collision bounds for the farmhouse, barn, boathouse and lake", () => {
  const { pc, app } = createFakeEngine();
  const colliders = [];
  const cleanup = createWorldDistrictSection({
    pc, app,
    section: { id: "lake", name: "Lakeside", kind: "lakeside", x: 650, z: 0, seed: 8207 },
    onStaticCollider: collider => {
      colliders.push(collider);
      return () => {
        const index = colliders.indexOf(collider);
        if (index !== -1) colliders.splice(index, 1);
      };
    }
  });
  assert.ok(colliders.some(collider => collider.kind === "water" && collider.minX === 770 && collider.maxX === 1020));
  assert.ok(colliders.some(collider => collider.kind === "building"));
  cleanup();
  assert.equal(colliders.length, 0);
});

test("registers both countryside structures as collision bounds and unregisters them", () => {
  const { pc, app } = createFakeEngine();
  const colliders = [];
  const cleanup = createWorldDistrictSection({
    pc, app,
    section: { id: "rural", name: "Countryside", kind: "rural", x: 0, z: -650, seed: 4101 },
    onStaticCollider: collider => {
      colliders.push(collider);
      return () => {
        const index = colliders.indexOf(collider);
        if (index !== -1) colliders.splice(index, 1);
      };
    }
  });
  assert.equal(colliders.filter(collider => collider.kind === "building").length, 5);
  cleanup();
  assert.equal(colliders.length, 0);
});

test("connected world streams both districts and releases their collision records when distant", () => {
  const { pc, app } = createFakeEngine();
  const treeColliders = [];
  const staticColliders = [];
  const world = createConnectedWorld({ pc, app, treeColliders, staticColliders });

  world.update({ x: 0, z: -30 });
  assert.deepEqual(world.getActiveIds(), ["countryside-west"]);
  assert.ok(treeColliders.length > 0);
  assert.equal(staticColliders.filter(item => item.kind === "building").length, 5);

  world.update({ x: 0, z: 300 });
  assert.deepEqual(world.getActiveIds(), []);
  assert.equal(treeColliders.length, 0);
  assert.equal(staticColliders.length, 0);

  world.update({ x: 30, z: 0 });
  assert.deepEqual(world.getActiveIds(), ["lakeside-east"]);
  assert.ok(treeColliders.length > 0);
  assert.ok(staticColliders.some(item => item.kind === "water"));

  world.dispose();
  assert.equal(treeColliders.length, 0);
  assert.equal(staticColliders.length, 0);
});
