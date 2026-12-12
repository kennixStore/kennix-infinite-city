import * as pc from "playcanvas";
import { meshoptInitialize, basisInitialize } from "playcanvas";
import { MeshoptDecoder } from "meshoptimizer";
import "./style.css";
import { backendConfigured, createPlayerAccount, signInPlayer, signOutPlayer, getPlayerSession, savePlayerProgress, loadPlayerProgress, getKXBalance, transferKX, requestPasswordReset, updatePlayerPassword, updatePlayerDisplayName } from "./backend.js";
import { joinCityRoom } from "./multiplayer.js";
import { startRoomVoice } from "./voice-chat.js";
import { createConnectedWorld } from "./world-districts.js";
import { DEFAULT_CIRCUITS, buildCircuit, createRace, stepRace, getRaceSnapshot, gripLimitedYawRate } from "./racing-core.js";
import { VEHICLE_UPGRADES, MAX_UPGRADE_LEVEL, sanitizeUpgradeLevels, upgradeCost, calculateUpgradedStats } from "./vehicle-upgrades.js";
import { createCircuitVisuals, createCircuitVehicles, updateCircuitVehicles, updateCircuitSignals, updateCityPedestrians, updateCircuitAtmosphere, destroyCircuitScene } from "./racing-scene.js";
import { createMobileResolutionController } from "./mobile-performance.js";
import { createVisualQualityProfile, shouldRenderVisualAsset, shouldCastVisualAssetShadow, setVisualAssetShadowState } from "./visual-quality.js";

// Register mesh and texture decoders before any external GLB starts loading.
meshoptInitialize({ decoder: MeshoptDecoder });
basisInitialize({
 glueUrl: "https://raw.githubusercontent.com/playcanvas/engine/v2.24.2/examples/assets/wasm/basis/basis.wasm.js",
 wasmUrl: "https://raw.githubusercontent.com/playcanvas/engine/v2.24.2/examples/assets/wasm/basis/basis.wasm.wasm",
 fallbackUrl: "https://raw.githubusercontent.com/playcanvas/engine/v2.24.2/examples/assets/wasm/basis/basis.js"
});

const canvas = document.querySelector("#application");

// Intro video disabled: the opening is handled by one clean lightweight screen.
// On-device diagnostics: surface WebGL/runtime failures directly in the game
// instead of leaving players with an unexplained empty canvas.
const runtimeNotice=document.createElement("div");
runtimeNotice.id="runtime-notice";
runtimeNotice.setAttribute("role","status");
runtimeNotice.innerHTML="<strong>KENNIX is starting…</strong><span>Preparing Nova City.</span>";
document.querySelector("#game-stage")?.appendChild(runtimeNotice);
function showRuntimeNotice(title,detail){
 runtimeNotice.innerHTML="<strong>"+String(title).replace(/[<>]/g,"")+"</strong><span>"+String(detail).replace(/[<>]/g,"")+"</span>";
 runtimeNotice.classList.add("visible");
}
window.addEventListener("error",event=>{
 showRuntimeNotice("GAME ERROR",event.message||"A browser error stopped the game. Refresh and try again.");
});
window.addEventListener("unhandledrejection",event=>{
 const reason=event.reason;
 const message=reason?.message||String(reason||"A background task failed.");
 // Basis-compressed texture variants are optional. If a model has no Basis
 // decoder available, PlayCanvas can continue with its regular texture data;
 // do not misreport this asset warning as a fatal game-startup failure.
 if(message.includes("Basis module not found") && message.includes("basis texture variant will not be loaded")){
  console.warn("KENNIX optional Basis texture variant skipped; continuing with the regular texture fallback.",message);
  return;
 }
 showRuntimeNotice("GAME STARTUP ERROR",message);
});
// Android-first graphics profile: avoid rendering more pixels and shadow
// cascades than mobile GPUs can sustain. Players can still choose Balanced
// from the in-game graphics setting.
const mobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && window.innerWidth < 1100);
const deviceMemoryGB = Number(navigator.deviceMemory || 0);
const logicalCores = Number(navigator.hardwareConcurrency || 0);
const lowEndMobile = mobileDevice &&
  ((deviceMemoryGB > 0 && deviceMemoryGB <= 4) || (logicalCores > 0 && logicalCores <= 6));
const savedGraphicsQuality = localStorage.getItem("kxic-quality");
const initialGraphicsQuality = savedGraphicsQuality ||
  (lowEndMobile ? "performance" : "balanced");
const performanceGraphics = initialGraphicsQuality === "performance";
const mobilePixelRatioCap = performanceGraphics ? 1 : 1.35;
const desktopPixelRatioCap = performanceGraphics ? 1 : 1.75;
const app = new pc.Application(canvas, {
  graphicsDeviceOptions: { antialias: !lowEndMobile, alpha: false },
  mouse: new pc.Mouse(canvas),
  touch: new pc.TouchDevice(canvas)
});

// Keep the PlayCanvas drawing buffer matched to the *settled* visible
// viewport. Android browsers often animate the address/navigation bars and
// report intermediate dimensions for a short time after rotating.
const gameStage = document.querySelector("#game-stage");
app.setCanvasFillMode(pc.FILLMODE_NONE);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, mobileDevice ? mobilePixelRatioCap : desktopPixelRatioCap);
let canvasResizeFrame=0,canvasResizeTimer=0,lastCanvasSize="";
function syncGameViewport(){
  const vv=window.visualViewport;
  const width=Math.max(1,Math.round(vv?.width||window.innerWidth||gameStage.clientWidth));
  const height=Math.max(1,Math.round(vv?.height||window.innerHeight||gameStage.clientHeight));
  document.documentElement.style.setProperty("--game-viewport-width",width+"px");
  document.documentElement.style.setProperty("--game-viewport-height",height+"px");
  const rect=gameStage.getBoundingClientRect();
  const stageWidth=Math.max(1,Math.round(rect.width||width));
  const stageHeight=Math.max(1,Math.round(rect.height||height));
  const size=stageWidth+"x"+stageHeight;
  if(size!==lastCanvasSize){
    lastCanvasSize=size;
    app.resizeCanvas(stageWidth,stageHeight);
  }
}
function resizeGameCanvas(){
  cancelAnimationFrame(canvasResizeFrame);
  canvasResizeFrame=requestAnimationFrame(()=>requestAnimationFrame(syncGameViewport));
  clearTimeout(canvasResizeTimer);
  canvasResizeTimer=setTimeout(()=>requestAnimationFrame(syncGameViewport),260);
}
const gameStageObserver=new ResizeObserver(resizeGameCanvas);
gameStageObserver.observe(gameStage);
window.addEventListener("resize",resizeGameCanvas,{passive:true});
window.addEventListener("orientationchange",()=>{resizeGameCanvas();setTimeout(resizeGameCanvas,180);setTimeout(resizeGameCanvas,650)},{passive:true});
window.visualViewport?.addEventListener("resize",resizeGameCanvas,{passive:true});
window.addEventListener("fullscreenchange",resizeGameCanvas,{passive:true});
requestAnimationFrame(resizeGameCanvas);
app.scene.ambientLight = new pc.Color(0.58, 0.62, 0.68);
// PlayCanvas 2.x stores fog parameters in a read-only FogParams object.
// Configure its fields rather than assigning the old Engine 1 scene setters.
app.scene.fog.type = pc.FOG_LINEAR;
app.scene.fog.color = new pc.Color(0.66, 0.78, 0.9);
app.scene.fog.start = 185;
app.scene.fog.end = 700;

const makeMat = (rgb, metalness = 0, roughness = 0.65) => {
  const m = new pc.StandardMaterial();
  m.diffuse = new pc.Color(...rgb);
  m.metalness = metalness;
  m.shininess = (1 - roughness) * 100;
  m.update();
  return m;
};

const mats = {
  ground: makeMat([0.16, 0.29, 0.12]),
  asphalt: makeMat([0.19, 0.20, 0.21]),
  concrete: makeMat([0.49, 0.49, 0.46]),
  curb: makeMat([0.59, 0.6, 0.55]),
  paint: makeMat([1, 0.82, 0.28]),
  white: makeMat([0.88, 0.88, 0.82]),
  glass: makeMat([0.055, 0.13, 0.2], 0.35, 0.2),
  windowLit: makeMat([0.72, 0.58, 0.32]),
  dark: makeMat([0.025, 0.03, 0.04]),
  metal: makeMat([0.25, 0.29, 0.32], 0.75, 0.25),
  tree: makeMat([0.09, 0.34, 0.12]),
  trunk: makeMat([0.25, 0.15, 0.09]),
  body: makeMat([0.035, 0.07, 0.12], 0.82, 0.18),
  trim: makeMat([0.012, 0.016, 0.02], 0.3, 0.25),
  red: makeMat([0.82, 0.035, 0.02]),
  headlight: makeMat([0.85, 0.83, 0.62])
};
// Architectural glazing uses a polished clear-coat finish so window panes
// catch tighter highlights from the sun and sky instead of reading as flat blue.
// Glass is a dielectric surface: restrained tint and clear highlights,
 // rather than a metallic blue/plastic finish.
mats.glass.metalness = 0.02;
mats.glass.shininess = 76;
mats.glass.clearCoat = 0.58;
mats.glass.clearCoatGloss = 0.9;
mats.glass.specular = new pc.Color(0.78, 0.88, 1);
mats.glass.update();

// Warm interior lights become visibly emissive after sunset.
mats.windowLit.emissive = new pc.Color(1, 0.58, 0.27);
mats.windowLit.emissiveIntensity = 0;
mats.windowLit.update();

 
// Procedural, tileable surface maps add material detail without large external downloads.
function createSurfaceTexture(kind) {
  const canvas=document.createElement("canvas");canvas.width=256;canvas.height=256;
  const ctx=canvas.getContext("2d");
  const base=kind==="asphalt"?"#454a50":kind==="concrete"?"#777a78":kind==="ground"?"#343d35":"#77736d";
  ctx.fillStyle=base;ctx.fillRect(0,0,256,256);
  let seed=kind==="asphalt"?173:kind==="concrete"?419:kind==="ground"?733:991;
  const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
  for(let i=0;i<2600;i++){
    const v=Math.floor(rand()*34),a=.035+rand()*.11;
    ctx.fillStyle=kind==="asphalt"?`rgba(${v+35},${v+38},${v+42},${a})`:`rgba(${v+100},${v+100},${v+100},${a})`;
    const x=rand()*256,y=rand()*256,size=.4+rand()*2.2;
    ctx.fillRect(x,y,size,size);
  }
  if(kind==="asphalt"){
    ctx.strokeStyle="rgba(9,12,15,.28)";ctx.lineWidth=1;
    for(let i=0;i<12;i++){let x=rand()*256,y=rand()*256;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+(rand()-.5)*28,y+(rand()-.5)*20);ctx.stroke();}
    ctx.fillStyle="rgba(8,11,14,.12)";
    for(let i=0;i<9;i++){ctx.beginPath();ctx.ellipse(rand()*256,rand()*256,4+rand()*12,2+rand()*5,rand()*3,0,Math.PI*2);ctx.fill();}
  }else if(kind==="concrete"){
    ctx.strokeStyle="rgba(35,39,40,.16)";ctx.lineWidth=1;
    for(let y=32;y<256;y+=64){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(256,y);ctx.stroke();}
  }else if(kind==="facade"){
    // Layered architectural surface: fine mineral grain, tonal variation,
    // subtle rain staining and believable panel joints rather than a bright grid.
    for(let i=0;i<34;i++){
      const x=rand()*256,w=2+rand()*13,a=.012+rand()*.035;
      ctx.fillStyle=`rgba(24,29,32,${a})`;ctx.fillRect(x,0,w,256);
    }
    for(let i=0;i<90;i++){
      const x=rand()*256,y=rand()*256,r=3+rand()*22;
      ctx.fillStyle=`rgba(220,216,205,${.012+rand()*.025})`;
      ctx.beginPath();ctx.ellipse(x,y,r,r*(.25+rand()*.7),rand()*.4,0,Math.PI*2);ctx.fill();
    }
    ctx.strokeStyle="rgba(20,25,29,.24)";ctx.lineWidth=1.4;
    for(let x=0;x<=256;x+=64){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,256);ctx.stroke();}
    ctx.strokeStyle="rgba(235,230,218,.12)";ctx.lineWidth=.8;
    for(let x=2;x<=256;x+=64){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,256);ctx.stroke();}
    ctx.strokeStyle="rgba(22,27,30,.16)";ctx.lineWidth=1;
    for(let y=48;y<=256;y+=64){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(256,y);ctx.stroke();}
    for(let i=0;i<24;i++){
      const x=Math.floor(rand()*4)*64+rand()*5,y=rand()*220,len=8+rand()*32;
      ctx.strokeStyle=`rgba(28,32,34,${.025+rand()*.045})`;ctx.lineWidth=.6+rand()*.8;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+(rand()-.5)*1.5,y+len);ctx.stroke();
    }
  }
  const texture=new pc.Texture(app.graphicsDevice,{width:256,height:256,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
  texture.name="KENNIX "+kind+" surface";texture.addressU=pc.ADDRESS_REPEAT;texture.addressV=pc.ADDRESS_REPEAT;texture.setSource(canvas);
  return texture;
}
const surfaceMaps={
  asphalt:createSurfaceTexture("asphalt"),
  concrete:createSurfaceTexture("concrete"),
  ground:createSurfaceTexture("ground"),
  facade:createSurfaceTexture("facade")
};
function applySurface(material,texture,tilesX=1,tilesY=1){
  material.diffuseMap=texture;material.diffuseMapTiling=new pc.Vec2(tilesX,tilesY);material.update();
}
applySurface(mats.asphalt,surfaceMaps.asphalt,2,72);
applySurface(mats.concrete,surfaceMaps.concrete,2,64);
applySurface(mats.ground,surfaceMaps.ground,22,36);

// Small procedural normal maps give asphalt, concrete and facade materials
// lighting response instead of relying on flat diffuse colour alone.
function createDetailNormal(kind){
 const size=128,canvas=document.createElement("canvas");canvas.width=size;canvas.height=size;
 const ctx=canvas.getContext("2d"),img=ctx.createImageData(size,size),height=new Float32Array(size*size);
 let seed=kind==="asphalt"?271:kind==="concrete"?619:887;
 const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 for(let i=0;i<height.length;i++){
  const grain=rand()-.5;
  height[i]=kind==="asphalt"?grain*.16:kind==="concrete"?grain*.1:grain*.035;
 }
 if(kind==="facade"){
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   if(x%32<2||y%32<2)height[y*size+x]+=.16;
  }
 }
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const at=y*size+x,left=y*size+(x+size-1)%size,right=y*size+(x+1)%size;
  const up=((y+size-1)%size)*size+x,down=((y+1)%size)*size+x;
  const dx=(height[right]-height[left])*3.5,dy=(height[down]-height[up])*3.5;
  const nx=-dx,ny=-dy,nz=1,len=Math.hypot(nx,ny,nz),o=at*4;
  img.data[o]=Math.round((nx/len*.5+.5)*255);
  img.data[o+1]=Math.round((ny/len*.5+.5)*255);
  img.data[o+2]=Math.round((nz/len*.5+.5)*255);
  img.data[o+3]=255;
 }
 ctx.putImageData(img,0,0); const texture=new pc.Texture(app.graphicsDevice,{width:size,height:size,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
 texture.name="KENNIX "+kind+" micro normal";texture.addressU=pc.ADDRESS_REPEAT;texture.addressV=pc.ADDRESS_REPEAT;texture.setSource(canvas);
 return texture;
}
const detailNormals={
 asphalt:createDetailNormal("asphalt"),
 concrete:createDetailNormal("concrete"),
 facade:createDetailNormal("facade")
};
function applyDetailNormal(material,texture,tiling= new pc.Vec2(1,1),strength=.35){
 material.normalMap=texture;
 material.normalMapTiling=tiling;
 material.bumpiness=strength;
 material.update();
}
applyDetailNormal(mats.asphalt,detailNormals.asphalt,new pc.Vec2(2,72),.34);
applyDetailNormal(mats.concrete,detailNormals.concrete,new pc.Vec2(2,64),.2);

 
// Load higher-resolution CC0 PBR scans. Procedural maps above remain as
// immediate fallbacks if a texture is unavailable or the player is offline.
function loadPbrTexture(url, apply){
  app.assets.loadFromUrl(url,"texture",(err,asset)=>{
    if(err || !asset?.resource){
      console.warn("KENNIX PBR texture unavailable; keeping procedural fallback:",url,err);
      return;
    }
    const texture=asset.resource;
    texture.addressU=pc.ADDRESS_REPEAT;
    texture.addressV=pc.ADDRESS_REPEAT;
    texture.minFilter=pc.FILTER_LINEAR_MIPMAP_LINEAR;
    texture.magFilter=pc.FILTER_LINEAR;
    texture.anisotropy=mobileDevice?4:8;
    apply(texture);
  });
}
loadPbrTexture(`${import.meta.env.BASE_URL}textures/pbr/road_Color.jpg`,texture=>{
  mats.asphalt.diffuseMap=texture;
  mats.asphalt.diffuseMapTiling=new pc.Vec2(4,88);
  // Slightly damp asphalt finish: tighter highlights catch headlights and street lamps.
  mats.asphalt.metalness=.018;
  mats.asphalt.shininess=20;
  mats.asphalt.update();
});
loadPbrTexture(`${import.meta.env.BASE_URL}textures/pbr/road_NormalGL.jpg`,texture=>{
  mats.asphalt.normalMap=texture;
  mats.asphalt.normalMapTiling=new pc.Vec2(4,88);
  mats.asphalt.bumpiness=.42;
  mats.asphalt.update();
});
loadPbrTexture(`${import.meta.env.BASE_URL}textures/pbr/concrete_Color.jpg`,texture=>{
  mats.concrete.diffuseMap=texture;
  mats.concrete.diffuseMapTiling=new pc.Vec2(3,68);
  mats.concrete.metalness=0;
  mats.concrete.shininess=8;
  mats.concrete.update();
});
loadPbrTexture(`${import.meta.env.BASE_URL}textures/pbr/concrete_NormalGL.jpg`,texture=>{
  mats.concrete.normalMap=texture;
  mats.concrete.normalMapTiling=new pc.Vec2(3,68);
  mats.concrete.bumpiness=.28;
  mats.concrete.update();
});

function block(name, pos, size, mat, parent = app.root, shape = "box") {
  const e = new pc.Entity(name);
  e.addComponent("render", { type: shape, material: mat });
  e.setLocalPosition(pos[0], pos[1], pos[2]);
  e.setLocalScale(size[0], size[1], size[2]);
  parent.addChild(e);
  return e;
}

function addDriverHands(parent, skinMaterial, sleeveMaterial, rigScale=1) {
  const rig = new pc.Entity("Driver hands and forearms");
  rig.setLocalScale(rigScale,rigScale,rigScale);
  parent.addChild(rig);
  for (const side of [-1, 1]) {
    const forearm = block("Driver forearm", [side*.225,-.105,.065], [.085,.25,.085], sleeveMaterial, rig, "cylinder");
    forearm.setLocalEulerAngles(0,0,side*34);
    block("Driver wrist cuff", [side*.205,-.055,.055], [.09,.075,.09], sleeveMaterial, rig, "sphere");
    block("Driver palm", [side*.145,.035,.025], [.105,.085,.085], skinMaterial, rig, "sphere");
    // Individual fingers curl around the rim instead of reading as two simple mittens.
    for(let finger=0;finger<4;finger++){
      const digit=block("Driver gripping finger",[
        side*(.17+finger*.006),.067-finger*.031,.012
      ],[.028,.052,.035],skinMaterial,rig,"sphere");
      digit.setLocalEulerAngles(0,0,side*(8+finger*4));
      block("Driver fingertip",[
        side*(.175+finger*.006),.045-finger*.031,.008
      ],[.027,.027,.033],skinMaterial,rig,"sphere");
    }
    block("Driver thumb", [side*.092,-.008,.005], [.055,.075,.065], skinMaterial, rig, "sphere");
    block("Driver thumb tip", [side*.075,-.028,-.004], [.045,.045,.045], skinMaterial, rig, "sphere");
  }
  return rig;
}


// Compact first-district driving test area.
block("City ground", [0, -0.42, 0], [900, 0.6, 900], mats.ground);

// Rolling green ridgelines frame NOVA CITY instead of ending at a flat map edge.
const ridgeMaterials = [
  makeMat([0.12, 0.22, 0.18], 0, 0.92),
  makeMat([0.16, 0.27, 0.21], 0, 0.9),
  makeMat([0.19, 0.28, 0.25], 0, 0.94)
];
function addRidge(name, x, y, z, sx, sy, sz, material, rotation = 0) {
  const ridge = block(name, [x, y, z], [sx, sy, sz], material, app.root, "sphere");
  ridge.setEulerAngles(0, rotation, 0);
  return ridge;
}
addRidge("Western green ridge", -295, -20, -135, 220, 105, 310, ridgeMaterials[0], -12);
addRidge("Western far ridge", -365, -34, 190, 250, 122, 290, ridgeMaterials[1], 8);
addRidge("Eastern green ridge", 300, -22, -160, 230, 112, 300, ridgeMaterials[1], 14);
addRidge("Eastern far ridge", 370, -35, 190, 250, 125, 310, ridgeMaterials[0], -10);
addRidge("Northern hill crest", -20, -38, -420, 360, 135, 210, ridgeMaterials[2], 4);
addRidge("Southern hill crest", 20, -40, 420, 380, 145, 220, ridgeMaterials[1], -5);
block("Main avenue", [0, -0.04, 0], [15, 0.16, 520], mats.asphalt);
for (const x of [-8.7, 8.7]) {
  block("Sidewalk", [x, 0.02, 0], [2.4, 0.22, 520], mats.concrete);
  block("Curb", [Math.sign(x) * 7.55, 0.13, 0], [0.22, 0.25, 520], mats.curb);
}
for (let z = -250; z <= 250; z += 11) {
  block("Centre lane dash", [0, 0.055, z], [0.16, 0.035, 5.2], mats.paint);
}
for (const x of [-4.9, 4.9]) {
  block("Lane divider", [x, 0.05, 0], [0.09, 0.025, 520], mats.white);
}
 
// Junction markings, pedestrian crossings and roadside signs.
for (const junctionZ of [-43, 39]) {
  block("Junction stop line", [0, 0.065, junctionZ], [10.2, 0.035, 0.28], mats.white);
  for (let stripe = -5; stripe <= 5; stripe++) {
    block("Pedestrian crossing", [stripe * 0.88, 0.07, junctionZ - 1.15], [0.58, 0.035, 2.1], mats.white);
  }
  for (const side of [-1, 1]) {
    block("Roadside sign post", [side * 6.9, 1.65, junctionZ - 4.1], [0.12, 3.3, 0.12], mats.metal);
    block("Roadside sign", [side * 6.9, 3.05, junctionZ - 4.1], [0.9, 0.8, 0.12], mats.body);
    block("Sign face", [side * 6.9, 3.05, junctionZ - 4.02], [0.68, 0.56, 0.035], mats.paint);
  }
}
for (const side of [-1, 1]) {
  for (let z = -70; z <= 70; z += 14) {
    block("Road drain", [side * 7.28, 0.255, z], [0.28, 0.025, 1.2], mats.dark);
  }
}

// Street-surface realism pass: cast-iron access covers, repaired asphalt,
// reflective lane studs and subtle tyre-polish zones. These sit almost flush
// with the road and use restrained real-world materials rather than bright props.
const castIronMat=makeMat([.105,.12,.13],.72,.48);
const castIronEdge=makeMat([.19,.21,.22],.78,.4);
const roadRepairDark=makeMat([.052,.058,.063],0,.96);
const roadRepairMid=makeMat([.085,.09,.095],0,.94);
const roadStudMat=makeMat([.82,.72,.43],.18,.28);
roadStudMat.emissive=new pc.Color(.12,.095,.045);
roadStudMat.emissiveIntensity=.12;
roadStudMat.update();

// Flush circular utility covers placed away from the pedestrian crossings.
for(const [x,z] of [[-6.05,-185],[6.05,-112],[-6.05,-8],[6.05,108],[-6.05,184]]){
 block("Cast iron manhole rim",[x,.055,z],[.92,.065,.92],castIronEdge,app.root,"cylinder");
 block("Cast iron manhole cover",[x,.092,z],[.78,.035,.78],castIronMat,app.root,"cylinder");
 for(let slot=0;slot<4;slot++){
  const angle=slot*Math.PI/2;
  const groove=block("Manhole cover grip slot",
   [x+Math.cos(angle)*.22,.112,z+Math.sin(angle)*.22],
   [.22,.008,.035],mats.dark);
  groove.setEulerAngles(0,-angle,0);
 }
}

// Small raised reflective road markers sit beside lane lines, not as oversized
// decorative studs. Spacing is deliberately sparse for mobile draw-call budget.
for(const side of [-1,1]){
 for(let z=-216;z<=216;z+=36){
  if(Math.abs(z+43)<18||Math.abs(z-39)<18)continue;
  block("Reflective lane marker",[side*4.9,.073,z],[.18,.035,.24],roadStudMat);
 }
}

// Asphalt repairs vary slightly in tone and shape so the carriageway does not
// read as a perfectly clean computer-generated slab.
const repairPatches=[
 [-2.8,-158,1.5,3.8], [2.2,-91,1.15,2.6],
 [-1.7,-18,1.35,2.1], [3.1,82,1.2,3.1],
 [-2.5,151,1.6,2.8], [1.9,218,1.1,2.2],
 [2.9,-204,1.05,1.9], [-3.4,32,1.0,1.7]
];
repairPatches.forEach((p,index)=>{
 const patch=block("Worn asphalt repair patch",
  [p[0],.046,p[1]],[p[2],.012,p[3]],index%2?roadRepairMid:roadRepairDark);
 patch.setEulerAngles(0,(index%3-1)*.035,0);
});

// Slightly polished tyre paths approaching the two main junctions.
const tyreWearMat=makeMat([.063,.069,.074],0,.98);
for(const z of [-43,39]){
 for(const side of [-1,1]){
  block("Subtle tyre-polished asphalt",
   [side*2.55,.045,z-8],[.22,.009,11.5],tyreWearMat);
 }
}

// Functional-looking traffic signal props make the junctions read as city
// intersections. These are visual signals for now; traffic AI is separate.
const signalHousing=makeMat([.018,.024,.03],.25,.42);
const signalLensRed=makeMat([.62,.018,.012],.12,.22);
const signalAmber=makeMat([.8,.31,.018],.12,.22);
const signalLensGreen=makeMat([.025,.48,.12],.12,.22);
for(const material of [signalLensRed,signalAmber,signalLensGreen]){
 material.emissive=material.diffuse.clone().mulScalar(.22);
 material.update();
}
function buildTrafficSignal(x,z,rotation=0){
 const pole=new pc.Entity("NOVA traffic signal");app.root.addChild(pole);
 pole.setPosition(x,0,z);pole.setEulerAngles(0,rotation,0);
 block("Traffic signal pole",[0,3.1,0],[.16,6.2,.16],mats.metal,pole);
 block("Traffic signal head",[0,5.25,-.12],[.62,1.72,.48],signalHousing,pole);
 for(const [y,material] of [[5.76,signalLensRed],[5.25,signalAmber],[4.74,signalLensGreen]]){
  block("Traffic signal lens",[0,y,-.385],[.34,.34,.1],material,pole,"sphere");
 }
 block("Traffic signal visor",[0,6.18,-.12],[.78,.12,.62],signalHousing,pole);
}
for(const junctionZ of [-43,39]){
 for(const sideX of [-1,1]){
  buildTrafficSignal(sideX*6.35,junctionZ-7,sideX===1?180:0);
 }
}

// Cross streets connect the avenue to the surrounding district.
for (const junctionZ of [-43, 39]) {
  block("Cross street", [0, -0.035, junctionZ], [118, 0.15, 10], mats.asphalt);
  for (const side of [-1, 1]) {
    block("Cross street edge line", [side * 56, 0.055, junctionZ], [0.16, 0.03, 9.6], mats.white);
    block("Cross street sidewalk", [side * 0, 0.025, junctionZ + side * 6.5], [118, 0.2, 2.6], mats.concrete);
  }
  for (let x = -52; x <= 52; x += 8) {
    block("Cross street centre dash", [x, 0.055, junctionZ], [3.8, 0.03, 0.14], mats.paint);
  }
}


// Extended NOVA CITY grid: Downtown, Market Quarter, Waterfront and Industrial Edge.
const districtRoads = [-210,-140,-70,0,70,140,210];
// Player road contact follows the asphalt that is actually built. The two
// original downtown cross streets are shorter than the later district avenues.
const playerCrossRoads = [  { z: -210, halfWidth: 160 }, { z: -140, halfWidth: 160 },
  { z: -43, halfWidth: 59 }, { z: 39, halfWidth: 59 },
  { z: 140, halfWidth: 160 }, { z: 210, halfWidth: 160 }
];
for (const z of districtRoads) {
  if (z === 0 || z === -70 || z === 70) continue;
  block("City cross avenue", [0,-0.035,z], [320,0.15,15], mats.asphalt);
  for (let x=-150;x<=150;x+=12) block("Cross avenue lane dash",[x,0.055,z],[6,0.03,0.14],mats.paint);
}
for (const x of [-120,-60,60,120]) {
  block("City north south avenue",[x,-0.035,0],[15,0.15,520],mats.asphalt);
  for(let z=-250;z<=250;z+=12) block("City avenue lane dash",[x,0.055,z],[0.14,0.03,6],mats.paint);
  for(const side of [-1,1]){
    block("Side avenue sidewalk",[x+side*9.1,0.025,0],[2.4,0.2,520],mats.concrete);
    block("Side avenue curb",[x+side*7.7,0.13,0],[0.22,0.24,520],mats.curb);
  }
}
for(const z of districtRoads){
  if(z===0||z===-70||z===70)continue;
  for(const side of [-1,1]){
    block("Cross avenue sidewalk",[0,0.025,z+side*9.1],[320,0.2,2.4],mats.concrete);
    block("Cross avenue curb",[0,0.13,z+side*7.7],[320,0.24,0.22],mats.curb);
  }
  for(const x of [-120,-60,0,60,120]){
    for(let stripe=-4;stripe<=4;stripe++){
      block("District zebra crossing",[x+stripe*0.9,0.075,z-5.1],[0.55,0.035,2.2],mats.white);
    }
  }
}

// Street-level finishing pass: asphalt edge lines, concrete expansion joints,
// tactile paving, planters, benches, bins and pedestrian-scale lighting.
const roadEdgeMat=makeMat([.72,.73,.69],0,.82);
const tactileMat=makeMat([.78,.62,.32],0,.88);
const planterMat=makeMat([.16,.2,.19],.12,.78);
const foliageMat=makeMat([.075,.23,.13],0,.9);
const benchWood=makeMat([.34,.2,.12],.04,.76);
const destructibleTreeColliders=[];
const streetLampGlow=makeMat([1,.72,.36],.08,.3);
streetLampGlow.emissive=new pc.Color(.9,.48,.18);
streetLampGlow.emissiveIntensity=.8;
streetLampGlow.update();

function addSidewalkFurniture(x,z,rotation=0){
 const root=new pc.Entity("NOVA sidewalk furniture cluster");
 root.setPosition(x,0,z);root.setEulerAngles(0,rotation,0);app.root.addChild(root);
 // Bench with metal supports and timber slats.
 for(const sx of [-.72,.72]){
  block("Bench metal leg",[sx,.28,0],[.12,.56,.58],mats.metal,root);
 }
 for(let slat=0;slat<4;slat++){
  block("Bench timber seat",[0,.59,-.22+slat*.14],[1.65,.09,.12],benchWood,root);
 }
 for(let slat=0;slat<3;slat++){
  block("Bench timber backrest",[0,.91,.35+slat*.13],[1.65,.1,.1],benchWood,root);
 }
 // A planted street tree in a raised stone planter.
 block("Street tree planter",[2.35,.24,0],[1.45,.48,1.45],planterMat,root);
 block("Planter soil",[2.35,.49,0],[1.18,.08,1.18],mats.ground,root);
 const treeRoot=new pc.Entity("Breakable planted street tree");treeRoot.setLocalPosition(2.35,0,0);root.addChild(treeRoot);
 block("Planter tree trunk",[0,1.35,0],[.2,1.7,.2],mats.trunk,treeRoot);
 block("Planter tree crown",[0,2.55,0],[1.45,1.55,1.45],foliageMat,treeRoot,"sphere");
 destructibleTreeColliders.push({x:x+2.35,z,radius:.95,entity:treeRoot,broken:false,tilt:0,angularVelocity:0,age:0});
 // Waste bin and a short protective bollard.
 block("Street litter bin",[ -2.15,.48,0],[.48,.92,.48],mats.dark,root);
 block("Bin lid",[-2.15,.96,0],[.54,.1,.54],mats.metal,root);
 block("Pedestrian bollard",[-3.05,.43,.15],[.2,.86,.2],mats.metal,root,"cylinder");
 return root;
}

function addStreetLamp(x,z,rotation=0,withLight=false){
 const root=new pc.Entity("NOVA modern street lamp");
 root.setPosition(x,0,z);root.setEulerAngles(0,rotation,0);app.root.addChild(root);
 block("Street lamp base",[0,.22,0],[.48,.44,.48],mats.dark,root);
 block("Tapered street lamp pole",[0,3.35,0],[.16,6.7,.16],mats.metal,root);
 block("Street lamp outreach arm",[.55,6.55,0],[1.25,.13,.13],mats.metal,root);
 block("LED street lamp housing",[1.12,6.42,0],[.72,.18,.38],mats.dark,root);
 block("LED street lamp diffuser",[1.12,6.31,0],[.59,.035,.27],streetLampGlow,root);
 if(withLight){
  const light=new pc.Entity("Warm street light");
  light.addComponent("light",{type:"omni",color:new pc.Color(1,.72,.43),
   intensity:.55,range:17,castShadows:false});
  light.setLocalPosition(1.12,6.1,0);root.addChild(light);
 }
 return root;
}

// Main boulevard pavement slabs and tactile warning strips.
for(const side of [-1,1]){
 for(let z=-240;z<=240;z+=12){
  block("Boulevard sidewalk expansion joint",[side*8.7,.137,z],
   [.018,.012, .12],roadEdgeMat);
 }
 for(let z=-230;z<=230;z+=46){
  addStreetLamp(side*9.45,z,side===1?180:0,Math.abs(z)<100);
  if(Math.abs(z)>65)addSidewalkFurniture(side*8.9,z+9,side===1?180:0);
 }
 for(const junctionZ of [-210,-140,-70,0,70,140,210]){
  block("Tactile pavement warning strip",[side*8.7,.145,junctionZ],
   [1.45,.025,.72],tactileMat);
 }
}

// Furniture and lamps along the larger north-south district avenues.
for(const avenueX of [-120,-60,60,120]){
 for(const side of [-1,1]){
  for(let z=-210;z<=210;z+=70){
   addStreetLamp(avenueX+side*9.65,z,side===1?180:0,
    (avenueX===-60||avenueX===60)&&Math.abs(z)<=70);
   if(z%140===0)addSidewalkFurniture(avenueX+side*9.05,z+13,side===1?180:0);
  }
  for(const z of [-210,-140,-70,0,70,140,210]){
   block("District tactile paving",[avenueX+side*9.1,.145,z],
    [.72,.025,1.45],tactileMat);
  }
 }
}

// Low-rise pedestrian bollards protect selected corners and shopfront edges.
for(const x of [-120,-60,60,120]){
 for(const z of [-140,-70,70,140]){
  for(const side of [-1,1]){
   block("Corner pedestrian bollard",[x+side*7.8,.48,z+8.1],
    [.22,.96,.22],mats.metal,app.root,"cylinder");
  }
 }
}

// Breakable roadside props: light signposts and temporary roadwork barriers.
const breakableStreetProps=[];
const temporaryDebris=[];
const signMetal=makeMat([.22,.25,.28],.55,.34);
const signFace=makeMat([.92,.91,.82],.18,.4);
const barrierOrange=makeMat([.92,.25,.045],.12,.42);
function addBreakableSign(x,z,rotation=0){
 const root=new pc.Entity("Breakable road sign");root.setPosition(x,0,z);root.setEulerAngles(0,rotation,0);app.root.addChild(root);
 block("Sign post",[0,1.25,0],[.09,2.5,.09],signMetal,root);
 block("Reflective road sign",[0,2.15,0],[.95,.72,.12],signFace,root);
 block("Sign symbol",[0,2.15,-.071],[.34,.34,.025],barrierOrange,root);
 breakableStreetProps.push({kind:"sign",root,x,z,baseYaw:rotation,broken:false,tilt:0,roll:0,angularVelocity:0,fallDirection:1,age:0,resetAfter:18});
}
function addBreakableBarrier(x,z,rotation=0){
 const root=new pc.Entity("Breakable roadwork barrier");root.setPosition(x,0,z);root.setEulerAngles(0,rotation,0);app.root.addChild(root);
 block("Barrier orange beam",[0,.72,0],[2.8,.72,.32],barrierOrange,root);
 block("Barrier reflective stripe A",[-.7,.73,-.17],[.24,.68,.035],mats.white,root);
 block("Barrier reflective stripe B",[.7,.73,-.17],[.24,.68,.035],mats.white,root);
 for(const side of [-1,1])block("Barrier support",[side*1.05,.27,0],[.24,.54,.58],signMetal,root);
 breakableStreetProps.push({kind:"barrier",root,x,z,baseYaw:rotation,broken:false,tilt:0,roll:0,angularVelocity:0,fallDirection:1,age:0,resetAfter:14});
}
for(const z of [-185,-95,5,105,195]){
 addBreakableSign(-10.7,z,0);addBreakableSign(10.7,z,180);
}
for(const z of [-150,-30,90,210]){
 addBreakableBarrier(-10.9,z,0);addBreakableBarrier(10.9,z,180);
}
function spawnPropDebris(prop){
 const origin=prop.root.getPosition();
 const count=prop.kind==="barrier"?5:3;
 for(let i=0;i<count;i++){
  const piece=block("Temporary impact debris",
   [origin.x+(Math.random()-.5)*1.8,.22+Math.random()*.55,origin.z+(Math.random()-.5)*1.5],
   [.16+Math.random()*.22,.12+Math.random()*.18,.14+Math.random()*.2],
   prop.kind==="barrier"?barrierOrange:signMetal);
  temporaryDebris.push({entity:piece,life:0,ttl:8+Math.random()*4,vx:(Math.random()-.5)*3,vy:1.4+Math.random()*2.2,vz:(Math.random()-.5)*3,spin:(Math.random()-.5)*260});
 }
}


// Rich, varied city architecture: every block gets a deliberate colour family.
const districtPalettes=[
  makeMat([0.86,0.61,0.36]), // sunlit honey sandstone
  makeMat([0.78,0.29,0.19]), // vivid terracotta
  makeMat([0.30,0.58,0.39]), // garden green
  makeMat([0.22,0.49,0.78]), // coastal blue
  makeMat([0.92,0.83,0.66]), // warm limestone
  makeMat([0.63,0.36,0.66]), // plum
  makeMat([0.65,0.67,0.32]), // olive stone
  makeMat([0.91,0.43,0.16]), // burnt orange
  makeMat([0.34,0.62,0.72]), // turquoise blue-grey
  makeMat([0.82,0.45,0.49]), // dusty coral
  makeMat([0.62,0.48,0.32]), // warm taupe
  makeMat([0.96,0.88,0.73])  // pale cream
];
for(const material of districtPalettes){
 applySurface(material,surfaceMaps.facade,2,2);
 applyDetailNormal(material,detailNormals.facade,new pc.Vec2(2,2),.22);
 // Matte mineral/concrete response avoids a plastic-looking glossy finish.
 material.metalness = .04;
 material.shininess = 13;
 material.clearCoat = .06;
 material.clearCoatGloss = .48;
 material.update();
}
const marketFabric=makeMat([0.78,0.35,0.16]); // warm market awnings
const industrialPaint=makeMat([0.48,0.55,0.58],.22,.62); // painted blue-grey industrial metal
// International-metropolis architecture pass.
// Each plot now uses a distinct building massing instead of one repeated box.
// Imported CC0 buildings replace these procedural fallbacks only after they load.
const photorealisticBuildingReplacements=new Set(["-30,-105","30,105","-150,35"]);
const cityBuildingPlaceholders = new Map();
const novaLandmarkRoots = new Map();
const solidBuildingColliders = [];
function registerBuildingCollider(x,z,width,depth){
  solidBuildingColliders.push({minX:x-width/2,maxX:x+width/2,minZ:z-depth/2,maxZ:z+depth/2});
}

function buildDistrictBuilding(row,col,x,z,w,h,depth){
 const style=(row*3+col)%5;
 const root=new pc.Entity("NOVA international district building");
 root._visualTargetHeight=h;root._visualTargetWidth=w;root._visualTargetDepth=depth;
 root.setPosition(x,0,z);
 app.root.addChild(root);
 const paletteIndex=(row*5+col*3+(row%2)*2)%districtPalettes.length;
 const base=districtPalettes[paletteIndex];
 const accent=districtPalettes[(paletteIndex+3+(col%2))%districtPalettes.length];
 const towerH=Math.max(18,h-5);
 const floors=Math.max(5,Math.floor(towerH/3.25));

 // A broad, glazed ground-floor podium makes the building meet the street.
 block("Architectural retail podium",[0,2.45,0],[w+2.2,4.9,depth+2],base,root);
 for(const face of [-1,1]){
  const front=face*(depth/2+1.04);
  block("Podium curtain wall",[0,2.45,front],[w*.78,3.25,.1],mats.glass,root);
  for(let bay=-1;bay<=1;bay++){
   block("Podium structural pier",[bay*w*.34,2.45,front+face*.08],[.28,4.4,.3],mats.metal,root);
  }
  block("Podium canopy",[0,4.85,front+face*.75],[w*.82,.18,1.45],accent,root);
  block("Podium sign band",[0,4.15,front+face*.16],[w*.68,.24,.12],mats.paint,root);
 }

 // Five different skyline profiles: glass slab, stepped tower, residences,
 // finned office, and an offset mixed-use tower.
 if(style===1){
  block("Stepped tower lower volume",[0,4.9+towerH*.36,0],[w,towerH*.72,depth],base,root);
  block("Stepped tower upper volume",[w*.07,4.9+towerH*.78,0],[w*.78,towerH*.28,depth*.82],accent,root);
 }else if(style===4){
  block("Offset mixed use lower tower",[-w*.08,4.9+towerH*.43,0],[w*.88,towerH*.86,depth],base,root);
  block("Offset mixed use upper tower",[w*.13,4.9+towerH*.87,depth*.04],[w*.62,towerH*.2,depth*.72],accent,root);
 }else{
  const towerWidth=style===2?w*.9:w;
  block("International tower mass",[0,4.9+towerH/2,0],[towerWidth,towerH,depth],base,root);
 }

 // Recessed glass ribbons and vertical mullions create a real facade rhythm.
 for(const face of [-1,1]){
  const faceZ=face*(depth/2+.09);
  for(let floor=1;floor<=floors;floor++){
   const y=4.9+floor*3.05;
   if(y>h+1)continue;
   block("Continuous glazed floor ribbon",[0,y,faceZ],[w*.88,1.62,.11],
     (floor+row+col)%7===0?mats.windowLit:mats.glass,root);   block("Facade slab reveal",[0,y-1.02,faceZ+face*.06],[w+.18,.13,.2],accent,root);
  }
  for(let bay=0;bay<=4;bay++){
   const fx=-w*.46+bay*w*.23;
   block("Full height architectural mullion",[fx,4.9+towerH/2,faceZ+face*.08],
     [.16,towerH,.25],mats.metal,root);
  }
  if(style===2){
   for(let floor=2;floor<=floors;floor+=2){
    const y=4.9+floor*3.05;
    if(y>h-1)continue;
    block("Residential balcony slab",[0,y,faceZ+face*.72],[w*.72,.16,1.25],accent,root);
    block("Residential balcony glass rail",[0,y+.48,faceZ+face*1.31],[w*.72,.78,.07],mats.glass,root);
   }
  }
 }
 for(const face of [-1,1]){
  const faceX=face*(w/2+.08);
  for(let floor=1;floor<=floors;floor+=2){
   const y=4.9+floor*3.05;
   if(y>h)continue;
   block("Side elevation window band",[faceX,y,0],[.1,1.42,depth*.72],mats.glass,root);
  }
  block("Tower corner blade",[face*(w/2-.18),4.9+towerH/2,0],[.32,towerH,.38],accent,root);
 }

 // Distinctive rooflines, plant rooms and planted terraces.
 if(style===1||style===4){
  block("Setback roof terrace",[0,h-.35,0],[w*.56,.7,depth*.58],mats.concrete,root);
 }else{
  block("Sculpted tower crown",[0,h+.28,0],[w*.62,.56,depth*.68],accent,root);
 }
 block("Rooftop mechanical penthouse",[0,h+1.25,0],[w*.28,1.9,depth*.32],mats.metal,root);
 for(const side of [-1,1]){
  block("Rooftop service screen",[side*w*.24,h+.75,0],[.16,1.1,depth*.58],mats.dark,root);
 }
 if(style===3){
  for(const side of [-1,1]){
   block("Office crown blade",[side*w*.37,h+2.1,0],[.22,4.2,.24],mats.metal,root);
  }
 }
 registerBuildingCollider(x,z,w+2.2,depth+2);
 cityBuildingPlaceholders.set(String(x)+","+String(z),root);
 return root;
}

for(let row=0;row<6;row++){
 for(let col=0;col<6;col++){
  const x=-180+col*60+30, z=-210+35+row*70;
  // Always build the detailed local fallback first. Imported architecture
  // replaces it only after a successful GLB load; offline/CORS failures must
  // never leave empty plots in the skyline.
  if(Math.abs(x)<22) continue;
  const h=30+((row*7+col*11)%7)*6;
  const w=22+((row+col)%3)*5;
  buildDistrictBuilding(row,col,x,z,w,h,23);
 }
}
// District landmarks give the first city map recognisable destinations.
const waterMat=makeMat([0.035,0.22,0.30],.18,.18);
waterMat.clearCoat=.62;
waterMat.clearCoatGloss=.94;
waterMat.specular=new pc.Color(.72,.88,1);
// Fine multi-scale wave normals make the harbour catch sky/HDR highlights.
function createHarbourWaveNormal(){
 const size=256,canvas=document.createElement("canvas");canvas.width=size;canvas.height=size;
 const ctx=canvas.getContext("2d"),img=ctx.createImageData(size,size);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const u=x/size*Math.PI*2,v=y/size*Math.PI*2;
  const hx=Math.sin(u*3+Math.sin(v*2)*.8)*.105+Math.sin(v*5-u*1.7)*-.031+Math.cos(u*7+v*3)*-.063;
  const hy=Math.cos(u*3+Math.sin(v*2)*.8)*Math.cos(v*2)*-.056+Math.cos(v*5-u*1.7)*.11+Math.cos(u*7+v*3)*-.027;
  const nx=-hx,ny=-hy,nz=1,len=Math.hypot(nx,ny,nz),o=(y*size+x)*4;
  img.data[o]=Math.round((nx/len*.5+.5)*255);
  img.data[o+1]=Math.round((ny/len*.5+.5)*255);
  img.data[o+2]=Math.round((nz/len*.5+.5)*255);
  img.data[o+3]=255;
 }
 ctx.putImageData(img,0,0);
 const texture=new pc.Texture(app.graphicsDevice,{width:size,height:size,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
 texture.name="KENNIX harbour fine wave normals";
 texture.addressU=pc.ADDRESS_REPEAT;texture.addressV=pc.ADDRESS_REPEAT;texture.setSource(canvas);
 return texture;
}
waterMat.normalMap=createHarbourWaveNormal();
waterMat.normalMapTiling=new pc.Vec2(3,2);
waterMat.bumpiness=.3;
waterMat.update();
const dockWood=makeMat([0.27,0.19,0.12]);

// Waterfront: water basin, pier, mooring posts and container stacks.
block("NOVA waterfront basin",[70,-.24,-252],[190,.12,38],waterMat);
block("Waterfront pier",[55,.08,-225],[92,.42,15],dockWood);
for(let x=12;x<=98;x+=12){
 block("Pier support post",[x,-.45,-225],[.55,1.2,.55],mats.trunk);
 block("Pier light pole",[x,.9,-217],[.12,1.8,.12],mats.metal);
 block("Pier light",[x,1.85,-217],[.45,.12,.35],mats.windowLit);
}
for(let x=24;x<=84;x+=20){
 const container=block("Waterfront cargo container",[x,1.15,-240],[15,2.3,7],x%40?industrialPaint:marketFabric);
 for(let rib=-6;rib<=6;rib+=2)block("Container rib",[x+rib,1.16,-236.42],[.12,2.05,.08],mats.metal,container);
}
block("Harbour crane tower",[112,8,-230],[2,16,2],mats.metal);
block("Harbour crane boom",[99,16,-230],[28,1.2,1.2],mats.metal);
block("Harbour crane cable",[89,8,-230],[.12,15,.12],mats.dark);
block("Harbour crane hook",[89,.6,-230],[1.2,.18,.18],mats.paint);

// Market Quarter: covered stalls and a small public square.
block("Market Quarter plaza",[90,.02,-125],[42,.18,30],mats.concrete);
for(let row=0;row<2;row++)for(let col=0;col<4;col++){
 const x=76+col*10,z=-132+row*13;
 block("Market stall counter",[x,.65,z],[5.8,1.2,4.8],dockWood);
 block("Market stall canopy",[x,2.2,z],[6.6,.28,5.6],marketFabric);
 for(const sx of [-2.8,2.8])for(const sz of [-2.2,2.2])
  block("Market canopy support",[x+sx,1.35,z+sz],[.12,1.8,.12],mats.metal);
}
block("Market clock plinth",[90,1.3,-105],[3,2.6,3],mats.metal);
block("Market clock face",[90,2.8,-103.35],[1.7,1.7,.12],mats.windowLit);

// Industrial Edge: storage tanks, smokestacks and warehouse loading bays.
const tankMat=makeMat([.31,.35,.37],.65,.32);
for(let i=0;i<3;i++){
 const x=-151+i*15,z=218;
 block("Industrial storage tank",[x,4,z],[10,8,10],tankMat,app.root,"cylinder");
 block("Storage tank roof",[x,8.1,z],[10.2,.35,10.2],mats.metal,app.root,"cylinder");
}
for(let i=0;i<2;i++){
 const x=-165+i*18,z=242;
 block("Industrial smokestack",[x,12,z],[3.2,24,3.2],industrialPaint,app.root,"cylinder");
 block("Smokestack rim",[x,24.1,z],[3.8,.5,3.8],mats.dark,app.root,"cylinder");
}
block("Industrial warehouse",[ -135,7,215],[32,14,25],industrialPaint);
registerBuildingCollider(-135,215,32,25);
for(let bay=0;bay<3;bay++){
 const x=-147+bay*12;
 block("Warehouse loading door",[x,3.4,202.35],[7,6.8,.2],mats.dark);
 block("Loading bay light",[x,7.4,202],[1.3,.18,.25],mats.windowLit);
}

for(let i=0;i<24;i++){
 const z=-225+i*19;
 const side=i%2?1:-1;
 block("NOVA boulevard lamp base",[side*9,.22,z],[.48,.44,.48],mats.dark);
 block("NOVA boulevard lamp",[side*9,4.05,z],[.14,8.1,.14],mats.metal);
 block("Boulevard lamp arm",[side*8.62,7.78,z],[.82,.13,.13],mats.metal);
 block("Boulevard lamp head",[side*8.18,7.72,z],[1.18,.2,.34],mats.windowLit);
 block("Boulevard lamp diffuser",[side*8.18,7.59,z],[.92,.045,.24],mats.white);
 // Reflective bollards protect the pavement edge and add street scale.
 if(i%2===0){
  block("Reflective pavement bollard",[side*7.95,.48,z+5],[.2,.92,.2],mats.metal);
  block("Bollard reflective band",[side*7.95,.67,z+5],[.205,.16,.205],mats.white);
 }
}

// Parked vehicles use the same detailed CC0 GLB fleet as the player garage.
// If a model fails to load, a low-cost fallback keeps the street populated.
const parkedMats = [
  makeMat([0.42, 0.055, 0.035], 0.45, 0.3),
  makeMat([0.12, 0.2, 0.28], 0.55, 0.25),
  makeMat([0.48, 0.48, 0.44], 0.35, 0.3)
];
const parkedVehicleRequests=[];
function parkedCar(x,z,colorIndex,facing=0,modelType="sport"){
  const vehicle=new pc.Entity("Parked city vehicle");
  vehicle.setPosition(x,.08,z);vehicle.setEulerAngles(0,facing,0);app.root.addChild(vehicle);
  const paint=parkedMats[colorIndex%parkedMats.length];
  const fallback=new pc.Entity("Parked vehicle fallback");
  vehicle.addChild(fallback);
  block("Parked car fallback body",[0,.48,0],[1.75,.48,3.5],paint,fallback);
  block("Parked car fallback cabin",[0,.83,.15],[1.42,.48,1.65],mats.glass,fallback);
  for(const side of [-1,1])for(const end of [-1,1]){
    block("Parked car fallback wheel",[side*.88,.25,end*1.08],[.22,.48,.62],mats.trim,fallback,"cylinder");
  }
  parkedVehicleRequests.push({vehicle,paint,fallback,modelType});
}
parkedCar(-11.2, -29, 0, 90, "sport");
parkedCar(11.2, -17, 1, -90, "sedan");
parkedCar(-11.2, 8, 2, 90, "suv");
parkedCar(11.2, 57, 0, -90, "sedan");

// Street furniture adds a human scale to the first playable boulevard.
const streetPropMetal=makeMat([.16,.2,.23],.55,.35);
const busStopBenchWood=makeMat([.32,.2,.11],.05,.72);
function buildBusStop(x,z,side){
 const stop=new pc.Entity("NOVA CITY bus shelter");app.root.addChild(stop);stop.setPosition(x,0,z);
 block("Bus shelter platform",[0,.08,0],[3.8,.16,2.1],mats.concrete,stop);
 for(const sx of [-1.65,1.65]){
  block("Shelter upright",[sx,1.35,0],[.1,2.7,.1],streetPropMetal,stop);
  block("Shelter glass panel",[sx*.78,1.28,.02],[.06,2.25,1.7],mats.glass,stop);
 }
 block("Shelter roof",[0,2.72,0],[4,.16,2.2],streetPropMetal,stop);
 block("Shelter route sign",[0,2.05,-.94],[1.25,.55,.08],mats.paint,stop);
 block("Bus stop bench",[0,.62,.48],[2.25,.12,.48],busStopBenchWood,stop);
 for(const sx of [-.9,.9])block("Bench leg",[sx,.34,.48],[.08,.56,.08],streetPropMetal,stop);
 block("Bus stop pole",[side*1.9,1.55,-.85],[.09,3.1,.09],streetPropMetal,stop);
 block("Bus stop sign",[side*1.9,2.75,-.85],[.58,.7,.08],mats.paint,stop);
}
buildBusStop(-11.2,-55,-1);buildBusStop(11.2,52,1);
function buildStreetBench(x,z,rotation=0){
 const bench=new pc.Entity("NOVA CITY public bench");app.root.addChild(bench);bench.setPosition(x,.0,z);bench.setEulerAngles(0,rotation,0);
 block("Bench seat",[0,.62,0],[1.9,.12,.52],busStopBenchWood,bench);
 block("Bench back",[0,1.02,.22],[1.9,.62,.12],busStopBenchWood,bench);
 for(const sx of [-.72,.72])block("Bench support",[sx,.32,0],[.09,.64,.42],streetPropMetal,bench);
}
buildStreetBench(78,-107,0);buildStreetBench(102,-107,0);
for(const z of [-92,-72,-52,42,62,82]){
 for(const side of [-1,1]){
  block("Boulevard planter",[side*11.3,.28,z],[1.2,.56,1.3],mats.dark);
  block("Planter foliage",[side*11.3,.83,z],[1.05,.72,1.05],mats.tree,app.root,"sphere");
 }
}

// Nigerian-inspired roadside commerce and street infrastructure.
// These are modular scene props, not branded real businesses.
const kioskPaints=[
 makeMat([.72,.34,.09],.18,.62),makeMat([.12,.28,.24],.16,.7),
 makeMat([.72,.67,.52],.12,.76),makeMat([.42,.12,.1],.18,.62)
];
const kioskRoof=makeMat([.12,.15,.18],.12,.78);
const signBoard=makeMat([.9,.72,.22],.18,.42);
const stallCrate=makeMat([.34,.19,.09],.05,.9);
function buildRoadsideKiosk(x,z,rotation=0,variant=0){
 const root=new pc.Entity("Nigerian roadside provision kiosk");
 app.root.addChild(root);root.setPosition(x,0,z);root.setEulerAngles(0,rotation,0);
 const paint=kioskPaints[variant%kioskPaints.length];
 block("Kiosk concrete plinth",[0,.12,0],[4.1,.24,3.1],mats.concrete,root);
 block("Kiosk rear wall",[0,1.55,.98],[3.8,2.9,.16],paint,root);
 block("Kiosk left wall",[-1.86,1.55,0],[.16,2.9,2.1],paint,root);
 block("Kiosk right wall",[1.86,1.55,0],[.16,2.9,2.1],paint,root);
 block("Kiosk service counter",[0,1.03,-.42],[3.72,.16,.62],stallCrate,root);
 block("Kiosk awning",[0,3.12,-.28],[4.35,.18,2.55],kioskRoof,root);
 block("Kiosk awning front trim",[0,2.98,-1.52],[4.35,.22,.12],signBoard,root);
 block("Kiosk sign panel",[0,2.42,-1.12],[2.85,.55,.12],signBoard,root);
 for(let n=0;n<4;n++){
  block("Kiosk product shelf",[0,1.42+n*.27,-.94],[3.1,.07,.08],mats.metal,root);
 }
 for(let n=0;n<3;n++){
  block("Kiosk stock crate",[ -1.05+n*1.05,.42,-1.03],[.82,.72,.62],stallCrate,root);
 }
 for(const side of [-1,1]){
  block("Kiosk awning post",[side*1.92,1.55,-1.35],[.12,3.1,.12],mats.metal,root);
 }
 return root;
}
function buildMarketCanopy(x,z,rotation=0,colour=0){
 const root=new pc.Entity("Open-air Nigerian market stall");
 app.root.addChild(root);root.setPosition(x,0,z);root.setEulerAngles(0,rotation,0);
 const fabric=kioskPaints[colour%kioskPaints.length];
 block("Market stall counter",[0,.82,0],[4.8,1.55,2.1],stallCrate,root);
 block("Market canopy fabric",[0,2.75,0],[5.4,.16,3.1],fabric,root);
 for(const sx of [-2.5,2.5])for(const sz of [-1.35,1.35]){  block("Market canopy support",[sx,1.85,sz],[.1,3.7,.1],mats.metal,root);
 }
 for(let n=0;n<4;n++){
  block("Market goods crate",[-1.65+n*1.1,1.68,-.15],[.72,.45,.7],kioskPaints[(colour+n)%kioskPaints.length],root);
 }
 block("Market stall fascia",[0,2.35,-1.48],[4.4,.42,.1],signBoard,root);
 return root;
}
function buildStreetPowerPole(x,z){
 const pole=new pc.Entity("Concrete electricity distribution pole");
 app.root.addChild(pole);pole.setPosition(x,0,z);
 block("Concrete utility pole",[0,5.8,0],[.34,11.6,.34],mats.concrete,pole);
 block("Utility cross arm",[0,10.65,0],[2.6,.16,.18],mats.metal,pole);
 for(const sx of [-.92,0,.92]){
  block("Power line insulator",[sx,10.95,0],[.16,.5,.16],mats.white,pole);
 }
 block("Utility warning plate",[0,7.8,-.2],[.42,.72,.08],signalHousing,pole);
 return pole;
}
for(const z of [-188,-118,118,188]){
 buildRoadsideKiosk(-17.6,z,90,(Math.abs(z)/10)%4);
 buildRoadsideKiosk(17.6,z,-90,(Math.abs(z)/20)%4);
}
buildMarketCanopy(27,12,0,0);
buildMarketCanopy(34,18,0,1);
buildMarketCanopy(27,24,0,3);
for(const x of [-20,20]){
 for(const z of [-200,-130,-60,60,130,200]) buildStreetPowerPole(x,z);
}
// Overhead distribution wires between poles, represented as thin dark spans.
const cableMat=makeMat([.055,.06,.065],.35,.48);
for(const x of [-20,20]){
 for(let z=-165;z<=165;z+=70){
  block("Overhead electricity cable",[x,10.82,z],[.055,.055,70],cableMat,app.root);
 }
}
// Roadside drainage channels, concrete culvert mouths and painted kerbs.
const drainMat=makeMat([.12,.14,.15],.12,.92);
for(const z of [-188,-118,118,188]){
 for(const side of [-1,1]){
  block("Open roadside drainage channel",[side*12.1,.035,z],[.32,.12,22],drainMat);
  for(let n=0;n<5;n++){
   block("Drain channel grate",[side*12.1,.105,z-8.8+n*4.4],[.42,.035,.16],mats.metal);
  }
 }
}

// Palm-lined boulevards and leafy street trees add a more natural city scale.
const palmLeafMaterials = [
  makeMat([0.035, 0.19, 0.095], 0, 0.86),
  makeMat([0.055, 0.25, 0.12], 0, 0.88),
  makeMat([0.12, 0.29, 0.15], 0, 0.9)
];
const palmTrunkMaterial = makeMat([0.28, 0.19, 0.11], 0, 0.94);
function buildPalmTree(x, z, height = 8) {
  const root = new pc.Entity("NOVA CITY palm tree");
  root.setPosition(x, 0, z);
  app.root.addChild(root);
  block("Palm trunk", [0, height * 0.46, 0], [0.42, height, 0.42], palmTrunkMaterial, root, "cylinder");
  const crownY = height * 0.91;
  block("Palm crown", [0, crownY, 0], [1.05, 0.62, 1.05], palmLeafMaterials[1], root, "sphere");
  for (let blade = 0; blade < 7; blade++) {
    const angle = blade * (Math.PI * 2 / 7);
    const leaf = block(
      "Palm frond",
      [Math.sin(angle) * 1.25, crownY - 0.25, Math.cos(angle) * 1.25],
      [0.34, 0.16, 3.6],
      palmLeafMaterials[blade % palmLeafMaterials.length],
      root,
      "sphere"
    );
    leaf.setLocalEulerAngles(20, angle * 180 / Math.PI, 0);
  }
  return root;
}
for (const z of [-215, -145, -75, 75, 145, 215]) {
  buildPalmTree(-15.2, z, 7.2 + (Math.abs(z) % 3));
  buildPalmTree(15.2, z + 9, 7.8 + (Math.abs(z) % 2));
}

// Soft cloud banks sit above the skyline and catch the changing daylight.
const cloudMaterial = makeMat([0.68, 0.74, 0.78], 0, 0.98);
function buildCloudBank(x, y, z, scale = 1) {
  const cloud = new pc.Entity("NOVA CITY distant cloud bank");
  cloud.setPosition(x, y, z);
  app.root.addChild(cloud);
  block("Cloud body", [0, 0, 0], [26 * scale, 5.5 * scale, 10 * scale], cloudMaterial, cloud, "sphere");
  block("Cloud puff", [-8 * scale, 2 * scale, 1.5 * scale], [13 * scale, 7 * scale, 11 * scale], cloudMaterial, cloud, "sphere");
  block("Cloud puff", [8 * scale, 1.2 * scale, -1.8 * scale], [16 * scale, 6.5 * scale, 12 * scale], cloudMaterial, cloud, "sphere");
}
buildCloudBank(-190, 86, -260, 1.25);
buildCloudBank(110, 102, -360, 1.0);
buildCloudBank(260, 92, -80, 1.1);
buildCloudBank(-260, 96, 130, 1.05);
buildCloudBank(180, 110, 300, 1.2);

// Distant skyline silhouettes make the district feel larger than the test road.
const skylineMats = [
  makeMat([0.38, 0.49, 0.58]),
  makeMat([0.55, 0.46, 0.38]),
  makeMat([0.47, 0.56, 0.49]),
  makeMat([0.62, 0.54, 0.48]),
  makeMat([0.43, 0.52, 0.66])
];
for (let i = 0; i < 18; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const z = -82 + Math.floor(i / 2) * 18;
  const width = 9 + (i % 4) * 3;
  const height = 22 + ((i * 13) % 30);
  block("Distant skyline tower", [side * (42 + (i % 3) * 8), height / 2, z], [width, height, 12], skylineMats[i % skylineMats.length]);
}

// Buildings with road-facing windows, entrances and rooftop details.
const facades = [
  makeMat([0.84, 0.61, 0.39]), // sandstone
  makeMat([0.78, 0.31, 0.22]), // terracotta
  makeMat([0.27, 0.53, 0.72]), // coastal blue
  makeMat([0.34, 0.61, 0.43]), // sage
  makeMat([0.91, 0.82, 0.65]), // cream
  makeMat([0.62, 0.38, 0.67]), // plum
  makeMat([0.84, 0.48, 0.23]), // amber
  makeMat([0.66, 0.67, 0.34])  // olive
];
for(const material of facades){
  applySurface(material,surfaceMaps.facade,2,2);
  applyDetailNormal(material,detailNormals.facade,new pc.Vec2(2,2),.14);
}
// Give distant skyline buildings the same subtle facade relief so the city
// keeps consistent material response as the camera looks toward the horizon.
for(const material of skylineMats){
  applySurface(material,surfaceMaps.facade,1.5,2.5);
  applyDetailNormal(material,detailNormals.facade,new pc.Vec2(1.5,2.5),.1);
}

// Three signature Nova City buildings replace the skipped greybox plots.
// These are lightweight procedural architectural meshes using the project's
// existing materials; they are a visual step forward, not imported photoreal assets.
const landmarkGlass = makeMat([0.035,0.12,0.19],0.62,0.16);
landmarkGlass.emissive = new pc.Color(0.008,0.018,0.03);
landmarkGlass.update();
const landmarkTrim = makeMat([0.055,0.075,0.095],0.72,0.22);
const landmarkStone = makeMat([0.62,0.54,0.42],0.08,0.78);
const landmarkWarm = makeMat([0.92,0.57,0.22],0.18,0.3);
landmarkWarm.emissive = new pc.Color(0.42,0.16,0.035);
landmarkWarm.update();

function buildNovaLandmark(name, x, z, width, depth, height, style = 0) {
  const root = new pc.Entity(name);
  root._visualTargetHeight=height;root._visualTargetWidth=width;root._visualTargetDepth=depth;
  root.setPosition(x, 0, z);
  app.root.addChild(root);

  const podiumH = style === 1 ? 7 : 8;
  block(name + " stone podium", [0,podiumH/2,0],
    [width+3,podiumH,depth+3], landmarkStone, root);
  block(name + " podium glass frontage", [0,2.5,-depth/2-1.56],
    [width*.78,3.5,.12], landmarkGlass, root);
  block(name + " entrance canopy", [0,podiumH-.45,-depth/2-2.25],
    [width*.54,.28,1.6], landmarkTrim, root);
  for (const side of [-1,1]) {
    block(name + " podium corner pier", [side*(width/2+1.35),podiumH/2,-depth/2-1.58],
      [.42,podiumH,.42], landmarkTrim, root);
  }

  const towerH = height-podiumH;
  const towerW = width*(style===2?.82:1);
  const towerD = depth*(style===1?.84:1);
  block(name + " glass tower mass", [0,podiumH+towerH/2,0],
    [towerW,towerH,towerD], landmarkGlass, root);

  const floors = Math.max(4,Math.floor(towerH/3.25));
  const bays = style===2?3:4;
  for (let floor=0; floor<floors; floor++) {
    const y = podiumH+1.55+floor*3.15;
    if (y > height-1.2) continue;
    for (const face of [-1,1]) {
      const faceZ = face*(towerD/2+.075);
      for (let bay=0; bay<bays; bay++) {
        const wx = -towerW/2+(bay+.5)*towerW/bays;
        block(name + " front window frame",[wx,y,faceZ],
          [towerW/bays*.82,1.92,.12],landmarkTrim,root);
        block(name + " reflective window",[wx,y,faceZ+face*.075],
          [towerW/bays*.7,1.62,.055],
          (floor+bay+style)%7===0?mats.windowLit:landmarkGlass,root);
      }
      block(name + " horizontal floor reveal",[0,y-1.18,faceZ],
        [towerW+.18,.11,.2],landmarkTrim,root);
    }
    for (const face of [-1,1]) {
      const faceX = face*(towerW/2+.075);
      for (let bay=0; bay<3; bay++) {
        const wz = -towerD/2+(bay+.5)*towerD/3;
        block(name + " side window",[faceX,y,wz],
          [.1,1.65,towerD/3*.7],landmarkGlass,root);
      }
    }
  }

  // Vertical metal fins, recessed corners and a stepped crown break up
  // the plain rectangular silhouette from every driving approach.
  for (const face of [-1,1]) {
    const faceZ=face*(towerD/2+.18);
    for (let fin=0; fin<=bays; fin++) {
      const fx=-towerW/2+fin*towerW/bays;
      block(name + " vertical facade fin",[fx,podiumH+towerH/2,faceZ],
        [.16,towerH,.28],landmarkTrim,root);
    }
    block(name + " crown glass band",[0,height-.9,faceZ],
      [towerW*.9,.42,.16],landmarkWarm,root);
  }
  for (const face of [-1,1]) {
    const faceX=face*(towerW/2+.18);
    block(name + " side corner blade",[faceX,podiumH+towerH/2,0],
      [.28,towerH,towerD*.9],landmarkTrim,root);
  }
  block(name + " rooftop crown",[0,height+.65,0],
    [towerW*.56,1.3,towerD*.58],landmarkTrim,root);
  block(name + " rooftop beacon",[0,height+2.1,0],
    [.48,1.6,.48],landmarkWarm,root,"cylinder");
  if (style===1) {
    for (let level=0; level<3; level++) {
      const y=podiumH+5+level*7;
      block(name + " residential balcony slab",[0,y,-towerD/2-1.05],
        [towerW*.72,.16,1.1],landmarkStone,root);
      block(name + " balcony glass rail",[0,y+.48,-towerD/2-1.52],
        [towerW*.72,.82,.07],landmarkGlass,root);
    }
  }
  registerBuildingCollider(x,z,width+3,depth+3);
  return root;
}

novaLandmarkRoots.set("-30,-105",buildNovaLandmark("NOVA FINANCIAL TOWER",-30,-105,23,20,47,0));
novaLandmarkRoots.set("30,105",buildNovaLandmark("MARINA RESIDENCES",30,105,23,20,37,1));
novaLandmarkRoots.set("-150,35",buildNovaLandmark("NOVA EXCHANGE",-150,35,22,19,34,2));

// Authored first-district architecture: pinned CC0 building models from tevy.dev.
// The detailed procedural meshes remain as offline fallbacks until each GLB loads.
const authoredBuildingAssets = [
  { key: "office-tower", url: "https://tevy.dev/models/office-tower/v2/lod1.glb", dimensions: [46.6,70.9,29.3] },
  { key: "mixed-tenant-block", url: "https://tevy.dev/models/mixed-tenant-block/v1/lod1.glb", dimensions: [12.28,25.45,11.62] },
  { key: "pencil-building", url: "https://tevy.dev/models/pencil-building/v1/lod1.glb", dimensions: [8.24,36.45,13.81] },
  { key: "apartment-block", url: "https://tevy.dev/models/apartment-block/v2/lod1.glb", dimensions: [30.24,22.32,17.3] },
  { key: "public-housing-slab", url: "https://tevy.dev/models/public-housing-slab/v1/lod1.glb", dimensions: [54.26,16.45,12.45] },
  { key: "workshop-building", url: "https://tevy.dev/models/workshop-building/v2/lod1.glb", dimensions: [16.95,7.98,14.6] }
];
function loadAuthoredDistrictBuildings(){
  const cache=new Map();
  authoredBuildingAssets.forEach(item=>{
    cache.set(item.key,new Promise(resolve=>{
      app.assets.loadFromUrl(item.url,"container",(error,asset)=>{
        if(error||!asset?.resource){
          console.warn("CC0 architecture unavailable; retaining detailed local fallback:",item.key,error);
          resolve(null);
        }else resolve({resource:asset.resource,dimensions:item.dimensions});
      });
    }));
  });
  const targets=[...cityBuildingPlaceholders.entries(),...novaLandmarkRoots.entries()];
  targets.forEach(([key,fallback],index)=>{
    const asset=authoredBuildingAssets[index%authoredBuildingAssets.length];
    cache.get(asset.key).then(loaded=>{
      if(!loaded||!fallback||fallback._destroyed)return;
      const model=loaded.resource.instantiateRenderEntity({castShadows:true});
      model.name="Authored CC0 city architecture — "+asset.key;
      const [baseWidth,baseHeight,baseDepth]=loaded.dimensions;
      const width=fallback._visualTargetWidth||22;
      const height=fallback._visualTargetHeight||30;
      const depth=fallback._visualTargetDepth||20;
      // Fit the asset to its reserved city plot while preserving its authored proportions.
      // Preserve authored proportions; fit the largest dimension to the plot.
      const uniformScale=Math.max(.48,Math.min(1.9,width/baseWidth,height/baseHeight,depth/baseDepth));
      model.setLocalScale(uniformScale,uniformScale,uniformScale);
      model.setLocalEulerAngles(0,(index%2)*180,0);
      const position=fallback.getPosition();
      model.setPosition(position.x,0,position.z);
      app.root.addChild(model);
      model.findComponents("render").forEach(render=>{
        render.castShadows=true;render.receiveShadows=true;
        render.meshInstances.forEach(mesh=>{mesh.castShadow=true;mesh.receiveShadow=true;});
      });
      fallback.enabled=false;
      registerStreamedVisualAsset(model);
    });
  });
}
loadAuthoredDistrictBuildings();

const authoredStreetBuildingSlots = new Set([2,3,6,7,10,11]);

// Restrained architectural finishes for the close-up commercial street.
// Dark aluminium frames, recessed glazing, solid sign fascias and weather
// canopies create believable shopfront proportions without toy-like colours.
const shopFrameMat=makeMat([.075,.09,.105],.68,.34);
const shopStoneMat=makeMat([.39,.4,.38],.04,.84);
const shopSignMat=makeMat([.12,.14,.15],.18,.72);
const shopCanopyMat=makeMat([.22,.25,.27],.12,.7);
const shopGlassMat=makeMat([.045,.105,.14],.42,.19);
shopGlassMat.clearCoat=.72;
shopGlassMat.clearCoatGloss=.92;
shopGlassMat.update();
const shopInteriorMat=makeMat([.16,.14,.12],.02,.92);
const shopShelfMat=makeMat([.23,.21,.18],.04,.78);const shopCounterMat=makeMat([.29,.27,.23],.08,.7);
const shopProductMats=[
 makeMat([.34,.27,.19],0,.84),makeMat([.19,.25,.24],0,.82),
 makeMat([.42,.39,.31],0,.84),makeMat([.25,.22,.2],0,.84)
];
const shopWarmGlass=makeMat([.46,.32,.19],0,.7);
shopWarmGlass.emissive=new pc.Color(.12,.065,.028);
shopWarmGlass.emissiveIntensity=.3;
shopWarmGlass.update();

function addDetailedShopfront(side,faceX,z,width,index){
 const outward=side;
 const frontageWidth=8.1;
 // Recessed dark backing gives the glazing depth instead of a flat blue panel.
 block("Recessed retail frontage",[faceX+outward*.045,1.78,z],
  [.12,3.25,frontageWidth],shopFrameMat);
 // A shadowed, softly lit shop interior sits behind the glazing. Low shelves,
 // a checkout counter and muted product packages provide real-world scale.
 block("Retail interior back wall",[faceX-outward*2.65,1.72,z],
  [.12,3.15,7.65],shopInteriorMat);
 block("Warm shop interior ceiling",[faceX-outward*1.42,3.25,z],
  [2.35,.12,7.5],shopWarmGlass);
 for(const shelfZ of [-3.25,3.25]){
  block("Retail wall shelving",[faceX-outward*2.05,1.55,z+shelfZ],
   [.82,2.1,.16],shopShelfMat);
  for(let level=0;level<3;level++){
   block("Retail shelf ledge",[faceX-outward*1.58,.82+level*.58,z+shelfZ],
    [.92,.075,.66],shopCounterMat);
   for(let item=0;item<3;item++){
    block("Muted retail product display",
     [faceX-outward*(1.55+.07*(item%2)),1.02+level*.58,z+shelfZ-.22+item*.22],
     [.32,.28,.14],shopProductMats[(index+item+level)%shopProductMats.length]);
   }
  }
 }
 block("Retail checkout counter",[faceX-outward*1.35,1.02,z],
  [1.05,.92,2.05],shopCounterMat);
 block("Checkout counter top",[faceX-outward*1.35,1.51,z],
  [1.18,.08,2.18],shopStoneMat);
 // Stone or rendered piers divide the glazing into realistic structural bays.
 for(const offset of [-4.05,0,4.05]){
  block("Shopfront masonry pier",[faceX+outward*.12,1.78,z+offset],
   [.25,3.5,.34],shopStoneMat);
 }
 // Two fixed glazed display windows and one glazed entrance door.
 for(const offset of [-2.55,2.55]){
  block("Retail display glass",[faceX+outward*.13,1.72,z+offset],
   [.055,2.48,2.55],shopGlassMat);
  block("Retail display lower kick panel",[faceX+outward*.17,.43,z+offset],
   [.08,.24,2.48],shopFrameMat);
  block("Retail display transom",[faceX+outward*.17,3.05,z+offset],
   [.08,.12,2.58],shopFrameMat);
 }
 block("Shop entrance glazed door",[faceX+outward*.16,1.58,z],
  [.07,2.22,1.18],shopGlassMat);
 for(const doorSide of [-1,1]){
  block("Shop door vertical aluminium frame",
   [faceX+outward*.23,1.58,z+doorSide*.64],[.1,2.38,.09],shopFrameMat);
 }
 block("Shop door upper aluminium frame",[faceX+outward*.23,2.77,z],
  [.1,.1,1.36],shopFrameMat);
 block("Shop door lower kick plate",[faceX+outward*.23,.55,z],
  [.1,.18,1.36],shopFrameMat);
 block("Shop door handle",[faceX+outward*.29,1.55,z-.39],
  [.045,.38,.045],mats.metal);
 // Continuous fascia and a modest metal canopy above the entrance.
 block("Retail sign fascia",[faceX+outward*.17,3.55,z],
  [.22,.58,8.0],shopSignMat);
 block("Retail canopy support",[faceX+outward*.62,3.22,z],
  [1.08,.13,8.25],shopCanopyMat);
 block("Retail canopy underside",[faceX+outward*1.12,3.13,z],
  [.08,.07,8.0],shopFrameMat);
 // Subtle sign-panel divisions imply tenant signage while keeping the art neutral.
 for(const offset of [-2.65,0,2.65]){
  block("Shop fascia inset panel",[faceX+outward*.295,3.56,z+offset],
   [.035,.31,2.25],shopCanopyMat);
 }
 // Shallow stone sill protects the glazing from street splash.
 block("Shopfront stone sill",[faceX+outward*.19,.18,z],
  [.38,.16,8.2],shopStoneMat);
}

for (let i = 0; i < 14; i++) {
  const side = i % 2 === 0 ? -1 : 1;
  const row = Math.floor(i / 2);
  const z = -67 + row * 19;
  const width = 8 + (i % 3) * 2.5;
  const height = 12 + ((i * 7) % 18);
  const x = side * (14.8 + width / 2);
  if(authoredStreetBuildingSlots.has(i)) continue;
  const building = block("District commercial building", [x, height / 2, z], [width, height, 13], facades[i % facades.length]);
  const faceX = side * (14.8 + 0.08);
  for (let floor = 1; floor < Math.floor(height / 3.2); floor++) {
    for (let bay = 0; bay < 3; bay++) {
      const wz = z - 4 + bay * 4;
      const windowY=floor*3.1;
      block("Recessed upper-storey window surround",[faceX+side*.055,windowY,wz],
       [.13,1.72,2.38],shopFrameMat);
      block("Upper-storey reflective glazing",[faceX+side*.13,windowY,wz],
       [.045,1.42,2.08],(floor+bay+i)%5===0?mats.windowLit:shopGlassMat);
      block("Upper-storey projecting sill",[faceX+side*.18,windowY-.86,wz],
       [.32,.12,2.48],shopStoneMat);
      block("Upper-storey head trim",[faceX+side*.16,windowY+.87,wz],
       [.2,.1,2.45],shopCanopyMat);
    }
  }
  addDetailedShopfront(side,faceX,z,width,i);
  // Flat parapet and a recessed rooftop service screen finish the silhouette.
  block("Commercial roof parapet",[x,height+.28,z],[width+.25,.56,13.25],shopStoneMat);
  block("Rooftop service screen",[x,height+.82,z],[width*.62,.52,8.2],shopFrameMat);
}

// Layered green street-tree fallbacks remain visible even if optional GLBs fail.
const streetTreeSlots=[];
const foliageMaterials=[
  makeMat([.075,.29,.13],0,.92),
  makeMat([.12,.38,.17],0,.9),
  makeMat([.19,.43,.19],0,.94),
  makeMat([.25,.40,.16],0,.92)
];
for(const foliage of foliageMaterials){foliage.specular=new pc.Color(.12,.18,.1);foliage.update();}
for(const side of [-1,1]){
  for(let i=0;i<8;i++){
    const z=-65+i*18;
    block("Lamp pole",[side*7.65,3.1,z],[.13,6.2,.13],mats.metal);
    block("Lamp arm",[side*7.1,6.05,z],[1.1,.12,.12],mats.metal);
    block("Lamp head",[side*6.65,5.95,z],[.65,.18,.35],mats.windowLit);
    const treeZ=z+7,treeRoot=new pc.Entity("Layered NOVA sidewalk tree");
    treeRoot.setPosition(side*9.05,0,treeZ);app.root.addChild(treeRoot);
    const trunk=block("Tree trunk",[0,1.55,0],[.34,3.1,.34],mats.trunk,treeRoot,"cylinder");
    const crown=block("Inner foliage crown",[0,4.05,0],[1.45,2.15,1.45],foliageMaterials[0],treeRoot,"sphere");
    const foliage=[];
    const count=7+(i%3);
    for(let leaf=0;leaf<count;leaf++){
      const angle=leaf/count*Math.PI*2+(i%2)*.24;
      const ring=1.05+(leaf%3)*.13,y=3.55+(leaf%3)*.58,radius=.9+(leaf%2)*.22;
      const cluster=block("Individual leafy crown cluster",
        [Math.cos(angle)*ring,y,Math.sin(angle)*ring],
        [radius*1.35,1.15+(leaf%2)*.24,radius*1.2],
        foliageMaterials[(leaf+i)%foliageMaterials.length],treeRoot,"sphere");
      cluster.setLocalEulerAngles((leaf%3-1)*12,leaf*37,leaf%2?9:-9);
      foliage.push(cluster);
    }
    streetTreeSlots.push({x:side*9.05,z:treeZ,trunk,crown,foliage,root:treeRoot,index:streetTreeSlots.length});
  }
}

// Directional daylight.
const sun = new pc.Entity("Afternoon sun");
sun.addComponent("light", {
  type: "directional",
  color: new pc.Color(1, 0.94, 0.84),
  intensity: 1.38,
  castShadows: true,
  shadowResolution: mobileDevice ? (performanceGraphics ? 768 : 1024) : 2048,
  shadowType: pc.SHADOW_PCF3_32F,
  // Mobile uses one cascade to reduce shadow rendering cost; desktop keeps
  // the longer two-cascade coverage across the playable downtown.
  shadowDistance: mobileDevice ? 115 : 175,
  numCascades: mobileDevice ? 1 : 2,
  cascadeBlend: 0.15
});
sun.setEulerAngles(48, 32, 0);
app.root.addChild(sun);

// Apply the selected preset to both render resolution and the live shadow
// light. This makes the in-game Graphics switch affect real GPU workload,
// rather than changing pixel ratio alone.
let visualQualityProfile = null;
function applyGraphicsQuality(quality) {
  const preset = quality === "performance" ? "performance" : quality === "high" ? "high" : "balanced";
  const pixelCap = mobileDevice
    ? (preset === "performance" ? 1 : preset === "high" ? 1.5 : 1.35)
    : (preset === "performance" ? 1 : preset === "high" ? 2 : 1.75);
  currentGraphicsPixelCap = pixelCap;
  if (visualQualityProfile) visualQualityProfile = createVisualQualityProfile({ mobile: mobileDevice, quality: preset });
  app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, pixelCap) * mobileResolutionController.getScale();
  if (sun.light) {
    sun.light.shadowResolution = mobileDevice
      ? (preset === "performance" ? 768 : preset === "high" ? 1536 : 1024)
      : (preset === "performance" ? 1024 : preset === "high" ? 3072 : 2048);
    sun.light.shadowDistance = mobileDevice
      ? (preset === "performance" ? 90 : preset === "high" ? 145 : 115)
      : (preset === "performance" ? 125 : preset === "high" ? 220 : 175);
    sun.light.numCascades = preset === "high" && !mobileDevice ? 3 : preset === "performance" || mobileDevice ? 1 : 2;
  }
  app.resizeCanvas();
}

// Mobile-only adaptive resolution. It changes render pixel density—not game
// simulation speed—when sustained frame time indicates GPU pressure.
let currentGraphicsPixelCap = mobileDevice
  ? (initialGraphicsQuality === "performance" ? 1 : initialGraphicsQuality === "high" ? 1.5 : 1.35)
  : (initialGraphicsQuality === "performance" ? 1 : initialGraphicsQuality === "high" ? 2 : 1.75);
const mobileResolutionController = createMobileResolutionController({
  enabled: mobileDevice,
  onScaleChange: scale => {
    app.graphicsDevice.maxPixelRatio = Math.min(window.devicePixelRatio || 1, currentGraphicsPixelCap) * scale;
    app.resizeCanvas();
  }
});
applyGraphicsQuality(initialGraphicsQuality);

// Authored city assets use distance-aware visibility and shadow budgets.
visualQualityProfile = createVisualQualityProfile({
  mobile: mobileDevice,
  quality: initialGraphicsQuality
});
const streamedVisualAssets = [];
let visualStreamingElapsed = 0;

function registerStreamedVisualAsset(entity) {
  const renderComponents = entity.findComponents("render");
  if (!renderComponents.length) return;
  const position = entity.getPosition();
  streamedVisualAssets.push({
    entity, renderComponents,
    x: position.x, y: position.y, z: position.z,
    castingShadows: true
  });
}

// The downtown buildings were previously left outside the visual-streaming
// registry. Register each complete building root so the existing quality
// budgets actually control their visibility and shadow cost as the camera
// moves through the first district.
for (const building of cityBuildingPlaceholders.values()) {
  registerStreamedVisualAsset(building);
}
for (const landmark of novaLandmarkRoots.values()) {
  registerStreamedVisualAsset(landmark);
}

app.on("update", dt => {
  visualStreamingElapsed += dt;
  if (visualStreamingElapsed < 0.25 || streamedVisualAssets.length === 0) return;
  visualStreamingElapsed = 0;
  const view = camera.getPosition();
  for (let index = streamedVisualAssets.length - 1; index >= 0; index--) {
    const asset = streamedVisualAssets[index];
    if (!asset.entity || asset.entity._destroyed) {
      streamedVisualAssets.splice(index, 1);
      continue;
    }
    const dx = asset.x - view.x, dy = asset.y - view.y, dz = asset.z - view.z;
    const distanceSquared = dx * dx + dy * dy + dz * dz;
    const visible = shouldRenderVisualAsset(distanceSquared, visualQualityProfile);
    if (asset.entity.enabled !== visible) asset.entity.enabled = visible;
    const castShadows = visible && shouldCastVisualAssetShadow(distanceSquared, visualQualityProfile);
    if (asset.castingShadows !== castShadows) {
      setVisualAssetShadowState(asset.renderComponents, castShadows);
      asset.castingShadows = castShadows;
    }
  }
});


// A restrained cool fill light keeps shaded vehicle sides and building faces
// readable without flattening the warm afternoon key light.
const skyFill = new pc.Entity("Sky fill light");
skyFill.addComponent("light", {  type: "directional",
  color: new pc.Color(0.62, 0.74, 1),
  intensity: 0.3,
  castShadows: false
});
skyFill.setEulerAngles(205, -28, 0);
app.root.addChild(skyFill);

// Player vehicle: a temporary procedural sports-car model.
const car = new pc.Entity("Player sports car");
car.setPosition(0, 0.18, 19);
const connectedWorld = createConnectedWorld({ pc, app, treeColliders: destructibleTreeColliders, staticColliders: solidBuildingColliders });
app.root.addChild(car);
block("Car chassis", [0, 0.53, 0], [2.05, 0.58, 4.25], mats.body, car);
block("Front hood", [0, 0.82, -1.25], [1.92, 0.16, 1.35], mats.body, car);
block("Cabin", [0, 1.04, -0.22], [1.62, 0.68, 1.95], mats.glass, car);
block("Rear window", [0, 1.18, 0.78], [1.42, 0.42, 0.08], mats.glass, car);
block("Front grille", [0, 0.58, -2.17], [0.82, 0.22, 0.07], mats.metal, car);
block("Front splitter", [0, 0.28, -2.17], [2.08, 0.1, 0.32], mats.dark, car);
block("Rear diffuser", [0, 0.28, 2.12], [1.8, 0.12, 0.3], mats.dark, car);
for (const side of [-1, 1]) {
  block("Side skirt", [side * 1.02, 0.34, 0], [0.12, 0.18, 2.8], mats.metal, car);
  block("Side mirror", [side * 0.91, 1.04, -0.78], [0.28, 0.18, 0.32], mats.body, car);
}
block("Rear spoiler", [0, 1.28, 1.75], [2.0, 0.09, 0.32], mats.metal, car);

block("Front bumper", [0, 0.37, -2.13], [1.95, 0.2, 0.18], mats.trim, car);
block("Rear bumper", [0, 0.37, 2.13], [1.95, 0.2, 0.18], mats.trim, car);
for (const x of [-0.68, 0.68]) {
  block("Headlight", [x, 0.67, -2.16], [0.48, 0.2, 0.08], mats.headlight, car);
  block("Tail light", [x, 0.68, 2.16], [0.48, 0.2, 0.08], mats.red, car);
}
const wheels = [];

// Functional vehicle lighting: forward beams and brake lamps follow the car.
const indicatorOffMaterial=makeMat([.22,.075,.012],.08,.3);
const indicatorOnMaterial=makeMat([1,.38,.025],.08,.2);
indicatorOnMaterial.emissive=new pc.Color(.9,.22,.008);indicatorOnMaterial.update();
const brakeLampMaterial = makeMat([0.85, 0.018, 0.012]);
brakeLampMaterial.emissive = new pc.Color(0.28, 0.008, 0.004);
brakeLampMaterial.update();
const brakeLamps = [];
for (const x of [-0.68, 0.68]) {
  brakeLamps.push(block("Brake lamp", [x, 0.68, 2.18], [0.38, 0.18, 0.07], brakeLampMaterial, car));
}
const headlightBeams = [];
for (const x of [-0.62, 0.62]) {
  const beam = new pc.Entity("Headlight beam");
  beam.setLocalPosition(x, 0.72, -2.08);
  beam.setLocalEulerAngles(90, 0, 0);
  beam.addComponent("light", {
    type: "spot",
    color: new pc.Color(1, 0.91, 0.72),
    intensity: 2.2,
    range: 42,
    innerConeAngle: 22,
    outerConeAngle: 42,
    castShadows: false
  });
  car.addChild(beam);
  headlightBeams.push(beam);
}
const brakeGlow = new pc.Entity("Brake light glow");
brakeGlow.setLocalPosition(0, 0.8, 2.2);
brakeGlow.addComponent("light", {
  type: "point",
  color: new pc.Color(1, 0.025, 0.012),
  intensity: 0,
  range: 7,
  castShadows: false
});
car.addChild(brakeGlow);
for (const x of [-1.04, 1.04]) {
  for (const z of [-1.38, 1.38]) {
    const wheel = block("Tyre", [x, 0.27, z], [0.68, 0.28, 0.68], mats.trim, car, "cylinder");
    wheel.setLocalEulerAngles(0, 0, 90);
    wheels.push(wheel);
  }
}

// Interactive fuel stations with local fuel gauge and proximity-based refuelling.
const fuelStations=[];
const canopyMat=makeMat([.07,.11,.16],.45,.28), stationGold=makeMat([.92,.68,.18],.3,.35), pumpMat=makeMat([.78,.8,.82],.25,.35);
function buildFuelStation(x,z,label){
 const root=new pc.Entity(label);app.root.addChild(root);root.setPosition(x,0,z);
 block("Fuel forecourt",[0,.025,0],[22,.08,18],mats.concrete,root);
 block("Fuel canopy roof",[0,4.1,0],[17,.42,12],canopyMat,root);
 block("Fuel canopy trim",[0,3.85,0],[17,.12,.22],stationGold,root);
 for(const sx of [-7.3,7.3])for(const sz of [-4.8,4.8])block("Canopy support",[sx,1.95,sz],[.22,3.9,.22],mats.metal,root);
 for(const px of [-4.3,0,4.3]){
  block("Fuel pump base",[px,.55,0],[1.05,1.1,.9],pumpMat,root);
  block("Fuel pump display",[px,.98,-.48],[.68,.4,.06],mats.dark,root);
  block("Fuel pump nozzle",[px+.52,.65,-.12],[.12,.48,.12],stationGold,root);
  block("Fuel pump hose",[px+.58,.52,.2],[.07,.62,.07],mats.dark,root);
 }
 block("Station shop",[0,1.5,8],[8,3,4],districtPalettes[0],root);
 block("Station shop window",[0,1.55,5.94],[4.8,1.5,.08],mats.glass,root);
 fuelStations.push({label,x,z});
}
buildFuelStation(75,0,"NOVA FUEL • DOWNTOWN");
buildFuelStation(-135,140,"NOVA FUEL • INDUSTRIAL");

// Lightweight ambient traffic: simple NPC cars circulate along the avenue.
const trafficPaints = [
  makeMat([0.62, 0.08, 0.045], 0.35, 0.3),
  makeMat([0.12, 0.32, 0.42], 0.45, 0.28),
  makeMat([0.58, 0.58, 0.55], 0.35, 0.32),
  makeMat([0.12, 0.14, 0.17], 0.55, 0.25)
];
const traffic = [];
const trafficBrakeMaterial = makeMat([1, 0.035, 0.012], 0.12, 0.22);
function createTrafficCar(laneX, startZ, direction, paintIndex, cruiseSpeed, axis = "z") {
  const npc = new pc.Entity("NPC traffic vehicle");
  npc.setPosition(axis === "z" ? laneX : startZ, 0.08, axis === "z" ? startZ : laneX);
  if(axis === "x") npc.setEulerAngles(0,direction>0?90:-90,0);
  app.root.addChild(npc);
  const fallbackVisuals=new pc.Entity("Traffic fallback visuals");
  npc.addChild(fallbackVisuals);
  const paint = trafficPaints[paintIndex % trafficPaints.length];
  block("Traffic underbody", [0, .22, 0], [1.48, .18, 2.9], mats.dark, fallbackVisuals);
  block("Traffic body", [0, 0.48, 0], [1.72, 0.48, 3.45], paint, fallbackVisuals);
  block("Traffic bonnet", [0,.75,-1.12],[1.58,.12,1.12],paint,fallbackVisuals);
  block("Traffic cabin", [0, 0.83, 0.18], [1.38, 0.46, 1.62], mats.glass, fallbackVisuals);
  block("Traffic roof", [0,1.09,.18],[1.2,.1,1.08],paint,fallbackVisuals);
  block("Traffic windscreen", [0,.91,-.67],[1.18,.32,.06],mats.glass,fallbackVisuals).setLocalEulerAngles(-18,0,0);
  block("Traffic rear glass", [0,.91,.98],[1.16,.3,.06],mats.glass,fallbackVisuals).setLocalEulerAngles(18,0,0);
  const brakeLamps = [];
  const wheels = [];
  for (const side of [-1, 1]) {
    block("Traffic headlight", [side * 0.55, 0.52, -1.74], [0.26, 0.12, 0.06], mats.headlight, fallbackVisuals);
    brakeLamps.push(block("Traffic tail brake light", [side * 0.55, 0.52, 1.74], [0.26, 0.12, 0.06], mats.red, fallbackVisuals));
    for (const end of [-1, 1]) {
      const tyre = block("Traffic tyre", [side * 0.87, 0.25, end * 1.05], [0.22, 0.46, 0.58], mats.trim, fallbackVisuals, "cylinder");
      tyre.setLocalEulerAngles(0, 0, 90);
      wheels.push(tyre);
      block("Traffic alloy hub",[side*.99,.25,end*1.05],[.25,.22,.22],mats.metal,fallbackVisuals,"cylinder").setLocalEulerAngles(0,0,90);
    }
  }
  for(const side of [-1,1]){
    block("Traffic door handle",[side*.87,.67,.05],[.035,.05,.22],mats.metal,fallbackVisuals);
    block("Traffic wing mirror",[side*.75,.98,-.58],[.22,.12,.24],paint,fallbackVisuals);
  }
  const travelStart=startZ;
  const junctions=axis==="z"?districtRoads:[-120,-60,60,120];
  const upcoming=junctions.filter(value=>(value-travelStart)*direction>8).sort((a,b)=>Math.abs(a-travelStart)-Math.abs(b-travelStart));
  const plannedTurn=upcoming.length&&Math.random()<0.42?upcoming[0]:null;
  traffic.push({entity:npc,fallbackVisuals,direction,cruiseSpeed,currentSpeed:cruiseSpeed,hitCooldown:0,brakeLamps,wheels,wheelSpin:0,braking:false,axis,turnAt:plannedTurn,turnDirection:Math.random()<0.5?1:-1,turns:0});
  npc.setEulerAngles(0,axis==="z"?(direction>0?180:0):(direction>0?90:-90),0);
}
createTrafficCar(-2.55, -57, 1, 0, 10);
createTrafficCar(2.55, -25, -1, 1, 8.5);
createTrafficCar(-2.55, 11, 1, 2, 9);
createTrafficCar(2.55, 62, -1, 3, 11);
createTrafficCar(-2.55, 45, 1, 1, 8.2);
createTrafficCar(2.55, 15, -1, 2, 9.4);
createTrafficCar(-2.55, -76, 1, 3, 10.5);
createTrafficCar(2.55, 39, -1, 0, 8.8);
// East-west traffic gives the expanded cross-avenues life.
createTrafficCar(-137.45,-145,1,0,8.5,"x");
createTrafficCar(-142.55,145,-1,1,9.2,"x");
createTrafficCar(-67.45,-145,1,2,10,"x");
createTrafficCar(-72.55,145,-1,3,8.8,"x");
createTrafficCar(72.55,-145,1,0,9.5,"x");
createTrafficCar(67.45,145,-1,2,8.3,"x");
createTrafficCar(212.55,-145,1,1,10.2,"x");
createTrafficCar(207.45,145,-1,3,9,"x");

// Reuse the bundled, licensed CC0 fleet for AI traffic. This removes
// third-party CORS/network dependency and shares the game's local vehicle assets.
function loadDetailedTrafficCars(){
 const base=import.meta.env.BASE_URL+"models/vehicles/";
 const variants=[
  base+"sedan.glb",
  base+"sport-coupe.glb",
  base+"suv.glb"
 ];
 const cache=new Map();
 traffic.forEach((item,index)=>{
  const url=variants[index%variants.length];
  if(!cache.has(url))cache.set(url,new Promise(resolve=>{
   app.assets.loadFromUrl(url,"container",(error,asset)=>{
    if(error||!asset?.resource){console.warn("Detailed CC0 traffic vehicle unavailable:",url,error);resolve(null);}
    else resolve(asset.resource);
   });
  }));
  cache.get(url).then(resource=>{
   if(!resource||!item.entity||item.entity._destroyed)return;
   const model=resource.instantiateRenderEntity({castShadows:true});
   model.name="Detailed CC0 AI traffic vehicle";
   model.setLocalScale(1,1,1);
   model.setLocalEulerAngles(0,item.axis==="z"?180:0,0);
   item.entity.addChild(model);
   model.findComponents("render").forEach(render=>{
    render.castShadows=true;render.receiveShadows=true;
    render.meshInstances.forEach(mesh=>{mesh.castShadow=true;mesh.receiveShadow=true;});
   });
   item.importedWheels=["wheel-front-left","wheel-front-right","wheel-rear-left","wheel-rear-right"].map(name=>model.findByName(name)).filter(Boolean);
   item.importedTrafficModel=model;
   if(item.fallbackVisuals)item.fallbackVisuals.enabled=false;
  });
 });
}
loadDetailedTrafficCars();

// Additional real-scale traffic assets: CC0 models from tevy.dev.
// These are detailed authored assets with PBR materials, not low-poly placeholders.
// The renderer is 3D internally; the target presentation remains photorealistic.
function createSpecialTrafficFallback(type,parent){
 const root=new pc.Entity("Temporary "+type+" vehicle fallback");
 parent.addChild(root);
 const paint=type==="bus"?makeMat([.78,.78,.72],.12,.48):
  type==="minibus"?makeMat([.82,.72,.24],.08,.5):
  type==="taxi"?makeMat([.86,.72,.12],.12,.42):makeMat([.12,.15,.17],.22,.38);
 const glass=makeMat([.025,.075,.105],.18,.22);
 const rubber=mats.trim,chrome=mats.metal;
 const wheels=[];
 if(type==="bus"||type==="minibus"){
  const length=type==="bus"?8.4:4.2,width=type==="bus"?2.35:1.82,height=type==="bus"?2.85:2.05;
  block("Fallback chassis",[0,.38,0],[width*.94,.42,length*.96],rubber,root);
  block("Fallback body",[0,height*.48,0],[width,height*.72,length],paint,root);
  block("Fallback window band",[0,height*.72,-.02],[width+.015,height*.25,length*.78],glass,root);
  block("Fallback roof",[0,height*.88,0],[width*.98,.16,length*.98],paint,root);
  block("Fallback front glass",[0,height*.7,-length*.49],[width*.78,height*.25,.045],glass,root);
  for(const side of [-1,1]){
   for(const end of (type==="bus"?[-.34,.34]:[-.31,.31])){
    const wheel=block("Fallback tyre",[side*(width*.51),.36,end*length],[.25,.66,.72],rubber,root,"cylinder");
    wheel.setLocalEulerAngles(0,0,90);wheels.push(wheel);
   }
  }
 }else if(type==="motorcycle"){
  block("Fallback motorcycle frame",[0,.82,0],[.28,.32,1.18],chrome,root);
  block("Fallback fuel tank",[0,1.12,-.08],[.62,.48,.72],paint,root);
  block("Fallback seat",[0,1.22,.48],[.48,.16,.66],rubber,root);
  block("Fallback front fork",[0,.78,-.78],[.12,.78,.12],chrome,root);
  for(const z of [-.88,.82]){
   const wheel=block("Fallback motorcycle tyre",[0,.38,z],[.2,.76,.76],rubber,root,"cylinder");
   wheel.setLocalEulerAngles(0,0,90);wheels.push(wheel);
  }
  block("Fallback handlebar",[0,1.42,-.72],[1.02,.08,.08],chrome,root);
 }else{
  block("Fallback taxi chassis",[0,.28,0],[1.62,.22,4.1],rubber,root);
  block("Fallback taxi body",[0,.55,0],[1.82,.58,4.2],paint,root);
  block("Fallback taxi cabin",[0,.98,.12],[1.52,.72,2.05],glass,root);
  block("Fallback taxi roof",[0,1.36,.12],[1.42,.12,1.8],paint,root);
  block("Fallback taxi bonnet",[0,.82,-1.48],[1.7,.16,1.15],paint,root);
  for(const side of [-1,1])for(const z of [-1.32,1.32]){
   const wheel=block("Fallback taxi tyre",[side*.91,.28,z],[.22,.48,.58],rubber,root,"cylinder");
   wheel.setLocalEulerAngles(0,0,90);wheels.push(wheel);
  }
 } return {root,wheels};
}
function addSpecialTraffic(type,x,z,direction,speed,axis="z"){
 const entity=new pc.Entity(type==="bus"?"City bus traffic":type==="minibus"?"Commercial minibus traffic":type==="taxi"?"Taxi traffic":"Motorcycle traffic");
 entity.setPosition(axis==="z"?x:z,.06,axis==="z"?z:x);
 const yaw=axis==="z"?(direction>0?180:0):(direction>0?90:-90);
 entity.setEulerAngles(0,yaw,0);
 app.root.addChild(entity);
 const fallback=createSpecialTrafficFallback(type,entity);
 const item={
  entity,fallbackVisuals:fallback.root,direction,cruiseSpeed:speed,currentSpeed:speed,
  hitCooldown:0,brakeLamps:[],wheels:fallback.wheels,wheelSpin:0,braking:false,
  axis,turnAt:null,turnDirection:1,turns:1,specialType:type
 };
 traffic.push(item);
 return item;
}
const specialTrafficRequests=[];
function spawnSpecialTraffic(type,x,z,direction,speed,axis="z"){
 const item=addSpecialTraffic(type,x,z,direction,speed,axis);
 specialTrafficRequests.push(item);
}
spawnSpecialTraffic("bus",-5.25,-226,1,7.2);
spawnSpecialTraffic("bus",5.25,226,-1,7.0);
spawnSpecialTraffic("minibus",5.25,-202,1,8.8);
spawnSpecialTraffic("minibus",-5.25,202,-1,8.5);
spawnSpecialTraffic("motorcycle",-1.15,-184,1,10.5);
spawnSpecialTraffic("motorcycle",1.15,184,-1,10.2);
spawnSpecialTraffic("motorcycle",-1.15,-236,1,9.8);
spawnSpecialTraffic("motorcycle",1.15,236,-1,10.0);
spawnSpecialTraffic("taxi",-8.85,-214,1,8.1);
spawnSpecialTraffic("taxi",8.85,214,-1,8.3);
function loadSpecialTrafficModels(){
 const modelInfo={
  // Pinned CC0 1.0 assets. Use a conventional road bus and plain delivery van,
  // avoiding the left-kerb bus layout and futuristic cyber-styled cargo van.
  bus:{url:"https://tevy.dev/models/city-bus/v1/lod1.glb",scale:1},
  minibus:{url:"https://tevy.dev/models/kei-van/v1/lod1.glb",scale:1},
  motorcycle:{url:"https://tevy.dev/models/motor-scooter/v1/lod1.glb",scale:1},
  taxi:{url:"https://tevy.dev/models/yellow-taxi/v1/lod1.glb",scale:1}
 };
 // Load each unique GLB only once, then instantiate it for every matching vehicle.
 // This avoids repeated mobile downloads when several buses, taxis or bikes share a model.
 const sharedLoads=new Map();
 for(const item of specialTrafficRequests){
  const info=modelInfo[item.specialType];
  if(!sharedLoads.has(info.url)){
   sharedLoads.set(info.url,new Promise(resolve=>{
    app.assets.loadFromUrl(info.url,"container",(error,asset)=>{
     if(error||!asset?.resource){
      console.warn("CC0 special traffic model unavailable:",item.specialType,error);
      resolve(null);
     }else resolve(asset.resource);
    });
   }));
  }
  sharedLoads.get(info.url).then(resource=>{
   if(!resource){
    // Keep the traffic entity alive if a remote model is unavailable; the
    // game can continue rather than silently removing that road user.
    return;
   }
   if(!item.entity||item.entity._destroyed)return;
   const model=resource.instantiateRenderEntity();
   model.name="CC0 "+item.specialType+" traffic model";
   item.entity.addChild(model);
   model.setLocalPosition(0,0,0);
   model.setLocalScale(info.scale,info.scale,info.scale);
   model.enabled=true;
   if(item.fallbackVisuals)item.fallbackVisuals.enabled=false;
  });
 }
}

// Pedestrian figures with simple looping walk cycles along the sidewalks.
const skinTones=[
 makeMat([.24,.105,.055],.02,.88),makeMat([.38,.18,.095],.02,.86),
 makeMat([.55,.32,.19],.02,.86),makeMat([.68,.43,.29],.02,.86)
];
const clothingMats=[
 makeMat([.08,.18,.34],.02,.82),makeMat([.48,.09,.065],.02,.84),
 makeMat([.08,.29,.17],.02,.86),makeMat([.3,.22,.12],.02,.88),
 makeMat([.52,.43,.24],.02,.88),makeMat([.22,.2,.28],.02,.84)
];
const trouserMats=[
 makeMat([.045,.055,.075],.02,.9),makeMat([.1,.13,.18],.02,.88),
 makeMat([.28,.2,.12],.02,.9)
];
const shoeMat=makeMat([.035,.038,.042],.05,.68);
const hairMats=[makeMat([.025,.018,.014],.02,.96),makeMat([.09,.055,.03],.02,.9)];
const pedestrianEyeMat=makeMat([.018,.012,.01],.02,.72);
const pedestrians=[];
function createPedestrian(x,z,outfit,facing=0,walkDirection=1,axis="z",min=-72,max=72){
 const person=new pc.Entity("Street pedestrian character");
 person.setPosition(x,.12,z);person.setEulerAngles(0,facing,0);app.root.addChild(person);
 const skin=skinTones[(outfit*3+1)%skinTones.length];
 const shirt=clothingMats[outfit%clothingMats.length];
 const trousers=trouserMats[outfit%trouserMats.length];
 // Layered body proportions: neck, shoulders, torso, forearms and lower legs.
 block("Pedestrian neck",[0,1.43,0],[.19,.25,.19],skin,person,"cylinder");
 block("Pedestrian shirt torso",[0,1.02,0],[.58,.82,.32],shirt,person);
 block("Pedestrian shirt hem",[0,.64,0],[.59,.12,.33],shirt,person);
 block("Pedestrian collar",[0,1.39,-.012],[.27,.12,.29],shirt,person);
 const head=block("Pedestrian head",[0,1.68,-.015],[.34,.43,.33],skin,person,"sphere");
 block("Pedestrian hair",[0,1.87,.005],[.35,.19,.34],hairMats[outfit%2],person,"sphere");
 // Subtle facial features, oriented toward the character's forward (-Z) direction.
 for(const side of [-1,1]){
  block("Pedestrian eye",[side*.075,1.72,-.173],[.035,.045,.018],pedestrianEyeMat,person,"sphere");
  block("Pedestrian ear",[side*.18,1.67,-.005],[.055,.09,.07],skin,person,"sphere");
 }
 block("Pedestrian nose",[0,1.67,-.205],[.055,.085,.055],skin,person,"sphere");
 const legs=[],arms=[];
 for(const side of [-1,1]){
  const leg=block("Pedestrian upper leg",[side*.15,.42,0],[.19,.52,.21],trousers,person);
  legs.push(leg);
  block("Pedestrian lower leg",[side*.15,.16,-.015],[.16,.28,.18],trousers,person);
  block("Pedestrian shoe",[side*.15,.055,-.075],[.2,.12,.34],shoeMat,person);
  const arm=block("Pedestrian upper arm",[side*.36,1.04,0],[.17,.49,.19],shirt,person);
  arms.push(arm);
  block("Pedestrian forearm",[side*.37,.73,-.015],[.13,.28,.14],skin,person,"cylinder");
  block("Pedestrian hand",[side*.37,.57,-.025],[.12,.14,.12],skin,person,"sphere");
 }
 // Rotate outfit/accessory mix across the crowd without expensive skinned meshes.
 if(outfit%4===1){
  block("Pedestrian shoulder bag",[.34,.94,.12],[.25,.38,.15],stallCrate,person);
  block("Pedestrian bag strap",[.12,1.13,-.015],[.055,.56,.055],shoeMat,person).setLocalEulerAngles(0,0,-24);
 }
 if(outfit%5===2){
  block("Pedestrian cap",[0,1.94,-.035],[.39,.09,.38],clothingMats[(outfit+2)%clothingMats.length],person);
 }
 const pedestrian={entity:person,legs,arms,phase:outfit*.9,direction:walkDirection,axis,min,max,spawnPosition:new pc.Vec3(x,.12,z),spawnYaw:facing,hitState:"walking",hitTimer:0,respawnTimer:0,hitYaw:0,fallPitch:78,hitSide:1};
 pedestrians.push(pedestrian);
 return pedestrian;
}
createPedestrian(-9.1, -51, 0, 90, 1); createPedestrian(9.1, -35, 1, -90, -1);
createPedestrian(-9.1, -5, 2, 90, 1); createPedestrian(9.1, 22, 3, -90, -1); createPedestrian(-9.1, 61, 1, 90, -1);
for(const avenueX of [-120,-60,60,120]){
 createPedestrian(avenueX-9.1,-185,0,0,1,"z",-245,245);
 createPedestrian(avenueX+9.1,185,2,180,-1,"z",-245,245);
}
for(const streetZ of [-210,-140,140,210]){
 createPedestrian(-145,streetZ-9.1,1,90,1,"x",-155,155);
 createPedestrian(145,streetZ+9.1,3,-90,-1,"x",-155,155);
}

// Load one shared rigged CC0 pedestrian asset and instantiate it across the sidewalks.
function loadRealisticPedestrians(){
 app.assets.loadFromUrl("https://tevy.dev/models/casual-walker/v1/lod1.glb","container",(error,asset)=>{
  if(error||!asset?.resource){console.warn("CC0 pedestrian character unavailable:",error);return;}
  const clips=asset.resource.animations||[];
  if(!clips.length){console.warn("CC0 pedestrian GLB has no animation clips");return;}
  pedestrians.forEach(pedestrian=>{
   const entity=pedestrian.entity;
   if(!entity||entity._destroyed||pedestrian.importedModel)return;
   const model=asset.resource.instantiateRenderEntity({castShadows:true});
   model.name="CC0 animated pedestrian character";
   model.setLocalPosition(0,0,0);model.setLocalScale(.94,.94,.94);
   entity.addChild(model);
   model.findComponents("render").forEach(render=>{
    render.castShadows=true;render.receiveShadows=true;
    render.meshInstances.forEach(mesh=>{mesh.castShadow=true;mesh.receiveShadow=true;});
   });
   model.addComponent("anim",{activate:true});
   clips.forEach(clip=>model.anim.assignAnimation(clip.resource.name,clip.resource));
   const names=clips.map(clip=>clip.resource.name);
   const wanted=pedestrian.activity?names.find(name=>/idle/i.test(name)):names.find(name=>/walk/i.test(name));
   model.anim.baseLayer.play(wanted||names[0]);
   [...entity.children].forEach(child=>{if(child!==model)child.enabled=false;});
   pedestrian.importedModel=model;
  });
 });
}
// Run after the full pedestrian population has been created below.
// Marked pedestrian crossings and two crossing routes across north-south avenues.
const pedestrianCrossings=[{x:-120,z:35},{x:60,z:-105}];
for(const crossing of pedestrianCrossings){
 for(let stripe=-4;stripe<=4;stripe++){
  block("Pedestrian zebra crossing",[crossing.x,0.085,crossing.z+stripe*.9],[14,.035,.48],mats.white);
 }
}
function createCrossingPedestrian(crossing,outfit,direction){
 const startX=crossing.x+(direction>0?-10:10);
 const endX=crossing.x+(direction>0?10:-10);
 const person=createPedestrian(startX,crossing.z,outfit,direction>0?90:-90,direction,"x",Math.min(startX,endX),Math.max(startX,endX));
 person.crossing={centerX:crossing.x,centerZ:crossing.z,startX,endX,waiting:true,waitTimer:0};
}
createCrossingPedestrian(pedestrianCrossings[0],1,1);
createCrossingPedestrian(pedestrianCrossings[0],2,-1);
createCrossingPedestrian(pedestrianCrossings[1],3,1);

// Ambient life: vendors, customers and passengers make the district feel occupied.
const streetActivities=[];
function addStreetActor(x,z,outfit,facing,role){
 const actor=createPedestrian(x,z,outfit,facing,1,"z",z,z);
 actor.activity=role;
 actor.entity.name=role==="vendor"?"Market shopkeeper":role==="passenger"?"Waiting passenger":"Market customer";
 actor.idlePhase=outfit*.7;
 streetActivities.push(actor);
 return actor;
}
function addShoppingBag(actor,side=1){
 block("Customer shopping bag",[side*.43,.77,.16],[.28,.34,.2],stallCrate,actor.entity);
 block("Shopping bag handle",[side*.43,.97,.16],[.16,.07,.07],mats.dark,actor.entity);
}
const marketVendorA=addStreetActor(24.2,10.4,2,90,"vendor");
const marketCustomerA=addStreetActor(30.2,16.2,4,-90,"customer");addShoppingBag(marketCustomerA,1);
const marketVendorB=addStreetActor(34.2,18.4,1,90,"vendor");
const marketCustomerB=addStreetActor(28.5,24.2,3,-90,"customer");addShoppingBag(marketCustomerB,-1);
const busPassengerA=addStreetActor(-11.2,-55,0,0,"passenger");
const busPassengerB=addStreetActor(11.2,52,3,180,"passenger");
// The varied four-model CC0 character loader runs at startup below.
// Produce baskets and stacked goods around the open-air stalls.
for(const [x,z] of [[24.8,12.2],[31.8,18.2],[24.8,26.2]]){
 for(let row=0;row<2;row++)for(let col=0;col<3;col++){
  const goods=block("Market produce basket",[x+col*.48,1.05+row*.34,z],[.4,.28,.42],kioskPaints[(row+col)%kioskPaints.length]);
  goods.setEulerAngles(0,(row*col*17)%30,0);
 }
}
// A few people stand by the roadside shops as if browsing their shelves.
const kioskBrowsers=[
 addStreetActor(-20.2,-188,5,90,"customer"),
 addStreetActor(20.2,-118,2,-90,"customer"),
 addStreetActor(-20.2,118,4,90,"customer"),
 addStreetActor(20.2,188,1,-90,"customer")
];
for(const actor of kioskBrowsers)addShoppingBag(actor,actor.entity.getPosition().x<0?1:-1);

// City lighting: warm street lamps and a gradual day/night cycle.
const streetLights=[];
const streetLampMaterial=makeMat([.12,.14,.18],.5,.32);
const lampGlowMaterial=makeMat([1,.76,.38],.25,.18);
const lampGlowLights=[];
function buildStreetLight(x,z,side=1){
 const pole=new pc.Entity("NOVA streetlight");app.root.addChild(pole);pole.setPosition(x,0,z);
 block("Streetlight pole",[0,3.25,0],[.16,6.5,.16],streetLampMaterial,pole);
 block("Streetlight arm",[side*.85,6.25,0],[1.8,.14,.14],streetLampMaterial,pole);
 const bulb=block("Streetlight bulb",[side*1.65,6.12,0],[.38,.16,.38],lampGlowMaterial,pole,"sphere");
 const glow=new pc.Entity("Streetlight illumination");glow.addComponent("light",{type:"omni",color:new pc.Color(1,.72,.42),intensity:0,range:17,falloffMode:1});glow.setPosition(x+side*1.65,5.9,z);app.root.addChild(glow);
 streetLights.push({root:pole,bulb,glow,x,z,side,broken:false,resetTimer:0,tilt:0});
}
for(const z of [-220,-170,-120,-70,-20,30,80,130,180,230]){
 buildStreetLight(-8.8,z,1);buildStreetLight(8.8,z,-1);
}
for(const x of [-140,-80,-20,40,100,160,220]){
 buildStreetLight(x,-8.8,1);buildStreetLight(x,8.8,-1);
}
const nightAmbient=new pc.Color(.055,.075,.16);
const dayAmbient=new pc.Color(.58,.61,.68);
const daySky=new pc.Color(.72,.88,1);
const nightSky=new pc.Color(.035,.05,.12);const dayFog=new pc.Color(.43,.61,.77);
const nightFog=new pc.Color(.025,.04,.085);
let worldTime=0.32; // start in late morning; one full cycle lasts about four real minutes.
const cycleDuration=240;
const cycleLabel=document.createElement("div");cycleLabel.className="cycle-status";cycleLabel.textContent="11:40 • DAY";document.querySelector("#game-stage").appendChild(cycleLabel);
const skyDome=new pc.Entity("NOVA sky dome");
skyDome.addComponent("render",{type:"sphere"});
skyDome.setLocalScale(900,900,900);app.root.addChild(skyDome);
// An equirectangular canvas sky gives the dome a blue upper sky and warm horizon.
const skyCanvas=document.createElement("canvas");
skyCanvas.width=1024;skyCanvas.height=512;
const skyContext=skyCanvas.getContext("2d");
const skyGradient=skyContext.createLinearGradient(0,0,0,512);
skyGradient.addColorStop(0,"#2879c8");
skyGradient.addColorStop(.34,"#65b6e8");
skyGradient.addColorStop(.64,"#c4e4ed");
skyGradient.addColorStop(.79,"#ffd39b");
skyGradient.addColorStop(.9,"#f2b98d");
skyGradient.addColorStop(1,"#88b4c9");
skyContext.fillStyle=skyGradient;skyContext.fillRect(0,0,1024,512);
let skySeed=91827;
const skyRand=()=>{skySeed=(skySeed*1664525+1013904223)>>>0;return skySeed/4294967296;};
for(let i=0;i<115;i++){
  const x=skyRand()*1024,y=55+skyRand()*310,w=24+skyRand()*115,h=2+skyRand()*7;
  skyContext.fillStyle="rgba(255,255,255,"+(.045+skyRand()*.065)+")";
  skyContext.beginPath();skyContext.ellipse(x,y,w,h,skyRand()*.08,0,Math.PI*2);skyContext.fill();
}
const skyTexture=new pc.Texture(app.graphicsDevice,{width:1024,height:512,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
skyTexture.name="KENNIX NOVA CITY atmospheric sky";skyTexture.addressU=pc.ADDRESS_REPEAT;skyTexture.addressV=pc.ADDRESS_CLAMP_TO_EDGE;skyTexture.setSource(skyCanvas);
const skyMaterial=new pc.StandardMaterial();skyMaterial.diffuse=new pc.Color(1,1,1);skyMaterial.emissive=new pc.Color(.94,.97,1);skyMaterial.emissiveMap=skyTexture;skyMaterial.emissiveIntensity=.9;skyMaterial.cull=pc.CULLFACE_FRONT;skyMaterial.update();skyDome.render.meshInstances[0].material=skyMaterial;

// Real-world image-based lighting: a CC0 city HDRI adds natural reflected
// colour and broad environmental highlights to vehicle paint, glass and metal.
// Keep the animated sky dome for the day/night cycle; use the HDRI as the
// physically based reflection and ambient-light source only.
const cityEnvironmentUrl="https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/sunset_jhbcentral_2k.hdr";
app.assets.loadFromUrl(cityEnvironmentUrl,"texture",(error,asset)=>{
 if(error||!asset?.resource){
  console.warn("KENNIX city HDR environment unavailable; using local lighting.",error);
  return;
 }
 try{
  const lighting=pc.EnvLighting.generateLightingSource(asset.resource);
  const atlas=pc.EnvLighting.generateAtlas(lighting,{});
  lighting.destroy();
  app.scene.envAtlas=atlas;
  app.scene.skyboxIntensity=1.05;
  // The animated sky dome handles changing time-of-day colour.
  console.info("Loaded Johannesburg city HDR reflections from Poly Haven.");
 }catch(environmentError){
  console.warn("KENNIX HDR environment conversion failed; keeping local lighting.",environmentError);
 }
});

// A visible warm sun disk sits low over the distant skyline.
const sunCoreMaterial=makeMat([1,.72,.34],0,.3);
sunCoreMaterial.emissive=new pc.Color(1,.58,.22);sunCoreMaterial.emissiveIntensity=1.4;sunCoreMaterial.update();
const sunHaloMaterial=makeMat([1,.52,.2],0,.7);
sunHaloMaterial.emissive=new pc.Color(.9,.34,.12);sunHaloMaterial.emissiveIntensity=.55;sunHaloMaterial.update();
const sunHalo=block("NOVA sunset halo",[-220,126,-350],[34,34,34],sunHaloMaterial,app.root,"sphere");
const sunVisual=block("NOVA visible sun",[-220,126,-350],[12,12,12],sunCoreMaterial,app.root,"sphere");
function updateWorldLighting(dt){
 worldTime=(worldTime+dt/cycleDuration)%1;
 const daylight=clamp((Math.sin((worldTime-.25)*Math.PI*2)+.18)/1.18,0,1);
 const night=1-daylight;
 for(const beam of headlightBeams){
  beam.enabled=night>.12;
  beam.light.intensity=night*2.4;
 }
 mats.headlight.emissive=new pc.Color(.9,.82,.62);
 mats.headlight.emissiveIntensity=night*.7;
 mats.headlight.update();
 mats.windowLit.emissiveIntensity=night*.85;
 mats.windowLit.update();
 const blend=(a,b,t)=>new pc.Color(a.r+(b.r-a.r)*t,a.g+(b.g-a.g)*t,a.b+(b.b-a.b)*t);
 app.scene.ambientLight=blend(nightAmbient,dayAmbient,daylight);
 app.scene.fogColor=blend(nightFog,dayFog,daylight);
 skyMaterial.emissive=blend(nightSky,daySky,daylight);skyMaterial.diffuse=skyMaterial.emissive;skyMaterial.update();
 sunVisual.enabled=daylight>.08;sunHalo.enabled=daylight>.08;
 sunCoreMaterial.emissiveIntensity=1.4*daylight;sunCoreMaterial.update();
 sunHaloMaterial.emissiveIntensity=.55*daylight;sunHaloMaterial.update();
 if(typeof sun!=="undefined"&&sun.light)sun.light.intensity=.12+daylight*1.05;
 for(const item of streetLights){
  item.glow.light.intensity=night*.9;
  item.bulb.render.material=night>.15?lampGlowMaterial:streetLampMaterial;
 }
 const totalMinutes=Math.floor(worldTime*24*60),hours=Math.floor(totalMinutes/60),minutes=totalMinutes%60;
 cycleLabel.textContent=String(hours).padStart(2,"0")+":"+String(minutes).padStart(2,"0")+(daylight>.45?" • DAY":" • NIGHT");
}

// Traffic signal props at the two main junctions.
const signalLamps = [];
const signalRed = makeMat([0.62, 0.025, 0.018]); const signalGreen = makeMat([0.025, 0.48, 0.12]);
for (const junctionZ of [-43, 39]) {
  for (const side of [-1, 1]) {
    block("Traffic signal pole", [side * 6.8, 2.1, junctionZ - 5.2], [0.13, 4.2, 0.13], mats.metal);
    block("Traffic signal housing", [side * 6.8, 4.0, junctionZ - 5.2], [0.48, 1.25, 0.34], mats.dark);
    const redLamp = block("Traffic red lamp", [side * 6.8, 4.35, junctionZ - 5.0], [0.22, 0.22, 0.08], signalRed, app.root, "sphere");
    const greenLamp = block("Traffic green lamp", [side * 6.8, 3.65, junctionZ - 5.0], [0.22, 0.22, 0.08], signalGreen, app.root, "sphere");
    signalLamps.push({ red: redLamp, green: greenLamp });
  }
}

const raceRoute = [-24,-62,-100,-138,-176,-214];

// Authored CC0 AI opponents for the street sprint.
const raceOpponents=[];
const raceOpponentSpecs=[
 {x:-2.65,speed:13.4,url:"https://tevy.dev/models/muscle-car/v1/lod1.glb",name:"AI Vortex"},
 {x:2.65,speed:12.2,url:"https://tevy.dev/models/family-sedan/v1/lod1.glb",name:"AI Sedan"}
];
function loadRaceOpponents(){
 raceOpponentSpecs.forEach((spec,index)=>{
  if(raceOpponents[index]?.entity)return;
  const entity=new pc.Entity(spec.name);app.root.addChild(entity);
  const opponent={entity,spec,model:null,z:19+index*2.4,currentSpeed:0,finished:false,wheels:[]};
  raceOpponents[index]=opponent;
  entity.setPosition(spec.x,.06,opponent.z);
  // AI uses the same forward (-Z) orientation as the player car.
  entity.setEulerAngles(0,0,0);
  app.assets.loadFromUrl(spec.url,"container",(error,asset)=>{
   if(error||!asset?.resource){console.warn("Race opponent vehicle unavailable:",spec.url,error);return;}
   const model=asset.resource.instantiateRenderEntity();
   model.name=spec.name+" detailed model";model.setLocalScale(.78,.78,.78);entity.addChild(model);
   model.findComponents("render").forEach(render=>{render.castShadows=true;render.receiveShadows=true;render.meshInstances.forEach(mesh=>{mesh.castShadow=true;mesh.receiveShadow=true;});});
   opponent.model=model;
   opponent.wheels=["wheel_FL","wheel_FR","wheel_RL","wheel_RR"].map(name=>model.findByName(name)).filter(Boolean);
  });
 });
}
function resetRaceOpponents(){
 loadRaceOpponents();
 raceOpponents.forEach((opponent,index)=>{
  if(!opponent)return;
  opponent.z=19+index*2.4;opponent.currentSpeed=0;opponent.finished=false;
  opponent.entity.setPosition(opponent.spec.x,.06,opponent.z);
  opponent.entity.setEulerAngles(0,0,0);opponent.entity.enabled=true;
 });
}
function updateRaceOpponents(dt){
 if(!raceActive||raceCountdownEnd>performance.now())return;
 const playerProgress=Math.max(0,19-car.getPosition().z);
 raceOpponents.forEach((opponent,index)=>{
  if(!opponent||opponent.finished)return;
  const aiProgress=19-opponent.z;
  const gap=playerProgress-aiProgress;
  const pace=opponent.spec.speed+(gap>18?2.4:gap< -18?-1.8:0);
  opponent.currentSpeed+=(pace-opponent.currentSpeed)*Math.min(1,dt*1.15);
  opponent.z-=opponent.currentSpeed*dt;
  // Keep opponents in their grid lanes; broad wandering looked like loss of control.
  const laneShift=Math.sin((19-opponent.z)*.012+index)*.10;
  const x=opponent.spec.x+laneShift;
  opponent.entity.setPosition(x,.06,opponent.z);
  opponent.wheels.forEach(wheel=>wheel.rotateLocal(opponent.currentSpeed*dt*105,0,0));
  if(opponent.z<=raceRoute[raceRoute.length-1]-2)opponent.finished=true;
 });
}

const raceGates = raceRoute.map((z,i)=>{
 const gate=new pc.Entity("Race checkpoint "+(i+1));app.root.addChild(gate);
 block("Checkpoint left post",[-5.1,2.1,0],[.22,4.2,.22],mats.paint,gate).setLocalPosition(-5.1,2.1,z);
 block("Checkpoint right post",[5.1,2.1,z],[.22,4.2,.22],mats.paint,gate);
 block("Checkpoint top beam",[0,4.15,z],[10.4,.22,.22],mats.paint,gate);
 gate.enabled=false;return gate;
});

const vehicleCatalog = [
 {id:"sport",modelKind:"sedan",name:"ELVARO S",className:"LUXURY SEDAN",paint:[.62,.66,.7],acceleration:12.8,maxSpeed:43,handling:1.02,braking:1.05,grip:1.02,owned:true},
 {id:"suv",modelKind:"suv",name:"VORGEN GX",className:"LUXURY 4×4",paint:[.025,.032,.045],acceleration:9.2,maxSpeed:32,handling:.78,braking:1.28,grip:1.18,owned:false},
 {id:"lexora",modelKind:"crossover",name:"LEXORA X7",className:"LUXURY CROSSOVER",paint:[.9,.9,.86],acceleration:10.8,maxSpeed:37,handling:.91,braking:1.12,grip:1.1,owned:false},
 {id:"highlander",modelKind:"familySUV",name:"TERRANO H8",className:"FAMILY SUV",paint:[.035,.095,.2],acceleration:10.2,maxSpeed:35,handling:.86,braking:1.16,grip:1.12,owned:false},
 {id:"hilux",modelKind:"pickup",name:"RAVOK T",className:"4×4 PICKUP",paint:[.34,.37,.39],acceleration:9.8,maxSpeed:34,handling:.8,braking:1.22,grip:1.2,owned:false},
 {id:"landcruiser",modelKind:"offroad",name:"MONTERO LX",className:"FULL-SIZE OFF-ROAD SUV",paint:[.075,.16,.105],acceleration:9.4,maxSpeed:33,handling:.76,braking:1.25,grip:1.24,owned:false},
 {id:"hyper",modelKind:"hyper",name:"VELTRIX R",className:"SUPERCAR",paint:[.62,.025,.018],acceleration:17.2,maxSpeed:53,handling:1.16,braking:1.12,grip:1.08,owned:false}
];
const savedGarage=(()=>{try{return JSON.parse(localStorage.getItem("kxic-garage")||"{}")}catch{return {}}})();
const savedUnlocks=(()=>{try{return JSON.parse(localStorage.getItem("kxic-unlocked")||'["sport"]')}catch{return ["sport"]}})();
vehicleCatalog.forEach(v=>{v.owned=savedUnlocks.includes(v.id)||v.id==="sport"});
let selectedVehicle=vehicleCatalog.find(v=>v.id===savedGarage.vehicle&&v.owned)||vehicleCatalog[0];
let selectedPaint=Array.isArray(savedGarage.paint)?savedGarage.paint:selectedVehicle.paint;
// Migrate the original near-black starter paint to the new pearl-white default.
if(selectedVehicle.id==="sport"&&selectedPaint.length===3&&selectedPaint[0]<.08&&selectedPaint[1]<.12&&selectedPaint[2]<.18){selectedPaint=[.92,.93,.95];}
let cameraMode=["chase","far","bonnet","cockpit"].includes(localStorage.getItem("kxic-camera"))?localStorage.getItem("kxic-camera"):"chase",gamePaused=true,damage=Math.max(0,Math.min(100,Number(localStorage.getItem("kxic-damage")||0))),raceActive=false,raceStart=0,raceCountdownEnd=0,raceCheckpoint=0,bestRace=Number(localStorage.getItem("kxic-best-race")||0),drivenDistance=Number(localStorage.getItem("kxic-distance")||0),playerXP=Number(localStorage.getItem("kxic-xp")||0),playerLevel=Math.max(1,Math.floor(playerXP/1000)+1);let lastDistanceSave=Math.floor(drivenDistance/10);let activeCityMode="freeroam";let selectedCircuitMode="circuit";
const garagePaints=[{name:"Pearl White",rgb:[.92,.93,.95]},{name:"Midnight",rgb:[.035,.07,.12]},{name:"Crimson",rgb:[.52,.045,.035]},{name:"Ocean",rgb:[.035,.22,.42]},{name:"Silver",rgb:[.48,.5,.52]},{name:"Gold",rgb:[.55,.34,.08]}];
const garageRims=[{id:"silver",name:"Machined Silver",rgb:[.48,.52,.56]},{id:"black",name:"Satin Black",rgb:[.055,.065,.075]},{id:"gold",name:"Champagne Gold",rgb:[.58,.39,.16]}];
let selectedRim=garageRims.some(item=>item.id===savedGarage.rim)?savedGarage.rim:"silver";
const garageLooks=(()=>{try{return JSON.parse(localStorage.getItem("kxic-garage-looks")||"{}")}catch{return {}}})();
const interiorFinishes=[{id:"black",name:"Obsidian",rgb:[.035,.04,.048]},{id:"tan",name:"Saddle Tan",rgb:[.42,.22,.105]},{id:"red",name:"Burgundy",rgb:[.25,.025,.035]}];
let selectedInterior=interiorFinishes.some(item=>item.id===garageLooks[selectedVehicle.id]?.interior)?garageLooks[selectedVehicle.id].interior:"black";
const garageUpgradeStore=(()=>{try{return JSON.parse(localStorage.getItem("kxic-vehicle-upgrades")||"{}")}catch{return {}}})();
const garageUpgradeLevels={};
vehicleCatalog.forEach(vehicle=>garageUpgradeLevels[vehicle.id]=sanitizeUpgradeLevels(garageUpgradeStore[vehicle.id]));
let garageCredits=Math.max(0,Math.floor(Number(localStorage.getItem("kxic-garage-credits")||0)));
const creditXpBaseline=localStorage.getItem("kxic-garage-credit-xp");
if(creditXpBaseline===null){try{localStorage.setItem("kxic-garage-credit-xp",String(playerXP))}catch{}}
function saveVehicleUpgrades(){
 try{localStorage.setItem("kxic-vehicle-upgrades",JSON.stringify(garageUpgradeLevels))}catch(error){console.warn("Vehicle upgrades could not be saved",error)}
}
function awardGarageCreditsFromXP(){
 const previous=Math.max(0,Number(localStorage.getItem("kxic-garage-credit-xp")||playerXP));
 const earned=Math.max(0,Math.floor(playerXP-previous));
 if(earned>0){garageCredits+=Math.floor(earned*.35);try{localStorage.setItem("kxic-garage-credits",String(garageCredits))}catch{}}
 try{localStorage.setItem("kxic-garage-credit-xp",String(Math.max(previous,playerXP)))}catch{}
}
function getVehiclePerformance(vehicle=selectedVehicle){
 return calculateUpgradedStats(vehicle,garageUpgradeLevels[vehicle.id]||{});
}
function renderVehicleUpgrades(){
 const stats=getVehiclePerformance();
 const creditLabel=gameOverlay.querySelector("#garage-credit-balance");
 if(creditLabel)creditLabel.textContent="GARAGE CREDITS • "+garageCredits.toLocaleString();
 const list=gameOverlay.querySelector("#vehicle-upgrade-list");
 if(!list)return;
 list.innerHTML=Object.entries(VEHICLE_UPGRADES).map(([type,spec])=>{
  const level=garageUpgradeLevels[selectedVehicle.id][type]||0;
  const cost=upgradeCost(type,level);
  const disabled=level>=MAX_UPGRADE_LEVEL||garageCredits<cost;
  return '<div class="upgrade-card"><div><strong>'+spec.label+'</strong><small>LEVEL '+level+'/'+MAX_UPGRADE_LEVEL+'</small><p>'+spec.description+'</p></div><button data-upgrade="'+type+'" '+(disabled?'disabled':'')+'>'+(level>=MAX_UPGRADE_LEVEL?'MAX LEVEL':cost.toLocaleString()+' CR')+'</button></div>';
 }).join("");
 const tuned=gameOverlay.querySelector("#vehicle-upgrade-performance");
 if(tuned)tuned.textContent="TUNED • "+Math.round(stats.maxSpeed*3.6)+" KM/H TOP SPEED • "+stats.acceleration.toFixed(1)+" ACCEL • "+Math.round(stats.handling*100)+"% HANDLING • "+stats.braking.toFixed(2)+" BRAKES";
}
function purchaseVehicleUpgrade(type){
 const spec=VEHICLE_UPGRADES[type];if(!spec)return false;
 const levels=garageUpgradeLevels[selectedVehicle.id],level=levels[type]||0,cost=upgradeCost(type,level);
 if(level>=MAX_UPGRADE_LEVEL||garageCredits<cost)return false;
 garageCredits-=cost;levels[type]=level+1;
 try{localStorage.setItem("kxic-garage-credits",String(garageCredits))}catch{}
 saveVehicleUpgrades();refreshGarage();return true;
}

function saveVehicleLook(){
 garageLooks[selectedVehicle.id]={...(garageLooks[selectedVehicle.id]||{}),paint:selectedPaint,rim:selectedRim,interior:selectedInterior};
 try{localStorage.setItem("kxic-garage-looks",JSON.stringify(garageLooks))}catch(error){console.warn("Vehicle appearance could not be saved",error)}
}
function saveGarage(){localStorage.setItem("kxic-garage",JSON.stringify({vehicle:selectedVehicle.id,paint:selectedPaint,rim:selectedRim}))}
function updateVehicleUnlocks(){
 const thresholds={lexora:500,highlander:900,hilux:1300,landcruiser:1800,suv:2300,hyper:3000};
 vehicleCatalog.forEach(vehicle=>{
  const threshold=thresholds[vehicle.id];
  if(threshold&&playerXP>=threshold)vehicle.owned=true;
 });
 try{localStorage.setItem("kxic-unlocked",JSON.stringify(vehicleCatalog.filter(v=>v.owned).map(v=>v.id)))}catch{}
 awardGarageCreditsFromXP();
}

const vehicleModels = {};
let activeVehicleWheels = [];
let activeVehicleSteerPivots = [];
let activeSteeringWheel = null;