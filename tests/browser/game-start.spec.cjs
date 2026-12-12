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

test("3D game canvas initializes in desktop and Android-sized browsers", async ({ page }, testInfo) => {
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const canvas = page.locator("#application");
  await expect(canvas).toBeVisible();
  await page.waitForFunction(() => {
    const element = document.querySelector("#application");
    if (!element || element.width < 2 || element.height < 2) return false;
    const gl = element.getContext("webgl2") || element.getContext("webgl") || element.getContext("experimental-webgl");
    return !!gl && !gl.isContextLost();
  }, { timeout: 30000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: testInfo.outputPath("game-scene.png"), fullPage: false });
  expect(pageErrors).toEqual([]);
});
