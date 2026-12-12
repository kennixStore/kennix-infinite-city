const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

test("game boots and exposes a usable 3D viewport", async ({ page }, testInfo) => {
  test.setTimeout(60000);
  const pageErrors = [];
  const failedRequests = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("requestfailed", request => failedRequests.push({url:request.url(),failure:request.failure()?.errorText}));
  const response = await page.goto("/", { waitUntil: "domcontentloaded", timeout:30000 });
  expect(response?.ok()).toBeTruthy();
  await expect(page.locator("#application")).toBeAttached({timeout:15000});
  const dimensions = await page.locator("#application").evaluate(el => ({
    width:el.width,height:el.height,clientWidth:el.clientWidth,clientHeight:el.clientHeight,
    engine:el.dataset.engine
  }));
  expect(dimensions.clientWidth).toBeGreaterThan(100);
  expect(dimensions.clientHeight).toBeGreaterThan(100);
  expect(dimensions.width).toBeGreaterThan(100);
  expect(dimensions.height).toBeGreaterThan(100);
  expect(dimensions.engine).toContain("PlayCanvas");
  expect(pageErrors).toEqual([]);
  const outputDir = path.join(process.cwd(), "artifacts");
  fs.mkdirSync(outputDir, { recursive: true });
  await page.screenshot({
    path:path.join(outputDir,testInfo.project.name+".png"),
    fullPage:false, animations:"disabled", timeout:12000
  });
  console.log("GAME_VIEWPORT_OK",JSON.stringify({project:testInfo.project.name,dimensions,failedRequests}));
});
