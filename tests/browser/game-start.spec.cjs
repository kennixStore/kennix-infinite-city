const { test, expect } = require("@playwright/test");

test("game page and production assets are served correctly", async ({ request }) => {
  const response = await request.get("/");
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('<canvas id="application"');
  expect(html).toContain("KENNIX: INFINITE CITY");
  const scriptPath = html.match(/src="([^"]+\\.js)"/)?.[1];
  const stylePath = html.match(/href="([^"]+\\.css)"/)?.[1];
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

test("3D startup diagnostics in desktop and Android-sized browsers", async ({ page }, testInfo) => {
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("requestfailed", request => failedRequests.push({url:request.url(),failure:request.failure()?.errorText}));
  await page.goto("/", { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(8000);
  const diagnostics = await page.evaluate(() => {
    const canvas = document.querySelector("#application");
    const stage = document.querySelector("#game-stage");
    const style = canvas ? getComputedStyle(canvas) : null;
    const gl = canvas ? (canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl")) : null;
    return {
      title:document.title,
      canvasExists:!!canvas,
      canvasRect:canvas ? canvas.getBoundingClientRect().toJSON() : null,
      canvasStyle:style ? {display:style.display,visibility:style.visibility,opacity:style.opacity,width:style.width,height:style.height} : null,
      canvasBuffer:canvas ? {width:canvas.width,height:canvas.height} : null,
      webgl:!!gl,
      contextLost:gl ? gl.isContextLost() : null,
      stageRect:stage ? stage.getBoundingClientRect().toJSON() : null,
      runtimeNotice:document.querySelector("#runtime-notice")?.innerText || null,
      bodyText:document.body.innerText.slice(0,1000),
      scriptUrls:[...document.scripts].map(s=>s.src)
    };
  });
  await page.screenshot({ path: testInfo.outputPath("game-startup-diagnostic.png"), fullPage: false });
  console.log("KENNIX_STARTUP_DIAGNOSTICS", JSON.stringify({diagnostics,pageErrors,consoleErrors,failedRequests}));
  expect(diagnostics.canvasExists, JSON.stringify({diagnostics,pageErrors,consoleErrors,failedRequests})).toBe(true);
  expect(diagnostics.webgl, JSON.stringify({diagnostics,pageErrors,consoleErrors,failedRequests})).toBe(true);
  expect(pageErrors).toEqual([]);
});
