/**
 * Build of the standalone plugin: a Host half Node imports, and a browser half
 * the shell module loader evaluates. The browser bundle is one loader closure;
 * the shell supplies React and the shared primitives, everything else is inlined.
 */
import { readFileSync } from "node:fs"
import { defineConfig } from "tsdown"

const manifest = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { name: string }

const BASELINE = [
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "@deepseek-ai/dsh-client-ui-primitives",
]

const HOST = {
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  outDir: "lib",
  clean: false,
  dts: false,
  external: ["@deepseek-ai/cordis", "@deepseek-ai/schemastery"],
  outputOptions: { entryFileNames: "index.js" },
}

const CLIENT = {
  entry: { client: "src/client/index.ts" },
  format: ["cjs"],
  platform: "browser",
  target: "es2024",
  outDir: "lib",
  clean: false,
  dts: false,
  external: BASELINE,
  outputOptions: {
    entryFileNames: "client.js",
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(manifest.name)}, factory: (require) => { var module = { exports: {} }; var exports = module.exports;`,
    footer: "return module.exports } });",
  },
}

export default defineConfig([HOST, CLIENT])
