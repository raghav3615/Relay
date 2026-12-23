import assert from "node:assert/strict";
import { test } from "node:test";
import { generate } from "../lib/generate.js";
import { provider } from "../lib/input.js";

test("inline Markdown request and response examples become typed models", async () => {
  const result = await generate({
    source: `# Customers
Base URL: https://customers.example
## POST /customers
Request: {"name":"Nia"}
Response 201: {"active":true}`,
  });
  assert.match(result.files["models.ts"], /name: string/);
  assert.match(result.files["models.ts"], /active: boolean/);
  assert.doesNotMatch(result.files["fixtures.json"], /Nia/);
});

test("a custom endpoint never receives the default provider key", () => {
  const settings = provider({
    OPENAI_API_KEY: "test",
    RELAY_AI_URL: "http://127.0.0.1:9000/chat",
  });
  assert.equal(settings.key, undefined);
  assert.equal(settings.enabled, true);
});

test("rejects incompatible combined authentication schemes", async () => {
  const spec = {
    openapi: "3.0.0",
    security: [{ login: [], jwt: [] }],
    components: {
      securitySchemes: {
        login: { type: "http", scheme: "basic" },
        jwt: { type: "http", scheme: "bearer" },
      },
    },
    paths: { "/": { get: { responses: { 200: { description: "ok" } } } } },
  };
  await assert.rejects(
    generate({ source: JSON.stringify(spec) }),
    /same credential location/,
  );
});

test("handles duplicate method names and runtime-reserved names", async () => {
  const paths = Object.fromEntries(
    ["http", "http", "class", "elif", "then", "constructor"].map(
      (operationId, i) => [
        "/" + i,
        { get: { operationId, responses: { 200: { description: "ok" } } } },
      ],
    ),
  );
  const source = JSON.stringify({ openapi: "3.1.0", paths });
  for (const language of ["typescript", "python"]) {
    const result = await generate({ source, language });
    const names = JSON.parse(result.files["fixtures.json"]).map(
      (x) => x.operation,
    );
    assert.equal(new Set(names).size, 6);
    assert.ok(names.every((n) => /\d$/.test(n)));
  }
});
