import { sampleCircuit } from "./racing-core.js";
import { publicAssetUrl } from "./asset-paths.js";

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function makeMaterial(pc, colour, metalness = 0, shininess = 28) {
  const material = new pc.StandardMaterial();
  material.diffuse = new pc.Color(colour[0], colour[1], colour[2]);
  material.metalness = metalness;
  material.shininess = shininess;
  material.specular = new pc.Color(.42,.42,.42);
  material.useMetalness = true;
  material.update();
  return material;
}

function box(pc, parent, name, position, scale, material) {
  const entity = new pc.Entity(name);
  entity.addComponent("render", { type: "box", material });
  entity.setPosition(position.x, position.y, position.z);
  entity.setLocalScale(scale.x, scale.y, scale.z);
  parent.addChild(entity);
  return entity;
}

function createNaturalTree(pc, parent, position, scale, trunkMaterial, foliageMaterial, lightFoliageMaterial) {
  const tree = new pc.Entity("Natural roadside tree");
  tree.setPosition(position.x, position.y || 0, position.z);
  tree.setLocalScale(scale, scale, scale);
  parent.addChild(tree);

  const trunk = new pc.Entity("Tapered tree trunk");
  trunk.addComponent("render", { type: "cylinder", material: trunkMaterial });
  trunk.setLocalPosition(0, 2.05, 0);
  trunk.setLocalScale(.34, 2.15, .34);
  tree.addChild(trunk);

  for (const side of [-1, 1]) {
    const branch = new pc.Entity("Angled tree branch");
    branch.addComponent("render", { type: "cylinder", material: trunkMaterial });
    branch.setLocalPosition(side * .42, 2.75, 0);
    branch.setLocalEulerAngles(0, 0, side * -42);
    branch.setLocalScale(.13, .95, .13);
    tree.addChild(branch);
  }

  const clusters = [
    { x: 0, y: 4.05, z: 0, sx: 1.55, sy: 1.85, sz: 1.5, mat: foliageMaterial },
    { x: -.92, y: 3.72, z: .18, sx: 1.08, sy: 1.34, sz: 1.12, mat: lightFoliageMaterial },
    { x: .88, y: 3.86, z: -.12, sx: 1.12, sy: 1.42, sz: 1.08, mat: foliageMaterial },
    { x: .12, y: 5.12, z: .08, sx: 1.02, sy: 1.25, sz: 1.02, mat: lightFoliageMaterial },
    { x: -.48, y: 4.48, z: .82, sx: .92, sy: 1.12, sz: .94, mat: foliageMaterial },
    { x: .62, y: 4.36, z: -.78, sx: .98, sy: 1.18, sz: .9, mat: lightFoliageMaterial },
    { x: .18, y: 3.48, z: -.92, sx: .86, sy: .98, sz: .92, mat: foliageMaterial }
  ];
  for (const cluster of clusters) {
    const crown = new pc.Entity("Irregular layered foliage");
    crown.addComponent("render", { type: "sphere", material: cluster.mat });
    crown.setLocalPosition(cluster.x, cluster.y, cluster.z);
    crown.setLocalScale(cluster.sx, cluster.sy, cluster.sz);
    tree.addChild(crown);
  }
  return tree;
}

function roadSegment(pc, parent, a, b, width, material, name) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  const entity = box(pc, parent, name,
    { x: (a.x+b.x)/2, y: (a.y+b.y)/2 + .025, z: (a.z+b.z)/2 },
    { x: width, y: .16, z: length + .8 }, material);
  entity.setEulerAngles(0, Math.atan2(dx, dz) * 180 / Math.PI, 0);
  return entity;
}

const RACE_VEHICLE_ASSETS = [
  { name: "Sport Coupe", url: publicAssetUrl("models/vehicles/sport-coupe.glb") },
  { name: "Luxury Sedan", url: publicAssetUrl("models/vehicles/sedan.glb") },
  { name: "Performance SUV", url: publicAssetUrl("models/vehicles/suv.glb") },
  { name: "Mid-Engine Sports", url: publicAssetUrl("models/vehicles/mid-engine-sports.glb") }
];

const RACE_PAINTS = [
  [0.48, 0.055, 0.045], // deep racing red
  [0.045, 0.12, 0.24],  // midnight blue
  [0.62, 0.64, 0.66],   // metallic silver
  [0.055, 0.20, 0.13],  // British racing green
  [0.20, 0.22, 0.25],   // graphite
  [0.58, 0.27, 0.055]   // burnt amber
];

function cloneRaceMaterials(pc, entity, liveryIndex = 0) {
  const paint = RACE_PAINTS[liveryIndex % RACE_PAINTS.length];
  entity.findComponents("render").forEach(component => {
    component.castShadows = true;
    component.receiveShadows = true;
    component.meshInstances.forEach(instance => {
      instance.castShadow = true;
      instance.receiveShadow = true;
      if (!instance.material) return;
      const material = instance.material.clone();
      const label = [
        material.name,
        instance.node?.name,
        instance.mesh?.name
      ].filter(Boolean).join(" ").toLowerCase();

      // Imported vehicle packs contain paint, glazing, rubber and alloy.
      // Give each surface a different response instead of clear-coating all
      // meshes (which makes tyres and windows look like painted plastic).
      if (/tire|tyre|rubber/.test(label)) {
        material.metalness = 0;
        material.clearCoat = 0;
        material.shininess = 16;
        material.specular = new pc.Color(.12,.12,.12);
      } else if (/glass|window|windscreen|windshield|lamp|light/.test(label)) {
        material.metalness = 0;
        material.clearCoat = .82;
        material.clearCoatGloss = .96;
        material.shininess = 86;
        material.specular = new pc.Color(.82,.9,1);
      } else if (/rim|alloy|wheel|chrome|metal/.test(label)) {
        material.metalness = .78;
        material.clearCoat = .12;
        material.clearCoatGloss = .72;
        material.shininess = 72;
      } else if (/body|paint|hood|bonnet|door|bumper|fender|wing/.test(label)) {
        // Give every opponent a distinct, restrained motorsport paint finish.
        // The imported albedo map remains active and is tinted by this colour.
        material.diffuse = new pc.Color(paint[0], paint[1], paint[2]);
        material.metalness = .62;
        material.clearCoat = .88;
        material.clearCoatGloss = .96;
        material.shininess = 94;
        material.specular = new pc.Color(.88,.9,.94);
      } else {
        material.clearCoat = Math.max(material.clearCoat || 0, .16);
        material.clearCoatGloss = .76;
      }
      material.update();
      instance.material = material;
    });
  });
}

function attachRealVehicle(pc, resource, parent, name, liveryIndex = 0) {
  const model = resource.instantiateRenderEntity({ castShadows: true });
  model.name = name;
  // tevy vehicle assets are authored at real-world scale, Y-up, front +Z.
  // The race chassis uses the same front-facing convention as the original rig.
  model.setLocalScale(1, 1, 1);
  // Bundled GLBs face local +Z, the same forward axis used by the race core.
  model.setLocalPosition(0, 0, 0);
  parent.addChild(model);
  cloneRaceMaterials(pc, model, liveryIndex);
  // Imported vehicle packs use several naming conventions. Discover wheel
  // nodes by semantic names rather than assuming one exact exporter format.
  const allNodes = [];
  const visit = node => {
    allNodes.push(node);
    (node.children || []).forEach(visit);
  };
  visit(model);
  // GLB hierarchy has one parent node per complete wheel assembly.
  // Keep trim/alloy meshes as children so each assembly rotates as one unit.
  const wheels = allNodes.filter(node =>
    node !== model && /^wheel[-_]/i.test(node.name || "") &&
    !/\//.test(node.name || "")
  );
  const frontWheels = wheels.filter(node => /front/i.test(node.name || ""));
  // Preserve each imported wheel assembly's authored orientation.
  const wheelRestAngles = new Map(wheels.map(wheel => ({
    wheel,
    angles: wheel.getLocalEulerAngles().clone()
  })).map(item => [item.wheel, item.angles]));
  const steeringWheel = model.findByName("steering");
  if (steeringWheel) {
    const cockpitTrim=makeMaterial(pc,[.035,.043,.05],.18,42);
    const cockpitLeather=makeMaterial(pc,[.065,.07,.078],.08,30);
    const cockpitMetal=makeMaterial(pc,[.34,.39,.43],.82,72);
    const cockpitScreen=makeMaterial(pc,[.012,.09,.12],.22,18);
    cockpitScreen.emissive=new pc.Color(.02,.16,.2);cockpitScreen.update();
    const localPart=(name,position,scale,material,type="box",parent=model)=>{
      const part=new pc.Entity(name);
      part.addComponent("render",{type,material});
      part.setLocalPosition(position.x,position.y,position.z);
      part.setLocalScale(scale.x,scale.y,scale.z);
      parent.addChild(part);
      return part;
    };
    localPart("Race cockpit dashboard",{x:0,y:.61,z:.72},{x:1.58,y:.18,z:.42},cockpitTrim);
    localPart("Race cockpit dashboard upper",{x:0,y:.72,z:.69},{x:1.58,y:.055,z:.42},cockpitLeather);
    localPart("Race digital instrument panel",{x:.38,y:.79,z:.64},{x:.34,y:.16,z:.025},cockpitScreen);
    localPart("Race centre display",{x:-.08,y:.79,z:.75},{x:.4,y:.22,z:.025},cockpitScreen);
    localPart("Race centre console",{x:0,y:.43,z:.27},{x:.42,y:.16,z:.78},cockpitTrim);
    localPart("Race gear selector",{x:.03,y:.55,z:.32},{x:.09,y:.18,z:.09},cockpitMetal,"cylinder");
    localPart("Race rear view mirror",{x:0,y:1.06,z:1.02},{x:.28,y:.07,z:.07},cockpitTrim);
    const handRig=new pc.Entity("Race driver hands");
    handRig.setLocalScale(1,1,1);
    steeringWheel.addChild(handRig);
    for(const side of [-1,1]){
      const arm=localPart("Driver forearm",{x:side*.205,y:-.105,z:.055},{x:.075,y:.24,z:.075},cockpitLeather,"cylinder",handRig);
      arm.setLocalEulerAngles(0,0,side*32);
      localPart("Driver wrist cuff",{x:side*.205,y:-.055,z:.055},{x:.09,y:.075,z:.09},cockpitLeather,"sphere",handRig);
      localPart("Driver palm",{x:side*.145,y:.035,z:.025},{x:.105,y:.085,z:.08},cockpitLeather,"sphere",handRig);
      for(let finger=0;finger<4;finger++){
        localPart("Driver gripping finger",{
          x:side*(.17+finger*.006),y:.067-finger*.031,z:.012
        },{x:.028,y:.052,z:.035},cockpitLeather,"sphere",handRig);
      }
      localPart("Driver thumb",{x:side*.092,y:-.008,z:.005},{x:.055,y:.075,z:.065},cockpitLeather,"sphere",handRig);
    }
  }
  const steeringRestAngles=steeringWheel?.getLocalEulerAngles?.().clone()||null;
  return { model, wheels, frontWheels, wheelRestAngles, steeringWheel, steeringRestAngles };
}

function createRoadRibbon(pc, app, parent, points, width, material) {
  // One continuous triangulated surface follows every sampled curve point.
  // This removes the visible flat-ended box joints from tight bends.
  const positions = [];
  const uvs = [];
  const indices = [];
  let distance = 0;
  for (let i = 0; i < points.length; i++) {
    const previous = points[(i - 1 + points.length) % points.length];
    const current = points[i];
    const next = points[(i + 1) % points.length];
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const length = Math.max(.001, Math.hypot(dx, dz));
    const leftX = dz / length;
    const leftZ = -dx / length;
    if (i > 0) distance += Math.hypot(current.x - previous.x, current.z - previous.z);
    const halfWidth = width * .5;
    const y = (current.y || 0) + .135;
    positions.push(
      current.x + leftX * halfWidth, y, current.z + leftZ * halfWidth,
      current.x - leftX * halfWidth, y, current.z - leftZ * halfWidth
    );
    const v = distance / 8;
    uvs.push(0, v, 1, v);
  }
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    const a = i * 2, b = a + 1, c = next * 2 + 1, d = next * 2;
    indices.push(a, b, c, a, c, d);
  }
  const mesh = new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(positions);
  mesh.setNormals(pc.calculateNormals(positions, indices));
  mesh.setUvs(0, uvs);
  mesh.setIndices(indices);
  mesh.update();
  const surface = new pc.Entity("Continuous curved asphalt racing surface");
  surface.addComponent("render", {
    meshInstances: [new pc.MeshInstance(mesh, material, surface)]
  });
  parent.addChild(surface);
  return surface;
}

function createCircuitTerrain(pc, app, parent, points, trackWidth, material, bounds) {
  // A single low-poly heightfield gives the circuit a real rolling landscape
  // instead of the old flat green box. Terrain stays low beside the road,
  // then rises gradually into distant hills so it cannot swallow the track.
  const segments = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "") ? 72 : 104;
  const margin = 180;
  const minX = bounds.minX - margin;
  const maxX = bounds.maxX + margin;
  const minZ = bounds.minZ - margin;
  const maxZ = bounds.maxZ + margin;
  const positions = [];
  const uvs = [];
  const indices = [];
  const roadClearance = trackWidth * .5 + 22;

  for (let zIndex = 0; zIndex <= segments; zIndex++) {
    const z = minZ + (maxZ - minZ) * zIndex / segments;
    for (let xIndex = 0; xIndex <= segments; xIndex++) {
      const x = minX + (maxX - minX) * xIndex / segments;
      let nearest = Infinity;
      for (let p = 0; p < points.length; p++) {
        const dx = x - points[p].x;
        const dz = z - points[p].z;
        const distance = Math.hypot(dx, dz);
        if (distance < nearest) nearest = distance;
      }
      const blend = clamp((nearest - roadClearance) / 58, 0, 1);
      const smoothBlend = blend * blend * (3 - 2 * blend);
      const broadHill = Math.sin(x * .0105 + Math.cos(z * .006)) * 3.1;
      const crossHill = Math.cos(z * .014 + Math.sin(x * .004)) * 2.4;
      const ridge = Math.max(0, Math.sin((x + z) * .0065)) * 3.8;
      const height = -1.12 + smoothBlend * (broadHill + crossHill + ridge + 4.2);
      positions.push(x, height, z);
      uvs.push(x / 34, z / 34);
    }
  }

  const row = segments + 1;
  for (let z = 0; z < segments; z++) {
    for (let x = 0; x < segments; x++) {
      const a = z * row + x;
      const b = a + 1;
      const d = a + row;
      const c = d + 1;
      indices.push(a, d, b, b, d, c);
    }
  }

  const mesh = new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(positions);
  mesh.setNormals(pc.calculateNormals(positions, indices));
  mesh.setUvs(0, uvs);
  mesh.setIndices(indices);
  mesh.update();
  const terrain = new pc.Entity("Rolling natural circuit terrain");
  terrain.addComponent("render", {
    meshInstances: [new pc.MeshInstance(mesh, material, terrain)]
  });
  parent.addChild(terrain);
  return terrain;
}

function createGuardrailRibbon(pc, app, parent, points, trackWidth, material, side) {
  // One continuous formed-steel ribbon follows the full circuit edge.
  // A closed rectangular cross-section avoids the disconnected block look
  // and replaces hundreds of individual rail render entities.
  const positions = [];
  const indices = [];
  const lateralOffset = trackWidth * .5 + 2.15;
  const halfDepth = .105;
  const lowerHeight = .78;
  const upperHeight = 1.22;

  for (let i = 0; i < points.length; i++) {
    const previous = points[(i - 1 + points.length) % points.length];
    const current = points[i];
    const next = points[(i + 1) % points.length];
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const length = Math.max(.001, Math.hypot(dx, dz));
    const normalX = dz / length * side;
    const normalZ = -dx / length * side;
    const centerX = current.x + normalX * lateralOffset;
    const centerZ = current.z + normalZ * lateralOffset;
    const yBase = (current.y || 0);
    positions.push(
      centerX - normalX * halfDepth, yBase + lowerHeight, centerZ - normalZ * halfDepth,
      centerX + normalX * halfDepth, yBase + lowerHeight, centerZ + normalZ * halfDepth,
      centerX + normalX * halfDepth, yBase + upperHeight, centerZ + normalZ * halfDepth,
      centerX - normalX * halfDepth, yBase + upperHeight, centerZ - normalZ * halfDepth
    );
  }

  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    const a = i * 4, b = next * 4;
    for (let face = 0; face < 4; face++) {
      const faceNext = (face + 1) % 4;
      indices.push(a + face, b + face, b + faceNext, a + face, b + faceNext, a + faceNext);
    }
  }

  const mesh = new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(positions);
  mesh.setNormals(pc.calculateNormals(positions, indices));
  mesh.setIndices(indices);
  mesh.update();
  const rail = new pc.Entity(side < 0 ? "Continuous inner steel guardrail" : "Continuous outer steel guardrail");
  rail.addComponent("render", { meshInstances: [new pc.MeshInstance(mesh, material, rail)] });
  parent.addChild(rail);
  return rail;
}

export function createCircuitVisuals(pc, app, track, atmosphere = {}) {
  const mobileRendering = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  const textureAnisotropy = mobileRendering ? 4 : 8;
  const tuneTextureSampling = texture => {
    if (!texture) return;
    const deviceLimit = app.graphicsDevice.maxAnisotropy || 1;
    texture.anisotropy = Math.min(textureAnisotropy, deviceLimit);
    if (texture.mipmaps) texture.minFilter = pc.FILTER_LINEAR_MIPMAP_LINEAR;
    texture.magFilter = pc.FILTER_LINEAR;
  };
  const root = new pc.Entity("Circuit environment — " + track.name);
  const trafficSignalGroups = [];
  const buildingColliders = [];
  app.root.addChild(root);
  const road = makeMaterial(pc,[.105,.108,.11],0,18);
  const edge = makeMaterial(pc,[.38,.39,.37],.02,20);
  const grass = makeMaterial(pc,track.district==="Lakeside"?[.19,.27,.20]:track.district==="Countryside"?[.24,.29,.17]:[.27,.28,.25],0,9);
  const line = makeMaterial(pc,[.78,.75,.66],0,22);
  const kerbRed = makeMaterial(pc,[.72,.075,.045],.02,20);
  const guardrailMetal = makeMaterial(pc,[.56,.60,.63],.84,84);
  const guardrailPost = makeMaterial(pc,[.27,.31,.34],.72,58);
  const reflector = makeMaterial(pc,[.92,.82,.55],.04,52);
  const water = makeMaterial(pc,[.075,.19,.23],.12,58);
  const rock = makeMaterial(pc,[.29,.29,.27],.02,14);
  const concrete = makeMaterial(pc,[.43,.43,.40],.02,24);
  const foliage = makeMaterial(pc,[.12,.20,.11],0,8);
  const soil = makeMaterial(pc,[.29,.24,.17],0,7);
  const facade = makeMaterial(pc,[.34,.37,.38],.08,20);
  const darkGlass = makeMaterial(pc,[.025,.065,.085],.18,72);
  const warmGlass = makeMaterial(pc,[.58,.39,.19],.08,48);
  const lampMat = makeMaterial(pc,[.95,.78,.48],.05,80);
  const signFace = makeMaterial(pc,track.district==="Downtown"?[.035,.16,.22]:[.10,.22,.13],.12,34);
  lampMat.emissive = new pc.Color(.95,.68,.32);
  lampMat.emissiveIntensity = .55;
  lampMat.update();
  // Tileable, deterministic asphalt grain gives the circuit a textured surface
  // even when the optional high-resolution road scan is unavailable.
  const roadCanvas = document.createElement("canvas");
  roadCanvas.width = 256; roadCanvas.height = 256;
  const roadCtx = roadCanvas.getContext("2d");
  roadCtx.fillStyle = "#34383b"; roadCtx.fillRect(0,0,256,256);
  let roadSeed = 18271;
  const roadRand = () => { roadSeed = (roadSeed * 1664525 + 1013904223) >>> 0; return roadSeed / 4294967296; };
  for (let i=0;i<3600;i++) {
    const shade = 38 + Math.floor(roadRand()*42);
    roadCtx.fillStyle = `rgba(${shade},${shade+2},${shade+4},${.08+roadRand()*.2})`;
    const size = .4 + roadRand()*1.8;
    roadCtx.fillRect(roadRand()*256,roadRand()*256,size,size);
  }
  for (let i=0;i<22;i++) {
    roadCtx.strokeStyle = "rgba(12,15,17,.16)";
    roadCtx.lineWidth = .5 + roadRand();
    roadCtx.beginPath();
    const x=roadRand()*256,y=roadRand()*256;
    roadCtx.moveTo(x,y); roadCtx.lineTo(x+(roadRand()-.5)*34,y+(roadRand()-.5)*22); roadCtx.stroke();
  }
  const roadTexture = new pc.Texture(app.graphicsDevice,{width:256,height:256,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
  roadTexture.name = "KENNIX circuit asphalt grain";
  roadTexture.addressU = pc.ADDRESS_REPEAT; roadTexture.addressV = pc.ADDRESS_REPEAT;
  roadTexture.setSource(roadCanvas);
  tuneTextureSampling(roadTexture);
  road.diffuseMap = roadTexture;
  road.diffuseMapTiling = new pc.Vec2(2,14);
  road.shininess = 24;
  road.update();

  // Procedural grass detail breaks up the flat terrain plane. This is a
  // small repeatable map so it stays inexpensive on Android GPUs.
  const grassCanvas=document.createElement("canvas");
  grassCanvas.width=256; grassCanvas.height=256;
  const grassCtx=grassCanvas.getContext("2d");
  grassCtx.fillStyle="#53634a"; grassCtx.fillRect(0,0,256,256);
  let grassSeed=84217;
  const grassRand=()=>{grassSeed=(grassSeed*1664525+1013904223)>>>0;return grassSeed/4294967296;};
  for(let i=0;i<210;i++){
    const shade=grassRand();
    grassCtx.fillStyle=shade>.55?"rgba(112,119,67,.10)":"rgba(34,43,28,.12)";
    grassCtx.beginPath();
    grassCtx.ellipse(grassRand()*256,grassRand()*256,2+grassRand()*13,1+grassRand()*8,grassRand()*Math.PI,0,Math.PI*2);
    grassCtx.fill();
  }
  for(let i=0;i<5200;i++){
    const shade=Math.floor(grassRand()*54);
    const green=72+shade;
    grassCtx.fillStyle=`rgba(${35+Math.floor(shade*.35)},${green},${30+Math.floor(shade*.28)},.22)`;
    const x=grassRand()*256,y=grassRand()*256;
    grassCtx.fillRect(x,y,.6+grassRand()*1.6,.8+grassRand()*2.4);
  }
  for(let i=0;i<90;i++){
    grassCtx.strokeStyle="rgba(24,39,22,.22)";
    grassCtx.lineWidth=.5+grassRand();
    const x=grassRand()*256,y=grassRand()*256;
    grassCtx.beginPath();grassCtx.moveTo(x,y);grassCtx.lineTo(x+(grassRand()-.5)*8,y-2-grassRand()*7);grassCtx.stroke();
  }
  const grassTexture=new pc.Texture(app.graphicsDevice,{width:256,height:256,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
  grassTexture.name="KENNIX terrain grass detail";
  grassTexture.addressU=pc.ADDRESS_REPEAT;grassTexture.addressV=pc.ADDRESS_REPEAT;
  grassTexture.setSource(grassCanvas);
  tuneTextureSampling(grassTexture);
  grass.diffuseMap=grassTexture;
  grass.diffuseMapTiling=new pc.Vec2(12,12);
  grass.shininess=5;
  grass.update();

  // Stream the repository's authored PBR road maps over the lightweight
  // procedural grain. The grain remains as a fallback if a texture fails.
  app.assets.loadFromUrl(publicAssetUrl("textures/pbr/road_Color.jpg"),"texture",(error,asset)=>{
    if(error || !asset?.resource){
      console.warn("KENNIX road colour map unavailable; using generated asphalt grain.",error);
      return;
    }
    tuneTextureSampling(asset.resource);
    road.diffuseMap=asset.resource;
    road.diffuseMapTiling=new pc.Vec2(2.4,18);
    road.update();
  });
  app.assets.loadFromUrl(publicAssetUrl("textures/pbr/road_NormalGL.jpg"),"texture",(error,asset)=>{
    if(error || !asset?.resource){
      console.warn("KENNIX road normal map unavailable; keeping generated asphalt grain.",error);
      return;
    }
    tuneTextureSampling(asset.resource);
    road.normalMap=asset.resource;
    road.normalMapTiling=new pc.Vec2(2.4,18);
    road.bumpiness=.42;
    road.update();
  });

  // Authored concrete maps add fine surface variation to the large downtown
  // structures while keeping the same low-cost shared material instances.
  app.assets.loadFromUrl(publicAssetUrl("textures/pbr/concrete_Color.jpg"),"texture",(error,asset)=>{
    if(error || !asset?.resource){
      console.warn("KENNIX concrete colour map unavailable.",error);
      return;
    }
    tuneTextureSampling(asset.resource);
    concrete.diffuseMap=asset.resource;
    concrete.diffuseMapTiling=new pc.Vec2(2.2,3.5);
    facade.diffuseMap=asset.resource;
    facade.diffuseMapTiling=new pc.Vec2(1.6,3.2);
    concrete.update();
    facade.update();
  });
  app.assets.loadFromUrl(publicAssetUrl("textures/pbr/concrete_NormalGL.jpg"),"texture",(error,asset)=>{
    if(error || !asset?.resource){
      console.warn("KENNIX concrete normal map unavailable.",error);
      return;
    }
    tuneTextureSampling(asset.resource);
    concrete.normalMap=asset.resource;
    concrete.normalMapTiling=new pc.Vec2(2.2,3.5);
    concrete.bumpiness=.28;
    facade.normalMap=asset.resource;
    facade.normalMapTiling=new pc.Vec2(1.6,3.2);
    facade.bumpiness=.24;
    concrete.update();
    facade.update();
  });
  const sun = new pc.Entity("Natural daylight");
  sun.addComponent("light",{type:"directional",color:new pc.Color(1,.91,.78),intensity:1.55,castShadows:true,castShadows:!mobileRendering,shadowResolution:mobileRendering?1024:2048,normalOffsetBias:.04});
  sun.setEulerAngles(42,32,0);
  root.addChild(sun);
  app.scene.ambientLight = new pc.Color(.24,.28,.34);
  app.scene.fog.type = pc.FOG_LINEAR;
  app.scene.fog.color = new pc.Color(.57,.66,.73);
  app.scene.fog.start = 170;
  app.scene.fog.end = 620;
  const points = track.samples;
  // Procedural atmospheric sky: a soft horizon gradient, not a flat empty void.
  const skyCanvas = document.createElement("canvas");
  skyCanvas.width = 512; skyCanvas.height = 256;
  const skyContext = skyCanvas.getContext("2d");
  const timePreset = atmosphere.timeOfDay || "noon";
  const skyPalettes = {
    morning: ["#315b83","#8eafc8","#e8bd91","#9caa9b"],
    noon: ["#1767a5","#58a0d0","#c8dce7","#829a83"],
    evening: ["#302c58","#bd684d","#f1a56c","#6e5960"],
    night: ["#050b20","#101d3b","#293d5a","#182536"],
    day: ["#1767a5","#58a0d0","#c8dce7","#829a83"],
    dusk: ["#302c58","#bd684d","#f1a56c","#6e5960"]
  };
  const skyStops = skyPalettes[timePreset] || skyPalettes.noon;
  const skyGradient = skyContext.createLinearGradient(0,0,0,256);
  skyGradient.addColorStop(0,skyStops[0]);
  skyGradient.addColorStop(.48,skyStops[1]);
  skyGradient.addColorStop(.82,skyStops[2]);
  skyGradient.addColorStop(1,skyStops[3]);
  skyContext.fillStyle = skyGradient; skyContext.fillRect(0,0,512,256);
  const skyTexture = new pc.Texture(app.graphicsDevice,{width:512,height:256,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
  skyTexture.name = "KENNIX race atmospheric sky";
  skyTexture.setSource(skyCanvas);
  const skyMaterial = new pc.StandardMaterial();
  skyMaterial.diffuse = new pc.Color(1,1,1);
  skyMaterial.emissive = new pc.Color(.58,.64,.72);
  skyMaterial.emissiveMap = skyTexture;
  skyMaterial.emissiveIntensity = timePreset==="night"?.42:timePreset==="evening"?.58:.68;
  skyMaterial.cull = pc.CULLFACE_FRONT;
  skyMaterial.depthWrite = false;
  skyMaterial.update();
  const sky = new pc.Entity("Race atmospheric sky");
  sky.addComponent("render",{type:"sphere",material:skyMaterial});
  const skyCenter = points.reduce((center,p)=>({x:center.x+p.x/points.length,z:center.z+p.z/points.length}),{x:0,z:0});
  sky.setPosition(skyCenter.x,0,skyCenter.z);
  sky.setLocalScale(1400,1400,1400);
  root.addChild(sky);
  // Build a continuous-looking road from short overlapping, individually
  // aligned segments. This avoids requiring a runtime mesh-generation plugin.
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length];
    roadSegment(pc,root,a,b,track.width+.9,edge,"Circuit shoulder segment");
    roadSegment(pc,root,a,b,track.width,road,"Asphalt circuit segment");
    // Continuous white edge guides help the road read clearly at speed.
    if(i%2===0){
      const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
      const angle=Math.atan2(dx,dz);
      for(const side of [-1,1]){
        const x=(a.x+b.x)/2+Math.cos(angle)*side*(track.width*.5-.48);
        const z=(a.z+b.z)/2-Math.sin(angle)*side*(track.width*.5-.48);
        const edgeLine=box(pc,root,"Solid white road edge line",
          {x,y:(a.y+b.y)/2+.125,z},{x:.14,y:.025,z:len+.35},line);
        edgeLine.setEulerAngles(0,angle*180/Math.PI,0);
      }
    }
    if(i%4===0){
      const center={x:(a.x+b.x)/2,y:(a.y+b.y)/2+.13,z:(a.z+b.z)/2};
      const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
      const angle=Math.atan2(dx,dz);
      for(const side of [-1,1]){
        const x=center.x+Math.cos(angle)*side*(track.width*.5+.9);
        const z=center.z-Math.sin(angle)*side*(track.width*.5+.9);
        const kerbMaterial=(Math.floor(i/4)+ (side>0?0:1))%2===0?kerbRed:line;
        const curb=box(pc,root,"Alternating red-white circuit kerb",{x,y:center.y,z},
          {x:1.05,y:.18,z:Math.max(1,len+1)},kerbMaterial);
        curb.setEulerAngles(0,angle*180/Math.PI,0);
      }
      // Lane dashes are placed near the centre line, not on every segment.
      const dash=box(pc,root,"Circuit centre dash",center,
        {x:.13,y:.025,z:Math.max(1,len*.38)},line);
      dash.setEulerAngles(0,angle*180/Math.PI,0);
    }
  }
  createRoadRibbon(pc,app,root,points,track.width,road);
  // Start/finish checker and three paired starting-grid rows. Each marking
  // is sampled from the same curved centreline as the asphalt, so the grid
  // follows the road's heading instead of being stamped as a straight overlay.
  const startPose = sampleCircuit(track, 0);
  const startYaw = startPose.tangent * 180 / Math.PI;
  for (let block = 0; block < 12; block++) {
    const width = track.width / 12;
    const lateral = -track.width * .5 + width * (block + .5);
    const x = startPose.x + Math.cos(startPose.tangent) * lateral;
    const z = startPose.z - Math.sin(startPose.tangent) * lateral;
    const tile = box(pc, root, "Start finish checker",
      {x, y:startPose.y + .16, z},
      {x:width + .025, y:.035, z:1.05},
      block % 2 ? road : line);
    tile.setEulerAngles(0, startYaw, 0);
  }
  const gridPaint = makeMaterial(pc,[.91,.91,.86],0,18);
  for (let row = 0; row < 3; row++) {
    const progress = -(row * 7.5 + 4.5);
    const pose = sampleCircuit(track, progress);
    const yaw = pose.tangent * 180 / Math.PI;
    for (const side of [-1,1]) {
      const lane = side * Math.min(3.15, track.width * .23);
      const x = pose.x + Math.cos(pose.tangent) * lane;
      const z = pose.z - Math.sin(pose.tangent) * lane;
      const slot = box(pc,root,"Starting grid position",
        {x,y:pose.y+.155,z},{x:3.65,y:.035,z:5.2},gridPaint);
      slot.setEulerAngles(0,yaw,0);
      const front = box(pc,root,"Grid position front marker",
        {x:x+Math.sin(pose.tangent)*2.25,y:pose.y+.18,z:z+Math.cos(pose.tangent)*2.25},
        {x:3.65,y:.04,z:.16},line);
      front.setEulerAngles(0,yaw,0);
    }
  }

  // Solid edge lines sit just inside the asphalt boundary. Short segments
  // follow the sampled road curve and keep the racing surface readable.
  for(let i=0;i<points.length;i+=2){
    const a=points[i],b=points[(i+2)%points.length];
    const dx=b.x-a.x,dz=b.z-a.z;
    const length=Math.hypot(dx,dz);
    const angle=Math.atan2(dx,dz);
    const midX=(a.x+b.x)/2,midZ=(a.z+b.z)/2,midY=(a.y+b.y)/2+.13;
    for(const side of [-1,1]){
      const offset=track.width*.5-.34;
      const x=midX+Math.cos(angle)*side*offset;
      const z=midZ-Math.sin(angle)*side*offset;
      const edgeLine=box(pc,root,"Continuous white road edge line",
        {x,y:midY,z},{x:.13,y:.026,z:length+.5},line);
      edgeLine.setEulerAngles(0,angle*180/Math.PI,0);
    }
  }
  // Raised reflective road studs mark the outside of the racing line at
  // intervals, adding depth cues without creating a dense mesh workload.
  for(let i=0;i<points.length;i+=8){
    const a=points[i],b=points[(i+1)%points.length];
    const angle=Math.atan2(b.x-a.x,b.z-a.z);
    for(const side of [-1,1]){
      const offset=track.width*.5-.62;
      const stud=box(pc,root,"Reflective road marker",
        {x:a.x+Math.cos(angle)*side*offset,y:a.y+.18,z:a.z-Math.sin(angle)*side*offset},
        {x:.19,y:.055,z:.28},reflector);
      stud.setEulerAngles(0,angle*180/Math.PI,0);
    }
  }

  // Downtown lane dividers, approach arrows and keep-clear hatching
  // supplement the circuit's racing kerbs with city-road markings.
  if(track.district==="Modern City"){
    const lanePaint=makeMaterial(pc,[.84,.83,.75],0,20);
    const arrowPaint=makeMaterial(pc,[.91,.89,.81],0,22);
    const hatchPaint=makeMaterial(pc,[.88,.78,.53],0,18);
    // Two dashed lane separators create three readable traffic lanes.
    for(let i=2;i<points.length;i+=8){
      const a=points[i],b=points[(i+2)%points.length];
      const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
      const angle=Math.atan2(dx,dz);
      const midX=(a.x+b.x)/2,midZ=(a.z+b.z)/2,midY=(a.y+b.y)/2+.17;
      for(const side of [-1,1]){
        const offset=track.width*.18;
        const dash=box(pc,root,"Downtown dashed lane divider",
          {x:midX+Math.cos(angle)*side*offset,y:midY,z:midZ-Math.sin(angle)*side*offset},
          {x:.105,y:.028,z:Math.max(.8,length*.56)},lanePaint);
        dash.setEulerAngles(0,angle*180/Math.PI,0);
      }
    }
    // A small painted arrow is assembled from a shaft and two head strokes.
    const addArrow=(p,angle,turn)=>{
      const yaw=angle*180/Math.PI;
      const arrow=new pc.Entity(turn==="straight"?"Straight lane arrow":turn+" turn lane arrow");
      arrow.setPosition(p.x,p.y+.19,p.z);
      arrow.setEulerAngles(0,yaw,0);
      root.addChild(arrow);
      box(pc,arrow,"Lane arrow shaft",{x:0,y:0,z:-.05},{x:.16,y:.035,z:1.7},arrowPaint);
      if(turn==="straight"||turn==="left"||turn==="right"){
        for(const wingSide of [-1,1]){
          const wing=box(pc,arrow,"Lane arrow head",
            {x:wingSide*.34,y:.01,z:.58},{x:.14,y:.035,z:.78},arrowPaint);
          wing.setEulerAngles(0,wingSide*42,0);
        }
      }
      if(turn!=="straight"){
        const side=turn==="left"?-1:1;
        const branch=box(pc,arrow,"Turn arrow branch",
          {x:side*.48,y:.01,z:-.05},{x:.14,y:.035,z:1.05},arrowPaint);
        branch.setEulerAngles(0,side*90,0);
      }
    };
    for(let n=0;n<3;n++){
      const index=Math.floor(points.length*(n+.28)/3);
      const p=points[index],next=points[(index+1)%points.length];
      const angle=Math.atan2(next.x-p.x,next.z-p.z);
      const laneSide=n===1?-1:1;
      const lanePoint={
        x:p.x+Math.cos(angle)*laneSide*(track.width*.2),
        y:p.y,
        z:p.z-Math.sin(angle)*laneSide*(track.width*.2)
      };
      addArrow(lanePoint,angle,n===0?"straight":n===1?"left":"right");
      // Diagonal yellow hatching marks a keep-clear approach zone beside
      // each painted arrow without implying a functioning road intersection.
      const hatchCenter={
        x:p.x-Math.cos(angle)*2.8,
        y:p.y+.17,
        z:p.z+Math.sin(angle)*2.8
      };
      for(let stripe=0;stripe<5;stripe++){
        const lateral=(stripe-2)*.72;
        const x=hatchCenter.x+Math.cos(angle)*lateral;
        const z=hatchCenter.z-Math.sin(angle)*lateral;
        const hatch=box(pc,root,"Junction keep-clear hatch",
          {x,y:hatchCenter.y,z},{x:.12,y:.028,z:2.1},hatchPaint);
        hatch.setEulerAngles(0,angle*180/Math.PI+35,0);
      }
    }
  }

  // Continuous formed-steel rails replace the old short box segments.
  // The rail surface follows every sampled bend while support posts and
  // reflectors remain independently spaced for a believable circuit edge.
  for(const side of [-1,1]){
    createGuardrailRibbon(pc,app,root,points,track.width,guardrailMetal,side);
  }
  for(let i=0;i<points.length;i+=3){
    const p=points[i],previous=points[(i-1+points.length)%points.length],next=points[(i+1)%points.length];
    const dx=next.x-previous.x,dz=next.z-previous.z;
    const length=Math.max(.001,Math.hypot(dx,dz));
    const tangentX=dx/length,tangentZ=dz/length;
    const midY=p.y||0;
    for(const side of [-1,1]){
      const offset=track.width*.5+2.15;
      const x=p.x+tangentZ*side*offset;
      const z=p.z-tangentX*side*offset;
      box(pc,root,"Guardrail support post",
        {x,y:midY+.48,z},{x:.18,y:.96,z:.18},guardrailPost);
      if(i%9===0){
        const plate=box(pc,root,"Guardrail reflective marker",
          {x:x+tangentZ*side*.12,y:midY+1.05,z:z-tangentX*side*.12},
          {x:.045,y:.16,z:.38},reflector);
        plate.setEulerAngles(0,Math.atan2(dx,dz)*180/Math.PI,0);
      }
    }
  }

  // District-specific visual identity with lightweight geometry.
  const bounds=points.reduce((b,p)=>({
    minX:Math.min(b.minX,p.x),maxX:Math.max(b.maxX,p.x),
    minZ:Math.min(b.minZ,p.z),maxZ:Math.max(b.maxZ,p.z)
  }),{minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity});
  createCircuitTerrain(pc,app,root,points,track.width,grass,bounds);
  if(track.district==="Lakeside"){
    box(pc,root,"Lakeside water",{x:bounds.maxX+55,y:-.5,z:(bounds.minZ+bounds.maxZ)/2},
      {x:110,y:.3,z:bounds.maxZ-bounds.minZ+150},water);
    for(let i=0;i<12;i++){
      const z=bounds.minZ-35+i*14;
      box(pc,root,"Lakeside rock",{x:bounds.maxX+4,y:.1,z},{x:3,y:1.8,z:5},rock);
    }
  } else if(track.district==="Countryside"){
    const treeCount=mobileRendering?30:54;
    const greenAlt=makeMaterial(pc,[.16,.25,.12],0,7);
    for(let i=0;i<treeCount;i++){
      const index=Math.floor(i*points.length/treeCount);
      const p=points[index],previous=points[(index-1+points.length)%points.length],next=points[(index+1)%points.length];
      const dx=next.x-previous.x,dz=next.z-previous.z,length=Math.max(.001,Math.hypot(dx,dz));
      const side=i%2?1:-1;
      const offset=track.width*.5+20+(i%5)*7;
      const x=p.x+(dz/length)*side*offset;
      const z=p.z-(dx/length)*side*offset;
      createNaturalTree(pc,root,{x,y:p.y,z},.82+(i%4)*.13,soil,foliage,greenAlt);
    }
  } else {
    // A layered downtown blockout: varied mid-rise silhouettes, recessed
    // glazing bands, roof plant and vertical facade fins.
    for(let i=0;i<(mobileRendering?10:22);i++){
      const p=points[(i*5)%points.length];
      const side=i%2?1:-1;
      const x=p.x+side*(27+(i%3)*7), z=p.z+((i%4)-1.5)*15;
      const w=9+(i%4)*2.4, d=10+(i%3)*2.5, h=17+(i%6)*7;
      const bodyMat=i%3===0?concrete:i%3===1?facade:rock;
      box(pc,root,"Downtown mid-rise",{x,y:h/2,z},{x:w,y:h,z:d},bodyMat);
      buildingColliders.push({x,z,halfX:w*.5+1.25,halfZ:d*.5+1.25});
      // Repeated dark window ribbons and warm occupied rooms break up the
      // monolithic placeholder towers without excessive geometry.
      const floors=Math.floor(h/3.2);
      for(let floor=1;floor<floors;floor+=(mobileRendering?2:1)){
        const yy=floor*3.05;
        const paneCount=3+(i%3);
        const paneWidth=w*.72/paneCount;
        for(let pane=0;pane<paneCount;pane++){
          const px=x-w*.36+paneWidth*(pane+.5);
          const isLit=(floor*3+pane+i)%7===0;
          box(pc,root,isLit?"Warm office window":"Recessed facade glazing",
            {x:px,y:yy,z:z+d/2+.075},
            {x:paneWidth*.76,y:1.72,z:.075},isLit?warmGlass:darkGlass);
          if(pane<paneCount-1){
            box(pc,root,"Facade vertical window mullion",
              {x:px+paneWidth*.5,y:yy,z:z+d/2+.12},
              {x:.075,y:2.05,z:.1},concrete);
          }
        }
        box(pc,root,"Facade horizontal floor slab",
          {x,y:yy-1.05,z:z+d/2+.09},{x:w*.88,y:.12,z:.12},concrete);
      }
      for(let floor=1;floor<floors;floor+=(mobileRendering?4:2)){
        const yy=floor*3.05;
        for(const sideSlot of [-1,1]){
          box(pc,root,"Side elevation window",
            {x:x+sideSlot*(w/2+.045),y:yy,z},
            {x:.09,y:1.35,z:d*.24},darkGlass);
        }
      }
      for(const finSide of [-1,1]){
        box(pc,root,"Facade vertical fin",{x:x+finSide*(w/2-.35),y:h/2,z:z+d/2+.12},{x:.24,y:h,z:.22},concrete);
      }
      box(pc,root,"Rooftop plant room",{x,y:h+.8,z},{x:w*.42,y:1.6,z:d*.42},rock);
      // Recessed entrance and a projecting canopy distinguish the street level.
      box(pc,root,"Shopfront dark entrance",{x,y:1.15,z:z+d/2+.1},{x:w*.3,y:2.25,z:.16},darkGlass);
      box(pc,root,"Shopfront canopy",{x,y:2.55,z:z+d/2+.55},{x:w*.72,y:.18,z:1.15},facade);
      // A few rooftop HVAC units add silhouette detail without dense meshes.
      for(let unit=0;unit<2;unit++){
        box(pc,root,"Rooftop HVAC unit",{x:x+(unit?1:-1)*w*.2,y:h+1.75,z:z+(unit?1:-1)*d*.16},{x:1.7,y:1.1,z:1.35},guardrailPost);
      }
      // Small roof parapets add a readable finished roofline.
      for(const edgeSide of [-1,1]){
        box(pc,root,"Roof parapet",{x:x+edgeSide*(w/2-.15),y:h+.35,z},{x:.3,y:.7,z:d},concrete);
      }

      // Selected buildings receive projecting balconies, with thin rails
      // and side returns to break the repeated flat-window silhouette.
      if(i%3===1){
        for(let floor=2;floor<floors;floor+=2){
          const yy=floor*3.05;
          box(pc,root,"Apartment balcony slab",
            {x,y:yy-.82,z:z+d/2+.72},{x:w*.52,y:.16,z:1.28},concrete);
          box(pc,root,"Balcony glass balustrade",
            {x,y:yy-.22,z:z+d/2+1.32},{x:w*.5,y:.92,z:.075},darkGlass);
          for(const end of [-1,1]){
            box(pc,root,"Balcony side return",
              {x:x+end*w*.26,y:yy-.22,z:z+d/2+.76},
              {x:.075,y:.92,z:1.05},guardrailMetal);
          }
        }
      }
      // A defined retail frontage gives the base of each tower a street-level
      // scale: shop glazing, a sign fascia and structural entrance piers.
      box(pc,root,"Retail shopfront glazing",
        {x,y:1.38,z:z+d/2+.19},{x:w*.78,y:2.35,z:.08},darkGlass);
      box(pc,root,"Retail sign fascia",
        {x,y:2.82,z:z+d/2+.25},{x:w*.82,y:.48,z:.16},signFace);
      for(const pierSide of [-1,1]){
        box(pc,root,"Retail entrance stone pier",
          {x:x+pierSide*w*.43,y:1.62,z:z+d/2+.22},
          {x:.42,y:3.05,z:.38},concrete);
      }
      // Rooftop silhouettes vary between residential water tanks and slim
      // communications masts rather than repeating identical plant rooms.
      if(i%4===0){
        const tankX=x+w*.22,tankZ=z-d*.12;
        const tank=new pc.Entity("Rooftop water tank");
        tank.addComponent("render",{type:"cylinder",material:guardrailPost});
        tank.setPosition(tankX,h+2.25,tankZ);
        tank.setLocalScale(1.7,1.65,1.7);
        root.addChild(tank);
        box(pc,root,"Water tank support frame",
          {x:tankX,y:h+1.35,z:tankZ},{x:1.9,y:.22,z:1.9},guardrailMetal);
      }else if(i%4===2){
        box(pc,root,"Rooftop communications mast",
          {x:x-w*.2,y:h+2.5,z:z+d*.18},{x:.09,y:4.2,z:.09},guardrailMetal);
        for(let antenna=0;antenna<3;antenna++){
          box(pc,root,"Rooftop antenna crossbar",
            {x:x-w*.2,y:h+1.65+antenna*.72,z:z+d*.18},
            {x:1.1-antenna*.18,y:.07,z:.07},guardrailMetal);
        }
      }
    }
  }
  // Street furniture and tree clusters give the road a believable scale.
  for(let i=0;i<Math.min(18,Math.floor(points.length/3));i++){
    const p=points[(i*3)%points.length];
    const side=i%2?1:-1, x=p.x+side*(track.width*.5+5.8), z=p.z;
    const pole=box(pc,root,"Roadside streetlight pole",{x,y:3.15,z},{x:.16,y:6.3,z:.16},edge);
    box(pc,root,"Streetlight outreach",{x:x-side*1.15,y:6.05,z},{x:2.3,y:.13,z:.13},edge);
    box(pc,root,"Streetlight luminaire",{x:x-side*2.1,y:5.9,z},{x:.62,y:.16,z:.34},lampMat);
    if(track.district!=="Downtown"){
      const lighterLeaves=makeMaterial(pc,[.17,.27,.14],0,7);
      for(let crown=0;crown<2;crown++){
        const treeX=x+side*(9+crown*5.2), treeZ=z+(crown-.5)*8;
        createNaturalTree(pc,root,{x:treeX,y:p.y,z:treeZ},.72+(crown*.12),soil,foliage,lighterLeaves);
      }
    }
  }
  // Roadside hardscape: raised pedestrian paths, curb stones and small
  // drainage grates make the road sit inside a built environment.
  const sidewalk = makeMaterial(pc,[.49,.49,.45],0,16);
  const curbStone = makeMaterial(pc,[.62,.61,.56],0,14);
  const drainMetal = makeMaterial(pc,[.19,.22,.23],.58,44);
  const signBack = makeMaterial(pc,[.17,.20,.20],.3,30);
  for(let i=0;i<points.length;i+=4){
    const a=points[i],b=points[(i+4)%points.length];
    const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    const angle=Math.atan2(dx,dz);
    const midX=(a.x+b.x)/2,midZ=(a.z+b.z)/2,midY=(a.y+b.y)/2;
    for(const side of [-1,1]){
      const offset=track.width*.5+3.2;
      const x=midX+Math.cos(angle)*side*offset;
      const z=midZ-Math.sin(angle)*side*offset;
      const path=box(pc,root,"Roadside pedestrian pavement",
        {x,y:midY+.04,z},{x:2.8,y:.18,z:length+1.2},sidewalk);
      path.setEulerAngles(0,angle*180/Math.PI,0);
      const curbX=midX+Math.cos(angle)*side*(track.width*.5+1.55);
      const curbZ=midZ-Math.sin(angle)*side*(track.width*.5+1.55);
      const curb=box(pc,root,"Raised concrete road curb",
        {x:curbX,y:midY+.16,z:curbZ},{x:.28,y:.32,z:length+1.2},curbStone);
      curb.setEulerAngles(0,angle*180/Math.PI,0);
      if(i%8===0){
        const grateX=midX+Math.cos(angle)*side*(track.width*.5+1.8);
        const grateZ=midZ-Math.sin(angle)*side*(track.width*.5+1.8);
        const grate=box(pc,root,"Storm drain grate",
          {x:grateX,y:midY+.34,z:grateZ},{x:.72,y:.045,z:1.1},drainMetal);
        grate.setEulerAngles(0,angle*180/Math.PI,0);
        for(let slot=0;slot<4;slot++){
          const groove=box(pc,root,"Drain grate slot",
            {x:grateX-.24+slot*.16,y:midY+.366,z:grateZ},
            {x:.035,y:.012,z:.82},signBack);
          groove.setEulerAngles(0,angle*180/Math.PI,0);
        }
      }
    }
  }
  // Downtown street furniture: benches, protective bollards, planted
  // concrete beds and a compact transit shelter make the pavement feel used.
  if(track.district==="Modern City"){
    const benchWood=makeMaterial(pc,[.30,.19,.11],0,18);
    const bollardMat=makeMaterial(pc,[.12,.14,.15],.62,42);
    const planterMat=makeMaterial(pc,[.31,.32,.29],.02,18);
    const shelterGlass=makeMaterial(pc,[.10,.18,.20],.12,64);
    const shelterMetal=makeMaterial(pc,[.22,.25,.26],.72,58);
    for(let i=5;i<points.length;i+=12){
      const p=points[i],next=points[(i+1)%points.length];
      const angle=Math.atan2(next.x-p.x,next.z-p.z);
      const side=i%2?1:-1;
      const offset=track.width*.5+5.25;
      const x=p.x+Math.cos(angle)*side*offset;
      const z=p.z-Math.sin(angle)*side*offset;
      const bench=new pc.Entity("Downtown public bench");
      bench.setPosition(x,p.y+.25,z);
      bench.setEulerAngles(0,angle*180/Math.PI,0);
      root.addChild(bench);
      box(pc,bench,"Bench seat",{x:0,y:.48,z:0},{x:2.0,y:.14,z:.58},benchWood);
      box(pc,bench,"Bench backrest",{x:0,y:1.02,z:-.25},{x:2.0,y:.78,z:.12},benchWood);
      for(const legX of [-.78,.78]){
        box(pc,bench,"Bench metal leg",{x:legX,y:.22,z:0},{x:.12,y:.48,z:.48},shelterMetal);
      }
      // Short, evenly spaced bollards protect the walking edge from traffic.
      for(let n=0;n<3;n++){
        const bx=x+(n-1)*1.35, bz=z+side*.92;
        const bollard=box(pc,root,"Pavement safety bollard",
          {x:bx,y:p.y+.62,z:bz},{x:.22,y:1.24,z:.22},bollardMat);
        bollard.setEulerAngles(0,angle*180/Math.PI,0);
        box(pc,root,"Bollard reflective band",
          {x:bx,y:p.y+.94,z:bz},{x:.235,y:.13,z:.235},reflector);
      }
      if(i%24===5){
        const bed=box(pc,root,"Raised street planter",
          {x:x+side*2.7,y:p.y+.42,z:z+side*.25},{x:3.0,y:.84,z:1.5},planterMat);
        bed.setEulerAngles(0,angle*180/Math.PI,0);
        for(let n=0;n<3;n++){
          const plant=new pc.Entity("Planter shrub");
          plant.addComponent("render",{type:"sphere",material:foliage});
          plant.setPosition(x+side*2.7+(n-1)*.82,p.y+1.18,z+side*.25);
          plant.setLocalScale(.85,1.05,.82);
          root.addChild(plant);
        }
      }
      // A few bus stops provide a clear urban landmark without filling every
      // pavement segment with high-poly props.
      if(i%36===5){
        const stop=new pc.Entity("Downtown bus shelter");
        stop.setPosition(x+side*4.5,p.y,z);
        stop.setEulerAngles(0,angle*180/Math.PI,0);
        root.addChild(stop);
        box(pc,stop,"Bus shelter roof",{x:0,y:2.65,z:0},{x:3.5,y:.18,z:1.65},shelterMetal);
        box(pc,stop,"Bus shelter rear glass",{x:0,y:1.48,z:-.72},{x:3.35,y:2.2,z:.07},shelterGlass);
        for(const postX of [-1.62,1.62]){
          box(pc,stop,"Bus shelter upright",{x:postX,y:1.38,z:0},{x:.12,y:2.75,z:1.35},shelterMetal);
        }
        box(pc,stop,"Bus shelter bench",{x:0,y:.58,z:.15},{x:2.45,y:.14,z:.48},benchWood);
        box(pc,stop,"Bus stop information panel",{x:1.25,y:1.8,z:.09},{x:.55,y:.9,z:.08},signFace);
      }
    }
  }
  // Marked pedestrian crossings and signal heads add recognizable
  // urban road language. Only three crossings are placed per circuit.
  if(track.district==="Modern City"){
    const crosswalkMat=makeMaterial(pc,[.88,.87,.79],0,18);
    const signalHousing=makeMaterial(pc,[.075,.085,.09],.38,34);
    const signalRed=makeMaterial(pc,[.72,.035,.025],.04,62);
    const signalAmber=makeMaterial(pc,[.88,.39,.035],.04,62);
    const signalGreen=makeMaterial(pc,[.035,.52,.16],.04,62);
    for(const mat of [signalRed,signalAmber,signalGreen]){
      mat.emissive=mat.diffuse.clone();
      mat.emissiveIntensity=.28;
      mat.update();
    }
    for(let crossing=0;crossing<3;crossing++){
      const index=Math.floor(points.length*(crossing+.5)/3);
      const p=points[index],next=points[(index+1)%points.length];
      const angle=Math.atan2(next.x-p.x,next.z-p.z);
      for(let stripe=0;stripe<7;stripe++){
        const lateral=(stripe-3)*.92;
        const x=p.x+Math.sin(angle)*lateral;
        const z=p.z+Math.cos(angle)*lateral;
        const bar=box(pc,root,"Downtown zebra crossing stripe",
          {x,y:p.y+.145,z},{x:track.width*.76,y:.035,z:.48},crosswalkMat);
        bar.setEulerAngles(0,angle*180/Math.PI,0);
      }
      const side=crossing%2?1:-1;
      const poleX=p.x+Math.cos(angle)*side*(track.width*.5+4.35);
      const poleZ=p.z-Math.sin(angle)*side*(track.width*.5+4.35);
      box(pc,root,"Traffic signal pole",
        {x:poleX,y:3.25,z:poleZ},{x:.18,y:6.5,z:.18},guardrailPost);
      const headX=poleX-Math.cos(angle)*side*.48;
      const headZ=poleZ+Math.sin(angle)*side*.48;
      const head=box(pc,root,"Three aspect traffic signal housing",
        {x:headX,y:5.75,z:headZ},{x:.68,y:1.72,z:.48},signalHousing);
      head.setEulerAngles(0,angle*180/Math.PI,0);
      const signalLenses=[];
      for(let lamp=0;lamp<3;lamp++){
        const lens=new pc.Entity(["Red","Amber","Green"][lamp]+" traffic signal lens");
        lens.addComponent("render",{type:"sphere",material:[signalRed,signalAmber,signalGreen][lamp]});
        lens.setPosition(headX,6.25-lamp*.5,headZ+.255);
        lens.setLocalScale(.31,.31,.12);
        root.addChild(lens);
        signalLenses.push(lens);
      }
      trafficSignalGroups.push({lenses:signalLenses,offset:crossing*2.1});
      const stopX=p.x-Math.sin(angle)*2.7;
      const stopZ=p.z-Math.cos(angle)*2.7;
      const stopLine=box(pc,root,"Pedestrian crossing stop line",
        {x:stopX,y:p.y+.15,z:stopZ},
        {x:track.width*.78,y:.035,z:.18},crosswalkMat);
      stopLine.setEulerAngles(0,angle*180/Math.PI,0);
    }
  }
  // Direction boards and speed-zone markers give each circuit a stronger
  // sense of place. Their faces are deliberately simple, legible colour panels.
  for(let i=6;i<points.length;i+=18){
    const p=points[i],next=points[(i+1)%points.length];
    const angle=Math.atan2(next.x-p.x,next.z-p.z);
    const side=i%2?1:-1;
    const x=p.x+Math.cos(angle)*side*(track.width*.5+7.2);
    const z=p.z-Math.sin(angle)*side*(track.width*.5+7.2);
    box(pc,root,"Road sign support",{x,y:1.65,z},{x:.16,y:3.3,z:.16},guardrailPost);
    const board=box(pc,root,"Road direction sign",
      {x,y:3.15,z},{x:2.25,y:1.12,z:.14},signFace);
    board.setEulerAngles(0,angle*180/Math.PI,0);
    const cap=box(pc,root,"Road sign top trim",
      {x,y:3.74,z},{x:2.28,y:.09,z:.18},reflector);
    cap.setEulerAngles(0,angle*180/Math.PI,0);
  }
  // Low planting beds and stone clusters soften the hard edge of the
  // countryside and lakeside routes without adding expensive dense foliage.
  if(track.district!=="Downtown"){
    const shrubMat=makeMaterial(pc,[.16,.24,.13],0,7);
    for(let i=3;i<points.length;i+=9){
      const p=points[i],side=i%2?1:-1;
      const x=p.x+side*(track.width*.5+10.5),z=p.z+((i%3)-1)*2.6;
      for(let n=0;n<3;n++){
        const shrub=new pc.Entity("Roadside shrub cluster");
        shrub.addComponent("render",{type:"sphere",material:shrubMat});
        shrub.setPosition(x+(n-1)*1.15,.72,z+(n%2)*.65);
        shrub.setLocalScale(1.35,1.05,1.25);
        root.addChild(shrub);
      }
      if(i%18===3){
        box(pc,root,"Landscape stone",{x:x+2.1,y:.42,z:z-1.4},
          {x:1.7,y:.78,z:1.35},rock);
      }
    }
  }

  // Start/finish gantry and grid markings.
  const start=sampleCircuit(track,0);
  const yaw=start.tangent*180/Math.PI;
  const gate=new pc.Entity("Start finish gantry");
  gate.setPosition(start.x,start.y,start.z);gate.setEulerAngles(0,yaw,0);root.addChild(gate);
  box(pc,gate,"Start gantry left",{x:-track.width*.62,y:3,z:0},{x:.35,y:6,z:.35},line);
  box(pc,gate,"Start gantry right",{x:track.width*.62,y:3,z:0},{x:.35,y:6,z:.35},line);
  box(pc,gate,"Start gantry beam",{x:0,y:5.8,z:0},{x:track.width*1.3,y:.4,z:.4},line);
  const pedestrians=[];
  if(track.district==="Modern City"){
    // Three distinct, textured CC0 human characters. Each GLB includes a
    // 56-bone rig plus idle and walk clips; LOD1 is selected for mobile use.
    // Assets are pinned to immutable v1 URLs and shared across the crowd.
    const pedestrianAssets=[
      {url:"https://tevy.dev/models/casual-walker/v1/lod1.glb",label:"Casual Walker"},
      {url:"https://tevy.dev/models/hiker/v1/lod1.glb",label:"Hiker"},
      {url:"https://tevy.dev/models/dog-walker/v1/lod1.glb",label:"Dog Walker"}
    ];
    pedestrianAssets.forEach((spec,variant)=>{
      app.assets.loadFromUrl(spec.url,"container",(error,asset)=>{
        if(error||!asset?.resource){
          console.error("KENNIX human character failed to load:",spec.label,error);
          return;
        }
        const clips=asset.resource.animations||[];
        const idle=clips.find(clip=>/idle/i.test(clip.resource?.name||clip.name||""));
        const walk=clips.find(clip=>/walk/i.test(clip.resource?.name||clip.name||""));
        const idleTrack=idle?.resource||idle;
        const walkTrack=walk?.resource||walk;
        if(!walkTrack){
          console.error("KENNIX human character has no walk clip:",spec.label);
          return;
        }
        pedestrians.filter((person,index)=>index%pedestrianAssets.length===variant).forEach(person=>{
          const model=asset.resource.instantiateRenderEntity();
          model.name=spec.label+" rigged pedestrian";
          model.findComponents("render").forEach(component=>{
            component.castShadows=true;component.receiveShadows=true;
          });
          model.addComponent("anim",{activate:true});
          if(idleTrack)model.anim.assignAnimation("Idle",idleTrack);
          model.anim.assignAnimation("Walk",walkTrack);
          model.anim.baseLayer.play(idle?"Idle":"Walk");
          person.entity.addChild(model);
          person.model=model;person.anim=model.anim;
          person.idleName=idle?"Idle":"Walk";person.walkName="Walk";
          person.entity.enabled=true;
        });
        console.info("KENNIX human character loaded:",spec.label);
      });
    });
    for(let i=0;i<18;i++){
      const p=sampleCircuit(track,track.length*(i+.35)/18);
      const side=i%2?1:-1;
      const offset=track.width*.5+3.7+(i%3)*.45;
      const person=new pc.Entity("City pedestrian");
      root.addChild(person);
      person.setPosition(p.x+Math.cos(p.tangent)*side*offset,0,p.z-Math.sin(p.tangent)*side*offset);
      person.enabled=false;
      pedestrians.push({entity:person,homeX:person.getPosition().x,homeZ:person.getPosition().z,
        runX:0,runZ:0,phase:i*.8,downUntil:0,model:null,anim:null,
        idleName:"Idle",walkName:"Walk",moving:false});
    }
  }
  const rainMaterial=makeMaterial(pc,[.62,.72,.82],.05,70);
  rainMaterial.opacity=.38;rainMaterial.blendType=pc.BLEND_NORMAL;rainMaterial.depthWrite=false;rainMaterial.update();
  const rainDrops=[];
  for(let i=0;i<54;i++)rainDrops.push(box(pc,root,"Rain streak",{x:0,y:-100,z:0},{x:.018,y:.42,z:.018},rainMaterial));
  return {root, road, edge, trafficSignalGroups, buildingColliders, pedestrians, sun, skyMaterial, rainDrops, scene:app.scene, weather: atmosphere.weather || "clear", timeOfDay: timePreset};
}

// Slow day/night cycle and occasional rain, using a fixed particle pool.
export function updateCircuitAtmosphere(visuals, elapsed, playerPosition) {
  if(!visuals)return;
  const daylightByTime={morning:.68,noon:1,evening:.32,night:.018,day:.92,dusk:.42};
  const daylight=daylightByTime[visuals.timeOfDay]??1;
  const dusk=visuals.timeOfDay==="evening"||visuals.timeOfDay==="dusk"?1:0;
  const rainPhase=visuals.weather==="rain"||visuals.weather==="storm";
  const fogPhase=visuals.weather==="fog"||visuals.weather==="storm";
  const storm=visuals.weather==="storm";
  if(visuals.sun?.light){
    visuals.sun.light.intensity=(.06+daylight*1.08+dusk*.12)*(storm?.68:1);
    visuals.sun.light.color.set(1,.58+daylight*.34,.38+daylight*.48);
    visuals.sun.setEulerAngles(visuals.timeOfDay==="night"?-8:dusk?12:visuals.timeOfDay==="morning"?28:68,32,0);
  }
  if(visuals.skyMaterial){visuals.skyMaterial.emissiveIntensity=visuals.timeOfDay==="night"?.42:visuals.timeOfDay==="evening"?.58:.68;visuals.skyMaterial.update();}
  if(visuals.road){
    visuals.road.metalness=.08+(rainPhase?.38:0);
    visuals.road.shininess=24+(rainPhase?58:0);
    visuals.road.clearCoat=rainPhase?.48:0;
    visuals.road.clearCoatGloss=rainPhase?.88:0;
    visuals.road.update();
  }
  const center=playerPosition||{x:0,z:0};
  visuals.rainDrops?.forEach((drop,index)=>{
    drop.enabled=rainPhase;
    if(!rainPhase)return;
    drop.setPosition(center.x+Math.sin(index*17.13+(elapsed||0)*.7)*24,
      2+((index*7.31+(elapsed||0)*13)%17),
      center.z+Math.cos(index*11.71+(elapsed||0)*.55)*24);
  });
  const world=visuals.scene;
  if(world){
    const dim=visuals.timeOfDay==="night";
    const rainFog=rainPhase?.06:0;
    world.ambientLight.set(.075+daylight*.19-rainFog,.085+daylight*.2-rainFog*.8,.13+daylight*.22-rainFog*.6);
    world.fog.color.set(dim?.018:.12+daylight*.28,dim?.028:.15+daylight*.31,dim?.055:.22+daylight*.34);
    world.fog.start=fogPhase?38:rainPhase?85:170;
    world.fog.end=fogPhase?210:rainPhase?330:620;
  }
}

// Pedestrians react to approaching cars, flee toward the pavement and recover
// after a low-detail contact response. No graphic injury is depicted.
export function updateCityPedestrians(visuals, race, dt) {
  if(!visuals?.pedestrians?.length||!race)return;
  const cars=race.cars.filter(car=>!car.completed);
  const now=race.elapsed||0;
  for(const person of visuals.pedestrians){
    const pos=person.entity.getPosition();
    let nearest=null,nearestDistance=Infinity;
    for(const car of cars){
      const dx=pos.x-car.x,dz=pos.z-car.z;
      const distance=Math.hypot(dx,dz);
      const forward=Math.sin(car.heading)*dx+Math.cos(car.heading)*dz;
      if(forward>-2&&forward<18&&distance<nearestDistance){nearest=car;nearestDistance=distance;}
    }
    if(person.downUntil>now){
      if(person.anim)person.anim.speed=0;
      continue;
    }
    person.entity.enabled=!!person.model;
    if(nearest&&nearestDistance<13){
      const dx=pos.x-nearest.x,dz=pos.z-nearest.z;
      const length=Math.max(.01,Math.hypot(dx,dz));
      person.runX=dx/length;person.runZ=dz/length;
    }else{
      person.runX+=(person.homeX-pos.x)*dt*.45;
      person.runZ+=(person.homeZ-pos.z)*dt*.45;
    }
    const run=Math.hypot(person.runX,person.runZ);
    const fleeing=!!(nearest&&nearestDistance<13);
    if(run>.01){
      const speed=fleeing?3.8:1.05;
      const nx=person.runX/run,nz=person.runZ/run;
      person.entity.setPosition(pos.x+nx*speed*dt,0,pos.z+nz*speed*dt);
      person.entity.setEulerAngles(0,Math.atan2(nx,nz)*180/Math.PI,0);
    }
    if(person.anim){
      const moving=run>.12;
      const state=moving?person.walkName:person.idleName;
      if(person.anim.baseLayer.activeState!==state)person.anim.baseLayer.play(state);
      person.anim.speed=moving?(fleeing?2.5:1):1;
    }
    if(nearest&&nearestDistance<1.55){
      nearest.speed*=.48;
      nearest.lateralVelocity*=.35;
      person.downUntil=now+1.1;
      if(person.anim)person.anim.speed=0;
      race.events.push({type:"pedestrian-contact",carId:nearest.id,time:race.raceTime});
    }
  }
}

// A 16-second signal cycle: green traffic, amber clearance, then red traffic
// while pedestrians receive the crossing phase. Lens objects are toggled, not
// rebuilt, so this adds no per-frame geometry allocation.
export function updateCircuitSignals(visuals, elapsed) {
  const phase=((elapsed||0)%16);
  (visuals?.trafficSignalGroups||[]).forEach(({lenses,offset})=>{
    const local=(phase+offset)%16;
    const active=local<7?2:local<8.2?1:0;
    lenses.forEach((lens,index)=>{lens.enabled=index===active;});
  });
}

export function createCircuitVehicles(pc, app, track, race, playerVehicleKind = "sedan", onAssetProgress = () => {}) {
  const parent = new pc.Entity("Circuit realistic vehicle fleet");
  app.root.addChild(parent);
  const scene = { parent, vehicles: [], destroyed: false };
  const vehicles = race.cars.map((car, index) => ({
    car,
    visual: { root: new pc.Entity("Race vehicle " + (index + 1)), model: null, wheels: [], frontWheels: [], wheelSpin: 0 }
  }));
  scene.vehicles = vehicles;
  let settledAssets = 0;
  const reportAsset = (error) => { settledAssets++; onAssetProgress(settledAssets, vehicles.length, error || null); };
  vehicles.forEach(({ visual, car }, index) => {
    parent.addChild(visual.root);
    const playerAssetByKind = {
      sedan: RACE_VEHICLE_ASSETS[1],
      suv: RACE_VEHICLE_ASSETS[2],
      crossover: RACE_VEHICLE_ASSETS[2],
      familySUV: RACE_VEHICLE_ASSETS[2],
      pickup: RACE_VEHICLE_ASSETS[2],
      offroad: RACE_VEHICLE_ASSETS[2],
      hyper: RACE_VEHICLE_ASSETS[3]
    };
    const spec = car.isPlayer
      ? (playerAssetByKind[playerVehicleKind] || RACE_VEHICLE_ASSETS[0])
      : (RACE_VEHICLE_ASSETS.find(asset => asset.url.includes("/" + (car.vehicleModel || "") + ".glb")) ||
         RACE_VEHICLE_ASSETS[(index - 1 + RACE_VEHICLE_ASSETS.length) % RACE_VEHICLE_ASSETS.length]);
    app.assets.loadFromUrl(spec.url, "container", (error, asset) => {
      // A race can be exited while GLB downloads are still in flight. Never
      // attach late assets to a scene that has already been torn down.
      if (scene.destroyed) return;
      if (error || !asset?.resource) {
        console.error("KENNIX race vehicle asset failed to load; using the built-in race car:", spec.name, error);
        const paint = makeMaterial(pc, RACE_PAINTS[index % RACE_PAINTS.length], .58, 82);
        const glass = makeMaterial(pc, [.035,.09,.13], .12, 64);
        const rubber = makeMaterial(pc, [.018,.022,.028], 0, 18);
        const alloy = makeMaterial(pc, [.42,.46,.5], .78, 70);
        const lamp = makeMaterial(pc, [.82,.9,1], .18, 72);
        const localBox = (name, position, scale, material) => {
          const part = new pc.Entity(name);
          part.addComponent("render", { type: "box", material });
          part.setLocalPosition(position.x, position.y, position.z);
          part.setLocalScale(scale.x, scale.y, scale.z);
          visual.root.addChild(part);
          return part;
        };
        localBox("Fallback race chassis", {x:0,y:.48,z:0}, {x:1.9,y:.48,z:4.35}, paint);
        localBox("Fallback race bonnet", {x:0,y:.72,z:1.22}, {x:1.72,y:.12,z:1.28}, paint);
        localBox("Fallback race cabin", {x:0,y:.91,z:-.12}, {x:1.48,y:.72,z:1.72}, glass);
        localBox("Fallback race roof", {x:0,y:1.29,z:-.16}, {x:1.5,y:.1,z:1.62}, paint);
        localBox("Fallback front splitter", {x:0,y:.25,z:2.17}, {x:1.98,y:.12,z:.24}, alloy);
        localBox("Fallback rear diffuser", {x:0,y:.25,z:-2.12}, {x:1.86,y:.12,z:.2}, alloy);
        for (const side of [-1,1]) {
          for (const z of [-1.35,1.38]) {
            const wheel = new pc.Entity("Fallback race tyre");
            wheel.addComponent("render", {type:"cylinder",material:rubber});
            wheel.setLocalPosition(side*.94,.37,z);
            wheel.setLocalScale(.31,.22,.66);
            wheel.setLocalEulerAngles(0,0,90);
            visual.root.addChild(wheel);
            const rim = new pc.Entity("Fallback alloy rim");
            rim.addComponent("render",{type:"cylinder",material:alloy});
            rim.setLocalPosition(side*1.055,.37,z);
            rim.setLocalScale(.19,.08,.42);
            rim.setLocalEulerAngles(0,0,90);
            visual.root.addChild(rim);
          }
          localBox("Fallback LED headlamp", {x:side*.61,y:.65,z:2.19}, {x:.42,y:.1,z:.035}, lamp);
        }
        visual.model = null;
        visual.wheels = [];
        visual.frontWheels = [];
        reportAsset(error || new Error(spec.name + " unavailable; fallback vehicle loaded."));
        return;
      }
      const attached = attachRealVehicle(pc, asset.resource, visual.root, spec.name, index);
      visual.model = attached.model;
      visual.modelBaseY = attached.model.getLocalPosition().y;
      visual.wheels = attached.wheels;
      visual.frontWheels = attached.frontWheels;
      visual.wheelRestAngles = attached.wheelRestAngles;
      visual.steeringWheel = attached.steeringWheel;
      visual.steeringRestAngles = attached.steeringRestAngles;
      console.info("KENNIX realistic race vehicle loaded:", spec.name);
      reportAsset(null);
    });
  });
  return scene;
}

export function updateCircuitVehicles(visuals, race, dt) {
  visuals.vehicles.forEach(({ car, visual }) => {
    const surface = sampleCircuit(race.track, car.progress);
    // The asphalt ribbon is built at sample.y + 0.135 m. Keep the vehicle
    // origin aligned with that rendered surface instead of placing it below
    // the road, which made the tyres and chassis look partially sunken.
    visual.root.setPosition(car.x, surface.y + .16, car.z);
    visual.root.setEulerAngles(0, car.heading * 180 / Math.PI, 0);
    // Spring/damper response is represented visually on the imported chassis;
    // the wheel assemblies remain attached to the suspension pivots.
    if(visual.model){
      const heave=clamp(car.suspensionHeave||0,-.12,.12);
      const pitch=clamp(car.suspensionPitch||0,-.055,.055);
      const roll=clamp(car.suspensionRoll||0,-.065,.065);
      visual.model.setLocalPosition(0,(visual.modelBaseY||0)+heave,0);
      visual.model.setLocalEulerAngles(pitch*180/Math.PI,0,roll*180/Math.PI);
    }
    // Wheel spin is distance/speed based, so it remains frame-rate independent.
    visual.wheelSpin = (visual.wheelSpin || 0) + car.speed * dt * 34;
    const steerDegrees = clamp(car.steering || 0, -.48, .48) * 180 / Math.PI;
    if(visual.steeringWheel&&visual.steeringRestAngles){
      visual.steeringWheel.setLocalEulerAngles(
        visual.steeringRestAngles.x,
        visual.steeringRestAngles.y,
        visual.steeringRestAngles.z-steerDegrees*2.1
      );
    }
    visual.wheels.forEach(wheel => {
      const isFront = visual.frontWheels.includes(wheel);
      const rest = visual.wheelRestAngles?.get(wheel);
      const baseX = rest?.x || 0;
      const baseY = rest?.y || 0;
      const baseZ = rest?.z || 0;
      wheel.setLocalEulerAngles(
        baseX + visual.wheelSpin * 180 / Math.PI,
        baseY + (isFront ? steerDegrees : 0),
        baseZ
      );
    });
  });
}

export function destroyCircuitScene(scene) {
  if (!scene || scene.destroyed) return;
  scene.destroyed = true;
  if (scene.parent && !scene.parent._destroyed) scene.parent.destroy();
}
