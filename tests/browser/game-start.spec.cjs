const { test, expect } = require("@playwright/test");

test("game mounts its PlayCanvas viewport and reaches the first rendered frame", async ({ page }, testInfo) => {
  test.setTimeout(75000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const response = await page.goto("/", { waitUntil: "domcontentloaded", timeout:30000 });
  expect(response?.ok()).toBeTruthy();

  // The game builds a large WebGL city. Read its state in one page evaluation
  // after startup rather than repeatedly polling selectors while frames render.
  await page.waitForTimeout(18000);
  const state = await page.evaluate(() => {
    const canvas = document.querySelector("#application");
    const notice = document.querySelector("#runtime-notice");
    return {
      title: document.title,
      canvasPresent: Boolean(canvas),
      canvasWidth: canvas?.width || 0,
      canvasHeight: canvas?.height || 0,
      clientWidth: canvas?.clientWidth || 0,
      clientHeight: canvas?.clientHeight || 0,
      engine: canvas?.dataset.engine || "",
      runtimeNoticeVisible: Boolean(notice?.classList.contains("visible")),
      bodyClass: document.body.className
    };
  });
  console.log("GAME_RUNTIME_STATE", JSON.stringify({ project:testInfo.project.name, ...state, pageErrors }));
  expect(state.title).toContain("KENNIX");
  expect(state.canvasPresent).toBeTruthy();
  expect(state.canvasWidth).toBeGreaterThan(100);
  expect(state.canvasHeight).toBeGreaterThan(100);
  expect(state.clientWidth).toBeGreaterThan(100);
  expect(state.clientHeight).toBeGreaterThan(100);
  expect(state.engine).toContain("PlayCanvas");
  expect(state.runtimeNoticeVisible).toBeFalsy();
  expect(pageErrors).toEqual([]);
});
