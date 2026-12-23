import { quote, snake } from "./contract.js";
import { metadata } from "./typescript.js";
import { template } from "./templates.js";
import { schemaWriter } from "./schema.js";

export function python(ctx) {
  const { client, ops, base, defs } = ctx;
  const models = schemaWriter(ctx, true);
  const methods = ops
    .map((op) => {
      const arg = op.input
        ? ", params: models." + op.input + (op.required ? "" : " | None = None")
        : "";
      const type =
        op.output === "None"
          ? "None"
          : "models." + op.output + (op.empty ? " | None" : "");
      const spec = quote(metadata(op), null, 4).replaceAll("\n", "\n        ");
      return `
    def ${snake(op.name)}(self${arg}) -> ${type}:
        operation = ${spec}
        return self._http.request(operation${op.input ? ", params" : ""})
`;
    })
    .join("");
  const code = `from __future__ import annotations

from . import models
from .auth import Credentials
from .transport import Transport


class ${client}:
    def __init__(
        self,
        base_url: str${base ? " = " + quote(base) : ""},
        credentials: Credentials | None = None,
        timeout: float = 15,
    ):
        self._http = Transport(base_url, credentials or {}, timeout)
${methods}`;
  const auth = template("auth.py")
    .replace(
      "{FIELDS}",
      () =>
        "{" +
        Object.entries(defs)
          .map(
            ([id, d]) =>
              quote(id) + ": " + (d.kind === "basic" ? "Login" : "Secret"),
          )
          .join(", ") +
        "}",
    )
    .replace("{SCHEMES}", () => quote(defs, null, 4));
  return {
    "sdk/client.py": code,
    "sdk/models.py": models,
    "sdk/auth.py": auth,
    "test_client.py": template("test_client.py").replaceAll(
      "CLIENT_NAME",
      client,
    ),
    "sdk/transport.py": template("transport.py"),
    "sdk/__init__.py": `from .client import ${client} as ${client}\nfrom .transport import ApiError as ApiError\nfrom .auth import Credentials as Credentials\n`,
    "sdk/py.typed": "",
  };
}
