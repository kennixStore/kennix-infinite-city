// First-district authored architecture catalog.
// Asset files are CC0 GLBs hosted by tevy.dev; procedural shells remain as fallbacks.
export const FIRST_DISTRICT_ARCHITECTURE = [
  {name:"CC0 apartment block",url:"https://tevy.dev/models/apartment-block/v2/lod1.glb",placements:[{x:-150,z:-175},{x:30,z:-105},{x:-150,z:35},{x:30,z:105}]},
  {name:"CC0 corner shop block",url:"https://tevy.dev/models/corner-shop-block/v2/lod1.glb",placements:[{x:-90,z:-175},{x:90,z:-105},{x:-90,z:35},{x:90,z:105}]},
  {name:"CC0 mixed-use tenant building",url:"https://tevy.dev/models/mixed-tenant-block/v1/lod1.glb",placements:[{x:-30,z:-175},{x:150,z:-105},{x:-30,z:35},{x:150,z:105}]},
  {name:"CC0 narrow multi-storey building",url:"https://tevy.dev/models/pencil-building/v1/lod1.glb",placements:[{x:30,z:-175},{x:-150,z:-35},{x:30,z:35},{x:-150,z:175}]},
  {name:"CC0 neighbourhood grocery",url:"https://tevy.dev/models/village-shop/v2/lod1.glb",placements:[{x:90,z:-175},{x:-90,z:-35},{x:90,z:35},{x:-90,z:175}]},
  {name:"CC0 repair workshop",url:"https://tevy.dev/models/workshop-building/v2/lod1.glb",placements:[{x:150,z:-175},{x:-30,z:-35},{x:150,z:35},{x:-30,z:175}]},
  {name:"CC0 supermarket building",url:"https://tevy.dev/models/supermarket-shell/v2/lod1.glb",placements:[{x:-150,z:-105},{x:30,z:-35},{x:-150,z:105},{x:30,z:175}]},
  {name:"CC0 harbour control office",url:"https://tevy.dev/models/harbour-office/v1/lod1.glb",placements:[{x:-90,z:-105},{x:90,z:-35},{x:-90,z:105},{x:90,z:175}]},
  {name:"CC0 office tower",url:"https://tevy.dev/models/office-tower/v2/lod1.glb",placements:[{x:-30,z:-105},{x:150,z:-35},{x:-30,z:105},{x:150,z:175}]}
];

export function fitArchitectureScale(bounds,{maxWidth=28,maxDepth=26,maxHeight=38,minScale=0.05,maxScale=3}={}){
  if(!bounds)return 1;
  const width=Number(bounds.width);
  const depth=Number(bounds.depth);
  const height=Number(bounds.height);
  const dimensions=[width,depth,height];
  if(dimensions.some(value=>!Number.isFinite(value)||value<=0))return 1;
  const ratios=[maxWidth/width,maxDepth/depth,maxHeight/height];
  const scale=Math.min(...ratios);
  return Math.max(minScale,Math.min(maxScale,scale));
}
