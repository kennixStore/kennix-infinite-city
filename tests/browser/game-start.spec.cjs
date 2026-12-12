const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

test("game starts and renders the first district on the target viewport", async ({ page }, testInfo) => {
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#application")).toBeVisible();
  await page.waitForTimeout(12000);

  const canvas = page.locator("#application");
  const dimensions = await canvas.evaluate(el => ({
    width: el.width,
    height: el.height,
    clientWidth: el.clientWidth,
    clientHeight: el.clientHeight
  }));
  expect(dimensions.width).toBeGreaterThan(100);
  expect(dimensions.height).toBeGreaterThan(100);
  expect(dimensions.clientWidth).toBeGreaterThan(100);
  expect(dimensions.clientHeight).toBeGreaterThan(100);
  await expect(page.locator("#runtime-notice.visible")).toHaveCount(0);
  expect(pageErrors).toEqual([]);

  const outputDir = path.join(process.cwd(), "artifacts");
  fs.mkdirSync(outputDir, { recursive: true });
  await page.screenshot({
    path: path.join(outputDir, testInfo.project.name + ".png"),
    fullPage: true,
    animations: "disabled"
  });
});
