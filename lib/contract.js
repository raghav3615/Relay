import { check, contains, isObject, InputError } from "./input.js";

export const quote = JSON.stringify;
const words = (s) =>
  String(s)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .match(/[a-zA-Z0-9]+/g) || ["item"];
export const pascal = (s) =>
  words(s)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("")
    .replace(/^\d/, "N$&");
export const snake = (s) => words(s).join("_").toLowerCase();
const reserved = new Set(
  "constructor http request elif then prototype class def return in is from try if else finally with pass yield raise while await async break continue for assert except as or and not lambda global del import match nonlocal self base_url credentials timeout".split(
    " ",
  ),
);
function unique(name, used) {
  let value = name;
  for (let i = 2; used.has(value) || reserved.has(snake(value)); i++)
    value = name + i;
  used.add(value);
  return value;
}
function resolve(api, target) {
  const seen = new Set();
  while (target?.$ref) {
    const ref = target.$ref;
    check(
      typeof ref === "string" && ref.startsWith("#/") && !seen.has(ref),
      "Invalid, cyclic or external reference: " + ref,
    );
    seen.add(ref);
    target = api;
    for (const part of ref.slice(2).split("/")) {
      const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
      check(contains(target, key), "Unresolved reference: " + ref);
      target = target[key];
    }
  }
  check(isObject(target), "Expected an OpenAPI object.");
  return target;
}

const safeHeader = (name) =>
  typeof name === "string" &&
  /^[a-z0-9_][a-z0-9_.-]*$/i.test(name) &&
  !/^(host|connection|content-length|transfer-encoding|proxy-authorization|upgrade|__proto__)$/i.test(
    name,
  );

function security(api, requirements, override, apiKeyName, defs, warnings) {
  if (override !== "auto") {
    check(
      ["none", "bearer", "basic", "apiKey"].includes(override),
      "Unknown authentication setting.",
    );
    if (override === "none") return [[]];
    requirements = [{ manual: [] }];
  }
  check(Array.isArray(requirements), "Security requirements must be an array.");
  if (!requirements.length) return [[]];
  const options = [];
  for (const choice of requirements) {
    check(isObject(choice), "Invalid security requirement.");
    const group = [];
    let supported = true;
    for (const id of Object.keys(choice)) {
      check(
        /^[\w.-]+$/.test(id) && id !== "__proto__",
        "Invalid security scheme name.",
      );
      let kind = override,
        name = apiKeyName,
        location = "header";
      if (kind === "auto") {
        check(
          contains(api.components?.securitySchemes, id),
          "Missing security scheme: " + id,
        );
        const def = resolve(api, api.components.securitySchemes[id]);
        kind =
          def.type === "http" ? String(def.scheme).toLowerCase() : def.type;
        if (kind === "oauth2" || kind === "openIdConnect") {
          kind = "bearer";
          warnings.add(
            "Supply an access token for " +
              id +
              ". Token acquisition is external.",
          );
        }
        name = def.name;
        location = def.in;
      }
      if (kind === "apiKey") {
        check(
          location === "query"
            ? typeof name === "string" && /^[\w.-]+$/.test(name)
            : location === "header" && safeHeader(name),
          "API keys require a valid header or query name.",
        );
      } else if (["basic", "bearer"].includes(kind)) {
        name = "Authorization";
        location = "header";
      } else {
        supported = false;
        warnings.add("Skipped unsupported auth alternative: " + id);
        break;
      }
      check(
        !group.some(
          (other) =>
            defs[other].location === location &&
            defs[other].name.toLowerCase() === name.toLowerCase(),
        ),
        "Security schemes use the same credential location: " + name,
      );
      defs[id] = { kind, name, location };
      group.push(id);
    }
    if (supported) options.push(group);
  }
  check(
    options.length,
    "No supported authentication alternative. Use Bearer, Basic or an API key.",
  );
  return options;
}
function content(obj) {
  const mime = Object.keys(obj.content || {}).find((k) =>
    /^application\/(?:[\w.-]+\+)?json(?:;.*)?$/i.test(k),
  );
  check(
    mime && !/[\r\n]/.test(mime),
    "Only JSON payloads are supported. Check request and response content types.",
  );
  return { mime, schema: obj.content[mime]?.schema || {} };
}

export function normalize(
  api,
  { auth = "auto", apiKeyName = "X-API-Key" } = {},
) {
  check(
    isObject(api) && /^3\.[01](\.|$)/.test(api.openapi),
    "Expected an OpenAPI 3.0 or 3.1 document.",
  );
  check(isObject(api.paths), "Missing paths object.");
  const warnings = new Set();
  const defs = Object.create(null),
    ops = [],
    used = new Set(),
    pyNames = new Set(),
    names = new Set([
      "ForwardRef",
      "Optional",
      "Union",
      "Array",
      "Object",
      "String",
      "Number",
      "Boolean",
      "Promise",
      "Any",
      "Literal",
      "TypedDict",
      "NotRequired",
      "None",
      "True",
      "False",
      "TypeAlias",
      "Record",
    ]);
  let base = api.servers?.[0]?.url;
  if (!base || String(base).startsWith("/")) {
    base = "";
    warnings.add("Set an absolute base URL when constructing the client.");
  } else {
    check(typeof base === "string", "Invalid server URL.");
    base = base.replace(
      /\{([^}]+)\}/g,
      (_, name) => api.servers[0].variables?.[name]?.default ?? "{missing}",
    );
    check(
      URL.canParse(base) &&
        /^https?:\/\//i.test(base) &&
        !/[\s{}?#\\]/.test(base) &&
        !new URL(base).username &&
        !new URL(base).password,
      "Use an HTTP(S) server URL without credentials, query or fragment.",
    );
    base = base.replace(/\/+$/, "");
  }
  const models = new Map();
  check(isObject(api.components?.schemas ?? {}), "Invalid component schemas.");
  for (const [key, schema] of Object.entries(api.components?.schemas || {})) {
    const ref =
      "#/components/schemas/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
    if (schema?.$ref) resolve(api, schema);
    models.set(ref, { name: unique(pascal(key), names), schema });
  }
  for (const [path, raw] of Object.entries(api.paths)) {
    if (path.startsWith("x-")) continue;
    check(
      /^\/(?!\/)/.test(path) &&
        !/[\s?#\\\x00-\x1f]/.test(path) &&
        !/(^|\/)(?:\.|%2e){1,2}(\/|$)/i.test(path),
      "Invalid endpoint path: " + path,
    );
    const item = resolve(api, raw);
    check(!item.trace, "TRACE operations are unsupported.");
    for (const [method, op] of Object.entries(item)) {
      if (!/^(get|put|post|patch|delete|options|head)$/.test(method)) continue;
      check(isObject(op), "Invalid operation on " + path);
      check(
        !item.servers && !op.servers,
        "Operation-specific servers are unsupported.",
      );
      const rawName = pascal(
        op.operationId || method + " " + path.replace(/\{(.+?)\}/g, " By $1"),
      );
      let name = unique(rawName[0].toLowerCase() + rawName.slice(1), used);
      while (pyNames.has(snake(name))) name = unique(name, used);
      pyNames.add(snake(name));
      const params = new Map();
      for (const list of [item.parameters || [], op.parameters || []]) {
        check(Array.isArray(list), "Expected parameters array on " + path);
        for (const entry of list) {
          const p = resolve(api, entry);
          check(
            ["path", "header", "query"].includes(p.in) &&
              typeof p.name === "string" &&
              /^[\w.-]+$/.test(p.name) &&
              p.name !== "__proto__",
            "Unsupported parameter on " + path,
          );
          if (p.in === "header")
            check(safeHeader(p.name), "Invalid header " + p.name);
          const schema = p.schema || { type: "string" };
          const actual = resolve(api, schema);
          check(
            !p.content &&
              (!p.style ||
                p.style === (p.in === "query" ? "form" : "simple")) &&
              !p.allowReserved &&
              !actual.properties &&
              [
                "boolean",
                "string",
                "integer",
                "number",
                undefined,
                ...(p.in === "query" ? ["array"] : []),
              ].includes(actual.type),
            "Unsupported parameter serialization: " + p.name,
          );
          if (actual.type === "array")
            check(
              ["integer", "number", "boolean", "string"].includes(
                resolve(api, actual.items).type,
              ),
              "Use scalar query array items.",
            );
          params.set(p.in + ":" + p.name, {
            name: p.name,
            in: p.in,
            required: p.in === "path" || !!p.required,
            schema,
            join: actual.type === "array" && p.explode === false,
          });
        }
      }
      const placeholders = new Set(
        [...path.matchAll(/\{([\w.-]+)\}/g)].map((m) => m[1]),
      );
      check(
        !/[{}]/.test(path.replace(/\{[\w.-]+\}/g, "")),
        "Malformed path: " + path,
      );
      for (const key of placeholders)
        check(params.has("path:" + key), "Missing path parameter: " + key);
      for (const p of params.values())
        if (p.in === "path")
          check(placeholders.has(p.name), "Unused path parameter: " + p.name);
      let body;
      if (op.requestBody) {
        check(
          !["get", "head"].includes(method),
          "GET and HEAD bodies are unsupported.",
        );
        const b = resolve(api, op.requestBody);
        body = { ...content(b), required: !!b.required };
      }
      const statuses = Object.keys(op.responses || {}).filter((k) =>
        /^2(\d\d|XX)$/.test(k),
      );
      if (!statuses.length && op.responses?.default) statuses.push("default");
      check(
        statuses.length,
        "Missing success response for " + method.toUpperCase() + " " + path,
      );
      const responses = statuses.map((code) => {
        const r = resolve(api, op.responses[code]);
        return {
          status: /^\d+$/.test(code) ? Number(code) : 200,
          schema:
            method === "head" ||
            ["204", "205"].includes(code) ||
            !Object.keys(r.content || {}).length
              ? null
              : content(r).schema,
        };
      });
      const options = security(
        api,
        op.security ?? api.security ?? [],
        auth,
        apiKeyName,
        defs,
        warnings,
      );
      for (const id of options.flat()) {
        const scheme = defs[id];
        check(
          ![...params.values()].some(
            (p) =>
              p.in === scheme.location &&
              p.name.toLowerCase() === scheme.name.toLowerCase(),
          ),
          "Remove duplicated authentication parameter " +
            scheme.name +
            " from " +
            path,
        );
      }
      ops.push({
        name,
        path,
        method: method.toUpperCase(),
        params: [...params.values()],
        body,
        responses,
        options,
      });
    }
  }
  check(ops.length, "No supported REST operations in paths.");
  check(
    ops.length <= 200 && models.size <= 500,
    "Split large contracts into at most 200 operations and 500 schemas.",
  );
  const title = String(api.info?.title || "API").slice(0, 120);
  return {
    title,
    client: pascal(title.replace(/\s*api$/i, "") || "Api") + "Client",
    base,
    ops,
    defs,
    models,
    names,
    warnings,
  };
}

export function modelFor(ctx, ref) {
  if (!ctx.models.has(ref))
    throw new InputError("Unresolved or external schema reference: " + ref);
  return ctx.models.get(ref);
}
