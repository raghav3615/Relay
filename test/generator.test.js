import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { once } from "node:events";
import { generate } from "../lib/generate.js";
import { studio } from "../server.js";

const run = promisify(execFile);
const read = (name) =>
  readFile(new URL("../examples/" + name, import.meta.url), "utf8");
const orbit = await read("orbit.yaml");
const weather = await read("weather.md");
const catalog = await read("catalog.json");

async function temp(t) {
  const base = resolve("output", "test");
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, "relay-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
async function exercise(t, bundle) {
  const cwd = await temp(t);
  for (const [name, data] of Object.entries(bundle.files)) {
    await mkdir(dirname(join(cwd, name)), { recursive: true });
    await writeFile(join(cwd, name), data);
  }
  const exec = async (program, ...args) => {
    try {
      return await run(program, args, { cwd, timeout: 30000 });
    } catch (e) {
      assert.fail(e.message + "\n" + e.stdout + "\n" + e.stderr);
    }
  };
  if (bundle.language === "typescript") {
    await exec(
      process.execPath,
      resolve("node_modules/typescript/bin/tsc"),
      "--noEmit",
    );
    await exec(process.execPath, "--test", "integration.test.mjs");
  } else {
    await exec(
      process.execPath,
      resolve("node_modules/pyright/index.js"),
      "--pythonversion",
      "3.11",
      "sdk",
    );
    await exec(process.env.PYTHON || "python", "-m", "unittest", "-v");
  }
  return cwd;
}

const mixed = JSON.stringify({
  openapi: "3.1.0",
  info: { title: "Sample REST API", version: "1" },
  components: {
    securitySchemes: {
      key: { type: "apiKey", in: "query", name: "api-key" },
      login: { type: "http", scheme: "basic" },
      token: { type: "apiKey", in: "header", name: "X-Token" },
      oauth: { type: "oauth2", flows: {} },
    },
    schemas: {
      Article: {
        type: "object",
        properties: {
          title: { type: "string" },
          related: {
            type: "array",
            items: { $ref: "#/components/schemas/Article" },
          },
        },
      },
      Entry: {
        allOf: [
          { $ref: "#/components/schemas/Article" },
          {
            type: "object",
            properties: { category: { type: ["string", "null"] } },
          },
        ],
      },
    },
  },
  security: [{ key: [], login: [] }, { token: [] }],
  paths: {
    "/entries/{id}": {
      patch: {
        operationId: "class",
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string" },
          },
          {
            in: "header",
            name: "X-Trace",
            required: true,
            schema: { type: "string" },
          },
          {
            in: "query",
            name: "ids",
            schema: { type: "array", items: { type: "integer" } },
          },
          {
            in: "query",
            name: "colors",
            explode: false,
            schema: { type: "array", items: { type: "string" } },
          },
          { in: "query", name: "active", schema: { type: "boolean" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Entry" },
            },
          },
        },
        responses: {
          200: {
            description: "ok",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Entry" },
              },
            },
          },
          204: { description: "no content" },
        },
      },
    },
    "/ping": {
      get: { security: [], responses: { 204: { description: "ok" } } },
    },
    "/token": {
      post: {
        security: [{ oauth: ["write"] }],
        responses: { 201: { description: "ok" } },
      },
    },
    "/users": {
      get: {
        security: [{ token: [] }],
        responses: { 200: { description: "ok" } },
      },
    },
  },
});
for (const language of ["typescript", "python"]) {
  for (const [name, source] of Object.entries({
    orbit,
    weather,
    catalog,
    mixed,
  })) {
    test(language + " compiles and exercises " + name, async (t) => {
      const sdk = await generate({ source, language });
      const cases = JSON.parse(sdk.files["fixtures.json"]);
      assert.equal(cases.length, sdk.endpoints.length);
      if (name === "mixed") {
        assert.equal(
          cases[0].headers.authorization,
          "Basic dGVzdGVyOnNlY3JldA==",
        );
        assert.ok(
          cases[0].query.some(([k, v]) => k === "api-key" && v === "test-key"),
        );
        assert.deepEqual(cases[1].credentials, {});
        assert.equal(cases[2].headers.authorization, "Bearer test-key");
        assert.equal(cases[3].headers["x-token"], "test-key");
      }
      if (name === "weather") {
        assert.equal(cases[0].headers["x-api-key"], "test-key");
        assert.equal(cases[1].status, 201);
        assert.equal(cases[1].input.body.city, "test item");
      }
      await exercise(t, sdk);
    });
  }
}
test("rejects broken, unsupported and oversized inputs", async () => {
  for (const [source, re] of [
    ["not a spec", /No endpoints/],
    ["{", /Invalid JSON/],
    ["openapi: 3.0.1\npaths: {}", /No supported/],
    [orbit.replace("name: projectId", "name: wrong"), /Missing path/],
    [
      orbit.replace(
        "#/components/schemas/Project",
        "https://example.com/Project",
      ),
      /external/,
    ],
    [orbit.replace("application/json", "image/png"), /JSON payloads/],
    [orbit.replace("scheme: bearer", "scheme: digest"), /authentication/],
    ["a".repeat(1000001), /1 MB/],
  ])
    await assert.rejects(generate({ source }), re);
  await assert.rejects(
    generate({ source: orbit, auth: "apiKey", apiKeyName: "bad\nheader" }),
    /header/,
  );
});
test("auth overrides are explicit and output is deterministic", async () => {
  const args = { source: orbit, auth: "apiKey", apiKeyName: "X-Client-Key" };
  const a = await generate(args),
    b = await generate(args);
  assert.deepEqual(a, b);
  assert.equal(
    JSON.parse(a.files["fixtures.json"])[0].headers["x-client-key"],
    "test-key",
  );
  assert.deepEqual((await generate({ source: orbit, auth: "none" })).auth, []);
});
async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}
test("AI extraction is opt-in, uses configured model and validates the returned contract", async (t) => {
  let calls = 0,
    payload,
    authorization,
    content = catalog;
  const provider = await listen(
    t,
    createServer(async (req, res) => {
      calls++;
      authorization = req.headers.authorization;
      let raw = "";
      for await (const chunk of req) raw += chunk;
      payload = JSON.parse(raw);
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    }),
  );
  const url = await listen(
    t,
    studio({
      url: provider,
      enabled: true,
      key: "dummy-secret",
      model: "test-model",
    }),
  );
  const send = (source, ai) =>
    fetch(url + "/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source, ai }),
    });
  assert.equal((await send(orbit, false)).status, 200);
  assert.equal(calls, 0);
  const response = await send(
    "Look up a single product by its numeric ID.",
    true,
  );
  assert.equal(response.status, 200);
  const sdk = await response.json();
  assert.equal(sdk.format, "AI extraction");
  assert.equal(authorization, "Bearer dummy-secret");
  assert.equal(payload.model, "test-model");
  assert.equal(calls, 1);
  assert.ok(sdk.files["openapi.json"]);
  assert.doesNotMatch(JSON.stringify(sdk), /dummy-secret/);
  assert.doesNotMatch(
    await (await fetch(url + "/api/status")).text(),
    /dummy-secret/,
  );
  content = "{}";
  assert.equal((await send("no API", true)).status, 400);
  content = "not json";
  assert.equal((await send("no API", true)).status, 400);
});
test("studio serves the app and rejects foreign origins and malformed requests", async (t) => {
  const url = await listen(t, studio({ enabled: false }));
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url + "/icons.svg")).status, 200);
  assert.equal((await fetch(url + "/package.json")).status, 404);
  assert.equal(
    (
      await fetch(url + "/api/status", {
        headers: { origin: "https://elsewhere.example" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await fetch(url + "/api/generate", { method: "POST", body: "bad" }))
      .status,
    415,
  );
  await assert.rejects(
    generate({ source: orbit, ai: true }, { enabled: false }),
    /OPENAI_API_KEY/,
  );
});
test("CLI refuses to overwrite an existing directory", async (t) => {
  const dir = await temp(t);
  const args = [
    "cli.js",
    "examples/catalog.json",
    "-l",
    "python",
    "-o",
    join(dir, "package"),
  ];
  await run(process.execPath, args);
  await assert.rejects(run(process.execPath, args), /already exists/);
});
