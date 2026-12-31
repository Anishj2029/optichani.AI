// Keeps the layers of the pipeline apart, by reading what each file imports.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const BACKEND = path.join(__dirname, "..");
const PIPELINE = path.join(BACKEND, "pipeline");

// What a layer may import besides its own folder. A new layer has to be added here on purpose.
const ALLOWED = {
  shared: [],
  sources: ["shared"],
  gateway: ["shared"],
  evidence: ["shared", "mongoose", "crypto"],
  signals: ["shared"],
  engines: ["shared"],
  results: ["shared", "mongoose"],
  log: ["mongoose"],
  control: ["mongoose"],
};

const filesIn = (folder) =>
  fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules") return [];
    const full = path.join(folder, entry.name);
    return entry.isDirectory() ? filesIn(full) : entry.name.endsWith(".js") ? [full] : [];
  });

const importsOf = (file) =>
  [...fs.readFileSync(file, "utf8").matchAll(/(?:require|import)\(\s*["'`]([^"'`]+)["'`]\s*\)|from\s+["']([^"']+)["']/g)].map((m) => m[1] ?? m[2]);

// "./x" in pipeline/gateway -> "gateway"; "../../models/User" -> "outside:models/User"; "mongoose" -> "mongoose"
function layerOf(file, imported) {
  if (!imported.startsWith(".")) return imported.replace(/^node:/, "");
  const target = path.relative(PIPELINE, path.resolve(path.dirname(file), imported));
  return target.startsWith("..") ? `outside:${path.relative(BACKEND, path.join(PIPELINE, target))}` : target.split(path.sep)[0];
}

describe("pipeline layers", () => {
  const folders = fs.readdirSync(PIPELINE, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

  test("every layer has its rules written down", () => {
    assert.deepEqual(folders.sort(), Object.keys(ALLOWED).sort());
  });

  for (const layer of folders) {
    test(`${layer} imports only what it may`, () => {
      for (const file of filesIn(path.join(PIPELINE, layer))) {
        for (const imported of importsOf(file)) {
          const target = layerOf(file, imported);
          assert.ok(
            target === layer || ALLOWED[layer].includes(target),
            `${path.relative(BACKEND, file)} must not import ${imported}`
          );
        }
      }
    });
  }

  test("the rest of the app uses only pipeline/index.js", () => {
    const outside = filesIn(BACKEND).filter((f) => !f.startsWith(PIPELINE) && !f.startsWith(path.join(BACKEND, "test")));
    for (const file of outside) {
      for (const imported of importsOf(file).filter((i) => i.startsWith("."))) {
        const target = path.relative(PIPELINE, path.resolve(path.dirname(file), imported));
        assert.ok(target.startsWith("..") || ["", "index", "index.js"].includes(target), `${path.relative(BACKEND, file)} imports ${imported}`);
      }
    }
  });
});
