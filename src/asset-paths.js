// Resolve bundled public assets against Vite's configured deployment base.
// GitHub Pages hosts this game beneath /kennix-infinite-city/, not the domain root.
const deploymentBase = import.meta.env?.BASE_URL || "/";

export function publicAssetUrl(path, configuredBase = deploymentBase) {
  const base = configuredBase.endsWith("/") ? configuredBase : configuredBase + "/";
  let relativePath = String(path);
  while (relativePath.startsWith("/")) relativePath = relativePath.slice(1);
  return base + relativePath;
}
