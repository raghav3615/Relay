import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { createHash, timingSafeEqual } from "node:crypto";
import { gzipSync } from "node:zlib";
import { provider, InputError } from "./lib/input.js";

const root = new URL(
  typeof RELAY_BUNDLE !== "undefined" ? "./" : "./dist/",
  import.meta.url,
);
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const routes = new Set([
  "/",
  "/app.js",
  "/theme.js",
  "/generator.js",
  "/style.css",
  "/icons.svg",
  "/notices.txt",
  "/logo.svg",
  "/flow.svg",
  "/inter.woff2",
  "/mono.woff2",
  "/prism.js",
  "/typescript.js",
  "/python.js",
  "/json.js",
  "/yaml.js",
  "/zip.js",
  "/examples/orbit.yaml",
  "/examples/weather.md",
  "/examples/catalog.json",
]);
const cache = new Map();
const security = {
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self' https:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const digest = (value) => createHash("sha256").update(value).digest();
async function asset(path) {
  if (cache.has(path)) return cache.get(path);
  const file = path === "/" ? "index.html" : path.slice(1);
  let data = await readFile(new URL("public/" + file, root));
  if (path === "/")
    data = Buffer.from(
      data
        .toString()
        .replace("<head>", '<head><meta name="relay-api" content="enabled">'),
    );
  const type = mime[extname(file)] || "text/plain";
  const entry = {
    data,
    type,
    compressed:
      type !== "font/woff2" && data.length > 800 ? gzipSync(data) : null,
    etag: 'W/"' + digest(data).toString("hex") + '"',
  };
  cache.set(path, entry);
  return entry;
}

export function settings(env = process.env) {
  const host =
    env.HOST || (env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
  const origin = env.RELAY_PUBLIC_ORIGIN
    ? new URL(env.RELAY_PUBLIC_ORIGIN)
    : null;
  if (
    origin &&
    (origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash)
  )
    throw Error("RELAY_PUBLIC_ORIGIN must be an HTTPS origin without a path.");
  const exposed =
    !!origin ||
    env.NODE_ENV === "production" ||
    !["localhost", "127.0.0.1", "::1"].includes(host);
  const token = env.RELAY_ACCESS_TOKEN || "";
  if (token && (token.length < 32 || !/^[!-~]+$/.test(token)))
    throw Error(
      "Use a studio token with at least 32 printable ASCII characters and no spaces.",
    );
  if (exposed && token && !origin)
    throw Error("Configure RELAY_PUBLIC_ORIGIN for a hosted API.");
  return { host, origin: origin?.origin, exposed, token };
}

function execute(request, config, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("server-worker.mjs", root), {
      workerData: { request, config },
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 192, stackSizeMb: 4 },
    });
    let done = false;
    function finish(error, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
      if (error) reject(error);
      else resolve(result);
    }
    const cancel = () => finish(new InputError("Request cancelled."));
    const timer = setTimeout(
      () =>
        finish(new InputError("Generation timed out. Try a smaller contract.")),
      request.ai ? 100000 : 25000,
    );
    signal.addEventListener("abort", cancel, { once: true });
    worker.once("message", (msg) =>
      finish(msg.error ? new InputError(msg.error) : null, msg.result),
    );
    worker.once("error", (error) => finish(error));
    worker.once("exit", () => finish(new Error("Worker stopped")));
  });
}

export function studio(config = provider(), options = settings({})) {
  const { origin, exposed, token } = options;
  if (token && token === config.key)
    throw Error("Choose a studio token different from the provider API key.");
  const serveAPI = !exposed || !!token;
  const enabled = serveAPI && !!config.enabled;
  let active = 0,
    windowStart = Date.now(),
    requests = 0;
  const server = createServer(
    { requestTimeout: 30000, headersTimeout: 15000, keepAliveTimeout: 5000 },
    async (req, res) => {
      const path = req.url.split("?")[0];
      for (const [k, v] of Object.entries(security)) res.setHeader(k, v);
      if (origin)
        res.setHeader("Strict-Transport-Security", "max-age=31536000");
      const send = (status, body) => {
        if (res.destroyed) return;
        res.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(body));
      };
      try {
        const get = req.method === "GET" || req.method === "HEAD";
        if (get && path === "/healthz") return send(200, { status: "ok" });
        const host = req.headers.host;
        if (
          !host ||
          (origin
            ? host !== new URL(origin).host
            : !exposed &&
              !["localhost", "127.0.0.1", "[::1]"].some(
                (h) => host === h + ":" + req.socket.localPort,
              )) ||
          (req.headers.origin &&
            req.headers.origin !== (origin || "http://" + host) &&
            !(exposed && !origin && req.headers.origin === "https://" + host))
        )
          return send(403, { error: "Unexpected host or origin." });
        if (get && path === "/api/status")
          return send(200, {
            enabled,
            requiresToken: enabled && !!token,
            model: enabled ? config.model : null,
            provider: enabled ? new URL(config.url).hostname : null,
          });
        if (get && routes.has(path)) {
          const { type, data, compressed, etag } = await asset(path);
          res.setHeader("ETag", etag);
          res.setHeader("Vary", "Accept-Encoding");
          res.setHeader("Cache-Control", "no-cache");
          if (req.headers["if-none-match"] === etag) {
            res.writeHead(304);
            return res.end();
          }
          const gzip =
            compressed && /\bgzip\b/.test(req.headers["accept-encoding"] || "");
          const content = gzip ? compressed : data;
          if (gzip) res.setHeader("Content-Encoding", "gzip");
          res.writeHead(200, {
            "Content-Length": content.length,
            "Content-Type":
              type + (type.startsWith("font") ? "" : "; charset=utf-8"),
          });
          return res.end(content);
        }
        if (req.method !== "POST" || path !== "/api/generate")
          return send(404, { error: "Not found." });
        if (!serveAPI)
          return send(403, { error: "Server generation is disabled." });
        if (
          token &&
          !timingSafeEqual(
            digest(req.headers.authorization || ""),
            digest("Bearer " + token),
          )
        )
          return send(401, {
            error: "Missing or invalid studio access token.",
          });
        if (req.headers["content-type"]?.split(";")[0] !== "application/json")
          return send(415, { error: "Send application/json." });
        if (Date.now() - windowStart >= 60000) {
          windowStart = Date.now();
          requests = 0;
        }
        if (active >= 2 || ++requests > 30) {
          res.setHeader("Retry-After", "60");
          return send(429, {
            error: "The studio is busy. Retry in one minute.",
          });
        }
        active++;
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 3000000)
              return send(413, { error: "Request too large." });
            chunks.push(chunk);
          }
          let request;
          try {
            request = JSON.parse(Buffer.concat(chunks));
          } catch {
            throw new InputError("Expected JSON input.");
          }
          if (typeof request?.source !== "string")
            throw new InputError("Source text is required.");
          const controller = new AbortController();
          res.once("close", () => controller.abort());
          return send(200, await execute(request, config, controller.signal));
        } finally {
          active--;
        }
      } catch (error) {
        if (error instanceof InputError)
          return send(400, { error: error.message });
        console.error("Relay request failed", error.code || error.name);
        send(500, { error: "Could not process this request." });
      }
    },
  );
  server.maxRequestsPerSocket = 200;
  return server;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const options = settings();
  const config = provider();
  if (options.exposed && config.enabled && !options.token)
    throw Error(
      "Configure RELAY_ACCESS_TOKEN and RELAY_PUBLIC_ORIGIN before enabling hosted AI.",
    );
  const server = studio(config, options);
  server.listen(Number(process.env.PORT || 4173), options.host, () =>
    console.log(
      "Relay studio → " +
        (options.origin ||
          "http://" + options.host + ":" + server.address().port),
    ),
  );
  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 105000).unref();
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
