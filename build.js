import { build, transform } from "esbuild";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { dirname } from "node:path";
const assets = {
  "/": "public/index.html",
  "/theme.js": "public/theme.js",
  "/app.js": "public/app.js",
  "/style.css": "public/style.css",
  "/logo.svg": "public/logo.svg",
  "/flow.svg": "public/flow.svg",
  "/inter.woff2":
    "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "/mono.woff2":
    "node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2",
  "/zip.js": "node_modules/fflate/umd/index.js",
  "/prism.js": "node_modules/prismjs/prism.js",
};
for (const syntax of ["typescript", "python", "json", "yaml"])
  assets["/" + syntax + ".js"] =
    "node_modules/prismjs/components/prism-" + syntax + ".min.js";
for (const file of ["orbit.yaml", "weather.md", "catalog.json"])
  assets["/examples/" + file] = "examples/" + file;
const icons =
  "sun moon panels-top-left history settings book-open file-code-2 chevron-down upload link-2 clipboard-paste sparkles shield-check code-xml flask-conical folder-closed copy maximize-2 minimize-2 download circle-check x plus trash-2 arrow-up-right circle-alert file-text braces key-round lock-keyhole globe arrow-right terminal panels-left-bottom layers-3 list-tree check loader-circle chevron-right files file-up clock-3 wand-sparkles bot square-terminal".split(
    " ",
  );
async function sprite() {
  const parts = await Promise.all(
    icons.map(async (name) => {
      const data = await readFile(
        new URL(
          "./node_modules/lucide-static/icons/" + name + ".svg",
          import.meta.url,
        ),
        "utf8",
      );
      return (
        '<symbol viewBox="0 0 24 24" id="' +
        name +
        '">' +
        data
          .split("<svg")[1]
          .split(">")
          .slice(1)
          .join(">")
          .replace("</svg>", "</symbol>")
      );
    }),
  );
  return '<svg xmlns="http://www.w3.org/2000/svg">' + parts.join("") + "</svg>";
}

const dist = "dist/public";
await mkdir(dist, { recursive: true });
for (const [route, src] of Object.entries(assets)) {
  const filename = route === "/" ? "index.html" : route.slice(1);
  const target = dist + "/" + filename;
  let data = await readFile(src);
  if (src.startsWith("public/") && /\.(js|css)$/.test(src)) {
    data = (
      await transform(data.toString(), {
        loader: src.endsWith("css") ? "css" : "js",
        target: "es2022",
        minify: true,
      })
    ).code;
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, data);
}
await writeFile(dist + "/icons.svg", await sprite());
const packages = [
  "fflate",
  "lucide-static",
  "prismjs",
  "yaml",
  "prettier",
  "@fontsource-variable/inter",
  "@fontsource/jetbrains-mono",
];
const notices = await Promise.all(
  packages.map(
    async (name) =>
      name +
      "\n" +
      (await readFile("node_modules/" + name + "/LICENSE", "utf8")),
  ),
);
await writeFile(dist + "/notices.txt", notices.join("\n\n"));

// Embed template text at build time. Neither runtime needs filesystem access to templates.
const templates = {};
for (const name of await readdir("templates")) {
  if (/^[a-z_.]+\.(ts|mjs|py)$/.test(name))
    templates[name] = await readFile("templates/" + name, "utf8");
}
const plugin = {
  name: "embed-templates",
  setup(builder) {
    builder.onLoad({ filter: /[\\/]lib[\\/]templates\.js$/ }, () => ({
      contents:
        "const templates=" +
        JSON.stringify(templates) +
        "; export const template = name=>templates[name];",
    }));
  },
};
const options = {
  bundle: true,
  plugins: [plugin],
  minify: true,
  target: "es2022",
  legalComments: "eof",
};
await build({
  ...options,
  entryPoints: ["lib/browser-worker.js"],
  outfile: dist + "/generator.js",
  platform: "browser",
  define: { "process.env": "{}" },
});
await build({
  ...options,
  entryPoints: ["lib/server-worker.js"],
  outfile: "dist/server-worker.mjs",
  platform: "node",
  format: "esm",
  banner: {
    js: 'import {createRequire} from "node:module";const require=createRequire(import.meta.url);',
  },
});
await build({
  ...options,
  entryPoints: ["server.js"],
  outfile: "dist/server.mjs",
  platform: "node",
  format: "esm",
  banner: {
    js: 'import {createRequire} from "node:module";const require=createRequire(import.meta.url);',
  },
  define: { RELAY_BUNDLE: "true" },
});
console.log("Built Relay in dist/");
