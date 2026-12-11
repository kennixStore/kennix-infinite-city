import { sampleCircuit } from "./racing-core.js";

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
  { name: "Sport Coupe", url: "/models/vehicles/sport-coupe.glb" },
  { name: "Luxury Sedan", url: "/models/vehicles/sedan.glb" },
  { name: "Performance SUV", url: "/models/vehicles/suv.glb" },
  { name: "Mid-Engine Sports", url: "/models/vehicles/mid-engine-sports.glb" }
];

function cloneRaceMaterials(entity) {
  entity.findComponents("render").forEach(component => {
    component.castShadows = true;
    component.receiveShadows = true;
    component.meshInstances.forEach(instance => {
      instance.castShadow = true;
      instance.receiveShadow = true;
      if (!instance.material) return;
      const material = instance.material.clone();
      material.clearCoat = Math.max(material.clearCoat || 0, .28);
      material.clearCoatGloss = .82;
      material.update();
      instance.material = material;
    });
  });
}

function attachRealVehicle(resource, parent, name) {
  const model = resource.instantiateRenderEntity({ castShadows: true });
  model.name = name;
  // tevy vehicle assets are authored at real-world scale, Y-up, front +Z.
  // The race chassis uses the same front-facing convention as the original rig.
  model.setLocalScale(1, 1, 1);
  // Bundled GLBs face local +Z, the same forward axis used by the race core.
  model.setLocalPosition(0, 0, 0);
  parent.addChild(model);
  cloneRaceMaterials(model);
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
  return { model, wheels, frontWheels };
}

export function createCircuitVisuals(pc, app, track) {
  const root = new pc.Entity("Circuit environment — " + track.name);
  app.root.addChild(root);
  const road = makeMaterial(pc,[.105,.108,.11],0,18);
  const edge = makeMaterial(pc,[.38,.39,.37],.02,20);
  const grass = makeMaterial(pc,track.district==="Lakeside"?[.19,.27,.20]:track.district==="Countryside"?[.24,.29,.17]:[.27,.28,.25],0,9);
  const line = makeMaterial(pc,[.78,.75,.66],0,22);
  const water = makeMaterial(pc,[.075,.19,.23],.12,58);
  const rock = makeMaterial(pc,[.29,.29,.27],.02,14);
  const concrete = makeMaterial(pc,[.43,.43,.40],.02,24);
  const foliage = makeMaterial(pc,[.12,.20,.11],0,8);
  const soil = makeMaterial(pc,[.29,.24,.17],0,7);
  const sun = new pc.Entity("Natural daylight");
  sun.addComponent("light",{type:"directional",color:new pc.Color(1,.91,.78),intensity:1.55,castShadows:true,shadowResolution:2048,normalOffsetBias:.04});
  sun.setEulerAngles(42,32,0);
  root.addChild(sun);
  app.scene.ambientLight = new pc.Color(.38,.42,.48);
  app.scene.fog.type = pc.FOG_LINEAR;
  app.scene.fog.color = new pc.Color(.57,.66,.73);
  app.scene.fog.start = 170;
  app.scene.fog.end = 620;
  const points = track.samples;
  // Procedural atmospheric sky: a soft horizon gradient, not a flat empty void.
  const skyCanvas = document.createElement("canvas");
  skyCanvas.width = 512; skyCanvas.height = 256;
  const skyContext = skyCanvas.getContext("2d");
  const skyGradient = skyContext.createLinearGradient(0,0,0,256);
  skyGradient.addColorStop(0,"#52718e");
  skyGradient.addColorStop(.48,"#a8bdc8");
  skyGradient.addColorStop(.82,"#e5c7a2");
  skyGradient.addColorStop(1,"#a2a99c");
  skyContext.fillStyle = skyGradient; skyContext.fillRect(0,0,512,256);
  const skyTexture = new pc.Texture(app.graphicsDevice,{width:512,height:256,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
  skyTexture.name = "KENNIX race atmospheric sky";
  skyTexture.setSource(skyCanvas);
  const skyMaterial = new pc.StandardMaterial();
  skyMaterial.diffuse = new pc.Color(1,1,1);
  skyMaterial.emissive = new pc.Color(.8,.86,.92);
  skyMaterial.emissiveMap = skyTexture;
  skyMaterial.emissiveIntensity = .82;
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
    if(i%4===0){
      const center={x:(a.x+b.x)/2,y:(a.y+b.y)/2+.13,z:(a.z+b.z)/2};
      const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
      const angle=Math.atan2(dx,dz);
      for(const side of [-1,1]){
        const x=center.x+Math.cos(angle)*side*(track.width*.5+.9);
        const z=center.z-Math.sin(angle)*side*(track.width*.5+.9);
        const curb=box(pc,root,"Circuit kerb",{x,y:center.y,z},
          {x:1.05,y:.18,z:Math.max(1,len+1)},line);
        curb.setEulerAngles(0,angle*180/Math.PI,0);
      }
      // Lane dashes are placed near the centre line, not on every segment.
      const dash=box(pc,root,"Circuit centre dash",center,
        {x:.13,y:.025,z:Math.max(1,len*.38)},line);
      dash.setEulerAngles(0,angle*180/Math.PI,0);
    }
  }
  // District-specific visual identity with lightweight geometry.
  const bounds=points.reduce((b,p)=>({
    minX:Math.min(b.minX,p.x),maxX:Math.max(b.maxX,p.x),
    minZ:Math.min(b.minZ,p.z),maxZ:Math.max(b.maxZ,p.z)
  }),{minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity});
  box(pc,root,"Circuit landscape",
    {x:(bounds.minX+bounds.maxX)/2,y:-1.2,z:(bounds.minZ+bounds.maxZ)/2},
    {x:bounds.maxX-bounds.minX+240,y:.5,z:bounds.maxZ-bounds.minZ+240},grass);
  if(track.district==="Lakeside"){
    box(pc,root,"Lakeside water",{x:bounds.maxX+55,y:-.5,z:(bounds.minZ+bounds.maxZ)/2},
      {x:110,y:.3,z:bounds.maxZ-bounds.minZ+150},water);
    for(let i=0;i<12;i++){
      const z=bounds.minZ-35+i*14;
      box(pc,root,"Lakeside rock",{x:bounds.maxX+4,y:.1,z},{x:3,y:1.8,z:5},rock);
    }
  } else if(track.district==="Countryside"){
    for(let i=0;i<26;i++){
      const p=points[(i*7)%points.length];
      const tree=new pc.Entity("Countryside tree");
      root.addChild(tree);
      box(pc,tree,"Tree trunk",{x:0,y:1.35,z:0},{x:.34,y:2.7,z:.34},soil);
      const crown=new pc.Entity("Tree crown");
      crown.addComponent("render",{type:"sphere",material:foliage});
      crown.setLocalPosition(0,3.6,0);crown.setLocalScale(3.2+(i%3)*.35,3.5+(i%4)*.25,3.2+(i%2)*.4);tree.addChild(crown);
      tree.setPosition(p.x+30+(i%4)*8,0,p.z+26);
    }
  } else {
    for(let i=0;i<16;i++){
      const p=points[(i*5)%points.length];
      const h=12+(i%5)*7;
      box(pc,root,"Downtown race tower",{x:p.x+28,y:h/2,z:p.z+22},
        {x:8+(i%3)*3,y:h,z:9},i%2?concrete:rock);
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
  return {root, road, edge};
}

export function createCircuitVehicles(pc, app, track, race) {
  const parent = new pc.Entity("Circuit realistic vehicle fleet");
  app.root.addChild(parent);
  const vehicles = race.cars.map((car, index) => ({
    car,
    visual: { root: new pc.Entity("Race vehicle " + (index + 1)), model: null, wheels: [], frontWheels: [], wheelSpin: 0 }
  }));
  vehicles.forEach(({ visual }, index) => {
    parent.addChild(visual.root);
    const spec = RACE_VEHICLE_ASSETS[index % RACE_VEHICLE_ASSETS.length];
    app.assets.loadFromUrl(spec.url, "container", (error, asset) => {
      if (error || !asset?.resource) {
        console.error("KENNIX race vehicle asset failed to load:", spec.name, error);
        visual.root.enabled = false;
        return;
      }
      const attached = attachRealVehicle(asset.resource, visual.root, spec.name);
      visual.model = attached.model;
      visual.wheels = attached.wheels;
      visual.frontWheels = attached.frontWheels;
      console.info("KENNIX realistic race vehicle loaded:", spec.name);
    });
  });
  return { parent, vehicles };
}

export function updateCircuitVehicles(visuals, race, dt) {
  visuals.vehicles.forEach(({ car, visual }) => {
    const surface = sampleCircuit(race.track, car.progress);
    visual.root.setPosition(car.x, surface.y + .04, car.z);
    visual.root.setEulerAngles(0, car.heading * 180 / Math.PI, 0);
    // Wheel spin is distance/speed based, so it remains frame-rate independent.
    visual.wheelSpin = (visual.wheelSpin || 0) + car.speed * dt * 34;
    const steerDegrees = clamp(car.steering || 0, -.48, .48) * 180 / Math.PI;
    visual.wheels.forEach(wheel => {
      const isFront = visual.frontWheels.includes(wheel);
      wheel.setLocalEulerAngles(
        visual.wheelSpin * 180 / Math.PI,
        isFront ? steerDegrees : 0,
        0
      );
    });
  });
}

export function destroyCircuitScene(scene) {
  if(scene?.root&&!scene.root._destroyed)scene.root.destroy();
}
