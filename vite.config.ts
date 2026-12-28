import { defineConfig, type Plugin } from "vitest/config";
import { buildCsp } from "./src/csp";

const CSP_META_RE = /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*"\s*\/>/;

function cspPlugin(): Plugin {
  let command: "build" | "serve" = "build";
  return {
    name: "zahraj-mi-csp",
    configResolved(config) {
      command = config.command;
    },
    transformIndexHtml(html) {
      if (command === "serve") {
        // Vite dev server injects inline HMR/client scripts; enforce CSP in production builds.
        return html.replace(CSP_META_RE, "");
      }
      const csp = buildCsp(process.env.VITE_AI_API_URL);
      return html.replace(CSP_META_RE, `<meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    },
  };
}

export default defineConfig({
  plugins: [cspPlugin()],
  base: process.env.BASE_PATH ?? "/",
  define: { __APP_VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 7) ?? "dev") },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
  test: { exclude: ["e2e/**", "worker/**", "node_modules/**"] },
});
