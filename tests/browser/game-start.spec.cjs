const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

test("game starts and renders the first district on the target viewport", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const pageErrors = [];
  const failedRequests = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("requestfailed", request => failedRequests.push({url:request.url(),failure:request.failure()?.errorText}));
  const response = await page.goto("/", { waitUntil: "domcontentloaded", timeout:30000 });
  await page.waitForTimeout(3000);
  const diagnostic = await page.evaluate(() => ({
    url: location.href, title: document.title,
    body: document.body?.innerText?.slice(0,1000),
    html: document.documentElement?.outerHTML?.slice(0,3000),
    canvasCount: document.querySelectorAll("canvas").length
  }));
  console.log("BROWSER_DIAGNOSTIC",JSON.stringify({status:response?.status(),...diagnostic,pageErrors,failedRequests}));
  const outputDir = path.join(process.cwd(), "artifacts");
  fs.mkdirSync(outputDir, { recursive: true });
  await page.screenshot({path:path.join(outputDir,testInfo.project.name+".png"),fullPage:true});
  expect(response?.ok()).toBeTruthy();
  await expect(page.locator("#application")).toBeAttached({timeout:10000});
  const dimensions = await page.locator("#application").evaluate(el => ({
    width:el.width,height:el.height,clientWidth:el.clientWidth,clientHeight:el.clientHeight
  }));
  expect(dimensions.clientWidth).toBeGreaterThan(100);
  expect(dimensions.clientHeight).toBeGreaterThan(100);
  expect(pageErrors).toEqual([]);
});
