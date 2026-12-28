import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

function offlinePlugin(): Plugin {
  return {
    name: "zahraj-mi-offline",
    apply: "build",
    writeBundle({ dir }, bundle) {
      if (!dir) throw new Error("Missing build directory");
      const files = [
        ...Object.keys(bundle),
        "init.js", "favicon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "manifest.webmanifest",
        ...readdirSync(join(dir, "demo")).map(file => "demo/" + file),
        ...readdirSync(join(dir, "samples/piano")).filter(file => file.endsWith(".mp3")).map(file => "samples/piano/" + file),
      ].sort();
      const worker = readFileSync("scripts/sw.js", "utf8");
      const hash = createHash("sha256").update(worker);
      for (const file of files) hash.update(file).update(readFileSync(join(dir, file)));
      const config = `const CACHE = "${hash.digest("hex")}", FILES = ${JSON.stringify(files)};`;
      writeFileSync(join(dir, "sw.js"), config + "\n" + worker);
    },
  };
}

export default defineConfig({
  plugins: [cspPlugin(), offlinePlugin()],
  base: process.env.BASE_PATH ?? "/",
  define: { __APP_VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 7) ?? "dev") },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
  test: { exclude: ["e2e/**", "worker/**", "node_modules/**"] },
});
