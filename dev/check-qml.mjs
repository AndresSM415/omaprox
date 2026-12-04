// Two checks the type checker cannot make, because they are about how QML
// loads the plugin's JavaScript rather than about the JavaScript itself.
//
// 1. Every Api.x and Model.x the QML uses exists. QML reaches into these files
//    by name at runtime, and nothing else notices a name that has gone: the
//    copy key called Api.consoleAddress for months after b88fa89 removed it,
//    and threw every time it was pressed.
//
// 2. Each file parses as an ES2017 script. Qt's engine is roughly ES2017:
//    object spread, measured on Qt 6.11 and 6.12, stops the file loading at
//    all, and an import or export would make it a module, which QML does not
//    load this way.
//
//   node check-qml.mjs [plugin-dir]     defaults to this checkout
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "acorn";
import { load, root } from "./test/load.mjs";

const base = process.argv[2] ? resolve(process.argv[2]) + "/" : root;
const scripts = { Api: "Api.js", Model: "Model.js" };
let failures = 0;
const fail = (message) => { failures++; console.error("✗ " + message); };

for (const file of Object.values(scripts)) {
  try {
    parse(readFileSync(base + file, "utf8"), { ecmaVersion: 2017, sourceType: "script" });
  } catch (e) {
    const at = e.loc ? `:${e.loc.line}:${e.loc.column + 1}` : "";
    fail(`${file}${at} does not parse as an ES2017 script (${e.message}). ` +
      "Qt's engine rejects newer syntax such as object spread; write it without.");
  }
}

/** @type {Record<string, Set<string>>} */
const defined = {};
for (const [namespace, file] of Object.entries(scripts))
  defined[namespace] = new Set(Object.getOwnPropertyNames(load(file, base)));

// Comments are blanked rather than removed, so line numbers stay right. A `//`
// that follows a colon is a URL (https://…), not a comment.
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const qmlFiles = readdirSync(base).filter((f) => f.endsWith(".qml")).sort();
let uses = 0;
for (const file of qmlFiles) {
  const lines = stripComments(readFileSync(base + file, "utf8")).split("\n");
  lines.forEach((line, i) => {
    if (/^\s*import\b/.test(line)) return; // `import "Api.js" as Api` names the file, not a member
    for (const m of line.matchAll(/\b(Api|Model)\.([A-Za-z_$][\w$]*)/g)) {
      uses++;
      if (!defined[m[1]].has(m[2]))
        fail(`${file}:${i + 1} uses ${m[1]}.${m[2]}, which ${scripts[m[1]]} does not define`);
    }
  });
}

if (failures) {
  console.error(`${failures} problem${failures === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log(`✓ ${uses} uses of Api and Model across ${qmlFiles.length} QML files all resolve, ` +
  `and ${Object.keys(scripts).length} scripts parse as ES2017`);
