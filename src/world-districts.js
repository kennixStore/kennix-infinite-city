import { createWorldStreamer } from "./world-streaming.js";

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function material(pc, rgb, roughness = 0.85) {
  const result = new pc.StandardMaterial();
  result.diffuse = new pc.Color(...rgb);
  result.shininess = (1 - roughness) * 100;
  result.update();
  return result;
}

function addBox(pc, parent, name, position, scale, mat, shape = "box") {
  const entity = new pc.Entity(name);
  entity.addComponent("render", { type: shape, material: mat });
  entity.setLocalPosition(position.x, position.y, position.z);
  entity.setLocalScale(scale.x, scale.y, scale.z);
  parent.addChild(entity);
  return entity;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Creates one district chunk and returns a complete cleanup callback. */
export function createWorldDistrictSection({ pc, app, section, onTreeCollider = null }) {
  if (!pc?.Entity || !app?.root || !section?.id) {
    throw new TypeError("A PlayCanvas app, engine namespace and district descriptor are required.");
  }

  const root = new pc.Entity("Streamed district — " + section.name);
  app.root.addChild(root);
  root.setPosition(section.x, 0, section.z);

  const asphalt = material(pc, [0.105, 0.112, 0.116], 0.94);
  const shoulder = material(pc, [0.28, 0.29, 0.25], 0.98);
  const earth = material(pc, section.kind === "rural" ? [0.22, 0.29, 0.16] : [0.17, 0.25, 0.22], 1);
  const trunk = material(pc, [0.22, 0.12, 0.065], 0.96);
  const foliage = material(pc, [0.075, 0.22, 0.105], 0.98);
  const lanePaint = material(pc, [0.83, 0.76, 0.54], 0.8);
  const disposableMaterials = [asphalt, shoulder, earth, trunk, foliage, lanePaint];
  const random = seededRandom(section.seed || 731);
  const unregisterTrees = [];

  addBox(pc, root, "District ground", { x: 0, y: -0.5, z: 0 }, { x: 760, y: 0.7, z: 760 }, earth);
  addBox(pc, root, "District connecting asphalt", { x: 0, y: -0.045, z: 0 }, { x: 13, y: 0.16, z: 760 }, asphalt);
  for (const side of [-1, 1]) {
    addBox(pc, root, "Road shoulder", { x: side * 8.2, y: 0.015, z: 0 }, { x: 3.4, y: 0.12, z: 760 }, shoulder);
  }
  for (let z = -365; z <= 365; z += 13) {
    addBox(pc, root, "Road centre dash", { x: 0, y: 0.055, z }, { x: 0.14, y: 0.025, z: 6.2 }, lanePaint);
  }

  if (section.kind === "lakeside") {
    // A broad connector joins the city edge to the north-south waterfront road.
    addBox(pc, root, "Lakeside connector ground", { x: -190, y: -0.46, z: 0 }, { x: 700, y: 0.7, z: 760 }, earth);
    addBox(pc, root, "City to lakeside connector asphalt", { x: -190, y: -0.035, z: 0 }, { x: 620, y: 0.16, z: 13 }, asphalt);
    for (const side of [-1, 1]) addBox(pc, root, "Connector road shoulder", { x: -190, y: 0.015, z: side * 8.2 }, { x: 620, y: 0.12, z: 3.4 }, shoulder);
    for (let x = -490; x <= 110; x += 13) addBox(pc, root, "Connector centre dash", { x, y: 0.055, z: 0 }, { x: 6.2, y: 0.025, z: 0.14 }, lanePaint);
    const water = material(pc, [0.035, 0.22, 0.31], 0.12);
    water.metalness = 0.18;
    water.update();
    disposableMaterials.push(water);
    addBox(pc, root, "Lakeside water body", { x: 245, y: -0.18, z: 0 }, { x: 250, y: 0.18, z: 760 }, water);
    const shore = material(pc, [0.53, 0.48, 0.34], 0.98);
    disposableMaterials.push(shore);
    addBox(pc, root, "Waterfront sandy bank", { x: 118, y: -0.04, z: 0 }, { x: 16, y: 0.18, z: 760 }, shore);
    const mountain = material(pc, [0.19, 0.25, 0.23], 1);
    disposableMaterials.push(mountain);
    for (let i = 0; i < 9; i++) {
      const z = -330 + i * 82;
      const hill = addBox(pc, root, "Distant lakeside mountain", { x: 390 + random() * 70, y: 17 + random() * 22, z }, { x: 115 + random() * 55, y: 42 + random() * 45, z: 120 }, mountain, "sphere");
      hill.setEulerAngles(0, random() * 24 - 12, random() * 8 - 4);
    }
  } else {
    const hillMaterial = material(pc, [0.17, 0.25, 0.14], 1);
    disposableMaterials.push(hillMaterial);
    for (let i = 0; i < 14; i++) {
      const x = (random() - 0.5) * 500;
      const z = (random() - 0.5) * 680;
      const hill = addBox(pc, root, "Rolling countryside hill", { x, y: 8 + random() * 15, z }, { x: 55 + random() * 65, y: 18 + random() * 28, z: 65 + random() * 70 }, hillMaterial, "sphere");
      hill.setEulerAngles(0, random() * 360, random() * 8 - 4);
    }
    const field = material(pc, [0.31, 0.35, 0.16], 1);
    disposableMaterials.push(field);
    for (let i = 0; i < 12; i++) {
      const x = (i % 2 ? 1 : -1) * (45 + random() * 95);
      const z = -320 + i * 55;
      addBox(pc, root, "Countryside farm field", { x, y: -0.02, z }, { x: 55, y: 0.08, z: 34 }, field);
    }
  }

  // Tree clusters are deliberately sparse and deterministic for predictable mobile cost.
  for (let i = 0; i < 64; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (18 + random() * (section.kind === "lakeside" ? 74 : 130));
    const z = -360 + random() * 720;
    if (section.kind === "lakeside" && (x > 105 || Math.abs(z) < 18)) continue;
    if (section.kind === "rural" && Math.abs(x) < 18) continue;
    const tree = new pc.Entity(section.kind === "rural" ? "Countryside tree" : "Waterfront tree");
    root.addChild(tree);
    tree.setLocalPosition(x, 0, z);
    if (typeof onTreeCollider === "function") {
      const collider = { x: section.x + x, z: section.z + z, radius: 1.25, entity: tree, broken: false, tilt: 0, angularVelocity: 0, age: 0 };
      const unregister = onTreeCollider(collider);
      if (typeof unregister === "function") unregisterTrees.push(unregister);
    }
    const height = 2.8 + random() * 2.2;
    addBox(pc, tree, "Tree trunk", { x: 0, y: height * 0.48, z: 0 }, { x: 0.34, y: height, z: 0.34 }, trunk);
    addBox(pc, tree, "Layered tree crown", { x: 0, y: height + 1.15, z: 0 }, { x: 2.5, y: 3.2, z: 2.5 }, foliage, "sphere");
  }

  let destroyed = false;
  return () => {
    if (destroyed) return;
    destroyed = true;
    unregisterTrees.forEach(unregister => unregister());
    root.destroy();
    disposableMaterials.forEach(item => item.destroy());
  };
}

export function createConnectedWorld({ pc, app, treeColliders = null }) {
  const sections = [
    { id: "countryside-west", name: "Countryside", kind: "rural", x: 0, z: -650, seed: 4101 },
    { id: "lakeside-east", name: "Lakeside", kind: "lakeside", x: 650, z: 0, seed: 8207 }
  ];
  const streamer = createWorldStreamer({
    sections,
    loadDistance: 620,
    unloadDistance: 850,
    onLoad: section => createWorldDistrictSection({
      pc, app, section,
      onTreeCollider: treeColliders ? collider => {
        treeColliders.push(collider);
        return () => { const index = treeColliders.indexOf(collider); if (index !== -1) treeColliders.splice(index, 1); };
      } : null
    })
  });
  return streamer;
}
