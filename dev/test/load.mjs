// Loads one of the plugin's JavaScript files the way QML does: as a script
// with a global scope of its own, so Api.js and Model.js cannot see each other
// here either. The files are read as they ship; nothing is compiled.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

export const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * @param {string} name a file at the plugin root, e.g. "Api.js"
 * @param {string} [base] another checkout's root, ending in "/"
 */
export function load(name, base = root) {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(base + name, "utf8"), context, { filename: name });
  return context;
}

// Objects made inside the script's context have that context's prototypes, and
// deepStrictEqual compares prototypes too. Comparing their JSON compares what
// the panel actually receives.
export function plain(value) {
  return JSON.parse(JSON.stringify(value));
}
