// What the tests share. The plugin's own modules are imported as they ship.
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));

// Compared as JSON: what the panel receives, whatever made the objects.
/** @param {any} value */
export function plain(value) {
  return JSON.parse(JSON.stringify(value));
}
