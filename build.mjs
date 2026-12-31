import { build } from "esbuild";
import { mkdirSync, copyFileSync, readFileSync, appendFileSync } from "node:fs";
const { id } = JSON.parse(readFileSync("manifest.json"));
const folder = "dist/" + id;
mkdirSync(folder, { recursive: true });
const result = await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  supported: { "dynamic-import": false },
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
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES"]) {
  const notice = readFileSync(file, "utf8").replaceAll("*/", "* /");
  appendFileSync(folder + "/main.js", "\n/* " + file + "\n" + notice + "*/\n");
}
for (const name of modules) {
  const license = { "uc.micro": "LICENSE.txt", "punycode.js": "LICENSE-MIT.txt" }[name] ?? "LICENSE";
  const text = readFileSync("node_modules/" + name + "/" + license, "utf8");
  appendFileSync(folder + "/main.js", "\n/* " + name + "\n" + text.replaceAll("*/", "* /") + "\n*/\n");
}
for (const file of ["manifest.json", "styles.css"]) copyFileSync(file, folder + "/" + file);
copyFileSync(folder + "/main.js", "main.js");
