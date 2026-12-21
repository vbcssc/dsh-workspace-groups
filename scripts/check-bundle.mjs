/**
 * Smoke-check the built halves without a browser: run the loader closure
 * against a stub module table, assert the exported plugin face, and confirm
 * every bare specifier it asks for is on the shell baseline whitelist.
 */
import { readFileSync } from "node:fs"
import { createContext, runInContext } from "node:vm"

const BASELINE = new Set([
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "@deepseek-ai/dsh-client-ui-primitives",
])

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8")
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))

let handed = null
const sandbox = {
  window: { __ModuleLoader__: { load(entry) { handed = entry } } },
  Symbol, console,
}
runInContext(source, createContext(sandbox))

if (handed === null) throw new Error("client.js never called window.__ModuleLoader__.load")
if (handed.id !== manifest.name) {
  throw new Error(`client.js declares id ${handed.id}, package is ${manifest.name}`)
}

const requested = []
const exports = handed.factory((specifier) => {
  requested.push(specifier)
  if (!BASELINE.has(specifier)) throw new Error(`client.js requested non-baseline module: ${specifier}`)
  return {}
})

if (typeof exports.apply !== "function") throw new Error("client.js exports no apply function")
if (!Array.isArray(exports.inject)) throw new Error("client.js exports no inject list")

const host = await import(new URL("../lib/index.js", import.meta.url))
if (typeof host.apply !== "function") throw new Error("lib/index.js exports no apply function")

console.log(JSON.stringify({ id: handed.id, inject: exports.inject, requires: [...new Set(requested)], bytes: source.length }, null, 2))
