// Three checks the type checker cannot make, because they are about how QML
// loads the plugin's JavaScript rather than about the JavaScript itself.
//
// 1. Everything the QML takes from a module exists in it. QML reaches into them
//    by name at runtime, and nothing else notices a name that has gone: the
//    copy key called a function for months after b88fa89 removed it, and threw
//    every time it was pressed.
//
// 2. Each module parses as ES2017. Qt's engine is roughly that: object spread,
//    measured on Qt 6.11 and 6.12, stops the file loading at all.
//
// 3. Every Pve.x the QML uses is a member of the shared service, Service.qml,
//    and qmldir gives it that name. A wrong one reads as undefined.
//
//   node check-qml.mjs [plugin-dir]     defaults to this checkout
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "acorn";
import { root } from "./test/load.mjs";

const base = process.argv[2] ? resolve(process.argv[2]) + "/" : root;
let failures = 0;
const fail = (/** @type {string} */ message) => { failures++; console.error("✗ " + message); };

// Everything that ships, folders included; not the development and demo files.
const shipped = readdirSync(base, { recursive: true, encoding: "utf8" })
  .filter((f) => !/^(dev|docs|node_modules|\.[^/]*)\//.test(f)).sort();
const qmlFiles = shipped.filter((f) => f.endsWith(".qml"));
const modules = shipped.filter((f) => f.endsWith(".mjs"));

/** @type {Record<string, Set<string>>} */
const exported = {};
for (const file of modules) {
  try {
    parse(readFileSync(base + file, "utf8"), { ecmaVersion: 2017, sourceType: "module" });
    exported[file] = new Set(Object.keys(await import(pathToFileURL(base + file).href)));
  } catch (e) {
    const at = e.loc ? `:${e.loc.line}:${e.loc.column + 1}` : "";
    fail(`${file}${at} does not load as an ES2017 module (${e.message}). ` +
      "Qt's engine rejects newer syntax such as object spread; write it without.");
  }
}

// Comments are blanked rather than removed, so line numbers stay right. A `//`
// that follows a colon is a URL (https://…), not a comment.
/** @param {string} text */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** @param {string} file @returns {Map<string, string>} each member of a component, and its type */
const membersOf = (file) => new Map([...stripComments(readFileSync(base + file, "utf8"))
  .matchAll(/^  (?:(?:readonly |required )*property ([\w<>.]+)|function) (\w+)/gm)].map((m) => [m[2], m[1] || ""]));
const service = stripComments(readFileSync(base + "Service.qml", "utf8"));
const members = membersOf("Service.qml");
// The service's features are components of ours, so their members count too.
/** @type {Map<string, Map<string, string>>} */
const features = new Map();
for (const [name, type] of members) {
  const file = qmlFiles.find((f) => f.endsWith(`/${type}.qml`));
  if (file) features.set(name, membersOf(file));
}
if (!/^singleton Pve 1\.0 Service\.qml$/m.test(readFileSync(base + "qmldir", "utf8")) || !/^pragma Singleton$/m.test(service))
  fail("qmldir and Service.qml must agree that Pve is a singleton, or every monitor gets its own");

let uses = 0;
for (const file of qmlFiles) {
  const text = stripComments(readFileSync(base + file, "utf8"));
  /** @type {Record<string, [string, Set<string>]>} */
  const names = {};
  for (const m of text.matchAll(/^import "([^"]+\.m?js)" as (\w+)/gm)) {
    const target = join(dirname(file), m[1]);
    if (exported[target]) names[m[2]] = [target, exported[target]];
    else fail(`${file} imports ${m[1]}, which is not there`);
    if (!new RegExp(`\\b${m[2]}\\.\\w`).test(text)) fail(`${file} imports ${m[1]} and never uses it`);
  }
  text.split("\n").forEach((line, i) => {
    if (/^\s*import\b/.test(line)) return;
    // Pve.x and Pve.power.x from the panel, service.x and service.power.x from a
    // feature, root.x and root.power.x inside the service itself.
    for (const m of line.matchAll(/(?<![\w.])(?:Pve|\w+\.service|service|root)\.(\w+)(?:\.(\w+))?/g)) {
      if (m[0].startsWith("root.") && file !== "Service.qml") continue;
      uses++;
      if (!members.has(m[1])) fail(`${file}:${i + 1} uses ${m[0]}, and Service.qml has no ${m[1]}`);
      else if (m[2] && features.has(m[1]) && !features.get(m[1])?.has(m[2]))
        fail(`${file}:${i + 1} uses ${m[0]}, and ${members.get(m[1])}.qml has no ${m[2]}`);
    }
    // A feature naming its own members: power.x in PowerActions.qml.
    for (const [name, own] of features) {
      if (!file.endsWith(`/${members.get(name)}.qml`)) continue;
      for (const m of line.matchAll(new RegExp(`(?<![\\w.])${name}\\.(\\w+)`, "g"))) {
        uses++;
        if (!own.has(m[1])) fail(`${file}:${i + 1} uses ${m[0]}, which it does not have`);
      }
    }
    for (const m of line.matchAll(/(?<![\w.])([A-Z]\w*)\.([A-Za-z_$][\w$]*)/g)) {
      if (!names[m[1]]) continue;
      uses++;
      if (!names[m[1]][1].has(m[2])) fail(`${file}:${i + 1} uses ${m[1]}.${m[2]}, which ${names[m[1]][0]} does not have`);
    }
  });
}

if (failures) {
  console.error(`${failures} problem${failures === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log(`✓ ${uses} uses of ${modules.length} modules and the service across ${qmlFiles.length} QML files all resolve, ` +
  "and every module parses as ES2017");
