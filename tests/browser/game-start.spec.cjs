const { test, expect } = require("@playwright/test");

test("game page and production assets are served correctly", async ({ request }) => {
  const response = await request.get("/");
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('<canvas id="application"');
  expect(html).toContain("KENNIX: INFINITE CITY");
  const scriptPath = html.match(/src="([^"]+\.js)"/)?.[1];
  const stylePath = html.match(/href="([^"]+\.css)"/)?.[1];
  expect(scriptPath).toBeTruthy();
  expect(stylePath).toBeTruthy();
  const [script, style] = await Promise.all([
    request.get(new URL(scriptPath, response.url()).toString()),
    request.get(new URL(stylePath, response.url()).toString())
  ]);
  expect(script.status()).toBe(200);
  expect(style.status()).toBe(200);
  expect(await script.text()).toContain("PlayCanvas");
  expect(await style.text()).toContain("#application");
});

test("all first-district authored building assets are reachable GLB files", async ({ request }) => {
  const urls = ["https://tevy.dev/models/apartment-block/v2/lod1.glb","https://tevy.dev/models/corner-shop-block/v2/lod1.glb","https://tevy.dev/models/mixed-tenant-block/v1/lod1.glb","https://tevy.dev/models/pencil-building/v1/lod1.glb","https://tevy.dev/models/village-shop/v2/lod1.glb","https://tevy.dev/models/workshop-building/v2/lod1.glb","https://tevy.dev/models/supermarket-shell/v2/lod1.glb","https://tevy.dev/models/harbour-office/v1/lod1.glb","https://tevy.dev/models/office-tower/v2/lod1.glb"];
  const results = await Promise.all(urls.map(async url => {
    try {
      const response = await request.get(url, { timeout: 30000 });
      const bytes = await response.body();
      const magic = bytes.subarray(0, 4).toString("ascii");
      const version = bytes.readUInt32LE(4);
      const declaredLength = bytes.readUInt32LE(8);
      const jsonChunkLength = bytes.readUInt32LE(12);
      const jsonChunkType = bytes.readUInt32LE(16);
      const document = JSON.parse(bytes.subarray(20, 20 + jsonChunkLength).toString("utf8").trim());
      return {
        url, status: response.status(), magic, version,
        declaredLength, actualLength: bytes.length, jsonChunkType,
        gltfVersion: document.asset?.version,
        meshes: document.meshes?.length || 0,
        nodes: document.nodes?.length || 0
      };
    } catch (error) {
      return { url, error: error.message };
    }
  }));
  console.log("KENNIX_ARCHITECTURE_ASSET_CHECK", JSON.stringify(results));
  for (const result of results) {
    expect(result.error || [200, 206].includes(result.status), JSON.stringify(result)).toBeTruthy();
    expect(result.magic, JSON.stringify(result)).toBe("glTF");
    expect(result.version, JSON.stringify(result)).toBe(2);
    expect(result.declaredLength, JSON.stringify(result)).toBe(result.actualLength);
    expect(result.jsonChunkType, JSON.stringify(result)).toBe(0x4e4f534a);
    expect(result.gltfVersion, JSON.stringify(result)).toBe("2.0");
    expect(result.meshes, JSON.stringify(result)).toBeGreaterThan(0);
    expect(result.nodes, JSON.stringify(result)).toBeGreaterThan(0);
  }
});
