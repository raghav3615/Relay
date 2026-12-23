import { watch } from "node:fs";
import { spawn } from "node:child_process";
let server,
  building = false,
  dirty = false;
async function rebuild() {
  if (building) {
    dirty = true;
    return;
  }
  building = true;
  const build = spawn(process.execPath, ["build.js"], { stdio: "inherit" });
  build.once("exit", (code) => {
    building = false;
    if (dirty) {
      dirty = false;
      return rebuild();
    }
    if (code !== 0) return;
    if (server) server.kill();
    server = spawn(process.execPath, ["dist/server.mjs"], {
      stdio: "inherit",
      env: process.env,
    });
  });
}
for (const dir of ["lib", "templates", "examples", "public"])
  watch(dir, rebuild);
for (const file of ["server.js", "build.js"]) watch(file, rebuild);
process.on("exit", () => server?.kill());
rebuild();
