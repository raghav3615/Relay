import { readFileSync } from "node:fs";
export const template = (name) =>
  readFileSync(new URL("../templates/" + name, import.meta.url), "utf8");
