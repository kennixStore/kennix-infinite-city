// Resolve bundled public assets against Vite's configured deployment base.
// GitHub Pages hosts this game beneath /kennix-infinite-city/, not the domain root.
const deploymentBase = import.meta.env?.BASE_URL || "/";

export function publicAssetUrl(path) {
  const base = deploymentBase.endsWith("/") ? deploymentBase : deploymentBase + "/";
  return base + String(path).replace(/^\\/+/, "");
}
