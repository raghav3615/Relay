import { parseArgs } from "node:util";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { generate } from "./lib/generate.js";

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      language: { type: "string", short: "l" },
      out: { type: "string", short: "o" },
      ai: { type: "boolean" },
      auth: { type: "string" },
      "key-name": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || positionals.length !== 1) {
    console.log(
      "node cli.js <api.yaml|json|md> [-l typescript|python] [-o NEW_DIRECTORY] [--ai] [--auth auto|none|bearer|basic|apiKey] [--key-name X-API-Key]",
    );
    if (!values.help) process.exitCode = 1;
  } else {
    const source = await readFile(positionals[0], "utf8");
    const result = await generate({
      source,
      language: values.language,
      auth: values.auth,
      apiKeyName: values["key-name"],
      ai: values.ai,
    });
    const dir = resolve(values.out || result.name);
    await mkdir(resolve(dir, ".."), { recursive: true });
    await mkdir(dir);
    for (const [name, data] of Object.entries(result.files)) {
      const file = join(dir, name);
      await mkdir(resolve(file, ".."), { recursive: true });
      await writeFile(file, data, { flag: "wx" });
    }
    for (const warning of result.warnings) console.warn(warning);
    console.log(
      "Generated " + result.endpoints.length + " operations in " + dir,
    );
  }
} catch (e) {
  console.error(
    e.code === "EEXIST"
      ? "Output already exists. Choose a fresh directory with --out."
      : e.message,
  );
  process.exitCode = 1;
}
