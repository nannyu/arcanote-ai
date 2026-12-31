import { build } from "esbuild";
import { mkdirSync, copyFileSync, readFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const { id, version } = JSON.parse(readFileSync("manifest.json"));
const folder = "dist/" + id;
mkdirSync(folder, { recursive: true });
const result = await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2021",
  external: ["node:*", "obsidian", "@codemirror/state", "@codemirror/view", "@codemirror/commands"],
  outfile: folder + "/main.js",
  metafile: true,
});
const modules = new Set(
  Object.keys(result.metafile.inputs)
    .filter((x) => x.startsWith("node_modules/"))
    .map((x) => x.split("/")[1]),
);
for (const name of modules) {
  const license = { "uc.micro": "LICENSE.txt", "punycode.js": "LICENSE-MIT.txt" }[name] ?? "LICENSE";
  const text = readFileSync("node_modules/" + name + "/" + license, "utf8");
  appendFileSync(folder + "/main.js", "\n/* " + name + "\n" + text.replaceAll("*/", "* /") + "\n*/\n");
}
for (const file of ["manifest.json", "styles.css"]) copyFileSync(file, folder + "/" + file);
execFileSync(
  "zip",
  [
    "-X",
    "-q",
    id + "-" + version + ".zip",
    ...["main.js", "manifest.json", "styles.css"].map((f) => id + "/" + f),
  ],
  { cwd: "dist" },
);
