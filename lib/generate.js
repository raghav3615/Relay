import { readSource, check, InputError } from "./input.js";
import { normalize, quote, snake } from "./contract.js";
import { fixtures } from "./schema.js";
import { typescript } from "./typescript.js";
import { python } from "./python.js";

function guide(ctx, py, example) {
  const run = py ? "python -m unittest -v" : "npm test";
  const language = py ? "python" : "typescript";
  const credentials = Object.entries(example.credentials)
    .map(([id, value]) => {
      const env = (key) =>
        py ? 'os.environ["' + key + '"]' : "process.env." + key + "!";
      const key = snake(id).toUpperCase();
      return (
        quote(id) +
        ": " +
        (typeof value === "string"
          ? env("API_" + key)
          : '{"username": ' +
            env("API_" + key + "_USER") +
            ', "password": ' +
            env("API_" + key + "_PASSWORD") +
            "}")
      );
    })
    .join(", ");
  const params = Object.keys(example.input).length
    ? quote(example.input, null, 2)
    : "";
  const usage = py
    ? `import os
import json
from sdk import ${ctx.client}

client = ${ctx.client}(base_url=os.environ["API_BASE_URL"], credentials={${credentials}})
result = client.${example.operation}(${params ? "json.loads(" + quote(params) + ")" : ""})`
    : `import { ${ctx.client} } from "./client.ts";

const client = new ${ctx.client}({
  baseUrl: process.env.API_BASE_URL!,
  credentials: {${credentials}}
});
const result = await client.${example.operation}(${params});`;
  return `# ${ctx.client}

Requires ${py ? "Python 3.11+" : "Node.js 22.18+"}. No runtime dependencies.

## Test locally

    ${run}
${py ? "" : "\nFor strict type checking run npm install and npm run check.\n"}
Tests use a temporary loopback HTTP server and synthetic fixtures. They check requests, authentication, response parsing and HTTP errors. They do not call the live API or validate business rules.

## Usage

Set API_BASE_URL to the trusted API root including its version path. Use HTTPS for real credentials. Review the method and replace sample values before running, especially for operations that modify data.

\`\`\`${language}
${usage}
\`\`\`

## Operations

${ctx.ops.map((op, i) => "- " + (py ? snake(op.name) : op.name) + " → " + op.method + " " + op.path + " · " + op.options.map((g) => g.join(" + ") || "public").join(" or ")).join("\n")}

## Authentication

${
  Object.entries(ctx.defs)
    .map(
      ([key, d]) =>
        "- " + key + " — " + d.kind + " in " + d.location + " " + d.name,
    )
    .join("\n") || "No credentials required."
}

Pass a credentials object keyed by scheme name. Use a string or a token provider function for keys and bearer tokens, or username and password fields for Basic. The first matching security alternative is selected.
${[...ctx.warnings].map((w) => "\n- " + w).join("")}
`;
}

export async function generate(
  { source, language = "typescript", ai = false, ...options },
  config,
) {
  check(
    ["typescript", "python"].includes(language),
    "Choose TypeScript or Python.",
  );
  check(typeof ai === "boolean", "Invalid extraction mode.");
  const py = language === "python";
  try {
    const { api, format } = await readSource(source, ai, config);
    const ctx = normalize(api, options);
    if (ai) {
      ctx.base = "";
      ctx.warnings.add(
        "Review openapi.json and supply a trusted base URL when constructing the client.",
      );
    }
    if (format === "Markdown")
      ctx.warnings.add(
        "Types inferred from examples. Verify required fields and authentication.",
      );
    const files = py ? python(ctx) : await typescript(ctx);
    const cases = fixtures(ctx).map((c, i) => ({
      operation: py ? snake(ctx.ops[i].name) : ctx.ops[i].name,
      ...c,
    }));
    files["fixtures.json"] = quote(cases, null, 2) + "\n";
    files["README.md"] = guide(ctx, py, cases[0]);
    if (ai || format === "Markdown")
      files["openapi.json"] = quote(api, null, 2) + "\n";
    check(
      Object.values(files).reduce((n, f) => n + f.length, 0) < 8_000_000,
      "Generated output exceeds 8 MB.",
    );
    return {
      files,
      format,
      language,
      title: ctx.title,
      name: snake(ctx.client).replaceAll("_", "-") + "-" + language,
      endpoints: ctx.ops.map((op) => ({ method: op.method, path: op.path })),
      auth: [...new Set(Object.values(ctx.defs).map((d) => d.kind))],
      warnings: [...ctx.warnings],
    };
  } catch (e) {
    if (e instanceof InputError) throw e;
    if (process.env.RELAY_DEBUG) console.error(e);
    throw new InputError(
      "Invalid or unsupported API structure. Check parameter, schema and response definitions.",
    );
  }
}
