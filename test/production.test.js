import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { Worker } from "node:worker_threads";
import { studio, settings } from "../dist/server.mjs";
import { generate } from "../lib/generate.js";

async function run(t, env) {
  const server = studio({ enabled: false }, settings(env));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

test("Production serves dark UI, revalidates assets and keeps generation disabled by default", async (t) => {
  const url = await run(t, { NODE_ENV: "production" });
  const page = await fetch(url);
  assert.match(await page.text(), /data-theme="dark"/);
  assert.match(
    page.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
  assert.equal((await fetch(url + "/healthz")).status, 200);
  const worker = await fetch(url + "/generator.js");
  assert.equal(worker.headers.get("content-encoding"), "gzip");
  await worker.arrayBuffer();
  const cached = await fetch(url + "/generator.js", {
    headers: { "If-None-Match": worker.headers.get("etag") },
  });
  assert.equal(cached.status, 304);
  assert.equal(
    (await fetch(url + "/api/generate", { method: "POST" })).status,
    403,
  );
  for (const path of ["/server.mjs", "/.env", "/package.json"])
    assert.equal((await fetch(url + path)).status, 404);
});

test("Hosted API requires an explicit origin and a strong, separate token", async (t) => {
  const token = "a".repeat(40);
  assert.throws(
    () => settings({ NODE_ENV: "production", RELAY_ACCESS_TOKEN: token }),
    /ORIGIN/,
  );
  assert.throws(() => settings({ RELAY_ACCESS_TOKEN: "short" }), /32/);
  assert.throws(
    () => settings({ RELAY_PUBLIC_ORIGIN: "http://studio.example" }),
    /HTTPS/,
  );
  const origin = "https://studio.example";
  const url = await run(t, {
    RELAY_PUBLIC_ORIGIN: origin,
    RELAY_ACCESS_TOKEN: token,
  });
  function send(key, originHeader = origin) {
    return new Promise((resolve, reject) => {
      const req = request(
        url + "/api/generate",
        {
          method: "POST",
          headers: {
            host: "studio.example",
            origin: originHeader,
            authorization: "Bearer " + key,
            "content-type": "application/json",
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode));
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ source: "GET /ping" }));
    });
  }
  assert.equal(await send("wrong"), 401);
  assert.equal(await send(token, "https://other.example"), 403);
  assert.equal(await send(token), 200);
});

test("Production browser worker matches CLI outputs for both languages without network", async (t) => {
  const url = new URL("../dist/public/generator.js", import.meta.url);
  const worker = new Worker(
    `
    const {parentPort}=require("node:worker_threads");
    global.self=global;
    global.fetch=()=>{throw Error("No network in local mode")};
    global.postMessage=data=>parentPort.postMessage(data);
    import(${JSON.stringify(url.href)}).then(()=>parentPort.on("message",data=>self.onmessage({data})));
  `,
    { eval: true },
  );
  t.after(() => worker.terminate());
  for (const [language, name] of [
    ["typescript", "orbit.yaml"],
    ["python", "weather.md"],
  ]) {
    const source = await readFile(
      new URL("../examples/" + name, import.meta.url),
      "utf8",
    );
    const input = { source, language };
    worker.postMessage(input);
    const [message] = await once(worker, "message", {
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(message.error, undefined);
    assert.deepEqual(message.result, await generate(input));
  }
});
