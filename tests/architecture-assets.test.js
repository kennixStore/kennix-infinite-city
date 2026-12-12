import test from "node:test";
import assert from "node:assert/strict";
import { FIRST_DISTRICT_ARCHITECTURE, fitArchitectureScale } from "../src/architecture-assets.js";

test("first district architecture catalog fills 36 unique building plots",()=>{
  const placements=FIRST_DISTRICT_ARCHITECTURE.flatMap(item=>item.placements);
  assert.equal(FIRST_DISTRICT_ARCHITECTURE.length,9);
  assert.equal(placements.length,36);
  assert.equal(new Set(placements.map(({x,z})=>x+","+z)).size,36);
  for(const item of FIRST_DISTRICT_ARCHITECTURE){
    assert.match(item.url,/^https:\/\/tevy\.dev\/models\/.+\.glb$/);
    assert.equal(item.placements.length,4);
  }
});

test("architecture fitting respects width, depth and height limits",()=>{
  const scale=fitArchitectureScale({width:80,depth:40,height:60},{maxWidth:24,maxDepth:20,maxHeight:30});
  assert.equal(scale,0.3);
});

test("architecture fitting handles invalid bounds safely",()=>{
  assert.equal(fitArchitectureScale(null),1);
  assert.equal(fitArchitectureScale({width:0,depth:4,height:5}),1);
  assert.equal(fitArchitectureScale({width:10000,depth:10000,height:10000},{minScale:0.05}),0.05);
});
