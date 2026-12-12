const { test, expect } = require("@playwright/test");

test("game delivery shell and desktop/mobile entry points are reachable", async ({ request }) => {
  const response = await request.get("/");
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('<canvas id="application"');
  expect(html).toContain('KENNIX: INFINITE CITY');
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
  const js = await script.text();
  const css = await style.text();
  expect(js).toContain("PlayCanvas");
  expect(css).toContain("#application");
});
