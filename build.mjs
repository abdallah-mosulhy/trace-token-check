import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
const code = ["otlp.mjs", "audit.mjs", "panel.mjs"]
  .map((file) =>
    read(file)
      .replace(/^(?:import [^;]+|export \{[^;]+\})[^;]*;\s*/gm, "")
      .replace(/^export /gm, ""),
  )
  .join("\n");
const data = JSON.stringify(JSON.parse(read("example.json"))).replaceAll(
  "<",
  "\\u003c",
);
const logic =
  "/*\n" +
  read("LICENSE") +
  "\n*/\n(()=>{\nconst demo=" +
  data +
  ";\n" +
  code +
  "\n})();";
const css = read("panel.css");
if (/<\/script/i.test(logic) || /<\/style/i.test(css))
  throw Error("Unexpected closing tag.");
const html = read("panel.html")
  .replace("/*STYLE*/", () => css)
  .replace("/*LOGIC*/", () => logic);
mkdirSync("dist", { recursive: true });
for (const file of ["index.html", "dist/trace-token-check.html"])
  writeFileSync(file, html);
