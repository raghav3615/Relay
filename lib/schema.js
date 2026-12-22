import { modelFor, pascal, quote } from "./contract.js";
import { check, isObject } from "./input.js";

export function schemaWriter(ctx, py) {
  const declarations = [];
  let count = 0;
  function object(schema, hint, fixed) {
    const required = new Set(schema.required || []);
    const fields = Object.entries(schema.properties || {}).map(([key, sub]) => {
      const type = render(sub, hint + pascal(key));
      const optional = !required.has(key);
      if (py)
        return (
          "    " +
          quote(key) +
          ": " +
          (optional ? "NotRequired[" + type + "]" : type) +
          ","
        );
      return "  " + quote(key) + (optional ? "?" : "") + ": " + type + ";";
    });
    if (!py) {
      if (schema.additionalProperties) fields.push("[key: string]: unknown;");
      return "{\n" + fields.join("\n") + "\n}";
    }
    let name = fixed || hint;
    if (!fixed) {
      for (let i = 2; ctx.names.has(name); i++) name = hint + i;
      ctx.names.add(name);
    }
    declarations.push(
      name +
        " = TypedDict(" +
        quote(name) +
        ", {\n" +
        fields.join("\n") +
        "\n})",
    );
    return name;
  }
  function render(s, hint) {
    check(
      ++count < 30000 && hint.length < 1000 && isObject(s),
      "Invalid or overly complex schema near " + hint,
    );
    let t;
    const union = (values) =>
      py ? "Union[" + values.join(", ") + "]" : values.join(" | ");
    if (s.$ref) {
      const name = modelFor(ctx, s.$ref).name;
      t = py ? quote(name) : name;
    } else if (s.enum || s.const !== undefined) {
      const values = s.enum ?? [s.const];
      check(
        Array.isArray(values) &&
          values.length > 0 &&
          values.every(
            (v) =>
              v === null || ["string", "number", "boolean"].includes(typeof v),
          ),
        "Expected scalar enum values.",
      );
      if (
        py &&
        values.some((v) => typeof v === "number" && !Number.isInteger(v))
      )
        t = "float";
      else {
        const literals = values.map((v) =>
          py && typeof v !== "string"
            ? ({ true: "True", false: "False", null: "None" }[v] ?? quote(v))
            : quote(v),
        );
        t = py ? "Literal[" + literals.join(", ") + "]" : union(literals);
      }
    } else if (s.oneOf || s.anyOf || Array.isArray(s.type)) {
      const parts =
        s.oneOf ||
        s.anyOf ||
        s.type.map((type) => ({ ...s, type, nullable: false }));
      check(parts.length > 0, "Empty union.");
      t = union(parts.map((sub, i) => render(sub, hint + (i + 1))));
    } else if (s.allOf) {
      if (!py)
        t = s.allOf.map((sub) => "(" + render(sub, hint) + ")").join(" & ");
      else {
        const merged = {
          type: "object",
          properties: Object.create(null),
          required: [],
        };
        for (let sub of s.allOf) {
          if (sub.$ref) sub = modelFor(ctx, sub.$ref).schema;
          check(
            sub.properties,
            "Python allOf requires object schemas with properties.",
          );
          Object.assign(merged.properties, sub.properties);
          merged.required.push(...(sub.required || []));
        }
        t = object(merged, hint);
      }
    } else if (s.type === "array") {
      t =
        (py ? "list[" : "Array<") +
        render(s.items || {}, hint + "Item") +
        (py ? "]" : ">");
    } else if (s.properties && Object.keys(s.properties).length)
      t = object(s, hint);
    else if (s.type === "object" || s.additionalProperties) {
      const v = isObject(s.additionalProperties)
        ? render(s.additionalProperties, hint + "Value")
        : py
          ? "Any"
          : "unknown";
      t = py ? "dict[str, " + v + "]" : "Record<string, " + v + ">";
    } else {
      check(
        s.type === undefined ||
          ["number", "integer", "string", "boolean", "null"].includes(s.type),
        "Unknown schema type: " + s.type,
      );
      t = py
        ? {
            number: "float",
            integer: "int",
            boolean: "bool",
            string: "str",
            null: "None",
          }[s.type] || "Any"
        : s.type === "integer"
          ? "number"
          : s.type || "unknown";
    }
    return s.nullable ? (py ? "Optional[" + t + "]" : t + " | null") : t;
  }
  function declare(name, s) {
    if (
      py &&
      s?.properties &&
      !s.nullable &&
      !s.allOf &&
      !s.oneOf &&
      !s.anyOf &&
      !Array.isArray(s.type)
    ) {
      object(s, name, name);
    } else {
      let type = render(s, name);
      declarations.push(
        py
          ? name + ": TypeAlias = " + type
          : "export type " + name + " = " + type + ";",
      );
    }
  }
  for (const { name, schema } of ctx.models.values()) declare(name, schema);
  for (const op of ctx.ops) {
    const input = { type: "object", properties: {}, required: [] };
    for (const [location, group] of [
      ["path", "path"],
      ["query", "query"],
      ["header", "headers"],
    ]) {
      const fields = op.params.filter((p) => p.in === location);
      if (!fields.length) continue;
      const required = fields.filter((p) => p.required).map((p) => p.name);
      input.properties[group] = {
        type: "object",
        properties: Object.fromEntries(fields.map((p) => [p.name, p.schema])),
        required,
      };
      if (required.length) input.required.push(group);
    }
    if (op.body) {
      input.properties.body = op.body.schema;
      if (op.body.required) input.required.push("body");
    }
    const prefix = pascal(op.name);
    const named = (suffix, schema) => {
      let key = prefix + suffix;
      while (ctx.names.has(key)) key += "Type";
      ctx.names.add(key);
      declare(key, schema);
      return key;
    };
    if (Object.keys(input.properties).length) op.input = named("Params", input);
    op.required = !!input.required.length;
    const schemas = op.responses.map((r) => r.schema).filter(Boolean);
    if (!schemas.length) op.output = py ? "None" : "void";
    else if (schemas.length === 1 && schemas[0].$ref && !schemas[0].nullable)
      op.output = modelFor(ctx, schemas[0].$ref).name;
    else
      op.output = named(
        "Response",
        schemas.length === 1 ? schemas[0] : { oneOf: schemas },
      );
    if (schemas.length && schemas.length < op.responses.length) op.empty = true;
  }
  return (
    (py
      ? "from typing import Any, Literal, NotRequired, Optional, TypeAlias, TypedDict, Union\n\n"
      : "") +
    declarations.join("\n\n") +
    (declarations.length ? "" : py ? "" : "export {};") +
    "\n"
  );
}

function sample(ctx, s, depth = 0) {
  if (!s || depth > 6) return null;
  check(++ctx.samples < 50000, "Schema generates too many test values.");
  const nested = (sub) => sample(ctx, sub, depth + 1);
  if (s.$ref) return nested(modelFor(ctx, s.$ref).schema);
  if (s.enum) return s.enum[0];
  if (s.const !== undefined) return s.const;
  if (s.oneOf || s.anyOf) return nested((s.oneOf || s.anyOf)[0]);
  if (s.allOf)
    return Object.assign(Object.create(null), ...s.allOf.map(nested));
  if (Array.isArray(s.type))
    return nested({ ...s, type: s.type.find((x) => x !== "null") || "null" });
  if (s.type === "array") return [nested(s.items)];
  if (s.properties || s.type === "object")
    return Object.fromEntries(
      Object.entries(s.properties || {})
        .slice(0, 30)
        .map(([key, sub]) => [key, nested(sub)]),
    );
  return (
    {
      integer: 7,
      number: 3.25,
      string: "test item",
      boolean: true,
      null: null,
    }[s.type] ?? null
  );
}

export function fixtures(ctx) {
  ctx.samples = 0;
  return ctx.ops.map((op) => {
    const input = {},
      headers = Object.create(null),
      query = [],
      credentials = Object.create(null);
    let path = op.path;
    for (const p of op.params) {
      const key = p.in === "header" ? "headers" : p.in;
      const value = sample(ctx, p.schema) ?? "sample";
      (input[key] ??= {})[p.name] = value;
      if (key === "path")
        path = path.replaceAll("{" + p.name + "}", () =>
          encodeURIComponent(value),
        );
      if (key === "headers") headers[p.name.toLowerCase()] = String(value);
      if (key === "query")
        for (const item of Array.isArray(value) && !p.join ? value : [value])
          query.push([p.name, String(item)]);
    }
    if (op.body) {
      input.body = sample(ctx, op.body.schema);
      headers["content-type"] = op.body.mime;
    }
    for (const id of op.options[0]) {
      const { kind, name, location } = ctx.defs[id];
      credentials[id] =
        kind === "basic"
          ? { username: "tester", password: "secret" }
          : "test-key";
      const value =
        kind === "basic"
          ? "Basic dGVzdGVyOnNlY3JldA=="
          : kind === "bearer"
            ? "Bearer test-key"
            : "test-key";
      if (location === "query") query.push([name, value]);
      else headers[name.toLowerCase()] = value;
    }
    const response = op.responses[0];
    return {
      method: op.method,
      path: "/v1" + path,
      query,
      headers,
      credentials,
      security: op.options,
      input,
      status: response.status,
      empty: !response.schema,
      result: sample(ctx, response.schema),
    };
  });
}
