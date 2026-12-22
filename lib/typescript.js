import { readFileSync } from "node:fs";
import { format } from "prettier";
import { schemaWriter } from "./schema.js";
import { quote } from "./contract.js";

export const template = (name) =>
  readFileSync(new URL("../templates/" + name, import.meta.url), "utf8");

export function metadata(op) {
  const required = op.params
    .filter((p) => p.required)
    .map((p) => [p.in === "header" ? "headers" : p.in, p.name]);
  if (op.body?.required) required.push(["body", ""]);
  const join = op.params.filter((p) => p.join).map((p) => p.name);
  return {
    method: op.method,
    path: op.path,
    security: op.options,
    contentType: op.body?.mime,
    join: join.length ? join : undefined,
    required: required.length ? required : undefined,
  };
}

export async function typescript(ctx) {
  const models = schemaWriter(ctx, false);
  const { client, ops, base, defs } = ctx;
  const methods = ops
    .map((op) => {
      const arg = op.input
        ? "params: Models." + op.input + (op.required ? "" : " = {}")
        : "";
      const type =
        op.output === "void"
          ? "void"
          : "Models." + op.output + (op.empty ? " | undefined" : "");
      return `
      async ${op.name}(${arg}): Promise<${type}> {
        return this.http.request<${type}>(${quote(metadata(op))}${op.input ? ", params" : ""});
      }`;
    })
    .join("\n");
  const code = `
    import { Transport } from "./transport.ts";
    import type { Credentials } from "./auth.ts";
    import type * as Models from "./models.ts";

    export { ApiError } from "./transport.ts";
    export type { Credentials } from "./auth.ts";

    export interface ClientOptions {
      baseUrl${base ? "?" : ""}: string;
      credentials?: Credentials;
      timeoutMs?: number;
    }

    export class ${client} {
      private readonly http: Transport;

      constructor(options: ClientOptions${base ? " = {}" : ""}) {
        this.http = new Transport(
          options.baseUrl${base ? " ?? " + quote(base) : ""},
          options.credentials ?? {},
          options.timeoutMs ?? 15000
        );
      }
      ${methods}
    }`;
  const auth = template("auth.ts")
    .replace("/* credential-fields */", () =>
      Object.entries(defs)
        .map(
          ([id, d]) =>
            quote(id) + "?: " + (d.kind === "basic" ? "Login" : "Secret") + ";",
        )
        .join("\n"),
    )
    .replace("/* schemes */ {}", () => quote(defs));
  const files = {
    "client.ts": code,
    "models.ts": models,
    "auth.ts": auth,
    "integration.test.mjs": template("integration.test.mjs").replaceAll(
      "CLIENT_NAME",
      client,
    ),
    "transport.ts": template("transport.ts"),
  };
  for (const file of Object.keys(files))
    files[file] = await format(files[file], {
      parser: "typescript",
      printWidth: 84,
    });
  files["package.json"] =
    quote(
      {
        name: "generated-sdk",
        private: true,
        type: "module",
        engines: { node: ">=22.18" },
        scripts: {
          test: "node --test integration.test.mjs",
          check: "tsc --noEmit",
        },
        devDependencies: { typescript: "~5.9.3" },
      },
      null,
      2,
    ) + "\n";
  files["tsconfig.json"] =
    quote(
      {
        compilerOptions: {
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
          module: "NodeNext",
          target: "ES2022",
          lib: ["ES2022", "DOM", "DOM.Iterable"],
          types: [],
        },
        include: ["*.ts"],
      },
      null,
      2,
    ) + "\n";
  return files;
}
