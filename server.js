import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import { generate } from "./lib/generate.js";
import { InputError, provider } from "./lib/input.js";

const assets = {
  "/": "public/index.html",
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
const mime = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};
const icons =
  "panels-top-left history settings book-open file-code-2 chevron-down upload link-2 clipboard-paste sparkles shield-check code-xml flask-conical folder-closed copy maximize-2 minimize-2 download circle-check x plus trash-2 arrow-up-right circle-alert file-text braces key-round lock-keyhole globe arrow-right terminal panels-left-bottom layers-3 list-tree check loader-circle chevron-right files file-up clock-3 wand-sparkles bot square-terminal".split(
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
let symbols;
export function studio(config = provider()) {
  return createServer(async (req, res) => {
    const host = req.headers.host;
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, {
        "Content-Type":
          type + (type.startsWith("font") ? "" : "; charset=utf-8"),
        "Cache-Control":
          status === 200 && type !== "application/json" && type !== "text/html"
            ? "no-cache"
            : "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'self'; connect-src 'self' https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'",
      });
      res.end(type === "application/json" ? JSON.stringify(body) : body);
    };
    try {
      if (
        !["localhost", "127.0.0.1"].some(
          (h) => host === h + ":" + req.socket.localPort,
        ) ||
        (req.headers.origin && req.headers.origin !== "http://" + host)
      )
        return send(403, { error: "Use the local Relay address." });
      const path = req.url.split("?")[0];
      if (req.method === "GET") {
        if (path === "/api/status")
          return send(200, {
            enabled: config.enabled,
            model: config.enabled ? config.model : null,
            provider: config.enabled ? new URL(config.url).hostname : null,
          });
        if (path === "/icons.svg")
          return send(200, (symbols ??= await sprite()), "image/svg+xml");
        if (Object.hasOwn(assets, path)) {
          const file = assets[path];
          return send(
            200,
            await readFile(new URL(file, import.meta.url)),
            mime[extname(file)] || "text/plain",
          );
        }
      }
      if (req.method === "POST" && path === "/api/generate") {
        if (req.headers["content-type"]?.split(";")[0] !== "application/json")
          return send(415, { error: "Send application/json." });
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 3000000) return send(413, { error: "Request too large." });
          chunks.push(chunk);
        }
        let args;
        try {
          args = JSON.parse(Buffer.concat(chunks));
        } catch {
          throw new InputError("Expected JSON input.");
        }
        if (!args || typeof args.source !== "string")
          throw new InputError("Source text is required.");
        return send(200, await generate(args, config));
      }
      send(404, { error: "Not found." });
    } catch (e) {
      if (e instanceof InputError) return send(400, { error: e.message });
      console.error(e.message);
      send(500, { error: "Could not process this request." });
    }
  });
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const server = studio();
  server.listen(Number(process.env.PORT || 4173), "127.0.0.1", () =>
    console.log("Relay studio → http://127.0.0.1:" + server.address().port),
  );
}
