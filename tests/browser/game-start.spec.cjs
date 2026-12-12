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
      const response = await request.get(url, {
        headers: { Range: "bytes=0-3" },
        timeout: 30000
      });
      const bytes = await response.body();
      const magic = bytes.subarray(0, 4).toString("ascii");
      return { url, status: response.status(), magic, bytes: bytes.length };
    } catch (error) {
      return { url, error: error.message };
    }
  }));
  console.log("KENNIX_ARCHITECTURE_ASSET_CHECK", JSON.stringify(results));
  for (const result of results) {
    expect(result.error || [200, 206].includes(result.status), JSON.stringify(result)).toBeTruthy();
    expect(result.magic, JSON.stringify(result)).toBe("glTF");
  }
});

test("first district scene is visible and produces a browser capture", async ({ page }, testInfo) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(10000);
  const scene = await page.evaluate(() => {
    const canvas = document.querySelector("#application");
    const stage = document.querySelector("#game-stage");
    const rect = element => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return {
      canvas: rect(canvas),
      stage: rect(stage),
      canvasBuffer: canvas ? { width: canvas.width, height: canvas.height } : null,
      runtimeNotice: document.querySelector("#runtime-notice")?.innerText || null,
      visibleText: document.body.innerText.slice(0, 500)
    };
  });
  await page.screenshot({ path: testInfo.outputPath("first-district-scene.png"), fullPage: false });
  console.log("KENNIX_FIRST_DISTRICT_SCENE", JSON.stringify({ scene, errors }));
  expect(scene.canvas, JSON.stringify(scene)).not.toBeNull();
  expect(scene.canvas.width, JSON.stringify(scene)).toBeGreaterThan(100);
  expect(scene.canvas.height, JSON.stringify(scene)).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});
