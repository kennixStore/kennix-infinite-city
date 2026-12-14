import * as pc from "playcanvas";
import { meshoptInitialize, basisInitialize } from "playcanvas";
import { MeshoptDecoder } from "meshoptimizer";
import "./style.css";
import "./game-ui.css";
import { backendConfigured, createPlayerAccount, signInPlayer, signOutPlayer, getPlayerSession, savePlayerProgress, loadPlayerProgress, getKXBalance, transferKX, requestPasswordReset, updatePlayerPassword, updatePlayerDisplayName } from "./backend.js";
import { joinCityRoom } from "./multiplayer.js";
import { joinRaceLobby } from "./race-multiplayer.js";
import { toVehicleYawDegrees } from "./network-protocol.js";
import { startRoomVoice } from "./voice-chat.js";
import { createConnectedWorld } from "./world-districts.js";
import { DEFAULT_CIRCUITS, buildCircuit, createRace, stepRace, getRaceSnapshot, gripLimitedYawRate } from "./racing-core.js";
import { RACE_ENVIRONMENTS, RACE_LENGTHS, RACE_WEATHER, RACE_TIMES, AI_RACER_ROSTER, selectRaceOpponents } from "./race-mode-config.js";
import { VEHICLE_UPGRADES, MAX_UPGRADE_LEVEL, sanitizeUpgradeLevels, upgradeCost, calculateUpgradedStats } from "./vehicle-upgrades.js";
import { createCircuitVisuals, createCircuitVehicles, updateCircuitVehicles, updateCircuitSignals, updateCityPedestrians, updateCircuitAtmosphere, destroyCircuitScene } from "./racing-scene.js";
import { createMobileResolutionController } from "./mobile-performance.js";
import { CAMERA_MODES, cameraModeLabel, nextCameraMode, normalizeCameraMode } from "./camera-modes.js";
import { bindTouchControls } from "./mobile-input.js";
import { sanitizeGameProgress } from "./game-progress.js";
import { createVisualQualityProfile, shouldRenderVisualAsset, shouldCastVisualAssetShadow, setVisualAssetShadowState } from "./visual-quality.js";

// Register mesh and texture decoders before any external GLB starts loading.
meshoptInitialize({ decoder: MeshoptDecoder });
basisInitialize({
 glueUrl: "https://raw.githubusercontent.com/playcanvas/engine/v2.24.2/examples/assets/wasm/basis/basis.wasm.js",
 wasmUrl: "https://raw.githubusercontent.com/playcanvas/engine/v2.24.2/examples/assets/wasm/basis/basis.wasm.wasm",
 fallbackUrl: "https://raw.githubusercontent.com/playcanvas/engine/v2.24.2/examples/assets/wasm/basis/basis.js"
});

const canvas = document.querySelector("#application");
// Keep the player informed if Android loses the WebGL drawing context under GPU pressure.
canvas.addEventListener("webglcontextlost",event=>{
 event.preventDefault();
 showRuntimeNotice("GRAPHICS RECOVERING","Your device paused 3D rendering. Reload the game before starting another race.");
 raceActive=false;
});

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
app.scene.ambientLight = new pc.Color(0.32, 0.37, 0.43);
// PlayCanvas 2.x stores fog parameters in a read-only FogParams object.
// Configure its fields rather than assigning the old Engine 1 scene setters.
app.scene.fog.type = pc.FOG_LINEAR;
app.scene.fog.color = new pc.Color(0.43, 0.54, 0.63);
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
 ctx.putImageData(img,0,0);
 const texture=new pc.Texture(app.graphicsDevice,{width:size,height:size,format:pc.PIXELFORMAT_R8_G8_B8_A8,mipmaps:true});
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
const playerCrossRoads = [
  { z: -210, halfWidth: 160 }, { z: -140, halfWidth: 160 },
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
     (floor+row+col)%7===0?mats.windowLit:mats.glass,root);
   block("Facade slab reveal",[0,y-1.02,faceZ+face*.06],[w+.18,.13,.2],accent,root);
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
 for(const sx of [-2.5,2.5])for(const sz of [-1.35,1.35]){
  block("Market canopy support",[sx,1.85,sz],[.1,3.7,.1],mats.metal,root);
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
const shopShelfMat=makeMat([.23,.21,.18],.04,.78);
const shopCounterMat=makeMat([.29,.27,.23],.08,.7);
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
skyFill.addComponent("light", {
  type: "directional",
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
 }
 return {root,wheels};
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
const nightSky=new pc.Color(.035,.05,.12);
const dayFog=new pc.Color(.43,.61,.77);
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
let cameraMode=normalizeCameraMode((()=>{try{return localStorage.getItem("kxic-camera")}catch{return "chase"}})()),gamePaused=true,damage=Math.max(0,Math.min(100,Number(localStorage.getItem("kxic-damage")||0))),raceActive=false,raceStart=0,raceCountdownEnd=0,raceCheckpoint=0,bestRace=Number(localStorage.getItem("kxic-best-race")||0),drivenDistance=Number(localStorage.getItem("kxic-distance")||0),playerXP=Number(localStorage.getItem("kxic-xp")||0),playerLevel=Math.max(1,Math.floor(playerXP/1000)+1);let lastDistanceSave=Math.floor(drivenDistance/10);let activeCityMode="freeroam";let selectedCircuitMode="circuit";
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
let activeSteeringWheelImported = false;
let activeCockpitSpeedNeedle = null;
let activeVehicleIndicators = [];
let activeVehicleReverseLamps = [];
let reverseMat = null;
let reverseOffMat = null;
let activeVehicleExhaustFlames = [];
let indicatorBlinkTimer = 0;
let wheelSpinAngle = 0;
for(const child of [...car.children]){
 if(child.name!=="Headlight beam" && child.name!=="Brake light glow") child.enabled=false;
}
function buildVehicleModel(vehicle){
 const root=new pc.Entity(vehicle.id+" detailed vehicle model");car.addChild(root);
 const bodyMat=makeMat(vehicle.paint,.78,.2), trimMat=makeMat([.018,.022,.028],.45,.25);
 bodyMat.metalness=vehicle.id==="suv"?.48:.34;bodyMat.shininess=vehicle.id==="suv"?92:78;bodyMat.clearCoat=.98;bodyMat.clearCoatGloss=1;bodyMat.specular=new pc.Color(.9,.92,.98);bodyMat.useMetalness=true;bodyMat.update();
 const glassMat=makeMat([.025,.095,.14],.52,.1), chromeMat=makeMat([.38,.42,.46],.85,.18);
 glassMat.clearCoat=.96;
 glassMat.clearCoatGloss=.99;
 glassMat.specular=new pc.Color(.82,.91,1);
 glassMat.update();
 const lampMat=makeMat([.9,.78,.48],.1,.15);lampMat.emissive=new pc.Color(.55,.38,.12);lampMat.update();
 const frontSignatureMat=makeMat([.82,.9,1],.08,.18);frontSignatureMat.emissive=new pc.Color(.72,.82,1);frontSignatureMat.update();
 const rearSignatureMat=makeMat([.72,.018,.012],.08,.2);rearSignatureMat.emissive=new pc.Color(.58,.008,.004);rearSignatureMat.update();
 const amberMat=makeMat([.95,.31,.035],.08,.22);amberMat.emissive=new pc.Color(.32,.055,.004);amberMat.update();
 const plateMat=makeMat([.72,.75,.74],.12,.55);
 reverseMat=makeMat([.9,.94,1],.08,.18);reverseMat.emissive=new pc.Color(.72,.82,1);reverseMat.update();
 reverseOffMat=makeMat([.34,.37,.4],.08,.28);
 const wheelList=[],paintParts=[],rimParts=[],indicators=[],reverseLamps=[];
 const kind=vehicle.modelKind||vehicle.id;
 const caliperMat=makeMat(kind==="muscle"?[.72,.045,.018]:kind==="hyper"?[.025,.22,.62]:["suv","offroad","pickup"].includes(kind)?[.68,.48,.08]:[.62,.055,.035],.62,.28);
 const tyreTreadMat=makeMat([.045,.05,.055],.08,.9);
 let steeringWheel;
 let cockpitSpeedNeedle=null;
 const width=kind==="suv"||kind==="offroad"?2.34:kind==="familySUV"?2.22:kind==="crossover"?2.16:kind==="pickup"?2.12:kind==="muscle"?2.18:kind==="hyper"?2.02:2.08;
 const length=kind==="offroad"?4.95:kind==="suv"?4.72:kind==="familySUV"?4.86:kind==="crossover"?4.68:kind==="pickup"?5.28:kind==="muscle"?4.55:kind==="hyper"?4.35:4.78;
 const height=["suv","offroad","familySUV","crossover","pickup"].includes(kind)?1.12:kind==="muscle"?.68:kind==="hyper"?.48:.55;
 const body=block("Vehicle base body",[0,.48,0],[width,height,length],bodyMat,root);
 body.enabled=false;
 // Authored-style procedural shell: a flattened underfloor, broad shoulders,
 // sculpted front/rear taper and closed end caps avoid the old box silhouette.
 const bodyEntity=new pc.Entity("Sculpted vehicle body shell");
 const bodyMesh=new pc.Mesh(app.graphicsDevice);
 const bodyPositions=[],bodyIndices=[];
 const bodyStations=["suv","offroad","familySUV","crossover","pickup"].includes(kind)?[
  [-length*.5,width*.38,.28],[-length*.47,width*.46,.38],[-length*.38,width*.49,.48],[-length*.2,width*.5,.5],[length*.2,width*.5,.5],[length*.38,width*.48,.46],[length*.47,width*.44,.38],[length*.5,width*.36,.28]
 ]:[
  [-length*.5,width*.22,.23],[-length*.47,width*.31,.31],[-length*.39,width*.39,.38],[-length*.25,width*.46,.43],[-length*.08,width*.49,.45],[length*.17,width*.48,.44],[length*.34,width*.43,.4],[length*.44,width*.35,.34],[length*.5,width*.23,.24]
 ];
 const ringSegments=36;
 bodyStations.forEach(([z,halfWidth,halfHeight])=>{
  for(let segment=0;segment<ringSegments;segment++){
   const angle=segment/ringSegments*Math.PI*2;
   const side=Math.cos(angle),vertical=Math.sin(angle);
   const shoulderShape=.94+.06*Math.abs(vertical);
   const x=side*halfWidth*shoulderShape;
   const lowerFlatten=vertical<-.48?-.48+(vertical+.48)*.42:vertical;
   const y=.48+lowerFlatten*halfHeight;
   bodyPositions.push(x,y,z);
  }
 });
 for(let station=0;station<bodyStations.length-1;station++){
  for(let segment=0;segment<ringSegments;segment++){
   const a=station*ringSegments+segment;
   const b=station*ringSegments+(segment+1)%ringSegments;
   const c=(station+1)*ringSegments+(segment+1)%ringSegments;
   const d=(station+1)*ringSegments+segment;
   bodyIndices.push(a,b,d,b,c,d);
  }
 }
 const frontCap=bodyPositions.length/3;
 bodyPositions.push(0,.48-bodyStations[0][2]*.2,bodyStations[0][0]);
 const rearCap=bodyPositions.length/3;
 bodyPositions.push(0,.48-bodyStations[bodyStations.length-1][2]*.2,bodyStations[bodyStations.length-1][0]);
 for(let segment=0;segment<ringSegments;segment++){
  const next=(segment+1)%ringSegments;
  bodyIndices.push(frontCap,next,segment);
  const rearStart=(bodyStations.length-1)*ringSegments;
  bodyIndices.push(rearCap,rearStart+segment,rearStart+next);
 }
 bodyMesh.setPositions(bodyPositions);
 bodyMesh.setNormals(pc.calculateNormals(bodyPositions,bodyIndices));
 bodyMesh.setIndices(bodyIndices);
 bodyMesh.update();
 bodyEntity.addComponent("render",{meshInstances:[new pc.MeshInstance(bodyMesh,bodyMat,bodyEntity)]});
 root.addChild(bodyEntity);
 paintParts.push(bodyEntity);
 // Smooth rounded loft panels replace the old hard-edged bonnet/roof boxes.
 // Each section is a rounded elliptical cross-section; shared vertices produce
 // continuous highlights across the paint instead of toy-like flat facets.
 function addRoundedLoft(name,stations,material,segments=32){
  const positions=[],indices=[];
  stations.forEach(([z,halfWidth,centerY,halfHeight])=>{
   for(let i=0;i<segments;i++){
    const a=i/segments*Math.PI*2;
    const c=Math.cos(a),sn=Math.sin(a);
    const x=Math.sign(c)*Math.pow(Math.abs(c),.78)*halfWidth;
    const y=centerY+Math.sign(sn)*Math.pow(Math.abs(sn),.78)*halfHeight;
    positions.push(x,y,z);
   }
  });
  for(let row=0;row<stations.length-1;row++){
   for(let i=0;i<segments;i++){
    const a=row*segments+i,b=row*segments+(i+1)%segments;
    const c=(row+1)*segments+(i+1)%segments,d=(row+1)*segments+i;
    indices.push(a,b,d,b,c,d);
   }
  }
  const first=positions.length/3,last=first+1;
  positions.push(0,stations[0][2],stations[0][0],0,stations[stations.length-1][2],stations[stations.length-1][0]);
  for(let i=0;i<segments;i++){
   const n=(i+1)%segments;
   indices.push(first,n,i);
   const base=(stations.length-1)*segments;
   indices.push(last,base+i,base+n);
  }
  const mesh=new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(positions);mesh.setNormals(pc.calculateNormals(positions,indices));mesh.setIndices(indices);mesh.update();
  const entity=new pc.Entity(name);
  entity.addComponent("render",{meshInstances:[new pc.MeshInstance(mesh,material,entity)]});
  root.addChild(entity);paintParts.push(entity);return entity;
 }
 const hoodCenterY=.48+height*.53;
 const hood=addRoundedLoft("Continuous curved bonnet",[
  [-length*.49,width*.29,hoodCenterY-.018,.055],
  [-length*.455,width*.39,hoodCenterY,.085],
  [-length*.39,width*.445,hoodCenterY+.008,.095],
  [-length*.29,width*.455,hoodCenterY+.012,.092],
  [-length*.20,width*.43,hoodCenterY+.008,.078],
  [-length*.15,width*.39,hoodCenterY-.005,.055]
 ],bodyMat);
 const cabinHeight=["suv","offroad","familySUV","crossover"].includes(kind)?1.12:kind==="pickup"?.92:kind==="muscle"?.58:.72;
 const cabinZ=["suv","offroad","familySUV","crossover"].includes(kind)?.02:kind==="pickup"?-.18:kind==="muscle"?.12:-.05;
 // Lofted cabin shell: tapered pillars, a narrower roof and a model-specific roofline.
 const cabinBaseY=.57,cabinTopY=cabinBaseY+cabinHeight;
 const cabinFrontZ=cabinZ-length*(["suv","offroad","familySUV","crossover"].includes(kind)?.235:kind==="pickup"?.19:kind==="muscle"?.17:.205);
 const cabinRearZ=cabinZ+length*(["suv","offroad","familySUV","crossover"].includes(kind)?.235:kind==="pickup"?.18:kind==="muscle"?.17:.205);
 const cabinRoofFactor=["suv","offroad","familySUV","crossover"].includes(kind)?.9:kind==="pickup"?.84:kind==="muscle"?.76:kind==="hyper"?.68:.73;
 const cabinStations=[
  [cabinFrontZ,width*.31,width*.31,cabinBaseY,cabinTopY-(kind==="suv"?.08:.16)],
  [cabinFrontZ+length*.055,width*.385,width*.34,cabinBaseY,cabinTopY],
  [cabinZ,width*.405,width*cabinRoofFactor*.5,cabinBaseY,cabinTopY+.025],
  [cabinRearZ-length*.055,width*.38,width*.33,cabinBaseY,cabinTopY-.015],
  [cabinRearZ,width*.29,width*.27,cabinBaseY,cabinTopY-(kind==="suv"?.06:.18)]
 ];
 const cabinPositions=[],cabinIndices=[];
 cabinStations.forEach(([z,bottomHalf,topHalf,bottomY,topY])=>{
  cabinPositions.push(-bottomHalf,bottomY,z,bottomHalf,bottomY,z,topHalf,topY,z,-topHalf,topY,z);
 });
 for(let station=0;station<cabinStations.length-1;station++){
  for(let corner=0;corner<4;corner++){
   const a=station*4+corner,b=station*4+(corner+1)%4,c=(station+1)*4+(corner+1)%4,d=(station+1)*4+corner;
   cabinIndices.push(a,b,c,a,c,d);
  }
 }
 cabinIndices.push(0,3,2,0,2,1);
 const lastCabin=(cabinStations.length-1)*4;
 cabinIndices.push(lastCabin,lastCabin+1,lastCabin+2,lastCabin,lastCabin+2,lastCabin+3);
 const cabinMesh=new pc.Mesh(app.graphicsDevice);
 cabinMesh.setPositions(cabinPositions);
 cabinMesh.setNormals(pc.calculateNormals(cabinPositions,cabinIndices));
 cabinMesh.setIndices(cabinIndices);cabinMesh.update();
 const cabin=new pc.Entity("Tapered sculpted glass cabin");
 cabin.addComponent("render",{meshInstances:[new pc.MeshInstance(cabinMesh,glassMat,cabin)]});
 root.addChild(cabin);
 // Painted roof follows the reduced cabin width and unique roof length.
 const roofY=cabinTopY+.025;
 const roofLength=["suv","offroad","familySUV","crossover"].includes(kind)?length*.48:kind==="pickup"?length*.34:kind==="muscle"?length*.25:kind==="hyper"?length*.23:length*.29;
 const roofPanel=addRoundedLoft("Continuous curved painted roof",[
  [cabinZ-roofLength*.5,width*cabinRoofFactor*.34,roofY-.015,.035],
  [cabinZ-roofLength*.43,width*cabinRoofFactor*.46,roofY+.012,.052],
  [cabinZ-roofLength*.25,width*cabinRoofFactor*.5,roofY+.025,.06],
  [cabinZ+roofLength*.25,width*cabinRoofFactor*.5,roofY+.025,.06],
  [cabinZ+roofLength*.43,width*cabinRoofFactor*.46,roofY+.012,.052],
  [cabinZ+roofLength*.5,width*cabinRoofFactor*.34,roofY-.015,.035]
 ],bodyMat);
 function addCurvedSideGlass(name,side,zStart,zEnd){
  const rows=5,cols=4,positions=[],indices=[];
  for(let row=0;row<rows;row++){
   const t=row/(rows-1),z=zStart+(zEnd-zStart)*t;
   const taper=.94+.06*Math.sin(t*Math.PI);
   for(let col=0;col<cols;col++){
    const u=col/(cols-1);
    const y=.91+(cabinHeight*.43)*u;
    const roofNarrow=1-.08*u;
    const x=side*(width*(.385-.035*u)*taper*roofNarrow+.012);
    positions.push(x,y,z);
   }
  }
  for(let row=0;row<rows-1;row++)for(let col=0;col<cols-1;col++){
   const a=row*cols+col,b=a+1,c=b+cols,d=a+cols;
   if(side>0)indices.push(a,b,d,b,c,d);else indices.push(a,d,b,b,d,c);
  }
  const mesh=new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(positions);mesh.setNormals(pc.calculateNormals(positions,indices));mesh.setIndices(indices);mesh.update();
  const pane=new pc.Entity(name);
  pane.addComponent("render",{meshInstances:[new pc.MeshInstance(mesh,glassMat,pane)]});
  root.addChild(pane);return pane;
 }
 function addRoundedWheelArch(name,side,centerZ){
  const positions=[],indices=[],segments=24;
  for(let i=0;i<=segments;i++){
   const a=Math.PI*i/segments;
   const y=.39+Math.sin(a)*.57,z=centerZ+Math.cos(a)*.57;
   positions.push(side*(width*.485-.045),y,z,side*(width*.485+.045),y,z);
  }
  for(let i=0;i<segments;i++){
   const a=i*2,b=a+1,c=a+3,d=a+2;
   if(side>0)indices.push(a,b,d,b,c,d);else indices.push(a,d,b,b,d,c);
  }
  const mesh=new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(positions);mesh.setNormals(pc.calculateNormals(positions,indices));mesh.setIndices(indices);mesh.update();
  const arch=new pc.Entity(name);
  arch.addComponent("render",{meshInstances:[new pc.MeshInstance(mesh,trimMat,arch)]});
  root.addChild(arch);return arch;
 }
 function addCurvedWindshield(name,isFront){
  const rows=6,cols=7,positions=[],indices=[];
  for(let row=0;row<rows;row++){
   const v=row/(rows-1);
   const y=cabinBaseY+.09+(cabinHeight-.18)*v;
   const halfWidth=width*(.29+.045*v);
   const zBase=isFront
    ? cabinFrontZ+.045+v*length*.055
    : cabinRearZ-.045-v*length*.055;
   for(let col=0;col<cols;col++){
    const u=col/(cols-1)*2-1;
    // Slight panoramic bow across the glass creates curved reflections.
    const x=u*halfWidth;
    const z=zBase+(isFront?1:-1)*(1-u*u)*.045;
    positions.push(x,y,z);
   }
  }
  for(let row=0;row<rows-1;row++)for(let col=0;col<cols-1;col++){
   const a=row*cols+col,b=a+1,c=b+cols,d=a+cols;
   if(isFront)indices.push(a,d,b,b,d,c);else indices.push(a,b,d,b,c,d);
  }
  const mesh=new pc.Mesh(app.graphicsDevice);
  mesh.setPositions(positions);mesh.setNormals(pc.calculateNormals(positions,indices));mesh.setIndices(indices);mesh.update();
  const screen=new pc.Entity(name);
  screen.addComponent("render",{meshInstances:[new pc.MeshInstance(mesh,glassMat,screen)]});
  root.addChild(screen);return screen;
 }
 addCurvedWindshield("Panoramic curved front windscreen",true);
 addCurvedWindshield("Panoramic curved rear windscreen",false);
 // Interior details are deliberately visible through the glazing in chase view.
 const interiorMat=makeMat([.035,.043,.05],.18,.72);
 const seatMat=makeMat([.075,.082,.09],.08,.82);
 const dashMat=makeMat([.055,.065,.075],.22,.48);
 block("Full width dashboard",[0,.79,cabinZ-.66],[width*.72,.18,.38],dashMat,root);
 block("Centre console",[0,.69,cabinZ-.02],[.34,.2,.88],interiorMat,root);
 for(const side of [-1,1]){
  block("Front seat cushion",[side*.39,.68,cabinZ-.12],[.55,.16,.66],seatMat,root);
  const seatBack=block("Front seat backrest",[side*.39,.91,cabinZ+.18],[.55,.62,.17],seatMat,root);
  seatBack.setLocalEulerAngles(-7,0,0);
  block("Front seat headrest",[side*.39,1.27,cabinZ+.22],[.34,.2,.15],seatMat,root);
  block("Front seat side bolster",[side*.39,.82,cabinZ-.02],[.58,.42,.12],interiorMat,root);
  block("Rear seat cushion",[side*.36,.67,cabinZ+.66],[.56,.14,.48],seatMat,root);
  block("Rear seat backrest",[side*.36,.87,cabinZ+.84],[.56,.42,.14],seatMat,root);
 }
 const steeringAssembly=new pc.Entity("Leather steering wheel assembly");
 steeringAssembly.setLocalPosition(-.43,1.02,cabinZ-.72);root.addChild(steeringAssembly);
 const steeringRim=new pc.Entity("Steering wheel leather rim");
 steeringRim.addComponent("render",{type:"torus",material:interiorMat});
 steeringRim.setLocalScale(.35,.35,.055);steeringRim.setLocalEulerAngles(90,0,0);steeringAssembly.addChild(steeringRim);
 block("Steering wheel centre hub",[0,0,0],[.13,.055,.13],chromeMat,steeringAssembly,"cylinder").setLocalEulerAngles(90,0,0);
 for(let spoke=0;spoke<3;spoke++){
  const angle=spoke*Math.PI*2/3;
  const bar=block("Steering wheel spoke",[Math.sin(angle)*.13,Math.cos(angle)*.13,0],[.035,.23,.035],chromeMat,steeringAssembly);
  bar.setLocalEulerAngles(0,0,-angle*180/Math.PI);
 }
 steeringWheel=steeringAssembly;
 const driverSkin=makeMat([.36,.19,.12],0,.88),driverSleeves=makeMat([.045,.055,.07],.04,.78);
 const steeringHands=addDriverHands(steeringAssembly,driverSkin,driverSleeves);
 block("Instrument binnacle",[-.43,.94,cabinZ-.68],[.55,.18,.2],interiorMat,root);
 const speedDial=block("Driver speedometer dial",[-.43,1.005,cabinZ-.795],[.16,.16,.025],interiorMat,root,"cylinder");
 speedDial.setLocalEulerAngles(90,0,0);
 block("Driver speedometer chrome rim",[-.43,1.005,cabinZ-.81],[.19,.19,.025],chromeMat,root,"torus");
 cockpitSpeedNeedle=block("Live speedometer needle",[-.43,1.005,cabinZ-.827],[.012,.105,.012],frontSignatureMat,root);
 cockpitSpeedNeedle.setLocalEulerAngles(0,0,-48);
 block("Digital instrument screen",[-.08,.99,cabinZ-.69],[.34,.14,.025],frontSignatureMat,root);
 block("Centre infotainment display",[0,.86,cabinZ-.23],[.44,.28,.045],glassMat,root);
 block("Infotainment screen glow",[0,.86,cabinZ-.258],[.34,.19,.012],frontSignatureMat,root);
 const ventMat=makeMat([.012,.018,.024],.32,.42),buttonMat=makeMat([.24,.27,.3],.72,.3);
 for(const side of [-1,1]){
  block("Dashboard air vent surround",[side*.53,.81,cabinZ-.49],[.34,.11,.055],chromeMat,root);
  for(let slat=0;slat<3;slat++)block("Dashboard air vent slat",[side*.53,.81+(slat-1)*.025,cabinZ-.523],[.28,.009,.012],ventMat,root);
  block("Door trim insert",[side*.91,.7,cabinZ+.22],[.08,.3,.9],interiorMat,root);
  block("Door armrest",[side*.86,.66,cabinZ+.05],[.16,.09,.52],seatMat,root);
  block("Door release handle",[side*.83,.79,cabinZ-.12],[.07,.035,.18],chromeMat,root);
  for(let button=0;button<3;button++)block("Window switch",[side*.84,.72,cabinZ+.34+button*.08],[.045,.018,.06],buttonMat,root);
 }
 block("Glovebox panel",[.42,.65,cabinZ-.48],[.48,.13,.035],interiorMat,root);
 block("Centre console gear selector",[0,.79,cabinZ+.08],[.12,.24,.12],chromeMat,root,"cylinder");
 block("Centre console armrest",[0,.78,cabinZ+.4],[.38,.12,.34],seatMat,root);
 for(const side of [-1,1])block("Cup holder",[side*.11,.78,cabinZ+.18],[.09,.035,.09],ventMat,root,"cylinder");
 block("Rear view mirror",[0,1.19,cabinFrontZ+.14],[.28,.075,.07],interiorMat,root);
 for(const side of [-1,1]){
  const mirrorHousing=block("Side mirror housing",[side*(width*.49),1.04,cabinFrontZ-.02],[.2,.13,.27],interiorMat,root);
  mirrorHousing.setLocalEulerAngles(0,side*8,0);
  const mirrorGlass=block("Side mirror glass",[side*(width*.49),1.045,cabinFrontZ-.165],[.145,.085,.025],glassMat,root);
  mirrorGlass.setLocalEulerAngles(0,side*8,0);
 }

 // The continuous lofted roof above is the single painted roof surface.
 // Avoid stacked duplicate roof boxes that create an artificial double-roof silhouette.
 if(kind==="pickup"){
  // Separate open cargo bed, raised bed rails and tailgate define a pickup silhouette.
  block("RAVOK T open cargo bed floor",[0,.72,length*.285],[width*.82,.12,length*.32],trimMat,root);
  for(const side of [-1,1]){
   block("RAVOK T cargo bed side rail",[side*width*.405,.91,length*.285],[.12,.48,length*.34],bodyMat,root);
   block("RAVOK T wheel arch flare",[side*width*.49,.43,length*.27],[.16,.78,1.18],trimMat,root);
   block("RAVOK T side step",[side*width*.52,.22,-.08],[.14,.14,1.55],chromeMat,root);
  }
  block("RAVOK T tailgate",[0,.83,length*.47],[width*.83,.52,.12],bodyMat,root);
  block("RAVOK T rear sports bar",[0,1.28,.42],[width*.78,.08,.08],chromeMat,root);
 }else if(kind==="offroad"){
  block("MONTERO LX raised roof rails",[0,cabinTopY+.13,cabinZ],[width*.78,.09,length*.5],chromeMat,root);
  block("MONTERO LX front bull bar",[0,.38,-length*.54],[width*.86,.16,.22],chromeMat,root);
  block("MONTERO LX rear spare wheel",[0,1.02,length*.52],[.76,.22,.76],trimMat,root,"cylinder").setLocalEulerAngles(90,0,0);
  for(const side of [-1,1])block("MONTERO LX high-clearance side step",[side*width*.53,.22,0],[.15,.13,2.7],trimMat,root);
 }else if(kind==="familySUV"){
  block("TERRANO H8 roof spoiler",[0,cabinTopY+.08,length*.245],[width*.72,.1,.34],bodyMat,root);
  block("TERRANO H8 rear hatch glass",[0,cabinTopY-.22,length*.45],[width*.62,.38,.055],glassMat,root);
  for(const side of [-1,1])block("TERRANO H8 roof rail",[side*width*.39,cabinTopY+.12,cabinZ],[.055,.07,length*.43],chromeMat,root);
 }else if(kind==="crossover"){
  block("LEXORA X7 floating roof",[0,cabinTopY+.035,cabinZ],[width*.78,.085,length*.42],bodyMat,root);
  block("LEXORA X7 rear roof spoiler",[0,cabinTopY+.1,length*.25],[width*.68,.09,.3],trimMat,root);
  for(const side of [-1,1])block("LEXORA X7 chrome window sweep",[side*width*.4,1.32,cabinZ],[.045,.045,length*.36],chromeMat,root);
 }else if(kind==="sedan"){
  block("ELVARO S panoramic glass roof",[0,cabinTopY+.035,cabinZ],[width*.72,.055,length*.34],glassMat,root);
  block("ELVARO S rear deck lip",[0,.83,length*.43],[width*.68,.08,.24],bodyMat,root);
  for(const side of [-1,1])block("ELVARO S chrome lower door blade",[side*width*.51,.34,.1],[.045,.07,length*.48],chromeMat,root);
 }
 if(kind==="muscle") {
  block("Bonnet power bulge",[0,.73,-1.12],[.72,.22,1.05],trimMat,root);
  block("Rear spoiler wing",[0,1.02,1.82],[2.05,.12,.34],chromeMat,root);
 }
 if(kind==="hyper"){
  block("Hypercar front splitter",[0,.22,-2.2],[2.2,.12,.48],trimMat,root);
  block("Rear aero wing",[0,1.02,1.9],[2.25,.09,.3],chromeMat,root);
  for(const side of [-1,1]) block("Hyper side intake",[side*1.02,.56,.25],[.09,.25,.82],trimMat,root);
 }
 if(kind==="suv"){
  // VORGEN GX front fascia: a bespoke upright luxury 4x4 face.
  const grilleMat=makeMat([.025,.032,.038],.68,.24);
  const grilleEdgeMat=makeMat([.42,.36,.22],.78,.2);
  const headlampRingMat=makeMat([.16,.18,.2],.72,.22);
  const headlampLensMat=makeMat([.78,.86,.92],.12,.12);
  headlampLensMat.emissive=new pc.Color(.28,.34,.4);headlampLensMat.update();
  block("VORGEN GX full width front bumper",[0,.31,-length*.49],[width*.96,.28,.34],trimMat,root);
  block("VORGEN GX brushed bumper accent",[0,.43,-length*.505],[width*.72,.045,.035],grilleEdgeMat,root);
  block("VORGEN GX upright grille surround",[0,.66,-length*.505],[.98,.62,.09],grilleEdgeMat,root);
  block("VORGEN GX dark grille inset",[0,.66,-length*.535],[.86,.51,.055],grilleMat,root);
  for(let slat=-3;slat<=3;slat++){
   block("VORGEN GX vertical grille slat",[slat*.115,.66,-length*.555],[.035,.46,.035],grilleEdgeMat,root);
  }
  for(const side of [-1,1]){
   const lampX=side*.83;
   const lampOuter=block("VORGEN GX round headlamp bezel",[lampX,.72,-length*.505],[.34,.34,.09],headlampRingMat,root,"cylinder");
   lampOuter.setLocalEulerAngles(90,0,0);
   const lampInner=block("VORGEN GX round LED headlamp",[lampX,.72,-length*.55],[.245,.245,.055],headlampLensMat,root,"cylinder");
   lampInner.setLocalEulerAngles(90,0,0);
   block("VORGEN GX amber front marker",[side*1.08,.66,-length*.51],[.09,.2,.045],amberMat,root);
   block("VORGEN GX bonnet edge detail",[side*.79,.91,-length*.31],[.045,.035,.66],grilleEdgeMat,root);
   block("VORGEN GX front recovery point",[side*.82,.24,-length*.54],[.18,.12,.12],grilleEdgeMat,root);
  }
  block("VORGEN GX lower front air intake",[0,.29,-length*.555],[.72,.105,.045],grilleMat,root);
  block("VORGEN GX rear bumper",[0,.31,length*.49],[width*.94,.25,.3],trimMat,root);
  block("VORGEN GX rear tailgate panel",[0,1.02,length*.505],[1.18,.9,.07],bodyMat,root);
  block("VORGEN GX rear window",[0,1.43,length*.51],[1.22,.42,.045],glassMat,root);
  block("VORGEN GX rear wiper",[0,1.25,length*.54],[.62,.035,.035],trimMat,root);
  for(const side of [-1,1]){
   block("VORGEN GX roof rail",[side*.96,1.78,.05],[.075,.09,1.9],chromeMat,root);
   block("VORGEN GX side step",[side*1.19,.22,.05],[.13,.12,2.7],trimMat,root);
   block("VORGEN GX squared wheel arch",[side*1.12,.42,-1.28],[.13,.76,1.12],trimMat,root);
   block("VORGEN GX squared rear wheel arch",[side*1.12,.42,1.28],[.13,.76,1.12],trimMat,root);
  }
  const spare=block("VORGEN GX rear mounted spare tyre",[0,.93,length*.5+.16],[.78,.22,.78],trimMat,root,"cylinder");spare.setLocalEulerAngles(90,0,0);
  const spareRim=block("VORGEN GX spare alloy",[0,.93,length*.5+.285],[.48,.045,.48],chromeMat,root,"cylinder");spareRim.setLocalEulerAngles(90,0,0);
  block("VORGEN GX spare wheel hub",[0,.93,length*.5+.32],[.14,.05,.14],mats.metal,root,"cylinder").setLocalEulerAngles(90,0,0);
  block("VORGEN GX rear door handle",[.62,1.05,length*.5+.1],[.22,.06,.045],chromeMat,root);
 }
 for(const side of [-1,1]){
  addRoundedWheelArch("Curved front wheel-arch flare",side,-1.28);
  addRoundedWheelArch("Curved rear wheel-arch flare",side,1.28);
  block("Side sill",[side*width*.49,.27,0],[.12,.16,2.6],chromeMat,root);
  // Layered lower-door surfacing gives the slab-sided body a more finished profile.
  const lowerDoor=block("Lower door sculpting",[side*width*.505,.43,.12],[.055,.22,length*.48],bodyMat,root);paintParts.push(lowerDoor);
  block("Upper shoulder crease",[side*width*.505,.64,.02],[.045,.045,length*.68],chromeMat,root);
  block("Lower rocker aero blade",[side*width*.515,.19,.02],[.075,.075,2.72],trimMat,root);
  const frontCorner=block("Front bumper corner",[side*width*.43,.34,-length*.485],[.32,.2,.28],bodyMat,root);paintParts.push(frontCorner);
  const rearCorner=block("Rear bumper corner",[side*width*.43,.34,length*.485],[.32,.2,.28],bodyMat,root);paintParts.push(rearCorner);
  block("Wing mirror stem",[side*width*.49,.94,-.68],[.09,.1,.16],chromeMat,root);
  block("Wing mirror",[side*width*.54,.99,-.68],[.28,.18,.32],bodyMat,root);
  addCurvedSideGlass("Sculpted front door glass",side,cabinZ-.68,cabinZ-.08);
  addCurvedSideGlass("Sculpted rear door glass",side,cabinZ+.08,cabinZ+.64);
  block("Window beltline trim",[side*width*.395,.87,cabinZ],[.07,.07,length*.36],chromeMat,root);
  // Slim, swept pillars frame the curved glazing without chunky rectangular posts.
  const bPillar=block("Slim sculpted B-pillar",[side*width*.402,1.16,cabinZ],[.045,cabinHeight*.78,.065],trimMat,root);
  bPillar.setLocalEulerAngles(0,0,side*2);
  const aPillar=block("Swept body-colour A-pillar",[side*width*.365,1.13,cabinFrontZ+.12],[.052,cabinHeight*.9,.075],bodyMat,root);
  aPillar.setLocalEulerAngles(-12,0,side*8);paintParts.push(aPillar);
  const cPillar=block("Tapered body-colour C-pillar",[side*width*.36,1.12,cabinRearZ-.1],[.06,cabinHeight*.84,.09],bodyMat,root);
  cPillar.setLocalEulerAngles(10,0,-side*7);paintParts.push(cPillar);
  block("Window upper chrome frame",[side*width*.397,1.36,cabinZ],[.045,.035,length*.34],chromeMat,root);
  block("Rear quarter glass",[side*width*.34,1.08,cabinRearZ-.27],[.045,cabinHeight*.48,.25],glassMat,root);
  block("Front door seam",[side*width*.502,.49,-.48],[.025,.36,.035],trimMat,root);
  block("Rear door seam",[side*width*.502,.49,.62],[.025,.34,.035],trimMat,root);
  block("Door handle",[side*width*.515,.66,.08],[.035,.055,.28],chromeMat,root);
  block("Front fender vent",[side*width*.505,.57,-1.08],[.035,.19,.42],trimMat,root);
  block("LED headlamp",[side*.65,.59,-length*.5-.02],[.48,.18,.07],lampMat,root);
  block("Front signature light strip",[side*.65,.69,-length*.5-.055],[.43,.035,.035],frontSignatureMat,root);
  block("Rear LED lamp",[side*.65,.59,length*.5+.02],[.48,.16,.07],mats.red,root);
  block("Rear signature light strip",[side*.65,.67,length*.5+.055],[.44,.045,.035],rearSignatureMat,root);
  block("Rear reflector",[side*.65,.38,length*.5+.04],[.28,.07,.05],lampMat,root);
  block("Front amber side marker",[side*width*.505,.49,-.62],[.045,.09,.25],amberMat,root);
  block("Rear amber side marker",[side*width*.505,.49,.72],[.045,.09,.22],amberMat,root);
 }
 // Front and rear indicator lenses for each side.
 for(const side of [-1,1]){
  indicators.push(block("Front turn indicator",[side*.86,.57,-length*.5-.11],[.22,.09,.045],indicatorOffMaterial,root));
  indicators.push(block("Rear turn indicator",[side*.86,.57,length*.5+.11],[.22,.09,.045],indicatorOffMaterial,root));
 }
 // Each wheel is a single pivot: tyre, brake disc, rim and spokes now
 // rotate and steer together instead of leaving the alloy details frozen.
 const tyreDiameter=["suv","offroad"].includes(kind)?1.02:["familySUV","crossover","pickup"].includes(kind)?.88:kind==="muscle"?.76:kind==="hyper"?.66:.72;
 const tyreWidth=["suv","offroad","pickup"].includes(kind)?.46:["familySUV","crossover"].includes(kind)?.39:kind==="muscle"?.36:kind==="hyper"?.29:.33;
 const wheelZ=length*.33;
 for(const z of [-wheelZ,wheelZ]){
  for(const side of [-1,1]){
   const wheelX=side*width*.49;
   const wheelPivot=new pc.Entity("Suspended wheel assembly");
   wheelPivot.setLocalPosition(wheelX,.28,z);
   // Store per-corner spring state so each wheel can travel independently.
   wheelPivot.suspensionBaseY=.28;
   wheelPivot.suspensionOffset=0;
   wheelPivot.suspensionVelocity=0;
   root.addChild(wheelPivot);
   const tyre=block("Performance tyre",[0,0,0],[tyreDiameter,tyreWidth,tyreDiameter],trimMat,wheelPivot,"cylinder");
   tyre.setLocalEulerAngles(0,0,90);
   // Raised circumferential tread bars add visible tyre texture without heavy geometry.
   const treadRadius=tyreDiameter*.485;
   for(let tread=0;tread<10;tread++){
    const angle=tread*Math.PI*2/10;
    const treadBar=block("Tyre tread bar",[0,Math.sin(angle)*treadRadius,Math.cos(angle)*treadRadius],[tyreWidth*1.015,.075,.022],tyreTreadMat,wheelPivot);
    treadBar.setLocalEulerAngles(angle*180/Math.PI,0,0);
   }
   const rimX=side*tyreWidth*.56;
   const rimDiameter=tyreDiameter*.61;
   const rim=block("Machined alloy rim",[rimX,0,0],[rimDiameter,tyreWidth*.22,rimDiameter],chromeMat,wheelPivot,"cylinder");rim.setLocalEulerAngles(0,0,90);rimParts.push(rim);
   block("Brake disc",[side*tyreWidth*.43,0,0],[rimDiameter*.78,.045,rimDiameter*.78],mats.metal,wheelPivot,"cylinder").setLocalEulerAngles(0,0,90);
   block("Wheel centre cap",[rimX+side*.035,0,0],[.12,.075,.12],mats.paint,wheelPivot,"cylinder").setLocalEulerAngles(0,0,90);
   const spokeCount=["suv","offroad"].includes(kind)?6:kind==="pickup"?8:kind==="familySUV"?7:kind==="crossover"?10:kind==="muscle"?5:kind==="hyper"?10:7;
   for(let spoke=0;spoke<spokeCount;spoke++){
    const angle=spoke*Math.PI*2/spokeCount;
    const spokeWidth=kind==="hyper"?.032:kind==="muscle"?.065:.045;
    const part=block(kind+" alloy wheel spoke",[rimX+side*.04,Math.sin(angle)*rimDiameter*.3,Math.cos(angle)*rimDiameter*.3],[spokeWidth,rimDiameter*.44,.055],chromeMat,wheelPivot);
    part.setLocalEulerAngles(angle*180/Math.PI,0,0);rimParts.push(part);
   }
   const caliper=block("Performance brake caliper",[side*tyreWidth*.49,0,rimDiameter*.18],[.11,rimDiameter*.38,.16],caliperMat,wheelPivot);
   caliper.setLocalEulerAngles(0,0,12);
   wheelList.push(wheelPivot);
  }
 }
 block("Front grille surround",[0,.41,-length*.5-.045],[1.05,.3,.1],trimMat,root);
 block("Front grille",[0,.41,-length*.5-.105],[.82,.2,.035],chromeMat,root);
 for(let slat=-2;slat<=2;slat++){
  block("Front grille horizontal slat",[0,.41+slat*.035,-length*.5-.13],[.78,.018,.025],mats.metal,root);
 }
 block("Lower air intake",[0,.25,-length*.5-.07],[1.45,.12,.08],trimMat,root);
 // Give each class its own front-end identity instead of reusing one grille.
 if(kind==="suv"){
  block("VORGEN GX upright grille surround",[0,.59,-length*.5-.105],[.88,.62,.09],trimMat,root);
  block("VORGEN GX signature grille",[0,.59,-length*.5-.16],[.7,.5,.045],chromeMat,root);
  for(let bar=-3;bar<=3;bar++)block("VORGEN GX vertical grille slat",[bar*.105,.59,-length*.5-.19],[.025,.43,.025],mats.metal,root);
  for(const side of [-1,1]){
   const bezel=block("VORGEN GX round headlamp bezel",[side*.78,.72,-length*.5-.12],[.45,.09,.45],chromeMat,root,"cylinder");bezel.setLocalEulerAngles(90,0,0);
   const lamp=block("VORGEN GX round LED headlamp",[side*.78,.72,-length*.5-.16],[.34,.12,.34],frontSignatureMat,root,"cylinder");lamp.setLocalEulerAngles(90,0,0);
   block("VORGEN GX front indicator",[side*1.02,.91,-length*.5-.08],[.18,.1,.12],amberMat,root);
  }
  block("VORGEN GX brushed skid plate",[0,.19,-length*.5-.17],[1.65,.14,.18],chromeMat,root);
  block("VORGEN GX raised bumper guard",[0,.35,-length*.5-.14],[1.9,.14,.16],trimMat,root);
  block("VORGEN GX squared bonnet edge",[0,.99,-length*.5+.12],[width*.82,.1,.22],bodyMat,root);
 }else if(kind==="muscle"){
  const scoop=block("Muscle car bonnet scoop",[0,.66,-1.12],[.72,.17,.72],trimMat,root);
  block("Muscle wide grille",[0,.45,-length*.5-.145],[1.35,.23,.045],chromeMat,root);
  for(let bar=-4;bar<=4;bar++)block("Muscle grille slat",[bar*.14,.45,-length*.5-.18],[.018,.19,.018],mats.metal,root);
  for(const side of [-1,1])block("Muscle front air vent",[side*.78,.31,-length*.5-.14],[.28,.18,.045],trimMat,root);
 }else if(kind==="hyper"){
  block("Hypercar central intake",[0,.35,-length*.5-.17],[1.48,.24,.07],trimMat,root);
  for(const side of [-1,1]){
   block("Hypercar vertical aero blade",[side*.82,.29,-length*.5-.2],[.09,.27,.22],chromeMat,root);
   block("Hypercar bumper canard",[side*1.02,.23,-length*.5-.25],[.28,.055,.38],trimMat,root);
  }
  block("Hypercar bonnet centre channel",[0,.59,-1.45],[.16,.035,.92],trimMat,root);
 }else{
  block("Sport wide lower grille",[0,.34,-length*.5-.15],[1.28,.18,.045],chromeMat,root);
  for(const side of [-1,1])block("Sport bonnet crease",[side*.55,.59,-1.28],[.035,.025,.92],chromeMat,root);
 }
 for(const side of [-1,1]){
  block("Front fog lamp bezel",[side*.78,.3,-length*.5-.085],[.34,.16,.07],trimMat,root);
  block("Front fog lamp lens",[side*.78,.3,-length*.5-.13],[.22,.085,.025],lampMat,root);
 }
 block("Front registration plate",[0,.32,-length*.5-.145],[.62,.16,.025],plateMat,root);
 block("Rear registration plate",[0,.34,length*.5+.085],[.62,.16,.025],plateMat,root);
 for(const side of [-1,1]){
  reverseLamps.push(block("Rear reverse lamp",[side*.42,.43,length*.5+.078],[.2,.085,.028],reverseOffMat,root));
 }
 block("Rear centre light bridge",[0,.65,length*.5+.04],[.78,.035,.035],rearSignatureMat,root);
 block("Front splitter",[0,.18,-length*.5-.12],[width*1.02,.08,.42],trimMat,root);
 block("Front bumper lower lip",[0,.29,-length*.5-.095],[width*.94,.09,.16],chromeMat,root);
 block("Rear diffuser",[0,.19,length*.5+.06],[width*.78,.12,.38],trimMat,root);
 if(kind==="suv"){
  block("SUV rear bumper step",[0,.22,length*.5+.14],[1.55,.12,.2],chromeMat,root);
  for(const side of [-1,1])block("SUV rear reflector",[side*.82,.39,length*.5+.1],[.16,.22,.045],rearSignatureMat,root);
 }else if(kind==="muscle"){
  block("Muscle rear deck spoiler",[0,.91,length*.36],[1.75,.12,.34],bodyMat,root);
  for(const side of [-1,1])block("Muscle rear exhaust surround",[side*.68,.25,length*.5+.16],[.34,.18,.08],chromeMat,root);
 }else if(kind==="hyper"){
  for(let fin=-3;fin<=3;fin++)block("Hypercar diffuser fin",[fin*.19,.16,length*.5+.2],[.045,.18,.52],chromeMat,root);
  block("Hypercar active rear wing",[0,1.02,length*.43],[2.12,.075,.24],chromeMat,root);
 }else{
  block("Sport rear lip spoiler",[0,.91,length*.4],[1.55,.075,.22],bodyMat,root);
 }
 block("Rear bumper valance",[0,.3,length*.5+.045],[width*.9,.13,.12],trimMat,root);
 for(const exhaustSide of [-1,1]){
  block("Polished exhaust tip",[exhaustSide*.62,.27,length*.5+.18],[.2,.14,.18],chromeMat,root,"cylinder").setLocalEulerAngles(90,0,0);
  block("Hood character line",[exhaustSide*.48,.58,-1.15],[.035,.025,1.12],chromeMat,root);
 }
 if(kind==="sport"){const rearDeck=block("Sport rear deck",[0,.84,1.35],[1.6,.12,.5],bodyMat,root);paintParts.push(rearDeck);}
 const exhaustFlameMat=makeMat([.15,.42,.95],.05,.25);exhaustFlameMat.emissive=new pc.Color(.08,.38,1);exhaustFlameMat.update();
 const exhaustFlames=[];
 for(const side of [-1,1]){const flame=block("Nitro exhaust flame",[side*.62,.27,length*.5+.29],[.12,.18,.42],exhaustFlameMat,root,"cone");flame.setLocalEulerAngles(90,0,0);flame.enabled=false;exhaustFlames.push(flame);}
 const brakeLamps=[];
 for(const side of [-1,1]){
  const lamp=block("Vehicle brake LED",[side*.64,.6,length*.5+.06],[.42,.16,.08],brakeLampMaterial,root);
  brakeLamps.push(lamp);
 }
 // Damage meshes are hidden until impacts accumulate; they are separate from paintable body panels.
 const damageMat=makeMat([.055,.045,.04],.25,.55);
 const scratchParts=[
  block("Bonnet scrape left",[-.48,.572,-1.12],[.055,.018,.62],damageMat,root),
  block("Bonnet scrape right",[.38,.574,-1.02],[.045,.018,.48],damageMat,root),
  block("Driver door scrape",[-width*.505,.48,.05],[.025,.12,.72],damageMat,root),
  block("Passenger door scrape",[width*.505,.48,.18],[.025,.12,.68],damageMat,root)
 ];
 const bumperDamage=block("Bent front bumper",[0,.2,-length*.5-.12],[width*.9,.13,.2],damageMat,root);
 const brokenLamp=block("Broken headlamp cover",[width*.65,.59,-length*.5-.065],[.5,.2,.09],damageMat,root);
 const windshieldCrack=block("Windshield crack main",[0,1.13,-.48],[.72,.025,.035],damageMat,root);
 const windshieldCracks=[
  windshieldCrack,
  block("Windshield crack branch left",[-.22,1.135,-.5],[.025,.022,.48],damageMat,root),
  block("Windshield crack branch right",[.2,1.135,-.51],[.025,.022,.42],damageMat,root),
  block("Windshield crack upper fracture",[.02,1.145,-.66],[.48,.02,.025],damageMat,root),
  block("Rear quarter panel scrape left",[-width*.505,.53,length*.24],[.025,.1,.42],damageMat,root),
  block("Rear quarter panel scrape right",[width*.505,.53,length*.24],[.025,.1,.42],damageMat,root)
 ];
 const damageParts={scratchParts,bumperDamage,brokenLamp,windshieldCrack,windshieldCracks};
 Object.values(damageParts).flat().forEach(part=>part.enabled=false);
 root.enabled=false;
 return {root,wheels:wheelList,paintParts,rimParts,brakeLamps,reverseLamps,exhaustFlames,steeringWheel,steeringHands,cockpitSpeedNeedle,indicators,bodyMat,damageParts};
}
for(const v of vehicleCatalog) vehicleModels[v.id]=buildVehicleModel(v);
for(const vehicle of vehicleCatalog){
 const model=vehicleModels[vehicle.id];
 const saved=garageLooks[vehicle.id]||{};
 const finish=interiorFinishes.find(item=>item.id===saved.interior)||interiorFinishes[0];
 model.garageInteriorAccent=block("Custom interior trim accent",[0,.93,-.36],[.58,.035,.045],makeMat(finish.rgb,.42,.3),model.root);
}
const garageCustomOptions={kit:[{id:"factory",name:"Factory"},{id:"track",name:"Track Aero"}],spoiler:[{id:"none",name:"No Spoiler"},{id:"gt",name:"GT Wing"}],decal:[{id:"none",name:"No Decal"},{id:"dual",name:"Dual Racing Stripes"},{id:"gold",name:"Gold Accent"}]};
const savedCustoms=(()=>{try{return JSON.parse(localStorage.getItem("kxic-garage-customs")||"{}")}catch{return {}}})();
const garageCustoms={};
for(const vehicle of vehicleCatalog){
 const saved=savedCustoms[vehicle.id]||{};
 garageCustoms[vehicle.id]={kit:["factory","track"].includes(saved.kit)?saved.kit:"factory",spoiler:["none","gt"].includes(saved.spoiler)?saved.spoiler:"none",decal:["none","dual","gold"].includes(saved.decal)?saved.decal:"none"};
 const root=new pc.Entity("Custom cosmetic parts • "+vehicle.id);car.addChild(root);root.enabled=false;
 const dark=makeMat([.018,.023,.03],.58,.28),carbon=makeMat([.035,.043,.052],.82,.22),gold=makeMat([.62,.42,.16],.86,.2);
 const kitRoot=new pc.Entity("Selectable track aero kit");root.addChild(kitRoot);
 block("Track front splitter",[0,.245,-2.43],[2.16,.075,.34],carbon,kitRoot);
 block("Track rear diffuser",[0,.235,2.34],[1.72,.11,.32],dark,kitRoot);
 for(const side of [-1,1])block("Track side skirt",[side*1.055,.27,0],[.12,.16,3.15],carbon,kitRoot);
 const wingRoot=new pc.Entity("Selectable GT rear wing");root.addChild(wingRoot);
 for(const side of [-1,1])block("GT wing support",[side*.57,.98,2.02],[.075,.48,.1],dark,wingRoot);
 const wing=block("GT aerofoil",[0,1.23,2.03],[1.72,.09,.42],carbon,wingRoot);wing.setLocalEulerAngles(-5,0,0);
 const decalRoot=new pc.Entity("Selectable body graphics");root.addChild(decalRoot);
 for(const side of [-1,1])block("Dual racing stripe",[side*.19,.79,-1.42],[.075,.025,1.2],gold,decalRoot);
 block("Gold hood accent",[0,.805,-1.42],[.045,.026,1.24],gold,decalRoot);
 vehicleModels[vehicle.id].garageCosmetics={root,kitRoot,wingRoot,decalRoot};
}
function applyGarageCustoms(){
 for(const vehicle of vehicleCatalog){
  const parts=vehicleModels[vehicle.id]?.garageCosmetics;if(!parts)continue;
  const selected=vehicle.id===selectedVehicle.id,choice=garageCustoms[vehicle.id];
  parts.root.enabled=selected;parts.kitRoot.enabled=selected&&choice.kit==="track";
  parts.wingRoot.enabled=selected&&choice.spoiler==="gt";parts.decalRoot.enabled=selected&&choice.decal!=="none";
  parts.decalRoot.children.forEach((part,index)=>{part.enabled=choice.decal==="dual"?index<2:choice.decal==="gold"?index===2:false});
 }
}
function saveGarageCustoms(){try{localStorage.setItem("kxic-garage-customs",JSON.stringify(garageCustoms))}catch(error){console.warn("Garage customisation could not be saved",error)}applyGarageCustoms()}


// Bundled CC0 vehicle fleet. Load from this game's own origin so GitHub Pages
// does not depend on third-party CORS, uptime, or a remote model hierarchy.
const importedVehicleFiles = {
 sport: `${import.meta.env.BASE_URL}models/vehicles/sedan.glb`,
 suv: `${import.meta.env.BASE_URL}models/vehicles/suv.glb`,
 lexora: `${import.meta.env.BASE_URL}models/vehicles/sport-coupe.glb`,
 hyper: `${import.meta.env.BASE_URL}models/vehicles/mid-engine-sports.glb`
};
// Actual node names in the bundled CC0 GLBs; wheel order is FL, FR, RL, RR.
const importedVehicleWheelNames = {
 sport: ["wheel-front-left","wheel-front-right","wheel-rear-left","wheel-rear-right"],
 suv: ["wheel-front-left","wheel-front-right","wheel-rear-left","wheel-rear-right"],
 lexora: ["wheel-front-left","wheel-front-right","wheel-rear-left","wheel-rear-right"],
 hyper: ["wheel-front-left","wheel-front-right","wheel-rear-left","wheel-rear-right"]
};
let importedVehiclesReady = false;
function activateVehicleModel(){
 for(const [id,model] of Object.entries(vehicleModels)){
  const selected=id===selectedVehicle.id;
  model.root.enabled=selected&&!model.importedRoot;
  if(model.importedRoot)model.importedRoot.enabled=selected;
  applyVehicleDamage(model,damage);
 }
 const current=vehicleModels[selectedVehicle.id];
 activeVehicleWheels=current.importedWheels||current.wheels;
 activeVehicleSteerPivots=current.importedSteerPivots||[];
 activeSteeringWheel=current.importedSteeringWheel||current.steeringWheel;
 activeSteeringWheelImported=!!current.importedSteeringWheel;
 activeCockpitSpeedNeedle=current.importedCockpitSpeedNeedle||current.cockpitSpeedNeedle||null;
 activeVehicleIndicators=current.indicators;
 activeVehicleReverseLamps=current.reverseLamps;
 activeVehicleExhaustFlames=current.exhaustFlames;
}
function loadImportedVehicleModels(){
 importedVehiclesReady=true;
 for(const [id,url] of Object.entries(importedVehicleFiles)){
  if(!vehicleModels[id])continue;
  app.assets.loadFromUrl(url,"container",(err,asset)=>{
   if(err||!asset?.resource){
    console.warn("Bundled CC0 vehicle unavailable; keeping detailed fallback:",url,err||"empty asset");
    return;
   }
   const model=vehicleModels[id];
   if(model.importedRoot)return;
   const imported=asset.resource.instantiateRenderEntity();
   imported.name="KENNIX bundled CC0 vehicle "+id;
   // Bundled CC0 fleet models are metre-scale and Y-up. Rotate the authored
   // vehicle front onto the game's -Z forward axis without scaling the body.
   imported.setLocalScale(1,1,1);
   imported.setLocalEulerAngles(0,180,0);
   imported.setLocalPosition(0,0,0);
   car.addChild(imported);

   // Resolve the authored wheel nodes from the bundled GLBs. Keep their order
   // expected by the suspension/steering update: front-left, front-right,
   // rear-left, rear-right.
   const wheelNames=importedVehicleWheelNames[id]||["wheel_FL","wheel_FR","wheel_RL","wheel_RR"];
   const importedWheels=wheelNames.map(name=>imported.findByName(name)).filter(Boolean);
   model.importedSteeringWheel=imported.findByName("steering_wheel")||imported.findByName("steering");
   if(model.importedSteeringWheel){
    const driverSkin=makeMat([.36,.19,.12],0,.88),driverSleeves=makeMat([.045,.055,.07],.04,.78);
    model.importedSteeringHands=addDriverHands(model.importedSteeringWheel,driverSkin,driverSleeves,1);
    const importedTrim=makeMat([.035,.043,.05],.18,.72);
    const importedLeather=makeMat([.065,.07,.078],.08,.82);
    const importedChrome=makeMat([.34,.39,.43],.82,.22);
    const importedScreen=makeMat([.012,.09,.12],.22,.2);
    importedScreen.emissive=new pc.Color(.02,.18,.22);importedScreen.update();
    // The GLBs already contain an authored interior mesh and steering wheel.
    // These details extend that cabin instead of placing a separate fake cockpit over the car.
    block("Imported cockpit dashboard fascia",[0,.61,.77],[1.62,.2,.42],importedTrim,imported);
    block("Imported dashboard soft upper",[0,.73,.72],[1.58,.055,.43],importedLeather,imported);
    block("Imported instrument binnacle",[.39,.79,.65],[.46,.19,.12],importedTrim,imported);
    block("Imported digital driver cluster",[.39,.79,.585],[.34,.14,.025],importedScreen,imported);
    // Twin analogue-style bezels sit either side of the digital readout.
    for(const gaugeX of [.17,.61]){
     const bezel=block("Imported instrument gauge bezel",[gaugeX,.79,.584],[.095,.095,.025],importedChrome,imported,"torus");
     bezel.setLocalEulerAngles(0,0,0);
     const dial=block("Imported instrument dial",[gaugeX,.79,.579],[.072,.072,.018],importedScreen,imported,"cylinder");
     dial.setLocalEulerAngles(90,0,0);
     const needle=block("Imported gauge needle",[gaugeX,.805,.565],[.008,.052,.009],importedChrome,imported);
     needle.setLocalEulerAngles(0,0,-18);
     if(gaugeX===.17)model.importedCockpitSpeedNeedle=needle;
    }
    block("Imported centre infotainment display",[-.08,.81,.78],[.42,.24,.035],importedScreen,imported);
    block("Imported centre display lower trim",[-.08,.66,.78],[.46,.025,.045],importedChrome,imported);
    block("Imported centre console",[0,.43,.3],[.42,.15,.82],importedTrim,imported);
    block("Imported gear selector",[.03,.55,.34],[.09,.2,.09],importedChrome,imported,"cylinder");
    block("Imported console control dial",[-.12,.53,.04],[.09,.035,.09],importedChrome,imported,"cylinder");
    block("Imported rear view mirror",[0,1.08,1.02],[.28,.07,.07],importedTrim,imported);
    block("Imported steering column",[.36,.62,.57],[.075,.075,.3],importedTrim,imported,"cylinder").setLocalEulerAngles(90,0,0);
    for(const side of [-1,1]){
     block("Imported dashboard vent surround",[side*.58,.79,.67],[.31,.085,.035],importedChrome,imported);
     for(let slat=0;slat<3;slat++)block("Imported dashboard vent slat",[side*.58,.79+(slat-1)*.02,.645],[.25,.008,.009],importedTrim,imported);
     block("Imported door armrest",[side*.82,.55,.12],[.12,.11,.66],importedLeather,imported);
     block("Imported door handle",[side*.83,.68,.03],[.045,.035,.16],importedChrome,imported);
     const mirrorHousing=block("Imported side mirror housing",[side*.98,.96,.98],[.19,.12,.24],importedTrim,imported);
     mirrorHousing.setLocalEulerAngles(0,side*8,0);
     const mirrorGlass=block("Imported side mirror glass",[side*.98,.965,1.115],[.14,.075,.02],importedScreen,imported);
     mirrorGlass.setLocalEulerAngles(0,side*8,0);
    }
   }
   const steerNames=["steer_FL","steer_FR"];
   model.importedSteerPivots=steerNames.map(name=>imported.findByName(name)).filter(Boolean);
   if(importedWheels.length===4){
    // These GLBs expose each complete wheel as a named node, but no separate
    // steering knuckle. Add parent pivots so steering yaw and tyre spin are
    // independent transforms instead of overwriting one another.
    if(model.importedSteerPivots.length!==2){
     model.importedSteerPivots=[];
     importedWheels.slice(0,2).forEach((wheel,index)=>{
      const parent=wheel.parent;
      const position=wheel.getLocalPosition().clone();
      const rotation=wheel.getLocalEulerAngles().clone();
      const pivot=new pc.Entity("KENNIX front wheel steering pivot "+index);
      parent.addChild(pivot);
      pivot.setLocalPosition(position);
      pivot.setLocalEulerAngles(rotation);
      pivot.addChild(wheel);
      wheel.setLocalPosition(0,0,0);
      wheel.setLocalEulerAngles(0,0,0);
      pivot.baseLocalEuler=pivot.getLocalEulerAngles().clone();
      model.importedSteerPivots.push(pivot);
     });
    }else{
     model.importedSteerPivots.forEach(pivot=>{pivot.baseLocalEuler=pivot.getLocalEulerAngles().clone()});
    }
    importedWheels.forEach(wheel=>{
     const p=wheel.getLocalPosition();
     wheel.suspensionBaseY=p.y;
     wheel.suspensionOffset=0;
     wheel.suspensionVelocity=0;
     wheel.baseLocalX=p.x;
     wheel.baseLocalZ=p.z;
     // Spin stays on the wheel node; steering yaw stays on its parent pivot.
     wheel.baseLocalEuler=wheel.getLocalEulerAngles().clone();
    });
    model.importedWheels=importedWheels;
   }else{
    console.warn("Vehicle wheel pivots incomplete; retaining procedural wheel animation:",id,importedWheels.length);
   }

   model.importedRoot=imported;
   model.importedMaterials=[];model.importedRimMaterials=[];model.importedInteriorMaterials=[];
   imported.findComponents("render").forEach(component=>{
    component.castShadows=true;
    component.receiveShadows=true;
    component.meshInstances.forEach(instance=>{
     if(!instance.material)return;
     const material=instance.material.clone();
     const materialName=String(material.name||"").toLowerCase();
     material.kennixPaintable=/(body|paint|exterior|car.?color|vehicle.?color|shell)/.test(materialName);
     if(material.kennixPaintable){
      material.metalness=.38;
      material.shininess=96;
      material.clearCoat=.98;
      material.clearCoatGloss=1;
      material.specular=new pc.Color(.92,.94,1);
     }
     material.kennixBaseDiffuse=material.diffuse?.clone?.()||new pc.Color(1,1,1);
     material.kennixInterior=/(seat|interior|leather|upholstery|dashboard|trim)/.test(materialName)&&!material.kennixPaintable;
     if(material.kennixInterior){material.kennixInteriorBase=material.diffuse?.clone?.()||new pc.Color(1,1,1);model.importedInteriorMaterials.push(material);}
     instance.material=material;
     instance.castShadow=true;
     instance.receiveShadow=true;
     model.importedMaterials.push(material);if(/wheel|rim|alloy/.test(materialName))model.importedRimMaterials.push(material);
    });
   });
   const catalogPaint=vehicleCatalog.find(vehicle=>vehicle.id===id)?.paint||[.2,.2,.2];
   applyImportedPaint(model,selectedVehicle.id===id?selectedPaint:catalogPaint);
   const savedLook=garageLooks[id]||{};
   const importedInterior=interiorFinishes.find(item=>item.id===savedLook.interior)||interiorFinishes[0];
   applyInteriorFinish(model,importedInterior.id);
   if(selectedVehicle.id===id)setRimFinish(selectedRim);
   model.root.enabled=false;
   activateVehicleModel();
   console.info("Loaded realistic CC0 vehicle:",id,url);
  });
 }
}
function applyImportedPaint(model,rgb){
 if(!model?.importedMaterials)return;
 const tint=new pc.Color(rgb[0],rgb[1],rgb[2]);
 model.importedMaterials.forEach(material=>{
  if(!material.kennixPaintable)return;
  // Multiply the requested colour by the model's authored base colour rather
  // than replacing it, preserving painted highlights and material variation.
  const base=material.kennixBaseDiffuse||new pc.Color(1,1,1);
  material.diffuse=new pc.Color(base.r*tint.r,base.g*tint.g,base.b*tint.b);
  material.update();
 });
}
function setPlayerPaint(rgb){
 selectedPaint=rgb;
 const model=vehicleModels[selectedVehicle.id];
 const paint=makeMat(rgb,.78,.2);
 paint.clearCoat=.88;
 paint.clearCoatGloss=.94;
 paint.update();
 model.paintParts.forEach(part=>part.render.material=paint);
 applyImportedPaint(model,rgb);
 selectedVehicle.paint=rgb;
 saveVehicleLook();saveGarage();queueCloudProgressSave();
}
function setRimFinish(id=selectedRim){
 const finish=garageRims.find(item=>item.id===id)||garageRims[0];
 selectedRim=finish.id;
 const material=makeMat(finish.rgb,.88,.16);
 material.metalness=.92;material.shininess=112;material.clearCoat=.55;material.update();
 const model=vehicleModels[selectedVehicle.id];
 model?.rimParts?.forEach(part=>{if(part?.render)part.render.material=material});
 model?.importedRimMaterials?.forEach(part=>{part.diffuse=new pc.Color(...finish.rgb);part.metalness=.94;part.shininess=118;part.update()});
 saveVehicleLook();saveGarage();
}
function applyInteriorFinish(model,id=selectedInterior){
 const finish=interiorFinishes.find(item=>item.id===id)||interiorFinishes[0];
 if(!model)return;
 const tint=new pc.Color(...finish.rgb);
 (model.importedInteriorMaterials||[]).forEach(material=>{
  const base=material.kennixInteriorBase||new pc.Color(1,1,1);
  material.diffuse=new pc.Color(base.r*tint.r,base.g*tint.g,base.b*tint.b);material.update();
 });
 if(model.garageInteriorAccent)model.garageInteriorAccent.render.material=makeMat(finish.rgb,.42,.3);
}
function setInteriorFinish(id=selectedInterior){
 const finish=interiorFinishes.find(item=>item.id===id)||interiorFinishes[0];
 selectedInterior=finish.id;
 const model=vehicleModels[selectedVehicle.id];
 applyInteriorFinish(model,selectedInterior);
 if(model?.importedRoot)applyInteriorFinish(model,selectedInterior);
 saveVehicleLook();
}
function previewSelectedEngine(){
 const AudioEngine=window.AudioContext||window.webkitAudioContext;
 if(!AudioEngine)throw new Error("This browser does not support game audio.");
 if(!audioContext)initialiseVehicleAudio();
 if(audioContext.state==="suspended")audioContext.resume();
 const now=audioContext.currentTime;
 const base=selectedVehicle.id==="hyper"?92:selectedVehicle.id==="sport"?62:selectedVehicle.id==="suv"?48:55;
 const osc=audioContext.createOscillator(),harmonic=audioContext.createOscillator();
 const filter=audioContext.createBiquadFilter(),gain=audioContext.createGain();
 osc.type="sawtooth";harmonic.type="triangle";filter.type="lowpass";
 osc.frequency.setValueAtTime(base,now);osc.frequency.exponentialRampToValueAtTime(base*3.1,now+.48);osc.frequency.exponentialRampToValueAtTime(base*1.25,now+1.28);
 harmonic.frequency.setValueAtTime(base*2.02,now);harmonic.frequency.exponentialRampToValueAtTime(base*6.1,now+.48);harmonic.frequency.exponentialRampToValueAtTime(base*2.5,now+1.28);
 filter.frequency.setValueAtTime(340,now);filter.frequency.exponentialRampToValueAtTime(1650,now+.48);filter.frequency.exponentialRampToValueAtTime(470,now+1.3);
 gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(.055,now+.12);gain.gain.setTargetAtTime(.0001,now+1.05,.12);
 osc.connect(filter);harmonic.connect(filter);filter.connect(gain);gain.connect(masterGain||audioContext.destination);
 osc.start(now);harmonic.start(now);osc.stop(now+1.65);harmonic.stop(now+1.65);
}
function applyVehicleDamage(model,amount=damage){
 const parts=model.damageParts;
 if(!parts)return;
 parts.scratchParts.forEach(part=>part.enabled=amount>=15);
 parts.bumperDamage.enabled=amount>=40;
 parts.brokenLamp.enabled=amount>=65;
 parts.windshieldCrack.enabled=amount>=85;
 if(parts.windshieldCracks)parts.windshieldCracks.forEach((part,index)=>part.enabled=amount>=85&&index>0||amount>=55&&index>=4);
 if(amount>=40)parts.bumperDamage.setLocalEulerAngles(0,0,Math.min(12,(amount-35)*.22));
 else parts.bumperDamage.setLocalEulerAngles(0,0,0);
}
function refreshVehicleDamage(){
 for(const model of Object.values(vehicleModels))applyVehicleDamage(model,damage);
}
const camera = new pc.Entity("Chase camera");
camera.addComponent("camera", {
  clearColor: new pc.Color(0.22, 0.43, 0.65),
  fov: 68,
  nearClip: 0.1,
  farClip: 1000
});
app.root.addChild(camera);
// In PlayCanvas 2.x tone mapping and gamma correction are configured per camera.
camera.camera.toneMapping = pc.TONEMAP_ACES;
camera.camera.gammaCorrection = pc.GAMMA_SRGB;
// Give the renderer a valid first view before the player presses Start. The
// update loop is intentionally paused while the opening garage menu is shown.
camera.setPosition(0, 5.2, 29);
camera.lookAt(0, 0.9, 19);
// Persistent camera aim prevents frame-to-frame snapping during sharp turns.
const smoothedCameraAim = new pc.Vec3(0, 0.9, 19);
const cameraAimTarget = new pc.Vec3();

const keys = new Set();
const held = new Set();
let mobileTouchBindings=null;
let resetVirtualWheel=()=>{};
function clearMobileDrivingInputs(){
  keys.clear();
  held.clear();
  mobileTouchBindings?.clear();
  resetVirtualWheel();
}
window.addEventListener("keydown",e=>{const key=e.key.toLowerCase();const typingTarget=e.target?.closest?.("input,textarea,select,[contenteditable=true]");if(key==="c"&&!typingTarget&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();cycleCameraMode();}if(e.key==="Escape"){if(gamePaused)hideGarage();else showGarage("PAUSED","Take a break or return to the garage.")}if(key==="h")setHorn(true);if(key==="j"&&!keys.has("j"))hazardLights=!hazardLights;keys.add(key)});
window.addEventListener("keyup",e=>{if(e.key.toLowerCase()==="h")setHorn(false)});
window.addEventListener("keyup", e => keys.delete(e.key.toLowerCase()));
window.addEventListener("blur", clearMobileDrivingInputs);
window.addEventListener("pagehide",clearMobileDrivingInputs);
document.addEventListener("visibilitychange",()=>{
 if(document.hidden){clearMobileDrivingInputs();if(audioEnabled)stopMenuSoundscape();}
 else{resizeGameCanvas();}
});

const controls = document.createElement("div");
controls.className = "touch-controls";
controls.innerHTML = `
  <div class="steering-panel">
    <button class="steering-mode" type="button" aria-label="Change steering control">STEERING: WHEEL</button>
    <div class="steering-wheel-control" role="slider" aria-label="Virtual steering wheel" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="0" tabindex="0">
      <span class="wheel-spoke wheel-spoke-top"></span><span class="wheel-spoke wheel-spoke-left"></span><span class="wheel-spoke wheel-spoke-right"></span><span class="wheel-hub"></span>
    </div>
    <div class="steering steering-arrows" hidden>
      <button data-control="left" aria-label="Steer left">◀</button>
      <button data-control="right" aria-label="Steer right">▶</button>
    </div>
  </div>
  <div class="pedals">
    <button data-control="brake" aria-label="Brake and reverse">BRAKE</button>
    <button data-control="handbrake" aria-label="Handbrake">HANDBRAKE</button>
    <button data-control="gas" aria-label="Accelerate">GAS</button>
    <button data-control="nitro" aria-label="Nitro boost">NITRO</button>
    <button data-control="signal-left" aria-label="Left turn signal">SIGNAL ◀</button>
    <button data-control="signal-right" aria-label="Right turn signal">SIGNAL ▶</button>
    <button data-control="hazards" aria-label="Toggle hazard lights">HAZARDS</button>
  </div>`;
document.querySelector("#game-stage").appendChild(controls);
const gameOverlay=document.createElement("section");gameOverlay.className="game-overlay";
const garageCustomStyle=document.createElement("style");garageCustomStyle.textContent=".garage-custom-row{display:flex;flex-wrap:wrap;gap:7px;margin:7px 0 12px}.garage-custom-row button{border:1px solid rgba(208,178,119,.3);background:rgba(255,255,255,.045);color:#d7d9dc;border-radius:7px;padding:8px 10px;font:600 10px inherit;letter-spacing:.06em}.garage-custom-row button.selected{border-color:#c69b55;background:rgba(198,155,85,.2);color:#f4d69f}";document.head.appendChild(garageCustomStyle);
gameOverlay.innerHTML=`<div class="game-panel"><div class="panel-kicker">KENNIX GAME STUDIOS / VEHICLE COLLECTION</div><h1 id="panel-title">INFINITE CITY</h1><p id="panel-copy">Choose your ride, then enter the city.</p><div class="garage-section-label">SELECT YOUR VEHICLE</div><div id="garage-list" class="garage-list"></div><div class="garage-section-label">BODY COLOUR</div><div class="paint-list">${garagePaints.map((p,i)=>`<button class="paint-swatch" data-paint="${i}" aria-label="${p.name}" title="${p.name}" style="--swatch:rgb(${p.rgb.map(v=>Math.round(v*255)).join(",")})"></button>`).join("")}</div><div class="garage-section-label">WHEEL FINISH</div><div class="rim-list">${garageRims.map(r=>`<button class="rim-option" data-rim="${r.id}"><i style="--rim:rgb(${r.rgb.map(v=>Math.round(v*255)).join(",")})"></i><span>${r.name}</span></button>`).join("")}</div><div class="garage-section-label">TRACK BODY KIT</div><div class="garage-custom-row"><button data-custom="kit" data-value="factory">FACTORY</button><button data-custom="kit" data-value="track">TRACK AERO</button></div><div class="garage-section-label">REAR SPOILER</div><div class="garage-custom-row"><button data-custom="spoiler" data-value="none">NONE</button><button data-custom="spoiler" data-value="gt">GT WING</button></div><div class="garage-section-label">BODY GRAPHICS</div><div class="garage-custom-row"><button data-custom="decal" data-value="none">NONE</button><button data-custom="decal" data-value="dual">DUAL STRIPES</button><button data-custom="decal" data-value="gold">GOLD ACCENT</button></div><div class="garage-section-label">INTERIOR TRIM</div><div class="garage-custom-row"><button data-interior="black">OBSIDIAN</button><button data-interior="tan">SADDLE TAN</button><button data-interior="red">BURGUNDY</button></div><div class="garage-custom-row"><button id="garage-sound-preview">PREVIEW ENGINE SOUND</button></div><div class="garage-section-label">PERFORMANCE UPGRADES</div><div id="garage-credit-balance" class="garage-credit-balance">GARAGE CREDITS • 0</div><div id="vehicle-upgrade-performance" class="garage-upgrade-performance"></div><div id="vehicle-upgrade-list" class="vehicle-upgrade-list"></div><div class="panel-stats" id="vehicle-stats"></div><div class="panel-actions"><button id="start-drive" class="primary-action">DRIVE INTO THE CITY</button><button id="start-race" class="secondary-action">RACE MODE</button><button id="repair-car" class="secondary-action">REPAIR VEHICLE</button></div><small id="panel-note">Your selected paint and wheel finish are saved on this device.</small></div>`;
document.querySelector("#game-stage").appendChild(gameOverlay);
const panelTitle=gameOverlay.querySelector("#panel-title"),panelCopy=gameOverlay.querySelector("#panel-copy"),garageList=gameOverlay.querySelector("#garage-list"),vehicleStats=gameOverlay.querySelector("#vehicle-stats"),panelNote=gameOverlay.querySelector("#panel-note");
const garagePreview=document.createElement("div");
garagePreview.className="garage-preview-hitarea";
garagePreview.innerHTML='<div class="garage-preview-meta"><span>LIVE SHOWROOM</span><strong id="garage-preview-name">ELVARO S</strong><small id="garage-preview-class">LUXURY SEDAN</small><em>DRAG TO ROTATE VEHICLE</em></div>';
gameOverlay.appendChild(garagePreview);
let showroomRoot=null,showroomLights=[],showroomState=null,showroomPointer=null,showroomHidden=[];
function buildGarageShowroom(){
 if(showroomRoot)return;
 showroomRoot=new pc.Entity("KENNIX vehicle showroom turntable");app.root.addChild(showroomRoot);
 const base=makeMat([.035,.047,.055],.72,.2),top=makeMat([.105,.12,.13],.58,.28),gold=makeMat([.58,.39,.16],.9,.18),stripe=makeMat([.2,.22,.23],.85,.18);
 block("Showroom plinth",[0,-.12,19],[8.4,.28,8.4],base,showroomRoot,"cylinder");
 block("Showroom polished deck",[0,.035,19],[7.9,.08,7.9],top,showroomRoot,"cylinder");
 block("Turntable outer gold ring",[0,.085,19],[7.25,.035,7.25],gold,showroomRoot,"cylinder");
 block("Turntable inner graphite ring",[0,.108,19],[6.9,.025,6.9],stripe,showroomRoot,"cylinder");
 block("Showroom rear feature wall",[0,4.2,28],[23,8.5,.35],base,showroomRoot);
 for(let x=-9;x<=9;x+=3)block("Showroom wall light fin",[x,4.2,27.78],[.055,7.1,.08],gold,showroomRoot);
 for(const [name,pos,color,intensity,range] of [
  ["Warm key light",[-4.5,6,14],[1,.79,.52],2.1,18],
  ["Cool fill light",[4.8,5.4,20],[.56,.72,1],1.45,16],
  ["Roof softbox",[0,8,23],[1,.91,.76],1.25,20]
 ]){
  const lamp=new pc.Entity(name);lamp.addComponent("light",{type:"point",color:new pc.Color(...color),intensity,range,castShadows:false});
  lamp.setPosition(...pos);app.root.addChild(lamp);showroomLights.push(lamp);
 }
 showroomRoot.enabled=false;showroomLights.forEach(light=>light.enabled=false);
}
function enterGarageShowroom(){
 if(showroomState)return;
 buildGarageShowroom();
 const cp=car.getPosition(),ce=car.getEulerAngles(),cam=camera.getPosition(),aim=smoothedCameraAim;
 showroomState={car:{x:cp.x,y:cp.y,z:cp.z},carEuler:{x:ce.x,y:ce.y,z:ce.z},heading,camera:{x:cam.x,y:cam.y,z:cam.z},aim:{x:aim.x,y:aim.y,z:aim.z},fov:camera.camera.fov};
 car.setPosition(0,.18,19);heading=18;car.setEulerAngles(0,-heading,0);
 showroomHidden=[...app.root.children].filter(entity=>entity!==camera&&entity!==car&&entity!==showroomRoot&&!showroomLights.includes(entity)).map(entity=>({entity,enabled:entity.enabled}));
 showroomHidden.forEach(item=>item.entity.enabled=false);
 showroomRoot.enabled=true;showroomLights.forEach(light=>light.enabled=true);
 camera.setPosition(8.4,4.15,10.4);camera.lookAt(-1.7,.82,19);camera.camera.fov=52;
 gameOverlay.classList.add("garage-showroom");garagePreview.classList.add("active");
}
function exitGarageShowroom(){
 if(!showroomState)return;
 const state=showroomState;showroomState=null;showroomPointer=null;
 if(showroomRoot)showroomRoot.enabled=false;showroomLights.forEach(light=>light.enabled=false);
 showroomHidden.forEach(item=>{if(item.entity&&!item.entity._destroyed)item.entity.enabled=item.enabled});showroomHidden=[];
 car.setPosition(state.car.x,state.car.y,state.car.z);car.setEulerAngles(state.carEuler.x,state.carEuler.y,state.carEuler.z);heading=state.heading;
 camera.setPosition(state.camera.x,state.camera.y,state.camera.z);camera.camera.fov=state.fov;
 smoothedCameraAim.set(state.aim.x,state.aim.y,state.aim.z);camera.lookAt(smoothedCameraAim);
 gameOverlay.classList.remove("garage-showroom");garagePreview.classList.remove("active");
}
garagePreview.addEventListener("pointerdown",event=>{if(!showroomState)return;showroomPointer=event.clientX;garagePreview.setPointerCapture(event.pointerId);garagePreview.classList.add("dragging")});
garagePreview.addEventListener("pointermove",event=>{if(showroomPointer===null||!showroomState)return;const dx=event.clientX-showroomPointer;showroomPointer=event.clientX;heading-=dx*.62;car.setEulerAngles(0,-heading,0)});
for(const eventName of ["pointerup","pointercancel","lostpointercapture"])garagePreview.addEventListener(eventName,()=>{showroomPointer=null;garagePreview.classList.remove("dragging")});
function refreshGarage(){
 activateVehicleModel();applyGarageCustoms();
 garageList.innerHTML=vehicleCatalog.map(v=>`<button class="vehicle-option ${v.id===selectedVehicle.id?"selected":""} ${v.owned?"":"locked"}" data-vehicle="${v.id}" ${v.owned?"":"disabled"}><strong>${v.name}</strong><span>${v.className}</span><small>${v.owned?"OWNED":`LOCKED • ${( {lexora:500,highlander:900,hilux:1300,landcruiser:1800,suv:2300,hyper:3000}[v.id]||0)} XP`}</small></button>`).join("");
 gameOverlay.querySelectorAll(".paint-swatch").forEach((button,index)=>button.classList.toggle("selected",garagePaints[index].rgb.every((value,i)=>Math.abs(value-selectedPaint[i])<.015)));
 gameOverlay.querySelectorAll(".rim-option").forEach(button=>button.classList.toggle("selected",button.dataset.rim===selectedRim));
 garagePreview.querySelector("#garage-preview-name").textContent=selectedVehicle.name;
 garagePreview.querySelector("#garage-preview-class").textContent=selectedVehicle.className;
 const tunedStats=getVehiclePerformance(selectedVehicle);
 vehicleStats.textContent=`TOP SPEED ${Math.round(tunedStats.maxSpeed*3.6)} KM/H • ACCELERATION ${tunedStats.acceleration.toFixed(1)} • HANDLING ${Math.round(tunedStats.handling*100)}%`;
 renderVehicleUpgrades();
 gameOverlay.querySelector("#repair-car").textContent=damage?`REPAIR VEHICLE • ${damage}% DAMAGE`:"VEHICLE IN GOOD CONDITION";
 const currentInterior=selectedInterior;
 gameOverlay.querySelectorAll("[data-interior]").forEach(button=>button.classList.toggle("selected",button.dataset.interior===currentInterior));
 const currentCustom=garageCustoms[selectedVehicle.id];
 gameOverlay.querySelectorAll("[data-custom]").forEach(button=>button.classList.toggle("selected",currentCustom[button.dataset.custom]===button.dataset.value));
}
function showGarage(title="INFINITE CITY",copy="Choose your ride, then enter the city."){
 gamePaused=true;gameOverlay.classList.remove("hidden");panelTitle.textContent=title;panelCopy.textContent=copy;
 if(title==="CITY GARAGE")enterGarageShowroom();else exitGarageShowroom();
 refreshGarage();
}
function showRaceSetup(mode="circuit"){
 selectedCircuitMode=mode;
 showGarage(mode==="time-trial"?"TIME TRIAL SETUP":"CIRCUIT RACE SETUP",mode==="time-trial"?"Choose a circuit and lap count. You will race the clock alone, with no AI opponents.":"Choose your track and race length. You will race five AI opponents.");
 gameOverlay.classList.add("race-setup-mode");
 raceSetup.hidden=false;raceMenuReturn.hidden=false;
 raceSetup.querySelector("#race-length").value=mode==="time-trial"?"short":"medium";
 gameOverlay.querySelector("#start-drive").hidden=true;
 gameOverlay.querySelector("#repair-car").hidden=true;
 gameOverlay.querySelector("#start-race").textContent="START RACE";
 gameOverlay.querySelector("#start-race").textContent=mode==="time-trial"?"START TIME TRIAL":"START CIRCUIT RACE";
 panelNote.textContent=mode==="time-trial"?"Solo lap timing. Set your pace, chase your best time and improve each lap.":"Choose your track and race length, then start against five AI opponents.";
}
function hideGarage(){exitGarageShowroom();gameOverlay.classList.add("hidden");gamePaused=false}

// Dedicated circuit-racing mode: temporarily suspends the city scene while
// keeping its camera and UI alive. The original free-drive world is restored
// when the player exits the circuit.
let raceLobby=null,raceLobbyReady=false,raceLobbySnapshotTimer=0,onlineRaceStartAt=0,raceFinishBroadcast=false;
const remoteRaceDrivers=new Map();
const raceSetup=document.createElement("div");
raceSetup.className="race-setup-panel";
raceSetup.innerHTML=`<div class="race-setup-heading"><h2>SET UP YOUR RACE</h2><p>Choose your circuit and conditions. Six cars will line up: you and five opponents.</p></div><label>LOCATION <select id="race-environment">${RACE_ENVIRONMENTS.map(item=>`<option value="${item.id}">${item.label}</option>`).join("")}</select></label><label>RACE TRACK <select id="race-track"></select></label><label>RACE DISTANCE <select id="race-length">${RACE_LENGTHS.map(item=>`<option value="${item.id}">${item.label}</option>`).join("")}</select></label><label>OPPONENT DIFFICULTY <select id="race-difficulty"><option value="0.86">EASY</option><option value="1" selected>NORMAL</option><option value="1.08">HARD</option><option value="1.15">EXPERT</option></select></label><label>OPPONENT SELECTION <select id="race-opponent-mode"><option value="quick" selected>QUICK RACE</option><option value="custom">CUSTOM RACE</option></select></label><div class="race-custom-opponents" id="race-custom-opponents" hidden>${[0,1,2,3,4].map(index=>`<label>OPPONENT ${index+1}<select data-opponent-slot="${index}">${AI_RACER_ROSTER.map(driver=>`<option value="${driver.id}">${driver.name} — ${driver.vehicleModel.replaceAll("-"," ").toUpperCase()}</option>`).join("")}</select></label>`).join("")}</div><label>WEATHER <select id="race-weather">${RACE_WEATHER.map(item=>`<option value="${item.id}">${item.label}</option>`).join("")}</select></label><label>RACE TIME <select id="race-time">${RACE_TIMES.map(item=>`<option value="${item.id}">${item.label}</option>`).join("")}</select></label><div class="race-track-preview" id="race-track-preview"></div>`;
raceSetup.querySelectorAll("[data-opponent-slot]").forEach((select,index)=>{select.selectedIndex=index});
gameOverlay.querySelector(".panel-actions").insertBefore(raceSetup,gameOverlay.querySelector("#start-race"));
raceSetup.insertAdjacentHTML("beforeend",'<section class="race-online-panel"><h3>ONLINE RACE</h3><p>Race with another player. Both drivers must join the same room and be ready before the host starts.</p><label>ROOM CODE <input id="race-room-code" maxlength="32" value="kennix-race"></label><div class="race-online-actions"><button type="button" id="race-room-join">JOIN LOBBY</button><button type="button" id="race-room-ready" disabled>READY UP</button><button type="button" id="race-room-start" disabled>START ONLINE RACE</button><button type="button" id="race-room-leave" disabled>LEAVE LOBBY</button></div><p id="race-room-status" aria-live="polite">Sign in, then enter the same room code as the other driver.</p><ol id="race-room-players"></ol><section class="race-voice" aria-label="Race voice communication"><h4>LIVE RACE VOICE</h4><p id="race-voice-status" aria-live="polite">Join the lobby, then enable your microphone.</p><div id="race-voice-peers"></div><div class="race-online-actions"><button type="button" id="race-voice-enable" disabled>ENABLE MIC</button><button type="button" id="race-voice-mute" disabled>MIC MUTE</button><button type="button" id="race-voice-speaker" disabled>SPEAKER ON</button><button type="button" id="race-voice-stop" disabled>STOP VOICE</button></div></section></section>');
const raceRoomStatus=raceSetup.querySelector("#race-room-status"),raceRoomPlayers=raceSetup.querySelector("#race-room-players");
const raceRoomReadyButton=raceSetup.querySelector("#race-room-ready"),raceRoomStartButton=raceSetup.querySelector("#race-room-start");
function renderRaceLobby(lobby){
 raceRoomPlayers.replaceChildren();
 for(const player of lobby.players){const item=document.createElement("li");item.textContent=(player.displayName||"DRIVER")+(player.userId===lobby.hostId?" • HOST":"")+(player.ready?" • READY":" • NOT READY");raceRoomPlayers.appendChild(item)}
 raceRoomStatus.textContent=lobby.players.length+" driver(s) in "+lobby.room.toUpperCase()+(lobby.isHost?" • YOU ARE HOST":" • WAITING FOR HOST");
 raceRoomReadyButton.disabled=false;
 raceRoomStartButton.disabled=!lobby.isHost||lobby.players.length<2||lobby.players.some(player=>!player.ready);
 raceRoomReadyButton.textContent=raceLobbyReady?"CANCEL READY":"READY UP";
}
raceSetup.querySelector("#race-room-join").addEventListener("click",async event=>{await runOnline(event.currentTarget,async()=>{
 if(raceVoice){await raceVoice.stop();raceVoice=null;resetRaceVoiceControls()}
 if(raceLobby){await raceLobby.leave();raceLobby=null;raceLobbyReady=false}
 raceRoomStatus.textContent="Connecting to race lobby…";
 raceLobby=await joinRaceLobby(raceSetup.querySelector("#race-room-code").value,{
  onLobby:renderRaceLobby,
  onConnectionState:status=>{if(status!=="SUBSCRIBED")raceRoomStatus.textContent="Lobby connection: "+status},
  onRaceStart:({config,startedAt})=>{
   onlineRaceStartAt=startedAt;
   raceFinishBroadcast=false;
   const matchingEnvironment=RACE_ENVIRONMENTS.find(item=>item.trackIds.includes(config.track));
   if(matchingEnvironment)raceSetup.querySelector("#race-environment").value=matchingEnvironment.id;
   raceSetup.querySelector("#race-track").value=config.track;
   raceSetup.querySelector("#race-weather").value=config.weather;
   raceSetup.querySelector("#race-time").value=config.time;
   const length=RACE_LENGTHS.find(item=>item.laps===config.laps);if(length)raceSetup.querySelector("#race-length").value=length.id;
   updateRacePreparationPreview();raceRoomStatus.textContent="ONLINE RACE STARTING…";
   try{startCircuitRace()}catch(error){raceRoomStatus.textContent="Race start failed: "+error.message}
  },
  onDriverSnapshot:updateRemoteRaceDriver,
  onRaceFinish:result=>{raceRoomStatus.textContent="Driver "+result.userId.slice(0,6)+" finished P"+result.position}
 });
 raceRoomReadyButton.disabled=false;raceSetup.querySelector("#race-room-leave").disabled=false;raceSetup.querySelector("#race-voice-enable").disabled=false;raceRoomStatus.textContent="Connected. Waiting for lobby roster…";
})});
raceRoomReadyButton.addEventListener("click",async event=>{await runOnline(event.currentTarget,async()=>{
 if(!raceLobby)throw new Error("Join a race lobby first.");
 raceLobbyReady=!raceLobbyReady;await raceLobby.setReady(raceLobbyReady);
})});
raceRoomStartButton.addEventListener("click",async event=>{await runOnline(event.currentTarget,async()=>{
 if(!raceLobby)throw new Error("Join a race lobby first.");
 await raceLobby.start({track:raceSetup.querySelector("#race-track").value,weather:raceSetup.querySelector("#race-weather").value,time:raceSetup.querySelector("#race-time").value,laps:RACE_LENGTHS.find(item=>item.id===raceSetup.querySelector("#race-length").value)?.laps||3});
})});
raceSetup.querySelector("#race-room-leave").addEventListener("click",async event=>{await runOnline(event.currentTarget,async()=>{if(raceVoice){await raceVoice.stop();raceVoice=null;resetRaceVoiceControls()}if(raceLobby)await raceLobby.leave();raceLobby=null;raceLobbyReady=false;clearRemoteRaceDrivers();raceRoomReadyButton.disabled=true;raceRoomStartButton.disabled=true;raceSetup.querySelector("#race-room-leave").disabled=true;raceSetup.querySelector("#race-voice-enable").disabled=true;raceRoomStatus.textContent="You left the race lobby.";raceRoomPlayers.replaceChildren()})});

const raceVoiceStatus=raceSetup.querySelector("#race-voice-status");
const raceVoicePeers=raceSetup.querySelector("#race-voice-peers");
let raceVoice=null,raceSpeakerMuted=false;
function resetRaceVoiceControls(){
 raceVoiceDockStatus.textContent="VOICE OFF";
 ["race-voice-mute","race-voice-speaker","race-voice-stop"].forEach(id=>raceSetup.querySelector("#"+id).disabled=true);
 raceSetup.querySelector("#race-voice-enable").disabled=!raceLobby;
 raceSetup.querySelector("#race-voice-enable").textContent="ENABLE MIC";
 raceSetup.querySelector("#race-voice-mute").textContent="MIC MUTE";
 raceSetup.querySelector("#race-voice-speaker").textContent="SPEAKER ON";
 raceVoicePeers.replaceChildren();
 raceVoiceStatus.textContent="Voice chat is off.";
 syncRaceVoiceDock();
}
raceSetup.querySelector("#race-voice-enable").addEventListener("click",async event=>{await runOnline(event.currentTarget,async()=>{
 if(!raceLobby)throw new Error("Join a race lobby first.");
 if(raceVoice)return;
 raceVoiceStatus.textContent="Requesting microphone permission…";
 raceVoice=await startRoomVoice(raceLobby.channel,raceLobby.userId,raceLobby.displayName,
  message=>{raceVoiceStatus.textContent=message},
  (peerId,speaking,left=false,state="connected")=>{
   let row=raceVoicePeers.querySelector('[data-race-voice-peer="'+CSS.escape(peerId)+'"]');
   if(left){row?.remove();return}
   if(!row){row=document.createElement("p");row.dataset.raceVoicePeer=peerId;row.className="race-voice-peer";raceVoicePeers.appendChild(row)}
   row.classList.toggle("is-speaking",Boolean(speaking));
   row.classList.toggle("is-connecting",state==="connecting"||state==="reconnecting");
   row.classList.toggle("is-failed",state==="failed");
   row.textContent=(speaking?"SPEAKING":state==="failed"?"CONNECTION FAILED":state==="reconnecting"?"RECONNECTING":state==="connecting"?"CONNECTING":"CONNECTED")+" • DRIVER "+peerId.slice(0,6);
  });
 raceSetup.querySelector("#race-voice-enable").disabled=true;
 raceSetup.querySelector("#race-voice-mute").disabled=false;
 raceSetup.querySelector("#race-voice-speaker").disabled=false;
 raceSetup.querySelector("#race-voice-stop").disabled=false;
 syncRaceVoiceDock();
})});
raceSetup.querySelector("#race-voice-mute").addEventListener("click",()=>{
 if(!raceVoice)return;
 const muted=raceVoice.setMuted(!raceVoice.muted);
 raceSetup.querySelector("#race-voice-mute").textContent=muted?"MIC UNMUTE":"MIC MUTE";
});
raceSetup.querySelector("#race-voice-speaker").addEventListener("click",()=>{
 raceSpeakerMuted=!raceSpeakerMuted;
 raceVoice?.setSpeakerEnabled(!raceSpeakerMuted);
 raceSetup.querySelector("#race-voice-speaker").textContent=raceSpeakerMuted?"SPEAKER OFF":"SPEAKER ON";
});
raceSetup.querySelector("#race-voice-stop").addEventListener("click",async()=>{
 if(raceVoice){await raceVoice.stop();raceVoice=null}
 resetRaceVoiceControls();
});

const raceVoiceDock=document.createElement("section");
raceVoiceDock.className="race-voice-dock";
raceVoiceDock.setAttribute("aria-label","Live race voice controls");
raceVoiceDock.innerHTML='<span id="race-voice-dock-status">VOICE OFF</span><button type="button" id="race-voice-dock-mute" disabled>MIC MUTE</button><button type="button" id="race-voice-dock-speaker" disabled>SPEAKER ON</button>';
document.querySelector("#game-stage").appendChild(raceVoiceDock);
const raceVoiceDockStatus=raceVoiceDock.querySelector("#race-voice-dock-status");
function syncRaceVoiceDock(){
 const visible=Boolean(raceActive&&raceLobby);
 raceVoiceDock.classList.toggle("visible",visible);
 raceVoiceDockStatus.textContent=raceVoice?(raceVoice.muted?"MIC MUTED":"VOICE LIVE"):"VOICE OFF";
 raceVoiceDock.querySelector("#race-voice-dock-mute").disabled=!raceVoice;
 raceVoiceDock.querySelector("#race-voice-dock-speaker").disabled=!raceVoice;
 raceVoiceDock.querySelector("#race-voice-dock-mute").textContent=raceVoice?.muted?"MIC UNMUTE":"MIC MUTE";
 raceVoiceDock.querySelector("#race-voice-dock-speaker").textContent=raceSpeakerMuted?"SPEAKER OFF":"SPEAKER ON";
}
raceVoiceDock.querySelector("#race-voice-dock-mute").addEventListener("click",()=>{
 if(!raceVoice)return;
 const muted=raceVoice.setMuted(!raceVoice.muted);
 raceSetup.querySelector("#race-voice-mute").textContent=muted?"MIC UNMUTE":"MIC MUTE";
 syncRaceVoiceDock();
});
raceVoiceDock.querySelector("#race-voice-dock-speaker").addEventListener("click",()=>{
 raceSpeakerMuted=!raceSpeakerMuted;
 raceVoice?.setSpeakerEnabled(!raceSpeakerMuted);
 raceSetup.querySelector("#race-voice-speaker").textContent=raceSpeakerMuted?"SPEAKER OFF":"SPEAKER ON";
 syncRaceVoiceDock();
});


function updateRacePreparationPreview(){
 const environment=RACE_ENVIRONMENTS.find(item=>item.id===raceSetup.querySelector("#race-environment").value)||RACE_ENVIRONMENTS[0];
 const trackSelect=raceSetup.querySelector("#race-track");
 const availableTracks=environment.trackIds.map(id=>DEFAULT_CIRCUITS.find(item=>item.id===id)).filter(Boolean);
 if(!availableTracks.some(item=>item.id===trackSelect.value))trackSelect.innerHTML=availableTracks.map(item=>`<option value="${item.id}">${item.name}</option>`).join("");
 const track=availableTracks.find(item=>item.id===trackSelect.value)||availableTracks[0]||DEFAULT_CIRCUITS[0];
 const xs=track.points.map(p=>p[0]),zs=track.points.map(p=>p[1]);
 const minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs);
 const points=track.points.map(([x,z])=>`${12+(x-minX)/(maxX-minX||1)*176},${12+(z-minZ)/(maxZ-minZ||1)*86}`).join(" ");
 const ai=5;
 const mode=raceSetup.querySelector("#race-opponent-mode").value;
 const weather=raceSetup.querySelector("#race-weather").value;
 const difficulty=raceSetup.querySelector("#race-difficulty").selectedOptions[0].textContent;
 const laps=RACE_LENGTHS.find(item=>item.id===raceSetup.querySelector("#race-length").value)?.laps||3;
 const time=raceSetup.querySelector("#race-time").value.toUpperCase();
 raceSetup.querySelector("#race-track-preview").innerHTML=`<svg viewBox="0 0 200 110" role="img" aria-label="${track.name} circuit layout"><polyline points="${points} ${points.split(" ")[0]}" fill="none" stroke="#d4b77e" stroke-width="9" stroke-linejoin="round" stroke-linecap="round" opacity=".22"/><polyline points="${points} ${points.split(" ")[0]}" fill="none" stroke="#e2e7e9" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${12+(track.points[0][0]-minX)/(maxX-minX||1)*176}" cy="${12+(track.points[0][1]-minZ)/(maxZ-minZ||1)*86}" r="4" fill="#e9c681"/></svg><div><strong>${track.name.toUpperCase()}</strong><span>${track.district.toUpperCase()} • ${laps} LAPS • 6 GRID CARS</span><span>${mode.toUpperCase()} • ${difficulty} AI • ${weather.toUpperCase()} • ${time}</span><span>REWARD PREVIEW • ${(Number(laps)*250+500).toLocaleString()} XP</span></div>`;
}
for(const id of ["#race-environment","#race-track","#race-length","#race-difficulty","#race-opponent-mode","#race-weather","#race-time"])raceSetup.querySelector(id).addEventListener("change",updateRacePreparationPreview);
raceSetup.querySelector("#race-environment").addEventListener("change",()=>{raceSetup.querySelector("#race-track").value="";updateRacePreparationPreview()});
raceSetup.querySelector("#race-opponent-mode").addEventListener("change",()=>{raceSetup.querySelector("#race-custom-opponents").hidden=raceSetup.querySelector("#race-opponent-mode").value!=="custom"});
raceSetup.querySelectorAll("[data-opponent-slot]").forEach(select=>select.addEventListener("change",updateRacePreparationPreview));
raceSetup.querySelector("#race-opponent-mode").addEventListener("change",()=>{
 raceSetup.querySelector("#race-custom-opponents").hidden=raceSetup.querySelector("#race-opponent-mode").value!=="custom";
});
raceSetup.querySelectorAll("[data-opponent-slot]").forEach(select=>select.addEventListener("change",updateRacePreparationPreview));
updateRacePreparationPreview();

const raceMenuReturn=document.createElement("button");
raceMenuReturn.id="race-menu-return";raceMenuReturn.className="secondary-action";raceMenuReturn.textContent="GAME MODES";raceMenuReturn.hidden=true;
gameOverlay.querySelector(".panel-actions").appendChild(raceMenuReturn);
raceMenuReturn.addEventListener("click",()=>{gameOverlay.classList.remove("race-setup-mode");raceSetup.hidden=true;raceMenuReturn.hidden=true;clearCircuitRace();showMainMenu();renderGameModeHub()});
const raceHud=document.createElement("section");
raceHud.className="circuit-race-hud";
raceHud.innerHTML='<div class="race-hud-top"><strong id="circuit-name">CIRCUIT</strong><span id="circuit-clock">00:00.0</span></div><div class="race-hud-countdown" id="circuit-countdown">3</div><div class="race-damage-warning" id="race-damage-warning" aria-live="assertive"></div><div class="race-hud-bottom"><span id="circuit-position">P1 / 6</span><span id="circuit-lap">LAP 1 / 3</span><span id="circuit-speed">000 KM/H</span></div><div class="race-hud-progress"><i id="circuit-progress-fill"></i></div><div class="race-hud-callout" id="circuit-callout" aria-live="polite"></div><div class="race-start-grid" id="circuit-start-grid" aria-label="Starting grid"></div><div class="race-hud-standings" id="circuit-standings"></div>';
document.querySelector("#game-stage").appendChild(raceHud);
const raceResultPanel=document.createElement("section");
raceResultPanel.className="game-overlay hidden";
raceResultPanel.innerHTML='<div class="game-panel"><div class="panel-kicker">KENNIX MOTORSPORT</div><h1>RACE RESULTS</h1><div id="circuit-results"></div><div class="panel-actions"><button id="circuit-retry" class="primary-action">RACE AGAIN</button><button id="circuit-exit">RETURN TO OPEN WORLD</button></div></div>';
document.querySelector("#game-stage").appendChild(raceResultPanel);
const sprintResultPanel=document.createElement("section");
sprintResultPanel.className="game-overlay hidden";
sprintResultPanel.innerHTML='<div class="game-panel"><div class="panel-kicker">KENNIX MOTORSPORT</div><h1>STREET SPRINT RESULTS</h1><div id="sprint-results"></div><div class="panel-actions"><button id="sprint-retry" class="primary-action">RACE AGAIN</button><button id="sprint-exit">RETURN TO GAME MODES</button></div></div>';
document.querySelector("#game-stage").appendChild(sprintResultPanel);
sprintResultPanel.querySelector("#sprint-retry").addEventListener("click",()=>{sprintResultPanel.classList.add("hidden");if(cityChallengeType==="drift")startDriftAttack();else if(cityChallengeType==="drag")startCityDrag();else if(cityChallengeType==="championship"){if(championshipRound>=3)startChampionship();else startChampionshipRound()}else if(cityChallengeType==="seasonal")startSeasonalEvent();else startStreetSprint()});
sprintResultPanel.querySelector("#sprint-exit").addEventListener("click",()=>{sprintResultPanel.classList.add("hidden");raceActive=false;raceGates.forEach(g=>g.enabled=false);showMainMenu();renderGameModeHub()});

let circuitRace=null,circuitVisuals=null,circuitScene=null,circuitSceneHidden=[],circuitRaceHudClock=0,circuitPreviousPosition=null,circuitCalloutUntil=0;
function playerResultPlaceholder(snapshot){return Boolean(snapshot?.standings?.some(car=>car.id==="player"))}
function updateRemoteRaceDriver(snapshot){
 let entity=remoteRaceDrivers.get(snapshot.userId);
 if(!entity){
  entity=new pc.Entity("Online race driver "+snapshot.userId.slice(0,6));app.root.addChild(entity);
  block("Online race car body",[0,.5,0],[1.9,.55,4],makeMat([.12,.34,.72],.55,.28),entity);
  block("Online race car cabin",[0,.91,.05],[1.35,.52,1.85],mats.glass,entity);
  entity.remoteTargetPosition=new pc.Vec3(snapshot.x,.12,snapshot.z);entity.remoteTargetYaw=toVehicleYawDegrees(snapshot.heading);
  entity.setPosition(entity.remoteTargetPosition);entity.setEulerAngles(0,entity.remoteTargetYaw,0);remoteRaceDrivers.set(snapshot.userId,entity);
 }
 entity.remoteTargetPosition.set(snapshot.x,.12,snapshot.z);entity.remoteTargetYaw=toVehicleYawDegrees(snapshot.heading);
}
function clearRemoteRaceDrivers(){for(const entity of remoteRaceDrivers.values())entity.destroy();remoteRaceDrivers.clear()}

const raceDamageWarning=raceHud.querySelector("#race-damage-warning");
let raceProcessedEvents=new Set(),raceVfxClock=0,raceSmokePuffs=[],raceFirePuffs=[],raceExplosion=null;
const raceSmokeMat=makeMat([.19,.205,.21],0,.98);
raceSmokeMat.opacity=.62;raceSmokeMat.blendType=pc.BLEND_NORMAL;raceSmokeMat.depthWrite=false;raceSmokeMat.update();
const raceFireMat=makeMat([.95,.19,.025],.05,.3);
raceFireMat.emissive=new pc.Color(1,.12,.015);raceFireMat.emissiveIntensity=2.2;raceFireMat.update();
const raceExplosionMat=makeMat([1,.32,.035],0,.24);
raceExplosionMat.emissive=new pc.Color(1,.16,.018);raceExplosionMat.emissiveIntensity=3.2;
raceExplosionMat.opacity=.82;raceExplosionMat.blendType=pc.BLEND_NORMAL;raceExplosionMat.depthWrite=false;raceExplosionMat.update();
function createRaceDamageEffects(){
 const root=new pc.Entity("Race vehicle damage effects");app.root.addChild(root);
 raceSmokePuffs=[];raceFirePuffs=[];
 for(let i=0;i<12;i++){const e=block("Engine smoke plume",[0,-100,0],[.32,.38,.32],raceSmokeMat,root,"sphere");e.enabled=false;raceSmokePuffs.push({entity:e,age:0,life:1.8,phase:i*.31});}
 for(let i=0;i<4;i++){const e=block("Engine fire",[0,-100,0],[.2,.42,.2],raceFireMat,root,"cone");e.enabled=false;raceFirePuffs.push({entity:e,age:0,life:.55,phase:i*.7});}
 const white=makeMat([1,.88,.48],0,.18);white.emissive=new pc.Color(1,.7,.24);white.emissiveIntensity=5;white.update();
 const orange=makeMat([1,.27,.025],0,.24);orange.emissive=new pc.Color(1,.1,.01);orange.emissiveIntensity=4;orange.update();
 const soot=makeMat([.13,.12,.11],0,.95);soot.opacity=.68;soot.blendType=pc.BLEND_NORMAL;soot.depthWrite=false;soot.update();
 const fireball=[white,orange,soot].map((mat)=>{const e=block("Explosion fireball layer",[0,-100,0],[1,1,1],mat,root,"sphere");e.enabled=false;return e;});
 const shockwave=block("Explosion shockwave",[0,-100,0],[1,.035,1],orange,root,"cylinder");shockwave.enabled=false;
 const metal=makeMat([.13,.15,.17],.7,.35),hot=makeMat([.8,.2,.035],.5,.3);hot.emissive=new pc.Color(.8,.08,.01);hot.emissiveIntensity=1.5;hot.update();
 const debris=Array.from({length:12},(_,i)=>{const e=block("Flying car debris",[0,-100,0],[.18+Math.random()*.22,.12+Math.random()*.25,.12+Math.random()*.2],i%3===0?hot:metal,root,i%4===0?"sphere":"box");e.enabled=false;return {entity:e,v:new pc.Vec3(),spin:new pc.Vec3(),age:0,life:2.3+Math.random()};});
 const sparkMat=makeMat([1,.58,.12],0,.2);sparkMat.emissive=new pc.Color(1,.4,.04);sparkMat.emissiveIntensity=4;sparkMat.update();
 const sparks=Array.from({length:16},()=>{const e=block("Crash sparks",[0,-100,0],[.045,.045,.045],sparkMat,root,"sphere");e.enabled=false;return {entity:e,v:new pc.Vec3(),age:0,life:.5+Math.random()*.4};});
 const wreckFlames=Array.from({length:5},(_,i)=>{const e=block("Burning wreck flame",[0,-100,0],[.2,.7,.2],raceFireMat,root,"cone");e.enabled=false;return {entity:e,phase:i*1.26};});
 const wreckSmoke=Array.from({length:7},(_,i)=>{const e=block("Burning wreck smoke",[0,-100,0],[.5,.7,.5],raceSmokeMat,root,"sphere");e.enabled=false;return {entity:e,phase:i*.83,age:i*.21};});
 raceExplosion={root,fireball,shockwave,debris,sparks,wreckFlames,wreckSmoke,age:0,active:false,wreckActive:false,x:0,y:0,z:0};
}
function triggerRaceExplosion(car){
 const fx=raceExplosion;if(!fx||fx.active)return;
 fx.active=true;fx.wreckActive=true;fx.age=0;fx.x=car.x;fx.y=car.y||0;fx.z=car.z;
 fx.fireball.forEach(e=>e.enabled=true);fx.shockwave.enabled=true;fx.shockwave.setPosition(fx.x,.08,fx.z);
 fx.debris.forEach((p,i)=>{const angle=i/fx.debris.length*Math.PI*2+(Math.random()-.5)*.35,force=5+Math.random()*8;p.age=0;p.entity.enabled=true;p.entity.setPosition(fx.x,.55+Math.random()*.65,fx.z);p.v.set(Math.sin(angle)*force,5+Math.random()*8,Math.cos(angle)*force);p.spin.set((Math.random()-.5)*720,(Math.random()-.5)*720,(Math.random()-.5)*720);});
 fx.sparks.forEach((p,i)=>{const angle=i/fx.sparks.length*Math.PI*2;p.age=0;p.entity.enabled=true;p.entity.setPosition(fx.x,.8,fx.z);p.v.set(Math.sin(angle)*(7+Math.random()*6),3+Math.random()*8,Math.cos(angle)*(7+Math.random()*6));});
 if(audioEnabled&&audioContext){playAudioCue(42,1.15,"sawtooth",.22);playAudioCue(68,.72,"triangle",.14);playAudioCue(34,1.5,"sawtooth",.1);}
 const visual=circuitVisuals?.vehicles.find(item=>item.car.isPlayer)?.visual;if(visual?.root)visual.root.enabled=false;
 raceDamageWarning.textContent="VEHICLE DESTROYED";raceDamageWarning.classList.add("critical");
}
function updateRaceDamageEffects(car,dt){
 if(!car||!raceExplosion?.root)return;
 raceVfxClock+=dt;const fx=raceExplosion,speed=Math.abs(car.speed||0),heading=car.heading||0;
 const hoodX=car.x-Math.sin(heading)*1.55,hoodZ=car.z-Math.cos(heading)*1.55;
 const damage=car.damage||0,smoking=damage>=28&&!car.destroyed,flameOn=damage>=48&&!car.destroyed,critical=damage>=65&&!car.destroyed;
 if(smoking){for(const p of raceSmokePuffs){p.age+=dt*(.72+Math.min(1.2,speed/45));if(!p.entity.enabled||p.age>p.life){p.age=0;p.entity.enabled=true;}const t=p.age/p.life,phase=p.phase+raceVfxClock*1.7,r=.18+t*.95;p.entity.setPosition(hoodX+Math.sin(phase)*r,.85+t*2.25,hoodZ+Math.cos(phase)*r);const s=.18+t*.7;p.entity.setLocalScale(s,s*1.22,s);}}else raceSmokePuffs.forEach(p=>{p.entity.enabled=false;p.age=0});
 if(flameOn){raceFirePuffs.forEach(p=>{p.age+=dt;if(!p.entity.enabled||p.age>p.life){p.age=0;p.entity.enabled=true;}const flicker=.8+Math.sin(raceVfxClock*25+p.phase)*.22;p.entity.setPosition(hoodX+Math.sin(p.phase)*.25,.66,hoodZ+Math.cos(p.phase)*.24);p.entity.setLocalScale(.16*flicker,.42*flicker,.16*flicker);p.entity.setLocalEulerAngles(0,0,Math.sin(raceVfxClock*18+p.phase)*9);});}else raceFirePuffs.forEach(p=>{p.entity.enabled=false;p.age=0});
 if(critical){raceDamageWarning.textContent="ENGINE CRITICAL • EXPLOSION IMMINENT";raceDamageWarning.classList.add("critical");}else if(smoking){raceDamageWarning.textContent="ENGINE DAMAGE • SMOKE DETECTED";raceDamageWarning.classList.remove("critical");}else if(!fx.wreckActive){raceDamageWarning.textContent="";raceDamageWarning.classList.remove("critical");}
 if(fx.active){
  fx.age+=dt;const t=Math.min(1,fx.age/1.05),core=.5+t*3.7,outer=.9+t*6.4,smoke=.65+t*5.2;
  fx.fireball[0].setPosition(fx.x,1.05+Math.sin(t*Math.PI)*.55,fx.z);fx.fireball[0].setLocalScale(core,core*1.05,core);
  fx.fireball[1].setPosition(fx.x,.9,fx.z);fx.fireball[1].setLocalScale(outer,outer*.8,outer);
  fx.fireball[2].setPosition(fx.x,1.4+t*1.3,fx.z);fx.fireball[2].setLocalScale(smoke,smoke*.78,smoke);
  fx.fireball[0].enabled=fx.age<.48;fx.fireball[1].enabled=fx.age<.72;fx.fireball[2].enabled=fx.age<1.45;
  fx.shockwave.setLocalScale(.4+t*10,.035,.4+t*10);if(fx.age>.82){fx.shockwave.enabled=false;fx.active=false;}
 }
 for(const p of fx.debris){if(!p.entity.enabled)continue;p.age+=dt;p.v.y-=16*dt;const pos=p.entity.getPosition();p.entity.setPosition(pos.x+p.v.x*dt,Math.max(.12,pos.y+p.v.y*dt),pos.z+p.v.z*dt);const rot=p.entity.getEulerAngles();p.entity.setEulerAngles(rot.x+p.spin.x*dt,rot.y+p.spin.y*dt,rot.z+p.spin.z*dt);p.v.x*=Math.pow(.985,dt*60);p.v.z*=Math.pow(.985,dt*60);if(p.entity.getPosition().y<=.13){p.v.y=Math.max(0,-p.v.y*.28);p.spin.scale(.42);}if(p.age>p.life)p.entity.enabled=false;}
 for(const p of fx.sparks){if(!p.entity.enabled)continue;p.age+=dt;p.v.y-=17*dt;const pos=p.entity.getPosition();p.entity.setPosition(pos.x+p.v.x*dt,pos.y+p.v.y*dt,pos.z+p.v.z*dt);if(p.age>p.life||pos.y<.08)p.entity.enabled=false;}
 if(fx.wreckActive){const time=raceVfxClock;fx.wreckFlames.forEach(p=>{const flicker=.78+.24*Math.sin(time*19+p.phase);p.entity.enabled=true;p.entity.setPosition(fx.x+Math.sin(p.phase)*.8,.55+flicker*.25,fx.z+Math.cos(p.phase)*1.05);p.entity.setLocalScale(.18*flicker,.65*flicker,.18*flicker);});fx.wreckSmoke.forEach(p=>{p.age+=dt*.55;if(p.age>2.1)p.age=0;const rise=p.age/2.1;p.entity.enabled=true;p.entity.setPosition(fx.x+Math.sin(time*1.1+p.phase)*.55,.9+rise*3.8,fx.z+Math.cos(time*1.2+p.phase)*.55);const s=.32+rise*.85;p.entity.setLocalScale(s,s*1.15,s);});}
}
const circuitNameLabel=raceHud.querySelector("#circuit-name");
const circuitClockLabel=raceHud.querySelector("#circuit-clock");
const circuitCountdownLabel=raceHud.querySelector("#circuit-countdown");
const circuitPositionLabel=raceHud.querySelector("#circuit-position");
const circuitLapLabel=raceHud.querySelector("#circuit-lap");
const circuitSpeedLabel=raceHud.querySelector("#circuit-speed");
const circuitStandingsLabel=raceHud.querySelector("#circuit-standings");
const circuitProgressFill=raceHud.querySelector("#circuit-progress-fill");
const circuitCalloutLabel=raceHud.querySelector("#circuit-callout");
const circuitGridLabel=raceHud.querySelector("#circuit-start-grid");
let circuitLastCountdownTick=-1,circuitStartCuePlayed=false;

const raceLoadingScreen=document.createElement("section");
raceLoadingScreen.className="race-loading-screen";
raceLoadingScreen.setAttribute("role","status");
raceLoadingScreen.setAttribute("aria-live","polite");
raceLoadingScreen.innerHTML='<div class="race-loading-card"><div class="race-loading-brand">KENNIX <span>MOTORSPORT</span></div><div class="race-loading-kicker">PREPARING YOUR RACE</div><h1 id="race-loading-track">CIRCUIT</h1><p id="race-loading-car">SELECTED VEHICLE</p><div class="race-loading-scene"><div class="race-loading-road"></div><div class="race-loading-car-shape"><i></i><b></b></div><span>GRID ASSEMBLY</span></div><div class="race-loading-facts" id="race-loading-facts"></div><div class="race-loading-progress"><i id="race-loading-fill"></i></div><div class="race-loading-status"><span id="race-loading-message">LOADING VEHICLES…</span><strong id="race-loading-percent">0%</strong></div><p class="race-loading-tip" id="race-loading-tip">TIP • Brake before entering a tight corner.</p></div>';
document.querySelector("#game-stage").appendChild(raceLoadingScreen);
const raceLoadingFill=raceLoadingScreen.querySelector("#race-loading-fill");
const raceLoadingPercent=raceLoadingScreen.querySelector("#race-loading-percent");
const raceLoadingMessage=raceLoadingScreen.querySelector("#race-loading-message");
const raceLoadingTip=raceLoadingScreen.querySelector("#race-loading-tip");
let raceLoadingTimer=null,raceLoadingTipsTimer=null;
const raceLoadingTips=[
 "TIP • Brake before entering a tight corner.",
 "TIP • Smooth steering helps preserve tyre grip.",
 "TIP • Use the racing line to carry speed through bends.",
 "TIP • Upgrade tyres and suspension to improve control.",
 "TIP • Wet roads reduce available grip. Brake earlier."
];
function showRaceLoading(track,weather,time,laps,aiCount,difficulty){
 const facts=raceLoadingScreen.querySelector("#race-loading-facts");
 raceLoadingScreen.querySelector("#race-loading-track").textContent=track.name.toUpperCase();
 raceLoadingScreen.querySelector("#race-loading-car").textContent=selectedVehicle.name+" • "+selectedVehicle.className;
 facts.innerHTML='<span>'+laps+' LAPS</span><span>'+(aiCount+1)+' GRID CARS</span><span>'+difficulty.toUpperCase()+' AI</span><span>'+(weather==="wet"?"WET":"DRY")+' • '+time.toUpperCase()+'</span>';
 raceLoadingFill.style.width="0%";raceLoadingPercent.textContent="0%";
 raceLoadingMessage.textContent="LOADING VEHICLES…";
 raceLoadingTip.textContent=raceLoadingTips[Math.floor(Math.random()*raceLoadingTips.length)];
 raceLoadingScreen.classList.add("visible");
 clearInterval(raceLoadingTipsTimer);
 let tipIndex=0;
 raceLoadingTipsTimer=setInterval(()=>{tipIndex=(tipIndex+1)%raceLoadingTips.length;raceLoadingTip.textContent=raceLoadingTips[tipIndex]},2600);
}
function updateRaceLoadingProgress(done,total,error){
 const percent=Math.min(95,Math.round(done/Math.max(1,total)*95));
 raceLoadingFill.style.width=percent+"%";raceLoadingPercent.textContent=percent+"%";
 raceLoadingMessage.textContent=error?"REPLACING UNAVAILABLE VEHICLE…":"LOADING GRID VEHICLES "+done+"/"+total;
}
function finishRaceLoading(){
 if(!raceLoadingScreen.classList.contains("visible"))return;
 raceLoadingFill.style.width="100%";raceLoadingPercent.textContent="100%";
 raceLoadingMessage.textContent="GRID READY • GET SET";
 raceLoadingScreen.classList.add("ready");
 clearInterval(raceLoadingTipsTimer);
 const waitForSharedStart=onlineRaceStartAt?Math.max(0,onlineRaceStartAt-Date.now()-3000-520):0;
 setTimeout(()=>{
  raceLoadingScreen.classList.remove("visible","ready");
  raceActive=true;gamePaused=false;
  circuitCountdownLabel.textContent="3";
 },520+waitForSharedStart);
}

function clearCircuitRace(){
 clearTimeout(raceLoadingTimer);clearInterval(raceLoadingTipsTimer);raceLoadingScreen?.classList.remove("visible","ready");
 if(circuitScene)destroyCircuitScene(circuitScene);
 if(circuitVisuals?.parent&&!circuitVisuals.parent._destroyed)circuitVisuals.parent.destroy();
 circuitScene=null;circuitVisuals=null;circuitRace=null;
 for(const entity of circuitSceneHidden)if(entity&&!entity._destroyed)entity.enabled=true;
 circuitSceneHidden=[];
 raceHud.classList.remove("visible");
 raceResultPanel.classList.add("hidden");
 raceDamageWarning.textContent="";raceDamageWarning.classList.remove("critical");
 raceProcessedEvents.clear();
 if(raceExplosion?.root&&!raceExplosion.root._destroyed)raceExplosion.root.destroy();
 raceExplosion=null;raceSmokePuffs=[];raceFirePuffs=[];
 raceActive=false;
}
function startCircuitRace(mode=selectedCircuitMode){
 // Start circuit races in an external chase view so a saved cockpit/bonnet
 // camera cannot clip the roof and obscure the car on the starting grid.
 cameraMode="chase";persistCameraMode();syncCameraButton();
 selectedCircuitMode=mode;activeCityMode=mode;
 const environment=RACE_ENVIRONMENTS.find(item=>item.id===raceSetup.querySelector("#race-environment").value)||RACE_ENVIRONMENTS[0];
 const definition=DEFAULT_CIRCUITS.find(item=>item.id===raceSetup.querySelector("#race-track").value&&environment.trackIds.includes(item.id))||DEFAULT_CIRCUITS.find(item=>item.id===environment.trackIds[0])||DEFAULT_CIRCUITS[0];
 // Half-density track sampling on mobile reduces scene objects and GPU work.
  // Higher mobile sampling smooths road edges and guardrails without a heavy physics cost.
 const track=buildCircuit(definition,mobileDevice?8:12);
 const laps=RACE_LENGTHS.find(item=>item.id===raceSetup.querySelector("#race-length").value)?.laps||3;
 const aiCount=mode==="time-trial"?0:5;
 const opponentMode=raceSetup.querySelector("#race-opponent-mode").value;
 const selectedOpponentIds=[...raceSetup.querySelectorAll("[data-opponent-slot]")].map(select=>select.value);
 const opponents=aiCount===5?selectRaceOpponents(opponentMode,selectedOpponentIds):[];
 const aiDifficulty=Number(raceSetup.querySelector("#race-difficulty").value);
 const weather=raceSetup.querySelector("#race-weather").value;
 const raceTime=raceSetup.querySelector("#race-time").value;
 worldTime=raceTime==="night"?0:raceTime==="evening"?.74:raceTime==="morning"?.29:.5;updateWorldLighting(0);
 profileRecordedCircuit=false;
 clearCircuitRace();
 circuitSceneHidden=[...app.root.children].filter(entity=>entity!==camera);
 circuitSceneHidden.forEach(entity=>entity.enabled=false);
 circuitScene=createCircuitVisuals(pc,app,track,{weather,timeOfDay:raceTime});
 const tunedCircuitStats=getVehiclePerformance(selectedVehicle);
 const playerPerformance={maxSpeed:tunedCircuitStats.maxSpeed/selectedVehicle.maxSpeed,acceleration:tunedCircuitStats.acceleration/selectedVehicle.acceleration,braking:tunedCircuitStats.braking/selectedVehicle.braking,handling:tunedCircuitStats.handling/selectedVehicle.handling,grip:tunedCircuitStats.grip/selectedVehicle.grip};
 circuitRace=createRace({track,laps,playerName:"YOU",aiCount,opponents,playerPerformance,aiDifficulty,weatherGrip:RACE_WEATHER.find(item=>item.id===weather)?.grip??1});
 showRaceLoading(track,weather,raceTime,laps,aiCount, raceSetup.querySelector("#race-difficulty").selectedOptions[0].textContent);
 const playerGridCar=circuitRace.cars.find(item=>item.isPlayer);
 if(playerGridCar){
  const heading=playerGridCar.heading;
  camera.setPosition(playerGridCar.x-Math.sin(heading)*9,5.2,playerGridCar.z-Math.cos(heading)*9);
  camera.lookAt(playerGridCar.x+Math.sin(heading)*4,1.1,playerGridCar.z+Math.cos(heading)*4);
 }
 let loadedGridAssets=0,gridReady=false;
 const onGridAsset=(done,total,error)=>{
  loadedGridAssets=done;updateRaceLoadingProgress(done,total,error);
  if(done>=total&&!gridReady){gridReady=true;clearTimeout(raceLoadingTimer);finishRaceLoading();}
 };
 circuitVisuals=createCircuitVehicles(pc,app,track,circuitRace,selectedVehicle.modelKind,onGridAsset);
 raceLoadingTimer=setTimeout(()=>{
  if(!gridReady){gridReady=true;raceLoadingMessage.textContent="FINALISING GRID…";finishRaceLoading();}
 },18000);
 createRaceDamageEffects();raceProcessedEvents.clear();
 raceDamageWarning.textContent="";raceDamageWarning.classList.remove("critical");
 circuitNameLabel.textContent=track.name.toUpperCase();
 circuitRaceHudClock=0;circuitLastCountdownTick=-1;circuitStartCuePlayed=false;
 raceHud.classList.add("visible");
 raceResultPanel.classList.add("hidden");
 raceActive=false;
 hideGarage();
}
function renderCircuitRaceHud(){
 if(!circuitRace)return;
 const snapshot=getRaceSnapshot(circuitRace);
 const player=snapshot.standings.find(car=>car.id==="player");
 const playerCar=circuitRace.cars.find(car=>car.isPlayer);
 const elapsed=snapshot.elapsed;
 const minutes=Math.floor(elapsed/60),seconds=(elapsed%60).toFixed(1).padStart(4,"0");
 circuitClockLabel.textContent=String(minutes).padStart(2,"0")+":"+seconds;
 circuitCountdownLabel.textContent=snapshot.phase==="grid"?String(snapshot.countdown):snapshot.phase==="racing"?(snapshot.elapsed<.9?"GO!":""):"FINISH";
 circuitPositionLabel.textContent=selectedCircuitMode==="time-trial"?"SOLO TIME TRIAL":"P"+(player?.position||6)+" / 6";
 circuitLapLabel.textContent="LAP "+Math.min(snapshot.lapLimit,(player?.lap||1))+" / "+snapshot.lapLimit;
 circuitSpeedLabel.textContent=(player?.speedKph||0)+" KM/H";
 const totalRaceDistance=circuitRace.track.length*circuitRace.laps;
 const progress=totalRaceDistance>0?Math.min(100,((playerCar?.distanceTravelled||0)/totalRaceDistance)*100):0;
 circuitProgressFill.style.width=progress.toFixed(1)+"%";
 if(player&&circuitPreviousPosition!==null&&player.position!==circuitPreviousPosition){
  circuitCalloutLabel.textContent=player.position<circuitPreviousPosition?"OVERTAKEN • NOW P"+player.position:"DROPPED TO P"+player.position;
  circuitCalloutUntil=performance.now()+1700;
 }
 if(player)circuitPreviousPosition=player.position;
 if(performance.now()>circuitCalloutUntil)circuitCalloutLabel.textContent="";
 circuitStandingsLabel.innerHTML=snapshot.standings.map(car=>'<span class="'+(car.id==="player"?"is-player":"")+'">'+car.position+". "+car.name+'</span>').join("");
 const gridOrder=[...circuitRace.cars].sort((a,b)=>a.gridSlot-b.gridSlot);
 circuitGridLabel.innerHTML=gridOrder.map(car=>'<span class="'+(car.isPlayer?'is-player':'')+'"><b> P'+car.gridSlot+'</b> '+car.name+'</span>').join('');
 circuitGridLabel.classList.toggle("grid-active",snapshot.phase==="grid");
 if(snapshot.phase==="grid"){
  const tick=Math.max(1,Math.ceil(snapshot.countdown));
  if(tick!==circuitLastCountdownTick){
   circuitLastCountdownTick=tick;
   if(audioEnabled&&audioContext)playAudioCue(tick===1?760:520,.22,"square",.1);
  }
 }else if(snapshot.phase==="racing"&&!circuitStartCuePlayed){
  circuitStartCuePlayed=true;
  if(audioEnabled&&audioContext)playAudioCue(980,.28,"triangle",.22);
 }
 if(snapshot.phase==="finished"||snapshot.phase==="destroyed"){
  raceActive=false;
  if(raceLobby&&!raceFinishBroadcast&&playerResultPlaceholder(snapshot)){raceFinishBroadcast=true;raceLobby.finish(snapshot.elapsed||0,snapshot.standings.find(car=>car.id==="player")?.position||1).catch(error=>{raceRoomStatus.textContent=error.message})}
  const destroyed=snapshot.phase==="destroyed";
  const resultRows=snapshot.results.map(result=>'<p class="'+(result.carId==="player"?"is-player-result":"")+'"><strong>'+result.position+'. '+result.name+'</strong><span>'+(result.finishTime?result.finishTime.toFixed(2)+"s":(result.carId==="player"&&destroyed?"DNF":"—"))+'</span></p>').join("");
  const profileReward=recordCircuitProfileResult(snapshot,destroyed,selectedCircuitMode);
  const playerResult=snapshot.results.find(result=>result.carId==="player");
  raceResultPanel.querySelector("h1").textContent=destroyed?"VEHICLE DESTROYED":selectedCircuitMode==="time-trial"?"TIME TRIAL RESULTS":"CIRCUIT RESULTS";
  raceResultPanel.querySelector("#circuit-results").innerHTML=(destroyed?'<div class="race-result-summary race-destroyed-summary">YOUR CAR WAS DESTROYED • RACE OVER</div>':'<div class="race-result-summary">YOU FINISHED '+(playerResult?"P"+playerResult.position:"—")+'</div>')+ '<div class="race-result-summary">+'+profileReward.reward+' XP • PROFILE UPDATED</div>'+resultRows;
  raceResultPanel.classList.remove("hidden");
  circuitCountdownLabel.textContent="FINISHED";
 }
}
garageList.addEventListener("click",e=>{const b=e.target.closest("[data-vehicle]");if(!b||b.disabled)return;selectedVehicle=vehicleCatalog.find(v=>v.id===b.dataset.vehicle)||vehicleCatalog[0];
 const look=garageLooks[selectedVehicle.id]||{};
 selectedPaint=Array.isArray(look.paint)?look.paint:selectedVehicle.paint;
 selectedRim=garageRims.some(item=>item.id===look.rim)?look.rim:"silver";
 selectedInterior=interiorFinishes.some(item=>item.id===look.interior)?look.interior:"black";
 setPlayerPaint(selectedPaint);setRimFinish(selectedRim);setInteriorFinish(selectedInterior);refreshGarage();queueCloudProgressSave()});
gameOverlay.querySelector(".paint-list").addEventListener("click",e=>{const b=e.target.closest("[data-paint]");if(!b)return;setPlayerPaint(garagePaints[Number(b.dataset.paint)].rgb);gameOverlay.querySelectorAll(".paint-swatch").forEach(x=>x.classList.toggle("selected",x===b))});
gameOverlay.querySelector(".rim-list").addEventListener("click",e=>{const b=e.target.closest("[data-rim]");if(!b)return;setRimFinish(b.dataset.rim);gameOverlay.querySelectorAll(".rim-option").forEach(x=>x.classList.toggle("selected",x===b))});
gameOverlay.addEventListener("click",event=>{
 const upgrade=event.target.closest("[data-upgrade]");
 if(upgrade){if(!purchaseVehicleUpgrade(upgrade.dataset.upgrade))panelNote.textContent="Not enough Garage Credits or upgrade already at maximum.";return}
 const interior=event.target.closest("[data-interior]");
 if(interior){setInteriorFinish(interior.dataset.interior);gameOverlay.querySelectorAll("[data-interior]").forEach(button=>button.classList.toggle("selected",button===interior))}
 const option=event.target.closest("[data-custom]");
 if(option){const kind=option.dataset.custom,value=option.dataset.value;if(!garageCustomOptions[kind]?.some(item=>item.id===value))return;garageCustoms[selectedVehicle.id][kind]=value;saveGarageCustoms();gameOverlay.querySelectorAll("[data-custom]").forEach(button=>button.classList.toggle("selected",button.dataset.custom===kind&&button.dataset.value===value))}
 if(event.target.closest("#garage-sound-preview")){try{previewSelectedEngine()}catch(error){panelNote.textContent="Engine preview unavailable: "+error.message}}
});
const orientationPrompt=document.createElement("div");
orientationPrompt.className="orientation-prompt";
orientationPrompt.innerHTML='<div class="orientation-card"><span class="orientation-icon">↻</span><strong>TURN YOUR PHONE SIDEWAYS</strong><small>KENNIX: INFINITE CITY is designed for landscape play.</small></div>';
document.body.appendChild(orientationPrompt);
function updateOrientationPrompt(){orientationPrompt.classList.toggle("visible",window.matchMedia("(orientation: portrait)").matches&&window.innerWidth<900)}
window.addEventListener("resize",updateOrientationPrompt);
window.addEventListener("orientationchange",updateOrientationPrompt);
window.visualViewport?.addEventListener("resize",updateOrientationPrompt,{passive:true});
updateOrientationPrompt();
async function requestLandscapeMode(){
 try{if(!document.fullscreenElement&&document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen()}catch(error){console.info("Fullscreen request was not available:",error)}
 try{if(screen.orientation&&screen.orientation.lock)await screen.orientation.lock("landscape")}catch(error){console.info("Landscape lock was not permitted by this browser:",error)}
 resizeGameCanvas();
 setTimeout(resizeGameCanvas,220);
 setTimeout(resizeGameCanvas,700);
 updateOrientationPrompt();
}
gameOverlay.querySelector("#start-drive").addEventListener("click",async()=>{await requestLandscapeMode();raceActive=false;raceGates.forEach(g=>g.enabled=false);hideGarage();resizeGameCanvas()});
gameOverlay.querySelector("#start-race").addEventListener("click",()=>{
 // Do not hold race startup behind Android fullscreen/orientation promises.
 // Those browser requests can be delayed or denied inside mobile webviews.
 requestLandscapeMode();
 try{
  startCircuitRace();
  resizeGameCanvas();
 }catch(error){
  console.error("KENNIX circuit race could not start:",error);
  showRuntimeNotice("RACE COULD NOT START",error?.message||"Please return to the race setup and try again.");
  raceActive=false;
  raceHud.classList.remove("visible");
  raceLoadingScreen.classList.remove("visible","ready");
 }
});
raceResultPanel.querySelector("#circuit-retry").addEventListener("click",startCircuitRace);
raceResultPanel.querySelector("#circuit-exit").addEventListener("click",()=>{clearCircuitRace();hideGarage();raceActive=false;gamePaused=false;renderGameModeHub()});
gameOverlay.querySelector("#repair-car").addEventListener("click",()=>{damage=0;try{localStorage.setItem("kxic-damage","0")}catch{}speed=0;lateralSpeed=0;refreshVehicleDamage();refreshGarage();queueCloudProgressSave()});

const fuelLabel=document.createElement("div");fuelLabel.className="fuel-status";fuelLabel.textContent="FUEL 100%";document.querySelector("#game-stage").appendChild(fuelLabel);
const nitroLabel=document.createElement("div");nitroLabel.className="nitro-status";nitroLabel.innerHTML='<span>NITRO</span><div class="nitro-track"><i></i></div>';document.querySelector("#game-stage").appendChild(nitroLabel);
const nitroFill=nitroLabel.querySelector("i");
let nitro=100,nitroActive=false;
const refuelButton=document.createElement("button");refuelButton.className="refuel-button";refuelButton.textContent="REFUEL";refuelButton.hidden=true;document.querySelector("#game-stage").appendChild(refuelButton);
let fuel=100;try{fuel=Math.max(0,Math.min(100,Number(localStorage.getItem("kxic-fuel")??100)))}catch{}
let lastFuelSaved=Math.floor(fuel);
refuelButton.addEventListener("click",()=>{if(fuel<99.5){fuel=100;lastFuelSaved=100;try{localStorage.setItem("kxic-fuel","100")}catch{}fuelLabel.textContent="FUEL 100%";refuelButton.textContent="TANK FULL"}});
const utilityBar=document.createElement("div");utilityBar.className="utility-bar";utilityBar.innerHTML='<button id="garage-open">GARAGE</button><button id="camera-toggle">VIEW: FOLLOW</button><button id="audio-toggle">SOUND: OFF</button><button id="horn-button">HORN</button><button id="pause-toggle">PAUSE</button>';document.querySelector("#game-stage").appendChild(utilityBar);
utilityBar.querySelector("#garage-open").addEventListener("click",()=>showGarage("CITY GARAGE","Select a vehicle, choose paint and repair damage."));
utilityBar.querySelector("#pause-toggle").addEventListener("click",()=>gamePaused?hideGarage():showGarage("PAUSED","Take a break or return to the garage."));
function persistCameraMode(){try{localStorage.setItem("kxic-camera",cameraMode)}catch{}}
function syncCameraButton(){const button=utilityBar.querySelector("#camera-toggle");button.textContent="VIEW: "+cameraModeLabel(cameraMode);button.setAttribute("aria-label","Camera view: "+cameraModeLabel(cameraMode)+". Tap to change view.");button.title="Switch camera view (C)"}
function cycleCameraMode(){cameraMode=nextCameraMode(cameraMode);persistCameraMode();syncCameraButton()}
utilityBar.querySelector("#camera-toggle").addEventListener("click",cycleCameraMode);
syncCameraButton();

// Live open-world minimap with tap-to-set waypoint navigation.
const mapLandmarks = [
  { id: "centre", name: "NOVA CENTRE", x: 0, z: 0 },
  { id: "market", name: "MARKET QUARTER", x: 90, z: -125 },
  { id: "waterfront", name: "WATERFRONT", x: 55, z: -225 },
  { id: "industrial", name: "INDUSTRIAL EDGE", x: -135, z: 215 },
  { id: "countryside", name: "COUNTRYSIDE", x: 0, z: -650 },
  { id: "lakeside", name: "LAKESIDE DISTRICT", x: 650, z: 0 }
];
let navigationTarget = null;
const miniMapPanel = document.createElement("section");
miniMapPanel.className = "minimap-panel";
miniMapPanel.innerHTML = `
  <div class="minimap-heading"><strong>NOVA CITY</strong><button id="map-clear" type="button" aria-label="Clear waypoint">×</button></div>
  <canvas id="city-minimap" width="240" height="240" aria-label="Interactive city minimap. Tap to set a waypoint."></canvas>
  <div class="minimap-readout"><span id="map-position">NOVA CITY • FREE DRIVE</span><span id="map-distance">TAP MAP TO NAVIGATE</span></div>
  <select id="map-destination" aria-label="Choose a city destination">
    <option value="">QUICK DESTINATIONS</option>
    <option value="centre">NOVA CENTRE</option>
    <option value="market">MARKET QUARTER</option>
    <option value="waterfront">WATERFRONT</option>
    <option value="industrial">INDUSTRIAL EDGE</option>
    <option value="countryside">COUNTRYSIDE</option>
    <option value="lakeside">LAKESIDE DISTRICT</option>
  </select>`;
document.querySelector("#game-stage").appendChild(miniMapPanel);
const cityDiscoveryLabel=document.createElement("div");
cityDiscoveryLabel.className="city-discovery-status";
cityDiscoveryLabel.setAttribute("aria-live","polite");
cityDiscoveryLabel.textContent="CITY EXPLORER • 0 / 4 DISCOVERED";
miniMapPanel.appendChild(cityDiscoveryLabel);
const cityDiscoveryStyle=document.createElement("style");
cityDiscoveryStyle.textContent=".city-discovery-status{margin-top:7px;padding:7px 9px;border:1px solid rgba(215,179,111,.25);border-radius:7px;background:rgba(8,17,25,.78);color:#d7b36f;font:600 9px/1.35 system-ui,sans-serif;letter-spacing:.09em;text-align:center}";
document.head.appendChild(cityDiscoveryStyle);
const discoveredCityLandmarks=new Set();
let discoveryMessageTimer=0;
const mapSizeToggle=document.createElement("button");
mapSizeToggle.type="button";mapSizeToggle.className="map-size-toggle";
mapSizeToggle.textContent="MAP +";mapSizeToggle.setAttribute("aria-expanded","false");
miniMapPanel.querySelector(".minimap-heading").appendChild(mapSizeToggle);
mapSizeToggle.addEventListener("click",()=>{
  const expanded=miniMapPanel.classList.toggle("map-expanded");
  mapSizeToggle.textContent=expanded?"MAP −":"MAP +";
  mapSizeToggle.setAttribute("aria-expanded",String(expanded));
});
const miniMapCanvas = miniMapPanel.querySelector("#city-minimap");
const miniMapContext = miniMapCanvas.getContext("2d");
const mapPositionLabel = miniMapPanel.querySelector("#map-position");
const mapDistanceLabel = miniMapPanel.querySelector("#map-distance");
const mapScale = 0.72;
const mapRoadXs = [-120, -60, 0, 60, 120, 650];
const mapRoadZs = [-650, -210, -140, -43, 0, 39, 140, 210];
const nearestRoad = (values, value) => values.reduce((best, item) => Math.abs(item-value)<Math.abs(best-value)?item:best, values[0]);
function setNavigationTarget(target) {
  navigationTarget = target ? { x: clamp(target.x, -1000, 1000), z: clamp(target.z, -1000, 1000), name: target.name || "CUSTOM WAYPOINT" } : null;
  mapDistanceLabel.textContent = navigationTarget ? navigationTarget.name + " • ROUTE SET" : "TAP MAP TO NAVIGATE";
}
miniMapCanvas.addEventListener("pointerdown", event => {
  const rect = miniMapCanvas.getBoundingClientRect();
  const localX = (event.clientX - rect.left) / rect.width * miniMapCanvas.width;
  const localY = (event.clientY - rect.top) / rect.height * miniMapCanvas.height;
  const playerPosition = car.getPosition();
  setNavigationTarget({
    x: playerPosition.x + (localX - miniMapCanvas.width/2) / mapScale,
    z: playerPosition.z + (localY - miniMapCanvas.height/2) / mapScale,
    name: "CUSTOM WAYPOINT"
  });
  miniMapPanel.querySelector("#map-destination").value = "";
});
miniMapPanel.querySelector("#map-clear").addEventListener("click", () => {
  setNavigationTarget(null);
  miniMapPanel.querySelector("#map-destination").value = "";
});
miniMapPanel.querySelector("#map-destination").addEventListener("change", event => {
  const place = mapLandmarks.find(item => item.id === event.target.value);
  if (place) setNavigationTarget(place);
});
function drawMiniMap() {
  const ctx = miniMapContext, width = miniMapCanvas.width, height = miniMapCanvas.height;
  const playerPosition = car.getPosition();
  const cx = width/2, cy = height/2, radius = width/2-5;
  ctx.clearRect(0,0,width,height);
  ctx.save();
  ctx.beginPath();ctx.arc(cx,cy,radius,0,Math.PI*2);ctx.clip();
  ctx.fillStyle = "#101b24";ctx.fillRect(0,0,width,height);
  const point = (x,z) => [cx+(x-playerPosition.x)*mapScale, cy+(z-playerPosition.z)*mapScale];

  // Waterfront water, city blocks and the connected road grid.
  const water = point(70,-252);
  ctx.fillStyle = "#164b60";
  ctx.fillRect(water[0]-95*mapScale,water[1]-19*mapScale,190*mapScale,38*mapScale);
  ctx.strokeStyle = "#71818a";ctx.lineCap = "round";
  for(const x of mapRoadXs){
    const a=point(x,-270),b=point(x,270);
    ctx.lineWidth=15*mapScale;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
    ctx.strokeStyle="#394954";ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
    ctx.strokeStyle="#71818a";
  }
  for(const z of mapRoadZs){
    const a=point(-170,z),b=point(170,z);
    ctx.lineWidth=15*mapScale;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
    ctx.strokeStyle="#394954";ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
    ctx.strokeStyle="#71818a";
  }

  // The arterial continues beyond downtown into the streamed countryside and lakeside districts.
  const drawRoad=(x1,z1,x2,z2,width=13)=>{const a=point(x1,z1),b=point(x2,z2);ctx.strokeStyle="#71818a";ctx.lineWidth=width*mapScale;ctx.lineCap="round";ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();ctx.strokeStyle="#394954";ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();};
  drawRoad(0,-270,0,-1030);
  drawRoad(150,0,650,0);
  drawRoad(650,-380,650,380);
  const lakePoint=point(895,0);ctx.fillStyle="#164b60";ctx.fillRect(lakePoint[0]-125*mapScale,lakePoint[1]-380*mapScale,250*mapScale,760*mapScale);

  // Named landmarks are visible when they are inside the current map window.
  for(const place of mapLandmarks){
    const q=point(place.x,place.z);
    if(Math.hypot(q[0]-cx,q[1]-cy)<radius-8){
      ctx.fillStyle="#d7b36f";ctx.beginPath();ctx.arc(q[0],q[1],3.6,0,Math.PI*2);ctx.fill();
    }
  }

  if(navigationTarget){
    const startX=nearestRoad(mapRoadXs,playerPosition.x);
    const startZ=nearestRoad(mapRoadZs,playerPosition.z);
    const targetX=nearestRoad(mapRoadXs,navigationTarget.x);
    const targetZ=nearestRoad(mapRoadZs,navigationTarget.z);
    const route=[
      [playerPosition.x,playerPosition.z],
      [startX,playerPosition.z],
      [startX,startZ],
      [targetX,startZ],
      [targetX,targetZ],
      [navigationTarget.x,targetZ],
      [navigationTarget.x,navigationTarget.z]
    ];
    ctx.strokeStyle="#f3c66f";ctx.lineWidth=3;ctx.setLineDash([5,4]);
    ctx.beginPath();
    route.forEach((pos,index)=>{const q=point(pos[0],pos[1]);if(index===0)ctx.moveTo(q[0],q[1]);else ctx.lineTo(q[0],q[1]);});
    ctx.stroke();ctx.setLineDash([]);
    const targetPoint=point(navigationTarget.x,navigationTarget.z);
    ctx.fillStyle="#ffd27b";ctx.beginPath();ctx.arc(targetPoint[0],targetPoint[1],5.5,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle="#fff1cf";ctx.lineWidth=1.5;ctx.stroke();
    const routeDistance=route.slice(1).reduce((total,pos,index)=>total+Math.hypot(pos[0]-route[index][0],pos[1]-route[index][1]),0);
    mapDistanceLabel.textContent=navigationTarget.name+" • "+(routeDistance<1000?Math.round(routeDistance)+" M":(routeDistance/1000).toFixed(1)+" KM");
  }else{
    mapDistanceLabel.textContent="TAP MAP TO NAVIGATE";
  }

  // The player arrow points toward the top of the map when facing north.
  ctx.translate(cx,cy);ctx.rotate(heading*Math.PI/180);
  ctx.fillStyle="#63d5ff";ctx.strokeStyle="#07121a";ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(0,-10);ctx.lineTo(7,8);ctx.lineTo(0,5);ctx.lineTo(-7,8);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.restore();
  ctx.strokeStyle="rgba(225,195,137,.8)";ctx.lineWidth=2;
  ctx.beginPath();ctx.arc(cx,cy,radius,0,Math.PI*2);ctx.stroke();
  mapPositionLabel.textContent="NOVA CITY • "+Math.round(playerPosition.x)+", "+Math.round(playerPosition.z);
}
let miniMapElapsed = 0;
const miniMapRefreshInterval = mobileDevice ? 0.18 : 0.12;


let audioContext=null,masterGain=null,engineOscillator=null,engineGain=null,engineFilter=null,engineHarmonic=null,engineHarmonicGain=null,tireSquealOsc=null,tireSquealGain=null,hornOscillator=null,hornGain=null,nitroOscillator=null,nitroGain=null,audioEnabled=false;
let audioPreferenceEnabled=(()=>{try{return localStorage.getItem("kxic-audio-enabled")!=="false"}catch{return true}})();
let cityAmbienceOsc=null,cityAmbienceGain=null,menuMusicA=null,menuMusicB=null,menuMusicGain=null;
let gameMasterVolume=(()=>{
 try{
  const current=localStorage.getItem("kxic-master-volume-v2");
  if(current!==null){const value=Number(current);return Number.isFinite(value)?Math.max(0,Math.min(1,value)):.8}
  const legacy=localStorage.getItem("kxic-master-volume");
  // Older builds converted a missing preference (null) into 0, silencing all audio.
  const migrated=(legacy===null||legacy==="0")?0.8:Number(legacy);
  const value=Number.isFinite(migrated)?Math.max(0,Math.min(1,migrated)):.8;
  localStorage.setItem("kxic-master-volume-v2",String(value));
  localStorage.setItem("kxic-master-volume",String(value));
  return value;
 }catch{return .8}
})();
function setGameMasterVolume(value){
 gameMasterVolume=Math.max(0,Math.min(1,Number(value)||0));
 try{localStorage.setItem("kxic-master-volume-v2",String(gameMasterVolume));localStorage.setItem("kxic-master-volume",String(gameMasterVolume))}catch{}
 if(masterGain&&audioContext)masterGain.gain.setTargetAtTime(1.8*gameMasterVolume,audioContext.currentTime,.035);
}

let musicTimer=null,musicStep=0,musicBar=0;
let impactNoiseBuffer=null;
function playImpactSound(intensity=1){
 if(!audioContext||!audioEnabled)return;
 const duration=.19,frames=Math.floor(audioContext.sampleRate*duration);
 if(!impactNoiseBuffer){
  impactNoiseBuffer=audioContext.createBuffer(1,frames,audioContext.sampleRate);
  const data=impactNoiseBuffer.getChannelData(0);
  for(let i=0;i<frames;i++)data[i]=(Math.random()*2-1)*(1-i/frames);
 }
 const source=audioContext.createBufferSource(),filter=audioContext.createBiquadFilter(),gain=audioContext.createGain();
 source.buffer=impactNoiseBuffer;filter.type="lowpass";filter.frequency.value=360+clamp(intensity,0,1)*1450;
 gain.gain.setValueAtTime(.0001,audioContext.currentTime);
 gain.gain.exponentialRampToValueAtTime(.045+clamp(intensity,0,1)*.13,audioContext.currentTime+.008);
 gain.gain.exponentialRampToValueAtTime(.0001,audioContext.currentTime+duration);
 source.connect(filter);filter.connect(gain);gain.connect(masterGain||audioContext.destination);
 source.start();source.stop(audioContext.currentTime+duration+.02);
}
let simulatedGear=1,gearShiftFlash=0;
function playMusicVoice(frequency,duration=.42,wave="triangle",volume=.018,attack=.035){
  if(!audioContext||!audioEnabled||!masterGain)return;
  const now=audioContext.currentTime,osc=audioContext.createOscillator(),gain=audioContext.createGain(),filter=audioContext.createBiquadFilter();
  osc.type=wave;osc.frequency.setValueAtTime(frequency,now);
  filter.type="lowpass";filter.frequency.value=wave==="sawtooth"?1250:2400;
  gain.gain.setValueAtTime(.0001,now);gain.gain.linearRampToValueAtTime(volume,now+attack);
  gain.gain.exponentialRampToValueAtTime(.0001,now+duration);
  osc.connect(filter);filter.connect(gain);gain.connect(masterGain);
  osc.start(now);osc.stop(now+duration+.025);
}
function startCinematicMusic(){
  if(!audioContext||!audioEnabled||musicTimer)return;
  // Original synthesised KENNIX score: cinematic minor-key chords and a pulse.
  const scale=[110,130.81,146.83,164.81,196,220,261.63,293.66];
  const progression=[[110,130.81,164.81],[87.31,110,130.81],[98,123.47,146.83],[73.42,110,146.83]];
  const melody=[0,3,5,3,6,5,3,2,0,2,3,5,6,5,3,2];
  musicStep=0;musicBar=0;
  const tick=()=>{
    if(!audioEnabled||!audioContext)return;
    const chord=progression[musicBar%progression.length];
    if(musicStep%8===0){
      playMusicVoice(chord[0]/2,.9,"sine",.045,.06);
      playMusicVoice(chord[1],1.35,"triangle",.012,.18);
      playMusicVoice(chord[2],1.5,"sine",.009,.22);
      musicBar++;
    }
    playMusicVoice(scale[melody[musicStep%melody.length]]*2,.28,"triangle",.012,.012);
    if(musicStep%4===0)playMusicVoice(55,.16,"sine",.055,.004);
    if(musicStep%4===2)playMusicVoice(165,.11,"sawtooth",.009,.003);
    musicStep++;
  };
  tick();musicTimer=window.setInterval(tick,310);
}
function stopCinematicMusic(){if(musicTimer){clearInterval(musicTimer);musicTimer=null;}}
function playUiTap(){
  if(!audioContext||!audioEnabled)return;
  playMusicVoice(660,.075,"sine",.026,.004);
  playMusicVoice(880,.055,"triangle",.012,.012);
}
function startMenuSoundscape(){
  if(!audioContext||!audioEnabled)return;
  if(!cityAmbienceOsc){
   cityAmbienceOsc=audioContext.createOscillator();cityAmbienceOsc.type="triangle";cityAmbienceOsc.frequency.value=58;
   const low=audioContext.createBiquadFilter();low.type="lowpass";low.frequency.value=115;
   cityAmbienceGain=audioContext.createGain();cityAmbienceGain.gain.value=0;
   cityAmbienceOsc.connect(low);low.connect(cityAmbienceGain);cityAmbienceGain.connect(masterGain||audioContext.destination);cityAmbienceOsc.start();
   menuMusicA=audioContext.createOscillator();menuMusicA.type="sine";menuMusicA.frequency.value=110;
   menuMusicB=audioContext.createOscillator();menuMusicB.type="sine";menuMusicB.frequency.value=164.81;
   menuMusicGain=audioContext.createGain();menuMusicGain.gain.value=0;
   menuMusicA.connect(menuMusicGain);menuMusicB.connect(menuMusicGain);menuMusicGain.connect(masterGain||audioContext.destination);
   menuMusicA.start();menuMusicB.start();
  }
  const now=audioContext.currentTime;
  cityAmbienceGain.gain.setTargetAtTime(.024,now,.8);
  menuMusicGain.gain.setTargetAtTime(.006,now,1.2);
  startCinematicMusic();
}
function stopMenuSoundscape(){
 if(!audioContext)return;
  stopCinematicMusic();
 const now=audioContext.currentTime;
 if(cityAmbienceGain)cityAmbienceGain.gain.setTargetAtTime(0,now,.35);
 if(menuMusicGain)menuMusicGain.gain.setTargetAtTime(0,now,.35);
}
function playAudioCue(frequency=90,duration=.8,wave="sawtooth",volume=.09){
 if(!audioContext||!audioEnabled)return;
 const osc=audioContext.createOscillator(),gain=audioContext.createGain();
 osc.type=wave;osc.frequency.setValueAtTime(frequency,audioContext.currentTime);
 osc.frequency.exponentialRampToValueAtTime(Math.max(24,frequency*.58),audioContext.currentTime+duration);
 gain.gain.setValueAtTime(volume,audioContext.currentTime);
 gain.gain.exponentialRampToValueAtTime(.0001,audioContext.currentTime+duration);
 osc.connect(gain);gain.connect(masterGain||audioContext.destination);osc.start();osc.stop(audioContext.currentTime+duration+.03);
}
function initialiseVehicleAudio(){
 const AudioEngine=window.AudioContext||window.webkitAudioContext;
 if(!AudioEngine)throw new Error("This browser does not support game audio.");
 if(!audioContext){
  audioContext=new AudioEngine();
  masterGain=audioContext.createGain();masterGain.gain.value=1.8*gameMasterVolume;masterGain.connect(audioContext.destination);
  engineOscillator=audioContext.createOscillator();engineOscillator.type="sawtooth";
  engineFilter=audioContext.createBiquadFilter();engineFilter.type="lowpass";engineFilter.frequency.value=520;
  engineGain=audioContext.createGain();engineGain.gain.value=0;
  engineOscillator.connect(engineFilter);engineFilter.connect(engineGain);engineGain.connect(masterGain||audioContext.destination);engineOscillator.start();
  // A quieter octave layer adds engine body without relying on downloaded audio.
  engineHarmonic=audioContext.createOscillator();engineHarmonic.type="triangle";engineHarmonic.frequency.value=116;
  engineHarmonicGain=audioContext.createGain();engineHarmonicGain.gain.value=0;
  engineHarmonic.connect(engineHarmonicGain);engineHarmonicGain.connect(masterGain||audioContext.destination);engineHarmonic.start();
  // Tyre squeal is a filtered tone whose level follows lateral slip/handbrake.
  tireSquealOsc=audioContext.createOscillator();tireSquealOsc.type="sawtooth";tireSquealOsc.frequency.value=920;
  const squealFilter=audioContext.createBiquadFilter();squealFilter.type="bandpass";squealFilter.frequency.value=1450;squealFilter.Q.value=2.2;
  tireSquealGain=audioContext.createGain();tireSquealGain.gain.value=0;
  tireSquealOsc.connect(squealFilter);squealFilter.connect(tireSquealGain);tireSquealGain.connect(masterGain||audioContext.destination);tireSquealOsc.start();
  hornOscillator=audioContext.createOscillator();hornOscillator.type="square";
  hornGain=audioContext.createGain();hornGain.gain.value=0;
  hornOscillator.connect(hornGain);hornGain.connect(masterGain||audioContext.destination);hornOscillator.frequency.value=440;hornOscillator.start();
  nitroOscillator=audioContext.createOscillator();nitroOscillator.type="sawtooth";
  nitroGain=audioContext.createGain();nitroGain.gain.value=0;
  const nitroFilter=audioContext.createBiquadFilter();nitroFilter.type="lowpass";nitroFilter.frequency.value=680;
  nitroOscillator.connect(nitroFilter);nitroFilter.connect(nitroGain);nitroGain.connect(masterGain||audioContext.destination);nitroOscillator.start();
 }
 if(audioContext.state==="suspended")audioContext.resume();
 audioEnabled=true;
 audioPreferenceEnabled=true;try{localStorage.setItem("kxic-audio-enabled","true")}catch{}
 utilityBar.querySelector("#audio-toggle").textContent="SOUND: ON";
 startMenuSoundscape();
}
function setHorn(active){
 if(!audioEnabled||!hornGain||!audioContext)return;
 hornGain.gain.setTargetAtTime(active ? 0.075 : 0,audioContext.currentTime,.035);
}
utilityBar.querySelector("#audio-toggle").addEventListener("click",()=>{
 try{
  if(audioEnabled){audioEnabled=false;audioPreferenceEnabled=false;try{localStorage.setItem("kxic-audio-enabled","false")}catch{}engineGain.gain.setTargetAtTime(0,audioContext.currentTime,.08);if(engineHarmonicGain)engineHarmonicGain.gain.setTargetAtTime(0,audioContext.currentTime,.05);if(tireSquealGain)tireSquealGain.gain.setTargetAtTime(0,audioContext.currentTime,.05);if(nitroGain)nitroGain.gain.setTargetAtTime(0,audioContext.currentTime,.05);if(hornGain)hornGain.gain.setTargetAtTime(0,audioContext.currentTime,.035);stopMenuSoundscape();utilityBar.querySelector("#audio-toggle").textContent="SOUND: OFF"}
  else initialiseVehicleAudio();
 }catch(error){onlineStatus.textContent=error.message}
});
utilityBar.querySelector("#horn-button").addEventListener("pointerdown",e=>{e.preventDefault();try{if(!audioEnabled)initialiseVehicleAudio();setHorn(true)}catch(error){onlineStatus.textContent=error.message}});
for(const eventName of ["pointerup","pointercancel","pointerleave"])utilityBar.querySelector("#horn-button").addEventListener(eventName,()=>setHorn(false));

const accountButton=document.createElement("button");
accountButton.textContent="ACCOUNT / KX";
utilityBar.appendChild(accountButton);
const onlinePanel=document.createElement("section");
onlinePanel.className="game-overlay hidden";
onlinePanel.id="online-panel";
onlinePanel.innerHTML='<div class="game-panel"><div class="panel-kicker">KENNIX ONLINE</div><h1>DRIVER ACCOUNT</h1><p id="online-status">Create an account or sign in.</p><div id="account-form"><label class="online-label">DRIVER NAME<input id="account-name" maxlength="24"></label><label class="online-label">EMAIL<input id="account-email" type="email"></label><label class="online-label">PASSWORD<input id="account-password" type="password" minlength="8"></label><div class="panel-actions"><button id="account-create" class="primary-action">CREATE ACCOUNT</button><button id="account-login">SIGN IN</button><button id="account-reset">RESET PASSWORD</button></div></div><div id="account-tools" hidden><label class="online-label">DRIVER NAME<input id="profile-name" maxlength="24"></label><button id="profile-save">UPDATE DRIVER NAME</button><label class="online-label">NEW PASSWORD<input id="new-password" type="password" minlength="8"></label><button id="password-update">UPDATE PASSWORD</button><h2 id="kx-balance">KX —</h2><button id="wallet-refresh">REFRESH WALLET</button><label class="online-label">RECIPIENT USER ID<input id="transfer-recipient"></label><label class="online-label">AMOUNT<input id="transfer-amount" type="number" min="1" max="100000"></label><button id="transfer-kx">TRANSFER KX</button><button id="cloud-save">SAVE TO CLOUD</button><button id="cloud-load">LOAD CLOUD SAVE</button><label class="online-label">PRIVATE ROOM CODE<input id="room-code" maxlength="32" value="nova-city"></label><button id="room-join">JOIN ONLINE CITY</button><button id="room-leave">LEAVE ONLINE CITY</button><section class="room-voice" aria-label="Voice chat"><h2>LIVE VOICE</h2><p id="voice-status">Join a room, then enable your microphone.</p><div><button type="button" id="voice-enable">ENABLE VOICE</button><button type="button" id="voice-mute" disabled>MIC MUTE</button><button type="button" id="voice-speaker" disabled>SPEAKER ON</button><button type="button" id="voice-stop" disabled>STOP VOICE</button></div></section><section class="room-chat" aria-label="Room chat"><h2>ROOM CHAT</h2><div id="room-chat-log" class="room-chat-log" aria-live="polite"><p>Join a room to chat with other drivers.</p></div><form id="room-chat-form"><input id="room-chat-input" maxlength="180" autocomplete="off" placeholder="Message your room..." aria-label="Chat message"><button type="submit" id="room-chat-send">SEND</button></form></section><button id="account-logout">SIGN OUT</button></div><small id="online-note">Requires the Supabase migration and hosting environment variables. Never share your password.</small><button id="online-close">CLOSE</button></div>';
document.querySelector("#game-stage").appendChild(onlinePanel);
const onlineStatus=onlinePanel.querySelector("#online-status");
const accountForm=onlinePanel.querySelector("#account-form");
const accountTools=onlinePanel.querySelector("#account-tools");
const accountEmail=onlinePanel.querySelector("#account-email");
const accountPassword=onlinePanel.querySelector("#account-password");
const accountName=onlinePanel.querySelector("#account-name");
const walletLabel=onlinePanel.querySelector("#kx-balance");
function openAccount(){gamePaused=true;gameOverlay.classList.add("hidden");onlinePanel.classList.remove("hidden");refreshAccount()}
async function refreshAccount(){
 if(!backendConfigured){onlineStatus.textContent="Backend not configured. Add the Supabase project URL and publishable key to the hosting build settings.";accountForm.hidden=false;accountTools.hidden=true;return}
 try{const session=await getPlayerSession();const signed=Boolean(session?.user);accountForm.hidden=signed;accountTools.hidden=!signed;onlineStatus.textContent=signed?"Signed in: "+(session.user.user_metadata?.display_name||session.user.email):"Create an account or sign in.";if(signed){onlinePanel.querySelector("#profile-name").value=session.user.user_metadata?.display_name||"";await refreshWallet()}}
 catch(error){onlineStatus.textContent=error.message}
}
async function refreshWallet(){walletLabel.textContent="KX "+(await getKXBalance()).toLocaleString("en-US")}
async function runOnline(button,task){const label=button.textContent;button.disabled=true;button.textContent="PLEASE WAIT";try{await task()}catch(error){onlineStatus.textContent=error.message||"Request failed"}finally{button.disabled=false;button.textContent=label}}
accountButton.addEventListener("click",openAccount);
onlinePanel.querySelector("#account-create").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{
 const name=accountName.value.trim(),email=accountEmail.value.trim(),password=accountPassword.value;
 if(name.length<2)throw new Error("Enter a driver name with at least 2 characters.");
 if(!email||!accountEmail.validity.valid)throw new Error("Enter a valid email address.");
 if(password.length<8)throw new Error("Password must be at least 8 characters.");
 const result=await createPlayerAccount(email,password,name);
 accountPassword.value="";
 await refreshAccount();
 if(result?.session){
  onlineStatus.textContent="Account created successfully. You are now signed in.";
 }else if(result?.user){
  onlineStatus.textContent="Account created. Check your email inbox (and spam folder) to confirm your address, then sign in.";
 }else{
  onlineStatus.textContent="Registration request completed. Check your email for next steps.";
 }
}));
onlinePanel.querySelector("#account-login").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{await signInPlayer(accountEmail.value.trim(),accountPassword.value);accountPassword.value="";await refreshAccount()}));

onlinePanel.querySelector("#account-reset").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{await requestPasswordReset(accountEmail.value.trim());onlineStatus.textContent="If the email is registered, a password reset link has been sent."}));
onlinePanel.querySelector("#profile-save").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{const name=onlinePanel.querySelector("#profile-name").value;await updatePlayerDisplayName(name);onlineStatus.textContent="Driver name updated."}));
onlinePanel.querySelector("#password-update").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{const value=onlinePanel.querySelector("#new-password").value;await updatePlayerPassword(value);onlinePanel.querySelector("#new-password").value="";onlineStatus.textContent="Password updated."}));

onlinePanel.querySelector("#account-logout").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{await signOutPlayer();await refreshAccount()}));
onlinePanel.querySelector("#wallet-refresh").addEventListener("click",e=>runOnline(e.currentTarget,refreshWallet));
onlinePanel.querySelector("#transfer-kx").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{const recipient=onlinePanel.querySelector("#transfer-recipient").value.trim();const amount=Number(onlinePanel.querySelector("#transfer-amount").value);const key=globalThis.crypto?.randomUUID?.()||("kx-"+Date.now()+"-"+Math.random().toString(36).slice(2));const result=await transferKX(recipient,amount,key);onlineStatus.textContent="Transfer: "+result.status;await refreshWallet()}));
function cloudProgress(){return sanitizeGameProgress({level:playerLevel,xp:playerXP,distance_m:drivenDistance,best_race_seconds:bestRace,vehicle_damage:damage,selected_vehicle:selectedVehicle.id,paint:"#"+selectedPaint.map(v=>Math.round(v*255).toString(16).padStart(2,"0")).join(""),campaign_step:Number(localStorage.getItem("kxic-story-progress")||0),driver_name:playerProfileStore.name,driver_avatar:playerProfileStore.avatar,favourite_vehicle:playerProfileStore.favouriteVehicle,profile_stats:playerProfileStore.stats,profile_achievements:playerProfileStore.achievements})}
let cloudSaveTimer=0,cloudSaveInFlight=false,cloudSavePending=false;
function queueCloudProgressSave(){
 if(!backendConfigured)return;
 clearTimeout(cloudSaveTimer);
 cloudSaveTimer=setTimeout(async()=>{
  if(cloudSaveInFlight){cloudSavePending=true;return}
  cloudSaveInFlight=true;
  try{
   const session=await getPlayerSession();
   if(session?.user)await savePlayerProgress(cloudProgress());
  }catch(error){console.warn("KENNIX cloud auto-save:",error.message)}
  finally{
   cloudSaveInFlight=false;
   if(cloudSavePending){cloudSavePending=false;queueCloudProgressSave()}
  }
 },1400);
}
onlinePanel.querySelector("#cloud-save").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{await savePlayerProgress(cloudProgress());onlineStatus.textContent="Progress saved to your account."}));
onlinePanel.querySelector("#cloud-load").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{const progress=await loadPlayerProgress();if(!progress){onlineStatus.textContent="No cloud save found.";return}const chosen=vehicleCatalog.find(v=>v.id===progress.selected_vehicle);if(chosen)selectedVehicle=chosen;const match=/^#([0-9a-f]{6})$/i.exec(progress.paint||"");if(match){const hex=match[1];setPlayerPaint([0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)/255))}localStorage.setItem("kxic-story-progress",String(progress.campaign_step||0));playerXP=Number(progress.xp)||0;playerLevel=Math.max(1,Number(progress.level)||Math.floor(playerXP/1000)+1);drivenDistance=Number(progress.distance_m)||0;bestRace=Number(progress.best_race_seconds)||bestRace;damage=clamp(Number(progress.vehicle_damage)||0,0,100);localStorage.setItem("kxic-damage",String(damage));refreshVehicleDamage();localStorage.setItem("kxic-xp",String(playerXP));localStorage.setItem("kxic-distance",String(drivenDistance));if(progress.driver_name){playerProfileStore.name=String(progress.driver_name).slice(0,20);localStorage.setItem("kxic-player-name",playerProfileStore.name)}if(progress.driver_avatar){playerProfileStore.avatar=progress.driver_avatar;localStorage.setItem("kxic-player-avatar",progress.driver_avatar)}if(progress.favourite_vehicle){playerProfileStore.favouriteVehicle=progress.favourite_vehicle;localStorage.setItem("kxic-favourite-vehicle",progress.favourite_vehicle)}if(progress.profile_stats&&typeof progress.profile_stats==="object"){playerProfileStore.stats={...playerProfileStore.stats,...progress.profile_stats};persistPlayerProfile()}if(Array.isArray(progress.profile_achievements)){playerProfileStore.achievements=progress.profile_achievements;persistPlayerProfile()}refreshPlayerAchievements();refreshGarage();onlineStatus.textContent="Cloud progress loaded."}));

let cityRoom=null;
let activePlayerSession=null;
let roomVoice=null;
const remoteDrivers=new Map();
const onlinePeerIds=new Set();
let roomSnapshotTimer=0;
async function leaveOnlineRoom(){
 await stopRoomVoice();
 if(cityRoom){await cityRoom.leave();cityRoom=null}
 onlinePeerIds.clear();roomSnapshotTimer=0;
 for(const entity of remoteDrivers.values())entity.destroy();
 remoteDrivers.clear();
 onlineStatus.textContent="You left the online city room.";
}
onlinePanel.querySelector("#room-join").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{
 if(cityRoom)await leaveOnlineRoom();
 const code=onlinePanel.querySelector("#room-code").value.trim()||"nova-city";
 activePlayerSession=await getPlayerSession();
 cityRoom=await joinCityRoom(code,players=>{
  const ownId=activePlayerSession?.user?.id;
  const present=new Set(players.filter(x=>x.userId&&x.userId!==ownId).map(x=>x.userId));
  onlinePeerIds.clear();present.forEach(id=>onlinePeerIds.add(id));
  for(const [id,entity] of remoteDrivers){if(!present.has(id)){entity.destroy();remoteDrivers.delete(id)}}
  onlineStatus.textContent="Online room "+code.toUpperCase()+" • "+present.size+" other driver(s) present.";
 },snapshot=>{
  if(!snapshot.userId||snapshot.userId===activePlayerSession?.user?.id||!onlinePeerIds.has(snapshot.userId))return;
  let entity=remoteDrivers.get(snapshot.userId);
  if(!entity){
   entity=new pc.Entity("Online driver vehicle");
   app.root.addChild(entity);
   entity.remoteInitialised=false;
   remoteDrivers.set(snapshot.userId,entity);
  }
  const remoteSpec=vehicleCatalog.find(item=>item.id===snapshot.vehicle)||vehicleCatalog[0];
  if(entity.remoteVehicleId!==remoteSpec.id){
   // Replace the remote driver's visual if they switch cars while remaining in the room.
   for(const child of [...entity.children])child.destroy();
   const remoteModel=vehicleModels[remoteSpec.id];
   const visual=(remoteModel?.importedRoot||remoteModel?.root)?.clone();
   if(visual){visual.enabled=true;entity.addChild(visual)}
   else{
    block("Online vehicle body",[0,.5,0],[1.9,.55,4],makeMat([.12,.28,.48],.65,.25),entity);
    block("Online vehicle cabin",[0,.9,.1],[1.4,.55,1.8],mats.glass,entity);
   }
   entity.remoteVehicleId=remoteSpec.id;
  }
  entity.remoteTargetPosition=new pc.Vec3(snapshot.x,.08,snapshot.z);
  entity.remoteTargetHeading=toVehicleYawDegrees(snapshot.heading);
   entity.remoteLastSeen=performance.now();
  if(!entity.remoteInitialised){
   entity.setPosition(entity.remoteTargetPosition);
   entity.setEulerAngles(0,entity.remoteTargetHeading,0);
   entity.remoteInitialised=true;
  }
 },chat=>{
  if(chat.userId===activePlayerSession?.user?.id)return;
  appendRoomChat(chat.displayName,chat.message);
 },connectionState=>{
  const labels={
   SUBSCRIBED:"Online room connected.",
   CHANNEL_ERROR:"Online room connection lost. Reconnecting…",
   TIMED_OUT:"Online room timed out. Reconnecting…",
   CLOSED:"Online room closed. Reconnecting…"
  };
  if(labels[connectionState])onlineStatus.textContent=labels[connectionState];
 });
 onlineStatus.textContent="Connected to room "+cityRoom.room.toUpperCase()+". Keep this screen open or close it to drive online.";
}));
onlinePanel.querySelector("#room-leave").addEventListener("click",e=>runOnline(e.currentTarget,leaveOnlineRoom));
const voiceStatus=onlinePanel.querySelector("#voice-status");
let speakerMuted=false;
onlinePanel.querySelector("#voice-enable").addEventListener("click",e=>runOnline(e.currentTarget,async()=>{
 if(!cityRoom)throw new Error("Join an online room first.");
 if(roomVoice)return;
 roomVoice=await startRoomVoice(
  cityRoom.channel,
  activePlayerSession?.user?.id,
  activePlayerSession?.user?.user_metadata?.display_name||"Driver",
  message=>{voiceStatus.textContent=message},
  (peerId,speaking,left=false,connectionState="connected")=>{
   const row=onlinePanel.querySelector('[data-voice-peer="'+CSS.escape(peerId)+'"]');
   if(left){row?.remove();return}
   let indicator=row;
   if(!indicator){
    indicator=document.createElement("p");
    indicator.dataset.voicePeer=peerId;
    indicator.className="voice-peer-indicator";
    voiceStatus.after(indicator);
   }
   indicator.classList.toggle("is-speaking",Boolean(speaking));
   indicator.classList.toggle("is-connecting",connectionState==="connecting"||connectionState==="reconnecting");
   indicator.classList.toggle("is-failed",connectionState==="failed");
   const label=speaking?"SPEAKING":connectionState==="failed"?"CONNECTION FAILED":connectionState==="reconnecting"?"RECONNECTING":connectionState==="connecting"?"CONNECTING":"CONNECTED";
   indicator.textContent=label+" • "+peerId.slice(0,6);
  }
 );
 onlinePanel.querySelector("#voice-mute").disabled=false;
 onlinePanel.querySelector("#voice-speaker").disabled=false;
 onlinePanel.querySelector("#voice-stop").disabled=false;
 onlinePanel.querySelector("#voice-enable").disabled=true;
}));
onlinePanel.querySelector("#voice-mute").addEventListener("click",()=>{
 if(!roomVoice)return;
 const muted=roomVoice.setMuted(!roomVoice.muted);
 onlinePanel.querySelector("#voice-mute").textContent=muted?"MIC UNMUTE":"MIC MUTE";
});
onlinePanel.querySelector("#voice-speaker").addEventListener("click",()=>{
 speakerMuted=!speakerMuted;
 roomVoice?.setSpeakerEnabled(!speakerMuted);
 onlinePanel.querySelector("#voice-speaker").textContent=speakerMuted?"SPEAKER OFF":"SPEAKER ON";
});
async function stopRoomVoice(){
 if(roomVoice){await roomVoice.stop();roomVoice=null}
 ["voice-mute","voice-speaker","voice-stop"].forEach(id=>onlinePanel.querySelector("#"+id).disabled=true);
 onlinePanel.querySelector("#voice-enable").disabled=false;
 onlinePanel.querySelector("#voice-mute").textContent="MIC MUTE";
 voiceStatus.textContent="Voice chat is off.";
}
onlinePanel.querySelector("#voice-stop").addEventListener("click",stopRoomVoice);
const roomChatLog=onlinePanel.querySelector("#room-chat-log");
function appendRoomChat(name,message){
 const line=document.createElement("p");
 const who=document.createElement("strong");
 who.textContent=String(name||"Driver").slice(0,24)+": ";
 line.append(who,document.createTextNode(String(message||"").slice(0,180)));
 roomChatLog.appendChild(line);
 while(roomChatLog.children.length>60)roomChatLog.firstElementChild.remove();
 roomChatLog.scrollTop=roomChatLog.scrollHeight;
}
onlinePanel.querySelector("#room-chat-form").addEventListener("submit",async event=>{
 event.preventDefault();
 const input=onlinePanel.querySelector("#room-chat-input");
 const message=input.value.trim();
 if(!message)return;
 if(!cityRoom){onlineStatus.textContent="Join an online room before chatting.";return}
 const send=onlinePanel.querySelector("#room-chat-send");
 send.disabled=true;
 try{
  await cityRoom.sendChat(message);
  appendRoomChat(activePlayerSession?.user?.user_metadata?.display_name||"You",message);
  input.value="";
 }catch(error){onlineStatus.textContent=error.message}
 finally{send.disabled=false;input.focus()}
});

onlinePanel.querySelector("#online-close").addEventListener("click",()=>{onlinePanel.classList.add("hidden");if(gameOverlay.classList.contains("hidden"))gamePaused=false});



const policeRoot=new pc.Entity("NOVA City Police interceptor");app.root.addChild(policeRoot);
const policePaint=makeMat([.018,.035,.075],.65,.22);
block("Police interceptor body",[0,.52,0],[2.05,.62,4.3],policePaint,policeRoot);
block("Police interceptor cabin",[0,1.02,-.1],[1.55,.68,1.9],mats.glass,policeRoot);
for(const side of [-1,1]){
 block("Police door badge",[side*1.04,.58,0],[.035,.32,.72],mats.white,policeRoot);
 for(const z of [-1.35,1.35]) block("Police wheel",[side*1.02,.27,z],[.62,.3,.65],mats.dark,policeRoot,"cylinder").setLocalEulerAngles(0,0,90);
}
const sirenRed=makeMat([.8,.015,.01]);sirenRed.emissive=new pc.Color(.8,.01,.005);sirenRed.update();
const sirenBlue=makeMat([.01,.12,.9]);sirenBlue.emissive=new pc.Color(.01,.1,.9);sirenBlue.update();
const sirenL=block("Police red light",[ -.38,1.42,-.1],[.42,.16,.25],sirenRed,policeRoot);
const sirenR=block("Police blue light",[ .38,1.42,-.1],[.42,.16,.25],sirenBlue,policeRoot);
policeRoot.enabled=false;
let wantedLevel=0,policeSpawnTimer=0,policeSirenTimer=0,policeHeading=0,policeSpeed=0,policeCloseTimer=0,policeLostTimer=0,missionEscapeTimer=0,missionIndex=-1,missionElapsed=0,missionComplete=false;
const storyMissions=[
 {title:"FIRST NIGHT",brief:"A contact needs a quick driver. Reach the waterfront marker.",target:[0,-125],wanted:0,goal:"Reach the waterfront"},
 {title:"HEAT CHECK",brief:"The street run drew police attention. Escape the patrol and reach the Market Quarter.",target:[60,-140],wanted:1,goal:"Lose the police and reach Market Quarter"},
 {title:"BLACKOUT RUN",brief:"The city grid is failing. Cross the city and reach the Industrial Edge.",target:[-120,210],wanted:2,goal:"Reach the Industrial Edge"}
];
let missionMarker=null;
function setMissionMarker(x,z){
 if(missionMarker)missionMarker.destroy();
 missionMarker=new pc.Entity("Story mission destination");app.root.addChild(missionMarker);
 block("Mission marker ring",[0,.16,0],[3.5,.12,3.5],mats.paint,missionMarker,"cylinder");
 block("Mission marker beacon",[0,2.3,0],[.18,4.6,.18],mats.paint,missionMarker);
 missionMarker.setPosition(x,.1,z);
}
function startStoryMission(index){
 if(!Number.isInteger(index)||index<0||index>=storyMissions.length)throw new RangeError("Invalid story mission index");
 campaignButton.style.display="none";
 clearCircuitRace();raceActive=false;raceGates.forEach(gate=>gate.enabled=false);
 activeCityMode="story";missionIndex=index;missionElapsed=0;missionComplete=false;retryMissionButton.hidden=true;missionEscapeTimer=0;policeCloseTimer=0;policeLostTimer=0;policeSpeed=0;
 const mission=storyMissions[index];wantedLevel=mission.wanted;
 setMissionMarker(mission.target[0],mission.target[1]);
 missionStatusLabel.textContent=mission.goal;
 panelTitle.textContent=mission.title;panelCopy.textContent=mission.brief;
 panelNote.textContent="Story campaign prototype • mission progress is saved locally on this device.";
 hideGarage();
}
const retryMissionButton=document.createElement("button");
retryMissionButton.className="secondary-action";
retryMissionButton.textContent="RETRY MISSION";
retryMissionButton.hidden=true;
gameOverlay.querySelector(".panel-actions").appendChild(retryMissionButton);
retryMissionButton.addEventListener("click",()=>{if(missionIndex>=0)startStoryMission(missionIndex)});
function failStoryMission(reason){
 missionComplete=true;
 campaignButton.textContent="CAMPAIGN MENU";campaignButton.style.display="inline-flex";wantedLevel=0;policeRoot.enabled=false;policeSpeed=0;
 if(missionMarker){missionMarker.destroy();missionMarker=null}
 retryMissionButton.hidden=false;
 showGarage("MISSION FAILED",reason+" You can retry this mission or return to the city.");
}
function completeStoryMission(){
 const mission=storyMissions[missionIndex];if(!mission||missionComplete)return;missionComplete=true;
 campaignButton.textContent="CONTINUE CAMPAIGN";campaignButton.style.display="inline-flex";
 if(missionMarker){missionMarker.destroy();missionMarker=null}
 wantedLevel=0;policeRoot.enabled=false;
 showGarage("MISSION COMPLETE",mission.title+" completed. Your campaign progress is saved on this device.");
 const nextProgress=Math.max(Number(localStorage.getItem("kxic-story-progress")||0),missionIndex+1);
 try{localStorage.setItem("kxic-story-progress",String(nextProgress))}catch(error){console.warn("Story progress could not be saved locally:",error)}
 playerXP+=500+missionIndex*250;playerLevel=Math.max(1,Math.floor(playerXP/1000)+1);updateVehicleUnlocks();
 try{localStorage.setItem("kxic-xp",String(playerXP))}catch(error){console.warn("Player XP could not be saved locally:",error)}
 playerProfileStore.stats.storyMissions=(playerProfileStore.stats.storyMissions||0)+1;
 persistPlayerProfile();refreshPlayerAchievements();updateVehicleUnlocks();
 queueCloudProgressSave();
}
const campaignButton=document.createElement("button");campaignButton.className="secondary-action";campaignButton.textContent="STORY CAMPAIGN";
gameOverlay.querySelector(".panel-actions").appendChild(campaignButton);
campaignButton.style.display="none";
campaignButton.addEventListener("click",()=>{
 gameOverlay.classList.add("hidden");
 mainMenu.classList.remove("hidden");
 document.body.classList.add("kx-menu-active");
 renderStoryCampaignHub();
});
const wantedLabel=document.createElement("div");wantedLabel.className="wanted-label";wantedLabel.textContent="";document.querySelector("#game-stage").appendChild(wantedLabel);
const missionTitleLabel=document.createElement("div");missionTitleLabel.className="mission-title-label";document.querySelector("#game-stage").appendChild(missionTitleLabel);

const raceStatusLabel=document.createElement("div");raceStatusLabel.className="race-status";raceStatusLabel.id="race-status";document.querySelector("#game-stage").appendChild(raceStatusLabel);
const missionStatusLabel=document.createElement("div");missionStatusLabel.className="mission-status";missionStatusLabel.textContent=`LEVEL ${playerLevel} • ${playerXP} XP • CITY DRIVE ${Math.min(500,Math.floor(drivenDistance))}/500 M`;document.querySelector("#game-stage").appendChild(missionStatusLabel);
setPlayerPaint(selectedPaint);setRimFinish(selectedRim);refreshGarage();showGarage("KENNIX: INFINITE CITY","Welcome to Nova City.");
// Game-style brand intro: a bold KENNIX identity reveal, not a text-heavy webpage splash.
const openingScene=document.createElement("section");
openingScene.className="opening-scene";
openingScene.innerHTML=`<div class="intro-film-grain" aria-hidden="true"></div>
<div class="intro-vignette" aria-hidden="true"></div>
<div class="intro-brand-lockup" id="opening-welcome">
 <div class="intro-emblem"><span>K</span></div>
 <div class="intro-wordmark">KENNIX</div>
 <div class="intro-game-title">INFINITE CITY</div>
</div>
<div class="opening-cinematic-copy" id="opening-cinematic-copy">YOUR CITY. YOUR RACE. YOUR WORLD.</div>
<div class="intro-start-prompt" id="intro-start-prompt"><span class="intro-prompt-line"></span><button id="opening-start" type="button">TAP TO START</button><small>TURN ON SOUND FOR THE FULL EXPERIENCE</small></div>
<button id="opening-skip" class="opening-skip" type="button" hidden>SKIP</button>`;
document.body.appendChild(openingScene);

const mainMenu=document.createElement("section");
mainMenu.className="kx-main-menu hidden";
mainMenu.innerHTML=`<div class="kx-menu-world-label"><span>NOVA CITY</span><i></i><small>OPEN WORLD</small></div>
 <div class="kx-menu-card">
  <div class="kx-menu-brand"><span class="kx-menu-emblem">K</span><div><strong>KENNIX</strong><small>INFINITE CITY</small></div></div>
  <div class="kx-menu-welcome">WELCOME TO THE CITY</div>
  <h1>CHOOSE HOW TO PLAY</h1>
  <p id="kx-menu-caption">EXPLORE THE CITY OR TAKE ON THE CIRCUIT.</p>
  <div class="kx-menu-actions" id="kx-menu-actions">
   <button class="menu-primary" data-menu="explore"><strong>FREE ROAM</strong><small>Explore Nova City at your own pace.</small><b aria-hidden="true">›</b></button>
   <button data-menu="race"><strong>RACE</strong><small>Choose a circuit, set your race and compete.</small><b aria-hidden="true">›</b></button>
   <button data-menu="garage"><strong>GARAGE</strong><small>Choose a car and customise its appearance.</small><b aria-hidden="true">›</b></button>
   <button data-menu="settings"><strong>SETTINGS</strong><small>Game and audio preferences</small><b aria-hidden="true">›</b></button>
   <button data-menu="profile"><strong>DRIVER PROFILE</strong><small>View your level, race records and achievements.</small><b aria-hidden="true">›</b></button><button data-menu="online"><strong>MULTIPLAYER</strong><small>Join online rooms and connect with other drivers.</small><b aria-hidden="true">›</b></button>
  </div>
  <div class="kx-menu-footer"><span>YOUR CITY. YOUR DRIVE.</span><span>KENNIX GAME STUDIOS</span></div>
 </div>`;
document.body.appendChild(mainMenu);


const playerProfileStore=(()=>{
 const idKey="kxic-player-id";
 let id=localStorage.getItem(idKey);
 if(!id){id="KX-"+Math.random().toString(36).slice(2,6).toUpperCase()+"-"+Math.random().toString(36).slice(2,6).toUpperCase();try{localStorage.setItem(idKey,id)}catch{}}
 let stats={races:0,wins:0,podiums:0,losses:0,bestCircuit:0,sprintRaces:0,sprintWins:0,storyMissions:0,timeTrials:0,bestTimeTrial:0};
 try{stats={...stats,...JSON.parse(localStorage.getItem("kxic-player-stats")||"{}")}}catch{}
 let achievements=[];try{achievements=JSON.parse(localStorage.getItem("kxic-achievements")||"[]")}catch{}
 return {id,name:localStorage.getItem("kxic-player-name")||"Street Racer",avatar:localStorage.getItem("kxic-player-avatar")||"ace",favouriteVehicle:localStorage.getItem("kxic-favourite-vehicle")||"",stats,achievements};
})();
let profileRecordedCircuit=false;
function persistPlayerProfile(){try{localStorage.setItem("kxic-player-stats",JSON.stringify(playerProfileStore.stats));localStorage.setItem("kxic-achievements",JSON.stringify(playerProfileStore.achievements))}catch{}}
function profileEscape(value){return String(value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]))}
function getPlayerRankName(level){return level>=30?"LEGEND":level>=20?"ELITE":level>=10?"PRO DRIVER":level>=5?"RISING DRIVER":"ROOKIE"}
function refreshPlayerAchievements(){
 const st=playerProfileStore.stats,owned=vehicleCatalog.filter(v=>v.owned).length;
 const checks=[
  ["first-drive","FIRST DRIVE","Travel your first kilometre",drivenDistance>=1000],
  ["first-race","FIRST RACE","Complete your first circuit",st.races>=1],
  ["first-win","FIRST VICTORY","Win a circuit race",st.wins>=1],
  ["podium","PODIUM FINISHER","Finish in the top three",st.podiums>=1],
  ["road-traveller","ROAD TRAVELLER","Drive 25 kilometres",drivenDistance>=25000],
  ["collector","CAR COLLECTOR","Own five vehicles",owned>=5],
  ["racer-level-5","RISING DRIVER","Reach player level 5",playerLevel>=5],
  ["veteran","CIRCUIT VETERAN","Complete ten circuit races",st.races>=10],
  ["street-sprinter","STREET SPRINTER","Complete your first street sprint",st.sprintRaces>=1],
  ["sprint-winner","SPRINT WINNER","Win a street sprint",st.sprintWins>=1],
  ["story-driver","STORY DRIVER","Complete a story mission",st.storyMissions>=1],
  ["five-victories","FIVE VICTORIES","Win five races",st.wins>=5],
  ["level-ten","ELITE DRIVER","Reach player level 10",playerLevel>=10],
  ["distance-50","LONG HAUL","Drive 50 kilometres",drivenDistance>=50000],
  ["time-trialist","AGAINST THE CLOCK","Complete a solo time trial",st.timeTrials>=1]
 ];
 const unlocked=checks.filter(item=>item[3]).map(item=>item[0]);
 playerProfileStore.achievements=[...new Set([...playerProfileStore.achievements,...unlocked])];
 persistPlayerProfile();
 return checks.map(item=>({id:item[0],title:item[1],description:item[2],unlocked:playerProfileStore.achievements.includes(item[0])}));
}
function recordCircuitProfileResult(snapshot,destroyed,mode="circuit"){
 if(profileRecordedCircuit)return {reward:0};
 profileRecordedCircuit=true;
 const st=playerProfileStore.stats;
 const result=snapshot.results.find(item=>item.carId==="player");
 const place=result?.position||snapshot.standings.find(item=>item.id==="player")?.position||1;
 if(mode==="time-trial"){
  st.timeTrials=(st.timeTrials||0)+1;
  if(!destroyed&&result?.finishTime&&(!st.bestTimeTrial||result.finishTime<st.bestTimeTrial))st.bestTimeTrial=result.finishTime;
 }else{
  st.races=(st.races||0)+1;
  if(!destroyed&&place===1)st.wins=(st.wins||0)+1;
  if(!destroyed&&place<=3)st.podiums=(st.podiums||0)+1;
  if(destroyed||place>1)st.losses=(st.losses||0)+1;
  if(!destroyed&&result?.finishTime&&(!st.bestCircuit||result.finishTime<st.bestCircuit))st.bestCircuit=result.finishTime;
 }
 const reward=destroyed?75:mode==="time-trial"?250:(place===1?400:place<=3?250:150);
 playerXP+=reward;playerLevel=Math.max(1,Math.floor(playerXP/1000)+1);
 try{localStorage.setItem("kxic-xp",String(playerXP))}catch{}
 persistPlayerProfile();updateVehicleUnlocks();refreshPlayerAchievements();queueCloudProgressSave();
 return {reward,place};
}
function renderPlayerProfile(){
 mainMenu.classList.add("profile-view");
 const st=playerProfileStore.stats,achievements=refreshPlayerAchievements();
 const next=playerLevel*1000,previous=(playerLevel-1)*1000;
 const progress=Math.max(0,Math.min(100,((playerXP-previous)/(next-previous))*100));
 const initials=playerProfileStore.name.trim().split(/\s+/).slice(0,2).map(part=>part[0]?.toUpperCase()||"").join("")||"SR";
 const best=st.bestCircuit?st.bestCircuit.toFixed(2)+"s":"—";
 const favourite=vehicleCatalog.find(v=>v.id===playerProfileStore.favouriteVehicle)||selectedVehicle;
 const avatarOptions=[["ace","ACE"],["drift","DRIFT"],["rally","RALLY"],["street","STREET"]];
 const avatar=avatarOptions.find(item=>item[0]===playerProfileStore.avatar)||avatarOptions[0];
 const achievementRows=achievements.map(item=>'<article class="profile-achievement '+(item.unlocked?"unlocked":"locked")+'"><span>'+(item.unlocked?"★":"◇")+'</span><div><strong>'+item.title+'</strong><small>'+item.description+'</small></div><b>'+(item.unlocked?"UNLOCKED":"LOCKED")+'</b></article>').join("");
 const html='<section class="kx-player-profile">'+
 '<div class="profile-identity"><div class="profile-avatar avatar-'+avatar[0]+'"><span>'+avatar[1]+'</span></div><div class="profile-identity-copy"><small>DRIVER PROFILE • '+profileEscape(playerProfileStore.id)+'</small><strong>'+profileEscape(playerProfileStore.name)+'</strong><span>'+getPlayerRankName(playerLevel)+' • LEVEL '+playerLevel+'</span></div></div>'+
 '<div class="profile-avatar-picker"><label>DRIVER EMBLEM</label>'+avatarOptions.map(item=>'<button data-profile-avatar="'+item[0]+'" class="'+(avatar[0]===item[0]?"selected":"")+'">'+item[1]+'</button>').join("")+'</div>'+
 '<div class="profile-name-edit"><label for="profile-player-name">PLAYER NAME</label><input id="profile-player-name" maxlength="20" value="'+profileEscape(playerProfileStore.name)+'" autocomplete="nickname"><button data-profile-save>SAVE</button></div>'+
 '<div class="profile-level"><div><strong>LEVEL '+playerLevel+'</strong><span>'+playerXP.toLocaleString()+' / '+next.toLocaleString()+' XP</span></div><i><b style="width:'+progress.toFixed(1)+'%"></b></i><small>'+(next-playerXP).toLocaleString()+' XP TO NEXT LEVEL</small></div>'+
 '<div class="profile-stat-grid"><div><strong>'+(st.races||0)+'</strong><small>RACES</small></div><div><strong>'+(st.wins||0)+'</strong><small>WINS</small></div><div><strong>'+(st.podiums||0)+'</strong><small>PODIUMS</small></div><div><strong>'+(st.losses||0)+'</strong><small>LOSSES</small></div><div><strong>'+(drivenDistance/1000).toFixed(1)+' km</strong><small>DISTANCE</small></div><div><strong>'+best+'</strong><small>BEST CIRCUIT</small></div></div>'+
 '<div class="profile-favourite"><span>FAVOURITE RIDE</span><strong>'+profileEscape(favourite.name||favourite.id)+'</strong><small>'+vehicleCatalog.filter(v=>v.owned).length+' VEHICLES OWNED</small><button data-profile-favourite>SET CURRENT CAR AS FAVOURITE</button></div>'+
 '<div class="profile-mode-records"><div><strong>'+(st.sprintRaces||0)+'</strong><small>STREET SPRINTS</small></div><div><strong>'+(st.sprintWins||0)+'</strong><small>SPRINT WINS</small></div><div><strong>'+(st.storyMissions||0)+'</strong><small>STORY MISSIONS</small></div><div><strong>'+(st.timeTrials||0)+'</strong><small>TIME TRIALS</small></div><div><strong>'+(st.bestTimeTrial?st.bestTimeTrial.toFixed(2)+"s":"—")+'</strong><small>BEST TIME TRIAL</small></div></div>'+
 '<div class="profile-achievements-heading"><strong>ACHIEVEMENTS</strong><span>'+playerProfileStore.achievements.length+' / '+achievements.length+' UNLOCKED</span></div>'+
 '<div class="profile-achievements-list">'+achievementRows+'</div><button class="profile-back" data-menu="back">BACK TO MAIN MENU</button></section>';
 mainMenu.querySelector("#kx-menu-caption").textContent="PLAYER ID • "+playerProfileStore.id;
 mainMenu.querySelector("#kx-menu-actions").innerHTML=html;
}

function renderGameModeHub(){
 mainMenu.classList.remove("profile-view");
 mainMenu.querySelector("#kx-menu-caption").textContent="CHOOSE A MODE • YOUR CITY AWAITS";
 mainMenu.querySelector("#kx-menu-actions").innerHTML=
 '<section class="kx-mode-hub">'+
 '<button data-mode="quick" class="kx-mode-card mode-available"><span class="mode-state">PLAY NOW</span><strong>QUICK RACE</strong><small>Start with a three-lap race against five AI drivers.</small><b>SET UP QUICK RACE ›</b></button>'+
 '<button data-mode="circuit" class="kx-mode-card mode-available"><span class="mode-state">5 AI DRIVERS</span><strong>CIRCUIT RACING</strong><small>Choose a track, race length, weather and five AI opponents.</small><b>RACE SETUP ›</b></button>'+
 '<button data-mode="time-trial" class="kx-mode-card mode-available"><span class="mode-state">SOLO</span><strong>TIME TRIAL</strong><small>Race alone against the clock and beat your personal best.</small><b>SET A LAP TIME ›</b></button>'+
 '<button data-mode="sprint" class="kx-mode-card mode-available"><span class="mode-state">CITY RACE</span><strong>STREET SPRINT</strong><small>Race through six city checkpoints against two AI drivers.</small><b>START SPRINT ›</b></button>'+
 '<button data-mode="story" class="kx-mode-card mode-available"><span class="mode-state">CAMPAIGN</span><strong>STORY CAMPAIGN</strong><small>Choose unlocked missions, outrun police and complete city objectives.</small><b>ENTER CAMPAIGN ›</b></button>'+
 '<button data-mode="freeroam" class="kx-mode-card mode-available"><span class="mode-state">OPEN WORLD</span><strong>FREE ROAM</strong><small>Drive anywhere in the city. No race or mission required.</small><b>ENTER CITY ›</b></button>'+
 '<button data-mode="practice" class="kx-mode-card mode-available"><span class="mode-state">DRIVER TRAINING</span><strong>PRACTICE</strong><small>Improve your steering, braking and car control.</small><b>START PRACTICE ›</b></button>'+
 '<button data-mode="online" class="kx-mode-card mode-online"><span class="mode-state">ONLINE</span><strong>ONLINE ROOMS</strong><small>Sign in to meet and drive with other players online.</small><b>CONNECT ONLINE ›</b></button>'+
 '<button data-mode="drift" class="kx-mode-card mode-available"><span class="mode-state">60-SECOND CHALLENGE</span><strong>DRIFT ATTACK</strong><small>Build drift points with speed, steering angle and handbrake control before the clock runs out.</small><b>START DRIFT ATTACK ›</b></button><button data-mode="drag" class="kx-mode-card mode-available"><span class="mode-state">233-METRE CITY STRIP</span><strong>DRAG RACING</strong><small>Launch hard, hold the straight and race two AI drivers through six checkpoints.</small><b>START DRAG RACE ›</b></button><button data-mode="championship" class="kx-mode-card mode-available"><span class="mode-state">3-ROUND SERIES</span><strong>CHAMPIONSHIP</strong><small>Three consecutive street rounds. Points are awarded by finishing position; the overall winner takes the title.</small><b>ENTER CHAMPIONSHIP ›</b></button><button data-mode="seasonal" class="kx-mode-card mode-available"><span class="mode-state">ROTATING WEEKLY CHALLENGE</span><strong>SEASONAL EVENT</strong><small>Complete this week’s city sprint challenge. Your result and personal best are saved on this device.</small><b>ENTER WEEKLY EVENT ›</b></button>'+
 '<button class="profile-back" data-mode="back">BACK TO MAIN MENU</button></section>';
}
let cityChallengeType="sprint",driftChallengeTime=0,driftChallengeScore=0,driftBestCombo=0,driftCombo=0,championshipRound=0,championshipPoints=0,championshipResults=[],seasonalBest=Number(localStorage.getItem("kxic-seasonal-best")||0);
function startDriftAttack(){sprintResultPanel.classList.add("hidden");clearCircuitRace();raceActive=false;raceGates.forEach(g=>g.enabled=false);activeCityMode="drift";cityChallengeType="drift";driftChallengeTime=60;driftChallengeScore=0;driftBestCombo=0;driftCombo=0;speed=0;lateralSpeed=0;heading=0;steeringAngle=0;car.setPosition(0,.18,19);car.setEulerAngles(0,0,0);raceStatusLabel.textContent="DRIFT ATTACK • 60.0s • SCORE 0";hideGarage();}
function startCityDrag(){sprintResultPanel.classList.add("hidden");clearCircuitRace();raceActive=false;raceGates.forEach(g=>g.enabled=false);activeCityMode="drag";cityChallengeType="drag";car.setPosition(0,.18,19);car.setEulerAngles(0,0,0);heading=0;speed=0;lateralSpeed=0;raceCheckpoint=0;raceStart=0;raceCountdownEnd=performance.now()+4000;resetRaceOpponents();raceGates[0].enabled=true;raceActive=true;raceStatusLabel.textContent="DRAG RACING • 233M CITY STRIP";hideGarage();}
function startChampionshipRound(){sprintResultPanel.classList.add("hidden");clearCircuitRace();raceActive=false;raceGates.forEach(g=>g.enabled=false);activeCityMode="championship";cityChallengeType="championship";car.setPosition(0,.18,19);car.setEulerAngles(0,0,0);heading=0;speed=0;lateralSpeed=0;raceCheckpoint=0;raceStart=0;raceCountdownEnd=performance.now()+4000;resetRaceOpponents();raceGates[0].enabled=true;raceActive=true;raceStatusLabel.textContent="CHAMPIONSHIP • ROUND "+(championshipRound+1)+"/3";hideGarage();}
function startChampionship(){championshipRound=0;championshipPoints=0;championshipResults=[];startChampionshipRound();}
function startSeasonalEvent(){const week=new Date();const weekKey=week.getUTCFullYear()+"-W"+Math.ceil((((Date.UTC(week.getUTCFullYear(),week.getUTCMonth(),week.getUTCDate())-Date.UTC(week.getUTCFullYear(),0,1))/86400000)+new Date(Date.UTC(week.getUTCFullYear(),week.getUTCMonth(),week.getUTCDate())).getUTCDay()+1)/7);const done=localStorage.getItem("kxic-seasonal-done");cityChallengeType="seasonal";activeCityMode="seasonal";startStreetSprint();}
async function startStreetSprint(){
 sprintResultPanel.classList.add("hidden");
 clearCircuitRace();raceActive=false;raceGates.forEach(gate=>gate.enabled=false);
 activeCityMode="sprint";
 await requestLandscapeMode();
 raceActive=false;raceGates.forEach(gate=>gate.enabled=false);
 car.setPosition(0,.18,19);car.setEulerAngles(0,0,0);
 heading=0;speed=0;lateralSpeed=0;steeringAngle=0;handbrakeActive=false;
 raceCheckpoint=0;raceStart=0;raceCountdownEnd=performance.now()+4000;
 resetRaceOpponents();raceGates[0].enabled=true;
 raceActive=true;raceStatusLabel.textContent="STREET SPRINT • GET READY";
 hideGarage();
}
function renderStoryCampaignHub(){
 const progress=Math.max(0,Number(localStorage.getItem("kxic-story-progress")||0));
 mainMenu.classList.remove("profile-view");
 mainMenu.querySelector("#kx-menu-caption").textContent="STORY CAMPAIGN • "+Math.min(progress,storyMissions.length)+" / "+storyMissions.length+" COMPLETED";
 mainMenu.querySelector("#kx-menu-actions").innerHTML='<section class="kx-mode-hub story-mode-hub">'+storyMissions.map((mission,index)=>{const unlocked=index<=progress;const completed=index<progress;return '<button data-story-mission="'+index+'" class="kx-mode-card '+(unlocked?"mode-available":"mode-locked")+'" '+(unlocked?"":"disabled")+'><span class="mode-state">'+(completed?"COMPLETED":unlocked?"UNLOCKED":"LOCKED")+'</span><strong>'+mission.title+'</strong><small>'+mission.brief+'</small><b>'+(completed?"REPLAY MISSION":unlocked?"START MISSION":"COMPLETE PREVIOUS MISSION FIRST")+'</b></button>'}).join("")+'<button class="profile-back" data-mode="modes-back">BACK TO GAME MODES</button></section>';
}
function renderGameSettings(){
 const actions=mainMenu.querySelector("#kx-menu-actions");
 const quality=localStorage.getItem("kxic-quality")||initialGraphicsQuality;
 const volume=Math.round(gameMasterVolume*100);
 const option=(label,value,current,action)=>'<button type="button" class="settings-choice '+(value===current?"is-selected":"")+'" data-menu="'+action+'" data-value="'+value+'" aria-pressed="'+(value===current?'true':'false')+'"><strong>'+label+'</strong>'+(value===current?'<small>SELECTED</small>':'')+'</button>';
 mainMenu.classList.remove("profile-view");
 mainMenu.querySelector("#kx-menu-caption").textContent="PERSONALISE YOUR DRIVE";
 actions.innerHTML=
 '<section class="kx-settings-panel">'+
 '<div class="settings-section"><div class="settings-section-heading"><strong>AUDIO</strong><small>GAME SOUND AND VOLUME</small></div>'+
 '<div class="settings-audio-row"><div><strong>GAME SOUND</strong><small>'+(audioEnabled?"Sound is on":"Sound is muted")+'</small></div><button type="button" class="settings-toggle '+(audioEnabled?"is-on":"")+'" data-menu="sound" aria-pressed="'+audioEnabled+'">'+(audioEnabled?"ON":"OFF")+'</button></div>'+
 '<label class="settings-volume"><span><strong>MASTER VOLUME</strong><b id="settings-volume-value">'+volume+'%</b></span><input id="settings-master-volume" type="range" min="0" max="100" step="1" value="'+volume+'" aria-label="Master volume"></label></div>'+
 '<div class="settings-section"><div class="settings-section-heading"><strong>DRIVING</strong><small>CAMERA AND TOUCH CONTROLS</small></div>'+
 '<div class="settings-setting-block"><strong>CAMERA VIEW</strong><div class="settings-choice-grid">'+option("NORMAL","chase",cameraMode,"setting-camera")+option("FAR","far",cameraMode,"setting-camera")+option("BONNET","bonnet",cameraMode,"setting-camera")+option("COCKPIT","cockpit",cameraMode,"setting-camera")+'</div></div>'+
 '<div class="settings-setting-block"><strong>STEERING CONTROL</strong><div class="settings-choice-grid">'+option("ARROWS","arrows",steeringMode,"setting-steering")+option("WHEEL","wheel",steeringMode,"setting-steering")+'</div></div></div>'+
 '<div class="settings-section"><div class="settings-section-heading"><strong>GRAPHICS</strong><small>VISUAL QUALITY AND PERFORMANCE</small></div>'+
 '<div class="settings-choice-grid">'+option("PERFORMANCE","performance",quality,"setting-quality")+option("BALANCED","balanced",quality,"setting-quality")+option("HIGH","high",quality,"setting-quality")+'</div>'+
 '<p class="settings-help">Performance prioritises smoother play. High increases visual detail and rendering cost.</p></div>'+
 '<div class="settings-section settings-online-section"><div class="settings-section-heading"><strong>MULTIPLAYER</strong><small>ONLINE ROOMS AND VOICE CHAT</small></div><p class="settings-help">Sign in, join a shared city room, chat with other drivers and enable live voice.</p><button type="button" class="settings-online-button" data-menu="online">OPEN MULTIPLAYER ›</button></div>'+
 '<div class="settings-actions"><button type="button" class="settings-reset" data-menu="settings-reset">RESET SETTINGS</button><button type="button" class="settings-back" data-menu="back">BACK TO MENU</button></div>'+
 '</section>';
}
function showMainMenu(){
  exitGarageShowroom();gamePaused=true;gameOverlay.classList.add("hidden");
  document.body.classList.add("kx-menu-active");
  mainMenu.classList.remove("profile-view");
  gameOverlay.classList.remove("race-setup-mode");raceSetup.hidden=true;raceMenuReturn.hidden=true;
  mainMenu.classList.remove("hidden");
  mainMenu.querySelector("#kx-menu-caption").textContent="THE STREETS ARE YOURS.";
  mainMenu.querySelector("#kx-menu-actions").innerHTML='<button class="menu-primary" data-menu="explore"><strong>FREE ROAM</strong><small>Explore Nova City at your own pace.</small><b aria-hidden="true">›</b></button><button data-menu="race"><strong>RACE</strong><small>Choose a circuit and compete against AI drivers.</small><b aria-hidden="true">›</b></button><button data-menu="garage"><strong>GARAGE</strong><small>Choose a car and customise its appearance.</small><b aria-hidden="true">›</b></button><button data-menu="settings"><strong>SETTINGS</strong><small>Game and audio preferences</small><b aria-hidden="true">›</b></button><button data-menu="profile"><strong>DRIVER PROFILE</strong><small>View your level, race records and achievements.</small><b aria-hidden="true">›</b></button>';
}
mainMenu.addEventListener("click",event=>{
  const modeButton=event.target.closest("[data-mode]");
  if(modeButton){
   const mode=modeButton.dataset.mode;
   if(mode==="circuit"||mode==="time-trial"){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");showRaceSetup(mode);return}
   if(mode==="quick"){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");showRaceSetup("circuit");return}
   if(["sprint","seasonal"].includes(mode)){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");if(mode==="seasonal")startSeasonalEvent();else{cityChallengeType="sprint";startStreetSprint()}return}
   if(mode==="drift"){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");startDriftAttack();return}
   if(mode==="drag"){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");startCityDrag();return}
   if(mode==="championship"){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");startChampionship();return}
   if(mode==="freeroam"||mode==="practice"){activeCityMode=mode;mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");gameOverlay.querySelector("#start-drive").click();return}
   if(mode==="story"){renderStoryCampaignHub();return}
   if(mode==="online"){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");onlinePanel.classList.remove("hidden");return}
   if(mode==="modes-back"){renderGameModeHub();return}
   if(mode==="back"){showMainMenu();return}
  }

  const storyButton=event.target.closest("[data-story-mission]");
  if(storyButton){const index=Number(storyButton.dataset.storyMission);mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");requestLandscapeMode().then(()=>startStoryMission(index));return}
  const avatarButton=event.target.closest("[data-profile-avatar]");
  if(avatarButton){
   playerProfileStore.avatar=avatarButton.dataset.profileAvatar;
   try{localStorage.setItem("kxic-player-avatar",playerProfileStore.avatar)}catch{}
   renderPlayerProfile();return;
  }
  const favouriteButton=event.target.closest("[data-profile-favourite]");
  if(favouriteButton){
   playerProfileStore.favouriteVehicle=selectedVehicle.id;
   try{localStorage.setItem("kxic-favourite-vehicle",selectedVehicle.id)}catch{}
   renderPlayerProfile();return;
  }
  const saveProfile=event.target.closest("[data-profile-save]");
  if(saveProfile){
   const field=mainMenu.querySelector("#profile-player-name");
   const name=(field?.value||"").trim().replace(/\s+/g," ").slice(0,20);
   if(!name){field?.focus();return}
   playerProfileStore.name=name;
   try{localStorage.setItem("kxic-player-name",name)}catch{}
   renderPlayerProfile();return;
  }
  const button=event.target.closest("[data-menu]");if(!button)return;
  const action=button.dataset.menu;
  const actions=mainMenu.querySelector("#kx-menu-actions");
  if(action==="profile"){renderPlayerProfile()}
  else if(action==="back"){showMainMenu()}
  else if(action==="garage"){
   mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");showGarage("CITY GARAGE","Choose your vehicle and customise your ride.");
   const oldBack=gameOverlay.querySelector("#return-main-menu");if(oldBack)oldBack.remove();
   const back=document.createElement("button");back.id="return-main-menu";back.className="secondary-action";back.textContent="MAIN MENU";
   gameOverlay.querySelector(".panel-actions").appendChild(back);
   back.addEventListener("click",()=>{back.remove();showMainMenu()},{once:true});
  }else if(action==="online"){
   openAccount();
  }else if(action==="settings"){
   renderGameSettings();
  }else if(action==="sound"){
   utilityBar.querySelector("#audio-toggle").click();
   renderGameSettings();
  }else if(action==="camera"||action==="steering"||action==="quality"){
   renderGameSettings();
  }else if(action==="setting-camera"){
   const next=button.dataset.value;
   if(["chase","far","bonnet","cockpit"].includes(next)){
    cameraMode=next;persistCameraMode();syncCameraButton();
   }
   renderGameSettings();
  }else if(action==="setting-steering"){
   const next=button.dataset.value;
   if(["arrows","wheel"].includes(next)){
    setSteeringMode(next);try{localStorage.setItem("kxic-steering",next)}catch{}
   }
   renderGameSettings();
  }else if(action==="setting-quality"){
   const next=button.dataset.value;
   if(["performance","balanced","high"].includes(next)){
    try{localStorage.setItem("kxic-quality",next)}catch{}
    applyGraphicsQuality(next);
   }
   renderGameSettings();
  }else if(action==="settings-reset"){
   const recommended=lowEndMobile?"performance":"balanced";
   cameraMode="chase";persistCameraMode();syncCameraButton();
   setSteeringMode("arrows");try{localStorage.setItem("kxic-steering","arrows")}catch{}
   try{localStorage.setItem("kxic-quality",recommended)}catch{}
   applyGraphicsQuality(recommended);
   setGameMasterVolume(.8);
   audioPreferenceEnabled=true;try{localStorage.setItem("kxic-audio-enabled","true")}catch{}
   if(!audioEnabled){try{initialiseVehicleAudio()}catch{}}
   renderGameSettings();
  }else if(action==="back"){showMainMenu()}
  else if(action==="explore"){mainMenu.classList.add("hidden");document.body.classList.remove("kx-menu-active");gameOverlay.querySelector("#start-drive").click()}
  else if(action==="race"){renderGameModeHub()}
});
 
mainMenu.addEventListener("input",event=>{
 if(event.target?.id!=="settings-master-volume")return;
 const value=Math.max(0,Math.min(100,Number(event.target.value)||0))/100;
 setGameMasterVolume(value);
 const output=mainMenu.querySelector("#settings-volume-value");
 if(output)output.textContent=Math.round(value*100)+"%";
});
let introFinished=false,introTimers=[],openingCinematicActive=false,openingFlightElapsed=0;
function updateOpeningFlight(dt){
 if(!openingCinematicActive)return;
 openingFlightElapsed+=dt;
 const t=openingFlightElapsed;
 let from,to,target,fov;
 if(t<2.2){
  const p=Math.min(1,t/2.2);from=[-108,46,-92];to=[-48,20,-38];target=[0,5,0];fov=72;
  const ease=p*p*(3-2*p);camera.setPosition(from[0]+(to[0]-from[0])*ease,from[1]+(to[1]-from[1])*ease,from[2]+(to[2]-from[2])*ease);
 }else if(t<4.7){
  const p=Math.min(1,(t-2.2)/2.5);from=[74,28,-34];to=[22,10,8];target=[0,2,12];fov=68;
  const ease=p*p*(3-2*p);camera.setPosition(from[0]+(to[0]-from[0])*ease,from[1]+(to[1]-from[1])*ease,from[2]+(to[2]-from[2])*ease);
 }else{
  const p=Math.min(1,(t-4.7)/2.2);from=[11,4.8,8];to=[7.2,3.1,12.2];target=[0,.85,19];fov=54;
  const ease=p*p*(3-2*p);camera.setPosition(from[0]+(to[0]-from[0])*ease,from[1]+(to[1]-from[1])*ease,from[2]+(to[2]-from[2])*ease);
 }
 camera.camera.fov+=(fov-camera.camera.fov)*(1-Math.exp(-3.5*dt));
 camera.lookAt(...target);
}
function finishOpeningCinematic(){
 if(introFinished)return;
 introFinished=true;
 openingCinematicActive=false;
 introTimers.forEach(timer=>clearTimeout(timer));
 introTimers=[];
 // Hard hand-off: remove the full-screen intro layer instead of relying on
 // a CSS fade/visibility transition that can leave Android browsers black.
 openingScene.remove();
 // Restore a known, unobstructed world camera before presenting the menu.
 camera.setPosition(0,5.2,29);
 camera.camera.fov=68;
 smoothedCameraAim.set(0,.9,19);
 camera.lookAt(smoothedCameraAim);
 showMainMenu();
 gameOverlay.classList.add("hidden");
 gamePaused=true;
 mainMenu.classList.remove("hidden");
 mainMenu.style.position="fixed";
 mainMenu.style.inset="0";
 mainMenu.style.zIndex="100001";
}
async function unlockIntroAudio(){
 try{
  initialiseVehicleAudio();
  if(audioContext?.state==="suspended")await audioContext.resume();
  playAudioCue(92,.7,"sawtooth",.18);
  startMenuSoundscape();
  utilityBar.querySelector("#audio-toggle").textContent="SOUND: ON";
 }catch(error){
  console.warn("KENNIX intro audio could not start:",error);
 }
}
openingScene.querySelector("#opening-start").addEventListener("click",()=>{
 unlockIntroAudio();
 beginOpeningCinematic();
});
openingScene.querySelector("#opening-skip").addEventListener("click",finishOpeningCinematic);
// Delegated UI feedback covers buttons in every dynamically-created game panel.
document.addEventListener("click",event=>{
 const button=event.target.closest("button,[role='button'],[data-menu]");
 if(!button||button.disabled||button.id==="audio-toggle")return;
 // The first real player interaction unlocks browser audio. This means
 // tapping Skip, a menu option, or any other game control also starts the
 // opening score; players do not have to find a separate sound button first.
 if(!audioEnabled&&audioPreferenceEnabled){
  try{initialiseVehicleAudio();}catch(error){
   console.warn("KENNIX audio could not be unlocked:",error);
  }
 }
 if(audioEnabled)playUiTap();
},true);
function setIntroBeat(copy,phase){
 openingScene.querySelector("#opening-cinematic-copy").textContent=copy;
 openingScene.dataset.phase=phase;
 openingScene.classList.toggle("opening-title-hold",phase==="title");
 const welcome=openingScene.querySelector("#opening-welcome");
 welcome.classList.toggle("opening-copy-away",phase!=="brand");
 openingScene.classList.remove("beat-change");void openingScene.offsetWidth;openingScene.classList.add("beat-change");
}
function beginOpeningCinematic(){
 if(openingScene.dataset.playing==="1")return;
 openingScene.dataset.playing="1";
 openingScene.classList.add("opening-ready");
 openingCinematicActive=true;
 openingFlightElapsed=0;
 openingScene.querySelector("#intro-start-prompt").classList.add("intro-prompt-hidden");
 openingScene.querySelector("#opening-skip").hidden=false;
 setIntroBeat("A WORLD WITHOUT LIMITS","brand");
 introTimers.push(setTimeout(()=>setIntroBeat("KENNIX: INFINITE CITY","title"),2600));
 introTimers.push(setTimeout(()=>setIntroBeat("THE CITY IS YOURS","final"),5000));
 introTimers.push(setTimeout(finishOpeningCinematic,7400));
}
// Intro waits for the player's TAP TO START gesture before moving the camera or starting audio.

const steeringModeButton=controls.querySelector(".steering-mode");
const steeringWheelControl=controls.querySelector(".steering-wheel-control");
const steeringArrows=controls.querySelector(".steering-arrows");
let steeringMode=localStorage.getItem("kxic-steering")==="wheel"?"wheel":"arrows",wheelSteeringInput=0;
function setSteeringMode(mode){
  steeringMode=mode;
  steeringModeButton.textContent=mode==="wheel"?"STEERING: WHEEL":"STEERING: ARROWS";
  steeringWheelControl.hidden=mode!=="wheel";
  steeringArrows.hidden=mode!=="arrows";
  wheelSteeringInput=0;
  steeringWheelControl.style.setProperty("--wheel-turn","0deg");
  steeringWheelControl.setAttribute("aria-valuenow","0");
}
steeringModeButton.addEventListener("click",()=>{setSteeringMode(steeringMode==="wheel"?"arrows":"wheel");try{localStorage.setItem("kxic-steering",steeringMode)}catch{}});
function updateVirtualWheel(e){
  const rect=steeringWheelControl.getBoundingClientRect();
  const centerX=rect.left+rect.width/2;
  const radius=rect.width*.43;
  wheelSteeringInput=Math.max(-1,Math.min(1,(e.clientX-centerX)/radius));
  steeringWheelControl.style.setProperty("--wheel-turn",(wheelSteeringInput*135)+"deg");
  steeringWheelControl.setAttribute("aria-valuenow",String(Math.round(wheelSteeringInput*100)));
}
steeringWheelControl.addEventListener("pointerdown",e=>{e.preventDefault();wheelPointerId=e.pointerId;steeringWheelControl.setPointerCapture(e.pointerId);updateVirtualWheel(e)});
steeringWheelControl.addEventListener("pointermove",e=>{if(steeringWheelControl.hasPointerCapture(e.pointerId))updateVirtualWheel(e)});
let wheelPointerId=null;
const releaseWheel=()=>{
 const pointerId=wheelPointerId;wheelPointerId=null;
 wheelSteeringInput=0;steeringWheelControl.style.setProperty("--wheel-turn","0deg");steeringWheelControl.setAttribute("aria-valuenow","0");
 if(pointerId!==null){try{if(steeringWheelControl.hasPointerCapture(pointerId))steeringWheelControl.releasePointerCapture(pointerId)}catch{}}
};
resetVirtualWheel=releaseWheel;
steeringWheelControl.addEventListener("pointerup",releaseWheel);
steeringWheelControl.addEventListener("pointercancel",releaseWheel);
steeringWheelControl.addEventListener("lostpointercapture",releaseWheel);
steeringWheelControl.addEventListener("keydown",event=>{
 if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight"&&event.key!=="Home")return;
 event.preventDefault();
 wheelSteeringInput=event.key==="Home"?0:clamp(wheelSteeringInput+(event.key==="ArrowLeft"?.12:-.12),-1,1);
 steeringWheelControl.style.setProperty("--wheel-turn",(wheelSteeringInput*135)+"deg");
 steeringWheelControl.setAttribute("aria-valuenow",String(Math.round(wheelSteeringInput*100)));
});
mobileTouchBindings=bindTouchControls(controls.querySelectorAll("button[data-control]"),held,{
 onToggle(id,button){
  if(id==="hazards"){hazardLights=!hazardLights;button.classList.toggle("is-active",hazardLights);return true;}
  if(id==="signal-left"||id==="signal-right"){
   manualIndicatorSide=manualIndicatorSide===(id==="signal-left"?-1:1)?0:(id==="signal-left"?-1:1);
   controls.querySelectorAll('[data-control^="signal-"]').forEach(signal=>signal.classList.toggle("is-active",signal.dataset.control===(manualIndicatorSide<0?"signal-left":"signal-right")));
   return true;
  }
  return false;
 }
});
setSteeringMode(steeringMode);

let speed = 0;                 // metres per second; forward is negative Z
let lateralSpeed = 0;          // sideways slip, damped by tyre grip
let bodyPitch = 0;              // subtle chassis pitch from acceleration and braking
let bodyRoll = 0;               // damped chassis lean from lateral tyre load
let heading = 0;
let steeringAngle = 0;
let handbrakeActive = false;
let hazardLights = false;
let manualIndicatorSide=0;
let signalTimer = 0;
let skidMarkTimer = 0;
const skidMarks = [];
const skidMarkMaterial = makeMat([0.018,0.02,0.022],0.05,0.9);
function addSkidMarks(position,forwardX,forwardZ,rightX,rightZ){
 for(const side of [-1,1]){
  const mark=block("Tyre skid mark",[position.x-forwardX*1.45+rightX*side*.72,.035,position.z-forwardZ*1.45+rightZ*side*.72],[.085,.012,.78],skidMarkMaterial);
  mark.setEulerAngles(0,heading,0);skidMarks.push(mark);
 }
 while(skidMarks.length>100){const oldest=skidMarks.shift();oldest.destroy()}
}
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const speedValue = document.querySelector("#speed-value");
const gearValue = document.querySelector("#gear-value");
const frontWheels = wheels.slice(0, 2);
const rearWheels = wheels.slice(2);

function isDown(...names) {
  return names.some(name => keys.has(name) || held.has(name));
}

function updateDrivingCamera(position, headingRadians, forwardSign, speedRatio, dt, steeringAnchor=null) {
  const forwardX=Math.sin(headingRadians),forwardZ=forwardSign*Math.cos(headingRadians);
  const backX=-forwardX,backZ=-forwardZ;
  const cameraPosition=camera.getPosition();
  let targetPosition,targetAim,targetFov=63+speedRatio*4.5,followRate=6.5,aimRate=8;
  if(cameraMode==="cockpit"){
    // Place the camera at driver eye height, just behind the steering rim.
    // The anchor comes from the active vehicle's real steering-wheel transform,
    // so imported cars and the procedural fallback share the same view logic.
    const anchor=steeringAnchor||new pc.Vec3(position.x+(forwardSign<0?-.43:.4),position.y+.98,position.z);
    const steerLook=clamp(steeringAngle/32,-1,1);
    const headBob=clamp(bodyPitch*.16,-.035,.035);
    targetPosition=new pc.Vec3(
      anchor.x+backX*.29-forwardX*steerLook*.035,
      anchor.y+.235+headBob,
      anchor.z+backZ*.29-forwardZ*steerLook*.035
    );
    // Keep the wheel and upper dashboard in the lower field of view while
    // looking far enough down the road to judge braking points and corners.
    targetAim=new pc.Vec3(
      anchor.x+forwardX*4.2+steerLook*.24,
      anchor.y-.075,
      anchor.z+forwardZ*4.2
    );
    targetFov=68+speedRatio*2.5;followRate=15;aimRate=11;
  }else if(cameraMode==="bonnet"){
    targetPosition=new pc.Vec3(position.x+forwardX*1.18,position.y+1.38,position.z+forwardZ*1.18);
    targetAim=new pc.Vec3(position.x+forwardX*12,position.y+1.22,position.z+forwardZ*12);
    targetFov=70;followRate=10;
  }else{
    const distance=cameraMode==="far"?16+speedRatio*3:10.8+speedRatio*2;
    const height=cameraMode==="far"?6.1+speedRatio*.4:4.25+speedRatio*.55;
    targetPosition=new pc.Vec3(position.x+backX*distance,position.y+height,position.z+backZ*distance);
    targetAim=new pc.Vec3(position.x+forwardX*(cameraMode==="far"?6:5.2),position.y+1.05,position.z+forwardZ*(cameraMode==="far"?6:5.2));
    followRate=cameraMode==="far"?5.2:6.5;
  }
  cameraPosition.lerp(cameraPosition,targetPosition,1-Math.exp(-followRate*dt));
  camera.setPosition(cameraPosition);
  camera.camera.fov+=(targetFov-camera.camera.fov)*(1-Math.exp(-3.2*dt));
  smoothedCameraAim.lerp(smoothedCameraAim,targetAim,1-Math.exp(-aimRate*dt));
  camera.lookAt(smoothedCameraAim);
}



app.on("update", dt => {
  mobileResolutionController.update(dt);
  // Clamp long background-tab frames so physics cannot jump through geometry
  // when Android resumes the game after a pause or tab suspension.
  dt=Math.min(Math.max(dt,0),0.05);
  const currentCarPosition=car.getPosition();
  connectedWorld.update(currentCarPosition);
  // Smooth network snapshots instead of teleporting remote cars at each packet.
  for(const [driverId,driver] of remoteDrivers){
   if(!driver.remoteInitialised||!driver.remoteTargetPosition)continue;
   if(performance.now()-(driver.remoteLastSeen||0)>6000){
    driver.destroy();remoteDrivers.delete(driverId);continue;
   }
   const current=driver.getPosition();
   current.lerp(current,driver.remoteTargetPosition,1-Math.exp(-dt*11));
   driver.setPosition(current);
   const angles=driver.getEulerAngles();
   const delta=((driver.remoteTargetHeading-angles.y+540)%360)-180;
   driver.setEulerAngles(angles.x,angles.y+delta*(1-Math.exp(-dt*10)),angles.z);
  }
  for(const tree of destructibleTreeColliders){
    if(tree.broken){
      tree.age+=dt;tree.angularVelocity=Math.max(0,tree.angularVelocity-155*dt);
      tree.tilt=Math.min(78,tree.tilt+tree.angularVelocity*dt);
      tree.entity.setEulerAngles(tree.tilt,0,tree.tilt*.08);
      if(tree.age>18&&Math.hypot(currentCarPosition.x-tree.x,currentCarPosition.z-tree.z)>30){
        tree.broken=false;tree.age=0;tree.tilt=0;tree.angularVelocity=0;tree.entity.setEulerAngles(0,0,0);
      }
    }
  }
  for(const prop of breakableStreetProps){
    if(prop.broken){
      prop.age+=dt;
      // Angular momentum carries the prop over; gravity and damping settle it
      // naturally instead of snapping instantly to a fixed angle.
      prop.angularVelocity=Math.max(0,prop.angularVelocity-210*dt);
      prop.tilt=Math.min(prop.kind==="sign"?82:58,prop.tilt+prop.angularVelocity*dt*prop.fallDirection);
      prop.root.setEulerAngles(prop.tilt,prop.baseYaw,prop.kind==="barrier"?prop.tilt*.12:0);
      if(prop.age>prop.resetAfter&&Math.hypot(currentCarPosition.x-prop.x,currentCarPosition.z-prop.z)>45){
        prop.broken=false;prop.age=0;prop.tilt=0;prop.roll=0;prop.angularVelocity=0;
        prop.root.setEulerAngles(0,prop.baseYaw,0);
      }
    }
  }
  for(let i=temporaryDebris.length-1;i>=0;i--){
    const debris=temporaryDebris[i];debris.life+=dt;
    const pos=debris.entity.getPosition();
    debris.vy-=9.8*dt;
    pos.x+=debris.vx*dt;pos.y+=debris.vy*dt;pos.z+=debris.vz*dt;
    if(pos.y<.12){pos.y=.12;debris.vy=Math.abs(debris.vy)*.28;debris.vx*=.68;debris.vz*=.68}
    debris.entity.setPosition(pos);
    const angles=debris.entity.getEulerAngles();
    debris.entity.setEulerAngles(angles.x+debris.spin*dt,angles.y+debris.spin*.6*dt,angles.z+debris.spin*.4*dt);
    if(debris.life>debris.ttl){debris.entity.destroy();temporaryDebris.splice(i,1)}
  }
  for(const lamp of streetLights){
    if(lamp.broken){
      lamp.tilt=Math.min(1,lamp.tilt+dt*1.8);
      lamp.root.setEulerAngles(0,0,lamp.side*lamp.tilt*82);
      lamp.resetTimer+=dt;
      if(lamp.resetTimer>3&&Math.hypot(currentCarPosition.x-lamp.x,currentCarPosition.z-lamp.z)>85){
        lamp.broken=false;lamp.tilt=0;lamp.resetTimer=0;
        lamp.root.setEulerAngles(0,0,0);lamp.glow.enabled=true;
      }
    }
  }
  if(openingCinematicActive){updateOpeningFlight(dt);return;}
  if(gamePaused)return;
  if(circuitRace){
    if(raceActive){
      const steer=-Math.max(-1,Math.min(1,wheelSteeringInput+(isDown("a","arrowleft","left")?-1:0)+(isDown("d","arrowright","right")?1:0)));
      const throttle=isDown("w","arrowup","gas")?1:0;
      const brake=isDown("s","arrowdown","brake")?1:0;
      const previousEventCount=circuitRace.events.length;
      stepRace(circuitRace,dt,{throttle,brake,steer});
      const newRaceEvents=circuitRace.events.slice(previousEventCount);
      const playerCar=circuitRace.cars.find(item=>item.isPlayer);
      for(const event of newRaceEvents){if(raceProcessedEvents.has(event))continue;raceProcessedEvents.add(event);if(event.type==="vehicle-critical"){raceDamageWarning.textContent="ENGINE CRITICAL • EXPLOSION IMMINENT";raceDamageWarning.classList.add("critical");}if(event.type==="vehicle-destroyed")triggerRaceExplosion(playerCar);}
      updateRaceDamageEffects(playerCar,dt);
      if(circuitRace.phase==="destroyed")renderCircuitRaceHud();
      if(audioEnabled&&audioContext&&engineOscillator){
        const playerCar=circuitRace.cars.find(item=>item.isPlayer);
        const speedRatio=Math.min(1,(playerCar?.speed||0)/58);
        engineOscillator.frequency.setTargetAtTime(52+speedRatio*118+(circuitRace.phase==="grid"?22+Math.sin(circuitRace.elapsed*12)*18:(throttle?18:0)),audioContext.currentTime,.055);
        engineFilter.frequency.setTargetAtTime(260+speedRatio*1250,audioContext.currentTime,.08);
        engineGain.gain.setTargetAtTime(raceActive?.045+speedRatio*.11:0,audioContext.currentTime,.09);
        if(circuitRace.events.slice(previousEventCount).some(event=>event.type==="collision"))playAudioCue(105,.22,"triangle",.065);
      }
      updateCircuitVehicles(circuitVisuals,circuitRace,dt);
      updateCircuitSignals(circuitScene,circuitRace.elapsed);
      updateCircuitAtmosphere(circuitScene,circuitRace.elapsed,playerCar);
      updateCityPedestrians(circuitScene,circuitRace,dt);
      if(audioEnabled&&audioContext&&tireSquealGain){
        const slip=clamp(Math.abs(playerCar?.lateralVelocity||0)/7+(playerCar?.handbrake ? .42 : 0),0,1);
        tireSquealOsc.frequency.setTargetAtTime(760+slip*980,audioContext.currentTime,.04);
        tireSquealGain.gain.setTargetAtTime(slip>.14 ? .035+slip*.055 : 0,audioContext.currentTime,.06);
      }
      if(playerCar){
        // The open-world speedometer update is skipped during circuit races,
        // so keep the shared dashboard synced to the actual race vehicle.
        if(speedValue)speedValue.textContent=Math.round(Math.max(0,playerCar.speed||0)*3.6).toString().padStart(3,"0");
        if(gearValue)gearValue.textContent=(playerCar.speed||0)>.6?"D":(playerCar.speed||0)<-.6?"R":"N";
        const playerVisual=circuitVisuals?.vehicles.find(item=>item.car.isPlayer)?.visual;
        const steeringAnchor=playerVisual?.steeringWheel?.getPosition?.()||null;
        const speedRatio=Math.min(1,Math.abs(playerCar.speed||0)/58);
        if(circuitRace.phase==="grid"&&cameraMode==="chase"){
         const sweep=Math.sin(circuitRace.elapsed*1.15)*2.1;
         const distance=13-circuitRace.elapsed*.8;
         camera.setPosition(playerCar.x-Math.sin(playerCar.heading)*distance+Math.cos(playerCar.heading)*sweep,5.1+Math.sin(circuitRace.elapsed*1.7)*.35,playerCar.z-Math.cos(playerCar.heading)*distance-Math.sin(playerCar.heading)*sweep);
         camera.lookAt(playerCar.x,1.05,playerCar.z);
        }else{
         // Let the player-selected camera work during the starting countdown too.
         updateDrivingCamera({x:playerCar.x,y:.04,z:playerCar.z},playerCar.heading,1,speedRatio,dt,steeringAnchor);
        }
      }
      circuitRaceHudClock+=dt;
      if(circuitRaceHudClock>.08){circuitRaceHudClock=0;renderCircuitRaceHud()}
    }else if(raceExplosion?.active){
      updateRaceDamageEffects(circuitRace.cars.find(item=>item.isPlayer),dt);
    }
    return;
  }
  const posForStation=car.getPosition();
  const station=fuelStations.find(item=>Math.hypot(posForStation.x-item.x,posForStation.z-item.z)<15);
  refuelButton.hidden=!station;
  if(station)refuelButton.textContent=fuel>=99.5?"TANK FULL":"REFUEL AT "+station.label;
  fuelLabel.textContent="FUEL "+Math.round(fuel)+"%";
  const forward = isDown("w", "arrowup", "gas");
  const reverse = isDown("s", "arrowdown", "brake");
  const left = isDown("a", "arrowleft", "left");
  const right = isDown("d", "arrowright", "right");
  handbrakeActive = isDown(" ", "handbrake");
  nitroActive=forward&&isDown("shift","nitro")&&nitro>0.5;
  nitro=clamp(nitro+(nitroActive?-34:12)*dt,0,100);
  nitroFill.style.width=nitro+"%";
  nitroLabel.classList.toggle("boosting",nitroActive);

  const previousSpeed = speed;
  // Signed-speed drivetrain: brake to zero before changing direction.
  if(forward&&fuel>0)fuel=Math.max(0,fuel-dt*(.018+Math.abs(speed)*.0009));
  if(Math.floor(fuel)!==lastFuelSaved){lastFuelSaved=Math.floor(fuel);try{localStorage.setItem("kxic-fuel",String(fuel))}catch{}}
  const tunedVehicle=getVehiclePerformance(selectedVehicle);
  const speedLimit=Math.max(18,tunedVehicle.maxSpeed*(1-damage/180)*(nitroActive?1.22:1));
  const engineCondition=1-damage*.0038;
  const brakeRate=22*tunedVehicle.braking*(1-damage*.0025);
  const reverseAcceleration=Math.max(3.2,tunedVehicle.acceleration*.38);
  if(forward&&fuel>0){
    if(speed < -0.35) speed=Math.min(0,speed+brakeRate*dt);
    else {
      const speedFraction=clamp(Math.max(0,speed)/speedLimit,0,1);
      const accelerationFade=1-.58*speedFraction*speedFraction;
      speed=Math.min(speedLimit,speed+tunedVehicle.acceleration*engineCondition*accelerationFade*(nitroActive?1.65:1)*dt);
    }
  }else if(reverse){
    if(speed > 0.35) speed=Math.max(0,speed-brakeRate*dt);
    else speed=Math.max(-8,speed-reverseAcceleration*dt);
  }else{
    speed*=Math.exp(-(handbrakeActive?2.1:.48)*dt);
    if(Math.abs(speed)<.06)speed=0;
  }
  if(handbrakeActive&&Math.abs(speed)>2)speed*=Math.exp(-1.45*dt);
  speed=clamp(speed,-8,speedLimit);
  const longitudinalAcceleration = dt > 0 ? (speed-previousSpeed)/dt : 0;
  const targetBodyPitch = clamp(-longitudinalAcceleration*.16,-3,3);
  bodyPitch += (targetBodyPitch-bodyPitch)*Math.min(1,dt*5);

  // Road-wheel angle controls yaw around the wheelbase; normal turns do not
  // translate the car sideways like a pushed object.
  const steerInput = steeringMode==="wheel" ? wheelSteeringInput : (right ? 1 : 0) - (left ? 1 : 0);
  const speedRatio = clamp(Math.abs(speed) / Math.max(1,tunedVehicle.maxSpeed), 0, 1);
  const prePhysicsPosition=car.getPosition();
  const onMainAvenue=Math.abs(prePhysicsPosition.x)<7.8;
  const onCrossStreet=playerCrossRoads.some(road=>Math.abs(prePhysicsPosition.z-road.z)<7.8&&Math.abs(prePhysicsPosition.x)<road.halfWidth);
  const onSideAvenue=[-120,-60,60,120].some(x=>Math.abs(prePhysicsPosition.x-x)<7.8);
  const onRoadSurface=onMainAvenue||onCrossStreet||onSideAvenue;
  const surfaceGrip=onRoadSurface?9.2:5.4;
  const tyreGrip=surfaceGrip*tunedVehicle.grip*(1-damage*.0018);
  const handlingFactor=clamp(tunedVehicle.handling,.65,1.55);
  const maxSteer=32*(1-.66*speedRatio)*handlingFactor;
  const targetSteering=steerInput*maxSteer;
  steeringAngle+=(targetSteering-steeringAngle)*(1-Math.exp(-dt*(handbrakeActive?7.2:9.5)*handlingFactor));
  const wheelAngleRadians=steeringAngle*Math.PI/180;
  const wheelbase=2.75;
  // Lateral load transfer slightly reduces grip at the heavily loaded axle.
  const lateralLoadEstimate=clamp(Math.abs(lateralSpeed)*Math.abs(speed)*.018,0,1.15);
  const loadSensitiveGrip=tyreGrip*(1-lateralLoadEstimate*.075);
  const availableLateralGrip=loadSensitiveGrip*(handbrakeActive?.66:1);
  const yawRate=gripLimitedYawRate(Math.abs(speed),wheelAngleRadians,wheelbase,availableLateralGrip);
  const directionSign=Math.sign(speed||1);
  heading+=yawRate*180/Math.PI*directionSign*dt;
  const targetLateralSpeed=yawRate*Math.abs(speed)*(handbrakeActive?.34:.075)*directionSign;
  const lateralResponse=handbrakeActive?2.7:(onRoadSurface?7.8:2.8);
  lateralSpeed+=(targetLateralSpeed-lateralSpeed)*(1-Math.exp(-lateralResponse*dt));
  const lateralLimit=handbrakeActive?Math.max(2.5,Math.abs(speed)*.42):Math.max(1.2,Math.abs(speed)*.16);
  lateralSpeed=clamp(lateralSpeed,-lateralLimit,lateralLimit);
  const lateralAcceleration=yawRate*Math.abs(speed);
  const targetBodyRoll=clamp(-lateralAcceleration*.24,-3.2,3.2);
  bodyRoll+=(targetBodyRoll-bodyRoll)*(1-Math.exp(-dt*5.8));

  const radians = heading * Math.PI / 180;
  const forwardX = Math.sin(radians);
  const forwardZ = -Math.cos(radians);
  const rightX = Math.cos(radians);
  const rightZ = Math.sin(radians);
  const p = car.getPosition();
  if(fuel<=0.01&&speed>0)speed=Math.max(0,speed-8*dt);
  const nextX = p.x + (forwardX * speed + rightX * lateralSpeed) * dt;
  const nextZ = p.z + (forwardZ * speed + rightZ * lateralSpeed) * dt;

  // Static building footprint collision. Resolve axes independently so the
  // vehicle stops at walls but can still slide along them.
  const vehicleRadius=2.55;
  const collidesAt=(x,z)=>{
    for(const box of solidBuildingColliders){
      const nearestX=clamp(x,box.minX,box.maxX);
      const nearestZ=clamp(z,box.minZ,box.maxZ);
      const dx=x-nearestX,dz=z-nearestZ;
      if(dx*dx+dz*dz<vehicleRadius*vehicleRadius)return true;
    }
    return false;
  };
  const boundedX=clamp(nextX,-158,1050),boundedZ=clamp(nextZ,-1030,258);
  const hitsTree=(x,z)=>destructibleTreeColliders.some(tree=>{
    if(tree.broken)return false;
    const dx=x-tree.x,dz=z-tree.z;
    return dx*dx+dz*dz<(tree.radius+vehicleRadius*.45)**2;
  });
  let hitLamp=null;
  for(const lamp of streetLights){
    if(lamp.broken)continue;
    if(Math.hypot(boundedX-lamp.x,boundedZ-lamp.z)<vehicleRadius*.78){hitLamp=lamp;break;}
  }
  let hitProp=null;
  for(const prop of breakableStreetProps){
    if(prop.broken)continue;
    if(Math.hypot(boundedX-prop.x,boundedZ-prop.z)<vehicleRadius*.82){hitProp=prop;break;}
  }
  const impactSpeed=Math.abs(speed);
  const hitTree=destructibleTreeColliders.find(tree=>!tree.broken&&Math.hypot(boundedX-tree.x,boundedZ-tree.z)<tree.radius+vehicleRadius*.45);
  if(hitTree&&impactSpeed>7){
    hitTree.broken=true;hitTree.age=0;hitTree.angularVelocity=105*clamp(impactSpeed/20,.4,1.8);
    hitTree.tilt=0;speed*=.48;lateralSpeed*=.32;
    damage=clamp(damage+Math.min(14,impactSpeed*.32),0,100);queueCloudProgressSave();
    try{localStorage.setItem("kxic-damage",String(damage))}catch{}
    refreshVehicleDamage();
    if(audioEnabled&&audioContext)playImpactSound(clamp(impactSpeed/32,0,1));
  }
  if(hitProp&&impactSpeed>5.5){
    hitProp.broken=true;hitProp.age=0;
    const impactDx=hitProp.x-p.x,impactDz=hitProp.z-p.z;
    hitProp.fallDirection=(impactDx*Math.cos(heading*Math.PI/180)+impactDz*Math.sin(heading*Math.PI/180))>=0?1:-1;
    hitProp.angularVelocity=(hitProp.kind==="sign"?150:105)*clamp(impactSpeed/22,.35,1.7);
    spawnPropDebris(hitProp);
    if(audioEnabled&&audioContext)playImpactSound(clamp(impactSpeed/30,0,1));
    speed*=hitProp.kind==="barrier"?.52:.62;lateralSpeed*=.35;
    damage=clamp(damage+Math.min(8,impactSpeed*.16),0,100);queueCloudProgressSave();
    localStorage.setItem("kxic-damage",String(damage));refreshVehicleDamage();
  }
  if(hitLamp&&impactSpeed>7.5){
    hitLamp.broken=true;hitLamp.resetTimer=0;hitLamp.glow.enabled=false;
    speed*=.38;lateralSpeed*=.25;
    if(audioEnabled&&audioContext)playImpactSound(clamp(impactSpeed/30,0,1));
    damage=clamp(damage+Math.min(12,impactSpeed*.28),0,100);queueCloudProgressSave();
    localStorage.setItem("kxic-damage",String(damage));refreshVehicleDamage();
  }
  const lampBlocked=Boolean(hitLamp&&!hitLamp.broken);
  const propBlocked=Boolean(hitProp&&!hitProp.broken);
  const canMoveX=!lampBlocked&&!propBlocked&&!collidesAt(boundedX,p.z)&&!hitsTree(boundedX,p.z);
  const canMoveZ=!lampBlocked&&!propBlocked&&!collidesAt(canMoveX?boundedX:p.x,boundedZ)&&!hitsTree(canMoveX?boundedX:p.x,boundedZ);
  if(canMoveX)p.x=boundedX;
  if(canMoveZ)p.z=boundedZ;
  if(!canMoveX||!canMoveZ){speed*=.22;lateralSpeed*=.18;}
  if(!onRoadSurface){
    speed*=Math.exp(-1.7*dt);
    lateralSpeed*=Math.exp(-3.2*dt);
  }
  car.setPosition(p);
  // Keep the vehicle root level so acceleration/braking body animation cannot
  // rotate the follow-camera reference frame. Suspension still reacts below.
  car.setEulerAngles(bodyPitch*.34, -heading, bodyRoll*.42);
  if(handbrakeActive&&Math.abs(speed)>9){
   skidMarkTimer+=dt;
   if(skidMarkTimer>=.13){skidMarkTimer=0;addSkidMarks(p,forwardX,forwardZ,rightX,rightZ)}
  }else skidMarkTimer=0;
  if(audioEnabled&&audioContext&&engineOscillator){
   const throttleLoad=forward?1:reverse ? 0.62 : 0.28;
   const engineBase=selectedVehicle.id==="muscle"?48:selectedVehicle.id==="suv"?42:selectedVehicle.id==="hyper"?76:58;
   const engineWave=selectedVehicle.id==="muscle"?"sawtooth":selectedVehicle.id==="suv"?"triangle":selectedVehicle.id==="hyper"?"square":"sawtooth";
   engineOscillator.type=engineWave;
   const speedRatio=clamp(Math.abs(speed)/Math.max(1,selectedVehicle.maxSpeed),0,1);
   const gearThresholds=[.16,.34,.54,.76];
   let nextGear=1;while(nextGear<=gearThresholds.length&&speedRatio>gearThresholds[nextGear-1])nextGear++;
   if(nextGear!==simulatedGear){simulatedGear=nextGear;gearShiftFlash=.16;playAudioCue(150+nextGear*28,.12,"triangle",.025);}
   const gearStart=simulatedGear===1?0:gearThresholds[simulatedGear-2];
   const gearEnd=gearThresholds[simulatedGear-1]??1;
   const gearLoad=clamp((speedRatio-gearStart)/Math.max(.01,gearEnd-gearStart),0,1);
   gearShiftFlash=Math.max(0,gearShiftFlash-dt);
   const revFrequency=engineBase+gearLoad*(selectedVehicle.id==="hyper"?66:54)+(forward?selectedVehicle.acceleration*.8:0);
   engineOscillator.frequency.setTargetAtTime(revFrequency*(gearShiftFlash>0?.78:1),audioContext.currentTime,.055);
   if(engineHarmonic&&engineHarmonicGain){engineHarmonic.frequency.setTargetAtTime(revFrequency*2.02,audioContext.currentTime,.06);engineHarmonicGain.gain.setTargetAtTime((gamePaused?0:.012+speedRatio*.018)*throttleLoad,audioContext.currentTime,.09);}
   if(tireSquealOsc&&tireSquealGain){const slip=clamp(Math.abs(lateralSpeed)/7+(handbrakeActive?.48:0),0,1);tireSquealOsc.frequency.setTargetAtTime(780+slip*920,audioContext.currentTime,.035);tireSquealGain.gain.setTargetAtTime(slip>.12&&!gamePaused?slip*.026:0,audioContext.currentTime,.055);}
   if(nitroOscillator&&nitroGain){nitroOscillator.frequency.setTargetAtTime(85+Math.abs(speed)*2.8,audioContext.currentTime,.05);nitroGain.gain.setTargetAtTime(nitroActive?.03:0,audioContext.currentTime,.08);}
   engineFilter.frequency.setTargetAtTime(260+Math.abs(speed)*24,audioContext.currentTime,.1);
   engineGain.gain.setTargetAtTime((gamePaused?0:.045+Math.abs(speed)/Math.max(1,selectedVehicle.maxSpeed)*.085)*throttleLoad,audioContext.currentTime,.1);
  }
  activeVehicleExhaustFlames.forEach((flame,index)=>{
    flame.enabled=nitroActive;
    if(nitroActive)flame.setLocalScale(.1,.12,.28+Math.random()*.28);
  });
  const braking = (reverse && speed > 0.8) || (forward && speed < -0.8);
  const reversing = speed < -0.6 || (reverse && Math.abs(speed) <= 0.6);
  brakeGlow.light.intensity = braking ? 2.8 : 0;
  brakeLamps.forEach(lamp => {
    lamp.render.material = braking ? brakeLampMaterial : mats.red;
  });
  activeVehicleReverseLamps.forEach(lamp => {
    lamp.render.material = reversing ? reverseMat : reverseOffMat;
  });

  // Keep all four tyres rotating with road speed. Front wheels also steer,
  // while rear wheels remain aligned with the chassis.
  wheelSpinAngle += speed * dt * 85;
  // Blink the matching side indicators while steering.
  indicatorBlinkTimer += dt;
  const indicatorLit=Math.floor(indicatorBlinkTimer/.38)%2===0;
  const activeIndicatorSide=manualIndicatorSide||(steeringAngle>7?-1:steeringAngle< -7?1:0);
  activeVehicleIndicators.forEach((lamp,index)=>{
    const lampSide=Math.floor(index/2)===0?-1:1;
    const shouldBlink=hazardLights||activeIndicatorSide===lampSide;
    lamp.render.material=shouldBlink&&indicatorLit?indicatorOnMaterial:indicatorOffMaterial;
  });
  // The cockpit steering wheel follows the same smoothed steering input as the front tyres.
  if(activeSteeringWheel){
   if(activeSteeringWheelImported) activeSteeringWheel.setLocalEulerAngles(0,0,steeringAngle*2.8);
   else activeSteeringWheel.setLocalEulerAngles(90,0,steeringAngle*2.8);
  }
  if(activeCockpitSpeedNeedle){
   const needleAngle=-48+clamp(Math.abs(speed)/Math.max(1,selectedVehicle.maxSpeed),0,1)*276;
   activeCockpitSpeedNeedle.setLocalEulerAngles(0,0,needleAngle);
  }
  activeVehicleWheels.forEach((wheel,index)=>{
    const isFront=index<2;
    const isLeft=index%2===0;
    const roadWheelAngle=isFront ? steeringAngle*(.88-.42*speedRatio) : 0;
    const steer=roadWheelAngle*(activeSteeringWheelImported?-1:1);
    // Chassis pitch and cornering load each suspension corner independently.
    const pitchLoad=bodyPitch*(isFront?-1:1)*.012;
    const lateralTransfer=bodyRoll*(isLeft?1:-1)*.009;
    const cornerLoad=steeringAngle*speedRatio*(isLeft?1:-1)*.00055;
    const targetTravel=clamp(pitchLoad+lateralTransfer+cornerLoad,-.065,.065);
    const springForce=(targetTravel-wheel.suspensionOffset)*85;
    wheel.suspensionVelocity+=(springForce-wheel.suspensionVelocity*14)*dt;
    wheel.suspensionOffset=clamp(wheel.suspensionOffset+wheel.suspensionVelocity*dt,-.06,.06);
    const wheelPosition=wheel.getLocalPosition();
    const baseY=wheel.suspensionBaseY??wheelPosition.y;
    wheel.setLocalPosition(wheel.baseLocalX??wheelPosition.x,baseY+(wheel.suspensionOffset||0),wheel.baseLocalZ??wheelPosition.z);
    const rest=wheel.baseLocalEuler||new pc.Vec3(0,0,0);
    wheel.setLocalEulerAngles(rest.x+wheelSpinAngle,rest.y,rest.z);
    if(isFront&&activeVehicleSteerPivots[index]){
      const pivot=activeVehicleSteerPivots[index];
      const pivotRest=pivot.baseLocalEuler||new pc.Vec3(0,0,0);
      pivot.setLocalEulerAngles(pivotRest.x,pivotRest.y+steer,pivotRest.z);
    }
  });

  // Pedestrians use marked crossings, wait for a safe signal phase and pause for approaching traffic.
  const pedestrianSignalSafe=(Math.floor(signalTimer/8)%2)===1; // north-south vehicle signals are red.
  for (const pedestrian of pedestrians) {
    const position = pedestrian.entity.getPosition();

    // Non-graphic vehicle impact response: the pedestrian falls, stays down
    // briefly, disappears, then safely returns to the original sidewalk.
    if(pedestrian.hitState==="falling"){
      pedestrian.hitTimer+=dt;
      const t=clamp(pedestrian.hitTimer/.42,0,1);
      const eased=1-Math.pow(1-t,3);
      pedestrian.entity.setEulerAngles(
        pedestrian.fallPitch*eased,
        pedestrian.hitYaw,
        pedestrian.hitSide*12*eased
      );
      if(t>=1){pedestrian.hitState="down";pedestrian.hitTimer=0;}
      continue;
    }
    if(pedestrian.hitState==="down"){
      pedestrian.hitTimer+=dt;
      if(pedestrian.hitTimer>=1.35){
        pedestrian.entity.enabled=false;
        pedestrian.hitState="hidden";
        pedestrian.respawnTimer=10;
      }
      continue;
    }
    if(pedestrian.hitState==="hidden"){
      pedestrian.respawnTimer-=dt;
      if(pedestrian.respawnTimer<=0){
        pedestrian.entity.enabled=true;
        pedestrian.entity.setPosition(pedestrian.spawnPosition);
        pedestrian.entity.setEulerAngles(0,pedestrian.spawnYaw,0);
        pedestrian.hitState="walking";
        pedestrian.hitTimer=0;
        pedestrian.phase=0;
        if(pedestrian.crossing){pedestrian.crossing.waiting=true;pedestrian.crossing.waitTimer=0;}
      }
      continue;
    }

    // Check the front/rear contact zone against the moving player car.
    // The response is intentionally non-graphic: no blood or injury detail.
    const travelSign=speed>=0?1:-1;
    const travelX=forwardX*travelSign,travelZ=forwardZ*travelSign;
    const relativeX=position.x-p.x,relativeZ=position.z-p.z;
    const hitAlong=relativeX*travelX+relativeZ*travelZ;
    const hitAcross=relativeX*rightX+relativeZ*rightZ;
    if(Math.abs(speed)>7.2&&hitAlong>-1.65&&hitAlong<2.9&&Math.abs(hitAcross)<1.42){
      pedestrian.hitState="falling";
      pedestrian.hitTimer=0;
      pedestrian.hitYaw=-heading;
      pedestrian.fallPitch=speed>=0?78:-78;
      pedestrian.hitSide=hitAcross>=0?1:-1;
      pedestrian.entity.setEulerAngles(0,pedestrian.hitYaw,0);
      continue;
    }

    const nearPlayer = Math.abs(position.x - p.x) < 5.2 && Math.abs(position.z - p.z) < 8.5 && Math.abs(speed) > 3;
    let walkRate=pedestrian.activity?0:(nearPlayer?0:0.48);
    if(pedestrian.activity){
      pedestrian.idlePhase=(pedestrian.idlePhase||0)+dt*1.7;
      const gesture=Math.sin(pedestrian.idlePhase);
      pedestrian.legs[0].setLocalEulerAngles(0,0,0);
      pedestrian.legs[1].setLocalEulerAngles(0,0,0);
      pedestrian.arms[0].setLocalEulerAngles(pedestrian.activity==="vendor"?-12+gesture*9:gesture*5,0,pedestrian.activity==="vendor"?-18:0);
      pedestrian.arms[1].setLocalEulerAngles(pedestrian.activity==="vendor"?-8-gesture*8:gesture*5,0,pedestrian.activity==="vendor"?18:0);
    }
    if(pedestrian.crossing){
      const crossing=pedestrian.crossing;
      const crossingTraffic=traffic.some(npc=>{
        if(npc.axis!=="z")return false;
        const q=npc.entity.getPosition();
        return Math.abs(q.x-crossing.centerX)<3.5&&Math.abs(q.z-crossing.centerZ)<20;
      });
      if(crossing.waiting){
        walkRate=0;
        crossing.waitTimer+=dt;
        if(pedestrianSignalSafe&&!crossingTraffic&&!nearPlayer&&crossing.waitTimer>1.2){
          crossing.waiting=false;
          crossing.waitTimer=0;
          pedestrian.direction=position.x<=crossing.centerX?1:-1;
          pedestrian.entity.setEulerAngles(0,pedestrian.direction>0?90:-90,0);
        }
      }else{
        walkRate=1.05;
        const destination=pedestrian.direction>0?crossing.endX:crossing.startX;
        if((pedestrian.direction>0&&position.x>=destination)||(pedestrian.direction<0&&position.x<=destination)){
          position.x=destination;
          crossing.waiting=true;
          crossing.waitTimer=0;
        }else if(nearPlayer||crossingTraffic){
          walkRate=0;
        }
      }
    }
    // Drive the scanned character's real walk/idle clips from movement state.
    // This prevents the rig from walking in place while the pedestrian is stopped.
    if(pedestrian.importedModel?.anim?.baseLayer&&pedestrian.animationClips?.length){
      const desiredState=walkRate>0.04?"walk":"idle";
      if(pedestrian.animationState!==desiredState){
        const clipName=pedestrian.animationClips.find(name=>name.toLowerCase().includes(desiredState))
          ||pedestrian.animationClips[0];
        if(clipName){
          pedestrian.importedModel.anim.baseLayer.play(clipName);
          pedestrian.animationState=desiredState;
        }
      }
    }
    // Turn the character in the direction it is actually travelling, including
    // when a sidewalk walker reaches an endpoint and reverses direction.
    if(!pedestrian.activity&&(!pedestrian.crossing||!pedestrian.crossing.waiting)){
      const facing=pedestrian.axis==="z"
        ?(pedestrian.direction>0?0:180)
        :(pedestrian.direction>0?90:-90);
      pedestrian.entity.setEulerAngles(0,facing,0);
    }
    pedestrian.phase+=dt*(walkRate===0?1.2:5.2);
    const swing=Math.sin(pedestrian.phase)*(walkRate===0?.08:.42);
    pedestrian.legs[0].setLocalEulerAngles(swing*55,0,0);
    pedestrian.legs[1].setLocalEulerAngles(-swing*55,0,0);
    pedestrian.arms[0].setLocalEulerAngles(-swing*38,0,0);
    pedestrian.arms[1].setLocalEulerAngles(swing*38,0,0);
    if(pedestrian.axis==="z"){
      position.z+=pedestrian.direction*walkRate*dt;
      if(position.z>pedestrian.max){position.z=pedestrian.max;pedestrian.direction=-1}
      if(position.z<pedestrian.min){position.z=pedestrian.min;pedestrian.direction=1}
    }else if(!pedestrian.crossing||!pedestrian.crossing.waiting){
      position.x+=pedestrian.direction*walkRate*dt;
      if(!pedestrian.crossing){
        if(position.x>pedestrian.max){position.x=pedestrian.max;pedestrian.direction=-1}
        if(position.x<pedestrian.min){position.x=pedestrian.min;pedestrian.direction=1}
      }
    }
    pedestrian.entity.setPosition(position);
  }
  updateWorldLighting(dt);
  signalTimer += dt;
  // Coordinated 16-second signal cycle: north/south, then east/west.
  const trafficPhase = Math.floor(signalTimer / 8) % 2;
  const greenAxis = trafficPhase === 0 ? "z" : "x";
  for (const lamps of signalLamps) {
    lamps.green.render.material = greenAxis === "z" ? signalGreen : signalRed;
    lamps.red.render.material = greenAxis === "z" ? signalRed : signalGreen;
  }

  // Move NPC traffic and recycle vehicles at the ends of the test district.
  for (const npc of traffic) {
    const npcPos = npc.entity.getPosition();
    npc.hitCooldown = Math.max(0, npc.hitCooldown - dt);

    // Hide distant traffic meshes on mobile while keeping their simulation active.
    const trafficDistance=Math.hypot(npcPos.x-p.x,npcPos.z-p.z);
    const trafficRenderRange=lowEndMobile?118:(mobileDevice?158:238);
    const shouldRenderTraffic=trafficDistance<trafficRenderRange;
    if(npc.entity.enabled!==shouldRenderTraffic)npc.entity.enabled=shouldRenderTraffic;

    // Predictive following: maintain a speed-dependent gap and brake smoothly.
    let targetSpeed = npc.cruiseSpeed;
    const sameAxis = npc.axis === "z" ? "z" : "x";
    for (const other of traffic) {
      if (other === npc) continue;
      const otherPos = other.entity.getPosition();
      if (other.axis !== sameAxis || other.direction !== npc.direction) continue;
      const sameLane = npc.axis === "z" ? Math.abs(otherPos.x - npcPos.x) < 1.1 : Math.abs(otherPos.z - npcPos.z) < 1.1;
      if (!sameLane) continue;
      const gap = (npc.axis === "z" ? otherPos.z - npcPos.z : otherPos.x - npcPos.x) * npc.direction;
      const safeGap = 4.5 + npc.currentSpeed * 0.78;
      if (gap > 0 && gap < safeGap + 9) {
        const followSpeed = clamp((gap - 3.2) * 1.35, 0, npc.cruiseSpeed);
        targetSpeed = Math.min(targetSpeed, followSpeed);
      }
    }

    // Treat the player's car as another moving road user when it is in the same lane.
    const playerGap = (npc.axis === "z" ? p.z-npcPos.z : p.x-npcPos.x)*npc.direction;
    const playerInLane = npc.axis === "z" ? Math.abs(p.x-npcPos.x)<1.7 : Math.abs(p.z-npcPos.z)<1.7;
    if(playerInLane && playerGap>0 && playerGap<18){
      const playerSafeGap=4.8+npc.currentSpeed*.82;
      targetSpeed=Math.min(targetSpeed,clamp((playerGap-3.4)*1.3,0,npc.cruiseSpeed));
      if(playerGap<playerSafeGap)targetSpeed=Math.min(targetSpeed,Math.max(0,(playerGap-2.8)*1.1));
    }

    // Junction conflict check: do not enter a crossing while perpendicular traffic occupies it.
    if(npc.axis==="z"){
      const laneJunctionX=[-120,-60,60,120].reduce((best,x)=>Math.abs(x-npcPos.x)<Math.abs(best-npcPos.x)?x:best,-120);
      for(const junctionZ of districtRoads){
        const distanceToJunction=(junctionZ-npcPos.z)*npc.direction;
        if(distanceToJunction>0&&distanceToJunction<15){
          const occupied=traffic.some(other=>{
            if(other===npc||other.axis!=="x")return false;
            const q=other.entity.getPosition();
            return Math.abs(q.x-laneJunctionX)<8&&Math.abs(q.z-junctionZ)<8;
          });
          if(occupied){targetSpeed=0;break}
        }
      }
    }else{
      const laneJunctionZ=districtRoads.reduce((best,z)=>Math.abs(z-npcPos.z)<Math.abs(best-npcPos.z)?z:best,districtRoads[0]);
      for(const junctionX of [-120,-60,60,120]){
        const distanceToJunction=(junctionX-npcPos.x)*npc.direction;
        if(distanceToJunction>0&&distanceToJunction<15){
          const occupied=traffic.some(other=>{
            if(other===npc||other.axis!=="z")return false;
            const q=other.entity.getPosition();
            return Math.abs(q.x-junctionX)<8&&Math.abs(q.z-laneJunctionZ)<8;
          });
          if(occupied){targetSpeed=0;break}
        }
      }
    }

    // Yield to pedestrians who are actively using a marked crossing.
    if(npc.axis==="z"){
      for(const crossing of pedestrianCrossings){
        const distanceToCrossing=(crossing.z-npcPos.z)*npc.direction;
        const pedestrianOnCrossing=pedestrians.some(person=>person.crossing&&!person.crossing.waiting&&Math.abs(person.entity.getPosition().x-crossing.x)<10.5&&Math.abs(person.entity.getPosition().z-crossing.z)<1.2);
        if(pedestrianOnCrossing&&distanceToCrossing>-3&&distanceToCrossing<24){targetSpeed=0;break}
      }
    }
    // Stop at red lights on every junction along each traffic axis.
    if(npc.axis==="z"){
      for(const junctionZ of districtRoads){
        const distanceToJunction=(junctionZ-npcPos.z)*npc.direction;
        if(distanceToJunction>0&&distanceToJunction<13&&greenAxis!=="z"){targetSpeed=0;break}
      }
    }else{
      for(const junctionX of [-120,-60,60,120]){
        const distanceToJunction=(junctionX-npcPos.x)*npc.direction;
        if(distanceToJunction>0&&distanceToJunction<13&&greenAxis!=="x"){targetSpeed=0;break}
      }
    }
    const wasMovingFaster = targetSpeed < npc.currentSpeed - 0.7;
    npc.braking = wasMovingFaster;
    npc.brakeLamps.forEach(lamp => { lamp.render.material = wasMovingFaster ? trafficBrakeMaterial : mats.red; });
    const response = targetSpeed < npc.currentSpeed ? 6.2 : 1.65;
    const speedDelta=(targetSpeed-npc.currentSpeed)*Math.min(1,dt*response);
    npc.currentSpeed=clamp(npc.currentSpeed+speedDelta,0,npc.cruiseSpeed);
    const previousTravel=npc.axis==="z"?npcPos.z:npcPos.x;
    if(npc.axis==="z"){
      npcPos.z+=npc.direction*npc.currentSpeed*dt;
      if(npcPos.z<-258)npcPos.z=258;
      if(npcPos.z>258)npcPos.z=-258;
      // Turn only at the preselected junction, after crossing its stop line on green.
      const crossedTurn=npc.turnAt!==null&&npc.turnAt!==undefined&&((npc.direction>0&&previousTravel<npc.turnAt&&npcPos.z>=npc.turnAt)||(npc.direction<0&&previousTravel>npc.turnAt&&npcPos.z<=npc.turnAt));
      if(crossedTurn&&greenAxis==="z"&&(npc.turns||0)<1){
        const nextDirection=npc.turnDirection;
        npcPos.z=npc.turnAt;
        npcPos.x=npcPos.x; // preserve the intersection approach lane until the turn is applied.
        npc.axis="x";npc.direction=nextDirection;npc.turns=1;npc.turnAt=null;
        npcPos.z+=nextDirection>0?-2.55:2.55;
        npc.entity.setEulerAngles(0,nextDirection>0?90:-90,0);
      }
    }else{
      npcPos.x+=npc.direction*npc.currentSpeed*dt;
      if(npcPos.x<-158)npcPos.x=158;
      if(npcPos.x>158)npcPos.x=-158;
      const crossedTurn=npc.turnAt!==null&&npc.turnAt!==undefined&&((npc.direction>0&&previousTravel<npc.turnAt&&npcPos.x>=npc.turnAt)||(npc.direction<0&&previousTravel>npc.turnAt&&npcPos.x<=npc.turnAt));
      if(crossedTurn&&greenAxis==="x"&&(npc.turns||0)<1){
        const nextDirection=npc.turnDirection;
        npcPos.x=npc.turnAt;
        npc.axis="z";npc.direction=nextDirection;npc.turns=1;npc.turnAt=null;
        npcPos.x+=nextDirection>0?-2.55:2.55;
        npc.entity.setEulerAngles(0,nextDirection>0?180:0,0);
      }
    }
    npc.entity.setPosition(npcPos);
    // Rotate each NPC tyre in proportion to its actual travel speed.
    npc.wheelSpin=(npc.wheelSpin||0)+npc.currentSpeed*dt*2.6;
    for(const wheel of npc.wheels||[]) wheel.setLocalEulerAngles(npc.wheelSpin,0,90);
    if(npc.importedWheels?.length)npc.importedWheels.forEach(wheel=>wheel.rotateLocal(npc.currentSpeed*dt*110,0,0));
    if(npc.importedTrafficModel)npc.importedTrafficModel.setLocalEulerAngles(0,npc.axis==="z"?180:0,0);

    // Low-cost contact response: slow the player and push the cars apart briefly.
    const dx = npcPos.x - p.x;
    const dz = npcPos.z - p.z;
    if (npc.hitCooldown === 0 && Math.abs(dx) < 1.65 && Math.abs(dz) < 3.05) {
      const collisionSpeed=Math.abs(speed-npc.currentSpeed);
      speed *= 0.32;
      if(audioEnabled&&audioContext)playImpactSound(clamp(collisionSpeed/35,0,1));
      // Damage scales with relative closing speed, not a fixed penalty for
      // every light touch. Severe impacts visibly affect the car's condition.
      damage=clamp(damage+Math.min(18,2+collisionSpeed*.42),0,100);queueCloudProgressSave();
      try{localStorage.setItem("kxic-damage",String(damage))}catch{}
      refreshVehicleDamage();refreshGarage();
      lateralSpeed += dx >= 0 ? -1.8 : 1.8;
      heading += dx >= 0 ? -4 : 4;
      npc.currentSpeed *= 0.25;
      npc.hitCooldown = 1.1;
    }
  }


  policeSirenTimer+=dt;
  sirenL.render.material=Math.floor(policeSirenTimer*5)%2===0?sirenRed:sirenBlue;
  sirenR.render.material=Math.floor(policeSirenTimer*5)%2===0?sirenBlue:sirenRed;
  if(wantedLevel>0){
   policeSpawnTimer+=dt;
   if(!policeRoot.enabled&&policeSpawnTimer>1.2){
    const backX=-Math.sin(heading*Math.PI/180),backZ=Math.cos(heading*Math.PI/180);
    policeRoot.enabled=true;
    policeRoot.setPosition(clamp(p.x+backX*34,-155,155),.08,clamp(p.z+backZ*34,-250,250));
    policeHeading=heading;policeSpeed=0;policeCloseTimer=0;policeLostTimer=0;
   }
   if(policeRoot.enabled){
    const pp=policeRoot.getPosition(),dx=p.x-pp.x,dz=p.z-pp.z,dist=Math.hypot(dx,dz);
    const desiredHeading=Math.atan2(dx,-dz)*180/Math.PI;
    const angleDelta=((desiredHeading-policeHeading+540)%360)-180;
    const turnRate=(wantedLevel>=2?105:82)*dt;
    policeHeading+=clamp(angleDelta,-turnRate,turnRate);
    const maxPoliceSpeed=wantedLevel>=2?30:24;
    policeSpeed=Math.min(maxPoliceSpeed,policeSpeed+(wantedLevel>=2?11:8)*dt);
    const policeRad=policeHeading*Math.PI/180;
    pp.x+=Math.sin(policeRad)*policeSpeed*dt;
    pp.z-=Math.cos(policeRad)*policeSpeed*dt;
    pp.x=clamp(pp.x,-158,158);pp.z=clamp(pp.z,-258,258);
    policeRoot.setPosition(pp);policeRoot.setEulerAngles(0,policeHeading,0);
    if(dist<4.2){policeCloseTimer+=dt;speed*=Math.exp(-.45*dt)}
    else policeCloseTimer=Math.max(0,policeCloseTimer-dt*.5);
    if(dist>95){policeLostTimer+=dt}else policeLostTimer=0;
    if(policeCloseTimer>2.4){
     speed=0;
     if(missionIndex>=0)failStoryMission("The police caught you.");else{wantedLevel=0;policeRoot.enabled=false;policeSpeed=0;missionStatusLabel.textContent="BUSTED • RESTART THE MISSION"}
    }else if(policeLostTimer>10){
     wantedLevel=0;policeRoot.enabled=false;policeSpeed=0;
     missionStatusLabel.textContent="POLICE ESCAPED";
    }
   }
  }else{policeRoot.enabled=false;policeSpawnTimer=0;policeSpeed=0}
  wantedLabel.textContent=wantedLevel?"POLICE HEAT  "+"★".repeat(wantedLevel)+"☆".repeat(3-wantedLevel):"";
  if(missionIndex>=0&&!missionComplete){
   missionElapsed+=dt;
   const mission=storyMissions[missionIndex],distance=Math.hypot(p.x-mission.target[0],p.z-mission.target[1]);
   missionTitleLabel.textContent=mission.title+" • "+mission.goal;
   if(mission.wanted>0&&wantedLevel>0&&policeRoot.enabled){
    const policeDistance=Math.hypot(p.x-policeRoot.getPosition().x,p.z-policeRoot.getPosition().z);
    if(policeDistance>95)missionEscapeTimer+=dt;else missionEscapeTimer=0;
    if(missionEscapeTimer>=10){wantedLevel=0;policeRoot.enabled=false;missionStatusLabel.textContent="POLICE ESCAPED • REACH THE MARKER"}
   }
   if(distance<9&&wantedLevel===0)completeStoryMission();
  }


  if(raceLobby&&raceActive&&circuitRace){
   raceLobbySnapshotTimer+=dt;
   if(raceLobbySnapshotTimer>=.1){
    raceLobbySnapshotTimer=0;
    const car=circuitRace.cars.find(item=>item.isPlayer);
    if(car)raceLobby.sendSnapshot({x:car.x,z:car.z,heading:car.heading,speed:car.speed,lap:car.lap,progress:car.progress}).catch(error=>{raceRoomStatus.textContent=error.message});
   }
  }
  for(const entity of remoteRaceDrivers.values()){
   if(entity.remoteTargetPosition){
    const current=entity.getPosition(),factor=Math.min(1,dt*12);
    entity.setPosition(current.x+(entity.remoteTargetPosition.x-current.x)*factor,.12,current.z+(entity.remoteTargetPosition.z-current.z)*factor);
    const yaw=entity.getEulerAngles().y,delta=((entity.remoteTargetYaw-yaw+540)%360)-180;
    entity.setEulerAngles(0,yaw+delta*Math.min(1,dt*10),0);
   }
  }
  if(cityRoom){
   roomSnapshotTimer+=dt;
   if(roomSnapshotTimer>=.1){
    roomSnapshotTimer=0;
    cityRoom.sendSnapshot({x:p.x,z:p.z,heading,vehicle:selectedVehicle.id}).catch(error=>{onlineStatus.textContent=error.message});
   }
  }

  drivenDistance+=Math.abs(speed)*dt;const distanceBucket=Math.floor(drivenDistance/10);if(distanceBucket!==lastDistanceSave){lastDistanceSave=distanceBucket;try{localStorage.setItem("kxic-distance",String(Math.floor(drivenDistance)))}catch{}if(distanceBucket%10===0)queueCloudProgressSave()}
  missionStatusLabel.textContent=activeCityMode==="practice"?"PRACTICE SESSION • NO OBJECTIVES":activeCityMode==="sprint"?"STREET SPRINT • CHECKPOINT RACE":activeCityMode==="story"&&missionIndex>=0?storyMissions[missionIndex].title+" • "+storyMissions[missionIndex].goal:`LEVEL ${playerLevel} • ${playerXP} XP • `+(drivenDistance<500?`CITY DRIVE ${Math.min(500,Math.floor(drivenDistance))}/500 M`:"CITY DRIVE COMPLETE");
   updateRaceOpponents(dt);

  if(activeCityMode==="drift"&&driftChallengeTime>0){
   const slip=Math.abs(lateralSpeed),eligible=Math.abs(speed)>7&&slip>1.35&&(handbrakeActive||Math.abs(steeringAngle)>.16);
   if(eligible){driftCombo=Math.min(5,driftCombo+dt*.8);driftChallengeScore+=Math.round(Math.min(1.8,slip/5)*Math.min(1.5,Math.abs(speed)/18)*100)*dt*(1+driftCombo*.18);driftBestCombo=Math.max(driftBestCombo,driftCombo)}
   else driftCombo=Math.max(0,driftCombo-dt*1.8);
   driftChallengeTime=Math.max(0,driftChallengeTime-dt);
   raceStatusLabel.textContent="DRIFT ATTACK • "+driftChallengeTime.toFixed(1)+"s • "+Math.floor(driftChallengeScore).toLocaleString()+" PTS";
   if(driftChallengeTime<=0){
    gamePaused=true;const score=Math.floor(driftChallengeScore),xp=Math.floor(score/100);
    playerXP+=xp;playerLevel=Math.max(1,Math.floor(playerXP/1000)+1);
    try{localStorage.setItem("kxic-xp",String(playerXP));localStorage.setItem("kxic-drift-best",String(Math.max(score,Number(localStorage.getItem("kxic-drift-best")||0))))}catch{}
    playerProfileStore.stats.driftEvents=(playerProfileStore.stats.driftEvents||0)+1;persistPlayerProfile();refreshPlayerAchievements();updateVehicleUnlocks();
    sprintResultPanel.querySelector("h1").textContent="DRIFT ATTACK RESULTS";
    sprintResultPanel.querySelector("#sprint-results").innerHTML='<div class="race-result-summary">DRIFT SCORE • '+score.toLocaleString()+'</div><div class="race-result-summary">BEST COMBO • x'+(1+driftBestCombo*.18).toFixed(1)+'</div><div class="race-result-summary">REWARD • +'+xp+' XP</div>';
    sprintResultPanel.classList.remove("hidden");
   }
  }
  if(raceActive){
   const now=performance.now();
   if(raceCountdownEnd>now){
    const count=Math.max(1,Math.ceil((raceCountdownEnd-now)/1000));
    raceStatusLabel.textContent=count===1?"GO!":`RACE STARTS IN ${count}`;
   }else{
    if(!raceStart)raceStart=now;
    const target=raceRoute[raceCheckpoint];
    if(target!==undefined&&Math.abs(p.z-target)<2.8&&Math.abs(p.x)<5.8){
     raceGates[raceCheckpoint].enabled=false;raceCheckpoint++;
     if(raceCheckpoint<raceRoute.length)raceGates[raceCheckpoint].enabled=true;
     else{
      raceActive=false;
      const elapsed=(now-raceStart)/1000;
      const playerProgress=19-p.z;
      const rank=1+raceOpponents.filter(op=>op&&19-op.z>playerProgress).length;
      const reward=rank===1?500:rank===2?350:250;
      playerXP+=reward;playerLevel=Math.max(1,Math.floor(playerXP/1000)+1);
      try{localStorage.setItem("kxic-xp",String(playerXP))}catch{}
      const profileStats=playerProfileStore.stats;
      profileStats.races=(profileStats.races||0)+1;profileStats.sprintRaces=(profileStats.sprintRaces||0)+1;
      if(rank===1){profileStats.wins=(profileStats.wins||0)+1;profileStats.sprintWins=(profileStats.sprintWins||0)+1;profileStats.podiums=(profileStats.podiums||0)+1}
      else if(rank<=3){profileStats.podiums=(profileStats.podiums||0)+1}
      else profileStats.losses=(profileStats.losses||0)+1;
      persistPlayerProfile();refreshPlayerAchievements();updateVehicleUnlocks();
      if(!bestRace||elapsed<bestRace){bestRace=elapsed;localStorage.setItem("kxic-best-race",String(bestRace))}
      queueCloudProgressSave();
       let resultTitle=cityChallengeType==="drag"?"DRAG RACE RESULTS":"STREET SPRINT RESULTS";
       let resultHtml='<div class="race-result-summary">YOU FINISHED P'+rank+' / 3</div><div class="race-result-summary">TIME • '+elapsed.toFixed(2)+'s</div><div class="race-result-summary">REWARD • +'+reward+' XP</div><div class="race-result-summary">TOTAL XP • '+playerXP.toLocaleString()+'</div>';
       if(cityChallengeType==="championship"){const points=[15,12,10][rank-1]||8;championshipPoints+=points;championshipResults.push({round:championshipRound+1,rank,time:elapsed,points});championshipRound++;if(championshipRound<3){resultTitle="ROUND "+championshipRound+" COMPLETE";resultHtml='<div class="race-result-summary">ROUND '+championshipRound+' • P'+rank+' • +'+points+' POINTS</div><div class="race-result-summary">SERIES TOTAL • '+championshipPoints+' PTS</div><div class="race-result-summary">NEXT ROUND • '+(championshipRound+1)+'/3</div>';}else{resultTitle="CHAMPIONSHIP FINAL";resultHtml='<div class="race-result-summary">FINAL POINTS • '+championshipPoints+'</div>'+championshipResults.map(item=>'<div class="race-result-summary">ROUND '+item.round+' • P'+item.rank+' • '+item.points+' PTS • '+item.time.toFixed(2)+'s</div>').join("")+'<div class="race-result-summary">'+(championshipPoints>=36?"CHAMPIONSHIP TITLE EARNED":"SERIES COMPLETE")+'</div>';}}
       if(cityChallengeType==="seasonal"){const d=new Date(),wk=d.getUTCFullYear()+"-W"+Math.ceil((((Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-Date.UTC(d.getUTCFullYear(),0,1))/86400000)+new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())).getUTCDay()+1)/7);try{localStorage.setItem("kxic-seasonal-done",wk);if(!seasonalBest||elapsed<seasonalBest){seasonalBest=elapsed;localStorage.setItem("kxic-seasonal-best",String(elapsed));}}catch{}resultTitle="WEEKLY EVENT COMPLETE";resultHtml='<div class="race-result-summary">EVENT TIME • '+elapsed.toFixed(2)+'s</div><div class="race-result-summary">PERSONAL BEST • '+seasonalBest.toFixed(2)+'s</div><div class="race-result-summary">EVENT RESULT SAVED ON THIS DEVICE</div>';}
       sprintResultPanel.querySelector("h1").textContent=resultTitle;sprintResultPanel.querySelector("#sprint-results").innerHTML=resultHtml;sprintResultPanel.classList.remove("hidden");gamePaused=true;
     }
    }
    const playerProgress=Math.max(0,19-p.z);
    const position=1+raceOpponents.filter(op=>op&&19-op.z>playerProgress).length;
    const progress=Math.min(100,Math.round(playerProgress/233*100));
    raceStatusLabel.textContent=`STREET SPRINT • P${position}/3 • CHECKPOINT ${raceCheckpoint+1}/${raceRoute.length} • ${progress}% • ${((now-raceStart)/1000).toFixed(1)}s`;
   }
  }else raceStatusLabel.textContent="";
  const steeringAnchor=activeSteeringWheel?.getPosition?.()||null;
  updateDrivingCamera(p,heading*Math.PI/180,-1,speedRatio,dt,steeringAnchor);

  if (speedValue) speedValue.textContent = Math.round(Math.abs(speed) * 3.6).toString().padStart(3, "0");
  if (gearValue) gearValue.textContent = speed > 0.6 ? "D" : speed < -0.6 ? "R" : "N";
});

app.on("update", dt => {
  miniMapElapsed += dt;
  discoveryMessageTimer=Math.max(0,discoveryMessageTimer-dt);
  if(miniMapElapsed >= miniMapRefreshInterval) {
    miniMapElapsed = 0;
    drawMiniMap();
    const position=car.getPosition();
    for(const place of mapLandmarks){
      if(discoveredCityLandmarks.has(place.id))continue;
      if(Math.hypot(position.x-place.x,position.z-place.z)<=18){
        discoveredCityLandmarks.add(place.id);
        cityDiscoveryLabel.textContent="LANDMARK DISCOVERED • "+place.name+" • "+discoveredCityLandmarks.size+" / "+mapLandmarks.length;
        discoveryMessageTimer=4.5;
        if(navigationTarget?.name===place.name)setNavigationTarget(null);
        playAudioCue(740,.28,"sine",.055);
        break;
      }
    }
    if(discoveryMessageTimer<=0){
      cityDiscoveryLabel.textContent="CITY EXPLORER • "+discoveredCityLandmarks.size+" / "+mapLandmarks.length+" DISCOVERED";
    }
  }
});

// CC0 modular architectural facade asset from tevy.dev. This is a real,
// authored PBR building module (not a procedural box); it is streamed from its
// pinned public GLB URL so the repository does not need to vendor binary files.
// Asset: Stone Facade Module v2, 12 x 18.87 x 1.52 m, 12,910 triangles, 3 LODs.
// License: CC0 1.0 — https://creativecommons.org/publicdomain/zero/1.0/
function loadPhotorealisticPedestrians(){
  // CC0 rigged full-body people; lower LOD keeps mobile downloads lighter.
  const people=[
    {name:"Casual Walker",url:"https://tevy.dev/models/casual-walker/v1/lod1.glb"},
    {name:"Hiker",url:"https://tevy.dev/models/hiker/v1/lod1.glb"},
    {name:"Dog Walker",url:"https://tevy.dev/models/dog-walker/v1/lod1.glb"},
    {name:"Road Worker",url:"https://tevy.dev/models/road-worker/v1/lod1.glb"}
  ];
  const resources=new Map();
  pedestrians.forEach((person,index)=>{
    const info=people[index%people.length];
    if(!resources.has(info.url)){
      resources.set(info.url,new Promise(resolve=>{
        app.assets.loadFromUrl(info.url,"container",(error,asset)=>{
          if(error||!asset?.resource){
            console.warn("CC0 pedestrian model unavailable:",info.name,error);
            resolve(null);
          }else resolve(asset.resource);
        });
      }));
    }
    resources.get(info.url).then(resource=>{
      if(!resource||!person.entity||person.entity._destroyed||person.importedModel)return;
      const model=resource.instantiateRenderEntity({castShadows:true});
      model.name="CC0 realistic pedestrian - "+info.name;
      model.setLocalPosition(0,0,0);
      model.setLocalEulerAngles(0,180,0);
      model.setLocalScale(1,1,1);
      person.entity.addChild(model);
      enableAuthoredModelShadows(model);
      // Play the rigged GLB clips instead of leaving scanned characters frozen.
      // Keep animation results in this Promise callback scope for state assignment below.
      let clipNames=[];
      let chosen=null;
      if(resource.animations?.length){
        model.addComponent("anim",{activate:true});
        for(const animation of resource.animations){
          const clip=animation.resource;
          if(!clip)continue;
          model.anim.assignAnimation(clip.name,clip);
          clipNames.push(clip.name);
        }
        const wanted=person.activity?"idle":"walk";
        chosen=clipNames.find(name=>name.toLowerCase().includes(wanted))||clipNames[0]||null;
        if(chosen&&model.anim.baseLayer)model.anim.baseLayer.play(chosen);
        else if(!chosen)console.warn("No usable animation clip:",info.name);
      }else{
        console.warn("Pedestrian model has no embedded animations:",info.name);
      }
      // Keep the real character; hide the temporary mannequin parts only after load.
      for(const child of person.entity.children){
        if(child!==model)child.enabled=false;
      }
      person.importedModel=model;
      person.realisticModel=model;
      person.animationClips=clipNames;
      person.animationState=chosen&&chosen.toLowerCase().includes("walk")?"walk":"idle";
    });
  });
}
function enableAuthoredModelShadows(model,{stream=false}={}){
  // Imported GLBs need explicit shadow flags just like the local scene meshes.
  const components=model.findComponents("render");
  setVisualAssetShadowState(components,true);
  if(stream)registerStreamedVisualAsset(model);
}
function loadCityArchitectureAsset(name,url,placements){
  // Keep replacement buildings solid even while their optional GLB is loading.
  for(const spot of placements)registerBuildingCollider(spot.x,spot.z,spot.width||24,spot.depth||22);
  app.assets.loadFromUrl(url,"container",(error,asset)=>{
    if(error || !asset?.resource){
      console.warn("KENNIX architecture asset unavailable:",name,error);
      return;
    }
    for(const spot of placements){
      const entity=asset.resource.instantiateRenderEntity();
      entity.name=name;
      app.root.addChild(entity);
      entity.setPosition(spot.x,spot.y||0,spot.z);
      entity.setEulerAngles(0,spot.rotation||0,0);
      if(spot.scale) entity.setLocalScale(spot.scale,spot.scale,spot.scale);
      entity.enabled=true;
      enableAuthoredModelShadows(entity,{stream:true});
      const key=String(spot.x)+","+String(spot.z);
      const placeholder=cityBuildingPlaceholders.get(key);
      if(placeholder) placeholder.enabled=false;
      const landmark=novaLandmarkRoots.get(key);
      if(landmark) landmark.enabled=false;
    }
    console.info("KENNIX CC0 architecture loaded:",name,placements.length);
  });
}
function loadMovingTrafficModels(){
  // Detailed CC0 vehicles with full bodywork and interiors; mobile LOD1.
  const fleet=[
    {name:"Family Sedan",url:"https://tevy.dev/models/family-sedan/v1/lod1.glb"},
    {name:"Mid-Size SUV",url:"https://tevy.dev/models/suv/v1/lod1.glb"},
    {name:"Muscle Car",url:"https://tevy.dev/models/muscle-car/v1/lod1.glb"},
    {name:"Family Minivan",url:"https://tevy.dev/models/family-minivan/v1/lod1.glb"}
  ];
  const loaded=new Map();
  traffic.forEach((item,index)=>{
    const info=fleet[index%fleet.length];
    if(!loaded.has(info.url)){
      loaded.set(info.url,new Promise(resolve=>{
        app.assets.loadFromUrl(info.url,"container",(error,asset)=>{
          if(error||!asset?.resource){
            console.warn("CC0 traffic model unavailable:",info.name,error);
            resolve(null);
          }else resolve(asset.resource);
        });
      }));
    }
    loaded.get(info.url).then(resource=>{
      if(!resource||!item.entity||item.entity._destroyed)return;
      const model=resource.instantiateRenderEntity();
      model.name="CC0 moving traffic "+info.name;
      item.entity.addChild(model);
      model.setLocalPosition(0,0,0);
      model.setLocalScale(1,1,1);
      model.enabled=true;
      enableAuthoredModelShadows(model);
      if(item.fallbackVisuals)item.fallbackVisuals.enabled=false;
    });
  });
}
function loadParkedVehicleModels(){
  const files={sport:"sport-coupe.glb",sedan:"sedan.glb",suv:"suv.glb"};
  for(const request of parkedVehicleRequests){
    const filename=files[request.modelType]||files.sedan;
    app.assets.loadFromUrl(`${import.meta.env.BASE_URL}models/vehicles/${filename}`,"container",(error,asset)=>{
      if(error||!asset?.resource){console.warn("Parked GLB unavailable:",filename,error);return;}
      const model=asset.resource.instantiateRenderEntity();
      model.name="Imported parked "+request.modelType;
      request.vehicle.addChild(model);
      model.setLocalPosition(0,0,0);
      model.setLocalScale(1,1,1);
      model.enabled=true;
      enableAuthoredModelShadows(model);
      request.fallback.enabled=false;
    });
  }
}
function loadCityPropAsset(name,url,placements){
  // Load each authored prop once, then instance the same mesh/material set.
  // This keeps the mobile scene's download and memory footprint controlled.
  app.assets.loadFromUrl(url,"container",(error,asset)=>{
    if(error||!asset?.resource){
      console.warn("KENNIX city prop unavailable; keeping scene fallback:",name,error);
      return;
    }
    for(const spot of placements){
      const model=asset.resource.instantiateRenderEntity();
      model.name=name;
      app.root.addChild(model);
      model.setPosition(spot.x,spot.y||0,spot.z);
      model.setEulerAngles(spot.pitch||0,spot.rotation||0,spot.roll||0);
      const scale=spot.scale||1;
      model.setLocalScale(scale,scale,scale);
      const renderComponents=model.findComponents("render");
      setVisualAssetShadowState(renderComponents,true);
      registerStreamedVisualAsset(model);
    }
    console.info("Loaded authored city prop:",name,placements.length);
  });
}
function loadCityStreetFurniture(){
  // CC0 street furniture from tevy.dev, mobile LODs wherever supplied.
  // The props are deliberately kept on sidewalks, plazas and waterfront paths.
  loadCityPropAsset("CC0 concrete shrub planter",
    "https://tevy.dev/models/concrete-planter/v1/lod2.glb",[
      {x:66,y:0,z:-150,rotation:0,scale:.9},
      {x:114,y:0,z:-150,rotation:180,scale:.9},
      {x:66,y:0,z:-99,rotation:0,scale:.9},
      {x:114,y:0,z:-99,rotation:180,scale:.9},
      {x:42,y:0,z:-217,rotation:90,scale:.82},
      {x:68,y:0,z:-217,rotation:90,scale:.82}
    ]);
  loadCityPropAsset("CC0 weathered wooden park bench",
    "https://tevy.dev/models/park-bench/v1/lod2.glb",[
      {x:90,y:0,z:-151,rotation:0,scale:1},
      {x:90,y:0,z:-98,rotation:180,scale:1},
      {x:28,y:0,z:-216,rotation:90,scale:1},
      {x:82,y:0,z:-216,rotation:90,scale:1}
    ]);
  loadCityPropAsset("CC0 street recycling bin",
    "https://tevy.dev/models/street-recycling-bin/v1/lod0.glb",[
      {x:14.2,y:0,z:-178,rotation:0},
      {x:-14.2,y:0,z:-58,rotation:180},
      {x:14.2,y:0,z:62,rotation:0},
      {x:-14.2,y:0,z:182,rotation:180},
      {x:60,y:0,z:-126,rotation:90},
      {x:120,y:0,z:-126,rotation:-90}
    ]);
  loadCityPropAsset("CC0 street drainage grate",
    "https://tevy.dev/models/street-gully-grate/v1/lod0.glb",[
      {x:8.5,y:.015,z:-180,rotation:0},
      {x:-8.5,y:.015,z:-120,rotation:90},
      {x:8.5,y:.015,z:-60,rotation:0},
      {x:-8.5,y:.015,z:0,rotation:90},
      {x:8.5,y:.015,z:60,rotation:0},
      {x:-8.5,y:.015,z:120,rotation:90},
      {x:8.5,y:.015,z:180,rotation:0}
    ]);
}
function loadCityStreetLampModels(){
  // Detailed authored CC0 lamps replace temporary poles only after the GLB loads.
  // The separate light entities remain active for actual night-time illumination.
  const url="https://tevy.dev/models/city-street-lamp/v1/lod1.glb";
  app.assets.loadFromUrl(url,"container",(error,asset)=>{
    if(error||!asset?.resource){
      console.warn("KENNIX detailed street lamp unavailable; retaining local meshes.",error);
      return;
    }
    for(const item of streetLights){
      if(!item.root||item.root._destroyed)continue;
      const model=asset.resource.instantiateRenderEntity();
      model.name="CC0 detailed city street lamp";
      item.root.addChild(model);
      model.setLocalPosition(0,0,0);
      model.setLocalEulerAngles(0,0,0);
      model.setLocalScale(.72,.72,.72);
      item.root.children.forEach(child=>{if(child!==model)child.enabled=false;});
      model.findComponents("render").forEach(component=>{
        component.castShadows=true;
        component.receiveShadows=true;
      });
    }
    console.info("Loaded detailed CC0 city street lamps:",streetLights.length);
  });
}
function loadCityNature(){
  // Photoreal botanical assets, CC0 1.0, using compact mobile LOD2 meshes.
  // Each tree replaces a temporary primitive tree only after its GLB loads.
  const species=[
    {name:"African Baobab",url:"https://tevy.dev/models/baobab-tree/v1/lod2.glb",scale:.62},
    {name:"Mature Plane Tree",url:"https://tevy.dev/models/plane-tree/v1/lod2.glb",scale:.43},
    {name:"Red Mangrove",url:"https://tevy.dev/models/mangrove-tree/v1/lod2.glb",scale:.78},
    {name:"Cherry Blossom",url:"https://tevy.dev/models/cherry-blossom-tree/v1/lod2.glb",scale:.58},
    {name:"Olive Tree",url:"https://tevy.dev/models/olive-tree/v1/lod2.glb",scale:.62}
  ];
  const resources=new Map();
  streetTreeSlots.forEach(slot=>{
    const speciesInfo=species[slot.index%species.length];
    if(!resources.has(speciesInfo.url)){
      resources.set(speciesInfo.url,new Promise(resolve=>{
        app.assets.loadFromUrl(speciesInfo.url,"container",(error,asset)=>{
          if(error||!asset?.resource){
            console.warn("KENNIX CC0 tree unavailable:",speciesInfo.name,error);
            resolve(null);
          }else resolve(asset.resource);
        });
      }));
    }
    resources.get(speciesInfo.url).then(resource=>{
      if(!resource)return;
      const tree=resource.instantiateRenderEntity();
      tree.name="CC0 realistic street tree - "+speciesInfo.name;
      app.root.addChild(tree);
      tree.setPosition(slot.x,0,slot.z);
      tree.setEulerAngles(0,(slot.index*47)%360,0);
      tree.setLocalScale(speciesInfo.scale,speciesInfo.scale,speciesInfo.scale);
      enableAuthoredModelShadows(tree,{stream:true});
      tree.findComponents("render").forEach(component=>{
        component.castShadows=true;
        component.receiveShadows=true;
        component.meshInstances.forEach(instance=>{
          instance.castShadow=true;
          instance.receiveShadow=true;
        });
      });
      if(slot.root)slot.root.enabled=false;
      else{
        slot.trunk.enabled=false;
        slot.crown.enabled=false;
        (slot.foliage||[]).forEach(part=>part.enabled=false);
      }
    });
  });
}
function loadCityArchitecture(){
  // CC0 1.0 models from tevy.dev. Pinned versions and mobile LODs.
  loadCityArchitectureAsset("CC0 stone facade module",
    "https://tevy.dev/models/facade-stone-module/v2/lod1.glb",
    [
      {x:-27.2,z:-175,rotation:90},{x:27.2,z:-175,rotation:-90},
      {x:-27.2,z:-105,rotation:90},{x:27.2,z:-105,rotation:-90},
      {x:-27.2,z:105,rotation:90},{x:27.2,z:105,rotation:-90}
    ]);
  loadCityArchitectureAsset("CC0 detailed six-storey apartment block",
    "https://tevy.dev/models/apartment-block/v2/lod1.glb",
    [
      {x:-90,z:-175},{x:90,z:-175},{x:-90,z:175},{x:90,z:175},
      // Six authored apartment facades replace the plain roadside shells
      // in the first playable boulevard, close enough to be clearly visible.
      {x:-20,z:-48,scale:.55,rotation:180},{x:20,z:-48,scale:.55},
      {x:-20,z:-10,scale:.55,rotation:180},{x:20,z:-10,scale:.55},
      {x:-20,z:28,scale:.55,rotation:180},{x:20,z:28,scale:.55}
    ]);
  loadCityArchitectureAsset("CC0 supermarket building",
    "https://tevy.dev/models/supermarket-shell/v2/lod1.glb",
    [{x:-90,z:-105,rotation:0}]);
  // Smaller commercial buildings help break up the repeated tower silhouettes.
  loadCityArchitectureAsset("CC0 three-storey corner shop block",
    "https://tevy.dev/models/corner-shop-block/v2/lod1.glb",
    [{x:150,z:-175,rotation:0},{x:150,z:105,rotation:180}]);
  loadCityArchitectureAsset("CC0 glass office facade module",
    "https://tevy.dev/models/facade-office-module/v1/lod1.glb",
    [
      {x:150,z:-105,rotation:90},{x:150,z:-105,y:16,rotation:90},
      {x:150,z:-105,y:32,rotation:90}
    ]);
  loadCityArchitectureAsset("CC0 neighbourhood grocery shop",
    "https://tevy.dev/models/village-shop/v2/lod1.glb",
    [{x:-150,z:105,rotation:0}]);
  // Ground-level commercial frontage: replace an empty roadside block with
  // a detailed, authored shop facade rather than another procedural box.
  // CC0 1.0, pinned v2; the module is 12 m wide and 6 m tall.
  loadCityArchitectureAsset("CC0 detailed downtown storefront",
    "https://tevy.dev/models/storefront-module/v2/lod1.glb",
    [{x:150,z:-35,rotation:0},{x:150,z:35,rotation:180}]);
  // Industrial Edge: replace an additional generic workshop-sized plot with
  // a complete authored repair garage. CC0 1.0, pinned v2, mobile LOD1.
  loadCityArchitectureAsset("CC0 industrial car repair workshop",
    "https://tevy.dev/models/workshop-building/v2/lod1.glb",
    [{x:-94,z:215,rotation:0}]);
  // Ground-level street commerce: detailed CC0 food carts and low plastic stools
  // add believable market activity without replacing the Nigerian stall layout.
  loadCityArchitectureAsset("CC0 street food stall cart",
    "https://tevy.dev/models/street-food-stall-cart/v1/lod1.glb",
    [{x:72,z:-113,rotation:90},{x:108,z:-113,rotation:-90}]);
  loadCityArchitectureAsset("CC0 low plastic market stools",
    "https://tevy.dev/models/low-plastic-stool/v1/lod1.glb",
    [{x:74,z:-110,rotation:0},{x:76,z:-110,rotation:0},{x:104,z:-110,rotation:0},{x:106,z:-110,rotation:0}]);
  // Replace three procedural tower shells with complete authored city buildings.
  loadCityArchitectureAsset("CC0 mixed-use urban tenant building",
    "https://tevy.dev/models/mixed-tenant-block/v1/lod1.glb",
    [{x:-30,z:-105,rotation:0}]);
  loadCityArchitectureAsset("CC0 narrow multi-storey city building",
    "https://tevy.dev/models/pencil-building/v1/lod1.glb",
    [{x:30,z:105,rotation:0}]);
  loadCityArchitectureAsset("CC0 school building",
    "https://tevy.dev/models/school-building/v1/lod1.glb",
    [{x:-150,z:35,rotation:90}]);
}

app.start();
let firstRenderSeen=false;
app.on("postrender",()=>{
 if(firstRenderSeen)return;
 firstRenderSeen=true;
 runtimeNotice.classList.remove("visible");
});
setTimeout(()=>{
 if(!firstRenderSeen&&!runtimeNotice.classList.contains("visible")){
  showRuntimeNotice("3D VIEW NOT READY","The page loaded, but the 3D scene has not rendered. Please refresh once; if it stays blank, send us this screen.");
 }
},10000);
activateVehicleModel();
loadImportedVehicleModels();
loadCityNature();
loadCityStreetLampModels();
loadCityStreetFurniture();
loadCityArchitecture();
loadParkedVehicleModels();
loadMovingTrafficModels();
loadSpecialTrafficModels();
loadPhotorealisticPedestrians();